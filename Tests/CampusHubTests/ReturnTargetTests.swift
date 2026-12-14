import Foundation
import Testing
@testable import CampusHub

/// Windows 版 return-target.test.js と同じ例
@Suite struct ReturnTargetTests {
    let p = "https://portal.shonan-it.ac.jp/campusweb/"
    let m = "https://moodle2026.shonan-it.ac.jp"
    var grades: URL { URL(string: p + "campussquare.do?_flowId=SIW0001200-flow")! }
    func u(_ s: String) -> URL { URL(string: s)! }
    func at(_ s: Double) -> Date { Date(timeIntervalSince1970: s) }

    @Test func reopensAfterLogin() {
        var t = ReturnTarget(url: grades, at: at(0))
        #expect(t.step(page: grades, title: "認証エラー", isLogin: false, now: at(1)) == nil)
        #expect(t.step(page: u(p + "portal.do"), title: "CAMPUSSQUARE", isLogin: true, now: at(2)) == nil)
        #expect(t.step(page: u(p + "portal.do?page=main"), title: "CAMPUSSQUARE", isLogin: false, now: at(4)) == grades)
        #expect(t.step(page: u(p + "portal.do?page=main"), title: "CAMPUSSQUARE", isLogin: false, now: at(5)) == nil)
    }

    @Test func doesNothingWhenAlreadyOpened() {
        var t = ReturnTarget(url: grades, at: at(0))
        #expect(t.step(page: grades, title: "履修成績照会", isLogin: false, now: at(1)) == nil)
        #expect(t.step(page: u(p + "portal.do"), title: "", isLogin: true, now: at(2)) == nil)
        #expect(t.step(page: u(p + "portal.do"), title: "", isLogin: false, now: at(3)) == nil)
    }

    @Test func arrivedEvenIfURLIsRewritten() {
        let t = ReturnTarget(url: grades, at: at(0))
        #expect(t.isAt(u(p + "campussquare.do?_flowExecutionKey=_cA_kB")))
        #expect(!t.isAt(u(p + "campussquare.do?_flowId=RSW0001000-flow")))
    }

    @Test func portalTopIsNotReopened() {
        var t = ReturnTarget(url: u(p + "portal.do?page=main"), at: at(0))
        _ = t.step(page: u(p + "portal.do"), title: "", isLogin: true, now: at(1))
        #expect(t.step(page: u(p + "portal.do"), title: "", isLogin: false, now: at(2)) == nil)
    }

    @Test func moodle() {
        let course = u(m + "/course/view.php?id=5")
        var a = ReturnTarget(url: course, at: at(0))
        _ = a.step(page: u(m + "/login/index.php"), title: "", isLogin: true, now: at(1))
        #expect(a.step(page: course, title: "", isLogin: false, now: at(2)) == nil)
        var b = ReturnTarget(url: course, at: at(0))
        _ = b.step(page: u(m + "/login/index.php"), title: "", isLogin: true, now: at(1))
        #expect(b.step(page: u(m + "/my/"), title: "", isLogin: false, now: at(2)) == course)
    }

    @Test func otherSiteOrLate() {
        var t = ReturnTarget(url: u(m + "/mod/url/view.php?id=1"), at: at(0))
        _ = t.step(page: u(m + "/login/index.php"), title: "", isLogin: true, now: at(1))
        #expect(t.step(page: u("https://docs.google.com/presentation/d/x"), title: "", isLogin: false, now: at(2)) == nil)
        var late = ReturnTarget(url: grades, at: at(0))
        _ = late.step(page: u(p + "portal.do"), title: "", isLogin: true, now: at(1))
        #expect(late.step(page: u(p + "portal.do"), title: "", isLogin: false, now: at(400)) == nil)
    }

    @Test func moodleStartsAtMyCourses() {
        #expect(DefaultConfig.university.startURL(for: .moodle)?.absoluteString == m + "/my/courses.php")
    }

    @Test func gradesOpensGrades() {
        #expect(DefaultConfig.university.campusSquare.grades == grades.absoluteString)
        let d = DefaultConfig.university.campusSquare
        #expect(d.syllabus == "https://syllabus.shonan-it.ac.jp/")
        var old = d
        old.grades = DefaultConfig.oldGradesURL
        old.syllabus = DefaultConfig.oldSyllabusURL
        #expect(DefaultConfig.fixOldURLs(old) == d)
        var own = d
        own.grades = p + "x"
        own.syllabus = p + "y"
        #expect(DefaultConfig.fixOldURLs(own) == own)
    }
}
