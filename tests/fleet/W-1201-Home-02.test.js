// fleet: "Done on This week's five offers no Undo anywhere (Home, profile, moves browser, audit log all checked in Wave 7). One misclick costs a director their top move for the week with no recovery."
// fixed by: NUMBERS-13 item 4
// inputs: people the five can pick (made-up), Done on one and Not now on another, then Reopen on each
//
// POST /home/five/:id/reopen puts a Done, Not now or Doesn't fit back: the row open, the outcome the click wrote gone,
// the person Not now brought in out again. Home's Undo toast calls it; the moves browser lists this week's handled
// moves (GET /home/moves/handled) with Reopen. insights.test §11 holds it on a pinned week; this file on today's.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, give, run, wait } = require("./lib/org");
const { dayOffset } = require("../clock");

run(async () => {
  const tok = await freshOrg("org_fleet_w1201five", "Fleet Five Walk");
  // main-fix (3 Dec): the five has to have people on ANY day. Gifts at -700 and -330 days made the newest gift
  // 330 days old, so the deck read the data as stale (insights.js: dataEnd is the last gift when it is over
  // 30 days old) and nobody was late; the only moves were year-end givers whose -330 gift fell in last
  // December, which held from late November to Dec 1 only. Now: two gifts 200 days apart (no usual month,
  // so the 274-day rule decides), the last one 300 days back (late, within 18 months), and one recent
  // first gift from someone else so the data runs to today. Seven Lapsing moves and one Second gift, every day.
  const names = ["Halvard Pikeman", "Margit Chenoweth", "Rosalind Ferrar", "Augustin Lowe", "Delphine Oakes", "Cosimo Reyne", "Ilse Varga"];
  for (const [i, n] of names.entries()) { const id = await person(tok, n); for (const back of [-500, -300]) await give(tok, id, { amount: 150 + 40 * i, date: dayOffset(back - i), paymentMethod: "Check" }); }
  await give(tok, await person(tok, "Wendeline Ashcombe"), { amount: 60, date: dayOffset(-5), paymentMethod: "Check" });
  let five = null;
  for (let k = 0; k < 30 && !(five && five.open && five.open.length); k++) { five = (await api("POST", "/home/five/start", tok, {})).body; if (five && five.preparing) { five = null; await wait(1000); } }
  ok("the five has people", five && five.open && five.open.length >= 2, five);
  const [a, b] = five.open;
  const done = (await api("POST", `/home/five/${a.id}/done`, tok, {})).body;
  const skip = (await api("POST", `/home/five/${b.id}/skip`, tok, { why: "not_now" })).body;
  ok("Done and Not now each answer with the Undo that reopens them", done.undo && done.undo.id === a.id && skip.undo && skip.undo.id === b.id, { d: done.undo, s: skip.undo });
  const h = (await api("GET", "/home/moves/handled", tok)).body;
  ok("the moves browser lists both, each with Reopen", ["done", "not_now"].every(st => (h.rows || []).some(r => r.state === st && r.reopen)), h);
  const r1 = await api("POST", `/home/five/${a.id}/reopen`, tok, {});
  const r2 = await api("POST", `/home/five/${b.id}/reopen`, tok, {});
  const after = (await api("GET", "/home/five", tok)).body;
  const ids = (after.open || []).map(r => r.donorId);
  ok("Reopen puts both back in the five, and the person Not now brought in goes back out", r1.status === 200 && r2.status === 200 && ids.includes(a.donorId) && ids.includes(b.donorId)
    && JSON.stringify([...ids].sort()) === JSON.stringify(five.open.map(r => r.donorId).sort()), { r1: r1.body, r2: r2.body, ids });
  ok("nothing is left to reopen", ((await api("GET", "/home/moves/handled", tok)).body.rows || []).length === 0);
  // Harborlight's two were marked before this build: no outcome_id, no replaced_by. Reopen finds them by the click's moment.
  const ORGF = "org_fleet_w1201five";
  const oc = async id => Number((await q(`SELECT COUNT(*)::int AS n FROM insight_outcomes WHERE org_id=$1 AND $2 = ANY(donor_ids)`, [ORGF, id]))[0].n);
  await api("POST", `/home/five/${a.id}/done`, tok, {});
  await api("POST", `/home/five/${b.id}/skip`, tok, { why: "not_now" });
  // HONEST-7 item 5: a Done now brings someone in. A Done from before NUMBERS-13 brought nobody, so that one is taken out
  // here to make the row as old Harborlight rows are.
  await q(`DELETE FROM home_week_five WHERE org_id=$1 AND id = (SELECT replaced_by FROM home_week_five WHERE org_id=$1 AND id=$2)`, [ORGF, a.id]);
  await q(`UPDATE home_week_five SET outcome_id=NULL, replaced_by=NULL WHERE org_id=$1 AND id = ANY($2)`, [ORGF, [a.id, b.id]]);
  const oa = await oc(a.donorId);
  await api("POST", `/home/five/${a.id}/reopen`, tok, {});
  await api("POST", `/home/five/${b.id}/reopen`, tok, {});
  const leg = ((await api("GET", "/home/five", tok)).body.open || []).map(r => r.donorId);
  ok("a pre-build Done and Not now reopen the same way: both back, the Done's outcome gone, the replacement out", oa >= 1 && (await oc(a.donorId)) === oa - 1
    && JSON.stringify([...leg].sort()) === JSON.stringify(five.open.map(r => r.donorId).sort()), { leg, oa });
});
