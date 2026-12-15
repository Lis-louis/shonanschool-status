# フォームの提出確認 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Google フォームの提出を控えメール（フォームの ID と日付）で見分け、未確認のものを「済んだ」と見せない。

**Architecture:** 照合は画面やメールから切り離した純粋な関数（Mac `FormMatch`／Windows `form-match.js`）に置く。控えの取り出し口は Mac が純正の「メール」、Windows が Gmail。判定の結果と記録は AppStore／store が持ち、API で読ませる。

**Tech Stack:** Swift 6・Swift Testing・AppleScript（osascript）、Electron・node:test

**Spec:** `docs/superpowers/specs/2026-12-15-form-receipts-apple-mail-design.md`

**進め方:** Louis が「全部進めてください」と承認済み。このセッションで順に実装する（Native）。

## Global Constraints
- 読むだけ。メールの送信・削除・印付け、フォームの送信はしない。回答の中身は保存も記録もしない。
- 判定・文言は Mac と Windows で同じ。AI の答えだけで `formReceipt` にしない。
- 控えが無いものを「未提出」と言い切らない：「期限切れ・提出は未確認」。残すのは締切から 14 日間。
- 控えの日時は、その回の授業日以後、締切の 1 日後まで。締切が無ければ授業日の 7 日後まで。
- `apiVersion` は 1 のまま。版（`windows/package.json`）は上げない。

## Review Focus
1. 毎週同じフォーム：先週の控えで今週を済みにしない（Task 2）
2. 授業中に出した控え（授業日の当日）：その回の分にする（Task 2）
3. `forms.gle` が開けない：合わせず「要確認」のまま（Task 3）
4. 「メール」の許可なし・時間切れ：前の判定を消さず、理由を出す（Task 3）
5. 前の版の「完了」の引き継ぎ：フォーム以外の「完了」は消さない（Task 1）

---

### Task 1: 期限切れを残す・「完了」の使い回しを直す（Mac）
**Files:** Modify `Sources/CampusHub/Web/Scripts.swift`（parseCourseForms）・`Models/Domain.swift`・`Store/AppStore.swift`・`Views/Components.swift`／Test `Tests/CampusHubTests/FormMatchTests.swift`

**Interfaces:** Produces `Deadline.opens: Date?`・`MoodleForm.opens: Date?`（授業日）、`struct DoneMark: Codable, Equatable { var title: String; var due: Date? }`、`static func DoneMarks.keep(_ marks: [String: DoneMark], items: [String: DoneMark]) -> [String: DoneMark]`、`static func DoneMarks.migrate(ids: Set<String>, items: [String: DoneMark], receipted: Set<String>) -> [String: DoneMark]`

- [ ] 試験：締切が 13 日前のフォームは `deadlines` に残り、15 日前は `skipped` になる。`opens` が授業日になる
- [ ] 試験：同じ ID で題名か締切が変わると `keep` が外し、一覧に無い ID は残す。`migrate` は控えの無い `f-` だけ外し、ほかの ID は残す
- [ ] `swift test --filter FormMatch` が落ちることを見る → 実装 → `swift test` が全部通る
- [ ] 期限切れのフォームの文：「期限切れ・提出は未確認（出していればチェックしてください）」
- [ ] コミット

### Task 2: 照合（Mac）
**Files:** Create `Sources/CampusHub/Services/FormMatch.swift`／Modify `Store/Smart.swift`・`Services/MailAI.swift`（AI の照合と `receiptSystem` を外す）／Test `FormMatchTests.swift`・`MailAITests.swift`

**Interfaces:** Produces `struct FormReceipt: Codable, Hashable { var formID: String?; var title: String; var date: Date }`、`FormMatch.Item { id, title, formID: String?, opens: Date?, due: Date? }`、`FormMatch.formID(_ url: String) -> String?`、`FormMatch.match(_ items: [Item], _ receipts: [FormReceipt]) -> [String: FormReceipt]`

