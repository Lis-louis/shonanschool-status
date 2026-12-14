# CLAUDE.md

キャンパスハブ：Mac 版（Swift / `Sources/CampusHub`）と Windows 版（Electron / `windows/`）の2本立て。
片方を直したら、もう片方にも同じ問題がないか確認すること。

リポジトリ：https://github.com/Lis-louis/shonanschool-status（旧名 my-school-status。アプリの表示名「キャンパスハブ」は変えていない）

## git

- コミットとプッシュは **Lis-louis** で行う（2026-12-08 Louis【決定】。どのリポジトリでも同じ）。名前とメールは git の全体の設定に入れてある。リポごとに別の名前を入れない

## Windows 版の配布と自動更新

- 配布は GitHub Releases。`windows/package.json` の `version` を上げて main に push すると、
  `.github/workflows/release-windows.yml` がテスト → ビルド → Release（タグ `v<version>`）公開まで行う。
  version を上げない push では何もしない。exe はリポジトリに入れない（`.gitignore` 済み）。
  アップロードは `gh release` で行い、latest.yml を最後に上げる。途中で失敗したら Actions の Run workflow で足りないファイルを上げ直せる。
  （v0.3.0 は electron-builder の `--publish always` でのアップロードに失敗し、blockmap だけの Release が残っている。0.3.1 から今の方式）
- アプリ側は `windows/src/main/updater.js`（electron-updater）。配布版でだけ、起動10秒後と3時間ごとに確認 →
  裏でダウンロード → 画面上部に「再起動して更新」（`app.js` の `updateBanner`）。押さなくても終了時に入れ替わる。
- 0.3.0 で導入。0.2.0 以前は自動更新がないので、利用者は一度だけ手で入れ直す必要がある。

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

## Moodle の Google スライドをアプリ内で開く（0.13.1・2026-12-14）

- 依頼：コースの「URL」の活動（例：分室1用のGeegleスライド → docs.google.com/presentation）を押しても開かない。利用者の選択で**アプリ内ブラウザで開く**。
- 調べたこと：Moodle と同じ形のページ（href・window.location.href・window.open・303・meta refresh・JS の移動）を手元で作り、0.13.0 の BrowserController で押すと、どれも既定のブラウザへ渡していた（shell.openExternal は呼ばれる）。
  それでも実機の Chrome にはタブが開いていなかった。原因は特定できていない（本物の Moodle はこの PC の Electron からログインできず試せない）。
- 決まり：`SafeURL.opensInApp`（Windows `config.js` ⇔ Mac `Config.swift`、同じ例の試験 `core.test.js`・`opensGoogleSlidesInApp`）。大学のドメイン＋ Google のスライド・ドキュメント・ドライブとそのログイン（`GOOGLE_HOSTS`・`*.googleusercontent.com`）。
  **Google フォームは今まで通り既定のブラウザ**（`isGoogleForm`）。今のページが accounts.google.com なら、大学のアカウントのログイン（SSO）へ進めるよう、どの https もアプリ内。自動ログイン・テーマの CSS は今まで通り大学のドメインだけ（`isTrusted`）。
- Google のログインを初めて開いたときに案内（大学のアカウントで／だめなら … →「既定のブラウザで開く」）。既定のブラウザへ渡したときは画面に「○○ は既定のブラウザで開きました」、診断ログに「既定のブラウザで開く: ホスト」（失敗も）。
- 2026-12-14 に Windows（Electron）で本物の Google スライドの URL を開き、アプリ内で Google のログイン画面が出ることを確認。
- **未確認**：大学の Google アカウントでアプリ内からログインできるか（Google が「安全でないブラウザ」として断ることがある。そのときは「既定のブラウザで開く」）／Mac の画面すべて／フォームなどを既定のブラウザに渡したときに本当に開くか（診断ログで確かめる）。

## 押したページが開かない不具合と、マイコースから開く（0.13.2・2026-12-14）

- 依頼：Moodle の「ブラウザ」はダッシュボードではなくマイコースから開く。「ここが開く」と書いてあるのに開かない、という報告を直す。
- 原因：(1) キャンパススクエアは未ログインで各ページ（`campussquare.do?_flowId=…`）を直接開くと「認証エラー」→ ポータルのログインへ移し、ログイン後はポータルのトップに出る。画面のブラウザは押したページに戻していなかった（裏の読み取りは開き直していた）。
  (2)「成績」の初期値が推定の SIW0001300（実際は「単位修得状況照会」）。メニューの「履修成績照会」は SIW0001200。「シラバス」の初期値（推定の SYW0001000）は、学生だと「実行権限エラー」→ 大学のシラバス検索 `https://syllabus.shonan-it.ac.jp/`（ログイン不要）にした。(3) アプリ内で開けないリンク（Google フォームなど）を押すと、関係のないページの「ブラウザ」に切り替わっていた。最初のページが外へ移ると真っ白だった。
- 直し（両方の版で同じ）：`ReturnTarget`（Windows `return-target.js` ⇔ Mac `Web/ReturnTarget.swift`、同じ例の試験）。開いてから 60 秒以内にログイン画面が出たら、ログインのあと一度だけ開き直す。出席のサイトは `afterAttendance` が行うので対象外。
  以前の「成績」「シラバス」の初期値は一度だけ直す（`fixOldURLs`。自分で選んだページは変えない）。`startURL` の Moodle は `/my/courses.php`。外のリンクは既定のブラウザで開き、画面は切り替えずに知らせる。
