// Evidence, end to end through the real CLI and hook processes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { test } from 'node:test';
import { adv, project, ready } from './support/project.mjs';

test('editing code voids gates and reviews; staging and committing do not', () => {
  const p = ready(); p.ok('gate', 'run');
  execFileSync('git', ['-C', p.dir, 'add', '.']);
  execFileSync('git', ['-C', p.dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'x']);
  assert.equal(adv(p, 'tested').code, 0);
  p.write('src/a.js', 'export const a = 2;\n');
  assert.match(adv(p, 'reviewed').out, /Code changed after gate run/);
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
test('fingerprint sees nested source folders, extra documents, nested repositories and replaced folders', () => {
  const change = (p, f, t) => { p.ok('gate', 'run'); p.write(f, t); return adv(p, 'tested').out; };
  assert.match(change(ready({ git: false }), 'src/build/core.js', '1'), /Code changed/);
  assert.match(change(ready(), 'docs/engineering/tool.js', '1'), /Code changed/);
  const n = ready(); execFileSync('git', ['init', '-q', n.dir + '/nested']); n.write('nested/x.js', '1'); assert.match(change(n, 'nested/x.js', '2'), /Code changed/);
  const r = ready(); execFileSync('git', ['-C', r.dir, 'add', '.']); fs.rmSync(r.dir + '/src', { recursive: true }); r.write('src', 'file'); r.ok('status'); assert.match(adv(r, 'tested').out, /No gate run/);
});
test('init never overwrites documents and normalises the folder', () => {
  const p = project(); p.write('docs/REQUIREMENTS.md', 'mine');
  assert.match(p.eos('init', '--docs', 'docs').out, /already exists/); assert.ok(!fs.existsSync(p.dir + '/.eos')); assert.equal(fs.readFileSync(p.dir + '/docs/REQUIREMENTS.md', 'utf8'), 'mine');
  p.ok('init', '--docs', './docs/eng/'); assert.equal(JSON.parse(fs.readFileSync(p.dir + '/.eos/config.json')).docsDir, 'docs/eng');
  assert.equal(p.hook('Stop').decision, 'block', 'work in the session that ran init is still challenged');
});
test('edits inside a submodule and to assume-unchanged files void evidence', () => {
  const p = ready(); const g = (...a) => execFileSync('git', ['-C', p.dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'protocol.file.allow=always', ...a], { stdio: 'pipe' });
  const lib = project(); execFileSync('git', ['-C', lib.dir, 'add', '.']); execFileSync('git', ['-C', lib.dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'x']);
  g('submodule', 'add', '-q', lib.dir, 'libs/x'); g('add', '.'); g('commit', '-qm', 'x');
  p.ok('gate', 'run'); p.write('libs/x/src/a.js', 'BROKEN('); assert.match(adv(p, 'tested').out, /Code changed/);
  p.write('libs/x/dist/i.js', '1'); execFileSync('git', ['-C', p.dir + '/libs/x', 'add', '-f', '.']); p.ok('gate', 'run'); p.write('libs/x/dist/i.js', '2'); assert.match(adv(p, 'tested').out, /Code changed/);
  g('update-index', '--assume-unchanged', 'src/b.js'); p.ok('gate', 'run'); p.write('src/b.js', 'x'); assert.match(adv(p, 'tested').out, /Code changed/);
});
test('works without git', () => { const p = ready({ git: false }); p.ok('gate', 'run'); assert.equal(adv(p, 'tested').code, 0); });
