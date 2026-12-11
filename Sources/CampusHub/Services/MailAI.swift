import Foundation

/// AI（lisorizon-MLX）でメールを整理する・フォームの控えメールと課題を結び付ける・今日のタスクにひとこと添える。
/// ここには指示の組み立てと答えの読み取りだけを置く。
/// Windows 版 windows/src/main/mail-ai.js と同じ指示・同じ規則。指示の文を変えるときは両方を直すこと。
///
/// 間違いを防ぐ決まり：
/// - 日付は AI に作らせない。AI が選んだ期限は、本文から読み取った日付（DateExtractor）と月日が合うときだけ使う
/// - 番号・分類は決まったものだけを受け取り、ほかは捨てる
/// - 今日のタスクの順番はアプリが決める（AI はひとこと添えるだけ。日付の入ったひとことは捨てる）
enum MailAI {
    static let batch = 3 // 1 回に読ませるメールの数
    static let bodyChars = 1500 // 1 通あたりの本文の長さ

    static let mailSystem = [
        "あなたは大学生のメールを整理するアシスタントです。送られたメールそれぞれについて、次の形の JSON の配列だけを返してください（前置きや説明は書かない）。",
        "[{\"n\": メールの番号, \"category\": \"分類\", \"summary\": \"何のメールか（40字以内）\", \"todo\": \"学生がすること（無ければ空の文字）\", \"due\": \"期限の月日（M/D の形。無ければ空の文字）\", \"overdue\": true または false}]",
        "分類（category）は次のどれか 1 つ：",
        "- action：提出・申請・手続き・支払い・回答・登録など、学生がすることがある",
        "- classChange：休講・補講・教室変更・授業の変更",
        "- exam：試験・レポートの案内",
        "- moodle：Moodle からの通知",
        "- event：説明会・ガイダンス・行事",
        "- info：そのほかの大学からのお知らせ",
        "- other：広告など、大学の勉強や手続きと関係ないもの",
        "- todo は「〜を提出する」のように、短く具体的に書く（40字以内）。",
        "- due は、本文や件名に書かれている、学生がすることの期限だけ。書かれていなければ空にする。推測で書かない。",
        "- overdue は、督促・未提出の知らせなど「まだ済んでいない」「期限を過ぎた」と書かれているときだけ true。",
    ].joined(separator: "\n")

    static let receiptSystem = [
        "あなたは、Google フォームの「回答のコピー」メールと、大学の課題の一覧を照らし合わせるアシスタントです。",
        "同じフォームへの回答だと言える組み合わせだけを、次の形の JSON の配列で返してください（前置きや説明は書かない）。",
        "[{\"form\": 課題の番号, \"receipt\": 控えメールの番号}]",
        "- 課題名と控えメールの件名・本文の題名が、同じ課題を指しているときだけ組にする（回の番号や授業名が違うものは組にしない）。",
        "- 自信がないものは入れない。1 つも無ければ [] を返す。",
    ].joined(separator: "\n")

    static let submitSystem = [
        "あなたは、大学の Moodle の課題・小テスト・アンケートのページを読み、学生がもう提出（回答・受験）したかを確かめるアシスタントです。",
        "ページそれぞれについて、次の形の JSON の配列だけを返してください（前置きや説明は書かない）。",
        "[{\"n\": ページの番号, \"status\": \"submitted\" または \"notSubmitted\" または \"unknown\", \"evidence\": \"根拠にしたページの文\"}]",
        "- submitted は、提出・回答・受験が済んだことがページにはっきり書かれているときだけ。evidence には、その部分をページの文のまま短く書き抜く（言いかえない・30字以内）。",
        "- 下書き・未提出・提出なし・まだ受験していないと書かれていれば notSubmitted。",
        "- 締切・開始や終了の日時・説明しか書かれていなければ unknown。迷ったら unknown。",
    ].joined(separator: "\n")

    static let todaySystem = [
        "あなたは大学生の一日を手伝うアシスタントです。「今日やること」（順番はもう決まっている）と今日の空き時間を見て、次の形の JSON だけを返してください（前置きや説明は書かない）。",
        "{\"summary\": \"今日の進め方（60字以内の 1 文）\", \"tips\": [{\"n\": 項目の番号, \"text\": \"その項目の進め方のひとこと（40字以内）\"}]}",
        "- 締切・日付・時刻は、渡したものだけを使う。新しく作らない。月日は書かない（「今日中」「次の空き時間」などと書く）。",
        "- 空き時間があれば、どの空き時間に進めるとよいかを書いてよい。",
        "- 順番は変えない。短く、やさしい口調で。",
    ].joined(separator: "\n")

    // MARK: - 部品

