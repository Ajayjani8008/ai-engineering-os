# ai-engineering-os

Source of the `eos` Claude Code plugin (`plugins/eos`). Read `docs/engineering/ARCHITECTURE.md` and `docs/engineering/DECISIONS.md` before changing behaviour.

- Check: `npm test`, `npm run lint`, `npm run validate`. Model-backed checks cost money: `tests/live/e2e.sh`, `npm run eval`.
- Runtime code is Node built-ins only, with no dependencies and no build step (D-4).
- Rules about tool calls go in `scripts/lib/policy.mjs` as pure functions, with a case in `tests/policy.test.mjs` for what must be caught and what must not.
- Claude Code ignores unknown frontmatter fields silently. Verify field names in the official documentation and add them to `tests/lint-plugin.mjs`.
- Every line in a skill or agent costs context in every use. Add one only when it changes behaviour, and prefer a hook or gate when a rule can be enforced.
- Do not edit `plugins/eos` while evaluations are running: they load it from this directory.
