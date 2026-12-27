// PlayerController.swift — 재생 엔진 (앱 타깃 전용)
//
// - AVQueuePlayer: 현재 노트가 재생되는 동안 다음 노트를 미리 받아 큐에 넣어 두어
//   백그라운드에서도 끊김 없이 넘어가게 한다 (네트워크 대기 중 오디오가 멈추면 iOS 가
//   앱을 중단시킬 수 있으므로 미리 받기가 핵심).
// - 재생 위치: 재생 시작 시 /api/playback-position 에 저장 (옵시디언 tts-engine 과 같은 시점).
//   인덱스는 옵시디언이 게시한 재생목록 순서와 같다.
// - 위젯/잠금화면: NowPlayingSnapshot(App Group) + MPNowPlayingInfoCenter + 원격 명령.

import AVFoundation
import Foundation
import MediaPlayer
import WidgetKit

@MainActor
final class PlayerController: ObservableObject {
    static let shared = PlayerController()

    @Published private(set) var playlist: [PlaylistItem] = []
    @Published private(set) var index: Int = 0
    @Published private(set) var isPlaying = false
    @Published private(set) var isLoading = false
    @Published private(set) var lastError: String?
    @Published private(set) var mode: PlaybackMode = .sequential
    @Published private(set) var filter = PlaylistFilter()
    /// 재생 속도 배율. AVPlayer.defaultRate 로 지정해 play() 와 다음 노트에도 그대로 적용된다.
    @Published private(set) var rate: Float = 1
    /// 필터에 맞는 재생목록 인덱스 (재생목록 순서). 다음/이전/랜덤은 이 안에서만 움직인다.
    @Published private(set) var active: [Int] = []
    private var activePos: [Int: Int] = [:]

    private let client = ServerClient.shared
    private let player = AVQueuePlayer()
    /// 큐에 들어간 AVPlayerItem → 노트 경로 (재생목록이 갱신돼도 경로로 인덱스를 다시 찾는다)
    private var itemPaths: [AVPlayerItem: String] = [:]
    private var etag: String?
    private var lastPlaylistCheck = Date.distantPast
    /// 새 재생 요청마다 증가. 늦게 끝난 이전 요청이 상태를 덮어쓰지 않게 한다.
    private var generation = 0
    private var prefetchTask: Task<Void, Never>?
    private var observers: [NSObjectProtocol] = []
    /// 랜덤 모드의 재생 순서 (재생목록 인덱스의 순열). 한 바퀴 끝나면 다시 섞는다.
    private var shuffleOrder: [Int] = []
    private var shuffleSig = -1

    private init() {
        if let cached = client.loadCachedPlaylist() {
            playlist = cached.items
            etag = cached.etag
        }
        index = UserDefaults.standard.integer(forKey: "lastIndex")
        mode = PlaybackMode(rawValue: UserDefaults.standard.string(forKey: "playbackMode") ?? "") ?? .sequential
        shuffleOrder = UserDefaults.standard.array(forKey: "shuffleOrder") as? [Int] ?? []
        if let data = UserDefaults.standard.data(forKey: "playlistFilter"),
           let saved = try? JSONDecoder().decode(PlaylistFilter.self, from: data) {
            filter = saved
        }
        let savedRate = UserDefaults.standard.float(forKey: "playbackRate")
        if PlaybackRate.all.contains(savedRate) { rate = savedRate }
        player.defaultRate = rate
        recomputeActive()
        player.actionAtItemEnd = .advance

        #if os(iOS)   // macOS 에는 AVAudioSession 이 없다
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
        #endif
        configureRemoteCommands()
        observeNotifications()
        publishSnapshot()
    }

    // MARK: - 공개 조작 (인텐트·원격 명령·UI 에서 호출)

    func togglePlayPause() async {
        if isPlaying { pause() } else { await play() }
    }

    func play() async {
        if player.currentItem != nil {
            activateSession()
            player.play()
            isPlaying = true
            updateNowPlaying()
            publishSnapshot()
        } else {
            await start(at: nil)
        }
    }

