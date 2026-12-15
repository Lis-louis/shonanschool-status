import Foundation

/// Gmail API（読み取りのみ）。件名・差出人・日時・冒頭の抜粋（snippet）と、AI が読むための本文を取得する。
/// 取得した内容はメモリ上だけで扱い、ファイルには保存しない（Windows 版 google.js と同じ）。
struct GmailClient: Sendable {
    let token: String

    enum GmailError: LocalizedError {
        case http(Int, String)
        var errorDescription: String? {
            switch self {
            case .http(403, let m) where m.contains("accessNotConfigured") || m.contains("has not been used"):
                "Google Cloud で Gmail API が有効になっていません。プロジェクトで「Gmail API」を有効にしてください。"
            case .http(401, _): "Googleの認証が切れました。設定 → メールからもう一度ログインしてください。"
            case .http(let c, let m): "Gmail APIのエラー（\(c)）：\(m.prefix(160))"
            }
        }
    }

    private func get<T: Decodable>(_ path: String, _ query: [URLQueryItem] = [], as: T.Type) async throws -> T {
        var c = URLComponents(string: "https://gmail.googleapis.com/gmail/v1/users/me/" + path)!
        if !query.isEmpty { c.queryItems = query }
        var req = URLRequest(url: c.url!)
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.timeoutInterval = 20
        let (data, resp) = try await URLSession.shared.data(for: req)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else { throw GmailError.http(code, String(data: data, encoding: .utf8) ?? "") }
        return try JSONDecoder().decode(T.self, from: data)
    }

    struct Profile: Decodable { let emailAddress: String }
    struct ListResponse: Decodable { let messages: [Ref]?; struct Ref: Decodable { let id: String } }
    struct Label: Decodable { let messagesUnread: Int? }
    struct Message: Decodable {
        let id: String; let threadId: String; let labelIds: [String]?; let snippet: String?; let internalDate: String?
        let payload: Payload?
        struct Header: Decodable { let name: String; let value: String }
    }
    final class Payload: Decodable, @unchecked Sendable {
        let headers: [Message.Header]?
        let mimeType: String?
        let body: Body?
        let parts: [Payload]?
        struct Body: Decodable { let data: String? }
    }

    func fetch(query: String, max: Int = 60) async throws -> (email: String, unread: Int, messages: [Message]) {
        let profile = try await get("profile", as: Profile.self)
        let inbox = try? await get("labels/INBOX", as: Label.self)
        let list = try await get("messages", [.init(name: "q", value: query), .init(name: "maxResults", value: String(max))],
                                 as: ListResponse.self)
        let ids = (list.messages ?? []).map(\.id)

        // 6件ずつ並行して取得
        var messages: [Message] = []
        for chunk in stride(from: 0, to: ids.count, by: 6).map({ Array(ids[$0..<min($0 + 6, ids.count)]) }) {
            try await withThrowingTaskGroup(of: Message.self) { group in
                for id in chunk {
                    group.addTask {
                        try await get("messages/\(id)", [
                            .init(name: "format", value: "metadata"),
                            .init(name: "metadataHeaders", value: "Subject"),
                            .init(name: "metadataHeaders", value: "From"),
                        ], as: Message.self)
                    }
                }
                for try await m in group { messages.append(m) }
            }
        }
        return (profile.emailAddress, inbox?.messagesUnread ?? 0, messages)
    }

    /// Google フォームの「回答のコピー」メール。取り出すのはフォームの ID・題名・日時だけ（回答の中身は捨てる）
    func formReceipts(days: Int = AppleMailReceipts.days) async throws -> [FormReceipt] {
        let list = try await get("messages", [
            .init(name: "q", value: "from:\(AppleMailReceipts.sender) newer_than:\(days)d"),
            .init(name: "maxResults", value: "100"),
        ], as: ListResponse.self)
        var out: [FormReceipt] = []
        for ref in (list.messages ?? []).prefix(100) {
            let m = try await get("messages/\(ref.id)", [.init(name: "format", value: "full")], as: Message.self)
            let subject = m.payload?.headers?.first { $0.name.lowercased() == "subject" }?.value ?? ""
            out.append(FormReceipt(formID: AppleMailReceipts.formID(inText: Self.rawText(m.payload)), title: AppleMailReceipts.title(subject),
                                   date: Date(timeIntervalSince1970: (Double(m.internalDate ?? "0") ?? 0) / 1000)))
        }
        return out
    }

