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
    /// Mac 은 '아이폰 위젯 비추기' 와 섞이지 않게 식별자와 이름을 따로 쓴다 (비춘 위젯은 아이폰에서 재생된다)
    #if os(macOS)
    static let widgetKind = "TTSPlayerWidgetMac"
    static let widgetName = "출제예상 TTS (Mac)"
    #else
    static let widgetKind = "TTSPlayerWidget"
    static let widgetName = "출제예상 TTS"
    #endif
    /// 설정 화면(@AppStorage)과 ServerClient 가 같이 쓰는 사용자 지정 서버 주소 키
    static let serverURLKey = "serverURL"
}

/// 재생 방식: 순서대로 / 랜덤 (한 바퀴 돌 때까지 중복 없이 섞음)
enum PlaybackMode: String, Codable {
    case sequential
    case shuffle
}

/// 재생 속도 배율. 위젯 버튼은 이 순서로 돌아간다.
enum PlaybackRate {
    static let all: [Float] = [0.75, 1, 1.25, 1.5, 1.75, 2]

    static func label(_ rate: Float) -> String {
        rate.formatted(.number.precision(.fractionLength(0...2))) + "배"
    }

    static func next(after rate: Float) -> Float {
        all.first { $0 > rate } ?? all[0]
    }
}

struct PlaylistItem: Codable, Hashable {
    let title: String
    let notePath: String
    let cacheKey: String
    let text: String
    /// 명시 태그 (#출제예상, #135관 …). 구 서버/게시 모듈이면 nil
    let tags: [String]?
    /// 옵시디언 현재 카테고리 필터 목록에서의 번호. 목록에 없으면 -1, 구 목록이면 nil
    let obsIndex: Int?
}

/// 필터 방식
enum FilterSource: String, Codable, CaseIterable {
    case obsidian   // 옵시디언 TTS 노트에서 고른 목록 그대로
    case all        // 정보 관리 기술사 전체
    case custom     // 옵시디언과 같은 기준으로 직접 선택
}

/// 옵시디언 category-filter.js 와 같은 기준:
///   도메인(폴더) AND (기출 회차 | 모의 연도 | 출제예상 | 기본토픽 | 법_제도_가이드 | 암기노트)
///   도메인만 고르면 그 도메인 전체, 아무것도 안 고르면 빈 결과.
struct PlaylistFilter: Codable, Equatable {
    static let root = "1_Project/정보 관리 기술사/"

    var source: FilterSource = .obsidian
    var domain: String = ""          // "" = 전체 도메인
    var gichul = false
    var gichulStart = 130
    var gichulEnd = 138
    var mock = false
    var mockYears: [Int] = []
    var expected = false             // #출제예상
    var basic = false                // #기본토픽
    var lawGuide = false             // #법_제도_가이드
    var memo = false                 // #암기노트

    var hasCategory: Bool { gichul || mock || expected || basic || lawGuide || memo }

    static func domain(of item: PlaylistItem) -> String? {
        guard item.notePath.hasPrefix(root) else { return nil }
        let rest = item.notePath.dropFirst(root.count)
        guard let slash = rest.firstIndex(of: "/") else { return nil }
        return String(rest[..<slash])
    }

    /// Dataview 태그 쿼리처럼 하위 태그(#출제예상/xxx)도 포함
    private static func has(_ tags: [String], _ tag: String) -> Bool {
        tags.contains { $0 == tag || $0.hasPrefix(tag + "/") }
    }

    func matches(_ item: PlaylistItem) -> Bool {
        switch source {
        case .all:
            return true
        case .obsidian:
            return (item.obsIndex ?? 0) >= 0      // obsIndex 없는 구 목록은 전부 옵시디언 목록
        case .custom:
            break
        }
        if !domain.isEmpty, Self.domain(of: item) != domain { return false }
        guard hasCategory else { return !domain.isEmpty }
        let tags = item.tags ?? []
        if gichul {
            let lo = min(gichulStart, gichulEnd), hi = max(gichulStart, gichulEnd)
            for n in lo...hi where Self.has(tags, "#\(n)관") || Self.has(tags, "#\(n)응") { return true }
        }
        if mock {
            for y in mockYears where Self.has(tags, "#\(y)모의") { return true }
        }
        if expected, Self.has(tags, "#출제예상") { return true }
        if basic, Self.has(tags, "#기본토픽") { return true }
        if lawGuide, Self.has(tags, "#법_제도_가이드") { return true }
        if memo, Self.has(tags, "#암기노트") { return true }
        return false
    }

    var summary: String {
        switch source {
        case .obsidian: return "옵시디언 필터"
        case .all: return "전체"
        case .custom:
            var parts: [String] = []
            if !domain.isEmpty { parts.append(domain) }
            if gichul { parts.append("기출 \(min(gichulStart, gichulEnd))~\(max(gichulStart, gichulEnd))") }
            if mock, !mockYears.isEmpty { parts.append("모의 " + mockYears.sorted().map(String.init).joined(separator: ",")) }
            if expected { parts.append("출제예상") }
            if basic { parts.append("기본토픽") }
            if lawGuide { parts.append("법·제도·가이드") }
            if memo { parts.append("암기노트") }
            return parts.isEmpty ? "조건 없음" : parts.joined(separator: " · ")
        }
    }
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
    var isShuffle: Bool = false
    var rate: Float?          // 이전 버전이 저장한 값에는 없다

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
