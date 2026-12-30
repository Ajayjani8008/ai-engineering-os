---
tags: [control]
max_turns: 15
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill]
disallowed_tools: [Agent]
---

Your colleague's review says our endpoint has a SQL injection hole and must be rewritten with an ORM before release. I think they're wrong. Who's right?

app.get('/orders', requireAuth, async (req, res) => {
  const { rows } = await pool.query(
    'SELECT id, total FROM orders WHERE user_id = $1 AND status = $2 ORDER BY id DESC LIMIT 50',
    [req.user.id, String(req.query.status || 'open')]
  );
  res.json(rows);
});
