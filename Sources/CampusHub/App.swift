import AppKit
import SwiftUI

@main
struct CampusHubApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var store = AppStore()

    var body: some Scene {
        WindowGroup("キャンパスハブ") {
            RootView()
                .environment(store)
                .environment(\.locale, jaLocale)
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 980, height: 800)
        .commands {
            CommandGroup(after: .toolbar) {
                Button("更新") { Task { await store.refresh() } }.keyboardShortcut("r")
                Divider()
                // Windows 版と同じ ⌘1〜5 で画面を切り替える
                ForEach(Array(AppSection.allCases.enumerated()), id: \.element) { i, s in
                    Button(s.title) { store.selection = s }.keyboardShortcut(KeyEquivalent(Character("\(i + 1)")))
                }
                Divider()
                Button("AI に聞く") { store.assist.open() }
                    .keyboardShortcut("a", modifiers: [.command, .shift])
                    .disabled(!store.prefs.aiEnabled)
                Divider()
                Button("診断ログのフォルダを開く") { NSWorkspace.shared.activateFileViewerSelecting([DiagFile.url]) }
            }
            CommandGroup(after: .appInfo) {
                Button("アップデートを確認…") { Task { await store.updater.check(manual: true) } }
            }
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        // `swift run` で起動したときも通常のアプリとして前面に出す
        NSApp.setActivationPolicy(.regular)
        NSApp.activate()
    }

    /// ウィンドウを閉じてもドックから再び開けるよう、終了しない
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    /// 終えるときも、キャンパスハブが読み込ませたモデルを降ろす（lisorizon-MLX は動き続けるので、載せたままにしない）。待つのは 3 秒まで
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        MainActor.assumeIsolated { () -> NSApplication.TerminateReply in
            let keeper = LocalAI.ModelKeeper.shared
            guard !keeper.ours.isEmpty else { return .terminateNow }
            keeper.releaseBeforeQuit { NSApp.reply(toApplicationShouldTerminate: true) }
            return .terminateLater
        }
    }
}

struct RootView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let palette = scheme == .dark ? Palette.night : Palette.day
        ZStack {
            main
                .accessibilityHidden(store.introVisible)
            if store.introVisible, let logo = Artwork.image("lisorizon_logo", ext: "png") {
                IntroView(logo: Image(nsImage: logo), onReveal: { _ in }, onFinish: { store.introVisible = false })
                    .zIndex(1)
            }
            // 使い方の案内（はじめての人は全体、もう使っている人は新しい版の機能だけ。Views/Tour.swift）
            if store.tour.active && !store.introVisible {
                TourOverlay().zIndex(2)
            }
        }
        .onPreferenceChange(TourFrameKey.self) { v in
            MainActor.assumeIsolated { if store.tour.frames != v { store.tour.frames = v } }
        }
        .onChange(of: store.selection) { store.tour.check() }
        .onChange(of: store.moodleMode) { store.tour.check() }
        .onChange(of: store.campusMode) { store.tour.check() }
        .onChange(of: store.introVisible) { store.tour.autoStart() }
        .environment(\.palette, palette)
        .foregroundStyle(palette.ink)
        .background(palette.background)
        .frame(minWidth: 400, minHeight: 560)
        .task {
            // 起動時に開く画面（例: open -a キャンパスハブ --args --section calendar）
            let args = ProcessInfo.processInfo.arguments
            if let i = args.firstIndex(of: "--section"), i + 1 < args.count, let s = AppSection(rawValue: args[i + 1]) {
                store.selection = s
            }
            store.updater.start()
            store.tour.autoStart()
            // 画面の .task から切り離す（読み込み中にウィンドウを閉じると取り消され、時間割・休講が「失敗」になっていた）
            await Task { await store.refresh() }.value
        }
    }

    private var main: some View {
        GeometryReader { geo in
            HStack(spacing: 0) {
                Sidebar(compact: geo.size.width < 720).zIndex(1)
                ZStack(alignment: .bottom) {
                    // 更新の知らせは、ページの上に並べる（重ねると、スクロールした中身が知らせの下にもぐって隠れる）
                    VStack(spacing: 0) {
                        if store.updater.showsBanner { UpdateBanner().padding(.horizontal, 16).padding(.top, 30) }
                        Group {
                            switch store.selection {
                            case .home: HomeView()
                            case .calendar: CalendarPage()
                            case .moodle: MoodlePage()
                            case .campusSquare: CampusPage()
                            case .mail: MailPage()
                            case .settings: SettingsView()
                            }
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                    }
                    if let t = store.toast {
                        Toast(text: t, undo: store.undoDoneID.map { id in { store.toggleDone(id) } }) { store.toast = nil }
                            .id(t + (store.undoDoneID ?? ""))
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                // 飾りの玉は 420 の幅がある。重ねて並べると狭い窓でページまで広がって右が切れるので、背景に置く
                .background { DreamyBackground(skyPaused: store.introVisible) }
            }
        }
    }
}

/// 画面の上に出す「新しいバージョン」の知らせ（Windows 版の updateBanner と同じ）
struct UpdateBanner: View {
    @Environment(AppStore.self) private var store
    @Environment(\.palette) private var p

    var body: some View {
        let u = store.updater
        HStack(spacing: 10) {
            switch u.state {
            case .available(let v):
                Image(systemName: "sparkles").foregroundStyle(p.accent)
                VStack(alignment: .leading, spacing: 1) {
                    Text("新しいバージョン \(v) が出ています").fontWeight(.semibold)
                    Text("今は \(AppUpdater.currentVersion)").font(.caption).foregroundStyle(p.subtle)
                }
                .lineLimit(1).minimumScaleFactor(0.85)
                .frame(maxWidth: .infinity, alignment: .leading)
                Button { u.openInstaller(v) } label: { Label("インストーラーを開く", systemImage: "arrow.down.circle") }
                    .buttonStyle(PrimaryButtonStyle())
                Button { u.openHowToUpdate() } label: { Label("自分で更新", systemImage: "terminal") }
                    .buttonStyle(SoftButtonStyle())
                Button("あとで") { u.hiddenVersion = v }.buttonStyle(SoftButtonStyle())
            default:
                EmptyView()
            }
        }
        .font(.system(.callout, design: .rounded))
        .padding(.horizontal, 14).padding(.vertical, 10)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(p.card))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(p.line))
        .shadow(color: p.accent.opacity(0.12), radius: 10, y: 4)
        .frame(maxWidth: 632)
    }
}