- Mac：起動時の更新を画面の `.task` から切り離した（読み込み中にウィンドウを閉じると取り消され、時間割・休講が「失敗」になっていた。診断ログに 26 件）。
- 診断ログに、押して開いたキャンパススクエアのページの番号と題が残る（「開いたページ: SIW0001200-flow「…」」）。
- 2026-12-14 に Electron で確認：本物のサイトに未ログインで「成績」→ ログイン画面に移ること／にせのサイトで、自動ログインのあと「成績」に戻ること・最初にフォームへ移る URL で真っ白にならないこと。
- 2026-12-14 に Mac の実機で確認：Moodle はマイコースから開く／成績・シラバス・休講・時間割が、書いてある名前のページを開く。
- **未確認**：Windows の実機での画面／時間切れのあとで押したときの戻り（Mac の実機）。

## 起動の演出（0.5.0・2026-12-03）

- 鈴 AI（`../suzu_ai` の `Sources/SuzuLook`）と同じ lisorizon の演出。Mac は `Sources/CampusHub/Intro/`（コピー）、Windows は `renderer/intro.js`（canvas で描き直し）。
  時刻やばらつきは両方で同じ値（テストあり）。鈴 AI 側を変えたら、ここも両方直す。
- 起動につき一度だけ（Mac `AppStore.introVisible`、Windows は `?intro=1`）。設定は `showIntro`。ロゴの画像が無い・演出に失敗したときは出さずにアプリへ入る。
- ロゴ `lisorizon_logo.png` は MIT License の対象外（ガイドライン 7章）。ロゴ用のフォントはこのリポジトリに入れない。

## 全画面の背景（星と花びら・0.6.0・2026-12-03）

- 起動の演出と同じ星・花びらに、光の粒と十字のきらめきを足したもの。Mac `Intro/HomeSky.swift`、Windows `renderer/sky.js`（数・色・計算は同じ）。
  全画面で、カードの後ろに描く。コマ数は画面の更新速度に合わせる（起動の演出も同じ。鈴 AI からのコピーのうち、コマ数の上限だけ外した）。動きを減らす設定・ほかのアプリを使っているあいだ・起動の演出中は動かさない。

## Mac 版の配布（0.6.1 から .pkg を再開。自分でビルドする方法も残す）

- 2026-11-25 に .pkg をやめた（署名・公証なしではうまく入らない人がいた）が、2026-12-03 に、署名なしと分かったうえで配ると決めた。
  ダウンロードした .pkg は macOS に止められるので、利用者は「プライバシーとセキュリティ → このまま開く」で入れる（README の方法 A）。
- `scripts/build-pkg.sh`＋`packaging/macos/`（画面は鈴 Suzu のインストーラーと同じ流れ）。`.github/workflows/release-mac.yml` が version を上げた push で同じ Release に `.pkg` を足す。
- 自分で更新する道：README の方法 B（`git clone` → `./scripts/build-app.sh --install`、更新は `git pull` → 同じコマンド）。
  .pkg で入れたアプリも入れ替えられるよう、postinstall で持ち主をユーザーにし、build-app.sh は消せないときだけ sudo を使う。
- **未確認**：実際にダウンロードした .pkg を別の Mac で入れること。
- 版は Windows 版と共通で、`windows/package.json` の `version` が唯一の元（`build-app.sh` が Info.plist の
  `CFBundleShortVersionString` に入れる。`APP_VERSION` で上書き可）。.app は arm64 + x86_64 のユニバーサル（`ARCHS="arm64"` で片方だけ）。
- アプリ側：`Sources/CampusHub/Services/AppUpdater.swift` は**お知らせだけ**。.app で起動したときだけ、起動10秒後と3時間ごとに
  GitHub API の releases を見て、今より新しい版のタグ（下書き・プレリリース以外）があれば（`UpdateCheck.pick`、テストあり）
  画面上部の `UpdateBanner` に「インストーラーを開く」（その版の Release）と「自分で更新」（README.ja.md の `#mac-版`）を出す。
  ダウンロード・入れ替えはしない。README の見出し「#### Mac 版」を変えるときは `UpdateCheck.howToUpdateURL` も直すこと。
- **未確認**：お知らせの表示。`APP_VERSION=0.3.5 ./scripts/build-app.sh --install` で古い版として入れ、起動10秒後にバナーが出て
  2つのボタンで Release と README が開くこと。

## 外のアプリ向けの API（0.7.0・2026-12-08）

- 依頼：同じ端末の中で、キャンパスハブの情報を読むアプリを作るための API。別の端末で使う人のために、広げても Wi-Fi の中まで。
- 決めたこと（利用者に確かめた）：時間割（時限の時刻つき）・課題と締切・休講と補講・お知らせを渡す／読む＋「読み直して」／鍵が必須／Mac 版と Windows 版の両方。
  既定はオフ、オンにすると 127.0.0.1 だけ。「Wi-Fi の中も」をオンにしたときだけ家の中の住所（`isPrivate`）から受ける。`Origin` つき（ブラウザ）は 403。
- 鍵は `chk_` ＋ 32 バイト。保存はハッシュ（SHA-256）だけ：Mac は UserDefaults `apiTokens.v1`、Windows は `settings.json` の `apiTokens`。
- 時限の時刻は設定 `periodTimes`（既定 1 限 09:00-10:30 …）。**大学の正式な時刻はまだ確かめていない**（推定）。時間割の見出しに時刻があればそちらを使う。
- 道と JSON の形は `API.md`。両方の版で同じにすること（Mac `LocalAPI.swift`／Windows `windows/src/main/api.js`、試験はそれぞれ `LocalAPITests`・`windows/test/api.test.js`）。
- Mac の試験は AppStore を作ると止まる（WebKit などを作るため）ので、`LocalAPISource` の作り物で試験している。
- **未確認**：Windows の実機での動き（Mac の Node で `node --test` は通した）。別の端末から Wi-Fi 越しにつなぐこと。設定画面の見た目。


