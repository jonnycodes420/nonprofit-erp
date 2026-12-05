// fleet: "Deleting the gift that paid for a membership does not cancel the membership, and no cancel or remove control for an active membership exists on any screen."
// fixed by: SAFE-4
// inputs: a made-up $60 yearly level; three made-up members; cancel today + Undo, cancel at term end + the sweep, and deleting the gift that paid for one
//
// SAFE-4 item 2. Cancel membership asks (GET), cancels today or at term end, and Undo puts it back. Deleting the
// only gift that paid for a current membership asks first (409 membership_paid) and, on "cancel", cancels it.
// Red on main: no GET question, the term-end choice is ignored, and the delete leaves the membership active.
"use strict";
const { api, q, ok } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");

const ORG = "org_fleet_w1205mb";
const status = async id => ((await q(`SELECT status, ends_at_term FROM memberships WHERE id=$1`, [id]).catch(() => [{}]))[0] || {});
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1205-Members-01 (test)");
  const lv = await api("POST", "/membership-levels", tok, { name: "Fleet W11 Test Level", price: 60, term: "12_months" });
  ok("a level", lv.status === 201, lv.body);
  const join = async name => { const d = await person(tok, name); const r = await api("POST", `/donors/${d}/memberships`, tok, { levelId: lv.body.id, paymentMethod: "check" });
    return { donorId: d, id: r.body && (r.body.membership ? r.body.membership.id : r.body.id), giftId: r.body && (r.body.membership ? r.body.membership.gift_id : r.body.giftId), body: r.body }; };
  const a = await join("Ines Marchbank"), b = await join("Oswin Pellow"), c = await join("Wren Halloway");
  ok("three current members", !!a.id && !!b.id && !!c.id, [a.body, b.body]);

  // 1. Cancel today, then Undo
  const qa = await api("GET", `/memberships/${a.id}/cancel`, tok);
  ok("the confirm's question names both ways", qa.status === 200 && /Cancel today/.test(qa.body.today || "") && /At term end/.test(qa.body.termLabel || ""), qa.body);
  const ca = await api("POST", `/memberships/${a.id}/cancel`, tok, { when: "today" });
  ok("Cancel today cancels it, with an Undo", ca.status === 200 && (await status(a.id)).status === "cancelled" && !!(ca.body.undo && ca.body.undo.path), ca.body);
  const rc = (((await api("GET", "/recent-changes", tok)).body || {}).rows || []).filter(r => r.kind === "effect_membership_cancel");
  ok("Recent changes lists the cancel with Undo", rc.length === 1 && /Cancelled Ines Marchbank's Fleet W11 Test Level membership/.test(rc[0].sentence), rc);
  const ua = ca.body.undo ? await api("POST", ca.body.undo.path, tok, ca.body.undo.body) : { status: 0 };
  ok("Undo puts it back to active, and the Recent changes row goes", ua.status === 200 && (await status(a.id)).status === "active"
    && !((((await api("GET", "/recent-changes", tok)).body || {}).rows || []).some(r => r.kind === "effect_membership_cancel")), ua.body);
  const line = await q(`SELECT COUNT(*)::int AS n FROM interactions WHERE org_id=$1 AND donor_id=$2 AND note ILIKE '%membership cancelled%'`, [ORG, a.donorId]);
  ok("and its timeline line is taken away", line[0].n === 0, line);

  // 2. At term end: current until then, no renewal, cancelled by the sweep after it
  const cb = await api("POST", `/memberships/${b.id}/cancel`, tok, { when: "term_end" });
  const sb = await status(b.id);
  ok("At term end leaves it active and set to end", cb.status === 200 && sb.status === "active" && sb.ends_at_term === true, { cb: cb.body, sb });
  const [exp] = await q(`SELECT (expires_on::date + 1)::text AS d FROM memberships WHERE id=$1`, [b.id]);
  await api("POST", "/memberships/run-sweep", tok, { today: exp.d });
  ok("the sweep the day after its term cancels it (not grace)", (await status(b.id)).status === "cancelled", await status(b.id));

  // 3. Deleting the gift that paid for it asks, and "cancel" cancels it
  const d1 = await api("DELETE", `/gifts/${c.giftId}`, tok);
  ok("deleting the paying gift asks first, and nothing is deleted", d1.status === 409 && d1.body.error === "membership_paid"
    && (await q(`SELECT COUNT(*)::int AS n FROM gifts WHERE id=$1`, [c.giftId]))[0].n === 1, d1.body);
  const d2 = await api("DELETE", `/gifts/${c.giftId}?membership=cancel`, tok);
  ok("with 'cancel' the gift goes and the membership is cancelled", d2.status === 200 && (await status(c.id)).status === "cancelled"
    && (await q(`SELECT COUNT(*)::int AS n FROM gifts WHERE id=$1`, [c.giftId]))[0].n === 0, { d2: d2.body, st: await status(c.id) });
});
