import Foundation

struct UniversityConfig: Codable, Equatable, Sendable {
    var universityName: String
    var trustedDomain: String
    var moodleBaseURL: String
    var moodleLogin: LoginSpec
    var campusSquare: CampusSquareURLs
    var campusLogin: LoginSpec
    /// 大学メール（Gmail）。0.10.0 で、AI（lisorizon-MLX）を使う人向けに戻した
    var mail = MailConfig()
}

extension UniversityConfig {
    // メールの項目が無い設定（0.4.0〜0.9.x）も読めるようにする（項目が足りないと全体が読めず、URL の設定が消えるため）
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        universityName = try c.decode(String.self, forKey: .universityName)
        trustedDomain = try c.decode(String.self, forKey: .trustedDomain)
        moodleBaseURL = try c.decode(String.self, forKey: .moodleBaseURL)
        moodleLogin = try c.decode(LoginSpec.self, forKey: .moodleLogin)
        campusSquare = try c.decode(CampusSquareURLs.self, forKey: .campusSquare)
        campusLogin = try c.decode(LoginSpec.self, forKey: .campusLogin)
        mail = (try? c.decodeIfPresent(MailConfig.self, forKey: .mail)) ?? MailConfig()
    }
}

/// 大学メール（Gmail）の設定。大学メールは Google Workspace（MX が Google を指している：2026-11-23 DNS で確認）
struct MailConfig: Codable, Equatable, Sendable {
    static let webURL = "https://mail.google.com/"
    static let defaultQuery = "newer_than:30d -category:promotions -category:social"
    /// 大学の Google アカウント（ログイン時の候補として渡すだけ）
    var address = ""
    /// Google Cloud で作った「デスクトップアプリ」の OAuth クライアント ID（公開情報。シークレットはキーチェーン）
    var googleClientID = ""
    /// Gmail の検索条件（Gmail の検索窓と同じ書き方）
    var searchQuery = MailConfig.defaultQuery

    init() {}

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        address = (try? c.decodeIfPresent(String.self, forKey: .address)) ?? ""
        googleClientID = (try? c.decodeIfPresent(String.self, forKey: .googleClientID)) ?? ""
        searchQuery = (try? c.decodeIfPresent(String.self, forKey: .searchQuery)) ?? MailConfig.defaultQuery
    }
}

/// 公式ログインページの入力欄（CSSセレクタ）
struct LoginSpec: Codable, Equatable, Sendable {
    var username: String
    var password: String
    var submit: String
    var error: String?
}

struct CampusSquareURLs: Codable, Equatable, Sendable {
    var login: String
    var portal: String
    var timetable: String
    var cancellations: String
    var grades: String
    var syllabus: String
    var attendance: String
}

struct AppPreferences: Codable, Equatable, Sendable {
    var showTodayClasses = true
    var showDeadlines = true
    var showNotices = true
    /// ホームに大学メール（AI を使えるときだけ）
    var showMail = true
    /// ホームに今日のタスク（AI を使えるときだけ）
    var showToday = true
    /// ホームに出席登録（今日の授業の申告済み・未申告。授業の時間は自動で確かめる）
    var showAttendance = true
    var deadlineWindowDays = 30
    /// Mac の「メール」から Google フォームの控えを読んで、回答済みか確かめる（オンにしたとき macOS が許可を聞く）
    var appleMailReceipts = false
    var notificationsEnabled = false
    var notifyHoursBefore = 24
    var useSampleData = false
    /// 保存したID・パスワードで公式ログインページに自動入力し、ログインボタンを押す
    var autoLogin = true
    /// Campus Square も Moodle と同じID・パスワードを使う
    var sameCredentials = true
    /// アプリ内ブラウザで大学のページに鈴テーマの配色を少しだけ重ねる
    var themeOfficialPages = true
    /// カレンダーに毎週の時間割を表示する
    var showTimetableInCalendar = true
    /// 起動したときに lisorizon の演出を出す
    var showIntro = true
    /// 使い方の案内（Views/Tour.swift）を見た版（はじめての人は ""。終えるか飛ばすと今の版になる）
    var tourSeenVersion = ""
    /// 新しい版で増えた機能を紹介する
    var showWhatsNew = true
    /// 外のアプリ向けの API（既定はオフ。鍵が必須）
    var apiEnabled = false
    /// API を同じ Wi-Fi の中（家の中の住所）からも使えるようにする。オフならこの端末だけ
    var apiLAN = false
    var apiPort = LocalAPI.defaultPort
    /// 時限の時刻（"1": "09:00-10:30"）。時間割の見出しに時刻が無いときに API で使う
    var periodTimes: [String: String] = AppPreferences.defaultPeriodTimes
    /// AI に聞く（lisorizon-MLX）。既定はオン（使うときに lisorizon-MLX を入れてもらう。Windows 版と同じ）
    var aiEnabled = true
    /// answer（答えだけ）・explain（解き方）
    var aiMode = AssistMode.answer.rawValue
    /// よく考えてから答える
    var aiThink = true
    /// AI の窓をほかのアプリの上に出す
    var aiPinned = true
    static let defaultPeriodTimes = ["1": "09:00-10:30", "2": "10:40-12:10", "3": "13:00-14:30", "4": "14:40-16:10", "5": "16:20-17:50", "6": "18:00-19:30"]

