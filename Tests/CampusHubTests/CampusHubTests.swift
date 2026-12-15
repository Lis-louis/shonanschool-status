import Foundation
import Testing
@testable import CampusHub

@Suite struct SafeURLTests {
    @Test func acceptsOnlyHTTPS() {
        #expect(SafeURL.https("https://moodle2026.shonan-it.ac.jp") != nil)
        #expect(SafeURL.https("http://moodle2026.shonan-it.ac.jp") == nil)
        #expect(SafeURL.https("javascript:alert(1)") == nil)
        #expect(SafeURL.https("https://user:pass@host.example") == nil)
    }

    @Test func trustedDomainMatchesOnlySubdomains() {
        let d = "shonan-it.ac.jp"
        #expect(SafeURL.isTrusted(URL(string: "https://moodle2026.shonan-it.ac.jp/my/"), domain: d))
        #expect(SafeURL.isTrusted(URL(string: "https://shonan-it.ac.jp/"), domain: d))
        #expect(!SafeURL.isTrusted(URL(string: "https://evilshonan-it.ac.jp/"), domain: d))
        #expect(!SafeURL.isTrusted(URL(string: "https://shonan-it.ac.jp.evil.example/"), domain: d))
        #expect(!SafeURL.isTrusted(URL(string: "http://moodle2026.shonan-it.ac.jp/"), domain: d))
    }

    /// Windows 版 core.test.js の「アプリ内ブラウザで開くもの」と同じ例
    @Test func opensGoogleSlidesInApp() {
        let d = "shonan-it.ac.jp"
        let u = { (s: String) in URL(string: s) }
        let slide = "https://docs.google.com/presentation/d/1YCb3eVRDP5vpmqgtqLLldhQRP3m4VBpqAtjgAWiq8Pk/edit?usp=sharing"
        #expect(SafeURL.opensInApp(u("https://moodle2026.shonan-it.ac.jp/mod/url/view.php?id=1"), domain: d))
        #expect(SafeURL.opensInApp(u(slide), domain: d))
        #expect(SafeURL.opensInApp(u("https://drive.google.com/file/d/x/view"), domain: d))
        #expect(SafeURL.opensInApp(u("https://accounts.google.com/ServiceLogin?continue=x"), domain: d))
        #expect(SafeURL.opensInApp(u("https://lh3.googleusercontent.com/a.png"), domain: d))
        #expect(!SafeURL.opensInApp(u("https://docs.google.com/forms/d/e/x/viewform"), domain: d))
        #expect(!SafeURL.opensInApp(u("https://forms.gle/abc"), domain: d))
        #expect(!SafeURL.opensInApp(u("http://docs.google.com/presentation/d/x"), domain: d))
        #expect(!SafeURL.opensInApp(u("https://docs.google.com.evil.example/"), domain: d))
        #expect(!SafeURL.opensInApp(u("https://www.youtube.com/watch?v=x"), domain: d))
        #expect(!SafeURL.opensInApp(u("mailto:a@b"), domain: d))
        #expect(SafeURL.opensInApp(u("https://idp.example.org/saml"), domain: d, from: u("https://accounts.google.com/v3/signin")))
        #expect(!SafeURL.opensInApp(u("https://idp.example.org/saml"), domain: d, from: u(slide)))
    }

    @Test func stableCampusURLDropsSessionKeys() {
        let u = URL(string: "https://portal.shonan-it.ac.jp/campusweb/campussquare.do?_flowExecutionKey=_c1_k2&_flowId=RSW0001000-flow&x=1#top")!
        #expect(SafeURL.stableCampusURL(u) == "https://portal.shonan-it.ac.jp/campusweb/campussquare.do?_flowId=RSW0001000-flow")
        let v = URL(string: "https://portal.shonan-it.ac.jp/campusweb/portal.do?page=main&_flowExecutionKey=abc")!
        #expect(SafeURL.stableCampusURL(v) == "https://portal.shonan-it.ac.jp/campusweb/portal.do?page=main")
    }

