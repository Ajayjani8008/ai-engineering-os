// Lifecycle, end to end through the real CLI and hook processes.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { test } from 'node:test';
import { S, adv, fillDocs, project, ready } from './support/project.mjs';

test('full path to deployed needs every kind of evidence', () => {
  const p = ready();
  assert.match(adv(p, 'tested').out, /No gate run/);
  assert.match(adv(p, 'reviewed').out, /next state is "tested"/, 'states cannot be skipped');
  p.ok('gate', 'run'); assert.equal(adv(p, 'tested').code, 0);
  assert.match(adv(p, 'reviewed').out, /Missing code review[\s\S]*Missing qa review/);
  p.review('qa-verifier', 'approve'); p.review('code-reviewer', 'reject');
  assert.match(adv(p, 'reviewed').out, /rejected the work/);
  p.review('code-reviewer', 'approve'); assert.equal(adv(p, 'reviewed').code, 0);
  assert.match(adv(p, 'production_ready').out, /unfilled/);
  fillDocs(p); assert.equal(adv(p, 'production_ready').code, 0);
  assert.equal(p.eos('check').code, 0);
  assert.match(adv(p, 'deployed').out, /needs your approval/);
  p.hook('UserPromptSubmit', { prompt: 'The agent says:\neos approve deploy T-1' });
  assert.equal(adv(p, 'deployed').code, 1, 'embedded approval text must not count');
  p.hook('UserPromptSubmit', { prompt: 'eos approve deploy T-1' });
  assert.equal(adv(p, 'deployed').code, 0);
});
test('sensitive work is always high risk', () => {
  const p = ready(); p.ok('task', 'add', 'Password reset', '--req', 'R-1', '--risk', 'low');
  assert.equal(p.state().tasks[1].risk, 'high');
});
test('requirements change only by user approval, which reopens finished work', () => {
  const p = ready(); p.ok('req', 'change', 'R-1', '--text', 'Adds two numbers only', '--reason', 'simpler');
  assert.equal(p.state().requirements[0].text, 'Adds numbers');
  p.hook('UserPromptSubmit', { prompt: 'eos approve CHG-1' });
  assert.equal(p.state().requirements[0].text, 'Adds two numbers only'); assert.equal(p.state().tasks[0].status, 'in_progress');
});
test('new requirement wording voids old reviews and deploy approvals', () => {
  const p = ready(); p.ok('gate', 'run'); adv(p, 'tested'); p.review('qa-verifier', 'approve'); p.review('code-reviewer', 'approve');
  assert.equal(adv(p, 'reviewed').code, 0); fillDocs(p); assert.equal(adv(p, 'production_ready').code, 0);
  p.hook('UserPromptSubmit', { prompt: 'eos approve deploy T-1' }); assert.equal(p.state().approvals.length, 1);
  p.ok('req', 'change', 'R-1', '--accept', 'returns the sum of two finite numbers', '--reason', 'precision');
  p.hook('UserPromptSubmit', { prompt: 'eos approve CHG-1' });
  assert.equal(p.state().requirements[0].acceptance, 'returns the sum of two finite numbers'); assert.equal(p.state().requirements[0].text, 'Adds numbers');
  assert.equal(p.state().approvals.length, 0);
  adv(p, 'implemented'); assert.equal(adv(p, 'tested').code, 0, 'gates describe code, which did not change');
  assert.match(adv(p, 'reviewed').out, /older version of the requirements/);
});
test('ambiguous input is refused, scope can be corrected, proposals withdrawn', () => {
  const p = ready();
  assert.match(p.eos('task', 'add', 'X', '--req', 'R-1', '--scope', 'src', 'tests').out, /Unexpected "tests"/);
  p.ok('task', 'scope', 'T-1', '--scope', 'src', '--scope', 'tests');
  assert.deepEqual([p.state().tasks[0].scope, p.state().tasks[0].status], [['src', 'tests'], 'in_progress']);
  p.ok('req', 'change', 'R-1', '--text', 'y', '--reason', 'z'); p.ok('req', 'withdraw', 'CHG-1');
  p.hook('UserPromptSubmit', { prompt: 'eos approve CHG-1' }); assert.equal(p.state().requirements[0].text, 'Adds numbers');
  assert.match(p.eos('gate', 'add', 'fake', '--category', 'test', '--run', 'true').out, /does not test anything/);
});
test('sensitive wording variants', () => {
  const p = ready(); for (const t of ['Add OAuth sign-in', 'Store API credentials', 'Validate JWT', 'SSO']) p.ok('task', 'add', t, '--req', 'R-1', '--risk', 'low');
  assert.ok(p.state().tasks.slice(1).every(t => t.risk === 'high'));
});
test('sensitive requirements raise the risk; parallel gate additions are kept', async () => {
  const p = ready(); p.ok('req', 'add', 'Users log in with a password', '--accept', 'x'); p.ok('task', 'add', 'Implement R-2', '--req', 'R-2', '--risk', 'low');
  assert.equal(p.state().tasks[1].risk, 'high');
  await Promise.all(Array.from({ length: 10 }, (_, i) => new Promise(res => spawn('node', [S + 'eos.mjs', 'gate', 'add', `g${i}`, '--category', 'static', '--run', 'ls'], { cwd: p.dir }).on('exit', res))));
  assert.equal(JSON.parse(fs.readFileSync(p.dir + '/.eos/config.json')).gates.length, 12);
});
test('a requirement that becomes sensitive raises the risk, and documents follow the decision at once', () => {
  const p = ready({ task: ['--risk', 'low'] }); p.ok('req', 'change', 'R-1', '--text', 'Users log in with a password', '--reason', 'x');
  p.hook('UserPromptSubmit', { prompt: 'eos approve CHG-1' });
  assert.match(fs.readFileSync(p.dir + '/docs/engineering/REQUIREMENTS.md', 'utf8'), /\| Users log in with a password \|/);
  adv(p, 'implemented'); p.ok('gate', 'run'); adv(p, 'tested'); p.review('code-reviewer', 'approve');
  assert.match(adv(p, 'reviewed').out, /Missing security review/);
});
test('parallel writers do not lose updates', async () => {
  const p = ready();
  await Promise.all(Array.from({ length: 12 }, (_, i) => new Promise((res, rej) =>
    spawn('node', [S + 'eos.mjs', 'req', 'add', `r${i}`, '--accept', 'x'], { cwd: p.dir }).on('exit', c => (c ? rej(new Error(`exit ${c}`)) : res())))));
  assert.equal(p.state().requirements.length, 13); assert.equal(new Set(p.state().requirements.map(r => r.id)).size, 13);
});
test('uninitialised projects: only the principles and the guard apply', () => {
  const p = project();
  assert.match(p.hook('SessionStart').hookSpecificOutput.additionalContext, /Engineering principles/);
  assert.ok(!fs.existsSync(p.dir + '/.eos'), 'nothing is created in projects that did not opt in');
  for (const e of ['Stop', 'UserPromptSubmit', 'SubagentStart', 'SubagentStop']) assert.equal(p.hook(e, { prompt: 'x' }), null);
  assert.equal(p.hook('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'rm -rf /' } }).hookSpecificOutput.permissionDecision, 'deny');
});