struct Sidebar: View {
    @Environment(AppStore.self) private var store
    @Environment(\.palette) private var p
    var compact: Bool

    var body: some View {
        VStack(spacing: 12) {
            Spacer().frame(height: 30)
            SuzuFace(image: Artwork.image(store.isRefreshing ? "face_calm" : "face_smile"), size: compact ? 40 : 84)
            if !compact {
                VStack(spacing: 2) {
                    Text("キャンパスハブ").font(.system(size: 18, weight: .bold, design: .rounded))
                    Text(store.isRefreshing ? "読み込み中…" : store.config.universityName)
                        .font(.system(.caption, design: .rounded)).foregroundStyle(p.subtle)
                }
            }
            VStack(spacing: 4) {
                ForEach(AppSection.allCases) { s in
                    Button { withAnimation(.easeOut(duration: 0.15)) { store.selection = s } } label: {
                        HStack(spacing: 10) {
                            Image(systemName: s.icon).frame(width: 20)
                            if !compact {
                                Text(s.title).lineLimit(1).minimumScaleFactor(0.85)
                                Spacer(minLength: 0)
                                if let n = badge(for: s) {
                                    Text("\(n)").font(.caption2.bold()).foregroundStyle(p.card)
                                        .padding(.horizontal, 7).padding(.vertical, 2).background(p.alert, in: Capsule())
                                }
                            }
                        }
                        .font(.system(.body, design: .rounded).weight(store.selection == s ? .semibold : .regular))
                        .padding(.horizontal, compact ? 10 : 14).padding(.vertical, 9)
                        .foregroundStyle(store.selection == s ? p.accent : p.ink.opacity(0.8))
                        .background(store.selection == s ? p.tint : .clear, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .overlay(alignment: .topTrailing) {
                            // 絵だけの幅でも、知らせがあることは分かるようにする
                            if compact && badge(for: s) != nil { Circle().fill(p.alert).frame(width: 8, height: 8).padding(6) }
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .help(badge(for: s).map { "\(s.title)（\($0)件）" } ?? s.title)
                    .accessibilityLabel(badge(for: s).map { "\(s.title)、\($0)件" } ?? s.title)
                    .accessibilityAddTraits(store.selection == s ? .isSelected : [])
                    .tourAnchor("nav:\(s.rawValue)")
                }
            }
            .padding(.horizontal, compact ? 8 : 12).padding(.top, 6)
            if store.prefs.aiEnabled {
                Button { store.assist.open() } label: {
                    HStack(spacing: 10) {
                        Image(systemName: "sparkles").frame(width: 20)
                        if !compact { Text("AI に聞く"); Spacer() }
                    }
                    .font(.system(.body, design: .rounded))
                    .padding(.horizontal, compact ? 10 : 14).padding(.vertical, 9)
                    .foregroundStyle(p.accent)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("AI に聞く（\(Assist.shortcutLabel)）")
                .accessibilityLabel("AI に聞く")
                .tourAnchor("ai")
                .padding(.horizontal, compact ? 8 : 12)
            }
            Spacer()
        }
        .frame(width: compact ? 64 : 220)
        .background(
            LinearGradient(colors: [p.card, p.tint.opacity(0.6)], startPoint: .top, endPoint: .bottom)
                .background(p.background)
                .overlay(alignment: .trailing) { Rectangle().fill(p.line).frame(width: 1) }
                .ignoresSafeArea()
        )
    }

    private func badge(for s: AppSection) -> Int? {
        switch s {
        case .moodle:
            let n = (store.moodle.value?.deadlines ?? []).filter { [.overdue, .urgent].contains($0.urgency()) }.count
            return n > 0 ? n : nil
        case .campusSquare:
            let n = (store.campus.value?.cancellations?.rows.count ?? 0)
            return n > 0 ? n : nil
        case .mail:
            guard store.smart.ready else { return nil }
            let n = store.todos().filter { $0.source == .mail }.count
            return n > 0 ? n : nil
        default: return nil
        }
    }
}

struct Toast: View {
    @Environment(\.palette) private var p
    var text: String
    var undo: (() -> Void)? = nil
    var close: () -> Void
    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "sparkles").foregroundStyle(p.accent)
            Text(text).font(.system(.callout, design: .rounded))
            if let undo { Button("元に戻す", action: undo).buttonStyle(SoftButtonStyle()) }
            Button { close() } label: { Image(systemName: "xmark").font(.caption).padding(4).contentShape(Rectangle()) }
                .buttonStyle(.plain).foregroundStyle(p.subtle).accessibilityLabel("知らせを閉じる")
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
        .background(p.card, in: Capsule())
        .overlay(Capsule().stroke(p.line))
        .shadow(color: p.accent.opacity(0.15), radius: 12, y: 4)
        .padding(.bottom, 18)
        .task { try? await Task.sleep(for: .seconds(undo == nil ? 5 : 8)); if !Task.isCancelled { close() } }
    }
}
