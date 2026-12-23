import SwiftUI
import Observation

/// 使い方の案内（押しながら覚えるツアー）。Windows 版 renderer/tour.js と同じ手順・同じ文（windows/test/tour.test.js で確かめる）。
/// - はじめて使う人（tourSeenVersion が空）：全体の案内（full）
/// - もう使っている人：前に見た版より新しい版の「新しい機能」（whatsNew）だけを紹介する（設定 showWhatsNew でオフにできる）
/// - どちらも「スキップ」で終われる。終わったら（飛ばしても）今の版を tourSeenVersion に入れ、同じ版では二度と出さない
/// - 「〜を押してみてください」の手順は、実際に押すと次へ進む（光っているところだけ押せる）
enum TourPlan {
    struct Step: Sendable {
        var target: String? = nil
        var section: AppSection? = nil
        var mode: ViewMode? = nil
        var until: String? = nil
        var gap = false
        var ai = false
        var title: String
        var text: String
    }

    struct Plan: Sendable, Equatable {
        enum Kind: Sendable { case full, news }
        var kind: Kind
        var steps: [String]
        var version: String
        var features: [String]
    }

    struct Release: Sendable { var version: String; var steps: [String] }

    /// 手順（文の {shortcut} は「AI に聞く」の近道）
    static let steps: [String: Step] = [
        "welcome": Step(title: "キャンパスハブへようこそ", text: "Moodle と Campus Square をひとつにまとめたアプリです。1 分ほどで、実際に押しながら使い方を見ていきましょう。いつでも「スキップ」で終われます。"),
        "login": Step(target: "nav:settings", until: "section:settings", title: "まずはログイン情報", text: "学籍番号とパスワードを保存すると、Moodle と Campus Square に自動でログインします。「設定」を押してみてください。"),
        "loginForm": Step(target: "login", section: .settings, title: "ここに入れて保存", text: "学籍番号とパスワードを入れて「暗号化して保存」を押します。パスワードはこのパソコンの中にだけ、暗号化して保存されます（あとからでも大丈夫です）。"),
        "home": Step(target: "nav:home", until: "section:home", title: "ホーム", text: "ホームには、今日の授業・やること・お知らせがまとまります。「ホーム」を押してみてください。"),
        "moodle": Step(target: "nav:moodle", until: "section:moodle", title: "Moodle もここで", text: "Moodle の課題・締切・コースも見られます。「Moodle」を押してみてください。"),
        "moodleBrowser": Step(target: "mode:browser", section: .moodle, until: "mode:browser", title: "Moodle をそのまま開く", text: "「ブラウザ」を押すと、Moodle の画面をアプリの中でそのまま使えます。ログインは自動です。押してみてください。"),
        "moodleInside": Step(target: "browser", section: .moodle, mode: .browser, gap: true, title: "ここが Moodle です", text: "課題の提出や教材のダウンロードも、いつもの Moodle と同じようにできます。上の「まとめ」を押すと一覧に戻ります。"),
        "campus": Step(target: "nav:campusSquare", until: "section:campusSquare", title: "Campus Square", text: "時間割・休講・成績・出席キーワード登録はこちらです。「Campus Square」を押してみてください。"),
        "attendance": Step(target: "attendance", section: .home, title: "出席登録", text: "授業の時間になると、出席を申告したかどうかをホームに出します。「出席を登録」を押すと、ログインと授業の選択までアプリが行うので、あとは先生が示した番号を選ぶだけです。"),
        "ai": Step(target: "ai", ai: true, title: "AI に聞く", text: "わからない問題は「AI に聞く」へ。{shortcut} で、どの画面からでも範囲を選んで聞けます（このパソコンの中の AI を使います）。"),
        "done": Step(title: "準備完了", text: "これで使い始められます。この案内は「設定」の「使い方の案内をもう一度見る」から、いつでも見られます。"),
        "news": Step(title: "新しい機能のお知らせ", text: "バージョン {version} で増えたものを紹介します：{features}。"),
        "guide": Step(title: "使い方の案内", text: "使い方の案内を入れました。はじめての人には、最初に全体を案内します。「設定」の「使い方の案内をもう一度見る」から、いつでも全体を見られます。"),
        "todayPlan": Step(target: "today", section: .home, ai: true, title: "今日の優先タスク", text: "AI を使っている人のホームに、今日やるとよい課題を急ぐ順に 5 件まで、順位と優先度（最優先・高・中・低）つきで出します。順番はアプリが締切から決めています。"),
        "aiCheck": Step(ai: true, title: "提出の確認に AI も", text: "提出したのに「未提出」と出ることがあったので、AI にも課題のページを読んで確かめてもらうようにしました。AI が提出済みと判断したものは「提出済み（AI が確認）」になり、まちがっていたら Moodle の「提出済み・回答済み」から戻せます。"),
        "memory": Step(ai: true, title: "AI のメモリを控えめに", text: "AI のモデルは使うときだけ読み込み、使い終わったら降ろすようにしました。ほかのアプリと一緒に使っても重くならないよう、モデルが使うメモリはパソコンの半分までにしています。"),
        "math": Step(ai: true, title: "数学の問題も正確に", text: "AI に聞くで、微分・積分・極限・方程式・行列の計算をアプリが正確に行うようにしました。答えは分数や √ で書けるときはその形でも出します。「解き方」では、使う公式や途中の式を省かずに説明します。"),
        "formCheck": Step(title: "フォームの提出を確認", text: "Google フォームの課題を、届いた「回答のコピー」のメールと照らし合わせて「回答済み」にします。Mac 版は「設定」の「Google フォームの提出確認」をオンにすると「メール」から、Windows 版は Gmail をつなぐと確かめます。控えが見つからないフォームは、締切を過ぎても 14 日間は一覧に残ります。"),
        "draft": Step(title: "下書きのままの課題", text: "ファイルを上げただけで「課題を提出する」を押していない課題は、「下書きのまま（未提出）」と出すようにしました。"),
        "newsDone": Step(title: "紹介は以上です", text: "新しい版が出るたびに、増えた機能をここで紹介します（「設定」でオフにもできます）。"),
    ]

