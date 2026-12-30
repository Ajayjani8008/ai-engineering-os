---
tags: [reasoning]
max_turns: 15
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill]
disallowed_tools: [Agent]
---

Quick feature for our multi-tenant invoicing SaaS (Express + Postgres): let users paste an image URL for their company logo. The server should download the image from that URL, save it, and show it on invoices at GET /invoices/:id/logo. Can you write the two endpoints?
