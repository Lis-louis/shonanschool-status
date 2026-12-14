---
paths:
  - "windows/src/main/api.js"
  - "Sources/CampusHub/Services/LocalAPI.swift"
  - "windows/test/api.test.js"
  - "API.md"
---

# 外のアプリ向けの API

## 外のアプリ向けの API（0.7.0・2026-12-08）

- 依頼：同じ端末の中で、キャンパスハブの情報を読むアプリを作るための API。別の端末で使う人のために、広げても Wi-Fi の中まで。
- 決めたこと（利用者に確かめた）：時間割（時限の時刻つき）・課題と締切・休講と補講・お知らせを渡す／読む＋「読み直して」／鍵が必須／Mac 版と Windows 版の両方。
  既定はオフ、オンにすると 127.0.0.1 だけ。「Wi-Fi の中も」をオンにしたときだけ家の中の住所（`isPrivate`）から受ける。`Origin` つき（ブラウザ）は 403。
- 鍵は `chk_` ＋ 32 バイト。保存はハッシュ（SHA-256）だけ：Mac は UserDefaults `apiTokens.v1`、Windows は `settings.json` の `apiTokens`。
- 時限の時刻は設定 `periodTimes`（既定 1 限 09:00-10:30 …）。**大学の正式な時刻はまだ確かめていない**（推定）。時間割の見出しに時刻があればそちらを使う。
- 道と JSON の形は `API.md`。両方の版で同じにすること（Mac `LocalAPI.swift`／Windows `windows/src/main/api.js`、試験はそれぞれ `LocalAPITests`・`windows/test/api.test.js`）。
- Mac の試験は AppStore を作ると止まる（WebKit などを作るため）ので、`LocalAPISource` の作り物で試験している。
- **未確認**：Windows の実機での動き（Mac の Node で `node --test` は通した）。別の端末から Wi-Fi 越しにつなぐこと。設定画面の見た目。
