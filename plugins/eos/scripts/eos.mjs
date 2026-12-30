#!/usr/bin/env node
// eos ledger CLI. Records requirements, tasks and evidence, and refuses transitions that lack proof.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { detectGates, runGates } from './lib/gates.mjs';
import { blockers, context, DOCS, effectiveRisk, releaseProblems, REVIEWS_BY_RISK } from './lib/lifecycle.mjs';
import { requirementsDoc, summary, tasksDoc } from './lib/render.mjs';
import { emptyState, EOS_DIR, findRoot, getById, loadConfig, loadState, mutate, nextId, saveState, writeAtomic } from './lib/state.mjs';

const HELP = `eos - engineering ledger

  init [--name N] [--docs DIR]      Set up .eos/ and the engineering documents
  status                            Current requirements, tasks and evidence
  req add TEXT --accept CRITERIA [--type functional|quality|constraint]
  req change R-1 --text NEW --reason WHY     Propose; the user must approve
  req retire R-1 --reason WHY                Propose; the user must approve
  task add TITLE --req R-1 [--req ...] [--depends T-1] [--risk low|standard|high] [--scope PATH ...]
  task advance T-1 STATUS --note WHAT
  gate list | gate run | gate add ID --category test|static|security|build|performance --run COMMAND
  check                             Release assessment; exits 1 if anything is unproven
  render                            Regenerate REQUIREMENTS.md and TASK_TRACKER.md

States: planned > in_progress > implemented > tested > reviewed > production_ready > deployed
Reviews are recorded only from eos:code-reviewer, eos:qa-verifier and eos:security-architect.`;

const { values: o, positionals: [cmd, sub, ...rest] } = parseArgs({
  allowPositionals: true,
  options: {
    name: { type: 'string' }, docs: { type: 'string' }, accept: { type: 'string' }, type: { type: 'string', default: 'functional' },
    text: { type: 'string' }, reason: { type: 'string' }, note: { type: 'string' }, risk: { type: 'string', default: 'standard' },
    category: { type: 'string' }, run: { type: 'string' },
    req: { type: 'string', multiple: true, default: [] }, depends: { type: 'string', multiple: true, default: [] }, scope: { type: 'string', multiple: true, default: [] },
  },
});
const need = (v, what) => { if (!v?.trim()) throw new Error(`Missing ${what}. See: eos help`); return v.trim(); };
const oneOf = (v, list, what) => { if (!list.includes(v)) throw new Error(`${what} must be one of: ${list.join(', ')}`); return v; };
const now = () => new Date().toISOString();

function init() {
  const root = process.cwd();
  if (fs.existsSync(path.join(root, EOS_DIR, 'state.json'))) throw new Error('Already initialised here.');
  const docsDir = (o.docs || 'docs/engineering').replace(/\/$/, '');
  if (path.isAbsolute(docsDir) || docsDir.split('/').includes('..')) throw new Error('--docs must be a path inside the project');
  const name = o.name || path.basename(root);
  fs.mkdirSync(path.join(root, EOS_DIR), { recursive: true });
  fs.mkdirSync(path.join(root, docsDir), { recursive: true });
  fs.writeFileSync(path.join(root, EOS_DIR, '.gitignore'), 'runtime/\nstate.lock/\n*.tmp\n');
  writeAtomic(path.join(root, EOS_DIR, 'config.json'), JSON.stringify({ docsDir, gates: detectGates(root), secretAllowPaths: [] }, null, 2) + '\n');
  const templates = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'templates');
  for (const d of DOCS) {
    const src = path.join(templates, `${d}.md`); const dst = path.join(root, docsDir, `${d}.md`);
    if (fs.existsSync(src) && !fs.existsSync(dst)) fs.writeFileSync(dst, fs.readFileSync(src, 'utf8').replaceAll('{{PROJECT}}', name));
  }
  saveState(root, emptyState(name));
  render(root);
  console.log(`Initialised ${name}. Documents: ${docsDir}/`);
  listGates(root);
}

function render(root) {
  const s = loadState(root); const { docsDir } = loadConfig(root);
  writeAtomic(path.join(root, docsDir, 'REQUIREMENTS.md'), requirementsDoc(s));
  writeAtomic(path.join(root, docsDir, 'TASK_TRACKER.md'), tasksDoc(s));
}

function listGates(root) {
  const { gates } = loadConfig(root);
  for (const g of gates) console.log(`${g.id} [${g.category}] ${g.command || 'built in'}`);
  if (!gates.some(g => g.category === 'test')) console.log('WARNING: no test gate, so no task can reach "tested". Add one with: eos gate add');
}