    @Test func defaultConfigPointsToLoginHosts() {
        let c = DefaultConfig.university
        #expect(c.loginHost(for: .moodle) == "moodle2026.shonan-it.ac.jp")
        #expect(c.loginHost(for: .campus) == "portal.shonan-it.ac.jp")
        #expect(c.moodleLoginURL?.absoluteString == "https://moodle2026.shonan-it.ac.jp/login/index.php")
    }
}

@Suite struct MoodleParserTests {
    @Test func parsesAjaxBundle() throws {
        let json = """
        {"courses":{"data":{"courses":[{"id":5,"fullname":"情報&amp;数理","shortname":"IM","coursecategory":"工学部","progress":40,"viewurl":"https://moodle2026.shonan-it.ac.jp/course/view.php?id=5"}],"nextoffset":1}},
         "events":{"data":{"events":[{"id":9,"name":"レポート1 の提出期限","timesort":1796050740,"url":"https://evil.example/x","course":{"fullname":"情報&amp;数理"}}]}},
         "notices":{"error":"accessexception"}}
        """
        let snap = try MoodleParser.parse(json, config: DefaultConfig.university)
        #expect(snap.courses.first?.fullName == "情報&数理")
        #expect(snap.courses.first?.progress == 40)
        #expect(snap.deadlines.first?.due == Date(timeIntervalSince1970: 1796050740))
        #expect(snap.deadlines.first?.url == nil) // 大学外のURLはリンクにしない
        #expect(snap.notices.isEmpty)
        #expect(snap.warnings.count == 1)
    }

    @Test func notLoggedInIsReported() {
        #expect(throws: MoodleParser.ParseError.self) { try MoodleParser.parse(#"{"fatal":"nosesskey"}"#, config: DefaultConfig.university) }
    }
}

@Suite struct TimetableTests {
    @Test func classesForDaySkipEmptySlots() {
        let tt = Timetable(days: ["月", "火"], periods: [
            .init(label: "1限", byDay: ["月": "講義A\n1号館", "火": ""]),
            .init(label: "2限", byDay: ["月": "-", "火": "演習B"]),
        ])
        #expect(tt.classes(on: "月").map(\.period) == ["1限"])
        #expect(tt.classes(on: "火").map(\.text) == ["演習B"])
        #expect(tt.classes(on: "水").isEmpty)
    }

    @Test func dayChar() {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "Asia/Tokyo")!
        let monday = DateComponents(calendar: cal, year: 2026, month: 11, day: 23, hour: 12).date!
        #expect(Timetable.dayChar(for: monday, calendar: cal) == "月")
    }
}

@Suite struct MiscTests {
    @Test func urgency() {
        let now = Date(timeIntervalSince1970: 0)
        func d(_ h: Double) -> Deadline { Deadline(id: "x", title: "t", course: nil, due: now.addingTimeInterval(h * 3600), url: nil) }
        #expect(d(-1).urgency(now: now) == .overdue)
        #expect(d(5).urgency(now: now) == .urgent)
        #expect(d(48).urgency(now: now) == .soon)
        #expect(d(100).urgency(now: now) == .normal)
    }

    @Test func importance() {
        #expect(Importance.isImportant("【休講】情報数理"))
        #expect(!Importance.isImportant("図書館のお知らせ"))
    }

    @Test func plainText() {
        #expect("<b>A&amp;B</b>&nbsp;".plainText == "A&B")
    }
}

@Suite struct DateExtractorTests {
    var ref: Date {
        var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "Asia/Tokyo")!
        return DateComponents(calendar: c, year: 2026, month: 11, day: 23, hour: 10).date!
    }

    @Test func yearRollsOverForJanuary() {
        let d = DateExtractor.findDeadline(in: "1月10日までに提出", reference: ref)!
        #expect(Calendar.current.component(.year, from: d) == 2027)
    }

    @Test func noDeadlineWithoutMarker() {
        #expect(DateExtractor.findDeadline(in: "12月5日に説明会を開催します", reference: ref) == nil)
    }
}

