---
paths:
  - "Sources/CampusHub/Intro/**"
  - "windows/src/renderer/intro.js"
  - "windows/src/renderer/sky.js"
---

# 起動の演出・全画面の背景

## 起動の演出（0.5.0・2026-12-03）

- 鈴 AI（`../suzu_ai` の `Sources/SuzuLook`）と同じ lisorizon の演出。Mac は `Sources/CampusHub/Intro/`（コピー）、Windows は `renderer/intro.js`（canvas で描き直し）。
  時刻やばらつきは両方で同じ値（テストあり）。鈴 AI 側を変えたら、ここも両方直す。
- 消え方は lisorizon-MLX と同じ（2026-12-15 Louis【決定】）：1.1 秒かけて、ロゴが少し大きくなりながらぼやけて、画面ごと溶ける。飛ばしたら 0.5 秒。白い光で包むのはやめた。
  Windows 版の実機での見え方は**未確認**（計算は試験済み）。
- 起動につき一度だけ（Mac `AppStore.introVisible`、Windows は `?intro=1`）。設定は `showIntro`。ロゴの画像が無い・演出に失敗したときは出さずにアプリへ入る。
- ロゴ `lisorizon_logo.png` は MIT License の対象外（ガイドライン 7章）。ロゴ用のフォントはこのリポジトリに入れない。

## 全画面の背景（星と花びら・0.6.0・2026-12-03）

- 起動の演出と同じ星・花びらに、光の粒と十字のきらめきを足したもの。Mac `Intro/HomeSky.swift`、Windows `renderer/sky.js`（数・色・計算は同じ）。
  全画面で、カードの後ろに描く。コマ数は画面の更新速度に合わせる（起動の演出も同じ。鈴 AI からのコピーのうち、コマ数の上限だけ外した）。動きを減らす設定・ほかのアプリを使っているあいだ・起動の演出中は動かさない。
