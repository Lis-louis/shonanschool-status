import Foundation
import Observation

/// AI（lisorizon-MLX）を使う人向けの機能：大学メール（Gmail）の整理・フォームの控えメールでの回答確認・今日のタスク。
/// Windows 版 windows/src/main/smart.js と同じ動き。
/// - どれも AI を使えるとき（設定の「AI に聞く」がオンで、lisorizon-MLX と返答用のモデルが入っている）だけ動く。
///   AI が無い人には出さない（言葉で仕分けるなどの代わりも出さない。利用者が決めた：2026-12-10）
/// - Gmail は、使う人が Google Cloud で作ったクライアントで、読み取り専用（gmail.readonly）
/// - メールの本文と AI の結果はメモリの中だけ（ファイルに残さない）。AI に送る先は 127.0.0.1 の lisorizon-MLX だけ
/// - AI は裏で 1 つずつ。いちばん軽いモデルで、考える時間なし（AI に聞くの窓で聞いているあいだは待つ）
@MainActor
@Observable
final class Smart {
    static let maxMails = 40 // 取るメールの数
    static let maxAIMails = 25 // AI に読ませるメールの数（新しい順）

    @ObservationIgnored weak var store: AppStore?
    @ObservationIgnored let google = GoogleAuth()

    var mail: LoadState<MailSnapshot> = .notConfigured("")
    private(set) var googleSignedIn = GoogleSecrets.read(.refreshToken) != nil
    private(set) var googleClientSaved = GoogleSecrets.read(.clientSecret) != nil
    var googleBusy = false

    /// AI の結果（メールの id → 結果）と本文。メモリの中だけ
    private(set) var ai: [String: MailAIResult] = [:]
    @ObservationIgnored private var bodies: [String: String] = [:]
    /// 裏で AI に頼んでいることの様子
    private(set) var working = false
    private(set) var pending = 0
    private(set) var workError: String?
    @ObservationIgnored private var receipts: [(text: String, date: Date)]?

    /// 今日のタスクのひとこと
    struct Today: Equatable {
        var key = ""
        var summary = ""
        var tips: [String: String] = [:]
        var loading = false
        var error: String?
    }
    private(set) var today = Today()

    /// フォームの課題の場所：締切つき（deadlines）か、締切の書かれていないもの（forms）か
    private enum Ref { case deadline(Int), form(Int) }

    @ObservationIgnored private var queue: Task<Void, Never>?
    /// 並んでいる頼みの数（0 になったらモデルを降ろす）
    @ObservationIgnored private var queued = 0
    /// 提出の確認の結果（URL＋ページの文 → 根拠の文か nil）。メモリの中だけ
    @ObservationIgnored private var submitAI: [String: String?] = [:]
    @ObservationIgnored private var todayTimer: Task<Void, Never>?
    @ObservationIgnored private var lastReady: Bool?

    // MARK: - 使えるか

    /// AI を使えるか（「AI に聞く」がオンで、lisorizon-MLX と返答用のモデルが入っている）
    var ready: Bool {
        guard let store, store.prefs.aiEnabled else { return false }
        let a = store.assist
        return a.installed && a.unsupported == nil && a.tiers.contains(where: \.installed)
    }

    var googleClientReady: Bool { !(store?.config.mail.googleClientID.isEmpty ?? true) && googleClientSaved }

    /// 画面に出すメール（AI の結果を付ける。本文は渡さない）
    var mailView: LoadState<MailSnapshot> {
        guard case .loaded(var v) = mail else { return mail }
        for i in v.messages.indices {
            v.messages[i].ai = ai[v.messages[i].id] ?? (v.messages[i].needsAI ? nil : MailAIResult(category: .other))
        }
        return .loaded(v)
    }

    /// AI を使えるようになった（lisorizon-MLX とモデルを入れた・設定でオンにした）ら、メールと今日のタスクを読む
    func readyChanged() {
        let r = ready
        guard r != lastReady else { return }
        lastReady = r
        // 起動直後は、lisorizon-MLX の様子が分かる前に読み込みが始まる。分かった時点でまだ読んでいなければ読む
        if r, mail.value == nil, !mail.isLoading { Task { await loadMail() } }
        if r { scheduleToday(delay: 0) }
        if r { checkSubmissions() }
    }

    // MARK: - Google

