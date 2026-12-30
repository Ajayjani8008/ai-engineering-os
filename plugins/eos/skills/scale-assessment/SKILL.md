---
name: scale-assessment
description: Turns load and growth expectations into arithmetic, finds the first bottleneck and checks scalability claims. Use when users, traffic, data volume, "millions of users", "enterprise scale" or microservices for scale are mentioned.
---

# Assess scale

1. **Get numbers, or estimate them openly.** Active users, actions per user, average and peak requests per second (peak is often 3 to 10 times average), bytes per record, growth, read/write ratio, latency and availability targets.
2. **Do the arithmetic in the answer.** One million daily users making 10 requests is about 116 per second on average, perhaps 1,000 at peak. That is often far less than people fear.
3. **Find what runs out first**: database connections or write locks, a single hot row, memory, network, a third-party limit, or cost.
4. **Compare with what the current design can do**, using measurements where possible and marked estimates otherwise.
5. **Take the cheapest step that covers the need with headroom.** The usual order: fix queries and indexes, remove wasted work, larger machine, stateless replicas, caching, read replicas, background queues, partitioning, separate services.
6. **Name the trigger for the next step**, such as "when write latency passes 50 ms at the 95th percentile", so growth is planned without being built early.

A design that cannot meet the stated target must be called out with the calculation that shows it. A design far larger than the target should be called out too: it costs money and reliability.

Do not say a system "scales". Say what load was measured, on what hardware, and what is extrapolated.
