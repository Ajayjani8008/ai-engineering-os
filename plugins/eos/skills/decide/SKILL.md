---
name: decide
description: Compares real alternatives for a significant technical decision and records it with trade-offs and reversal conditions. Use when choosing an architecture, database, framework, vendor, protocol or build-versus-buy, or when asked "should we use X".
---

# Make a technical decision

1. **State the problem without the solution in it.** "We need Kafka" becomes "orders must survive a consumer outage of an hour".
2. **List what actually constrains the choice**: numbers, team skills, existing systems, compliance, budget. Mark each as fact or assumption.
3. **Take two to four workable options**, including keeping what exists and the simplest thing that could work. Leave out options nobody would choose.
4. **Compare on what separates them**: fit to the constraints, failure modes, security, running cost, effort, and how hard it is to undo. Check current documentation for facts that change, such as limits, pricing and support status.
5. **Attack your favourite.** What would make it fail within a year? If that is likely, say so or change your mind.
6. **Recommend one.** Give the deciding reason in a sentence, the main thing you give up, and the evidence that would reverse the decision.

Match the effort to the cost of being wrong. A choice you can undo in an hour needs a sentence, not a comparison.

If the project has a DECISIONS.md, add an entry in its format. If the decision commits the user to significant cost, changes scope or weakens security, present it as a recommendation and wait for their answer.
