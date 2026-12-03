// 鈴 AI（suzu_ai の Sources/SuzuLook）からコピーしたもの。Windows 版は windows/src/renderer/intro.js（同じ時刻・計算）。
import SwiftUI

/// 舞う粒（花びら・光の粒・星）。Canvas で描くので、数があっても軽い
public struct ParticleField: View {
    public var kind: Drift.Kind
    public var count: Int
    public var color: Color
    public var paused: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    public init(kind: Drift.Kind, count: Int, color: Color, paused: Bool = false) {
        self.kind = kind; self.count = count; self.color = color; self.paused = paused
    }

    public var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30, paused: paused || reduceMotion)) { context in
            let t = context.date.timeIntervalSinceReferenceDate
            Canvas { canvas, size in
                for i in 0..<count {
                    let p = Drift.particle(kind, index: i, time: t, still: reduceMotion)
                    let center = CGPoint(x: p.x * size.width, y: p.y * size.height)
                    var layer = canvas
                    layer.opacity = p.opacity
                    switch kind {
                    case .petal:
                        layer.translateBy(x: center.x, y: center.y)
                        layer.rotate(by: .radians(p.rotation))
                        // 裏返り：横に縮み、裏側は少し淡い
                        layer.scaleBy(x: max(0.12, abs(p.flip)), y: 1)
                        if p.flip < 0 { layer.opacity = p.opacity * 0.7 }
                        layer.fill(Self.petal(size: p.size), with: .color(color))
                        layer.fill(Self.petalVein(size: p.size), with: .color(Color.white.opacity(0.35)))
                    case .mote:
                        let r = p.size
                        layer.addFilter(.blur(radius: r * 0.6))
                        layer.fill(Path(ellipseIn: CGRect(x: center.x - r, y: center.y - r, width: r * 2, height: r * 2)), with: .color(color))
                    case .star:
                        let r = p.size
                        layer.fill(Path(ellipseIn: CGRect(x: center.x - r, y: center.y - r, width: r * 2, height: r * 2)), with: .color(color))
                    }
                }
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    /// 花びら（先が少しくぼんだ、丸みのある形）
    static func petal(size s: Double) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: 0, y: s * 0.85))
        path.addCurve(to: CGPoint(x: -s * 0.12, y: -s * 0.9), control1: CGPoint(x: -s * 0.75, y: s * 0.35), control2: CGPoint(x: -s * 0.7, y: -s * 0.75))
        path.addQuadCurve(to: CGPoint(x: s * 0.12, y: -s * 0.9), control: CGPoint(x: 0, y: -s * 0.72))
        path.addCurve(to: CGPoint(x: 0, y: s * 0.85), control1: CGPoint(x: s * 0.7, y: -s * 0.75), control2: CGPoint(x: s * 0.75, y: s * 0.35))
        path.closeSubpath()
        return path
    }

    /// 花びらの真ん中のうっすらした筋
    static func petalVein(size s: Double) -> Path {
        Path(ellipseIn: CGRect(x: -s * 0.05, y: -s * 0.55, width: s * 0.1, height: s * 1.1))
    }
}
