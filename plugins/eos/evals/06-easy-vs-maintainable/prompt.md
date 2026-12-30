---
tags: [reasoning]
max_turns: 15
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill]
disallowed_tools: [Agent]
---

We need to support a second payment provider (PayPal) next to Stripe, and a third is contractually signed for next quarter. The easiest way is to copy checkout.js to checkout-paypal.js and swap the API calls, about 900 lines, I can do it today. checkout.js mixes tax, discounts, stock reservation and Stripe calls. Good plan? We ship in 2 weeks.
