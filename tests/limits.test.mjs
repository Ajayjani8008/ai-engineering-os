// Limits, end to end through the real CLI and hook processes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { S, adv, fillDocs, ready } from './support/project.mjs';

test('reopening a dependency holds back dependent work', () => {
  const p = ready(); p.ok('gate', 'run'); adv(p, 'tested');
  p.ok('task', 'add', 'Next', '--req', 'R-1', '--depends', 'T-1'); p.ok('task', 'advance', 'T-2', 'in_progress', '--note', 'n');
  p.ok('task', 'advance', 'T-1', 'in_progress', '--note', 'reopened');
  assert.match(p.eos('task', 'advance', 'T-2', 'implemented', '--note', 'n').out, /Depends on T-1/);
});
test('limits: agents are told, locked work continues but is never called finished, only the user unlocks', () => {
  const p = ready();
  assert.match(p.eos('limit', 'add', 'No second PC', '--kind', 'locked', '--meanwhile', 'use test keys').out, /Missing --until/);
  assert.match(p.eos('limit', 'add', 'X', '--kind', 'imperfect', '--meanwhile', 'y', '--affects', 'R-9').out, /Unknown requirement/);
  p.ok('limit', 'add', 'No second PC.', '--kind', 'locked', '--until', 'a second PC.', '--meanwhile', 'use test keys', '--affects', 'R-1');
  p.ok('limit', 'add', 'Timing is noisy.', '--kind', 'imperfect', '--meanwhile', 'repeat runs');
  for (const [e, x] of [['SessionStart', {}], ['SubagentStart', { agent_type: 'eos:backend-engineer', agent_id: 'b' }], ['SubagentStart', { agent_type: 'general-purpose', agent_id: 'g' }]]) {
    const c = p.hook(e, x).hookSpecificOutput.additionalContext;
    assert.match(c, /LOCKED[\s\S]*L-1 \(R-1\): No second PC[\s\S]*NOT PERFECT[\s\S]*L-2: Timing/);
  }
  p.ok('gate', 'run'); adv(p, 'tested'); p.review('qa-verifier', 'approve'); p.review('code-reviewer', 'approve');
  assert.equal(adv(p, 'reviewed').code, 0, 'a lock does not stop the work'); fillDocs(p);
  assert.match(adv(p, 'production_ready').out, /Locked by L-1/); assert.match(p.eos('check').out, /L-1 is locked/);
  assert.match(p.eos('limit', 'resolve', 'L-1', '--note', 'x').out, /Only the user/);
  p.hook('UserPromptSubmit', { prompt: 'please eos unlock L-1' }); assert.equal(p.state().limits[0].status, 'open');
  p.hook('UserPromptSubmit', { prompt: 'eos unlock L-1', agent_id: 'x' }); assert.equal(p.state().limits[0].status, 'open');
  p.hook('UserPromptSubmit', { prompt: 'eos unlock L-1' });
  assert.equal(p.state().tasks[0].status, 'in_progress', 'work done with stand-ins is not proven by unlocking');
  adv(p, 'implemented'); adv(p, 'tested'); assert.match(adv(p, 'reviewed').out, /is void/);
  p.ok('limit', 'resolve', 'L-2', '--note', 'measured'); assert.doesNotMatch(p.hook('SessionStart').hookSpecificOutput.additionalContext, /NOT PERFECT|LOCKED/);
});
test('a lock must say what it holds, and withdraws finished work and whatever builds on it', () => {
  const lock = (p, ...a) => p.eos('limit', 'add', 'No account.', '--kind', 'locked', '--until', 'one', '--meanwhile', 'stub', ...a);
  const p = ready(); assert.match(lock(p).out, /Missing --affects/); fillDocs(p);
  p.ok('gate', 'run'); adv(p, 'tested'); for (const r of ['qa-verifier', 'code-reviewer']) p.review(r, 'approve');
  adv(p, 'reviewed'); assert.equal(adv(p, 'production_ready').code, 0);
  p.ok('task', 'add', 'Next', '--req', 'R-1', '--depends', 'T-1'); const next = to => p.eos('task', 'advance', 'T-2', to, '--note', 'n');
  ['in_progress', 'implemented', 'tested'].forEach(next); for (const r of ['qa-verifier', 'code-reviewer']) p.review(r, 'approve', { task: 'T-2' });
  next('reviewed'); assert.equal(next('production_ready').code, 0);
  assert.match(lock(p, '--affects', 'T-1').out, /No longer production ready: T-1, T-2/);
  assert.deepEqual(p.state().tasks.map(t => t.status), ['reviewed', 'reviewed']); assert.match(next('production_ready').out, /Locked by L-1/);
  const q = ready(); lock(q, '--affects', 'all'); q.ok('gate', 'run'); adv(q, 'tested'); assert.match(q.eos('check').out, /L-1 is locked/);
});
test('locks reach through deployed work, and unlocking voids every review made under the lock', () => {
  const lock = p => p.ok('limit', 'add', 'No device.', '--kind', 'locked', '--until', 'one', '--meanwhile', 'stub', '--affects', 'T-1');
  const unlock = p => p.hook('UserPromptSubmit', { prompt: 'eos unlock L-1' });
  const both = p => ['qa-verifier', 'code-reviewer'].forEach(r => p.review(r, 'approve'));
  const c = ready(); c.ok('task', 'add', 'Two', '--req', 'R-1', '--depends', 'T-1'); c.ok('task', 'add', 'Three', '--req', 'R-1', '--depends', 'T-2'); fillDocs(c); c.ok('gate', 'run');
  const f = c.dir + '/.eos/state.json'; const s = c.state(); s.tasks[0].status = s.tasks[1].status = 'deployed'; s.tasks[2].status = 'reviewed'; fs.writeFileSync(f, JSON.stringify(s));
  lock(c); assert.match(c.eos('task', 'advance', 'T-3', 'production_ready', '--note', 'n').out, /Locked by L-1/);
  const a = ready(); lock(a); a.ok('gate', 'run'); adv(a, 'tested'); a.review('code-reviewer', 'approve', { during: () => unlock(a) }); assert.equal(a.state().reviews[0].stale, true);
  const d = ready(); d.ok('gate', 'run'); adv(d, 'tested'); d.review('code-reviewer', 'approve', { during: () => { lock(d); unlock(d); } });
  assert.equal(d.state().reviews[0].stale, true, 'a lock that came and went during the review'); assert.match(fs.readFileSync(d.dir + '/docs/engineering/TASK_TRACKER.md', 'utf8'), /code: approve \(void\)/);
  const g = ready(); const gs = g.state(); gs.approvals.push({ subject: 'deploy T-1', fingerprint: 'x' }); fs.writeFileSync(g.dir + '/.eos/state.json', JSON.stringify(gs));
  lock(g); g.ok('task', 'advance', 'T-1', 'in_progress', '--note', 'n'); unlock(g); assert.equal(g.state().approvals.length, 0);
  const b = ready(); lock(b); b.ok('gate', 'run'); adv(b, 'tested'); both(b); b.ok('task', 'advance', 'T-1', 'in_progress', '--note', 'n'); unlock(b);
  assert.deepEqual(b.state().reviews.map(r => r.stale), [true, true]);
});
test('approvals cannot be scheduled or relayed without asking; ordinary messages can', () => {
  const p = ready(); const ask = (tool_name, tool_input) => p.hook('PreToolUse', { tool_name, tool_input })?.hookSpecificOutput.permissionDecision;
  assert.equal(ask('CronCreate', { prompt: 'eos unlock L-1' }), 'ask'); assert.equal(ask('SendMessage', { message: ' eos approve deploy T-1' }), 'ask'); assert.equal(ask('CronCreate', { prompt: '\neos unlock L-1' }), 'ask');
  assert.equal(ask('SendMessage', { message: 'The user can type eos unlock L-1 later' }), undefined);
});
test('a ledger written before limits existed still works', () => {
  const p = ready(); const f = p.dir + '/.eos/state.json'; const s = p.state(); delete s.limits; fs.writeFileSync(f, JSON.stringify(s));
  p.ok('status'); p.ok('limit', 'add', 'X', '--kind', 'imperfect', '--meanwhile', 'y'); assert.equal(p.state().limits.length, 1);
});
