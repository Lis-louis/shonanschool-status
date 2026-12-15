import Foundation
import Observation

/// 回答済みの記録（課題名・授業・回答日時・フォームの ID だけ）。メールが消えても判定が変わらないように残す
struct ReceiptRecord: Codable, Hashable, Sendable {
    var itemID: String
    var title: String
    var course: String?
    var due: Date?
    var receipt: FormReceipt
}

enum ReceiptRecords {
    /// 同じ活動でも、題名か締切が変わっていれば別の回。前の回の記録は使わない
    static func find(_ records: [ReceiptRecord], id: String, title: String, due: Date?) -> ReceiptRecord? {
        records.last { $0.itemID == id && $0.title == title && $0.due == due }
    }
}

/// フォームの提出確認：控え（Mac の「メール」・Gmail）を集めて、コースのページのフォームと照合する
@MainActor @Observable
final class FormCheck {
    @ObservationIgnored weak var store: AppStore?
    private(set) var records: [ReceiptRecord] = []
    /// 設定に出す様子
    private(set) var message: String?
    private(set) var failed = false
    private(set) var busy = false
    @ObservationIgnored private var again = false
    @ObservationIgnored private var links: [String: String] = [:]
    @ObservationIgnored private var defaults: UserDefaults = .standard
    private static let recordsKey = "formReceipts.v1", linksKey = "formLinks.v1"

    func load(_ d: UserDefaults) {
        defaults = d
        records = d.data(forKey: Self.recordsKey).flatMap { try? JSONDecoder().decode([ReceiptRecord].self, from: $0) } ?? []
        links = d.dictionary(forKey: Self.linksKey) as? [String: String] ?? [:]
    }

    /// コースのページを読み終えたとき・控えを読み直したときに呼ぶ
    func run() async {
        if busy { again = true; return }
        busy = true
        repeat { again = false; await once() } while again
        busy = false
    }

    private func once() async {
        guard let store, let start = store.moodle.value, !start.formsLoading, !store.prefs.useSampleData else { return }
        var receipts = store.smart.receipts ?? []
        if store.prefs.appleMailReceipts {
            do {
                let r = try await AppleMailReceipts.fetch()
                receipts += r
                message = "控えを \(r.count) 通読みました（\(Date.now.formatted(date: .omitted, time: .shortened))）"; failed = false
                store.diag("メール", "Mac の「メール」からフォームの控え \(r.count)通（フォームが分かるもの \(r.count { $0.formID != nil })通）")
            } catch {
                message = error.localizedDescription; failed = true
                store.diag("メール", "Mac の「メール」からフォームの控えを読めませんでした: \(error.localizedDescription)", ok: false)
            }
        }
        for u in Set(start.deadlines.filter { $0.status == .form }.compactMap(\.formURL) + start.forms.compactMap(\.formURL))
        where links[u.absoluteString] == nil {
            if let id = await FormLinks.resolve(u) { links[u.absoluteString] = id }
        }
        defaults.set(links, forKey: Self.linksKey)

        // 集めているあいだに読み直していたら、古い一覧には入れない
        guard var snap = store.moodle.value, !snap.formsLoading,
              snap.deadlines.map(\.id) == start.deadlines.map(\.id), snap.forms.map(\.id) == start.forms.map(\.id) else { return }
        func fid(_ u: URL?) -> String? { u.flatMap { links[$0.absoluteString] } }
        let items = snap.deadlines.filter { $0.status == .form }.map { FormMatch.Item(id: $0.id, title: $0.title, formID: fid($0.formURL), opens: $0.opens, due: $0.due) }
            + snap.forms.filter { $0.status == .form }.map { FormMatch.Item(id: $0.id, title: $0.title, formID: fid($0.formURL), opens: $0.opens, due: nil) }
        let info = Self.info(snap)
        // 両方のメールに同じ控えがあるとき（時刻は秒まで同じとは限らない）は 1 通にする
        var unique: [FormReceipt] = []
        for r in receipts.sorted(by: { $0.date < $1.date })
        where !unique.contains(where: { $0.formID == r.formID && $0.title == r.title && abs($0.date.timeIntervalSince(r.date)) < 60 }) { unique.append(r) }
        for (id, r) in FormMatch.match(items, unique) {
            guard let m = info[id], ReceiptRecords.find(records, id: id, title: m.title, due: m.due) == nil else { continue }
            let course = snap.deadlines.first { $0.id == id }?.course ?? snap.forms.first { $0.id == id }?.course
            records.append(ReceiptRecord(itemID: id, title: m.title, course: course, due: m.due, receipt: r))
        }
        if let d = try? JSONEncoder().encode(records) { defaults.set(d, forKey: Self.recordsKey) }

        var done: Set<String> = []
        for i in snap.deadlines.indices where snap.deadlines[i].status == .form {
            let d = snap.deadlines[i]
            guard let r = ReceiptRecords.find(records, id: d.id, title: d.title, due: d.due) else { continue }
            snap.deadlines[i].status = .formReceipt; snap.deadlines[i].submittedAt = r.receipt.date; done.insert(d.id)
        }
        for i in snap.forms.indices where snap.forms[i].status == .form {
            let f = snap.forms[i]
            guard let r = ReceiptRecords.find(records, id: f.id, title: f.title, due: nil) else { continue }
            snap.forms[i].status = .formReceipt; snap.forms[i].submittedAt = r.receipt.date; done.insert(f.id)
        }
        // 同じ課題の通知も回答済みにする
        let urls = Set(snap.deadlines.filter { $0.status == .formReceipt }.compactMap { $0.url?.absoluteString })
        for i in snap.notices.indices where snap.notices[i].linksToActivity && (snap.notices[i].url.map { urls.contains($0.absoluteString) } ?? false) {
            snap.notices[i].status = .formReceipt
        }
        store.diag("メール", "フォームの提出確認：控え \(unique.count)通・フォーム \(items.count)件（ID が分かるもの \(items.count { $0.formID != nil })件）→ 回答済み \(done.count)件")
        for i in items where !done.contains(i.id) {
            store.diag("メール", "控えが見つからないフォーム：\(i.title)（\(snap.deadlines.first { $0.id == i.id }?.course ?? snap.forms.first { $0.id == i.id }?.course ?? "")・締切 \(i.due?.formatted(date: .numeric, time: .shortened) ?? "なし")）")
        }
        store.reconcileDone(items: info, receipted: done)
        store.applyReceipts(snap)
        store.smart.scheduleToday()
    }

    static func info(_ snap: MoodleSnapshot) -> [String: DoneMark] {
        var out: [String: DoneMark] = [:]
        for d in snap.deadlines { out[d.id] = DoneMark(title: d.title, due: d.due) }
        for f in snap.forms { out[f.id] = DoneMark(title: f.title, due: nil) }
        return out
    }
}
