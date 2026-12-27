// ServerClient.swift — tts-proxy 통신 + 로컬 오디오 캐시
//
// 오디오 해결 순서 (옵시디언 audio-cache-resolver 와 같은 원칙):
//   1) 기기 디스크 캐시 (Caches/audio/<cacheKey>.mp3)
//   2) 서버 공유 캐시  GET /api/cache/<cacheKey>   ← 옵시디언이 만든 것을 그대로 재사용
//   3) 합성           POST /api/tts-stream {text, voice}
//      → 결과를 PUT /api/cache/<cacheKey> 로 되돌려 옵시디언도 재사용하게 한다

import Foundation

enum TTSError: LocalizedError {
    case noServer
    case http(Int)
    case badAudio

    var errorDescription: String? {
        switch self {
        case .noServer: return "서버에 연결할 수 없어요. Tailscale 연결이나 서버 주소를 확인해 주세요."
        case .http(let code): return "서버 오류 (HTTP \(code))"
        case .badAudio: return "받은 오디오가 비어 있거나 손상됐어요."
        }
    }
}

@MainActor
final class ServerClient {
    static let shared = ServerClient()

    private static let maxAudioCacheBytes: Int64 = 500 * 1024 * 1024

    private let session: URLSession
    private var baseURL: URL?
    let deviceId: String

    private init() {
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 20
        cfg.timeoutIntervalForResource = 200
        cfg.urlCache = nil                       // ETag 는 직접 처리
        cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
        session = URLSession(configuration: cfg)

        let defaults = UserDefaults.standard
        if let saved = defaults.string(forKey: "deviceId") {
            deviceId = saved
        } else {
            #if os(macOS)
            let prefix = "macOSWidget-"
            #else
            let prefix = "iOSWidget-"
            #endif
            let id = prefix + UUID().uuidString.prefix(8).lowercased()
            defaults.set(id, forKey: "deviceId")
            deviceId = id
        }
    }

    // MARK: - 서버 선택

    private var candidates: [String] {
        var list = AppConfig.defaultServers
        if let custom = UserDefaults.standard.string(forKey: AppConfig.serverURLKey)?
            .trimmingCharacters(in: .whitespacesAndNewlines), !custom.isEmpty {
            list.removeAll { $0 == custom }
            list.insert(custom, at: 0)
        }
        return list
    }

    /// 네트워크가 바뀌었거나 요청이 실패하면 다시 고르도록 초기화
    func resetServer() { baseURL = nil }

    private func resolveBase() async throws -> URL {
        if let baseURL { return baseURL }
        for candidate in candidates {
            guard let url = URL(string: candidate.hasSuffix("/") ? String(candidate.dropLast()) : candidate) else { continue }
            var req = URLRequest(url: url.appendingPathComponent("health"))
            req.timeoutInterval = 3
            if let result = try? await session.data(for: req),
               (result.1 as? HTTPURLResponse)?.statusCode == 200 {
                baseURL = url
                return url
            }
        }
        throw TTSError.noServer
    }

    // MARK: - 재생목록

