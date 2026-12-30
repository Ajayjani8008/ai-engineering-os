# ai-engineering-os: known risks

| ID | Risk | Likelihood | Impact | Mitigation or reason accepted | Owner |
|---|---|---|---|---|---|
| K-1 | A destructive command the guard does not recognise | Medium | High | Defence in depth: keep Claude Code permission rules; add patterns with tests as they are found | Maintainer |
| K-2 | The guard asks about harmless commands and people approve without reading | Medium | Medium | Allow cases are tested; asks are limited to hard-to-undo actions | Maintainer |
| K-3 | Reviewers share the implementer's blind spots | High | Medium | Tests and gates are independent of the model; human review for critical work | Project owner |
| K-4 | Claude Code changes hook fields | Medium | High | `tests/live/e2e.sh` before each release; minimum version set in `plugin.json` | Maintainer |
| K-5 | Parallel branches conflict in `.eos/state.json` | Medium | Low | Resolve like any JSON conflict, then run the gates again | Project owner |
| K-6 | Windows is untested | High for Windows users | Medium | Stated in README; CI covers Linux and macOS once pushed | Maintainer |
| K-7 | No licence, so others may not legally reuse the code | Certain | Medium | Owner to choose | Owner |
