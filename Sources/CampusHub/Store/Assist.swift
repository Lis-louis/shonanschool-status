import AppKit
import Carbon.HIToolbox
import CoreGraphics
import Observation
import SwiftUI
import WebKit

/// 「AI に聞く」：画面の範囲を選ぶか、アプリ内ブラウザのページを読んで、lisorizon-MLX（この Mac の中の AI）に聞く。
/// Windows 版 windows/src/main/assist.js と同じ流れ・同じ文にすること。
/// - 設定の「AI に聞く」がオンのときだけ動く（既定はオン。lisorizon-MLX とモデルは、利用者が押したときだけ入れる）
/// - 小さな窓を、ほかのアプリの上にも出せる。⌃⇧Space で、どの画面からでも範囲を選んで聞ける
/// - 送る先は 127.0.0.1 の lisorizon-MLX だけ。やりとりは保存しない（アプリを終了すると消える）
@MainActor
@Observable
final class Assist {
    static let shortcutLabel = "⌃⇧Space（control＋shift＋スペース）"

    @ObservationIgnored weak var store: AppStore?

    // lisorizon-MLX の様子
    var installed = LocalAI.isInstalled
    var running = false
    var version: String?
    var models: [LocalAI.Model] = []
    var download: LocalAI.Status.Download?
    var protection: String?
    var checked = false

    /// 入れる・起こす・モデルを取る
    struct Job: Equatable {
        enum Kind { case install, start, pull }
        var kind: Kind
        var phase = ""
        var percent: Int?
        var model = ""
        var error: String?
    }
    var task: Job?

    var history: [AssistEntry] = []
    var busy = false
    /// 空なら自動（ページから探す）、"-" なら指定なし
    var course = ""
    var shortcutOK: Bool?
    /// 最後に表示したアプリ内ブラウザ（「このページから」で読む）
    var lastBrowser: PortalService?
    var windowOpen = false

    @ObservationIgnored private var pollTask: Task<Void, Never>?
    @ObservationIgnored private var sendTask: Task<Void, Never>?
    @ObservationIgnored private var window: NSWindow?
    @ObservationIgnored private let hotKey = HotKey()
    @ObservationIgnored private var keyMonitor: Any?
    /// 窓で書いている質問（⌘V で画像を貼ったときに、いっしょに送る）
    var draft = ""
    @ObservationIgnored private var capturing = false

    var enabled: Bool { store?.prefs.aiEnabled ?? false }
    var mode: AssistMode { AssistMode(raw: store?.prefs.aiMode) }
    var tiers: [LocalAI.TierStatus] { LocalAI.plan(models) }
    var missingTiers: [LocalAI.Tier] { LocalAI.tiersFor().filter { t in !models.contains { $0.id == t.id } } }
    var nextModel: String? { LocalAI.modelOrder(models).first }
    var unsupported: String? { LocalAI.unsupportedReason }
    var working: Bool { task != nil && task?.error == nil }

    // MARK: - 設定が変わったとき

    func apply() {
        if enabled {
            if shortcutOK != true {
                HotKey.action = { [weak self] in self?.askScreen() }
                shortcutOK = hotKey.register()
            }
            if pollTask == nil {
                pollTask = Task { [weak self] in
                    while !Task.isCancelled {
                        await self?.refresh()
                        try? await Task.sleep(for: .seconds(4))
                    }
                }
            }
        } else {
            hotKey.unregister()
            shortcutOK = nil
            pollTask?.cancel(); pollTask = nil
            cancel()
            window?.orderOut(nil); windowOpen = false
            Task { await refresh() }
        }
    }

    func refresh() async {
        let st = enabled ? await LocalAI.status() : nil
        installed = LocalAI.isInstalled || st != nil
        running = st != nil
        version = st?.version
        // 止まっているときは、フォルダから入っているモデルを調べる
        let m = st?.models ?? (enabled ? LocalAI.modelsOnDisk() : [])
        if m != models { models = m }
        if st?.download != download { download = st?.download }
        protection = st?.protection
        checked = true
        store?.smart.readyChanged()
    }

    // MARK: - lisorizon-MLX を入れる・起こす・モデルを取る

