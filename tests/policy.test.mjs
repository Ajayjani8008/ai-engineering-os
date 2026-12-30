import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkCommand, checkWrite, findSecret, isTestPath } from '../plugins/eos/scripts/lib/policy.mjs';

// Assembled at runtime so this file never contains something that looks like a credential.
const fakeAws = 'AKIA' + 'ABCDEFGH12345678';
const cases = {
  deny: ['rm -rf /', 'rm -fr ~', 'sudo rm -rf $HOME', 'rm -rf ${HOME}/', 'cd x && rm -r -f ..', 'rm -rf .', 'bash -c "rm -rf /"', 'echo "$(rm -rf ~)"',
    'echo "$(date)"; rm -rf /', 'echo "`date`"; rm -rf /', '{ rm -rf /; }', "echo 'a'; rm -rf '/'", 'FOO=1 rm --recursive /', 'x=$(echo ")" ); rm -rf /'],
  ask: ['vercel deploy --prod', 'terraform -chdir=infra apply -auto-approve', 'kubectl -n prod delete pod x', 'npm publish', 'git push --force origin main', 'git push -f',
    'git push origin +main', 'git reset --hard HEAD~1', 'git clean -fdx', 'npx prisma migrate reset', 'psql -c "DROP TABLE users"', 'psql <<EOF\nDELETE FROM users;\nEOF',
    'php artisan migrate:fresh', 'aws s3 rm s3://b --recursive', 'npm test && fly deploy', 'echo "{}" > .eos/state.json', 'sed -i s/a/b/ .eos/state.json',
    'cat x > .eos/config.json', 'echo {} | node /p/eos/scripts/hook.mjs', 'rm -rf .git', 'git checkout -- .', 'find .eos/ -delete', 'gh pr merge 4'],
  allow: ['ls -la', 'rm -rf node_modules', 'rm -rf ./dist build', 'npm test 2>&1 | tail -5', 'git push origin main', 'git push -u origin feature/force-field', 'git status', 'grep -r "DROP TABLE" .',
    'echo "rm -rf /"', "cat > notes.md <<'EOF'\nrm -rf /\nEOF", 'terraform plan', 'kubectl get pods', 'vercel deploy', 'cat .eos/state.json | jq .tasks', 'git diff .eos/state.json', 'sed -n 1,20p .eos/state.json', 'find .eos/ -name x',
    'psql -c "DELETE FROM users WHERE id=1"', 'node /p/eos/scripts/eos.mjs status', 'aws s3 ls', 'docker compose down', 'git restore --staged a.js', 'git commit -m "drop table; rm -rf /"'],
};
for (const [want, list] of Object.entries(cases)) for (const c of list)
  test(`${want}: ${JSON.stringify(c)}`, () => assert.equal(checkCommand(c)?.decision ?? 'allow', want));

test('secrets are blocked everywhere except local env files', () => {
  assert.equal(checkWrite('src/a.js', `k="${fakeAws}"`).decision, 'deny');
  assert.equal(checkWrite('.env.example', `K=${fakeAws}`).decision, 'deny');
  assert.equal(checkWrite('.env.local', `K=${fakeAws}`), null);
  assert.ok(!checkWrite('src/a.js', `k="${fakeAws}"`).reason.includes(fakeAws));
  assert.equal(findSecret('postgres://user:password@db.example.com/x'), null);
  assert.equal(findSecret('postgres://app:Zk29' + 'xPq81LmN@db.internal/x'), 'Credentials in URL');
});
test('roles are limited by the agent type Claude Code reports', () => {
  assert.equal(checkWrite('src/a.ts', 'x', 'eos:qa-verifier').decision, 'deny');
  assert.equal(checkWrite('tests/a.test.ts', 'x', 'eos:qa-verifier'), null);
  assert.equal(checkWrite('src/a.ts', 'x', 'eos:code-reviewer').decision, 'deny');
  assert.equal(checkWrite('docs/x.md', 'x', 'eos:architect'), null);
  assert.equal(checkWrite('src/a.ts', 'x', 'eos:architect').decision, 'deny');
  assert.equal(checkWrite('src/a.ts', 'x', 'eos:backend-engineer'), null);
});
test('ledger writes are denied and gate changes need approval', () => {
  assert.equal(checkWrite('.eos/state.json', '{}').decision, 'deny');
  assert.equal(checkWrite('.eos/config.json', '{}').decision, 'ask');
});
test('test paths', () => {
  for (const p of ['tests/a.py', 'src/a.spec.ts', 'pkg/a_test.go', 'src/FooTest.java', 'test_x.py']) assert.ok(isTestPath(p), p);
  for (const p of ['src/latest.ts', 'src/contest/a.ts', 'src/attestation.js']) assert.ok(!isTestPath(p), p);
});
