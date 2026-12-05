// fleet: "Thank-you Mark sent has no Undo once the toast expires and no Recent changes entry; restoring one donor's queue took per-gift un-thanking of 39 gifts."
// fixed by: SAFE-3
// inputs: three made-up donors with a gift each, their drafts opened, then Home's Mark all as sent; then Recent changes and its Undo, and the audit log
//
// SAFE-3 item 5. Mark sent is one batch: one audit row ("marked 3 thank-yous sent"), one Recent changes row with
// Undo, and the Undo puts every draft and every gift back. Red on main: no Recent changes row.
"use strict";
const { api, q, ok } = require("../helpers");
const { freshOrg, person, give, wait, run } = require("./lib/org");
const { BASE } = require("../helpers");

const ORG = "org_fleet_w1204ty";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1204-Thanks-S5 (test)");
  const { civilDay } = require("../clock");
  const today = civilDay(undefined, "America/New_York");
  for (const n of ["Orla Fenwick", "Piers Ambrose", "Quilla Northcote"]) await give(tok, await person(tok, n), { amount: 30, date: today });
  let drafts = [];
  for (let i = 0; i < 30 && drafts.length < 3; i++) { drafts = (((await api("GET", "/thank-yous", tok)).body || {}).drafts || []); if (drafts.length < 3) await wait(150); }
  for (const d of drafts) await fetch(`${BASE}/thank-yous/${d.id}/opened`, { method: "POST", headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" } });
  const all = await api("POST", "/thank-yous/mark-all-sent", tok);
  ok("Mark all as sent marks the three", all.status === 200 && all.body.marked === 3, all.body);
  const rc = (((await api("GET", "/recent-changes", tok)).body || {}).rows || []).filter(r => r.kind === "thank_you_sent");
  ok("Recent changes has 'Marked 3 thank-yous sent.' with Undo, after the toast", rc.length === 1 && rc[0].sentence === "Marked 3 thank-yous sent." && !!rc[0].undo, rc);
  let au = [];
  for (let i = 0; i < 20 && !au.length; i++) { au = await q(`SELECT summary FROM fin_audit_log WHERE org_id=$1 AND request_path='/thank-yous/mark-all-sent'`, [ORG]); if (!au.length) await wait(150); }
  ok("the audit log names it once: 'marked 3 thank-yous sent'", au.length === 1 && au[0].summary === "marked 3 thank-yous sent", au);
  const undo = rc[0] ? await api(rc[0].undo.method, rc[0].undo.path, tok, rc[0].undo.body || {}) : { status: 0 };
  const back = (((await api("GET", "/thank-yous", tok)).body || {}).drafts || []);
  const thanked = await q(`SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1 AND thanked_at IS NOT NULL`, [ORG]);
  ok("its Undo puts all three back: waiting again, no gift thanked", undo.status === 200 && back.length === 3 && thanked[0].n === 0, { undo: undo.body, back: back.length, thanked: thanked[0].n });
});
