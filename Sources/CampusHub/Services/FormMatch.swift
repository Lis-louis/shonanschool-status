import Foundation

/// Google フォームの「回答のコピー」メールから取り出したもの（回答の中身は持たない）
struct FormReceipt: Codable, Hashable, Sendable {
    /// /forms/d/e/<ID>/viewform の ID（読めなければ nil）
    var formID: String?
    var title: String
    var date: Date
}

/// フォームの課題と控えの照合（Windows 版 form-match.js と同じ決まり）。
/// 同じフォームを毎週使う授業があるので、フォームの ID と日付の両方で決める。決めきれないものは合わせない（「要確認」のまま）
enum FormMatch {
    struct Item: Hashable, Sendable {
        var id: String
        var title: String
        var formID: String?
        /// その回の授業日（0 時）
        var opens: Date?
        var due: Date?
    }

    static let day: TimeInterval = 86400

    static func formID(_ url: String) -> String? {
        guard let m = url.firstMatch(of: /^https:\/\/docs\.google\.com\/forms\/(?:u\/\d+\/)?d\/e\/([A-Za-z0-9_-]+)(?:\/|$)/) else { return nil }
        return String(m.1)
    }

    /// 控えを受け付ける期間。授業日も締切も無ければ nil
    static func window(_ i: Item) -> Range<Date>? {
        switch (i.opens, i.due) {
        case let (o?, d?): let end = d.addingTimeInterval(day); return o < end ? o..<end : nil
        case let (o?, nil): return o..<o.addingTimeInterval(7 * day)
        // 授業日が分からないときは、前の回の控えを拾わないように締切の 7 日前から
        case let (nil, d?): return d.addingTimeInterval(-7 * day)..<d.addingTimeInterval(day)
        case (nil, nil): return nil
        }
    }

    private static func norm(_ s: String) -> String {
        var t = s.precomposedStringWithCompatibilityMapping.lowercased()
        for p in [#"\([^)]*\)"#, #"【[^】]*】"#, #"\[[^\]]*\]"#] { t = t.replacingOccurrences(of: p, with: " ", options: .regularExpression) }
        return t.replacingOccurrences(of: #"\s+"#, with: "", options: .regularExpression)
    }
    private static func numbers(_ s: String) -> [Int] { s.matches(of: /[0-9]+/).compactMap { Int($0.0) } }

    /// 題名での照合：名前がそのまま入っていて、回の番号か日付があり、それが同じ
    static func sameTitle(_ a: String, _ b: String) -> Bool {
        let x = norm(a), y = norm(b)
        guard x.count >= 3, y.count >= 3, x.contains(y) || y.contains(x) else { return false }
        let n = numbers(x)
        return !n.isEmpty && n == numbers(y)
    }

    /// 項目の id → 使った控え
    static func match(_ items: [Item], _ receipts: [FormReceipt]) -> [String: FormReceipt] {
        var out: [String: FormReceipt] = [:]
        for r in receipts.sorted(by: { $0.date < $1.date }) {
            // もう控えの付いた回は候補から外す（先週の回の締切の 1 日後までと、今週の授業日が重なるため）
            let hits = items.filter { i in
                guard out[i.id] == nil else { return false }
                let byID = i.formID != nil && r.formID != nil
                guard byID ? i.formID == r.formID : sameTitle(i.title, r.title) else { return false }
                if let w = window(i) { return w.contains(r.date) }
                return byID && items.count { $0.formID == i.formID } == 1 && receipts.count { $0.formID == r.formID } == 1
            }
            guard hits.count == 1, let i = hits.first else { continue }
            out[i.id] = r
        }
        return out
    }
}

/// 手で付けた「完了」。番号だけで覚えると、先生が同じ活動を次の回に使い回したとき「完了」のまま残るので、題名と締切も覚える
struct DoneMark: Codable, Equatable, Sendable {
    var title: String
    var due: Date?
}

enum DoneMarks {
    static func isForm(_ id: String) -> Bool { id.hasPrefix("f-") }

    /// 題名か締切の変わったフォームの「完了」を外す。今の一覧に無いもの・フォーム以外はそのまま
    static func keep(_ marks: [String: DoneMark], items: [String: DoneMark]) -> [String: DoneMark] {
        marks.filter { id, m in
            guard isForm(id), let now = items[id] else { return true }
            return now == m
        }
    }

    /// 前の版の「完了」（番号だけ）を引き継ぐ。今の一覧にあって控えの無いフォームは、一度だけ一覧に戻して確かめてもらう
    static func migrate(ids: Set<String>, items: [String: DoneMark], receipted: Set<String>) -> [String: DoneMark] {
        var out: [String: DoneMark] = [:]
        for id in ids {
            // 控えで確かめられない人（控えを読む設定をしていない など）の「完了」は、そのまま残す
            if !receipted.isEmpty, isForm(id), items[id] != nil, !receipted.contains(id) { continue }
            out[id] = items[id] ?? DoneMark(title: "", due: nil)
        }
        return out
    }
}
