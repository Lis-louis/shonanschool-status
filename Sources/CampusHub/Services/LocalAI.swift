import AppKit
import CryptoKit
import Darwin
import Foundation

/// lisorizon-MLX（この Mac の中で動く AI。https://github.com/Lis-louis/lisorizon-MLX）とのやりとり。
/// Windows 版 windows/src/main/winx.js と同じ考え方・同じ数字にすること。
/// - 起こす：`open -g -j -b com.lisorizon.mlx --args -serve YES -hidden YES`（lisorizon の CLI と同じ。動いていれば通知で API を始めてもらう）
/// - 話す：http://127.0.0.1:<port>/v1/chat/completions（OpenAI 互換。画像は data: URL）
/// - 入れる：GitHub の最新の Release の ZIP を取り、GitHub が示す SHA-256 と合うかを確かめてから「アプリケーション」に入れる
/// AI に送るものは、この Mac の中（127.0.0.1）から出ない。
enum LocalAI {
    static let repo = "Lis-louis/lisorizon-MLX"
    static let releasesPage = URL(string: "https://github.com/Lis-louis/lisorizon-MLX/releases/latest")!
    static let bundleID = "com.lisorizon.mlx"
    static let defaultPort = 8081
    static let gib = 1_073_741_824.0

    static var home: URL { URL.applicationSupportDirectory.appending(path: "lisorizon-MLX", directoryHint: .isDirectory) }

    // MARK: - この Mac で使えるか

    /// lisorizon-MLX は Apple シリコンの Mac・macOS 15 以上で動く
    static var unsupportedReason: String? {
        var arm: Int32 = 0
        var size = MemoryLayout<Int32>.size
        let isArm = sysctlbyname("hw.optional.arm64", &arm, &size, nil, 0) == 0 && arm == 1
        if !isArm { return "この Mac（Intel）では使えません。lisorizon-MLX は Apple シリコン（M1 など）の Mac で動きます。" }
        if !ProcessInfo.processInfo.isOperatingSystemAtLeast(OperatingSystemVersion(majorVersion: 15, minorVersion: 0, patchVersion: 0)) {
            return "lisorizon-MLX は macOS 15 以上で動きます。macOS を新しくしてから使ってください。"
        }
        return nil
    }

    // MARK: - 返答専用の 3 つのモデル

    /// キャンパスハブが答えに使うモデル（返答専用）。3 つとも画像を読める Gemma 4（MLX の 4bit）。
    /// need：動かすのに要るメモリ（GiB。モデル＋16k 字句の会話）、minTotal：入れる Mac のメモリ（GiB）。Windows 版の TIERS と同じ段
    struct Tier: Sendable, Equatable, Identifiable {
        var key: String, id: String, repo: String, title: String, label: String, gb: Double, need: Double, minTotal: Double
    }
    static let tiers: [Tier] = [
        Tier(key: "light", id: "gemma-4-e2b-it-4bit", repo: "mlx-community/gemma-4-e2b-it-4bit", title: "Gemma 4 E2B", label: "軽い", gb: 3.3, need: 3.7, minTotal: 0),
        Tier(key: "mid", id: "gemma-4-e4b-it-4bit", repo: "mlx-community/gemma-4-e4b-it-4bit", title: "Gemma 4 E4B", label: "ふつう", gb: 4.8, need: 5.7, minTotal: 12),
        Tier(key: "high", id: "gemma-4-12B-it-4bit", repo: "mlx-community/gemma-4-12B-it-4bit", title: "Gemma 4 12B", label: "賢い", gb: 6.3, need: 11.6, minTotal: 24),
    ]
    /// lisorizon-MLX は、空きがモデル＋2 GB に満たないと読み込まない（README「保護」）
    static let loadMarginGB = 2.0
    /// 学生が同時にほかのアプリを使っていても重くならないように（利用者が決めた：2026-12-11。Windows 版と同じ数字）。
    /// モデルが使うのは Mac 全体のメモリの半分まで、読み込んだあとも 6 GB か全体の 25% の多いほうを空けておく
    static let modelShare = 0.5
    static let keepFreeGB = 6.0
    static let keepFreeShare = 0.25

    /// lisorizon-MLX のモデル一覧の 1 つ（id はフォルダの名前）
    struct Model: Sendable, Equatable { var id: String; var state: String = "not_loaded" }

