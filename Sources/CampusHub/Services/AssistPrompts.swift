import Foundation

/// 「AI に聞く」で AI に渡す指示と、やりとりの組み立て。
/// Windows 版 windows/src/main/assist-prompts.js と同じ文・同じ組み立てにすること（試験：AssistPromptsTests）。
/// モードは 2 つ：answer（答えだけ）・explain（解き方：ポイント → ヒント → 解き方 → 答え）。
enum AssistMode: String, CaseIterable, Codable, Sendable {
    case answer, explain
    var title: String { self == .answer ? "答えだけ" : "解き方" }
    init(raw: String?) { self = AssistMode(rawValue: raw ?? "") ?? .answer }
}

/// 学生の 1 回の質問
struct AssistPage: Sendable, Equatable {
    var title = ""
    var host = ""
    var text: String
    var selected = false
}

struct AssistTurn: Sendable, Equatable {
    var text = ""
    /// data:image/jpeg;base64,…
    var image: String?
    var page: AssistPage?
    /// 画面の切り抜きから OCR で読んだ文（OCR.swift）。画像があるときだけ使う
    var ocr: String?
}

/// やりとりの 1 つ（質問か答え）
struct AssistEntry: Sendable, Identifiable {
    enum Role: Sendable { case user, assistant }
    let id = UUID()
    var role: Role
    // 質問
    var turn = AssistTurn()
    var thumb: Data?
    var course: String?
    // 答え
    var content = ""
    var reasoning = ""
    var error: String?
    var done = false
    var mode: AssistMode = .answer
    /// 計算の道具で計算したもの（「式 = 答え」）
    var calcs: [String] = []
    /// 答えを待つあいだの様子（画面の文字を読んでいます…など）
    var status: String?
    var model: String?
    var note: String?
    /// 聞き始めた時刻と、まだ読み込まれていないモデルで聞いたか（待ち時間の表示に使う）
    var started = Date.now
    var coldStart = false

    /// 答えが届くまでの表示
    func waitingText(seconds: Int) -> String {
        if let status { return status }
        if !calcs.isEmpty { return "計算の結果を使って答えています…（\(seconds) 秒）" }
        if !reasoning.isEmpty { return "考えています…（\(reasoning.count) 字・\(seconds) 秒）" }
        if coldStart, let model { return "\(model) を読み込んでいます…（\(seconds) 秒。初めは少しかかります）" }
        return "読んでいます…（\(seconds) 秒）"
    }
}

enum AssistPrompts {
    static let maxPageChars = 15000

    /// 答えのあとに出す「続けて聞く」ボタン（Windows 版 FOLLOW_UPS と同じ文）
    static let followUps: [(label: String, text: String)] = [
        (label: "もっとくわしく", text: "今の答えを、もっとくわしく、順を追って説明してください。"),
        (label: "ヒントだけ", text: "答えは言わずに、自分で解くためのヒントだけを教えてください。"),
        (label: "別の解き方", text: "今とは別の考え方・解き方で説明してください。"),
    ]

    static let common = [
        "- 読み取れない・情報が足りない問題は、そう書く。推測で埋めない。",
        "- 日本語で答える。数式は LaTeX を使わず、普通の文字で書く（例：x^2 + 3x = 0、√2、∫ f(x) dx）。",
        "- 画面に写っている、問題と関係のないもの（メニュー・広告・ほかのタブなど）は無視する。",
    ]

    static func system(_ mode: AssistMode) -> String {
        switch mode {
        case .answer:
            return ([
                "あなたは大学生の課題を手伝うアシスタントです。送られた画面（画像）またはページの文から問題を読み取り、答えだけを簡潔に示してください。",
                "- 問題が複数あれば、問題の番号（無ければ問題文の書き出し）ごとに、1 行ずつ答える。",
                "- 選択式は、選ぶ選択肢をそのまま書く（記号があれば記号も）。いくつも選ぶ問題は、すべて書く。",
                "- 記述式・計算は、答えを短く書く（計算は、式を 1 行だけ添えてよい）。",
                "- 自信がない答えには「（自信なし）」と付ける。",
                "- 前置きやまとめは書かない。",
            ] + common).joined(separator: "\n")
        case .explain:
            return ([
                "あなたは大学生の課題を手伝う家庭教師です。送られた画面（画像）またはページの文から問題を読み取り、学生が自分で解けるように導いてから、最後に答えを示してください。",
                "問題ごとに、次の形で書いてください。",
                "### 問題（番号や問題文の書き出し）",
                "**ポイント**：何を問われているか、使う考え方・公式・授業の用語を 1〜2 行で。",
                "**ヒント**：最初の一歩になるヒント。",
                "**解き方**：手順を番号つきの箇条書きで。途中の式や、そうなる理由も書く。",
                "【答え】答え",
                "- 「【答え】」で始まる行を、問題ごとに必ず 1 つ書く（画面ではここを隠し、学生が押すと見えるようにします）。",
                "- 自信がないところは、そう書く。",
                "- やさしく、短めの文で。",
            ] + common).joined(separator: "\n")
        }
    }

