#!/bin/zsh
# Mac 用のインストーラーを作る → dist/CampusHub-<版>.pkg
# Apple の Developer ID で署名・公証していないため、ダウンロードした人には macOS の警告が出る。
#   PKG_SIGN_IDENTITY="Developer ID Installer: …" を渡すと、インストーラーに署名する（公証は別に必要）。
set -euo pipefail
cd "${0:A:h}/.."
NAME="キャンパスハブ"
VERSION="${APP_VERSION:-$(sed -n 's/^ *"version": *"\([0-9.]*\)".*/\1/p' windows/package.json | head -1)}"
[[ -n "$VERSION" ]] || { echo "windows/package.json から版を読めませんでした" >&2; exit 1; }
OUT="dist/CampusHub-${VERSION}.pkg"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

APP_VERSION="$VERSION" ./scripts/build-app.sh
APP="build/${NAME}.app"
ARCH_LIST=$(lipo -archs "$APP/Contents/MacOS/CampusHub" | tr ' ' ',')

# 別の場所にある同じアプリへ入れてしまわないよう、再配置を無効にする
mkdir -p "$TMP/root/Applications" dist
ditto "$APP" "$TMP/root/Applications/${NAME}.app"
pkgbuild --analyze --root "$TMP/root" "$TMP/component.plist" >/dev/null
plutil -replace 0.BundleIsRelocatable -bool NO "$TMP/component.plist"
pkgbuild --root "$TMP/root" --component-plist "$TMP/component.plist" --identifier local.campushub.app.pkg \
  --version "$VERSION" --install-location / --scripts packaging/macos/scripts "$TMP/CampusHub-component.pkg"

cp -R packaging/macos/resources "$TMP/resources"
for f in "$TMP"/resources/*.lproj/*.html; do sed -i '' "s/@VERSION@/$VERSION/g" "$f"; done
# 左下の絵（アプリのアイコン）
sips -s format png -z 512 512 packaging/AppIcon.icns --out "$TMP/icon.png" >/dev/null
swift scripts/make-installer-art.swift "$TMP/icon.png" "$TMP/resources/background.png"

# 使用許諾 = MIT License ＋ キャラクター利用ガイドライン（ロゴを含む）
license() { # <言語> <説明> <ガイドライン> <見出し>
  { echo '<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font-family:-apple-system,"Hiragino Sans",sans-serif;font-size:12px;line-height:1.55;color:#222}pre{white-space:pre-wrap;font-family:inherit;margin:0}h2{font-size:14px;color:#3D4A8F}@media (prefers-color-scheme: dark){body{color:#eee}h2{color:#A9B8EE}}</style></head><body>'
    echo "<p>$2</p><h2>1. MIT License</h2><pre>"
    sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' LICENSE
    echo "</pre><h2>2. $4</h2><pre>"
    awk '/^<p align="center">/{s=1} !s{print} /<\/p>/{s=0}' "$3" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'
    echo '</pre></body></html>'; } > "$TMP/resources/$1.lproj/license.html"
}
license ja 'プログラムは MIT License（下の 1）、キャラクター「鈴」と lisorizon のロゴは利用ガイドライン（下の 2）に従ってください。「同意する」を選ぶと、両方に同意したことになります。' CHARACTER_GUIDELINES.md 'キャラクター・ロゴの利用ガイドライン'
license en 'The program is under the MIT License (1). The character "Suzu" and the lisorizon logo are under the guidelines (2). By clicking "Agree", you agree to both.' CHARACTER_GUIDELINES.en.md 'Character and logo guidelines'

sed -e "s/@VERSION@/$VERSION/g" -e "s/@ARCHS@/$ARCH_LIST/g" packaging/macos/distribution.xml > "$TMP/distribution.xml"
SIGN=(); [[ -n "${PKG_SIGN_IDENTITY:-}" ]] && SIGN=(--sign "$PKG_SIGN_IDENTITY" --timestamp)
rm -f "$OUT"
productbuild --distribution "$TMP/distribution.xml" --resources "$TMP/resources" --package-path "$TMP" "${SIGN[@]}" "$OUT"
# 自動更新で使う ZIP（中身は .pkg と同じアプリ）
ZIP="dist/CampusHub-${VERSION}-mac.zip"
rm -f "$ZIP"; ditto -c -k --keepParent "$APP" "$ZIP"
echo "作成しました: $OUT $ZIP"