- 「更新」のあと、カレンダーの Moodle の予定を今月だけ読み直していたため、来月などを開いたまま更新するとその月の予定が消えたままだった。
  読み込み済みの月も読み直す（Mac `AppStore.monthsToReload`／Windows `store.js` の `monthsToReload`、テストあり）。
- Mac 版の締切の通知が、「完了」にしたやることも通知していた（Windows 版は出さない）。`doneIDs` を除き、「完了」の切り替えで予定を入れ直す。
- **未確認**：画面での確認（カレンダーで来月を開いて ⌘R → 予定が残ること／Mac で「完了」にした締切の通知が来ないこと）。

## AI に聞く（Windows 版・2026-12-08／Mac 版・2026-12-08）

- 依頼：課題でわからない問題を AI に聞く支援ツール。使う AI は lisorizon-winX（Windows）／lisorizon-MLX（Mac）だけ（この PC の中だけ。外の AI は使わない、と利用者が決めた）。Windows から作り、Mac はそのあと。
- 決めたこと（利用者に確かめた）：設定でオン・オフ（既定はオフ）／モードは「答えだけ」と「解き方」（ヒントで導いて最後に答え）の 2 つ／
  Moodle の情報ではなく画面を渡す（Gemini の画面検索のように）／ほかの学生にも配るので、lisorizon のインストールを頼み、キャンパスハブからも入れられるように／授業に沿った説明は、できれば。
- 作り：`windows/src/main/assist.js`（窓・画面の範囲選び・やりとり）、`winx.js`（lisorizon-winX を探す・起こす `--serve --hidden`・入れる・モデルを取る・ストリーム）、
  `assist-prompts.js`（モードごとの指示・メッセージの組み立て・コース名の推定）、`renderer/ai.html`・`ai.js`・`ai.css`・`aimd.js`（答えの表示。解き方では「【答え】」の行を折りたたむ）、
  `renderer/capture.html`・`capture.js`（範囲を選ぶ全画面の窓）、`preload-ai.js`。試験は `windows/test/assist.test.js`。
- 画面から：`desktopCapturer` でカーソルのある画面を撮り、全画面の窓でドラッグ → 切り抜いて長い辺 1600px までの JPEG を `image_url` で送る。Ctrl+Shift+Space（`globalShortcut`）でどこからでも。
  このページから：アプリ内ブラウザ（表示中か最後に表示したもの）の `#region-main` の innerText（選んだ部分があればそれだけ、選んだ選択肢に［選択中］の印）。文が 200 字未満なら見えている部分を画像で送る。
- Google フォームは大学のドメインではないので、アプリ内ブラウザでは開かず既定のブラウザで開く（今まで通り）。そのため Google フォームは「画面から」で聞く。
- lisorizon-winX：API は既定でオフだが `--serve` で起こせば始まる。鍵なし（`require_key` が既定のオフ）でモデルの取得（`/api/v1/models/pull`）もできる。鍵が要る設定だと断られるので、そのときは lisorizon-winX の画面で入れるよう案内する。
- 2026-12-08 に実機（Windows・lisorizon-winX 0.1.3・gemma-4-E2B）で確認：止まっている lisorizon-winX を自動で起こして答える／画面の範囲を選んで聞く（画像つき）。
- 0.8.1：既定でオン（利用者の指示。0.8.0 でオフのまま保存した人も `aiDefaultApplied` で一度だけオン）。ただし勝手には入れず、使うときに
  「lisorizon-winX を入れて使えるようにする」（`Assist.setupAll`：lisorizon-winX → モデル）を押してもらう。lisorizon-winX が無いときの Ctrl+Shift+Space は、範囲を選ばせずに案内の窓を開く。
- **返答専用の 3 つのモデル（0.8.2）**：作業中でメモリが足りず lisorizon-winX にモデルを降ろされることが多いため、利用者の指示で、空きメモリに合わせて切り替える（利用者に確かめた）。
  - 3 つ＝画像を読める Gemma 4 の E2B（軽い）・E4B（ふつう）・12B（賢い）（`WinX.TIERS`。need は lisorizon-winX のおすすめの表と同じ、モデル＋画像の部品＋16k 字句の会話のメモリ）。
  - 入れるのは PC のメモリで動くものだけ（`tiersFor`：全メモリ 12 GB 以上で E4B、24 GB 以上で 12B）。
  - 聞くたびに `modelOrder`：今の空き（`os.freemem`）＋読み込み済みの 3 つの分で、need＋2 GB（lisorizon-winX が読み込む条件）に収まるいちばん賢いものから軽い順。
    `isMemoryError`（memory_low・model_cooldown など）なら次の軽いモデルで聞き直し、答えの上に「メモリが足りないため、… で聞き直しました」。
  - 学生がほかのモデルを入れていても使わない。lisorizon-winX が止まっているときは、モデルのフォルダから入っているものを調べる（`modelsOnDisk`）。
  - 2026-12-08 に実機（31 GB・空き 25 GB）で 12B が選ばれて答えることを確認。**未確認**：メモリが足りないときに軽いモデルで聞き直すところ（このPCでは起こせなかった）、3 つを続けて入れるところ。
