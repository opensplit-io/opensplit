#!/bin/bash
# Build the app, sign it with local development profiles, and install it on a
# connected iPhone, without an Apple ID in Xcode.
#
#   apps/ios/scripts/install-device.sh [device-udid] [api-base-url]
#
# Needs, in apps/ios/.signing/ (gitignored):
#   app.mobileprovision      iOS App Development profile for io.opensplit.app
#   widget.mobileprovision   the same for io.opensplit.app.widget
# Both from developer.apple.com (Profiles), including this Mac's development
# certificate and the phone. The certificate's private key must be in the login
# keychain.
#
# API base URL: the phone cannot reach localhost, so point it at a server the
# phone can reach (for example the dev server shared on the tailnet with
# `tailscale serve --bg --https=8443 http://127.0.0.1:5173`).
set -euo pipefail

DEVICE="${1:-YOUR-DEVICE-UDID}"
API="${2:-https://your-mac.your-tailnet.ts.net:8443}"
TEAM=426324Q3LG
HERE="$(cd "$(dirname "$0")/.." && pwd)"
SIG="$HERE/.signing"
OUT="${TMPDIR:-/tmp}/opensplit-device"
PB=/usr/libexec/PlistBuddy

for f in app widget; do
  [ -f "$SIG/$f.mobileprovision" ] || { echo "missing $SIG/$f.mobileprovision" >&2; exit 1; }
done

# The signing identity: the first valid Apple Development certificate in the profile.
security cms -D -i "$SIG/app.mobileprovision" > "$OUT.profile.plist"
IDENTITY=""
VALID="$(security find-identity -v -p codesigning)"
i=0
while CERT="$(plutil -extract "DeveloperCertificates.$i" raw -o - "$OUT.profile.plist" 2>/dev/null)"; do
  SHA="$(echo "$CERT" | base64 -d | shasum | cut -c1-40 | tr a-f A-F)"
  if echo "$VALID" | grep -q "$SHA"; then IDENTITY="$SHA"; break; fi
  i=$((i + 1))
done
[ -n "$IDENTITY" ] || { echo "no certificate in the profile has its key in this keychain" >&2; exit 1; }

cd "$HERE"
xcodegen generate --quiet
xcodebuild -project OpenSplit.xcodeproj -scheme OpenSplit -configuration Debug -sdk iphoneos \
  -destination 'generic/platform=iOS' -derivedDataPath "$OUT" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO ENABLE_DEBUG_DYLIB=NO \
  API_BASE_URL="$API" build -quiet

APP="$OUT/Build/Products/Debug-iphoneos/OpenSplit.app"
WIDGET="$APP/PlugIns/OpenSplitWidget.appex"

# Entitlements: the ones in the project, plus the ids the profile grants.
entitlements() { # source bundle-id output
  cp "$1" "$3"
  for k in application-identifier com.apple.developer.team-identifier get-task-allow keychain-access-groups; do
    $PB -c "Delete :$k" "$3" >/dev/null 2>&1 || true
  done
  $PB -c "Add :application-identifier string $TEAM.$2" \
      -c "Add :com.apple.developer.team-identifier string $TEAM" \
      -c "Add :get-task-allow bool true" \
      -c "Add :keychain-access-groups array" \
      -c "Add :keychain-access-groups:0 string $TEAM.*" "$3"
}
entitlements OpenSplitWidget/OpenSplitWidget.entitlements io.opensplit.app.widget "$OUT.widget.ent"
entitlements OpenSplit/OpenSplit.entitlements io.opensplit.app "$OUT.app.ent"

cp "$SIG/widget.mobileprovision" "$WIDGET/embedded.mobileprovision"
cp "$SIG/app.mobileprovision" "$APP/embedded.mobileprovision"
codesign --force --sign "$IDENTITY" --entitlements "$OUT.widget.ent" --generate-entitlement-der "$WIDGET"
codesign --force --sign "$IDENTITY" --entitlements "$OUT.app.ent" --generate-entitlement-der "$APP"
codesign --verify --deep --strict "$APP"

xcrun devicectl device install app --device "$DEVICE" "$APP"
xcrun devicectl device process launch --device "$DEVICE" io.opensplit.app || \
  echo "Installed. Unlock the phone and open OpenSplit."