    struct TierStatus: Sendable, Equatable, Identifiable {
        var tier: Tier, wanted: Bool, installed: Bool, loaded: Bool
        var id: String { tier.id }
    }

    /// この Mac に入れるモデル（メモリで動くものだけ。軽い順）
    static func tiersFor(totalGB: Double = Double(ProcessInfo.processInfo.physicalMemory) / gib) -> [Tier] {
        tiers.filter { totalGB >= $0.minTotal }
    }

    static func plan(_ models: [Model], totalGB: Double = Double(ProcessInfo.processInfo.physicalMemory) / gib) -> [TierStatus] {
        let wanted = Set(tiersFor(totalGB: totalGB).map(\.key))
        return tiers.map { t in
            let m = models.first { $0.id == t.id }
            return TierStatus(tier: t, wanted: wanted.contains(t.key), installed: m != nil, loaded: ["loaded", "busy"].contains(m?.state ?? ""))
        }
    }

    /// 聞く順：入っている 3 つのうち、学生のぶんのメモリを残して読み込めるいちばん賢いものから、軽い順。
    /// 空き＝今の空き＋読み込み済みの 3 つが使っている分。読み込めるのは need が全体の modelShare 以下で、
    /// 読み込んだあとも keepFreeGB か全体の keepFreeShare の多いほうが空くもの。読み込み済みのものは使ってよい。
    /// 読み込めるものが無くても、いちばん軽いものを試す（Windows 版 modelOrder と同じ）
    static func modelOrder(_ models: [Model], freeGB: Double = availableMemoryGB(),
                           totalGB: Double = Double(ProcessInfo.processInfo.physicalMemory) / gib) -> [String] {
        let have = plan(models, totalGB: .infinity).filter(\.installed)
        guard !have.isEmpty else { return [] }
        let free = freeGB + have.filter(\.loaded).reduce(0) { $0 + $1.tier.need }
        let keep = Swift.max(loadMarginGB, keepFreeGB, totalGB * keepFreeShare)
        let fits = { (t: TierStatus) in t.loaded || (t.tier.need <= totalGB * modelShare && t.tier.need + keep <= free) }
        let best = have.lastIndex(where: fits) ?? 0
        return have[0...best].reversed().map(\.tier.id)
    }

    static func title(of id: String) -> String { tiers.first { $0.id == id }?.title ?? id }

