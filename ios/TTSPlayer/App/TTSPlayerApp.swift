// TTSPlayerApp.swift — 앱 진입점 + 화면
// 주 사용 경로는 위젯이고, 앱 화면은 목록에서 골라 듣기·서버 설정용이다.

import SwiftUI

@main
struct TTSPlayerApp: App {
    var body: some Scene {
        WindowGroup {
            ContentView()
        }
        #if os(macOS)
        .defaultSize(width: 820, height: 620)
        .commands { CommandGroup(replacing: .newItem) {} }   // 창은 하나만 (닫아도 재생은 계속)
        #endif
    }
}

@MainActor
struct ContentView: View {
    @ObservedObject private var player = PlayerController.shared
    @State private var search = ""
    @State private var showSettings = false
    @State private var showFilter = false

    /// 필터 목록 (재생목록 인덱스, 항목) + 검색어
    private var rows: [(offset: Int, element: PlaylistItem)] {
        let list = player.active.map { (offset: $0, element: player.playlist[$0]) }
        let q = search.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return list }
        return list.filter { $0.element.title.localizedCaseInsensitiveContains(q) }
    }

    var body: some View {
        NavigationStack {
            GeometryReader { geo in
                // iPad·Mac 처럼 넓으면 좌우로, 좁으면(아이폰·분할 화면) 위아래로 배치
                let wide = geo.size.width >= 700
                let layout = wide ? AnyLayout(HStackLayout(spacing: 0)) : AnyLayout(VStackLayout(spacing: 0))
                layout {
                    nowPlaying
                        .padding()
                        .frame(width: wide ? 320 : nil)
                    if wide { Divider() }
                    list
                }
            }
            .navigationTitle("출제예상 TTS")
            .inlineTitle()
            .searchable(text: $search, prompt: "토픽 검색")
            .toolbar {
                ToolbarItemGroup(placement: .primaryAction) {
                    #if os(macOS)
                    Button { Task { await player.refreshPlaylist(force: true) } } label: {
                        Label("목록 새로고침", systemImage: "arrow.clockwise")
                    }
                    .keyboardShortcut("r")
                    #endif
                    Button { showSettings = true } label: { Label("설정", systemImage: "gearshape") }
                }
            }
            .sheet(isPresented: $showSettings) { SettingsView() }
            .sheet(isPresented: $showFilter) { FilterView(initial: player.filter) }
            .task { await player.refreshPlaylist(force: true) }
        }
    }

    private var list: some View {
        List(rows, id: \.offset) { row in
            Button {
                Task { await player.play(at: row.offset) }
            } label: {
                HStack {
                    Text("\(row.offset + 1)")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                        .frame(minWidth: 40, alignment: .trailing)
                    Text(row.element.title)
                        .foregroundStyle(row.offset == player.index ? Color.accentColor : .primary)
                        .lineLimit(2)
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            #if os(macOS)
            .buttonStyle(.plain)
            #endif
        }
        .listStyle(.plain)
        .refreshable { await player.refreshPlaylist(force: true) }
    }

    private var nowPlaying: some View {
        VStack(spacing: 10) {
            if player.playlist.indices.contains(player.index) {
                Text(player.displayPosition.replacingOccurrences(of: "/", with: " / "))
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(.secondary)
                Text(player.playlist[player.index].title)
                    .font(.headline)
                    .multilineTextAlignment(.center)
                    .lineLimit(3)
            } else {
                Text("재생목록 없음").font(.headline)
            }
            Picker("재생 방식", selection: Binding(
                get: { player.mode },
                set: { player.setMode($0) }
            )) {
                Label("순서대로", systemImage: "arrow.right").tag(PlaybackMode.sequential)
                Label("랜덤", systemImage: "shuffle").tag(PlaybackMode.shuffle)
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .frame(maxWidth: 260)
            HStack(spacing: 8) {
                Button { showFilter = true } label: {
                    Label("\(player.filter.summary) · \(player.active.count)개", systemImage: "line.3.horizontal.decrease.circle")
                        .font(.footnote)
                        .lineLimit(1)
                }
                Menu {
                    Picker("재생 속도", selection: Binding(
                        get: { player.rate },
                        set: { player.setRate($0) }
                    )) {
                        ForEach(PlaybackRate.all, id: \.self) { Text(PlaybackRate.label($0)).tag($0) }
                    }
                    .pickerStyle(.inline)
                } label: {
                    Text(PlaybackRate.label(player.rate)).font(.footnote.monospacedDigit())
                }
                .fixedSize()
                .accessibilityLabel("재생 속도 \(PlaybackRate.label(player.rate))")
            }
            .buttonStyle(.bordered)
            .controlSize(.small)
            if let error = player.lastError {
                Text(error).font(.footnote).foregroundStyle(.red).multilineTextAlignment(.center)
            }
            HStack(spacing: 44) {
                Button { Task { await player.previous() } } label: {
                    Image(systemName: "backward.fill").font(.title2)
                }
                Button { Task { await player.togglePlayPause() } } label: {
                    if player.isLoading {
                        ProgressView().frame(width: 44, height: 44)
                    } else {
                        Image(systemName: player.isPlaying ? "pause.circle.fill" : "play.circle.fill")
                            .font(.system(size: 44))
                    }
                }
                Button { Task { await player.next() } } label: {
                    Image(systemName: "forward.fill").font(.title2)
                }
            }
            #if os(macOS)
            .buttonStyle(.plain)
            #endif
        }
    }
}

@MainActor
struct SettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @AppStorage(AppConfig.serverURLKey) private var serverURL = ""
    @State private var cleared = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("비워 두면 기본값 사용", text: $serverURL)
                        .urlField()
                } header: {
                    Text("서버 주소 (선택)")
                } footer: {
                    Text("기본: \(AppConfig.defaultServers.joined(separator: " → ")) 순서로 연결을 시도해요.")
                }
                Section {
                    Button(cleared ? "삭제했어요" : "기기 오디오 캐시 삭제", role: .destructive) {
                        ServerClient.shared.clearAudioCache()
                        cleared = true
                    }
                } footer: {
                    Text("서버 캐시는 그대로 두고 이 기기에 받아 둔 오디오만 지워요. 최대 500MB까지 자동 정리돼요.")
                }
            }
            .navigationTitle("설정")
            .inlineTitle()
            .sheetForm()
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("완료") {
                        ServerClient.shared.resetServer()
                        dismiss()
                    }
                }
            }
        }
    }
}

