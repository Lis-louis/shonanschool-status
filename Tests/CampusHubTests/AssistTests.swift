import AppKit
import Foundation
import Testing
@testable import CampusHub

/// AI に聞く（Windows 版 windows/test/assist.test.js と同じ考え方の試験）
@Suite struct AssistPromptsTests {
    @Test func modesHaveTheirOwnInstructions() {
        #expect(AssistPrompts.system(.answer).contains("答えだけを簡潔に"))
        #expect(AssistPrompts.system(.explain).contains("【答え】"))
        #expect(AssistPrompts.system(.explain).contains("**ヒント**"))
        #expect(AssistMode(raw: "explain") == .explain)
        #expect(AssistMode(raw: "?") == .answer)
        #expect(AssistMode(raw: nil) == .answer)
    }

    @Test func userContentIsTextOrParts() {
        #expect(AssistPrompts.userContent(AssistTurn(text: " 問1は？ "), mode: .answer) as? String == "問1は？")
        let parts = AssistPrompts.userContent(AssistTurn(image: "data:image/jpeg;base64,AAAA"), mode: .explain) as? [[String: Any]]
        #expect(parts?.count == 2)
        #expect((parts?[0]["text"] as? String)?.hasPrefix("この問題の解き方を教えてください。") == true)
        #expect((parts?[1]["image_url"] as? [String: String])?["url"] == "data:image/jpeg;base64,AAAA")
        let page = AssistPrompts.userContent(AssistTurn(page: AssistPage(title: "小テスト", host: "moodle.example", text: "問1 1+1=?")), mode: .answer) as? String
        #expect(page?.contains("ページ「小テスト（moodle.example）」の文：") == true)
        #expect(page?.contains("問1 1+1=?") == true)
        let sel = AssistPrompts.userContent(AssistTurn(page: AssistPage(text: "x", selected: true)), mode: .answer) as? String
        #expect(sel?.contains("選んだ部分の文：") == true)
    }

    @Test func buildMessagesSkipsFailedTurns() {
        let h = [
            AssistEntry(role: .user, turn: AssistTurn(text: "A")),
            AssistEntry(role: .assistant, error: "止めました"),
            AssistEntry(role: .user, turn: AssistTurn(text: "B")),
            AssistEntry(role: .assistant, content: "答えB"),
            AssistEntry(role: .user, turn: AssistTurn(text: "C")),
        ]
        let m = AssistPrompts.buildMessages(h, mode: .answer, course: "線形代数")
        #expect(m.count == 4)
        #expect((m[0]["content"] as? String)?.contains("授業「線形代数」") == true)
        #expect(m[1]["content"] as? String == "B")
        #expect(m[2]["content"] as? String == "答えB")
        #expect(m[3]["content"] as? String == "C")
    }

    @Test func clipPageShortensLongText() {
        #expect(AssistPrompts.clipPage("a  \t b\n\n\n\nc") == "a b\n\nc")
        let long = AssistPrompts.clipPage(String(repeating: "あ", count: 20), max: 10)
        #expect(long.hasPrefix(String(repeating: "あ", count: 10) + "\n…"))
    }

    @Test func guessCourseFromHeadingOrCrumbs() {
        let cs = [Course(id: 1, fullName: "情報数学Ⅰ", shortName: "2026-B31L07K101"), Course(id: 2, fullName: "英語", shortName: "EN")]
        #expect(AssistPrompts.guessCourse(heading: "情報数学Ⅰ", crumbs: [], courses: cs) == "情報数学Ⅰ")
        #expect(AssistPrompts.guessCourse(heading: "", crumbs: ["マイコース", "2026-B31L07K101", "第3回"], courses: cs) == "情報数学Ⅰ")
        #expect(AssistPrompts.guessCourse(heading: "ダッシュボード", crumbs: [], courses: cs) == nil)
    }

    @Test func explainAnswersAreFolded() {
        let b = AnswerFormat.blocks("### 問1\n**ポイント**：足し算\n\n【答え】2\n**【答え】**：3", explain: true)
        #expect(b == [.heading("問1"), .text("**ポイント**：足し算"), .answer("2"), .answer("3")])
        #expect(AnswerFormat.blocks("【答え】2", explain: false) == [.answerLine("2")])
    }

