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
            Toggle("完了にしたものも表示", isOn: $showDone).toggleStyle(.switch).tint(p.accent).font(.caption)
        }
    }
}

struct TodoRow: View {
    @Environment(AppStore.self) private var store
    @Environment(\.palette) private var p
    var item: TodoItem

    var body: some View {
        let done = store.doneIDs.contains(item.id)
        let overdue = item.overdueHint || (item.due.map { $0 < .now } ?? false)
        let soon = item.due.map { $0 < .now.addingTimeInterval(86400) } ?? false
        let color: Color = done ? p.subtle : overdue || soon ? p.alert : p.accent
        HStack(alignment: .top, spacing: 10) {
            Button { withAnimation { store.toggleDone(item.id) } } label: {
                Image(systemName: done ? "checkmark.circle.fill" : "circle").font(.title3).foregroundStyle(done ? .green : color)
            }
            .buttonStyle(.plain).help(done ? "未完了に戻す" : "完了にする")
            Button(action: open) {
                VStack(alignment: .leading, spacing: 3) {
                    HStack(alignment: .firstTextBaseline) {
                        Image(systemName: "book.closed").font(.caption).foregroundStyle(p.subtle)
                        Text(item.title).font(.system(.callout, design: .rounded).weight(.semibold))
                            .foregroundStyle(done ? p.subtle : p.ink).strikethrough(done).multilineTextAlignment(.leading)
                    }
                    if let d = item.detail { Text(d).font(.caption).foregroundStyle(p.subtle).lineLimit(1) }
                    Text(item.reason).font(.caption2).foregroundStyle(overdue && !done ? p.alert : p.subtle)
                }
                .contentShape(Rectangle())
            }.buttonStyle(.plain)
            Spacer()
            if let due = item.due {
                VStack(alignment: .trailing, spacing: 2) {
                    Chip(text: remainingText(due), color: color)
                    Text(due.formatted(.dateTime.month().day().hour().minute().locale(jaLocale))).font(.caption2).foregroundStyle(p.subtle)
                }
            }
        }
        .opacity(done ? 0.6 : 1)
    }

    private func open() {
        store.openInApp(item.url, service: .moodle)
    }
}
