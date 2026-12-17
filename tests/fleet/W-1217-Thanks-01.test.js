// fleet: "Thank-you queue: the first drafts are for gifts from 2016, ahead of this week's gifts."
// fixed by: FIX-63
// inputs: open drafts for a $9,000 gift and a $40 gift from 2016, and for gifts of $60, $500 and $75 since the org started
//
// A draft is ready only when its gift is dated on or after the org's first day with Steward, newest gift first. The rest
// wait in "From before you used Steward", with one Clear and one Undo. Red on main: the 2016 $9,000 gift is first.
"use strict";
const { execFileSync } = require("child_process");
const path = require("path");
const { api, q, ok } = require("../helpers");
const { freshOrg, person, give, run, cents } = require("./lib/org");
const { dayOffset } = require("../clock");

const ORG = "org_fleet_w1217t1";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1217-Thanks-01 (test)");
  const ids = {};
  for (const [k, name, amount, date] of [["old1", "Ottoline Crake", 9000, "2016-05-04"], ["old2", "Barnaby Sallow", 40, "2016-11-20"], ["a", "Perpetua Lanyon", 60, dayOffset(-20)], ["b", "Crispin Hale", 500, dayOffset(-9)], ["c", "Verity Ashlock", 75, dayOffset(-2)]]) {
    const id = await person(tok, name);
    ids[k] = await give(tok, id, { amount, date });
    await q(`INSERT INTO thank_you_drafts (id,org_id,donor_id,gift_id,body,voice) VALUES ($1,$2,$3,$4,'Dear friend, thank you.','plain') ON CONFLICT (org_id,gift_id) DO NOTHING`, [`tyd_w1217_${k}`, ORG, id, ids[k]]);
  }
  await q(`UPDATE donors SET created_at = NOW() - INTERVAL '60 days' WHERE org_id=$1`, [ORG]);   // with Steward for 60 days
  const list = async () => (await api("GET", "/thank-yous", tok)).body || {};
  const of = r => (r.drafts || []).map(d => d.giftId), old = r => ((r.before || {}).drafts || []).map(d => d.giftId);
  const r = await list();
  ok("the ready list is the three gifts since Steward, newest first, and its count and dollars are theirs", JSON.stringify(of(r)) === JSON.stringify([ids.c, ids.b, ids.a]) && r.count === 3 && r.cents === 63500 && /^Three thank-yous ready/.test(r.headline || ""), { n: of(r).length, count: r.count, cents: r.cents });
  ok("the two 2016 gifts are in their own section, with a count and dollars", r.before && r.before.label === "From before you used Steward" && r.before.count === 2 && r.before.cents === 904000 && old(r).length === 2, r.before && { count: r.before.count, cents: r.before.cents });
  const opens = async k => { const f = (await api("GET", `/figures/${k}/rows`, tok)).body || {}; return (f.rows || []).reduce((n, x) => n + Math.round(Number(x.amount) * 100), 0); };
  const sums = [await opens("thanks-ready"), await opens("thanks-before")];
  ok("each total opens the gifts behind it, to the cent", sums[0] === 63500 && sums[1] === 904000, sums);
  const cards = (await api("GET", "/home/cards", tok)).body || {}, q1 = (await api("GET", "/agent/waiting", tok)).body || {};
  ok("Home's Thank-yous tab counts the same three", cards.thankYous && cards.thankYous.ready === 3, cards.thankYous && cards.thankYous.ready);
  ok("and no other queue offers a 2016 one", !JSON.stringify(q1).includes("tyd_w1217_old"), Object.keys(q1));

  await q(`UPDATE thank_you_drafts SET opened_at=NOW() WHERE org_id=$1 AND gift_id = ANY($2)`, [ORG, [ids.a, ids.b, ids.c]]);
  const dry = execFileSync("node", [path.join(__dirname, "../../scripts/ops/fix63-old-thank-yous.js"), "--org", ORG], { env: { ...process.env, DB_SSL: "disable" }, encoding: "utf8" });
  ok("the script's dry run counts the two, names nobody and writes nothing", new RegExp(`${ORG}  2 for gifts dated before`).test(dry) && /Dry run/.test(dry) && !/Crake|Sallow/.test(dry) && old(await list()).length === 2, dry);

  const cl = (await api("POST", "/thank-yous/before/clear", tok)).body || {}, after = await list();
  ok("Clear sets both aside, leaves the three, and marks no gift thanked", cl.cleared === 2 && old(after).length === 0 && after.count === 3
    && Number((await q(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1 AND thanked_at IS NOT NULL`, [ORG]))[0].n) === 0, cl);
  const rec = (await api("GET", "/recent-changes", tok)).body || {};
  ok("Recent changes has it as one row with Undo", (rec.rows || rec.changes || rec.recent || []).filter(x => /from before you used Steward/.test(x.sentence || "")).length === 1 && !/Skipped the \$9,000/.test(JSON.stringify(rec)), rec);
  const un = cl.undo ? await api("POST", cl.undo.path, tok) : {}, back = await list();
  ok("Undo puts both back in their section", un.status === 200 && old(back).length === 2 && back.count === 3, un.body);

  const all = (await api("POST", "/thank-yous/mark-all-sent", tok)).body || {}, end = await list();
  ok("Mark all as sent takes the three it listed and never an old one", all.marked === 3 && end.count === 0 && old(end).length === 2, all);
  const ap = execFileSync("node", [path.join(__dirname, "../../scripts/ops/fix63-old-thank-yous.js"), "--org", ORG, "--apply"], { env: { ...process.env, DB_SSL: "disable" }, encoding: "utf8" });
  ok("--apply sets them aside by system:fix-63, with one audit row", /2 drafts set aside/.test(ap) && old(await list()).length === 0
    && (await q(`SELECT record_count FROM fin_audit_log WHERE org_id=$1 AND user_id='system:fix-63'`, [ORG])).length === 1, ap);
});