@Suite struct MoodleCalendarTests {
    @Test func upcomingFillsInWhenActionEventsFail() throws {
        let json = """
        {"events":{"error":"servicenotavailable"},
         "upcoming":{"data":{"events":[
           {"id":3,"name":"課題2 期限","timestart":1796050740,"timesort":1796050740,"eventtype":"due","modulename":"assign","course":{"fullname":"情報数理"}},
           {"id":4,"name":"オフィスアワー","timestart":1796000000,"timeduration":3600,"eventtype":"course"}]}}}
        """
        let s = try MoodleParser.parse(json, config: DefaultConfig.university)
        #expect(s.deadlines.count == 1)
        #expect(s.deadlines[0].needsAction == false)
        #expect(s.upcoming.count == 2)
        #expect(s.upcoming.first { $0.id == "c-4" }?.kind == .moodleEvent)
        #expect(s.upcoming.first { $0.id == "c-4" }?.end != nil)
    }

    @Test func monthViewIsFlattenedAndDeduped() throws {
        let json = """
        {"month":{"data":{"weeks":[{"days":[{"events":[{"id":1,"name":"A","timestart":1796000000,"eventtype":"due"}]},{"events":[]}]},
                                    {"days":[{"events":[{"id":1,"name":"A","timestart":1796000000,"eventtype":"due"},{"id":2,"name":"B","timestart":1796100000}]}]}]}}}
        """
        let items = try MoodleParser.parseMonth(json, config: DefaultConfig.university)
        #expect(items.map(\.id) == ["c-1", "c-2"])
        #expect(items[0].kind == .deadline)
    }

    @Test func oldPreferencesStillDecode() throws {
        let old = #"{"showTodayClasses":false,"autoLogin":false}"#.data(using: .utf8)!
        let p = try JSONDecoder().decode(AppPreferences.self, from: old)
        #expect(p.showTodayClasses == false)
        #expect(p.autoLogin == false)
        #expect(p.showTimetableInCalendar == true)
    }

    @Test func numericEntities() {
        #expect("It&#39;s &#x30A2;&amp;B".plainText == "It's ア&B")
    }
}

/// 起動の演出（鈴 AI と同じ時刻）
@Suite struct IntroTimelineTests {
    @Test func orderAndLength() {
        let t = IntroTimeline.standard
        #expect(t.stars < t.beam && t.beam < t.rings && t.rings < t.logo && t.logo < t.words && t.words < t.tagline)
        #expect(t.tagline < t.reveal && t.total <= 5.5)
    }
    /// 消え方は lisorizon-MLX と同じ（1.1 秒かけて、ロゴが大きくなりながらぼやける。飛ばしたら 0.5 秒）
    @Test func fadesLikeLisorizon() {
        let t = IntroTimeline.standard
        #expect([t.revealLength, t.skipLength, t.swell, t.haze] == [1.1, 0.5, 0.06, 8])
        #expect(t.fade(t.reveal, skippedAt: nil) == 0 && t.fade(t.total + 0.01, skippedAt: nil) == 1)
        #expect(abs(t.fade(t.reveal + t.revealLength / 2, skippedAt: nil) - 0.5) < 1e-9)
        #expect(t.fade(1, skippedAt: 1) == 0 && t.fade(1.51, skippedAt: 1) == 1)
    }
    @Test func reducedStaysStill() {
        #expect(IntroTimeline.reduced.swell == 0 && IntroTimeline.reduced.haze == 0 && IntroTimeline.reduced.total <= 1.8)
        #expect(IntroTimeline.choose(reduceMotion: true) == .reduced)
    }
    /// Windows 版の intro.js と同じ値
    @Test func sameScatterAsWindows() {
        #expect((0..<3).map { Int(Drift.unit($0, 11) * 1_000_000 + 0.5) } == [566139, 960594, 950318])
    }
    @Test @MainActor func homeGlintsStayInRange() {
        for i in 0..<22 {
            for t in stride(from: 0.0, to: 20, by: 0.25) { #expect((0...1).contains(HomeSky.glint(i, time: t))) }
        }
        #expect(HomeSky.glint(0, time: 1, still: true) == HomeSky.glint(0, time: 5, still: true))
    }
    @Test @MainActor func introIsOnByDefaultAndLogoExists() throws {
        #expect(try JSONDecoder().decode(AppPreferences.self, from: Data("{}".utf8)).showIntro)
        #expect(Artwork.image("lisorizon_logo", ext: "png") != nil)
    }
}

@Suite struct MailConfigTests {
    /// メール連携があった版（0.3.x）の設定も読める（知らない項目は無視し、知っている項目は残す。0.10.0 でメールを戻した）
    @Test func oldConfigWithMailLoads() throws {
        var dict = try JSONSerialization.jsonObject(with: JSONEncoder().encode(DefaultConfig.university)) as! [String: Any]
        dict["mail"] = ["webURL": "https://mail.google.com/", "provider": "googleWorkspace", "googleClientID": "x"]
        let c = try JSONDecoder().decode(UniversityConfig.self, from: JSONSerialization.data(withJSONObject: dict))
        #expect(c.mail.googleClientID == "x")
        #expect(c.mail.searchQuery == MailConfig.defaultQuery)
        #expect(c.moodleBaseURL == DefaultConfig.university.moodleBaseURL)
    }

