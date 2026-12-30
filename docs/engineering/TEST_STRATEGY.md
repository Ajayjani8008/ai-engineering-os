# ai-engineering-os: test strategy

## What is tested at which level

| Level | Where | Proves | Cost |
|---|---|---|---|
| Policy | `tests/policy.test.mjs` | Which commands and writes are denied, escalated or allowed | Free |
| Lifecycle | `tests/{lifecycle,reviews,verdicts,limits,evidence,lock}.test.mjs` | The real CLI and hook processes enforce every transition, in temporary repositories | Free |
| Structure | `tests/lint-plugin.mjs`, `claude plugin validate --strict` | Fields are supported, references resolve, components load | Free |
| Live session | `tests/live/e2e.sh` | Claude Code fires the hooks with the fields the code relies on | About $0.20 |
| Judgment | `plugins/eos/evals` | Behaviour on eight hard scenarios and three controls, with and without the plugin | See the README |

Deterministic behaviour is tested without a model. Models are used only where the behaviour under test is the model's.

The evaluation includes controls on purpose. A system that challenges everything would score well on hard cases and be useless in practice.

The guard adds about 60 ms per call (five runs, Apple laptop, Node 26, 2026-12-30), mostly Node starting up.

## Failure and abuse cases

Skipped states, stale evidence, failing or missing tests, gates that modify source, weakened gate configuration, reviews by the wrong agent, code changed during review, planted approval text, parallel writers, and destructive commands hidden by quoting.

## Not tested

- Windows and PowerShell commands.
- Fingerprint speed on very large repositories.
- A whole multi-day project run through every phase.
- Whether agents find more defects than a single session would. The evaluation measures judgment on written scenarios, not delivered software.
