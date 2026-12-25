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

    private init() {
        if let cached = client.loadCachedPlaylist() {
            playlist = cached.items
            etag = cached.etag
        }
        index = UserDefaults.standard.integer(forKey: "lastIndex")
        player.actionAtItemEnd = .advance

        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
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
        await start(at: index + 1)
    }

    func previous() async {
        // 3초 넘게 들었으면 현재 노트 처음으로, 아니면 이전 노트
        if player.currentItem != nil, player.currentTime().seconds > 3 {
            _ = await player.seek(to: .zero)
            updateNowPlaying()
            return
        }
        await start(at: max(index - 1, 0))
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
            if let path = currentPath, let i = playlist.firstIndex(where: { $0.notePath == path }) {
                index = i
            } else if index >= playlist.count {
                index = 0
            }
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

        var target: Int
        if let requested {
            target = requested
        } else {
            target = await resumeIndex()
        }
        if target >= playlist.count || target < 0 { target = 0 }   // 끝까지 들으면 처음부터
        let item = playlist[target]

        do {
            let url = try await client.audioFile(for: item)
            guard gen == generation else { return }

            player.removeAllItems()
            itemPaths.removeAll()
            let avItem = AVPlayerItem(url: url)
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
            if let path = pos.notePath, !path.isEmpty {
                if playlist.indices.contains(pos.lastPlayedIndex),
                   playlist[pos.lastPlayedIndex].notePath == path {
                    return pos.lastPlayedIndex
                }
                if let i = playlist.firstIndex(where: { $0.notePath == path }) { return i }
            }
            if playlist.indices.contains(pos.lastPlayedIndex) { return pos.lastPlayedIndex }
        }
        return playlist.indices.contains(index) ? index : 0
    }

    private func didStartItem(at i: Int) {
        UserDefaults.standard.set(i, forKey: "lastIndex")
        let item = playlist[i]
        Task { await client.savePosition(index: i, item: item) }
        updateNowPlaying()
        publishSnapshot()
        prefetchNext(after: i)
        // 길이 정보는 아이템 준비 후에 생기므로 잠시 뒤 한 번 더 갱신
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            self?.updateNowPlaying()
        }
    }

    /// 다음 노트를 받아 큐 뒤에 붙인다 (이미 붙어 있으면 생략)
    private func prefetchNext(after i: Int) {
        prefetchTask?.cancel()
        guard !playlist.isEmpty else { return }
        let nextIndex = (i + 1) % playlist.count
        let nextItem = playlist[nextIndex]
        let gen = generation
        prefetchTask = Task { [weak self] in
            guard let self else { return }
            guard let url = try? await self.client.audioFile(for: nextItem) else { return }
            guard !Task.isCancelled, gen == self.generation else { return }
            guard self.player.items().count <= 1, let last = self.player.items().last else { return }
            let avItem = AVPlayerItem(url: url)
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
        Task { await self.start(at: finishedIndex + 1) }
    }

    // MARK: - 오디오 세션 / 알림

    private func activateSession() {
        try? AVAudioSession.sharedInstance().setActive(true)
    }

    private func observeNotifications() {
        let center = NotificationCenter.default
        observers.append(center.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime, object: nil, queue: .main
        ) { [weak self] note in
            guard let item = note.object as? AVPlayerItem else { return }
            MainActor.assumeIsolated { self?.itemDidFinish(item) }
        })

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
    }

    // MARK: - 표시 상태

    private func updateNowPlaying() {
        guard playlist.indices.contains(index) else {
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            return
        }
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: playlist[index].title,
            MPMediaItemPropertyArtist: "기술사 출제예상 \(index + 1)/\(playlist.count)",
            MPNowPlayingInfoPropertyPlaybackRate: isPlaying ? 1.0 : 0.0
        ]
        let elapsed = player.currentTime().seconds
        if elapsed.isFinite { info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = elapsed }
        if let duration = player.currentItem?.duration.seconds, duration.isFinite, duration > 0 {
            info[MPMediaItemPropertyPlaybackDuration] = duration
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    private func publishSnapshot() {
        let snap: NowPlayingSnapshot
        if playlist.isEmpty {
            snap = .empty
        } else {
            let i = playlist.indices.contains(index) ? index : 0
            snap = NowPlayingSnapshot(
                title: playlist[i].title, index: i, count: playlist.count,
                isPlaying: isPlaying, isLoading: isLoading, updatedAt: Date()
            )
        }
        snap.save()
        WidgetCenter.shared.reloadTimelines(ofKind: AppConfig.widgetKind)
    }
}