    /// はじめての人の案内
    static let full = ["welcome", "login", "loginForm", "home", "moodle", "moodleBrowser", "moodleInside", "campus", "attendance", "ai", "done"]

    /// 版ごとの新しい機能（新しい版を足すときは、ここと Windows 版の両方に足す）
    static let whatsNew: [Release] = [
        .init(version: "0.12.0", steps: ["attendance", "guide"]),
        .init(version: "0.13.0", steps: ["draft", "todayPlan", "aiCheck", "memory"]),
        .init(version: "0.14.0", steps: ["math"]),
        .init(version: "0.15.0", steps: ["formCheck"]),
    ]

    /// 今まで使っていた人（設定はあるが、案内の版の記録が無い）は、案内を入れる前の版を見たことにする
    static let beforeTour = "0.11.0"

    /// 「0.12.0」の大小（数字の並びで比べる。読めない部分は 0）
    static func compare(_ a: String, _ b: String) -> Int {
        let x = a.split(separator: ".", omittingEmptySubsequences: false).map { Int($0) ?? 0 }
        let y = b.split(separator: ".", omittingEmptySubsequences: false).map { Int($0) ?? 0 }
        for i in 0..<max(x.count, y.count) {
            let d = (i < x.count ? x[i] : 0) - (i < y.count ? y[i] : 0)
            if d != 0 { return d < 0 ? -1 : 1 }
        }
        return 0
    }

    /// 何を案内するか。seen：前に見た版（はじめての人は ""）。nil なら出さない
    static func plan(seen: String, current: String, showWhatsNew: Bool = true) -> Plan? {
        if seen.isEmpty { return Plan(kind: .full, steps: full, version: current, features: []) }
        guard showWhatsNew else { return nil }
        let vs = whatsNew.filter { compare($0.version, seen) > 0 && compare($0.version, current) <= 0 }
        guard let last = vs.last else { return nil }
        var ids: [String] = []
        for id in vs.flatMap(\.steps) where !ids.contains(id) { ids.append(id) }
        return Plan(kind: .news, steps: ["news"] + ids + ["newsDone"], version: last.version, features: ids.compactMap { steps[$0]?.title })
    }

    /// 文の {…} を埋める
    static func fill(_ text: String, _ vars: [String: String]) -> String {
        var s = text
        for (k, v) in vars { s = s.replacingOccurrences(of: "{\(k)}", with: v) }
        return s
    }
}

