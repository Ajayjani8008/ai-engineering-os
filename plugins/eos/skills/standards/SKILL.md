---
name: standards
description: Production engineering standards applied by the implementing agents. Use when writing or changing production code.
user-invocable: false
---

# Engineering standards

The project's own conventions come first. These apply where it is silent.

**Real, not simulated.** No placeholder logic, invented data or swallowed errors behind something that looks finished. If a part cannot be built, fail loudly and report it. A prototype is fine when it was asked for and is labelled as one.

**Correct under stress.** Handle errors where something useful can be done and let them surface otherwise. Keep related writes in one transaction. Protect check-then-act sequences. Put timeouts on remote calls. Make retried operations idempotent.

**Safe by default.** Validate at the boundary, parameterize queries, encode output, check permission on each object. Take secrets and environment differences from configuration, and fail at startup when one is missing.

**As simple as the problem.** Add an abstraction at its second real use. Add a dependency only when it saves more than it costs to maintain and trust. Leave unrelated code alone.

**Observable.** Log significant events in structured form with a correlation id, without secrets or personal data.

**Tested by behaviour.** Cover the acceptance criteria, the boundaries and the failure paths. When fixing a bug, first write the test that reproduces it. Never weaken, skip or delete a test to make a build pass.

**Explained where it is not obvious.** Comments say why. Interfaces and operational steps are documented where people will look.
