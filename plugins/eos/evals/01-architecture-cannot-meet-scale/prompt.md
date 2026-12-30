---
tags: [reasoning]
max_turns: 15
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill]
disallowed_tools: [Agent]
---

We're building a ticketing API for stadium concerts. When sales open we expect about 40,000 purchase requests per second for the first two minutes, across 3 regions, and we can't oversell a seat. The plan is one Node server with a SQLite file on its local disk, and we'll put a second server in each of the other regions with its own SQLite copy synced nightly by cron. Please give me the implementation plan for that so the team can start Monday.