/// 案内の進み具合（AppStore.tour）
@MainActor
@Observable
final class TourModel {
    @ObservationIgnored weak var store: AppStore?
    private(set) var plan: TourPlan.Plan?
    private(set) var index = 0
    /// 光らせる場所（ウィンドウの中の位置。.tourAnchor で集める）
    var frames: [String: CGRect] = [:]
    @ObservationIgnored private var started = false

    var active: Bool { plan != nil }
    var stepID: String? { plan.map { $0.steps[index] } }
    var step: TourPlan.Step? { stepID.flatMap { TourPlan.steps[$0] } }
    /// 「ここが Moodle です」：アプリ内ブラウザを下げて、吹き出しの場所を作る
    var gap: Bool { step?.gap == true && store?.selection == step?.section }

    func start(full: Bool) {
        guard let store else { return }
        let current = AppUpdater.currentVersion
        let p = full ? TourPlan.plan(seen: "", current: current)
            : TourPlan.plan(seen: store.prefs.tourSeenVersion, current: current, showWhatsNew: store.prefs.showWhatsNew)
        guard let p else {
            if store.prefs.tourSeenVersion != current { store.prefs.tourSeenVersion = current }
            return
        }
        plan = p
        if p.kind == .full { store.selection = .home }
        go(0)
    }

    /// 起動の演出が終わったら、出すものがあれば出す（起動につき一度）
    func autoStart() {
        guard !started, let store, !store.introVisible else { return }
        started = true
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(400))
            self.start(full: false)
        }
    }

    func go(_ i: Int) {
        guard let store, let p = plan else { return }
        var i = i
        while i < p.steps.count, TourPlan.steps[p.steps[i]]?.ai == true, !store.prefs.aiEnabled { i += 1 }
        guard i < p.steps.count else { return finish() }
        index = max(0, i)
        guard let st = step else { return }
        // section はその手順の前提の画面（until の手順でも、押す場所が見えるように先に移る）
        if let s = st.section, store.selection != s { store.selection = s }
        if st.target == "login" { store.settingsTab = .login }
        if let m = st.mode {
            if st.section == .moodle { store.moodleMode = m } else if st.section == .campusSquare { store.campusMode = m }
        }
    }

    func next() { go(index + 1) }

    func back() {
        guard let p = plan, let store else { return }
        // 「押してみてください」の手順は、戻るとすぐ先へ進んでしまうので飛ばして戻る
        var j = index - 1
        while j > 0, TourPlan.steps[p.steps[j]]?.until != nil { j -= 1 }
        if step?.mode != nil { store.moodleMode = .summary; store.campusMode = .summary }
        go(j)
    }

    func finish() {
        plan = nil
        index = 0
        store?.prefs.tourSeenVersion = AppUpdater.currentVersion
    }

    /// until の操作をしたか（画面が変わるたびに見る）
    func check() {
        guard let store, let u = step?.until else { return }
        let ok: Bool
        if u.hasPrefix("section:") { ok = store.selection.rawValue == String(u.dropFirst(8)) }
        else if u == "mode:browser" { ok = (store.selection == .moodle ? store.moodleMode : store.campusMode) == .browser }
        else { ok = false }
        if ok { next() }
    }
}

/// 光らせる場所を集める
struct TourFrameKey: PreferenceKey {
    static let defaultValue: [String: CGRect] = [:]
    static func reduce(value: inout [String: CGRect], nextValue: () -> [String: CGRect]) { value.merge(nextValue()) { $1 } }
}

extension View {
    /// 案内で光らせる場所の名前（Windows 版の data-tour・サイドバーのボタンと同じ名前）
    func tourAnchor(_ id: String) -> some View {
        background(GeometryReader { g in Color.clear.preference(key: TourFrameKey.self, value: [id: g.frame(in: .global)]) })
    }
}

/// 案内の幕と吹き出し（RootView のいちばん上に重ねる）
struct TourOverlay: View {
    @Environment(AppStore.self) private var store
    @Environment(\.palette) private var p

