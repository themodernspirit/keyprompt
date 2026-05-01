#!/usr/bin/env bash
# ============================================================================
# scripts/package.sh — Build a Chrome Web Store-ready .zip of KeyPrompt.
#
# Runs validate.sh first, then zips the runtime files (no dev docs, no .git,
# no editor junk) into dist/keyprompt-<version>.zip.
#
# Usage:
#   ./scripts/package.sh
# ============================================================================

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "→ Validating before packaging…"
"$ROOT/scripts/validate.sh"
echo

VERSION="$(python3 -c "import json; print(json.load(open('manifest.json'))['version'])")"
OUT_DIR="dist"
OUT_FILE="$OUT_DIR/keyprompt-$VERSION.zip"

mkdir -p "$OUT_DIR"
rm -f "$OUT_FILE"

# Include only what the extension actually needs at runtime. Documentation
# and dev tooling stay out of the package — they belong on GitHub, not in
# the bundle Chrome ships to users.
INCLUDE=(
  manifest.json
  background.js
  content.js
  popup.html
  popup.css
  popup.js
  icons
  PRIVACY.md
)

for f in "${INCLUDE[@]}"; do
  if [ ! -e "$f" ]; then
    echo "✗ missing: $f"
    exit 1
  fi
done

zip -r "$OUT_FILE" "${INCLUDE[@]}" \
  -x "*.DS_Store" \
  -x "*/.DS_Store" \
  >/dev/null

SIZE="$(du -h "$OUT_FILE" | cut -f1)"
echo "✓ Built $OUT_FILE ($SIZE)"
echo
echo "Next steps:"
echo "  1. Upload $OUT_FILE in the Chrome Web Store dashboard."
echo "  2. Bump the version in manifest.json + add a CHANGELOG entry before the next release."
