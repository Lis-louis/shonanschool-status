---
paths:
  - "Sources/CampusHub/App.swift"
  - "Sources/CampusHub/Theme/*.swift"
  - "Sources/CampusHub/Views/*.swift"
  - "Tests/CampusHubTests/SnapshotTests.swift"
  - "windows/src/renderer/app.js"
  - "windows/src/renderer/style.css"
---

# 画面の並びと部品

## 画面の見直し（2026-12-23）

- 依頼（Louis）：前に決めた形は忘れて、より使いやすくしてよい。Windows 版も直す。以下の形は【提案】（Claude が決めた。変えてよい）。
- **2 列**：サイドバーを除いた幅が 800 以上なら、札を 2 列に並べる。狭いときは、左の列のあとに右の列を続けて 1 列。
  Mac は `Columns`・`PageScroll.twoColumnWidth`（Theme.swift）、Windows は `columns()`（app.js）と `@container`（style.css）。**幅の値は両方で同じにする**。
  ホームで左に出すものが無いときは「やること」を左へ移す。AI が無い人への案内は、いちばん下。
- **設定は 4 つの見出し**：ログイン／表示・通知／AI・メール／アプリ・詳細（Mac `SettingsTab`、Windows `SETTINGS_TABS`）。
  「設定を開く」ボタンは、直すところの見出しを開く（ログイン情報は `login`、Gmail・AI は `ai`）。案内の `loginForm` は必ず `login` を開く。
- **やり直し・確認**：「完了」にすると「元に戻す」つきの知らせを 8 秒出す（`undoDoneID`／`toast.undoID`）。ID・パスワードの削除と Gmail の連携解除は、確かめてから行う。
- **色**：昼の `subtle`・`alert`・`warn`・`ok` は、白い面の小さな字が読める濃さにした（夜は別の値）。桃色（`blush`）は飾りと点だけに使い、字には使わない。値は Theme.swift と style.css で同じにする。
- 飾りの背景（`DreamyBackground`）は幅 420 の玉を含むので、`ZStack` に並べず `.background` に置く（並べると、狭い窓でページの右が切れる）。
- Windows は状態が変わるたび・1 分ごとに画面を描き直す。折りたたみは `fold(key, …)` を使う（開いているかを `V.folds` に覚える）。じかに `<details>` を書くと、描き直しで閉じる。

## 画面を書き出して見比べる（開発用）

`CAMPUSHUB_SNAPSHOT=<出す先のフォルダ> swift test --filter SnapshotTests`（広い昼・狭い夜の PNG）。
見本データと別の設定だけを使う。この変数があるときは、キーチェーンを読まない・書かない・消さない（`KeychainGuard`）。AI もオフのまま。

## Windows での確かめ（2026-12-23）

- Windows 11（ARM 版の VM。アプリは x64 を変換して動かした）で、サンプルデータの各画面・広い窓と狭い窓・夜の色・拡大率 150%・「元に戻す」・確認の画面を見た。
- Windows の字（BIZ UDPGothic）は行の高さが字と同じなので、`body` の `line-height` を消さない。字の幅も Mac より広い。Mac で描いた画像だけでは、折り返しと行間は分からない。
- 未確認：普通の Windows パソコン（x64）での速さ、本物のログインと Gmail をつないだ画面、AI をオンにした画面。
