---
paths:
  - "windows/src/main/browser.js"
  - "windows/src/main/return-target.js"
  - "windows/src/main/config.js"
  - "Sources/CampusHub/Web/{BrowserController,ReturnTarget}.swift"
  - "Sources/CampusHub/Config/DefaultConfig.swift"
  - "Sources/CampusHub/Models/Config.swift"
  - "Tests/CampusHubTests/ReturnTarget*.swift"
  - "windows/test/return-target.test.js"
---

# アプリ内ブラウザ・開く先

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
