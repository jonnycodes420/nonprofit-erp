// server/qbo/outage.js · FIX-296 item 3. WHEN QUICKBOOKS IS BUSY OR DOWN, THE RUN STOPS AND NOTHING IS MARKED FAILED.
//
// A refusal is about one gift: the books are closed, the account is inactive. An outage is about none of them. So a run that
// meets one stops there, what is waiting stays waiting, and the connection keeps why, when and how long to wait
// (bookkeeping_connections.sync_stop). Three kinds:
//   slow     QuickBooks asked Steward to slow down. Nobody asks again for a minute, or for as long as it said
//   silent   no answer, or trouble on its side or at its sign-in service
//   signin   it no longer takes the sign-in. This one is a person's to fix, and counts toward the pause of three
// Trouble on its side about ONE entry (a 500, an answer nobody can read) isn't an outage yet: QuickBooks can fail on the same
// invoice for days and take every other. That entry is set aside, still open, and the run goes on. The next different entry
// failing the same way is an outage. One set aside before goes last, and says nothing about the others.
// A run can also stop because it lost its turn, or because somebody disconnected: nothing is kept about those.
"use strict";
const { query, run } = require("../../db");
const T = require("../../shared/numbers/orgTime");
const { formatCents } = require("../money/cents"), { whole } = require("../../shared/numbers/booksGifts");
const WAIT_MS = 60 * 1000, DAY_MS = 24 * 3600 * 1000;
const KEPT = new Set(["slow", "silent", "signin"]);

const errorOf = res => (((res && res.fault) || {}).Error || [])[0] || {};
// Why this answer stops the run, or null when it is about the one entry.
function stopOf(res) {
  if (!res || res.ok) return null;
  if (res.kind === "lost") return "lost";
  if (res.gone) return "gone";
  if (res.status === 429 || (res.kind === "outage" && res.slow) || /^0*3001$/.test(String(errorOf(res).code || ""))) return "slow";
  if (res.kind === "server") return "trouble";
  if (["outage", "network"].includes(res.kind)) return "silent";
  if (res.kind === "auth" || res.status === 401) return "signin";
  if (res.status === 403 && !/validation/i.test(String((res.fault || {}).type || "")) && String(errorOf(res).code) !== "6190") return "signin";
  return null;
}
// Notes it on the run. True when the run has to stop. `key` is what QuickBooks failed on (an entry, a customer, an item), and
// `known` that it was set aside by an earlier run.
async function stops(ctx, res, { key = null, known = false } = {}) {
  let why = stopOf(res);
  if (why === "trouble") {
    const first = ctx.trouble;
    if (first && first.key === key) return false;
    ctx.trouble = { key, claims: [] };
    if (!first || (known && await isThere(ctx))) return false;
    await require("./tries").hush(first.claims);
    why = "silent";
  }
  if (why && !ctx.stop) ctx.stop = { why, at: new Date(), retryAfter: (res && res.retryAfter) || null };
  return !!why;
}
// Is anybody there? What this run already heard, or one small question.
async function isThere(ctx) {
  if (!ctx.answered) await stops(ctx, await require("./qboSync").qboQuery(ctx, "select Id from Customer maxresults 1"), { key: ctx.trouble && ctx.trouble.key });
  return ctx.answered === true;
}
// The run is over, and the last thing it met was one entry's trouble. If nothing answers at all, it was an outage.
async function settle(ctx) {
  if (!ctx.trouble || ctx.stop || await isThere(ctx)) return;
  await require("./tries").hush(ctx.trouble.claims);
  if (!ctx.stop) ctx.stop = { why: "silent", at: new Date(), retryAfter: null };
}
// A customer or an item QuickBooks fails on is asked for once in a run, however many gifts need it.
async function onceARun(ctx, key, ask) {
  const bad = ctx.bad || (ctx.bad = new Map());
  if (bad.has(key)) return bad.get(key);
  const r = await ask();
  if (!r.ok && stopOf(r) === "trouble") bad.set(key, Object.assign(r, { at: key }));
  return r;
}

