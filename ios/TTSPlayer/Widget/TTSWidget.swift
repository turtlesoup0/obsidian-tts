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
        NowPlayingContent(s: entry.snapshot, compact: family == .systemSmall)
            .containerBackground(.fill.tertiary, for: .widget)
    }
}

/// 위젯 내용. compact = 가장 작은 크기 (버튼 구성은 같고 글자와 간격만 줄인다)
struct NowPlayingContent: View {
    let s: NowPlayingSnapshot
    let compact: Bool

    private var position: String {
        guard s.count > 0 else { return compact ? "TTS" : "출제예상 TTS" }
        return "\(s.index >= 0 ? String(s.index + 1) : "–")/\(s.count)"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: compact ? 6 : 8) {
                if s.isLoading || !compact {
                    Image(systemName: s.isLoading ? "hourglass" : "waveform")
                }
                Text(position)
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                Spacer(minLength: 0)
                Button(intent: CycleRateIntent()) {
                    Text(PlaybackRate.label(s.rate ?? 1))
                        .font(.caption2.weight(.semibold).monospacedDigit())
                        .foregroundStyle((s.rate ?? 1) == 1 ? Color.secondary : Color.accentColor)
                        .fixedSize()
                        .padding(.horizontal, 6)
                        .padding(.vertical, 3)
                        .background(.quaternary, in: Capsule())
                }
                .accessibilityLabel("재생 속도 \(PlaybackRate.label(s.rate ?? 1))")
                Button(intent: ToggleShuffleIntent()) {
                    Image(systemName: "shuffle")
                        .font(.caption.weight(s.isShuffle ? .bold : .regular))
                        .foregroundStyle(s.isShuffle ? Color.accentColor : Color.secondary)
                        .padding(.vertical, 3)
                        .contentShape(Rectangle())
                }
            }
            .font(.caption2)
            .foregroundStyle(.secondary)

            Text(s.title)
                .font(compact ? .subheadline.weight(.semibold) : .headline)
                .lineLimit(compact ? 3 : 2)
                .minimumScaleFactor(0.8)

            Spacer(minLength: 0)

            HStack(spacing: 0) {
                Button(intent: PreviousTrackIntent()) {
                    Image(systemName: "backward.fill")
                        .frame(width: 40, height: 36, alignment: .leading)
                        .contentShape(Rectangle())
                }
                Spacer(minLength: 0)
                Button(intent: TogglePlaybackIntent()) {
                    Image(systemName: s.isPlaying ? "pause.circle.fill" : "play.circle.fill")
                        .font(.system(size: 36))
                }
                Spacer(minLength: 0)
                Button(intent: NextTrackIntent()) {
                    Image(systemName: "forward.fill")
                        .frame(width: 40, height: 36, alignment: .trailing)
                        .contentShape(Rectangle())
                }
            }
            .font(.title3)
        }
        .buttonStyle(.plain)
    }
}

struct TTSPlayerWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: AppConfig.widgetKind, provider: NowPlayingProvider()) { entry in
            NowPlayingWidgetView(entry: entry)
        }
        .configurationDisplayName(AppConfig.widgetName)
        .description("기술사 출제예상 노트를 위젯에서 바로 재생해요.")
        .supportedFamilies([.systemSmall, .systemMedium])
        #if os(iOS)   // Mac 에는 전용 위젯이 있으므로 아이폰 위젯이 앞에 나오지 않게 한다
        .disfavoredLocations([.iPhoneWidgetsOnMac], for: [.systemSmall, .systemMedium])
        #endif
    }
}

@main
struct TTSWidgetBundle: WidgetBundle {
    var body: some Widget {
        TTSPlayerWidget()
    }
}
