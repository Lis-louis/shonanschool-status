import Foundation

/// AI に聞くで AI が使う道具（いまは「計算」だけ）と、道具を使いながら答えてもらうやりとり。
/// Windows 版 windows/src/main/assist-tools.js と同じ動き・同じ文（試験：AssistToolsTests）。道具はキャンパスハブの中で動かす。
enum AssistTools {
    static let maxRounds = 6 // 道具を呼ぶ回数の上限

    /// API に渡す道具の定義（OpenAI の形。Windows 版 calc.js の TOOL と同じ）
    nonisolated(unsafe) static let calcTool: [String: Any] = [
        "type": "function",
        "function": [
            "name": "calc",
            "description": "数式を正確に計算する。四則（+ - * /）、べき乗 ^、かっこ、sqrt・ln（自然対数）・log（常用対数）・sin（ラジアン）・sind（度）・fact・nCr・mean・stdev（標本）など。微分 diff(式, x)・微分係数 diff(式, x, a)・定積分 integrate(式, x, 下端, 上端)・極限 limit(式, x, a)・和 sigma(式, k, 1, n)・方程式の解 solve(式, x)、行列 [[1,2],[3,4]] と det・inv・rank・rref・eig・charpoly・linsolve も使える。数値の計算は暗算せず、必ずこれを使う。",
            "parameters": [
                "type": "object",
                "properties": ["expression": ["type": "string", "description": "計算する式（例：3.7^3*0.17、diff((x^3+3x+5)^3, x, 0)、integrate(sin(x)^3, x, 0, pi/2)、det([[1,2],[3,4]])）"]],
                "required": ["expression"],
            ] as [String: Any],
        ] as [String: Any],
    ]
    static var tools: [[String: Any]] { [calcTool] }

    /// 少しずつ届く道具の呼び出しをつなげる（index ごとに id・名前・引数の切れ端）
    final class Collector: @unchecked Sendable {
        struct Call: Equatable { var id = ""; var name = ""; var arguments = "" }
        private(set) var calls: [Int: Call] = [:]
        func add(_ deltas: [[String: Any]]) {
            for (n, t) in deltas.enumerated() {
                let i = (t["index"] as? Int) ?? n
                var cur = calls[i] ?? Call()
                if let id = t["id"] as? String, !id.isEmpty { cur.id = id }
                let f = t["function"] as? [String: Any]
                if let name = f?["name"] as? String { cur.name += name }
                if let a = f?["arguments"] as? String { cur.arguments += a }
                calls[i] = cur
            }
        }
        var list: [Call] { calls.keys.sorted().compactMap { calls[$0] }.filter { !$0.name.isEmpty } }
    }

    /// 道具の呼び出しを 1 つ動かして、AI に返す文を作る
    static func run(name: String, arguments: String) -> String {
        guard name == "calc" else { return "その道具はありません：\(name)" }
        let args = (try? JSONSerialization.jsonObject(with: Data((arguments.isEmpty ? "{}" : arguments).utf8))) as? [String: Any]
        guard let e = args?["expression"] as? String else { return "計算できませんでした：式（expression）がありません" }
        return Calc.run(e)
    }

    static func expression(_ arguments: String) -> String {
        ((try? JSONSerialization.jsonObject(with: Data((arguments.isEmpty ? "{}" : arguments).utf8))) as? [String: Any])?["expression"] as? String ?? ""
    }