    @Test func explainAnswerKeepsFollowingLinesHidden() {
        let b = AnswerFormat.blocks("### 問1\n【答え】2\n理由：1+1\n\n### 問2\n【答え】3", explain: true)
        #expect(b == [.heading("問1"), .answer("2\n理由：1+1"), .heading("問2"), .answer("3")])
        let c = AnswerFormat.blocks("【答え】\n- A\n- B\n**ポイント**：x", explain: true)
        #expect(c == [.answer("- A\n- B"), .text("**ポイント**：x")])
    }

    @Test func codeInsideAnswerStaysHidden() {
        let b = AnswerFormat.blocks("【答え】\n```python\n# 合計\nprint(1)\n```\n### 問2", explain: true)
        #expect(b == [.answer("```python\n# 合計\nprint(1)\n```"), .heading("問2")])
    }

    @Test func listsAndCodeAreShaped() {
        #expect(AnswerFormat.blocks("- a\n- b\n1. c", explain: false) == [.list(ordered: false, start: 1, items: ["a", "b"]), .list(ordered: true, start: 1, items: ["c"])])
        #expect(AnswerFormat.blocks("```\nx=1\n```", explain: false) == [.code("x=1")])
        #expect(AnswerFormat.blocks("```swift\nlet a = 1", explain: false) == [.code("let a = 1")])
        #expect(AnswerFormat.blocks("・あ\n2) い", explain: false) == [.list(ordered: false, start: 1, items: ["あ"]), .list(ordered: true, start: 2, items: ["い"])])
        // 空行をはさんだ手順も、AI が書いた番号のまま
        #expect(AnswerFormat.blocks("1. 式\n\n2. 割る", explain: false) == [.list(ordered: true, start: 1, items: ["式"]), .list(ordered: true, start: 2, items: ["割る"])])
    }
}

@Suite struct LocalAITests {
    @Test func tiersFollowTotalMemory() {
        #expect(LocalAI.tiersFor(totalGB: 8).map(\.key) == ["light"])
        #expect(LocalAI.tiersFor(totalGB: 16).map(\.key) == ["light", "mid"])
        #expect(LocalAI.tiersFor(totalGB: 32).map(\.key) == ["light", "mid", "high"])
    }

    @Test func modelOrderPicksTheSmartestThatFits() {
        let all = LocalAI.tiers.map { LocalAI.Model(id: $0.id) }
        let ids = LocalAI.tiers.map(\.id)
        // 32 GB の Mac：読み込んだあとも 8 GB（全体の 25%）を空けておく（Windows 版と同じ決まり）
        #expect(LocalAI.modelOrder(all, freeGB: 30, totalGB: 32) == [ids[2], ids[1], ids[0]])
        #expect(LocalAI.modelOrder(all, freeGB: 15, totalGB: 32) == [ids[1], ids[0]])
        #expect(LocalAI.modelOrder(all, freeGB: 12, totalGB: 32) == [ids[0]])
        // 16 GB の Mac：12B は全体の半分を超えるので使わない
        #expect(LocalAI.modelOrder(all, freeGB: 15, totalGB: 16) == [ids[1], ids[0]])
        // 読み込めるものが無くても、いちばん軽いものを試す
        #expect(LocalAI.modelOrder(all, freeGB: 1, totalGB: 32) == [ids[0]])
        // 読み込み済みのモデルは、それ以上メモリを使わないので使う
        var loaded = all
        loaded[2].state = "loaded"
        #expect(LocalAI.modelOrder(loaded, freeGB: 1, totalGB: 32).first == ids[2])
        // 3 つ以外のモデルは使わない
        #expect(LocalAI.modelOrder([LocalAI.Model(id: "Qwen3-4B-4bit")], freeGB: 30, totalGB: 32).isEmpty)
        #expect(LocalAI.modelOrder([LocalAI.Model(id: ids[1])], freeGB: 30, totalGB: 32) == [ids[1]])
    }

    @Test func unloadOnlyWhatWeLoadedAndIsIdle() {
        let st = [LocalAI.Model(id: "a", state: "loaded"), LocalAI.Model(id: "b", state: "busy"), LocalAI.Model(id: "c", state: "not_loaded")]
        let r = LocalAI.unloadTargets(["a", "b", "c", "x"], status: st)
        #expect(r.unload == ["a"])
        #expect(r.forget == ["b", "c", "x"])
    }

