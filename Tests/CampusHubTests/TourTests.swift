import Testing
@testable import CampusHub

/// 使い方の案内（Windows 版 test/tour.test.js と同じ例）
struct TourTests {
    @Test func compareVersions() {
        #expect(TourPlan.compare("0.12.0", "0.11.0") == 1)
        #expect(TourPlan.compare("0.9.2", "0.10.0") == -1)
        #expect(TourPlan.compare("1.0", "1.0.0") == 0)
        #expect(TourPlan.compare("", "0.1.0") == -1)
    }

    @Test func plans() {
        let full = TourPlan.plan(seen: "", current: "0.12.0")
        #expect(full?.kind == .full && full?.steps == TourPlan.full)
        let news = TourPlan.plan(seen: "0.11.0", current: "0.12.0")
        #expect(news?.kind == .news)
        #expect(news?.steps == ["news", "attendance", "guide", "newsDone"])
        #expect(news?.version == "0.12.0")
        #expect(news?.features == ["出席登録", "使い方の案内"])
        #expect(TourPlan.plan(seen: "0.12.0", current: "0.12.0") == nil)
        #expect(TourPlan.plan(seen: "0.12.0", current: "0.12.1") == nil)
        #expect(TourPlan.plan(seen: "0.11.0", current: "0.12.0", showWhatsNew: false) == nil)
        #expect(TourPlan.plan(seen: "0.11.0", current: "0.11.5") == nil)
        #expect(TourPlan.beforeTour == "0.11.0")
    }

    @Test func stepsDefined() {
        for id in TourPlan.full + TourPlan.whatsNew.flatMap(\.steps) + ["news", "newsDone"] { #expect(TourPlan.steps[id] != nil, "\(id)") }
        #expect(TourPlan.fill("{version}：{features}", ["version": "0.12.0", "features": "a・b"]) == "0.12.0：a・b")
    }
}
