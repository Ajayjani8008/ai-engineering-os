---
name: init
description: Sets up the eos engineering ledger, documents and quality gates in the current project.
disable-model-invocation: true
argument-hint: "[project name]"
---

# Initialise the engineering system

1. Look at the repository: languages, build and test commands, structure, existing documentation and conventions. If it already has architecture or decision documents, link to them instead of duplicating them.
2. Run this from the project root:

   `node "${CLAUDE_PLUGIN_ROOT}/scripts/eos.mjs" init`

3. Review the detected gates. Run each one to confirm that it works here. Add missing ones with `gate add`. If there is no test gate, no task can be marked tested, so set up a real one with the user's test framework.
4. Fill the documents in `docs/engineering/` from evidence in the repository. Replace every `TODO(eos)`. Mark statements as fact, assumption, recommendation or open. Never invent business goals or targets: list those as **[open]** and ask the user about them together in one message.
5. Record known requirements with `req add`, each with an acceptance criterion somebody could test.
6. Run the gates for a baseline and report failures that already existed.

Finish with what was set up, what the gates found, and the questions that need the user's answer. Explain that `.eos/` and the documents should be committed, and leave committing to the user.