    func saveClient(id: String, secret: String) -> String? {
        let i = id.trimmingCharacters(in: .whitespacesAndNewlines)
        let s = secret.trimmingCharacters(in: .whitespacesAndNewlines)
        guard i.hasSuffix(".apps.googleusercontent.com") else { return "クライアントIDは「….apps.googleusercontent.com」の形です。" }
        guard !s.isEmpty else { return "クライアントシークレットを入力してください。" }
        // 以前の版の Google の情報を消す処理が、これから保存するものを消さないように
        store?.markMailDataRemoved()
        GoogleSecrets.save(s, .clientSecret)
        googleClientSaved = GoogleSecrets.read(.clientSecret) != nil
        guard googleClientSaved else { return "キーチェーンへの保存に失敗しました。" }
        store?.config.mail.googleClientID = i
        store?.toast = "Googleのクライアント情報を保存しました"
        return nil
    }

    func signIn() async {
        guard let store, !googleBusy else { return }
        googleBusy = true
        defer { googleBusy = false }
        do {
            store.diag("メール", "ブラウザでGoogleのログインを開きました")
            try await google.signIn(clientID: store.config.mail.googleClientID, loginHint: store.config.mail.address)
            googleSignedIn = true
            store.diag("メール", "Googleとの連携が完了しました")
            store.toast = "Googleと連携しました"
            await loadMail()
        } catch {
            store.diag("メール", "Googleのログインに失敗: \(error.localizedDescription)", ok: false)
            store.toast = error.localizedDescription
        }
    }

    func signOut() async {
        await google.signOut()
        googleSignedIn = false
        ai = [:]
        bodies = [:]
        receipts = nil
        mail = .notConfigured("Googleとの連携を解除しました。")
        store?.toast = "Googleとの連携を解除しました"
    }

    // MARK: - 読み込み（AppStore.refresh から）

    /// メールを読み、AI に整理を頼む（裏で）。AI を使えないときは何もしない
    func loadMail() async {
        guard let store, ready else { mail = .notConfigured(""); return }
        if store.prefs.useSampleData {
            let s = SampleData.mail(trustedDomain: store.config.trustedDomain)
            for m in s.messages { if let r = m.ai { ai[m.id] = r } }
            mail = .loaded(s)
            return
        }
        guard googleSignedIn else {
            mail = .notConfigured(googleClientReady
                ? "Googleと連携していません。設定 → メール →「Googleでログイン」を押してください。"
                : "メールを読み込むには、設定 → メール でGoogleとの連携を設定してください。")
            return
        }
        mail = .loading
        do {
            let token = try await google.validAccessToken(clientID: store.config.mail.googleClientID)
            let client = GmailClient(token: token)
            let r = try await client.fetch(query: store.config.mail.searchQuery, max: Self.maxMails)
            let domain = store.config.trustedDomain
            let messages = r.messages.map { GmailClient.convert($0, trustedDomain: domain) }.sorted { $0.date > $1.date }
            // 消えたメールの結果は捨てる
            let ids = Set(messages.map(\.id))
            ai = ai.filter { ids.contains($0.key) }
            bodies = bodies.filter { ids.contains($0.key) }
            // AI に読ませるメールの本文（まだ読んでいないものだけ）
            let targets = messages.filter { $0.needsAI && ai[$0.id] == nil }.prefix(Self.maxAIMails)
            for m in targets where bodies[m.id] == nil {
                bodies[m.id] = (try? await client.body(id: m.id)) ?? ""
            }
            mail = .loaded(MailSnapshot(email: r.email, messages: messages, unreadCount: r.unread))
            store.diag("メール", "\(messages.count)通を取得（未読 \(r.unread)・AI が読むもの \(targets.count)通）")
            do { receipts = try await client.formReceipts() } catch {
                receipts = nil
                store.diag("メール", "フォームの控えメールを読めませんでした: \(error.localizedDescription)", ok: false)
            }
            classify()
            // コースのページのフォームを先に読み終えていたら、ここで照合する
            if let snap = store.moodle.value, !snap.formsLoading { matchReceipts() }
        } catch GoogleAuthError.notSignedIn {
            googleSignedIn = false
            mail = .notConfigured(GoogleAuthError.notSignedIn.localizedDescription)
        } catch {
            store.diag("メール", error.localizedDescription, ok: false)
            mail = .failed(error.localizedDescription)
        }
    }

    // MARK: - AI に頼む（裏で 1 つずつ）

