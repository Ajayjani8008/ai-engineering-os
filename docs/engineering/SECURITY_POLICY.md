# ai-engineering-os: security policy

## Assets and trust boundaries

The plugin runs with the user's own permissions on every command and edit, so its code is the main asset. Untrusted input: shell commands and file content proposed by the model, agent reports, file names in repositories, and `.eos/config.json` in a cloned repository.

## Authentication and authorization

No accounts. Authority comes from Claude Code: the agent type and the user's prompt arrive in hook input. Destructive and external actions are escalated to the user through the normal permission prompt.

## Data and secrets

No network access and no telemetry. Gate output is shown but not stored, because logs can contain sensitive data.

## Threats and controls

| Threat | Control | Proof |
|---|---|---|
| Destructive command hidden in quotes, substitutions or `bash -c` | Command splitter in `policy.mjs` | `tests/policy.test.mjs`, deny and ask cases |
| Model marks its own work as reviewed | Only hook-reported reviewer types are recorded | "only the three reviewer agents can produce reviews" |
| Approval text planted in a report or file | Approval must be the entire message | "full path to deployed" test |
| Evidence typed into the ledger | Direct writes denied; shell access escalated | policy tests and `tests/live/e2e.sh` |
| Path tricks through session or agent ids | Ids reduced to safe characters | `runtimeFile` in `state.mjs`; no dedicated test |
| Malicious gate command in a cloned repository | Gates run only when asked, as with any project's test script | Accepted: review `.eos/config.json` before running gates in a repository you do not trust |
| Compromised dependency or CI action | No dependencies; actions pinned to commits | `package.json`, `ci.yml` |

Report vulnerabilities privately to the repository owner.
