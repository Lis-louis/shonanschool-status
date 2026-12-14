import AppKit
import Observation
import UniformTypeIdentifiers
import WebKit

/// アプリ内ブラウザ（公式サイトをそのまま表示）。
/// - 大学のドメイン以外へのリンクは既定のブラウザで開く（Google のスライド・ドキュメント・ドライブはアプリ内。`SafeURL.opensInApp`）
/// - 公式ログインページを開いたときだけ、保存済みのID・パスワードを自動入力する
/// - ファイルのダウンロード（教材）・アップロード（課題提出）に対応
@MainActor
@Observable
final class BrowserController: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    let service: PortalService
    @ObservationIgnored let webView: WKWebView
    @ObservationIgnored weak var store: AppStore?
    @ObservationIgnored private var lastAutoSubmit: Date?
    @ObservationIgnored private var downloadNames: [ObjectIdentifier: URL] = [:]
    /// window.open を同じ画面で開く前のページ（ページの「閉じる」ボタンで戻る先）
    @ObservationIgnored private var returnURL: URL?
    /// アプリから開いたページ（ログインを挟んだら、そのあとで開き直す）
    @ObservationIgnored private var target: ReturnTarget?
    /// Google のログインの案内を出したか（起動につき一度）
    @ObservationIgnored private var googleHinted = false

    /// 「出席を登録」から開いたとき：ログインのあと、授業一覧でこの授業を選ぶ（Attendance.open）
    struct PendingAttendance { enum Stage { case list, selected }; var args: [String]; var stage: Stage; var at: Date }
    @ObservationIgnored var pendingAttendance: PendingAttendance?

    var canGoBack = false
    var canGoForward = false
    var isLoading = false
    var currentURL: URL?
    var title = ""
    var message: String?
    private(set) var hasLoaded = false

    init(service: PortalService, themeDomain: String?) {
        self.service = service
        webView = WebKitFactory.make(themeDomain: themeDomain)
        super.init()
        webView.navigationDelegate = self
        webView.uiDelegate = self
    }

    func load(_ url: URL) {
        hasLoaded = true
        // 出席のサイトは afterAttendance が続きを行うので、開き直さない
        target = url.host()?.lowercased() == store?.config.loginHost(for: service) ? ReturnTarget(url: url) : nil
        webView.load(URLRequest(url: url))
    }

    func loadIfNeeded(_ url: URL?) {
        guard !hasLoaded, let url else { return }
        load(url)
    }

    /// 「ログイン情報を入力」ボタン用（押したときはボタンも押す）
    func fillCredentialsNow() async {
        guard let store, let (spec, creds) = loginContext(store) else {
            message = "このページは自動入力の対象外です（設定した大学のログインページではありません）。"
            return
        }
        guard let creds else { message = "ID・パスワードが保存されていません。設定で保存してください。"; return }
        let r = await AutoLogin.run(in: webView, spec: spec, credentials: creds, submit: true, checkOnly: false)
        message = switch r {
        case "submitted": "ログイン情報を入力しました。"
        case "error": "ログインページにエラーが表示されています。ID・パスワードを確認してください。"
        default: "このページにログイン欄が見つかりません。"
        }
    }

    /// 現在のページが設定した大学のログインページ（https・ホスト一致）なら、その入力欄定義と資格情報を返す
    private func loginContext(_ store: AppStore) -> (LoginSpec, Credentials?)? {
        guard let url = webView.url, url.scheme == "https", let host = url.host()?.lowercased() else { return nil }
        // 出席キーワード登録（ID・パスワードはキャンパススクエアと同じ。学籍番号は大文字で）
        if service == .campus, host == store.attendance.host {
            return (store.config.campusLogin, AttendanceRules.upper(store.credentials(for: .campus)))
        }
        guard host == store.config.loginHost(for: service) else { return nil }
        return (store.config.loginSpec(for: service), store.credentials(for: service))
    }

    private func tryAutoLogin() async {
        guard let store, store.prefs.autoLogin, let (spec, creds) = loginContext(store), let creds else { return }
        guard await AutoLogin.run(in: webView, spec: spec, credentials: nil, submit: false, checkOnly: true) == "login" else { return }
        // 同じ失敗を繰り返さないよう、自動でボタンを押すのは30秒に1回まで
        let canSubmit = lastAutoSubmit.map { Date.now.timeIntervalSince($0) > 30 } ?? true
        let r = await AutoLogin.run(in: webView, spec: spec, credentials: creds, submit: canSubmit, checkOnly: false)
        if r == "submitted" { lastAutoSubmit = .now; message = "自動ログインしています…" }
        if r == "error" { message = "ログインに失敗したようです。ID・パスワードを確認してください。" }
    }

    /// ログインを挟んでポータルのトップなどに出たときは、押したページを開き直す。開き直したら true
    private func resumeTarget() async -> Bool {
        guard let store, target != nil else { return false }
        let page = webView.url, title = webView.title ?? ""
        var isLogin = false
        if let (spec, _) = loginContext(store) {
            isLogin = await AutoLogin.run(in: webView, spec: spec, credentials: nil, submit: false, checkOnly: true) == "login"
        }
        let next = target?.step(page: page, title: title, isLogin: isLogin)
        // 押したページと違うものが開いたときに診断ログで分かるよう、キャンパススクエアのページの題だけを残す
        if service == .campus, !isLogin, next == nil, let t = target, t.isAt(page) {
            store.diag(service.label, "開いたページ: \(SafeURL.campusFlow(t.url) ?? t.url.path())「\(title.prefix(40))」", ok: !title.contains("エラー"))
            if !title.contains("認証エラー") { target = nil }
        }
        guard let url = next else { return false }
        message = "ログインしたので、選んだページを開きます…"
        store.diag(service.label, "ログインのあと、選んだページを開き直しました: \(url.path())")
        webView.load(URLRequest(url: url))
        return true
    }

    private func sync() {
        canGoBack = webView.canGoBack
        canGoForward = webView.canGoForward
        isLoading = webView.isLoading
        currentURL = webView.url
        title = webView.title ?? ""
    }

    // MARK: WKNavigationDelegate

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { sync() }
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        sync()
        googleHint(webView.url)
    }

    /// Google のログインを初めて開いたとき、大学のアカウントで入ること・開けないときの道を知らせる
    private func googleHint(_ url: URL?) {
        guard !googleHinted, url?.host()?.lowercased() == "accounts.google.com" else { return }
        googleHinted = true
        message = "Google には大学のアカウントでログインしてください。うまくいかないときは右上の … から「既定のブラウザで開く」を選べます。"
    }

    /// 既定のブラウザに渡す。渡したこと・失敗したことを画面と診断ログに出す（押しても何も起きないように見えないよう）
    private func openOutside(_ url: URL) {
        let host = url.host() ?? url.absoluteString
        let label = service == .moodle ? "Moodle" : "Campus Square"
        if NSWorkspace.shared.open(url) {
            message = url.scheme?.lowercased() == "mailto" ? "メールのアプリで開きました。" : "\(host) は既定のブラウザで開きました。"
            store?.diag(label, "既定のブラウザで開く: \(host)")
        } else {
            message = "\(host) を既定のブラウザで開けませんでした。"
            store?.diag(label, "既定のブラウザで開けませんでした: \(host)", ok: false)
        }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        sync()
        Task {
            if await resumeTarget() { return }
            await tryAutoLogin()
            await afterAttendance()
        }
    }

    private struct ListProbe: Decodable { var list: Bool }

    /// 「出席を登録」から開いたとき：授業一覧でその授業を選ぶ。選んだ先（番号を入れる画面）の作りは、値を入れずに診断ログへ残す
    private func afterAttendance() async {
        guard var p = pendingAttendance, let store, webView.url?.host()?.lowercased() == store.attendance.host else { return }
        if Date.now.timeIntervalSince(p.at) > 90 { pendingAttendance = nil; return }
        let run: (String, [String: Any]) async -> Any? = { [weak self] script, args in
            try? await self?.webView.callAsyncJavaScript(script, arguments: args, in: nil, contentWorld: .defaultClient)
        }
        switch p.stage {
        case .list:
            guard let s = await run(Scripts.attendanceList, [:]) as? String, let d = s.data(using: .utf8),
                  (try? JSONDecoder().decode(ListProbe.self, from: d))?.list == true else { return } // まだログインページ
            let r = await run(Scripts.attendanceSelect, ["args": p.args]) as? String ?? "none"
            if r == "selected" {
                p.stage = .selected
                pendingAttendance = p
                message = "授業を選びました。先生が示した番号を選んで登録してください。"
            } else {
                pendingAttendance = nil
                message = "授業一覧からこの授業を選べませんでした。一覧から選んでください。"
            }
            store.diag("出席", "授業を選ぶ: \(r)", ok: r == "selected")
        case .selected:
            pendingAttendance = nil
            let shape = await run(Scripts.attendanceShape, [:]) as? String ?? "?"
            store.diag("出席", "選んだ先のページの作り: \(shape)")
        }
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { failed(error) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { failed(error) }

    private func failed(_ error: Error) {
        sync()
        let ns = error as NSError
        if ns.code == NSURLErrorCancelled || ns.code == 102 /* frame load interrupted (download) */ { return }
        message = "ページを開けませんでした：\(error.localizedDescription)"
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
        if navigationAction.shouldPerformDownload { return .download }
        guard let url = navigationAction.request.url, let scheme = url.scheme?.lowercased() else { return .allow }
        if ["about", "blob", "data", "javascript"].contains(scheme) { return .allow }
        let isMain = navigationAction.targetFrame?.isMainFrame ?? true
        let inApp = SafeURL.opensInApp(url, domain: store?.config.trustedDomain ?? "", from: webView.url)
        if isMain && !inApp {
            // 大学・Google のスライドなど以外のサイト・メールリンク等は既定のアプリで開く
            if ["http", "https", "mailto"].contains(scheme) {
                openOutside(url)
                // 最初に開いたページが外のサイトへ移ったときは、真っ白のままにせずトップを出す
                if webView.backForwardList.currentItem == nil, let store, let start = store.config.startURL(for: service) {
                    Task { self.load(start) }
                }
            }
            return .cancel
        }
        return .allow
    }

    /// 表示プロセスが落ちたとき（そのままだと真っ白になる）は開き直す
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if let url = webView.url ?? currentURL { webView.load(URLRequest(url: url)) } else { webView.reload() }
        message = "ページが応答しなくなったため、開き直しました。"
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        navigationResponse.canShowMIMEType ? .allow : .download
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }

    // MARK: WKDownloadDelegate

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String) async -> URL? {
        let dir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
        let safeName = (suggestedFilename as NSString).lastPathComponent.isEmpty ? "download" : (suggestedFilename as NSString).lastPathComponent
        var dest = dir.appendingPathComponent(safeName)
        var n = 1
        while FileManager.default.fileExists(atPath: dest.path) {
            let base = (safeName as NSString).deletingPathExtension, ext = (safeName as NSString).pathExtension
            dest = dir.appendingPathComponent(ext.isEmpty ? "\(base) (\(n))" : "\(base) (\(n)).\(ext)")
            n += 1
        }
        downloadNames[ObjectIdentifier(download)] = dest
        message = "ダウンロード中：\(dest.lastPathComponent)"
        return dest
    }

    func downloadDidFinish(_ download: WKDownload) {
        if let dest = downloadNames.removeValue(forKey: ObjectIdentifier(download)) {
            message = "ダウンロードしました：\(dest.lastPathComponent)"
            NSWorkspace.shared.activateFileViewerSelecting([dest])
        }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        message = "ダウンロードに失敗しました：\(error.localizedDescription)"
    }

    // MARK: WKUIDelegate

    /// target=_blank / window.open は同じ画面で開く（「閉じる」で戻れるよう、開く前のページを覚えておく）
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url {
            if SafeURL.opensInApp(url, domain: store?.config.trustedDomain ?? "", from: webView.url) {
                returnURL = webView.url
                webView.load(navigationAction.request)
            } else if ["http", "https"].contains(url.scheme?.lowercased() ?? "") { openOutside(url) }
        }
        return nil
    }

    /// ページが window.close() したとき（キャンパススクエアの「閉じる」ボタンなど）は、開く前のページへ戻る
    func webViewDidClose(_ webView: WKWebView) {
        if let url = returnURL {
            returnURL = nil
            webView.load(URLRequest(url: url))
        } else if webView.canGoBack {
            webView.goBack()
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.runModal()
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "キャンセル")
        return alert.runModal() == .alertFirstButtonReturn
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo) async -> [URL]? {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = true
        return panel.runModal() == .OK ? panel.urls : nil
    }
}
