// Shared by the end-to-end tests: a throwaway project driven through the real CLI and hook processes, in a throwaway git repository.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const S = fileURLToPath(new URL('../../plugins/eos/scripts/', import.meta.url));
/** A verdict line in the required form. */
export const line = (verdict, { task = 'T-1', blocking = verdict === 'reject' ? ['x breaks'] : [], basis = 'checked' } = {}) => `EOS-VERDICT: ${JSON.stringify({ task, verdict, blocking, basis })}`;
export function project({ git = true } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'eos-')));
  const write = (f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); };
  if (git) execFileSync('git', ['init', '-q', dir]);
  write('src/a.js', 'export const a = 1;\n'); write('src/b.js', 'export const b = 1;\n');
  write('check.mjs', "import { a } from './src/a.js'; process.exit(a > 0 ? 0 : 1);\n");
  const p = {
    dir, write,
    eos: (...a) => { const r = spawnSync('node', [S + 'eos.mjs', ...a], { cwd: dir, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; },
    ok: (...a) => { const r = p.eos(...a); assert.equal(r.code, 0, r.out); return r.out; },
    hook: (event, extra = {}) => {
      const r = spawnSync('node', [S + 'hook.mjs'], { cwd: dir, encoding: 'utf8', input: JSON.stringify({ hook_event_name: event, cwd: dir, session_id: 's1', ...extra }) });
      assert.equal(r.status, 0, r.stderr); return r.stdout ? JSON.parse(r.stdout) : null;
    },
    state: () => JSON.parse(fs.readFileSync(path.join(dir, '.eos/state.json'), 'utf8')),
    review: (type, verdict, { id = type + Math.random(), task = 'T-1', during, via, report } = {}) => {
      const a = { agent_type: `eos:${type}`, agent_id: id };
      p.hook('SubagentStart', a); during?.();
      const text = report ?? `Findings...\n\n${line(verdict, { task })}`;
      if (via === 'handback') p.hook('PostToolUse', { ...a, tool_name: 'SubagentHandback', tool_input: { message: text } });
      return p.hook('SubagentStop', { ...a, last_assistant_message: via === 'handback' ? 'done' : text });
    },
  };
  return p;
}
export function ready(opts = {}) {
  const p = project(opts);
  p.ok('init', '--name', 'demo');
  p.ok('gate', 'add', 'unit', '--category', 'test', '--run', 'node check.mjs');
  p.ok('req', 'add', 'Adds numbers', '--accept', 'returns the sum');
  p.ok('task', 'add', 'Adder', '--req', 'R-1', ...(opts.task || []));
  p.ok('task', 'advance', 'T-1', 'in_progress', '--note', 'start');
  p.ok('task', 'advance', 'T-1', 'implemented', '--note', 'done');
  return p;
}
export const adv = (p, to) => p.eos('task', 'advance', 'T-1', to, '--note', 'n');
export const fillDocs = p => { for (const f of fs.readdirSync(p.dir + '/docs/engineering')) { const x = `${p.dir}/docs/engineering/${f}`; fs.writeFileSync(x, fs.readFileSync(x, 'utf8').replaceAll('TODO(eos)', 'done')); } };
