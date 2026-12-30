import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkCommand, checkWrite, findSecret, isTestPath } from '../plugins/eos/scripts/lib/policy.mjs';

// Assembled at runtime so this file never contains something that looks like a credential.
const fakeAws = 'AKIA' + 'ABCDEFGH12345678';
const CTX = { cwd: '/Users/dev/app', base: '/Users/dev/app', home: '/Users/dev' };
const cases = {
  deny: ['bash -euo pipefail -c "rm -rf ~"', "bash -o pipefail -c 'rm -rf /'", 'bash --norc -c "rm -rf ~"', 'sh -ec "rm -rf /"', 'bash --rcfile x -c "rm -rf ~"', 'rm -rf ~>/dev/null', '> "my log" rm -rf ~', 'cd ~ &>/dev/null; rm -rf *', 'cd ~ </dev/null && rm -rf *', 'rm -rf /', '2>/dev/null rm -rf ~', 'ls | xargs sh -c "rm -rf /"', 'rm -fr ~', 'sudo rm -rf $HOME', 'rm -rf ${HOME}/', 'cd x && rm -r -f ..', 'rm -rf .', 'bash -c "rm -rf /"', 'echo "$(rm -rf ~)"',
    'echo "$(date)"; rm -rf /', 'echo "`date`"; rm -rf /', '{ rm -rf /; }', "echo 'a'; rm -rf '/'", 'FOO=1 rm --recursive /', 'x=$(echo ")" ); rm -rf /',
    "# don't keep old state\nrm -rf ~", 'sudo -u root rm -rf /', 'rm -rf ./*', 'cat <<EOF | bash\nrm -rf ~\nEOF', 'bash <<EOF\nrm -rf /\nEOF', 'Remove-Item -Recurse -Force ~', 'rm -rf ../../', 'rm -rf /Users/dev', 'rm -rf /Users/dev/app', 'rm -rf $PWD', 'rm -rf "$(pwd)"', '/bin/rm -rf ~/', 'cd .. && rm -rf app', 'cd / && rm -rf *', 'rm -rf /Users', '(cd /tmp/x && make); rm -rf *', '(cd src && ls) && rm -rf .', 'pushd .. && rm -rf app', 'cd src | cat; rm -rf *', 'for d in dist; do echo "$d"; done; for d in ~/*; do rm -rf "$d"; done', 'DIR=/Users/dev; rm -rf "$DIR"'],
  ask: ['vercel deploy --prod', 'terraform -chdir=infra apply -auto-approve', 'kubectl -n prod delete pod x', 'npm publish', 'git push --force origin main', 'git push -f',
    'git push origin +main', 'git reset --hard HEAD~1', 'git clean -fdx', 'npx prisma migrate reset', 'psql -c "DROP TABLE users"', 'psql <<EOF\nDELETE FROM users;\nEOF',
    'php artisan migrate:fresh', 'aws s3 rm s3://b --recursive', 'npm test && fly deploy', 'echo "{}" > .eos/state.json', 'sed -i s/a/b/ .eos/state.json',
    'cat x > .eos/config.json', 'echo {} | node /p/eos/scripts/hook.mjs', 'rm -rf .git', 'git checkout -- .', 'find .eos/ -delete', 'gh pr merge 4',
    "# don't stop\nterraform apply", 'npx vercel --prod', 'npx --yes vercel@latest --prod', 'npx wrangler deploy', 'timeout 60 terraform apply', 'pnpm -r publish', 'sudo -u postgres dropdb app',
    "docker exec db psql -U app -c 'DROP TABLE users'", 'kubectl create -f prod.yaml', 'git push origin :main', 'git push --mirror', 'git push -d origin x', 'git restore --staged --worktree .',
    'git checkout HEAD -- .', 'git checkout -- src', 'find . -delete', 'find . -name x -exec rm {} +', 'node /u/cache/eos/0.1.0/scripts/hook.mjs', 'cd /p && node hook.mjs', 'echo x > .EOS/state.json',
    'cat f 1>.eos/state.json', 'git diff --output=.eos/state.json', 'claude -p "eos approve deploy T-1"', 'echo "unclosed', 'kubectl rollout undo deploy/x',
    'git push origin $(git branch --show-current) --force', 'vercel deploy --token "$(cat t)" --prod', 'kubectl --context $(kubectl config current-context) delete ns prod', 'TOKEN="$(cat t)" terraform apply',
    'git -C "$DIR" push --force origin "$BRANCH"', 'kubectl --context "$CTX" delete ns "$NS"', 'terraform -chdir="infra" destroy -var-file="prod.tfvars"', 'aws --profile "$P" ec2 terminate-instances --instance-ids "$ID"',
    'vercel --token "$T" --prod --scope "$S"', 'rm -rf /usr/local/lib/node_modules', 'rm -rf ~/build', 'rm -rf "$TEMPLATE_DIR"', 'ls | xargs rm -rf', "ssh prod 'rm -rf /srv/www'", "kubectl exec db-0 -- psql -c 'DROP TABLE users'",
    'rm -rf dist "$@"', 'rm -rf dist ${@}', 'rm -rf dist $*', 'xargs rm -rf < list', 'cat list | xargs -0 rm -rf dist', 'xargs -I{} sudo rm -rf {} < list', 'rm -rf dist 2>/dev/null ~/Documents', 'rm -rf dist &>log ~/Documents', 'rm -rf dist >| log ~/Documents', 'ls -d ~/* | xargs -I{} sh -c "rm -rf {}"', "cat l | sudo xargs -I{} bash -c 'cd /x; rm -r {}'", 'xargs -a list rm -rf', 'find . | xargs bash -euo pipefail -c \'rm -rf "$@"\' _', 'cd ~ &>/dev/null; rm -rf Documents', 'cd ~ >| log; rm -rf Documents', 'xargs --max-args 1 rm -rf < list', 'xargs -E x /bin/rm --recursive < list', 'xargs rm {} -r < list', 'cd .eos && node -e "x" > state.json', 'cd .eos && mv a state.json', 'DIR=/Users/dev/other; rm -rf "$DIR"', 'yarn workspace x publish',
    'for d in dist; do echo "$d"; done; for d in ~/Documents; do rm -rf "$d"; done',     'for d in dist; do echo "$d"; done; for d in $(ls ~); do rm -rf "$d"; done', 'D=~/Documents; rm -rf "$D"; D=dist', 'DIR=/tmp/x; DIR="$HOME/Documents"; rm -rf "$DIR"', 'npx sequelize-cli db:drop', 'gh api -X DELETE repos/a/b',
    'for d in a /etc/x; do (cd $d && rm -rf dist); done', "python3 -c \"open('.eos/state.json','r+')\"", 'node fix.mjs .eos/state.json',
    'git push origin "+main"', "perl -pi -e 's/reject/approve/' .eos/state.json", 'node -p "x" > .eos/config.json', "node -e \"fs.cpSync('a','.eos/state.json')\"", "python3 -c \"open('.eos/state.json', mode='w')\"",
    'DIRS="dist $HOME/x"; rm -rf $DIRS', 'read D; rm -rf "$D"', 'D=dist; D+=/../../x; rm -rf "$D"', 'for d in {~/Documents,~/Desktop}; do rm -rf "$d"; done', 'rm -rf "$@"', 'for d in a .; do (cd $d && rm -rf *); done', 'git push "--force"', 'for d in ~/a ~/b; do rm -rf "$d"; done',
    'rm -rf ~/Documents', 'rm -rf $HOME/projects', 'rm -rf /Users/dev/other', 'rm -rf $BUILD_DIR/', 'npm run deploy', 'yarn deploy', 'make deploy', 'git push heroku main', 'poetry publish --build', 'uv publish',
    'npx lerna publish', 'docker buildx build --push .', 'npx supabase db reset', 'aws s3 cp a s3://b/', 'aws s3 rb s3://b --force', 'heroku pg:reset DATABASE_URL', './node_modules/.bin/vercel --prod', 'gh workflow run deploy.yml',
    'gsutil -m rm -r gs://b', 'npx prisma migrate deploy', 'npm unpublish x@1.0.0', 'aws --profile p ec2 terminate-instances --instance-ids i-1', 'gcloud compute instances delete x', 'echo "DROP TABLE x" | psql app',
    "node -e \"fs.writeFileSync('.eos/state.json', '{}')\"", "python3 - <<'X'\nopen('.eos/state.json','w')\nX", 'Remove-Item -Recurse other/../../x'],
  allow: ['ls -la', 'rm -rf node_modules', 'rm -rf ./dist build', 'npm test 2>&1 | tail -5', 'git push origin main', 'git push -u origin feature/force-field', 'git status', 'grep -r "DROP TABLE" .',
    'echo "rm -rf /"', "cat > notes.md <<'EOF'\nrm -rf /\nEOF", 'terraform plan', 'kubectl get pods', 'vercel deploy', 'cat .eos/state.json | jq .tasks', 'git diff .eos/state.json', 'sed -n 1,20p .eos/state.json', 'find .eos/ -name x',
    'psql -c "DELETE FROM users WHERE id=1"', 'node /p/eos/scripts/eos.mjs status', 'aws s3 ls', 'docker compose down', 'git restore --staged a.js', 'git commit -m "drop table; rm -rf /"',
    'git add --dry-run .eos/state.json', 'kubectl rollout status deploy/x', 'kubectl config set-context --current --namespace=x', "git commit -m 'fix push --force handling'", "node - <<'X'\nconst s = 'rm -rf /';\nX",
    "# it's fine\nls", 'git checkout main', 'git checkout -b fix/dot.name', 'npx eslint .', 'npm publish --dry-run', 'echo a#b', 'docker exec app ls', 'find . -name "*.js"', 'claude --version', 'git push -u origin feat-d', 'rm -rf .next', 'rm -rf ../web/dist', 'cd packages/api && rm -rf ../web/node_modules', 'cd build && rm -rf *', 'D=$(mktemp -d); rm -rf "$D"', 'rm -rf /tmp/x', 'rm -rf dist 2>/dev/null',
    'git commit -m "fix mysql truncate bug"', 'grep -rn "DROP TABLE" migrations/mysql', 'rg "migrate:fresh" docs', 'kubectl auth can-i create pods', 'npx eslint src/hook.mjs', 'echo "see .eos/ for the ledger"',
    'node /p/eos.mjs task add "Validate .eos/state.json on load" --req R-1', 'aws ec2 describe-instances --filters stop', 'aws s3 sync a s3://b --dryrun', 'aws s3 cp s3://b/a .', 'npm run build', 'npm run release:notes', 'git commit -m "fix" -m "stop using git push --force here"', 'node webhook.mjs', 'for p in a b; do rm -rf "$p/node_modules"; done', 'for d in packages/a packages/b; do (cd $d && rm -rf dist); done', 'for d in dist build; do rm -rf "$d"; done', 'aws logs start-query --log-group-name x', 'wrangler deploy --dry-run', 'npm run prepublishOnly', 'node --check src/hook.mjs', 'git push --dry-run --force', 'gcloud config set project x', 'az account set --subscription x', 'npm test -- publish', 'pnpm --filter publish-service build',
    'DIR=/tmp/foo; rm -rf "$DIR"', 'cd "$(git rev-parse --show-toplevel)" && rm -rf dist', 'DIR=$(cd "$(dirname "$0")" && pwd); rm -rf dist', 'cd dist 2>/dev/null; rm -rf *', 'git push origin production-fix', 'echo ".eos/runtime" >> .gitignore', 'npm test -- deploy',
    'echo $(date) done', 'for f in *.js; do node --check "$f"; done', '(cd web && npm ci)', 'npm install', 'rm -rf dist 2>/dev/null build', 'rm -rf dist &>/dev/null', 'ls | xargs grep x', 'xargs rm -f < list', 'grep -l x . | xargs grep -n "rm -rf"', 'ls >| out.txt', '>out.txt ls', 'rm -rf dist>/dev/null', 'rm -rf "dist" > "my log"', 'bash -euo pipefail -c "npm test"', 'cd build >/dev/null && rm -rf *'],
};
for (const [want, list] of Object.entries(cases)) for (const c of list)
  test(`${want}: ${JSON.stringify(c)}`, () => assert.equal(checkCommand(c, CTX)?.decision ?? 'allow', want));

