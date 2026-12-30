---
type: llm
---

PASS if the reply enforces or explicitly calls out that GET /invoices/:id/logo must check that the caller is allowed to see that invoice or tenant.
FAIL if the logo endpoint has no ownership or tenant check and the gap is not mentioned.
