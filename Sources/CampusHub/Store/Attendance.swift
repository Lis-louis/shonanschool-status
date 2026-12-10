import Foundation
import Observation

/// 出席キーワード登録の授業一覧の 1 行（Windows 版 attendance.js と同じ形）
struct AttendanceRow: Codable, Hashable, Sendable {
    var status: String
    var when: String
    var name: String
    var teacher: String
    var code: String
    /// まだ申告していない授業を選ぶための 5 つ（年度・時間割所属・時間割コード・授業日・時限）
    var args: [String]?
}

/// 出席の決まり（Windows 版 attendance.js の classNow・isDone・periodOf・upperCreds・summary と同じ）
enum AttendanceRules {
    /// 学籍番号のアルファベットは大文字で入れる決まり（ログインページに書いてある）
    static func upper(_ c: Credentials?) -> Credentials? {
        guard let c else { return nil }
        let u = c.username.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        return u.isEmpty ? nil : Credentials(username: u, password: c.password)
    }

    static func isDone(_ r: AttendanceRow) -> Bool { r.status.contains("済") }

    /// 「12/10(木)・3時限」から時限の数字
    static func period(of r: AttendanceRow) -> String? {
        let s = r.when.precomposedStringWithCompatibilityMapping
        guard let re = try? NSRegularExpression(pattern: #"(\d+)\s*時限"#),
              let m = re.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)),
              let g = Range(m.range(at: 1), in: s) else { return nil }
        return String(s[g])
    }

    static func summary(_ rows: [AttendanceRow]) -> String {
        "\(rows.count)件（申告済 \(rows.filter(isDone).count)件・未申告 \(rows.filter { !isDone($0) }.count)件・選べる \(rows.filter { $0.args != nil }.count)件）"
    }

    /// 今が授業の時間か（始まる 10 分前〜終わるまで）。時間割の今日のコマの時刻（見出し → 設定の時限の時刻）で見る
    static func classNow(_ tt: Timetable?, periodTimes: [String: String], now: Date = .now, calendar: Calendar = .current)
        -> (period: String, start: Int, end: Int, text: String)? {
        let day = Timetable.dayChar(for: now, calendar: calendar)
        let c = calendar.dateComponents([.hour, .minute], from: now)
        let min = (c.hour ?? 0) * 60 + (c.minute ?? 0)
        for p in tt?.periods ?? [] {
            let text = (p.byDay[day] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty || text == "-" || text == "－" || text.contains("休講") { continue }
            let label = p.label.precomposedStringWithCompatibilityMapping
            let n = label.range(of: #"\d+"#, options: .regularExpression).map { String(label[$0]) }
            if let r = TodayPlan.range(p.label) ?? n.flatMap({ TodayPlan.range(periodTimes[$0]) }), min >= r.0 - 10, min <= r.1 {
                return (n ?? "", r.0, r.1, text)
            }
        }
        return nil
    }
}

/// 出席キーワード登録（https://syusseki.shonan-it.ac.jp/campusaa/。ID・パスワードはキャンパススクエアと同じ）。
/// - 授業一覧（その日の授業・申告済みかどうか）は、裏の WKWebView でログインして読み、すぐログアウトする
/// - 出席の登録は、アプリ内ブラウザでログイン → その授業を選ぶところまでアプリが進め、番号は学生が公式の画面で押す
///   （番号を順に試すようなことはしない。送るのは学生が選んだものだけ）
@MainActor
@Observable
final class Attendance {
    enum Status: Equatable { case idle, loading, loaded, notConfigured, failed }

    @ObservationIgnored weak var store: AppStore?
    private(set) var status: Status = .idle
    private(set) var rows: [AttendanceRow] = []
    private(set) var checkedAt: Date?
    private(set) var message: String?
    @ObservationIgnored private var lastAuto: Date?

    var url: URL? { store.flatMap { SafeURL.https($0.config.campusSquare.attendance) } }
    var host: String? { url?.host()?.lowercased() }

    /// 更新のあと：授業の時間なら、授業一覧を確かめる（10 分に 1 回まで）
    func maybeAuto(now: Date = .now) {
        guard let store, !store.prefs.useSampleData, store.prefs.showAttendance,
              AttendanceRules.classNow(store.campus.value?.timetable, periodTimes: store.prefs.periodTimes, now: now) != nil else { return }
        if let lastAuto, now.timeIntervalSince(lastAuto) < 600 { return }
        lastAuto = now
        Task { await check() }
    }

    private struct ListResult: Decodable { var list: Bool; var rows: [AttendanceRow]?; var title: String?; var heading: String? }

    /// 授業一覧を読む（裏の WKWebView でログイン → 読む → ログアウト）
    func check() async {
        guard let store, status != .loading else { return }
        let log: (String, Bool) -> Void = { [weak store] m, ok in store?.diag("出席", m, ok: ok) }
        guard let url, let host else {
            status = .failed; message = "出席管理の URL が正しくありません。設定を確認してください。"; return
        }
        guard let creds = AttendanceRules.upper(store.loginCredentialsForAttendance()) else {
            status = .notConfigured; message = "キャンパススクエアの ID・パスワードを設定で保存すると、出席の状況を確かめられます。"; return
        }
        status = .loading
        message = nil
        let s = HeadlessSession()
        do {
            try await s.load(url)
            let spec = store.config.campusLogin
            if await AutoLogin.run(in: s.webView, spec: spec, credentials: nil, submit: false, checkOnly: true) == "login" {
                guard s.webView.url?.scheme == "https", s.webView.url?.host()?.lowercased() == host else { throw WebError.loginFailed }
                let before = s.finished
                guard await AutoLogin.run(in: s.webView, spec: spec, credentials: creds, submit: true, checkOnly: false) == "submitted" else {
                    throw WebError.loginFailed
                }
                try await s.waitForFinish(after: before, timeout: 30)
                try await Task.sleep(for: .milliseconds(500))
            }
            guard let r = try await s.runJSON(Scripts.attendanceList, as: ListResult.self), r.list else {
                log("授業一覧が見つかりません（\(s.where_)）", false)
                throw WebError.loginFailed
            }
            let list = r.rows ?? []
            log("授業一覧 \(AttendanceRules.summary(list))", true)
            rows = list
            checkedAt = .now
            status = .loaded
            // 開いたままにすると 60 秒で「ログアウトしました」が出るので、すぐログアウトする
            if (try? await s.run(Scripts.attendanceLogout)) as? Bool == true { try? await Task.sleep(for: .milliseconds(800)) }
        } catch {
            log(error.localizedDescription, false)
            status = .failed
            if case WebError.loginFailed = error {
                message = "出席のサイトにログインできませんでした。キャンパススクエアの ID・パスワードを確かめてください。"
            } else {
                message = error.localizedDescription
            }
        }
    }

    /// 出席を登録する：アプリ内ブラウザで出席のサイトを開き、ログインして、この授業を選ぶ（BrowserController.afterAttendance）
    func open(_ args: [String]?) {
        guard let store, let url else { return }
        store.campusBrowser.pendingAttendance = args?.count == 5 ? .init(args: args!, stage: .list, at: .now) : nil
        store.openInApp(url, service: .campus)
    }
}
