// TTSWidget.swift — 홈 화면 위젯 (iOS 17+ 인터랙티브)
// 버튼은 AudioPlaybackIntent 라 앱을 열지 않고 백그라운드에서 재생된다.
// 표시 내용은 앱이 App Group 에 저장한 NowPlayingSnapshot 을 읽어 그린다.

import AppIntents
import SwiftUI
import WidgetKit

struct NowPlayingEntry: TimelineEntry {
    let date: Date
    let snapshot: NowPlayingSnapshot
}

struct NowPlayingProvider: TimelineProvider {
    func placeholder(in context: Context) -> NowPlayingEntry {
        NowPlayingEntry(date: .now, snapshot: NowPlayingSnapshot(
            title: "TPM (Trusted Platform Module)", index: 0, count: 2000,
            isPlaying: false, isLoading: false, updatedAt: .now
        ))
    }

    func getSnapshot(in context: Context, completion: @escaping (NowPlayingEntry) -> Void) {
        completion(NowPlayingEntry(date: .now, snapshot: .load()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<NowPlayingEntry>) -> Void) {
        // 앱이 상태 변화 때마다 reloadTimelines 를 부르므로 주기 갱신은 필요 없다
        completion(Timeline(entries: [NowPlayingEntry(date: .now, snapshot: .load())], policy: .never))
    }
}

struct NowPlayingWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: NowPlayingEntry

    var body: some View {
        let s = entry.snapshot
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 4) {
                Image(systemName: s.isLoading ? "hourglass" : "waveform")
                Text(s.count > 0 ? "\(s.index + 1) / \(s.count)" : "출제예상 TTS")
                    .monospacedDigit()
                Spacer(minLength: 0)
            }
            .font(.caption2)
            .foregroundStyle(.secondary)

            Text(s.title)
                .font(family == .systemSmall ? .subheadline.weight(.semibold) : .headline)
                .lineLimit(family == .systemSmall ? 3 : 2)
                .minimumScaleFactor(0.8)

            Spacer(minLength: 0)

            HStack {
                if family != .systemSmall {
                    Button(intent: PreviousTrackIntent()) {
                        Image(systemName: "backward.fill")
                    }
                    Spacer()
                }
                Button(intent: TogglePlaybackIntent()) {
                    Image(systemName: s.isPlaying ? "pause.circle.fill" : "play.circle.fill")
                        .font(.system(size: 34))
                }
                Spacer()
                Button(intent: NextTrackIntent()) {
                    Image(systemName: "forward.fill")
                }
            }
            .font(.title3)
            .buttonStyle(.plain)
        }
        .containerBackground(.fill.tertiary, for: .widget)
    }
}

struct TTSPlayerWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: AppConfig.widgetKind, provider: NowPlayingProvider()) { entry in
            NowPlayingWidgetView(entry: entry)
        }
        .configurationDisplayName("출제예상 TTS")
        .description("기술사 출제예상 노트를 위젯에서 바로 재생해요.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

@main
struct TTSWidgetBundle: WidgetBundle {
    var body: some Widget {
        TTSPlayerWidget()
    }
}