    /// メールの項目が無い版（0.4.0〜0.9.x）の設定も読める
    @Test func configWithoutMailLoads() throws {
        var dict = try JSONSerialization.jsonObject(with: JSONEncoder().encode(DefaultConfig.university)) as! [String: Any]
        dict["mail"] = nil
        let c = try JSONDecoder().decode(UniversityConfig.self, from: JSONSerialization.data(withJSONObject: dict))
        #expect(c == DefaultConfig.university)
    }
}

@Suite struct TimetableSplitTests {
    @Test func codeLineMovesAside() {
        let r = Timetable.split("B30A02K1\n共通基盤ワークショップ1B\n担当 A\n2.0単位")
        #expect(r.code == "B30A02K1")
        #expect(r.title == "共通基盤ワークショップ1B")
        #expect(r.rest == ["担当 A", "2.0単位"])
    }
    @Test func plainTitleKept() {
        let r = Timetable.split("情報数理\n1号館101")
        #expect(r.code == nil)
        #expect(r.title == "情報数理")
    }
}

@Suite struct TimetableCourseTests {
    let courses: [Course] = [
        (1404, "【情】後学期_プログラミング実習[火1]（全体）", "後学期_プログラミング実習-B31L07K101"),
        (1476, "【情】後学期_プログラミング実習[火1]（クラスA）", "【情】後学期_プログラミング実習[火1]（クラスA）"),
        (173, "【工】前学期_（教）教育原理[火5]", "前学期_（教）教育原理-70W021A101"),
        (1033, "【工】後学期_（教）教職入門[火5]", "後学期_（教）教職入門-70W012K101"),
        (910, "【工】後学期_文章作成法[木4]-自己表現の技法-", "後学期_文章作成法-70D052L101"),
        (1357, "【情】後学期_英語総合発展木３－３[木3]", "後学期_英語総合発展-B30G02C101"),
    ].map { Course(id: $0.0, fullName: $0.1, shortName: $0.2, category: nil, progress: nil,
                   url: URL(string: "https://m.example/course/view.php?id=\($0.0)")) }
    let now = ISO8601DateFormatter().date(from: "2026-11-24T01:00:00Z")!

    func find(_ text: String, _ day: String, _ period: String) -> Int? {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "Asia/Tokyo")!
        return Timetable.moodleCourse(in: courses, text: text, day: day, period: period, now: now, calendar: cal)?.id
    }