    init() {}

    // 項目が増えても、以前の設定を読み込めるようにする
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = AppPreferences()
        func v<T: Decodable>(_ k: CodingKeys, _ fallback: T) -> T { (try? c.decodeIfPresent(T.self, forKey: k)) ?? fallback }
        showTodayClasses = v(.showTodayClasses, d.showTodayClasses)
        showDeadlines = v(.showDeadlines, d.showDeadlines)
        showNotices = v(.showNotices, d.showNotices)
        showMail = v(.showMail, d.showMail)
        showToday = v(.showToday, d.showToday)
        showAttendance = v(.showAttendance, d.showAttendance)
        deadlineWindowDays = v(.deadlineWindowDays, d.deadlineWindowDays)
        appleMailReceipts = v(.appleMailReceipts, d.appleMailReceipts)
        notificationsEnabled = v(.notificationsEnabled, d.notificationsEnabled)
        notifyHoursBefore = v(.notifyHoursBefore, d.notifyHoursBefore)
        useSampleData = v(.useSampleData, d.useSampleData)
        autoLogin = v(.autoLogin, d.autoLogin)
        sameCredentials = v(.sameCredentials, d.sameCredentials)
        themeOfficialPages = v(.themeOfficialPages, d.themeOfficialPages)
        showTimetableInCalendar = v(.showTimetableInCalendar, d.showTimetableInCalendar)
        showIntro = v(.showIntro, d.showIntro)
        tourSeenVersion = v(.tourSeenVersion, d.tourSeenVersion)
        showWhatsNew = v(.showWhatsNew, d.showWhatsNew)
        apiEnabled = v(.apiEnabled, d.apiEnabled)
        apiLAN = v(.apiLAN, d.apiLAN)
        apiPort = v(.apiPort, d.apiPort)
        periodTimes = v(.periodTimes, d.periodTimes)
        aiEnabled = v(.aiEnabled, d.aiEnabled)
        aiMode = v(.aiMode, d.aiMode)
        aiThink = v(.aiThink, d.aiThink)
        aiPinned = v(.aiPinned, d.aiPinned)
    }
}

enum PortalService: String, CaseIterable, Sendable {
    case moodle, campus
    var label: String { self == .moodle ? "Moodle" : "Campus Square" }
}

enum SafeURL {
    static func https(_ string: String) -> URL? {
        let trimmed = string.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let comps = URLComponents(string: trimmed),
              comps.scheme?.lowercased() == "https",
              let host = comps.host, !host.isEmpty,
              comps.user == nil, comps.password == nil,
              let url = comps.url
        else { return nil }
        return url
    }

    static func isPlaceholder(_ url: URL?) -> Bool {
        guard let host = url?.host()?.lowercased() else { return true }
        return host == "example" || host.hasSuffix(".example") || host.hasSuffix(".invalid")
            || host.hasSuffix("example.com") || host.hasSuffix("example.org") || host.hasSuffix("example.net")
    }

    static func appending(_ path: String, to base: String) -> URL? {
        guard let baseURL = https(base) else { return nil }
        var s = baseURL.absoluteString
        while s.hasSuffix("/") { s.removeLast() }
        return https(s + path)
    }

