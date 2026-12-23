import SwiftUI

/// やること（Moodleの未完了）
struct TodoCard: View {
    @Environment(AppStore.self) private var store
    @Environment(\.palette) private var p
    var limit = 30
    /// ホーム：今週の分だけ（受付開始前・あと8日以上先は出さない）
    var thisWeek = false
    @State private var showDone = false

    var body: some View {
        let all = store.todos(includeDone: showDone, thisWeek: thisWeek)
        let later = thisWeek ? store.todos(includeDone: showDone).count - all.count : 0
        let hot = all.filter { !store.doneIDs.contains($0.id) && ($0.overdueHint || ($0.due.map { $0 < .now.addingTimeInterval(86400) } ?? false)) }.count
        Card(title: "やること（まだできていないこと）", symbol: "checklist",
             tint: hot > 0 ? p.alert : nil, trailing: "\(all.count)件") {
            if hot > 0 {
                Label("期限切れ・24時間以内が \(hot) 件", systemImage: "exclamationmark.circle.fill")
                    .font(.system(.callout, design: .rounded).weight(.bold)).foregroundStyle(p.alert)
            }
            if all.isEmpty {
                StatusMessage(kind: .info, message: "今のところ、やることは見つかっていません。")
            }
            ForEach(all.prefix(limit)) { TodoRow(item: $0) }
            if later > 0 {
                Button { store.selection = .moodle; store.moodleMode = .summary } label: {
                    Label("あと8日以上先・受付開始前の課題 \(later)件は、Moodle の「課題・締切」で見られます", systemImage: "clock")
                        .font(.caption).foregroundStyle(p.subtle)
                }.buttonStyle(.plain)
            }
            Toggle("完了にしたものも表示", isOn: $showDone).toggleStyle(SwitchRowStyle()).tint(p.accent).font(.caption)
        }
    }
}

struct TodoRow: View {
    @Environment(AppStore.self) private var store
    @Environment(\.palette) private var p
    var item: TodoItem
    /// 今日のタスクで AI が添えたひとこと
    var tip: String? = nil
    /// 今日の優先タスクの順位（1 から）。付けると、順位と優先度・その理由を出す
    var rank: Int? = nil

    var body: some View {
        let done = store.doneIDs.contains(item.id)
        let overdue = item.overdueHint || (item.due.map { $0 < .now } ?? false)
        let soon = item.due.map { $0 < .now.addingTimeInterval(86400) } ?? false
        let color: Color = done ? p.subtle : overdue || soon ? p.alert : p.accent
        let pr = rank.map { _ in TodayPlan.priority(item.tier) }
        HStack(alignment: .top, spacing: 10) {
            if let rank, let pr {
                Text("\(rank)").font(.system(.caption, design: .rounded).weight(.heavy)).foregroundStyle(.white)
                    .frame(width: 22, height: 22).background(priorityColor(pr.level), in: Circle())
                    .help("今日の優先順位 \(rank)")
            }
            Button { withAnimation { store.toggleDone(item.id) } } label: {
                Image(systemName: done ? "checkmark.circle.fill" : "circle").font(.title3).foregroundStyle(done ? p.ok : color)
            }
            .buttonStyle(.plain).help(done ? "未完了に戻す" : "完了にする")
            .accessibilityLabel("\(item.title)を\(done ? "未完了に戻す" : "完了にする")")
            Button(action: open) {
                VStack(alignment: .leading, spacing: 3) {
                    if let pr {
                        HStack(spacing: 6) {
                            Chip(text: pr.label, color: priorityColor(pr.level))
                            Text(pr.why).font(.caption2).foregroundStyle(p.subtle)
                        }
                    }
                    HStack(alignment: .firstTextBaseline) {
                        Image(systemName: item.source == .mail ? "envelope" : "book.closed").font(.caption).foregroundStyle(p.subtle)
                        Text(item.title).font(.system(.callout, design: .rounded).weight(.semibold))
                            .foregroundStyle(done ? p.subtle : p.ink).strikethrough(done).multilineTextAlignment(.leading)
                    }
                    if let d = item.detail { Text(d).font(.caption).foregroundStyle(p.subtle).lineLimit(1) }
                    Text(item.reason).font(.caption2).foregroundStyle(overdue && !done ? p.alert : p.subtle)
                    if let tip { Label(tip, systemImage: "sparkles").font(.caption).foregroundStyle(p.accent) }
                }
                .contentShape(Rectangle())
            }.buttonStyle(.plain)
            Spacer()
            VStack(alignment: .trailing, spacing: 2) {
                if let due = item.due {
                    Chip(text: remainingText(due), color: color)
                    Text(due.formatted(.dateTime.month().day().hour().minute().locale(jaLocale))).font(.caption2).foregroundStyle(p.subtle)
                }
                if !done, let u = item.url, store.taskAskable(item) {
                    Button { store.askTask(u) } label: { Label("取りかかり方", systemImage: "sparkles").font(.caption2) }
                        .buttonStyle(SoftButtonStyle()).help("課題のページを開いて、AI に取りかかり方を聞きます")
                }
            }
        }
        .opacity(done ? 0.6 : 1)
    }

    /// 優先度の色（Windows 版 PRIORITY_COLOR と同じ）
    private func priorityColor(_ level: String) -> Color {
        switch level {
        case "top": p.alert
        case "high": p.warn
        case "mid": p.accent
        default: p.subtle
        }
    }

    private func open() {
        if item.source == .mail { if let u = item.url { NSWorkspace.shared.open(u) } }
        else { store.openInApp(item.url ?? store.config.moodleUpcoming, service: .moodle) }
    }
}
