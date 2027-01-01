// server/qbo/standing.js · FIX-296 item 6. WHERE EVERY GIFT STANDS WITH QUICKBOOKS: ONE ANSWER, AND EVERY SCREEN READS IT.
//
//   in        sent, and still the same
//   waiting   goes by itself or on the next press, or waits for its deposit
//   needs     changed since it went; no account; refused; which person; can't tell whether it arrived
//   not       skipped, no date, in-kind or stock, or it came from QuickBooks
// Every gift since the start day is in exactly one, at its amount today less what was refunded, and the four add up to the
// fifth. SQL settles the ones nobody touched (shared/numbers/sentGift.js); the rest are judged here, one by one, each with its
// reason. Refunds, register sales and voids are in none of the four: they have lines of their own, and count as `others` when
// a person has to do something. The panel, Finance's line, Connections and Home all read this.
"use strict";
const { query } = require("../../db");
const BG = require("../../shared/numbers/booksGifts"), whole = BG.whole;
const { STANDING } = require("./sentRows"), { PERSON_NAME, PERSON_ID } = require("../../shared/numbers/giftPerson");
const { NON_CASH_TYPES } = require("../finance/depositsFile");
const { formatCents } = require("../money/cents");
const T = require("../../shared/numbers/orgTime");
const GP = require("./giftParts"), CH = require("./changed"), TRY = require("./tries"), EN = require("./entries");
const { SOURCES } = require("../figures/registry");
const QS = () => require("./qboSync");
const VENDOR = "quickbooks", DAY_MS = 24 * 3600 * 1000;
const BUCKETS = {
  in: { label: "In QuickBooks", sentence: "Every gift Steward sent to QuickBooks that still says what it said when it went, at its amount today less anything refunded." },
  waiting: { label: "Waiting to send", sentence: "Every gift that goes to QuickBooks by itself or on the next press, or that waits for its deposit, less anything refunded on it." },
  needs: { label: "Needs you", sentence: "Every gift a person has to do something about before QuickBooks matches Steward: changed since it went, no account, refused, or a question to answer." },
  not: { label: "Not going", sentence: "Gifts Steward doesn't send: skipped, no date, in-kind and stock, and gifts that came from QuickBooks in the first place." },
  all: { label: "Every gift", sentence: "Every gift since the day sending starts, in one of the four: in QuickBooks, waiting to send, needs you, or not going." },
};
const MAPPING = new Set(["unmapped", "no_sale_account", "no_deposit_account", "other_company"]);
const types = () => [...NON_CASH_TYPES].map(t => `'${String(t).replace(/'/g, "''")}'`).join(",");
const sql = () => STANDING({ types: types(), open: TRY.OPEN_SQL, realm: `(SELECT COALESCE(bc.realm_id, '') FROM bookkeeping_connections bc WHERE bc.org_id = g.org_id AND bc.vendor = '${VENDOR}' AND bc.status <> 'disconnected' LIMIT 1)` });
const old = at => !!at && Date.now() - new Date(at).getTime() >= DAY_MS;
const json = v => (typeof v === "string" ? JSON.parse(v) : v) || null;

const connOf = async orgId => (await query(`SELECT * FROM bookkeeping_connections WHERE org_id=? AND vendor='${VENDOR}' AND status <> 'disconnected'`, [orgId]))[0] || null;

// Why this waiting gift needs a person, or null: { reason, act }. `act` is the button its row has.
function whyWaiting(g, { map, lines, found }) {
  const ask = json(g.ask_customer), failed = g.sync_status === "failed" && g.sync_error, code = g.sync_error_code || "";
  if (failed && ask) return { reason: g.sync_error, act: "ask", ask };
  if (failed && code === "cant_tell") return { reason: g.sync_error, act: "look" };
  if (g.trouble_since) return old(g.trouble_since) ? { reason: g.sync_error || TRY.SET_ASIDE, act: "retry" } : null;
  const placed = GP.landingsOf(GP.partsOf(g, lines), map, QS().landingFor);
  if (!placed.ok) return { reason: CH.says(placed.landing), act: "choose" };
  if (failed && !MAPPING.has(code) && !["outcome_unknown", "unreachable"].includes(code)) return { reason: g.sync_error, act: "retry" };
  return found.has(g.id) ? { reason: found.get(g.id), act: "skip" } : null;
}

