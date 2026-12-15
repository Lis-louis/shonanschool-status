---
paths:
  - "windows/src/main/smart.js"
  - "windows/src/main/mail-ai.js"
  - "windows/src/main/google.js"
  - "windows/src/main/winx.js"
  - "Sources/CampusHub/Store/Smart.swift"
  - "Sources/CampusHub/Services/MailAI.swift"
  - "Sources/CampusHub/Services/LocalAI.swift"
  - "Sources/CampusHub/Services/Google/**"
  - "Sources/CampusHub/Views/MailView.swift"
  - "Tests/CampusHubTests/MailAI*.swift"
  - "windows/test/smart.test.js"
---

# メール・今日の優先タスク・提出の AI 確認・モデルを降ろす

## メール連携の終了（0.4.0・2026-12-03。0.10.0 で AI を使う人向けに戻した → 次の節）

- 大学メール（Gmail）の連携は、新しく作る別のアプリに載せるため、両方の版から削除した。フォームの控えメールでの回答済み判定（`formReceipt`）もなくなった。
- 以前の版が保存した Google の情報（シークレット・トークン・設定のメール項目）は、更新後の初回起動で一度だけ端末から消す
  （Mac `AppStore.removeMailData`・`LegacyGoogleSecrets`／Windows `store.js` の `removeMailData`・`deleteLegacyGoogleSecrets`）。Google 側の許可は取り消さない。
- `TodoCard` は `Views/TodoView.swift`、`DateExtractor` は `Services/DateExtractor.swift` に移した（Moodle で使うため）。

## AI で整理する：メールの復活・フォームの回答確認・今日のタスク（0.10.0・2026-12-10）

- 依頼：AI（lisorizon-winX／lisorizon-MLX）をつないでいる人向けに、メールの復活・Google フォームの回答の確認・「これをやったほうがいい」今日のタスク。
- 決めたこと（利用者に確かめた・2026-12-10）：メールはキャンパスハブに戻す（0.4.0 の「別のアプリに載せる」はやめた）／Google のログインは**使う人が自分の Google Cloud でクライアントを作る**（以前と同じ。作者の Cloud に 1 つ登録する方式ではない）／
  **AI が無い人には出さない**（言葉で仕分ける・決まった形の今日のタスクなどの代わりも出さず、lisorizon を入れてもらう案内 `aiInvite`／`AIInviteCard` を出す。WinX を入れてほしいため）／両方の版。
- 使えるか（`ready`）＝「AI に聞く」がオン・lisorizon が入っている・返答用の 3 つのモデルのどれかがある。Windows `smart.js` の `Smart.ready`／Mac `Store/Smart.swift` の `Smart.ready`。
- 作り（Windows）：`main/google.js`（OAuth・Gmail。本文 `body` は text/plain 優先、引用行を除いて 4000 字まで）、`main/mail-ai.js`（指示・答えの読み取り）、`main/smart.js`（裏の待ち行列・メール・控え・今日のタスク）、
  `renderer/logic.js` の `TodayPlan`、`app.js` の `mailView`・`todayCard`・`aiInvite`・`gmailSettings`。試験は `test/smart.test.js`。
- 作り（Mac）：`Services/Google/`（GoogleAuth・GmailClient）、`Services/MailAI.swift`、`Store/Smart.swift`（`askTask`・`taskQuestion` もここ）、`Models/Domain.swift` の `TodayPlan`・`MailMessage`・`MailAIResult`、`Views/MailView.swift`。試験は `MailAITests`。
- **指示の文は両方で同じ**（`mail-ai.js` の MAIL_SYSTEM・RECEIPT_SYSTEM・TODAY_SYSTEM ⇔ `MailAI.swift`、`main.js` の TASK_QUESTION ⇔ `AppStore.taskQuestion`）。node で同じことを確かめた。変えるときは両方。
- まちがいを防ぐ決まり：期限は AI の「M/D」と月日が合う日付が本文にあるときだけ（`verifiedDue`、時刻も本文から）／分類・番号は決まったものだけ／今日のタスクの**順番はアプリ**（`TodayPlan`：期限切れ・督促 → 24 時間 → 3 日 → もう出せる → そのほか → 締切なし、5 件）、AI はひとことだけで、日付の入ったひとことは捨てる／控えの照合は締切の 21 日前〜1 日後に届いたものだけ。
- （2026-12-15 に変更）フォームの控えの照合は AI を使わない形にした → `moodle-campus.md` の「フォームの提出確認」。`RECEIPT_SYSTEM` は無くなった。
- AI は裏で 1 つずつ、いちばん軽いモデル・考える時間なし。AI に聞くの窓で聞いているあいだは待つ。メールは 40 通取り、AI が読むのは大学・Moodle からの新しい 25 通まで（3 通ずつ）。本文と AI の結果はメモリだけ（保存しない）。
- 0.4.0 で入れた「以前の Google の情報を消す」処理は残した。クライアントを保存するときに消し終わった印を付ける（Mac `markMailDataRemoved`）ので、新しく入れたものは消えない。
- 2026-12-10 に Windows の実機（lisorizon-winX・Gemma 4 E2B）で、サンプルのメールの分類と期限（12/15 17:00 を本文で確かめて採用）、今日のタスクのひとことが出ることを確かめた。Mac は GitHub の Mac で `swift build`・`swift test`。
- **未確認**：実際の大学の Gmail での連携・分類（Google Cloud のクライアントがこの PC に無い）／フォームの控えメールでの回答済み（実物で）／「取りかかり方」を Moodle の課題で／
  Mac の実機すべて（メール画面・今日のタスク・設定のカード・取りかかり方・lisorizon-MLX での答え）。

