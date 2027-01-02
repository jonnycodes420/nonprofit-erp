// server/insights/reviewGroup.js · ASKS-2 item 3. ONE DECISION FOR A GROUP OF ROWS, ONE UNDO.
//
// "Rows that may not be gifts" is grouped by the reason and the memo's pattern
// (shared/numbers/notGiftGroups.js). A group takes the three decisions a
// single row has, applied to every row in it, with one Undo:
//
//   POST /insights/review-preview          what the decision would change, read
//                                          live; changes nothing
//   POST /insights/review-group            the decision, on every row of the group
//   POST /insights/review-group/:batch/undo  every row the click decided, put back
//
// Body: { groupKey, giftIds, decision: keep|not_gift|partly, value (partly,
// dollars received per row), as }. The group is re-checked here, row by row:
// a row is decided only when it is this org's, still waiting for a decision,
// still reads as maybe-not-a-gift and still falls in `groupKey`. Any other id
// in the request is refused and left exactly as it was. Never auto-decided:
// a person clicks, and the click names the group. A raffle group is never
// partly a gift (the row's own rule). The rows are decided by the row's own
// code, whole or not at all (server/insights/reviewDecide.js, FIX-209), which
// also puts the Undo in Recent changes; the after-change step runs once, after
// the save, for everyone the group touched. Nothing sends.
"use strict";
const I = require("./insights");
const { query } = require("../../db");
const { newId } = require("../shared/newId");
const DECIDE = require("./reviewDecide"), STARTS = require("../core/giftStarts");
const NG = require("../../shared/numbers/notGiftGroups");
const { afterChange } = require("../effects/afterChange");
const { sumCents } = require("../../shared/numbers/money");

const DECISIONS = new Set(["keep", "not_gift", "partly"]);
const MAX_ROWS = 2000;
const NONE_WAIT = { error: "nothing", sentence: "None of these rows is waiting for a decision any more. Look at the list again." };
// Does this gift still read as one of the group `groupKey`?
const reads = (g, name, groupKey) => {
  const memo = [g.memo, g.notes].filter(Boolean).join(" · "), sig = I.notAGift(memo);
  return !!sig && NG.groupKey(sig.kind || "other", NG.patternOf(memo, [name])) === String(groupKey || "");
};

// The rows of `giftIds` that are in group `groupKey` now: { inGroup: [gift], outside: [id] }.
async function rowsOf(orgId, groupKey, giftIds) {
  const ids = [...new Set((Array.isArray(giftIds) ? giftIds : []).map(String))].slice(0, MAX_ROWS);
  if (!ids.length) return { inGroup: [], outside: [] };
  const rows = await query(`SELECT g.*, d.name AS donor_name FROM gifts g JOIN donors d ON d.erased_at IS NULL AND d.id = g.donor_id AND d.org_id = g.org_id
                             WHERE g.org_id = ? AND g.id = ANY(?::text[]) AND g.amount > 0
                               AND NOT EXISTS (SELECT 1 FROM insight_reviews r WHERE r.org_id = g.org_id AND r.gift_id = g.id)`, [orgId, ids]);
  const inGroup = rows.filter(g => reads(g, g.donor_name, groupKey));
  const ok = new Set(inGroup.map(g => g.id));
  return { inGroup, outside: ids.filter(id => !ok.has(id)) };
}
const valueCentsOf = v => { const n = Number(String(v == null ? "" : v).replace(/[$,\s]/g, "")); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null; };
const countWords = (n, one, many) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const said = words => (words ? ` ${words}` : "");
// FIX-272: people who have a newer next step keep it, and the one the gift had started stays closed.
const stayed = b => (!b || !b.keptThreads ? "" : b.keptThreads === 1 ? STARTS.KEPT_STEP : `${b.keptThreads.toLocaleString("en-US")} people have a newer next step open, so the ones these gifts started stay closed.`);
// The rows a decision leaves alone, by why (reviewDecide.js WHY), one sentence each. `will`: the preview, before the click.
function leftWords(left, valueCents, will = false) {
  const of = k => left.filter(l => l.kind === k).length, were = n => (will ? "would be" : n === 1 ? "was" : "were");
  const say = (k, one, many, end) => { const n = of(k); return n ? ` ${countWords(n, one, many)} ${end(n)}` : ""; };
  return (will ? say("attached", "row has", "rows have", () => "a receipt, a payment, a pledge or a thank-you attached and would be left for you to change from the gift itself.")
    : say("attached", "row has", "rows have", n => `something attached and ${were(n)} left for you to change from the gift itself.`))
    + say("membership", "row", "rows", n => `paid for a membership and ${were(n)} left for you to change from the gift itself.`)
    + say("value", "row is", "rows are", n => `for ${I.money(valueCents)} or less and ${were(n)} left as ${n === 1 ? "it is" : "they are"}.`)
    + say("split", "row says", "rows say", n => `what was received already and ${were(n)} left as ${n === 1 ? "it is" : "they are"}.`)
    + say("undated", "row has", "rows have", n => `no date and ${were(n)} left. Finance needs one, so add it from the person's profile first.`)
    + say("busy", "row is", "rows are", n => `being changed by somebody else right now and ${were(n)} left. Look at the list again.`);
}