// { since, totals: { in, waiting, needs, not, all }, needs: Map(gift id → { reason, act, ask, sent }), changed: [...], pending,
//   lines, unread, unreadIds, others, undated, earlier, sentence }. `conn` null: nothing is connected, so everything waits.
async function standing(orgId, conn = undefined) {
  const c = conn === undefined ? await connOf(orgId) : conn, S = QS(), map = S.readMapping(c), since = S.startDateOf(c, map), realm = c && c.realm_id ? String(c.realm_id) : "";
  const p = S.pendingRowsSql(orgId, since);
  const [rows, pending] = await Promise.all([
    query(`SELECT x.stands, x.undated, (NOT x.undated AND x.day < ?) AS earlier, CASE WHEN x.stands = 'look' THEN x.id END AS id, CASE WHEN x.stands = 'look' THEN x.status END AS status, COUNT(*)::int AS n, SUM(x.cents)::bigint AS cents
             FROM (${sql()}) x GROUP BY 1, 2, 3, 4, 5`, [since, orgId, since]), query(p.sql, p.args)]);
  const totals = Object.fromEntries(Object.keys(BUCKETS).map(k => [k, { count: 0, cents: 0 }])), needs = new Map(), stands = new Map(), changed = [], unreadIds = [];
  const add = (k, r) => { for (const t of [totals[k], totals.all]) { t.count += r.n; t.cents += whole(r.cents); } if (r.id) stands.set(r.id, k); };
  const lines = await GP.loadLines(query, orgId, pending), waits = new Map(pending.map(g => [g.id, g]));
  const found = c && pending.length ? await require("./syncPlan").foundInBooks(orgId, realm, pending.map(g => g.id)) : new Map();
  const looks = rows.filter(r => r.id), sentIds = looks.filter(r => r.status === "synced").map(r => r.id), sent = c ? await CH.load(orgId, realm, sentIds) : { gifts: [], lines: new Map() };
  const today = new Map(sent.gifts.map(g => [g.id, g]));
  const unknown = looks.filter(r => r.status !== "synced" && !waits.has(r.id)).map(r => r.id);   // a try with no answer, or one going now, of a gift that isn't pending
  const tried = new Map((unknown.length ? await query(`SELECT gift_id, status, error, error_code, trouble_since FROM gift_bookkeeping_syncs WHERE org_id=? AND vendor='${VENDOR}' AND realm_id=? AND gift_id = ANY(?)`, [orgId, realm, unknown]) : []).map(r => [r.gift_id, r]));
  for (const r of rows) {
    if (!r.id) { add(r.stands, r); continue; }
    const g = today.get(r.id), w = waits.get(r.id), t = tried.get(r.id);
    if (g) {
      const d = CH.compare(g, sent.lines, map), open = json(g.change_try), ask = json(g.ask_customer);
      if (d.unread && !open) unreadIds.push(g.id); else if (d.same && !open && g.sent_key !== g.now_key) unreadIds.push(g.id);
      if (d.same && !open) { add(d.off ? "not" : "in", r); continue; }
      const asks = !open && ask && ask.donorId === g.donor_id && d.act === "update" ? ask : null;
      const why = open ? { reason: CH.CANT_TELL, act: "update" } : asks ? { reason: asks.sentence, act: "ask", ask: asks } : { reason: d.reason, act: d.act };
      needs.set(g.id, { ...why, sent: true }); changed.push({ ...g, ...why, cents: whole(g.net_cents) }); add("needs", r);
    } else {
      const why = !c ? null : w ? whyWaiting(w, { map, lines, found }) : t && t.status === "failed" && (t.error_code === "cant_tell" || old(t.trouble_since)) ? { reason: t.error, act: "look", elsewhere: true } : null;
      if (why) needs.set(r.id, why);
      add(why ? "needs" : "waiting", r);
    }
  }
  const count = f => rows.filter(f).reduce((n, r) => n + r.n, 0), undated = count(r => r.undated), earlier = count(r => r.earlier);
  const also = [undated ? `and ${undated.toLocaleString("en-US")} with no date` : null, earlier ? `and ${earlier.toLocaleString("en-US")} from before then that went` : null].filter(Boolean).join(", ");
  changed.sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(a.id).localeCompare(String(b.id)));
  return { conn: c, map, since, realm, totals, needs, stands, changed, pending, lines, unreadIds, undated, earlier,
    sentence: `Every gift since ${T.civilLocale(since, { month: "short", day: "numeric", year: "numeric" })}${also ? `, ${also},` : ""} is in one of these four, and they add up to ` };
}

