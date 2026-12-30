// Rules for moving work between states. Each state means one specific thing was proven.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { digest, DOCS, inScope, snapshot } from './fingerprint.mjs';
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

/** Tasks whose recorded approvals no longer prove the current code. Their status alone would still look finished. */
export function outdated(state, ctx) {
  return state.tasks.flatMap(t => {
    const finished = STATUSES.indexOf(t.status) >= STATUSES.indexOf('reviewed');
    // Before "reviewed", missing and rejected reviews are ordinary open work. Only an approval that stopped counting is news.
    const problems = reviewProblems(state, t, ctx).filter(p => finished || !/^Missing| rejected the work: /.test(p));
    return problems.length ? [`${t.id} [${t.status}]: ${problems.join(' ')}`] : [];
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
const REFUSAL = /\b(?:not|isn['’]?t|never|hardly)\s+(?:\w+\s+)?(?:safe|ready|correct|acceptable|complete|done|working|verified|approved?)\b|\b(?:do|should|must|can)\s*(?:not|n['’]t)\s+(?:be\s+)?(?:ship|merge|release|deploy|use|approve)\w*|^\W*unsafe\b|\b(?:is|are|still|remains?|be)\s+unsafe\b/i;
const VERDICT_FORM = 'EOS-VERDICT: {"task":"T-1","verdict":"approve or reject","blocking":["each defect that must be fixed first"],"basis":"one sentence"}';
const taskId = x => (/^T-?\d+$/i.test(x) ? `T-${Number(x.replace(/^T-?/i, ''))}` : null);

/** Reviewers may spread the JSON over several lines or put it below a heading. Bring each verdict onto one line. */
function onOneLine(text) {
  let out = ''; let rest = text;
  for (let m; (m = /EOS-VERDICT[^\w{]*(?:json\s*)?\{/i.exec(rest));) {
    const from = m.index + m[0].length - 1; let depth = 0; let quoted = false; let end = -1;
    for (let i = from; i < rest.length && end < 0; i++) {
      const c = rest[i];
      if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false; } else if (c === '"') quoted = true; else if (c === '{') depth++; else if (c === '}' && --depth === 0) end = i + 1;
    }
    // Never closed: leave it as written, and it is treated as unclear.
    if (end < 0) { out += rest.slice(0, from + 1); rest = rest.slice(from + 1); continue; }
    out += `${rest.slice(0, m.index)}EOS-VERDICT: ${rest.slice(from, end).replace(/\s*[\r\n]\s*/g, ' ')}`; rest = rest.slice(end);
  }
  return out + rest;
}

/** One verdict line. `problem` says why it cannot count as written; null means that this is not a verdict line at all. */
function readVerdict(line) {
  const m = /^[\s>*_`#-]*EOS-VERDICT\W*?(\{.*\})[\s*_`]*$/i.exec(line);
  if (!m) return null;
  let v; try { v = JSON.parse(m[1]); } catch { return null; }
  const id = taskId(String(v.task ?? ''));
  if (!id) return null;
  const blocking = Array.isArray(v.blocking) ? v.blocking.map(String).filter(x => x.trim()) : null;
  const basis = String(v.basis ?? '').trim();
  if (v.verdict === 'reject') return { id, verdict: 'reject', summary: [blocking?.join('; '), basis].filter(Boolean).join(' - ') };
  const problem = v.verdict !== 'approve' ? `"verdict" for ${id} must be "approve" or "reject"`
    : !blocking ? `"blocking" for ${id} must be a list; it is empty when nothing blocks`
      : blocking.length ? `${id} is approved, yet "blocking" lists: ${blocking.join('; ')}`
        : !basis ? `"basis" for ${id} is empty`
          : CONDITION.test(basis) || REFUSAL.test(basis) ? `the basis for approving ${id} reads like a condition or a refusal: "${basis}"` : null;
  return { id, verdict: problem ? 'reject' : 'approve', summary: problem ? `Unclear verdict: ${problem}` : basis, problem };
}

/**
 * Turn a reviewer's final report into evidence, one entry per task it names. Anything unclear is recorded as a rejection, and
 * `unclear` explains it, so the same reviewer can correct the line without a new review.
 */
export function reviewsFromReport({ text, kind, state, start, files }) {
  const last = new Map(); const unclear = [];
  const lines = onOneLine(String(text)).split(/\r\n|\r|\n/).filter(line => /EOS-VERDICT/i.test(line));
  const said = lines.map(readVerdict);
  for (const v of said.filter(Boolean)) {
    const was = last.get(v.id);
    if (was && was.verdict !== v.verdict) unclear.push(`the report both approves and rejects ${v.id}`);
    else if (v.problem) unclear.push(v.problem);
    if (was?.verdict !== 'reject') last.set(v.id, v); // within one report a rejection stands
  }
  // Lines in another form, judged for each task they name.
  const proper = new Set(last.keys());
  lines.forEach((line, i) => {
    if (said[i]) return;
    const stated = /^[\s>*_`#-]*EOS-VERDICT/i.test(line); const rejects = /\breject/i.test(line);
    const broken = stated && /\{/.test(line); // meant as a verdict, but not readable
    // Reports quote earlier verdicts. A quote says nothing new about a task that has a proper verdict here.
    if (!stated && proper.size && !rejects) return;
    let ids = [...new Set((line.match(/\bT-?\d+\b/gi) ?? []).map(taskId))];
    if (ids.length) { ids = ids.filter(id => broken || !proper.has(id)); if (!ids.length) return; }
    // A rejection that names no task holds back everything waiting for review. Anything else without a task is only asked about.
    else if (stated && /^\W*EOS-VERDICT\W+reject|"verdict"\s*:\s*"reject/i.test(line)) ids = state.tasks.filter(t => !proper.has(t.id) && ['implemented', 'tested', 'reviewed', 'production_ready'].includes(t.status)).map(t => t.id);
    else if (!stated || (proper.size && !broken)) return;
    unclear.push('the verdict is not in the required form');
    for (const id of ids) if (last.get(id)?.verdict !== 'reject') last.set(id, { verdict: 'reject', summary: `Unclear verdict: ${line.trim()}` });
  });
  // A forgotten line would waste the whole review.
  if (!lines.length && /\bT-\d+\b/.test(text)) unclear.push('the verdict line is missing');
  const reviews = [...last].flatMap(([id, { verdict, summary }]) => {
    const task = state.tasks.find(t => t.id === id);
    if (!task) return [];
    const seen = start?.tasks?.[id];
    const requirements = requirementsHash(state, task);
    const opts = { scope: task.scope, ignore: kind === 'qa' ? isTestPath : undefined }; // QA is expected to add tests
    return [{
      task: id, kind, verdict, summary: summary.slice(0, 1500),
      stale: !seen || state.limits.some(l => l.kind === 'locked' && l.closedAt > start.at && tasksUnder(state, l).includes(task)) || seen.requirements !== requirements || JSON.stringify(seen.scope) !== JSON.stringify(task.scope) || digest(start.files, opts) !== digest(files, opts),
      fingerprint: digest(files, { scope: task.scope }), requirements,
    }];
  });
  return { reviews, unclear: [...new Set(unclear)] };
}

export const askAgain = unclear => `Your verdict cannot be counted: ${unclear.join('; ')}. Repeat your complete final report, because only your last message is passed on, and end it with exactly one line per reviewed task in this form:\n\n${VERDICT_FORM}\n\nKeep "blocking" empty to approve. Do not approve to satisfy this request: if anything must change first, reject and list it. If you were not asked to review a task by id, repeat the report without the line.`;

/** What changed since the last approval of this kind, for tasks that need a new one. `kept(id)` returns the files as they were then. */
export function changedSinceApproval(state, kind, files, kept) {
  return state.tasks.flatMap(task => {
    const r = state.reviews.filter(x => x.task === task.id && x.kind === kind && x.verdict === 'approve' && !x.stale).at(-1);
    if (!r || r.requirements !== requirementsHash(state, task) || r.fingerprint === digest(files, { scope: task.scope })) return [];
    const before = kept(r.id);
    // The copy is only scratch. It counts when it is exactly what the review covered.
    if (!before || digest(before) !== r.fingerprint) return [];
    const names = Object.keys({ ...before, ...files }).filter(p => before[p] !== files[p] && (p in before || inScope(p, task.scope))).sort();
    return [`- ${task.id}, since ${kind} approval ${r.id}: ${names.length} changed file(s): ${names.slice(0, 30).map(p => (!(p in before) ? `${p} (new)` : !(p in files) ? `${p} (deleted)` : `${p} (was ${before[p]})`)).join(', ')}${names.length > 30 ? ', and more' : ''}`,
      ...state.reviews.slice(state.reviews.indexOf(r) + 1).filter(x => x.task === task.id && x.kind === kind && x.verdict === 'reject')
        .map(x => `  - REJECTED SINCE in ${x.id}, wherever the defect is, so confirm for yourself that it is fixed: ${x.summary.replace(/\s+/g, ' ')}`)];
  });
}
