import SwiftUI

/// 全画面の背景：起動の演出と同じ星と花びらに、昇る光の粒と、ときどき光るきらめきを足したもの。
/// カードの後ろに置き、操作の邪魔をしない。Windows 版は windows/src/renderer/sky.js（同じ数・色・計算）。
/// 「視差効果を減らす」ときと、ほかのアプリを使っているあいだは動かさない。
struct HomeSky: View {
    var paused = false
    @Environment(\.colorScheme) private var scheme
    @Environment(\.controlActiveState) private var active
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let dark = scheme == .dark
        let still = reduceMotion
        let stop = paused || active == .inactive
        let star = dark ? Color(red: 0.8, green: 0.89, blue: 1) : Color(red: 0.56, green: 0.66, blue: 0.94)
        let petal = dark ? Color(red: 0.72, green: 0.84, blue: 1) : Color(red: 0.55, green: 0.74, blue: 0.98)
        // 1枚の Canvas にまとめ、ぼかしや影のフィルターを使わない（常に動くものなので軽くする）。コマ数は画面の更新速度に合わせる
        TimelineView(.animation(paused: stop || still)) { context in
            let t = context.date.timeIntervalSinceReferenceDate
            Canvas { canvas, size in
                func each(_ kind: Drift.Kind, _ count: Int, _ body: (Drift.Particle, CGPoint) -> Void) {
                    for i in 0..<count {
                        let q = Drift.particle(kind, index: i, time: t, still: still)
                        body(q, CGPoint(x: q.x * size.width, y: q.y * size.height))
                    }
                }
                func circle(_ c: CGPoint, _ r: Double) -> Path { Path(ellipseIn: CGRect(x: c.x - r, y: c.y - r, width: r * 2, height: r * 2)) }
                func glow(_ color: Color, _ alpha: Double, _ c: CGPoint, _ r: Double) -> GraphicsContext.Shading {
                    .radialGradient(Gradient(colors: [color.opacity(alpha), color.opacity(0)]), center: c, startRadius: 0, endRadius: r)
                }
                each(.star, 170) { q, c in
                    canvas.fill(circle(c, q.size), with: .color(star.opacity(q.opacity * (dark ? 0.9 : 0.7))))
                }
                each(.mote, 24) { q, c in
                    let r = q.size * 1.5
                    canvas.fill(circle(c, r), with: glow(star, q.opacity * (dark ? 0.8 : 0.6), c, r))
                }
                // 十字のきらめき（ゆっくり光って消える）
                for i in 0..<22 {
                    let g = Self.glint(i, time: t, still: still)
                    guard g > 0.01 else { continue }
                    let c = CGPoint(x: Drift.unit(i, 31) * size.width, y: Drift.unit(i, 32) * size.height)
                    let r = (5 + 6 * Drift.unit(i, 33)) * (0.5 + 0.5 * g), k = r * 0.1
                    let color: Color = dark ? .white : star
                    var path = Path()
                    path.move(to: CGPoint(x: c.x, y: c.y - r))
                    for (x, y) in [(k, -k), (r, 0), (k, k), (0, r), (-k, k), (-r, 0), (-k, -k)] { path.addLine(to: CGPoint(x: c.x + x, y: c.y + y)) }
                    path.closeSubpath()
                    canvas.fill(circle(c, r * 0.8), with: glow(color, g * 0.35, c, r * 0.8))
                    canvas.fill(path, with: .color(color.opacity(g * 0.9)))
                }
                each(.petal, 34) { q, c in
                    var layer = canvas
                    layer.translateBy(x: c.x, y: c.y)
                    layer.rotate(by: .radians(q.rotation))
                    layer.scaleBy(x: max(0.12, abs(q.flip)), y: 1)
                    let a = q.opacity * (q.flip < 0 ? 0.7 : 1) * (dark ? 0.8 : 0.7)
                    layer.fill(ParticleField.petal(size: q.size), with: .color(petal.opacity(a)))
                    layer.fill(ParticleField.petalVein(size: q.size), with: .color(.white.opacity(0.35 * a)))
                }
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    /// きらめきの強さ（0〜1）。5〜9 秒ごとに、その中の一部の時間だけ光る
    static func glint(_ i: Int, time: Double, still: Bool = false) -> Double {
        if still { return 0.5 }
        let x = time / (5 + 4 * Drift.unit(i, 34)) + Drift.unit(i, 35)
        let s = sin((x - x.rounded(.down)) * 2 * .pi)
        return s > 0 ? s * s * s : 0
    }
}
