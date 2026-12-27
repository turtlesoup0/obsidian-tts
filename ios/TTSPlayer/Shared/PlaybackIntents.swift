// PlaybackIntents.swift — 위젯 버튼용 인텐트 (앱·위젯 양쪽 타깃에 포함)
//
// AudioPlaybackIntent 는 위젯에서 눌려도 시스템이 *앱 프로세스* 를 백그라운드로 띄워
// perform() 을 실행한다 (iOS 17+). 그래서 앱을 열지 않고도 오디오가 재생된다.
// 위젯 타깃에는 PlayerController 가 없으므로 WIDGET_EXTENSION 플래그로 호출부를 뺀다
// (project.yml: 위젯 타깃 SWIFT_ACTIVE_COMPILATION_CONDITIONS 에 WIDGET_EXTENSION).

import AppIntents

struct TogglePlaybackIntent: AudioPlaybackIntent {
    static let title: LocalizedStringResource = "재생/일시정지"

    init() {}

    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        await PlayerController.shared.togglePlayPause()
        #endif
        return .result()
    }
}

struct NextTrackIntent: AudioPlaybackIntent {
    static let title: LocalizedStringResource = "다음 노트"

    init() {}

    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        await PlayerController.shared.next()
        #endif
        return .result()
    }
}

struct PreviousTrackIntent: AudioPlaybackIntent {
    static let title: LocalizedStringResource = "이전 노트"

    init() {}

    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        await PlayerController.shared.previous()
        #endif
        return .result()
    }
}

struct CycleRateIntent: AudioPlaybackIntent {
    static let title: LocalizedStringResource = "재생 속도 바꾸기"

    init() {}

    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        await PlayerController.shared.cycleRate()
        #endif
        return .result()
    }
}

struct ToggleShuffleIntent: AudioPlaybackIntent {
    static let title: LocalizedStringResource = "랜덤 재생 전환"

    init() {}

    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        await PlayerController.shared.toggleMode()
        #endif
        return .result()
    }
}