    @Test func codeMatchWins() {
        #expect(find("B31L07K1\nプログラミング実習【担当A・担当B】\n担当 A\n2.0単位", "火", "1限") == 1404)
    }
    @Test func nameMatchIgnoresTeacherTermAndWidth() {
        #expect(find("Z30W01K1\n（教）教職入門【担当C】", "火", "5限") == 1033)
        #expect(find("B30D05L1\n文章作成法【担当D】", "木", "4限") == 910)
        #expect(find("B30G02C1\n英語総合発展【担当E】 木３－３", "木", "3限") == 1357)
    }
    @Test func noMatchIsNil() {
        #expect(find("X99Z99K1\n存在しない科目【担当G】", "水", "1限") == nil)
    }
    @Test func spellingVariantsMatchButDifferentNumbersDoNot() {
        let more: [Course] = [
            (2001, "【工・情】後学期_心理を読む[水2]"),
            (2002, "【情】後学期_ＩＴ演習基礎２（メ）[木4]"),
            (2004, "【情】後学期_情報学実習Ａ[金3]"),
        ].map { Course(id: $0.0, fullName: $0.1, shortName: "x", category: nil, progress: nil,
                       url: URL(string: "https://m.example/course/view.php?id=\($0.0)")) }
        func f(_ t: String, _ d: String, _ p: String) -> Int? {
            Timetable.moodleCourse(in: more, text: t, day: d, period: p, now: now)?.id
        }
        #expect(f("B30X01K1\n心理をよむ【担当H】", "水", "2限") == 2001)
        #expect(f("B31R01K1\nＩＴ演習基礎１（メ）【担当J】", "火", "4限") == nil)
        #expect(f("B31M02K1\n情報学実習Ｂ【担当K】", "金", "3限") == nil)
    }
    @Test func searchURLWhenNotFound() {
        #expect(Timetable.searchURL(base: "https://m.example/", text: "B30X01K1\n心理をよむ【担当H】")?.absoluteString
                == "https://m.example/course/search.php?search=%E5%BF%83%E7%90%86%E3%82%92%E3%82%88%E3%82%80")
        #expect(Timetable.searchURL(base: "", text: "心理をよむ") == nil)
    }
}

@Suite struct ThisWeekTests {
    @Test func earlyAssignmentWhenClassIsCancelledBeforeDue() {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "Asia/Tokyo")!
        let iso = ISO8601DateFormatter()
        let now = iso.date(from: "2026-11-24T04:49:00Z")!
        let snap = CampusSnapshot(timetable: nil, portlets: [Portlet(title: "お知らせ", lines: ["英語総合発展 12月17日 休講"])],
                                  cancellations: ExtractedTable(title: nil, header: [], rows: [["12/2(水)", "3限", "データサイエンス入門２（メ）", "休講"]]),
                                  warnings: [])
        let list = ThisWeek.cancellations(snap, now: now, calendar: cal)
        #expect(list.count == 2)
        #expect(ThisWeek.cancelledBefore(course: "【情】後学期_データサイエンス入門２（メ）[水3]", due: iso.date(from: "2026-12-09T14:59:00Z")!,
                                         in: list, now: now, calendar: cal) != nil)
        // 休講が締切より後なら早めの課題ではない
        #expect(ThisWeek.cancelledBefore(course: "【情】後学期_英語総合発展木３－３[木3]", due: iso.date(from: "2026-12-10T14:59:00Z")!,
                                         in: list, now: now, calendar: cal) == nil)
        #expect(!ThisWeek.isLater(iso.date(from: "2026-12-01T08:00:00Z")!, now: now))  // あと7日は出す
        #expect(ThisWeek.isLater(iso.date(from: "2026-12-04T14:59:00Z")!, now: now))   // あと10日は出さない
    }
}

@Suite struct ClosedEventTests {
    @Test func closedQuestionnaireIsDroppedButLateAssignmentKept() throws {
        let past = Int(Date.now.timeIntervalSince1970) - 86400
        let json = """
        {"events":{"data":{"events":[
          {"id":1,"name":"出席アンケート（アンケート終了）","timesort":\(past),"eventtype":"close","modulename":"questionnaire","action":{"actionable":true}},
          {"id":2,"name":"レポート1 期限","timesort":\(past),"eventtype":"due","modulename":"assign","action":{"actionable":true}},
          {"id":3,"name":"アンケート開始","timesort":\(past + 200000),"eventtype":"open","modulename":"questionnaire"}]}}}
        """
        let s = try MoodleParser.parse(json, config: DefaultConfig.university)
        #expect(s.deadlines.map(\.id) == ["m-2"])
    }
}