    /// 大学のドメイン（またはそのサブドメイン）かどうか
    static func isTrusted(_ url: URL?, domain: String) -> Bool {
        guard let url, url.scheme == "https", let host = url.host()?.lowercased() else { return false }
        let d = domain.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: ". "))
        guard !d.isEmpty else { return false }
        return host == d || host.hasSuffix("." + d)
    }

    /// アプリ内ブラウザで開く Google のサイト（スライド・ドキュメント・ドライブとそのログイン。Windows 版の GOOGLE_HOSTS と同じ）
    static let googleHosts = [
        "docs.google.com", "drive.google.com", "slides.google.com", "sheets.google.com",
        "accounts.google.com", "accounts.google.co.jp", "accounts.youtube.com",
    ]

    /// アプリ内ブラウザで開くか（そうでなければ既定のブラウザ）。大学のドメインに加えて、
    /// Moodle に置かれた Google スライド・ドキュメント・ドライブとそのログイン（2026-12-14 利用者の指示）。
    /// Google フォームは今まで通り既定のブラウザ。from（今のページ）が Google のログインなら、
    /// 大学のアカウントのログイン（SSO）へ進めるよう、どの https でもアプリ内で開く。Windows 版 `SafeURL.opensInApp` と同じ。
    static func opensInApp(_ url: URL?, domain: String, from: URL? = nil) -> Bool {
        if isTrusted(url, domain: domain) { return true }
        guard let url, url.scheme?.lowercased() == "https", let host = url.host()?.lowercased() else { return false }
        if isGoogleForm(url) { return false }
        if googleHosts.contains(host) || host.hasSuffix(".googleusercontent.com") { return true }
        return from?.host()?.lowercased() == "accounts.google.com"
    }

    /// Google フォーム（アプリ内では開かない）
    static func isGoogleForm(_ url: URL?) -> Bool {
        guard let url, let host = url.host()?.lowercased() else { return false }
        return host == "forms.gle" || (host == "docs.google.com" && url.path().hasPrefix("/forms/"))
    }

    /// Campus Square のページの番号（_flowId）
    static func campusFlow(_ url: URL?) -> String? {
        url.flatMap { URLComponents(url: $0, resolvingAgainstBaseURL: false) }?.queryItems?.first { $0.name == "_flowId" }?.value
    }

    /// Campus Square のURLから、セッション固有の値（_flowExecutionKey など）を取り除く
    static func stableCampusURL(_ url: URL) -> String {
        guard var comps = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return url.absoluteString }
        if let flow = comps.queryItems?.first(where: { $0.name == "_flowId" })?.value {
            comps.queryItems = [URLQueryItem(name: "_flowId", value: flow)]
        } else {
            let kept = comps.queryItems?.filter { !$0.name.hasPrefix("_flowExecutionKey") && $0.name != "_eventId" }
            comps.queryItems = (kept?.isEmpty ?? true) ? nil : kept
        }
        comps.fragment = nil
        return comps.string ?? url.absoluteString
    }
}

extension UniversityConfig {
    var moodleHome: URL? { SafeURL.https(moodleBaseURL) }
    var moodleLoginURL: URL? { SafeURL.appending("/login/index.php", to: moodleBaseURL) }
    var moodleDashboard: URL? { SafeURL.appending("/my/", to: moodleBaseURL) }
    var moodleCourses: URL? { SafeURL.appending("/my/courses.php", to: moodleBaseURL) }
    var moodleUpcoming: URL? { SafeURL.appending("/calendar/view.php?view=upcoming", to: moodleBaseURL) }
    var moodleNotifications: URL? { SafeURL.appending("/message/output/popup/notifications.php", to: moodleBaseURL) }
    func moodleCourse(id: Int) -> URL? { SafeURL.appending("/course/view.php?id=\(id)", to: moodleBaseURL) }

    func loginSpec(for service: PortalService) -> LoginSpec { service == .moodle ? moodleLogin : campusLogin }
    func loginHost(for service: PortalService) -> String? {
        (service == .moodle ? moodleLoginURL : SafeURL.https(campusSquare.login))?.host()?.lowercased()
    }
    func startURL(for service: PortalService) -> URL? {
        service == .moodle ? moodleCourses : SafeURL.https(campusSquare.portal)
    }
}
