import SwiftUI

/// ホームの「出席登録」（Windows 版 app.js の attendanceCard と同じ中身）
struct AttendanceCard: View {
    @Environment(AppStore.self) private var store
    @Environment(\.palette) private var p

    var body: some View {
        let a = store.attendance
        let open = a.rows.filter { !AttendanceRules.isDone($0) && $0.args != nil }.count
        Card(title: "出席登録", symbol: "checkmark.circle", tint: open > 0 ? p.warn : nil,
             trailing: a.rows.isEmpty ? nil : (open > 0 ? "未申告 \(open)件" : "すべて申告済")) {
            switch a.status {
            case .loading: StatusMessage(kind: .loading, message: "出席のサイトで確かめています…")
            case .notConfigured: StatusMessage(kind: .notConfigured, message: a.message ?? "", settings: true)
            case .failed: StatusMessage(kind: .error, message: a.message ?? "")
            default: EmptyView()
            }
            if !a.rows.isEmpty {
                ForEach(Array(a.rows.enumerated()), id: \.offset) { _, r in row(r) }
            } else if a.status == .loaded {
                StatusMessage(kind: .info, message: "今日、出席を申告する授業はありません（授業の時間になると出てきます）。")
            } else if a.status == .idle {
                Text("授業の時間になると、出席のサイトで申告済みかどうかを確かめます。「出席を登録」を押すと、ログインと授業の選択はアプリが行い、番号は開いた画面で選びます。")
                    .font(.caption).foregroundStyle(p.subtle)
            }
            if let t = a.checkedAt {
                Label(t.formatted(.dateTime.hour().minute().locale(jaLocale)) + " に確かめました", systemImage: "clock")
                    .font(.caption).foregroundStyle(p.subtle)
            }
            HStack {
                Button { Task { await a.check() } } label: { Label("出席の状況を確かめる", systemImage: "arrow.clockwise") }
                    .buttonStyle(SoftButtonStyle()).disabled(a.status == .loading)
                Button("出席のページを開く") { store.openInApp(a.url, service: .campus) }
                    .buttonStyle(SoftButtonStyle())
            }
        }
        .tourAnchor("attendance")
    }

    private func row(_ r: AttendanceRow) -> some View {
        let done = AttendanceRules.isDone(r)
        let name = Timetable.split(r.name).title
        return HStack(spacing: 10) {
            Text(r.when).font(.caption).foregroundStyle(p.subtle).lineLimit(1)
            Text(name.isEmpty ? r.name : name).font(.system(.body, design: .rounded).weight(done ? .regular : .semibold))
                .foregroundStyle(done ? p.subtle : p.ink).lineLimit(1).truncationMode(.tail)
            Spacer(minLength: 6)
            if done {
                Chip(text: r.status.isEmpty ? "申告済" : r.status, symbol: "checkmark", color: p.mint)
            } else if let args = r.args {
                Button { store.attendance.open(args) } label: { Label("出席を登録", systemImage: "checkmark.circle") }
                    .buttonStyle(PrimaryButtonStyle())
            } else {
                Chip(text: r.status.isEmpty ? "未申告" : r.status, color: p.warn)
            }
        }
        .padding(.horizontal, 10).padding(.vertical, 8)
        .background(p.tint.opacity(0.5), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}
