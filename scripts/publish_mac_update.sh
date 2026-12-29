#!/bin/zsh
# 公開した版を、Mac の自動更新で届くようにする。使い方: scripts/publish_mac_update.sh [版]
#   GitHub が作った ZIP を受け取り、中のアプリを確かめ、手元の鍵で署名した appcast.xml を同じ Release に足す。
#   鍵は git にも GitHub にも置かない（UPDATE_KEY_FILE、既定は外付け SSD）。Sparkle の道具は SPARKLE_BIN。
set -euo pipefail
cd "${0:A:h}/.."
V=${1:-$(sed -n 's/^ *"version": *"\([0-9.]*\)".*/\1/p' windows/package.json | head -1)}; REPO=Lis-louis/shonanschool-status; ZIP="CampusHub-$V-mac.zip"
KEY=${UPDATE_KEY_FILE:-/Volumes/suzudeta/dev/devtools/mac-app-update-key/mac-apps.key}
BIN=${SPARKLE_BIN:-/Volumes/suzudeta/dev/devtools/sparkle/2.11.1/x/bin}
[[ -r "$KEY" ]] || { echo "鍵がありません: $KEY" >&2; exit 1; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir "$T/feed" "$T/app"
gh release download "v$V" -R "$REPO" -p "$ZIP" -D "$T/feed"
ditto -x -k "$T/feed/$ZIP" "$T/app"
APP=("$T"/app/*.app)
codesign --verify --deep --strict "$APP[1]"
[[ "$(plutil -extract CFBundleShortVersionString raw "$APP[1]/Contents/Info.plist")" == "$V" ]] || { echo "ZIP の中の版が $V ではありません" >&2; exit 1; }
"$BIN/generate_appcast" --ed-key-file "$KEY" --maximum-deltas 0 --download-url-prefix "https://github.com/$REPO/releases/download/v$V/" "$T/feed"
grep -q 'sparkle:edSignature' "$T/feed/appcast.xml"
gh release upload "v$V" "$T/feed/appcast.xml" --clobber -R "$REPO"
echo "届くようにしました: $REPO v$V"
