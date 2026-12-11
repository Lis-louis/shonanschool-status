import Foundation
import Testing
@testable import CampusHub

/// AI を使う人向けの機能（メールの整理・フォームの控えメール・今日のタスク）。
/// Windows 版 windows/test/smart.test.js と同じ例で試す
@Suite struct MailAITests {
    private func at(_ y: Int, _ mo: Int, _ d: Int, _ h: Int = 0, _ mi: Int = 0) -> Date {
        Calendar.current.date(from: DateComponents(year: y, month: mo, day: d, hour: h, minute: mi))!
    }

    private func mail(_ id: String, subject: String, from: String = "教務課", address: String = "k@x.jp", date: Date, school: Bool = true) -> MailMessage {
        MailMessage(id: id, threadId: id, subject: subject, from: from, fromAddress: address, date: date, snippet: "", unread: false, isFromSchool: school)
    }

    @Test func parseJSONFindsTheFirstJSON() {
        #expect((MailAI.parseJSON("```json\n[{\"n\":1}]\n```") as? [[String: Int]]) == [["n": 1]])
        let o = MailAI.parseJSON("はい。\n{\"summary\":\"a\",\"tips\":[]}\nどうぞ") as? [String: Any]
        #expect(o?["summary"] as? String == "a")
        #expect(MailAI.parseJSON("わかりません") == nil)
    }

    @Test func mailMessagesClipTheBody() {
        let m = MailAI.mailMessages([(mail("a", subject: "件名A", date: at(2026, 12, 3, 9)), String(repeating: "あ", count: 3000))])
        #expect(m[0]["content"] as? String == MailAI.mailSystem)
        let user = m[1]["content"] as? String ?? ""
        #expect(user.contains("メール 1"))
        #expect(user.contains("件名：件名A"))
        #expect(user.count < MailAI.bodyChars + 200)
    }

    @Test func mailAnswerKeepsOnlyKnownCategoriesAndVerifiedDates() throws {
        let mails: [(mail: MailMessage, body: String)] = [
            (mail("a", subject: "奨学金", date: at(2026, 12, 3)), "継続願の提出期限は12月15日17時までです。"),
            (mail("b", subject: "休講", date: at(2026, 12, 1)), "12月2日3限は休講です。"),
            (mail("c", subject: "セール", date: at(2026, 12, 1)), "20%オフ"),
        ]
        let text = """
        [{"n":1,"category":"action","summary":"奨学金の継続","todo":"継続願を出す","due":"12/15","overdue":false},
         {"n":2,"category":"classChange","summary":"休講","todo":"","due":"12/20","overdue":false},
         {"n":3,"category":"spam","summary":"x"},
         {"n":9,"category":"info"}]
        """
        let r = MailAI.parseMailAnswer(text, mails: mails)
        #expect(r.count == 2)
        #expect(r[0].id == "a")
        #expect(r[0].ai.category == .action)
        #expect(r[0].ai.todo == "継続願を出す")
        #expect(r[0].ai.due == at(2026, 12, 15, 17, 0))
        #expect(r[1].ai.due == nil)
    }

    @Test func verifiedDueAcceptsBothFormsAcrossTheYear() {
        let sent = at(2026, 12, 20)
        #expect(MailAI.verifiedDue("1/10", subject: "", body: "1/10(金)までに提出", sent: sent) == at(2027, 1, 10, 23, 59))
        #expect(MailAI.verifiedDue("1月10日", subject: "", body: "1/10(金)までに提出", sent: sent) == at(2027, 1, 10, 23, 59))
        #expect(MailAI.verifiedDue("", subject: "", body: "1/10(金)までに提出", sent: sent) == nil)
        #expect(MailAI.verifiedDue("1/11", subject: "", body: "1/10(金)までに提出", sent: sent) == nil)
    }

    @Test func onlySchoolAndMoodleMailsGoToAI() {
        #expect(mail("a", subject: "", date: .now).needsAI)
        #expect(mail("b", subject: "", from: "Moodle", address: "noreply@x.jp", date: .now, school: false).needsAI)
        #expect(!mail("c", subject: "", from: "Shop", address: "a@shop.example", date: .now, school: false).needsAI)
    }