    static func defaultQuestion(_ mode: AssistMode) -> String {
        mode == .answer ? "この問題の答えを教えてください。" : "この問題の解き方を教えてください。"
    }

    /// 授業に沿って説明するための一言（科目名が分かるときだけ）
    static func courseLine(_ course: String?) -> String {
        let c = String((course ?? "").trimmingCharacters(in: .whitespacesAndNewlines).prefix(120))
        return c.isEmpty ? "" : "この問題は大学の授業「\(c)」のものです。その授業で習う考え方や用語に沿って答えてください。"
    }

    /// 計算の道具を渡すときに足す一言（AssistTools.swift）
    static let toolLine = "数値の計算がある問題では、暗算や筆算をせず、まず calc の道具を呼んで計算してください。答えには道具が返した数を使ってください。式を立てるのはあなた、計算は道具です。微分・積分・極限・方程式・行列の計算も calc でできます。"

    /// 画面の切り抜きから OCR で読んだ文を添える一言。読みまちがいがあるので、記号・数字は画像を正とする
    static func ocrBlock(_ text: String) -> String {
        let t = clipPage(text, max: 4000)
        return t.isEmpty ? "" : "\n\n画面の文字（自動で読み取ったもの。読みまちがいがあるので、記号・数字・式は画像を正としてください）：\n---\n\(t)\n---"
    }

    /// ページの文を、長すぎないように切る（空白の続きは縮める）
    static func clipPage(_ text: String, max: Int = maxPageChars) -> String {
        let t = text
            .replacingOccurrences(of: "[ \t\u{3000}]+", with: " ", options: .regularExpression)
            .replacingOccurrences(of: "\n\\s*\n\\s*\n+", with: "\n\n", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return t.count > max ? String(t.prefix(max)) + "\n…（長いので、ここまでにしました）" : t
    }

    /// 1 回の質問を、API に送る形（文だけなら文字列、画像つきなら content の配列）にする
    static func userContent(_ turn: AssistTurn, mode: AssistMode) -> Any {
        let q = turn.text.trimmingCharacters(in: .whitespacesAndNewlines)
        var body = !q.isEmpty ? q : (turn.image != nil || turn.page != nil ? defaultQuestion(mode) : "")
        if let page = turn.page {
            let parts = [page.title, page.host].filter { !$0.isEmpty }
            let place = parts.joined(separator: "（") + (parts.count == 2 ? "）" : "")
            body += "\n\n\(page.selected ? "選んだ部分" : "ページ")\(place.isEmpty ? "" : "「\(place)」")の文：\n---\n\(clipPage(page.text))\n---"
        }
        guard let image = turn.image else { return body }
        body += "\n\n（画面の切り抜きを添えます）"
        if let ocr = turn.ocr { body += ocrBlock(ocr) }
        return [["type": "text", "text": body], ["type": "image_url", "image_url": ["url": image]]] as [[String: Any]]
    }

    /// やりとり全体を API の messages にする（答えが無い・失敗した質問は送らない。最後の質問は送る）
    static func buildMessages(_ history: [AssistEntry], mode: AssistMode, course: String?, tools: Bool = false) -> [[String: Any]] {
        // スキルは計算の道具の使い方を含むので、道具を渡すときだけ
        let skills = tools ? AssistSkills.block(AssistSkills.pick(AssistSkills.historyText(history)), mode: mode) : ""
        let system = [tools ? toolLine : "", self.system(mode), skills, courseLine(course)].filter { !$0.isEmpty }.joined(separator: "\n")
        var out: [[String: Any]] = [["role": "system", "content": system]]
        for (i, h) in history.enumerated() {
            switch h.role {
            case .user:
                if i < history.count - 1 {
                    let next = history[i + 1]
                    guard next.role == .assistant, !next.content.isEmpty, next.error == nil else { continue }
                }
                out.append(["role": "user", "content": userContent(h.turn, mode: mode)])
            case .assistant:
                if !h.content.isEmpty, h.error == nil { out.append(["role": "assistant", "content": h.content]) }
            }
        }
        return out
    }

    /// ページの見出し・パンくずから、Moodle のコース名を探す（見つからなければ nil）
    static func guessCourse(heading: String?, crumbs: [String], courses: [Course]) -> String? {
        func norm(_ s: String?) -> String {
            (s ?? "").precomposedStringWithCompatibilityMapping.components(separatedBy: .whitespacesAndNewlines).joined().lowercased()
        }
        let hay = ([heading] + crumbs.map { Optional($0) }).map(norm).filter { !$0.isEmpty }
        guard !hay.isEmpty else { return nil }
        for c in courses {
            let names = [c.fullName, c.shortName].map(norm).filter { $0.count >= 2 }
            if names.contains(where: { n in hay.contains { $0 == n || $0.contains(n) } }) { return c.fullName }
        }
        return nil
    }
}

/// 答えの表示のための区切り（Windows 版 renderer/aimd.js と同じ考え方：解き方では「【答え】」の行を折りたたむ）
enum AnswerFormat {
    enum Block: Equatable {
        case heading(String)
        case text(String)
        /// 解き方モードの答え（「答えを見る」で開く。次の見出し・「**ポイント**」・次の答えまで続く）
        case answer(String)
        /// 答えだけモードの「【答え】…」の行
        case answerLine(String)
        /// start：番号の始まり（AI が書いた番号のまま。空行をはさんでも 1. 1. 1. にならない）
        case list(ordered: Bool, start: Int, items: [String])
        case code(String)
    }

