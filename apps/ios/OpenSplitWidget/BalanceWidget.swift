import SwiftUI
import WidgetKit

/// Home screen and lock screen widget: what you owe and are owed. It reads the
/// snapshot the app writes to the shared App Group, so it needs no network.
struct BalanceEntry: TimelineEntry {
    let date: Date
    let snapshot: WidgetSnapshot?
}

struct BalanceProvider: TimelineProvider {
    func placeholder(in context: Context) -> BalanceEntry {
        BalanceEntry(date: Date(), snapshot: WidgetSnapshot(lines: [.init(currency: "USD", exponent: 2, owe: 1250, owed: 4800)], updatedAt: Date()))
    }

    func getSnapshot(in context: Context, completion: @escaping (BalanceEntry) -> Void) {
        completion(context.isPreview ? placeholder(in: context) : BalanceEntry(date: Date(), snapshot: WidgetSnapshot.load()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<BalanceEntry>) -> Void) {
        // The app reloads the widget after every change; this is only a fallback.
        let entry = BalanceEntry(date: Date(), snapshot: WidgetSnapshot.load())
        completion(Timeline(entries: [entry], policy: .after(Date().addingTimeInterval(3600))))
    }
}

struct BalanceWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: BalanceEntry

    var body: some View {
        if let snapshot = entry.snapshot {
            let lines = Array(snapshot.lines.prefix(family == .systemSmall ? 1 : 3))
            if lines.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    Text(Brand.name).font(.caption.weight(.semibold)).foregroundStyle(Brand.primary)
                    Spacer()
                    Text("All settled up").font(.headline)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            } else if family == .accessoryRectangular {
                VStack(alignment: .leading) {
                    Text(Brand.name).font(.caption2.weight(.semibold))
                    ForEach(lines, id: \.currency) { line in
                        Text("Owed \(formatMinor(line.owed, line.currency, exponent: line.exponent))")
                        Text("Owe \(formatMinor(line.owe, line.currency, exponent: line.exponent))")
                    }
                }
            } else {
                VStack(alignment: .leading, spacing: 6) {
                    Text(Brand.name).font(.caption.weight(.semibold)).foregroundStyle(Brand.primary)
                    Spacer(minLength: 0)
                    ForEach(lines, id: \.currency) { line in
                        HStack(alignment: .firstTextBaseline) {
                            VStack(alignment: .leading, spacing: 0) {
                                Text("You are owed").font(.caption2).foregroundStyle(.secondary)
                                Text(formatMinor(line.owed, line.currency, exponent: line.exponent))
                                    .font(.headline.monospacedDigit()).foregroundStyle(Brand.owed)
                                    .minimumScaleFactor(0.6).lineLimit(1)
                            }
                            if family != .systemSmall { Spacer() }
                            if family != .systemSmall {
                                VStack(alignment: .trailing, spacing: 0) {
                                    Text("You owe").font(.caption2).foregroundStyle(.secondary)
                                    Text(formatMinor(line.owe, line.currency, exponent: line.exponent))
                                        .font(.headline.monospacedDigit()).foregroundStyle(Brand.owe)
                                        .minimumScaleFactor(0.6).lineLimit(1)
                                }
                            }
                        }
                        if family == .systemSmall {
                            VStack(alignment: .leading, spacing: 0) {
                                Text("You owe").font(.caption2).foregroundStyle(.secondary)
                                Text(formatMinor(line.owe, line.currency, exponent: line.exponent))
                                    .font(.headline.monospacedDigit()).foregroundStyle(Brand.owe)
                                    .minimumScaleFactor(0.6).lineLimit(1)
                            }
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        } else {
            VStack(alignment: .leading) {
                Text(Brand.name).font(.caption.weight(.semibold)).foregroundStyle(Brand.primary)
                Spacer()
                Text("Open the app to see your balance.").font(.caption)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

struct BalanceWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "balance", provider: BalanceProvider()) { entry in
            BalanceWidgetView(entry: entry)
                .containerBackground(.fill.tertiary, for: .widget)
                .widgetURL(URL(string: "\(Brand.urlScheme)://home"))
        }
        .configurationDisplayName("Balance")
        .description("What you owe and what you are owed.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular])
    }
}

@main
struct OpenSplitWidgets: WidgetBundle {
    var body: some Widget {
        BalanceWidget()
    }
}