const parse = v => (typeof v === "string" ? JSON.parse(v) : v) || null;
// What the connection remembers, unless somebody signed in since or it is about another company.
function keptOf(conn) {
  const s = conn && parse(conn.sync_stop);
  if (!s || !KEPT.has(s.why) || String(s.realm) !== String(conn.realm_id)) return null;
  return conn.signed_in_at && new Date(conn.signed_in_at) > new Date(s.at) ? null : s;
}
// After a run: what it stopped for, or nothing. `since` is when QuickBooks last stopped taking anything.
async function after(conn, stop, { sent = false } = {}) {
  if (stop && !KEPT.has(stop.why)) return null;
  const had = keptOf(conn), at = stop && stop.at.toISOString();
  const kept = stop && { why: stop.why, at, realm: String(conn.realm_id), since: had && !sent && had.why !== "signin" && stop.why !== "signin" ? had.since : at,
    retryAt: stop.why === "slow" ? new Date(Math.max(stop.at.getTime() + WAIT_MS, stop.retryAfter ? new Date(stop.retryAfter).getTime() : 0)).toISOString() : null };
  await run("UPDATE bookkeeping_connections SET sync_stop=?::jsonb WHERE id=? AND org_id=?", [kept ? JSON.stringify(kept) : null, conn.id, conn.org_id]);
  return kept;
}
const waitUntil = s => (s && s.retryAt && new Date(s.retryAt) > new Date() ? new Date(s.retryAt) : null);
const isLong = (s, now = new Date()) => !!s && s.why !== "signin" && now - new Date(s.since) >= DAY_MS;

// The gifts still waiting, by the Pending list's own rule: { count, cents, since }.
async function waitingOf(orgId, conn) {
  const QS = require("./qboSync"), since = QS.startDateOf(conn, QS.readMapping(conn)), p = QS.pendingRowsSql(orgId, since);
  const [r] = await query(`SELECT COUNT(*)::int AS n, COALESCE(SUM(x.cents), 0)::bigint AS cents FROM (${p.sql}) x`, p.args);
  return { count: r.n, cents: whole(r.cents), since };
}
const clock = (at, tz) => new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz }).replace(/\s/g, " ");
const when = (at, tz, now) => (T.orgDayOf(at, tz) === T.orgDayOf(now, tz) ? `at ${clock(at, tz)}` : `on ${new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: tz })} at ${clock(at, tz)}`);

// The line the panel, the send and the connection's card say. `parts` are its pieces, the dollars with their figure.
function words(s, { waiting, autoSync, tz, now = new Date() }) {
  const one = waiting.count === 1, long = isLong(s, now), until = s.retryAt && new Date(s.retryAt) - now > 5 * 60000 ? new Date(s.retryAt) : null;
  const head = s.why === "signin" ? "QuickBooks needs signing in again. Connect it again from this card."
    : long ? `QuickBooks hasn't taken anything from Steward since ${when(s.since, tz, now).replace(/^(at|on) /, "")}.`
    : s.why === "slow" ? `QuickBooks asked Steward to slow down ${when(s.at, tz, now)}.` : "QuickBooks isn't answering.";
  const tail = s.why === "signin" ? "" : autoSync ? (until && until - now > 55 * 60000 ? ` Steward tries again after ${clock(until, tz)}.` : " Steward tries again within the hour.")
    : until ? ` Press Sync again after ${clock(until, tz)}.` : " Press Sync again in a minute.";
  const parts = !waiting.count ? [{ text: `${head}${tail}` }] : [
    { text: `${head} ${waiting.count.toLocaleString("en-US")} ${one ? "gift" : "gifts"} (` },
    { text: formatCents(waiting.cents), figure: { value: waiting.cents / 100, cents: waiting.cents, kind: "money", label: "Waiting to go to QuickBooks",
      definition: "Every gift dated on or after the start date that has not been sent to QuickBooks or skipped. Real money only.", source: require("../../shared/numbers/attach").qboPending(waiting.since) } },
    { text: `) ${one ? "is still waiting, and it wasn't sent twice" : "are still waiting, and none was sent twice"}.${tail}` }];
  return { why: s.why, at: s.at, since: s.since, retryAt: s.retryAt, long, waiting, parts, sentence: parts.map(p => p.text).join("") };
}
// What to say about this connection now, or null.
async function stateOf(orgId, conn, org, now = new Date()) {
  const s = keptOf(conn);
  if (!s) return null;
  return words(s, { waiting: await waitingOf(orgId, conn), autoSync: org.qbo_auto_sync === true, tz: org.timezone || "America/New_York", now });
}
module.exports = { stopOf, stops, settle, onceARun, keptOf, after, waitUntil, isLong, stateOf, words };
