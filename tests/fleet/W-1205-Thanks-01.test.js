// fleet: "click Skip on a draft and let the toast expire (about 90 seconds). There is then no path back ... The audit vocabulary includes 'unskip' and 'restored a draft', but no screen exposes them."
// fixed by: SAFE-4
// inputs: two made-up donors with a gift each; one draft skipped (Skip), one set aside (Not sending this); then the Skipped list, Recent changes, Restore
//
// SAFE-4 item 1. Every skipped draft is on Acknowledgments' Skipped list with Restore, and a skip she made is in
// Recent changes with Undo. Red on main: GET /thank-yous/skipped is a 404 and Recent changes has no skip row.
"use strict";
const { api, q, ok } = require("../helpers");
const { freshOrg, person, give, wait, run } = require("./lib/org");

const ORG = "org_fleet_w1205ty";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1205-Thanks-01 (test)");
  const { civilDay } = require("../clock");
  const today = civilDay(undefined, "America/New_York");
  const a = await person(tok, "Rowan Ashdale"), b = await person(tok, "Tamsin Greaves");
  await give(tok, a, { amount: 300, date: today }); await give(tok, b, { amount: 45, date: today });
  let drafts = [];
  for (let i = 0; i < 30 && drafts.length < 2; i++) { drafts = (((await api("GET", "/thank-yous", tok)).body || {}).drafts || []); if (drafts.length < 2) await wait(150); }
  const da = drafts.find(d => d.donorId === a), db = drafts.find(d => d.donorId === b);
  ok("two drafts waiting", !!da && !!db, drafts.length);
  const sk = await api("POST", `/thank-yous/${da.id}/skip`, tok);
  const dm = await api("POST", "/drafts/dismiss", tok, { drafts: [{ kind: "thank_you", id: db.id }] });
  ok("Skip and Not sending this both answer", sk.status === 200 && dm.status === 200, { sk: sk.status, dm: dm.status });
  const list = await api("GET", "/thank-yous/skipped", tok);
  const ids = ((list.body || {}).drafts || []).map(d => d.id);
  ok("the Skipped list holds both, with the $300 one named", list.status === 200 && ids.includes(da.id) && ids.includes(db.id)
    && /\$300 thank-you to Rowan Ashdale/.test(((list.body.drafts || []).find(d => d.id === da.id) || {}).sentence || ""), list.body);
  const rc = (((await api("GET", "/recent-changes", tok)).body || {}).rows || []).filter(r => r.kind === "thank_you_skipped");
  ok("Recent changes lists both skips with Bring back", rc.length === 2 && rc.every(r => r.undo && /unskip$/.test(r.undo.path)), rc);
  const back = rc.find(r => r.undo.path.includes(da.id));
  const u = back ? await api(back.undo.method, back.undo.path, tok, back.undo.body) : { status: 0 };
  const r2 = await api("POST", `/thank-yous/${db.id}/unskip`, tok);   // Restore on the list
  const waiting = ((((await api("GET", "/thank-yous", tok)).body) || {}).drafts || []).map(d => d.id);
  const after = ((await api("GET", "/thank-yous/skipped", tok)).body || {}).drafts || [];
  ok("Bring back and Restore put both back in the thank-you list, and the Skipped list is empty",
    u.status === 200 && r2.status === 200 && waiting.includes(da.id) && waiting.includes(db.id) && after.length === 0, { u: u.status, r2: r2.status, waiting, after: after.length });
  const dis = (((await api("GET", "/drafts/dismissed", tok)).body) || {}).drafts || [];
  ok("the restored draft is off Communications' Dismissed list too", !dis.some(d => d.id === db.id), dis);
  const rc2 = (((await api("GET", "/recent-changes", tok)).body || {}).rows || []).filter(r => r.kind === "thank_you_skipped");
  ok("and its Recent changes rows are gone", rc2.length === 0, rc2);
  const left = await q(`SELECT COUNT(*)::int AS n FROM thank_you_drafts WHERE org_id=$1 AND (skipped_by IS NOT NULL OR archived_at IS NOT NULL)`, [ORG]);
  ok("no skip mark is left on either draft", left[0].n === 0, left);
});
