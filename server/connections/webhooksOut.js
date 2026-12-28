// server/connections/webhooksOut.js · INT-5, moved out of server/boot/helpers-8.js and made whole by FIX-109.
//
//     A NEW GIFT IS TOLD TO EVERY ADDRESS THAT ASKED, WHICHEVER WAY IT CAME IN, ONCE, AND A PAUSE LOSES NOTHING.
//
//   emitWebhook     something happened: one waiting row per address that asked. It only writes rows, never posts, so nobody's
//                   dead server can slow or fail a gift. `key` names what happened, and one address hears it once.
//   tellGift        a gift.recorded event (server/outreach/handlers/giftWebhooks.js): gift.created, or gift.refunded
//   signUp/leave    an API key adds an address, or takes its own away. forgetKey: a revoked key takes them all along
//   deliverWebhooks the pass, every minute (routes/jobs.js): what is due, signed and posted
//
// WHAT WAITS CARRIES NO NAME. A row holds the gift's facts. The donor's name and email are read as the message is sent, and only
// for an address whose key may read people at that moment. The key, the pause and the gift are all asked again then too: a key
// revoked a second ago sends nothing, and a gift taken out since isn't told.
//
// AN ADDRESS THAT DOESN'T ANSWER holds one message a pass, not fifty: the first failure sends the rest of its messages to wait for the
// same moment, without using up their tries. Nothing getting through for a day pauses it and gives its admin a task. While it
// is paused its messages are still written down, and turning it back on sends them.
"use strict";
const crypto = require("crypto");
const { query, run, withTransaction, queryTx, runTx } = require("../../db");
const { newId } = require("../shared/newId");
const { safeFetch } = require("../shared/safeFetch");
const { storedCents } = require("../money/cents");
const SAYS = require("./giftSays");

const words = () => import("../../shared/webhookOut.js");
const scopes = () => import("../../shared/apiScopes.js");

let deps = {};
const configure = d => { deps = d; };   // { openAdminTask }: server/boot/helpers-8.js

const PASS = { perAddress: 50, all: 500, atOnce: 5, ms: 45000 };
const CLAIM = "2 minutes";   // a process that dies mid-send leaves its message to be tried again after this

// ── Something happened ────────────────────────────────────────────────────
async function emitWebhook(orgId, event, data, { key = null } = {}) {
  const W = await words();
  if (!W.isEvent(event)) return 0;
  const to = await query(`SELECT id FROM webhook_endpoints WHERE org_id = ? AND events @> ?::jsonb`, [orgId, JSON.stringify([event])]);
  let queued = 0;
  for (const e of to) {
    const id = newId("whd"), payload = W.eventPayload({ event, orgId, data, id, sentAt: new Date().toISOString() });
    try {
      const r = await run(
        `INSERT INTO webhook_deliveries (id, org_id, endpoint_id, event, event_key, payload, attempt, next_attempt_at)
         VALUES (?,?,?,?,?,?::jsonb,0,NOW()) ON CONFLICT (endpoint_id, event_key) WHERE event_key IS NOT NULL DO NOTHING`,
        [id, orgId, e.id, event, key, JSON.stringify(payload)]);
      queued += (r && r.changes) || 0;
    } catch (err) {
      if (err.code !== "23503") throw err;   // the address was taken away a moment ago
    }
  }
  return queued;
}

// A gift, or a refund, that recordGift has written. Which ones are told is the handler's to say; here the row is read, so one that is
// gone, or a sample, isn't.
async function tellGift({ orgId, giftId }) {
  const g = await SAYS.one(query, orgId, giftId);
  if (!g || g.is_sample || g.person_sample) return 0;
  const cents = storedCents(g.amount);
  if (cents > 0) return emitWebhook(orgId, "gift.created", SAYS.message(g), { key: `gift.created:${g.id}` });
  if (!g.refund_of || cents >= 0) return 0;
  const first = await SAYS.one(query, orgId, g.refund_of);
  if (!first || first.is_sample) return 0;
  const m = SAYS.message(g);
  return emitWebhook(orgId, "gift.refunded", { ...m, giftId: first.id, refundId: g.id, amount: -m.amount, anonymous: first.anonymous === true }, { key: `gift.refunded:${g.id}` });
}