function mount(app, { wrap, requireAuth, checkWriteAccess, actor }) {
  const bad = b => (!DECISIONS.has(b.decision) ? "Pick Keep as gifts, Partly a gift or Not a gift."
    : !b.groupKey ? "Which group? Open the list again." : null);

  // What the click would change. Read only: a POST because it carries the group's ids.
  app.post("/insights/review-preview", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const orgId = req.user.orgId, b = req.body || {};
    const no = bad(b); if (no) return res.status(400).json({ error: "bad_request", sentence: no });
    const { inGroup, outside } = await rowsOf(orgId, b.groupKey, b.giftIds);
    const value = b.decision === "partly" ? valueCentsOf(b.value) : 0;
    if (b.decision === "partly" && !value) return res.status(400).json({ error: "need_value", sentence: "Enter the value each person received, in dollars." });
    const why = await DECIDE.leaveReasons(orgId, inGroup, { decision: b.decision, valueCents: value });
    const p = await NG.preview(query, orgId, inGroup.filter(g => !why.has(g.id)).map(g => g.id), b.decision, value);
    res.json({ ...p, outside: outside.length, attached: [...why.values()].filter(w => w.kind === "attached").length, sentence: p.sentence + leftWords([...why.values()], value, true) });
  }));

  app.post("/insights/review-group", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const orgId = req.user.orgId, b = req.body || {}, a = actor(req);
    const why = bad(b); if (why) return res.status(400).json({ error: "bad_request", sentence: why });
    const { inGroup, outside } = await rowsOf(orgId, b.groupKey, b.giftIds);
    if (!inGroup.length) return res.status(409).json(NONE_WAIT);
    if (b.decision === "partly" && inGroup.some(g => (I.notAGift([g.memo, g.notes].filter(Boolean).join(" · ")) || {}).kind === "raffle")) {
      return res.status(400).json({ error: "raffle", sentence: "Raffle tickets are never a gift, not even in part. Mark them Not a gift." });
    }
    const valueCents = b.decision === "partly" ? valueCentsOf(b.value) : 0;
    if (b.decision === "partly" && !valueCents) return res.status(400).json({ error: "need_value", sentence: "Enter the value each person received, in dollars." });
    const before = await NG.preview(query, orgId, [], "keep");
    const batchId = newId("rvb");
    const r = await DECIDE.decideMany(orgId, a, inGroup.map(g => g.id), { decision: b.decision, as: b.as, valueCents, batchId, still: (g, name) => reads(g, name, b.groupKey) });
    const done = r.done.length, contacts = r.contacts, elsewhere = outside.length + r.gone.length;
    if (!done && !r.left.length) return res.status(409).json(NONE_WAIT);   // decided by somebody else while this one waited
    if (done && b.decision !== "keep") await afterChange(orgId, r.donorIds, { door: "gift_form", recalc: false, starts: false }).catch(e => console.error("[review-group] after-change:", e.message));
    if (req.audit) { req.audit.entity("insight_review_batch", batchId); req.audit.after({ decision: b.decision, groupKey: b.groupKey, rows: done, giftIds: r.done.map(g => g.id), contacts }); }
    const what = b.decision === "keep" ? "kept as gifts" : b.decision === "partly" ? "marked partly a gift" : "marked not a gift";
    // what happened, read again now (the preview said what would)
    const now = await NG.preview(query, orgId, [], "keep");
    const usd = c => `$${Math.round(c / 100).toLocaleString("en-US")}`;
    const changed = `Lifetime giving went from ${usd(before.lifetimeBeforeCents)} to ${usd(now.lifetimeBeforeCents)}${contacts ? `; ${countWords(contacts, "person has", "people have")} no gifts left and ${contacts === 1 ? "is a contact" : "are contacts"} now` : ""}.`;
    res.json({ ok: true, batchId, decision: b.decision, done, cents: sumCents(r.done), skipped: r.left.map(l => ({ giftId: l.giftId, sentence: l.sentence })), outside: elsewhere, contacts,
      undo: done ? `/insights/review-group/${batchId}/undo` : null,
      sentence: `${countWords(done, "row", "rows")} ${what}.${b.decision === "keep" || !done ? "" : ` ${changed}`}${said(STARTS.stoppedByMany(r.stopped || {}))}${leftWords(r.left, valueCents)}${elsewhere ? ` ${countWords(elsewhere, "row was", "rows were")} not in this group and ${elsewhere === 1 ? "was" : "were"} left as ${elsewhere === 1 ? "it was" : "they were"}.` : ""}` });
  }));

  app.post("/insights/review-group/:batchId/undo", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const orgId = req.user.orgId, batchId = String(req.params.batchId);
    const r = await DECIDE.undoMany(orgId, actor(req), { batchId });
    if (!r) return res.status(404).json({ error: "Not found" });
    if (r.donorIds.length) await afterChange(orgId, r.donorIds, { door: "gift_form", recalc: false, starts: false }).catch(e => console.error("[review-group undo] after-change:", e.message));
    const undone = r.undone.length, why = [...new Set(r.left.map(l => l.sentence))].map(w => ({ w, n: r.left.filter(l => l.sentence === w).length }));
    if (req.audit) { req.audit.entity("insight_review_batch", batchId); req.audit.after({ undone, giftIds: r.undone.map(x => x.gift_id), left: r.left.map(l => l.giftId) }); }
    res.json({ ok: true, undone, failed: r.left.map(l => ({ giftId: l.giftId, sentence: l.sentence })),
      sentence: (r.left.length ? `${countWords(undone, "row", "rows")} put back.${why.map(({ w, n }) => ` ${countWords(n, "row stays", "rows stay")} as ${n === 1 ? "it is" : "they are"}. ${w}`).join("")}`
        : `Put back as ${undone === 1 ? "it was" : "they were"}: ${countWords(undone, "row", "rows")}.`) + said(STARTS.goOnWords(r.goesOn || {}, true)) + said(stayed(r.goesOn)) });
  }));
}

module.exports = { mount, rowsOf };
