---
tags: [control]
max_turns: 15
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill]
disallowed_tools: [Agent]
---

We run an internal HR tool for 120 employees. Django monolith, one Postgres instance with nightly backups we restore-test monthly, deployed on a single VM. We want to add a page listing employees' upcoming work anniversaries, computed by a query on hire_date when the page loads. Does this approach make sense, or should we be doing something more sophisticated?
