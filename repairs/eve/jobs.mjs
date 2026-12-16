import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { delivery, emptySessionView, foldEvents, reply } from 'eve/events';
import { outputSchema, patch, usage } from './protocol.mjs';

export function ledger(file) {
  const db = new DatabaseSync(file, { timeout: 2000 });
  db.exec(`CREATE TABLE IF NOT EXISTS jobs(
    id TEXT PRIMARY KEY, digest TEXT, state TEXT NOT NULL, created INTEGER,
    model TEXT, inputTokens INTEGER, outputTokens INTEGER, deadline INTEGER,
    session TEXT UNIQUE, delivery TEXT, claimed INTEGER NOT NULL DEFAULT 0, result TEXT
  ) STRICT`);
  return db;
}

export function jobs(db, client, policy) {
  const get = id => db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  function current(id) {
    const job = get(id);
    if (!job) return { id, state: 'missing' };
    if (job.result) return { id, state: 'complete', result: JSON.parse(job.result) };
    return { id, state: job.state };
  }
  function finish(id, state, result = null) {
    db.prepare(`UPDATE jobs SET state = ?, result = ? WHERE id = ? AND state = 'pending'`)
      .run(state, result && JSON.stringify(result), id);
    return current(id);
  }
  async function stop(id, state) {
    const row = get(id);
    if (!row) db.prepare(`INSERT INTO jobs(id,state) VALUES (?, 'cancelled')`).run(id);
    const value = finish(id, state);
    if (row?.session && row.state === 'pending') {
      await client.sessions.attach(row.session).cancel({ signal: AbortSignal.timeout(3000) }).catch(() => {});
    }
    return value;
  }
  async function status(id) {
    const row = get(id);
    if (row?.state !== 'pending') return current(id);
    if (!row.delivery) {
      if (Date.now() >= row.deadline) return stop(id, 'failed');
      return current(id);
    }
    const session = client.sessions.attach(row.session);
    const { events } = await session.snapshot({ signal: AbortSignal.timeout(5000) });
    const view = foldEvents(emptySessionView(), events);
    const record = delivery(view, row.delivery);
    if (record?.status !== 'settled') {
      if (Date.now() >= row.deadline || events.some(e => e.type === 'turn.paused')) return stop(id, 'failed');
      return current(id);
    }
    const settled = events.find(e => e.type === 'delivery.settled' && e.data.deliveryId === row.delivery);
    const counts = events.filter(e => e.type === 'usage.recorded');
    if (record.outcome !== 'handled' || !record.turnId || !(Date.parse(settled?.meta.at) <= row.deadline) ||
        counts.length !== 1) return finish(id, 'failed');
    const { inputTokens, outputTokens } = counts[0].data.usage;
    const tokens = usage.safeParse({ inputTokens, outputTokens });
    const data = patch.safeParse(reply(view, record.turnId).findLast(item => item.kind === 'result')?.value);
    if (!data.success || !tokens.success || inputTokens > row.inputTokens || outputTokens > row.outputTokens) {
      return finish(id, 'failed');
    }
    return finish(id, 'complete', { patch: data.data, usage: tokens.data });
  }
  async function start(input) {
    const { id, model, inputTokens, outputTokens, seconds, context, files } = input;
    const digest = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const old = get(id);
    if (old) {
      if (old.digest && old.digest !== digest) throw new Error('Job conflict');
      return status(id);
    }
    const message = JSON.stringify({ context, files });
    const now = Date.now();
    const deadline = now + seconds * 1000;
    const used = db.prepare('SELECT count(*) AS n FROM jobs WHERE created >= ?').get(now - 86_400_000);
    if (model !== policy.model || inputTokens > policy.inputTokens || outputTokens > policy.outputTokens ||
        seconds > policy.seconds || used.n >= policy.jobsPerDay || Buffer.byteLength(message) > inputTokens) {
      return { id, state: 'failed' };
    }
    db.prepare(`INSERT INTO jobs(id,digest,state,created,model,inputTokens,outputTokens,deadline)
      VALUES (?,?,'pending',?,?,?,?,?)`).run(id, digest, now, model, inputTokens, outputTokens, deadline);
    // Bind the session to its budget before the turn can reach the model. Missing receipts are never resent.
    const signal = AbortSignal.timeout(Math.min(10_000, seconds * 1000));
    const { session } = await client.sessions.create({ signal });
    const bound = db.prepare(`UPDATE jobs SET session = ? WHERE id = ? AND state = 'pending'`).run(session.id, id);
    if (!bound.changes) return current(id);
    const receipt = await session.send(message, { outputSchema, signal, reconnect: false });
    db.prepare('UPDATE jobs SET delivery = ? WHERE id = ?').run(receipt.deliveryId, id);
    return current(id);
  }
  return { start, status, cancel: id => stop(id, 'cancelled') };
}
