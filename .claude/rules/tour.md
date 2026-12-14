---
paths:
  - "windows/src/renderer/tour.js"
  - "Sources/CampusHub/Views/Tour.swift"
  - "Tests/CampusHubTests/Tour*.swift"
  - "windows/test/tour.test.js"
---

# 使い方の案内（ツアー）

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
