// server/pledges/pledgeLine.js · FIX-150 item 3. A CHANGED PLEDGE LEAVES A LINE ON THE DONOR'S TIMELINE.
// Read the pledge before the change (snapshot), change it, then record(): the line says what changed in what is still to
// come. A payment already made is a row of its own in the schedule, and is never what the line counts or dates. One Save sends two requests (the pledge, then its schedule); they share a `saveId`,
// so the second rewrites the first's line from the same starting point. It is a record, not a contact (type 'activity').
"use strict";
const { query, withAdvisoryLock } = require("../../db");
const TL = require("../donors/timelineLine");

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayWords = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || "")); return m ? `${MON[+m[2] - 1]} ${+m[3]}, ${m[1]}` : "no date"; };
const EVERY = { weekly: "weekly", monthly: "monthly", quarterly: "quarterly", yearly: "yearly", semiannual: "every six months" };
const said = cents => TL.lineMoney(cents / 100);

// Map(pledge id → { donorId, cents, due, status, frequency, paid, rows: [{ due, cents, paid }] })
async function snapshot(orgId, ids) {
  const PAID = require("../../shared/numbers/pledges").PAID_OF("p");
  const pledges = await query(`SELECT p.id, p.donor_id, ROUND(p.amount * 100)::float8 AS cents, LEFT(p.due_date::text, 10) AS due, p.status, p.frequency,
       ROUND((${PAID}) * 100)::float8 AS paid FROM pledges p WHERE p.org_id = ? AND p.id = ANY(?::text[])`, [orgId, ids]);
  const rows = await query(`SELECT pledge_id, LEFT(due_date::text, 10) AS due, ROUND(amount * 100)::float8 AS cents, paid_gift_id IS NOT NULL AS paid FROM pledge_installments
       WHERE org_id = ? AND pledge_id = ANY(?::text[]) ORDER BY seq`, [orgId, ids]);
  return new Map(pledges.map(p => [p.id, { donorId: p.donor_id, cents: p.cents, due: p.due, status: p.status, frequency: p.frequency || null, paid: p.paid || 0,
    rows: rows.filter(r => r.pledge_id === p.id).map(r => ({ due: r.due, cents: r.cents, paid: r.paid })) }]));
}
const one = async (orgId, id) => (await snapshot(orgId, [id])).get(id) || null;

// What is still to come (every row, once all are paid).
const ahead = s => { const r = s.rows.filter(x => !x.paid); return r.length ? r : s.rows; };
const seen = s => (ahead(s)[0] && ahead(s)[0].due) || s.due;
const plan = s => (ahead(s).length > 1 ? `${ahead(s).length} ${EVERY[s.frequency] || s.frequency || "monthly"} from ${dayWords(seen(s))}` : `one on ${dayWords(seen(s))}`);

// Does this request ask for the schedule the pledge already has, as the edit form shows it (all its rows, from the first
// one's day)? Then there is nothing to rewrite: writing it again would lay the payments down afresh and move what is owed.
function asShown(s, body) {
  if (!s || !s.rows.length || (Array.isArray(body.installments) && body.installments.length)) return false;
  const often = s.frequency === "annual" ? "yearly" : s.frequency || "monthly";
  const sum = require("../../shared/numbers/pledges").rowsCents;
  return Number(body.installmentCount) === s.rows.length && (s.rows.length === 1 || body.frequency === often)
    && body.firstDue === s.rows[0].due && sum(s.rows) === s.cents && sum(s.rows.filter(r => r.paid)) === Math.min(s.paid, s.cents);
}

// The sentence, or null when nothing a person would call a change happened. `hand`: payment rows were typed one by one.
function words(b, a, hand = false) {
  const owed = s => said(Math.max(s.cents - s.paid, 0));
  if (b.status !== "written_off" && a.status === "written_off") return `${said(b.cents)} pledge written off: ${owed(b)} was still owed.`;
  if (b.status === "written_off" && a.status !== "written_off") return `${said(a.cents)} pledge put back: ${owed(a)} is still owed.`;
  const parts = [];
  if (a.cents !== b.cents) parts.push(`amount changed from ${said(b.cents)} to ${said(a.cents)}`);
  const count = ahead(a).length !== ahead(b).length || (ahead(a).length > 1 && a.frequency !== b.frequency);
  if (b.rows.length && (count || (hand && ahead(a).length > 1 && JSON.stringify(ahead(a)) !== JSON.stringify(ahead(b))))) {
    parts.push(plan(a) !== plan(b) ? `payments changed from ${plan(b)} to ${plan(a)}` : "payment amounts or dates changed");
  } else {
    const to = seen(a) !== seen(b) ? seen(a) : a.due !== b.due && a.due !== seen(b) ? a.due : null;
    if (to) parts.push(`due date changed from ${dayWords(seen(b))} to ${dayWords(to)}`);
  }
  return parts.length ? `${said(b.cents)} pledge: ${parts.join(", and ")}.` : null;
}

// Never fails the change it records. `before` is one(orgId, pledgeId) read first.
async function record({ orgId, pledgeId, before, actorId, saveId = null, hand = false }) {
  if (!before || !before.donorId) return;
  try {
    const key = saveId ? `pledge_edit:${pledgeId}:${String(saveId).slice(0, 80)}` : null;
    await withAdvisoryLock(`pledge-line:${pledgeId}`, async () => {
      const after = await one(orgId, pledgeId);
      if (!after) return;
      const had = key ? await TL.lineWith(orgId, before.donorId, key) : null;
      const meta = had ? had.metadata : {};
      const from = meta.before || before, typed = hand || meta.hand === true;
      const note = words(from, after, typed);
      if (had) {
        return void await TL.rewriteLine(orgId, had.id, note, { ...meta, hand: typed });
      }
      if (note) await TL.writeTimelineLine({ orgId, donorId: before.donorId, note, actorId, key,
        metadata: { via: "pledge_edit", pledge_id: pledgeId, ...(key ? { before: from, hand: typed } : {}) } });
    });
  } catch (e) { console.error("[pledge-line] not written:", e.message); }
}

// Many pledges moved at once (Data health's date fix and its Undo): one line each for those that changed.
async function recordMany({ orgId, befores, actorId }) {
  for (const [pledgeId, before] of befores) await record({ orgId, pledgeId, before, actorId });
}

module.exports = { snapshot, one, asShown, words, record, recordMany };
require("../core/pledgeLines").onPledgeLines(module.exports);
