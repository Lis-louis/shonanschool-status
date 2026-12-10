import Foundation

/// AI に聞くで AI が使う「計算」の道具。小さいモデルは計算をまちがえやすいので、式は AI に作らせ、計算はここで行う。
/// Windows 版 windows/src/main/calc.js と同じ規則・同じ答え（試験で確かめる）。NSExpression は使わない（読めない式で落ちるため）。
enum Calc {
    struct Failure: Error, Equatable { var message: String }

    static let maxLength = 500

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
            if "+-*/^%(),".contains(ch) { out.append(.op(ch)); i += 1; continue }
            throw Failure(message: "使えない文字です：\(ch)")
        }
        return out
    }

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

    /// 式を計算する。読めない・計算できないときは Failure
    static func evaluate(_ src: String) throws -> Double {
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
        func expr() throws -> Double {
            var v = try term()
            while let o = peekOp(), o == "+" || o == "-" {
                p += 1
                let r = try term()
                v = o == "+" ? v + r : v - r
            }
            return v
        }
        func term() throws -> Double {
            var v = try unary()
            while true {
                if let o = peekOp(), o == "*" || o == "/" || o == "%" {
                    p += 1
                    let r = try unary()
                    v = o == "*" ? v * r : o == "/" ? v / r : v.truncatingRemainder(dividingBy: r)
                } else if startsAtom() {
                    let r = try unary()
                    v *= r
                } else { return v }
            }
        }
        func unary() throws -> Double {
            if peekOp() == "-" { p += 1; let v = try unary(); return -v }
            if peekOp() == "+" { p += 1; return try unary() }
            return try power()
        }
        func power() throws -> Double {
            let b = try atom()
            if peekOp() == "^" { p += 1; let e = try unary(); return Foundation.pow(b, e) }
            return b
        }
        func atom() throws -> Double {
            guard p < toks.count else { throw Failure(message: "式が途中で終わっています") }
            let k = toks[p]
            switch k {
            case .num(let v): p += 1; return v
            case .op("("): p += 1; let v = try expr(); try take(")"); return v
            case .id(let name):
                p += 1
                if peekOp() == "(" {
                    p += 1
                    var args: [Double] = []
                    if peekOp() != ")" {
                        args.append(try expr())
                        while peekOp() == "," { p += 1; args.append(try expr()) }
                    }
                    try take(")")
                    return try call(name, args)
                }
                switch name.lowercased() {
                case "pi": return .pi
                case "e": return M_E
                default: throw Failure(message: "知らない名前です：\(name)")
                }
            case .op(let c): throw Failure(message: "ここに「\(c)」は書けません")
            }
        }
        let v = try expr()
        if p < toks.count {
            let rest: String = switch toks[p] { case .num(let n): format(n); case .id(let s): s; case .op(let c): String(c) }
            throw Failure(message: "余分なものがあります：\(rest)")
        }
        guard v.isFinite else { throw Failure(message: "答えが数になりません（0 で割った・範囲の外など）") }
        return v
    }

    /// 答えを読みやすい文字に（12 桁まで。ごく小さい誤差は丸める）。JS の format と同じ形
    static func format(_ v: Double) -> String {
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

    /// 道具として呼ばれたときの答え（AI に返す文）
    static func run(_ expression: String) -> String {
        do { return "\(expression.trimmingCharacters(in: .whitespacesAndNewlines)) = \(format(try evaluate(expression)))" }
        catch let e as Failure { return "計算できませんでした：\(e.message)" }
        catch { return "計算できませんでした" }
    }
}
