// server/connections/waiting.js · FIX-113. A PAYMENT STEWARD SAW IS LOOKED FOR UNTIL IT CLEARS OR CAN BE READ.
//
// A giving source is read from three days before its last good check. A bank payment takes a week to clear, so on the
// day it did, the check no longer asked about the day it was made, and it never came in; the same for one whose amount
// couldn't be read for a while. Now each such payment is a row in `source_waiting`, and:
//
//   THE WINDOW   an ordinary check starts from the oldest waiting payment's day when that is earlier. Never more than
//                KEEP_DAYS back, and never a second kind of request: the same one, asked from an earlier day.
//   THE END      it clears and is brought in (or asked about) like any payment; or it fails, is given back, or
//                KEEP_DAYS pass. The row is closed with what happened. It is never deleted.
//   THE CARD     says how many wait and what they are worth (waitWords), and the count opens the rows (rowsOf).
//   LOOK BACK    a source connected before this existed is read LOOKBACK_DAYS back once. What that finds is `found`:
//                shown first, and brought in only when a person presses Import, as history.
//
// `track` is the one object a check talks to (server/boot/helpers-2.js syncSourceLocked).
"use strict";
const crypto = require("crypto");
const OT = require("../../shared/numbers/orgTime.js");
const { sumDollars, toDollars } = require("../money/cents");
const { configOf } = require("./firstRead");
const { takenOut, keepKeys } = require("./takenOut");
const W = require("../../shared/connectionWords.js");

const KEEP_DAYS = 60;
const LOOKBACK_DAYS = 180;
const FIRST_READ_DAYS = 30;   // a first read has no window of its own: an undated row it holds is looked for from here
const earlier = (a, b) => (!a ? b : !b ? a : a < b ? a : b);
const later = (a, b) => (!a ? b : !b ? a : a > b ? a : b);

// What stops each one from counting, for the list. Everything but `pending` is a payment Steward can't read.
const WHY = {
  pending: "It hasn't cleared yet.",
  bad_amount: "The amount can't be read.",
  bad_date: "The day can't be read.",
  unknown_status: "It has a status Steward doesn't know.",
  bad_status: "It has a status Steward doesn't know.",
  no_external_id: "It came without an id, so Steward can't be sure it wouldn't come in twice.",
  fee_exceeds_gross: "The fee on it is larger than the gift.",
  not_saved: "Steward couldn't save it.",
  found: "It isn't in Steward yet.",
};
// How a wait ended, for the ones that didn't come in. `came_in`, `asked`, `gone` and a choice she made are not listed.
const ENDED = {
  expired: "Never cleared",
  failed: "It didn't go through",
  refunded: "Given back before it came in",
  no_person: "No name or email, so log it by hand",
};
// A payment of these is looked at again when the provider still says it waits. The rest are over for good.
const REOPENS = ["failed", "refunded", "location_off", "left_out", "gone"];
const OUTCOME = { fresh: "came_in", file_match: "came_in", rides: "came_in", on_file: "came_in", ask: "asked", asked: "asked", refunded: "refunded", failed: "failed", nobody: "no_person", taken_out: "taken_out" };

const noId = (w, n) => "noid:" + crypto.createHash("sha256").update(JSON.stringify([w.on, w.at, w.cents, w.name, n])).digest("hex").slice(0, 24);

/**
 * One check's side of the waiting list.
 * @param c { orgId, source, day, usual, isBackfill, wholeSource, readsAll, found, resumed, actor }
 *   usual       the day an ordinary check starts from (null for a first read)
 *   wholeSource this first read is of the whole source, not of one Square location
 *   readsAll    the adapter has no window (Givebutter)
 *   found       bring in what the look back found, and nothing else
 *   resumed     the last check stopped at its page limit, and this one carries on from there
 */
