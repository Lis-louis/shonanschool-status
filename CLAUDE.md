# CLAUDE.md

キャンパスハブ：Mac 版（Swift / `Sources/CampusHub`）と Windows 版（Electron / `windows/`）の2本立て。
片方を直したら、もう片方にも同じ問題がないか確認すること。

リポジトリ：https://github.com/Lis-louis/shonanschool-status（旧名 my-school-status。アプリの表示名「キャンパスハブ」は変えていない）

## git

- コミットとプッシュは **Lis-louis** で行う（2026-12-08 Louis【決定】。どのリポジトリでも同じ）。名前とメールは git の全体の設定に入れてある。リポごとに別の名前を入れない

## 試験

- Mac 版：`swift build`・`swift test`。Windows 版：`node --test windows/test/*.test.js`（この Mac の Node は `/Volumes/suzudeta/dev/devtools/node/bin/node`）
- AI への指示の文・判定の文字列・案内の文は、Windows 版と Mac 版で同じにする。多くは試験が両方を比べる。変えるときは両方

## 配布

- 版は両方の版で共通。`windows/package.json` の `version` が唯一の元で、**上げて main に push すると、その場で Release が公開される**。出す前・失敗したときは `release` スキルを使う

## 触る前に読むもの（機能ごとの決まり・経緯・未確認のこと）

`.claude/rules/` の文書は、その機能のファイルを開くと自動で読まれる。検索や sed で見ただけのとき、共用のファイル
（`AppStore.swift`・`SettingsView.swift`・`App.swift`・`main.js`・`store.js`・`app.js`）から触るときは自動で出ないことがあるので、**変える前に自分で読む**。

| 触るもの | 読む文書 |
|---|---|
| AI に聞く（窓・指示・モデル選び・計算・OCR・精度の測り方） | `.claude/rules/ai-assist.md` |
| メール・今日の優先タスク・提出の AI 確認・モデルを降ろす・メモリの上限 | `.claude/rules/ai-smart.md` |
| アプリ内ブラウザ・リンクの開く先・ログインのあとの戻り | `.claude/rules/browser.md` |
| 出席登録 | `.claude/rules/attendance.md` |
| 課題・締切・フォーム・通知・コース・時間割・休講・カレンダー・ホームの「やること」 | `.claude/rules/moodle-campus.md` |
| 起動の演出・星と花びらの背景（鈴 AI と同じ演出） | `.claude/rules/intro-sky.md` |
| 外のアプリ向けの API | `.claude/rules/local-api.md`（形は `API.md`） |
| 画面の並び（2 列・設定の見出し・色・部品）・画面の書き出し | `.claude/rules/screens.md` |
| 使い方の案内（機能を足したら新しい機能の紹介も足す） | `.claude/rules/tour.md` |
| 配布・自動更新 | `release` スキル（`.claude/skills/release/SKILL.md`） |

- **未確認**の項目は各文書に残してある。実機で確かめたら、その項目を直す・消す
- 新しい経緯や決まりは、この文書ではなく上の該当する文書に書く。ここには毎回必要なことだけを置く
