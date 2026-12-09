#!/usr/bin/env bash
# Runs gradlew with the given tasks; on failure, turns Gradle's "What went wrong" block (and R8 /
# lint errors) into a GitHub annotation, so the cause is readable without opening the raw log.
set -o pipefail
log="${RUNNER_TEMP:-/tmp}/gradle.log"
./gradlew --no-daemon "$@" 2>&1 | tee "$log"
code=${PIPESTATUS[0]}
if [ "$code" -ne 0 ]; then
  msg=$( { grep -A25 "What went wrong" "$log"; grep -E "^ERROR:|R8: |e: |Missing class|Lint found" "$log"; } | head -60 )
  msg="${msg//'%'/'%25'}"; msg="${msg//$'\n'/'%0A'}"; msg="${msg//$'\r'/}"
  echo "::error title=Gradle failed::${msg:-see log}"
fi
exit "$code"