    /// 「AI を使えるようにする」：足りないものを順に入れる（lisorizon-MLX → この Mac のメモリで動く返答専用のモデル）
    func setupAll() async {
        guard enabled, !working else { return }
        if let why = unsupported { task = Job(kind: .install, error: why); return }
        if !LocalAI.isInstalled, await LocalAI.status() == nil {
            await install()
            if task?.error != nil || !enabled { return }
        }
        if await LocalAI.status() == nil, !(await LocalAI.start()) {
            task = Job(kind: .start, error: Self.startHelp)
            return
        }
        if enabled { await pullModels() }
    }

    static let startHelp = "lisorizon-MLX を起こせませんでした。lisorizon-MLX を開いて、設定の「API」で「ほかのアプリから使う」をオンにしてください"

    func install() async {
        guard !working else { return }
        if let why = unsupported { task = Job(kind: .install, error: why); return }
        task = Job(kind: .install, phase: "download")
        do {
            let v = try await LocalAI.install { [weak self] phase in self?.task = Job(kind: .install, phase: phase) }
            store?.diag("AI", "lisorizon-MLX \(v) を入れました")
            store?.toast = "lisorizon-MLX を入れました。「アプリケーション」と Launchpad からも開けます"
            task = Job(kind: .start, phase: "start")
            guard await LocalAI.start() else { throw LocalAI.Failure(message: Self.startHelp) }
            task = nil
        } catch {
            store?.diag("AI", "lisorizon-MLX を入れられませんでした: \(error.localizedDescription)", ok: false)
            task = Job(kind: .install, error: error.localizedDescription)
        }
        await refresh()
    }

    func start() async {
        guard !working else { return }
        task = Job(kind: .start, phase: "start")
        task = await LocalAI.start() ? nil : Job(kind: .start, error: Self.startHelp)
        await refresh()
    }

    /// 返答専用のモデルのうち、この Mac のメモリで動くのに入っていないものを、軽い順に取る。
    /// 軽いものが入れば、残りを取っているあいだも聞ける
    func pullModels() async {
        guard !working else { return }
        task = Job(kind: .pull, phase: "download", percent: 0, model: missingTiers.first?.title ?? "")
        var current: LocalAI.Tier?
        do {
            guard await LocalAI.start() else { throw LocalAI.Failure(message: "lisorizon-MLX を起こせませんでした") }
            await refresh()
            let todo = missingTiers
            for (i, t) in todo.enumerated() {
                current = t
                let step = todo.count > 1 ? "（\(i + 1)/\(todo.count)）" : ""
                task = Job(kind: .pull, phase: "download", percent: 0, model: t.title + step)
                try await LocalAI.pull(t.repo)
                var seen = false
                while true {
                    try await Task.sleep(for: .milliseconds(1500))
                    guard let st = await LocalAI.status() else { throw LocalAI.Failure(message: "lisorizon-MLX が止まりました") }
                    let d = st.download
                    if let e = d?.error { throw LocalAI.Failure(message: e) }
                    if let d { seen = true; task = Job(kind: .pull, phase: "download", percent: Int(d.progress * 100), model: t.title + step) }
                    if d == nil || d!.done, seen || st.models.contains(where: { $0.id == t.id }) { break }
                }
                store?.diag("AI", "モデル \(t.title) を入れました")
                await refresh()
            }
            task = nil
        } catch {
            let status = (error as? LocalAI.Failure)?.status
            let msg = status == 401 || status == 403
                ? "lisorizon-MLX がモデルの取得を断りました（鍵が必要な設定です）。lisorizon-MLX を開いて、「モデル」から Gemma 4 E2B などをダウンロードしてください"
                : (current.map { "\($0.title) を入れられませんでした：" } ?? "") + error.localizedDescription
            store?.diag("AI", "モデルを入れられませんでした: \(msg)", ok: false)
            task = Job(kind: .pull, error: msg)
        }
        await refresh()
    }

    func openMLX() {
        if !LocalAI.openApp() { NSWorkspace.shared.open(LocalAI.releasesPage) }
    }

    // MARK: - 窓

