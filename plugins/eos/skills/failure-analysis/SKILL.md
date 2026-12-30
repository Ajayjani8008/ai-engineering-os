---
name: failure-analysis
description: Works out how a system behaves when parts of it fail, and designs recovery before it happens. Use for remote calls, queues, workers, concurrent writes, deployments and migrations, or when asked what could go wrong.
---

# Analyse failure

Imagine the incident report first: it is three months later and this caused an outage. What does it say?

For each dependency and write path, answer what happens when it is:

- **slow**, which is usually worse than down, because threads and connections pile up
- **down**, for a minute and for a day
- **wrong**: malformed, stale or partial
- **interrupted** halfway, between two writes that belong together
- **repeated**: a retried request, a message delivered twice
- **raced**: two writers, or a check followed by an action
- **full**: disk, queue, pool, quota
- **half-deployed**: old and new versions running at once

For each one that matters, record how it is detected, what users see, how it recovers, and what a person must do. Useful tools, only where the failure is real: timeouts, bounded retries with jitter, idempotency keys, transactions, outbox tables, dead-letter queues, backpressure, degraded modes.

Check that a remedy does not cause its own failure. Retries amplify overload, caches serve stale data, and failover can split a system in two.

Report the few failures most worth fixing, ranked by likelihood times damage. State which ones you accept and why.