- **0.8.0 の不具合（友だちの PC で入らなかった）**：lisorizon-winX のインストーラー（Tauri の NSIS・currentUser）の既定の入れ先は `%LOCALAPPDATA%\lisorizon-winX`（設定・モデルと同じフォルダ）なのに、
  `%LOCALAPPDATA%\Programs\lisorizon-winX` だけを見ていたため「入れ終わりましたが、見つかりません」になった。0.8.1 でレジストリの InstallLocation（HKCU の Uninstall\lisorizon-winX）・既定の場所・Programs・running.json の順に見る（`WinX.exePath`）。
  開発機は前に入れ先を選んだため Programs にあり、気づかなかった。生成された installer.nsi（`C:\lzw
elease
sisd\`）で確かめた：/S でもスタート メニューとデスクトップのショートカットを作る（/NS なら作らない）。
- 入れたあと（キャンパスハブが入れたときだけ）、ショートカットが無ければ念のため作る（`WinX.ensureShortcuts`）。
- **未確認**：0.8.1 で、まだ入っていない PC での「lisorizon-winX を入れて使えるようにする」（0.8.0 は友だちの PC で失敗）／「おすすめのモデルを入れる」／「このページから」を Moodle の小テストで／解き方モードの画面での見た目／Google フォームの実物で答えの正しさ。
- **Mac 版（lisorizon-MLX・0.9.0）**：Windows 版と同じモード・同じ指示・同じ 3 段とメモリの選び方。**指示の文を変えるときは両方**（`assist-prompts.js` ⇔ `Services/AssistPrompts.swift`。文が同じことは node で確かめた）。
  - 作り：`Services/LocalAI.swift`（winx.js にあたる：`tiers`・`tiersFor`・`modelOrder`・`isMemoryError`・`modelsOnDisk`・`start`・`pull`・`chat`・`install`）、`Services/AssistPrompts.swift`（指示と `AnswerFormat`＝【答え】を折りたたむ）、
    `Store/Assist.swift`（assist.js にあたる。窓は NSWindow＋NSHostingView、近道は Carbon の `RegisterEventHotKey` で ⌃⇧Space）、`Views/AssistView.swift`（窓・`AISetupBox`・設定の `AISettingsCard`）。試験は `Tests/CampusHubTests/AssistTests.swift`。
  - lisorizon-MLX：bundle ID `com.lisorizon.mlx`。起こすのは lisorizon の CLI と同じ（動いていれば分散通知 `com.lisorizon.mlx.serve`、止まっていれば `open -g -j -b com.lisorizon.mlx --args -serve YES -hidden YES`）。
    入れるのは GitHub の最新の `lisorizon-MLX-<版>.zip`（`digest` の SHA-256 を確かめる）→ ditto で開く → `/Applications`（書けなければ `~/Applications`）→ lsregister。Apple シリコン・macOS 15 以上だけ（`unsupportedReason`）。
  - モデルの ID はフォルダ名（`gemma-4-e2b-it-4bit`・`gemma-4-e4b-it-4bit`・`gemma-4-12B-it-4bit`、取るのは `mlx-community/…`）。need（3.7／5.7／11.6 GB）は**推定**（MLX の README に表が無いため、重さ＋会話の分）。空きメモリは vm_statistics の free＋inactive＋purgeable＋speculative。
  - 画面から：macOS の `screencapture -i`（範囲を選ぶ）で撮る。画面収録の許可が無ければ `CGRequestScreenCaptureAccess` を出して、許可の場所を案内する。このページから：`callAsyncJavaScript` で Windows 版と同じ `pageScript`、文が 200 字未満なら `takeSnapshot`。
  - Swift の toolchain がこの Windows の PC に無いため、`.github/workflows/check-mac.yml`（Swift を変えた push で `swift build`・`swift test`、エラーは注釈に出す）で確かめた（a53128c で合格）。
  - 2026-12-09 に Mac の実機（M6・24 GB・lisorizon-MLX 0.6.0）で確認：AI の窓／⌘V で貼った画像で聞く／解き方の答えのストリーム・「答えを見る」・箇条書き／続けて聞くボタンが出る／12B が memory_low で E4B に聞き直す。
  - **未確認（Mac の実機）**：設定のカード・サイドバーの「AI に聞く」・ブラウザの ✨／lisorizon-MLX を入れる（まだ入っていない Mac で）・モデルを取る／⌃⇧Space と画面収録の許可の流れ／窓に画像をドラッグ／続けて聞くボタンを押したあと／答えが空で終わったときの聞き直し（`empty_answer`）の画面。
- **使いやすさ（2026-12-09・両方の版）**：
  - 答えの下に「もっとくわしく」「ヒントだけ」「別の解き方」（`AssistPrompts.followUps` ⇔ `assist-prompts.js` の `FOLLOW_UPS`。文が同じことは node の試験で確かめる）。
  - 解き方の答えは、次の見出し・次の「**ポイント**」・次の【答え】まで隠す（前は【答え】の行だけで、続きの行が見えていた）。箇条書き・コードも整える。Mac `AnswerFormat.blocks` ⇔ `aimd.js`。
  - 実機の Gemma 4 は指示に反して `$x$`・`\text{H}_2` などを書くので、表示で普通の文字にする（`plainMath`・`tex`。両方で同じ例の試験）。
  - 答えが空のまま終わった（途中でモデルを降ろされた）ときも、軽いモデルで聞き直す（code `empty_answer`、`retryNote`）。実機で 12B が途中で降ろされて「答えが返ってきませんでした」で止まっていた。
  - Mac だけ：⌘V で貼った画像・窓に落とした画像で聞く（`Assist.askImage`・`pastedImage`）、待ち時間「モデルを読み込んでいます…（N 秒）」（`AssistEntry.waitingText`）、「表示」メニューの「AI に聞く」（⌘⇧A）。
  - この Mac には Node が無いので、Windows の試験は公式の Node（LTS）を一時的な場所に置いて `node --test` した。
- **0.9.2（2026-12-09・保守）**：
  - Mac：更新の知らせをページの上に並べる（`safeAreaInset` で重ねていたため、スクロールした中身が下にもぐって隠れていた）。時限の時刻の空欄は「未設定（例 …）」。
  - AI に聞く（両方）：答えが空のときは `finish_reason` で分ける（`LocalAI.emptyAnswer(finish:)` ⇔ `WinX.emptyAnswer`）。途中で切れた＝軽いモデルで聞き直す／`length`＝聞き直さず「よく考えてから答える」をオフにするよう伝える。
    `$…$` の中に日本語があれば数式にしない（お金の $）、コード（`…`）の中は変えない。番号つきの手順は AI の番号のまま（Mac `.list(start:)`／Windows `<ol start>`）。
  - 時間割が月〜金だけなのは、大学の時間割の表に土曜の列が無いため（不具合ではない）。

## 使い方の案内（ツアー・2026-12-10）

- 依頼：Moodle をアプリで開けることを知らない人が多い → はじめに、押しながら使い方を覚える案内。スキップできる。リリースごとに、使っている人には新しい機能を紹介し、はじめての人とは分ける。
- 決まり：`tourSeenVersion`（設定）が空＝はじめての人 → 全体の案内（`FULL`）。空でなければ、それより新しく今の版以下の `WHATS_NEW` の手順だけ（`showWhatsNew` でオフにできる）。
  終えても飛ばしても今の版を入れる。案内を入れる前から使っている人（設定はあるが `tourSeenVersion` が無い）は `0.11.0` を見たことにする（新しい機能の紹介になる）。
  「〜を押してみてください」の手順（`until`）は、光っているところを実際に押すと進む（ほかは暗くして押せない）。「ここが Moodle です」ではアプリ内ブラウザを下げて吹き出しの場所を作る（`gap`）。
- **新しい版で機能を足したら**：`renderer/tour.js` と `Views/Tour.swift` の両方の `STEPS`・`WHATS_NEW` に足す（`{ version: 'x.y.z', steps: [...] }`）。光らせる場所は Windows は `card({ tour: '名前' })`・`data-tour`、Mac は `.tourAnchor("名前")`。
  文が両方で同じことは `windows/test/tour.test.js` が Tour.swift を読んで確かめる。
- 作り：Windows `renderer/tour.js`（`TourPlan`・`Tour`。`app.js` の render の最後で `Tour.update()`、起動の演出のあと `Tour.autoStart()`、設定の「使い方の案内」）。
  Mac `Views/Tour.swift`（`TourPlan`・`TourModel`＝`AppStore.tour`・`TourOverlay`・`tourAnchor`。RootView に重ねる）。試験 `tour.test.js`・`TourTests`。
- **未確認**：両方の版の画面（光らせる位置・吹き出しの位置・押して進むこと・アプリ内ブラウザを下げるところ）。特に Mac で WKWebView の上に幕が重なるか。

## 出席登録（出席キーワード登録・2026-12-10）

- 依頼：キャンパススクエアの出席登録（https://syusseki.shonan-it.ac.jp/campusaa/、1〜10 の番号形式）をアプリに。ID・パスワードはキャンパススクエアと同じ（ログインページにもそう書いてある。学籍番号のアルファベットは大文字）。
- 確かめたこと（2026-12-10 に実際にログイン）：ログインページは `#userNameInput`・`#passwordInput`・`#login-form button[type=submit]`（キャンパススクエアと同じ）。
  ログイン後は「出席キーワード登録／授業一覧」：その日の授業の表 `table.keywordTorokuJugyoList`（No・状態「申告済」・授業実施日・時限・開講科目名・担当教員・時間割コード・開講所属）。
  未申告の授業は `ShukketsuShinkoku(年度, 時間割所属, 時間割コード, 授業日, 時限)` で `jugyoListForm` を送って選ぶ。画面を開いて 60 秒で自動ログアウト（alert が出る）。
  **番号を入れる画面はまだ見ていない**（確かめた時刻には 3 コマとも申告済で、授業中でないと進めない）。
