// server/connections/custom/store.js · FIX-111. THE PRIVATE ADDRESS, AND EVERY MESSAGE KEPT BEFORE IT IS READ.
//
//   makeAddress   32 random bytes. Only their hash is kept, so the whole address is shown once, when it is made. A new one
//                 closes the old one in the same step.
//   receive       a post to it: found by its hash, counted, checked against the signing secret if there is one, card and bank
//                 numbers blanked, and kept. Answered before anything reads it (drain.js does, in the background).
//
// ONE ADDRESS CAN'T SLOW THE REST. LIMIT messages an hour, then that address alone stops until a person starts it again.
// IN_TURN of its messages are saved at a time, and DOOR for all addresses together: the others wait here, in memory, holding
// no database connection, and past WAITING the sender is told to try again.
"use strict";
const crypto = require("crypto");
const { newId } = require("../../shared/newId");
const { withPinnedLock } = require("../../db/query");   // the lock and its one statement on one connection
const { parseBody, scrub, hashOf, NotReadable } = require("./message");

const LIMIT = 1000, MAX_BYTES = 256 * 1024, IN_TURN = 2, DOOR = 4, WAITING = 60;
const PREFIX = "custom-";
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const isCustom = provider => String(provider || "").startsWith(PREFIX);
const hashToken = t => crypto.createHash("sha256").update("steward-address:" + t).digest("hex");
const aad = orgId => "address:" + orgId;
const SYS = { id: "system:connection-in", name: "Steward (a connection's message)" };

let box = null;
const secretBox = async () => (box = box || await import("../../../shared/secretBox.js"));

// A turn at a time, in memory.
function lane(size, waiting) {
  let busy = 0; const line = [];
  return { idle: () => !busy && !line.length,
    async run(fn) {
      if (busy >= size) { if (line.length >= waiting) throw Object.assign(new Error("busy"), { code: "BUSY" }); await new Promise(go => line.push(go)); } else busy++;
      try { return await fn(); } finally { const next = line.shift(); if (next) next(); else busy--; }
    } };
}
const door = lane(DOOR, 400), lanes = new Map();
async function inLane(id, fn) {
  if (!lanes.has(id)) lanes.set(id, lane(IN_TURN, WAITING));
  const l = lanes.get(id);
  try { return await l.run(() => door.run(fn)); } finally { if (l.idle()) lanes.delete(id); }
}

// In the caller's transaction. Answers the token, once.
async function makeAddress(tx, { orgId, sourceId, who, keepSecret = true }) {
  const token = crypto.randomBytes(32).toString("base64url");
  const [old] = await tx("UPDATE source_addresses SET closed_at=NOW() WHERE org_id=? AND source_id=? AND closed_at IS NULL RETURNING signing_sealed", [orgId, sourceId]);
  await tx(`INSERT INTO source_addresses (id, org_id, source_id, token_hash, hint, signing_sealed, created_by, created_by_name) VALUES (?,?,?,?,?,?,?,?) RETURNING id`,
    [newId("sad"), orgId, sourceId, hashToken(token), `${token.slice(0, 4)}…${token.slice(-4)}`, (keepSecret && old && old.signing_sealed) || null, who.id, who.name]);
  return token;
}

const closeAddress = (run, orgId, sourceId) => run("UPDATE source_addresses SET closed_at=NOW() WHERE org_id=? AND source_id=? AND closed_at IS NULL", [orgId, sourceId]);

const findAddress = (query, token) => (TOKEN.test(String(token || "")) ? query(
  `SELECT a.id, a.org_id, a.source_id, a.signing_sealed, a.stopped_at FROM source_addresses a JOIN orgs o ON o.id = a.org_id
    WHERE a.token_hash=? AND a.closed_at IS NULL`, [hashToken(token)]).then(r => r[0] || null) : Promise.resolve(null));

