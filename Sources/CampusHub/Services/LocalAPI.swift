import Foundation
import Network
import CryptoKit

// MARK: - 外のアプリ向けの API（0.7.0・2026-12-07）
//
// 同じ端末（広げても同じ Wi-Fi の中）の別のアプリが、キャンパスハブが読んだ情報を読めるようにする。
// ・既定はオフ。オンにすると、この端末（127.0.0.1）だけで受け付ける。「Wi-Fi の中も」にしたときだけ、
//   家の中の住所（192.168.x.x・10.x.x.x・172.16〜31.x.x・169.254.x.x・fe80::・fc00::/7）からの接続を受ける。それ以外はすぐ切る
// ・鍵（トークン）が必須。鍵は設定で名前をつけて発行し、作ったときに一度だけ見せる。保存するのは SHA-256 だけ
// ・読むだけ＋「読み直して」（POST /v1/refresh）。大学への操作・ID・パスワードは扱わない
// ・形は Windows 版（windows/src/main/api.js）と同じ。中身の説明は API.md

enum LocalAPI {
    static let apiVersion = 1
    static let defaultPort = 47321

    // MARK: 住所の確かめ

    /// 家の中（またはこの端末）の住所か
    static func isPrivate(_ host: String) -> Bool {
        var h = host.lowercased()
        if let i = h.firstIndex(of: "%") { h = String(h[..<i]) }            // fe80::1%en0
        if h.hasPrefix("::ffff:") { h = String(h.dropFirst(7)) }           // IPv4 を IPv6 で書いたもの
        if h == "::1" || h == "localhost" { return true }
        let parts = h.split(separator: ".").compactMap { Int($0) }
        if parts.count == 4, parts.allSatisfy({ (0...255).contains($0) }) {
            switch (parts[0], parts[1]) {
            case (127, _), (10, _), (192, 168), (169, 254): return true
            case (172, let b) where (16...31).contains(b): return true
            default: return false
            }
        }
        if h.contains(":") {
            return h.hasPrefix("fe8") || h.hasPrefix("fe9") || h.hasPrefix("fea") || h.hasPrefix("feb")   // fe80::/10
                || h.hasPrefix("fc") || h.hasPrefix("fd")                                                  // fc00::/7
        }
        return false
    }

    static func isLoopback(_ host: String) -> Bool {
        var h = host.lowercased()
        if h.hasPrefix("::ffff:") { h = String(h.dropFirst(7)) }
        return h == "::1" || h.hasPrefix("127.")
    }

    // MARK: 鍵

    struct Token: Codable, Hashable, Identifiable, Sendable {
        var id: String
        var name: String
        /// 鍵の SHA-256（16 進）。鍵そのものは保存しない
        var hash: String
        var created: Date
        var lastUsed: Date?
    }