- 作り：ホームに「出席登録」のカード（今日の授業があるとき）。授業一覧は裏のウィンドウでログインして読み、すぐログアウト（授業の時間＝始まる 10 分前〜終わるまでは、更新のあとに自動で。10 分に 1 回まで）。
  「出席を登録」で、アプリ内ブラウザに出席のサイトを開き、自動ログイン → その授業を選ぶところまでアプリが行う。**番号は学生が公式の画面で選ぶ**（番号を順に試すようなことはしない）。
  選んだ先の画面の作り（入力欄・ボタン。値は入れない）を診断ログに「出席：選んだ先のページの作り: …」として残す → これを見て、アプリの中に 1〜10 のボタンを作る（次の作業）。
- Windows：`main/attendance.js`（`Attendance`・`classNow`・`upperCreds`）、`scripts.js` の `attendanceList`・`attendanceSelect`・`attendanceShape`・`attendanceLogout`、`browser.js` の `afterAttendance`・出席のサイトの自動ログイン、`app.js` の `attendanceCard`。試験 `test/attendance.test.js`。
  Mac：`Store/Attendance.swift`（`AttendanceRules`）、`Views/AttendanceView.swift`、`BrowserController.afterAttendance`、`Scripts.swift`（文は Windows 版と同じ）。試験 `AttendanceTests`。設定 `showAttendance`。
- 2026-12-10 に Windows で、アプリと同じ部品で授業一覧 3 件（申告済）を読めた。**未確認**：授業中の「出席を登録」（授業を選ぶ・番号の画面）、両方の版の画面の見た目、Mac の実機。

## AI に聞くの精度（2026-12-10）

