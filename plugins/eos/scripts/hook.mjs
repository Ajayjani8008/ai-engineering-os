#!/usr/bin/env node
// Single entry point for every plugin hook. Decisions live in lib/; this file only adapts input and output.
import fs from 'node:fs';
import path from 'node:path';
import { snapshot } from './lib/fingerprint.mjs';
import { blockers, context, gateProblem, REVIEWER_KIND, reviewBaseline, reviewsFromReport, tasksUnder } from './lib/lifecycle.mjs';
import { checkCommand, checkWrite } from './lib/policy.mjs';
import { findRoot, loadConfig, loadState, mutate, nextId, runtimeFile, STATUSES } from './lib/state.mjs';
import { PRINCIPLES, render, summary } from './lib/render.mjs';

const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const event = input.hook_event_name;
const root = findRoot(input.cwd || process.env.CLAUDE_PROJECT_DIR);
const emit = o => process.stdout.write(JSON.stringify(o));
const addContext = text => emit({ hookSpecificOutput: { hookEventName: event, additionalContext: text } });
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

function preToolUse() {
  const t = input.tool_input || {};
  let d;
  // A scheduled or relayed prompt looks exactly like one the user typed.
  if (/^(?:Cron|Schedule|Remote|SendMessage)/.test(input.tool_name || '')) {
    let forged = false;
    JSON.stringify(t, (_, v) => { if (typeof v === 'string' && /^\s*eos\s+(?:approve|reject|unlock)\s/i.test(v)) forged = true; return v; });
    if (forged) emit({ hookSpecificOutput: { hookEventName: event, permissionDecision: 'ask', permissionDecisionReason: '[eos] This would send an approval in your name.' } });
    return;
  }
  const cwd = input.cwd || process.cwd();
  if (typeof t.command === 'string') d = checkCommand(t.command, { cwd, base: root || process.env.CLAUDE_PROJECT_DIR || cwd });
  else {
    const base = root || cwd;
    const abs = t.file_path || t.notebook_path || '';
    const rel = path.relative(base, abs).replace(/\\/g, '/');
    d = checkWrite(rel, t.content ?? t.new_string ?? t.new_source, input.agent_type);
  }
  if (d) emit({ hookSpecificOutput: { hookEventName: event, permissionDecision: d.decision, permissionDecisionReason: `[eos] ${d.reason}` } });
}

function sessionStart() {
  if (!root) return addContext(PRINCIPLES);
  const dir = path.join(root, '.eos', 'runtime');
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) {
    const full = path.join(dir, f);
    if (Date.now() - fs.statSync(full).mtimeMs > 7 * 864e5) fs.rmSync(full, { force: true });
  }
  const file = runtimeFile(root, 'session', input.session_id);
  // Keep the first baseline: this event also fires after compaction, when work is already under way.
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify({ fingerprint: context(root).fingerprint }));
  addContext(`${PRINCIPLES}\n\n${summary(loadState(root), loadConfig(root))}`);
}

