// 鈴 AI（suzu_ai の Sources/SuzuLook）からコピーしたもの。Windows 版は windows/src/renderer/intro.js（同じ時刻・計算）。
import SwiftUI
#if os(iOS)
import UIKit
#else
import AppKit
#endif

// 起動の演出（2026-12-02 Louis：「最初の lis の表示を、スタート画面のようにして。毎回ようこそをタップしないといけないのはやめて、
// その画面を出して、そのまま入る。モーションも凝って」）。iPad と Mac で同じもの。ボタンはなく、終わるとそのまま鈴の画面へ。
// 流れ：夜空がにじむ → 星が灯る → 光の筋が降りる → 光の輪が描かれロゴが澄んで現れ、光の粒が弾ける → 花びらが渦を巻く
//      → 言葉が 1 文字ずつ灯る → ロゴから光が広がって包み → 光が引いて鈴の画面。触ると飛ばせる。動きは時刻だけから決まる。

/// 演出の時刻（秒）
public struct IntroTimeline: Equatable, Sendable {
    public var sky: Double, stars: Double, beam: Double, rings: Double, logo: Double, petals: Double, words: Double, tagline: Double
    public var bloom: Double, bloomLength: Double, reveal: Double, revealLength: Double

    /// ふつう（約 4.8 秒）
    public static let standard = IntroTimeline(sky: 0, stars: 0.2, beam: 0.35, rings: 0.85, logo: 1.0, petals: 1.1, words: 2.0, tagline: 3.1,
                                               bloom: 3.75, bloomLength: 0.55, reveal: 4.3, revealLength: 0.5)
    /// 「視差効果を減らす」・VoiceOver：短く、光で包まず、ただ入れ替える
    public static let reduced = IntroTimeline(sky: 0, stars: 0, beam: 0, rings: 0, logo: 0.1, petals: 99, words: 0.1, tagline: 0.1,
                                              bloom: 99, bloomLength: 0, reveal: 1.1, revealLength: 0.45)

    public static func choose(reduceMotion: Bool) -> IntroTimeline { reduceMotion ? .reduced : .standard }
    public var total: Double { reveal + revealLength }
    public var flashes: Bool { bloomLength > 0 && bloom < reveal }

    /// start から length 秒かけて 0 → 1（なめらかに）
    public static func ramp(_ t: Double, _ start: Double, _ length: Double) -> Double {
        guard length > 0 else { return t >= start ? 1 : 0 }
        let x = min(1, max(0, (t - start) / length))
        return x * x * (3 - 2 * x)
    }
}

public struct IntroView: View {
    public var logo: Image
    /// 光がいちばん明るくなった（下の鈴の画面を、渡した秒数でふわっと出す）
    public var onReveal: (Double) -> Void
    /// 終わった（この画面を外す）
    public var onFinish: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var start = Date()
    @State private var timeline = IntroTimeline.standard
    @State private var skippedAt: Double?
    @State private var revealed = false
    @State private var finished = false

    static let glow = Color(red: 0.42, green: 0.66, blue: 1)
    static let pale = Color(red: 0.8, green: 0.89, blue: 1)
    static let line1 = Array("誰かの正解より、")
    static let line2 = Array("自分の正解を。")

    public init(logo: Image, onReveal: @escaping (Double) -> Void, onFinish: @escaping () -> Void) {
        self.logo = logo; self.onReveal = onReveal; self.onFinish = onFinish
    }

