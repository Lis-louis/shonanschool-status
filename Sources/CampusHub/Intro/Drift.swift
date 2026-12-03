// 鈴 AI（suzu_ai の Sources/SuzuLook）からコピーしたもの。Windows 版は windows/src/renderer/intro.js（同じ時刻・計算）。
import Foundation

// 鈴のアプリ（iPad・Mac）の動きの計算（2026-12-01 Louis：「後ろの鈴は動的に動くと嬉しい」）。
// 花びら（ひらひら裏返る）・光の粒・星の位置。時刻だけから決まる（同じ時刻なら同じ位置。乱数の状態を持たない）。
// 「視差効果を減らす」では動かさない（still）。

public enum Drift {
    /// 0〜1 のばらつき（番号と種から決まる）
    public static func unit(_ index: Int, _ salt: Int) -> Double {
        var x = UInt64(truncatingIfNeeded: index &* 73_856_093 ^ salt &* 19_349_663) &+ 0x9E37_79B9_7F4A_7C15
        x = (x ^ (x >> 30)) &* 0xBF58_476D_1CE4_E5B9
        x = (x ^ (x >> 27)) &* 0x94D0_49BB_1331_11EB
        x ^= x >> 31
        return Double(x % 1_000_000) / 1_000_000
    }

    /// 舞う粒 1 つの様子
    public struct Particle: Equatable, Sendable {
        /// 画面の中の位置（0〜1）
        public var x: Double
        public var y: Double
        /// 大きさ（ポイント）・向き（ラジアン）・濃さ（0〜1）
        public var size: Double
        public var rotation: Double
        public var opacity: Double
        /// 裏返り（-1〜1。花びらがひらひら回って、横に縮んだり裏を見せたりする。ほかの粒は 1）
        public var flip: Double = 1
    }

    public enum Kind: Sendable { case petal, mote, star }

    /// 番号 index の粒の、時刻 t（秒）での様子。花びらはゆっくり落ちて揺れ、光の粒はゆっくり昇り、星はまたたく
    public static func particle(_ kind: Kind, index: Int, time t: Double, still: Bool = false) -> Particle {
        let a = unit(index, 1), b = unit(index, 2), c = unit(index, 3), d = unit(index, 4)
        let time = still ? 0 : t
        switch kind {
        case .petal:
            let period = 14 + 12 * b                       // 画面を落ちきるまでの秒数
            let progress = fract(time / period + c)
            // ひらひら：大きく左右に揺れながら、少し風に流される。揺れに合わせて傾き、くるっと裏返る
            let swing = sin(time * (0.7 + 0.5 * d) + a * 6.28)
            let sway = 0.06 * swing + 0.02 * sin(time * (1.9 + d) + b * 6.28)
            return Particle(x: wrap(a + sway + 0.08 * progress), y: -0.05 + 1.1 * progress, size: 9 + 11 * d,
                            rotation: a * 6.28 + 0.9 * swing + time * (0.15 + 0.25 * b), opacity: 0.45 + 0.45 * c,
                            flip: cos(time * (1.2 + 1.3 * c) + d * 6.28))
        case .mote:
            let period = 22 + 16 * a
            let progress = fract(time / period + b)
            let sway = 0.02 * sin(time * (0.3 + 0.3 * c) + d * 6.28)
            let twinkle = 0.5 + 0.5 * sin(time * (0.8 + c) + a * 6.28)
            return Particle(x: wrap(c + sway), y: 1.05 - 1.1 * progress, size: 2 + 4 * d,
                            rotation: 0, opacity: (0.25 + 0.55 * twinkle) * edgeFade(progress))
        case .star:
            let twinkle = 0.5 + 0.5 * sin(time * (0.6 + 1.4 * c) + d * 6.28)
            return Particle(x: a, y: b, size: 0.8 + 1.8 * d * d, rotation: 0, opacity: still ? 0.6 : 0.2 + 0.8 * twinkle)
        }
    }

    static func fract(_ x: Double) -> Double { x - floor(x) }
    static func wrap(_ x: Double) -> Double { fract(x) }
    /// 端で薄く（現れる・消えるところをなめらかに）
    static func edgeFade(_ p: Double) -> Double { min(1, min(p, 1 - p) * 8) }
}