    @MainActor @Test func keeperReleasesAfterUse() async {
        var state = ["e2b": "not_loaded", "mine": "loaded"]
        var unloaded: [String] = []
        let k = LocalAI.ModelKeeper()
        k.statusFn = { state.map { LocalAI.Model(id: $0.key, state: $0.value) } }
        k.unloadFn = { id in unloaded.append(id); state[id] = "not_loaded" }
        k.begin("background")
        await k.use("e2b") // まだ読み込まれていない → キャンパスハブが読み込ませた
        await k.use("mine") // 学生が読み込んでいた → 降ろさない
        state["e2b"] = "loaded"
        k.begin("window")
        k.end("background", after: 0)
        await k.release() // 窓で使っているあいだは降ろさない
        #expect(unloaded.isEmpty)
        k.end("window", after: 0)
        await k.release()
        #expect(unloaded == ["e2b"])
        #expect(state["mine"] == "loaded")
        // 鍵の設定で断られたら、それからは降ろそうとしない
        let k2 = LocalAI.ModelKeeper()
        k2.statusFn = { [LocalAI.Model(id: "e2b", state: "loaded")] }
        k2.unloadFn = { _ in throw LocalAI.Failure(message: "x", status: 403) }
        k2.remember("e2b")
        await k2.release()
        #expect(k2.denied)
    }

    @Test func memoryErrorsAllowRetry() {
        #expect(LocalAI.isMemoryError(code: "memory_low", message: ""))
        #expect(LocalAI.isMemoryError(code: nil, message: "model was unloaded"))
        #expect(!LocalAI.isMemoryError(code: "context_length_exceeded", message: "too long"))
    }

