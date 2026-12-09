# Mac 版「AI に聞く」の仕上げ Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mac 版の「AI に聞く」の表示の不具合を直し、貼り付け・待ち時間の表示・続けて聞くボタンを足し、実機で確かめる。

**Architecture:** 今の `Assist`（Store）・`AssistView`・`AssistPrompts` に足す。答えの整形は `AnswerFormat.blocks`（純関数・試験あり）。続けて聞く文は Windows 版 `assist-prompts.js` と同じ文を置き、Windows の `ai.js` にもボタンを足す。

**Tech Stack:** Swift 6 / SwiftUI / Swift Testing、Electron（Windows）・node --test

**Spec:** `docs/superpowers/specs/2026-12-09-mac-ai-assist-design.md`

## Global Constraints

- 画面の文はすべて日本語（CLAUDE.md の書き方：やさしい言葉）
- 指示の文を変えるときは両方（`assist-prompts.js` ⇔ `AssistPrompts.swift`）
- 送る先は 127.0.0.1 の lisorizon-MLX だけ。画像は JPEG・長い辺 1600px
- Mac を変えたら `./scripts/build-app.sh --install` で入れ直して開く

## Review Focus

- 解き方モードで、答えをストリーム中（【答え】の行の直後でまだ続きが来ていない）でも答えが見えないこと
- 【答え】のあと見出しが来ずに終わる・次の問題が見出しなしで始まる：次の空行のあとの「**ポイント**」行で閉じる → 見出しか「**ポイント**」で閉じる
- 貼り付けた物が画像でない（文字）ときは今まで通り文字として貼る
- 続けて聞くボタンを押したとき、前の答えが失敗していたら押せない
- 待ち時間の表示は、答えが届き始めたら消える

---

### Task 1: 答えの整形（AnswerFormat）

**Files:** Modify `Sources/CampusHub/Services/AssistPrompts.swift`（`AnswerFormat`）、`Sources/CampusHub/Views/AssistView.swift`（`EntryView.answer`）、Test `Tests/CampusHubTests/AssistTests.swift`

**Interfaces — Produces:** `AnswerFormat.Block` に `.list(ordered: Bool, items: [String])`・`.code(String)`・`.answerLine(String)` を足す。`.answer(String)` は複数行（`\n` つなぎ）。

- [ ] 試験：`"### 問1\n【答え】2\n理由：1+1\n\n### 問2\n【答え】3"`（explain）→ `[.heading("問1"), .answer("2\n理由：1+1"), .heading("問2"), .answer("3")]`。`"【答え】\n- A\n- B\n**ポイント**：x"` → `[.answer("- A\n- B"), .text("**ポイント**：x")]`。`"- a\n- b\n1. c"` → `[.list(false,["a","b"]), .list(true,["c"])]`。```` "```\nx=1\n```" ```` → `[.code("x=1")]`、閉じていないコードも `.code`。answer モード `"【答え】2"` → `[.answerLine("2")]`
- [ ] 失敗を確かめる → 実装（Windows `aimd.js` と同じ規則：答えは見出し・「**ポイント**」行まで続く）→ `swift test --filter AssistTests` 合格
- [ ] `EntryView` で新しい Block を描く（箇条書きは「・」「1.」の行、コードは等幅＋背景、answerLine は太字「答え」＋本文）。答えの中も同じ描き方
- [ ] コミット

### Task 2: 画像を貼る・落とす

**Files:** Modify `Sources/CampusHub/Store/Assist.swift`、`Sources/CampusHub/Views/AssistView.swift`

**Interfaces — Produces:** `Assist.askImage(_ image: NSImage, text: String)`（`jpeg(_:maxSide:)` で 1600px と 360px のサムネイルにして `send`）

- [ ] `askImage` を足す（`captureRegion` の JPEG 作りと共通）
- [ ] 窓：`onPasteCommand(of: [.image, .png, .tiff, .fileURL])` と `onDrop(of: [.image, .fileURL])` で `askImage`。文字だけの貼り付けは TextField に任せる。入門の文に「⌘V で画像を貼る・ドラッグでも聞けます」
- [ ] `swift build` → コミット

### Task 3: 待ち時間の表示

**Files:** Modify `Sources/CampusHub/Services/AssistPrompts.swift`（`AssistEntry.started: Date`）、`Views/AssistView.swift`

- [ ] `AssistEntry` に `started = Date.now` を足し、答え待ちの行を `TimelineView(.periodic(from:, by: 1))` で「モデル（名前）を読み込んでいます…（N 秒）」（モデルが読み込み済みでなければ）／「読んでいます…（N 秒）」にする。読み込み済みかは `Assist.models` の state
- [ ] `swift build` → コミット

### Task 4: 続けて聞くボタン（両方の版）

**Files:** Modify `AssistPrompts.swift`（`AssistPrompts.followUps`）、`AssistView.swift`、`windows/src/main/assist-prompts.js`（`FOLLOW_UPS`）、`windows/src/renderer/ai.js`・`ai.css`、`windows/src/main/assist.js`（renderer に渡す）、Test `AssistTests.swift`・`windows/test/assist.test.js`

**Interfaces — Produces:** `AssistPrompts.followUps: [(label: String, text: String)]` ＝
`("もっとくわしく","今の答えを、もっとくわしく、順を追って説明してください。")`、`("ヒントだけ","答えは言わずに、自分で解くためのヒントだけを教えてください。")`、`("別の解き方","今とは別の考え方・解き方で説明してください。")`

- [ ] 試験：Swift と JS の文が同じ（node で Swift ファイルを読み比べる既存のやり方に合わせ、JS 側の試験で Swift ファイルから文字列を探す）
- [ ] 最後の答えが終わっていて失敗していないときだけ、答えの下にボタン。押すと `send(AssistTurn(text: 文))`
- [ ] `swift test`・`cd windows && node --test` 合格 → コミット

### Task 5: 実機での確認と記録

- [ ] `./scripts/build-app.sh --install` → 開いて、画面を操作して確かめる：設定のカード・窓・文で聞く・解き方で「答えを見る」・⌘V の画像・続けて聞く・⌃⇧Space（画面収録の許可）
- [ ] CLAUDE.md の「未確認」を確かめたものだけ消す・新しく足したものを書く → コミット
