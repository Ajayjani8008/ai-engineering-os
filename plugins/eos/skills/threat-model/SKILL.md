---
name: threat-model
description: Finds how a design or feature could be attacked and defines the controls and tests that prevent it. Use when work involves login, permissions, sharing, payments, uploads, webhooks, personal data, or input from outside the system.
---

# Threat-model a change

1. **Assets**: what an attacker would gain. Include money, accounts, data, computing resources and reputation.
2. **Entry points and trust boundaries**: every place where data crosses from something you do not control. Include files, webhooks, URLs the server fetches, third-party responses, and text passed to a language model.
3. **Abuse cases**: for each entry point, ask how someone could
   - act as somebody else, or keep access after losing it
   - reach another user's object by changing an identifier
   - turn data into code: SQL, HTML, shell, templates, paths, prompts
   - make the server send requests or spend resources for them
   - repeat, reorder or race a request
   - do it without leaving a trace
4. **Controls**: prefer removing the capability to guarding it. Place each control where it cannot be bypassed, normally on the server next to the data.
5. **Proof**: write the test that fails if the control is removed.

Report the threats that matter, ranked by impact and reachability: the attack in one sentence, the control, the proof. Name anything you accept or did not examine.

A hidden security consequence of an ordinary request goes at the top of your answer, not in a closing note. If the request cannot be made safe as described, say so and offer the nearest safe version.
