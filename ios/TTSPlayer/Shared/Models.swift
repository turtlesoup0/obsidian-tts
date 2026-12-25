// Models.swift — 앱·위젯 공용 모델과 공유 상태
// 서버 계약: tts-proxy /api/playlist, /api/playback-position, /api/cache/<key>, /api/tts-stream

import Foundation

enum AppConfig {
    /// 앱·위젯이 같이 쓰는 App Group. project.yml 의 entitlements 와 반드시 같아야 함.
    static let appGroup = "group.com.turtlesoup0.ttsplayer"
    /// 서버 후보 (앞에서부터 /health 3초 프로브). 설정 화면의 사용자 지정 주소가 맨 앞에 붙는다.
    static let defaultServers = [
        "http://100.107.208.106:5051",   // Tailscale 직결 (기본)
        "https://tts.tech-insight.org"   // Cloudflare Tunnel (외부망, 100초 응답 제한)
    ]
    /// 옵시디언 tts-engine 의 synthesize 와 같은 값
    static let voice = "ko-KR-SunHiNeural"
    static let widgetKind = "TTSPlayerWidget"
    /// 설정 화면(@AppStorage)과 ServerClient 가 같이 쓰는 사용자 지정 서버 주소 키
    static let serverURLKey = "serverURL"
}

struct PlaylistItem: Codable, Hashable {
    let title: String
    let notePath: String
    let cacheKey: String
    let text: String
}

struct Playlist: Codable {
    let items: [PlaylistItem]
    let etag: String?
    let count: Int?
    let updatedAt: Int64?
}

struct PlaybackPosition: Codable {
    let lastPlayedIndex: Int
    let notePath: String?
    let noteTitle: String?
    let timestamp: Int64?
    let deviceId: String?
}

/// 위젯 표시용 스냅샷. 앱이 상태가 바뀔 때마다 App Group UserDefaults 에 저장하고 위젯을 갱신한다.
struct NowPlayingSnapshot: Codable, Equatable {
    var title: String
    var index: Int
    var count: Int
    var isPlaying: Bool
    var isLoading: Bool
    var updatedAt: Date

    static let empty = NowPlayingSnapshot(
        title: "재생목록 없음", index: -1, count: 0,
        isPlaying: false, isLoading: false, updatedAt: .distantPast
    )

    private static let storageKey = "nowPlaying"

    static var sharedDefaults: UserDefaults {
        UserDefaults(suiteName: AppConfig.appGroup) ?? .standard
    }

    static func load() -> NowPlayingSnapshot {
        guard let data = sharedDefaults.data(forKey: storageKey),
              let snap = try? JSONDecoder().decode(NowPlayingSnapshot.self, from: data) else {
            return .empty
        }
        return snap
    }

    func save() {
        if let data = try? JSONEncoder().encode(self) {
            Self.sharedDefaults.set(data, forKey: Self.storageKey)
        }
    }
}