    static func hash(_ token: String) -> String {
        SHA256.hash(data: Data(token.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    /// 新しい鍵（chk_ ＋ 32 バイトの乱数）
    static func newToken() -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        return "chk_" + Data(bytes).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    /// 「Authorization: Bearer …」から、合う鍵を探す（長さの違いで時間が変わらないよう、ハッシュどうしで比べる）
    static func match(_ header: String?, tokens: [Token]) -> Token? {
        guard let header, header.lowercased().hasPrefix("bearer ") else { return nil }
        let given = hash(String(header.dropFirst(7)).trimmingCharacters(in: .whitespaces))
        return tokens.first { constantTimeEqual($0.hash, given) }
    }

    static func constantTimeEqual(_ a: String, _ b: String) -> Bool {
        let x = Array(a.utf8), y = Array(b.utf8)
        guard x.count == y.count else { return false }
        var d: UInt8 = 0
        for i in x.indices { d |= x[i] ^ y[i] }
        return d == 0
    }

    // MARK: HTTP（とても小さいもの。1 回の問い合わせで切る）

    struct Request: Equatable {
        var method: String
        var path: String
        var query: [String: String]
        var headers: [String: String]
    }

    /// 頭（\r\n\r\n まで）を読む。足りなければ nil
    static func parse(_ data: Data) -> Request? {
        guard let end = data.range(of: Data("\r\n\r\n".utf8)),
              let head = String(data: data[..<end.lowerBound], encoding: .utf8) else { return nil }
        var lines = head.components(separatedBy: "\r\n")
        let first = lines.removeFirst().split(separator: " ")
        guard first.count >= 2 else { return nil }
        var headers: [String: String] = [:]
        for l in lines {
            guard let i = l.firstIndex(of: ":") else { continue }
            headers[l[..<i].trimmingCharacters(in: .whitespaces).lowercased()] = l[l.index(after: i)...].trimmingCharacters(in: .whitespaces)
        }
        let target = String(first[1])
        let comps = URLComponents(string: "http://x" + (target.hasPrefix("/") ? target : "/" + target))
        var query: [String: String] = [:]
        for q in comps?.queryItems ?? [] { query[q.name] = q.value ?? "" }
        return Request(method: String(first[0]).uppercased(), path: comps?.path ?? target, query: query, headers: headers)
    }

    static func response(_ status: Int, _ body: Any) -> Data {
        let reason = [200: "OK", 202: "Accepted", 400: "Bad Request", 401: "Unauthorized", 403: "Forbidden",
                      404: "Not Found", 405: "Method Not Allowed", 413: "Payload Too Large"][status] ?? "Error"
        let json = (try? JSONSerialization.data(withJSONObject: body, options: [.sortedKeys, .withoutEscapingSlashes])) ?? Data("{}".utf8)
        var head = "HTTP/1.1 \(status) \(reason)\r\n"
        head += "Content-Type: application/json; charset=utf-8\r\nContent-Length: \(json.count)\r\n"
        head += "Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n"
        if status == 401 { head += "WWW-Authenticate: Bearer realm=\"campushub\"\r\n" }
        head += "\r\n"
        return Data(head.utf8) + json
    }

    // MARK: 中身（Windows 版と同じ形）

    nonisolated(unsafe) static let iso: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime]; f.timeZone = .current; return f
    }()
    static func date(_ d: Date?) -> Any { d.map { iso.string(from: $0) } ?? NSNull() }

    /// 時限の数（「1限」「２時限」「1」→ 1）
    static func periodNumber(_ label: String) -> Int? {
        let s = label.precomposedStringWithCompatibilityMapping
        return s.range(of: "\\d+", options: .regularExpression).flatMap { Int(s[$0]) }
    }

    /// 時限の時刻：見出しに「9:00〜10:30」などがあればそれ、無ければ設定（"1": "09:00-10:30"）
    static func periodTimes(_ label: String, settings: [String: String]) -> (start: String, end: String)? {
        func read(_ s: String) -> (String, String)? {
            let t = s.precomposedStringWithCompatibilityMapping
            guard let re = try? NSRegularExpression(pattern: "(\\d{1,2})[:：](\\d{2})\\s*[~〜～\\-－ー]\\s*(\\d{1,2})[:：](\\d{2})"),
                  let m = re.firstMatch(in: t, range: NSRange(t.startIndex..., in: t)) else { return nil }
            func g(_ i: Int) -> Int { Range(m.range(at: i), in: t).flatMap { Int(t[$0]) } ?? 0 }
            return (String(format: "%02d:%02d", g(1), g(2)), String(format: "%02d:%02d", g(3), g(4)))
        }
        if let r = read(label) { return r }
        if let n = periodNumber(label), let s = settings[String(n)], let r = read(s) { return r }
        return nil
    }

    static func timetable(_ t: Timetable?, periodSettings: [String: String]) -> [String: Any] {
        guard let t else { return ["available": false, "days": [], "periods": [], "classes": []] }
        let weekday = ["日": 0, "月": 1, "火": 2, "水": 3, "木": 4, "金": 5, "土": 6]
        var periods: [[String: Any]] = []
        var classes: [[String: Any]] = []
        for p in t.periods {
            let times = periodTimes(p.label, settings: periodSettings)
            let label = p.label.components(separatedBy: .newlines).first?.trimmingCharacters(in: .whitespaces) ?? p.label
            periods.append(["label": label, "number": periodNumber(p.label) as Any? ?? NSNull(),
                            "start": times?.start ?? NSNull(), "end": times?.end ?? NSNull()])
            for day in t.days {
                let raw = (p.byDay[day] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                guard !raw.isEmpty, raw != "-", raw != "－" else { continue }
                let s = Timetable.split(raw)
                classes.append(["day": day, "weekday": weekday[day] as Any? ?? NSNull(), "period": label,
                                "periodNumber": periodNumber(p.label) as Any? ?? NSNull(),
                                "start": times?.start ?? NSNull(), "end": times?.end ?? NSNull(),
                                "title": s.title, "code": s.code ?? NSNull(), "details": s.rest])
            }
        }
        return ["available": true, "days": t.days, "periods": periods, "classes": classes]
    }

    static func deadline(_ d: Deadline, done: Bool) -> [String: Any] {
        ["id": d.id, "title": d.title, "course": d.course ?? NSNull(), "due": iso.string(from: d.due),
         "url": d.url?.absoluteString ?? NSNull(), "needsAction": d.needsAction, "module": d.module ?? NSNull(),
         "status": d.status.rawValue, "formURL": d.formURL?.absoluteString ?? NSNull(), "done": done,
         "submittedAt": d.submittedAt.map { iso.string(from: $0) } ?? NSNull()]
    }

    static func changes(_ c: CampusSnapshot?) -> [String: Any] {
        guard let t = c?.cancellations else { return ["available": false, "note": ChangeList.note, "items": [], "header": [], "rows": []] }
        var items: [[String: Any]] = []
        if ChangeList.isList(t) {
            for r in t.rows {
                func at(_ i: Int) -> String { i < r.count ? r[i] : "" }
                let date = ThisWeek.guessDate(at(0)).map { d -> String in
                    let f = DateFormatter(); f.calendar = Calendar(identifier: .gregorian); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"
                    return f.string(from: d)
                }
                items.append(["date": date ?? NSNull(), "dateText": at(0), "period": at(1), "periodNumber": periodNumber(at(1)) as Any? ?? NSNull(),
                              "code": at(2), "course": ChangeList.course(at(3)), "kind": at(4), "room": at(5),
                              "detail": ChangeList.detail(kind: at(4), room: at(5))])
            }
        }
        return ["available": true, "note": ChangeList.note, "items": items, "header": t.header, "rows": t.rows]
    }
}

// MARK: - 受け付ける側

/// API が読むもの（AppStore が持つ。試験では作り物を渡す）
@MainActor
protocol LocalAPISource: AnyObject {
    var apiTokens: [LocalAPI.Token] { get }
    func touchAPIToken(_ id: String)
    func apiStatus() -> [String: Any]
    func apiTimetable() -> [String: Any]
    func apiDeadlines(includeDone: Bool) -> [String: Any]
    func apiChanges() -> [String: Any]
    func apiNotices() -> [String: Any]
    /// 読み直しを頼む。もう読み直している途中なら false
    func apiRefresh() -> Bool
}

@MainActor
@Observable
final class LocalAPIServer {
    @ObservationIgnored weak var store: (any LocalAPISource)?
    @ObservationIgnored private var listener: NWListener?
    private(set) var running: (port: Int, lan: Bool)?
    private(set) var lastError: String?

    /// 設定に合わせて、始める・止める・作り直す
    func apply(enabled: Bool, lan: Bool, port: Int) {
        if !enabled { stop(); return }
        if let r = running, r.port == port, r.lan == lan { return }
        stop()
        do {
            let params = NWParameters.tcp
            params.allowLocalEndpointReuse = true
            guard let p = NWEndpoint.Port(rawValue: UInt16(clamping: port)) else { throw NSError(domain: "api", code: 1) }
            if !lan {
                // この端末だけ：127.0.0.1 でしか受けない
                params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: p)
                params.requiredInterfaceType = .loopback
            }
            let l = lan ? try NWListener(using: params, on: p) : try NWListener(using: params)
            l.newConnectionHandler = { [weak self] c in Task { @MainActor in self?.accept(c) } }
            l.stateUpdateHandler = { [weak self] st in
                Task { @MainActor in
                    if case .failed(let e) = st { self?.lastError = "API を始められませんでした：\(e.localizedDescription)"; self?.stop() }
                }
            }
            l.start(queue: .main)
            listener = l
            running = (port, lan)
            lastError = nil
        } catch {
            lastError = "API を始められませんでした：\(error.localizedDescription)"
        }
    }

    func stop() { listener?.cancel(); listener = nil; running = nil }

    private func remoteHost(_ c: NWConnection) -> String? {
        if case .hostPort(let h, _) = c.endpoint {
            switch h {
            case .ipv4(let a): return "\(a)"
            case .ipv6(let a): return "\(a)"
            case .name(let n, _): return n
            @unknown default: return nil
            }
        }
        return nil
    }

    private func accept(_ c: NWConnection) {
        guard let lanAllowed = running?.lan, let host = remoteHost(c),
              lanAllowed ? LocalAPI.isPrivate(host) : LocalAPI.isLoopback(host) else {
            c.cancel(); return    // 家の外・ほかの端末（「この端末だけ」のとき）からは、何も返さずに切る
        }
        c.start(queue: .main)
        receive(c, buffer: Data())
        // 10 秒で切る
        DispatchQueue.main.asyncAfter(deadline: .now() + 10) { c.cancel() }
    }

    private func receive(_ c: NWConnection, buffer: Data) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 16 * 1024) { [weak self] data, _, done, error in
            Task { @MainActor in
                guard let self else { c.cancel(); return }
                var buf = buffer
                if let data { buf.append(data) }
                if buf.count > 32 * 1024 { self.send(c, LocalAPI.response(413, ["error": "too large"])); return }
                if let req = LocalAPI.parse(buf) {
                    self.send(c, await self.handle(req))
                } else if done || error != nil {
                    c.cancel()
                } else {
                    self.receive(c, buffer: buf)
                }
            }
        }
    }

    private func send(_ c: NWConnection, _ data: Data) {
        c.send(content: data, completion: .contentProcessed { _ in c.cancel() })
    }

    func handle(_ req: LocalAPI.Request) async -> Data {
        guard let store else { return LocalAPI.response(503, ["error": "not ready"]) }
        // ブラウザのページからの読み取りは受けない（Origin つき）
        if req.headers["origin"] != nil { return LocalAPI.response(403, ["error": "browser requests are not allowed"]) }
        guard let token = LocalAPI.match(req.headers["authorization"], tokens: store.apiTokens) else {
            return LocalAPI.response(401, ["error": "a valid token is required (Authorization: Bearer chk_...)"])
        }
        store.touchAPIToken(token.id)
        switch (req.method, req.path) {
        case ("GET", "/v1/status"), ("GET", "/v1"), ("GET", "/"):
            return LocalAPI.response(200, store.apiStatus())
        case ("GET", "/v1/timetable"):
            return LocalAPI.response(200, store.apiTimetable())
        case ("GET", "/v1/deadlines"):
            return LocalAPI.response(200, store.apiDeadlines(includeDone: req.query["include_done"] == "1" || req.query["include_done"] == "true"))
        case ("GET", "/v1/changes"):
            return LocalAPI.response(200, store.apiChanges())
        case ("GET", "/v1/notices"):
            return LocalAPI.response(200, store.apiNotices())
        case ("POST", "/v1/refresh"):
            let started = store.apiRefresh()
            return LocalAPI.response(202, ["started": started, "refreshing": true])
        case (_, "/v1/status"), (_, "/v1/timetable"), (_, "/v1/deadlines"), (_, "/v1/changes"), (_, "/v1/notices"), (_, "/v1/refresh"):
            return LocalAPI.response(405, ["error": "method not allowed"])
        default:
            return LocalAPI.response(404, ["error": "not found", "paths": ["/v1/status", "/v1/timetable", "/v1/deadlines", "/v1/changes", "/v1/notices", "/v1/refresh"]])
        }
    }
}

