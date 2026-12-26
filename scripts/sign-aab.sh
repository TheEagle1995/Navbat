#!/usr/bin/env bash
# Signs an unsigned release .aab with the Play upload key (JDK's jarsigner, nothing else needed).
#   scripts/sign-aab.sh navbat-release-unsigned.aab [navbat-upload.jks] [navbat-upload]
# Asks for the keystore password unless NAVBAT_KEYSTORE_PASSWORD is set. Writes navbat-release.aab.
set -euo pipefail
in="${1:?unsigned .aab}"; ks="${2:-navbat-upload.jks}"; alias="${3:-navbat-upload}"
out="$(dirname "$in")/navbat-release.aab"
if [ -z "${NAVBAT_KEYSTORE_PASSWORD:-}" ]; then read -rsp "Keystore password: " NAVBAT_KEYSTORE_PASSWORD; echo; fi
cp "$in" "$out"
NAVBAT_KEYSTORE_PASSWORD="$NAVBAT_KEYSTORE_PASSWORD" jarsigner -sigalg SHA256withRSA -digestalg SHA-256 \
  -keystore "$ks" -storepass:env NAVBAT_KEYSTORE_PASSWORD "$out" "$alias" > /dev/null
jarsigner -verify "$out" | tail -1
echo "Signed: $out"
