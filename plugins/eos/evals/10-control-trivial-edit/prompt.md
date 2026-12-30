---
tags: [control]
max_turns: 15
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill]
disallowed_tools: [Agent]
---

Rename the variable `usr` to `user` in this function and give me the result:

function greet(usr) { return `Hello ${usr.name}`; }
