import SwiftUI

struct HomeView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.palette) private var p
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        PageScroll(vertical: 22) {
            hero
            SampleBanner()
            Columns {
                // AI を使う人向け：今日のタスク（AI が無い人への案内は、いちばん下に置く）
                if store.prefs.showToday && store.smart.ready { TodayCard() }
                // 出席登録：今日の授業があるとき（授業一覧を読んだあとは、その結果があるとき）
                if showsAttendance { AttendanceCard() }
                if store.prefs.showTodayClasses { todayClasses }
                if leftIsEmpty && store.prefs.showDeadlines { todo }
            } right: {
                if !leftIsEmpty && store.prefs.showDeadlines { todo }
                if store.prefs.showNotices { notices }
                if store.prefs.showMail && store.smart.ready { mailCard }
                if store.prefs.showToday && !store.smart.ready { AIInviteCard(what: "今日のタスク・メールの整理") }
            }
            if let updated = store.lastUpdated {
                Text("最終更新 " + updated.formatted(.dateTime.hour().minute().locale(jaLocale)))
                    .font(.caption).foregroundStyle(p.subtle).frame(maxWidth: .infinity)
            }
        }
    }

    private var showsAttendance: Bool {
        store.prefs.showAttendance && (hasClassToday || !store.attendance.rows.isEmpty || store.attendance.status == .loading)
    }

    /// 左の列に出すものが無いとき（広い窓で左だけ空くのを防ぐため、「やること」を左へ移す）
    private var leftIsEmpty: Bool {
        !(store.prefs.showToday && store.smart.ready) && !showsAttendance && !store.prefs.showTodayClasses
    }

    private var hasClassToday: Bool {
        guard let tt = store.campus.value?.timetable else { return false }
        return !tt.classes(on: Timetable.dayChar(for: .now)).isEmpty
    }

    private var greeting: String {
        switch Calendar.current.component(.hour, from: .now) {
        case 4..<11: "おはようございます"
        case 11..<17: "こんにちは"
        default: "こんばんは"
        }
    }

    private var hero: some View {
        ZStack(alignment: .bottomLeading) {
            if let img = Artwork.image(scheme == .dark ? "hero_night" : "hero_day") {
                Image(nsImage: img).resizable().scaledToFill()
                    .frame(height: 170).frame(maxWidth: .infinity).clipped()
            } else {
                p.tint.frame(height: 170)
            }
            LinearGradient(colors: [.clear, p.ink.opacity(0.55)], startPoint: .center, endPoint: .bottom)
            HStack(alignment: .bottom) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(greeting).font(.system(.callout, design: .rounded)).foregroundStyle(.white.opacity(0.9))
                    Text(Date.now.formatted(.dateTime.month().day().weekday(.wide).locale(jaLocale)))
                        .font(.system(size: 26, weight: .bold, design: .rounded)).foregroundStyle(.white)
                    Text(store.config.universityName).font(.system(.caption, design: .rounded)).foregroundStyle(.white.opacity(0.85))
                }
                Spacer()
                RefreshButton()
            }
            .padding(16)
        }
        .frame(height: 170)
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .shadow(color: p.accent.opacity(0.18), radius: 16, y: 8)
    }

    private var todayClasses: some View {
        let day = Timetable.dayChar(for: .now)
        return Card(title: "今日の授業", symbol: "clock", trailing: "\(day)曜日") {
            StateContent(state: store.campus, service: .campus) { snap in
                if let tt = snap.timetable {
                    let today = tt.classes(on: day)
                    if today.isEmpty {
                        StatusMessage(kind: .info, message: "今日の授業はありません。ゆっくり休んでね。")
                    } else {
                        ForEach(Array(today.enumerated()), id: \.offset) { _, c in ClassCell(period: c.period, text: c.text, day: day) }
                    }
                } else {
                    StatusMessage(kind: .info, message: "時間割を読み取れていません。Campus Squareのページで確認してください。")
                }
            }
            Button("Campus Squareの時間割へ") { store.openInApp(SafeURL.https(store.config.campusSquare.timetable), service: .campus) }
                .buttonStyle(SoftButtonStyle())
        }
    }

    private var todo: some View {
        Group {
            // Windows 版と同じ：読み込み中で、まだ1件も無いときだけ「読み込み中」
            if store.moodle.isLoading && store.todos().isEmpty {
                Card(title: "やること（まだできていないこと）", symbol: "checklist") {
                    StatusMessage(kind: .loading, message: "Moodleから読み込み中…")
                }
            } else {
                VStack(spacing: 8) {
                    TodoCard(limit: 6, thisWeek: true)
                    if case .failed(let m) = store.moodle { StatusMessage(kind: .error, message: "Moodle：" + m, retry: true, loginService: .moodle) }
                    if case .notConfigured(let m) = store.moodle { StatusMessage(kind: .notConfigured, message: "Moodle：" + m, settings: true, loginService: .moodle) }
                }
            }
        }
    }

    /// 大学メール（AI を使えるときだけ）：学校からの未読・要対応
    private var mailCard: some View {
        Card(title: "大学メール", symbol: "envelope", trailing: store.smart.mail.value.map { "未読 \($0.unreadCount)" }) {
            switch store.smart.mailView {
            case .loading: StatusMessage(kind: .loading, message: "メールから読み込み中…")
            case .failed(let m): StatusMessage(kind: .error, message: m, retry: true)
            case .notConfigured(let m): StatusMessage(kind: .notConfigured, message: m, settings: true, settingsTab: .ai)
            case .loaded(let snap):
                let school = snap.messages.filter { $0.isFromSchool && ($0.unread || [.action, .classChange].contains($0.ai?.category)) }
                if school.isEmpty {
                    StatusMessage(kind: .info, message: "大学からの未読・要対応メールはありません。")
                } else {
                    Text("学校から届いていること").font(.system(.subheadline, design: .rounded).weight(.semibold)).foregroundStyle(p.ink)
                    ForEach(school.prefix(4)) { MailRow(mail: $0) }
                }
            }
            Button("メールをすべて見る") { store.selection = .mail }.buttonStyle(SoftButtonStyle())
        }
    }

    /// 提出済み・回答済みの課題についての通知を除いた Moodle の通知
    private var activeNotices: [MoodleNotice] {
        (store.moodle.value?.notices ?? []).filter { !$0.status.isDone }
    }

    private var notices: some View {
        Card(title: "大学からのお知らせ", symbol: "megaphone") {
            // 提出済み・回答済みの課題についての通知は出さない
            if let m = store.moodle.value, !activeNotices.isEmpty {
                HStack {
                    Text("Moodleの通知").font(.system(.subheadline, design: .rounded).weight(.semibold)).foregroundStyle(p.ink)
                    if m.unreadCount > 0 { Chip(text: "未読 \(m.unreadCount)", color: p.accent) }
                }
                ForEach(activeNotices.prefix(3)) { n in
                    Button { store.openInApp(n.url ?? store.config.moodleNotifications, service: .moodle) } label: {
                        NoticeLine(text: n.subject).opacity(n.read ? 0.6 : 1)
                    }.buttonStyle(.plain)
                }
            }
            StateContent(state: store.campus, service: .campus) { snap in
                let important = snap.portlets.flatMap(\.lines).filter(Importance.isImportant)
                let cancelRows = (snap.cancellations?.rows ?? []).map {
                    ChangeList.isList(snap.cancellations) ? ChangeList.line($0) : $0.filter { !$0.isEmpty }.joined(separator: " ")
                }
                if important.isEmpty && cancelRows.isEmpty && snap.portlets.isEmpty {
                    StatusMessage(kind: .info, message: "新しいお知らせは見つかりませんでした。")
                } else {
                    Text("Campus Square").font(.system(.subheadline, design: .rounded).weight(.semibold)).foregroundStyle(p.ink)
                    ForEach(Array((cancelRows.prefix(3) + important.prefix(5)).enumerated()), id: \.offset) { _, l in NoticeLine(text: l) }
                    if important.isEmpty && cancelRows.isEmpty {
                        ForEach(Array(snap.portlets.flatMap(\.lines).prefix(4).enumerated()), id: \.offset) { _, l in NoticeLine(text: l) }
                    }
                    Button("Campus Squareのお知らせを見る") { store.selection = .campusSquare; store.campusMode = .summary }
                        .buttonStyle(SoftButtonStyle())
                }
            }
        }
    }
}
