import Foundation
import Testing
@testable import CampusHub

/// フォームの提出確認：期限切れを残す・「完了」の使い回し・控えとの照合（2026-12-15）
@Suite struct FormMatchTests {
    static let cal: Calendar = { var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "Asia/Tokyo")!; return c }()
    func at(_ m: Int, _ d: Int, _ h: Int = 0, _ min: Int = 0) -> Date {
        Self.cal.date(from: DateComponents(year: 2026, month: m, day: d, hour: h, minute: min))!
    }
    func form(_ cm: Int, _ name: String, section: String) -> [String: Any] {
        ["course": 5, "cm": String(cm), "mod": "url", "name": name, "form": "https://docs.google.com/forms/d/e/x\(cm)/viewform",
         "url": "https://moodle2026.shonan-it.ac.jp/mod/url/view.php?id=\(cm)", "section": section, "current": false, "position": 1,
         "dates": "", "text": "", "done": false]
    }

    // MARK: 期限切れ

    @Test func overdueFormsStayForFourteenDays() throws {
        let forms = [form(1, "課題（締切：12月2日）", section: "第10回 11月26日"), form(2, "課題（締切：11月29日）", section: "第9回 11月25日")]
        let json = String(data: try JSONSerialization.data(withJSONObject: ["forms": forms]), encoding: .utf8)!
        let r = MoodleParser.parseCourseForms(json, config: DefaultConfig.university, courses: [], known: [], now: at(12, 15, 12), windowDays: 30, calendar: Self.cal)
        #expect(r.deadlines.map(\.id) == ["f-1"])
        #expect(r.deadlines.first?.status == .form)
        #expect(r.deadlines.first?.opens == at(11, 26))
        #expect(r.skipped == 1)
    }

    // MARK: 手で付けた「完了」

    @Test func doneMarkIsDroppedWhenTheActivityIsReused() {
        let marks = ["f-1": DoneMark(title: "第10回課題", due: at(12, 8)), "f-2": DoneMark(title: "出席", due: nil),
                     "f-3": DoneMark(title: "消えた課題", due: nil), "77": DoneMark(title: "レポート", due: at(12, 8))]
        let items = ["f-1": DoneMark(title: "第11回課題", due: at(12, 15)), "f-2": DoneMark(title: "出席", due: nil),
                     "77": DoneMark(title: "レポート", due: at(12, 20))]
        #expect(Set(DoneMarks.keep(marks, items: items).keys) == ["f-2", "f-3", "77"])
    }

    @Test func oldMarksAreAskedAgainOnlyForFormsWithoutReceipt() {
        let items = ["f-1": DoneMark(title: "A", due: nil), "f-2": DoneMark(title: "B", due: nil), "77": DoneMark(title: "C", due: nil)]
        let m = DoneMarks.migrate(ids: ["f-1", "f-2", "f-9", "77", "mail-x"], items: items, receipted: ["f-2"])
        #expect(Set(m.keys) == ["f-2", "f-9", "77", "mail-x"])
        #expect(m["77"]?.title == "C")
        // 控えで確かめられない人の「完了」は外さない
        #expect(Set(DoneMarks.migrate(ids: ["f-1", "f-2"], items: items, receipted: []).keys) == ["f-1", "f-2"])
    }

    // MARK: 照合

    func item(_ id: String, _ title: String, _ fid: String?, opens: Date? = nil, due: Date? = nil) -> FormMatch.Item {
        .init(id: id, title: title, formID: fid, opens: opens, due: due)
    }

    @Test func readsFormID() {
        #expect(FormMatch.formID("https://docs.google.com/forms/d/e/ABC_-1/viewform?vc=0") == "ABC_-1")
        #expect(FormMatch.formID("https://docs.google.com/forms/u/0/d/e/ABC/viewscore?x=1") == "ABC")
        #expect(FormMatch.formID("https://forms.gle/abc") == nil)
        #expect(FormMatch.formID("https://example.com/forms/d/e/ABC/viewform") == nil)
    }

    @Test func weeklyFormCountsOnlyForItsOwnWeek() {
        let items = [item("a", "振り返り", "W", opens: at(12, 8)), item("b", "振り返り", "W", opens: at(12, 15))]
        let first = FormReceipt(formID: "W", title: "振り返り", date: at(12, 8, 11, 30))
        #expect(FormMatch.match(items, [first]) == ["a": first])
        let second = FormReceipt(formID: "W", title: "振り返り", date: at(12, 15, 11, 45))
        #expect(FormMatch.match(items, [second, first]) == ["a": first, "b": second])
        // 今週の回だけが一覧にあっても、先週の控えは使わない
        #expect(FormMatch.match([items[1]], [first]).isEmpty)
        #expect(FormMatch.match([item("c", "振り返り", "W", due: at(12, 15, 23, 59))], [FormReceipt(formID: "W", title: "振り返り", date: at(12, 1))]).isEmpty)
    }

    /// 「次回授業前日まで」の回は、締切の 1 日後までが次の授業日と重なる。先週の回に控えが付いていれば、今日の控えは今週の回
    @Test func overlappingWeeksUseTheRoundWithoutReceipt() {
        let items = [item("a", "振り返り", "W", opens: at(12, 8), due: at(12, 14, 23, 59)), item("b", "振り返り", "W", opens: at(12, 15), due: at(12, 21, 23, 59))]
        let first = FormReceipt(formID: "W", title: "振り返り", date: at(12, 8, 11, 30)), second = FormReceipt(formID: "W", title: "振り返り", date: at(12, 15, 11, 45))
        #expect(FormMatch.match(items, [first, second]) == ["a": first, "b": second])
        // 先週の回が未確認なら、どちらの分か決められない
        #expect(FormMatch.match(items, [second]).isEmpty)
    }

    /// 年の無い締切：1 月に見た「12月28日」は先月のこと
    @Test func decemberDueSeenInJanuaryIsLastMonth() throws {
        let json = String(data: try JSONSerialization.data(withJSONObject: ["forms": [form(1, "課題（締切：12月28日）", section: "第12回 12月23日")]]), encoding: .utf8)!
        let now = Self.cal.date(from: DateComponents(year: 2027, month: 1, day: 5, hour: 12))!
        let r = MoodleParser.parseCourseForms(json, config: DefaultConfig.university, courses: [], known: [], now: now, windowDays: 30, calendar: Self.cal)
        #expect(r.deadlines.first?.due == at(12, 28, 23, 59))
    }

    @Test func acceptsUntilOneDayAfterTheDue() {
        let i = [item("a", "課題", "X", opens: at(12, 2), due: at(12, 8, 23, 59))]
        #expect(!FormMatch.match(i, [FormReceipt(formID: "X", title: "課題", date: at(12, 9, 20))]).isEmpty)
        #expect(FormMatch.match(i, [FormReceipt(formID: "X", title: "課題", date: at(12, 10, 20))]).isEmpty)
    }

    @Test func sameTitleWithAnotherFormDoesNotMatch() {
        let i = [item("a", "第11回課題", "X", opens: at(12, 9), due: at(12, 15, 23, 59))]
        #expect(FormMatch.match(i, [FormReceipt(formID: "Y", title: "第11回課題", date: at(12, 9, 20))]).isEmpty)
    }

    @Test func undatedNeedsASinglePair() {
        let r = FormReceipt(formID: "X", title: "アンケート", date: at(11, 20))
        #expect(FormMatch.match([item("a", "アンケート", "X")], [r]) == ["a": r])
        #expect(FormMatch.match([item("a", "アンケート", "X"), item("b", "アンケート", "X")], [r]).isEmpty)
        #expect(FormMatch.match([item("a", "アンケート", "X")], [r, FormReceipt(formID: "X", title: "アンケート", date: at(11, 27))]).isEmpty)
    }

    @Test func titleIsUsedOnlyWhenTheFormIsUnknownAndTheRoundAgrees() {
        let r = FormReceipt(formID: "X", title: "第１１回課題", date: at(12, 10))
        func m(_ title: String) -> Bool { !FormMatch.match([item("a", title, nil, opens: at(12, 9), due: at(12, 15, 23, 59))], [r]).isEmpty }
        #expect(m("第11回課題（締切：12月15日）"))
        #expect(!m("第10回課題"))
        #expect(!m("課題"))
    }

    @Test func oneReceiptIsNotUsedForTwoItems() {
        let items = [item("a", "課題", "X", opens: at(12, 9), due: at(12, 15)), item("b", "課題", "X", opens: at(12, 9), due: at(12, 15))]
        #expect(FormMatch.match(items, [FormReceipt(formID: "X", title: "課題", date: at(12, 10))]).isEmpty)
    }

    // MARK: 控えの取り出し・記録

    @Test func keepsNoAnswersFromTheMail() throws {
        let html = "<p>秘密の回答</p><a href=\"https://docs.google.com/forms/d/e/ABC_-1/viewform?vc=3D0\">x</a>"
        let b64 = Data(html.utf8).base64EncodedString(options: .lineLength76Characters)
        let base = "Content-Type: text/html\nContent-Transfer-Encoding: base64\n\n\(b64)\n\n--x--"
        let qp = "Content-Transfer-Encoding: quoted-printable\n\n秘密の回答 <a href=3D\"https://docs.google.com/forms/d/e/ABC=\n_-1/viewform?vc=3D0\">"
        let s = { (t: String, ago: Int, src: String) in t + AppleMailReceipts.FS + String(ago) + AppleMailReceipts.FS + src + AppleMailReceipts.RS }
        let now = at(12, 15, 12)
        let r = AppleMailReceipts.parse(s("フォームにご記入いただきありがとうございます: 第11回課題", 3600, base) + s("Thanks for filling out: Quiz", 60, qp)
                                        + s("形の違うもの: 題", 5, "本文だけ"), now: now)
        #expect(r == [FormReceipt(formID: "ABC_-1", title: "第11回課題", date: now.addingTimeInterval(-3600)),
                      FormReceipt(formID: "ABC_-1", title: "Quiz", date: now.addingTimeInterval(-60)),
                      FormReceipt(formID: nil, title: "題", date: now.addingTimeInterval(-5))])
        #expect(!String(data: try JSONEncoder().encode(r), encoding: .utf8)!.contains("秘密"))
    }

    @Test func recordBelongsToOneRound() {
        let rec = ReceiptRecord(itemID: "f-1", title: "第10回課題", course: nil, due: at(12, 8), receipt: .init(formID: "X", title: "第10回課題", date: at(12, 5)))
        #expect(ReceiptRecords.find([rec], id: "f-1", title: "第10回課題", due: at(12, 8)) == rec)
        #expect(ReceiptRecords.find([rec], id: "f-1", title: "第11回課題", due: at(12, 15)) == nil)
        #expect(ReceiptRecords.find([rec], id: "f-1", title: "第10回課題", due: at(12, 15)) == nil)
    }

    /// 設定を読み戻しても残る（読み戻す一覧に入れ忘れると、次の起動でオフに戻る）
    @Test func settingSurvivesReload() throws {
        var p = AppPreferences(); p.appleMailReceipts = true
        #expect(try JSONDecoder().decode(AppPreferences.self, from: JSONEncoder().encode(p)).appleMailReceipts)
        #expect(try JSONDecoder().decode(AppPreferences.self, from: Data("{}".utf8)).appleMailReceipts == false)
    }

    /// 本物の「メール」で確かめるとき：CAMPUSHUB_LIVE_MAIL=1 swift test --filter liveMail（数だけを出す）
    @Test(.enabled(if: ProcessInfo.processInfo.environment["CAMPUSHUB_LIVE_MAIL"] == "1")) func liveMail() async throws {
        let r = try await AppleMailReceipts.fetch()
        print("控え \(r.count)通・フォームが分かるもの \(r.count { $0.formID != nil })通・フォームの種類 \(Set(r.compactMap(\.formID)).count)")
        #expect(!r.isEmpty && r.allSatisfy { $0.formID != nil && !$0.title.isEmpty })
    }
}
