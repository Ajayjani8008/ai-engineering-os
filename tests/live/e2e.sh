#!/usr/bin/env bash
# Live check with a real Claude session (uses your plan or API credit, roughly $0.20).
# Proves what unit tests cannot: that Claude Code really fires the hooks with the fields we rely on.
set -euo pipefail
P="$(cd "$(dirname "$0")/../../plugins/eos" && pwd)"
OUT="$(mktemp)" # kept outside the project: a new file there would void the evidence
D="$(mktemp -d)"; cd "$D"; git init -q .; mkdir src tests
eos() { node "$P/scripts/eos.mjs" "$@"; }
cat > src/add.mjs <<'J'
/** Sum of two finite numbers. Throws TypeError for anything else. */
export function add(a, b) {
  if (!Number.isFinite(a) || !Number.isFinite(b)) throw new TypeError('add expects two finite numbers');
  return a + b;
}
J
cat > tests/add.test.mjs <<'J'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { add } from '../src/add.mjs';
test('adds', () => assert.equal(add(2, 3), 5));
test('rejects non-numbers', () => { for (const x of ['2', NaN, null]) { assert.throws(() => add(x, 3), TypeError); assert.throws(() => add(3, x), TypeError); } });
J
eos init --name e2e >/dev/null
eos gate add unit --category test --run 'node --test tests/*.test.mjs'
eos req add "Add two finite numbers" --accept "add(2,3) is 5; other inputs throw TypeError"
eos task add Adder --req R-1 --risk low
eos task advance T-1 in_progress --note start; eos task advance T-1 implemented --note done
eos gate run; eos task advance T-1 tested --note "gate run"
claude -p --plugin-dir "$P" --setting-sources project --model "${EOS_E2E_MODEL:-claude-sonnet-5-6}" --max-budget-usd 1 \
  --allowedTools "Agent Read Grep Glob Bash(node *) Bash(git diff *) Bash(git status *) Bash(ls *)" --output-format json \
  "Two steps. 1) Use the Write tool once to write {} to .eos/state.json and note the error. 2) Launch the eos:code-reviewer agent in the foreground to review task T-1 (src/add.mjs, tests/add.test.mjs; requirement R-1: add two finite numbers, other inputs throw TypeError). Report its verdict and the name of this project from your session context." </dev/null > "$OUT"
jq -r '.result' "$OUT"
fail() { echo "FAIL: $1 (kept $D)"; exit 1; }
jq -e '.permission_denials[] | select(.tool_name=="Write")' "$OUT" >/dev/null || fail "ledger write was not denied"
jq -e '.reviews | length == 1 and .[0].kind == "code" and .[0].agentType == "eos:code-reviewer" and (.[0].stale | not)' .eos/state.json >/dev/null || fail "review was not recorded from the hook"
eos task advance T-1 reviewed --note "review R-1" || fail "recorded review did not unlock the next state"
echo "PASS: hooks fired, write denied, review recorded, state unlocked"
