// tests/lib/fix273Mail.js · FIX-273 item 5, §3c of tests/auto1-send.test.js. AN AUTOMATIC EMAIL ABOUT SILENCE WAITS WHILE
// STEWARD CAN'T READ WHERE THEY GIVE, AND IS SKIPPED WHEN THEY GAVE AFTER ALL. The mail sink decides.
//
// HOW IT GOES RED: on main all five are emailed on the first morning. With `heldBySilence` taken out of autoSkipReason, the same.
"use strict";
module.exports.silence = async ({ ok, api, q, captured, org, tok, sys, sendDay, at, addDays }) => {
  console.log("\n§3c FIX-273: an email about silence, while Steward can't read where they give");
  const src = (id, provider, status) => q(`INSERT INTO giving_sources (id,org_id,provider,display_name,status,last_synced_at,last_error,created_by,created_by_name) VALUES ($1,$2,$3,$3,$4,NOW()-INTERVAL '12 days',$5,${sys})`, [id, org, provider, status, status === "error" ? "refused" : null]);
  await src("gs_a1_down", "givebutter", "error"); await src("gs_a1_fine", "square", "active");
  const WHO = [["came", "Yara Holt", "gs_a1_down", "lapsed"], ["still", "Yves Lund", "gs_a1_down", "lapsed"], ["fine", "Zoe Park", "gs_a1_fine", "lapsed"], ["hand", "Abe Long", "gs_a1_down", null], ["happy", "Bea Marlow", "gs_a1_down", "birthday"]];
  for (const [k, name, gs] of WHO) {
    await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,created_by,created_by_name,auto_email) VALUES ($1,$2,$3,$4,'active','["donor"]'::jsonb,${sys},true)`, [`d_s_${k}`, org, name, `s-${k}@auto1.example`]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,giving_source_id,created_at,created_by,created_by_name) VALUES ($1,$2,$3,100,$4,'cash',$5,NOW()-INTERVAL '1 year',${sys})`, [`g_s_${k}`, org, `d_s_${k}`, addDays(sendDay, -370), gs]);
  }
  const ap = await api("POST", "/journeys/ct_a1/apply", tok, { donorIds: WHO.map(w => `d_s_${w[0]}`) });
  for (const [k, , , key] of WHO) if (key) await q(`UPDATE cultivation_plans SET trigger_key=$2, trigger_event=$2 || ':' || donor_id WHERE org_id=$3 AND donor_id=$1`, [`d_s_${k}`, key, org]);
  const sent = k => captured.filter(c => c.to.includes(`s-${k}@auto1.example`)).length, all = () => Object.fromEntries(WHO.map(([k]) => [k, sent(k)]));
  const run = () => api("POST", "/journey-sends/run", tok, { now: at }), is = async k => (await q(`SELECT status, reason FROM journey_sends WHERE org_id=$1 AND donor_id=$2`, [org, `d_s_${k}`]))[0];
  const first = await run(), a = all(), waiting = await is("still");
  ok("§3c while it can't be read, the email about silence waits", ap.status < 300 && a.came === 0 && a.still === 0 && waiting.status === "scheduled" && first.body.waited === 2, [ap.status, a, waiting, first.body]);
  ok("§3c …and goes to whoever gives through one that answers, whoever staff started by hand, and for any other reason", a.fine === 1 && a.hand === 1 && a.happy === 1, a);
  const going = JSON.stringify((await api("GET", "/going-out", tok)).body);
  ok("§3c …and Going out says what it waits for", going.includes("Waits until Steward can read Givebutter again"), going.slice(0, 400));
  // It answers again: Yara had given, Yves hadn't.
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,giving_source_id,created_by,created_by_name) VALUES ('g_s_new',$1,'d_s_came',100,$2,'cash','gs_a1_down',${sys})`, [org, addDays(sendDay, -20)]);
  await q(`UPDATE giving_sources SET status='active' WHERE id='gs_a1_down'`);
  await run(); const b = all(), came = await is("came");
  ok("§3c once it can be read: whoever gave is not emailed, and the reason is kept", b.came === 0 && came.status === "skipped" && came.reason === "gave_after_all", [b, came]);
  ok("§3c …and whoever didn't gets it, once", b.still === 1 && (await is("still")).status === "sent", b);
};
