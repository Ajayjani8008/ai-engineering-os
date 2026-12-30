// Pure decisions about tool calls. No I/O, so every rule is unit-testable.
import os from 'node:os';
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
  ['Credentials in URL', /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^\s:/@]+:(?!(?:pass|secret|changeme|postgres|example|your|test|dummy|fake|placeholder|x{3}|[$<[*{%]))[^\s:/@]{8,}@(?!(?:[\w-]+|127\.0\.0\.1)(?:[:\/\s"'`]|$))/i],
];
export const findSecret = text => SECRETS.find(([, re]) => re.test(text))?.[0] ?? null;

// A shell that is given its script as text: bash -c, sh -ec, bash -euo pipefail -c, bash --norc -c.
const SHELL_C = String.raw`(?:ba|z|da|k)?sh\s+(?:[-+]\w*[oO]\s+[\w-]+\s+|--(?:rcfile|init-file)[ =]\S+\s+|--?[\w-]+\s+)*-\w*c`;
const SHELL = /(?:^|[|;&\s/])(?:ba|z|da|k)?sh\b/;
const DB = /(?:^|[\s/])(?:psql|mysql|mariadb|sqlite3|sqlcmd|mongosh?|cockroach|clickhouse-client)\b/;

/** Heredoc text is data unless a shell or database client on the same line will execute it. */
function dropHeredocs(command) {
  const out = []; const lines = command.split('\n');
  for (let i = 0; i < lines.length; i++) {
    out.push(lines[i]);
    const tags = [...lines[i].matchAll(/<<-?\s*(['"]?)([A-Za-z_]\w*)\1/g)].map(m => m[2]);
    const executed = SHELL.test(lines[i]) || DB.test(lines[i]);
    for (const tag of tags) {
      const end = lines.findIndex((l, n) => n > i && l.trim() === tag);
      if (end < 0) break;
      if (executed) out.push(...lines.slice(i + 1, end));
      i = end;
    }
  }
  return out.join('\n');
}

// Programs that only run another program. Their own options are skipped with them.
const LAUNCHERS = [
  /^(?:\d*|&)(?:>\||>{1,2}|<)\s*&?(?:"[^"]*"|'[^']*'|[^\s<>]+)\s+/, // a redirection may come first
  /^\w+=(?:"[^"]*"|'[^']*'|\S*)\s+/, /^(?:env|command|exec|builtin|nohup|time|then|do|else|if|while|until|!|\{)\s+(?:-\w+\s+)*/,
  /^(?:sudo|doas)\s+(?:(?:-[ugphCDRT]|--(?:user|group))[ =]\S+\s+|-\S+\s+)*/, /^(?:nice|ionice|stdbuf|setsid)\s+(?:-\S+\s+(?:\d+\s+)?)*/,
  /^(?:g?timeout)\s+(?:(?:-[ks]\s+\S+|-\S+)\s+)*\S+\s+/, /^xargs\s+(?:(?:-[InPLsd]\s*\S+|-\S+)\s+)*/,
  /^(?:npx|bunx|pnpx)\s+(?:-\S+\s+)*/, /^(?:(?:npm|pnpm|yarn|bun)\s+(?:exec|dlx|x)|(?:poetry|uv|bundle|pipenv)\s+(?:run|exec))\s+(?:-\S+\s+)*/,
  /^kubectl\b.*?\sexec\s.*?\s--\s+/,
  /^(?:docker|podman)\s+(?:compose\s+(?:-\S+\s+\S+\s+)*)?exec\s+(?:(?:-[uwe]|--(?:user|workdir|env))[ =]\S+\s+|-\S+\s+)*\S+\s+/,
];
function unwrap(s, stopAt) {
  for (;;) {
    s = s.replace(/^[^\s"'=<>]*\/(?=[\w.@-]+(?:\s|$))/, ''); // ./node_modules/.bin/vercel, /bin/rm
    if (stopAt?.test(s)) return s;
    const re = LAUNCHERS.find(r => r.test(s));
    if (!re) return s.replace(/^(\S+?)@[\w.^~-]+(?=\s)/, '$1'); // npx vercel@latest
    s = s.replace(re, '');
  }
}

/** xargs adds names from its input, so what a recursive rm behind it deletes is unknown, however it is started. */
function deletesInput(raw) {
  const s = unwrap(raw, /^xargs\s/);
  if (!/^xargs\s/.test(s)) return false;
  const script = new RegExp(String.raw`(?:^|[\s/])${SHELL_C}\b`).test(s) ? s : s.replace(/"(?:\\.|[^"\\])*"|'[^']*'/gs, q => (/\s/.test(q) ? '""' : q.slice(1, -1)));
  return /(?:^|[\s"'/;|&({])rm\s(?:[^;|&]*\s)?(?:-\w*[rR]|--recursive\b)/.test(script);
}

const ENTER = '\u0001('; const LEAVE = '\u0001)'; // mark where a subshell starts and ends

/** Split shell text into simple commands. `open` means a quote never closed, so the reading is unreliable. */
export function parse(command) {
  const src = dropHeredocs(command);
  const raw = []; let cur = ''; let q = null; const stack = [];
  const push = () => { if (cur.trim()) raw.push(cur.trim()); cur = ''; };
  // A substitution is its own command. The outer command keeps a placeholder, so options after it still count.
  const enter = kind => { raw.push(ENTER); stack.push({ kind, q, cur, at: raw.length }); cur = ''; q = null; };
  const leave = () => {
    const o = stack.pop(); const only = raw.length === o.at ? cur.trim() : '';
    push(); raw.push(LEAVE); q = o.q; cur = o.kind === '(' ? '' : o.cur + (only === 'pwd' ? '$PWD' : /^git\s+rev-parse\s+--show-toplevel$/.test(only) ? '$GIT_TOPLEVEL' : /^mktemp\b/.test(only) ? '$TMPDIR/x' : '$SUBSTITUTION');
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '\\' && q !== "'") { if (src[i + 1] !== '\n') cur += c + (src[i + 1] ?? ''); i++; continue; }
    if (q === "'") { cur += c; if (c === "'") q = null; continue; }
    // A comment runs to the end of the line, and quotes inside it mean nothing.
    if (!q && c === '#' && (i === 0 || /[\s;|&(]/.test(src[i - 1]))) { while (i + 1 < src.length && src[i + 1] !== '\n') i++; continue; }
    if (c === '$' && src[i + 1] === '(') { i++; enter('$('); continue; }
    if (c === '`') { if (stack.at(-1)?.kind === '`') leave(); else enter('`'); continue; }
    if (c === '"') { q = q ? null : '"'; cur += c; continue; }
    if (q) { cur += c; continue; }
    if (c === "'") { q = "'"; cur += c; continue; }
    if (c === '&' && (src[i - 1] === '>' || src[i + 1] === '>')) { cur += c; continue; } // 2>&1, &>file
    if (c === '(') { push(); enter('('); continue; }
    if (c === ')') { if (stack.length) leave(); else push(); continue; }
    if (c === '|' && src[i - 1] === '>') { cur += c; continue; } // >| file
    if (c === '|' && src[i - 1] !== '|' && src[i + 1] !== '|' && /^\s*(?:cd|pushd)\b/.test(cur)) { cur = ''; continue; } // a cd in a pipeline has no effect
    if (';|&\n'.includes(c)) { push(); continue; }
    cur += c;
  }
  const open = q !== null || stack.length > 0; push();
  for (const o of stack) if (o.cur.trim()) raw.push(o.cur.trim());
  const segs = raw.flatMap(r => {
    const fed = deletesInput(r) ? ['rm -r $SUBSTITUTION'] : [];
    const bare = unwrap(r);
    const inner = new RegExp(String.raw`^(?:\S*\/)?${SHELL_C}\s+(["'])([\s\S]*)\1`).exec(bare) || /^eval\s+(["'])([\s\S]*)\1/.exec(bare);
    return inner ? [...fed, bare, ENTER, ...parse(inner[2]).segs, LEAVE] : [...fed, bare];
  });
  return { segs, open };
}

const FLAGS = String.raw`(?:\s+-[\w-]+(?:=\S+|\s+(?!-)\S+)?)*`; // options that come before the verb
const re = (strings, ...v) => new RegExp(String.raw(strings, ...v));
const DRY = String.raw`(?!.*\s--(?:dry-?run|check)\b)`;
const ASK = [
  [/^(?:vercel|vc)\b(?=.*\s(?:--prod\b|--target[ =]production\b))|^(?:vercel|vc)\s+promote\b|^netlify\s+deploy\b(?=.*--prod)|^(?:fly|flyctl|railway|firebase|wrangler|eb|gcloud\s+(?:run|app))\b(?!.*\s--dry-run\b).*\s(?:deploy|up|publish)\b|^(?:serverless|sls|cdk|pulumi)\s+(?:deploy|up|destroy)\b|^git\s+push\s+(?:\S+\s+)*(?:heroku|dokku|production)(?=\s|$)|^gh\s+workflow\s+run\b|^heroku\b.*\s(?:pg:reset|\S*:destroy|releases:rollback|container:release)\b/, 'production deployment or change'],
  [/^(?:make|just|task|rake|(?:npm|pnpm|yarn|bun|composer)(?:\s+run(?:-script)?)?)\s+(?:--(?:filter|workspace|prefix|cwd|dir)[ =]\S+\s+|-(?!-(?:filter|workspace|prefix|cwd|dir)\s)\S+\s+)*(?=\S*(?:deploy|publish|release))(?!\S*(?:preview|dry|check|test|build|notes|prepublish))[\w:.-]+(?=\s|$)(?!.*\s--dry-?run\b)/, 'project script that deploys or publishes'],
  [/^(?:terraform|tofu|terragrunt)\b.*\s(?:apply|destroy|import|state\s+(?:rm|mv|push))\b/, 'infrastructure change'],
  [re`^kubectl${FLAGS}\s+(?:apply|create|delete|replace|patch|scale|drain|cordon|edit|expose|set|rollout\s+(?:restart|undo|pause|resume))\b(?!.*--dry-run)|^helm${FLAGS}\s+(?:install|upgrade|uninstall|rollback)\b(?!.*--dry-run)`, 'cluster change'],
  [re`^aws${FLAGS}\s+(?!s3\s)[\w-]+\s+(?!start-query\b)(?:create|delete|terminate|put|update|modify|remove|run|start|stop|reboot|deploy|register|attach|detach)\b|^aws${FLAGS}\s+s3\s+(?:rm|rb|mb|mv)\b(?!.*--dryrun)|^aws${FLAGS}\s+s3\s+(?:cp|sync)\s+(?:\S+\s+)+s3:\/\/\S+(?:\s+--\S+(?:\s+(?!-)\S+)?)*$(?<!--dryrun)|^(?:gcloud|az)(?!\s+(?:config|configure|account|auth)\b)${FLAGS}(?:\s+[\w-]+)*?\s+(?:create|delete|update|remove|start|stop|reset|deploy|add|set)\b(?!.*--dry-run)|^gsutil\b.*\s(?:rm|rb|mv|rsync|cp\s.*\sgs:\/\/\S+$)`, 'cloud resource change'],
  [re`^(?:npm|pnpm|yarn|bun)(?:\s+workspaces?\s+(?:foreach\b.*?|\S+)|\s+npm)*${FLAGS}(?:\s+npm)?\s+(?:publish|unpublish|deprecate)(?=\s|$)${DRY}|^(?:poetry|uv|hatch|flit|lerna|changeset|cargo)\s+publish\b${DRY}|^twine\s+upload\b|^gem\s+push\b|^docker\b.*\spush\b|^docker\b.*\s--push\b|^gh\s+release\s+(?:create|delete)\b`, 'external publication'],
  [/^gh\s+(?:repo\s+(?:delete|edit|archive)|secret\s+(?:set|delete)|pr\s+merge)\b|^gh\s+api\b.*\s(?:-X|--method)[ =]?DELETE\b/, 'repository administration'],
  [/^git\b.*\spush\b(?!.*\s--dry-run\b).*(?:\s--force(?:-with-lease)?\b|\s-\w*[fd]\w*(?=\s|$)|\s--(?:delete|mirror|prune)\b|\s\+\S+|\s:\S+)/, 'history-rewriting push'],
  [/^git\b.*\s(?:reset\s+.*--(?:hard|merge)|clean\s+.*-\w*f|checkout\s+(?:.*\s)?--\s|checkout\s+(?:.*\s)?\.(?=\s|$)|checkout\s+(?:.*\s)?(?:-f|--force)\b|switch\s+.*--discard-changes|restore\s+(?!--staged(?!.*--worktree))|branch\s+.*(?:-D\b|--delete\s+--force)|stash\s+(?:drop|clear)|filter-branch|filter-repo)/, 'discarding work from git'],
  [/^(?:dropdb|dropuser)\b|^prisma\s+(?:migrate\s+(?:reset|deploy)|db\s+push\b.*--(?:force-reset|accept-data-loss))|^(?:php|rails|rake|sail|artisan|npm|pnpm|yarn|bun|composer|node|ruby)\b.*\s(?:db:(?:drop|reset|wipe)|migrate:(?:fresh|reset|refresh))\b|^(?:python[\d.]*\s+\S*)?manage\.py\s+flush\b|^wp\s+db\s+(?:reset|drop|clean)\b|^redis-cli\b.*\bflush(?:all|db)\b|^supabase\s+db\s+(?:reset|push)\b|^sequelize(?:-cli)?\s+db:drop\b|^drizzle-kit\s+push\b.*--force/i, 'destructive or irreversible database operation'],
  [/^docker\b.*\b(?:volume\s+(?:rm|prune)|system\s+prune|compose\b.*\sdown\b.*\s(?:-v|--volumes))\b/, 'container data deletion'],
  [/^find\b.*\s(?:-delete\b|-(?:exec|ok)(?:dir)?\s+(?:\S*\/)?rm\b)/, 'bulk file deletion'],
  [/^(?:node|bun|deno(?:\s+run)?|tsx)(?!\s+--check\b)(?:\s+-\S+)*\s+(?:\S*\/)?hook\.mjs\b|^hook\.mjs\b/, 'running an evidence hook by hand'],
  [/^claude\b.*\s(?:-p|--print)\b/, 'starting another Claude session, whose prompts could pass as yours'],
];
const DB_CLIENT = new RegExp('^' + DB.source.replace('(?:^|[\\s/])', ''));
const REMOTE = /^ssh\b.*(?:\brm\s+-\w*[rR]|\bdrop\s+(?:table|database)\b|\b(?:reboot|shutdown)\b|\bsystemctl\s+(?:stop|restart|disable)\b)/i;
const SQL_DESTROY = /\bdrop\s+(?:table|database|schema|column)\b|\btruncate\b|\bdrop(?:Database|\(\))|\bdelete\s+from\s+[\w."`]+\s*(?:;|"|'|$)/im;
const READERS = /^(?:echo|printf|cat|ls|head|tail|jq|grep|rg|diff|wc|stat|file|less|test|\[|sed\s+-n|find(?!.*\s-(?:delete|exec|ok))|git\s+(?:diff|log|show|status|check-ignore|add|commit))(?=\s|$)/;
const LEDGER = /(?:^|[\s'"=/>])\.eos(?:\/|['"\s]|$)/i; // case-insensitive: macOS and Windows file systems are
const INTERPRETER = /^(?:node|bun|deno|python[\d.]*|ruby|perl|php)\b/;

const REMOVE = /^(?:Remove-Item|ri|rd|rmdir|del|erase)\b.*\s-(?:r|rec|recurse)\b/i;
const REBUILT = /^(?:node_modules|dist|build|out|target|coverage|\.next|\.nuxt|\.turbo|\.cache|\.parcel-cache|__pycache__|\.pytest_cache|\.venv|venv|tmp)$/;
const SYSTEM = /^\/(?:etc|usr|var|bin|sbin|opt|private|home|Users|System|Library|Applications)$/;
const isWithin = (p, dir) => p === dir || p.startsWith(dir.endsWith('/') ? dir : `${dir}/`);

/** Every value a leading shell variable may hold, from assignments and loops in the same command. null: one cannot be read. */
function expand(target, command) {
  const t = target.replace(/["']/g, '');
  const v = /^\$\{?(\w+)\}?/.exec(t);
  if (!v) return [t];
  if (new RegExp(`\\b${v[1]}\\+=|\\bread\\b[^;\\n|&]*\\b${v[1]}\\b`).test(command)) return null; // changed or typed in while running
  const values = [
    ...[...command.matchAll(new RegExp(`(?:^|[\\s;&(])${v[1]}=("(?:[^"\\\\]|\\\\.)*"|'[^']*'|\\$\\([^)]*\\)|[^\\s;&|)]*)`, 'g'))]
      .map(m => (/^"?(?:\$\(|`)\s*mktemp\b/.test(m[1]) ? '$TMPDIR/x' : m[1])),
    ...[...command.matchAll(new RegExp(`\\bfor\\s+${v[1]}\\s+in\\s+([^;\\n]+)[;\\n]`, 'g'))].flatMap(m => m[1].trim().split(/\s+/)),
  ].map(x => x.replace(/["']/g, '')).flatMap(x => (/\s/.test(x.trim()) ? x.trim().split(/\s+/) : [x])); // an unquoted list becomes several targets
  if (!values.length) return [t];
  if (values.some(x => /[`{]|\$(?!\{?(?:HOME|PWD|TMPDIR)\b)/.test(x.replace(/\$\{(\w+)\}/g, '$$$1')) || /`|\$(?!\{?(?:HOME|PWD|TMPDIR)\b)/.test(x))) return null;
  return values.map(x => x + t.slice(v[0].length));
}

/** "dist2>log" is the folder dist2 and a file, "dist 2>log" is the folder dist and an error log. */
const withoutRedirections = s => s.replace(/("(?:\\.|[^"\\])*"|'[^']*'|\\.)|(?:(?<=\s)\d+|&)?(?:>\||>{1,2}|<)\s*&?(?:"[^"]*"|'[^']*'|[^\s<>]+)/g, (_, quoted) => quoted ?? ' ').trim();

/** What deleting `target` from `cwd` would really remove. */
function checkDelete(target, { cwd, base, home }) {
  let t = target;
  t = t.replace(/^\$GIT_TOPLEVEL/, base).replace(/\\(?=[\w~.*$]|$)/g, '/');
  if (/^[A-Za-z]:\/?\*?$/.test(t)) return 'deny';
  t = t.replace(/^~(?=\/|$)|^\$\{?HOME\}?(?=\/|$)|^\$env:(?:USERPROFILE|HOME)(?=\/|$)/i, home).replace(/^\$\{?PWD\}?(?=\/|$)/, cwd ?? '.');
  const variable = /^\$\{?(\w+)/.exec(t)?.[1];
  if (variable) return /^te?mp(?:_?(?:dir|path|folder))?$/i.test(variable) ? null : 'ask';
  if (cwd === null && !t.startsWith('/')) return 'ask'; // an earlier cd went somewhere unknown
  const p = path.posix.resolve(cwd ?? '/', t.replace(/(^|\/)(?:\.?\*|\{,\.\}\*)$/, '$1.')); // "dir/*" empties dir
  if (p === '/' || SYSTEM.test(p) || isWithin(home, p) || isWithin(base, p)) return 'deny';
  if (/(?:^|\/)\.git$/.test(p)) return 'ask';
  const rebuilt = REBUILT.test(path.posix.basename(p));
  if (isWithin(home, base)) return rebuilt && path.posix.dirname(p) !== home && isWithin(p, home) ? null : 'ask'; // opened in the home folder: nothing marks a project
  if (isWithin(p, base) || /^(?:\/private)?\/(?:tmp|var\/folders)\/./.test(p) || isWithin(p, os.tmpdir()) || (rebuilt && isWithin(p, path.posix.dirname(base)) && path.posix.dirname(p) !== home)) return null;
  return 'ask';
}

/** @returns {{decision:'deny'|'ask', reason:string}|null} */
export function checkCommand(command, { cwd = process.cwd(), base = cwd, home = os.homedir() } = {}) {
  const { segs, open } = parse(command);
  let ask = null; let here = cwd; const outer = [];
  for (const seg of segs) {
    if (seg === ENTER) { outer.push(here); continue; }
    if (seg === LEAVE) { here = outer.pop(); continue; }
    // Moving and deleting are judged without redirections; the checks further down need them.
    let s = withoutRedirections(seg);
    const cd = /^(?:cd|pushd)(?:\s+(?:--\s+)?(\S+|"[^"]*"|'[^']*'))?\s*$/.exec(s);
    if (cd) {
      const options = expand(cd[1] ?? '~', command) ?? ['$'];
      // With several possible folders, any one inside the project stands for all of them.
      const inside = options.length > 1 && options.every(x => !/^[/~$]|\.\.|^\.?\/?$/.test(x));
      const to = (options.length === 1 || inside ? options[0] : '$').replace(/^\$GIT_TOPLEVEL/, base).replace(/^\$\{?PWD\}?/, here ?? '$').replace(/^~(?=\/|$)|^\$\{?HOME\}?(?=\/|$)/, home);
      here = /[$*]/.test(to) || to === '-' || (here === null && !to.startsWith('/')) ? null : path.posix.resolve(here ?? '/', to);
      continue;
    }
    if ((/^rm\s/.test(s) && /\s(?:-\w*[rR]\w*|--recursive)\b/.test(s)) || REMOVE.test(s)) {
      const targets = s.match(/"[^"]*"|'[^']*'|\S+/g).slice(1).filter(t => !/^-/.test(t));
      const verdicts = targets.flatMap(t => expand(t, command)?.map(x => checkDelete(x, { cwd: here, base, home })) ?? ['ask']);
      if (targets.some(t => /\$(?:[@*]|\{[@*])/.test(t) && !t.startsWith("'"))) verdicts.push('ask'); // the script's own arguments
      if (verdicts.includes('deny')) return { decision: 'deny', reason: 'This would recursively delete a system folder, your home folder, or the whole project. Name the specific folder inside it instead.' };
      if (verdicts.includes('ask') || !targets.length) ask = 'recursive deletion outside the project, or of something that cannot be resolved';
    }
    s = seg;
    if (DB_CLIENT.test(s) && SQL_DESTROY.test(command)) ask = 'destructive database operation';
    if (REMOTE.test(s)) ask ??= 'destructive command on another computer';
    // Quoted phrases such as commit messages are prose, not options.
    const plain = s.replace(/"(?:\\.|[^"\\])*"|'[^']*'/gs, q => (/\s/.test(q) ? '""' : q.slice(1, -1)));
    ask ??= ASK.find(([r]) => r.test(plain))?.[1] ?? null;
    const inLedger = /\/\.eos(?:\/|$)/i.test(here ?? '');
    const script = /<</.test(command) ? command : s;
    const touchesLedger = inLedger || (INTERPRETER.test(s) ? LEDGER.test(script) && !/\beos\.mjs\b/.test(s) : LEDGER.test(plain));
    if (touchesLedger && (!READERS.test(s) || />\s*\S*\.eos/i.test(plain) || (inLedger && />/.test(plain)) || /\s--output\b/.test(plain)))
      ask ??= 'direct change to the engineering ledger (use the eos CLI instead)';
  }
  if (open) ask ??= 'the command has an unclosed quote or bracket, so it cannot be checked reliably';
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
  if (/(^|\/)\.eos\/(?!config\.json$)/i.test(file))
    return { decision: 'deny', reason: 'The ledger is written only by the eos CLI and hooks, so evidence cannot be typed in.' };
  const role = ROLE_WRITES[agentType];
  if (role && !role[0](file)) return { decision: 'deny', reason: `${agentType} may not write ${file}: ${role[1]}.` };
  const base = path.posix.basename(file);
  const localEnv = /^\.env(\.|$)/.test(base) && !/example|sample|template/.test(base);
  const secret = localEnv ? null : findSecret(content || '');
  if (secret) return { decision: 'deny', reason: `Possible ${secret} in ${file}. Load it from the environment or a secret manager, and use a placeholder here.` };
  if (/(^|\/)\.eos\/config\.json$/i.test(file))
    return { decision: 'ask', reason: 'This changes which quality gates are enforced.' };
  return null;
}
