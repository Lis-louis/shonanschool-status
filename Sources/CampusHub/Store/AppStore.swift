import Foundation
import Observation
import WebKit

enum AppSection: String, CaseIterable, Identifiable, Hashable {
    case home, calendar, moodle, campusSquare, mail, settings
    var id: String { rawValue }
    var title: String {
        switch self {
        case .home: "ホーム"
        case .calendar: "カレンダー"
        case .moodle: "Moodle"
        case .campusSquare: "Campus Square"
        case .mail: "メール"
        case .settings: "設定"
        }
    }
    var icon: String {
        switch self {
        case .home: "house"
        case .calendar: "calendar"
        case .moodle: "book.closed"
        case .campusSquare: "building.columns"
        case .mail: "envelope"
        case .settings: "slider.horizontal.3"
        }
    }
}

enum ViewMode: Hashable { case summary, browser }

/// 設定の中の見出し（Windows 版 app.js の SETTINGS_TABS と同じ）
enum SettingsTab: String, CaseIterable, Identifiable {
    case login, display, ai, app
    var id: String { rawValue }
    var title: String {
        switch self {
        case .login: "ログイン"
        case .display: "表示・通知"
        case .ai: "AI・メール"
        case .app: "アプリ・詳細"
        }
    }
}

/// 診断ログ（ID・パスワード・ページ内容は記録しない）
struct DiagEntry: Identifiable, Sendable {
    let id = UUID()
    let time: Date
    let service: String
    let message: String
    let ok: Bool
}

@MainActor
@Observable
final class AppStore {
    var selection: AppSection = .home
    var moodleMode: ViewMode = .summary
    var campusMode: ViewMode = .summary
    var settingsTab: SettingsTab = .login

    func openSettings(_ tab: SettingsTab) { settingsTab = tab; selection = .settings }

    var config: UniversityConfig { didSet { save(config, key: Self.configKey) } }
    var prefs: AppPreferences {
        didSet {
            save(prefs, key: Self.prefsKey)
            if prefs.useSampleData != oldValue.useSampleData || prefs.deadlineWindowDays != oldValue.deadlineWindowDays {
                Task { await refresh() }
            }
            if prefs.apiEnabled != oldValue.apiEnabled || prefs.apiLAN != oldValue.apiLAN || prefs.apiPort != oldValue.apiPort {
                applyAPI()
            }
            if prefs.aiEnabled != oldValue.aiEnabled { assist.apply() }
            if prefs.aiPinned != oldValue.aiPinned { assist.applyPinned() }
            if prefs.notificationsEnabled != oldValue.notificationsEnabled || prefs.notifyHoursBefore != oldValue.notifyHoursBefore {
                Task { await updateNotifications() }
            }
        }
    }

    var moodle: LoadState<MoodleSnapshot> = .loading
    var campus: LoadState<CampusSnapshot> = .loading
    /// 起動の演出を出しているか（起動につき一度だけ。ウィンドウを開き直しても出さない）
    var introVisible = false
    var lastUpdated: Date?
    var isRefreshing = false
    var toast: String? { didSet { undoDoneID = nil } }
    /// 「完了にしました」の知らせから元に戻せる、やることの ID
    private(set) var undoDoneID: String?
    var diagnostics: [DiagEntry] = []
    private(set) var savedUsername: [PortalService: String] = [:]
    /// Campus Square のメニュー（表示名, _flowId）
    private(set) var campusMenu: [(String, String)] = []

    /// Moodle の月ごとの予定（"2026-11" → 予定）
    private(set) var monthItems: [String: [CalendarItem]] = [:]
    private(set) var monthErrors: [String: String] = [:]
    private(set) var monthLoading: Set<String> = []

    /// 「完了」にしたやることのID（内容は保存しない）
    var doneIDs: Set<String> { Set(doneMarks.keys) }
    private var doneMarks: [String: DoneMark] = [:] {
        didSet { if let d = try? JSONEncoder().encode(doneMarks) { defaults.set(d, forKey: Self.doneMarksKey) } }
    }
    /// 「コース（教材）」から外したコース（もう受けていないコースなど）の ID
    private(set) var hiddenCourseIDs: Set<Int> { didSet { defaults.set(Array(hiddenCourseIDs), forKey: Self.hiddenCoursesKey) } }
    /// 「AI の判断を取り消す」を押した課題（ページの URL）。AI はもう提出済みにしない
    private(set) var aiSubmitRejected: Set<String> { didSet { defaults.set(Array(aiSubmitRejected.suffix(300)), forKey: Self.aiRejectedKey) } }
    /// 未提出・判定できない課題の、提出状況の部分の文（AI に確かめてもらう。メモリの中だけ）
    @ObservationIgnored private(set) var pageTexts: [String: String] = [:]

    @ObservationIgnored let moodleBrowser: BrowserController
    @ObservationIgnored let campusBrowser: BrowserController
    @ObservationIgnored private var sessions: [PortalService: HeadlessSession] = [:]
    /// 新しい版のお知らせ（GitHub Releases）
    let updater = AppUpdater()
    /// AI に聞く（Assist.swift）
    let assist = Assist()
    /// AI を使う人向け：大学メール・フォームの控えメール・今日のタスク（Smart.swift）
    let smart = Smart()
    /// フォームの提出確認（FormCheck.swift）
    let formCheck = FormCheck()
    /// 出席キーワード登録（Attendance.swift）
    let attendance = Attendance()
    /// 使い方の案内（Views/Tour.swift）
    let tour = TourModel()