    /// 数式の印（$ と \text{…}）を外す。AI が LaTeX で書いたときも読めるように
    static func plainMath(_ text: String) -> String {
        text.replacingOccurrences(of: "$", with: "")
            .replacingOccurrences(of: #"\\text\{([^}]*)\}"#, with: "$1", options: .regularExpression)
    }

    /// 文の中に書かれた「calc(式)」を取り出す（小さいモデルは、道具を呼ぶ代わりに文で書くことが多い）
    static func textCalls(_ text: String) -> [String] {
        var out: [String] = []
        let c = Array(plainMath(text))
        var i = 0
        while i < c.count, out.count < 8 {
            // 「calc」＋空白＋「(」を探す
            guard i + 4 <= c.count, String(c[i..<(i + 4)]) == "calc" else { i += 1; continue }
            var j = i + 4
            while j < c.count, c[j].isWhitespace { j += 1 }
            guard j < c.count, c[j] == "(" else { i += 1; continue }
            var depth = 1
            var k = j + 1
            let start = k
            while k < c.count, depth > 0 {
                if c[k] == "(" { depth += 1 } else if c[k] == ")" { depth -= 1 }
                k += 1
            }
            if depth != 0 { break }
            var e = String(c[start..<(k - 1)]).trimmingCharacters(in: .whitespaces)
            e = e.replacingOccurrences(of: #"^["'`]|["'`]$"#, with: "", options: .regularExpression)
                .replacingOccurrences(of: #"^expression\s*[:=]\s*"#, with: "", options: .regularExpression)
            if !e.isEmpty { out.append(e) }
            i = k
        }
        return out
    }

    /// 式だけが書かれた行を取り出す（小さいモデルは、答えの代わりに「(1 - 0.03)^20」のような式だけを書くことがある）。
    /// 演算子と数を含み、計算の道具で計算できる行だけ。Windows 版 bareExprs と同じ規則
    static func bareExprs(_ text: String) -> [String] {
        var out: [String] = []
        for raw in text.components(separatedBy: "\n") {
            let l = plainMath(raw)
                .replacingOccurrences(of: #"^\s*(?:(?:[-*・]|\d+[.)．])\s+)?"#, with: "", options: .regularExpression)
                .replacingOccurrences(of: #"^[^=：:]{0,12}[：:]\s*"#, with: "", options: .regularExpression)
                .replacingOccurrences(of: #"^[A-Za-zα-ω]\s*=\s*"#, with: "", options: .regularExpression) // 「f = 式」の f = も外す
                .replacingOccurrences(of: #"\s*=\s*[?？]?\s*$"#, with: "", options: .regularExpression)
                .trimmingCharacters(in: .whitespaces)
            let ops = l.hasPrefix("-") ? String(l.dropFirst()) : l
            guard !l.isEmpty, l.count <= 200, l.range(of: #"\d"#, options: .regularExpression) != nil,
                  ops.range(of: #"[-+*/^×÷%(]"#, options: .regularExpression) != nil else { continue }
            if l.range(of: "[ぁ-んァ-ヶ一-龠]", options: .regularExpression) != nil || l.contains("=") { continue }
            // 日付（2024-12-10）・分数や月日（1/3・12/15）・範囲（3-5）は、そのままの答えなので計算しない
            if l.range(of: #"^\d+(\.\d+)?\s*[-/]\s*\d+(\.\d+)?$"#, options: .regularExpression) != nil
                || l.range(of: #"^\d{4}-\d{1,2}-\d{1,2}$"#, options: .regularExpression) != nil { continue }
            if (try? Calc.evaluate(l)) != nil { out.append(l) }
            if out.count >= 4 { break }
        }
        return out
    }

    struct Wrong: Equatable { var expr: String; var stated: String; var actual: String }

    /// 答えの中の「式 = 数」を確かめ、計算がまちがっているものを返す（Windows 版 wrongEquations と同じ規則）。
    /// 書かれた桁で丸めた差は許す。「約」「…」は少し広く許す。三角関数は度とラジアンの取りちがえがあるので確かめない
    static func wrongEquations(_ text: String) -> [Wrong] {
        var out: [Wrong] = []
        func first(_ pattern: String, in s: String) -> [String?]? {
            guard let re = try? NSRegularExpression(pattern: pattern),
                  let m = re.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) else { return nil }
            return (0..<m.numberOfRanges).map { Range(m.range(at: $0), in: s).map { String(s[$0]) } }
        }
        for raw in plainMath(text).precomposedStringWithCompatibilityMapping.components(separatedBy: "\n") {
            let parts = raw.components(separatedBy: "=")
            var i = 0
            while i + 1 < parts.count, out.count < 4 {
                defer { i += 1 }
                let tail = first(#"[0-9A-Za-z_.+\-*/^()%,\s√π×÷]+$"#, in: parts[i])?[0] ?? ""
                let lhs = tail.replacingOccurrences(of: #"^[\s+*/^,]+"#, with: "", options: .regularExpression).trimmingCharacters(in: .whitespaces)
                guard let num = first(#"^\s*(約|およそ|≒)?\s*(-?\d[\d,]*(?:\.(\d+))?)\s*(\.\.\.|…)?"#, in: parts[i + 1]),
                      !lhs.isEmpty, lhs.range(of: #"\d"#, options: .regularExpression) != nil,
                      (lhs.hasPrefix("-") ? String(lhs.dropFirst()) : lhs).range(of: #"[-+*/^×÷%(]"#, options: .regularExpression) != nil,
                      lhs.range(of: #"\b(?:a?sin|a?cos|a?tan)\s*\("#, options: [.regularExpression, .caseInsensitive]) == nil,
                      let actual = try? Calc.evaluate(lhs),
                      let stated = Double((num[2] ?? "").replacingOccurrences(of: ",", with: "")) else { continue }
                let digits = num[3]?.count ?? 0
                let loose = num[1] != nil || num[4] != nil
                let step = pow(10.0, -Double(digits))
                let tol = Swift.max((loose ? 1 : 0.5) * step * 1.001, Swift.abs(actual) * (loose ? 0.02 : 1e-6))
                if Swift.abs(actual - stated) > tol {
                    out.append(Wrong(expr: lhs, stated: (num[0] ?? "").trimmingCharacters(in: .whitespaces), actual: Calc.format(actual)))
                }
            }
        }
        return out
    }

    /// まちがった計算を直してもらう頼み
    static func wrongReply(_ wrong: [Wrong]) -> String {
        "次の計算がまちがっていました（アプリで計算し直しました）：\n\(wrong.map { "\($0.expr) = \($0.actual)（「\($0.stated)」と書いていました）" }.joined(separator: "\n"))\n正しい結果を使って、はじめの指示の形で答え直してください。"
    }

    /// 文で書かれた計算を、道具の結果として返すときの頼み
    static func textCallReply(_ results: [String]) -> String {
        "calc の結果：\n\(results.joined(separator: "\n"))\nこの結果を使って、はじめの指示の形で答えてください（calc(…) はもう書かない）。"
    }

    /// 道具を使いながら答えてもらう。once は 1 回聞いて (本文, 道具の呼び出し) を返す。onCall(計算の結果) は道具を使うたびに呼ぶ。返すのは最後の答えの文
    @MainActor
    static func loop(_ start: [[String: Any]],
                     once: @MainActor ([[String: Any]]) async throws -> (content: String, calls: [Collector.Call]),
                     onCall: @MainActor (String) -> Void = { _ in }) async throws -> String {
        var messages = start
        var text = ""
        for round in 0...maxRounds {
            let r = try await once(messages)
            text = r.content
            if round == maxRounds { return text }
            if r.calls.isEmpty {
                // 道具を呼ばずに「calc(式)」と文で書いたときは、ここで計算して返し、続きを書いてもらう
                // 式だけを書いて終わったときも同じ（1 回目だけ。結果を返したあとにまた式が出ても、そのまま答えにする）
                var exprs = textCalls(text)
                if exprs.isEmpty, round == 0 { exprs = bareExprs(text) }
                if exprs.isEmpty {
                    // 「式 = 数」の計算がまちがっていたら、正しい結果を返して答え直してもらう（2 回まで）
                    let wrong = round < 2 ? wrongEquations(text) : []
                    if wrong.isEmpty { return text }
                    wrong.forEach { onCall("\($0.expr) = \($0.actual)") }
                    messages.append(["role": "assistant", "content": text])
                    messages.append(["role": "user", "content": wrongReply(wrong)])
                    continue
                }
                let results = exprs.map(Calc.run)
                results.forEach(onCall)
                messages.append(["role": "assistant", "content": text])
                messages.append(["role": "user", "content": textCallReply(results)])
                continue
            }
            let calls = r.calls.enumerated().map { i, c in (id: c.id.isEmpty ? "call_\(round)_\(i)" : c.id, call: c) }
            messages.append([
                "role": "assistant", "content": text,
                "tool_calls": calls.map { ["id": $0.id, "type": "function", "function": ["name": $0.call.name, "arguments": $0.call.arguments.isEmpty ? "{}" : $0.call.arguments]] as [String: Any] },
            ])
            for c in calls {
                let result = run(name: c.call.name, arguments: c.call.arguments)
                onCall(result)
                messages.append(["role": "tool", "tool_call_id": c.id, "content": result])
            }
        }
        return text
    }
}
