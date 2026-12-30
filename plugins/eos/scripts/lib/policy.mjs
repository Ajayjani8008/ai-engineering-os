// Pure decisions about tool calls. No I/O, so every rule is unit-testable.
import path from 'node:path';

export const isTestPath = p =>
  /(^|\/)(tests?|__tests__|spec|specs|e2e|cypress|playwright|fixtures|testdata)\//i.test(p) ||
  /(^|\/)test_[^/]+\.py$|[._-](test|spec)\.[a-z]+$|_test\.(go|py|rb|exs)$|(Test|Tests|Spec)\.(java|kt|cs|php|swift)$|(^|\/)conftest\.py$/.test(p);

const SECRETS = [
  ['AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/],
  ['Anthropic key', /\bsk-ant-[A-Za-z0-9_-]{30,}/],
  ['OpenAI key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{40,}/],
  ['Stripe live key', /\b[rs]k_live_[A-Za-z0-9]{20,}/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{20,}/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Private key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY(?: BLOCK)?-----\s*[A-Za-z0-9+/=]{20,}/],
  ['Credentials in URL', /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^\s:/@]+:(?!(?:password|pass|secret|changeme|postgres|example|\$|<|\[|\*))[^\s:/@]{8,}@(?!localhost|127\.0\.0\.1)/i],
];
export const findSecret = text => SECRETS.find(([, re]) => re.test(text))?.[0] ?? null;

/** Split a shell line into simple commands, respecting quotes but descending into $(...) and backticks. */
export function segments(command) {
  // Heredoc text written by cat/tee is data, not commands.
  const src = command.replace(/((?:^|[;&|\n]\s*)(?:cat|tee)\b[^\n]*<<-?\s*(['"]?)(\w+)\2[^\n]*\n)[\s\S]*?\n\s*\3(?=\s|$)/g, '$1');
  const out = []; let cur = ''; let q = null; const outer = []; let tick = null;
  const push = () => { if (cur.trim()) out.push(cur.trim()); cur = ''; };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '\\' && q !== "'") { if (src[i + 1] !== '\n') cur += c + (src[i + 1] ?? ''); i++; continue; }
    if (q === "'") { cur += c; if (c === "'") q = null; continue; }
    // A substitution starts a fresh quoting context; restore the outer one when it closes.
    if (c === '$' && src[i + 1] === '(') { push(); i++; outer.push(q); q = null; continue; }
    if (c === '`') { push(); if (tick) { q = tick.q; tick = null; } else { tick = { q }; q = null; } continue; }
    if (c === '"') { q = q ? null : '"'; cur += c; continue; }
    if (q) { cur += c; continue; }
    if (c === "'") { q = "'"; cur += c; continue; }
    if (c === '&' && (src[i - 1] === '>' || src[i + 1] === '>')) { cur += c; continue; } // 2>&1, &>file
    if (c === '(') { push(); outer.push(null); continue; }
    if (c === ')') { push(); q = outer.pop() ?? null; continue; }
    if (';|&\n'.includes(c)) { push(); continue; }
    cur += c;
  }
  push();
  return out.flatMap(s => {
    const bare = s.replace(/^(?:(?:\w+=(?:"[^"]*"|'[^']*'|\S*)|sudo(?:\s+-\w+)*|env|command|exec|nohup|time|then|do|else|if|while|!|\{)\s+)+/, '');
    const inner = /^(?:\S*\/)?(?:ba|z|da)?sh\s+(?:-\w+\s+)*-\w*c\s+(["'])([\s\S]*)\1/.exec(bare) || /^eval\s+(["'])([\s\S]*)\1/.exec(bare);
    return inner ? [bare, ...segments(inner[2])] : [bare];
  });
}

const DB = /^(?:\S*\/)?(?:psql|mysql|mariadb|sqlite3|sqlcmd|mongosh?|cockroach|clickhouse-client)\b/;
const ASK = [
  [/^(?:vercel|vc)\b(?=.*\s--prod\b)|^netlify\s+deploy\b(?=.*--prod)|^(?:fly|flyctl|railway|firebase|wrangler|eb|gcloud\s+(?:run|app))\s+(?:deploy|up|publish)\b|^(?:serverless|sls|cdk|pulumi)\s+(?:deploy|up|destroy)\b/, 'production deployment'],
  [/^(?:terraform|tofu|terragrunt)\b.*\s(?:apply|destroy|import|state\s+(?:rm|mv|push))\b/, 'infrastructure change'],
  [/^kubectl\b.*\s(?:apply|delete|replace|patch|scale|drain|edit|rollout|set)\b|^helm\b.*\s(?:install|upgrade|uninstall|rollback)\b/, 'cluster change'],
  [/^(?:aws|gcloud|az)\b.*\s(?:create|delete|terminate|put|update|modify|remove|run-instances|start|stop|rm|sync|deploy)[\w-]*\b/, 'cloud resource change'],
  [/^(?:npm|pnpm|yarn|bun)\s+publish\b|^cargo\s+publish\b|^twine\s+upload\b|^gem\s+push\b|^docker\s+push\b|^gh\s+release\s+(?:create|delete)\b/, 'external publication'],
  [/^gh\s+(?:repo\s+(?:delete|edit|archive)|secret\s+(?:set|delete)|pr\s+merge)\b/, 'repository administration'],
  [/^git\b.*\spush\b.*(?:\s--force(?:-with-lease)?\b|\s-\w*f\b|\s--delete\b|\s\+\S+)/, 'history-rewriting push'],
  [/^git\b.*\s(?:reset\s+.*--hard|clean\s+.*-\w*f|checkout\s+(?:--\s+)?\.(?:\s|$)|restore\s+(?!--staged)|branch\s+.*-D|stash\s+(?:drop|clear)|filter-branch|filter-repo)/, 'discarding work from git'],
  [/^(?:dropdb|dropuser)\b|\bprisma\s+(?:migrate\s+reset|db\s+push\b.*--(?:force-reset|accept-data-loss))|\b(?:db:(?:drop|reset|wipe)|migrate:(?:fresh|reset|refresh))\b|\bmanage\.py\s+flush\b|^wp\s+db\s+(?:reset|drop|clean)\b|\bredis-cli\b.*\bflush(?:all|db)\b/i, 'destructive database operation'],
  [/^docker\b.*\b(?:volume\s+(?:rm|prune)|system\s+prune|compose\b.*\sdown\b.*\s(?:-v|--volumes))\b/, 'container data deletion'],
];
const SQL_DESTROY = /\bdrop\s+(?:table|database|schema|column)\b|\btruncate\b|\bdrop(?:Database|\(\))|\bdelete\s+from\s+[\w."`]+\s*(?:;|"|'|$)/i;
const READERS = /^(?:cat|ls|head|tail|jq|grep|rg|diff|wc|stat|file|less|test|\[|sed\s+-n|find(?!.*\s-(?:delete|exec|ok))|git\s+(?:diff|log|show|status|check-ignore))\b/;

/** @returns {{decision:'deny'|'ask', reason:string}|null} */
export function checkCommand(command) {
  const segs = segments(command);
  let ask = null;
  for (const s of segs) {
    if (/^(?:\S*\/)?rm\b/.test(s) && /\s(?:-\w*[rR]\w*|--recursive)\b/.test(s)) {
      const targets = s.split(/\s+/).slice(1).filter(t => !t.startsWith('-')).map(t => t.replace(/["']/g, ''));
      if (targets.some(t => /^(?:\/|\/\*|~\/?\*?|\$\{?HOME\}?\/?\*?|\.{1,2}\/?|\.\.\/.*|\*|\/(?:etc|usr|var|bin|home|Users|System|Library)\/?\*?)$/.test(t)))
        return { decision: 'deny', reason: 'Recursive delete of a root, home, parent or whole working directory is never allowed.' };
      if (targets.some(t => /(?:^|\/)\.git\/?$/.test(t))) ask = 'deleting git history';
    }
    if (DB.test(s) && SQL_DESTROY.test(command)) ask = 'destructive database operation';
    ask ??= ASK.find(([re]) => re.test(s))?.[1] ?? null;
    if (/(?:^|[\s'"=/>])\.eos(?:\/|\s|$)/.test(s) && (!READERS.test(s) || /[^0-9&]>\s*\S*\.eos/.test(s)))
      ask ??= 'direct change to the engineering ledger (use the eos CLI instead)';
    if (/eos\/scripts\/hook\.mjs/.test(s) && !READERS.test(s)) ask ??= 'running the evidence hook by hand';
  }
  return ask ? { decision: 'ask', reason: `Needs your explicit authorization: ${ask}.` } : null;
}

/** Roles are identified by Claude Code (agent_type), not by what the agent says about itself. */
const ROLE_WRITES = {
  'eos:code-reviewer': [() => false, 'reviewers report defects; they do not edit'],
  'eos:security-architect': [() => false, 'security review stays independent of the implementation'],
  'eos:architect': [p => /\.(md|mdx|mmd)$/i.test(p), 'the architect writes design documents only'],
  'eos:qa-verifier': [isTestPath, 'the verifier writes tests only, never the code under test'],
};

/** @param {string} file path relative to the project root, forward slashes */
export function checkWrite(file, content, agentType) {
  if (/(^|\/)\.eos\/(state\.json|runtime\/|state\.lock)/.test(file))
    return { decision: 'deny', reason: 'The ledger is written only by the eos CLI and hooks, so evidence cannot be typed in.' };
  const role = ROLE_WRITES[agentType];
  if (role && !role[0](file)) return { decision: 'deny', reason: `${agentType} may not write ${file}: ${role[1]}.` };
  const base = path.posix.basename(file);
  const localEnv = /^\.env(\.|$)/.test(base) && !/example|sample|template/.test(base);
  const secret = localEnv ? null : findSecret(content || '');
  if (secret) return { decision: 'deny', reason: `Possible ${secret} in ${file}. Load it from the environment or a secret manager, and use a placeholder here.` };
  if (/(^|\/)\.eos\/config\.json$/.test(file))
    return { decision: 'ask', reason: 'This changes which quality gates are enforced.' };
  return null;
}
