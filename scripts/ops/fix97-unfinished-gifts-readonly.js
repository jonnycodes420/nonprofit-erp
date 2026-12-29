#!/usr/bin/env node
// FIX-97 item 4 · GIFTS THAT WERE SAVED AND NEVER FINISHED. A LIST, READ ONLY.
//
// A gift is saved first and finished after: its ledger line, its timeline line, the pledge it pays, its receipt, its place on a
// guest list or its membership. A stop in between leaves the gift and loses the rest, and nothing goes back for it. This lists
// the ones already on file, by organization: counts, dollars and ids. Never a name, a note, an address or an email.
//
// "Owes a ledger line" is the rule "Waiting to post" reads (shared/numbers/waitingToPost.js), less the gifts recordGift is told
// not to post: a source's first read, what a look back found, and a refund of a gift that isn't on the books.
//
// One READ ONLY transaction, so Postgres refuses any write and every group is read from the same moment. There is no --apply:
// an undone posting leaves no mark on its gift, so only a person can say which of group 2 were taken out on purpose.
//
//   DATABASE_URL=… node scripts/ops/fix97-unfinished-gifts-readonly.js [--org <org id>]
//
// Without --org it reads every organization except the demos.
"use strict";
const { Client } = require("pg");
const { dbHost } = require("../lib/dbHost");
const { DEMO_ORG_IDS } = require("../lib/fixtureOrgs");
const { waitingGifts, fyFromOf } = require("../../shared/numbers/waitingToPost");
const { POSTED } = require("../../shared/numbers/ledgerStatus");
const { MONEY, GIFT, LIVE, GIVER } = require("../../shared/numbers/money");
const { PAID_OF } = require("../../shared/numbers/pledges");
const { orgToday, orgDayOf } = require("../../shared/numbers/orgTime");
const { overdueByPledge } = require("../../server/pledges/overdueNow");
const { demoOrgSql } = require("../../server/orgs/orgKind");

const DB_URL = process.env.DATABASE_URL, i = process.argv.indexOf("--org"), ORG = i > 0 ? process.argv[i + 1] : null;
const SINCE = "2026-09-17T00:00:00Z";   // the day after BUILD-88a: from here every gift is owed a timeline line that names it
const SETTLED = "INTERVAL '15 minutes'"; // a gift this new may still be on its way

const GROUPS = {
  1: "No ledger line and no timeline line", 2: "A timeline line and no ledger line", 3: "A ledger line and no timeline line",
  4: "An open pledge its gifts already cover", 5: "An online gift with no receipt", 6: "A receipt made and never emailed",
  7: "A ticket payment with no place on the guest list", 8: "A membership payment with no membership",
};
const cents = v => Math.round(Number(v) * 100);
const usd = c => (c < 0 ? "-$" : "$") + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const HAS_LINE = `EXISTS (SELECT 1 FROM interactions x WHERE x.org_id = g.org_id AND x.gift_id = g.id)`;
// Told not to post when it was recorded, though it reads as waiting. `has`: the two newest tables, where this database has them.
const OWED_NONE = has => `(EXISTS (SELECT 1 FROM giving_sources s WHERE s.org_id = g.org_id AND s.id = g.giving_source_id AND s.backfilled_at >= g.created_at)
  ${has.waits ? `OR EXISTS (SELECT 1 FROM source_waiting w JOIN giving_sources s ON s.id = w.source_id AND s.org_id = w.org_id
              WHERE w.org_id = g.org_id AND w.source_id = g.giving_source_id AND w.reason = 'found' AND g.external_id = s.provider || ':' || w.external_id)` : ""}
  OR EXISTS (SELECT 1 FROM imports m WHERE m.org_id = g.org_id AND m.shape = 'source' AND m.summary_json->>'isBackfill' = 'true' AND m.summary_json->>'sourceId' = g.giving_source_id
              AND g.created_at BETWEEN m.committed_at - INTERVAL '6 hours' AND m.committed_at)
  ${has.asks ? `OR EXISTS (SELECT 1 FROM gift_duplicate_questions k WHERE k.org_id = g.org_id AND k.external_key = g.external_id AND k.candidate->>'firstRead' = 'true')` : ""}
  OR (g.refund_of IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin_transactions o WHERE o.org_id = g.org_id AND o.gift_id = g.refund_of)))`;