// MARK: - AppStore から

extension AppStore: LocalAPISource {
    func apiTimetable() -> [String: Any] { LocalAPI.timetable(campus.value?.timetable, periodSettings: prefs.periodTimes) }
    func apiChanges() -> [String: Any] { LocalAPI.changes(campus.value) }
    func apiRefresh() -> Bool {
        guard !isRefreshing else { return false }
        Task { await refresh() }
        return true
    }

    private static let tokensKey = "apiTokens.v1"

    var apiTokens: [LocalAPI.Token] {
        get {
            _ = apiTokensRevision
            return (defaults.data(forKey: Self.tokensKey)).flatMap { try? JSONDecoder().decode([LocalAPI.Token].self, from: $0) } ?? [] }
        set { defaults.set(try? JSONEncoder().encode(newValue), forKey: Self.tokensKey); apiTokensRevision += 1 }
    }

    /// 鍵を作る（鍵そのものを返す。保存するのはハッシュだけ）
    func issueAPIToken(name: String) -> String {
        let t = LocalAPI.newToken()
        var list = apiTokens
        list.append(.init(id: UUID().uuidString, name: name.isEmpty ? "名前なし" : name, hash: LocalAPI.hash(t), created: .now))
        apiTokens = list
        return t
    }

    func revokeAPIToken(_ id: String) { apiTokens = apiTokens.filter { $0.id != id } }