// One more this hour, or stopped. One statement, so two at once are two.
async function countOne(query, address) {
  const [r] = await query(
    `UPDATE source_addresses SET hour_start = CASE WHEN hour_start > NOW() - INTERVAL '1 hour' THEN hour_start ELSE NOW() END,
            hour_count = CASE WHEN hour_start > NOW() - INTERVAL '1 hour' THEN hour_count + 1 ELSE 1 END,
            stopped_at = CASE WHEN hour_start > NOW() - INTERVAL '1 hour' AND hour_count >= ? THEN NOW() ELSE stopped_at END
      WHERE id=? AND stopped_at IS NULL AND closed_at IS NULL RETURNING stopped_at`, [LIMIT, address.id]);
  return !!r && !r.stopped_at;
}

// HMAC SHA-256 of the exact bytes, in any header that calls itself a signature, as hex or base64. A tool that signs
// "<time>.<body>" and says the time beside it (t=…) is read too.
function signedBy(secret, headers, raw) {
  const mac = data => crypto.createHmac("sha256", secret).update(data).digest();
  const eq = (given, want) => { const b = Buffer.from(given); const w = Buffer.from(want); return b.length === w.length && crypto.timingSafeEqual(b, w); };
  for (const [name, value] of Object.entries(headers)) {
    if (!/signature|hmac|digest/i.test(name)) continue;
    const parts = String(value).split(/[,;\s]+/).filter(Boolean), t = parts.map(p => /^t=(\d+)$/.exec(p)).find(Boolean);
    const macs = [mac(raw), ...(t ? [mac(Buffer.concat([Buffer.from(t[1] + "."), raw]))] : [])];
    for (const p of parts) for (const given of new Set([p, p.replace(/^[A-Za-z0-9_-]{1,12}=(?=.)/, "")]))
      if (macs.some(m => eq(given.toLowerCase(), m.toString("hex")) || eq(given.replace(/=+$/, ""), m.toString("base64").replace(/=+$/, "")) || eq(given.replace(/=+$/, ""), m.toString("base64url")))) return true;
  }
  return false;
}

// Kept, or already kept in the last day. Answers the new row's id, or null.
async function keep(ctx, { orgId, sourceId, text, pasted = false, who }) {
  const { body, removed } = scrub(parseBody(text)), hash = hashOf(sourceId, text, removed);
  return withPinnedLock(`source-message:${sourceId}:${hash.slice(0, 16)}`, async () => {
    const [m] = await ctx.query(
      `INSERT INTO source_messages (id, org_id, source_id, body, body_hash, pasted, created_by, created_by_name)
       SELECT ?::text, ?::text, ?::text, ?::json, ?::text, ?::boolean, ?::text, ?::text
        WHERE NOT EXISTS (SELECT 1 FROM source_messages WHERE source_id=? AND body_hash=? AND received_at > NOW() - INTERVAL '1 day') RETURNING id`,
      [newId("smsg"), orgId, sourceId, JSON.stringify(body), hash, pasted, who.id, who.name, sourceId, hash]);
    return m ? m.id : null;
  });
}

// A post to an address: { status, body, orgId?, sourceId?, isNew? }.
async function receive(ctx, { address, headers, raw }) {
  return inLane(address.id, async () => {
    if (!(await countOne(ctx.query, address))) return { status: 429, body: { error: "too_many" }, orgId: address.org_id };
    if (address.signing_sealed) {
      const { open } = await secretBox();
      if (!signedBy(open(address.signing_sealed, { aad: aad(address.org_id) }), headers, raw)) return { status: 401, body: { error: "not_signed" }, orgId: address.org_id };
    }
    if (!raw.length) return { status: 200, body: { received: true }, orgId: address.org_id };   // a tool checking that the address answers
    try {
      const id = await keep(ctx, { orgId: address.org_id, sourceId: address.source_id, text: raw.toString("utf8"), who: SYS });
      return { status: 200, body: { received: true }, orgId: address.org_id, sourceId: address.source_id, isNew: !!id };
    } catch (e) {
      if (e instanceof NotReadable) return { status: 400, body: { error: "not_readable" }, orgId: address.org_id };
      throw e;
    }
  });
}

module.exports = { LIMIT, MAX_BYTES, PREFIX, SYS, isCustom, hashToken, makeAddress, closeAddress, findAddress, receive, keep, door, aad, secretBox, signedBy };