const ONLINE = `g.org_id = ? AND g.stripe_payment_id IS NOT NULL AND g.import_id IS NULL AND g.is_sample IS NOT TRUE AND ${GIFT("g")} AND g.created_at < NOW() - ${SETTLED}`;
const DAY = `LEFT(g.date, 10) AS date`;

async function readOrg(query, org, has) {
  const found = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [], 8: [] }, id = org.id, books = org.ledger_posting_enabled !== false;
  const put = (n, r, note = "") => found[n].push({ id: r.id, cents: cents(r.amount), date: r.date, note });

  // 1 and 2
  const waiting = await waitingGifts(query, id, await fyFromOf(query, id), null);
  const facts = waiting.length ? await query(`SELECT g.id, g.donor_id, g.pledge_id, g.created_at, ${HAS_LINE} AS line, ${OWED_NONE(has)} AS none FROM gifts g
      WHERE g.org_id = ? AND g.id = ANY(?::text[]) AND g.import_id IS NULL AND g.is_sample IS NOT TRUE AND g.created_at >= ? AND g.created_at < NOW() - ${SETTLED}`, [id, waiting.map(g => g.id), SINCE]) : [];
  const by = new Map(facts.map(f => [f.id, f])), stuck = [];
  for (const g of waiting) {
    const f = by.get(g.id), owed = f && books && !f.none;
    if (!f) continue;
    if (!f.line) { put(1, g, owed ? "" : "was owed no ledger line"); stuck.push({ ...g, ...f }); }
    else if (owed) put(2, g);
  }
  // 3
  for (const g of await query(`SELECT g.id, g.amount, ${DAY} FROM gifts g JOIN ${GIVER("g")} d ON TRUE WHERE g.org_id = ? AND ${POSTED("g")} AND NOT ${HAS_LINE} AND ${MONEY("g")} AND ${LIVE("d")}
      AND g.import_id IS NULL AND g.is_sample IS NOT TRUE AND g.created_at >= ? AND g.created_at < NOW() - ${SETTLED} ORDER BY g.date, g.id`, [id, SINCE])) put(3, g);

  // 4: covered by the gifts that name it; or its oldest unpaid installment is exactly what a gift of group 1 paid, which is how
  // recordGift would have matched the two. Each such gift can pay one installment.
  const pledges = await query(`SELECT p.*, p.amount::float AS amount, LEFT(p.due_date, 10) AS date, ${PAID_OF("p")}::float AS paid, d.is_sample AS sample FROM pledges p
      JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id
      WHERE p.org_id = ? AND p.status = 'open' AND p.amount > 0 AND COALESCE(p.is_match, false) = false AND ${LIVE("d")} ORDER BY p.due_date, p.id`, [id]);
  const open = await query(`SELECT n.id, n.pledge_id, n.amount FROM pledge_installments n WHERE n.org_id = ? AND n.pledge_id = ANY(?::text[]) AND n.paid_gift_id IS NULL ORDER BY n.due_date, n.seq`, [id, pledges.map(p => p.id)]);
  const covered = new Set(pledges.filter(p => cents(p.paid) >= cents(p.amount)).map(p => p.id)), paidBy = new Map(), of = new Map(pledges.map(p => [p.id, p]));
  for (const g of stuck.filter(x => !x.pledge_id && x.counted).sort((a, b) => a.created_at - b.created_at)) {
    const k = open.findIndex(n => { const p = of.get(n.pledge_id); return !covered.has(p.id) && p.donor_id === g.donor_id && p.created_at <= g.created_at && cents(n.amount) === cents(g.amount); });
    if (k < 0) continue;
    const [n] = open.splice(k, 1);
    paidBy.set(n.pledge_id, [...(paidBy.get(n.pledge_id) || []), g.id]);
  }
  const listed = pledges.filter(p => covered.has(p.id) || paidBy.has(p.id)), late = await overdueByPledge(query, id, listed, orgToday(org));
  for (const p of listed) {
    // The reminder job's own conditions (processPledgeReminders).
    const sends = org.pledge_reminder_enabled !== false && !org.demo && !p.import_id && p.sample !== true && (late.get(p.id) || {}).overdue && (!p.first_overdue_at || p.next_reminder_at);
    const now = !p.next_reminder_at || p.next_reminder_at <= new Date();
    put(4, p, [paidBy.has(p.id) ? `gift ${paidBy.get(p.id).join(", ")} would have paid ${covered.has(p.id) ? "it too" : "toward it"}` : "", sends ? (now ? "a reminder is due" : `a reminder is due on ${orgDayOf(p.next_reminder_at, org)}`) : ""].filter(Boolean).join("; "));
  }

  // 5 and 6
  if (org.receipts_enabled) for (const g of await query(`SELECT g.id, g.amount, ${DAY}, g.created_at < (SELECT MIN(f.created_at) FROM receipts f WHERE f.org_id = g.org_id AND f.type = 'gift') AS early
      FROM gifts g JOIN ${GIVER("g")} d ON TRUE WHERE ${ONLINE} AND ${LIVE("d")} AND COALESCE(g.date, '') <> ''
        AND NOT EXISTS (SELECT 1 FROM receipts r WHERE r.org_id = g.org_id AND r.gift_id = g.id AND r.type = 'gift') ORDER BY g.date, g.id`, [id]))
    put(5, g, g.early ? "before the first receipt here, so receipts may have been off" : "");
  for (const g of await query(`SELECT g.id, r.amount, ${DAY}, EXISTS (SELECT 1 FROM mail_blocked b WHERE b.org_id = r.org_id AND b.donor_id = r.donor_id AND b.kind = 'receipt' AND b.sent_at IS NULL
           AND b.created_at BETWEEN r.created_at - INTERVAL '1 minute' AND r.created_at + INTERVAL '1 hour') AS held
      FROM gifts g JOIN ${GIVER("g")} d ON TRUE JOIN receipts r ON r.org_id = g.org_id AND r.gift_id = g.id AND r.type = 'gift' AND r.voided_at IS NULL
     WHERE ${ONLINE} AND ${LIVE("d")} AND r.sent_at IS NULL AND r.mailed_at IS NULL AND COALESCE(r.created_by, 'system:stripe-webhook') = 'system:stripe-webhook' AND COALESCE(d.email, '') <> ''
       AND NOT EXISTS (SELECT 1 FROM receipts v WHERE v.org_id = r.org_id AND v.gift_id = r.gift_id AND v.voided_at IS NOT NULL) ORDER BY g.date, g.id`, [id]))
    put(6, g, g.held ? "held, waiting for a person" : "");

  // 7 and 8: what was bought is only in the gift's own words (the note the Stripe webhook writes, or the receipt's line).
  for (const g of await query(`SELECT g.id, g.amount, ${DAY}, EXISTS (SELECT 1 FROM event_attendees a WHERE a.org_id = g.org_id AND a.event_id = g.event_id AND a.donor_id = g.donor_id) AS there FROM gifts g JOIN ${GIVER("g")} d ON TRUE
     WHERE ${ONLINE} AND ${LIVE("d")} AND (COALESCE(g.notes, '') ~ '^[0-9]+ × .+, ' OR COALESCE(g.quid_pro_quo_desc, '') ~ '(^(one|[0-9]+) .*ticket(s|) to |sponsorship benefits to )')
       AND NOT EXISTS (SELECT 1 FROM event_attendees a WHERE a.org_id = g.org_id AND a.registration_gift_id = g.id)
       AND NOT EXISTS (SELECT 1 FROM write_effects e WHERE e.org_id = g.org_id AND e.parent_kind = 'registration' AND e.parent_id = g.id) ORDER BY g.date, g.id`, [id]))
    put(7, g, g.there ? "this person is on that guest list from another payment" : "");
  for (const g of await query(`SELECT g.id, g.amount, ${DAY} FROM gifts g JOIN ${GIVER("g")} d ON TRUE
     WHERE ${ONLINE} AND ${LIVE("d")} AND (COALESCE(g.notes, '') ~ '^[^\\n]+ membership$' OR COALESCE(g.quid_pro_quo_desc, '') ~ ' membership benefits( \\(|$)')
       AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.org_id = g.org_id AND m.gift_id = g.id) ORDER BY g.date, g.id`, [id])) put(8, g);

  const [undone] = await query(`SELECT COALESCE(SUM(gift_count), 0)::int AS n FROM ledger_post_batches WHERE org_id = ? AND undone_at IS NOT NULL`, [id]);
  return { found, undone: undone.n, books };
}

