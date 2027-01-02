// tests/lib/fix280Checks.js · FIX-280, §10 of tests/status1-on-time.test.js. SOMEBODY IS CALLED QUIET ONLY FOR DAYS STEWARD
// COULD HAVE SEEN THEIR GIFT. An organization of its own, a Givebutter that can't be read and a Square that can.
//
// HOW IT GOES RED: on main, and with the question asked as of today, Nia and Omar are called quiet.
"use strict";
const { drainQueue } = require("../helpers");
const orgTime = require("../../shared/numbers/orgTime");
const { testNow } = require("../clock");

async function silenceOnlyWhereItCanSee({ ok, q, api, login, today }) {
  console.log("\n§10 FIX-280: quiet only for days Steward could have seen their gift");
  const bcrypt = require("bcryptjs"), T = testNow().toString(36), ORG = `org_s280_${T}`, ago = n => orgTime.addDays(today, -n), me = "'system:test/fix280','test'";
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,receipts_enabled) VALUES ($1,'Silence Test Fund',$2,1,'active','team','America/New_York',NOW(),false)`, [ORG, ORG.replace(/_/g, "-")]);
  for (const [id, role] of [["a", "admin"], ["s", "member"]]) await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Robin Vale',$5)`, [`u_${id}_${ORG}`, ORG, `${id}-${ORG}@test.local`, bcrypt.hashSync("loadtest1234", 4), role]);
  const tok = await login(`a-${ORG}@test.local`, "loadtest1234");
  const source = (id, provider) => q(`INSERT INTO giving_sources (id,org_id,provider,display_name,status,last_synced_at,created_by,created_by_name) VALUES ($1,$2,$3,$3,'active',NOW(),${me})`, [`${id}_${ORG}`, ORG, provider]);
  await source("gb", "givebutter"); await source("sq", "square");
  const D = {};
  // Monthly $40, the last one `last` days ago, through a source or typed by staff.
  const monthly = async (key, name, last, via) => {
    D[key] = `d_${key}_${ORG}`;
    await q(`INSERT INTO donors (id,org_id,name,stage,person_types,created_by,created_by_name,created_at) VALUES ($1,$2,$3,'active','["donor"]'::jsonb,${me},NOW()-INTERVAL '4 years')`, [D[key], ORG, name]);
    for (let i = 5; i >= 0; i--) await give(key, last + 30 * i, via);
  };
  const give = async (key, n, via) => {
    const r = await api("POST", `/donors/${D[key]}/gifts`, tok, { amount: 40, date: ago(n), paymentMethod: "Check", confirmDuplicate: true, idempotencyKey: `${key}:${n}` });
    if (r.status !== 201) throw new Error(`gift for ${key}: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
    if (via) await q(`UPDATE gifts SET giving_source_id=$2 WHERE id=$1`, [(r.body.gift || r.body).id, `${via}_${ORG}`]);
  };
  await monthly("nia", "Nia Bell", 65, "gb"); await monthly("omar", "Omar Finch", 66, "gb"); await monthly("otis", "Otis Crane", 160, "gb");
  await monthly("pia", "Pia Dunn", 65, "sq"); await monthly("quin", "Quin Ellis", 65, null);
  await drainQueue({ orgId: ORG, scores: true, timeout: 120000 });

  // Drift, the badge on the profile and on the Donors page, Home, and the answer to "Who has gone quiet?".
  const said = async () => {
    await q(`DELETE FROM org_summary WHERE org_key=$1`, [ORG]);
    const drift = (await api("GET", "/drift?all=1&includeMedium=1", tok)).body, page = (await api("GET", "/donors?limit=200&offset=0", tok)).body, home = (await api("GET", "/insights?view=deck", tok)).body;
    const ask = JSON.stringify((await api("POST", "/ask", tok, { text: "Who has gone quiet?" })).body);
    const on = new Set(drift.list.map(r => r.donorId)), badge = new Map((page.donors || page).map(d => [d.id, d.drift])), is = d => !!d && d.state === "drifting", out = { quiet: [], differ: [] };
    for (const k of Object.keys(D)) {
      const p = (await api("GET", `/donors/${D[k]}`, tok)).body;
      if (on.has(D[k])) out.quiet.push(k);
      if (is(p.drift) !== on.has(D[k]) || is(badge.get(D[k])) !== on.has(D[k])) out.differ.push(k);
    }
    const H = (home.deck || {}).drift || {};
    return Object.assign(out, { quiet: out.quiet.sort().join(), risk: drift.atRiskAmount, unseen: drift.unseen, reasons: Object.fromEntries(drift.list.map(r => [r.donorId, r.reason])), ask, home: { count: H.count, people: (H.people || []).map(p => p.id).sort().join(), unseen: JSON.stringify(H.unseen || []) } });
  };
  const homeAgrees = s => s.home.count === (s.quiet ? s.quiet.split(",").length : 0) && s.home.people === s.quiet.split(",").filter(Boolean).map(k => D[k]).sort().join();
  const line = s => (s.unseen || []).map(l => l.words.join("")), names = s => (s.unseen || []).flatMap(l => l.people.map(p => p.donorName)).join();

  const kept = async () => Object.fromEntries((await q(`SELECT donor_id, assessment::text AS a FROM donor_drift WHERE org_id=$1 ORDER BY donor_id`, [ORG])).map(r => [r.donor_id, JSON.parse(r.a)]));
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const fine = await said(), before = await kept();
  ok("§10 with everything connected, all five are quiet, every screen says the same, and nothing is said about a connection", fine.quiet === "nia,omar,otis,pia,quin" && !fine.differ.length && homeAgrees(fine) && !line(fine).length && !/hasn't been able to read/.test(fine.ask), [fine.quiet, fine.differ, fine.home, line(fine)]);

  // Givebutter hasn't been read whole for 50 days.
  const status = (s, days) => q(`UPDATE giving_sources SET status=$2, last_synced_at=($3 || 'T17:00:00Z')::timestamptz, last_error=$4 WHERE id=$1`, [`gb_${ORG}`, s, ago(days), s === "error" ? "refused" : null]);
  const wf = `wf_${ORG}`;
  await q(`DELETE FROM workflows WHERE org_id=$1 AND trigger='donor_drifting'`, [ORG]);
  await q(`INSERT INTO workflows (id,org_id,recipe_key,name,trigger,conditions,actions,config,enabled) VALUES ($1,$2,'quiet_past_pattern','Goes quiet','donor_drifting','[]',$3,'{}',true)`, [wf, ORG, JSON.stringify([{ type: "create_task", assignToOwner: true, title: "{donor} is drifting: {reason}", priority: "medium", dueDays: 5 }])]);
  const tasks = async () => { const r = await api("POST", "/workflows/run-sweeps", tok); if (r.status !== 200) throw new Error("sweep " + r.status); return Object.fromEntries((await q(`SELECT donor_id, COUNT(*)::int AS n FROM tasks WHERE org_id=$1 AND title LIKE '%is drifting%' GROUP BY 1`, [ORG])).map(t => [Object.keys(D).find(k => D[k] === t.donor_id), t.n])); };
  await status("error", 50);
  const out = await said(), t1 = await tasks();
  const after = await kept();
  ok("§10 while it can't be read, whoever was on time when it last could isn't called quiet, and everybody else still is", out.quiet === "otis,pia,quin", [out.quiet, line(out)]);
  ok("§10 …in the same words as before", ["otis", "pia", "quin"].every(k => out.reasons[D[k]] && out.reasons[D[k]] === fine.reasons[D[k]]), [out.reasons, fine.reasons]);
  ok("§10 …both badges, Home's people and the dollars at risk agree", !out.differ.length && homeAgrees(out) && out.risk === 120 && fine.risk === 200, [out.differ, out.home, out.risk, fine.risk]);
  ok("§10 Drift and Home say who isn't judged, since when and why", /^Steward hasn't been able to read Givebutter since [A-Z][a-z]{2} \d{1,2}(, \d{4})?, so 2 people aren't judged\.$/.test(line(out).join("|")) && names(out) === "Nia Bell,Omar Finch" && /2 people/.test(out.home.unseen), [line(out), names(out), out.home.unseen]);
  ok("§10 …and so does \"Who has gone quiet?\"", /hasn't been able to read Givebutter/.test(out.ask) && !/Nia Bell|Omar Finch/.test(out.ask), out.ask.slice(0, 600));
  ok("§10 the \"goes quiet\" task isn't made for them", !t1.nia && !t1.omar && t1.pia === 1 && t1.quin === 1, t1);
  ok("§10 what is kept for today is what it was: nothing worked out for the earlier day", Object.keys(before).length >= 5 && same(before, after), [before, after]);

  // One failed check a moment after a good one hides nobody.
  await status("error", 0); const blip = await said();
  ok("§10 one failed check after a good read today hides nobody", blip.quiet === fine.quiet && !line(blip).length, [blip.quiet, line(blip)]);
  // Switched off on purpose: their gifts are typed from then on.
  await status("disconnected", 50); const off = await said();
  ok("§10 one somebody disconnected is judged as ever", off.quiet === fine.quiet && !line(off).length, [off.quiet, line(off)]);

  // It can be read again. Nia had given; Omar had really stopped.
  await status("error", 50); await give("nia", 5, "gb"); await drainQueue({ orgId: ORG, scores: true, timeout: 120000 }); await status("active", 0);
  const again = await said(); await tasks(); const t2 = await tasks();
  ok("§10 once it can be read: whoever gave isn't quiet, whoever stopped is, and nothing more is said", again.quiet === "omar,otis,pia,quin" && !again.differ.length && !line(again).length, [again.quiet, line(again)]);
  ok("§10 …and whoever stopped gets their one task then", t2.omar === 1 && !t2.nia && t2.pia === 1, t2);
}
module.exports = { silenceOnlyWhereItCanSee };