    @Test func receiptByNameNeedsTheDateNearTheDue() {
        let receipts = [(text: "「第7回 提出課題」の回答のコピー", date: at(2026, 12, 1))]
        #expect(MailAI.hasReceipt(title: "第7回 提出課題（締切：12月2日）", due: at(2026, 12, 2, 23, 59), in: receipts))
        #expect(!MailAI.hasReceipt(title: "第7回 提出課題", due: at(2027, 2, 1), in: receipts))
        #expect(!MailAI.hasReceipt(title: "第8回 提出課題", due: nil, in: receipts))
    }

    @Test func receiptByAIKeepsValidPairsOnly() {
        let forms: [(title: String, course: String?, due: Date?)] = [("第7回課題", nil, at(2026, 12, 2)), ("アンケート", nil, nil), ("第1回", nil, at(2026, 4, 10))]
        let receipts = [(text: "第7回 提出フォーム", date: at(2026, 12, 1)), (text: "授業アンケート", date: at(2026, 11, 1))]
        let m = MailAI.receiptMessages(forms: forms, receipts: receipts)
        let user = m[1]["content"] as? String ?? ""
        #expect(user.contains("1. 第7回課題"))
        #expect(user.contains("控えメール：\n1. 第7回 提出フォーム"))
        let hit = MailAI.parseReceiptAnswer(#"[{"form":1,"receipt":1},{"form":2,"receipt":2},{"form":3,"receipt":1},{"form":7,"receipt":1}]"#,
                                            forms: forms, receipts: receipts)
        #expect(hit == [0, 1])
    }

    @Test func todayPlanOrder() {
        let now = at(2026, 12, 10, 9)
        let items = [
            TodoItem(id: "later", title: "b", due: at(2026, 12, 16), reason: "Moodleで未提出・未完了"),
            TodoItem(id: "nodue", title: "f", due: nil, reason: "外部フォームです"),
            TodoItem(id: "can", title: "c", due: at(2026, 12, 15), reason: "まだ提出していません（ページで確認）"),
            TodoItem(id: "soon", title: "s", due: at(2026, 12, 12), reason: "x"),
            TodoItem(id: "today", title: "t", due: at(2026, 12, 10, 23, 59), reason: "x"),
            TodoItem(id: "over", title: "o", due: at(2026, 12, 9), reason: "x", overdueHint: true),
        ]
        let p = TodayPlan.pick(items, now: now)
        #expect(p.map(\.id) == ["over", "today", "soon", "can", "later"])
        #expect(p.count == TodayPlan.max)
        #expect(p[0].tier == 0)
    }

    @Test func todaySlots() {
        let now = at(2026, 12, 10, 9, 0) // 木曜
        let tt = Timetable(days: ["木"], periods: [
            .init(label: "1限", byDay: ["木": "数学"]),
            .init(label: "2限", byDay: ["木": ""]),
            .init(label: "3限\n13:00〜14:30", byDay: ["木": "英語"]),
            .init(label: "4限", byDay: ["木": "物理 休講"]),
        ])
        let pt = ["1": "09:00-10:30", "2": "10:40-12:10", "3": "13:00-14:30", "4": "14:40-16:10"]
        let cal = Calendar.current
        let s = TodayPlan.slots(tt, periodTimes: pt, now: now)
        #expect(s.map { [cal.component(.hour, from: $0.start), cal.component(.minute, from: $0.start), cal.component(.hour, from: $0.end)] } == [[10, 30, 13], [14, 30, 21]])
    }