- [ ] 試験：`/forms/d/e/ABC/viewform?x=1` と `/forms/u/0/d/e/ABC/viewscore` は `ABC`、`forms.gle/x` は nil
- [ ] 試験：同じ ID・12/8 の回と 12/15 の回に 12/8 の控え 1 通 → 12/8 の回だけ。当日の控えも入る
- [ ] 試験：締切の 1 日後までは入り、2 日後は入らない。題名が同じで ID が違えば合わない
- [ ] 試験：日付の無い項目は、同じ ID の項目も控えも 1 つずつのときだけ合う
- [ ] 試験：ID が無いときは、題名がそのまま入り、回の番号（第11回・１１回・1209）も同じときだけ合う
- [ ] 実装 → 全部の試験 → コミット

### Task 3: 純正の「メール」から読む・記録（Mac）
**Files:** Create `Sources/CampusHub/Services/AppleMailReceipts.swift`・`Services/FormLinks.swift`／Modify `Models/Config.swift`（`appleMailReceipts = false`）・`Store/AppStore.swift`・`Views/SettingsView.swift`・`Views/Components.swift`・`scripts/build-app.sh`（`NSAppleEventsUsageDescription`）

**Interfaces:** Consumes `FormReceipt`・`FormMatch`。Produces `AppleMailReceipts.fetch(days: Int) async throws -> [FormReceipt]`、`AppleMailReceipts.parse(_ raw: String, now: Date) -> [FormReceipt]`、`FormLinks.resolve(_ url: URL) async -> String?`、`AppStore.receiptRecords: [String: ReceiptRecord]`（`title, course, formID, date`）

- [ ] 試験：作り物のメールから ID・件名・日時だけが出て、回答の文が結果のどこにも無い
- [ ] 試験：記録は、題名と締切が同じ項目だけを次の起動でも回答済みにする
- [ ] 実装。AI が使えなくても、読み込みのたびに照合する。失敗したら記録はそのまま、理由を設定と診断ログに出す
- [ ] 全部の試験 → `scripts/build-app.sh` → コミット

### Task 4: API
**Files:** Modify `Services/LocalAPI.swift`・`windows/src/main/api.js`・`API.md`／Test 両方の API の試験
- [ ] 試験：`forms[]` に `status`・`due`・`submittedAt`、`items[]` に `submittedAt`。無いときは null
- [ ] 実装 → 両方の試験 → コミット

### Task 5: Windows 版
**Files:** Create `windows/src/main/form-match.js`・`windows/test/form-match.test.js`／Modify `parsers.js`・`store.js`・`smart.js`・`google.js`・`mail-ai.js`・`renderer/logic.js`・`renderer/app.js`
- [ ] Task 1・2 と同じ例の試験を書く → 実装（控えは Gmail の本文から ID を取る）→ `node --test windows/test/*.test.js` → コミット

### Task 6: 実機で確かめる
- [ ] Mac に入れて、本物の控えで確かめる。控えのある回は回答済み、無い回は済みにならないこと
- [ ] `.claude/rules/` の `moodle-campus.md`・`ai-smart.md`・`local-api.md` を直す → コミット・プッシュ

### Task 7: personal-suzu
**Files（personal-suzu）:** Create `Sources/PSConnectors/CampusHubAPI.swift`／Modify `PSConnectors/Campus.swift`・`PSCore/Secrets.swift`・`PSModel/Settings.swift`・`PersonalSuzu/AppModel.swift`・`PersonalSuzu/SettingsPage.swift`／Test `ConnectorSyncTests.swift`

**Interfaces:** Consumes Task 4 の JSON。Produces `CampusHubAPI.fetch(port: Int, token: String) async throws -> HubForms`、`CampusImporter.applyForms(_ f: HubForms) throws -> Summary`
- [ ] 試験：未確認のフォームは 1 回だけタスクになる。`formReceipt` で終わったになる。つながらないとき・一覧から消えたときは何も変えない
- [ ] 実装 → `scripts/psuzu test` → 文書（DESIGN・GUIDE・DECISIONS）→ コミット・プッシュ
