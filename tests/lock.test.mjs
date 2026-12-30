// The ledger lock: no update may disappear, whatever happened to the process that held it before.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { test } from 'node:test';
import { project, S } from './support/project.mjs';

const lib = new URL(`file://${S}lib/state.mjs`).href; const { emptyState, loadState, mutate, saveState } = await import(lib);
const ledger = () => { const { dir } = project({ git: false }); fs.mkdirSync(`${dir}/.eos`); saveState(dir, emptyState('x')); return dir; };
const abandon = lock => { fs.mkdirSync(lock); fs.utimesSync(lock, 1, 1); };

test('processes that meet an abandoned lock together lose nothing', async () => {
  // Waits in a busy loop, so that all of them see the same old lock.
  const add = `const { mutate } = await import(process.argv[1]); const [dir, at, n] = process.argv.slice(2); while (Date.now() < +at); mutate(dir, s => { s.requirements.push({ id: 'R-' + n }); });`;
  for (let round = 0; round < 12; round++) {
    const dir = ledger(); abandon(`${dir}/.eos/state.lock`); const at = Date.now() + 300;
    const codes = await Promise.all([...Array(8).keys()].map(n => new Promise(done => spawn('node', ['--input-type=module', '-e', add, lib, dir, at, n], { stdio: 'inherit' }).on('close', done))));
    assert.deepEqual(codes, Array(8).fill(0)); assert.equal(loadState(dir).requirements.length, 8, `round ${round}`);
    assert.deepEqual(fs.readdirSync(`${dir}/.eos`), ['state.json']);
  }
});
test('a process that was suspended and lost its lock overwrites nothing and leaves the new lock alone', () => {
  const dir = ledger(); const lock = `${dir}/.eos/state.lock`;
  assert.throws(() => mutate(dir, s => {
    s.project = 'late'; fs.rmSync(lock, { recursive: true }); const until = Date.now() + 5; while (Date.now() < until); fs.mkdirSync(lock);
    saveState(dir, { ...emptyState('x'), project: 'newer' });
  }), /taken over/);
  assert.equal(loadState(dir).project, 'newer'); assert.ok(fs.existsSync(lock));
});
test('a crash while clearing an abandoned lock does not block the ledger for ever', () => {
  const dir = ledger(); abandon(`${dir}/.eos/state.lock`); abandon(`${dir}/.eos/state.lock.reclaim`);
  mutate(dir, s => { s.project = 'y'; }); assert.equal(loadState(dir).project, 'y');
});