    /// AI が指示に反して書く数式（$…$・$$…$$・\(…\)）を、普通の文字にする（Windows 版 aimd.js の plainMath と同じ規則）
    /// 日本語が入っていれば数式ではない（「$5で、割引後は$4」のようなお金の $ を消さない）。コード（`…`）の中は変えない
    static func plainMath(_ s: String) -> String {
        replace(s, #"(`[^`]*`)|\$\$(.+?)\$\$|\$(?=\S)([^$\n]{1,200}?)(?<=\S)\$|\\\((.+?)\\\)"#) { g in
            if let code = g[1] { return code }
            let body = g[2] ?? g[3] ?? g[4] ?? ""
            return body.range(of: japanese, options: .regularExpression) != nil ? (g[0] ?? "") : tex(body)
        }
    }

    static let japanese = "[\\p{Hiragana}\\p{Katakana}\\p{Han}\u{3000}-\u{303F}\u{FF01}-\u{FF60}]"

    static let texSymbols: [String: String] = [
        "times": "×", "div": "÷", "cdot": "·", "pm": "±", "le": "≤", "leq": "≤", "ge": "≥", "geq": "≥", "ne": "≠", "neq": "≠",
        "approx": "≈", "infty": "∞", "pi": "π", "theta": "θ", "alpha": "α", "beta": "β", "gamma": "γ", "lambda": "λ", "mu": "μ",
        "sigma": "σ", "omega": "ω", "Delta": "Δ", "Sigma": "Σ", "sum": "Σ", "int": "∫", "to": "→", "rightarrow": "→", "Rightarrow": "⇒",
        "circ": "°", "degree": "°", "left": "", "right": "",
    ]
    static let superscripts: [Character: Character] = ["0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "+": "⁺", "-": "⁻", "=": "⁼", "(": "⁽", ")": "⁾"]
    static let subscripts: [Character: Character] = ["0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉", "+": "₊", "-": "₋", "=": "₌", "(": "₍", ")": "₎"]

    /// 数式の中身を普通の文字にする
    static func tex(_ input: String) -> String {
        var s = input
        let simple = { (t: String) in t.range(of: "^[A-Za-z0-9.]+$", options: .regularExpression) != nil }
        for _ in 0..<3 {
            s = replace(s, #"\\(?:text|mathrm|mathbf|operatorname)\{([^{}]*)\}"#) { $0[1] ?? "" }
            s = replace(s, #"\\frac\{([^{}]*)\}\{([^{}]*)\}"#) { g in
                let wrap = { (t: String) in simple(t) ? t : "(\(t))" }
                return wrap(g[1] ?? "") + "/" + wrap(g[2] ?? "")
            }
            s = replace(s, #"\\sqrt\{([^{}]*)\}"#) { g in simple(g[1] ?? "") ? "√\(g[1] ?? "")" : "√(\(g[1] ?? ""))" }
        }
        s = replace(s, #"([_^])(?:\{([^{}]*)\}|([0-9]))"#) { g in
            let body = g[2] ?? g[3] ?? ""
            let table = g[1] == "^" ? superscripts : subscripts
            let mapped = body.compactMap { table[$0] }
            return !body.isEmpty && mapped.count == body.count ? String(mapped) : (g[1] ?? "") + body
        }
        s = replace(s, #"\\([A-Za-z]+)"#) { g in texSymbols[g[1] ?? ""] ?? (g[1] ?? "") }
        s = replace(s, #"\\[,;:!]"#) { _ in " " }
        return s.replacingOccurrences(of: "{", with: "").replacingOccurrences(of: "}", with: "")
    }

    /// 正規表現で見つけたところを、組（g[0] が全体）を見て置き換える
    private static func replace(_ s: String, _ pattern: String, _ f: ([String?]) -> String) -> String {
        guard let re = try? NSRegularExpression(pattern: pattern) else { return s }
        let ns = s as NSString
        var out = "", last = 0
        for m in re.matches(in: s, range: NSRange(location: 0, length: ns.length)) {
            out += ns.substring(with: NSRange(location: last, length: m.range.location - last))
            let groups = (0..<m.numberOfRanges).map { i in m.range(at: i).location == NSNotFound ? nil : ns.substring(with: m.range(at: i)) }
            out += f(groups)
            last = m.range.location + m.range.length
        }
        return out + ns.substring(from: last)
    }

    static let answerMark = "^\\s*\\**【答え】\\**\\s*[:：]?\\s*"

    /// AI の答え（Markdown の一部）を、表示のかたまりにする。Windows 版 renderer/aimd.js と同じ規則
    static func blocks(_ content: String, explain: Bool) -> [Block] {
        var out: [Block] = []
        var para: [String] = []
        var list: (ordered: Bool, start: Int, items: [String])?
        var code: [String]?
        var answer: [String]?
        var answerCode = false
        func flushPara() {
            if !para.isEmpty { out.append(.text(para.joined(separator: "\n"))); para = [] }
        }
        func flushList() {
            if let l = list { out.append(.list(ordered: l.ordered, start: l.start, items: l.items)); list = nil }
        }
        func flush() { flushPara(); flushList() }
        func closeAnswer() {
            guard var a = answer else { return }
            while a.last?.trimmingCharacters(in: .whitespaces).isEmpty == true { a.removeLast() }
            while a.first?.trimmingCharacters(in: .whitespaces).isEmpty == true { a.removeFirst() }
            out.append(.answer(a.isEmpty ? "（答えの行が空でした）" : a.joined(separator: "\n")))
            answer = nil
            answerCode = false
        }
        func match(_ s: String, _ re: String) -> String? {
            guard let r = s.range(of: re, options: .regularExpression) else { return nil }
            return String(s[r.upperBound...])
        }

        for raw in content.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n") {
            let line = raw.trimmingCharacters(in: .whitespaces)
            // 答えの中のコード：中の「# …」などを見出しと取り違えない（Windows 版はコードの判定が先）
            if answer != nil, answerCode || line.hasPrefix("```") {
                if line.hasPrefix("```") { answerCode.toggle() }
                answer!.append(raw)
                continue
            }
            if code != nil {
                if line.hasPrefix("```") { out.append(.code(code!.joined(separator: "\n"))); code = nil } else { code!.append(raw) }
                continue
            }
            if let h = match(line, "^#{1,6}\\s+") {
                closeAnswer(); flush(); out.append(.heading(h)); continue
            }
            if explain, let rest = match(line, answerMark) {
                closeAnswer(); flush(); answer = rest.isEmpty ? [] : [rest]; continue
            }
            if answer != nil {
                if line.hasPrefix("**ポイント**") { closeAnswer() } else { answer!.append(raw); continue }
            }
            if line.hasPrefix("```") { flush(); code = []; continue }
            if !explain, let rest = match(line, answerMark) {
                flush(); out.append(.answerLine(rest)); continue
            }
            let ul = match(line, "^(?:[-*]\\s+|・\\s*)"), ol = match(line, "^\\d+[.)．]\\s+")
            if let item = ul ?? ol, !item.isEmpty {
                flushPara()
                let ordered = ul == nil
                let number = ordered ? Int(line.prefix(while: \.isNumber)) ?? 1 : 1
                if list?.ordered != ordered { flushList(); list = (ordered, number, []) }
                list!.items.append(item)
                continue
            }
            if line.isEmpty { flush(); continue }
            flushList()
            para.append(raw)
        }
        if let c = code { flush(); out.append(.code(c.joined(separator: "\n"))) }
        closeAnswer()
        flush()
        return out
    }
}

/// 「AI に聞く」のスキル：問題の分野（微分・積分・線形代数・関数）を問題の文から見分けて、その分野の解き方・説明のしかた・
/// 計算の道具（Calc の diff・integrate・行列など）の使い方を指示に足す。lisorizon のスキルは API から使えないので、アプリの中で足す。
/// Windows 版 windows/src/main/assist-skills.js と同じ文・同じ見分け方（試験 tools.test.js がこのファイルの文と比べる）。
enum AssistSkills {
    struct Skill: Sendable {
        let id: String
        let name: String
        let pattern: String
        let ignoreCase: Bool
        let rules: [String]
        let explain: [String]
    }

    static let maxSkills = 3
    static let maxScan = 20000

    static let skills: [Skill] = [
        Skill(
            id: "diff",
            name: "微分",
            pattern: #"微分|導関数|接線|増減|極値|極大|極小|変曲点|d\/dx|dy\/dx|f'|f′"#,
            ignoreCase: false,
            rules: [
                "【微分のスキル】",
                "- 式を calc の書き方に直してから計算する：掛け算は *（2x は 2*x でもよい）、べき乗は ^、√ は sqrt( )、n 乗根は x^(1/n)、sin^3 x は sin(x)^3、分数は分子と分母をそれぞれかっこで囲む。",
                "- 大学・高校の微分積分で底の書かれていない log は自然対数なので、calc では ln と書く（log は常用対数になる）。",
                "- 導関数は calc で diff(式, x)、x = a での微分係数は diff(式, x, a)、2 階の導関数は diff(diff(式, x), x) で求める。答えの数は calc が返した値を使う。",
                "- 「微分係数を α とするとき √2α の値」のように、求めた値をさらに計算する問題は、sqrt(2)*diff(式, x, a) のように 1 つの式にして calc に渡す。",
            ],
            explain: [
                "- 解き方では、使う公式を名前つきで示す（積の微分 (fg)′ = f′g + fg′、商の微分 (f/g)′ = (f′g − fg′)/g^2、合成関数の微分 {f(g(x))}′ = f′(g(x))·g′(x)、(x^n)′ = n x^(n−1) など）。",
                "- 合成関数は、外側と内側に分けて u = … と置き、外側の微分 × 内側の微分を 1 段ずつ書く。",
                "- 導関数を求めたら x = a を代入する式を書き、calc の diff(式, x, a) の値と合っていることを確かめる。",
            ]
        ),
        Skill(
            id: "integral",
            name: "積分",
            pattern: #"積分|∫|原始関数|面積|体積|dx|dt"#,
            ignoreCase: false,
            rules: [
                "【積分のスキル】",
                "- 定積分の値は calc の integrate(式, x, 下端, 上端) で求める（下端と上端の順に注意。上端が下にあれば符号が変わる）。",
                "- 式は calc の書き方に直す：n 乗根は x^(1/n)、1/√(x^3) は 1/sqrt(x^3) か x^(-3/2)、e^(−2x+1) は e^(-2*x+1)、sin^3 x は sin(x)^3。",
                "- 底の書かれていない log は自然対数なので、端の log2・log5 は ln(2)・ln(5) と書く。",
                "- 「∫… = a として 6a の値」のような問題は、6*integrate(式, x, 下端, 上端) のように 1 つの式にして calc に渡す。",
                "- 不定積分は calc では計算できない。原始関数 F(x) を自分で求めたら、diff(F, x) がもとの式になるかで確かめる。",
            ],
            explain: [
                "- 解き方では、まず式を積分しやすい形に直す（根号や分数は x^r の形へ、sin^3 x = (1 − cos^2 x) sin x など）。",
                "- 使う公式を示す（∫x^r dx = x^(r+1)/(r+1)、∫e^(ax+b) dx = e^(ax+b)/a、∫sin x dx = −cos x、置換積分、部分積分 ∫f g′ dx = f g − ∫f′ g dx）。",
                "- 置換積分は t = … と置き、dt = … dx と端の値の置きかえ（x: a → b のとき t: … → …）を表にして書く。",
                "- 原始関数 F(x) を書き、[F(x)] を 上端 と 下端 で F(上端) − F(下端) と代入する式を省かずに書き、最後に calc の integrate の値と合っていることを確かめる。",
            ]
        ),
        Skill(
            id: "linalg",
            name: "線形代数",
            pattern: #"行列|固有値|固有ベクトル|ベクトル|一次独立|線形独立|一次従属|階数|ランク|掃き出し|連立一次|基底|内積|外積|対角化|\b(?:det|rank)\b"#,
            ignoreCase: true,
            rules: [
                "【線形代数のスキル】",
                "- 行列は calc で [[1,2],[3,4]]（1 行ずつ）、ベクトルは [1,2,3] と書く。A*B は行列の積、A^2 はべき乗。",
                "- calc で使えるもの：det（行列式）・inv（逆行列）・transpose（転置）・trace・rank（階数）・rref（掃き出した結果）・linsolve(A, b)（Ax = b の解）・eig（固有値）・charpoly（固有多項式）・dot（内積）・cross（外積）・norm（大きさ）・eye(n)（単位行列）。",
                "- 行列式・逆行列・固有値・連立方程式の答えは、calc の結果を使う（分数は calc が書いた形のまま）。",
            ],
            explain: [
                "- 解き方では、行列式は 2 次なら ad − bc、3 次はサラスの方法か余因子展開の式を書く。",
                "- 逆行列・連立方程式・階数は、掃き出し法の行の操作（第 1 行を 2 倍して第 2 行から引く、など）を 1 つずつ書き、途中の行列も書く。rref(…) の結果と合っていることを確かめる。",
                "- 固有値は det(A − λE) = 0（固有多項式は charpoly で確かめる）を解き、固有ベクトルは λ ごとに (A − λE)v = 0 を掃き出して求め、v = t(…)（t ≠ 0）の形で書く。",
            ]
        ),
        Skill(
            id: "functions",
            name: "関数・方程式",
            pattern: #"指数|対数|三角関数|方程式|不等式|極限|数列|Σ|漸化式|(?<![A-Za-z])(?:lim|log|sin|cos|tan)(?=\s*[(\dxθπ_^])"#,
            ignoreCase: false,
            rules: [
                "【関数・方程式のスキル】",
                "- calc で使えるもの：極限 limit(式, x, a)（a は inf・-inf も）、和 sigma(式, k, 1, n)、方程式 式 = 0 の実数解 solve(式, x)（範囲を決めるなら solve(式, x, 下, 上)）。左辺 = 右辺 の方程式は solve(左辺 - (右辺), x) と書く。",
                "- 三角関数の角度は、ラジアンなら sin・cos・tan、度なら sind・cosd・tand を使う。",
                "- 底の書かれていない log は、微分積分の問題では自然対数（ln）、底のある log は log(真数, 底)、常用対数は log10。",
            ],
            explain: [
                "- 解き方では、指数・対数の法則（a^m·a^n = a^(m+n)、log(MN) = log M + log N、log_a b = log b / log a など）や三角関数の公式（加法定理・2 倍角）を名前つきで示してから式を変形する。",
                "- 式の変形は 1 行に 1 つずつ書き、どの法則を使ったかを添える。",
            ]
        ),
    ]

    /// 問題の文からスキルを選ぶ（最大 3 つ。並びは skills の順）
    static func pick(_ text: String) -> [Skill] {
        let t = String(text.prefix(maxScan)).precomposedStringWithCompatibilityMapping
        guard !t.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return [] }
        return Array(skills.filter { s in
            t.range(of: s.pattern, options: s.ignoreCase ? [.regularExpression, .caseInsensitive] : .regularExpression) != nil
        }.prefix(maxSkills))
    }

    /// 指示に足す文（解き方モードでは説明のしかたも）
    static func block(_ picked: [Skill], mode: AssistMode) -> String {
        picked.map { ($0.rules + (mode == .explain ? $0.explain : [])).joined(separator: "\n") }.joined(separator: "\n")
    }

    /// やりとりの中の学生の質問（文・ページ・OCR）をつなぐ（スキルを選ぶため）
    static func historyText(_ history: [AssistEntry]) -> String {
        history.filter { $0.role == .user }
            .map { h in [h.turn.text, h.turn.page?.text ?? "", h.turn.ocr ?? ""].filter { !$0.isEmpty }.joined(separator: "\n") }
            .joined(separator: "\n")
    }
}
