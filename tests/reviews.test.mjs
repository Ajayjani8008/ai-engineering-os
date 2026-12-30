// Reviews, end to end through the real CLI and hook processes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { adv, line, ready } from './support/project.mjs';

test('only the three reviewer agents can produce reviews', () => {
  const p = ready();
  p.review('backend-engineer', 'approve'); p.review('general-purpose', 'approve');
  assert.equal(p.state().reviews.length, 0);
});
test('a review is void when code changes underneath it, but QA may add tests', () => {
  const p = ready();
  p.review('code-reviewer', 'approve', { during: () => p.write('src/a.js', 'export const a = 3;\n') });
  p.review('qa-verifier', 'approve', { during: () => p.write('tests/a.test.js', '//t\n') });
  assert.deepEqual(p.state().reviews.map(r => [r.kind, r.stale]), [['code', true], ['qa', false]]);
});
test('scoped reviews survive unrelated changes', () => {
  const p = ready({ task: ['--scope', 'src/a.js'] });
  p.review('code-reviewer', 'approve'); p.review('qa-verifier', 'approve');
  p.write('src/b.js', 'export const b = 9;\n'); p.ok('gate', 'run');
  assert.equal(adv(p, 'tested').code, 0); assert.equal(adv(p, 'reviewed').code, 0);
});
test('auto-mode handback reports are recorded once', () => {
  const p = ready(); p.review('code-reviewer', 'approve', { via: 'handback' }); assert.equal(p.state().reviews.length, 1);
  p.hook('SubagentStop', { agent_type: 'eos:code-reviewer', agent_id: p.state().reviews[0].agentId, last_assistant_message: line('approve') });
  assert.equal(p.state().reviews.length, 1);
});
test('a review counts only for the wording and scope the reviewer was given', () => {
  const p = ready({ task: ['--scope', 'src/a.js'] });
  p.review('code-reviewer', 'approve', { during: () => p.ok('task', 'scope', 'T-1', '--scope', 'src') });
  p.review('code-reviewer', 'approve', { during: () => { p.ok('req', 'change', 'R-1', '--text', 'NEW', '--reason', 'x'); p.hook('UserPromptSubmit', { prompt: 'eos approve CHG-1' }); } });
  assert.deepEqual(p.state().reviews.map(r => r.stale), [true, true]);
});
test('the next reviewer is told what changed since the last approval, and only when that is certain', () => {
  const p = ready({ task: ['--scope', 'src'] }); const brief = (type = 'code-reviewer') => p.hook('SubagentStart', { agent_type: `eos:${type}`, agent_id: 'n' + Math.random() }).hookSpecificOutput.additionalContext;
  const hint = /ALREADY APPROVED EXCEPT/;
  p.review('code-reviewer', 'approve'); assert.doesNotMatch(brief(), hint, 'nothing changed');
  p.write('src/b.js', 'export const b = 2;\n'); p.write('src/c.js', '//c\n'); p.write('other.js', '//o\n');
  assert.match(brief(), /- T-1, since code approval R-1: 2 changed file\(s\): src\/b\.js \(was [0-9a-f]{40}\), src\/c\.js \(new\)$/);
  for (const t of ['qa-verifier', 'security-architect', 'backend-engineer']) assert.doesNotMatch(brief(t), hint, `${t} has approved nothing`);
  p.review('code-reviewer', 'reject'); assert.match(brief(), /src\/c\.js \(new\)\n  - REJECTED SINCE in R-2, [^\n]*: x breaks - checked$/, 'a newer rejection is never left out');
  const kept = `${p.dir}/.eos/runtime/approved-R-1.json`; const was = fs.readFileSync(kept, 'utf8');
  fs.writeFileSync(kept, JSON.stringify({ ...JSON.parse(was), 'src/b.js': 'f'.repeat(40) })); assert.doesNotMatch(brief(), hint, 'an altered copy is not used');
  fs.rmSync(kept); assert.doesNotMatch(brief(), hint, 'a lost copy means a full review'); fs.writeFileSync(kept, was); assert.match(brief(), hint);
  p.ok('req', 'change', 'R-1', '--text', 'NEW', '--reason', 'x'); p.hook('UserPromptSubmit', { prompt: 'eos approve CHG-1' }); assert.doesNotMatch(brief(), hint, 'new wording needs a full review');
});
test('a repeated report cannot override another reviewer', () => {
  const p = ready(); const a = { agent_type: 'eos:code-reviewer', agent_id: 'A' }; const ok = line('approve');
  p.hook('SubagentStart', a); p.hook('PostToolUse', { ...a, tool_input: { message: ok } });
  p.review('code-reviewer', 'reject', { id: 'B' }); p.hook('SubagentStop', { ...a, last_assistant_message: ok });
  assert.deepEqual(p.state().reviews.map(r => r.verdict), ['approve', 'reject']);
});
test('an approval that no longer matches the code is reported, in status and at the start of a session', () => {
  const p = ready({ task: ['--scope', 'src/a.js'] }); const seen = () => [p.ok('status'), p.hook('SessionStart').hookSpecificOutput.additionalContext];
  for (const x of seen()) assert.doesNotMatch(x, /OUTDATED/, 'a review that is still missing is ordinary open work');
  p.review('code-reviewer', 'approve'); p.review('qa-verifier', 'reject');
  for (const x of seen()) assert.doesNotMatch(x, /OUTDATED/, 'so is a rejection');
  p.review('qa-verifier', 'approve'); p.ok('gate', 'run'); adv(p, 'tested'); assert.equal(adv(p, 'reviewed').code, 0);
  p.write('src/b.js', 'export const b = 9;\n');
  for (const x of seen()) assert.doesNotMatch(x, /OUTDATED/, 'an unrelated change matters to nobody');
  p.write('src/a.js', 'export const a = 9;\n');
  for (const x of seen()) assert.match(x, /OUTDATED PROOF[^\n]*\n- T-1 \[reviewed\]: code review R-1 covers older code\. qa review R-3 covers older code\./);
  p.write('src/a.js', 'export const a = 1;\n');
  for (const x of seen()) assert.doesNotMatch(x, /OUTDATED/, 'restoring the reviewed code restores its proof');
});
test('an unfinished task also shows an approval that stopped counting', () => {
  const p = ready(); p.review('code-reviewer', 'approve'); p.write('src/a.js', 'export const a = 9;\n');
  assert.match(p.ok('status'), /- T-1 \[implemented\]: code review R-1 covers older code\.\n/);
});