    /// 頼みごとを順に並べる（同時に 2 つ頼まない）。並んでいるものが無くなったら、少し待ってモデルを降ろす
    private func enqueue(_ work: @escaping @MainActor () async -> Void) {
        let prev = queue
        if queued == 0 { LocalAI.ModelKeeper.shared.begin("background") }
        queued += 1
        queue = Task { @MainActor [weak self] in
            await prev?.value
            await work()
            guard let self else { return }
            self.queued -= 1
            if self.queued == 0 { LocalAI.ModelKeeper.shared.end("background", after: LocalAI.releaseAfterBackground) }
        }
    }

    /// AI に聞いて、答えの文をまるごと返す。いちばん軽いモデル・考える時間なし
    private func ask(_ messages: [[String: Any]], maxTokens: Int = 1200) async throws -> String {
        guard let store else { throw LocalAI.Failure(message: "アプリが閉じられました") }
        // AI に聞くの窓で聞いているあいだは待つ（学生の質問を先に）
        var waited = 0
        while store.assist.busy && waited < 600 { try? await Task.sleep(for: .seconds(1)); waited += 1 }
        if await LocalAI.status() == nil {
            guard LocalAI.isInstalled, await LocalAI.start(timeout: 60) else { throw LocalAI.Failure(message: Assist.startHelp) }
            await store.assist.refresh()
        }
        guard let model = LocalAI.modelOrder(store.assist.models).last else { throw LocalAI.Failure(message: "返答に使うモデルがありません") }
        var text = ""
        await LocalAI.ModelKeeper.shared.use(model)
        let body = try LocalAI.chatBody(model: model, messages: messages, think: false, maxTokens: maxTokens)
        try await LocalAI.chat(body: body) { content, _ in text += content }
        return text
    }

    /// AI がまだ読んでいない、本文を取ってある大学・Moodle のメール
    private func unread(_ snap: MailSnapshot) -> [MailMessage] {
        snap.messages.filter { m in
            guard m.needsAI, ai[m.id] == nil else { return false }
            return bodies[m.id] != nil
        }
    }

    /// まだ AI が読んでいない大学・Moodle のメールを、3 通ずつ読ませる
    func classify() {
        enqueue { [weak self] in
            guard let self, self.ready, let snap = self.mail.value else { return }
            var rest = self.unread(snap)
            guard !rest.isEmpty else { return }
            self.working = true; self.pending = rest.count; self.workError = nil
            defer { self.working = false }
            var ok = 0, ng = 0
            while !rest.isEmpty && self.ready {
                let batch = rest.prefix(MailAI.batch).map { (mail: $0, body: self.bodies[$0.id] ?? "") }
                do {
                    let answer = try await self.ask(MailAI.mailMessages(batch))
                    let res = MailAI.parseMailAnswer(answer, mails: batch)
                    for r in res { self.ai[r.id] = r.ai }
                    ok += res.count
                    // 読めなかったメールは、次の読み込みまで「読めなかった」として置いておく（何度も頼まない）
                    for m in batch where self.ai[m.mail.id] == nil { self.ai[m.mail.id] = MailAIResult(category: nil); ng += 1 }
                } catch {
                    self.store?.diag("AI", "メールの整理に失敗: \(error.localizedDescription)", ok: false)
                    self.workError = error.localizedDescription
                    return
                }
                rest = self.unread(snap)
                self.pending = rest.count
            }
            self.store?.diag("AI", "メールを整理しました（\(ok)通\(ng > 0 ? "・読めなかった \(ng)通" : "")）")
            self.pending = 0
            self.scheduleToday()
        }
    }

