// Rules for moving work between states. Each state means one specific thing was proven.
import fs from 'node:fs';
import path from 'node:path';
import { digest, snapshot } from './fingerprint.mjs';
import { configHash } from './gates.mjs';
import { isTestPath } from './policy.mjs';
import { getById, loadConfig, STATUSES } from './state.mjs';

export const REVIEWS_BY_RISK = { low: ['code'], standard: ['code', 'qa'], high: ['code', 'qa', 'security'] };
export const REVIEWER_KIND = { 'eos:code-reviewer': 'code', 'eos:qa-verifier': 'qa', 'eos:security-architect': 'security' };
export const DOCS = ['PROJECT_CONSTITUTION', 'ARCHITECTURE', 'ENGINEERING_STANDARDS', 'SECURITY_POLICY', 'REQUIREMENTS', 'DECISIONS', 'TASK_TRACKER', 'TEST_STRATEGY', 'DEPLOYMENT', 'KNOWN_RISKS', 'CHANGELOG'];
const SENSITIVE = /\b(auth\w*|login|password|session|token|permission|role|payment|billing|checkout|crypto|encrypt\w*|secret|upload|webhook|admin|migration|pii|gdpr)s?\b/i;

/** Sensitive work cannot be filed as low or standard risk to avoid a security review. */
export const effectiveRisk = (risk, title, scope) =>
  SENSITIVE.test([title, ...scope].join(' ').replace(/[/_.-]/g, ' ')) ? 'high' : risk;

export function context(root) {
  const config = loadConfig(root);
  const files = snapshot(root, config.docsDir);
  return { root, config, files, fingerprint: digest(files), configHash: configHash(config) };
}

export function gateProblem(state, ctx) {
  const run = state.gateRuns.at(-1);
  if (!run) return 'No gate run is recorded.';
  if (run.fingerprint !== ctx.fingerprint) return `Code changed after gate run ${run.id}.`;
  if (run.configHash !== ctx.configHash) return `Gate configuration changed after ${run.id}.`;
  if (!run.pass) return `Gate run ${run.id} failed: ${run.results.filter(r => !r.ok).map(r => r.id).join(', ') || 'source files changed during the run'}.`;
  if (!run.testsRan) return 'No gate in category "test" ran. Add one with: eos gate add';
  return null;
}

export function reviewProblems(state, task, ctx) {
  const now = digest(ctx.files, { scope: task.scope });
  return REVIEWS_BY_RISK[task.risk].flatMap(kind => {
    const r = state.reviews.filter(x => x.task === task.id && x.kind === kind).at(-1);
    if (!r) return [`Missing ${kind} review.`];
    if (r.verdict !== 'approve') return [`${kind} review ${r.id} rejected the work: ${r.summary}`];
    if (r.stale) return [`${kind} review ${r.id} is void: code changed while it was being reviewed.`];
    if (r.fingerprint !== now) return [`${kind} review ${r.id} covers older code.`];
    return [];
  });
}

export function docProblems(root, config) {
  return DOCS.flatMap(d => {
    const f = path.join(root, config.docsDir, `${d}.md`);
    if (!fs.existsSync(f)) return [`${d}.md is missing.`];
    const n = (fs.readFileSync(f, 'utf8').match(/TODO\(eos\)/g) || []).length;
    return n ? [`${d}.md has ${n} unfilled section(s).`] : [];
  });
}

/** Everything that prevents `task` from entering `to`. Empty means allowed. */
export function blockers(state, task, to, ctx) {
  const from = STATUSES.indexOf(task.status);
  const target = STATUSES.indexOf(to);
  if (target < 0) return [`Unknown status "${to}". Use one of: ${STATUSES.join(', ')}`];
  if (to === 'in_progress' && from > 1) return []; // reopening is always honest
  if (target !== from + 1) return [`${task.id} is "${task.status}"; the next state is "${STATUSES[from + 1] ?? 'none'}".`];
  const out = [];
  if (to === 'in_progress')
    for (const d of task.depends) {
      const dep = getById(state.tasks, d, 'task');
      if (STATUSES.indexOf(dep.status) < STATUSES.indexOf('tested')) out.push(`Depends on ${d}, which is only "${dep.status}".`);
    }
  if (to === 'implemented' && digest(ctx.files, { scope: task.scope }) === 'empty') out.push('The task scope matches no files.');
  if (['tested', 'reviewed', 'production_ready', 'deployed'].includes(to)) { const p = gateProblem(state, ctx); if (p) out.push(p); }
  if (['reviewed', 'production_ready', 'deployed'].includes(to)) out.push(...reviewProblems(state, task, ctx));
  if (to === 'production_ready') {
    out.push(...docProblems(ctx.root, ctx.config));
    for (const c of state.changes) if (c.status === 'pending' && task.reqs.includes(c.req)) out.push(`${c.id} (change to ${c.req}) awaits your decision.`);
  }
  if (to === 'deployed') {
    const ok = state.approvals.some(a => a.subject === `deploy ${task.id}` && a.fingerprint === ctx.fingerprint);
    if (!ok) out.push(`Deployment needs your approval of this exact code. Type: eos approve deploy ${task.id}`);
  }
  return out;
}

/** Whole-project release assessment, including requirement traceability. */
export function releaseProblems(state, ctx) {
  const out = [];
  const g = gateProblem(state, ctx); if (g) out.push(g);
  out.push(...docProblems(ctx.root, ctx.config));
  const active = state.requirements.filter(r => r.status === 'active');
  if (!active.length) out.push('No requirements are recorded.');
  for (const r of active) {
    const tasks = state.tasks.filter(t => t.reqs.includes(r.id));
    if (!tasks.length) { out.push(`${r.id} has no task: ${r.text}`); continue; }
    for (const t of tasks) {
      if (STATUSES.indexOf(t.status) < STATUSES.indexOf('production_ready')) out.push(`${r.id}: ${t.id} is only "${t.status}".`);
      else out.push(...reviewProblems(state, t, ctx).map(p => `${t.id}: ${p}`));
    }
  }
  for (const c of state.changes) if (c.status === 'pending') out.push(`${c.id} awaits your decision.`);
  return [...new Set(out)];
}

/** Turn a reviewer's final report into evidence. `start` is the tree as it was when the reviewer began. */
export function reviewFromReport({ text, kind, state, start, files }) {
  const m = [...String(text).matchAll(/^[ \t>*`]*EOS-VERDICT:\s*(T-\d+)\s+(approve|reject)\b[ \t:*`-]*(.*)$/gm)].at(-1);
  if (!m) return null;
  const task = state.tasks.find(t => t.id === m[1]);
  if (!task) return null;
  const opts = { scope: task.scope, ignore: kind === 'qa' ? isTestPath : undefined }; // QA is expected to add tests
  return {
    task: task.id, kind, verdict: m[2], summary: m[3].replace(/[`*]+$/, '').slice(0, 300),
    stale: !start || digest(start, opts) !== digest(files, opts),
    fingerprint: digest(files, { scope: task.scope }),
  };
}