    private static var supportDir: URL {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private static var playlistFile: URL { supportDir.appendingPathComponent("playlist.json") }

    func loadCachedPlaylist() -> Playlist? {
        guard let data = try? Data(contentsOf: Self.playlistFile) else { return nil }
        return try? JSONDecoder().decode(Playlist.self, from: data)
    }

    /// 변경 없으면 nil (304)
    func fetchPlaylist(etag: String?) async throws -> Playlist? {
        let base = try await resolveBase()
        var req = URLRequest(url: base.appendingPathComponent("api/playlist"))
        if let etag { req.setValue("\"\(etag)\"", forHTTPHeaderField: "If-None-Match") }
        let (data, resp) = try await session.data(for: req)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if code == 304 { return nil }
        guard code == 200 else { throw TTSError.http(code) }
        let playlist = try JSONDecoder().decode(Playlist.self, from: data)
        try? data.write(to: Self.playlistFile, options: .atomic)
        return playlist
    }

    // MARK: - 재생 위치 (옵시디언과 공유, SSE 로 다른 기기에 전파됨)

    func fetchPosition() async throws -> PlaybackPosition {
        let base = try await resolveBase()
        var req = URLRequest(url: base.appendingPathComponent("api/playback-position"))
        req.timeoutInterval = 5
        let (data, resp) = try await session.data(for: req)
        guard (resp as? HTTPURLResponse)?.statusCode == 200 else {
            throw TTSError.http((resp as? HTTPURLResponse)?.statusCode ?? 0)
        }
        return try JSONDecoder().decode(PlaybackPosition.self, from: data)
    }

    func savePosition(index: Int, item: PlaylistItem) async {
        guard let base = try? await resolveBase() else { return }
        var req = URLRequest(url: base.appendingPathComponent("api/playback-position"))
        req.httpMethod = "PUT"
        req.timeoutInterval = 5
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let body: [String: Any] = [
            "lastPlayedIndex": index,
            "notePath": item.notePath,
            "noteTitle": item.title,
            "deviceId": deviceId
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        _ = try? await session.data(for: req)
    }

    // MARK: - 오디오

    private static var audioDir: URL {
        let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("audio", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    func localAudioURL(for item: PlaylistItem) -> URL {
        Self.audioDir.appendingPathComponent(item.cacheKey + ".mp3")
    }

    func hasLocalAudio(_ item: PlaylistItem) -> Bool {
        FileManager.default.fileExists(atPath: localAudioURL(for: item).path)
    }

    /// 재생 가능한 로컬 파일 URL 을 돌려준다 (필요하면 다운로드/합성)
    func audioFile(for item: PlaylistItem) async throws -> URL {
        let local = localAudioURL(for: item)
        if FileManager.default.fileExists(atPath: local.path) { return local }

        let base = try await resolveBase()
        let cacheURL = base.appendingPathComponent("api/cache").appendingPathComponent(item.cacheKey)

        // 2) 서버 공유 캐시
        let (cached, cacheResp) = try await session.data(from: cacheURL)
        if (cacheResp as? HTTPURLResponse)?.statusCode == 200, Self.looksLikeAudio(cached) {
            try cached.write(to: local, options: .atomic)
            pruneAudioCache()
            return local
        }

        // 3) 합성 (CosyVoice 등 로컬 추론은 오래 걸릴 수 있음)
        var synth = URLRequest(url: base.appendingPathComponent("api/tts-stream"))
        synth.httpMethod = "POST"
        synth.timeoutInterval = 190
        synth.setValue("application/json", forHTTPHeaderField: "Content-Type")
        synth.httpBody = try JSONSerialization.data(withJSONObject: [
            "text": item.text, "voice": AppConfig.voice, "rate": 1.0
        ])
        let (audio, synthResp) = try await session.data(for: synth)
        let code = (synthResp as? HTTPURLResponse)?.statusCode ?? 0
        guard code == 200 else { throw TTSError.http(code) }
        guard Self.looksLikeAudio(audio) else { throw TTSError.badAudio }
        try audio.write(to: local, options: .atomic)
        pruneAudioCache()

        // 옵시디언과 공유 (실패해도 재생에는 영향 없음)
        var put = URLRequest(url: cacheURL)
        put.httpMethod = "PUT"
        put.setValue("audio/mpeg", forHTTPHeaderField: "Content-Type")
        _ = try? await session.upload(for: put, from: audio)

        return local
    }

    /// 옵시디언 캐시 오염 검사와 같은 기준 (1000바이트 미만은 에러 페이지 등으로 간주)
    private static func looksLikeAudio(_ data: Data) -> Bool {
        data.count >= 1000
    }

    /// 오래된 파일부터 지워 디스크 캐시를 상한 이하로 유지
    private func pruneAudioCache() {
        let fm = FileManager.default
        let keys: [URLResourceKey] = [.fileSizeKey, .contentModificationDateKey]
        guard let files = try? fm.contentsOfDirectory(at: Self.audioDir, includingPropertiesForKeys: keys) else { return }
        var entries: [(url: URL, size: Int64, date: Date)] = files.compactMap { url -> (url: URL, size: Int64, date: Date)? in
            guard let v = try? url.resourceValues(forKeys: Set(keys)) else { return nil }
            return (url, Int64(v.fileSize ?? 0), v.contentModificationDate ?? .distantPast)
        }
        var total = entries.reduce(Int64(0)) { $0 + $1.size }
        guard total > Self.maxAudioCacheBytes else { return }
        entries.sort { $0.date < $1.date }
        for entry in entries where total > Self.maxAudioCacheBytes {
            try? fm.removeItem(at: entry.url)
            total -= entry.size
        }
    }

    func clearAudioCache() {
        try? FileManager.default.removeItem(at: Self.audioDir)
    }
}