    /// フォームの課題を、控えメールで「回答済み」にする。名前がそのまま入っているものはすぐに、
    /// 残りは AI に照らし合わせてもらう（AppStore.scanCourseForms のあとに呼ぶ）
    func matchReceipts() {
        enqueue { [weak self] in
            guard let self, self.ready, let store = self.store, let receipts = self.receipts, !receipts.isEmpty,
                  var snap = store.moodle.value else { return }
            // 締切つき（deadlines）と、締切の書かれていないもの（forms）の場所
            var refs: [Ref] = snap.deadlines.indices.filter { snap.deadlines[$0].status == .form }.map { .deadline($0) }
                + snap.forms.indices.filter { snap.forms[$0].status == .form }.map { .form($0) }
            guard !refs.isEmpty else { return }
            let total = refs.count
            func info(_ r: Ref) -> (title: String, course: String?, due: Date?) {
                switch r {
                case .deadline(let i): (snap.deadlines[i].title, snap.deadlines[i].course, snap.deadlines[i].due)
                case .form(let i): (snap.forms[i].title, snap.forms[i].course, nil)
                }
            }
            func mark(_ r: Ref) {
                switch r {
                case .deadline(let i): snap.deadlines[i].status = .formReceipt
                case .form(let i): snap.forms[i].status = .formReceipt
                }
            }
            var byName = 0, byAI = 0
            refs = refs.filter { r in
                let x = info(r)
                if MailAI.hasReceipt(title: x.title, due: x.due, in: receipts) { mark(r); byName += 1; return false }
                return true
            }
            let rest = Array(refs.prefix(20))
            if !rest.isEmpty {
                let some = Array(receipts.prefix(30))
                let forms = rest.map(info)
                do {
                    let answer = try await self.ask(MailAI.receiptMessages(forms: forms, receipts: some), maxTokens: 600)
                    let hit = MailAI.parseReceiptAnswer(answer, forms: forms, receipts: some)
                    for i in hit { mark(rest[i]); byAI += 1 }
                } catch {
                    store.diag("AI", "フォームの控えメールの照合に失敗: \(error.localizedDescription)", ok: false)
                }
            }
            // 同じ課題の通知も回答済みにする
            let receipted = Set(snap.deadlines.filter { $0.status == .formReceipt }.compactMap { $0.url?.absoluteString })
            for i in snap.notices.indices where snap.notices[i].linksToActivity
                && (snap.notices[i].url.map { receipted.contains($0.absoluteString) } ?? false) {
                snap.notices[i].status = .formReceipt
            }
            store.diag("メール", "フォームの控えメール \(receipts.count)通と照合：\(total)件のうち \(byName + byAI)件が回答済み（名前で \(byName)件・AI で \(byAI)件）")
            // 照合しているあいだに読み直していたら、古い結果は使わない
            guard store.moodle.value?.deadlines.map(\.id) == snap.deadlines.map(\.id) else { return }
            store.applyReceipts(snap)
            self.scheduleToday()
        }
    }

    // MARK: - 提出の確認（AI でも。Windows 版 smart.js の checkSubmissions と同じ決まり）

    static let maxSubmitChecks = 12 // AI に提出状況を確かめてもらう課題の数（1 回の読み込みで）

    /// プログラムで「未提出」「判定できない」になった今週の課題を、AI にページの文を読ませて確かめる。
    /// AI が「提出済み」と言い、その根拠の文がページに本当にあるときだけ submittedAI にする（未提出にはしない）。
    /// 同じページの文は 2 度聞かない。学生が「取り消す」を押した課題は聞かない
    func checkSubmissions() {
        enqueue { [weak self] in
            guard let self, self.ready, let store = self.store, var snap = store.moodle.value, !store.pageTexts.isEmpty else { return }
            let now = Date.now
            let pages = store.pageTexts
            let cands = Array(snap.deadlines.indices.filter { i in
                let d = snap.deadlines[i]
                guard let u = d.url?.absoluteString, pages[u] != nil, [.notSubmitted, .unknown].contains(d.status),
                      !store.aiSubmitRejected.contains(u) else { return false }
                return d.due > now.addingTimeInterval(-14 * 86400) && d.due < now.addingTimeInterval(8 * 86400)
            }.prefix(Self.maxSubmitChecks))
            guard !cands.isEmpty else { return }
            let ids = snap.deadlines.map(\.id)
            func key(_ i: Int) -> String { let u = snap.deadlines[i].url!.absoluteString; return u + "\n" + (pages[u] ?? "") }
            func mark(_ i: Int, _ evidence: String) {
                snap.deadlines[i].aiPrev = snap.deadlines[i].status
                snap.deadlines[i].status = .submittedAI
                snap.deadlines[i].aiEvidence = evidence
            }
            var ask: [Int] = []
            for i in cands {
                if let v = self.submitAI[key(i)] { if let e = v { mark(i, e) } } else { ask.append(i) }
            }
            var failed: String?
            var k = 0
            while k < ask.count, self.ready {
                let batch = Array(ask[k..<min(k + MailAI.submitBatch, ask.count)])
                k += MailAI.submitBatch
                let list = batch.map { i in
                    MailAI.SubmitPage(title: snap.deadlines[i].title, course: snap.deadlines[i].course, text: pages[snap.deadlines[i].url!.absoluteString] ?? "")
                }
                do {
                    let answer = try await self.ask(MailAI.submitMessages(list), maxTokens: 500)
                    let res = MailAI.parseSubmitAnswer(answer, pages: list)
                    for (j, i) in batch.enumerated() {
                        self.submitAI[key(i)] = .some(res[j])
                        if let e = res[j] { mark(i, e) }
                    }
                } catch { failed = error.localizedDescription; break }
            }
            let marked = cands.filter { snap.deadlines[$0].status == .submittedAI }
            // 同じ課題の通知も
            let urls = Set(marked.compactMap { snap.deadlines[$0].url?.absoluteString })
            for i in snap.notices.indices where [.notSubmitted, .unknown].contains(snap.notices[i].status)
                && (snap.notices[i].url.map { urls.contains($0.absoluteString) } ?? false) {
                snap.notices[i].status = .submittedAI
            }
            for i in marked { store.diag("AI", "提出済みと判断：\(snap.deadlines[i].title)（根拠「\(snap.deadlines[i].aiEvidence ?? "")」）") }
            let failNote = failed.map { "（途中で失敗: \($0)）" } ?? ""
            store.diag("AI", "提出状況を AI でも確認：\(cands.count)件のうち \(marked.count)件が提出済み\(failNote)", ok: failed == nil)
            // 確かめているあいだに読み直していたら、古い結果は使わない
            guard !marked.isEmpty, store.moodle.value?.deadlines.map(\.id) == ids else { return }
            store.applyReceipts(snap)
            self.scheduleToday()
        }
    }

