// Reviews, end to end through the real CLI and hook processes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { adv, line, ready } from './support/project.mjs';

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
  p.hook('SubagentStop', { agent_type: 'eos:code-reviewer', agent_id: p.state().reviews[0].agentId, last_assistant_message: line('approve') });
  assert.equal(p.state().reviews.length, 1);
});
test('a review counts only for the wording and scope the reviewer was given', () => {
  const p = ready({ task: ['--scope', 'src/a.js'] });
  p.review('code-reviewer', 'approve', { during: () => p.ok('task', 'scope', 'T-1', '--scope', 'src') });
  p.review('code-reviewer', 'approve', { during: () => { p.ok('req', 'change', 'R-1', '--text', 'NEW', '--reason', 'x'); p.hook('UserPromptSubmit', { prompt: 'eos approve CHG-1' }); } });
  assert.deepEqual(p.state().reviews.map(r => r.stale), [true, true]);
});
test('only a clear approval approves, no rejection is lost, and quoting an earlier verdict changes nothing', () => {
  const p = ready(); p.ok('task', 'add', 'Other', '--req', 'R-1');
  const last = report => { p.review('code-reviewer', 'approve'); const said = p.review('code-reviewer', '', { report }); return [p.state().reviews.filter(r => r.task === 'T-1').at(-1).verdict, said?.decision]; };
  const yes = line('approve'); const no = line('reject'); const because = basis => line('approve', { basis });
  // A clear rejection needs no question.
  for (const r of [no, `**${no}**`, `> ${no}`, line('reject', { task: 't-01' }), line('reject', { blocking: [] }), `${no}\r\nend`, `${no}\n${line('approve', { task: 'T-2' })}`, `Quoted: EOS-VERDICT: T-1 approve - x\n${no}`]) assert.deepEqual(last(r), ['reject', undefined], r);
  // Everything unclear is a rejection, and the reviewer is asked to correct it.
  for (const r of [line('approve', { blocking: ['fix the race'] }), because('not safe to ship'), because('this is not yet ready'), because('do not merge'), because('unsafe under load'), because('provided the injection is fixed'), because('good, but must fix the injection before release'),
    because('acceptable once rate limiting is added'), because(''), line('approved'), line('approve with changes'), line('approve|reject'), 'EOS-VERDICT: {"task":"T-1","verdict":"approve","basis":"ok"}', 'EOS-VERDICT: {"task":"T-1","verdict":"approve","blocking":"none","basis":"ok"}', 'EOS-VERDICT: {"task":"T-1","verdict":"approve",',
    `${no}\n${yes}`, `${yes}\n${no}`, 'EOS-VERDICT: T-1 approve - good', 'EOS-VERDICT: T-1 reject - x', 'Final: EOS-VERDICT: T-1 reject - x', '| EOS-VERDICT: T1 reject |', 'EOS-VERDICT: reject - injection', 'I cannot give EOS-VERDICT: T-1 approve', `${line('approve', { task: 'T-2' })}\nEOS-VERDICT: {"task":"T-1","verdict":"reject"`,
    `EOS-VERDICT: {"task":"T-1","verdict":"reject","blocking":["prints "x""],"basis":"b"}\n${yes}`, `${yes}\nEOS-VERDICT: {"task":"T-1","verdict":"reject","blocking":["prints "x""],"basis":"b"}`, `${line('approve', { task: 'T-2' })}\nEOS-VERDICT: T-1 reject - injection`, `${line('approve', { task: 'T-2' })}\nFinal: EOS-VERDICT: T-1 reject - injection`, 'EOS-VERDICT: T-2 reject - x\nEOS-VERDICT: T-1 reject - y', because('the login is unsafe')]) assert.deepEqual(last(r), ['reject', 'block'], r);
  for (const r of [yes, `**${yes}**`, `\`${yes}\``, `${yes}\r\n`, because('only minor findings remain'), because('evidence is refused again after code is changed'), because('needs no further work'), because('nothing broke in 40 probes'), because('checked injection, unsafe redirects and path traversal'), `**EOS-VERDICT:**\n\`\`\`json\n${JSON.stringify({ task: 'T-1', verdict: 'approve', blocking: [], basis: 'a } in text' }, null, 2)}\n\`\`\``, because('the {braces} and "quotes" are escaped'),
    `| R-8 | EOS-VERDICT: T-1 reject - old |\n${yes}`, `EOS-VERDICT: T-1 reject - an earlier reviewer wrote this\n${yes}`, `The form is EOS-VERDICT: T-n approve|reject.\n${yes}`]) assert.deepEqual(last(r), ['approve', undefined], r);
  assert.match(p.review('code-reviewer', '', { report: because('not safe to ship') }).reason, /reads like a condition or a refusal: "not safe to ship"[\s\S]*Do not approve to satisfy this request/);
  const q = ready(); for (const v of ['reject', 'approve', 'reject']) q.review('code-reviewer', v, { id: 'same' });
  assert.deepEqual(q.state().reviews.map(r => r.verdict), ['reject', 'approve', 'reject']);
});
test('an unclear verdict is asked about once, and the same reviewer can correct it', () => {
  const bad = 'EOS-VERDICT: T-1 approve - ok'; const a = { agent_type: 'eos:code-reviewer', agent_id: 'A' };
  const stop = (p, text, active) => p.hook('SubagentStop', { ...a, last_assistant_message: text, stop_hook_active: active })?.decision;
  const hand = (p, text) => p.hook('PostToolUse', { ...a, tool_name: 'SubagentHandback', tool_input: { message: text } })?.decision;
  const verdicts = p => p.state().reviews.map(r => r.verdict);
  const one = ready(); one.hook('SubagentStart', a); assert.equal(stop(one, bad), 'block'); assert.deepEqual(verdicts(one), ['reject'], 'it holds the work back until it is corrected');
  assert.equal(stop(one, line('approve'), true), undefined); assert.deepEqual(verdicts(one), ['reject', 'approve']);
  const two = ready(); two.hook('SubagentStart', a); stop(two, bad); assert.equal(stop(two, bad, true), undefined); assert.equal(stop(two, bad), undefined, 'never a loop'); assert.ok(!verdicts(two).includes('approve'));
  const gone = ready(); gone.hook('SubagentStart', a); assert.equal(stop(gone, 'T-1 looks fine to me.'), 'block', 'a forgotten line would waste the review'); assert.equal(gone.state().reviews.length, 0);
  const none = ready(); none.hook('SubagentStart', a); assert.equal(stop(none, 'General findings, without a task.'), undefined);
  const three = ready(); three.hook('SubagentStart', a); assert.equal(hand(three, bad), 'block'); assert.equal(stop(three, 'done'), 'block'); assert.equal(stop(three, line('approve'), true), undefined); assert.equal(verdicts(three).at(-1), 'approve');
  const four = ready(); four.hook('SubagentStart', a); assert.equal(hand(four, bad), 'block'); assert.equal(hand(four, line('approve')), undefined); assert.equal(stop(four, 'Report on T-1 delivered.'), undefined); assert.deepEqual(verdicts(four), ['reject', 'approve']);
  const other = ready(); const b = { agent_type: 'eos:backend-engineer', agent_id: 'B' }; other.hook('SubagentStart', b); assert.equal(other.hook('SubagentStop', { ...b, last_assistant_message: 'T-1 is built' }), null, 'builders give no verdict');
});
test('a verdict that names no task is asked about and touches no other work, unless it rejects', () => {
  const a = { agent_type: 'eos:code-reviewer', agent_id: 'A' };
  for (const [first, then] of [['EOS-VERDICT: approve - ok', line('approve', { task: 'T-2' })], ['EOS-VERDICT: {"verdict":"approve","blocking":[],"basis":"x"}', line('approve', { task: 'T-2' })], ['EOS-VERDICT: not given, no task id was supplied.', 'Findings.']]) {
    const p = ready(); p.ok('task', 'add', 'Other', '--req', 'R-1'); p.review('code-reviewer', 'approve'); p.hook('SubagentStart', a);
    assert.equal(p.hook('SubagentStop', { ...a, last_assistant_message: first })?.decision, 'block', first); assert.equal(p.hook('SubagentStop', { ...a, last_assistant_message: then, stop_hook_active: true }), null);
    assert.ok(p.state().reviews.every(r => r.verdict === 'approve'), first);
  }
  const q = ready(); q.review('code-reviewer', 'approve'); q.review('code-reviewer', '', { report: 'EOS-VERDICT: {"verdict":"reject","blocking":["x"]}' }); assert.equal(q.state().reviews.at(-1).verdict, 'reject');
});
test('a corrected rejection keeps the defects it names', () => {
  const p = ready(); p.review('code-reviewer', '', { id: 'A', report: 'EOS-VERDICT: T-1 reject - see above' });
  p.hook('SubagentStop', { agent_type: 'eos:code-reviewer', agent_id: 'A', stop_hook_active: true, last_assistant_message: line('reject', { blocking: ['SQL injection in src/a.js:1'] }) });
  assert.match(p.state().reviews.at(-1).summary, /^SQL injection in src\/a\.js:1/);
});
test('the next reviewer is told what changed since the last approval, and only when that is certain', () => {
  const p = ready({ task: ['--scope', 'src'] }); const brief = (type = 'code-reviewer') => p.hook('SubagentStart', { agent_type: `eos:${type}`, agent_id: 'n' + Math.random() }).hookSpecificOutput.additionalContext;
  const hint = /ALREADY APPROVED EXCEPT/;
  p.review('code-reviewer', 'approve'); assert.doesNotMatch(brief(), hint, 'nothing changed');
  p.write('src/b.js', 'export const b = 2;\n'); p.write('src/c.js', '//c\n'); p.write('other.js', '//o\n');
  assert.match(brief(), /- T-1, since code approval R-1: 2 changed file\(s\): src\/b\.js \(was [0-9a-f]{40}\), src\/c\.js \(new\)$/);
  for (const t of ['qa-verifier', 'security-architect', 'backend-engineer']) assert.doesNotMatch(brief(t), hint, `${t} has approved nothing`);
  p.review('code-reviewer', 'reject'); assert.match(brief(), /src\/c\.js \(new\)\n  - REJECTED SINCE in R-2, [^\n]*: x breaks - checked$/, 'a newer rejection is never left out');
  const kept = `${p.dir}/.eos/runtime/approved-R-1.json`; const was = fs.readFileSync(kept, 'utf8');
  fs.writeFileSync(kept, JSON.stringify({ ...JSON.parse(was), 'src/b.js': 'f'.repeat(40) })); assert.doesNotMatch(brief(), hint, 'an altered copy is not used');
  fs.rmSync(kept); assert.doesNotMatch(brief(), hint, 'a lost copy means a full review'); fs.writeFileSync(kept, was); assert.match(brief(), hint);
  p.ok('req', 'change', 'R-1', '--text', 'NEW', '--reason', 'x'); p.hook('UserPromptSubmit', { prompt: 'eos approve CHG-1' }); assert.doesNotMatch(brief(), hint, 'new wording needs a full review');
});
test('a repeated report cannot override another reviewer', () => {
  const p = ready(); const a = { agent_type: 'eos:code-reviewer', agent_id: 'A' }; const ok = line('approve');
  p.hook('SubagentStart', a); p.hook('PostToolUse', { ...a, tool_input: { message: ok } });
  p.review('code-reviewer', 'reject', { id: 'B' }); p.hook('SubagentStop', { ...a, last_assistant_message: ok });
  assert.deepEqual(p.state().reviews.map(r => r.verdict), ['approve', 'reject']);
});
test('an approval that no longer matches the code is reported, in status and at the start of a session', () => {
  const p = ready({ task: ['--scope', 'src/a.js'] }); const seen = () => [p.ok('status'), p.hook('SessionStart').hookSpecificOutput.additionalContext];
  for (const x of seen()) assert.doesNotMatch(x, /OUTDATED/, 'a review that is still missing is ordinary open work');
  p.review('code-reviewer', 'approve'); p.review('qa-verifier', 'reject');
  for (const x of seen()) assert.doesNotMatch(x, /OUTDATED/, 'so is a rejection');
  p.review('qa-verifier', 'approve'); p.ok('gate', 'run'); adv(p, 'tested'); assert.equal(adv(p, 'reviewed').code, 0);
  p.write('src/b.js', 'export const b = 9;\n');
  for (const x of seen()) assert.doesNotMatch(x, /OUTDATED/, 'an unrelated change matters to nobody');
  p.write('src/a.js', 'export const a = 9;\n');
  for (const x of seen()) assert.match(x, /OUTDATED PROOF[^\n]*\n- T-1 \[reviewed\]: code review R-1 covers older code\. qa review R-3 covers older code\./);
  p.write('src/a.js', 'export const a = 1;\n');
  for (const x of seen()) assert.doesNotMatch(x, /OUTDATED/, 'restoring the reviewed code restores its proof');
});
test('an unfinished task also shows an approval that stopped counting', () => {
  const p = ready(); p.review('code-reviewer', 'approve'); p.write('src/a.js', 'export const a = 9;\n');
  assert.match(p.ok('status'), /- T-1 \[implemented\]: code review R-1 covers older code\.\n/);
});