/// コースのページで見つけた外部フォーム（Windows 版 core.test.js と同じ例）
@Suite struct CourseFormsTests {
    @Test func splitsDatedAndUndatedForms() {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "Asia/Tokyo")!
        let now = cal.date(from: DateComponents(year: 2026, month: 11, day: 25, hour: 12))!
        let base = "https://moodle2026.shonan-it.ac.jp"
        let courses = [Course(id: 5, fullName: "情報数理", shortName: "IM", url: URL(string: base + "/course/view.php?id=5"))]
        func f(_ cm: Int, _ name: String, section: String = "", text: String = "") -> [String: Any] {
            ["course": 5, "cm": String(cm), "mod": "url", "name": name, "form": "https://docs.google.com/forms/d/e/x\(cm)/viewform",
             "url": base + "/mod/url/view.php?id=\(cm)", "section": section, "current": false, "position": 1, "dates": "", "text": text, "done": false]
        }
        let forms = [
            f(1, "第8回 課題（12/1まで）"),
            f(13, "提出課題（締切：次回授業前日夜23:59まで）", section: "第９回 11月25日", text: "第９回 11月25日 の資料"),
            f(14, "#7 課題", section: "DS入門1 #7 データを読む (1)（6月2日）"),
            f(3, "出席登録", section: "第９回 11月25日"),
            f(16, "出席登録", section: "第８回 11月18日"),
        ]
        let json = String(data: try! JSONSerialization.data(withJSONObject: ["forms": forms]), encoding: .utf8)!
        let r = MoodleParser.parseCourseForms(json, config: DefaultConfig.university, courses: courses, known: [], now: now, windowDays: 30, calendar: cal)
        #expect(Set(r.deadlines.map(\.id)) == ["f-1", "f-13"])
        #expect(r.deadlines.first { $0.id == "f-13" }?.due == cal.date(from: DateComponents(year: 2026, month: 12, day: 1, hour: 23, minute: 59)))
        #expect(r.skipped == 1)
        #expect(r.forms.first { $0.id == "f-3" }?.recent == true)
        #expect(r.forms.first { $0.id == "f-16" }?.recent == false)
    }
}

@Suite struct UpdateCheckTests {
    private func release(_ tag: String, draft: Bool = false, pre: Bool = false) -> UpdateCheck.Release {
        UpdateCheck.Release(tag_name: tag, draft: draft, prerelease: pre)
    }

    @Test func comparesVersionsNumerically() {
        #expect(UpdateCheck.isNewer("0.3.10", than: "0.3.9"))
        #expect(UpdateCheck.isNewer("1.0", than: "0.9.9"))
        #expect(!UpdateCheck.isNewer("0.3.6", than: "0.3.6"))
        #expect(!UpdateCheck.isNewer("0.3.6.0", than: "0.3.6"))
        #expect(!UpdateCheck.isNewer("0.3.5", than: "0.3.6"))
        #expect(!UpdateCheck.isNewer("0.4.0-beta", than: "0.3.6"))
        #expect(!UpdateCheck.isNewer("0.4.0", than: "開発版"))
    }

    @Test func picksNewestRelease() {
        let rs = [release("v0.3.7"), release("v0.3.8"), release("v0.3.6")]
        #expect(UpdateCheck.pick(rs, current: "0.3.6") == "0.3.8")
        #expect(UpdateCheck.pick(rs, current: "0.3.8") == nil)
        #expect(UpdateCheck.pick(rs, current: "開発版") == nil)
    }

    @Test func installerPageIsTheRelease() {
        #expect(UpdateCheck.installerURL("0.6.1").absoluteString == "https://github.com/Lis-louis/shonanschool-status/releases/tag/v0.6.1")
    }

    @Test func skipsDraftsAndPrereleases() {
        #expect(UpdateCheck.pick([release("v0.4.0", draft: true)], current: "0.3.6") == nil)
        #expect(UpdateCheck.pick([release("v0.4.0", pre: true)], current: "0.3.6") == nil)
        #expect(UpdateCheck.pick([release("v0.4.0-beta")], current: "0.3.6") == nil)
    }
}

