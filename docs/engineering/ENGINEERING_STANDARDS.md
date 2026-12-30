# ai-engineering-os: engineering standards

## Conventions

- ES modules, Node built-ins, no build step. Decisions are pure functions in `lib/`; input and output stay in the two entry points.
- Errors shown to users say what is wrong and what to do next.
- Never print or store a detected secret, only its kind and file.
- Instructions to models are short, state the reason when it is not obvious, and avoid absolute words unless a rule really has no exception.

## Enforced by gates

| Rule | Gate |
|---|---|
| Behaviour of policy, ledger and hooks | `test` |
| Supported frontmatter, valid references, preloadable skills | `lint` |
| Manifests, hooks and components load | `plugin-validate` |
| No credentials in the repository | `secrets` |