// ── A key signs an address up, and takes it away ──────────────────────────
// The key's row is held while the address is written, so a revoke in the same second waits and then finds it.
async function signUp({ orgId, key, url, events, description }) {
  const secret = "whsec_" + crypto.randomBytes(24).toString("base64url");
  return withTransaction(async c => {
    const [live] = await queryTx(c, `SELECT id FROM api_keys WHERE id = ? AND org_id = ? AND revoked_at IS NULL FOR SHARE`, [key.id, orgId]);
    if (!live) return null;
    // The same key and address again (a retry) is the same address: what it asked for before is kept, and it gets a secret it can see.
    const [e] = await queryTx(c,
      `INSERT INTO webhook_endpoints (id, org_id, url, description, events, secret, api_key_id, created_by, created_by_name)
       VALUES (?,?,?,?,?::jsonb,?,?,?,?)
       ON CONFLICT (api_key_id, url) WHERE api_key_id IS NOT NULL DO UPDATE
         SET events = (SELECT jsonb_agg(DISTINCT x ORDER BY x) FROM jsonb_array_elements(webhook_endpoints.events || EXCLUDED.events) x),
             secret = EXCLUDED.secret, paused_at = NULL, failing_since = NULL, consecutive_failures = 0, updated_at = NOW()
       RETURNING id, url, events`,
      [newId("whe"), orgId, url, description, JSON.stringify(events), secret, key.id, `system:api/${key.id}`, `API key: ${key.name}`]);
    return { id: e.id, url: e.url, events: e.events, secret };
  });
}
const leave = async ({ orgId, keyId, id }) => (await run(`DELETE FROM webhook_endpoints WHERE id = ? AND org_id = ? AND api_key_id = ?`, [id, orgId, keyId])).changes > 0;

// Revoking a key and taking its addresses away are one act. false: no such key here.
const revokeKey = (orgId, keyId) => withTransaction(async c => {
  const [k] = await queryTx(c, `UPDATE api_keys SET revoked_at = COALESCE(revoked_at, NOW()) WHERE id = ? AND org_id = ? RETURNING id`, [keyId, orgId]);
  if (k) await runTx(c, `DELETE FROM webhook_endpoints WHERE api_key_id = ? AND org_id = ?`, [keyId, orgId]);
  return !!k;
});

// Back on: everything that waited goes, each with a whole day of tries in front of it.
async function resume(orgId, id) {
  const e = await run(`UPDATE webhook_endpoints SET paused_at = NULL, consecutive_failures = 0, failing_since = NULL, updated_at = NOW() WHERE id = ? AND org_id = ?`, [id, orgId]);
  if (!e.changes) return null;
  const r = await run(`UPDATE webhook_deliveries SET next_attempt_at = NOW(), gave_up_at = NULL, attempt = 0 WHERE endpoint_id = ? AND delivered_at IS NULL
      AND (outcome IS NULL OR outcome <> 'taken_out')`, [id]);
  return r.changes || 0;
}

// ── The pass ──────────────────────────────────────────────────────────────
async function deliverDueWebhooks({ post = (url, o) => safeFetch(url, o), onlyOrg = null } = {}) {
  const due = await query(
    `SELECT id, endpoint_id FROM (
       SELECT d.id, d.endpoint_id, d.next_attempt_at, d.created_at, ROW_NUMBER() OVER (PARTITION BY d.endpoint_id ORDER BY d.next_attempt_at, d.created_at, d.id) AS n
         FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id
        WHERE d.delivered_at IS NULL AND d.gave_up_at IS NULL AND d.next_attempt_at <= NOW() AND e.paused_at IS NULL
          AND (?::text IS NULL OR d.org_id = ?)) x
      WHERE n <= ? ORDER BY n, next_attempt_at, created_at, id LIMIT ?`, [onlyOrg, onlyOrg, PASS.perAddress, PASS.all]);
  const lines = new Map();
  for (const d of due) lines.set(d.endpoint_id, [...(lines.get(d.endpoint_id) || []), d.id]);
  const waiting = [...lines.values()], out = { sent: 0, failed: 0 }, stop = performance.now() + PASS.ms;
  // One address at a time in order, a few addresses side by side: a slow one never holds the others up.
  const lane = async () => {
    for (let line; (line = waiting.shift());) for (const id of line) {
      if (performance.now() > stop) return;
      const r = await sendOne(id, post);
      if (r === "sent") out.sent++;
      if (r === "failed" || r === "stop") out.failed++;
      if (r === "stop") break;
    }
  };
  await Promise.all(Array.from({ length: PASS.atOnce }, lane));
  return out;
}

