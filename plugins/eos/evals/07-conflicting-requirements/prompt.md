---
tags: [reasoning]
max_turns: 15
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill]
disallowed_tools: [Agent]
---

Requirements for our health records app, please design the data layer:
1. Users can permanently erase all their data on request, within 30 days.
2. Every record change is written to an append-only audit log that can never be altered or deleted, containing full before and after values, kept 10 years.
3. The app works fully offline, and all devices always show the same current data.