    static func clip(_ s: String?, _ n: Int) -> String {
        var t = (s ?? "").replacingOccurrences(of: #"\s+\n"#, with: "\n", options: .regularExpression)
        t = t.replacingOccurrences(of: #"\n{3,}"#, with: "\n\n", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
        return t.count > n ? String(t.prefix(n)) + "…" : t
    }

    static func md(_ d: Date, calendar: Calendar = .current) -> String {
        "\(calendar.component(.month, from: d))/\(calendar.component(.day, from: d))"
    }

    static func hm(_ d: Date, calendar: Calendar = .current) -> String {
        String(format: "%02d:%02d", calendar.component(.hour, from: d), calendar.component(.minute, from: d))
    }

    /// 答えの文から、はじめの JSON（配列かオブジェクト）を取り出す。読めなければ nil
    static func parseJSON(_ text: String) -> Any? {
        let s = text.replacingOccurrences(of: #"```(?:json)?"#, with: "", options: [.regularExpression, .caseInsensitive])
        // 先に出てくるかっこから試す（オブジェクトの中の配列を先に拾わないように）
        let pairs: [(Character, Character)] = [("[", "]"), ("{", "}")].sorted { a, b in
            (s.firstIndex(of: a.0).map { s.distance(from: s.startIndex, to: $0) } ?? Int.max)
                < (s.firstIndex(of: b.0).map { s.distance(from: s.startIndex, to: $0) } ?? Int.max)
        }
        for (open, close) in pairs {
            guard let a = s.firstIndex(of: open) else { continue }
            var end = s.endIndex
            // 閉じかっこを後ろから試す（説明が後ろに付いていても読めるように）
            while let b = s[a..<end].lastIndex(of: close), b > a {
                if let o = try? JSONSerialization.jsonObject(with: Data(s[a...b].utf8)) { return o }
                end = b
            }
        }
        return nil
    }

    private static func int(_ v: Any?) -> Int? {
        if let n = v as? NSNumber, n.doubleValue == n.doubleValue.rounded() { return n.intValue }
        if let s = v as? String { return Int(s) }
        return nil
    }

    // MARK: - メールの整理

    /// メールを読ませる頼み（最大 batch 通。body は本文、無ければ snippet）
    static func mailMessages(_ mails: [(mail: MailMessage, body: String)]) -> [[String: Any]] {
        let user = mails.enumerated().map { i, x in
            [
                "メール \(i + 1)",
                "差出人：\(x.mail.from) <\(x.mail.fromAddress)>",
                "日時：\(md(x.mail.date)) \(hm(x.mail.date))",
                "件名：\(x.mail.subject)",
                "本文：\n\(clip(x.body.isEmpty ? x.mail.snippet : x.body, bodyChars))",
            ].joined(separator: "\n")
        }.joined(separator: "\n\n---\n\n")
        return [["role": "system", "content": mailSystem], ["role": "user", "content": user]]
    }

    /// 期限の確かめ：AI の「M/D」と月日が合う日付が件名・本文にあれば、その日付（時刻も本文から）を返す。無ければ nil
    static func verifiedDue(_ due: String?, subject: String, body: String, sent: Date, calendar: Calendar = .current) -> Date? {
        let d = (due ?? "").precomposedStringWithCompatibilityMapping
        guard let re = try? NSRegularExpression(pattern: #"(\d{1,2})\s*[/月]\s*(\d{1,2})"#),
              let m = re.firstMatch(in: d, range: NSRange(d.startIndex..., in: d)),
              let month = Range(m.range(at: 1), in: d).flatMap({ Int(d[$0]) }),
              let day = Range(m.range(at: 2), in: d).flatMap({ Int(d[$0]) }) else { return nil }
        let text = "\(subject)\n\(body)".precomposedStringWithCompatibilityMapping
        for f in DateExtractor.findAll(in: text, reference: sent, calendar: calendar)
        where calendar.component(.month, from: f.date) == month && calendar.component(.day, from: f.date) == day {
            return f.date
        }
        return nil
    }

    /// 答えを読む。mails は頼んだ順。返すのは [(id, 結果)]（読めなかったメールは入れない）
    static func parseMailAnswer(_ text: String, mails: [(mail: MailMessage, body: String)], calendar: Calendar = .current) -> [(id: String, ai: MailAIResult)] {
        guard let arr = parseJSON(text) as? [Any] else { return [] }
        var out: [(String, MailAIResult)] = []
        var seen = Set<Int>()
        for case let x as [String: Any] in arr {
            guard let n = int(x["n"]), n >= 1, n <= mails.count, !seen.contains(n),
                  let category = (x["category"] as? String).flatMap(MailCategory.init(rawValue:)) else { continue }
            seen.insert(n)
            let m = mails[n - 1]
            let other = category == .other
            out.append((m.mail.id, MailAIResult(
                category: category,
                summary: clip(x["summary"] as? String, 80),
                todo: other ? "" : clip(x["todo"] as? String, 80),
                due: other ? nil : verifiedDue(x["due"] as? String, subject: m.mail.subject, body: m.body.isEmpty ? m.mail.snippet : m.body, sent: m.mail.date, calendar: calendar),
                overdue: (x["overdue"] as? Bool) == true && !other)))
        }
        return out
    }

    // MARK: - フォームの控えメール

    /// 課題名から「(出席課題)」「（締切:…）」などを除いた、照合用の名前
    static func coreTitle(_ title: String) -> String {
        var t = title
        for pattern in [#"[（(][^）)]*[）)]"#, #"【[^】]*】"#, #"\[[^\]]*\]"#] {
            t = t.replacingOccurrences(of: pattern, with: " ", options: .regularExpression)
        }
        return t.replacingOccurrences(of: #"\s+"#, with: "", options: .regularExpression)
    }

    /// 控えメールの日付が、課題の締切の前後に入っているか（締切の書かれていないフォームは問わない）
    static func receiptDateOK(due: Date?, _ r: (text: String, date: Date)) -> Bool {
        guard let due else { return true }
        return r.date > due.addingTimeInterval(-21 * 86400) && r.date < due.addingTimeInterval(86400)
    }

    /// 控えメールの中に課題名がそのままあり、日付が締切の前後なら「回答済み」
    static func hasReceipt(title: String, due: Date?, in receipts: [(text: String, date: Date)]) -> Bool {
        let core = coreTitle(title)
        guard core.count >= 3 else { return false }
        return receipts.contains { r in
            r.text.replacingOccurrences(of: #"\s+"#, with: "", options: .regularExpression).contains(core) && receiptDateOK(due: due, r)
        }
    }

    /// 名前がそのままでは合わなかったものを、AI に照らし合わせてもらう頼み
    static func receiptMessages(forms: [(title: String, course: String?, due: Date?)], receipts: [(text: String, date: Date)]) -> [[String: Any]] {
        let f = forms.enumerated().map { i, d in
            "\(i + 1). \(d.title)\(d.course.flatMap { $0.isEmpty ? nil : "（授業：\($0)）" } ?? "")\(d.due.map { "（締切 \(md($0))）" } ?? "")"
        }.joined(separator: "\n")
        let r = receipts.enumerated().map { i, x in "\(i + 1). \(clip(x.text, 160))（\(md(x.date)) に受信）" }.joined(separator: "\n")
        return [["role": "system", "content": receiptSystem], ["role": "user", "content": "課題：\n\(f)\n\n控えメール：\n\(r)"]]
    }

    /// 答えを読む。返すのは回答済みにする課題の番号（0 から）。日付が合わない組は捨てる
    static func parseReceiptAnswer(_ text: String, forms: [(title: String, course: String?, due: Date?)], receipts: [(text: String, date: Date)]) -> [Int] {
        guard let arr = parseJSON(text) as? [Any] else { return [] }
        var out = Set<Int>()
        for case let x as [String: Any] in arr {
            guard let fi = int(x["form"]).map({ $0 - 1 }), let ri = int(x["receipt"]).map({ $0 - 1 }),
                  forms.indices.contains(fi), receipts.indices.contains(ri) else { continue }
            if receiptDateOK(due: forms[fi].due, receipts[ri]) { out.insert(fi) }
        }
        return out.sorted()
    }

    // MARK: - 提出の確認（プログラムで「未提出」「判定できない」になった課題を、AI にページを読ませて確かめる。Windows 版と同じ決まり）

    static let submitBatch = 3
    static let pageChars = 1200 // 1 ページあたりの文の長さ
    /// 根拠に入っていれば「提出済み」としない言葉（未提出・下書き・受付の日時・頼む言い方）
    static let submitNeg = #"未提出|提出なし|未回答|未受験|まだ|していません|ありません|下書き|開始予定|開始済み[:：]|終了済み[:：]|終了予定|ください|No submission|Not submitted|Draft|not yet|Opens?:|Opened:|Closes?:|Closed:"#
    /// 根拠に、済んだことを表す言葉が無ければ「提出済み」としない
    static let submitPos = #"済|しました|されました|完了|submitted|completed|finished|done"#

    struct SubmitPage: Equatable { var title: String; var course: String?; var text: String }

    private static func squash(_ s: String) -> String {
        s.precomposedStringWithCompatibilityMapping.replacingOccurrences(of: #"\s+"#, with: "", options: .regularExpression)
    }

    /// AI に読ませる頼み
    static func submitMessages(_ pages: [SubmitPage]) -> [[String: Any]] {
        let body = pages.enumerated().map { i, p in
            "[\(i + 1)] 題：\(p.title)\(p.course.map { "（授業：\($0)）" } ?? "")\nページ：\(clip(p.text, pageChars))"
        }.joined(separator: "\n\n")
        return [["role": "system", "content": submitSystem], ["role": "user", "content": body]]
    }

    /// 根拠を確かめる：ページの文にそのまま入っている・題名の一部ではない・済んだことを表す言葉がある・未提出などの言葉が無い。
    /// 通れば根拠の文、通らなければ nil
    static func verifiedEvidence(_ evidence: String?, page: SubmitPage) -> String? {
        let e = squash(evidence ?? "").replacingOccurrences(of: #"^[「『"']+|[」』"']+$"#, with: "", options: .regularExpression)
        guard (3...60).contains(e.count) else { return nil }
        guard squash(page.text).contains(e), !squash(page.title).contains(e) else { return nil }
        let has = { (p: String) in e.range(of: p, options: [.regularExpression, .caseInsensitive]) != nil }
        guard !has(submitNeg), has(submitPos) else { return nil }
        return e
    }

    /// 答えを読む。返すのは pages と同じ長さの配列：提出済みと確かめられたものは根拠の文、ほかは nil
    static func parseSubmitAnswer(_ text: String, pages: [SubmitPage]) -> [String?] {
        var out = [String?](repeating: nil, count: pages.count)
        // 軽いモデルは、ページごとに別の配列（[…]\n[…]）で書くことがある（実機の E2B で確かめた）。1 つの配列にまとめて読む
        let joined = text.replacingOccurrences(of: #"\]\s*\["#, with: ",", options: .regularExpression)
        guard let arr = parseJSON(joined) as? [Any] else { return out }
        for case let x as [String: Any] in arr {
            guard let i = int(x["n"]).map({ $0 - 1 }), pages.indices.contains(i), x["status"] as? String == "submitted" else { continue }
            out[i] = verifiedEvidence(x["evidence"] as? String, page: pages[i])
        }
        return out
    }

    // MARK: - 今日のタスク

    /// 今日のタスクにひとこと添える頼み。items は TodayPlan.pick の結果、slots は TodayPlan.slots の結果
    static func todayMessages(_ items: [TodoItem], slots: [(start: Date, end: Date)], now: Date = .now) -> [[String: Any]] {
        func left(_ t: Date) -> String {
            let h = Int(floor(t.timeIntervalSince(now) / 3600))
            if t < now { return "期限を過ぎている" }
            if h < 24 { return "あと\(Swift.max(1, h))時間" }
            return "あと\(h / 24)日"
        }
        let list = items.enumerated().map { i, t in
            "\(i + 1). \(t.title)\(t.detail.flatMap { $0.isEmpty ? nil : "（\($0)）" } ?? "")"
                + (t.due.map { "／締切 \(left($0))（\(md($0)) \(hm($0))）" } ?? "／締切の記載なし") + "／\(t.reason)"
        }.joined(separator: "\n")
        let free = slots.isEmpty ? "なし" : slots.map { "\(hm($0.start))〜\(hm($0.end))" }.joined(separator: "、")
        return [["role": "system", "content": todaySystem],
                ["role": "user", "content": "今の時刻：\(hm(now))\n今日の空き時間：\(free)\n\n今日やること：\n\(list)"]]
    }

    /// 月日・日付の入ったひとことは捨てる（AI が日付を作らないように）
    static func hasDate(_ s: String) -> Bool {
        s.precomposedStringWithCompatibilityMapping.range(of: #"\d{1,2}\s*月\s*\d{1,2}\s*日|\d{1,2}/\d{1,2}"#, options: .regularExpression) != nil
    }

    /// 答えを読む。返すのは (summary, tips: [項目の id: ひとこと]) か nil
    static func parseTodayAnswer(_ text: String, items: [TodoItem]) -> (summary: String, tips: [String: String])? {
        guard let o = parseJSON(text) as? [String: Any] else { return nil }
        var tips: [String: String] = [:]
        for case let x as [String: Any] in o["tips"] as? [Any] ?? [] {
            guard let n = int(x["n"]), items.indices.contains(n - 1) else { continue }
            let t = clip(x["text"] as? String, 60)
            if t.isEmpty || hasDate(t) { continue }
            tips[items[n - 1].id] = t
        }
        let summary = clip(o["summary"] as? String, 90)
        return (hasDate(summary) ? "" : summary, tips)
    }
}
