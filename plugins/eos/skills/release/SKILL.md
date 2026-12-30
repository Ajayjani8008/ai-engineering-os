---
name: release
description: Assesses whether the project or a task is ready for production, from recorded evidence. Use when asked if something is ready to ship, release or deploy.
---

# Assess release readiness

1. In a project with an `.eos/` ledger, run:

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/eos.mjs" check`

   Every line it prints is a real gap. Close it with work, not by editing records. Without a ledger, gather the same evidence by hand: run the tests, read the change, and check each requirement.
2. Check what no tool can:
   - Can this be rolled back, including its data changes?
   - Would someone notice within minutes if it broke, and know what to do?
   - Which configuration, secrets, migrations or third-party settings must exist first?
   - What is untested, and how bad would it be?
3. Answer first: **ready**, **ready with accepted risks** (list them for the user to accept), or **not ready** (list what is missing). Then give the evidence.

Deployment is the user's decision. With a ledger, they authorize it by typing `eos approve deploy T-<number>` as a message on its own. Never ask them to approve work that has open blockers. "Deployed" is true only after the deployed version has been observed working.