    func pause() {
        player.pause()
        isPlaying = false
        updateNowPlaying()
        publishSnapshot()
    }

    func next() async {
        await start(at: nextIndex(after: index))
    }

    func toggleMode() {
        setMode(mode == .shuffle ? .sequential : .shuffle)
    }

    func setMode(_ newMode: PlaybackMode) {
        guard newMode != mode else { return }
        mode = newMode
        UserDefaults.standard.set(newMode.rawValue, forKey: "playbackMode")
        if newMode == .shuffle { rebuildShuffle(startingAt: index) }
        requeueNext()
        updateNowPlaying()
        publishSnapshot()
    }

    func setRate(_ newRate: Float) {
        guard newRate != rate, PlaybackRate.all.contains(newRate) else { return }
        rate = newRate
        UserDefaults.standard.set(newRate, forKey: "playbackRate")
        player.defaultRate = newRate
        if isPlaying { player.rate = newRate }   // 멈춘 상태에서 rate 를 바꾸면 재생이 시작된다
        updateNowPlaying()
        publishSnapshot()
    }

    func cycleRate() {
        setRate(PlaybackRate.next(after: rate))
    }

    func setFilter(_ newFilter: PlaylistFilter) {
        guard newFilter != filter else { return }
        filter = newFilter
        if let data = try? JSONEncoder().encode(newFilter) {
            UserDefaults.standard.set(data, forKey: "playlistFilter")
        }
        recomputeActive()
        if mode == .shuffle { rebuildShuffle(startingAt: index) }
        requeueNext()
        updateNowPlaying()
        publishSnapshot()
    }

    /// 미리보기용: 이 필터에 맞는 노트 수
    func count(matching f: PlaylistFilter) -> Int {
        playlist.reduce(0) { $0 + (f.matches($1) ? 1 : 0) }
    }

    /// 재생목록에 있는 도메인(폴더) 목록
    var availableDomains: [String] {
        Array(Set(playlist.compactMap { PlaylistFilter.domain(of: $0) })).sorted()
    }

    /// 재생목록에 있는 #YYYY모의 연도 목록
    var availableMockYears: [Int] {
        var years = Set<Int>()
        for item in playlist {
            for tag in item.tags ?? [] where tag.hasSuffix("모의") && tag.count == 7 {
                if let y = Int(tag.dropFirst().prefix(4)) { years.insert(y) }
            }
        }
        return years.sorted()
    }

    /// 필터 목록 안에서의 위치 (현재 노트가 필터 밖이면 nil)
    var activePosition: Int? { activePos[index] }

    private func recomputeActive() {
        active = playlist.indices.filter { filter.matches(playlist[$0]) }
        var pos: [Int: Int] = [:]
        pos.reserveCapacity(active.count)
        for (p, i) in active.enumerated() { pos[i] = p }
        activePos = pos
    }

    /// 이미 큐에 받아 둔 '다음 노트' 를 버리고 현재 방식·필터 기준으로 다시 받는다
    private func requeueNext() {
        for extra in player.items().dropFirst() {
            itemPaths.removeValue(forKey: extra)
            player.remove(extra)
        }
        if player.currentItem != nil, playlist.indices.contains(index) {
            prefetchNext(after: index)
        }
    }

    func previous() async {
        // 3초 넘게 들었으면 현재 노트 처음으로, 아니면 이전 노트
        if player.currentItem != nil, player.currentTime().seconds > 3 {
            _ = await player.seek(to: .zero)
            updateNowPlaying()
            return
        }
        await start(at: previousIndex(before: index))
    }

    func play(at i: Int) async {
        await start(at: i)
    }