    func open() {
        guard enabled, let store else { return }
        if window == nil {
            let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 460, height: 720),
                             styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
            w.title = "AI に聞く — キャンパスハブ"
            w.isReleasedWhenClosed = false
            w.minSize = NSSize(width: 340, height: 420)
            w.collectionBehavior = [.fullScreenAuxiliary, .moveToActiveSpace]
            w.contentView = NSHostingView(rootView: AssistView().environment(store))
            if let screen = NSScreen.main ?? NSScreen.screens.first {
                let a = screen.visibleFrame
                w.setFrameTopLeftPoint(NSPoint(x: a.maxX - 480, y: a.maxY - 20))
            }
            NotificationCenter.default.addObserver(forName: NSWindow.willCloseNotification, object: w, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated {
                    self?.windowOpen = false
                    // 窓を閉じたら、聞いている途中でなければすぐモデルを降ろす
                    if self?.busy == false { LocalAI.ModelKeeper.shared.end("window", after: 0) }
                }
            }
            window = w
            // ⌘V：クリップボードが画像なら、その画像で聞く（文字なら、ふつうに貼る）
            let windowID = w.windowNumber
            keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] e in
                guard e.windowNumber == windowID, e.modifierFlags.intersection(.deviceIndependentFlagsMask) == .command,
                      e.charactersIgnoringModifiers == "v" else { return e }
                let used = MainActor.assumeIsolated { () -> Bool in
                    // 答えを待っているあいだは、ふつうの貼り付けに任せる
                    guard let self, !self.busy, let img = Self.pastedImage() else { return false }
                    if self.askImage(img, text: self.draft) { self.draft = "" }
                    return true
                }
                return used ? nil : e
            }
        }
        applyPinned()
        window?.makeKeyAndOrderFront(nil)
        NSApp.activate()
        windowOpen = true
        Task { await refresh() }
    }

    func applyPinned() {
        window?.level = (store?.prefs.aiPinned ?? true) ? .floating : .normal
    }

    // MARK: - 画面の範囲を選ぶ

    /// macOS の「範囲を選んで撮る」（screencapture -i）で撮る。やめたら nil。画面収録の許可が無ければ理由を返す
    private func captureRegion() async -> Result<(image: String, thumb: Data?), LocalAI.Failure>? {
        if !CGPreflightScreenCaptureAccess() {
            _ = CGRequestScreenCaptureAccess()
            return .failure(LocalAI.Failure(message: "画面を読むには、「システム設定 → プライバシーとセキュリティ → 画面とシステムオーディオの収録」でキャンパスハブをオンにして、キャンパスハブを開き直してください。"))
        }
        let file = FileManager.default.temporaryDirectory.appending(path: "campushub-shot-\(UUID().uuidString).png")
        defer { try? FileManager.default.removeItem(at: file) }
        let wasVisible = window?.isVisible ?? false
        window?.orderOut(nil)
        defer { if wasVisible { window?.orderFront(nil) } }
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
        p.arguments = ["-i", "-x", "-o", "-t", "png", file.path]
        let ok: Bool = await withCheckedContinuation { c in
            p.terminationHandler = { _ in c.resume(returning: true) }
            do { try p.run() } catch { p.terminationHandler = nil; c.resume(returning: false) }
        }
        guard ok, let img = NSImage(contentsOf: file), let p = Self.imagePayload(img) else { return nil }
        return .success(p)
    }

    /// 送る画像（長い辺 1600px までの JPEG の data: URL）と、やりとりに出す小さな絵
    static func imagePayload(_ img: NSImage) -> (image: String, thumb: Data?)? {
        guard let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil), let full = jpeg(cg, maxSide: 1600) else { return nil }
        return ("data:image/jpeg;base64," + full.base64EncodedString(), jpeg(cg, maxSide: 360, quality: 0.8))
    }

    /// 貼り付けた・窓に落とした画像で聞く。聞いたら true（呼ぶ側は、そのときだけ書きかけの質問を消す）
    @discardableResult
    func askImage(_ img: NSImage, text: String = "") -> Bool {
        guard enabled, !busy else { return false }
        guard installed || running else { open(); return false }
        guard let p = Self.imagePayload(img) else { fail(text, "画像を読めませんでした。別の形（PNG・JPEG）で試してください。"); return false }
        open()
        send(AssistTurn(text: text, image: p.image), thumb: p.thumb)
        return true
    }

    /// クリップボードの画像（Finder でコピーした画像ファイルも）。文字のときは、ふつうに貼るので nil
    static func pastedImage(_ pb: NSPasteboard = .general) -> NSImage? {
        if let urls = pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL],
           let u = urls.first, let img = NSImage(contentsOf: u) { return img }
        if pb.string(forType: .string) != nil { return nil }
        return pb.canReadObject(forClasses: [NSImage.self], options: nil) ? NSImage(pasteboard: pb) : nil
    }

    /// 長い辺が maxSide までの JPEG にする（透明なところは白）
    static func jpeg(_ cg: CGImage, maxSide: CGFloat, quality: Double = 0.88) -> Data? {
        let w = CGFloat(cg.width), h = CGFloat(cg.height)
        let s = min(1, maxSide / max(w, h, 1))
        let nw = max(1, Int(w * s)), nh = max(1, Int(h * s))
        guard let ctx = CGContext(data: nil, width: nw, height: nh, bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
        ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
        ctx.fill(CGRect(x: 0, y: 0, width: nw, height: nh))
        ctx.interpolationQuality = .high
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: nw, height: nh))
        guard let out = ctx.makeImage() else { return nil }
        return NSBitmapImageRep(cgImage: out).representation(using: .jpeg, properties: [.compressionFactor: quality])
    }

    /// 画面の範囲を選んで聞く（⌃⇧Space・窓の「画面から」）
    func askScreen(_ text: String = "") {
        guard enabled, !busy, !capturing else { return }
        // まだ lisorizon-MLX が入っていなければ、範囲を選ばせずに、入れてもらう案内を出す
        guard installed || running else { open(); return }
        capturing = true
        Task {
            defer { capturing = false }
            let shot = await captureRegion()
            open()
            switch shot {
            case .success(let s)?: send(AssistTurn(text: text, image: s.image), thumb: s.thumb)
            case .failure(let e)?: fail(text, e.message)
            case nil: break
            }
        }
    }

    // MARK: - アプリ内ブラウザのページを読む

    /// 問題を読むための文を取り出す（選んだ部分があれば、それだけ）。Windows 版の PAGE_SCRIPT と同じ
    static let pageScript = #"""
    const sel = String(getSelection() || '').trim();
    const root = document.querySelector('#region-main, [role=main], main') || document.body;
    const marks = [];
    for (const el of root.querySelectorAll('input[type=radio]:checked, input[type=checkbox]:checked')) {
      const l = (el.labels && el.labels[0] && el.labels[0].innerText || '').trim() || ((el.closest('label, div') || {}).innerText || '').trim();
      if (l) marks.push('［選択中］' + l.slice(0, 200));
    }
    const crumbs = [...document.querySelectorAll('.breadcrumb li, nav ol.breadcrumb li')].map(li => li.innerText.trim()).filter(Boolean).slice(0, 8);
    const heading = (document.querySelector('.page-header-headings h1, #page-header h1, h1') || {}).innerText || '';
    const text = sel || ((root.innerText || '') + (marks.length ? '\n\n' + marks.join('\n') : ''));
    return { selected: !!sel, text: text.slice(0, 40000), title: document.title, heading: heading.trim(), crumbs };
    """#

    /// アプリ内ブラウザで開いているページを読んで聞く
    func askPage(_ text: String = "", browser: BrowserController? = nil) {
        guard enabled, !busy, let store else { return }
        open()
        let b = browser ?? lastBrowser.map { store.browser(for: $0) }
        guard let b, let url = b.currentURL, url.scheme == "https" else {
            fail(text, "キャンパスハブで Moodle か Campus Square の「ブラウザ」を開いて、問題のページを表示してから押してください。ほかのアプリ（Safari や Chrome の Google フォームなど）は「画面から」で聞けます。")
            return
        }
        Task {
            let raw: Any?
            do { raw = try await b.webView.callAsyncJavaScript(Self.pageScript, arguments: [:], in: nil, contentWorld: .defaultClient) }
            catch { fail(text, "ページを読めませんでした：\(error.localizedDescription)"); return }
            let o = raw as? [String: Any] ?? [:]
            var turn = AssistTurn(text: text, page: AssistPage(title: o["title"] as? String ?? "", host: url.host() ?? "",
                                                              text: o["text"] as? String ?? "", selected: o["selected"] as? Bool ?? false))
            var thumb: Data?
            // 文がほとんど無いページ（画像だけの問題など）は、見えている部分を画像で送る
            if (turn.page?.text.trimmingCharacters(in: .whitespacesAndNewlines).count ?? 0) < 200,
               let img = try? await b.webView.takeSnapshot(configuration: nil),
               let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil),
               let jpeg = Self.jpeg(cg, maxSide: 1600) {
                turn.image = "data:image/jpeg;base64," + jpeg.base64EncodedString()
                thumb = Self.jpeg(cg, maxSide: 360, quality: 0.8)
            }
            var guessed: String?
            if course.isEmpty {
                guessed = AssistPrompts.guessCourse(heading: o["heading"] as? String, crumbs: o["crumbs"] as? [String] ?? [],
                                                    courses: store.moodle.value?.courses ?? [])
            }
            send(turn, thumb: thumb, guessedCourse: guessed)
        }
    }

    /// 送る前に失敗したことを、やりとりの中に出す
    private func fail(_ text: String, _ message: String) {
        history.append(AssistEntry(role: .user, turn: AssistTurn(text: text)))
        history.append(AssistEntry(role: .assistant, error: message, done: true, mode: mode))
    }

    // MARK: - 聞く

    func send(_ turn: AssistTurn, thumb: Data? = nil, guessedCourse: String? = nil) {
        guard enabled, !busy else { return }
        var turn = turn
        turn.text = String(turn.text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(4000))
        guard !turn.text.isEmpty || turn.image != nil || turn.page != nil else { return }
        let mode = self.mode
        // 授業：選んだもの → このページから見つけたもの → それまでの質問で使ったもの
        let course: String? = self.course == "-" ? nil
            : !self.course.isEmpty ? self.course
            : guessedCourse ?? history.last(where: { $0.course != nil })?.course
        history.append(AssistEntry(role: .user, turn: turn, thumb: thumb, course: course))
        history.append(AssistEntry(role: .assistant, mode: mode))
        let idx = history.count - 1
        busy = true
        LocalAI.ModelKeeper.shared.begin("window")
        let think = store?.prefs.aiThink ?? true
        sendTask = Task {
            defer {
                if idx < history.count { history[idx].done = true }
                busy = false
                sendTask = nil
                // 続けて聞くことが多いので少し待ってから降ろす。窓がもう閉じていればすぐ
                LocalAI.ModelKeeper.shared.end("window", after: windowOpen ? LocalAI.releaseAfterWindow : 0)
                Task { await refresh() }
            }
            do {
                if await LocalAI.status() == nil {
                    guard LocalAI.isInstalled else {
                        throw LocalAI.Failure(message: "lisorizon-MLX が入っていません。この窓の上の「lisorizon-MLX を入れて使えるようにする」から入れてください")
                    }
                    guard await LocalAI.start() else { throw LocalAI.Failure(message: Self.startHelp) }
                    await refresh()
                }
                // 今の空きメモリで動くいちばん賢いモデルから。メモリが足りずに断られた・降ろされたら、1 つ軽いモデルで聞き直す
                let order = LocalAI.modelOrder(models)
                guard !order.isEmpty else { throw LocalAI.Failure(message: "返答に使うモデルがありません。この窓の上の「モデルを入れる」から入れてください") }
                // 画面の切り抜きは、OCR で読んだ文も添える（小さいモデルが細かい文字を読みまちがえないように。読めなければ画像だけ）
                let u = idx - 1
                if let image = history[u].turn.image, history[u].turn.ocr == nil {
                    history[idx].status = "画面の文字を読んでいます…"
                    history[u].turn.ocr = await OCR.recognize(dataURL: image)
                    if idx < history.count { history[idx].status = nil }
                }
                let messages = AssistPrompts.buildMessages(Array(history.dropLast()), mode: mode, course: course, tools: true)
                for (i, model) in order.enumerated() {
                    history[idx].model = LocalAI.title(of: model)
                    history[idx].coldStart = !models.contains { $0.id == model && ["loaded", "busy"].contains($0.state) }
                    history[idx].content = ""
                    history[idx].reasoning = ""
                    history[idx].calcs = []
                    do {
                        await LocalAI.ModelKeeper.shared.use(model)
                        // 計算はアプリの道具で行う（AI は式を立てるだけ）。道具を呼んだら、計算の結果を返して続きを書いてもらう
                        var finish: String?
                        _ = try await AssistTools.loop(messages, once: { [weak self] msgs in
                            guard let self, idx < self.history.count else { throw CancellationError() }
                            self.history[idx].content = ""
                            let calls = AssistTools.Collector()
                            let body = try LocalAI.chatBody(model: model, messages: msgs, think: think, tools: AssistTools.tools)
                            finish = try await LocalAI.chat(body: body, toolCalls: calls) { [weak self] c, r in
                                guard let self, idx < self.history.count else { return }
                                self.history[idx].content += c
                                self.history[idx].reasoning += r
                            }
                            return (self.history[idx].content, calls.list)
                        }, onCall: { [weak self] result in
                            guard let self, idx < self.history.count else { return }
                            self.history[idx].calcs.append(result)
                        })
                        // 答えが空：途中で降ろされたなら軽いモデルで聞き直す（考えるのに字数を使い切ったなら、聞き直さずに伝える）
                        if history[idx].content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { throw LocalAI.emptyAnswer(finish: finish) }
                        break
                    } catch {
                        let f = error as? LocalAI.Failure
                        guard !Task.isCancelled, i + 1 < order.count,
                              LocalAI.isMemoryError(code: f?.code, message: error.localizedDescription) else { throw error }
                        let next = LocalAI.title(of: order[i + 1])
                        history[idx].note = LocalAI.retryNote(code: f?.code, next: next)
                        store?.diag("AI", "\(LocalAI.title(of: model)) が使えませんでした（\(f?.code ?? error.localizedDescription)）。\(next) で聞き直します", ok: false)
                        await refresh()
                    }
                }
            } catch {
                guard idx < history.count else { return }
                if Task.isCancelled || (error as? URLError)?.code == .cancelled || error is CancellationError {
                    history[idx].error = history[idx].content.isEmpty ? "止めました" : nil
                } else if turn.image != nil, error.localizedDescription.range(of: "image|vision|画像", options: [.regularExpression, .caseInsensitive]) != nil {
                    history[idx].error = "\(history[idx].model ?? "このモデル") で画像を読めませんでした。lisorizon-MLX でこのモデルの設定を開き、画像も読む形にしてください"
                } else if let u = error as? URLError, [.cannotConnectToHost, .networkConnectionLost, .timedOut].contains(u.code) {
                    history[idx].error = "lisorizon-MLX とつながりませんでした。lisorizon-MLX が動いているか確かめてください"
                } else {
                    history[idx].error = error.localizedDescription
                }
            }
        }
    }

    func cancel() { sendTask?.cancel() }

    func reset() {
        cancel()
        history = []
    }
}

/// どのアプリを使っていても効く近道（Carbon の RegisterEventHotKey。アクセシビリティの許可は要らない）
@MainActor
final class HotKey {
    static var action: (@MainActor () -> Void)?
    private var ref: EventHotKeyRef?
    private var handler: EventHandlerRef?

    /// ⌃⇧Space を登録する。ほかのアプリが使っていれば false
    func register() -> Bool {
        if handler == nil {
            var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
            _ = InstallEventHandler(GetApplicationEventTarget(), hotKeyPressed, 1, &spec, nil, &handler)
        }
        guard ref == nil else { return true }
        let id = EventHotKeyID(signature: OSType(0x4348_4B59), id: 1) // 'CHKY'
        return RegisterEventHotKey(UInt32(kVK_Space), UInt32(controlKey | shiftKey), id, GetApplicationEventTarget(), 0, &ref) == noErr
    }

    func unregister() {
        if let ref { UnregisterEventHotKey(ref) }
        ref = nil
    }
}

/// Carbon から呼ばれる（C の関数なので、ここでは何も持たない）
private func hotKeyPressed(_: EventHandlerCallRef?, _: EventRef?, _: UnsafeMutableRawPointer?) -> OSStatus {
    Task { @MainActor in HotKey.action?() }
    return noErr
}