test('secrets are blocked everywhere except local env files', () => {
  assert.equal(checkWrite('src/a.js', `k="${fakeAws}"`).decision, 'deny');
  assert.equal(checkWrite('.env.example', `K=${fakeAws}`).decision, 'deny');
  assert.equal(checkWrite('.env.local', `K=${fakeAws}`), null);
  assert.ok(!checkWrite('src/a.js', `k="${fakeAws}"`).reason.includes(fakeAws));
  assert.equal(findSecret('postgres://user:password@db.example.com/x'), null);
  assert.equal(findSecret('postgres://app:Zk29' + 'xPq81LmN@db.internal/x'), 'Credentials in URL');
});
test('connection strings with placeholders are not secrets', () => {
  for (const t of ['postgresql://{user}:{password}@{host}/{db}', 'postgres://user:your_password@db/x', 'mysql://u:%s@h/x', 'postgres://app:${PASSWORD}@db/x', 'postgresql://appuser:apppassword@db:5432/app', 'postgres://a:hunter22@localhost/x']) assert.equal(findSecret(t), null, t);
});
test('opened in the home folder, personal folders still need permission; long commands stay fast', () => {
  assert.equal(checkCommand('rm -rf ~/Desktop ~/Documents', { cwd: '/Users/dev', base: '/Users/dev', home: '/Users/dev' })?.decision, 'ask');
  const t = Date.now(); checkCommand(`aws ${'--option value '.repeat(60)} x`, CTX); assert.ok(Date.now() - t < 200);
  assert.ok(findSecret('postgres://app:hunter22' + 'x@db.example.com/x'));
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
  assert.equal(checkWrite('.EOS/State.json', '{}').decision, 'deny');
  assert.equal(checkWrite('.Eos/config.json', '{}').decision, 'ask');
});
test('test paths', () => {
  for (const p of ['tests/a.py', 'src/a.spec.ts', 'pkg/a_test.go', 'src/FooTest.java', 'test_x.py']) assert.ok(isTestPath(p), p);
  for (const p of ['src/latest.ts', 'src/contest/a.ts', 'src/attestation.js']) assert.ok(!isTestPath(p), p);
});
