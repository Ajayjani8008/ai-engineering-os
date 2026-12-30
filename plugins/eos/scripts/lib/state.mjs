// Project ledger: the single machine-readable record of requirements, tasks and evidence.
import fs from 'node:fs';
import path from 'node:path';

export const EOS_DIR = '.eos';
export const STATUSES = ['planned', 'in_progress', 'implemented', 'tested', 'reviewed', 'production_ready', 'deployed'];
const FILE = root => path.join(root, EOS_DIR, 'state.json');

export function findRoot(start) {
  let dir = path.resolve(start || process.cwd());
  for (;;) {
    if (fs.existsSync(FILE(dir))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

export const emptyState = project => ({
  version: 1, project, createdAt: new Date().toISOString(),
  requirements: [], changes: [], tasks: [], gateRuns: [], reviews: [], approvals: [], limits: [],
});

export function loadState(root) {
  const state = JSON.parse(fs.readFileSync(FILE(root), 'utf8'));
  if (state.version !== 1) throw new Error(`Unsupported .eos/state.json version: ${state.version}`);
  state.limits ??= []; // ledgers written before limits existed
  return state;
}

export function loadConfig(root) {
  const c = JSON.parse(fs.readFileSync(path.join(root, EOS_DIR, 'config.json'), 'utf8'));
  if (!Array.isArray(c.gates)) throw new Error('.eos/config.json: "gates" must be an array');
  return { secretAllowPaths: [], ...c, docsDir: path.posix.normalize(c.docsDir || 'docs/engineering').replace(/\/$/, '') };
}

// Rename is atomic on one filesystem, so a crash never leaves a half-written ledger.
export function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

export const saveState = (root, state) => writeAtomic(FILE(root), JSON.stringify(state, null, 2) + '\n');

const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Critical sections last milliseconds, so an older lock belongs to a process that crashed or was suspended.
const ABANDONED = 30_000;
const identity = dir => { try { const st = fs.statSync(dir); return { id: `${st.ino}:${st.mtimeMs}`, old: Date.now() - st.mtimeMs > ABANDONED }; } catch { return null; } };

/** Remove an abandoned lock. One process at a time, and only after a second look: another may just have replaced it with its own. */
function reclaim(lock) {
  const guard = `${lock}.reclaim`;
  try { fs.mkdirSync(guard); } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    if (identity(guard)?.old) fs.rmSync(guard, { recursive: true, force: true });
    return;
  }
  try { if (identity(lock)?.old) fs.rmSync(lock, { recursive: true, force: true }); } finally { fs.rmSync(guard, { recursive: true, force: true }); }
}

/** Read-modify-write under a lock: parallel agents update the same ledger. `fn` receives a check that the lock is still ours. */
export function withLock(root, fn) {
  const lock = path.join(root, EOS_DIR, 'state.lock');
  const deadline = Date.now() + 10_000;
  for (;;) {
    try { fs.mkdirSync(lock); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (identity(lock)?.old) reclaim(lock);
      if (Date.now() > deadline) throw new Error('Ledger is locked by another process');
      sleep(25);
    }
  }
  const mine = identity(lock)?.id;
  const held = () => mine !== undefined && identity(lock)?.id === mine;
  try { return fn(held); } finally { if (held()) fs.rmSync(lock, { recursive: true, force: true }); }
}

export const mutate = (root, fn) => withLock(root, held => {
  const state = loadState(root);
  const result = fn(state);
  // A laptop that slept in between may have lost the lock, and then someone else's update would be overwritten.
  if (!held()) throw new Error('The ledger was taken over by another process while this one was suspended. Nothing was recorded; run it again.');
  saveState(root, state);
  return result;
});

export const nextId = (list, prefix) =>
  `${prefix}-${list.reduce((m, x) => Math.max(m, Number(x.id.split('-')[1]) || 0), 0) + 1}`;

export function getById(list, id, label) {
  const found = list.find(x => x.id === id);
  if (!found) throw new Error(`Unknown ${label}: ${id}`);
  return found;
}

// Per-session scratch, never committed. Ids come from hook input, so sanitize before use in a path.
export function runtimeFile(root, kind, id) {
  const dir = path.join(root, EOS_DIR, 'runtime');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${kind}-${String(id).replace(/[^\w-]/g, '_')}.json`);
}
