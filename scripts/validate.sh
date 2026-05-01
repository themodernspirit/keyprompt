#!/usr/bin/env bash
# ============================================================================
# scripts/validate.sh — Pre-release validation for KeyPrompt.
#
# Run this before every Chrome Web Store submission. It catches the kinds of
# mistakes that turn into 24-hour review-rejection cycles.
#
# Checks:
#   1. manifest.json is valid JSON.
#   2. Every file/icon referenced in manifest.json actually exists.
#   3. Every JS file parses with `node --check` (catches syntax errors).
#   4. Version in manifest matches the latest CHANGELOG entry.
#   5. No leftover `console.log` statements outside of comments
#      (warnings only — won't fail the run).
#
# Exit code: 0 on success, non-zero on any hard failure.
# ============================================================================

set -euo pipefail

# Colors (only if stdout is a terminal).
if [ -t 1 ]; then
  RED=$'\033[31m'; GREEN=$'\033[32m'; YELLOW=$'\033[33m'; DIM=$'\033[2m'; RESET=$'\033[0m'
else
  RED=''; GREEN=''; YELLOW=''; DIM=''; RESET=''
fi

# Always run from the repo root, regardless of where the script was invoked.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

failures=0
warnings=0

note() { echo "${DIM}→${RESET} $*"; }
ok()   { echo "${GREEN}✓${RESET} $*"; }
fail() { echo "${RED}✗${RESET} $*"; failures=$((failures+1)); }
warn() { echo "${YELLOW}⚠${RESET} $*"; warnings=$((warnings+1)); }

# --- prerequisites --------------------------------------------------------
command -v node >/dev/null 2>&1 || {
  echo "${RED}node is required for syntax checking. Install Node.js.${RESET}"
  exit 2
}
command -v python3 >/dev/null 2>&1 || {
  echo "${RED}python3 is required for JSON parsing.${RESET}"
  exit 2
}

note "Validating KeyPrompt at ${ROOT}"
echo

# --- 1. manifest.json parses ----------------------------------------------
if python3 -c "import json,sys; json.load(open('manifest.json'))" 2>/dev/null; then
  ok "manifest.json is valid JSON"
else
  fail "manifest.json is not valid JSON"
  python3 -c "import json; json.load(open('manifest.json'))"  # show error
  exit 1
fi

# --- 2. referenced files exist --------------------------------------------
note "Checking that every file referenced in manifest.json exists…"
missing="$(python3 - <<'PY'
import json, os, sys
m = json.load(open('manifest.json'))
paths = set()
def collect(v):
    if isinstance(v, str) and ('.' in v) and not v.startswith('<') and not v.startswith('http'):
        # Heuristic: looks like a relative file reference.
        if any(v.endswith(ext) for ext in ('.js', '.html', '.css', '.png', '.json', '.svg')):
            paths.add(v)
    elif isinstance(v, dict):
        for x in v.values(): collect(x)
    elif isinstance(v, list):
        for x in v: collect(x)
collect(m)
missing = [p for p in sorted(paths) if not os.path.exists(p) and '*' not in p]
print('\n'.join(missing))
PY
)"
if [ -z "$missing" ]; then
  ok "All referenced files exist"
else
  while IFS= read -r m; do fail "missing: $m"; done <<< "$missing"
fi

# --- 3. JS syntax ---------------------------------------------------------
note "Running node --check on all .js files…"
js_failed=0
while IFS= read -r -d '' f; do
  if node --check "$f" 2>/dev/null; then
    : # quiet on success
  else
    fail "syntax error in $f"
    node --check "$f" || true
    js_failed=$((js_failed+1))
  fi
done < <(find . -type f -name "*.js" \
                ! -path "./node_modules/*" \
                ! -path "./dist/*" \
                ! -path "./build/*" \
                -print0)
[ "$js_failed" -eq 0 ] && ok "All JS files parse cleanly"

# --- 4. version matches CHANGELOG -----------------------------------------
manifest_version="$(python3 -c "import json; print(json.load(open('manifest.json'))['version'])")"
if [ -f CHANGELOG.md ]; then
  if grep -qE "^## \[$manifest_version\]" CHANGELOG.md; then
    ok "manifest version $manifest_version has a CHANGELOG entry"
  else
    warn "manifest version $manifest_version has no '## [$manifest_version]' entry in CHANGELOG.md"
  fi
else
  warn "CHANGELOG.md not found"
fi

# --- 5. console.log warning ------------------------------------------------
note "Scanning for stray console.log() statements (warnings only)…"
if grep -RnE "^[^/]*console\.log\(" --include="*.js" \
       --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build . \
       | grep -v '^\s*//' >/tmp/keyprompt-console-log.txt 2>/dev/null && \
   [ -s /tmp/keyprompt-console-log.txt ]; then
  while IFS= read -r line; do warn "console.log: $line"; done < /tmp/keyprompt-console-log.txt
  rm -f /tmp/keyprompt-console-log.txt
else
  ok "No stray console.log() statements"
  rm -f /tmp/keyprompt-console-log.txt 2>/dev/null
fi

# --- summary --------------------------------------------------------------
echo
if [ "$failures" -gt 0 ]; then
  echo "${RED}Validation failed: $failures error(s), $warnings warning(s).${RESET}"
  exit 1
fi
if [ "$warnings" -gt 0 ]; then
  echo "${YELLOW}Validation passed with $warnings warning(s).${RESET}"
else
  echo "${GREEN}All checks passed.${RESET}"
fi
