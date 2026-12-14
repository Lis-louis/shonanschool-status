---
name: release
description: キャンパスハブの新しい版を出す・配布や自動更新の仕組みを直すときに使う。version を上げて push する前、Release や GitHub Actions（release-windows・release-mac）が失敗したとき、.pkg・インストーラー・更新のお知らせを変えるときに読む。
---

# キャンパスハブの配布

新しい版で機能を足したときは、先に `.claude/rules/tour.md` の「新しい版で機能を足したら」も行う。

## Windows 版の配布と自動更新

- 配布は GitHub Releases。`windows/package.json` の `version` を上げて main に push すると、
  `.github/workflows/release-windows.yml` がテスト → ビルド → Release（タグ `v<version>`）公開まで行う。
  version を上げない push では何もしない。exe はリポジトリに入れない（`.gitignore` 済み）。
  アップロードは `gh release` で行い、latest.yml を最後に上げる。途中で失敗したら Actions の Run workflow で足りないファイルを上げ直せる。
  （v0.3.0 は electron-builder の `--publish always` でのアップロードに失敗し、blockmap だけの Release が残っている。0.3.1 から今の方式）
- アプリ側は `windows/src/main/updater.js`（electron-updater）。配布版でだけ、起動10秒後と3時間ごとに確認 →
  裏でダウンロード → 画面上部に「再起動して更新」（`app.js` の `updateBanner`）。押さなくても終了時に入れ替わる。
- 0.3.0 で導入。0.2.0 以前は自動更新がないので、利用者は一度だけ手で入れ直す必要がある。

## Mac 版の配布（0.6.1 から .pkg を再開。自分でビルドする方法も残す）

- 2026-11-25 に .pkg をやめた（署名・公証なしではうまく入らない人がいた）が、2026-12-03 に、署名なしと分かったうえで配ると決めた。
  ダウンロードした .pkg は macOS に止められるので、利用者は「プライバシーとセキュリティ → このまま開く」で入れる（README の方法 A）。
- `scripts/build-pkg.sh`＋`packaging/macos/`（画面は鈴 Suzu のインストーラーと同じ流れ）。`.github/workflows/release-mac.yml` が version を上げた push で同じ Release に `.pkg` を足す。
- 自分で更新する道：README の方法 B（`git clone` → `./scripts/build-app.sh --install`、更新は `git pull` → 同じコマンド）。
  .pkg で入れたアプリも入れ替えられるよう、postinstall で持ち主をユーザーにし、build-app.sh は消せないときだけ sudo を使う。
- **未確認**：実際にダウンロードした .pkg を入れること（Mac はこの 1 台だけなので、確かめるならこの Mac で）。
- 版は Windows 版と共通で、`windows/package.json` の `version` が唯一の元（`build-app.sh` が Info.plist の
  `CFBundleShortVersionString` に入れる。`APP_VERSION` で上書き可）。.app は arm64 + x86_64 のユニバーサル（`ARCHS="arm64"` で片方だけ）。
- アプリ側：`Sources/CampusHub/Services/AppUpdater.swift` は**お知らせだけ**。.app で起動したときだけ、起動10秒後と3時間ごとに
  GitHub API の releases を見て、今より新しい版のタグ（下書き・プレリリース以外）があれば（`UpdateCheck.pick`、テストあり）
  画面上部の `UpdateBanner` に「インストーラーを開く」（その版の Release）と「自分で更新」（README.ja.md の `#mac-版`）を出す。
  ダウンロード・入れ替えはしない。README の見出し「#### Mac 版」を変えるときは `UpdateCheck.howToUpdateURL` も直すこと。
- **未確認**：お知らせの表示。`APP_VERSION=0.3.5 ./scripts/build-app.sh --install` で古い版として入れ、起動10秒後にバナーが出て
  2つのボタンで Release と README が開くこと。