    @Test func todayTipsDropDatesAndBadNumbers() {
        let items = [TodoItem(id: "a", title: "A", due: nil, reason: "r"), TodoItem(id: "b", title: "B", due: nil, reason: "r")]
        let m = MailAI.todayMessages(items, slots: [], now: at(2026, 12, 10, 9))
        let user = m[1]["content"] as? String ?? ""
        #expect(user.contains("1. A／締切の記載なし／r"))
        #expect(user.contains("今日の空き時間：なし"))
        let r = MailAI.parseTodayAnswer(#"{"summary":"まず A から。","tips":[{"n":1,"text":"次の空き時間に"},{"n":2,"text":"12月11日までに"},{"n":5,"text":"x"}]}"#, items: items)
        #expect(r?.summary == "まず A から。")
        #expect(r?.tips == ["a": "次の空き時間に"])
        #expect(MailAI.parseTodayAnswer("[]", items: items) == nil)
    }

    @Test func gmailBodyPrefersPlainTextAndDropsQuotes() {
        #expect(GmailClient.clipBody("本文\n> 引用\n\n\n\nおわり", max: 100) == "本文\n\nおわり")
        #expect(GmailClient.clipBody(String(repeating: "あ", count: 50), max: 10).count == 10)
    }

    // MARK: - 提出の確認（Windows 版と同じ例）

    @Test func submitAnswerNeedsEvidenceOnThePage() {
        let pages = [
            MailAI.SubmitPage(title: "第7回課題", course: "情報", text: "提出ステータス 評定のために提出済み 評定ステータス 評定なし 残り時間 課題は期限内に提出されました"),
            MailAI.SubmitPage(title: "第8回課題", course: "情報", text: "提出ステータス 下書き (未提出) 提出を編集する"),
            MailAI.SubmitPage(title: "小テスト3", course: "数学", text: "開始済み: 2026年12月1日 終了済み: 2026年12月8日 この小テストは終了しました"),
            MailAI.SubmitPage(title: "アンケート提出済み確認", course: "英語", text: "アンケート提出済み確認 アンケートに回答する"),
        ]
        let ans = #"[{"n":1,"status":"submitted","evidence":"評定のために提出済み"},{"n":2,"status":"submitted","evidence":"下書き (未提出)"},{"n":3,"status":"submitted","evidence":"終了済み: 2026年12月8日"},{"n":4,"status":"submitted","evidence":"アンケート提出済み確認"}]"#
        #expect(MailAI.parseSubmitAnswer(ans, pages: pages) == ["評定のために提出済み", nil, nil, nil])
        let made = #"[{"n":1,"status":"submitted","evidence":"提出が完了しました"},{"n":9,"status":"submitted","evidence":"x"}]"#
        #expect(MailAI.parseSubmitAnswer(made, pages: pages) == [nil, nil, nil, nil])
        #expect(MailAI.parseSubmitAnswer("わかりません", pages: pages) == [nil, nil, nil, nil])
        // ページごとに別の配列で書いた答え（実機の E2B）も読む
        let split = "[{\"n\": 2, \"status\": \"unknown\"}]\n[{\"n\": 1, \"status\": \"submitted\", \"evidence\": \"評定のために提出済み\"}]"
        #expect(MailAI.parseSubmitAnswer(split, pages: pages) == ["評定のために提出済み", nil, nil, nil])
        #expect(MailAI.verifiedEvidence("「評定のために 提出済み」", page: pages[0]) == "評定のために提出済み")
    }

    @Test func submitMessagesNumberThePages() {
        let m = MailAI.submitMessages([MailAI.SubmitPage(title: "第7回課題", course: "情報", text: String(repeating: "あ", count: 3000))])
        #expect(m[0]["content"] as? String == MailAI.submitSystem)
        let u = m[1]["content"] as? String ?? ""
        #expect(u.hasPrefix("[1] 題：第7回課題（授業：情報）\nページ："))
        #expect(u.count < MailAI.pageChars + 60)
    }

    @Test func submittedByAIIsDoneAndDraftIsNot() {
        #expect(SubmissionStatus.submittedAI.isDone)
        #expect(!SubmissionStatus.draft.isDone)
        #expect(SubmissionStatus.submittedAI.label == "提出済み（AI が確認）")
        #expect(SubmissionStatus(rawValue: "draft") == .draft)
    }

    @Test func todayPriorities() {
        #expect(TodayPlan.priorities.map(\.label) == ["最優先", "最優先", "高", "中", "中", "低"])
        #expect(TodayPlan.priority(9).label == "低")
        #expect(TodayPlan.priority(nil).label == "低")
        #expect(TodayPlan.priority(2).why == "3 日以内が締切")
    }
}
