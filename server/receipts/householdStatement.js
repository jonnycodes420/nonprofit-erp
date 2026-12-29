// server/receipts/householdStatement.js · FLOWS-11 item 3 (W-1114-Finance-29). ONE YEAR-END
// STATEMENT FOR A HOUSEHOLD.
//
// "The Two Household" gave $100 combined ($60 by House One, $40 by House Two), and the only
// statements Steward made were per person: #00007 for $60 and #00008 for $40. The combined $100
// was on neither. A household that files together asks for one statement.
//
// This is the STATEMENT only. Tax receipts stay per giver (receipts-and-tax.md: one receipt per
// gift, to the person who gave it), and the per-person statement stays exactly as it is. The
// household statement lists each member's gifts under their name and the combined total, footed
// in cents by statementTotals.js, the per-person statement's own function, so the household's
// total is always the members' statements added up.
//
// YEAREND-1: it is planned by statementPlan.js and made by statementIssue.js, as everyone's is. A member who was erased,
// is in Trash or has nothing left to state is not on it, and the profile's panel says who and why (FIX-211); one who has died is, since the household files for that year. Making it emails nothing.
//
// It is stored as its own receipt type, `household_year_end`, on the primary member's record with
// `household_id`, so it never takes the place of anyone's own statement
// (receipts_active_statement_uk covers `year_end` only). Making it again voids the earlier one, as
// the per-person statement does.
"use strict";
const PLAN = require("./statementPlan");

const TYPE = "household_year_end";

// The members, the primary first, and whether they share one mailing address (the default choice).
async function householdChoice(query, orgId, householdId) {
  const [hh] = await query("SELECT id, name, primary_donor_id FROM households WHERE id = ? AND org_id = ?", [householdId, orgId]);
  if (!hh) return null;
  const members = await query(`SELECT id, name, email, address, address2, city, state, zip FROM donors
                                WHERE org_id = ? AND household_id = ? AND deleted_at IS NULL AND erased_at IS NULL
                                ORDER BY (id = ?) DESC, name, id`, [orgId, householdId, hh.primary_donor_id || ""]);
  const key = m => [m.address, m.address2, m.city, m.state, m.zip].map(x => String(x || "").trim().toLowerCase().replace(/\s+/g, " ")).join("|");
  const withAddr = members.filter(m => String(m.address || "").trim());
  const shared = members.length > 1 && withAddr.length === members.length && new Set(members.map(key)).size === 1;
  return {
    household: { id: hh.id, name: hh.name, primaryId: hh.primary_donor_id || (members[0] && members[0].id) || null },
    members: members.map(m => ({ id: m.id, name: m.name })),
    sharedAddress: shared,
    defaultChoice: shared ? "household" : "person",
    sentence: shared
      ? `${members.length === 2 ? "Both" : `All ${members.length}`} share one mailing address, so one statement for the household is the default. Each person's own statement is still there.`
      : "They don't share one mailing address on file, so each person's own statement is the default. One statement for the household is still there.",
  };
}

function mountHousehold(app, ctx) {
  const { requireAuth, checkWriteAccess, wrap, query, actor, issuer, refusal, emailOne } = ctx;

  app.get("/households/:id/statement-choice", requireAuth, wrap(async (req, res) => {
    const c = await householdChoice(query, req.user.orgId, req.params.id);
    if (!c) return res.status(404).json({ error: "Household not found" });
    res.json(c);
  }));

  // What the household's statement for `year` would say, written nowhere (the truth check reads it).
  app.get("/households/:id/year-end-statement/preview", requireAuth, wrap(async (req, res) => {
    const orgId = req.user.orgId, year = parseInt(req.query.year, 10);
    if (!year) return res.status(400).json({ error: "year required" });
    const c = await householdChoice(query, orgId, req.params.id);
    if (!c) return res.status(404).json({ error: "Household not found" });
    const plan = await PLAN.planHousehold(query, orgId, req.params.id, year, { today: await issuer.today(orgId), asked: true }), e = plan.entry;
    res.json({ household: c.household, year, totalCents: e ? e.totalCents : 0, deductibleCents: e ? e.deductibleCents : 0,
               members: e ? e.people.map(p => ({ id: p.id, name: p.name, totalCents: p.totalCents, lines: e.lines.filter(l => l.giver === p.name).length })) : [],
               notOn: (e || plan).notOn || [] });
  }));

  app.post("/households/:id/year-end-statement", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const orgId = req.user.orgId, b = req.body || {}, year = parseInt(b.year, 10);
    if (!year) return res.status(400).json({ error: "year required" });
    const [org] = await query("SELECT * FROM orgs WHERE id = ?", [orgId]);
    const not = await refusal(org);
    if (not) return res.status(not.status).json(not.body);
    const out = await issuer.issueHousehold(org, req.params.id, year, { by: actor(req), includeHours: b.includeHours === true, asked: true });
    if (!out.receipt) return res.status(out.skipped === "not_found" ? 404 : 400).json({ error: out.sentence, reason: out.skipped, sentence: out.sentence });
    if (b.send === true) await emailOne(org, out.receipt, actor(req));
    const [row] = await query("SELECT * FROM receipts WHERE id = ?", [out.receipt.id]);
    res.status(201).json({ ...row, notOn: out.entry.notOn || [] });   // FIX-211: who isn't on it, and why, for staff; the paper is as it was
  }));
}

module.exports = { mountHousehold, householdChoice, TYPE };