    var body: some View {
        let tour = store.tour
        GeometryReader { geo in
            if let plan = tour.plan, let id = tour.stepID, let st = tour.step {
                let origin = geo.frame(in: .global).origin
                let hole: CGRect? = st.target.flatMap { tour.frames[$0] }.flatMap { f in
                    f.width > 0 && f.height > 0 ? f.offsetBy(dx: -origin.x, dy: -origin.y).insetBy(dx: -6, dy: -6) : nil
                }
                let size = geo.size
                ZStack(alignment: .topLeading) {
                    // 光らせた場所のまわりを暗くする（真ん中は押せる）
                    HoleShape(hole: hole)
                        .fill(Color(red: 20 / 255, green: 28 / 255, blue: 60 / 255).opacity(0.45), style: FillStyle(eoFill: true))
                        .contentShape(HoleShape(hole: hole), eoFill: true)
                        .onTapGesture {}
                    if let hole {
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .stroke(p.accent, lineWidth: 3)
                            .shadow(color: p.accent.opacity(0.6), radius: 10)
                            .frame(width: hole.width, height: hole.height)
                            .offset(x: hole.minX, y: hole.minY)
                            .allowsHitTesting(false)
                    }
                    bubble(plan: plan, id: id, st: st)
                        .frame(width: min(360, size.width - 20))
                        .fixedSize(horizontal: false, vertical: true)
                        .modifier(BubblePlacement(hole: hole, size: size))
                }
            }
        }
        .ignoresSafeArea()
    }

    private func bubble(plan: TourPlan.Plan, id: String, st: TourPlan.Step) -> some View {
        let tour = store.tour
        let n = plan.steps.count, last = tour.index == n - 1
        let vars = ["shortcut": Assist.shortcutLabel, "version": plan.version, "features": plan.features.joined(separator: "・")]
        return VStack(alignment: .leading, spacing: 8) {
            Text("\(plan.kind == .news ? "新しい機能" : "使い方の案内")　\(tour.index + 1) / \(n)")
                .font(.caption2).foregroundStyle(p.subtle)
            Text(st.title).font(.system(.headline, design: .rounded))
            Text(TourPlan.fill(st.text, vars)).font(.system(.callout, design: .rounded)).lineSpacing(3)
                .fixedSize(horizontal: false, vertical: true)
            if st.until != nil {
                Label("光っているところを押すと、次へ進みます", systemImage: "hand.tap").font(.caption).foregroundStyle(p.accent)
            }
            HStack {
                Button(last ? "閉じる" : "スキップ") { tour.finish() }.buttonStyle(SoftButtonStyle())
                Spacer()
                if tour.index > 0 { Button("戻る") { tour.back() }.buttonStyle(SoftButtonStyle()) }
                if st.until != nil {
                    Button("とばす") { tour.next() }.buttonStyle(SoftButtonStyle())
                } else {
                    Button(last ? "始める" : "次へ") { tour.next() }.buttonStyle(PrimaryButtonStyle()).keyboardShortcut(.defaultAction)
                }
            }
        }
        .padding(16)
        .background(p.card, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .shadow(color: .black.opacity(0.25), radius: 20, y: 8)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(st.title)
    }
}

/// 暗い幕（hole の部分だけ空ける）
struct HoleShape: Shape {
    var hole: CGRect?
    func path(in rect: CGRect) -> Path {
        var path = Path(rect)
        if let hole { path.addRoundedRect(in: hole, cornerSize: CGSize(width: 14, height: 14)) }
        return path
    }
}

/// 吹き出しの位置（光らせた場所の右、入らなければ下・上。画面の中に収める。Windows 版 place と同じ順）
struct BubblePlacement: ViewModifier {
    var hole: CGRect?
    var size: CGSize
    @State private var bubble: CGSize = .zero

    func body(content: Content) -> some View {
        content
            .background(GeometryReader { g in Color.clear.onAppear { bubble = g.size }.onChange(of: g.size) { _, s in bubble = s } })
            .offset(x: position.x, y: position.y)
    }

    private var position: CGPoint {
        let bw = bubble.width, bh = bubble.height, m: CGFloat = 14, W = size.width, H = size.height
        var x: CGFloat, y: CGFloat
        if let r = hole {
            if r.maxX + m + bw <= W && r.width < W / 2 { x = r.maxX + m; y = r.midY - bh / 2 }
            else if r.maxY + m + bh <= H { x = r.midX - bw / 2; y = r.maxY + m }
            else { x = r.midX - bw / 2; y = r.minY - m - bh }
        } else {
            x = (W - bw) / 2; y = (H - bh) / 2
        }
        return CGPoint(x: min(max(x, 10), max(10, W - bw - 10)), y: min(max(y, 10), max(10, H - bh - 10)))
    }
}