## モデルを降ろす・メモリの上限・提出の AI 確認・今日の優先タスク（0.13.0・2026-12-11）

- 依頼：AI のモデルがずっと載ったまま → 必要なときだけ読み込む／学生が同時にほかのアプリを使っていてもよいメモリの量に／今日のタスクに順位／提出したのに未提出と出る → AI でも確かめる。
- 決めたこと（利用者に確かめた・2026-12-11）：モデルが使うのは**全体のメモリの 50% まで**（読み込んだあとも 6 GB か全体の 25% の多いほうを空ける）。AI に聞くの窓は最後の答えから 3 分（閉じたらすぐ）、裏の仕事は待ち行列が空になって 15 秒で降ろす。
- 降ろす：Windows `winx.js` の `Keeper`（`keeper.use`・`begin`・`end`・`release`、`unloadTargets`）⇔ Mac `LocalAI.ModelKeeper`。lisorizon の `POST /api/v1/models/unload`（winX・MLX とも）。
  降ろすのは**キャンパスハブが読み込ませたものだけ**（`use` のときに not_loaded だったもの）。学生が読み込んだもの・使い中（busy）は降ろさない。403（鍵の設定）なら以後は lisorizon の「10 分で降ろす」に任せる。アプリを終えるときも降ろす（3 秒まで待つ）。
  winX の unload は生成中でも取り消すので、busy のものには手を出さないこと。
- メモリ：`WinX.modelOrder(st, free, total)` ⇔ `LocalAI.modelOrder(_, freeGB:, totalGB:)`。読み込み済みのものは追加のメモリを使わないので使う。
- 提出の判定（プログラム）：`moodleSubmissionStatus`（両方で同じ文字列。`smart.test.js` が Scripts.swift と比べる）に「下書き (未提出)」→ `draft` を足した（「提出を編集する」も出るので先に見る。以前は提出済みにしていた）。
  投票・小テスト・アンケートの未回答のボタン（私の投票を保存する・小テストを受験する・アンケートに回答する）も足した。未提出・判定できないものだけ、提出状況の部分の文（`text`、1500 字まで）を返す（メモリだけ）。
- 提出の判定（AI）：`Smart.checkSubmissions`（両方）。今週の締切（14 日前〜8 日後）の notSubmitted／unknown を 12 件まで、3 件ずつ軽いモデルに。指示 `SUBMIT_SYSTEM` ⇔ `MailAI.submitSystem`（両方で同じ文。試験あり）。
  AI の「submitted」は、根拠の文がページにそのままある・題名の書き抜きではない・済んだ言葉（済・しました・完了…）がある・未提出／下書き／開始済み:／終了済み: などが無いときだけ採る（`verifiedEvidence`）。AI が未提出にすることはない。
  結果は `submittedAI`（`SubmissionStatus` は isDone）。Moodle 画面の「提出済み・回答済み」で根拠の文と「ちがう（未提出に戻す）」（`rejectAISubmit`、URL を `aiSubmitRejected` に保存して以後は聞かない）。同じページの文は 2 度聞かない（メモリだけ）。
  軽いモデルはページごとに別の配列（[…]\n[…]）で答えることがあるので、つないで読む。
- 診断ログ：今週の締切で未提出などと判定したものを 1 件ずつ「未提出などと判定：課題名（授業）→ 状態:判定の言葉」、AI で提出済みにしたものは根拠つきで残す（友だちの「提出したのに未提出」を確かめるため）。
- 今日の優先タスク：題を「今日の優先タスク」に。各行に順位（1〜5）と優先度（`TodayPlan.PRIORITY` ⇔ `TodayPlan.priorities`：最優先・高・中・低と理由）。順番はこれまでどおりアプリ。
- 2026-12-11 に Windows の実機（lisorizon-winX 0.1.11）で確認：E2B に 3 ページの提出確認を聞く（45 秒・提出済み／下書き／不明を正しく）→ 使い終わって E2B を降ろす。学生側の 12B は降ろさない（winX が自分の決まりで入れ替えた）。
- **未確認**：友だちの PC での「提出したのに未提出」（診断ログの「未提出などと判定」を送ってもらう）／画面（順位・優先度・AI の判断と戻すボタン・案内の 0.13.0）／Mac すべて（check-mac の build・test、MLX の unload、終了時に降ろす）。
