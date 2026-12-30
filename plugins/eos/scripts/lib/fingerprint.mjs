// Content fingerprint of the working tree. Evidence is only valid for the exact code it was gathered on.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const SKIP = new Set(['.git', 'node_modules', 'vendor', '.venv', 'venv', 'dist', 'build', 'target', '__pycache__', '.next', 'coverage']);

// --no-optional-locks keeps this strictly read-only: git will not refresh the index.
const git = (root, args) => execFileSync('git', ['--no-optional-locks', '-C', root, ...args],
  { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });

// Same hash git uses for blobs, so staging or committing unchanged content does not void evidence.
function blobHash(file, algo = 'sha1') {
  const st = fs.lstatSync(file);
  if (st.isDirectory()) return 'dir';
  const body = st.isSymbolicLink() ? Buffer.from(fs.readlinkSync(file)) : fs.readFileSync(file);
  return crypto.createHash(algo).update(`blob ${body.length}\0`).update(body).digest('hex');
}

function walk(root, dir = '', out = []) {
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) walk(root, rel, out); else out.push(rel);
  }
  return out;
}

/** Map of relative path -> content hash. The ledger and its docs are excluded: updating them is not a code change. */
export function snapshot(root, docsDir = 'docs/engineering') {
  const files = {};
  const skip = p => p.startsWith('.eos/') || p.startsWith(`${docsDir}/`);
  const add = (p, algo) => {
    if (skip(p)) return;
    try { files[p] = blobHash(path.join(root, p), algo); } catch (e) { if (e.code !== 'ENOENT') throw e; delete files[p]; }
  };
  let staged;
  try { staged = git(root, ['ls-files', '-s', '-z']); } catch { staged = null; }
  if (staged === null) { walk(root).forEach(p => add(p)); return files; }
  let algo = 'sha1';
  for (const row of staged.split('\0').filter(Boolean)) {
    const m = /^\d+ ([0-9a-f]+) \d\t([\s\S]*)$/.exec(row);
    if (m[1].length === 64) algo = 'sha256';
    if (!skip(m[2])) files[m[2]] = m[1];
  }
  // Only files git considers changed need rehashing, which keeps large repositories fast.
  const changed = git(root, ['ls-files', '-m', '-d', '-o', '--exclude-standard', '-z']).split('\0').filter(Boolean);
  new Set(changed).forEach(p => add(p, algo));
  return files;
}

export const inScope = (p, scope) => !scope?.length || scope.some(s => p === s || p.startsWith(s.replace(/\/$/, '') + '/'));

export function digest(files, { scope, ignore } = {}) {
  const h = crypto.createHash('sha256');
  let n = 0;
  for (const p of Object.keys(files).sort()) {
    if (!inScope(p, scope) || ignore?.(p)) continue;
    h.update(`${p}\0${files[p]}\n`); n++;
  }
  return n ? h.digest('hex') : 'empty';
}