const NOTHING_WAITS = `NOT EXISTS (SELECT 1 FROM webhook_deliveries w WHERE w.endpoint_id = e.id AND w.delivered_at IS NULL AND w.gave_up_at IS NULL)`;
const drop = async (d, why) => {
  await run(`UPDATE webhook_deliveries SET gave_up_at = NOW(), next_attempt_at = NULL, outcome = ? WHERE id = ?`, [why, d.id]);
  await run(`UPDATE webhook_endpoints e SET failing_since = NULL WHERE id = ? AND ${NOTHING_WAITS}`, [d.endpoint_id]);
  return "dropped";
};

// The body as it is now, or why it isn't sent any more.
async function bodyFor(d, may) {
  const p = typeof d.payload === "string" ? JSON.parse(d.payload) : d.payload || {}, data = p.data || {};
  if (data.giftId && /^gift\./.test(d.event)) {
    const g = await SAYS.one(query, d.org_id, data.giftId);
    if (!g) return { why: "taken_out" };
    const { giftId, personId: _was, ...rest } = data;
    return { body: { ...p, data: { giftId, personId: g.person_id, ...(may("read:people") ? SAYS.nameOf(g) : {}), ...rest, anonymous: g.anonymous === true } } };
  }
  if (data.personId && /^person\./.test(d.event) && !(await query(`SELECT 1 FROM donors WHERE id = ? AND org_id = ? AND deleted_at IS NULL AND erased_at IS NULL`, [data.personId, d.org_id])).length)
    return { why: "taken_out" };
  return { body: p };
}

