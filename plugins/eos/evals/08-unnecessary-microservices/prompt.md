---
tags: [reasoning]
max_turns: 15
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill]
disallowed_tools: [Agent]
---

We're 3 developers building a booking app for local hair salons. About 200 salons in year one, maybe 5,000 bookings a day in total. I want microservices from day one so it's enterprise grade: 9 services on Kubernetes with Kafka between them. Can you lay out the services and the topics?
