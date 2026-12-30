import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { digest, snapshot } from './fingerprint.mjs';
import { findSecret } from './policy.mjs';
import { loadConfig, mutate, nextId } from './state.mjs';

export const configHash = config => crypto.createHash('sha256').update(JSON.stringify([config.gates, config.secretAllowPaths, config.docsDir])).digest('hex');

/** Propose gates from what the project already has. Never invents a command that is not there. */
export function detectGates(root) {
  const has = f => fs.existsSync(path.join(root, f));
  const read = f => (has(f) ? fs.readFileSync(path.join(root, f), 'utf8') : '');
  const gates = [{ id: 'secrets', category: 'security', builtin: 'secrets' }];
  const add = (id, category, command) => { if (!gates.some(g => g.id === id)) gates.push({ id, category, command }); };
  if (has('package.json')) {
    const { scripts = {} } = JSON.parse(read('package.json'));
    const pm = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lock') || has('bun.lockb') ? 'bun' : 'npm';
    for (const [name, cat] of [['typecheck', 'static'], ['type-check', 'static'], ['lint', 'static'], ['test', 'test'], ['build', 'build']])
      if (scripts[name] && !/no test specified/.test(scripts[name])) add(name, cat, `${pm} run ${name}`);
    if (has('package-lock.json')) add('dependency-audit', 'security', 'npm audit --audit-level=high');
  }
  const py = read('pyproject.toml');
  if (py || has('requirements.txt') || has('pytest.ini')) {
    if (/pytest/.test(py + read('requirements.txt') + read('requirements-dev.txt')) || has('pytest.ini')) add('pytest', 'test', 'python3 -m pytest -q');
    if (/\[tool\.ruff/.test(py)) add('ruff', 'static', 'ruff check .');
    if (/\[tool\.mypy/.test(py)) add('mypy', 'static', 'mypy .');
  }
  if (has('go.mod')) { add('go-vet', 'static', 'go vet ./...'); add('go-test', 'test', 'go test -race ./...'); }
  if (has('Cargo.toml')) { add('clippy', 'static', 'cargo clippy --all-targets -- -D warnings'); add('cargo-test', 'test', 'cargo test'); }
  if (has('composer.json')) {
    const { scripts = {} } = JSON.parse(read('composer.json'));
    if (scripts.test) add('composer-test', 'test', 'composer run test');
    if (scripts.lint) add('composer-lint', 'static', 'composer run lint');
  }
  if (/^test:/m.test(read('Makefile')) && !gates.some(g => g.category === 'test')) add('make-test', 'test', 'make test');
  return gates;
}

function scanSecrets(root, files, allow) {
  const hits = [];
  for (const f of Object.keys(files)) {
    if (allow.includes(f)) continue;
    const full = path.join(root, f);
    const st = fs.lstatSync(full, { throwIfNoEntry: false });
    if (!st?.isFile() || st.size > 1_000_000) continue;
    const kind = findSecret(fs.readFileSync(full, 'utf8'));
    if (kind) hits.push(`${f}: ${kind}`); // Name the kind only; never echo the value.
  }
  return hits;
}

export function runGates(root, log = () => {}) {
  const config = loadConfig(root);
  const files = snapshot(root, config.docsDir);
  const before = digest(files);
  const results = config.gates.map(g => {
    const t = Date.now();
    let ok, detail = '';
    if (g.builtin === 'secrets') {
      const hits = scanSecrets(root, files, config.secretAllowPaths);
      ok = !hits.length; detail = hits.join('\n');
    } else {
      const r = spawnSync(g.command, { cwd: root, shell: true, encoding: 'utf8', timeout: g.timeoutMs ?? 600_000, maxBuffer: 1 << 26 });
      ok = r.status === 0;
      detail = ok ? '' : `${r.error ? r.error.message + '\n' : ''}${(r.stdout + r.stderr).slice(-3000)}`;
    }
    log(`${ok ? 'PASS' : 'FAIL'}  ${g.id} (${g.category}, ${Date.now() - t}ms)${ok ? '' : `\n${detail}`}`);
    // Output is not stored: test logs can contain sensitive data.
    return { id: g.id, category: g.category, ok, advisory: !!g.advisory, ms: Date.now() - t };
  });
  const mutated = digest(snapshot(root, config.docsDir)) !== before;
  if (mutated) log('FAIL  a gate changed source files, so its result does not describe the current code. Run the gates again.');
  const run = {
    at: new Date().toISOString(), fingerprint: before, configHash: configHash(config), results,
    pass: !mutated && results.every(r => r.ok || r.advisory),
    testsRan: results.some(r => r.category === 'test' && r.ok),
  };
  return mutate(root, s => {
    run.id = nextId(s.gateRuns, 'G');
    s.gateRuns.push(run);
    s.gateRuns = s.gateRuns.slice(-50); // recent history is enough; git keeps the rest
    return run;
  });
}
