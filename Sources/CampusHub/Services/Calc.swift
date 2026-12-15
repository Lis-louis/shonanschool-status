import Foundation

/// AI に聞くで AI が使う「計算」の道具。小さいモデルは計算をまちがえやすいので、式は AI に作らせ、計算はここで行う。
/// Windows 版 windows/src/main/calc.js と同じ規則・同じ答え（同じ例 shared/math-cases.json を両方の試験で確かめる）。
/// NSExpression は使わない（読めない式で落ちるため）。Python なども使わない（学生の Mac に無い・AI が書いたプログラムを動かさない）。
///
/// 微分積分：diff(式, x)（導関数の式）・diff(式, x, a)（微分係数）・integrate(式, x, a, b)（定積分）・limit・sigma・solve
/// 行列：[[1,2],[3,4]]・ベクトル [1,2,3]、det inv transpose trace rank rref linsolve eig charpoly dot cross norm eye
enum Calc {
    struct Failure: Error, Equatable { var message: String }

    static let maxLength = 500
    static let maxSteps = 3_000_000

    /// 全角・×÷−√π・** を、読める形にする
    static func normalize(_ src: String) -> String {
        var s = src.precomposedStringWithCompatibilityMapping
        s = s.replacingOccurrences(of: "[×✕]", with: "*", options: .regularExpression)
            .replacingOccurrences(of: "÷", with: "/")
            .replacingOccurrences(of: "[−–—ー]", with: "-", options: .regularExpression)
            .replacingOccurrences(of: #"√\s*(\d+\.?\d*)"#, with: "sqrt($1)", options: .regularExpression)
            .replacingOccurrences(of: "√", with: "sqrt")
            .replacingOccurrences(of: "π", with: "pi")
            .replacingOccurrences(of: "**", with: "^")
        return s
    }

    enum Token: Equatable { case num(Double), id(String), op(Character) }

    static func tokenize(_ s: String) throws -> [Token] {
        var out: [Token] = []
        let c = Array(s)
        var i = 0
        while i < c.count {
            let ch = c[i]
            if ch.isWhitespace { i += 1; continue }
            if ch.isASCII && (ch.isNumber || (ch == "." && i + 1 < c.count && c[i + 1].isASCII && c[i + 1].isNumber)) {
                var j = i
                while j < c.count && c[j].isASCII && c[j].isNumber { j += 1 }
                if j < c.count && c[j] == "." { j += 1; while j < c.count && c[j].isASCII && c[j].isNumber { j += 1 } }
                if j < c.count && (c[j] == "e" || c[j] == "E") {
                    var k = j + 1
                    if k < c.count && (c[k] == "+" || c[k] == "-") { k += 1 }
                    if k < c.count && c[k].isASCII && c[k].isNumber {
                        while k < c.count && c[k].isASCII && c[k].isNumber { k += 1 }
                        j = k
                    }
                }
                guard let v = Double(String(c[i..<j])) else { throw Failure(message: "数を読めません") }
                out.append(.num(v)); i = j; continue
            }
            if ch.isASCII && (ch.isLetter || ch == "_") {
                var j = i
                while j < c.count && c[j].isASCII && (c[j].isLetter || c[j].isNumber || c[j] == "_") { j += 1 }
                out.append(.id(String(c[i..<j]))); i = j; continue
            }
            if "+-*/^%(),[]".contains(ch) { out.append(.op(ch)); i += 1; continue }
            throw Failure(message: "使えない文字です：\(ch)")
        }
        return out
    }

    // MARK: - 式の木

    indirect enum Node: Equatable, Sendable {
        case num(Double), name(String), neg(Node), op(Character, Node, Node), call(String, [Node]), list([Node])
    }

    static func parse(_ src: String) throws -> Node {
        let s = normalize(src)
        guard !s.trimmingCharacters(in: .whitespaces).isEmpty else { throw Failure(message: "式が空です") }
        guard s.count <= maxLength else { throw Failure(message: "式が長すぎます") }
        let toks = try tokenize(s)
        var p = 0
        func peekOp() -> Character? { if p < toks.count, case .op(let c) = toks[p] { return c }; return nil }
        func startsAtom() -> Bool {
            guard p < toks.count else { return false }
            switch toks[p] { case .num, .id: return true; case .op(let c): return c == "(" }
        }
        func take(_ c: Character) throws {
            guard peekOp() == c else { throw Failure(message: "「\(c)」が足りません") }
            p += 1
        }
        func expr() throws -> Node {
            var v = try term()
            while let o = peekOp(), o == "+" || o == "-" {
                p += 1
                v = .op(o, v, try term())
            }
            return v
        }
        func term() throws -> Node {
            var v = try unary()
            while true {
                if let o = peekOp(), o == "*" || o == "/" || o == "%" {
                    p += 1
                    v = .op(o, v, try unary())
                } else if startsAtom() {
                    v = .op("*", v, try unary())
                } else { return v }
            }
        }
        func unary() throws -> Node {
            if peekOp() == "-" { p += 1; return .neg(try unary()) }
            if peekOp() == "+" { p += 1; return try unary() }
            return try power()
        }
        func power() throws -> Node {
            let b = try atom()
            if peekOp() == "^" { p += 1; return .op("^", b, try unary()) }
            return b
        }
        func atom() throws -> Node {
            guard p < toks.count else { throw Failure(message: "式が途中で終わっています") }
            switch toks[p] {
            case .num(let v): p += 1; return .num(v)
            case .op("("): p += 1; let v = try expr(); try take(")"); return v
            case .op("["):
                p += 1
                var items: [Node] = []
                if peekOp() != "]" {
                    items.append(try expr())
                    while peekOp() == "," { p += 1; items.append(try expr()) }
                }
                try take("]")
                if items.isEmpty { throw Failure(message: "空の [ ] は書けません") }
                return .list(items)
            case .id(let name):
                p += 1
                if peekOp() == "(" {
                    p += 1
                    var args: [Node] = []
                    if peekOp() != ")" {
                        args.append(try expr())
                        while peekOp() == "," { p += 1; args.append(try expr()) }
                    }
                    try take(")")
                    return .call(name, args)
                }
                return .name(name)
            case .op(let c): throw Failure(message: "ここに「\(c)」は書けません")
            }
        }
        let v = try expr()
        if p < toks.count {
            let rest: String = switch toks[p] { case .num(let n): format(n); case .id(let s): s; case .op(let c): String(c) }
            throw Failure(message: "余分なものがあります：\(rest)")
        }
        return v
    }

    // MARK: - 数の関数

    static func fact(_ n: Double) throws -> Double {
        guard n == n.rounded(), n >= 0, n <= 170 else { throw Failure(message: "階乗は 0〜170 の整数だけです") }
        var r = 1.0
        var k = 2.0
        while k <= n { r *= k; k += 1 }
        return r
    }

    private static func rad(_ d: Double) -> Double { d * .pi / 180 }

    /// 分散（ddof 1 は標本：n−1 で割る、0 は母集団：n で割る）
    private static func variance(_ a: [Double], ddof: Int) -> Double {
        let m = a.reduce(0, +) / Double(a.count)
        return a.reduce(0) { $0 + ($1 - m) * ($1 - m) } / Double(a.count - ddof)
    }

    static let funcNames: Set<String> = [
        "sqrt", "cbrt", "abs", "exp", "ln", "log2", "log10", "log", "sin", "cos", "tan", "asin", "acos", "atan",
        "sind", "cosd", "tand", "floor", "ceil", "round", "min", "max", "fact", "sum", "mean", "var", "stdev", "pvar", "pstdev", "ncr", "npr",
    ]
    static let special = ["diff", "integrate", "limit", "sigma", "solve"]
    static let matFuncs = ["det", "inv", "transpose", "trace", "rank", "rref", "linsolve", "eig", "charpoly", "dot", "cross", "norm", "eye"]
    static func isConst(_ name: String) -> Bool { ["pi", "e"].contains(name.lowercased()) }

    /// 関数：引数の数（最小・最大）と中身
    static func call(_ name: String, _ a: [Double]) throws -> Double {
        func need(_ lo: Int, _ hi: Int) throws { if a.count < lo || a.count > hi { throw Failure(message: "\(name) の引数の数がちがいます") } }
        let lower = name.lowercased()
        switch ["ncr": "nCr", "npr": "nPr"][lower] ?? lower {
        case "sqrt": try need(1, 1); return a[0].squareRoot()
        case "cbrt": try need(1, 1); return Foundation.cbrt(a[0])
        case "abs": try need(1, 1); return Swift.abs(a[0])
        case "exp": try need(1, 1); return Foundation.exp(a[0])
        case "ln": try need(1, 1); return Foundation.log(a[0])
        case "log2": try need(1, 1); return Foundation.log2(a[0])
        case "log10": try need(1, 1); return Foundation.log10(a[0])
        case "log": try need(1, 2); return a.count == 1 ? Foundation.log10(a[0]) : Foundation.log(a[0]) / Foundation.log(a[1])
        case "sin": try need(1, 1); return Foundation.sin(a[0])
        case "cos": try need(1, 1); return Foundation.cos(a[0])
        case "tan": try need(1, 1); return Foundation.tan(a[0])
        case "asin": try need(1, 1); return Foundation.asin(a[0])
        case "acos": try need(1, 1); return Foundation.acos(a[0])
        case "atan": try need(1, 1); return Foundation.atan(a[0])
        case "sind": try need(1, 1); return Foundation.sin(rad(a[0]))
        case "cosd": try need(1, 1); return Foundation.cos(rad(a[0]))
        case "tand": try need(1, 1); return Foundation.tan(rad(a[0]))
        case "floor": try need(1, 1); return a[0].rounded(.down)
        case "ceil": try need(1, 1); return a[0].rounded(.up)
        case "round": try need(1, 1); return (a[0] + 0.5).rounded(.down) // JS の Math.round と同じ（0.5 は上へ）
        case "min": try need(1, 20); return a.min()!
        case "max": try need(1, 20); return a.max()!
        case "fact": try need(1, 1); return try fact(a[0])
        case "sum": try need(1, 100); return a.reduce(0, +)
        case "mean": try need(1, 100); return a.reduce(0, +) / Double(a.count)
        case "var": try need(2, 100); return variance(a, ddof: 1)
        case "stdev": try need(2, 100); return variance(a, ddof: 1).squareRoot()
        case "pvar": try need(1, 100); return variance(a, ddof: 0)
        case "pstdev": try need(1, 100); return variance(a, ddof: 0).squareRoot()
        case "nCr": try need(2, 2); return try fact(a[0]) / (fact(a[1]) * fact(a[0] - a[1]))
        case "nPr": try need(2, 2); return try fact(a[0]) / fact(a[0] - a[1])
        default: throw Failure(message: "知らない関数です：\(name)")
        }
    }

    // MARK: - 値（数・行列・文）

    enum Value: Sendable {
        case number(Double)
        /// ベクトルは n×1 の列で持つ（vec）
        case matrix([[Double]], vec: Bool)
        /// ほかの計算には使えない答え（導関数の式・複素数の固有値など）
        case text(String)
    }

    static func num(_ v: Value) throws -> Double {
        switch v {
        case .number(let x): return x
        case .matrix: throw Failure(message: "行列・ベクトルはここでは使えません")
        case .text: throw Failure(message: "この結果は計算に使えません")
        }
    }

    static func checkShape(_ m: [[Double]]) throws {
        let w = m[0].count
        if m.contains(where: { $0.count != w }) { throw Failure(message: "行列の行の長さがそろっていません") }
        if m.count > 10 || w > 10 { throw Failure(message: "行列は 10×10 までです") }
    }

    static func square(_ v: Value) throws -> [[Double]] {
        guard case .matrix(let m, _) = v else { throw Failure(message: "行列を渡してください") }
        guard m.count == m[0].count else { throw Failure(message: "正方行列だけです") }
        return m
    }

    static func scale(_ m: [[Double]]) -> Double { m.flatMap { $0 }.reduce(1) { Swift.max($0, Swift.abs($1)) } }
    static func clean(_ x: Double, _ s: Double) -> Double { Swift.abs(x) < 1e-12 * s ? 0 : x }

    static func matMul(_ am: [[Double]], _ aVec: Bool, _ bm: [[Double]], _ bVec: Bool) throws -> Value {
        var A = am
        let B = bm
        if A[0].count != B.count {
            if aVec && A.count == B.count { A = [A.map { $0[0] }] } // ベクトル × 行列は、ベクトルを横に
            else { throw Failure(message: "行列の積の大きさが合いません（\(A.count)×\(A[0].count) と \(B.count)×\(B[0].count)）") }
        }
        let out = A.map { r in (0..<B[0].count).map { j in r.indices.reduce(0.0) { $0 + r[$1] * B[$1][j] } } }
        return .matrix(out, vec: bVec && out[0].count == 1)
    }

    /// 掃き出し（部分ピボット）。reduced なら行の簡約形まで
    static func eliminate(_ m0: [[Double]], reduced: Bool) -> (m: [[Double]], pivots: [Int], det: Double) {
        var m = m0
        let n = m.count, w = m[0].count, s = scale(m0)
        var det = 1.0, row = 0
        var pivots: [Int] = []
        var c = 0
        while c < w && row < n {
            defer { c += 1 }
            var best = row
            for r in (row + 1)..<Swift.max(row + 1, n) where Swift.abs(m[r][c]) > Swift.abs(m[best][c]) { best = r }
            if Swift.abs(m[best][c]) <= 1e-10 * s { det = 0; continue }
            if best != row { m.swapAt(best, row); det = -det }
            let pv = m[row][c]
            det *= pv
            if reduced { for j in 0..<w { m[row][j] /= pv } }
            for r in (reduced ? 0 : row + 1)..<Swift.max(reduced ? 0 : row + 1, n) where r != row {
                let f = m[r][c] / m[row][c]
                if f != 0 { for j in 0..<w { m[r][j] -= f * m[row][j] } }
            }
            pivots.append(c)
            row += 1
        }
        if pivots.count < Swift.min(n, w) || pivots.count < n { det = 0 }
        return (m.map { $0.map { clean($0, s) } }, pivots, det)
    }

    static func inverse(_ m: [[Double]]) throws -> [[Double]] {
        let n = m.count
        let aug = m.enumerated().map { i, r in r + r.indices.map { j in i == j ? 1.0 : 0.0 } }
        let e = eliminate(aug, reduced: true)
        if e.pivots.count < n || e.pivots[n - 1] != n - 1 { throw Failure(message: "逆行列はありません（行列式が 0）") }
        return e.m.map { Array($0[n...]) }
    }

    /// 固有多項式 det(λE − A) の係数（高い次数から）。Faddeev–LeVerrier
    static func charCoeffs(_ A: [[Double]]) -> [Double] {
        let n = A.count
        var c = [Double](repeating: 0, count: n + 1)
        c[n] = 1
        var M = A.map { $0.map { _ in 0.0 } }
        func times(_ X: [[Double]]) -> [[Double]] {
            A.map { r in (0..<n).map { j in (0..<n).reduce(0.0) { $0 + r[$1] * X[$1][j] } } }
        }
        for k in 1...n {
            let AM0 = times(M)
            M = AM0.enumerated().map { i, r in r.enumerated().map { j, x in x + (i == j ? c[n - k + 1] : 0) } }
            let AM = times(M)
            c[n - k] = -(0..<n).reduce(0.0) { $0 + AM[$1][$1] } / Double(k)
        }
        return c.reversed()
    }

    /// 多項式（高い次数から）の根。Durand–Kerner。近い根（重根）は平均にまとめる
    static func polyRoots(_ coef: [Double]) -> [(re: Double, im: Double)] {
        let n = coef.count - 1
        let a = coef.map { $0 / coef[0] }
        func f(_ zr: Double, _ zi: Double) -> (Double, Double) {
            var r = 1.0, i = 0.0
            for k in stride(from: 1, through: n, by: 1) { let t = r * zr - i * zi + a[k]; i = r * zi + i * zr; r = t }
            return (r, i)
        }
        let R = 1 + a.dropFirst().reduce(0) { Swift.max($0, Swift.abs($1)) }
        var z: [(Double, Double)] = (0..<n).map { k in
            let d = Double(k)
            return ((Foundation.pow(0.4, d) * Foundation.cos(0.9 * d) * 1.3 + 0.1 * d) * R, Foundation.pow(0.9, d) * Foundation.sin(0.9 * d + 0.5) * R)
        }
        for _ in 0..<2000 {
            var moved = 0.0
            for k in 0..<n {
                let (nr, ni) = f(z[k].0, z[k].1)
                var dr = 1.0, di = 0.0
                for j in 0..<n where j != k {
                    let xr = z[k].0 - z[j].0, xi = z[k].1 - z[j].1
                    let t = dr * xr - di * xi; di = dr * xi + di * xr; dr = t
                }
                var den = dr * dr + di * di
                if den == 0 { den = 1e-300 }
                let qr = (nr * dr + ni * di) / den, qi = (ni * dr - nr * di) / den
                z[k] = (z[k].0 - qr, z[k].1 - qi)
                moved = Swift.max(moved, Foundation.hypot(qr, qi))
            }
            if moved < 1e-15 * R { break }
        }
        var used = [Bool](repeating: false, count: n)
        var out: [(re: Double, im: Double)] = []
        for k in 0..<n where !used[k] {
            var grp = [k]
            for j in (k + 1)..<Swift.max(k + 1, n) where !used[j] && Foundation.hypot(z[j].0 - z[k].0, z[j].1 - z[k].1) < 1e-4 * R { grp.append(j) }
            for g in grp { used[g] = true }
            let re = grp.reduce(0.0) { $0 + z[$1].0 } / Double(grp.count), im = grp.reduce(0.0) { $0 + z[$1].1 } / Double(grp.count)
            for _ in grp { out.append((re, Swift.abs(im) < 1e-7 * R ? 0 : im)) } // 実の行列なので、ごく小さい虚部は誤差
        }
        return out.sorted { $0.re != $1.re ? $0.re < $1.re : $0.im > $1.im }
    }

    static func matFunc(_ name: String, _ args: [Value]) throws -> Value {
        func need(_ lo: Int, _ hi: Int? = nil) throws {
            if args.count < lo || args.count > (hi ?? lo) { throw Failure(message: "\(name) の引数の数がちがいます") }
        }
        func matrix(_ v: Value) throws -> ([[Double]], Bool) {
            guard case .matrix(let m, let vec) = v else { throw Failure(message: "行列を渡してください") }
            return (m, vec)
        }
        func vecOf(_ v: Value) throws -> [Double] {
            guard case .matrix(let m, let vec) = v else { throw Failure(message: "\(name) にはベクトルを渡してください") }
            if vec || m[0].count == 1 { return m.map { $0[0] } }
            if m.count == 1 { return m[0] }
            throw Failure(message: "\(name) にはベクトルを渡してください")
        }
        switch name {
        case "det": try need(1); return .number(eliminate(try square(args[0]), reduced: false).det)
        case "inv": try need(1); return .matrix(try inverse(try square(args[0])), vec: false)
        case "transpose":
            try need(1)
            let (m, vec) = try matrix(args[0])
            if vec { return .matrix([m.map { $0[0] }], vec: false) }
            return .matrix((0..<m[0].count).map { j in m.map { $0[j] } }, vec: false)
        case "trace": try need(1); let m = try square(args[0]); return .number(m.indices.reduce(0.0) { $0 + m[$1][$1] })
        case "rank": try need(1); return .number(Double(eliminate(try matrix(args[0]).0, reduced: false).pivots.count))
        case "rref": try need(1); return .matrix(eliminate(try matrix(args[0]).0, reduced: true).m, vec: false)
        case "linsolve":
            try need(2)
            let A = try square(args[0])
            guard case .matrix(let b, let bVec) = args[1], b.count == A.count else {
                throw Failure(message: "linsolve(A, b) の b は、A の行の数と同じ長さのベクトルです")
            }
            let e = eliminate(A.enumerated().map { i, r in r + b[i] }, reduced: true)
            if e.pivots.count < A.count || e.pivots[A.count - 1] != A.count - 1 { throw Failure(message: "解が 1 つに決まりません（rref で調べてください）") }
            return .matrix(e.m.map { Array($0[A.count...]) }, vec: bVec)
        case "charpoly": try need(1); return .text(polyText(charCoeffs(try square(args[0])), "λ"))
        case "eig":
            try need(1)
            let A = try square(args[0])
            if A.count > 6 { throw Failure(message: "固有値は 6×6 までです") }
            let r = polyRoots(charCoeffs(A))
            if r.allSatisfy({ $0.im == 0 }) { return .matrix(r.map { [$0.re] }, vec: true) }
            return .text("[\(r.map { complexText($0.re, $0.im) }.joined(separator: ", "))]")
        case "dot":
            try need(2)
            let a = try vecOf(args[0]), b = try vecOf(args[1])
            if a.count != b.count { throw Failure(message: "dot のベクトルの長さがちがいます") }
            return .number(a.indices.reduce(0.0) { $0 + a[$1] * b[$1] })
        case "cross":
            try need(2)
            let a = try vecOf(args[0]), b = try vecOf(args[1])
            if a.count != 3 || b.count != 3 { throw Failure(message: "cross は 3 次元のベクトルだけです") }
            return .matrix([[a[1] * b[2] - a[2] * b[1]], [a[2] * b[0] - a[0] * b[2]], [a[0] * b[1] - a[1] * b[0]]], vec: true)
        case "norm":
            try need(1)
            guard case .matrix(let m, _) = args[0] else { return .number(Swift.abs(try num(args[0]))) }
            return .number(m.flatMap { $0 }.reduce(0.0) { $0 + $1 * $1 }.squareRoot())
        case "eye":
            try need(1)
            let n = try num(args[0])
            guard n == n.rounded(), n >= 1, n <= 10 else { throw Failure(message: "eye(n) の n は 1〜10 です") }
            let k = Int(n)
            return .matrix((0..<k).map { i in (0..<k).map { j in i == j ? 1.0 : 0.0 } }, vec: false)
        default: throw Failure(message: "知らない関数です：\(name)")
        }
    }

    // MARK: - 計算（木を読む）

    final class Evaluator {
        var steps = 0

        func tick() throws {
            steps += 1
            if steps > Calc.maxSteps { throw Failure(message: "計算が多すぎます（式を分けてください）") }
        }

        func arith(_ o: Character, _ a: Value, _ b: Value) throws -> Value {
            if case .number(let x) = a, case .number(let y) = b {
                switch o {
                case "+": return .number(x + y)
                case "-": return .number(x - y)
                case "*": return .number(x * y)
                case "/": return .number(x / y)
                case "%": return .number(x.truncatingRemainder(dividingBy: y))
                default: return .number(Foundation.pow(x, y))
                }
            }
            if case .text = a { _ = try Calc.num(a) }
            if case .text = b { _ = try Calc.num(b) }
            if o == "+" || o == "-" {
                guard case .matrix(let am, let av) = a, case .matrix(let bm, let bv) = b else { throw Failure(message: "行列と数は足し引きできません") }
                guard am.count == bm.count, am[0].count == bm[0].count else { throw Failure(message: "大きさのちがう行列は足し引きできません") }
                return .matrix(am.indices.map { i in am[i].indices.map { j in o == "+" ? am[i][j] + bm[i][j] : am[i][j] - bm[i][j] } }, vec: av && bv)
            }
            if o == "*" {
                switch (a, b) {
                case (.number(let x), .matrix(let m, let v)): return .matrix(m.map { $0.map { x * $0 } }, vec: v)
                case (.matrix(let m, let v), .number(let y)): return .matrix(m.map { $0.map { $0 * y } }, vec: v)
                case (.matrix(let am, let av), .matrix(let bm, let bv)):
                    if av && bv { throw Failure(message: "ベクトルどうしの積は dot(a, b) か cross(a, b) で書いてください") }
                    return try Calc.matMul(am, av, bm, bv)
                default: break
                }
            }
            if o == "/" {
                guard case .matrix(let m, let v) = a, case .number(let y) = b else { throw Failure(message: "行列では割れません（inv を使ってください）") }
                return .matrix(m.map { $0.map { $0 / y } }, vec: v)
            }
            if o == "^" {
                let m = try Calc.square(a)
                let n = try Calc.num(b)
                guard n == n.rounded(), Swift.abs(n) <= 50 else { throw Failure(message: "行列のべき乗は -50〜50 の整数だけです") }
                let base = try n < 0 ? Calc.inverse(m) : m
                var out: Value = .matrix(m.indices.map { i in m.indices.map { j in i == j ? 1.0 : 0.0 } }, vec: false)
                for _ in 0..<Int(Swift.abs(n)) {
                    guard case .matrix(let om, _) = out else { break }
                    out = try Calc.matMul(om, false, base, false)
                }
                return out
            }
            throw Failure(message: "行列に % は使えません")
        }

        func ev(_ node: Node, _ env: [String: Double] = [:]) throws -> Value {
            try tick()
            switch node {
            case .num(let v): return .number(v)
            case .name(let n):
                if let v = env[n] { return .number(v) }
                switch n.lowercased() {
                case "pi": return .number(.pi)
                case "e": return .number(M_E)
                default: throw Failure(message: "知らない名前です：\(n)")
                }
            case .neg(let a):
                let v = try ev(a, env)
                if case .matrix(let m, let vec) = v { return .matrix(m.map { $0.map { -$0 } }, vec: vec) }
                return .number(try -Calc.num(v))
            case .op(let o, let a, let b): return try arith(o, try ev(a, env), try ev(b, env))
            case .list(let nodes):
                let items = try nodes.map { try ev($0, env) }
                if items.allSatisfy({ if case .matrix = $0 { return true }; return false }) {
                    var m: [[Double]] = []
                    for it in items {
                        guard case .matrix(let r, true) = it else { throw Failure(message: "行列は [[1,2],[3,4]] のように書いてください") }
                        m.append(r.map { $0[0] })
                    }
                    try Calc.checkShape(m)
                    return .matrix(m, vec: false)
                }
                let m = try items.map { [try Calc.num($0)] }
                try Calc.checkShape(m)
                return .matrix(m, vec: true)
            case .call(let f, let argNodes):
                let lower = f.lowercased()
                if Calc.special.contains(lower) { return try special(lower, argNodes, env) }
                let args = try argNodes.map { try ev($0, env) }
                if Calc.matFuncs.contains(lower) { return try Calc.matFunc(lower, args) }
                guard Calc.funcNames.contains(lower) else { throw Failure(message: "知らない関数です：\(f)") }
                return .number(try Calc.call(f, try args.map { try Calc.num($0) }))
            }
        }

        func varName(_ node: Node, _ fname: String) throws -> String {
            guard case .name(let n) = node, !Calc.isConst(n), !Calc.funcNames.contains(n.lowercased()) else {
                throw Failure(message: "\(fname) の 2 番目には変数の名前（x など）を書いてください")
            }
            return n
        }
        func numAt(_ node: Node, _ env: [String: Double], _ x: String, _ v: Double) throws -> Double {
            var e = env
            e[x] = v
            return try Calc.num(try ev(node, e))
        }
        func realNum(_ node: Node, _ env: [String: Double]) throws -> Double {
            let v = try Calc.num(try ev(node, env))
            guard v.isFinite else { throw Failure(message: "範囲の値が数になりません") }
            return v
        }

        func special(_ name: String, _ args: [Node], _ env: [String: Double]) throws -> Value {
            func need(_ lo: Int, _ hi: Int? = nil) throws {
                if args.count < lo || args.count > (hi ?? lo) { throw Failure(message: "\(name) の引数の数がちがいます") }
            }
            switch name {
            case "diff":
                try need(2, 3)
                let x = try varName(args[1], name)
                let d = try Calc.derivative(try Calc.expandDiff(args[0]), x)
                if args.count == 2 { return .text(Calc.show(d)) }
                var e = env
                e[x] = try realNum(args[2], env)
                return .number(try Calc.num(try ev(d, e)))
            case "integrate":
                if args.count == 2 { throw Failure(message: "不定積分は計算できません。定積分 integrate(式, x, 下端, 上端) にするか、原始関数 F を diff(F, x) で確かめてください") }
                try need(4)
                let x = try varName(args[1], name)
                let a = try realNum(args[2], env), b = try realNum(args[3], env)
                let f = try Calc.expandDiff(args[0])
                return .number(try Calc.integrate({ try self.numAt(f, env, x, $0) }, a, b))
            case "limit":
                try need(3)
                let x = try varName(args[1], name)
                let f = try Calc.expandDiff(args[0])
                var inf = 0.0
                if case .name(let n) = args[2], n.lowercased() == "inf" { inf = 1 }
                if case .neg(.name(let n)) = args[2], n.lowercased() == "inf" { inf = -1 }
                if inf != 0 { return .number(try Calc.limitAt({ try self.numAt(f, env, x, inf / $0) }, sides: [1])) }
                let a = try realNum(args[2], env)
                return .number(try Calc.limitAt({ try self.numAt(f, env, x, a + $0) }, sides: [1, -1]))
            case "sigma":
                try need(4)
                let k = try varName(args[1], name)
                let a = try realNum(args[2], env), b = try realNum(args[3], env)
                guard a == a.rounded(), b == b.rounded() else { throw Failure(message: "sigma の範囲は整数です") }
                if b - a > 1e6 { throw Failure(message: "sigma の範囲は 100 万個までです") }
                var s = 0.0
                var i = a
                while i <= b { s += try numAt(args[0], env, k, i); i += 1 }
                return .number(s)
            case "solve":
                try need(2, 4)
                if args.count == 3 { throw Failure(message: "solve の範囲は 下・上 の 2 つを書いてください") }
                let x = try varName(args[1], name)
                let lo = try args.count == 4 ? realNum(args[2], env) : -100
                let hi = try args.count == 4 ? realNum(args[3], env) : 100
                guard hi > lo else { throw Failure(message: "solve の範囲は 下 < 上 にしてください") }
                let f = try Calc.expandDiff(args[0])
                let roots = try Calc.findRoots({ try self.numAt(f, env, x, $0) }, lo, hi)
                if roots.isEmpty { return .text("[]（\(Calc.format(lo))〜\(Calc.format(hi)) に実数解は見つかりませんでした。重解は見つからないことがあります）") }
                return .matrix(roots.map { [$0] }, vec: true)
            default: throw Failure(message: "知らない関数です：\(name)")
            }
        }
    }

    // MARK: - 数値の積分・極限・方程式

    /// 定積分（二重指数型）。a > b なら符号を変える。収まらないときは区間を半分ずつに分ける（6 回まで）
    static func integrate(_ f: (Double) throws -> Double, _ a: Double, _ b: Double) throws -> Double {
        if a == b { return 0 }
        if a > b { return try -integrate(f, b, a) }
        func rec(_ lo: Double, _ hi: Double, _ depth: Int) throws -> Double {
            let (I, d) = try tanhSinh(f, lo, hi)
            let tol = Swift.max(1, Swift.abs(I))
            if d <= 1e-12 * tol { return I }
            if depth >= 6 {
                if d <= 1e-8 * tol { return I }
                throw Failure(message: "積分がうまく計算できませんでした（発散する・とがった点がある）。区間を分けてください")
            }
            let m = (lo + hi) / 2
            return try rec(lo, m, depth + 1) + rec(m, hi, depth + 1)
        }
        return try rec(a, b, 0)
    }

    /// 二重指数型の積分 1 回分（値と、最後の 2 段の差）
    static func tanhSinh(_ f: (Double) throws -> Double, _ a: Double, _ b: Double) throws -> (Double, Double) {
        let c = (a + b) / 2, h = (b - a) / 2
        let tmax = 3.8
        func sample(_ t: Double) throws -> Double {
            let u = (Double.pi / 2) * Foundation.sinh(t)
            let d = Foundation.exp(-u) / Foundation.cosh(u) // 1 − tanh(u)：端までの近さ
            let ch = Foundation.cosh(u)
            let w = (Double.pi / 2) * Foundation.cosh(t) / (ch * ch)
            var s = 0.0
            for x in t == 0 ? [c] : [b - h * d, a + h * d] {
                if x <= a || x >= b { continue }
                let y = try f(x)
                if y.isNaN { throw Failure(message: "積分する式が、範囲の中で数になりません（√ の中が負・log の中が負など）") }
                if y.isFinite { s += y } // 端で ∞ になるところは飛ばす
            }
            return s * w
        }
        var sum = try sample(0), prev = Double.nan, step = 1.0
        var t = step
        while t <= tmax { sum += try sample(t); t += step }
        var I = h * step * sum
        for level in 1...8 {
            step /= 2
            t = step
            while t <= tmax { sum += try sample(t); t += 2 * step }
            prev = I
            I = h * step * sum
            if level >= 3 && Swift.abs(I - prev) <= 1e-12 * Swift.max(1, Swift.abs(I)) { return (I, 0) }
        }
        return (I, Swift.abs(I - prev))
    }

    /// 極限：h → 0 の値を、h を半分ずつにしながら外挿する（Neville）。sides は 1（右から）・-1（左から）
    static func limitAt(_ g: (Double) throws -> Double, sides: [Double]) throws -> Double {
        var vals: [Double] = []
        for sd in sides {
            var hs: [Double] = [], ys: [Double] = []
            for k in 0..<12 {
                let h = sd * 0.1 / Foundation.pow(2, Double(k))
                let y = try g(h)
                guard y.isFinite else { throw Failure(message: "極限が数になりません（発散するかもしれません）") }
                hs.append(h); ys.append(y)
            }
            let last = ys.count - 1
            var best = ys[last], bestErr = Double.infinity
            var T = ys
            for m in 1..<6 {
                var i = last
                while i >= m { T[i] = (hs[i - m] * T[i] - hs[i] * T[i - 1]) / (hs[i - m] - hs[i]); i -= 1 }
                let err = Swift.abs(T[last] - T[last - 1])
                if err < bestErr { bestErr = err; best = T[last] }
            }
            if bestErr > 1e-6 * Swift.max(1, Swift.abs(best)) { throw Failure(message: "極限が決まりません（発散する・振動するかもしれません）") }
            vals.append(best)
        }
        if vals.count == 2 && Swift.abs(vals[0] - vals[1]) > 1e-6 * Swift.max(1, Swift.abs(vals[0])) {
            throw Failure(message: "右からと左からの極限がちがいます（右 \(format(vals[0]))、左 \(format(vals[1]))）")
        }
        return vals.count == 2 ? (vals[0] + vals[1]) / 2 : vals[0]
    }

    /// 式 = 0 の実数解（符号が変わるところを 2 分法で。分母が 0 になるところは外す）
    static func findRoots(_ f: (Double) throws -> Double, _ lo: Double, _ hi: Double) throws -> [Double] {
        let n = 4000
        var out: [Double] = []
        func val(_ x: Double) throws -> Double {
            do { let y = try f(x); return y.isFinite ? y : .nan }
            catch let e as Failure where e.message.contains("計算が多すぎ") { throw e }
            catch { return .nan }
        }
        func push(_ r: Double) { if !out.contains(where: { Swift.abs($0 - r) <= 1e-9 * Swift.max(1, Swift.abs(r)) }) { out.append(r) } }
        var x0 = lo, y0 = try val(lo)
        for i in 1...n {
            let x1 = lo + (hi - lo) * Double(i) / Double(n), y1 = try val(x1)
            if y0 == 0 { push(x0) }
            else if y0.isFinite && y1.isFinite && y0 * y1 < 0 {
                var a = x0, b = x1, fa = y0
                for _ in 0..<200 where b - a > 0 {
                    let m = (a + b) / 2
                    if m == a || m == b { break }
                    let fm = try val(m)
                    if !fm.isFinite { break }
                    if fm == 0 { a = m; b = m; break }
                    if fa * fm < 0 { b = m } else { a = m; fa = fm }
                }
                let r = (a + b) / 2, fr = Swift.abs(try val(r))
                if fr <= 1e-6 * Swift.max(1, Swift.abs(y0), Swift.abs(y1)) { push(r) }
            }
            if out.count >= 20 { break }
            x0 = x1; y0 = y1
        }
        if y0.isFinite && y0 == 0 { push(x0) }
        return out.map { Swift.abs($0) < 1e-12 ? 0 : $0 }.sorted()
    }

    // MARK: - 式の微分（記号のまま）

    static func has(_ n: Node, _ x: String) -> Bool {
        switch n {
        case .name(let v): return v == x
        case .num: return false
        case .neg(let a): return has(a, x)
        case .op(_, let a, let b): return has(a, x) || has(b, x)
        case .call(_, let args): return args.contains { has($0, x) }
        case .list(let items): return items.contains { has($0, x) }
        }
    }
    static func isNum(_ n: Node, _ v: Double) -> Bool { if case .num(let x) = n { return x == v }; return false }
    static func gcd(_ a0: Double, _ b0: Double) -> Double {
        var a = Swift.abs(a0), b = Swift.abs(b0)
        while b != 0 { (a, b) = (b, a.truncatingRemainder(dividingBy: b)) }
        return a
    }
    /// 分数を約分する（分母は正）
    static func reduce(_ p0: Double, _ q0: Double) -> (Double, Double) {
        var p = p0, q = q0
        if q < 0 { p = -p; q = -q }
        var g = gcd(p, q)
        if g == 0 { g = 1 }
        return (p / g, q / g)
    }

    /// 整数の分数で書ける数の木なら（分子, 分母）
    static func ratOf(_ n: Node) -> (Double, Double)? {
        switch n {
        case .num(let v): return v == v.rounded() && Swift.abs(v) < 1e12 ? (v, 1) : nil
        case .neg(let a): return ratOf(a).map { (-$0.0, $0.1) }
        case .op(let o, let a, let b) where "+-*/".contains(o):
            guard let x = ratOf(a), let y = ratOf(b) else { return nil }
            var p: Double, q: Double
            switch o {
            case "+": p = x.0 * y.1 + y.0 * x.1; q = x.1 * y.1
            case "-": p = x.0 * y.1 - y.0 * x.1; q = x.1 * y.1
            case "*": p = x.0 * y.0; q = x.1 * y.1
            default: if y.0 == 0 { return nil }; p = x.0 * y.1; q = x.1 * y.0
            }
            (p, q) = reduce(p, q)
            return Swift.abs(p) < 1e12 && q < 1e12 ? (p, q) : nil
        default: return nil
        }
    }
    static func ratNode(_ r: (Double, Double)) -> Node {
        let (p, q) = r
        let a: Node = q == 1 ? .num(Swift.abs(p)) : .op("/", .num(Swift.abs(p)), .num(q))
        return p < 0 ? .neg(a) : a
    }

    /// 掛け算の残りどうしをつなぐ（x と 1/y → x/y）
    static func joinMul(_ xa: Node?, _ xb: Node?) -> Node? {
        guard let xa else { return xb }
        guard let xb else { return xa }
        switch (xa, xb) {
        case (.op("/", let aa, let ab), .op("/", let ba, let bb)):
            return .op("/", joinMul(isNum(aa, 1) ? nil : aa, isNum(ba, 1) ? nil : ba) ?? .num(1), .op("*", ab, bb))
        case (_, .op("/", let ba, let bb)):
            return .op("/", isNum(ba, 1) ? xa : .op("*", xa, ba), bb)
        case (.op("/", let aa, let ab), _):
            return .op("/", isNum(aa, 1) ? xb : .op("*", aa, xb), ab)
        default:
            return .op("*", xa, xb)
        }
    }
    /// 割り算の残りどうしをつなぐ（同じものは消す）
    static func joinDiv(_ xa: Node?, _ xb: Node?) -> Node? {
        guard let xb else { return xa }
        if let xa, xa == xb { return nil }
        return .op("/", xa ?? .num(1), xb)
    }

    /// 係数と残り（2*x → (2/1, x)、x/3 → (1/3, x)、5 → (5/1, nil)）
    static func coefOf(_ n: Node) -> ((Double, Double), Node?) {
        if let r = ratOf(n) { return (r, nil) }
        if case .neg(let a) = n { let (c, rest) = coefOf(a); return ((-c.0, c.1), rest) }
        if case .op(let o, let a, let b) = n, o == "*" || o == "/" {
            let (ca, xa) = coefOf(a), (cb, xb) = coefOf(b)
            if o == "*" { return (reduce(ca.0 * cb.0, ca.1 * cb.1), joinMul(xa, xb)) }
            if cb.0 != 0 { return (reduce(ca.0 * cb.1, ca.1 * cb.0), joinDiv(xa, xb)) }
        }
        return ((1, 1), n)
    }
    /// 係数 p/q と残りから式を作る
    static func withCoef(_ c: (Double, Double), _ rest: Node?) -> Node {
        let (p, q) = reduce(c.0, c.1)
        guard let rest, p != 0 else { return ratNode((p, q)) }
        let ap = Swift.abs(p)
        var top = rest
        var bottom: Node?
        if case .op("/", let a, let b) = rest { top = a; bottom = b }
        if ap != 1 { top = isNum(top, 1) ? .num(ap) : .op("*", .num(ap), top) }
        if q != 1 { bottom = bottom.map { Node.op("*", .num(q), $0) } ?? .num(q) }
        let body: Node = bottom.map { Node.op("/", top, $0) } ?? top
        return p < 0 ? .neg(body) : body
    }

    static func neg(_ a: Node) -> Node {
        if let r = ratOf(a) { return ratNode((-r.0, r.1)) }
        if case .neg(let x) = a { return x }
        return .neg(a)
    }
    static func add(_ a: Node, _ b: Node) -> Node {
        let ra = ratOf(a), rb = ratOf(b)
        if let ra, let rb { return ratNode(reduce(ra.0 * rb.1 + rb.0 * ra.1, ra.1 * rb.1)) }
        if let ra, ra.0 == 0 { return b }
        if let rb, rb.0 == 0 { return a }
        if case .neg(let x) = b { return sub(a, x) }
        if let rb, rb.0 < 0 { return sub(a, ratNode((-rb.0, rb.1))) }
        return .op("+", a, b)
    }
    static func sub(_ a: Node, _ b: Node) -> Node {
        let ra = ratOf(a), rb = ratOf(b)
        if let ra, let rb { return ratNode(reduce(ra.0 * rb.1 - rb.0 * ra.1, ra.1 * rb.1)) }
        if let rb, rb.0 == 0 { return a }
        if let ra, ra.0 == 0 { return neg(b) }
        if a == b { return .num(0) }
        if case .neg(let x) = b { return add(a, x) }
        return .op("-", a, b)
    }
    static func mul(_ a: Node, _ b: Node) -> Node {
        let (ca, xa) = coefOf(a), (cb, xb) = coefOf(b)
        return withCoef((ca.0 * cb.0, ca.1 * cb.1), joinMul(xa, xb))
    }
    static func div(_ a: Node, _ b: Node) -> Node {
        let (ca, xa) = coefOf(a), (cb, xb) = coefOf(b)
        if cb.0 == 0 { return .op("/", a, b) }
        return withCoef((ca.0 * cb.1, ca.1 * cb.0), joinDiv(xa, xb))
    }
    static func pow(_ a: Node, _ b: Node) -> Node {
        let rb = ratOf(b)
        if let rb, rb.0 == 0 { return .num(1) }
        if let rb, rb.0 == rb.1 { return a }
        if isNum(a, 1) { return .num(1) }
        // (u^r)^n → u^(r·n)（n が整数のときだけ）
        if let rb, rb.1 == 1, case .op("^", let base, let e) = a, let ra = ratOf(e) {
            return pow(base, ratNode(reduce(ra.0 * rb.0, ra.1)))
        }
        return .op("^", a, b)
    }
    static func fn(_ f: String, _ args: Node...) -> Node { .call(f, args) }
    static let piNode: Node = .name("pi")

    /// 式の中の diff(式, x)（2 つの引数）を、導関数の式に置きかえる
    static func expandDiff(_ n: Node) throws -> Node {
        switch n {
        case .neg(let a): return .neg(try expandDiff(a))
        case .op(let o, let a, let b): return .op(o, try expandDiff(a), try expandDiff(b))
        case .list(let items): return .list(try items.map(expandDiff))
        case .call(let f, let args0):
            let args = try args0.map(expandDiff)
            if f.lowercased() == "diff", args.count == 2, case .name(let x) = args[1] { return try derivative(args[0], x) }
            return .call(f, args)
        default: return n
        }
    }

    static func derivative(_ n: Node, _ x: String) throws -> Node {
        if !has(n, x) { return .num(0) }
        switch n {
        case .name: return .num(1)
        case .neg(let a): return neg(try derivative(a, x))
        case .op(let o, let a, let b):
            func da() throws -> Node { try derivative(a, x) }
            func db() throws -> Node { try derivative(b, x) }
            switch o {
            case "+": return add(try da(), try db())
            case "-": return sub(try da(), try db())
            case "*":
                if !has(a, x) { return mul(a, try db()) }
                if !has(b, x) { return mul(try da(), b) }
                return add(mul(try da(), b), mul(a, try db())) // 積の微分
            case "/":
                if !has(b, x) { return div(try da(), b) }
                if !has(a, x) { return neg(div(mul(a, try db()), pow(b, .num(2)))) }
                return div(sub(mul(try da(), b), mul(a, try db())), pow(b, .num(2))) // 商の微分
            case "^":
                if !has(b, x) { return mul(mul(b, pow(a, sub(b, .num(1)))), try da()) }
                if !has(a, x) {
                    if case .name("e") = a { return mul(n, try db()) }
                    return mul(mul(n, fn("ln", a)), try db())
                }
                return mul(n, add(mul(try db(), fn("ln", a)), div(mul(b, try da()), a)))
            default: throw Failure(message: "\(o) は微分できません")
            }
        case .call(let f, let args):
            let u = args[0]
            if args.dropFirst().contains(where: { has($0, x) }) { throw Failure(message: "\(f) は微分できません") }
            let du = try derivative(u, x)
            let outer: Node
            switch f.lowercased() {
            case "sin": outer = fn("cos", u)
            case "cos": outer = neg(fn("sin", u))
            case "tan": outer = div(.num(1), pow(fn("cos", u), .num(2)))
            case "exp": outer = fn("exp", u)
            case "ln": outer = div(.num(1), u)
            case "log": outer = div(.num(1), mul(u, fn("ln", args.count > 1 ? args[1] : .num(10))))
            case "log10": outer = div(.num(1), mul(u, fn("ln", .num(10))))
            case "log2": outer = div(.num(1), mul(u, fn("ln", .num(2))))
            case "sqrt": outer = div(.num(1), mul(.num(2), fn("sqrt", u)))
            case "cbrt": outer = div(.num(1), mul(.num(3), pow(fn("cbrt", u), .num(2))))
            case "abs": outer = div(u, fn("abs", u))
            case "asin": outer = div(.num(1), fn("sqrt", sub(.num(1), pow(u, .num(2)))))
            case "acos": outer = neg(div(.num(1), fn("sqrt", sub(.num(1), pow(u, .num(2))))))
            case "atan": outer = div(.num(1), add(.num(1), pow(u, .num(2))))
            case "sind": outer = mul(div(piNode, .num(180)), fn("cosd", u))
            case "cosd": outer = neg(mul(div(piNode, .num(180)), fn("sind", u)))
            case "tand": outer = div(div(piNode, .num(180)), pow(fn("cosd", u), .num(2)))
            default: throw Failure(message: "\(f) は微分できません")
            }
            return mul(outer, du) // 合成関数の微分：外の微分 × 中の微分
        default: throw Failure(message: "この式は微分できません")
        }
    }

    /// 式を文字にする（calc でそのまま読める形）。ctx：0 ふつう、1 足し算の右・掛け算の中、2 割り算の右、3 べき乗
    static func show(_ n: Node, _ ctx: Int = 0) -> String {
        func wrap(_ s: String, _ need: Bool) -> String { need ? "(\(s))" : s }
        switch n {
        case .num(let v): return wrap(format(v), v < 0 && ctx >= 1)
        case .name(let v): return v
        case .call(let f, let args): return "\(f)(\(args.map { show($0) }.joined(separator: ", ")))"
        case .list(let items): return "[\(items.map { show($0) }.joined(separator: ", "))]"
        case .neg(let a): return wrap("-\(show(a, 1))", ctx >= 1)
        case .op(let o, let a, let b):
            switch o {
            case "+": return wrap("\(show(a, 0)) + \(show(b, 0))", ctx >= 1)
            case "-": return wrap("\(show(a, 0)) - \(show(b, 1))", ctx >= 1)
            case "/": return wrap("\(show(a, 1))/\(show(b, 2))", ctx >= 2)
            case "^": return wrap("\(show(a, 3))^\(show(b, 3))", ctx >= 3)
            default: return wrap("\(show(a, 1))\(o)\(show(b, 1))", ctx >= 2)
            }
        }
    }

    // MARK: - 答えの書き方

    /// 答えを読みやすい文字に（12 桁まで。ごく小さい誤差は丸める）。JS の format と同じ形
    static func format(_ v: Double) -> String {
        if v == 0 { return "0" }
        if v == v.rounded(), Swift.abs(v) < 1e15 { return String(format: "%.0f", v) }
        let r = Double(String(format: "%.12g", v)) ?? v
        if Swift.abs(r) >= 1e15 || (r != 0 && Swift.abs(r) < 1e-6) {
            var m = String(format: "%.10e", r) // 1.2345000000e-07
            let parts = m.split(separator: "e")
            var mant = String(parts[0])
            if mant.contains(".") { while mant.hasSuffix("0") { mant.removeLast() }; if mant.hasSuffix(".") { mant.removeLast() } }
            let ex = Int(parts[1]) ?? 0
            m = "\(mant)e\(ex >= 0 ? "+" : "-")\(Swift.abs(ex))"
            return m
        }
        if r == r.rounded() { return String(format: "%.0f", r) }
        var t = String(format: "%.12g", r)
        if t.contains("e") {
            t = String(format: "%.15f", r)
            while t.hasSuffix("0") { t.removeLast() }
            if t.hasSuffix(".") { t.removeLast() }
        }
        return t
    }

    /// 分母が maxQ までの分数で近い（相対 1e-9）なら（分子, 分母）。連分数で探す
    static func ratApprox(_ v: Double, _ maxQ: Double) -> (Double, Double)? {
        guard v.isFinite else { return nil }
        let x = Swift.abs(v), sign: Double = v < 0 ? -1 : 1
        var h0 = 0.0, h1 = 1.0, k0 = 1.0, k1 = 0.0, y = x
        for _ in 0..<40 {
            let a = y.rounded(.down)
            let h2 = a * h1 + h0, k2 = a * k1 + k0
            if k2 > maxQ || h2 > 1e9 { return nil }
            h0 = h1; h1 = h2; k0 = k1; k1 = k2
            if Swift.abs(x - h1 / k1) <= 1e-9 * Swift.max(1, x) { return (sign * h1, k1) }
            let fr = y - a
            if fr < 1e-12 { return nil }
            y = 1 / fr
        }
        return nil
    }

    static let sqrts: [Double] = [2, 3, 5, 6, 7, 10, 11, 13, 14, 15, 17, 19, 21, 22, 23, 26, 29, 30, 31, 33, 34, 35, 37, 38, 39, 41, 42, 43, 46, 47]
    static func int(_ v: Double) -> String { String(format: "%.0f", v) }
    /// 係数（p/q）× 記号 の書き方
    static func coefText(_ c: (Double, Double), _ sym: String) -> String {
        "\(c.0 < 0 ? "-" : "")\(Swift.abs(c.0) == 1 ? "" : int(Swift.abs(c.0)))\(sym)\(c.1 == 1 ? "" : "/\(int(c.1))")"
    }

    /// 分数・根号・π・e・ln などで書けそうなら、その書き方
    static func nice(_ v: Double) -> String? {
        guard v.isFinite, v != 0, Swift.abs(v) <= 1e9, Swift.abs(v) >= 1e-9 else { return nil }
        if let r = ratApprox(v, 1000) { return r.1 == 1 ? nil : "\(int(r.0))/\(int(r.1))" }
        for k in sqrts { if let c = ratApprox(v / k.squareRoot(), 100) { return coefText(c, "√\(int(k))") } }
        if let c = ratApprox(v / .pi, 100) { return coefText(c, "π") }
        if let c = ratApprox(v / M_E, 100) { return coefText(c, "e") }
        if let c = ratApprox(v * M_E, 100) { return "\(int(c.0))/\(c.1 == 1 ? "" : int(c.1))e" }
        for k in [2.0, 3, 5, 10] { if let c = ratApprox(v / Foundation.log(k), 100) { return coefText(c, "ln\(int(k))") } }
        for k in sqrts {
            for q in 1...12 {
                for b in 1...12 {
                    for sb in [1.0, -1.0] {
                        let a = v * Double(q) - sb * Double(b) * k.squareRoot()
                        let ai = (a + 0.5).rounded(.down)
                        if ai == 0 || Swift.abs(a - ai) > 1e-9 * Swift.max(1, Swift.abs(a)) { continue }
                        if gcd(gcd(ai, Double(b)), Double(q)) != 1 { continue }
                        let body = "\(int(ai)) \(sb > 0 ? "+" : "-") \(b == 1 ? "" : String(b))√\(int(k))"
                        return q == 1 ? body : "(\(body))/\(q)"
                    }
                }
            }
        }
        return nil
    }

    /// 行列・ベクトルの 1 つの数（分数で書けるなら分数）
    static func entryText(_ v: Double) -> String {
        let f = format(v)
        if f.range(of: #"^-?\d+$"#, options: .regularExpression) != nil { return f }
        return nice(v) ?? f
    }
    static func complexText(_ re0: Double, _ im: Double) -> String {
        let r = Swift.abs(re0) < 1e-12 ? 0 : re0
        let i = Swift.abs(im)
        let it = i == 1 ? "i" : "\(entryText(i))i"
        return r == 0 ? "\(im < 0 ? "-" : "")\(it)" : "\(entryText(r)) \(im < 0 ? "-" : "+") \(it)"
    }
    /// 多項式（高い次数から）の文
    static func polyText(_ c: [Double], _ v: String) -> String {
        let n = c.count - 1
        let big = c.reduce(1) { Swift.max($0, Swift.abs($1)) }
        var parts: [String] = []
        for (i, a0) in c.enumerated() {
            let a = Swift.abs(a0) < 1e-12 * big ? 0 : a0
            if a == 0 { continue }
            let d = n - i
            let mag = entryText(Swift.abs(a))
            let term = d == 0 ? mag : "\(mag == "1" ? "" : mag)\(v)\(d == 1 ? "" : "^\(d)")"
            parts.append(parts.isEmpty ? "\(a < 0 ? "-" : "")\(term)" : "\(a < 0 ? "-" : "+") \(term)")
        }
        return parts.isEmpty ? "0" : parts.joined(separator: " ")
    }

    static func valueText(_ v: Value) throws -> String {
        switch v {
        case .number(let x):
            guard x.isFinite else { throw Failure(message: "答えが数になりません（0 で割った・範囲の外など）") }
            let f = format(x)
            if let n = nice(x), n != f { return "\(f)（= \(n)）" }
            return f
        case .matrix(let m, let vec):
            if m.flatMap({ $0 }).contains(where: { !$0.isFinite }) { throw Failure(message: "答えが数になりません（0 で割った・範囲の外など）") }
            if vec { return "[\(m.map { entryText($0[0]) }.joined(separator: ", "))]" }
            return "[\(m.map { "[\($0.map(entryText).joined(separator: ", "))]" }.joined(separator: ", "))]"
        case .text(let t): return t
        }
    }

    /// 式を計算する。答えは数。読めない・計算できない・数でない（行列など）ときは Failure
    static func evaluate(_ src: String) throws -> Double {
        let v = try Evaluator().ev(try parse(src))
        switch v {
        case .number(let x):
            guard x.isFinite else { throw Failure(message: "答えが数になりません（0 で割った・範囲の外など）") }
            return x
        case .matrix: throw Failure(message: "答えが行列・ベクトルです")
        case .text: throw Failure(message: "答えが数ではありません")
        }
    }

    /// 道具として呼ばれたときの答え（AI に返す文）
    static func run(_ expression: String) -> String {
        do { return "\(expression.trimmingCharacters(in: .whitespacesAndNewlines)) = \(try valueText(try Evaluator().ev(try parse(expression))))" }
        catch let e as Failure { return "計算できませんでした：\(e.message)" }
        catch { return "計算できませんでした" }
    }
}