/// 옵시디언 카테고리 필터와 같은 기준의 재생 필터
@MainActor
struct FilterView: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var player = PlayerController.shared
    @State private var draft: PlaylistFilter

    init(initial: PlaylistFilter) {
        _draft = State(initialValue: initial)
    }

    private var hasTags: Bool { player.playlist.contains { $0.tags != nil } }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("범위", selection: $draft.source) {
                        Text("옵시디언 필터").tag(FilterSource.obsidian)
                        Text("전체").tag(FilterSource.all)
                        Text("직접 선택").tag(FilterSource.custom)
                    }
                    .pickerStyle(.segmented)
                } footer: {
                    switch draft.source {
                    case .obsidian: Text("옵시디언 TTS 노트에서 고른 카테고리 목록 그대로 재생해요.")
                    case .all: Text("정보 관리 기술사 노트 전체를 재생해요.")
                    case .custom: Text("도메인을 고르면 그 안에서, 카테고리는 하나라도 맞으면 포함돼요 (옵시디언과 같은 기준).")
                    }
                }

                if draft.source == .custom {
                    if !hasTags {
                        Section {
                            Text("서버 재생목록에 태그가 아직 없어요. 맥미니 서버를 v2 로 배포하고 옵시디언 플러그인을 켜면 카테고리 필터가 동작해요. 지금은 도메인만 쓸 수 있어요.")
                                .font(.footnote)
                                .foregroundStyle(.orange)
                        }
                    }
                    Section("도메인") {
                        Picker("도메인", selection: $draft.domain) {
                            Text("전체").tag("")
                            ForEach(player.availableDomains, id: \.self) { Text($0).tag($0) }
                        }
                    }
                    Section("카테고리 (하나라도 맞으면 포함)") {
                        Toggle("기출", isOn: $draft.gichul)
                        if draft.gichul {
                            Stepper("시작 \(draft.gichulStart)회", value: $draft.gichulStart, in: 100...200)
                            Stepper("끝 \(draft.gichulEnd)회", value: $draft.gichulEnd, in: 100...200)
                        }
                        Toggle("모의고사", isOn: $draft.mock)
                        if draft.mock {
                            if player.availableMockYears.isEmpty {
                                Text("#YYYY모의 태그가 없어요").foregroundStyle(.secondary)
                            }
                            ForEach(player.availableMockYears, id: \.self) { year in
                                Button {
                                    if let i = draft.mockYears.firstIndex(of: year) {
                                        draft.mockYears.remove(at: i)
                                    } else {
                                        draft.mockYears.append(year)
                                    }
                                } label: {
                                    HStack {
                                        Text("\(String(year))년")
                                        Spacer()
                                        if draft.mockYears.contains(year) {
                                            Image(systemName: "checkmark")
                                        }
                                    }
                                }
                            }
                        }
                        Toggle("출제예상", isOn: $draft.expected)
                        Toggle("기본토픽", isOn: $draft.basic)
                        Toggle("법·제도·가이드", isOn: $draft.lawGuide)
                        Toggle("암기노트", isOn: $draft.memo)
                    }
                }

                Section {
                    Text("조건에 맞는 노트: \(player.count(matching: draft))개")
                        .font(.headline)
                }
            }
            .navigationTitle("재생 필터")
            .inlineTitle()
            .sheetForm()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("취소") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("적용") {
                        player.setFilter(draft)
                        dismiss()
                    }
                }
            }
        }
    }
}