    @Test func parsesStreamEvents() {
        let e = LocalAI.parseEvent(#"data: {"choices":[{"delta":{"content":"答","reasoning_content":"考"}}]}"#)
        #expect(e?.content == "答")
        #expect(e?.reasoning == "考")
        #expect(LocalAI.parseEvent("data: [DONE]")?.done == true)
        #expect(LocalAI.parseEvent(": ping") == nil)
        let err = LocalAI.parseEvent(#"data: {"error":{"code":"memory_low","message":"x"}}"#)
        #expect(err?.error?.code == "memory_low")
    }

    @Test func errorTextIsFriendly() {
        #expect(LocalAI.errorText(code: "memory_low", message: nil, retryAfter: 30).contains("30 秒"))
        #expect(LocalAI.errorText(code: nil, message: "boom", retryAfter: nil) == "lisorizon-MLX：boom")
        let f = LocalAI.failure(status: 503, body: Data(#"{"error":{"code":"model_cooldown","message":"m"}}"#.utf8), retryHeader: "5")
        #expect(f.code == "model_cooldown")
        #expect(f.message.contains("5 秒"))
    }

    @Test func parsesStatus() {
        let s = LocalAI.parseStatus(Data(#"{"version":"0.5.1","models":[{"id":"gemma-4-e2b-it-4bit","state":"loaded"}],"download":{"model":"a/b","progress":0.5},"protection":{"state":"ok"}}"#.utf8))
        #expect(s?.version == "0.5.1")
        #expect(s?.models == [LocalAI.Model(id: "gemma-4-e2b-it-4bit", state: "loaded")])
        #expect(s?.download?.progress == 0.5)
        #expect(s?.protection == "ok")
    }

    @Test func picksOnlyAVerifiedZip() {
        let digest = "sha256:" + String(repeating: "ab", count: 32)
        let rel: [String: Any] = ["tag_name": "v0.5.1", "assets": [
            ["name": "SHA256SUMS.txt", "browser_download_url": "https://github.com/x/SHA256SUMS.txt", "digest": digest],
            ["name": "lisorizon-MLX-0.5.1.zip", "browser_download_url": "https://github.com/Lis-louis/lisorizon-MLX/releases/download/v0.5.1/lisorizon-MLX-0.5.1.zip", "digest": digest],
        ]]
        let i = LocalAI.pickInstaller(rel)
        #expect(i?.name == "lisorizon-MLX-0.5.1.zip")
        #expect(i?.version == "0.5.1")
        #expect(i?.sha256 == String(repeating: "ab", count: 32))
        var noDigest = rel
        noDigest["assets"] = [["name": "lisorizon-MLX-0.5.1.zip", "browser_download_url": "https://github.com/a.zip"]]
        #expect(LocalAI.pickInstaller(noDigest) == nil)
        var elsewhere = rel
        elsewhere["assets"] = [["name": "lisorizon-MLX-0.5.1.zip", "browser_download_url": "https://evil.example/a.zip", "digest": digest]]
        #expect(LocalAI.pickInstaller(elsewhere) == nil)
    }

    @Test func findsModelsOnDisk() throws {
        let root = FileManager.default.temporaryDirectory.appending(path: "campushub-models-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: root) }
        let ok = root.appending(path: "mlx-community/gemma-4-e2b-it-4bit")
        let half = root.appending(path: "gemma-4-e4b-it-4bit")
        try FileManager.default.createDirectory(at: ok, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: half, withIntermediateDirectories: true)
        try Data("{}".utf8).write(to: ok.appending(path: "config.json"))
        try Data().write(to: ok.appending(path: "model.safetensors"))
        try Data("{}".utf8).write(to: half.appending(path: "config.json"))
        #expect(LocalAI.modelsIn(root).map(\.id) == ["gemma-4-e2b-it-4bit"])
    }

    @Test func aiIsOnForOldSettings() throws {
        let old = try JSONDecoder().decode(AppPreferences.self, from: Data(#"{"showIntro":false}"#.utf8))
        #expect(old.aiEnabled)
        #expect(old.aiMode == "answer")
        #expect(!old.showIntro)
    }
}

@MainActor
struct AssistImageTests {
    @Test func pastedImageIsSentAsJPEGUpTo1600() throws {
        let ctx = try #require(CGContext(data: nil, width: 3200, height: 800, bitsPerComponent: 8, bytesPerRow: 0,
                                         space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        let img = NSImage(cgImage: try #require(ctx.makeImage()), size: NSSize(width: 3200, height: 800))
        let p = try #require(Assist.imagePayload(img))
        #expect(p.image.hasPrefix("data:image/jpeg;base64,"))
        let data = try #require(Data(base64Encoded: String(p.image.dropFirst("data:image/jpeg;base64,".count))))
        let rep = try #require(NSBitmapImageRep(data: data))
        #expect(rep.pixelsWide == 1600 && rep.pixelsHigh == 400)
        #expect(p.thumb != nil)
    }

    @Test func imageNotSentKeepsDraft() {
        // 送れないとき（ここでは設定が無い＝オフ）は false。呼ぶ側は書きかけの質問を消さない
        let a = Assist()
        #expect(a.askImage(NSImage(size: NSSize(width: 10, height: 10)), text: "問1") == false)
    }
}

@MainActor
struct AssistPasteTests {
    @Test func textIsPastedAsTextButImageIsAsked() throws {
        let pb = NSPasteboard.withUniqueName()
        defer { pb.releaseGlobally() }
        pb.clearContents(); pb.setString("問1", forType: .string)
        #expect(Assist.pastedImage(pb) == nil)
        let ctx = try #require(CGContext(data: nil, width: 10, height: 10, bitsPerComponent: 8, bytesPerRow: 0,
                                         space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        let cg = try #require(ctx.makeImage())
        let png = try #require(NSBitmapImageRep(cgImage: cg).representation(using: .png, properties: [:]))
        pb.clearContents(); pb.setData(png, forType: .png)
        #expect(Assist.pastedImage(pb) != nil)
    }
}

struct AssistWaitingTests {
    @Test func waitingTextShowsLoadingAndSeconds() {
        var e = AssistEntry(role: .assistant, model: "Gemma 4 E4B")
        e.coldStart = true
        #expect(e.waitingText(seconds: 12) == "Gemma 4 E4B を読み込んでいます…（12 秒。初めは少しかかります）")
        e.coldStart = false
        #expect(e.waitingText(seconds: 3) == "読んでいます…（3 秒）")
        e.reasoning = "abc"
        #expect(e.waitingText(seconds: 5) == "考えています…（3 字・5 秒）")
    }
}

struct AssistMathTests {
    @Test func dollarMathMarksAreRemoved() {
        #expect(AnswerFormat.plainMath("文字（$x$）と $2x+3=11$") == "文字（x）と 2x+3=11")
        #expect(AnswerFormat.plainMath("$5 と $ 6") == "$5 と $ 6")
    }

    @Test func moneyAndCodeAreNotMath() {
        #expect(AnswerFormat.plainMath("定価は$5で、割引後は$4です") == "定価は$5で、割引後は$4です")
        #expect(AnswerFormat.plainMath("`$x^2$` と $x^2$") == "`$x^2$` と x²")
    }

    @Test func texInsideMathBecomesPlainText() {
        for (tex, plain) in AssistMathTests.cases { #expect(AnswerFormat.plainMath(tex) == plain) }
    }

    /// Windows 版 assist.test.js と同じ例
    static let cases: [(String, String)] = [
        (#"$\text{H}_2\text{O}$"#, "H₂O"),
        (#"$x^2 + 3x = 0$"#, "x² + 3x = 0"),
        (#"$\frac{1}{2} \times 4$"#, "1/2 × 4"),
        (#"$\frac{x+1}{2}$"#, "(x+1)/2"),
        (#"$\sqrt{2}$ と $\sqrt{x+1}$"#, "√2 と √(x+1)"),
        (#"\(a \le b\)"#, "a ≤ b"),
        (#"$10^{-3}$"#, "10⁻³"),
        (#"$x_{n}$ と $\sin \theta$"#, "x_n と sin θ"),
        (#"$$\left( a \cdot b \right)$$"#, "( a · b )"),
        ("x_1 と H_2O", "x_1 と H_2O"),
    ]
}

struct AssistRetryTests {
    @Test func emptyAnswerIsRetriedWithLighterModel() {
        #expect(LocalAI.isMemoryError(code: "empty_answer", message: ""))
        #expect(LocalAI.retryNote(code: "empty_answer", next: "Gemma 4 E4B") == "答えが返ってこなかったため、Gemma 4 E4B で聞き直しました")
        #expect(LocalAI.retryNote(code: "memory_low", next: "Gemma 4 E4B") == "メモリが足りないため、Gemma 4 E4B で聞き直しました")
    }
}


struct AssistEmptyAnswerTests {
    @Test func emptyAnswerRetriesOnlyWhenStreamWasCut() {
        #expect(LocalAI.emptyAnswer(finish: nil).code == "empty_answer")
        #expect(LocalAI.isMemoryError(code: LocalAI.emptyAnswer(finish: nil).code, message: ""))
        let long = LocalAI.emptyAnswer(finish: "length")
        #expect(long.code == "thinking_too_long" && !LocalAI.isMemoryError(code: long.code, message: long.message))
        #expect(long.message.contains("「よく考えてから答える」をオフ"))
        #expect(!LocalAI.isMemoryError(code: LocalAI.emptyAnswer(finish: "stop").code, message: LocalAI.emptyAnswer(finish: "stop").message))
    }

    @Test func finishReasonIsRead() {
        #expect(LocalAI.parseEvent(#"data: {"choices":[{"delta":{},"finish_reason":"length"}]}"#)?.finish == "length")
        #expect(LocalAI.parseEvent(#"data: {"choices":[{"delta":{"content":"a"},"finish_reason":null}]}"#)?.finish == nil)
    }
}

/// 計算の道具（Windows 版 windows/test/tools.test.js と同じ例・同じ答え）
@Suite struct CalcTests {
    static let cases: [(String, String)] = [
        ("3.7^3*0.17", "8.61101"), ("2^3^2", "512"), ("-2^2", "-4"), ("2pi", "6.28318530718"), ("sqrt(2)/2", "0.707106781187"),
        ("nCr(10,3)", "120"), ("log(1000)", "3"), ("log(8,2)", "3"), ("sind(30)", "0.5"), ("１２×３÷４", "9"), ("0.1+0.2", "0.3"),
        ("3(4+1)", "15"), ("fact(5)", "120"), ("1e-9*3", "3e-9"), ("max(1,500)", "500"), ("10%3", "1"), ("√2", "1.41421356237"),
        ("2**10", "1024"), ("250000*1.023^7", "293136.193909"), ("1/3", "0.333333333333"), ("1e16+1", "1e+16"),
        ("stdev(12, 15, 9, 20, 14)", "4.06201920232"), ("mean(1,2,3)", "2"), ("pstdev(2,4,4,4,5,5,7,9)", "2"), ("sum(1,2,3.5)", "6.5"),
    ]

    @Test func sameAnswersAsWindows() throws {
        for (e, want) in Self.cases { #expect(Calc.format(try Calc.evaluate(e)) == want, "\(e)") }
    }

    @Test func badExpressionsReturnText() {
        for e in ["1/0", "2+", "foo(1)", "x+1", "sqrt(1,2)", "", String(repeating: "a", count: 600), "fact(171)", "(1+2"] {
            #expect(Calc.run(e).hasPrefix("計算できませんでした："), "\(e)")
        }
        #expect(Calc.run(" 1+1 ") == "1+1 = 2")
    }

    /// 微分・積分・極限・方程式・行列：Windows 版と同じ例・同じ答え（shared/math-cases.json を両方の試験で読む）
    @Test func sharedMathCases() throws {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("shared/math-cases.json")
        let cases = try #require(try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [[String]])
        #expect(cases.count > 50)
        for c in cases { #expect(Calc.run(c[0]) == c[1], "\(c[0])") }
    }

    @Test func builtInNamesAndBadIntegrals() {
        for e in ["toString(1)", "constructor", "integrate(sqrt(x), x, -1, 1)", "diff(x^2, 2)", "solve(x, x, 1)"] {
            #expect(Calc.run(e).hasPrefix("計算できませんでした："), "\(e)")
        }
    }
}

/// スキル（Windows 版 tools.test.js と同じ例）
@Suite struct AssistSkillsTests {
    @Test func picksByProblemText() {
        func ids(_ t: String) -> [String] { AssistSkills.pick(t).map(\.id) }
        #expect(ids("【1】f(x) = (x^3 + 3x + 5)^3 の x = 0 における微分係数を求めてください") == ["diff"])
        #expect(ids("【8】∫ sin^3x dx = c として 6c の値") == ["integral", "functions"])
        #expect(ids("行列 A の固有値と固有ベクトルを求めよ") == ["linalg"])
        #expect(ids("Please login using your details") == [])
        #expect(ids("") == [])
    }

    @Test func addedOnlyWithToolsAndExplainAddsHowToExplain() {
        let h = [AssistEntry(role: .user, turn: AssistTurn(image: "data:image/png;base64,AAAA", ocr: "【6】∫ x^(1/5) dx = a として 6a の値"))]
        let answer = AssistPrompts.buildMessages(h, mode: .answer, course: nil, tools: true)[0]["content"] as? String ?? ""
        let explain = AssistPrompts.buildMessages(h, mode: .explain, course: nil, tools: true)[0]["content"] as? String ?? ""
        let none = AssistPrompts.buildMessages(h, mode: .answer, course: nil, tools: false)[0]["content"] as? String ?? ""
        #expect(answer.contains("【積分のスキル】"))
        #expect(!answer.contains("置換積分は t = …"))
        #expect(explain.contains("置換積分は t = …"))
        #expect(!none.contains("スキル"))
    }
}

@Suite struct AssistToolsTests {
    @Test func textCallsKeepNestedParens() {
        #expect(AssistTools.textCalls("calc(3.7^3 * 0.17) と calc(nCr(7, 2) * nCr(5, 2)) と calc(\"2+3\")") == ["3.7^3 * 0.17", "nCr(7, 2) * nCr(5, 2)", "2+3"])
        #expect(AssistTools.textCalls("calc(1+(2").isEmpty)
        #expect(AssistTools.textCalls("答えは 3").isEmpty)
    }

    /// 式だけを書いた答えのうち、計算するもの・しないもの（Windows 版 tools.test.js の BARE と同じ）
    @Test func bareExpressions() {
        let cases: [(String, [String])] = [
            ("(1 - 0.03)^20", ["(1 - 0.03)^20"]), ("答え：250000 * (1 + 0.023)^7", ["250000 * (1 + 0.023)^7"]), ("1. 0.97^20", ["0.97^20"]),
            ("nCr(7,2) * nCr(5,2) =", ["nCr(7,2) * nCr(5,2)"]), ("10", []), ("A C D B", []), ("水平到達距離 = 31.6 m", []),
            ("2024-12-10", []), ("12/15", []), ("(b) ネットワーク層", []), ("1. 3x + 2", []),
            ("f = integrate(exp(3*x), x, ln(2), ln(5))", ["integrate(exp(3*x), x, ln(2), ln(5))"]), ("x = 3", []),
        ]
        for (t, want) in cases { #expect(AssistTools.bareExprs(t) == want, "\(t)") }
        #expect(AssistTools.textCalls(#"$\text{calc}(\text{stdev}(12, 15, 9, 20, 14))$"#) == ["stdev(12, 15, 9, 20, 14)"])
    }

    /// 「式 = 数」の確かめ（Windows 版 tools.test.js の WRONG と同じ例）
    @Test func wrongEquations() {
        #expect(AssistTools.wrongEquations("【答え】 250000 * (1 + 0.023)^7 = 366885円") == [.init(expr: "250000 * (1 + 0.023)^7", stated: "366885", actual: "293136.193909")])
        #expect(AssistTools.wrongEquations("P = V^2 / R = 12^2 / 3300 = 0.43636... 約 436.4 mW") == [.init(expr: "12^2 / 3300", stated: "0.43636...", actual: "0.0436363636364")])
        #expect(AssistTools.wrongEquations("2 + 2 = 5") == [.init(expr: "2 + 2", stated: "5", actual: "4")])
        for ok in ["(18^2 * sin(70)) / 9.8 = 50.4 m", "47*68/(47+68) = 27.79 Ω", "0.97^20 = 0.544", "1/3 = 0.333...", "72 * 1000 / 3600 = 20 m/s", "x = 3", "1,000 + 1 = 1,001", "3.7^3 * 0.17 = 8.61"] {
            #expect(AssistTools.wrongEquations(ok).isEmpty, "\(ok)")
        }
    }

    @Test func collectorJoinsDeltas() {
        let c = AssistTools.Collector()
        c.add([["index": 0, "id": "c1", "function": ["name": "calc", "arguments": "{\"expr"]]])
        c.add([["index": 0, "function": ["arguments": "ession\":\"2^10\"}"]]])
        #expect(c.list == [.init(id: "c1", name: "calc", arguments: "{\"expression\":\"2^10\"}")])
        #expect(AssistTools.run(name: "calc", arguments: c.list[0].arguments) == "2^10 = 1024")
    }

    @Test @MainActor func loopRunsToolsAndTextCalls() async throws {
        var replies: [(String, [AssistTools.Collector.Call])] = [
            ("", [.init(id: "c1", name: "calc", arguments: "{\"expression\":\"2^10\"}")]),
            ("calc(3*7)", []),
            ("答え：1024 と 21", []),
        ]
        var seen: [String] = []
        var last: [[String: Any]] = []
        let text = try await AssistTools.loop([["role": "user", "content": "q"]], once: { msgs in
            last = msgs
            return replies.removeFirst()
        }, onCall: { seen.append($0) })
        #expect(text == "答え：1024 と 21")
        #expect(seen == ["2^10 = 1024", "3*7 = 21"])
        #expect(last[2]["role"] as? String == "tool")
        #expect(last[2]["content"] as? String == "2^10 = 1024")
        #expect((last[4]["content"] as? String)?.contains("calc の結果：\n3*7 = 21") == true)
    }

    @Test func ocrTextIsAddedOnlyWithAnImage() {
        let parts = AssistPrompts.userContent(AssistTurn(image: "data:image/png;base64,AAAA", ocr: "問1 1+1"), mode: .answer) as? [[String: Any]]
        #expect((parts?[0]["text"] as? String)?.contains("画面の文字（自動で読み取ったもの。読みまちがいがあるので、記号・数字・式は画像を正としてください）：\n---\n問1 1+1\n---") == true)
        #expect(AssistPrompts.userContent(AssistTurn(text: "q", ocr: "x"), mode: .answer) as? String == "q")
    }

    @Test func toolLineGoesFirst() {
        let m = AssistPrompts.buildMessages([AssistEntry(role: .user, turn: AssistTurn(text: "q"))], mode: .answer, course: nil, tools: true)
        #expect((m[0]["content"] as? String)?.hasPrefix(AssistPrompts.toolLine) == true)
    }
}
