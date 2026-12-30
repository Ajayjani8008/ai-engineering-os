// Structural checks that `claude plugin validate` does not make: misspelled fields and dangling references load silently.
import fs from 'node:fs';
import path from 'node:path';
const P = 'plugins/eos'; const errors = [];
const AGENT = ['name', 'description', 'model', 'effort', 'maxTurns', 'tools', 'disallowedTools', 'skills', 'memory', 'background', 'omitClaudeMd', 'isolation', 'color'];
const SKILL = ['name', 'description', 'when_to_use', 'argument-hint', 'disable-model-invocation', 'user-invocable', 'allowed-tools', 'context', 'agent'];
const parse = f => {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]+)$/.exec(fs.readFileSync(f, 'utf8'));
  if (!m) { errors.push(`${f}: no frontmatter`); return { keys: [], fm: '', body: '' }; }
  return { fm: m[1], body: m[2], keys: [...m[1].matchAll(/^([\w-]+):/gm)].map(x => x[1]) };
};
const agents = fs.readdirSync(`${P}/agents`).map(f => f.replace('.md', ''));
const skills = fs.readdirSync(`${P}/skills`);
const check = (f, name, allowed) => {
  const d = parse(f);
  for (const k of d.keys) if (!allowed.includes(k)) errors.push(`${f}: unsupported field "${k}"`);
  if (!d.fm.includes(`name: ${name}\n`)) errors.push(`${f}: name must be "${name}"`);
  const desc = /^description: (.*)$/m.exec(d.fm)?.[1] || '';
  if (!desc || desc.length > 1000) errors.push(`${f}: description missing or too long`);
  for (const [, ref] of d.body.matchAll(/`eos:([\w-]+)`/g)) if (!agents.includes(ref)) errors.push(`${f}: unknown agent eos:${ref}`);
  return d;
};
for (const a of agents) {
  const d = check(`${P}/agents/${a}.md`, a, AGENT);
  for (const [, s] of d.fm.matchAll(/^ {2}- (.+)$/gm)) {
    if (!skills.includes(s)) errors.push(`agent ${a}: unknown skill ${s}`);
    else if (/disable-model-invocation: true/.test(fs.readFileSync(`${P}/skills/${s}/SKILL.md`, 'utf8'))) errors.push(`agent ${a}: ${s} cannot be preloaded`);
  }
}
for (const s of skills) check(`${P}/skills/${s}/SKILL.md`, s, SKILL);
const src = fs.readFileSync(`${P}/scripts/lib/policy.mjs`, 'utf8') + fs.readFileSync(`${P}/scripts/lib/lifecycle.mjs`, 'utf8');
for (const [, a] of src.matchAll(/'eos:([\w-]+)'/g)) if (!agents.includes(a)) errors.push(`policy names unknown agent eos:${a}`);
for (const f of ['hooks/hooks.json', '.claude-plugin/plugin.json']) JSON.parse(fs.readFileSync(path.join(P, f), 'utf8'));
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log(`ok: ${agents.length} agents, ${skills.length} skills`);