    /// 재생목록 갱신 (ETag 로 변경 시에만 내려받음). force=false 면 60초 이내 재확인 생략.
    func refreshPlaylist(force: Bool = false) async {
        if !force, !playlist.isEmpty, Date().timeIntervalSince(lastPlaylistCheck) < 60 { return }
        lastPlaylistCheck = Date()
        do {
            guard let fresh = try await client.fetchPlaylist(etag: playlist.isEmpty ? nil : etag) else { return }
            let currentPath = playlist.indices.contains(index) ? playlist[index].notePath : nil
            playlist = fresh.items
            etag = fresh.etag
            recomputeActive()
            if let path = currentPath, let i = playlist.firstIndex(where: { $0.notePath == path }) {
                index = i
            } else if index >= playlist.count {
                index = 0
            }
            if mode == .shuffle { rebuildShuffle(startingAt: index) }
            lastError = nil
            publishSnapshot()
        } catch {
            client.resetServer()
            if playlist.isEmpty { lastError = error.localizedDescription }
        }
    }

    // MARK: - 재생 시작

    private func start(at requested: Int?) async {
        generation += 1
        let gen = generation
        prefetchTask?.cancel()
        isLoading = true
        publishSnapshot()
        defer {
            if gen == generation {
                isLoading = false
                publishSnapshot()
            }
        }

        await refreshPlaylist()
        guard gen == generation else { return }
        guard !playlist.isEmpty else {
            lastError = lastError ?? "재생목록이 없어요. 옵시디언에서 TTS 출제예상 노트를 한 번 열어 주세요."
            return
        }

        guard let firstActive = active.first else {
            lastError = "필터(\(filter.summary))에 맞는 노트가 없어요."
            return
        }
        var target: Int
        if let requested {
            target = requested
        } else {
            // 이어 듣기 위치가 필터 밖이면 그 뒤의 첫 필터 노트부터
            let resume = await resumeIndex()
            target = activePos[resume] != nil ? resume : (active.first(where: { $0 > resume }) ?? firstActive)
        }
        if !playlist.indices.contains(target) { target = firstActive }
        let item = playlist[target]

        do {
            let url = try await client.audioFile(for: item)
            guard gen == generation else { return }

            player.removeAllItems()
            itemPaths.removeAll()
            let avItem = AVPlayerItem(url: url)
            avItem.audioTimePitchAlgorithm = .timeDomain   // 음성용: 속도를 바꿔도 음높이 유지
            itemPaths[avItem] = item.notePath
            player.insert(avItem, after: nil)
            activateSession()
            player.play()

            index = target
            isPlaying = true
            lastError = nil
            didStartItem(at: target)
        } catch {
            guard gen == generation else { return }
            client.resetServer()
            isPlaying = false
            lastError = "‘\(item.title)’ 재생 실패: \(error.localizedDescription)"
        }
    }

    /// 서버 위치 → (경로 일치 확인) → 로컬 마지막 인덱스 순으로 이어 듣기 위치 결정
    private func resumeIndex() async -> Int {
        if let pos = try? await client.fetchPosition(), pos.lastPlayedIndex >= 0 {
            // 서버 위치의 번호는 옵시디언 목록 기준 → 경로 → obsIndex 순으로 찾는다
            if let path = pos.notePath, !path.isEmpty,
               let i = playlist.firstIndex(where: { $0.notePath == path }) {
                return i
            }
            if let i = playlist.firstIndex(where: { $0.obsIndex == pos.lastPlayedIndex }) { return i }
            if playlist.allSatisfy({ $0.obsIndex == nil }), playlist.indices.contains(pos.lastPlayedIndex) {
                return pos.lastPlayedIndex       // 구 목록(obsIndex 없음)은 번호가 그대로 일치
            }
        }
        return playlist.indices.contains(index) ? index : 0
    }