@MainActor @Suite struct MonthReloadTests {
    @Test func reloadsCurrentAndPreviouslyLoadedMonths() {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "Asia/Tokyo")!
        let now = cal.date(from: DateComponents(year: 2026, month: 12, day: 7))!
        let keys = { (ds: [Date]) in ds.map { AppStore.monthKey($0, calendar: cal) } }
        #expect(keys(AppStore.monthsToReload(loaded: [], now: now, calendar: cal)) == ["2026-12"])
        #expect(keys(AppStore.monthsToReload(loaded: ["2027-01", "2026-12", "2026-11", "x"], now: now, calendar: cal))
                == ["2026-12", "2026-11", "2027-01"])
    }
}

// MARK: - 外のアプリ向けの API（0.7.0）

@Suite struct LocalAPITests {
    @Test func privateAddressesOnly() {
        for ok in ["127.0.0.1", "::1", "192.168.0.17", "10.0.0.5", "172.16.3.4", "172.31.255.1", "169.254.1.1", "fe80::1%en0", "fd12::3", "::ffff:192.168.1.2"] {
            #expect(LocalAPI.isPrivate(ok), "\(ok) は家の中")
        }
        for ng in ["8.8.8.8", "172.32.0.1", "172.15.0.1", "100.64.0.1", "2001:db8::1", "203.0.113.5", "::ffff:8.8.8.8"] {
            #expect(!LocalAPI.isPrivate(ng), "\(ng) は外")
        }
        #expect(LocalAPI.isLoopback("127.0.0.1") && LocalAPI.isLoopback("::1") && !LocalAPI.isLoopback("192.168.0.2"))
    }

    @Test func tokensAreHashedAndMatched() {
        let t = LocalAPI.newToken()
        #expect(t.hasPrefix("chk_") && t.count > 40)
        let saved = [LocalAPI.Token(id: "1", name: "x", hash: LocalAPI.hash(t), created: .now)]
        #expect(LocalAPI.match("Bearer \(t)", tokens: saved)?.id == "1")
        #expect(LocalAPI.match("bearer \(t)", tokens: saved)?.id == "1")
        #expect(LocalAPI.match("Bearer \(t)x", tokens: saved) == nil)
        #expect(LocalAPI.match(nil, tokens: saved) == nil)
        #expect(LocalAPI.match(t, tokens: saved) == nil, "Bearer が無ければ通さない")
    }

    @Test func parsesRequests() {
        let r = LocalAPI.parse(Data("GET /v1/deadlines?include_done=1 HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer abc\r\n\r\n".utf8))
        #expect(r?.method == "GET" && r?.path == "/v1/deadlines" && r?.query["include_done"] == "1" && r?.headers["authorization"] == "Bearer abc")
        #expect(LocalAPI.parse(Data("GET / HTTP/1.1\r\nHost: x\r\n".utf8)) == nil, "頭が終わっていなければ待つ")
    }

    @Test func periodTimes() {
        let set = AppPreferences.defaultPeriodTimes
        #expect(LocalAPI.periodTimes("1限", settings: set)?.start == "09:00")
        #expect(LocalAPI.periodTimes("２時限", settings: set)?.end == "12:10")
        #expect(LocalAPI.periodTimes("3限\n13:10〜14:40", settings: set)?.start == "13:10", "見出しに時刻があればそれを使う")
        #expect(LocalAPI.periodTimes("昼休み", settings: set) == nil)
    }

    @Test func timetablePayload() {
        let t = Timetable(days: ["月", "火"], periods: [.init(label: "1限", byDay: ["月": "B31N04K1\n微分積分学\n3号館301", "火": "-"])])
        let p = LocalAPI.timetable(t, periodSettings: AppPreferences.defaultPeriodTimes)
        let classes = p["classes"] as? [[String: Any]] ?? []
        #expect(classes.count == 1)
        #expect(classes.first?["title"] as? String == "微分積分学")
        #expect(classes.first?["code"] as? String == "B31N04K1")
        #expect(classes.first?["weekday"] as? Int == 1)
        #expect(classes.first?["start"] as? String == "09:00")
        #expect(JSONSerialization.isValidJSONObject(p))
    }