async function track({ query, run }, { orgId, source, day, checked = null, usual, isBackfill = false, wholeSource = true, readsAll = false, found = false, resumed = false, actor }) {
  const standing = await query("SELECT external_id, state, look_from::text AS look_from, location_id FROM source_waiting WHERE org_id=? AND source_id=? AND (state <> 'closed' OR outcome='expired')", [orgId, source.id]);
  const open = new Map(standing.filter(r => r.state === "open").map(r => [r.external_id, r]));
  const offered = new Map(standing.filter(r => r.state === "found").map(r => [r.external_id, r]));
  const expired = new Set(standing.filter(r => r.state === "closed").map(r => r.external_id));   // one that cleared after all (Givebutter sends everything) isn't "never cleared"
  const edge = OT.addDays(day, -KEEP_DAYS);
  // FIX-203: nobody looked while the organization was archived, so look back 60 days from the last good check, once more,
  // before saying one never cleared.
  const reach = OT.addDays(earlier(day, checked), -KEEP_DAYS);
  const oldest = rows => [...rows].reduce((a, r) => earlier(a, r.look_from), null);
  const first = oldest(open.values());
  // A day early, for a payment made late in the evening somewhere east or west of the provider's own clock.
  const start = isBackfill ? null : found ? OT.addDays(oldest(offered.values()) || day, -1)
    : first ? earlier(usual, later(OT.addDays(first, -1), reach)) : usual;
  // A look back that stopped at the page limit is still one when it carries on: from the same day, holding the same things back.
  const carriesOn = resumed ? source.lookback_since || null : null;
  const lookBack = !isBackfill && !found && !source.lookback_at && !readsAll && (!resumed || !!carriesOn);
  const since = !lookBack ? start : carriesOn || earlier(start, OT.addDays(day, -LOOKBACK_DAYS));

  const held = new Map(), ended = new Map(), kept = new Map();
  let newestAt = null, unnamed = 0;
  const old = row => lookBack && row.occurredAt < start && !open.has(row.externalId);
  const wanted = id => !found || offered.has(id);

  return {
    since, start, lookBack, found, standing: open, offered,
    // A page: what waits, what is over, and how recent the readable ones are.
    page(out) {
      for (const w of (out && out.waiting) || []) {
        const id = w.externalId || noId(w, unnamed++);
        if (wanted(id)) held.set(id, w);
      }
      for (const id of (out && out.over) || []) ended.set(id, "failed");
      for (const id of (out && out.left) || []) ended.set(id, "left_out");
      if (out && out.newestAt != null && (newestAt == null || out.newestAt > newestAt)) newestAt = out.newestAt;
    },
    // A row the runner itself could not use.
    hold(row, reason) {
      const id = String((row && (row.externalId ?? row.id)) ?? "").trim();
      if (id && wanted(id)) held.set(id, { externalId: id, reason, on: /^\d{4}-\d{2}-\d{2}$/.test(String(row.occurredAt || "").slice(0, 10)) ? String(row.occurredAt).slice(0, 10) : null,
        at: null, cents: Number.isInteger(row.amountCents) && row.amountCents > 0 ? row.amountCents : null, name: row.donorName || "" });
    },
    // The refunds and the rows this check may act on. A look back changes nothing older than an ordinary check would.
    refundsOf: (out, rows) => ({ out: { refunds: ((out && out.refunds) || []).filter(r => (found ? offered.has(String(r.paymentId)) : !lookBack || !r.occurredOn || r.occurredOn >= start)) },
      rows: rows.filter(r => wanted(r.externalId) && !old(r)) }),
    // The plans to carry out. What a look back found, and what it found before that still waits for Import, are kept back.
    take(plans) {
      return plans.filter(p => {
        const id = p.row.externalId, isNew = p.action === "fresh" || p.action === "ask";
        if (found) { if (!offered.has(id)) return false; ended.set(id, OUTCOME[p.action] || null); return isNew || p.action === "file_match" || p.action === "rides"; }
        // A first read a person pressed Import for (a location put back) brings in what it showed, offered before or not.
        if (offered.has(id) && !isBackfill) { if (isNew) return false; ended.set(id, OUTCOME[p.action] || null); return p.action !== "failed"; }
        if (old(p.row)) { if (isNew) kept.set(id, p.row); return false; }
        ended.set(id, OUTCOME[p.action] || null);
        return true;
      });
    },
    // FIX-139: a row planned as a new gift that turned out, asked again as it was written, to be here already.
    settled(p) { if (ended.has(p.row.externalId)) ended.set(p.row.externalId, OUTCOME[p.action] || null); },
    // After every page: write down what waits, close what is over. `all`: the read reached its last page; `whole`: and began at its first.
    async finish({ all = true, whole = all } = {}) {
      for (const id of held.keys()) ended.delete(id);
      const window = start || OT.addDays(day, -FIRST_READ_DAYS);
      let rows = [...held].map(([id, w]) => ({ id, reason: w.reason, on: w.on || null, look: w.on || (open.get(id) || {}).look_from || window, cents: w.cents ?? null,
        name: String(w.name || "").replace(/\u0000/g, "").slice(0, 200) || null, method: w.method || null, loc: w.locationId || null, state: "open",
        newest: w.reason !== "pending" && (w.at != null ? newestAt == null || w.at >= newestAt : newestAt == null) }))
        .filter(r => open.has(r.id) || r.look >= edge);
      // One already in Steward (a gift that was fine when it came in) or already asked about isn't waited for.
      if (rows.length) {
        const keys = rows.map(r => `${source.provider}:${r.id}`);
        const have = new Set((await query(
          `SELECT external_id AS k FROM gifts WHERE org_id=? AND external_id = ANY(?::text[])
           UNION SELECT x.k FROM gifts g, unnest(?::text[]) AS x(k) WHERE g.org_id=? AND g.also_external_ids @> ANY(?::jsonb[]) AND g.also_external_ids @> jsonb_build_array(x.k)
           UNION SELECT external_key FROM gift_duplicate_questions WHERE org_id=? AND external_key = ANY(?::text[])`,
          [orgId, keys, keys, orgId, keys.map(k => JSON.stringify([k])), orgId, keys])).map(r => r.k));
        for (const r of rows) if (have.has(`${source.provider}:${r.id}`)) ended.set(r.id, "came_in");
        const gone = await takenOut(query, orgId, source.provider, rows.map(r => ({ externalId: r.id, amountCents: r.cents })));
        for (const id of gone) ended.set(id, "taken_out");
        rows = rows.filter(r => !have.has(`${source.provider}:${r.id}`) && !gone.has(r.id));
      }
      for (const [id, row] of kept) rows.push({ id, reason: "found", on: row.occurredAt, look: row.occurredAt, cents: row.amountCents,
        name: String(row.donorName || "").replace(/\u0000/g, "").slice(0, 200) || null, method: null, loc: row.locationId || null, state: "found", newest: false });
      if (rows.length) await run(
        `INSERT INTO source_waiting AS w (id, org_id, source_id, external_id, reason, made_on, look_from, amount_cents, donor_name, method, location_id, newest, state, first_seen, last_seen, created_by, created_by_name)
         SELECT 'sw_' || md5(?::text || ':' || x.id), ?, ?, x.id, x.reason, x."on"::date, x.look::date, x.cents, x.name, x.method, x.loc, x.newest, x.state, ?::date, ?::date, ?, ?
           FROM jsonb_to_recordset(?::jsonb) AS x(id text, reason text, "on" text, look text, cents bigint, name text, method text, loc text, newest boolean, state text)
         ON CONFLICT (source_id, external_id) DO UPDATE SET reason=EXCLUDED.reason, made_on=COALESCE(EXCLUDED.made_on, w.made_on), look_from=LEAST(EXCLUDED.look_from, w.look_from),
               amount_cents=COALESCE(EXCLUDED.amount_cents, w.amount_cents), donor_name=COALESCE(EXCLUDED.donor_name, w.donor_name), method=COALESCE(EXCLUDED.method, w.method),
               location_id=COALESCE(EXCLUDED.location_id, w.location_id), newest=EXCLUDED.newest, state=EXCLUDED.state, outcome=NULL, closed_on=NULL, last_seen=EXCLUDED.last_seen
         WHERE w.state <> 'closed' OR w.outcome = ANY(?::text[])`,
        [source.id, orgId, source.id, day, day, actor.id, actor.name, JSON.stringify(rows), REOPENS]);

      const chosen = (configOf(source).locationIds || []).map(String), waits = new Set(rows.map(r => r.id)), close = [];
      const end = (id, r, outcome) => { if (outcome) close.push({ id, outcome }); };
      const off = r => r.location_id && chosen.length && !chosen.includes(r.location_id);
      for (const [id, r] of open) end(id, r, ended.get(id) || (off(r) ? "location_off"
        : id.startsWith("noid:") && whole && !waits.has(id) ? "gone" : all && r.look_from < edge ? "expired" : null));
      for (const [id, r] of offered) end(id, r, ended.get(id) || (off(r) ? "location_off" : found && all && !waits.has(id) ? "gone" : null));
      for (const id of expired) if (["came_in", "asked", "taken_out"].includes(ended.get(id))) close.push({ id, outcome: ended.get(id) });
      // The name stays only on one a person may still have to look up.
      if (close.length) await run(
        `UPDATE source_waiting w SET state='closed', outcome=x.outcome, closed_on=?::date, newest=false, donor_name=CASE WHEN x.outcome IN ('expired','failed') THEN w.donor_name END
           FROM jsonb_to_recordset(?::jsonb) AS x(id text, outcome text) WHERE w.org_id=? AND w.source_id=? AND w.external_id=x.id`,
        [day, JSON.stringify(close), orgId, source.id]);
      // `lookedBack`: this source is read far enough back now, so the look back is over (markSourceChecked keeps the day).
      return { waiting: rows.filter(r => r.state === "open").length, found: kept.size,
        lookedBack: !!source.lookback_at || (all && (lookBack || readsAll || (isBackfill && wholeSource))),
        lookBackSince: found ? source.lookback_since || null : lookBack && !all ? since : null };
    },
  };
}

