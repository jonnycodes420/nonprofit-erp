// server/donors/pledgeLine.js · FIX-150 item 3. A CHANGED PLEDGE LEAVES A LINE ON THE DONOR'S TIMELINE.
// Read the pledge before the change (snapshot), change it, then record(): the line says what changed, compared with what the
// person saw (the first payment's day). One Save sends two requests (the pledge, then its schedule); they share a `saveId`,
// so the second rewrites the first's line from the same starting point. It is a record, not a contact (type 'activity').
"use strict";
const { query, run, withAdvisoryLock } = require("../../db");
const TL = require("./timelineLine");

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayWords = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || "")); return m ? `${MON[+m[2] - 1]} ${+m[3]}, ${m[1]}` : "no date"; };
const EVERY = { weekly: "weekly", monthly: "monthly", quarterly: "quarterly", yearly: "yearly", semiannual: "every six months" };
const said = cents => TL.lineMoney(cents / 100);

// Map(pledge id → { donorId, cents, due, status, frequency, paid, rows: [{ due, cents }] })
async function snapshot(orgId, ids) {
  const PAID = require("../../shared/numbers/pledges").PAID_OF("p");
  const pledges = await query(`SELECT p.id, p.donor_id, ROUND(p.amount * 100)::float8 AS cents, LEFT(p.due_date::text, 10) AS due, p.status, p.frequency,
       ROUND((${PAID}) * 100)::float8 AS paid FROM pledges p WHERE p.org_id = ? AND p.id = ANY(?::text[])`, [orgId, ids]);
  const rows = await query(`SELECT pledge_id, LEFT(due_date::text, 10) AS due, ROUND(amount * 100)::float8 AS cents FROM pledge_installments
       WHERE org_id = ? AND pledge_id = ANY(?::text[]) ORDER BY seq`, [orgId, ids]);
  return new Map(pledges.map(p => [p.id, { donorId: p.donor_id, cents: p.cents, due: p.due, status: p.status, frequency: p.frequency || null, paid: p.paid || 0,
    rows: rows.filter(r => r.pledge_id === p.id).map(r => ({ due: r.due, cents: r.cents })) }]));
}
const one = async (orgId, id) => (await snapshot(orgId, [id])).get(id) || null;

const seen = s => (s.rows[0] && s.rows[0].due) || s.due;
const plan = s => (s.rows.length > 1 ? `${s.rows.length} ${EVERY[s.frequency] || s.frequency || "monthly"} from ${dayWords(seen(s))}` : `one on ${dayWords(seen(s))}`);

// The sentence, or null when nothing a person would call a change happened. `hand`: payment rows were typed one by one.
function words(b, a, hand = false) {
  const owed = s => said(Math.max(s.cents - s.paid, 0));
  if (b.status !== "written_off" && a.status === "written_off") return `${said(b.cents)} pledge written off: ${owed(b)} was still owed.`;
  if (b.status === "written_off" && a.status !== "written_off") return `${said(a.cents)} pledge put back: ${owed(a)} is still owed.`;
  const parts = [];
  if (a.cents !== b.cents) parts.push(`amount changed from ${said(b.cents)} to ${said(a.cents)}`);
  const count = a.rows.length !== b.rows.length || (a.rows.length > 1 && a.frequency !== b.frequency);
  if (b.rows.length && (count || (hand && a.rows.length > 1 && JSON.stringify(a.rows) !== JSON.stringify(b.rows)))) {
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
      const had = key ? (await query("SELECT id, metadata FROM interactions WHERE org_id=? AND donor_id=? AND metadata->>'line_key' = ? LIMIT 1", [orgId, before.donorId, key]))[0] : null;
      const meta = had ? (typeof had.metadata === "string" ? JSON.parse(had.metadata) : had.metadata) : {};
      const from = meta.before || before, typed = hand || meta.hand === true;
      const note = words(from, after, typed);
      if (had) {
        if (!note) return void await run("DELETE FROM interactions WHERE id=? AND org_id=?", [had.id, orgId]);
        return void await run("UPDATE interactions SET note=?, metadata=? WHERE id=? AND org_id=?", [note, JSON.stringify({ ...meta, hand: typed }), had.id, orgId]);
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

module.exports = { snapshot, one, words, record, recordMany };