    func touchAPIToken(_ id: String) {
        var list = apiTokens
        guard let i = list.firstIndex(where: { $0.id == id }) else { return }
        // 書き込みを減らすため、1 分に 1 回だけ
        if let last = list[i].lastUsed, Date.now.timeIntervalSince(last) < 60 { return }
        list[i].lastUsed = .now
        apiTokens = list
    }

    func applyAPI() {
        apiServer.store = self
        apiServer.apply(enabled: prefs.apiEnabled, lan: prefs.apiLAN, port: prefs.apiPort)
    }

    func apiStatus() -> [String: Any] {
        func state<T>(_ s: LoadState<T>) -> [String: Any] {
            switch s {
            case .loaded: ["state": "loaded"]
            case .loading: ["state": "loading"]
            case .failed(let m): ["state": "failed", "message": m]
            case .notConfigured(let m): ["state": "notConfigured", "message": m]
            }
        }
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "dev"
        return ["app": "campushub", "version": version, "apiVersion": LocalAPI.apiVersion, "university": config.universityName,
                "lastUpdated": LocalAPI.date(lastUpdated), "refreshing": isRefreshing,
                "moodle": state(moodle), "campus": state(campus), "sample": prefs.useSampleData]
    }

    func apiDeadlines(includeDone: Bool) -> [String: Any] {
        guard let m = moodle.value else { return ["available": false, "items": []] }
        var seen = Set<String>()
        let all = (m.deadlines + m.calendarDue).filter { seen.insert($0.id).inserted }.sorted { $0.due < $1.due }
        let items = all.filter { includeDone || !doneIDs.contains($0.id) }.map { LocalAPI.deadline($0, done: doneIDs.contains($0.id)) }
        let forms = m.forms.map { f -> [String: Any] in
            ["id": f.id, "title": f.title, "course": f.course ?? NSNull(), "url": f.url?.absoluteString ?? NSNull(),
             "formURL": f.formURL?.absoluteString ?? NSNull(), "recent": f.recent, "done": doneIDs.contains(f.id),
             "status": f.status.rawValue, "submittedAt": f.submittedAt.map { LocalAPI.iso.string(from: $0) } ?? NSNull()]
        }
        return ["available": true, "items": items, "forms": forms]
    }

    func apiNotices() -> [String: Any] {
        let moodleItems = (moodle.value?.notices ?? []).map { n -> [String: Any] in
            ["id": n.id, "subject": n.subject, "time": LocalAPI.iso.string(from: n.time), "read": n.read,
             "url": n.url?.absoluteString ?? NSNull(), "status": n.status.rawValue]
        }
        let portal = (campus.value?.portlets ?? []).map { ["title": $0.title, "lines": $0.lines] as [String: Any] }
        return ["moodle": moodleItems, "moodleUnread": moodle.value?.unreadCount ?? 0, "portal": portal]
    }
}