// ── WHAT WAITS NOW ─────────────────────────────────────────────────────────
// The one read behind the card's count, the list it opens, the alert and the preview. A payment that has since come in by
// another door (a file, a gift typed and matched), or at a Square location taken off, waits for nothing.
// `sources`: the giving source rows asked about (id, provider, status, config).
async function rowsOf(query, orgId, sources) {
  const live = new Map(sources.filter(s => s.status !== "disconnected" && !String(s.provider).startsWith("custom-")).map(s => [s.id, s]));   // FIX-111: one people connected keeps its own (custom/waits.js)
  if (!live.size) return [];
  const rows = await query(
    `SELECT w.source_id, w.external_id, w.reason, w.state, w.newest, w.made_on::text AS on, w.look_from::text AS look_from, w.amount_cents::float8 AS cents, w.donor_name, w.method, w.location_id
       FROM source_waiting w JOIN jsonb_to_recordset(?::jsonb) AS s(id text, provider text) ON s.id = w.source_id
      WHERE w.org_id=? AND w.state <> 'closed'
        AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = w.org_id AND g.external_id = s.provider || ':' || w.external_id)
        AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = w.org_id AND g.also_external_ids @> jsonb_build_array(s.provider || ':' || w.external_id))
        AND NOT EXISTS (SELECT 1 FROM gift_duplicate_questions x WHERE x.org_id = w.org_id AND x.external_key = s.provider || ':' || w.external_id)
      ORDER BY w.look_from DESC, w.external_id`, [JSON.stringify([...live.values()].map(s => ({ id: s.id, provider: s.provider }))), orgId]);
  return rows.filter(r => { const chosen = (configOf(live.get(r.source_id)).locationIds || []).map(String); return !r.location_id || !chosen.length || chosen.includes(r.location_id); })
    .map(r => ({ sourceId: r.source_id, externalId: r.external_id, reason: r.reason, state: r.state, newest: r.newest === true, on: r.on, since: r.on || r.look_from,
      cents: r.cents, who: r.donor_name || null, method: r.method || null }));
}

