// How a reviewer's report becomes a verdict, through the real hook process.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reviewBaseline, reviewsFromReport } from '../plugins/eos/scripts/lib/lifecycle.mjs';
import { line, ready } from './support/project.mjs';

test('only a clear approval approves, no rejection is lost, and quoting an earlier verdict changes nothing', () => {
  const p = ready(); p.ok('task', 'add', 'Other', '--req', 'R-1');
  p.review('code-reviewer', 'approve');
  // Many cases, so the report is read directly. The tests below take the same path through the real hook.
  const state = p.state(); const files = { 'src/a.js': '1' }; const start = reviewBaseline(state, files);
  const last = text => { const { reviews, unclear } = reviewsFromReport({ text, kind: 'code', state, start, files }); return [reviews.findLast(r => r.task === 'T-1')?.verdict ?? 'approve', unclear.length ? 'block' : undefined]; };
  const yes = line('approve'); const no = line('reject'); const because = basis => line('approve', { basis });
  // Rejections of T-1 that no JSON parser can read, in layouts reviewers use.
  const fence = '`'.repeat(3); const body = '{\n"task":"T-1",\n"verdict":"reject",\n"blocking":["returns "{" for empty input"],\n"basis":"ran it"\n}';
  const lost = [`EOS-VERDICT:\n${body}`, `EOS-VERDICT: ${body}`, `## EOS-VERDICT\nHere it is:\n${body}`, `EOS-VERDICT:\n${fence}json\n${body.replace('"{"', '"')}\n${fence}`];
  // A clear rejection needs no question.
  for (const r of [no, `**${no}**`, `> ${no}`, line('reject', { task: 't-01' }), line('reject', { blocking: [] }), `${no}\r\nend`, `${no}\n${line('approve', { task: 'T-2' })}`, `Quoted: EOS-VERDICT: T-1 approve - x\n${no}`]) assert.deepEqual(last(r), ['reject', undefined], r);
  // Everything unclear is a rejection, and the reviewer is asked to correct it.
  for (const r of [line('approve', { blocking: ['fix the race'] }), because('not safe to ship'), because('this is not yet ready'), because('do not merge'), because('unsafe under load'), because('provided the injection is fixed'), because('good, but must fix the injection before release'),
    because('acceptable once rate limiting is added'), because(''), line('approved'), line('approve with changes'), line('approve|reject'), 'EOS-VERDICT: {"task":"T-1","verdict":"approve","basis":"ok"}', 'EOS-VERDICT: {"task":"T-1","verdict":"approve","blocking":"none","basis":"ok"}', 'EOS-VERDICT: {"task":"T-1","verdict":"approve",',
    `${no}\n${yes}`, `${yes}\n${no}`, 'EOS-VERDICT: T-1 approve - good', 'EOS-VERDICT: T-1 reject - x', 'Final: EOS-VERDICT: T-1 reject - x', '| EOS-VERDICT: T1 reject |', 'EOS-VERDICT: reject - injection', 'I cannot give EOS-VERDICT: T-1 approve', `${line('approve', { task: 'T-2' })}\nEOS-VERDICT: {"task":"T-1","verdict":"reject"`,
    `EOS-VERDICT: {"task":"T-1","verdict":"reject","blocking":["prints "x""],"basis":"b"}\n${yes}`, `${yes}\nEOS-VERDICT: {"task":"T-1","verdict":"reject","blocking":["prints "x""],"basis":"b"}`, `${line('approve', { task: 'T-2' })}\nEOS-VERDICT: T-1 reject - injection`, `${line('approve', { task: 'T-2' })}\nFinal: EOS-VERDICT: T-1 reject - injection`, 'EOS-VERDICT: T-2 reject - x\nEOS-VERDICT: T-1 reject - y', because('the login is unsafe'), ...lost.flatMap(bad => [bad, `${line('approve', { task: 'T-2' })}\n${bad}`, `${bad}\n${line('approve', { task: 'T-2' })}`, `> ${yes}\n\nI disagree.\n\n${bad}`]), line('reject', { task: 'T-11' }), `${line('approve', { task: 'T-2' })}\n${line('reject', { task: 'T-11' })}`]) assert.deepEqual(last(r), ['reject', 'block'], r);
  for (const r of [yes, `**${yes}**`, `\`${yes}\``, `${yes}\r\n`, because('only minor findings remain'), because('evidence is refused again after code is changed'), because('needs no further work'), because('nothing broke in 40 probes'), because('checked injection, unsafe redirects and path traversal'), `**EOS-VERDICT:**\n\`\`\`json\n${JSON.stringify({ task: 'T-1', verdict: 'approve', blocking: [], basis: 'a } in text' }, null, 2)}\n\`\`\``, because('the {braces} and "quotes" are escaped'),
    `| R-8 | EOS-VERDICT: T-1 reject - old |\n${yes}`, `EOS-VERDICT: T-1 reject - an earlier reviewer wrote this\n${yes}`, `The form is EOS-VERDICT: T-n approve|reject.\n${yes}`]) assert.deepEqual(last(r), ['approve', undefined], r);
  assert.deepEqual(last(`## EOS-VERDICT\nHere it is:\n${no.slice(13)}\n${line('approve', { task: 'T-2' })}`), ['reject', undefined], 'readable below a heading');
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
  assert.equal(stop(one, line('approve'), true), undefined); assert.deepEqual(verdicts(one), ['approve'], 'the correction replaces it');
  const two = ready(); two.hook('SubagentStart', a); stop(two, bad); assert.equal(stop(two, bad, true), undefined); assert.equal(stop(two, bad), undefined, 'never a loop'); assert.ok(!verdicts(two).includes('approve'));
  const gone = ready(); gone.hook('SubagentStart', a); assert.equal(stop(gone, 'T-1 looks fine to me.'), 'block', 'a forgotten line would waste the review'); assert.equal(gone.state().reviews.length, 0);
  const none = ready(); none.hook('SubagentStart', a); assert.equal(stop(none, 'General findings, without a task.'), undefined);
  const three = ready(); three.hook('SubagentStart', a); assert.equal(hand(three, bad), 'block'); assert.equal(stop(three, 'done'), 'block'); assert.equal(stop(three, line('approve'), true), undefined); assert.equal(verdicts(three).at(-1), 'approve');
  const four = ready(); four.hook('SubagentStart', a); assert.equal(hand(four, bad), 'block'); assert.equal(hand(four, line('approve')), undefined); assert.equal(stop(four, 'Report on T-1 delivered.'), undefined); assert.deepEqual(verdicts(four), ['approve']);
  const five = ready(); five.hook('SubagentStart', a); assert.deepEqual([hand(five, bad), hand(five, bad), hand(five, bad), stop(five, 'done'), stop(five, 'done')], ['block', undefined, undefined, 'block', undefined], 'never a loop');
  const other = ready(); const b = { agent_type: 'eos:backend-engineer', agent_id: 'B' }; other.hook('SubagentStart', b); assert.equal(other.hook('SubagentStop', { ...b, last_assistant_message: 'T-1 is built' }), null, 'builders give no verdict');
});
test('a verdict that names no task is asked about and touches no other work, unless it rejects', () => {
  const a = { agent_type: 'eos:code-reviewer', agent_id: 'A' };
  for (const [first, then] of [['EOS-VERDICT: approve - ok', line('approve', { task: 'T-2' })], ['EOS-VERDICT: {"verdict":"approve","blocking":[],"basis":"x"}', line('approve', { task: 'T-2' })], ['EOS-VERDICT: not given, no task id was supplied.', 'Findings.']]) {
    const p = ready(); p.ok('task', 'add', 'Other', '--req', 'R-1'); p.review('code-reviewer', 'approve'); p.hook('SubagentStart', a);
    assert.equal(p.hook('SubagentStop', { ...a, last_assistant_message: first })?.decision, 'block', first); assert.equal(p.hook('SubagentStop', { ...a, last_assistant_message: then, stop_hook_active: true }), null);
    assert.ok(p.state().reviews.every(r => r.verdict === 'approve'), first);
  }
  // A rejection without a known task holds everything back, until the reviewer says which task it meant.
  for (const vague of ['EOS-VERDICT: reject - injection', line('reject', { task: 'T-11' }), 'EOS-VERDICT: {"verdict":"reject","blocking":["x"]}']) {
    const p = ready(); p.ok('task', 'add', 'Other', '--req', 'R-1'); p.review('code-reviewer', 'approve'); p.hook('SubagentStart', a); const last = () => p.state().reviews.filter(r => r.task === 'T-1').at(-1).verdict;
    assert.equal(p.hook('SubagentStop', { ...a, last_assistant_message: vague })?.decision, 'block', vague); assert.equal(last(), 'reject', vague);
    p.hook('SubagentStop', { ...a, last_assistant_message: line('reject', { task: 'T-2' }), stop_hook_active: true }); assert.equal(last(), 'approve', vague);
  }
  const n = ready(); n.ok('task', 'add', 'Other', '--req', 'R-1'); n.hook('SubagentStart', a); n.hook('SubagentStop', { ...a, last_assistant_message: `${line('approve')}\nEOS-VERDICT: T-2 reject - injection` });
  n.hook('SubagentStop', { ...a, last_assistant_message: line('approve'), stop_hook_active: true }); assert.equal(n.state().reviews.filter(r => r.task === 'T-2').at(-1).verdict, 'reject', 'a rejection stated for a task is never withdrawn by silence');
  const q = ready(); q.review('code-reviewer', 'approve'); q.review('code-reviewer', '', { report: 'EOS-VERDICT: {"verdict":"reject","blocking":["x"]}' }); assert.equal(q.state().reviews.at(-1).verdict, 'reject');
});
test('a corrected rejection keeps the defects it names', () => {
  const p = ready(); p.review('code-reviewer', '', { id: 'A', report: 'EOS-VERDICT: T-1 reject - see above' });
  p.hook('SubagentStop', { agent_type: 'eos:code-reviewer', agent_id: 'A', stop_hook_active: true, last_assistant_message: line('reject', { blocking: ['SQL injection in src/a.js:1'] }) });
  assert.match(p.state().reviews.at(-1).summary, /^SQL injection in src\/a\.js:1/);
  const why = report => { const q = ready(); q.review('code-reviewer', '', { report }); return q.state().reviews.at(-1).summary; };
  assert.match(why('EOS-VERDICT: {"task":"T-1","verdict":"reject","blocking":"no login check"}'), /no login check/); assert.match(why('EOS-VERDICT: {"task":"T-1","verdict":"reject","blocking":[{"file":"a.js"}]}'), /a\.js/);
  assert.match(why(`${line('reject', { blocking: ['one'] })}\n${line('reject', { blocking: ['two'] })}`), /one.*two/);
});
