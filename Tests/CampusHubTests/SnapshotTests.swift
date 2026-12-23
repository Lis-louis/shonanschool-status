import AppKit
import SwiftUI
import Testing
@testable import CampusHub

/// 画面を PNG に書き出す（開発用。ふだんの試験では動かない）。見本データだけを使い、本物の設定・キーチェーン・大学のサイトには触れない。
///   CAMPUSHUB_SNAPSHOT=<出す先のフォルダ> swift test --filter SnapshotTests
@MainActor
struct SnapshotTests {
    nonisolated static let folder = ProcessInfo.processInfo.environment["CAMPUSHUB_SNAPSHOT"]

    private func sampleStore() -> AppStore {
        let suite = "local.campushub.snapshot"
        let d = UserDefaults(suiteName: suite)!
        d.removePersistentDomain(forName: suite)
        var pr = AppPreferences()
        pr.useSampleData = true
        pr.aiEnabled = false // 本物の AI と近道のキーに触れない
        pr.showIntro = false
        pr.tourSeenVersion = "999.0.0"
        d.set(try? JSONEncoder().encode(pr), forKey: "appPreferences.v2")
        return AppStore(defaults: d)
    }

    private func write(_ view: some View, size: NSSize, dark: Bool, name: String) async throws {
        let window = NSWindow(contentRect: NSRect(origin: NSPoint(x: -9000, y: -9000), size: size), styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        let host = NSHostingView(rootView: view)
        host.frame = NSRect(origin: .zero, size: size)
        window.contentView = host
        window.orderBack(nil)
        try await Task.sleep(for: .milliseconds(900))
        host.layoutSubtreeIfNeeded()
        let rep = try #require(host.bitmapImageRepForCachingDisplay(in: host.bounds))
        host.cacheDisplay(in: host.bounds, to: rep)
        let png = try #require(rep.representation(using: .png, properties: [:]))
        try png.write(to: URL(fileURLWithPath: Self.folder!).appendingPathComponent(name + ".png"))
        window.orderOut(nil)
    }

    @Test(.enabled(if: SnapshotTests.folder != nil)) func pages() async throws {
        _ = NSApplication.shared
        try FileManager.default.createDirectory(atPath: Self.folder!, withIntermediateDirectories: true)
        let store = sampleStore()
        await store.refresh()

        // 「完了」の知らせから元に戻せる。ほかの知らせが出たら、戻すボタンは消える
        let id = try #require(store.todos().first?.id)
        store.toggleDone(id)
        #expect(store.toast == "完了にしました" && store.undoDoneID == id && store.doneIDs.contains(id))
        store.toggleDone(id)
        #expect(store.toast == nil && store.undoDoneID == nil && !store.doneIDs.contains(id))
        store.toggleDone(id)
        store.toast = "ほかの知らせ"
        #expect(store.undoDoneID == nil)
        store.toggleDone(id)
        store.toast = nil

        // 広い昼・狭い夜（狭いほうは、横の一覧が絵だけになる幅）
        for (label, size, dark) in [("wide", NSSize(width: 1280, height: 1500), false), ("narrow", NSSize(width: 460, height: 1500), true)] {
            for s in AppSection.allCases {
                store.selection = s
                try await write(RootView().environment(store).environment(\.locale, jaLocale), size: size, dark: dark, name: "\(label)-\(s.rawValue)")
            }
            store.selection = .settings
            for t in SettingsTab.allCases where t != .login {
                store.settingsTab = t
                try await write(RootView().environment(store).environment(\.locale, jaLocale), size: size, dark: dark, name: "\(label)-settings-\(t.rawValue)")
            }
            store.settingsTab = .login
            let mail = SampleData.mail(trustedDomain: "example.ac.jp").messages
            store.selection = .home
            store.toggleDone(try #require(store.todos().first?.id))
            try await write(RootView().environment(store).environment(\.locale, jaLocale), size: NSSize(width: size.width, height: 800), dark: dark, name: "\(label)-toast")
            store.toggleDone(try #require(store.undoDoneID))
            let rows = Card(title: "メールの行", symbol: "envelope") { ForEach(mail) { MailRow(mail: $0) } }.padding(16)
                .environment(store).environment(\.palette, dark ? .night : .day).environment(\.locale, jaLocale)
            try await write(rows, size: NSSize(width: min(632, size.width - 64), height: 620), dark: dark, name: "\(label)-mailrows")
        }
    }
}
