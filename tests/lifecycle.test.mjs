// End-to-end through the real CLI and hook processes, in a throwaway git repository.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const S = fileURLToPath(new URL('../plugins/eos/scripts/', import.meta.url));
function project({ git = true } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'eos-')));
  const write = (f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); };
  if (git) execFileSync('git', ['init', '-q', dir]);
  write('src/a.js', 'export const a = 1;\n'); write('src/b.js', 'export const b = 1;\n');
  const p = {
    dir, write,
    eos: (...a) => { const r = spawnSync('node', [S + 'eos.mjs', ...a], { cwd: dir, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; },
    ok: (...a) => { const r = p.eos(...a); assert.equal(r.code, 0, r.out); return r.out; },
    hook: (event, extra = {}) => {
      const r = spawnSync('node', [S + 'hook.mjs'], { cwd: dir, encoding: 'utf8', input: JSON.stringify({ hook_event_name: event, cwd: dir, session_id: 's1', ...extra }) });
      assert.equal(r.status, 0, r.stderr); return r.stdout ? JSON.parse(r.stdout) : null;
    },
    state: () => JSON.parse(fs.readFileSync(path.join(dir, '.eos/state.json'), 'utf8')),
    review: (type, verdict, { id = type + Math.random(), task = 'T-1', during, via } = {}) => {
      const a = { agent_type: `eos:${type}`, agent_id: id };
      p.hook('SubagentStart', a); during?.();
      const text = `Findings...\n\nEOS-VERDICT: ${task} ${verdict} - checked`;
      if (via === 'handback') p.hook('PostToolUse', { ...a, tool_name: 'SubagentHandback', tool_input: { message: text } });
      p.hook('SubagentStop', { ...a, last_assistant_message: via === 'handback' ? 'done' : text });
    },
  };
  return p;
}
function ready(opts = {}) {
  const p = project(opts);
  p.ok('init', '--name', 'demo');
  p.ok('gate', 'add', 'unit', '--category', 'test', '--run', 'node --check src/a.js');
  p.ok('req', 'add', 'Adds numbers', '--accept', 'returns the sum');
  p.ok('task', 'add', 'Adder', '--req', 'R-1', ...(opts.task || []));
  p.ok('task', 'advance', 'T-1', 'in_progress', '--note', 'start');
  p.ok('task', 'advance', 'T-1', 'implemented', '--note', 'done');
  return p;
}
const adv = (p, to) => p.eos('task', 'advance', 'T-1', to, '--note', 'n');
const fillDocs = p => { for (const f of fs.readdirSync(p.dir + '/docs/engineering')) { const x = `${p.dir}/docs/engineering/${f}`; fs.writeFileSync(x, fs.readFileSync(x, 'utf8').replaceAll('TODO(eos)', 'done')); } };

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
test('editing code voids gates and reviews; staging and committing do not', () => {
  const p = ready(); p.ok('gate', 'run');
  execFileSync('git', ['-C', p.dir, 'add', '.']);
  execFileSync('git', ['-C', p.dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'x']);
  assert.equal(adv(p, 'tested').code, 0);
  p.write('src/a.js', 'export const a = 2;\n');
  assert.match(adv(p, 'reviewed').out, /Code changed after gate run/);
});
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
test('stop gate blocks once, then warns, and is quiet when nothing changed', () => {
  const p = ready(); p.hook('SessionStart', { source: 'startup' });
  assert.equal(p.hook('Stop'), null);
  p.write('src/a.js', 'export const a = 5;\n');
  assert.equal(p.hook('Stop', { background_tasks: [{ type: 'subagent' }] }), null);
  assert.equal(p.hook('Stop').decision, 'block');
  assert.match(p.hook('Stop', { stop_hook_active: true }).systemMessage, /not verified/);
  p.ok('gate', 'run'); assert.equal(p.hook('Stop'), null);
});
test('gates: failure, missing tests, mutation, weakened config, leaked secret', () => {
  const p = ready(); p.write('src/a.js', 'syntax error here(');
  assert.equal(p.eos('gate', 'run').code, 1); assert.match(adv(p, 'tested').out, /failed: unit/);
  p.write('src/a.js', 'export const a = 1;\n'); p.ok('gate', 'run');
  const cfg = JSON.parse(fs.readFileSync(p.dir + '/.eos/config.json')); cfg.gates = cfg.gates.filter(g => g.id !== 'secrets');
  p.write('.eos/config.json', JSON.stringify(cfg)); assert.match(adv(p, 'tested').out, /configuration changed/);
  p.write('src/k.js', 'x="AKIA' + 'ABCDEFGH12345678"'); cfg.gates.push({ id: 'secrets', category: 'security', builtin: 'secrets' });
  p.write('.eos/config.json', JSON.stringify(cfg));
  const r = p.eos('gate', 'run'); assert.match(r.out, /src\/k.js: AWS/); assert.ok(!r.out.includes('ABCDEFGH')); fs.rmSync(p.dir + '/src/k.js');
  p.ok('gate', 'add', 'fmt', '--category', 'static', '--run', 'echo // >> src/b.js'); assert.match(p.eos('gate', 'run').out, /changed source files/);
});
test('works without git', () => { const p = ready({ git: false }); p.ok('gate', 'run'); assert.equal(adv(p, 'tested').code, 0); });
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
