// TTSPlayerApp.swift — 앱 진입점 + 화면
// 주 사용 경로는 위젯이고, 앱 화면은 목록에서 골라 듣기·서버 설정용이다.

import SwiftUI

@main
struct TTSPlayerApp: App {
    var body: some Scene {
        WindowGroup {
            ContentView()
        }
    }
}

@MainActor
struct ContentView: View {
    @ObservedObject private var player = PlayerController.shared
    @State private var search = ""
    @State private var showSettings = false

    private var rows: [(offset: Int, element: PlaylistItem)] {
        let all = Array(player.playlist.enumerated())
        let q = search.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return all }
        return all.filter { $0.element.title.localizedCaseInsensitiveContains(q) }
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                nowPlaying
                    .padding()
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
                        }
                    }
                }
                .listStyle(.plain)
            }
            .navigationTitle("출제예상 TTS")
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $search, prompt: "토픽 검색")
            .refreshable { await player.refreshPlaylist(force: true) }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { showSettings = true } label: { Image(systemName: "gearshape") }
                }
            }
            .sheet(isPresented: $showSettings) { SettingsView() }
            .task { await player.refreshPlaylist(force: true) }
        }
    }

    private var nowPlaying: some View {
        VStack(spacing: 10) {
            if player.playlist.indices.contains(player.index) {
                Text("\(player.index + 1) / \(player.playlist.count)")
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(.secondary)
                Text(player.playlist[player.index].title)
                    .font(.headline)
                    .multilineTextAlignment(.center)
                    .lineLimit(3)
            } else {
                Text("재생목록 없음").font(.headline)
            }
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
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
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
                    Text("서버 캐시는 그대로 두고 이 아이폰에 받아 둔 오디오만 지워요. 최대 500MB까지 자동 정리돼요.")
                }
            }
            .navigationTitle("설정")
            .navigationBarTitleDisplayMode(.inline)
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