    // MARK: - 今日のタスク

    /// 今日のタスク（順番はアプリが決める。画面と同じ計算）
    func todayItems(now: Date = .now) -> [TodoItem] {
        guard let store else { return [] }
        return TodayPlan.pick(store.todos(now: now, thisWeek: true), now: now)
    }

    /// 組み合わせが変わったら、少し待ってからひとことを作り直す
    func scheduleToday(delay: Double = 3) {
        todayTimer?.cancel()
        todayTimer = Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            guard !Task.isCancelled else { return }
            self?.makeToday()
        }
    }

    func makeToday(force: Bool = false) {
        enqueue { [weak self] in
            guard let self, self.ready, let store = self.store, store.moodle.value != nil else { return }
            let now = Date.now
            let items = self.todayItems(now: now)
            let key = TodayPlan.key(items, now: now)
            if !force && key == self.today.key && self.today.error == nil { return }
            if items.isEmpty { self.today = Today(key: key); return }
            self.today.loading = true
            self.today.error = nil
            do {
                let slots = TodayPlan.slots(store.campus.value?.timetable, periodTimes: store.prefs.periodTimes, now: now)
                let answer = try await self.ask(MailAI.todayMessages(items, slots: slots, now: now), maxTokens: 800)
                guard let r = MailAI.parseTodayAnswer(answer, items: items) else { throw LocalAI.Failure(message: "AI の答えを読めませんでした") }
                self.today = Today(key: key, summary: r.summary, tips: r.tips)
            } catch {
                store.diag("AI", "今日のタスクのひとことを作れませんでした: \(error.localizedDescription)", ok: false)
                self.today = Today(key: key, error: error.localizedDescription)
            }
        }
    }
}

// MARK: - 「取りかかり方」を AI に聞く

extension AppStore {
    /// Windows 版 main.js の TASK_QUESTION と同じ文
    static let taskQuestion = "この課題の取りかかり方を教えてください。答えそのものは書かずに、(1) 何を出せばよいか、(2) 進める手順（3〜6 個）、(3) かかりそうな時間の目安、(4) 気をつけること、の順に短く書いてください。"

    /// 「取りかかり方」を聞ける課題か（AI を使えるときの、Moodle の課題のページ）
    func taskAskable(_ t: TodoItem) -> Bool {
        guard smart.ready, t.source == .moodle, let u = t.url?.absoluteString else { return false }
        var base = config.moodleBaseURL
        while base.hasSuffix("/") { base.removeLast() }
        return u.hasPrefix(base + "/mod/")
    }

    /// 課題のページをアプリ内ブラウザで開き、読み終わったら AI に聞く（解き方ではなく、進め方を聞く）
    func askTask(_ url: URL) {
        guard smart.ready, SafeURL.isTrusted(url, domain: config.trustedDomain) else { return }
        openInApp(url, service: .moodle)
        Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(600))
            // 読み込みが終わるのを待つ（最大 20 秒）
            for _ in 0..<40 {
                guard let self, self.moodleBrowser.isLoading else { break }
                try? await Task.sleep(for: .milliseconds(500))
            }
            guard let self else { return }
            self.assist.askPage(Self.taskQuestion, browser: self.moodleBrowser)
        }
    }
}
