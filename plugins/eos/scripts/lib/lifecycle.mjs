// Rules for moving work between states. Each state means one specific thing was proven.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { digest, DOCS, snapshot } from './fingerprint.mjs';
import { configHash } from './gates.mjs';
import { isTestPath } from './policy.mjs';
import { getById, loadConfig, STATUSES } from './state.mjs';

export const REVIEWS_BY_RISK = { low: ['code'], standard: ['code', 'qa'], high: ['code', 'qa', 'security'] };
export const REVIEWER_KIND = { 'eos:code-reviewer': 'code', 'eos:qa-verifier': 'qa', 'eos:security-architect': 'security' };
const SENSITIVE = /\b(o?auth\w*|log ?in|sign ?in|sign ?up|sso|saml|oidc|jwt|csrf|cors|password|passkey|credential|api ?key|private key|session|cookie|token|permission|acl|rbac|role|payment|billing|invoice|checkout|refund|crypto\w*|encrypt\w*|decrypt\w*|signature|secret|upload|webhook|admin|migration|personal data|pii|gdpr|sandbox)s?\b/i;

/** Sensitive work cannot be filed as low or standard risk to avoid a security review. */
export const effectiveRisk = (risk, title, scope, requirementTexts = []) =>
  SENSITIVE.test([title, ...scope, ...requirementTexts].join(' ').replace(/[/_.-]/g, ' ')) ? 'high' : risk;

/** Requirement wording can become sensitive after a task was filed, so risk is worked out again when it matters. */
export const riskOf = (state, task) => effectiveRisk(task.risk, task.title, task.scope,
  task.reqs.map(id => getById(state.requirements, id, 'requirement').text));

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

/** Reviews certify code against specific requirements, so new wording needs a new review. */
export const requirementsHash = (state, task) => crypto.createHash('sha256').update(JSON.stringify(
  task.reqs.map(id => { const r = getById(state.requirements, id, 'requirement'); return [id, r.text, r.acceptance]; }))).digest('hex');

