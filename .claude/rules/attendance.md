---
paths:
  - "windows/src/main/attendance.js"
  - "Sources/CampusHub/Store/Attendance.swift"
  - "Sources/CampusHub/Views/AttendanceView.swift"
  - "Tests/CampusHubTests/Attendance*.swift"
  - "windows/test/attendance.test.js"
---

# 出席登録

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