async function main() {
  if (!DB_URL || (i > 0 && !ORG)) { console.error("Set DATABASE_URL. --org takes an organization's id."); process.exit(1); }
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(DB_URL);
  const c = new Client({ connectionString: DB_URL, ...(local ? {} : { ssl: { rejectUnauthorized: false } }) });
  await c.connect();
  // The shared readers write `?` for a value; Postgres wants $1, $2.
  const query = async (sql, params = []) => {
    let n = 0; const text = sql.replace(/\?/g, () => `$${++n}`);
    if (n !== params.length) throw new Error(`A question here has ${n} blanks and ${params.length} values.`);
    return (await c.query(text, params)).rows;
  };
  try {
    await c.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    if ((await query("SHOW transaction_read_only"))[0].transaction_read_only !== "on") throw new Error("The transaction is not read only, so nothing was read.");
    await c.query("SET LOCAL statement_timeout = '120s'");
    console.log(`Target DB: ${dbHost(DB_URL)}\nMODE: READ ONLY (Postgres refuses writes)\n`);
    const [has] = await query("SELECT to_regclass('source_waiting') IS NOT NULL AS waits, to_regclass('gift_duplicate_questions') IS NOT NULL AS asks");
    const orgs = await query(`SELECT o.*, ${demoOrgSql("o")} AS demo FROM orgs o WHERE ${ORG ? "o.id = ?" : `NOT ${demoOrgSql("o")} AND NOT o.id = ANY(?::text[])`} ORDER BY o.id`, [ORG || DEMO_ORG_IDS]);
    if (ORG && !orgs.length) throw new Error("No such organization.");
    const total = {}; let clean = 0;
    for (const org of orgs) {
      const { found, undone, books } = await readOrg(query, org, has), some = Object.keys(GROUPS).filter(n => found[n].length);
      if (!some.length) { clean++; continue; }
      console.log(`${org.id}${books ? "" : "  (keeps its books somewhere else)"}`);
      for (const n of some) {
        const rows = found[n], sum = rows.reduce((t, r) => t + r.cents, 0);
        total[n] = { n: ((total[n] || {}).n || 0) + rows.length, cents: ((total[n] || {}).cents || 0) + sum };
        console.log(`  ${n}. ${GROUPS[n]}: ${rows.length}, ${usd(sum)}`);
        for (const r of rows) console.log(`     ${r.id}  ${usd(r.cents)}  ${r.date || "no date"}${r.note ? `  ${r.note}` : ""}`);
        if (n === "2" && undone) console.log(`     (${undone} posted here and taken back out by a person at some time, so some of these may be on purpose)`);
      }
      console.log("");
    }
    console.log(`Organizations read: ${orgs.length}, with nothing to list: ${clean}\n\nIn all`);
    for (const n of Object.keys(GROUPS)) console.log(`  ${n}. ${GROUPS[n]}: ${(total[n] || {}).n || 0}, ${usd((total[n] || {}).cents || 0)}`);
    console.log(`
How to read it
  Groups 1 to 3 hold gifts recorded since September 17, 2026. Before that a timeline line did not name its gift.
  Group 1: a stop right after the gift was saved. A gift marked "was owed no ledger line" lost only its timeline line.
  Group 2 is a list, never a fix. Undoing a posting leaves no mark on the gift, so some were taken out on purpose, and some
    were recorded while posting was turned off. A person decides each one in Finance, under Post to the books.
  Group 3: also a gift whose timeline line somebody deleted.
  Group 4 lists pledges, with the pledge's own amount and due date.
  Groups 7 and 8 can miss some: what was bought is known only from the gift's own note and its line for the receipt, so a
    payment whose note was changed isn't here. They can also name a guest or a membership a person removed on purpose.
  Left out: imports, sample data, people in the Trash or erased, gifts with a later date or no date, gifts not confirmed yet,
    and anything from the last 15 minutes.

Nothing was changed.`);
  } finally { await c.query("ROLLBACK").catch(() => {}); await c.end(); }
}
main().catch(e => { console.error(e.message); process.exit(2); });
