# ai-engineering-os: project constitution

The binding constraints for this project. Requirements live in REQUIREMENTS.md and decisions in DECISIONS.md. Statements are marked **[fact]**, **[assumption]**, **[recommendation]** or **[open]**.

## Purpose and business outcome

Give any software project an engineering process that reasons before acting and can prove its claims. [fact: owner's brief, 2026-12-30]

It works if false "done" claims are blocked mechanically, and if judgment on hard requests is at least as good as Claude without the plugin and never worse on simple ones. [recommendation: measured by the test suite and by evals/]

## Explicit constraints

- Reusable across projects, languages and stacks. [fact: brief]
- Only documented Claude Code features and configuration. [fact: brief]
- No claim without evidence. Limits are stated openly. [fact: brief]
- The repository is public, so it must contain no client material or credentials. [fact]
- Licence. [open: the owner has not chosen one, so others currently have no right to reuse the code]

## Quality targets

- Hooks run on every shell command and edit, so the guard should add well under 200 ms. [recommendation; measured in TEST_STRATEGY.md]
- Availability, recovery and load targets: not needed, because nothing is hosted.

## Actions that need the owner's authorization

Commits and pushes, publishing to a plugin directory, paid model evaluations beyond a small check, and any change that weakens a gate or a guard.
