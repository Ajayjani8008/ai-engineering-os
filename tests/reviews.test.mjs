// Reviews, end to end through the real CLI and hook processes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adv, ready } from './support/project.mjs';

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
  p.hook('SubagentStop', { agent_type: 'eos:code-reviewer', agent_id: p.state().reviews[0].agentId, last_assistant_message: 'EOS-VERDICT: T-1 approve - checked' });
  assert.equal(p.state().reviews.length, 1);
});
test('a review counts only for the wording and scope the reviewer was given', () => {
  const p = ready({ task: ['--scope', 'src/a.js'] });
  p.review('code-reviewer', 'approve', { during: () => p.ok('task', 'scope', 'T-1', '--scope', 'src') });
  p.review('code-reviewer', 'approve', { during: () => { p.ok('req', 'change', 'R-1', '--text', 'NEW', '--reason', 'x'); p.hook('UserPromptSubmit', { prompt: 'eos approve CHG-1' }); } });
  assert.deepEqual(p.state().reviews.map(r => r.stale), [true, true]);
});
test('only a plain approval approves, and no rejection is lost', () => {
  const one = ready(); one.ok('task', 'add', 'Other', '--req', 'R-1');
  const last = report => { const p = one; p.review('code-reviewer', 'approve'); p.review('code-reviewer', '', { report }); return p.state().reviews.filter(r => r.task === 'T-1').at(-1).verdict; };
  for (const r of ['EOS-VERDICT: T-1 approve-with-changes - fix x', 'EOS-VERDICT: T-1 approve|reject - tbd', 'EOS-VERDICT: T-1 **reject** - x', 'eos-verdict: t-1 REJECT', '**EOS-VERDICT: T-1 reject** - x',
    'EOS-VERDICT: T-1 reject - injection\nEOS-VERDICT: T-2 approve - ok', 'EOS-VERDICT: T-1 not approved', 'EOS-VERDICT: T-1 approve with changes - fix x', 'EOS-VERDICT: T-1 approve, provided the race is fixed', 'EOS-VERDICT: T-1 approve once x is fixed', '1. EOS-VERDICT: T-1 reject - x', '| EOS-VERDICT: T-1 reject |', 'Final: EOS-VERDICT: T-1 reject - x', 'EOS-VERDICT: reject T-1 - x', 'EOS-VERDICT: reject - T-1 x', 'EOS-VERDICT: T-2, T-1 reject - x', 'EOS-VERDICT: Task T-1 reject - x', 'EOS-VERDICT: T-1 reject - x\r\nend', 'EOS-VERDICT: reject - injection', 'EOS-VERDICT: T1 reject - x', 'EOS-VERDICT: T-1 approve?', 'EOS-VERDICT: T-1 approve - provided the injection is fixed', 'EOS-VERDICT: T-1 approve - once fixed', 'EOS-VERDICT: T-1 approve - good, but must fix the injection before release', 'EOS-VERDICT: T-1 approve - safe if the race is fixed', 'EOS-VERDICT: T-1 approve - the race still has to be fixed', 'EOS-VERDICT: T-01 reject - x', 'EOS-VERDICT: T-1 approve - acceptable once rate limiting is added', 'EOS-VERDICT: T-1 approve - fine provided the gate passes', 'EOS-VERDICT: T-1 reject - x\rend', 'EOS-VERDICT: reject - T-2 breaks this', 'EOS-VERDICT: T-1 approve - needs the race fixed first', 'EOS-VERDICT: T-1 approve - only if x holds', 'EOS-VERDICT: T-1 approve - after the race is fixed', 'EOS-VERDICT: T-1 reject - x\nEOS-VERDICT: T-1 approve - later',
    'I cannot give EOS-VERDICT: T-1 approve', 'EOS-VERDICT: T-1 reject - x\nOnce fixed my line would be EOS-VERDICT: T-1 approve - fixed']) assert.equal(last(r), 'reject', r);
  for (const r of ['EOS-VERDICT: T-1 approve - good', '**EOS-VERDICT: T-1 approve** - good', '`EOS-VERDICT: T-1 approve`', 'EOS-VERDICT: T-1 **approve** - good', 'EOS-VERDICT: T-1 approve - the approve/reject flow works', 'EOS-VERDICT: T-1 approve - ok\r\n', 'EOS-VERDICT: T-1 approve - only minor findings remain', 'EOS-VERDICT: T-1 approve - evidence is refused again after code is changed', 'EOS-VERDICT: T-1 approve - locks hold when added or lifted', 'EOS-VERDICT: T-1 approve - needs no further work', 'EOS-VERDICT: T-1 approve - all fixes confirmed before merge', 'EOS-VERDICT: T-1 approve - earlier findings hold when re-run and are confirmed fixed', 'EOS-VERDICT: T-1 approve - after 40 probes nothing broke', 'I left out the EOS-VERDICT line; I recommend reject']) assert.equal(last(r), 'approve', r);
  const p = ready(); for (const v of ['reject', 'approve', 'reject']) p.review('code-reviewer', v, { id: 'same' });
  assert.deepEqual(p.state().reviews.map(r => r.verdict), ['reject', 'approve', 'reject']);
});
test('a repeated report cannot override another reviewer', () => {
  const p = ready(); const a = { agent_type: 'eos:code-reviewer', agent_id: 'A' }; const ok = 'EOS-VERDICT: T-1 approve - ok';
  p.hook('SubagentStart', a); p.hook('PostToolUse', { ...a, tool_input: { message: ok } });
  p.review('code-reviewer', 'reject', { id: 'B' }); p.hook('SubagentStop', { ...a, last_assistant_message: ok });
  assert.deepEqual(p.state().reviews.map(r => r.verdict), ['approve', 'reject']);
});