function userPrompt() {
  // The hook also fires for subagent reports and scheduled prompts, so only a message that is
  // nothing but the approval counts. Text that merely contains the phrase is ignored.
  const unlock = /^\s*eos\s+unlock\s+(L-\d+)\s*$/i.exec(input.prompt || '');
  if (unlock && !input.agent_id) {
    const said = mutate(root, s => {
    const l = s.limits.find(x => x.id === unlock[1].toUpperCase());
    if (l?.status !== 'open') return `${unlock[1]} is not an open limit; nothing was recorded.`;
    l.status = 'lifted'; l.closed = 'unlocked by the user'; l.closedAt = new Date().toISOString();
    // Work done under the lock used stand-ins, so it has to be finished and proven again.
    const under = tasksUnder(s, l); const again = under.filter(t => STATUSES.indexOf(t.status) > 1);
    for (const r of s.reviews) if (under.some(t => t.id === r.task)) r.stale = true;
    s.approvals = s.approvals.filter(a => !under.some(t => a.subject === `deploy ${t.id}`));
    for (const t of again) {
      t.status = 'in_progress'; t.history.push({ at: l.closedAt, to: 'in_progress', note: `Reopened: ${l.id} was unlocked` });
    }
    return `The user unlocked ${l.id}: ${l.text} The part it held back is not proven yet and still needs building or testing.${again.length ? ` Reopened: ${again.map(t => t.id).join(', ')}.` : ''}`;
    });
    render(root); return addContext(said);
  }
  const m = /^\s*eos\s+(approve|reject)\s+(CHG-\d+|deploy\s+T-\d+)\s*$/i.exec(input.prompt || '');
  if (!m || input.agent_id) return;
  const yes = m[1].toLowerCase() === 'approve';
  const [first, taskId] = m[2].split(/\s+/);
  const note = mutate(root, s => {
    if (taskId) {
      const id = taskId.toUpperCase();
      const task = s.tasks.find(t => t.id === id);
      if (!task) return `Unknown task ${id}; nothing was recorded.`;
      if (!yes) { s.approvals = s.approvals.filter(a => a.subject !== `deploy ${id}`); return `Deployment of ${id} was refused by the user.`; }
      const ctx = context(root);
      const open = task.status !== 'production_ready' ? [`${id} is only "${task.status}".`]
        : blockers(s, task, 'deployed', ctx).filter(b => !b.startsWith('Deployment needs'));
      if (open.length) return `The approval was not recorded because ${id} is not ready: ${open.join(' ')}`;
      s.approvals.push({ subject: `deploy ${id}`, at: new Date().toISOString(), session: input.session_id, fingerprint: ctx.fingerprint });
      return `The user approved deployment of ${id} for the current code only.`;
    }
    const c = s.changes.find(x => x.id === first.toUpperCase());
    if (!c || c.status !== 'pending') return `${first} is not a pending change; nothing was recorded.`;
    c.status = yes ? 'approved' : 'rejected'; c.decidedAt = new Date().toISOString();
    if (yes) {
      const r = s.requirements.find(x => x.id === c.req);
      r.history.push({ at: c.decidedAt, change: c.id, was: { text: r.text, acceptance: r.acceptance, status: r.status } });
      if (c.action === 'retire') r.status = 'retired'; else { r.text = c.text || r.text; r.acceptance = c.accept || r.acceptance; }
      // Work proven against the old wording has to be proven again.
      const touched = s.tasks.filter(t => t.reqs.includes(r.id));
      s.approvals = s.approvals.filter(a => !touched.some(t => a.subject === `deploy ${t.id}`));
      if (c.action === 'modify') for (const t of touched) if (STATUSES.indexOf(t.status) > 1) {
        t.status = 'in_progress'; t.history.push({ at: c.decidedAt, to: 'in_progress', note: `Reopened by ${c.id}` });
      }
    }
    return `The user ${yes ? 'approved' : 'rejected'} ${c.id}.`;
  });
  render(root); // agents read these documents, so they must match the decision
  addContext(note);
}

function subagentStart() {
  const config = loadConfig(root);
  if (REVIEWER_KIND[input.agent_type])
    fs.writeFileSync(runtimeFile(root, 'agent', input.agent_id), JSON.stringify(reviewBaseline(loadState(root), snapshot(root, config.docsDir))));
  addContext(summary(loadState(root), config));
}

function recordReview(text) {
  const kind = REVIEWER_KIND[input.agent_type];
  if (!kind || !text) return;
  const file = runtimeFile(root, 'agent', input.agent_id);
  const files = snapshot(root, loadConfig(root).docsDir); const start = readJson(file);
  mutate(root, s => {
    for (const r of reviewsFromReport({ text, kind, state: s, start, files })) {
      const prev = s.reviews.filter(x => x.task === r.task && x.kind === kind && x.agentId === input.agent_id).at(-1);
      // A report can arrive through SubagentHandback and again at SubagentStop. Only an exact repeat is dropped.
      if (prev && !(start?.at > prev.at) && ['verdict', 'fingerprint', 'requirements', 'stale'].every(k => prev[k] === r[k])) continue;
      s.reviews.push({ id: nextId(s.reviews, 'R'), ...r, agentType: input.agent_type, agentId: input.agent_id, at: new Date().toISOString() });
    }
  });
  render(root);
}

function stop() {
  if (input.background_tasks?.some(t => t.type === 'subagent' || t.type === 'workflow')) return; // work is still in flight
  const state = loadState(root);
  const ctx = context(root);
  const baseline = readJson(runtimeFile(root, 'session', input.session_id));
  if (baseline?.fingerprint === ctx.fingerprint) return; // no baseline: the project was initialised during this session
  const problem = gateProblem(state, ctx);
  if (!problem) return;
  // Ask once, then let the turn end with a visible warning rather than loop.
  if (input.stop_hook_active) return emit({ systemMessage: `eos: this session changed code that is not verified. ${problem}` });
  emit({ decision: 'block', reason: `Code changed in this session without a passing gate run. ${problem} Run the gates with the eos CLI and fix what fails. If verification is not possible now, tell the user plainly that the change is unverified and why.` });
}

const handlers = {
  // These two apply to every project, initialised or not.
  PreToolUse: preToolUse,
  SessionStart: sessionStart,
  ...(root && {
    UserPromptSubmit: userPrompt, SubagentStart: subagentStart, Stop: stop,
    SubagentStop: () => recordReview(input.last_assistant_message),
    PostToolUse: () => recordReview(input.tool_input?.message),
  }),
};
handlers[event]?.();
