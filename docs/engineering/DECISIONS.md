# ai-engineering-os: decisions

Newest first. Never rewrite an old entry; add a new one that supersedes it.

## D-9: Verdicts are data, and repeated reviews start from what changed (2026-12-30, accepted)
**Context:** In a real project, wording decided whether a review counted: an approval with a contradictory reason passed, and quoting an earlier verdict turned an approval into a rejection. Every small edit also cost complete new reviews.
**Options:** More wording patterns (never complete); a separate tool for verdicts (plugin agents cannot bring one without an extra server); a JSON line with a list of blocking defects. For cost: let small edits keep an approval (nobody can tell a small edit from a harmless one), or keep the rule and narrow the work.
**Decision:** The JSON line. An unclear one is a rejection until the same reviewer corrects it. Any edit still voids a review, but the next reviewer is told what changed.
**Consequences:** The old line format no longer approves anything. The narrowing is advice to a reviewer, who may still review everything.

## D-8: Core principles are injected at session start (2026-12-30, accepted)
**Context:** In the first evaluation, skills rarely triggered on natural phrasing, and in one case the answer offered a test retry that would hide a race condition.
**Options:** Make skill descriptions more aggressive, which risks process on trivial work; ask users to edit CLAUDE.md, which plugins cannot do for them; inject a short note.
**Decision:** Inject about 130 words from the SessionStart hook in every project.
**Consequences:** A small fixed context cost per session. **Reverse if** the control cases show more ceremony on simple requests.

## D-7: Approvals must be the whole user message (2026-12-30, accepted)
**Context:** Claude Code also fires the prompt hook for subagent reports, scheduled prompts and messages from other sessions.
**Decision:** Only a message that consists entirely of the approval counts. Text containing the phrase does not.
**Consequences:** A scheduled prompt whose entire text is an approval would still count.

## D-6: Fail closed for the guard, open for everything else (2026-12-30, accepted)
**Decision:** The pre-action guard blocks when it cannot run. Other hooks never stop work when they break.
**Consequences:** Without Node, a session with this plugin cannot run commands or edit files until the plugin is disabled.

## D-5: Evidence is tied to file content (2026-12-30, accepted)
**Options:** Commit hashes, which require commits and miss uncommitted work; timestamps, which prove nothing about content; content hashes.
**Decision:** Content hashes computed the way git computes them, so staging and committing do not void evidence. Tasks can declare a scope, so unrelated edits do not void reviews.

## D-4: Node built-ins only (2026-12-30, accepted)
**Options:** Shell with jq (not on every machine, weak parsing), Python (version varies), Node with packages (supply-chain exposure in code that runs on every command).
**Decision:** Node 22 or later, with no dependencies.

## D-3: The orchestrator is a skill, not an agent (2026-12-30, accepted)
**Context:** The brief asks for a central orchestrator. A subagent cannot ask the user questions, starts without the conversation, and has limited nesting depth.
**Decision:** The main conversation orchestrates, using the `orchestrate` skill.
**Consequences:** It triggers by description or by `/eos:orchestrate`.

## D-2: Nine agents and no "engineering director" personas (2026-12-30, accepted)
**Decision:** An agent exists only for independent judgment, different write permissions or parallel work. Each role in the brief maps to one agent, except the orchestrator (D-3).

## D-1: Distribute as a plugin (2026-12-30, accepted)
**Options:** Copy `.claude/` into each project (versions drift), user-level files (cannot be shared), a plugin.
**Decision:** A plugin with a marketplace file in this repository.
**Consequences:** Names are prefixed `eos:`, so they do not collide with existing agents. Some agent fields are unavailable (see ARCHITECTURE.md, Limits).