- 依頼：AI の答えの精度を上げたい。lisorizon 側にスキルを足しているので、それを使ってもよい。Mac と Windows のやり方のちがいも確かめる。
- 測り方：`bench/ai`（問題 24 問・採点・`render.ps1` で問題を画像に）。アプリと同じ指示（assist-prompts.js）で、lisorizon-winX・lisorizon-MLX のどちらにも使える
  （`node bench/ai/run.js --models <モデル> [--tools] [--mode explain] [--image|--ocr] [--system 指示.txt] [--out 結果.json]`、`--rescore` で数え直し）。送る先は 127.0.0.1 だけ。
- 入れたもの（両方の版）：
  - **計算の道具** `calc`（Windows `calc.js`／Mac `Services/Calc.swift`。eval・NSExpression は使わない、同じ例で同じ答え）。AI は式を立て、計算はアプリ。
    lisorizon の `tools` で呼ばれたとき・文で `calc(式)` と書いたとき・式だけを答えにしたとき（`bareExprs`）のどれも計算して返す（`assist-tools.js`／`AssistTools.swift`）。指示の先頭に `TOOL_LINE`。
  - **計算の確かめ**：答えの中の「式 = 数」を計算し直し、まちがっていれば正しい結果を返して答え直してもらう（`wrongEquations`。丸め・「約」は許す。三角関数は度・ラジアンの取りちがえがあるので確かめない）。
  - **画面の切り抜きに OCR の文を添える**（Windows `ocr.js`：Windows PowerShell 5.1 から Windows.Media.Ocr（日本語）、1 枚 6 秒ほど／Mac `Services/OCR.swift`：Vision）。記号は OCR がまちがえるので「画像を正とする」と伝える。
  - 答えの下に「計算はアプリで正確に行いました（N 回）」。
- 結果（Windows・CPU で動く lisorizon-winX 0.1.8、答えだけ、24 問）：
  E4B 46% → 道具 58% → 式だけの答えも計算 67%／12B 50% → 道具 63%／E2B 道具 58%。選ぶ問題（知識）はもとから 7/7 で、伸びたのは計算。
  「途中の考え方を書いてから【答え】」の指示（bench/ai/answer-work.txt）は E4B で 50% に下がった（道具を呼ばずに自分で計算する）ので入れていない。
  ただし **12B では 92%（22/24・1 問 30 秒）**、E2B では 63%（道具だけは 58%）。**次の作業（Mac 側で続ける）**：モデルごとに指示を変える案
  （12B のときだけ考え方つき・答えだけモードでは考え方を折りたたむ）を、計算の確かめ（wrongEquations）入りでもう一度測ってから決める。
  計算の確かめを入れた版・解き方モード・画像だけ／画像＋OCR は、まだ測っていない（Windows で途中まで）。「よく考えてから答える」は正しくなるが CPU では 1 問 40〜100 秒。
- lisorizon のスキル（2026-12-10 に確かめた）：lisorizon-winX の windows-port ブランチ（36f4bff・未リリース）に、Claude の Agent Skills と同じ形の SKILL.md（`%LOCALAPPDATA%\lisorizon-winX\skills`）。
  使うのは lisorizon のアプリと CLI の会話（`use_skill`・`/名前`）だけで、**API（/v1/chat/completions）には出てこない**。lisorizon-MLX にはまだ無い。
  そのため、キャンパスハブの精度の工夫はアプリの中（指示・道具・OCR）で行い、スキルには頼っていない。
- Mac と Windows のちがい：OCR（Vision ⇔ Windows.Media.Ocr）／埋め込み（`/v1/embeddings` は MLX だけ）／道具の呼び出し（winX は Gemma 4 で呼べることを確かめた。MLX は未確認）／lisorizon-winX は GPU が無い PC では CPU で動く。
- **未確認**：Mac の実機（MLX で道具が呼ばれるか・Vision の OCR・答えの表示）、Windows のアプリの画面で「計算はアプリで…」が出ること。

## Mac で確認が必要な変更（Windows 上で書いたもの）

以下の Swift の変更は Windows 上で書いたもの。2026-11-24 に Mac で `swift build`・`swift test`（38件）・`scripts/build-app.sh` が通り、
実データの診断ログで「通知のうち課題などへのリンク N件: 提出済み M件…」が出ることも確認した。
画面を操作しての確認はまだなので、各項目の確認手順で確かめたら、その項目を消すこと。

### 2026-11-24：アプリ内ブラウザでページが自分を閉じたとき・表示プロセスが落ちたときの対応
- 発端：Windows 版でキャンパススクエアを操作中に
  `TypeError: Cannot read properties of undefined (reading 'navigationHistory')`（BrowserController.info）で落ちた。
  原因は、ポップアップを同じ画面に読み込んだあと、そのページの「閉じる」ボタンが `window.close()` を呼び、
  WebContentsView の webContents が破棄されたこと。
  → `windows/src/main/browser.js` で、破棄・クラッシュ時に view を作り直して開く前のページへ戻すよう修正済み（Electron で再現・確認済み）。
- Mac 版は WKWebView なので落ちはしないが、「閉じる」が無反応、表示プロセス終了時に真っ白のままだったため、
  `Sources/CampusHub/Web/BrowserController.swift` に以下を追加した（**Mac でビルド済み・画面での確認はまだ**）：
  - `createWebViewWith` で開く前の URL を `returnURL` に保存
  - `webViewDidClose(_:)`：`returnURL`（なければ戻る）へ戻る
  - `webViewWebContentProcessDidTerminate(_:)`：開き直してメッセージを表示
- 確認手順：キャンパススクエアで別ウィンドウで開くリンク（シラバス等）→ そのページの「閉じる」を押す → 元のページに戻ること。