    /// 作り物の読み先（AppStore は WebKit などを作って試験が止まるので使わない）
    @MainActor final class FakeSource: LocalAPISource {
        var apiTokens: [LocalAPI.Token] = []
        var touched = 0, refreshed = 0
        func touchAPIToken(_ id: String) { touched += 1 }
        func apiStatus() -> [String: Any] { ["app": "campushub"] }
        func apiTimetable() -> [String: Any] { LocalAPI.timetable(nil, periodSettings: [:]) }
        func apiDeadlines(includeDone: Bool) -> [String: Any] { ["available": true, "items": [], "includeDone": includeDone] }
        func apiChanges() -> [String: Any] { LocalAPI.changes(nil) }
        func apiNotices() -> [String: Any] { ["moodle": [], "portal": []] }
        func apiRefresh() -> Bool { refreshed += 1; return refreshed == 1 }
    }

    @MainActor @Test func serverAnswersOnlyWithToken() async throws {
        let src = FakeSource()
        let token = LocalAPI.newToken()
        src.apiTokens = [.init(id: "1", name: "試し", hash: LocalAPI.hash(token), created: .now)]
        let server = LocalAPIServer()
        server.store = src
        func call(_ method: String, _ path: String, auth: String?, extra: [String: String] = [:]) async -> (Int, [String: Any]) {
            var head = "\(method) \(path) HTTP/1.1\r\nHost: 127.0.0.1\r\n"
            if let auth { head += "Authorization: \(auth)\r\n" }
            for (k, v) in extra { head += "\(k): \(v)\r\n" }
            let data = await server.handle(LocalAPI.parse(Data((head + "\r\n").utf8))!)
            let text = String(decoding: data, as: UTF8.self)
            let status = Int(text.split(separator: " ")[1]) ?? 0
            let body = text.components(separatedBy: "\r\n\r\n").dropFirst().joined()
            return (status, (try? JSONSerialization.jsonObject(with: Data(body.utf8))) as? [String: Any] ?? [:])
        }
        #expect(await call("GET", "/v1/status", auth: nil).0 == 401)
        #expect(await call("GET", "/v1/status", auth: "Bearer chk_wrong").0 == 401)
        #expect(await call("GET", "/v1/status", auth: "Bearer \(token)", extra: ["Origin": "http://evil.example"]).0 == 403, "ブラウザのページからは受けない")
        #expect(await call("GET", "/v1/status", auth: "Bearer \(token)").1["app"] as? String == "campushub")
        for path in ["/v1/timetable", "/v1/changes", "/v1/notices"] { #expect(await call("GET", path, auth: "Bearer \(token)").0 == 200) }
        #expect(await call("GET", "/v1/deadlines?include_done=1", auth: "Bearer \(token)").1["includeDone"] as? Bool == true)
        #expect(await call("POST", "/v1/timetable", auth: "Bearer \(token)").0 == 405)
        #expect(await call("GET", "/v1/nothing", auth: "Bearer \(token)").0 == 404)
        let r1 = await call("POST", "/v1/refresh", auth: "Bearer \(token)")
        #expect(r1.0 == 202 && r1.1["started"] as? Bool == true)
        #expect(await call("POST", "/v1/refresh", auth: "Bearer \(token)").1["started"] as? Bool == false)
        #expect(src.touched > 0)
        src.apiTokens = []
        #expect(await call("GET", "/v1/status", auth: "Bearer \(token)").0 == 401, "取り消した鍵は通らない")
    }

    @MainActor @Test func listensOnLoopback() async throws {
        let src = FakeSource()
        let token = LocalAPI.newToken()
        src.apiTokens = [.init(id: "1", name: "試し", hash: LocalAPI.hash(token), created: .now)]
        let server = LocalAPIServer()
        server.store = src
        let port = Int.random(in: 49152...60000)
        server.apply(enabled: true, lan: false, port: port)
        defer { server.stop() }
        #expect(server.running?.port == port)
        var req = URLRequest(url: URL(string: "http://127.0.0.1:\(port)/v1/timetable")!)
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.timeoutInterval = 5
        let (data, resp) = try await URLSession.shared.data(for: req)
        #expect((resp as? HTTPURLResponse)?.statusCode == 200)
        #expect((try JSONSerialization.jsonObject(with: data) as? [String: Any])?["available"] as? Bool == false)
    }
}
