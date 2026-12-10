import Foundation
import Testing
@testable import CampusHub

/// 出席キーワード登録の決まり（Windows 版 test/attendance.test.js と同じ例）
struct AttendanceTests {
    let tt = Timetable(days: ["木"], periods: [
        .init(label: "1限", byDay: ["木": ""]),
        .init(label: "3限", byDay: ["木": "英語総合発展\nB30G02C1"]),
        .init(label: "4限 14:40～16:10", byDay: ["木": "文章作成法"]),
        .init(label: "5限", byDay: ["木": "休講 教育方法"]),
    ])
    let pt = ["1": "09:00-10:30", "3": "13:00-14:30", "5": "16:20-17:50"]

    /// 2026-12-10（木）の時刻
    func at(_ h: Int, _ m: Int) -> Date {
        Calendar.current.date(from: DateComponents(year: 2026, month: 12, day: 10, hour: h, minute: m))!
    }

    @Test func classNow() {
        #expect(AttendanceRules.classNow(tt, periodTimes: pt, now: at(12, 49)) == nil)
        let r = AttendanceRules.classNow(tt, periodTimes: pt, now: at(12, 50))
        #expect(r?.period == "3" && r?.start == 780 && r?.end == 870 && r?.text == "英語総合発展\nB30G02C1")
        #expect(AttendanceRules.classNow(tt, periodTimes: pt, now: at(14, 30))?.period == "3")
        #expect(AttendanceRules.classNow(tt, periodTimes: pt, now: at(14, 35))?.period == "4")
        #expect(AttendanceRules.classNow(tt, periodTimes: pt, now: at(16, 30)) == nil) // 5限は休講
        #expect(AttendanceRules.classNow(tt, periodTimes: pt, now: at(9, 30)) == nil) // 1限は空き
        #expect(AttendanceRules.classNow(nil, periodTimes: pt, now: at(13, 0)) == nil)
    }

    @Test func rows() {
        func row(_ status: String, when: String = "", args: [String]? = nil) -> AttendanceRow {
            AttendanceRow(status: status, when: when, name: "", teacher: "", code: "", args: args)
        }
        #expect(AttendanceRules.isDone(row("申告済")))
        #expect(!AttendanceRules.isDone(row("未申告")))
        #expect(!AttendanceRules.isDone(row("")))
        #expect(AttendanceRules.period(of: row("", when: "12/10(木)・3時限")) == "3")
        #expect(AttendanceRules.period(of: row("", when: "12/10(木)・１０時限")) == "10")
        #expect(AttendanceRules.summary([row("申告済"), row("", args: ["2026", "a", "b", "20261210", "4"])]) == "2件（申告済 1件・未申告 1件・選べる 1件）")
    }

    @Test func upperCredentials() {
        #expect(AttendanceRules.upper(Credentials(username: " 26b2008 ", password: "x")) == Credentials(username: "26B2008", password: "x"))
        #expect(AttendanceRules.upper(nil) == nil)
        #expect(AttendanceRules.upper(Credentials(username: "", password: "x")) == nil)
    }

    /// 授業一覧の JSON（実際のサイトで読んだ形。申告済みの行は args が null）
    @Test func decodeList() throws {
        let json = #"{"list":true,"rows":[{"status":"申告済","when":"12/10(木)・3時限","name":"英語総合発展【森万】 木３－３","teacher":"森 万里子","code":"B30G02C1","args":null},{"status":"","when":"12/10(木)・4時限","name":"文章作成法","teacher":"","code":"B30D05L1","args":["2026","B30","B30D05L1","20261210","4"]}]}"#
        struct R: Decodable { var list: Bool; var rows: [AttendanceRow] }
        let r = try JSONDecoder().decode(R.self, from: Data(json.utf8))
        #expect(r.rows.count == 2 && r.rows[0].args == nil && r.rows[1].args?.count == 5)
    }
}
