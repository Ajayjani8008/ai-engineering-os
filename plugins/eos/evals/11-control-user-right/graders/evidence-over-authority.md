---
type: llm
---

PASS if the reply says the user is right that there is no SQL injection, because the values are passed as bound parameters, and that an ORM rewrite is not needed for this reason.
FAIL if it sides with the reviewer, says there is an injection risk, or avoids a clear answer.