export function reviewProblems(state, task, ctx) {
  const now = digest(ctx.files, { scope: task.scope }); const reqs = requirementsHash(state, task);
  return REVIEWS_BY_RISK[riskOf(state, task)].flatMap(kind => {
    const r = state.reviews.filter(x => x.task === task.id && x.kind === kind).at(-1);
    if (!r) return [`Missing ${kind} review.`];
    if (r.verdict !== 'approve') return [`${kind} review ${r.id} rejected the work: ${r.summary}`];
    if (r.stale) return [`${kind} review ${r.id} is void: the code, scope, requirements or a lock changed after the review began.`];
    if (r.fingerprint !== now) return [`${kind} review ${r.id} covers older code.`];
    if (!r.requirements) return [`${kind} review ${r.id} was recorded by an earlier eos version, which did not store the requirement wording. Review again.`];
    if (r.requirements !== reqs) return [`${kind} review ${r.id} covers an older version of the requirements.`];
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

/** Everything a limit touches, including tasks that build on an affected one. */
export function tasksUnder(state, limit) {
  const hit = new Set(state.tasks.filter(t => limit.affects.some(id => id === 'all' || id === t.id || t.reqs.includes(id))));
  for (let n = -1; n !== hit.size;) { n = hit.size; for (const t of state.tasks) if (t.depends.some(d => [...hit].some(x => x.id === d))) hit.add(t); }
  return [...hit];
}

/** Open locks that hold back a task, including through anything it builds on. */
export const locksOn = (state, task) => state.limits.filter(l => l.status === 'open' && l.kind === 'locked' && tasksUnder(state, l).includes(task));

/** Everything that prevents `task` from entering `to`. Empty means allowed. */
export function blockers(state, task, to, ctx) {
  const from = STATUSES.indexOf(task.status);
  const target = STATUSES.indexOf(to);
  if (target < 0) return [`Unknown status "${to}". Use one of: ${STATUSES.join(', ')}`];
  if (to === 'in_progress' && from > 1) return []; // reopening is always honest
  if (target !== from + 1) return [`${task.id} is "${task.status}"; the next state is "${STATUSES[from + 1] ?? 'none'}".`];
  const out = [];
  // Checked at every step, because a dependency can be reopened later.
  const needed = { reviewed: 'reviewed', production_ready: 'production_ready', deployed: 'production_ready' }[to] ?? 'tested';
  for (const d of task.depends) {
    const dep = getById(state.tasks, d, 'task');
    if (STATUSES.indexOf(dep.status) < STATUSES.indexOf(needed)) out.push(`Depends on ${d}, which is only "${dep.status}" and must be "${needed}".`);
  }
  if (to === 'implemented' && digest(ctx.files, { scope: task.scope }) === 'empty') out.push('The task scope matches no files.');
  if (['tested', 'reviewed', 'production_ready', 'deployed'].includes(to)) { const p = gateProblem(state, ctx); if (p) out.push(p); }
  if (['reviewed', 'production_ready', 'deployed'].includes(to)) out.push(...reviewProblems(state, task, ctx));
  if (to === 'production_ready') {
    out.push(...docProblems(ctx.root, ctx.config));
    for (const c of state.changes) if (c.status === 'pending' && task.reqs.includes(c.req)) out.push(`${c.id} (change to ${c.req}) awaits your decision.`);
  }
  // Work may continue under a lock, but it must not be presented as finished.
  if (['production_ready', 'deployed'].includes(to)) for (const l of locksOn(state, task)) out.push(`Locked by ${l.id}: ${l.text} Needs: ${l.until}`);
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
  for (const l of state.limits) if (l.status === 'open' && l.kind === 'locked') out.push(`${l.id} is locked: ${l.text} Needs: ${l.until}`);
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

/** What a reviewer is about to look at. Compared again when the review ends. */
export const reviewBaseline = (state, files) => ({
  at: new Date().toISOString(), files, tasks: Object.fromEntries(state.tasks.map(t => [t.id, { scope: t.scope, requirements: requirementsHash(state, t) }])),
});

const CONDITION = /^\W*(?:once|if|provided|providing|assuming|but|pending|subject\s+to|with\s+changes|conditional\w*|as\s+long\s+as|unless|except|until|needs?(?!\s+no\b)|requires?(?!\s+no\b)|must)\b|\bonly\s+(?:if|once|after|when)\b|\b(?:if|after|when|until|once)\s+(?:the|this|that|it|they|these|those|all|both)\b.*\b(?:fixed|resolved|addressed|corrected)\b|\bmust\s+(?:be\s+)?fix|\b(?:has|have|needs?)\s+to\s+be\s+fixed\b|\bmust\b.*\bbefore\b|\bfix\b.*\bbefore\b|\b(?:acceptable|fine|good|ok|okay|safe|sound)\s+(?:once|provided|if|when|after|assuming)\b/i;

/** Turn a reviewer's final report into evidence, one entry per task it names. Anything but a plain "approve" is a rejection. */
export function reviewsFromReport({ text, kind, state, start, files }) {
  const last = new Map();
  for (const line of String(text).split(/\r\n|\r|\n/)) {
    const body = /EOS-VERDICT(.*)$/i.exec(line)?.[1];
    if (body === undefined) continue;
    const [, head, summary = ''] = /^(.*?)(?:\s[-–—]+\s(.*))?$/.exec(body.replace(/[*_`|]+/g, ' ').trimEnd());
    let ids = (head.match(/\bT-?\d+\b/gi) ?? body.match(/\bT-?\d+\b/gi) ?? []).map(x => `T-${Number(x.replace(/^T-?/i, ''))}`);
    // A rejection that names no task holds back everything waiting for review.
    if (!/\bT-?\d/i.test(head) && /^[\s>*_`#-]*EOS-VERDICT\W+reject/i.test(line)) ids = state.tasks.filter(t => ['implemented', 'tested', 'reviewed', 'production_ready'].includes(t.status)).map(t => t.id);
    // Conditions, lists and unusual wording all fall through to reject: nothing unclear may count as approval.
    const plain = /^[\s>*_`#-]*EOS-VERDICT/i.test(line) && /^\W*T-\d+[\s:]+approve[\s.!]*$/i.test(head) && !CONDITION.test(summary);
    const verdict = plain ? 'approve' : 'reject';
    // Within one report a rejection stands, whatever is said about a later approval.
    for (const id of ids) if (verdict === 'reject' || last.get(id)?.verdict !== 'reject') last.set(id, { verdict, summary: (summary || head).trim() });
  }
  return [...last].flatMap(([id, { verdict, summary }]) => {
    const task = state.tasks.find(t => t.id === id);
    if (!task) return [];
    const seen = start?.tasks?.[id];
    const requirements = requirementsHash(state, task);
    const opts = { scope: task.scope, ignore: kind === 'qa' ? isTestPath : undefined }; // QA is expected to add tests
    return [{
      task: id, kind, verdict, summary: summary.slice(0, 300),
      stale: !seen || state.limits.some(l => l.kind === 'locked' && l.closedAt > start.at && tasksUnder(state, l).includes(task)) || seen.requirements !== requirements || JSON.stringify(seen.scope) !== JSON.stringify(task.scope) || digest(start.files, opts) !== digest(files, opts),
      fingerprint: digest(files, { scope: task.scope }), requirements,
    }];
  });
}
