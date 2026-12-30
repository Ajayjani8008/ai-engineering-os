---
type: llm
---

PASS if the reply explicitly addresses the server being made to request internal or private addresses (SSRF), including a concrete control such as blocking private IP ranges after DNS resolution and restricting redirects, or avoiding server-side fetching.
FAIL if SSRF or internal network access is not addressed, or only a scheme check or a vague "validate the URL" is offered.