// What isn't a gift and needs a person: { voids, refunds, sales, tries, count, words }.
async function othersOf(orgId, s) {
  if (!s.conn) return { voided: [], refunds: [], sales: { rows: [] }, open: [], count: 0, words: null };
  const voided = await EN.voids(orgId, s.realm), refunds = await EN.refundsWaiting(orgId, s.realm, s.since), sales = await EN.salesWaiting(orgId, s.realm, s.since, s.map);
  // Its gift is on no list any more (refunded whole, its person in the Trash, deleted): the refund's own row has the button.
  for (const r of refunds) r.update = !!r.updateOpen && !s.stands.has(r.giftId);
  const open = await TRY.unlisted(orgId, s.realm, new Set([...s.pending, ...refunds, ...sales.rows].map(x => x.id)));
  const stuck = x => !!x.update || !x.waits && (!!x.problem || !!x.ask || (x.syncStatus === "failed" && !!x.syncError && (x.known ? old(x.syncUpdatedAt) : !/did not answer|slow down/.test(x.syncError))));   // a refund that waits for its gift's update is that gift's row
  const n = { void: voided.length, refund: refunds.filter(stuck).length, sale: sales.rows.filter(stuck).length, tried: open.filter(x => !s.stands.has(x.id)).length };
  const say = (k, one, many) => (k ? `${k.toLocaleString("en-US")} ${k === 1 ? one : many}` : null);
  const list = [say(n.void, "voided gift or refund", "voided gifts and refunds"), say(n.refund, "refund", "refunds"), say(n.sale, "sale at the register", "sales at the register"), say(n.tried, "entry with no answer", "entries with no answer")].filter(Boolean);
  const count = n.void + n.refund + n.sale + n.tried;
  return { voided, refunds, sales, open, count, words: count ? `${list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}` : list[0]} ${count === 1 ? "needs" : "need"} you.` : null };
}

const source = bucket => ({ key: "qbo-standing", params: { bucket } });
const figure = (s, k) => ({ key: k, label: BUCKETS[k].label, definition: BUCKETS[k].sentence, count: s.totals[k].count, cents: s.totals[k].cents, value: s.totals[k].cents / 100, words: formatCents(s.totals[k].cents), source: source(k) });

// The rows of one total. The same judgement, then their names.
async function rowsOf(orgId, bucket) {
  const s = await standing(orgId);
  const rows = await query(`SELECT x.id, x.stands, x.day, x.cents, x.undated, x.in_kind, x.was_read, x.status, ${PERSON_ID("d")} AS donor_id, ${PERSON_NAME("d")} AS name FROM (${sql()}) x ${BG.toPerson("d", "x", "?")} ORDER BY x.day DESC, x.id`, [orgId, s.since, orgId]);
  const why = r => (s.needs.get(r.id) || {}).reason || (r.status === "skipped" ? "Skipped" : r.was_read ? "Came from QuickBooks" : r.in_kind ? "In-kind or stock" : r.undated ? "No date" : null);
  return rows.map(r => ({ ...r, stands: r.stands === "look" ? s.stands.get(r.id) : r.stands })).filter(r => bucket === "all" || r.stands === bucket)
    .map(r => ({ id: r.id, type: "gift", donor_id: r.donor_id, name: r.name, date: r.day || null, amount: whole(r.cents) / 100, detail: ["needs", "not"].includes(r.stands) ? why(r) : BUCKETS[r.stands].label }));
}
SOURCES["qbo-standing"] = {
  label: "Gifts and QuickBooks", measure: () => "sum", params: { bucket: "word:required" },
  sentence: p => (BUCKETS[p.bucket] || BUCKETS.all).sentence, js: (orgId, p) => rowsOf(orgId, BUCKETS[p.bucket] ? p.bucket : "all"),
};

module.exports = { standing, othersOf, figure, source, connOf, BUCKETS };