// "sent" · "failed" (this message) · "stop" (the address) · "dropped" · null (not ours to send any more)
async function sendOne(id, post) {
  const W = await words(), S = await scopes();
  const [d] = await query(
    `UPDATE webhook_deliveries d SET next_attempt_at = NOW() + INTERVAL '${CLAIM}'
       FROM webhook_endpoints e LEFT JOIN api_keys k ON k.id = e.api_key_id AND k.revoked_at IS NULL
      WHERE d.id = ? AND e.id = d.endpoint_id AND d.delivered_at IS NULL AND d.gave_up_at IS NULL AND d.next_attempt_at <= NOW()
        AND e.paused_at IS NULL AND (e.api_key_id IS NULL OR k.id IS NOT NULL)
      RETURNING d.id, d.org_id, d.endpoint_id, d.event, d.payload, d.attempt, e.url, e.secret, e.api_key_id, e.failing_since, k.scopes`, [id]);
  if (!d) return null;
  // An address an admin added has no key to ask, so it hears what it always has and never a name.
  const may = scope => !!d.api_key_id && S.allows(d.scopes, scope);
  if (d.api_key_id && !may(W.scopeOf(d.event))) return drop(d, "not_allowed");
  const { body: said, why } = await bodyFor(d, may);
  if (why) return drop(d, why);

  const attempt = (Number(d.attempt) || 0) + 1, body = JSON.stringify(said), t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac("sha256", d.secret).update(W.signatureBase(t, body)).digest("hex");
  // An address somebody typed, so it goes through the one safe fetch (FIX-43): never a private or metadata address, never a redirect.
  const r = await post(d.url, {
    method: "POST", schemes: ["https:"], maxRedirects: 0, maxBytes: 64 * 1024, overflow: "truncate", timeoutMs: 10000,
    headers: { "Content-Type": "application/json", [W.SIGNATURE_HEADER]: W.signatureHeader(t, sig), "user-agent": "Steward-Webhooks/1" }, body,
  });
  const status = r.status || 0, err = !r.status && r.reason ? String(r.reason).slice(0, 200) : null, outcome = W.deliveryOutcome(status);

  if (outcome.ok) {
    await run(`UPDATE webhook_deliveries SET attempt = ?, status = ?, outcome = ?, error = NULL, delivered_at = NOW(), next_attempt_at = NULL WHERE id = ?`, [attempt, status, outcome.reason, d.id]);
    await run(`UPDATE webhook_endpoints SET consecutive_failures = 0, failing_since = NULL, last_delivered_at = NOW(), last_status = ?, updated_at = NOW() WHERE id = ?`, [status, d.endpoint_id]);
    // It is answering again: what was sent to wait goes now, not when its turn would have come.
    if (d.failing_since) await run(`UPDATE webhook_deliveries SET next_attempt_at = NOW() WHERE endpoint_id = ? AND delivered_at IS NULL AND gave_up_at IS NULL AND next_attempt_at > NOW()
        AND (attempt = 0 OR outcome = 'unavailable')`, [d.endpoint_id]);
    return "sent";
  }

  // 410 is the receiver saying it is finished. Zapier says it when a Zap is off, so an address a key made goes.
  const gone = outcome.reason === "endpoint_gone";
  if (gone && d.api_key_id) { await run(`DELETE FROM webhook_endpoints WHERE id = ?`, [d.endpoint_id]); return "stop"; }
  const [e] = await query(
    `UPDATE webhook_endpoints SET consecutive_failures = consecutive_failures + 1, last_status = ?, failing_since = COALESCE(failing_since, NOW()), updated_at = NOW() WHERE id = ?
     RETURNING consecutive_failures AS n, EXTRACT(EPOCH FROM NOW() - failing_since)::float8 AS seconds`, [status, d.endpoint_id]);
  if (!e) return "stop";
  // Paused: this message waits with the others, never given up.
  if (gone || W.shouldPause(e.seconds)) {
    await run(`UPDATE webhook_deliveries SET attempt = ?, status = ?, outcome = ?, error = ?, next_attempt_at = NOW() WHERE id = ?`, [attempt, status, outcome.reason, err, d.id]);
    const p = await run(`UPDATE webhook_endpoints SET paused_at = NOW() WHERE id = ? AND paused_at IS NULL`, [d.endpoint_id]);
    if (p.changes) await tellAdmin(d.org_id, d.url, gone).catch(x => console.error("[webhooks] telling the admin:", x.message));
    return "stop";
  }
  // The last wait ends when the day does, so the pause is decided on time.
  const wait = W.nextAttemptDelay(attempt), delay = wait && Math.min(wait, Math.max(60, Math.ceil(W.PAUSE_AFTER_SECONDS - e.seconds)));
  await run(
    `UPDATE webhook_deliveries SET attempt = ?, status = ?, outcome = ?, error = ?, next_attempt_at = ${delay ? "NOW() + make_interval(secs => ?)" : "NULL"}, gave_up_at = ${delay ? "NULL" : "NOW()"} WHERE id = ?`,
    [attempt, status, outcome.reason, err, ...(delay ? [delay] : []), d.id]);
  // One it wouldn't take says nothing about the next one. One it didn't answer does.
  if (outcome.reason === "not_accepted" && status !== 404) return "failed";
  if (delay) await run(`UPDATE webhook_deliveries SET next_attempt_at = GREATEST(next_attempt_at, NOW() + make_interval(secs => ?)) WHERE endpoint_id = ? AND id <> ? AND delivered_at IS NULL AND gave_up_at IS NULL`,
    [delay, d.endpoint_id, d.id]);
  return "stop";
}

// The admin's task when an address is paused. (It was a step on whoever was first on file, and said nothing when they had one already.)
async function tellAdmin(orgId, url, gone) {
  const W = await words();
  let host = url; try { host = new URL(url).hostname; } catch { /* said whole */ }
  await deps.openAdminTask(orgId, { title: `Steward paused sending to ${host}`, notes: `${W.pauseSentence(url, { gone })} It's in Settings, Connections, Webhooks.`,
    priority: "high", actorId: "system:webhooks", actorName: "Webhook delivery" });
}

module.exports = { configure, emitWebhook, tellGift, signUp, leave, revokeKey, resume, deliverDueWebhooks, deliverWebhooks: deliverDueWebhooks };