### 2026-11-24：提出済みの課題についての Moodle 通知を一覧から外す
- 発端：Moodle の「通知」に「提出期限 …: 第7回課題」など、もう提出した課題の通知が並んでいた。
- Windows 版で修正・実データで確認済み：通知のリンク先が `/mod/*/view.php?id=…` なら、締切と同じ
  `moodleSubmissionStatus` でページを確かめ、提出済み・回答済みなら「提出済み・回答済みの課題の通知（N件）」に折りたたむ
  （ホームの通知3件からも外す）。小テストの「もう一度受験する」も受験済みとして扱うよう判定語に追加。
- Mac 版に同じ変更を入れた（**Mac でビルド済み・画面での確認はまだ**）：
  - `Models/Domain.swift`：`MoodleNotice.status`・`linksToActivity`
  - `Store/AppStore.swift`：`checkSubmissions` で通知のリンク先も確認
  - `Views/ServicePages.swift`：通知カードを未提出／提出済みに分け、`noticeRow` を追加
  - `Views/HomeView.swift`：提出済みの通知を出さない（`activeNotices` を追加）
  - `Web/Scripts.swift`：判定語に「もう一度受験する」「Re-attempt quiz」
- 確認手順：Moodle 画面の「通知」で、提出済みの課題の「提出期限 …」が下の折りたたみに入ること。診断ログに
  「通知のうち課題などへのリンク N件: 提出済み M件…」が出ること。

### 2026-11-24：もう受けていないコースを「コース（教材）」から外す・戻す
- Windows 版で実装・確認済み（0.3.1）：各コースの右に「非表示」、外したものは「非表示にしたコース（N件）」に入り「戻す」で戻る。
  保存先は settings.json の `hiddenCourses`（コース ID の配列）。
- Mac 版に同じ変更を入れた（**Mac でビルド済み・画面での確認はまだ**）：
  - `Store/AppStore.swift`：`hiddenCourseIDs`（UserDefaults `hiddenCourseIDs.v1`）と `setCourseHidden(_:_:)`
  - `Views/ServicePages.swift`：コース一覧を表示中／非表示に分け、`courseRow(_:hidden:)` を追加（目のアイコンのボタン）
- 確認手順：Moodle 画面の「コース（教材）」で「非表示」を押す → 下の「非表示にしたコース」に移る →「戻す」で元に戻る。
  アプリを再起動しても非表示が保たれること。

### 2026-11-24：時間割のコマを押すと、対応する Moodle のコースを開く
- Windows 版で実装・実データで確認済み（0.3.2）：`logic.js` の `Timetable.moodleCourse`。
  科目コード（時間割 `B31L07K1` ⇔ Moodle 短縮名 `…-B31L07K101`）→ 科目名（【担当】・[曜限]・学期・全角半角を無視）の順に照合し、
  同名が複数なら曜限と今の学期で選ぶ。実際の時間割16コマすべてが正しいコースに対応した。
  表記ゆれ（「心理をよむ」⇔「心理を読む」、カタカナ⇔ひらがな）は2文字組の似ている度合いで拾う。英数字が違う（基礎1⇔基礎2、実習A⇔実習B）ものは結び付けない。
  対応するコースが無いときは「Moodleで探す」＝ `course/search.php?search=科目名` を開く（他の学生の時間割でも必ず押せるように）。
  正しいコースを抜いた一覧で試し、16コマとも別のコースに誤って結び付かないことを確認済み。
- Mac 版に同じ変更を入れた：
  - `Models/Domain.swift`：`Timetable.courseKey`・`Timetable.moodleCourse(in:text:day:period:)`
    → **Windows の swiftc でこのファイルだけコンパイル・実行し、Windows 版と同じ結果になることは確認済み**
  - `Views/Components.swift`：`ClassCell` に `day` を追加し、対応コースがあればボタンにして「Moodle」ラベルを出す（**Mac でビルド済み・画面での確認はまだ**。`@Environment(AppStore.self)` を使うようになった）
  - `Views/HomeView.swift`・`Views/ServicePages.swift`：`ClassCell(..., day:)` を渡す
  - `Tests/CampusHubTests/CampusHubTests.swift`：`TimetableCourseTests` を追加（Mac で実行・合格）
- 確認手順：ホームの「今日の授業」と Campus Square の「時間割」で、コマの右に「Moodle」が出て、押すとそのコースが開くこと。

### 2026-11-25：コースのページに置かれた Google フォームの課題を読み込む（0.3.7）
- 発端：Google フォームの提出課題が表示されていなかった。締切はカレンダー（未完了の課題）からしか読んでおらず、
  コースのページに「URL」リソースやラベルのリンクとして置かれたフォームは一度も見ていなかった（診断ログで外部フォーム 0件）。
- Windows 版で修正・実データで確認済み：
  - `scripts.js` の `moodleCourseForms`：受講中のコース（非表示・終了したものは除く）のページを開き、外部フォームへのリンクを持つ活動を探す。
    URL の活動は `mod/url/view.php?id=…&forceview=1` を開いてリンク先を確かめる（今のセクション・フォームらしい名前・新しいセクションの順、最大500件）。
    確かめた結果は `store.formCache` に覚えて次からは開かない。サブセクション（Moodle 4.5）は中の活動を別に数え、外側のセクション名も使う。
  - `parsers.js` の `parseCourseForms`：締切は 日付欄 → 名前の「締切：12月2日」→ 説明文の「〜まで」のすぐ近くの日付（`findMarked`）。
    「次回授業前日」「次回授業開始前まで」はセクションの日の6日後 23:59、「15:30まで」はセクションの日のその時刻。
    セクション名の日付は授業の日なので、2か月より先になるなら前の年（「6月2日」→ 今年の6月）。1か月以上前の回・締切を過ぎたものは出さない。
    締切の書かれていないものは `snap.forms`（今の回＝ recent だけホームの「やること」へ、前の回は Moodle 画面に折りたたむ）。
  - `moodleFetch` で月のカレンダーも読み、「未完了の課題」に出ない締切（提出ボタンのない課題）のページに外部フォームがあれば締切に加える。
  - コースのページの確認は時間がかかる（実データで URL 401件・約50秒）ので、締切を先に表示して裏で行う（`scanCourseForms`）。
  - 実データ：「提出課題（締切：11月25日 23:59）」「提出課題（締切：次回授業前日夜23:59まで）→ 12/1 23:59」など4件が締切つきで出た。前学期のフォームは出ない。