    public var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 60, paused: finished)) { context in
            let t = context.date.timeIntervalSince(start)
            let tl = timeline
            // ふつうは光が引くときに消える。飛ばしたら、その時の画面のまま静かに消える（真っ白に光らせない）
            let fade = skippedAt.map { IntroTimeline.ramp(t, $0, tl.revealLength) } ?? IntroTimeline.ramp(t, tl.reveal, tl.revealLength)
            GeometryReader { geo in
                scene(t: t, tl: tl, size: geo.size)
            }
            .opacity(1 - fade)
        }
        .ignoresSafeArea()
        .contentShape(Rectangle())
        .onTapGesture { skip() }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("lisorizon。誰かの正解より、自分の正解を。")
        .accessibilityHint("触ると飛ばします")
        .accessibilityAddTraits(.isButton)
        .task { await run() }
    }

    @ViewBuilder
    func scene(t: Double, tl: IntroTimeline, size: CGSize) -> some View {
        let side = min(size.width, size.height)
        let center = CGPoint(x: size.width / 2, y: size.height * 0.36)
        let r = { (s: Double, l: Double) in IntroTimeline.ramp(t, s, l) }
        ZStack {
            Color.black
            // 夜空がにじむ
            RadialGradient(colors: [Color(red: 0.06, green: 0.1, blue: 0.27), Color(red: 0.01, green: 0.02, blue: 0.07)],
                           center: UnitPoint(x: 0.5, y: 0.36), startRadius: 0, endRadius: max(size.width, size.height) * 0.85)
                .opacity(r(tl.sky, 0.9))
            ParticleField(kind: .star, count: 110, color: Self.pale, paused: finished).opacity(r(tl.stars, 1.1))
            // 足もとの青い光
            RadialGradient(colors: [Self.glow.opacity(0.35), .clear], center: .bottom, startRadius: 0, endRadius: size.height * 0.5)
                .opacity(r(tl.logo, 1.2))
            // 光の筋が上から降りてくる（ロゴのところで消える）
            LinearGradient(colors: [Self.pale.opacity(0), Self.pale.opacity(0.75), Self.glow.opacity(0)], startPoint: .top, endPoint: .bottom)
                .frame(width: 2, height: center.y * r(tl.beam, 0.8))
                .shadow(color: Self.glow, radius: 8)
                .position(x: center.x, y: center.y * r(tl.beam, 0.8) / 2)
                .opacity(1 - 0.5 * r(tl.words, 1))
            // 光の輪が描かれて、ゆっくり回る
            rings(t: t, tl: tl, side: side).position(center)
            // 光の粒が弾ける
            Canvas { canvas, _ in
                let p = r(tl.logo + 0.15, 1.1)
                guard p > 0, p < 1 else { return }
                for i in 0..<28 {
                    let a = Drift.unit(i, 11) * 2 * .pi, d = 0.5 + 0.5 * Drift.unit(i, 12)
                    let dist = side * 0.42 * d * (1 - pow(1 - p, 3))
                    let pt = CGPoint(x: center.x + cos(a) * dist, y: center.y + sin(a) * dist * 0.6)
                    let s = 1.5 + 2.5 * Drift.unit(i, 13)
                    var layer = canvas
                    layer.opacity = (1 - p) * 0.95
                    layer.fill(Path(ellipseIn: CGRect(x: pt.x - s, y: pt.y - s, width: s * 2, height: s * 2)), with: .color(Self.pale))
                }
            }
            .blur(radius: 0.6)
            // ロゴ：ぼかしから澄んで現れ、光が脈打つ
            logo.resizable().scaledToFit()
                .frame(width: min(side * 0.82, size.height * 0.72))   // 横長の lisorizon。文字の大きさは前の lis とほぼ同じ
                .shadow(color: Self.glow.opacity(0.55 + 0.3 * sin(t * 2.4)), radius: 26)
                .scaleEffect(0.9 + 0.1 * r(tl.logo, 1.2))
                .blur(radius: 12 * (1 - r(tl.logo, 1.0)))
                .opacity(r(tl.logo, 0.9))
                .position(center)
            // 花びらが渦を巻いてロゴのまわりを舞い、やがてふわっと散る
            vortex(t: t, tl: tl, center: center, side: side)
            ParticleField(kind: .petal, count: 16, color: Color(red: 0.6, green: 0.77, blue: 1), paused: finished)
                .opacity(r(tl.petals + 0.8, 1.2) * 0.9)
            // 言葉が 1 文字ずつ灯る
            words(t: t, tl: tl, side: side).position(x: center.x, y: center.y + min(side * 0.36, size.height * 0.3))
            // ロゴから光が広がって、画面を包む
            Circle()
                .fill(RadialGradient(colors: [.white, .white, Self.pale.opacity(0.9), Self.pale.opacity(0)], center: .center, startRadius: 0,
                                     endRadius: max(size.width, size.height)))
                .frame(width: max(size.width, size.height) * 2, height: max(size.width, size.height) * 2)
                .scaleEffect(0.05 + 1.2 * r(tl.bloom, tl.bloomLength))
                .opacity(tl.flashes ? r(tl.bloom, tl.bloomLength * 0.3) : 0)
                .position(center)
            Color.white.opacity(tl.flashes ? r(tl.bloom + tl.bloomLength * 0.6, tl.bloomLength * 0.4) : 0)
        }
        .frame(width: size.width, height: size.height)
        .environment(\.colorScheme, .dark)
    }

    func rings(t: Double, tl: IntroTimeline, side: CGFloat) -> some View {
        let draw = IntroTimeline.ramp(t, tl.rings, 1.1)
        return ZStack {
            Ellipse().trim(from: 0, to: draw)
                .stroke(AngularGradient(colors: [Self.pale.opacity(0.1), Self.pale.opacity(0.85), Self.glow.opacity(0.2), Self.pale.opacity(0.1)],
                                        center: .center, angle: .degrees(t * 30)), lineWidth: 1.3)
                .frame(width: side * 0.66, height: side * 0.27)
                .rotationEffect(.degrees(-14 + 4 * sin(t / 1.6)))
            Ellipse().trim(from: 0, to: IntroTimeline.ramp(t, tl.rings + 0.25, 1.1))
                .stroke(Self.pale.opacity(0.35), lineWidth: 1)
                .frame(width: side * 0.5, height: side * 0.5)
                .rotationEffect(.degrees(-90 - t * 12))
        }
        .shadow(color: Self.glow.opacity(0.7), radius: 6)
    }

    func vortex(t: Double, tl: IntroTimeline, center: CGPoint, side: CGFloat) -> some View {
        Canvas { canvas, _ in
            let appear = IntroTimeline.ramp(t, tl.petals, 0.6)
            let scatter = IntroTimeline.ramp(t, tl.words + 0.6, 1.4)
            guard appear > 0, scatter < 1 else { return }
            for i in 0..<18 {
                let a = Drift.unit(i, 21), b = Drift.unit(i, 22), c = Drift.unit(i, 23)
                let angle = a * 2 * .pi + (t - tl.petals) * (0.9 + 0.6 * b)
                let radius = side * (0.16 + 0.16 * b) * (0.6 + 0.4 * appear) * (1 + 1.6 * scatter)
                let pt = CGPoint(x: center.x + cos(angle) * radius, y: center.y + sin(angle) * radius * 0.42 + scatter * side * 0.25 * c)
                var layer = canvas
                layer.opacity = appear * (1 - scatter) * (0.55 + 0.4 * c)
                layer.translateBy(x: pt.x, y: pt.y)
                layer.rotate(by: .radians(angle + .pi / 2 + sin(t * 3 + a * 6) * 0.6))
                layer.scaleBy(x: max(0.15, abs(cos(t * (1.6 + c) + b * 6))), y: 1)
                let s = 8 + 8 * c
                layer.fill(ParticleField.petal(size: s), with: .color(Color(red: 0.62 + 0.2 * c, green: 0.8, blue: 1)))
            }
        }
        .shadow(color: Self.glow.opacity(0.8), radius: 6)
    }

    func words(t: Double, tl: IntroTimeline, side: CGFloat) -> some View {
        let size = max(22, side * 0.04)
        func line(_ chars: [Character], from: Double) -> some View {
            HStack(spacing: size * 0.22) {
                ForEach(Array(chars.enumerated()), id: \.offset) { i, ch in
                    let p = IntroTimeline.ramp(t, from + Double(i) * 0.065, 0.45)
                    Text(String(ch))
                        .font(.system(size: size, weight: .light, design: .serif))
                        .foregroundStyle(.white.opacity(0.95))
                        .shadow(color: Self.glow.opacity(0.9 * p * (1 - IntroTimeline.ramp(t, from + Double(i) * 0.065 + 0.3, 0.6))), radius: 10)
                        .opacity(p)
                        .offset(y: 8 * (1 - p))
                        .blur(radius: 3 * (1 - p))
                }
            }
        }
        let tag = IntroTimeline.ramp(t, tl.tagline, 0.6)
        return VStack(spacing: size * 0.55) {
            line(Self.line1, from: tl.words)
            line(Self.line2, from: tl.words + Double(Self.line1.count) * 0.065 + 0.1)
            HStack(spacing: 14) {
                Rectangle().fill(Self.pale.opacity(0.5)).frame(width: 50 * tag, height: 1)
                Text("その人らしい可能性のために").font(.system(size: max(13, side * 0.019), weight: .light, design: .serif))
                    .tracking(4).foregroundStyle(Self.pale.opacity(0.85)).opacity(tag)
                Rectangle().fill(Self.pale.opacity(0.5)).frame(width: 50 * tag, height: 1)
            }
            .padding(.top, size * 0.3)
        }
    }

    private func wait(_ seconds: Double) async {
        try? await Task.sleep(nanoseconds: UInt64(max(0, seconds) * 1_000_000_000))
    }

    private func run() async {
        timeline = IntroTimeline.choose(reduceMotion: reduceMotion || Self.voiceOverRunning)
        start = Date()
        await wait(timeline.reveal)
        guard skippedAt == nil else { return }
        reveal(timeline.revealLength)
        await wait(timeline.revealLength)
        guard skippedAt == nil else { return }
        finish()
    }

    private func reveal(_ length: Double) {
        guard !revealed else { return }
        revealed = true
        onReveal(length)
    }

    private func finish() {
        guard !finished else { return }
        finished = true
        onFinish()
    }

    private func skip() {
        guard skippedAt == nil, !finished else { return }
        skippedAt = Date().timeIntervalSince(start)
        reveal(timeline.revealLength)
        Task { await wait(timeline.revealLength); finish() }
    }

    static var voiceOverRunning: Bool {
        #if os(iOS)
        return UIAccessibility.isVoiceOverRunning
        #else
        return NSWorkspace.shared.isVoiceOverEnabled
        #endif
    }
}