function requirement(root) {
  if (sub === 'add') {
    const r = { text: need(rest.join(' '), 'requirement text'), acceptance: need(o.accept, '--accept (how it will be verified)'), type: oneOf(o.type, ['functional', 'quality', 'constraint'], '--type') };
    return mutate(root, s => { r.id = nextId(s.requirements, 'R'); s.requirements.push({ ...r, status: 'active', createdAt: now(), history: [] }); return `Added ${r.id}`; });
  }
  if (sub === 'change' || sub === 'retire') {
    const c = { req: need(rest[0], 'requirement id'), action: sub === 'retire' ? 'retire' : 'modify', reason: need(o.reason, '--reason'), text: sub === 'change' ? need(o.text, '--text') : '' };
    return mutate(root, s => {
      getById(s.requirements, c.req, 'requirement');
      c.id = nextId(s.changes, 'CHG'); s.changes.push({ ...c, status: 'pending', at: now() });
      return `Recorded ${c.id}. ${c.req} is unchanged until the user types: eos approve ${c.id}`;
    });
  }
  throw new Error('Use: req add | change | retire');
}

function task(root) {
  if (sub === 'add') {
    const title = need(rest.join(' '), 'task title');
    oneOf(o.risk, Object.keys(REVIEWS_BY_RISK), '--risk');
    if (!o.req.length) throw new Error('Link at least one requirement with --req, so the work stays traceable.');
    const scope = o.scope.map(p => p.replace(/^\.\//, '').replace(/\/$/, ''));
    if (scope.some(p => !p || p === '.' || path.isAbsolute(p) || p.split('/').includes('..'))) throw new Error('--scope takes paths inside the project. Omit it to cover everything.');
    const risk = effectiveRisk(o.risk, title, scope);
    return mutate(root, s => {
      o.req.forEach(r => { if (getById(s.requirements, r, 'requirement').status !== 'active') throw new Error(`${r} is retired`); });
      o.depends.forEach(d => getById(s.tasks, d, 'task'));
      const id = nextId(s.tasks, 'T');
      s.tasks.push({ id, title, reqs: o.req, depends: o.depends, risk, scope, status: 'planned', history: [{ at: now(), to: 'planned' }] });
      return `Added ${id} (${risk} risk${risk !== o.risk ? ', raised because it touches a sensitive area' : ''}; reviews: ${REVIEWS_BY_RISK[risk].join(', ')})`;
    });
  }
  if (sub === 'advance') {
    const [id, to] = [need(rest[0], 'task id'), need(rest[1], 'status')];
    const note = need(o.note, '--note (what was done, or what proves it)');
    const ctx = context(root);
    return mutate(root, s => {
      const t = getById(s.tasks, id, 'task');
      const why = blockers(s, t, to, ctx);
      if (why.length) throw new Error(`${id} cannot become "${to}":\n- ${why.join('\n- ')}`);
      t.status = to; t.history.push({ at: now(), to, note, fingerprint: ctx.fingerprint });
      return `${id} is now "${to}"`;
    });
  }
  throw new Error('Use: task add | advance');
}

function gate(root) {
  if (sub === 'list') return listGates(root);
  if (sub === 'run') { const r = runGates(root, l => console.log(l)); console.log(`${r.id}: ${r.pass ? 'PASSED' : 'FAILED'}`); if (!r.pass) process.exitCode = 1; return; }
  if (sub === 'add') { // Adding a gate is stricter, so no approval. Removing one means editing config.json, which asks the user.
    const g = { id: need(rest[0], 'gate id'), category: oneOf(o.category, ['test', 'static', 'security', 'build', 'performance'], '--category'), command: need(o.run, '--run') };
    const c = loadConfig(root);
    if (c.gates.some(x => x.id === g.id)) throw new Error(`Gate ${g.id} already exists`);
    c.gates.push(g);
    writeAtomic(path.join(root, EOS_DIR, 'config.json'), JSON.stringify(c, null, 2) + '\n');
    return `Added gate ${g.id}`;
  }
  throw new Error('Use: gate list | run | add');
}

try {
  if (!cmd || cmd === 'help') console.log(HELP);
  else if (cmd === 'init') init();
  else {
    const root = findRoot(process.cwd());
    if (!root) throw new Error('No .eos/ found in this directory or above. Run: eos init');
    if (cmd === 'status') console.log(summary(loadState(root), loadConfig(root)));
    else if (cmd === 'check') {
      const p = releaseProblems(loadState(root), context(root));
      console.log(p.length ? `NOT READY\n- ${p.join('\n- ')}` : 'READY: every active requirement has verified, reviewed work on the current code.');
      if (p.length) process.exitCode = 1;
    } else if (cmd === 'render') render(root);
    else {
      const run = { req: requirement, task, gate }[cmd];
      if (!run) throw new Error(`Unknown command "${cmd}". See: eos help`);
      const msg = run(root); if (msg) console.log(msg);
      render(root);
    }
  }
} catch (e) { console.error(`eos: ${e.message}`); process.exitCode = 1; }