const dollars = cents => "$" + (cents / 100).toLocaleString("en-US", cents % 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 });
const total = rows => sumDollars(rows.map(r => toDollars(r.cents)));   // in cents
const shortDay = d => W.sinceWords(d).replace(/, \d{4}$/, "");

// ONE ODD ROW ISN'T AN OUTAGE. A card needs somebody when two can't be read, or when the one that can't is the newest
// payment the provider sent: then nothing shows the next one will be any better.
const needsYou = unread => unread.length >= 2 || unread.some(r => r.newest);
const FORMAT = ["bad_amount", "bad_date", "unknown_status", "bad_status", "no_external_id"];

/**
 * What a card says about what waits. Pure.
 * @returns { needsYou, unread, pending, found, foundCents, unreadWords, pendingWords, foundWords }
 */
function waitWords(rows, label) {
  const unread = rows.filter(r => r.state === "open" && r.reason !== "pending"), pend = rows.filter(r => r.state === "open" && r.reason === "pending"), found = rows.filter(r => r.state === "found");
  const n = x => x.toLocaleString("en-US");
  const since = unread.reduce((a, r) => earlier(a, r.since), null);
  const changed = unread.filter(r => FORMAT.includes(r.reason)).length >= 2 ? `${label} changed what it sends. ` : "";
  const unreadWords = !unread.length ? "" : unread.length === 1 ? `1 payment from ${shortDay(since)} can't be read. Steward keeps trying it, and it isn't counted yet.`
    : `${changed}${n(unread.length)} payments since ${shortDay(since)} can't be read. Steward keeps trying them, and none of them is counted yet.`;
  const kind = pend.length && pend.every(r => r.method === "bank") ? "bank payment" : "payment", worth = total(pend);
  const pendingWords = !pend.length ? "" : pend.length === 1 ? `1 ${kind}${worth ? `, ${dollars(worth)}${pend[0].who ? ` from ${pend[0].who}` : ""},` : ""} hasn't cleared yet. It comes in when it does.`
    : `${n(pend.length)} ${kind}s${worth ? `, ${dollars(worth)} in all,` : ""} haven't cleared yet. They come in when they do.`;
  const foundCents = total(found);
  const foundWords = !found.length ? "" : `Steward found ${found.length === 1 ? "1 payment" : `${n(found.length)} payments`} it hadn't brought in, ${dollars(foundCents)}${found.length === 1 ? "" : " in all"}. ${found.length === 1 ? "It isn't" : "None of them is"} added until you press Import.`;
  return { needsYou: needsYou(unread), unread: unread.length, pending: pend.length, found: found.length, foundCents, unreadWords, pendingWords, foundWords };
}