    private static let configKey = "universityConfig.v2"
    private static let prefsKey = "appPreferences.v2"
    /// 0.14.0 までの「完了」（番号だけ）。引き継いだら消す
    private static let doneKey = "doneTodoIDs.v1"
    private static let doneMarksKey = "doneMarks.v2"
    private static let mailRemovedKey = "mailDataRemoved.v1"
    private static let hiddenCoursesKey = "hiddenCourseIDs.v1"
    private static let aiRejectedKey = "aiSubmitRejected.v1"
    private static let urlsFixedKey = "campusURLsFixed.v1"
    @ObservationIgnored let defaults: UserDefaults
    /// 外のアプリ向けの API（LocalAPI.swift）
    @ObservationIgnored let apiServer = LocalAPIServer()
    /// 鍵の一覧が変わったら増える（画面を描き直すため）
    var apiTokensRevision = 0

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        var cfg = Self.load(UniversityConfig.self, key: Self.configKey, defaults: defaults) ?? DefaultConfig.university
        // 「成績」「シラバス」の以前の初期値を一度だけ直す（そのあとで自分で選び直したページは変えない）
        if !defaults.bool(forKey: Self.urlsFixedKey) {
            let fixed = DefaultConfig.fixOldURLs(cfg.campusSquare)
            if fixed != cfg.campusSquare {
                cfg.campusSquare = fixed
                if let data = try? JSONEncoder().encode(cfg) { defaults.set(data, forKey: Self.configKey) }
            }
            defaults.set(true, forKey: Self.urlsFixedKey)
        }
        var pr = Self.load(AppPreferences.self, key: Self.prefsKey, defaults: defaults) ?? AppPreferences()
        // 使い方の案内を入れる前から使っている人（設定はあるが、案内の記録が無い）は、全体の案内ではなく新しい機能の紹介を出す
        if let data = defaults.data(forKey: Self.prefsKey),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any], obj["tourSeenVersion"] == nil {
            pr.tourSeenVersion = TourPlan.beforeTour
        }
        config = cfg
        prefs = pr
        doneMarks = defaults.data(forKey: Self.doneMarksKey).flatMap { try? JSONDecoder().decode([String: DoneMark].self, from: $0) }
            ?? Dictionary(uniqueKeysWithValues: Set(defaults.stringArray(forKey: Self.doneKey) ?? []).map { ($0, DoneMark(title: "", due: nil)) })
        hiddenCourseIDs = Set(defaults.array(forKey: Self.hiddenCoursesKey) as? [Int] ?? [])
        aiSubmitRejected = Set(defaults.stringArray(forKey: Self.aiRejectedKey) ?? [])
        let theme = pr.themeOfficialPages ? cfg.trustedDomain : nil
        moodleBrowser = BrowserController(service: .moodle, themeDomain: theme)
        campusBrowser = BrowserController(service: .campus, themeDomain: theme)
        moodleBrowser.store = self
        campusBrowser.store = self
        refreshSavedUsernames()
        removeMailData()
        updater.store = self
        assist.store = self
        smart.store = self
        formCheck.store = self
        formCheck.load(defaults)
        LocalAI.ModelKeeper.shared.onLog = { [weak self] m, ok in self?.diag("AI", m, ok: ok) }
        attendance.store = self
        tour.store = self
        introVisible = pr.showIntro && Artwork.image("lisorizon_logo", ext: "png") != nil
        applyAPI()
        assist.apply()
    }

    func browser(for s: PortalService) -> BrowserController { s == .moodle ? moodleBrowser : campusBrowser }

    /// アプリ内ブラウザで開く
    func openInApp(_ url: URL?, service: PortalService) {
        guard let url else { toast = "このページの URL が正しくありません。設定を確認してください。"; return }
        // アプリ内で開けないもの（Google フォームなど）は既定のブラウザへ。関係のないページが出ている「ブラウザ」には切り替えない
        guard SafeURL.opensInApp(url, domain: config.trustedDomain) else {
            let host = url.host() ?? url.absoluteString
            let ok = NSWorkspace.shared.open(url)
            toast = ok ? "\(host) は既定のブラウザで開きました。" : "\(host) を既定のブラウザで開けませんでした。"
            diag(service.label, (ok ? "既定のブラウザで開く: " : "既定のブラウザで開けませんでした: ") + host, ok: ok)
            return
        }
        if service == .moodle { selection = .moodle; moodleMode = .browser }
        else { selection = .campusSquare; campusMode = .browser }
        browser(for: service).load(url)
    }

    func diag(_ service: String, _ message: String, ok: Bool = true) {
        let e = DiagEntry(time: .now, service: service, message: message, ok: ok)
        diagnostics.append(e)
        if diagnostics.count > 300 { diagnostics.removeFirst(diagnostics.count - 300) }
        DiagFile.append(e)
    }

    // MARK: - Credentials

    func credentials(for s: PortalService) -> Credentials? {
        CredentialStore.read(s == .campus && prefs.sameCredentials ? .moodle : s)
    }

    func refreshSavedUsernames() {
        for s in PortalService.allCases { savedUsername[s] = CredentialStore.read(s)?.username }
    }

    func saveCredentials(username: String, password: String, for s: PortalService) -> String? {
        let u = username.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !u.isEmpty, !password.isEmpty else { return "IDとパスワードを入力してください。" }
        guard CredentialStore.save(Credentials(username: u, password: password), for: s) else { return "キーチェーンへの保存に失敗しました。" }
        refreshSavedUsernames()
        toast = "\(s.label)のログイン情報を保存しました"
        Task { await refresh() }
        return nil
    }

    func deleteCredentials(for s: PortalService) {
        CredentialStore.delete(s)
        refreshSavedUsernames()
        toast = "\(s.label)のログイン情報を削除しました"
    }

    func clearSessions() async {
        await WebKitFactory.clearAllSessions()
        sessions = [:]
        toast = "ログイン状態（Cookie）を消去しました"
        await refresh()
    }

    func resetConfig() {
        config = DefaultConfig.university
    }

    /// メール連携は 0.4.0 でいったん廃止した（0.10.0 で戻した）。0.3.x までの版が保存した Google の情報と設定を、一度だけ消す
    private func removeMailData() {
        guard !defaults.bool(forKey: Self.mailRemovedKey) else { return }
        guard LegacyGoogleSecrets.deleteAll() else {
            diag("全体", "以前のメール連携の情報を消せませんでした（次の起動でもう一度試します）", ok: false)
            return
        }
        config.mail.googleClientID = ""
        config.mail.address = ""
        save(prefs, key: Self.prefsKey)
        defaults.set(true, forKey: Self.mailRemovedKey)
    }

    /// 新しく Google の情報を保存するときに呼ぶ（以前の版の情報を消す処理が、新しいものを消さないように）
    func markMailDataRemoved() { defaults.set(true, forKey: Self.mailRemovedKey) }

    /// フォームの控えメールで「回答済み」にした結果を入れる（FormCheck から）
    func applyReceipts(_ snap: MoodleSnapshot) {
        moodle = .loaded(snap)
        Task { await updateNotifications() }
    }

    /// Gmail でそのメールを開く URL
    func gmailURL(for m: MailMessage) -> URL? {
        let user = smart.mail.value?.email ?? config.mail.address
        let enc = user.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(.init(charactersIn: "@.-_"))) ?? ""
        return URL(string: "https://mail.google.com/mail/u/?authuser=\(enc)#all/\(m.threadId)")
    }

    // MARK: - やること

    func toggleDone(_ id: String) {
        if doneMarks[id] != nil { doneMarks[id] = nil }
        else { doneMarks[id] = moodle.value.flatMap { FormCheck.info($0)[id] } ?? DoneMark(title: "", due: nil) }
        smart.scheduleToday()
        // 「完了」にした締切は通知しない（戻したらまた通知する）
        if prefs.notificationsEnabled { Task { await updateNotifications() } }
        // 押しまちがえても、すぐ戻せるようにする
        if doneMarks[id] != nil { toast = "完了にしました"; undoDoneID = id } else if undoDoneID == id { toast = nil }
    }

    /// 先生が使い回した活動の「完了」を外す。前の版の「完了」は、はじめの 1 回だけ引き継ぎの決まりで入れ直す
    func reconcileDone(items: [String: DoneMark], receipted: Set<String>) {
        let next: [String: DoneMark]
        if let old = defaults.stringArray(forKey: Self.doneKey) {
            // 引き継ぐ前に今の版で付けたもの（題名あり）はそのまま
            let fresh = doneMarks.filter { !$0.value.title.isEmpty }
            next = DoneMarks.migrate(ids: Set(old).intersection(doneMarks.keys), items: items, receipted: receipted).merging(fresh) { $1 }
            defaults.removeObject(forKey: Self.doneKey)
        } else {
            next = DoneMarks.keep(doneMarks, items: items)
        }
        if next.count != doneMarks.count { diag("アプリ", "フォームの「完了」\(doneMarks.count - next.count)件を外しました（別の回に変わった・確かめ直し）") }
        if next != doneMarks { doneMarks = next }
    }

    /// コースを「コース（教材）」の一覧から外す・戻す
    func setCourseHidden(_ id: Int, _ hidden: Bool) {
        if hidden { hiddenCourseIDs.insert(id) } else { hiddenCourseIDs.remove(id) }
    }

    /// AI が「提出済み」と判断した課題を、元の判定に戻す（まちがっていたとき）。同じ課題は、もう AI に聞かない
    func rejectAISubmit(_ url: URL?) {
        guard let u = url?.absoluteString, var snap = moodle.value else { return }
        aiSubmitRejected.insert(u)
        for i in snap.deadlines.indices where snap.deadlines[i].url?.absoluteString == u && snap.deadlines[i].status == .submittedAI {
            snap.deadlines[i].status = snap.deadlines[i].aiPrev ?? .unknown
            snap.deadlines[i].aiEvidence = nil
        }
        for i in snap.notices.indices where snap.notices[i].url?.absoluteString == u && snap.notices[i].status == .submittedAI {
            snap.notices[i].status = .unknown
        }
        diag("AI", "提出済みという AI の判断を取り消しました")
        applyReceipts(snap)
        smart.scheduleToday(delay: 0)
    }

    /// Moodle の未完了課題 ＋ AI がメールで見つけた要対応。
    /// thisWeek（ホーム）のときは、受付開始前のものと、あと8日以上先のものを出さない。
    /// ただし先の締切でも、もう提出できるもの・締切までに休講があるもの（早めに出ている課題）は出す
    func todos(includeDone: Bool = false, now: Date = .now, thisWeek: Bool = false) -> [TodoItem] {
        var items: [TodoItem] = []
        let cancels = thisWeek ? ThisWeek.cancellations(campus.value, now: now) : []
        for d in moodle.value?.deadlines ?? [] where !d.status.isDone {
            var early: String?
            if thisWeek {
                if d.status == .notOpenYet { continue }
                if ThisWeek.isLater(d.due, now: now) {
                    if let course = d.course,
                       let c = ThisWeek.cancelledBefore(course: course, due: d.due, in: cancels, now: now,
                                                        code: ThisWeek.courseCode(moodle.value?.courses.first { $0.fullName == course }?.shortName)) {
                        let md = c.date.formatted(.dateTime.month(.defaultDigits).day().locale(Locale(identifier: "ja_JP")))
                        early = "締切は先ですが、\(md)が休講なので早めに出ている課題です"
                    } else if d.status == .notSubmitted || d.status == .draft || d.status == .form {
                        early = "締切は先ですが、もう提出できます（早めに出ている課題）"
                    } else {
                        continue
                    }
                }
            }
            let overdue = d.due < now
            var reason: String = switch d.status {
            case .form where overdue: "期限切れ・提出は未確認（出していればチェックしてください）"
            case .form: "外部フォームです。回答の控えメールが見つからないので、済んだらチェックしてください"
            case .draft: "下書きのままで、まだ提出していません。課題のページで「課題を提出する」を押すと提出になります"
            case .notSubmitted: overdue ? "期限を過ぎていて、まだ提出していません（ページで確認）" : "まだ提出していません（ページで確認）"
            case .notOpenYet: "まだ受付が始まっていません（開始されたら取り組む）"
            default: !d.needsAction ? "Moodleの予定にある締切（提出済みかは未確認）"
                : overdue ? "期限を過ぎていますが、Moodle上でまだ完了していません" : "Moodleで未提出・未完了"
            }
            if let early { reason = early + (d.status == .form ? "（外部フォーム。済んだらチェック）" : "") }
            items.append(TodoItem(id: d.id, title: d.title, detail: d.course, due: d.due,
                                  url: d.formURL ?? d.url ?? config.moodleUpcoming, reason: reason,
                                  overdueHint: overdue && d.needsAction && d.status != .form && d.status != .notOpenYet))
        }
        // コースのページにある、締切の書かれていないフォーム（今の回のものだけ。前の回のものは Moodle 画面にまとめる）
        for f in moodle.value?.forms ?? [] where f.recent && !f.status.isDone {
            items.append(TodoItem(id: f.id, title: f.title, detail: f.course, due: nil, url: f.formURL ?? f.url,
                                  reason: "外部フォームです（締切は不明。先生に確認してください）。回答の控えメールが見つからないので、済んだらチェックしてください"))
        }
        // AI がメールで見つけた、学生がすること（AI を使えるときだけ。分類の付いていないメールは出さない）
        if smart.ready {
            for m in smart.mailView.value?.messages ?? [] {
                guard let a = m.ai, a.category == .action else { continue }
                if let due = a.due, due < now.addingTimeInterval(-14 * 86400) { continue }
                if a.due == nil && m.date < now.addingTimeInterval(-21 * 86400) { continue }
                if thisWeek, let due = a.due, ThisWeek.isLater(due, now: now) { continue }
                items.append(TodoItem(id: "mail-" + m.id, title: a.todo.isEmpty ? m.subject : a.todo, detail: "メール：\(m.subject)", due: a.due,
                                      source: .mail, url: gmailURL(for: m),
                                      reason: a.overdue ? "督促・未完了の知らせです（\(m.from)）" : "\(m.from) からのメール（AI が見つけたこと）",
                                      overdueHint: a.overdue))
            }
        }
        if !includeDone { items.removeAll { doneIDs.contains($0.id) } }
        return items.sorted { a, b in
            if a.overdueHint != b.overdueHint { return a.overdueHint }
            switch (a.due, b.due) {
            case let (x?, y?): return x < y
            case (nil, _?): return false
            case (_?, nil): return true
            default: return a.title < b.title
            }
        }
    }

    // MARK: - カレンダー

    static func monthKey(_ date: Date, calendar: Calendar = .current) -> String {
        let c = calendar.dateComponents([.year, .month], from: date)
        return String(format: "%04d-%02d", c.year ?? 0, c.month ?? 0)
    }

    /// 更新のあとに読み直す月：今月と、それまでに読み込んでいた月（"2026-12" の形）。今月が先
    static func monthsToReload(loaded keys: [String], now: Date = .now, calendar: Calendar = .current) -> [Date] {
        let current = calendar.date(from: calendar.dateComponents([.year, .month], from: now))!
        var out = [current], seen: Set<String> = [monthKey(current, calendar: calendar)]
        for k in keys.sorted() where !seen.contains(k) {
            let p = k.split(separator: "-").compactMap { Int($0) }
            guard p.count == 2, let d = calendar.date(from: DateComponents(year: p[0], month: p[1], day: 1)) else { continue }
            seen.insert(k)
            out.append(d)
        }
        return out
    }

    func loadMonth(_ date: Date, force: Bool = false) async {
        let key = Self.monthKey(date)
        if prefs.useSampleData || monthLoading.contains(key) || (!force && monthItems[key] != nil) { return }
        guard let dash = config.moodleDashboard, let host = config.loginHost(for: .moodle) else { return }
        monthLoading.insert(key)
        defer { monthLoading.remove(key) }
        let c = Calendar.current.dateComponents([.year, .month], from: date)
        let s = session(.moodle)
        do {
            var raw = try await s.run(Scripts.moodleMonth, args: ["year": c.year!, "mon": c.month!], world: .page) as? String
            if raw?.contains("nosesskey") ?? true {
                try await s.ensureLoggedIn(at: dash, host: host, spec: config.moodleLogin, credentials: loginCredentials(.moodle)) { [weak self] m, ok in
                    self?.diag("Moodle", m, ok: ok)
                }
                raw = try await s.run(Scripts.moodleMonth, args: ["year": c.year!, "mon": c.month!], world: .page) as? String
            }
            let items = try MoodleParser.parseMonth(raw ?? "", config: config)
            monthItems[key] = items
            monthErrors[key] = nil
            diag("Moodle", "カレンダー \(key): \(items.count)件")
        } catch {
            monthErrors[key] = error.localizedDescription
            diag("Moodle", "カレンダー \(key): \(error.localizedDescription)", ok: false)
        }
    }

    /// その日の予定（授業・Moodleの予定・締切・AI がメールで見つけた期限）
    func calendarItems(on day: Date, calendar: Calendar = .current) -> [CalendarItem] {
        var items: [CalendarItem] = []
        if prefs.showTimetableInCalendar, let tt = campus.value?.timetable {
            let dayChar = Timetable.dayChar(for: day, calendar: calendar)
            for (i, c) in tt.classes(on: dayChar).enumerated() {
                let parts = Timetable.split(c.text)
                items.append(CalendarItem(id: "tt-\(dayChar)-\(i)", title: parts.title,
                                          start: calendar.startOfDay(for: day).addingTimeInterval(Double(i)),
                                          kind: .classSession, course: parts.rest.first, periodLabel: c.period))
            }
        }
        var seen = Set<String>()
        let month = monthItems[Self.monthKey(day, calendar: calendar)] ?? []
        for e in month + (moodle.value?.upcoming ?? []) where calendar.isDate(e.start, inSameDayAs: day) && seen.insert(e.id).inserted {
            items.append(e)
        }
        for d in moodle.value?.deadlines ?? [] where calendar.isDate(d.due, inSameDayAs: day) {
            let id = "c-" + d.id.dropFirst(2)
            if seen.insert(id).inserted {
                items.append(CalendarItem(id: id, title: d.title, start: d.due, kind: .deadline, course: d.course, url: d.url))
            }
        }
        if smart.ready {
            for m in smart.mailView.value?.messages ?? [] {
                guard let a = m.ai, let due = a.due, [.action, .classChange, .exam].contains(a.category), calendar.isDate(due, inSameDayAs: day) else { continue }
                items.append(CalendarItem(id: "mail-" + m.id, title: a.todo.isEmpty ? m.subject : a.todo, start: due, kind: .mail, course: m.from, url: gmailURL(for: m)))
            }
        }
        return items.sorted { a, b in
            if (a.kind == .classSession) != (b.kind == .classSession) { return a.kind == .classSession }
            return a.start < b.start
        }
    }

    // MARK: - Loading

    func refresh() async {
        guard !isRefreshing else { return }
        isRefreshing = true
        defer { isRefreshing = false }

        if prefs.useSampleData {
            moodle = .loaded(SampleData.moodle())
            campus = .loaded(SampleData.campus())
            await smart.loadMail()
            lastUpdated = .now
            smart.scheduleToday(delay: 0)
            return
        }
        diag("全体", "更新を開始しました")
        moodle = .loading
        campus = .loading
        moodleGen += 1
        async let m = fetchMoodle()
        async let c = fetchCampus()
        // 大学メール（AI を使えるときだけ。AI の整理は裏で続く）
        let g = Task { await smart.loadMail() }
        moodle = await m
        // コースのページを見て回るのは時間がかかる（URL の活動が数百件）ので、締切を先に出してから裏で行う
        if moodle.value != nil { Task { await scanCourseForms() } }
        // AI を使える人は、プログラムで「未提出」「判定できない」になったものを AI にも確かめてもらう（裏で）
        if moodle.value != nil { smart.checkSubmissions() }
        campus = await c
        // 授業の時間なら、時間割を読んだあとに出席の状況も確かめる（10 分に 1 回まで）
        attendance.maybeAuto()
        // 読み込み済みの月（カレンダーで開いた来月など）も読み直す。今月だけにすると、開いている月の予定が消えたままになる
        let months = Self.monthsToReload(loaded: Array(monthItems.keys))
        monthItems = [:]
        lastUpdated = .now
        for m in months { await loadMonth(m) }
        await g.value
        await updateNotifications()
        smart.scheduleToday(delay: 0)
    }

    private func session(_ s: PortalService) -> HeadlessSession {
        if let existing = sessions[s] { return existing }
        let new = HeadlessSession()
        sessions[s] = new
        return new
    }

    private func loginCredentials(_ s: PortalService) -> Credentials? {
        prefs.autoLogin ? credentials(for: s) : nil
    }

    /// 出席キーワード登録のログイン（キャンパススクエアと同じ ID・パスワード）
    func loginCredentialsForAttendance() -> Credentials? { loginCredentials(.campus) }

    private func fetchMoodle() async -> LoadState<MoodleSnapshot> {
        guard let dash = config.moodleDashboard, let host = config.loginHost(for: .moodle) else {
            return .notConfigured("MoodleのURLが正しくありません。設定を確認してください。")
        }
        let s = session(.moodle)
        let log: (String, Bool) -> Void = { [weak self] m, ok in self?.diag("Moodle", m, ok: ok) }
        do {
            try await s.ensureLoggedIn(at: dash, host: host, spec: config.moodleLogin, credentials: loginCredentials(.moodle), log: log)
            let cal = Calendar.current
            let from = cal.date(byAdding: .day, value: -14, to: cal.startOfDay(for: .now))!
            let to = Date.now.addingTimeInterval(Double(prefs.deadlineWindowDays) * 86400)
            let raw = try await s.run(Scripts.moodleFetch,
                                      args: ["from": Int(from.timeIntervalSince1970), "to": Int(to.timeIntervalSince1970)],
                                      world: .page)
            guard let json = raw as? String else { log("読み取りスクリプトの結果が空です", false); throw MoodleParser.ParseError.invalid }
            var snap = try MoodleParser.parse(json, config: config, log: log)
            await checkSubmissions(&snap, session: s, log: log)
            snap.calendarDue = []
            snap.formsLoading = true
            return .loaded(snap)
        } catch WebError.needsLogin {
            return .notConfigured(WebError.needsLogin.localizedDescription)
        } catch {
            log(error.localizedDescription, false)
            return .failed(error.localizedDescription)
        }
    }

    /// 課題・アンケートのページを開いて提出状況を確かめる
    private func checkSubmissions(_ snap: inout MoodleSnapshot, session s: HeadlessSession, log: (String, Bool) -> Void) async {
        let targets = snap.deadlines.filter { $0.url != nil }.prefix(60)
        // 通知（「提出期限 …: 第7回課題」など）も、リンク先が課題などのページなら同じように確かめる
        let noticeIdx = snap.notices.indices.filter { snap.notices[$0].linksToActivity }
        // 月のカレンダーにだけある締切（表示期間内）。ページに外部フォームがあれば締切に加える
        let limit = Date.now.addingTimeInterval(Double(prefs.deadlineWindowDays) * 86400)
        let calendarDue = Array(snap.calendarDue.filter { $0.url != nil && $0.due <= limit }.prefix(40))
        var urls: [String] = []
        for u in targets.compactMap({ $0.url?.absoluteString }) + noticeIdx.compactMap({ snap.notices[$0].url?.absoluteString })
            + calendarDue.compactMap({ $0.url?.absoluteString }) where !urls.contains(u) {
            urls.append(u)
        }
        guard !urls.isEmpty else { return }
        struct R: Decodable { let url: String; let status: String; let hit: String; let form: String?; let text: String? }
        do {
            let raw = try await s.run(Scripts.moodleSubmissionStatus, args: ["urls": urls], world: .page)
            guard let json = raw as? String, let results = try? JSONDecoder().decode([R].self, from: Data(json.utf8)) else {
                log("提出状況の確認: 結果を読めませんでした", false); return
            }
            let byURL = Dictionary(results.map { ($0.url, $0) }, uniquingKeysWith: { a, _ in a })
            // 未提出・判定できないものの、提出状況の部分の文（AI に確かめてもらう。メモリの中だけ）
            var texts: [String: String] = [:]
            for r in results { if let t = r.text, !t.isEmpty, texts[r.url] == nil { texts[r.url] = String(t.prefix(1500)) } }
            pageTexts = texts
            for i in snap.deadlines.indices {
                guard let u = snap.deadlines[i].url?.absoluteString, let r = byURL[u] else { continue }
                snap.deadlines[i].status = SubmissionStatus(rawValue: r.status) ?? .unknown
                snap.deadlines[i].formURL = r.form.flatMap(SafeURL.https)
            }
            for i in noticeIdx {
                guard let u = snap.notices[i].url?.absoluteString, let r = byURL[u] else { continue }
                snap.notices[i].status = SubmissionStatus(rawValue: r.status) ?? .unknown
            }
            var added = 0
            for var d in calendarDue {
                guard let u = d.url?.absoluteString, let r = byURL[u], r.status == "form" else { continue }
                d.status = .form
                d.formURL = r.form.flatMap(SafeURL.https)
                snap.deadlines.append(d)
                added += 1
            }
            if !calendarDue.isEmpty { log("カレンダーにだけある締切 \(calendarDue.count)件のうち、外部フォームの課題 \(added)件を追加", true) }
            snap.deadlines.sort { $0.due < $1.due }
            // 何の文言で判定したかを集計してログに残す（内容は残さない）
            let summary = Dictionary(grouping: results, by: { "\($0.status):\($0.hit)" }).map { "\($0.key)×\($0.value.count)" }.sorted()
            log("提出状況の確認 \(results.count)件: " + summary.joined(separator: " / "), true)
            // 「提出したのに未提出と出る」の確かめ用：今週の締切で、済んでいないと判定したものを 1 件ずつ（課題名と判定の言葉だけ）
            let week = Date.now.addingTimeInterval(8 * 86400)
            let open = snap.deadlines.filter { $0.url != nil && $0.due <= week && [.notSubmitted, .unknown, .draft].contains($0.status) }
            for d in open.prefix(15) {
                log("未提出などと判定：\(d.title)（\(d.course ?? "")）→ \(d.status.rawValue):\(byURL[d.url!.absoluteString]?.hit ?? "")", true)
            }
            if !noticeIdx.isEmpty {
                let doneN = noticeIdx.filter { snap.notices[$0].status.isDone }.count
                log("通知のうち課題などへのリンク \(noticeIdx.count)件: 提出済み \(doneN)件を「提出済みの通知」にまとめます", true)
            }
        } catch {
            log("提出状況の確認に失敗: \(error.localizedDescription)", false)
        }
    }

    /// Moodle の読み込みごとに増やす（裏で確認している間に更新し直したら、古い結果は使わない）
    private var moodleGen = 0
    /// 確かめた URL の活動（cm → フォームの URL か ""）。次からは開かない。
    /// 先生がリンク先を差し替えることがあるので、今の回はいつも開き直し（Scripts 側）、1 日たったら全部を忘れる
    private var formCache: [String: String] = [:]
    private var formCacheSince = Date.distantPast

    /// コースのページから、カレンダーに載らないフォーム（「URL」「ページ」「ラベル」に置かれた Google フォームなど）を探し、
    /// 締切のあるものは締切に、ないものは forms に入れる
    private func scanCourseForms() async {
        guard var snap = moodle.value else { return }
        let gen = moodleGen
        let s = session(.moodle)
        let log: (String, Bool) -> Void = { [weak self] m, ok in self?.diag("Moodle", m, ok: ok) }
        let now = Date.now
        let ids = snap.courses.filter { c in
            !hiddenCourseIDs.contains(c.id) && (c.endDate.map { $0 > now.addingTimeInterval(-14 * 86400) } ?? true)
        }.map(\.id).prefix(40)
        if !ids.isEmpty {
            if now.timeIntervalSince(formCacheSince) > 86400 { formCache = [:]; formCacheSince = now }
            do {
                let raw = try await s.run(Scripts.moodleCourseForms, args: ["ids": Array(ids), "known": formCache], world: .page)
                let known = Set(snap.deadlines.compactMap { MoodleParser.cmID($0.url) ?? $0.formURL.map { "form:\($0.absoluteString)" } })
                let r = MoodleParser.parseCourseForms(raw as? String ?? "", config: config, courses: snap.courses, known: known,
                                                      now: now, windowDays: prefs.deadlineWindowDays)
                formCache.merge(r.checked) { _, new in new }
                snap.deadlines = (snap.deadlines + r.deadlines).sorted { $0.due < $1.due }
                snap.forms = r.forms
                let st = r.stats
                var pages = "活動 \(st?.activities ?? 0)件・URL \(st?.urls ?? 0)件・開いたページ \(st?.opened ?? 0)件"
                if let c = st?.cached, c > 0 { pages += "・確認済み \(c)件" }
                if let k = st?.skippedPages, k > 0 { pages += "・開かなかった \(k)件" }
                if let e = st?.errors, e > 0 { pages += "・失敗 \(e)件" }
                log("コースのページ \(st?.courses ?? 0)件（\(pages)）から外部フォーム: 締切あり \(r.deadlines.count)件・締切の記載なし \(r.forms.count)件"
                    + "（うち今の回 \(r.forms.filter(\.recent).count)件）・締切を過ぎた／1か月以上前の回／表示期間より先 \(r.skipped)件", (st?.errors ?? 0) == 0)
            } catch {
                log("コースのページからフォームを探せませんでした: \(error.localizedDescription)", false)
            }
        }
        snap.formsLoading = false
        guard gen == moodleGen, moodle.value != nil else { return }
        moodle = .loaded(snap)
        await updateNotifications()
        // フォームの課題を、控えメールで「回答済み」にする
        await formCheck.run()
    }

    private func fetchCampus() async -> LoadState<CampusSnapshot> {
        guard let portal = SafeURL.https(config.campusSquare.portal), let host = config.loginHost(for: .campus) else {
            return .notConfigured("Campus SquareのURLが正しくありません。設定を確認してください。")
        }
        let s = session(.campus)
        let log: (String, Bool) -> Void = { [weak self] m, ok in self?.diag("Campus Square", m, ok: ok) }
        do {
            try await s.ensureLoggedIn(at: portal, host: host, spec: config.campusLogin, credentials: loginCredentials(.campus), log: log)
            try await Task.sleep(for: .seconds(1.5)) // ポータルの枠は後から読み込まれることがある
            let portlets = try await s.runJSON(Scripts.campusPortlets, as: [Portlet].self) ?? []
            log("ポータルの枠: \(portlets.count)個（\(portlets.map(\.title).joined(separator: "、"))）", true)
            struct MenuLink: Decodable { let flow: String; let text: String }
            let menu = try await s.runJSON(Scripts.campusMenu, as: [MenuLink].self) ?? []
            campusMenu = menu.map { ($0.text, $0.flow) }
            log("メニュー: " + menu.map { "\($0.text.isEmpty ? "?" : $0.text)=\($0.flow)" }.joined(separator: " / "), true)
            var warnings: [String] = []

            var timetable: Timetable?
            if let url = SafeURL.https(config.campusSquare.timetable) {
                do {
                    try await s.load(url)
                    try await Task.sleep(for: .seconds(3))
                    timetable = try await s.runJSON(Scripts.campusTimetable, as: Timetable.self)
                    if timetable == nil, let h = try? await s.run(Scripts.pageHeading) as? String {
                        log("時間割ページの見出し: \(h)", false)
                        if let shapes = try? await s.run(Scripts.tableShapes) as? String { log("表の構造: \(shapes)", false) }
                    }
                    log("時間割ページ \(s.where_): " + (timetable.map { "\($0.periods.count)時限分" } ?? "表が見つかりません"), timetable != nil)
                    if timetable == nil { warnings.append("時間割ページで表を見つけられませんでした。「ブラウザ」タブで時間割を開き、「このページを時間割に設定」を押してください。") }
                } catch { warnings.append("時間割: " + error.localizedDescription); log("時間割: \(error.localizedDescription)", false) }
            }

            var cancellations: ExtractedTable?
            if let url = SafeURL.https(config.campusSquare.cancellations) {
                do {
                    try await s.load(url)
                    try await Task.sleep(for: .seconds(1))
                    if let list = try await s.runJSON(Scripts.campusCancellations, as: ExtractedTable.self) {
                        cancellations = list
                        let kinds = Dictionary(grouping: list.rows, by: { $0.count > 4 ? $0[4] : "" }).map { " \($0.key)×\($0.value.count)" }.sorted().joined()
                        log("休講・補講（一覧・今日から5週間）: \(list.rows.count)件" + kinds, true)
                    } else {
                        // 休講補講参照以外のページが設定されているときは、いちばん大きい表を読む
                        cancellations = try await s.runJSON(Scripts.largestTable, as: ExtractedTable.self)
                        log("休講ページ \(s.where_): \(cancellations?.rows.count ?? 0)行", true)
                    }
                } catch { warnings.append("休講情報: " + error.localizedDescription); log("休講: \(error.localizedDescription)", false) }
            }
            return .loaded(CampusSnapshot(timetable: timetable, portlets: portlets, cancellations: cancellations, warnings: warnings))
        } catch WebError.needsLogin {
            return .notConfigured(WebError.needsLogin.localizedDescription)
        } catch {
            log(error.localizedDescription, false)
            return .failed(error.localizedDescription)
        }
    }

    private func updateNotifications() async {
        guard prefs.notificationsEnabled, !prefs.useSampleData else {
            await DeadlineNotifier.cancelAll()
            return
        }
        if await DeadlineNotifier.requestAuthorization() {
            let upcoming = (moodle.value?.deadlines ?? []).filter { $0.due > .now && $0.needsAction && !$0.status.isDone && !doneIDs.contains($0.id) }
            await DeadlineNotifier.reschedule(upcoming, hoursBefore: prefs.notifyHoursBefore)
        }
    }

    // MARK: - Persistence

    private func save<T: Encodable>(_ value: T, key: String) {
        if let data = try? JSONEncoder().encode(value) { defaults.set(data, forKey: key) }
    }

    private static func load<T: Decodable>(_ type: T.Type, key: String, defaults: UserDefaults) -> T? {
        defaults.data(forKey: key).flatMap { try? JSONDecoder().decode(T.self, from: $0) }
    }
}

/// 診断ログのファイル（~/Library/Logs/CampusHub/diagnostics.log）。ID・パスワード・内容は書かない。
enum DiagFile {
    static let url: URL = {
        let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/CampusHub", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("diagnostics.log")
    }()

    static func append(_ e: DiagEntry) {
        let f = ISO8601DateFormatter()
        f.timeZone = .current
        let line = "\(f.string(from: e.time)) [\(e.service)] \(e.ok ? "OK" : "NG") \(e.message)\n"
        // 1MB を超えたら作り直す
        if let size = try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? Int, size > 1_000_000 {
            try? FileManager.default.removeItem(at: url)
        }
        if let h = try? FileHandle(forWritingTo: url) {
            h.seekToEndOfFile(); h.write(Data(line.utf8)); try? h.close()
        } else {
            try? Data(line.utf8).write(to: url)
        }
    }
}