    /// 本文の部品をそのままつないだもの（リンクの URL を探すため、HTML を文字にしない）
    static func rawText(_ p: Payload?) -> String {
        guard let p else { return "" }
        var b = (p.body?.data ?? "").replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while b.count % 4 != 0 { b += "=" }
        let own = Data(base64Encoded: b).map { String(decoding: $0, as: UTF8.self) } ?? ""
        return ([own] + (p.parts ?? []).map { rawText($0) }).joined(separator: "\n")
    }

    /// 本文（text/plain を優先。無ければ HTML を文字にする）。長いものは切る
    func body(id: String, max: Int = 4000) async throws -> String {
        let m = try await get("messages/\(id)", [.init(name: "format", value: "full")], as: Message.self)
        return Self.clipBody(Self.bodyText(m.payload), max: max)
    }

    /// メールの部品から本文の文字を取り出す（text/plain → text/html の順）
    static func bodyText(_ payload: Payload?) -> String {
        var parts: [(type: String, data: String)] = []
        func walk(_ p: Payload?) {
            guard let p else { return }
            let type = (p.mimeType ?? "").lowercased()
            if let d = p.body?.data, type.hasPrefix("text/plain") || type.hasPrefix("text/html") { parts.append((type, d)) }
            for c in p.parts ?? [] { walk(c) }
        }
        walk(payload)
        func decode(_ s: String) -> String {
            var b = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
            while b.count % 4 != 0 { b += "=" }
            return Data(base64Encoded: b).flatMap { String(data: $0, encoding: .utf8) } ?? ""
        }
        if let plain = parts.first(where: { $0.type.hasPrefix("text/plain") }) { return decode(plain.data) }
        guard let html = parts.first(where: { $0.type.hasPrefix("text/html") }) else { return "" }
        return decode(html.data)
            .replacingOccurrences(of: #"<(style|script)[^>]*>[\s\S]*?</\1>"#, with: " ", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: #"<br\s*/?>|</(p|div|tr|li|h\d)>"#, with: "\n", options: [.regularExpression, .caseInsensitive])
            .plainText
    }

    /// 引用（> で始まる行）と長い空白を除いて、max 文字で切る
    static func clipBody(_ s: String, max: Int) -> String {
        let t = s.components(separatedBy: .newlines).filter { $0.range(of: #"^\s*>"#, options: .regularExpression) == nil }.joined(separator: "\n")
            .replacingOccurrences(of: "[ \t\u{3000}]+", with: " ", options: .regularExpression)
            .replacingOccurrences(of: #"\n{3,}"#, with: "\n\n", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return t.count > max ? String(t.prefix(max)) : t
    }

    /// API の応答を画面用のメールに変換する（分類は AI が付ける）
    static func convert(_ m: Message, trustedDomain: String) -> MailMessage {
        let headers = m.payload?.headers ?? []
        func h(_ n: String) -> String { headers.first { $0.name.caseInsensitiveCompare(n) == .orderedSame }?.value ?? "" }
        let (name, address) = parseFrom(h("From"))
        let date = Date(timeIntervalSince1970: (Double(m.internalDate ?? "0") ?? 0) / 1000)
        let domain = trustedDomain.lowercased()
        let sender = address.lowercased().split(separator: "@").last.map(String.init) ?? ""
        return MailMessage(id: m.id, threadId: m.threadId, subject: h("Subject").isEmpty ? "（件名なし）" : h("Subject"),
                           from: name, fromAddress: address, date: date, snippet: (m.snippet ?? "").plainText,
                           unread: m.labelIds?.contains("UNREAD") ?? false,
                           isFromSchool: !domain.isEmpty && (sender == domain || sender.hasSuffix("." + domain)))
    }

    /// "山田 太郎 <taro@example.jp>" → ("山田 太郎", "taro@example.jp")
    static func parseFrom(_ raw: String) -> (String, String) {
        if let lt = raw.lastIndex(of: "<"), let gt = raw.lastIndex(of: ">"), lt < gt {
            let addr = String(raw[raw.index(after: lt)..<gt])
            var name = raw[..<lt].trimmingCharacters(in: .whitespaces)
            name = name.trimmingCharacters(in: CharacterSet(charactersIn: "\""))
            return (name.isEmpty ? addr : name, addr)
        }
        let t = raw.trimmingCharacters(in: .whitespaces)
        return (t, t)
    }
}