    /// 今すぐ使えるメモリ（GiB）：空き＋使っていない（inactive・purgeable・speculative）
    static func availableMemoryGB() -> Double {
        var stats = vm_statistics64()
        var count = mach_msg_type_number_t(MemoryLayout<vm_statistics64_data_t>.stride / MemoryLayout<integer_t>.stride)
        let r = withUnsafeMutablePointer(to: &stats) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { host_statistics64(mach_host_self(), HOST_VM_INFO64, $0, &count) }
        }
        guard r == KERN_SUCCESS else { return 0 }
        let pages = Double(stats.free_count) + Double(stats.inactive_count) + Double(stats.purgeable_count) + Double(stats.speculative_count)
        return pages * Double(getpagesize()) / gib
    }

    /// メモリが足りないなどで、軽いモデルで聞き直せば答えられそうなエラーか
    static func isMemoryError(code: String?, message: String) -> Bool {
        if let code, ["memory_low", "model_cooldown", "model_in_use", "protection_paused", "empty_answer"].contains(code) { return true }
        return message.range(of: "memory|メモリ|unload|降ろ|out of|alloc", options: [.regularExpression, .caseInsensitive]) != nil
    }

    /// 答えが空のまま終わったとき（途中でモデルを降ろされたなど）。軽いモデルで聞き直す
    /// 答えが空で終わったときの失敗。finish：最後に届いた finish_reason。
    /// 終わりの印が無い（途中で切れた・降ろされた）ときだけ empty_answer（軽いモデルで聞き直す）。
    /// 考えるのに字数を使い切った（length）ときは聞き直さず、「よく考えてから答える」をオフにするよう伝える（Windows 版 emptyAnswer と同じ）
    static func emptyAnswer(finish: String?) -> Failure {
        switch finish {
        case nil: Failure(message: "AI から答えが返ってきませんでした。もう一度聞いてください", code: "empty_answer")
        case "length": Failure(message: "考えるのに字数を使い切って、答えまで届きませんでした。「よく考えてから答える」をオフにして、もう一度聞いてください", code: "thinking_too_long")
        default: Failure(message: "AI から答えが返ってきませんでした。もう一度聞くか、「よく考えてから答える」を切り替えてみてください", code: "empty_stop")
        }
    }

    /// 軽いモデルで聞き直したときに、答えの上に出す一言（Windows 版 retryNote と同じ）
    static func retryNote(code: String?, next: String) -> String {
        code == "empty_answer" ? "答えが返ってこなかったため、\(next) で聞き直しました" : "メモリが足りないため、\(next) で聞き直しました"
    }

    // MARK: - 設定と、入っているもの

    private static func config() -> [String: Any]? {
        guard let d = try? Data(contentsOf: home.appending(path: "config.json")) else { return nil }
        return (try? JSONSerialization.jsonObject(with: d)) as? [String: Any]
    }

    /// API の口（config.json の api.port。無ければ 8081）
    static func port() -> Int {
        let p = ((config()?["api"] as? [String: Any])?["port"] as? NSNumber)?.intValue ?? defaultPort
        return (1024...65535).contains(p) ? p : defaultPort
    }

    /// アプリの場所（見つからなければ nil）
    static func appURL() -> URL? { NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleID) }

    static var isInstalled: Bool { appURL() != nil }

    /// lisorizon-MLX が止まっているときに、入っているモデルをフォルダから調べる（config.json と .safetensors のあるフォルダ。名前が一覧の id）
    static func modelsOnDisk() -> [Model] {
        let root = ((config()?["models"] as? [String: Any])?["folder"] as? String).flatMap { $0.isEmpty ? nil : URL(fileURLWithPath: $0) }
            ?? home.appending(path: "models", directoryHint: .isDirectory)
        return modelsIn(root)
    }

    static func modelsIn(_ root: URL) -> [Model] {
        let fm = FileManager.default
        func children(_ u: URL) -> [URL] { (try? fm.contentsOfDirectory(at: u, includingPropertiesForKeys: nil, options: .skipsHiddenFiles)) ?? [] }
        var found: [Model] = [], level = [root]
        for _ in 0..<4 {
            var next: [URL] = []
            for u in level {
                let files = children(u)
                if files.contains(where: { $0.lastPathComponent == "config.json" }), files.contains(where: { $0.pathExtension == "safetensors" }) {
                    found.append(Model(id: u.lastPathComponent))
                } else {
                    next += files.filter { (try? $0.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true }
                }
            }
            level = Array(next.prefix(500))
        }
        return found.sorted { $0.id < $1.id }
    }

    // MARK: - エラー

    struct Failure: Error, LocalizedError {
        var message: String
        var code: String? = nil
        var status: Int? = nil
        var errorDescription: String? { message }
    }

    /// lisorizon-MLX の返す error.code を、利用者に分かる言葉にする（README「アプリを作る人へ」。Windows 版 errorText と同じ文）
    static func errorText(code: String?, message: String?, retryAfter: Int?) -> String {
        let wait = retryAfter.map { "（\($0) 秒ほど待ってから、もう一度聞いてください）" } ?? ""
        switch code {
        case "protection_paused": return "Mac を守るため、AI が一時停止しています（熱い・メモリや電池が足りないなど）\(wait)"
        case "memory_low": return "空いているメモリが足りず、AI を読み込めません。ほかのアプリを閉じてみてください\(wait)"
        case "model_cooldown": return "Mac を守るため AI を休ませたところです\(wait)"
        case "model_in_use": return "ほかのアプリがモデルを使っています\(wait)"
        case "too_many_requests": return "頼みが混んでいます\(wait)"
        case "context_length_exceeded": return "やりとりが長くなりすぎました。「新しい質問」で始め直してください（画面の範囲を小さくすると入ることもあります）"
        default: return (message?.isEmpty == false) ? "lisorizon-MLX：\(message!)" : "lisorizon-MLX から答えをもらえませんでした"
        }
    }

    static func failure(status: Int, body: Data, retryHeader: String?) -> Failure {
        let e = ((try? JSONSerialization.jsonObject(with: body)) as? [String: Any])?["error"] as? [String: Any] ?? [:]
        let retry = (e["retry_after"] as? NSNumber)?.intValue ?? retryHeader.flatMap { Int($0) }
        let code = e["code"] as? String
        return Failure(message: errorText(code: code, message: (e["message"] as? String) ?? "HTTP \(status)", retryAfter: retry), code: code, status: status)
    }

    // MARK: - API

    private static func url(_ path: String) -> URL { URL(string: "http://127.0.0.1:\(port())\(path)")! }

    struct Status: Sendable, Equatable {
        var version: String?
        var models: [Model]
        var protection: String?
        var download: Download?
        struct Download: Sendable, Equatable { var model: String?; var progress: Double; var error: String?; var done: Bool }
    }

    static func parseStatus(_ data: Data) -> Status? {
        guard let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
        let models = (o["models"] as? [[String: Any]] ?? []).compactMap { m -> Model? in
            guard let id = m["id"] as? String else { return nil }
            return Model(id: id, state: m["state"] as? String ?? "not_loaded")
        }
        let d = o["download"] as? [String: Any]
        return Status(version: o["version"] as? String, models: models,
                      protection: (o["protection"] as? [String: Any])?["state"] as? String,
                      download: d.map { Status.Download(model: $0["model"] as? String, progress: ($0["progress"] as? NSNumber)?.doubleValue ?? 0,
                                                        error: $0["error"] as? String, done: ($0["done"] as? Bool) ?? false) })
    }

    /// 動いていれば状態、動いていなければ nil
    static func status() async -> Status? {
        var req = URLRequest(url: url("/api/v1/status"))
        req.timeoutInterval = 3
        guard let (data, resp) = try? await URLSession.shared.data(for: req), (resp as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return parseStatus(data)
    }

    /// 窓を出さずに起こし、API が答えるまで待つ
    @MainActor
    static func start(timeout: Double = 30) async -> Bool {
        if await status() != nil { return true }
        if !NSRunningApplication.runningApplications(withBundleIdentifier: bundleID).isEmpty {
            DistributedNotificationCenter.default().postNotificationName(.init("com.lisorizon.mlx.serve"), object: nil, userInfo: nil, deliverImmediately: true)
        } else {
            guard isInstalled else { return false }
            let p = Process()
            p.executableURL = URL(fileURLWithPath: "/usr/bin/open")
            p.arguments = ["-g", "-j", "-b", bundleID, "--args", "-serve", "YES", "-hidden", "YES"]
            p.standardError = FileHandle.nullDevice
            p.standardOutput = FileHandle.nullDevice
            do { try p.run() } catch { return false }
        }
        let until = Date.now.addingTimeInterval(timeout)
        while Date.now < until {
            try? await Task.sleep(for: .milliseconds(500))
            if await status() != nil { return true }
        }
        return false
    }

    /// アプリの窓を開く（モデルの管理など）
    @MainActor
    static func openApp() -> Bool {
        guard let u = appURL() else { return false }
        NSWorkspace.shared.openApplication(at: u, configuration: NSWorkspace.OpenConfiguration())
        return true
    }

    /// モデルのダウンロードを頼む（進み具合は status().download）
    static func pull(_ repo: String) async throws {
        var req = URLRequest(url: url("/api/v1/models/pull"))
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: ["model": repo])
        req.timeoutInterval = 10
        let (data, resp) = try await URLSession.shared.data(for: req)
        let http = resp as? HTTPURLResponse
        guard http?.statusCode == 200 else { throw failure(status: http?.statusCode ?? 0, body: data, retryHeader: http?.value(forHTTPHeaderField: "Retry-After")) }
    }

    // MARK: - 使い終わったら降ろす

    /// モデルを降ろす（lisorizon-MLX の POST /api/v1/models/unload）。鍵の設定によっては 403 で断られる
    static func unload(_ id: String) async throws {
        var req = URLRequest(url: url("/api/v1/models/unload"))
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: ["model": id])
        req.timeoutInterval = 15
        let (data, resp) = try await URLSession.shared.data(for: req)
        let http = resp as? HTTPURLResponse
        guard http?.statusCode == 200 else { throw failure(status: http?.statusCode ?? 0, body: data, retryHeader: http?.value(forHTTPHeaderField: "Retry-After")) }
    }

    /// 降ろすもの：キャンパスハブが読み込ませたもの（ours）のうち、読み込み済みで使われていないもの。
    /// 使い中（busy）・読み込み中・もう降りているものは覚えるのをやめる（forget）。Windows 版 unloadTargets と同じ
    static func unloadTargets(_ ours: [String], status: [Model]) -> (unload: [String], forget: [String]) {
        var u: [String] = [], f: [String] = []
        for id in ours {
            if status.first(where: { $0.id == id })?.state == "loaded" { u.append(id) } else { f.append(id) }
        }
        return (u, f)
    }

    /// 裏の仕事（メール・今日のタスク・提出の確認）が終わってから降ろすまで（秒）
    static let releaseAfterBackground = 15.0
    /// AI に聞くの窓：最後の答えから降ろすまで（秒）。窓を閉じたらすぐ
    static let releaseAfterWindow = 180.0

    /// モデルを、必要なときだけ読み込んでおく（利用者の依頼：2026-12-11。Windows 版 winx.js の Keeper と同じ決まり）。
    /// - use(id)：聞く前に呼ぶ。まだ読み込まれていなければ「キャンパスハブが読み込ませたもの」として覚える（学生が自分で読み込んだものは降ろさない）
    /// - begin(who)／end(who, after:)：使っている人（"window"・"background"）。だれも使っていなくなって after 秒たったら降ろす
    @MainActor
    final class ModelKeeper {
        static let shared = ModelKeeper()

        var statusFn: @MainActor () async -> [Model]? = { await LocalAI.status()?.models }
        var unloadFn: @MainActor (String) async throws -> Void = { try await LocalAI.unload($0) }
        var onLog: (String, Bool) -> Void = { _, _ in }
        private(set) var ours: [String] = []
        private(set) var users: Set<String> = []
        private(set) var denied = false
        private var timer: Task<Void, Never>?
        private var at = Date.distantFuture

        func use(_ id: String) async {
            guard !denied else { return }
            let m = await statusFn()?.first { $0.id == id }
            if (m == nil || m?.state == "not_loaded"), !ours.contains(id) { ours.append(id) }
        }

        func begin(_ who: String) {
            users.insert(who)
            timer?.cancel()
            timer = nil
            at = .distantFuture
        }

        /// who が使い終わった。だれも使っていなければ after 秒後に降ろす（もっと早く降ろす予定があればそちら）
        func end(_ who: String, after: Double) {
            users.remove(who)
            guard users.isEmpty, !ours.isEmpty else { return }
            let when = Date.now.addingTimeInterval(after)
            if timer != nil, at <= when { return }
            timer?.cancel()
            at = when
            timer = Task { [weak self] in
                try? await Task.sleep(for: .seconds(after))
                guard !Task.isCancelled, let self else { return }
                self.timer = nil
                self.at = .distantFuture
                await self.release()
            }
        }

        /// 今すぐ降ろす（だれも使っていなければ）
        func release() async {
            guard users.isEmpty, !ours.isEmpty else { return }
            guard let st = await statusFn() else { ours = []; return }
            let (targets, forget) = LocalAI.unloadTargets(ours, status: st)
            ours.removeAll { forget.contains($0) }
            for id in targets {
                guard users.isEmpty else { return } // 降ろしているあいだに、また使い始めた
                ours.removeAll { $0 == id }
                do {
                    try await unloadFn(id)
                    onLog("\(LocalAI.title(of: id)) を降ろしました（使い終わったため）", true)
                } catch {
                    let f = error as? Failure
                    let why = f?.code ?? f?.status.map { "HTTP \($0)" } ?? error.localizedDescription
                    onLog("\(LocalAI.title(of: id)) を降ろせませんでした（\(why)）。lisorizon-MLX があとで降ろします", false)
                    if f?.status == 403 { denied = true; ours = []; return }
                }
            }
        }

        /// アプリを終えるとき：使っている人がいても、降ろせるものは降ろす。終わるか 3 秒たったら done を 1 度だけ呼ぶ
        func releaseBeforeQuit(_ done: @escaping @MainActor () -> Void) {
            users = []
            quitDone = done
            Task { await release(); finishQuit() }
            Task { try? await Task.sleep(for: .seconds(3)); finishQuit() }
        }
        private var quitDone: (@MainActor () -> Void)?
        private func finishQuit() { let d = quitDone; quitDone = nil; d?() }

        /// 試験用：覚えているものを入れる
        func remember(_ id: String) { if !ours.contains(id) { ours.append(id) } }
    }

    /// text/event-stream の 1 行（data: …）を読む。終わりなら done
    static func parseEvent(_ line: String) -> (content: String, reasoning: String, error: Failure?, done: Bool, finish: String?)? {
        guard line.hasPrefix("data:") else { return nil }
        let d = line.dropFirst(5).trimmingCharacters(in: .whitespaces)
        if d == "[DONE]" { return ("", "", nil, true, nil) }
        guard let o = (try? JSONSerialization.jsonObject(with: Data(d.utf8))) as? [String: Any] else { return nil }
        if let e = o["error"] as? [String: Any] {
            let code = e["code"] as? String
            return ("", "", Failure(message: errorText(code: code, message: e["message"] as? String, retryAfter: nil), code: code), false, nil)
        }
        let choice = (o["choices"] as? [[String: Any]])?.first
        let delta = (choice?["delta"] as? [String: Any]) ?? [:]
        return (delta["content"] as? String ?? "", delta["reasoning_content"] as? String ?? "", nil, false, choice?["finish_reason"] as? String)
    }

    /// 聞く。onDelta(本文, 考えた過程) に少しずつ渡す。body は API に送る JSON。最後に届いた finish_reason を返す（無ければ nil）
    @MainActor @discardableResult
    static func chat(body: Data, toolCalls: AssistTools.Collector? = nil, onDelta: (String, String) -> Void) async throws -> String? {
        var req = URLRequest(url: url("/v1/chat/completions"))
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = body
        req.timeoutInterval = 600
        let (bytes, resp) = try await URLSession.shared.bytes(for: req)
        let http = resp as? HTTPURLResponse
        guard http?.statusCode == 200 else {
            var data = Data()
            for try await b in bytes { data.append(b); if data.count > 65536 { break } }
            throw failure(status: http?.statusCode ?? 0, body: data, retryHeader: http?.value(forHTTPHeaderField: "Retry-After"))
        }
        var finish: String?
        for try await line in bytes.lines {
            try Task.checkCancellation()
            guard let ev = parseEvent(line) else { continue }
            if let e = ev.error { throw e }
            if ev.done { break }
            if let f = ev.finish { finish = f }
            if !ev.content.isEmpty || !ev.reasoning.isEmpty { onDelta(ev.content, ev.reasoning) }
            if let toolCalls, let tc = toolDeltas(line) { toolCalls.add(tc) }
        }
        return finish
    }

    /// text/event-stream の 1 行から、道具の呼び出しの切れ端（delta.tool_calls）を取り出す
    static func toolDeltas(_ line: String) -> [[String: Any]]? {
        guard line.hasPrefix("data:") else { return nil }
        let d = line.dropFirst(5).trimmingCharacters(in: .whitespaces)
        guard d != "[DONE]", let o = (try? JSONSerialization.jsonObject(with: Data(d.utf8))) as? [String: Any],
              let delta = ((o["choices"] as? [[String: Any]])?.first?["delta"]) as? [String: Any] else { return nil }
        return delta["tool_calls"] as? [[String: Any]]
    }

    /// 送る JSON（Windows 版 winx.js の chat と同じ項目）。tools を渡すと、AI が道具を呼べる
    static func chatBody(model: String, messages: [[String: Any]], think: Bool, maxTokens: Int = 4096, tools: [[String: Any]]? = nil) throws -> Data {
        var o: [String: Any] = [
            "model": model, "messages": messages, "stream": true, "max_tokens": maxTokens, "temperature": 0.3,
            "lisorizon_task": "chat", "chat_template_kwargs": ["enable_thinking": think],
        ]
        if let tools, !tools.isEmpty { o["tools"] = tools }
        return try JSONSerialization.data(withJSONObject: o)
    }

    // MARK: - インストール

    struct Installer: Sendable, Equatable { var name: String; var url: URL; var sha256: String; var version: String }

    /// 最新の Release から、ZIP と SHA-256 を選ぶ（無ければ nil）
    static func pickInstaller(_ release: [String: Any]) -> Installer? {
        let assets = release["assets"] as? [[String: Any]] ?? []
        guard let a = assets.first(where: { ($0["name"] as? String)?.range(of: #"^lisorizon-MLX-[0-9.]+\.zip$"#, options: .regularExpression) != nil }),
              let name = a["name"] as? String,
              let link = a["browser_download_url"] as? String, link.hasPrefix("https://github.com/"), let url = URL(string: link),
              let digest = a["digest"] as? String, digest.range(of: "^sha256:[0-9a-fA-F]{64}$", options: .regularExpression) != nil
        else { return nil }
        let tag = (release["tag_name"] as? String ?? "")
        return Installer(name: name, url: url, sha256: String(digest.dropFirst(7)).lowercased(), version: tag.hasPrefix("v") ? String(tag.dropFirst()) : tag)
    }

    static func sha256(of file: URL) throws -> String {
        let h = try FileHandle(forReadingFrom: file)
        defer { try? h.close() }
        var hasher = SHA256()
        while let chunk = try h.read(upToCount: 1 << 20), !chunk.isEmpty { hasher.update(data: chunk) }
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }

    /// 入れる先：「アプリケーション」（書けなければ、自分の「アプリケーション」）
    static func installFolder() -> URL {
        let sys = URL(fileURLWithPath: "/Applications", isDirectory: true)
        if FileManager.default.isWritableFile(atPath: sys.path) { return sys }
        let mine = FileManager.default.homeDirectoryForCurrentUser.appending(path: "Applications", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: mine, withIntermediateDirectories: true)
        return mine
    }

    /// 取ってきて確かめてから、「アプリケーション」に入れる。入れた版を返す
    static func install(onPhase: @escaping @MainActor @Sendable (String) -> Void) async throws -> String {
        var req = URLRequest(url: URL(string: "https://api.github.com/repos/\(repo)/releases/latest")!)
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        req.setValue("CampusHub-mac", forHTTPHeaderField: "User-Agent")
        let (data, resp) = try await URLSession.shared.data(for: req)
        guard (resp as? HTTPURLResponse)?.statusCode == 200 else {
            throw Failure(message: "GitHub から最新の版を調べられませんでした（HTTP \((resp as? HTTPURLResponse)?.statusCode ?? 0)）")
        }
        guard let rel = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], let inst = pickInstaller(rel) else {
            throw Failure(message: "最新の版に ZIP（と SHA-256）が見つかりませんでした。配布ページから入れてください")
        }

        await onPhase("download")
        let (tmp, dresp) = try await URLSession.shared.download(from: inst.url)
        guard (dresp as? HTTPURLResponse)?.statusCode == 200 else { throw Failure(message: "lisorizon-MLX を取ってこられませんでした") }
        let work = FileManager.default.temporaryDirectory.appending(path: "campushub-mlx-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: work, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: work) }
        let zip = work.appending(path: inst.name)
        try FileManager.default.moveItem(at: tmp, to: zip)
        guard try sha256(of: zip) == inst.sha256 else {
            throw Failure(message: "取ってきた ZIP が GitHub の示すもの（SHA-256）と合いません。入れるのをやめました")
        }

        await onPhase("install")
        let unzip = Process()
        unzip.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
        unzip.arguments = ["-x", "-k", zip.path, work.appending(path: "out").path]
        try unzip.run()
        unzip.waitUntilExit()
        guard unzip.terminationStatus == 0 else { throw Failure(message: "ZIP を開けませんでした") }
        let out = work.appending(path: "out")
        guard let app = try FileManager.default.contentsOfDirectory(at: out, includingPropertiesForKeys: nil).first(where: { $0.pathExtension == "app" }),
              Bundle(url: app)?.bundleIdentifier == bundleID
        else { throw Failure(message: "ZIP の中に lisorizon-MLX のアプリが見つかりませんでした") }
        let dest = installFolder().appending(path: app.lastPathComponent)
        if FileManager.default.fileExists(atPath: dest.path) { try FileManager.default.removeItem(at: dest) }
        try FileManager.default.moveItem(at: app, to: dest)
        // Launch Services に知らせる（Launchpad・Spotlight に出し、bundle ID で起こせるように）
        let reg = Process()
        reg.executableURL = URL(fileURLWithPath: "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister")
        reg.arguments = ["-f", dest.path]
        try? reg.run()
        reg.waitUntilExit()
        return inst.version
    }
}
