# ai-engineering-os: architecture

Describes the system as it is.

## Context and components

One Claude Code plugin, `eos`, distributed through a marketplace file in the same repository. Three layers, from advisory to enforced:

| Layer | Location | Role | Can the model ignore it? |
|---|---|---|---|
| Judgment | `skills/`, `agents/`, principles in `lib/render.mjs` | How to think, decide, delegate and report | Yes |
| Record | `.eos/state.json` through `scripts/eos.mjs` | Requirements, tasks and evidence; refuses unproven transitions | Not through the CLI |
| Enforcement | `hooks/hooks.json` and `scripts/hook.mjs` | Blocks or escalates actions, records reviews, challenges unverified endings | Not in normal operation; see Limits |

Inside `scripts/lib`: `policy` (pure decisions on commands and writes), `fingerprint` (what code is this), `gates` (run checks), `lifecycle` (what each state requires), `state` (locked, atomic storage), `render` (summaries and generated documents). `eos.mjs` and `hook.mjs` are thin adapters over these.

The orchestrator is a skill in the main conversation. Nine agents do design, build and verification work, and three of them are independent verifiers.

## How evidence works

1. A **fingerprint** hashes the content of all tracked and unignored files, except `.eos/` and the engineering documents.
2. A **gate run** stores its result with the fingerprint and a hash of the gate configuration. Changing either voids it.
3. A **review** is written by a hook when a reviewer agent finishes. Claude Code supplies the agent's type, so the main agent cannot claim to be the reviewer. The tree is recorded when the reviewer starts; if source changed by the end, the review is void. QA may change tests. An unclear verdict is recorded as a rejection, and the same reviewer is asked to correct it. The correction replaces a rejection that nobody stated for that task; a stated one stays.
4. An **approval** is written only when a user message consists of nothing but `eos approve ...`.

States: planned, in_progress, implemented, tested (gates pass on this code), reviewed (required independent reviews approve this code), production_ready (still current, documents complete, no open change), deployed (owner approved this code).

Required reviews by risk are low: code; standard: code and QA; high: code, QA and security. Tasks that mention sensitive areas are always high.

A status is history, so `status` and every new session also list **outdated proof**: tasks whose approvals no longer match the code or the requirements. When a review has to be repeated, the reviewer is told which files changed since the last approval of its kind, and every rejection since then with its reasons. The list comes from `.eos/runtime/` and is used only if its hash equals the one in the approval; otherwise the review is a full one.

## Data

`.eos/state.json` and `.eos/config.json` in each managed project are the source of truth and are meant to be committed. `REQUIREMENTS.md` and `TASK_TRACKER.md` are generated from them. `.eos/runtime/` holds per-session scratch and is ignored by git.

## Interfaces

The CLI (`eos.mjs help`), the hook events in `hooks.json`, and one line in reviewer reports: `EOS-VERDICT: {"task":"T-1","verdict":"approve","blocking":[],"basis":"..."}`. Only `approve` with an empty `blocking` list approves. The state file has a `version` field, and unknown versions are refused.

## Failure behaviour

- **The guard cannot run** (for example, Node is missing): shell commands and edits are blocked (`onFailure: block`). This is deliberate, and the message names the cause.
- **Another hook fails**: work continues without that context or record. A missing review record leaves the task unreviewed, which is the safe direction.
- **Two agents write at once**: a directory lock serializes them. A lock older than 30 seconds is treated as abandoned and cleared by one process at a time. A process that lost its lock, for example because the computer slept, records nothing and says so.
- **A crash during a write**: the file is replaced atomically, so the old version survives.
- **Verification is impossible**: the stop check challenges once, then lets the turn end with a visible warning.

## Limits

- The ledger resists mistakes and shortcuts, not a determined attacker. Someone who can run arbitrary programs as you can rewrite it. For a hard boundary, use branch protection, CI and Claude Code permission rules.
- The command guard matches patterns. A script that deletes data internally, or an obfuscated command, will pass.
- A reviewer that approves with an empty `blocking` list and hides a condition in the `basis` sentence is caught only when the wording matches a known pattern.
- A repeated review concentrates on what changed. It can miss a problem elsewhere that only the change brings out, although reviewers are told to look at whatever depends on it.
- An approval typed by the user cannot be told apart from an identical scheduled or relayed message. The hook asks before Claude creates one, but cannot see messages created elsewhere.
- Reviewers use the same underlying model as the implementer. Separate context and instructions catch many errors but share blind spots.
- Agents know only what they are told, and skills run only when Claude chooses them. Only the short principles are always loaded.
- Plugin agents cannot set permission modes, hooks or MCP servers. Claude Code ignores those fields, so role limits are enforced by the plugin's hook instead.