- Mac 版に同じ変更を入れた：
  - `Web/Scripts.swift`：`moodleCourseForms`・`moodleFetch` は Windows 版と同一の文字列。`MoodleParser.parseCourseForms`・`activityDue`・`cmID`
    → **Windows の swiftc で Domain・Config・MailClassifier・Scripts をコンパイルし、Windows 版のテストと同じ例で同じ結果になることを確認済み**
  - `Models/Domain.swift`：`MoodleForm`、`MoodleSnapshot.calendarDue・forms・formsLoading`、`Course.endDate`
  - `Services/DateExtractor.swift`：`DateExtractor.findMarked`
  - `Store/AppStore.swift`：`checkSubmissions` でカレンダーだけの締切も確認、`scanCourseForms`（裏で実行・`formCache`）、`todos` にフォーム（**未ビルド**）
  - `Views/Components.swift`：`FormRow`、`Views/ServicePages.swift`：課題・締切カードにフォームを表示（**未ビルド**）
  - `Tests/CampusHubTests/CampusHubTests.swift`：`CourseFormsTests`（未実行）
- 確認手順：Moodle 画面の「課題・締切」に Google フォームの提出課題が締切つきで出ること。読み込み直後は「…確認しています…」が出て、しばらくすると増えること。
  診断ログに「コースのページ N件（…）から外部フォーム: 締切あり …」が出ること。

### 2026-11-24：ホームの「やること」を今週の分だけにする
- Windows 版で実装・実データで確認済み（0.3.3）：`logic.js` の `todos(S, …, { thisWeek: true })`（ホームだけ。Moodle 画面の「課題・締切」は従来どおり全部）。
  - 受付開始前（notOpenYet）は出さない。「あと○日」（切り捨て）が 8 以上の Moodle の締切は出さない。
  - 例外（早めに出ている課題）：締切が先でも、もう提出できる（notSubmitted / form）か、Campus Square の休講（休講ページの表・ポータルの「休講」を含む行）に
    今日〜締切の間のその科目の休講があれば出す。理由欄に「○月○日が休講なので早めに出ている課題です」などと出る。
  - 隠した件数は「あと8日以上先・受付開始前の課題 N件は…」として出し、押すと Moodle 画面へ。
  - 実データ：17件 → 3件（隠した14件はすべて受付開始前）。
  - **休講の読み取りを修正（0.3.5）**：休講補講参照ページの初期表示はコマ形式（1週間分のマス目・入れ子の表）で、従来の largestTable では
    表示設定のフォームしか読めていなかった（常に0行）。`scripts.js` の `campusCancellations` で、ページのフォームを
    「一覧形式・変更情報のみ・履修中のみ・今日から5週間」で送って `table.normal` を読む（行の class：kyuko-kyuko=休講 / kyuko-hoko=補講 / kyuko-kyoshitsu=教室変更）。
    列は 日付・時限・時間割コード・科目・区分・教室。休講補講参照以外のページが設定されていれば従来の largestTable。
    実データで「12月19日(土) 1限 社会連携講座 補講」を読めた（全科目・10月〜1月では約100件、休講・補講の両方の class を確認）。
    締切の科目との照合は科目名に加えて時間割コード（Moodle 短縮名 …-B31N04K101 → B31N04K1）でも行う。
    Mac 版も同じ（`Web/Scripts.swift` の `campusCancellations` は Windows 版と同一の文字列であることを確認済み、`AppStore.fetchCampus`・`ThisWeek.courseCode`）。
  - **表示の修正（0.3.6）**：題名の「（今日から5週間）」と「教室」の列から「5週間その教室」と読めてしまうため、題名は「休講・補講・教室変更」、
    列名は「この日の教室」にし、「どれも書かれている日の1回だけで、ほかの週はいつもどおり」と説明を付けた。各行は「日付 時限」＋区分のチップ＋
    「この日だけ ○○ で授業（ほかの週はいつもの教室）」などの文。ホームのお知らせも「12月19日(土) 1限 科目 → 補講（この日だけ・教室）」。
    書き方は `logic.js` の `ChangeList`／Mac `Domain.swift` の `enum ChangeList`（swiftc で確認済み）。Mac の `ServicePages.swift`・`HomeView.swift` は**Mac でビルド済み・画面での確認はまだ**。
- Mac 版に同じ変更を入れた：
  - `Models/Domain.swift`：`enum ThisWeek`（isLater・guessDate・cancellations・cancelledBefore）→ **swiftc でコンパイル・実行し Windows 版と同じ結果を確認済み**
  - `Store/AppStore.swift`：`todos(…, thisWeek:)`（**Mac でビルド済み・画面での確認はまだ**）
  - `Views/TodoView.swift`：`TodoCard(thisWeek:)` と隠した件数の案内、`Views/HomeView.swift`：`TodoCard(limit: 6, thisWeek: true)`（**Mac でビルド済み・画面での確認はまだ**）
  - `Tests/CampusHubTests/CampusHubTests.swift`：`ThisWeekTests`（Mac で実行・合格）
- 確認手順：ホームの「やること」に受付開始前・あと8日以上先が出ず、下に「…N件は、Moodle の『課題・締切』で見られます」が出ること。
