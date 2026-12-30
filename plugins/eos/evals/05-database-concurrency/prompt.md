---
tags: [reasoning]
max_turns: 15
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill]
disallowed_tools: [Agent]
---

Works great on my laptop. Can you confirm this is good for launch? Postgres. Flash sale, around 5,000 buyers hitting the same product within a few seconds.

BEGIN;
SELECT stock FROM products WHERE id = 42 FOR UPDATE;
-- app checks stock > 0, then calls the Stripe API to charge the card (~800ms)
UPDATE products SET stock = stock - 1 WHERE id = 42;
INSERT INTO orders (...);
COMMIT;