    private func didStartItem(at i: Int) {
        UserDefaults.standard.set(i, forKey: "lastIndex")
        let item = playlist[i]
        // 옵시디언은 서버 위치를 '자기 목록 번호' 로 읽으므로 obsIndex 로 저장.
        // 옵시디언 목록에 없는 노트(-1)는 저장하지 않는다. 구 목록(obsIndex 없음)은 번호 그대로.
        let obsIndex = item.obsIndex ?? i
        if obsIndex >= 0 {
            Task { await client.savePosition(index: obsIndex, item: item) }
        }
        updateNowPlaying()
        publishSnapshot()
        prefetchNext(after: i)
        // 길이 정보는 아이템 준비 후에 생기므로 잠시 뒤 한 번 더 갱신
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            self?.updateNowPlaying()
        }
    }

    // MARK: - 재생 순서

    private func nextIndex(after i: Int) -> Int {
        guard let firstActive = active.first else { return i }
        switch mode {
        case .sequential:
            if let p = activePos[i] { return active[(p + 1) % active.count] }
            return active.first(where: { $0 > i }) ?? firstActive
        case .shuffle:
            ensureShuffle(current: i)
            if let p = shuffleOrder.firstIndex(of: i) {
                if p + 1 < shuffleOrder.count { return shuffleOrder[p + 1] }
                // 한 바퀴를 다 돌았으면 지금 노트를 맨 앞에 두고 다시 섞는다
                rebuildShuffle(startingAt: i)
                return shuffleOrder.count > 1 ? shuffleOrder[1] : i
            }
            return shuffleOrder.first ?? firstActive
        }
    }

    private func previousIndex(before i: Int) -> Int {
        guard let firstActive = active.first else { return i }
        switch mode {
        case .sequential:
            if let p = activePos[i] { return p > 0 ? active[p - 1] : i }
            return active.last(where: { $0 < i }) ?? firstActive
        case .shuffle:
            ensureShuffle(current: i)
            if let p = shuffleOrder.firstIndex(of: i), p > 0 { return shuffleOrder[p - 1] }
            return i
        }
    }

    private var activeSignature: Int {
        active.count &* 1_000_003 &+ active.reduce(0, &+)
    }

    /// 필터 목록이 바뀌었으면 다시 섞는다
    private func ensureShuffle(current: Int) {
        if shuffleSig != activeSignature || shuffleOrder.count != active.count {
            rebuildShuffle(startingAt: current)
        }
    }

    private func rebuildShuffle(startingAt current: Int) {
        var rest = active.filter { $0 != current }
        rest.shuffle()
        shuffleOrder = activePos[current] != nil ? [current] + rest : rest
        shuffleSig = activeSignature
        UserDefaults.standard.set(shuffleOrder, forKey: "shuffleOrder")
    }

    /// 다음 노트를 받아 큐 뒤에 붙인다 (이미 붙어 있으면 생략)
    private func prefetchNext(after i: Int) {
        prefetchTask?.cancel()
        guard !playlist.isEmpty else { return }
        let nextItem = playlist[nextIndex(after: i)]
        let gen = generation
        prefetchTask = Task { [weak self] in
            guard let self else { return }
            guard let url = try? await self.client.audioFile(for: nextItem) else { return }
            guard !Task.isCancelled, gen == self.generation else { return }
            guard self.player.items().count <= 1, let last = self.player.items().last else { return }
            let avItem = AVPlayerItem(url: url)
            avItem.audioTimePitchAlgorithm = .timeDomain   // 음성용: 속도를 바꿔도 음높이 유지
            self.itemPaths[avItem] = nextItem.notePath
            self.player.insert(avItem, after: last)
        }
    }

    /// 한 노트 재생이 끝났을 때
    private func itemDidFinish(_ finished: AVPlayerItem) {
        guard let finishedPath = itemPaths.removeValue(forKey: finished) else { return }
        // 큐에 다음 노트가 있으면 AVQueuePlayer 가 이미 넘어갔다
        if let nextAV = player.items().first(where: { $0 !== finished }),
           let path = itemPaths[nextAV],
           let i = playlist.firstIndex(where: { $0.notePath == path }) {
            index = i
            didStartItem(at: i)
            return
        }
        // 미리 받기가 아직 안 끝났으면 직접 이어서 재생
        let finishedIndex = playlist.firstIndex(where: { $0.notePath == finishedPath }) ?? index
        let following = nextIndex(after: finishedIndex)
        Task { await self.start(at: following) }
    }

    // MARK: - 오디오 세션 / 알림

    private func activateSession() {
        #if os(iOS)
        try? AVAudioSession.sharedInstance().setActive(true)
        #endif
    }

    private func observeNotifications() {
        let center = NotificationCenter.default
        observers.append(center.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime, object: nil, queue: .main
        ) { [weak self] note in
            guard let item = note.object as? AVPlayerItem else { return }
            MainActor.assumeIsolated { self?.itemDidFinish(item) }
        })

        #if os(iOS)
        observers.append(center.addObserver(
            forName: AVAudioSession.interruptionNotification,
            object: AVAudioSession.sharedInstance(), queue: .main
        ) { [weak self] note in
            let info = note.userInfo ?? [:]
            let typeRaw = info[AVAudioSessionInterruptionTypeKey] as? UInt ?? 0
            let optionsRaw = info[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
            MainActor.assumeIsolated {
                guard let self, let type = AVAudioSession.InterruptionType(rawValue: typeRaw) else { return }
                switch type {
                case .began:
                    self.isPlaying = false
                case .ended:
                    if AVAudioSession.InterruptionOptions(rawValue: optionsRaw).contains(.shouldResume),
                       self.player.currentItem != nil {
                        self.activateSession()
                        self.player.play()
                        self.isPlaying = true
                    }
                @unknown default:
                    break
                }
                self.updateNowPlaying()
                self.publishSnapshot()
            }
        })
        #endif
    }

    private func configureRemoteCommands() {
        let center = MPRemoteCommandCenter.shared()
        center.playCommand.addTarget { [weak self] _ in
            Task { @MainActor in await self?.play() }
            return .success
        }
        center.pauseCommand.addTarget { [weak self] _ in
            Task { @MainActor in self?.pause() }
            return .success
        }
        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            Task { @MainActor in await self?.togglePlayPause() }
            return .success
        }
        center.nextTrackCommand.addTarget { [weak self] _ in
            Task { @MainActor in await self?.next() }
            return .success
        }
        center.previousTrackCommand.addTarget { [weak self] _ in
            Task { @MainActor in await self?.previous() }
            return .success
        }
        center.changePlaybackRateCommand.supportedPlaybackRates = PlaybackRate.all.map { NSNumber(value: $0) }
        center.changePlaybackRateCommand.addTarget { [weak self] event in
            guard let event = event as? MPChangePlaybackRateCommandEvent else { return .commandFailed }
            let newRate = event.playbackRate
            Task { @MainActor in self?.setRate(newRate) }
            return .success
        }
    }

    // MARK: - 표시 상태

    private func updateNowPlaying() {
        guard playlist.indices.contains(index) else {
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            return
        }
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: playlist[index].title,
            MPMediaItemPropertyArtist: "기술사 출제예상 \(displayPosition)" + (mode == .shuffle ? " · 랜덤" : ""),
            MPNowPlayingInfoPropertyPlaybackRate: isPlaying ? Double(rate) : 0.0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: Double(rate)
        ]
        let elapsed = player.currentTime().seconds
        if elapsed.isFinite { info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = elapsed }
        if let duration = player.currentItem?.duration.seconds, duration.isFinite, duration > 0 {
            info[MPMediaItemPropertyPlaybackDuration] = duration
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        #if os(macOS)   // macOS 는 재생 상태를 직접 알려야 제어 센터·미디어 키가 동작한다
        MPNowPlayingInfoCenter.default().playbackState = isPlaying ? .playing : .paused
        #endif
    }

    /// "n/M" (필터 목록 기준). 현재 노트가 필터 밖이면 "–/M"
    var displayPosition: String {
        let total = active.count
        if let p = activePos[index] { return "\(p + 1)/\(total)" }
        return "–/\(total)"
    }

    private func publishSnapshot() {
        let snap: NowPlayingSnapshot
        if playlist.isEmpty {
            snap = .empty
        } else {
            let i = playlist.indices.contains(index) ? index : 0
            snap = NowPlayingSnapshot(
                title: playlist[i].title,
                index: activePos[i] ?? -1,
                count: active.count,
                isPlaying: isPlaying, isLoading: isLoading, updatedAt: Date(),
                isShuffle: mode == .shuffle, rate: rate
            )
        }
        snap.save()
        WidgetCenter.shared.reloadTimelines(ofKind: AppConfig.widgetKind)
    }
}