// The list a card opens: what waits, footing to the card's count, and the ones that never came in.
async function listOf(query, orgId, sources) {
  const open = (await rowsOf(query, orgId, sources)).filter(r => r.state === "open")
    .map(r => ({ externalId: r.externalId.startsWith("noid:") ? null : r.externalId, on: r.on, since: r.since, cents: r.cents, who: r.who, reason: r.reason, why: WHY[r.reason] || WHY.not_saved }));
  const closed = (await query(
    `SELECT external_id, reason, outcome, made_on::text AS on, amount_cents::float8 AS cents, donor_name, closed_on::text AS closed_on FROM source_waiting
      WHERE org_id=? AND source_id = ANY(?::text[]) AND state='closed' AND outcome = ANY(?::text[]) ORDER BY closed_on DESC, external_id LIMIT 50`, [orgId, sources.map(s => s.id), Object.keys(ENDED)]))
    .map(r => ({ externalId: r.external_id.startsWith("noid:") ? null : r.external_id, on: r.on, cents: r.cents, who: r.donor_name || null,
      outcome: r.outcome === "expired" && r.reason !== "pending" ? "Never could be read" : ENDED[r.outcome], closedOn: r.closed_on }));
  return { open, count: open.length, totalCents: total(open), closed,
    definition: "Payments this connection told Steward about that aren't gifts yet: not cleared, or not readable. None of them is in any total. Steward looks for each one at every check, for 60 days." };
}

// An erased person's name on a payment that waits. No row is tied to a person, so the name is the match.
// And the erasure clears what a merge kept of a copy it took off, so that payment's id is kept first (takenOut.js).
require("../erasure/alsoErase").on("source-waiting", async ({ step, orgId, donorId, name }) => {
  await step("UPDATE source_waiting SET donor_name = NULL WHERE org_id = $1 AND LOWER(donor_name) = LOWER($2)", [orgId, name]);
  let n = 0;
  await keepKeys((sql, args) => { n = 0; return step(sql.replace(/\?/g, () => `$${++n}`), args); }, orgId, [donorId], { who: { id: "system:erasure", name: "Steward (erasure)" } });
});

module.exports = { KEEP_DAYS, LOOKBACK_DAYS, track, rowsOf, waitWords, needsYou, listOf, dollars };
