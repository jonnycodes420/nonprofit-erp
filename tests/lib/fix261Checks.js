// tests/lib/fix261Checks.js · FIX-261, §6 to §9 of tests/status1-on-time.test.js. A REFUND IS NOT A GIFT, IN DRIFT OR
// ANYWHERE SOMEBODY'S RHYTHM IS READ.
//
// Made-up people, each through the app's own doors (a check refund, a card refund, a file). Every answer below was worked out by
// hand from the dates. Beside each person is a control: the same gifts with nothing given back.
"use strict";
const http = require("http");
const { drainQueue } = require("../helpers");
const orgTime = require("../../shared/numbers/orgTime");
const drift = require("../../shared/numbers/drift");
const STRIPE = Number(process.env.STRIPE_MOCK_PORT || 5603);

async function refundsAreNotGifts({ ok, q, api, tok, ORG, P, today }) {
  const ago = n => orgTime.addDays(today, -n);
  const D = Object.create(null);
  const stripe = http.createServer((rq, rs) => {
    let b = ""; rq.on("data", c => { b += c; }); rq.on("end", () => {
      const f = new URLSearchParams(b), yes = rq.method === "POST" && rq.url === "/v1/refunds";
      rs.writeHead(yes ? 200 : 404, { "Content-Type": "application/json" });
      rs.end(JSON.stringify(yes ? { id: `re_${f.get("payment_intent")}`, object: "refund", status: "succeeded", amount: +f.get("amount"), payment_intent: f.get("payment_intent"), charge: `ch_${f.get("payment_intent")}` }
        : { error: { type: "invalid_request_error", message: "no" } }));
    });
  });
  await new Promise(r => stripe.listen(STRIPE, r));
  await q(`UPDATE orgs SET stripe_account_id=$2, stripe_connected=true WHERE id=$1`, [ORG, "acct_" + ORG]);

  const person = async (key, name) => {
    D[key] = { id: P("r_" + key), name };
    await q(`INSERT INTO donors (id,org_id,name,stage,person_types,created_by,created_by_name,created_at)
             VALUES ($1,$2,$3,'active','["donor"]'::jsonb,'system:test/fix261','FIX-261 test',NOW() - INTERVAL '4 years')`, [D[key].id, ORG, name]);
  };
  const give = async (key, amount, days, more = {}) => {
    const r = await api("POST", `/donors/${D[key].id}/gifts`, tok, { amount, date: ago(days), paymentMethod: "Check", confirmDuplicate: true, confirmOutlier: true, idempotencyKey: `${key}:${days}:${amount}:${more.type || ""}`, ...more });
    const id = (r.body.gift || r.body).id;
    if (r.status !== 201 || !id) throw new Error(`gift for ${key}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
    return id;
  };
  const back = async (gift, amount, days, more = {}) => {
    const r = await api("POST", `/gifts/${gift}/refund`, tok, { amount, date: ago(days), reason: "Asked for it back", ...more });
    if (r.status >= 300) throw new Error(`refund: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
    return r.body;
  };
  const gives = async (key, amount, days) => { const ids = []; for (const n of days) ids.push(await give(key, amount, n)); return ids; };
  const MONTHLY = [310, 280, 250, 220, 190, 160, 130];
  let g;

  // ── the people ────────────────────────────────────────────────────────────
  await person("check", "Ada Birch"); g = await give("check", 50, 70); await back(g, 10, 69);
  await person("card", "Lia Moss"); g = await give("card", 50, 70, { paymentMethod: "Card" });
  await q(`UPDATE gifts SET stripe_payment_id=$2 WHERE id=$1`, [g, "pi_" + g]); await back(g, 10, 69, { confirmStripe: true, confirmAmount: 10 });
  await person("once", "Ben Cole"); await give("once", 50, 70);
  await person("parts", "Max Nye"); g = await give("parts", 50, 90); await back(g, 10, 89); await back(g, 5, 75);
  await person("later", "Dev Ellis"); await give("later", 500, 181); g = await give("later", 500, 90); await back(g, 50, 89);
  await person("laterC", "Eve Frost"); await gives("laterC", 500, [181, 90]);
  await person("whole", "Ina Joss"); await give("whole", 80, 300); g = await give("whole", 80, 200); await back(g, 80, 150);
  await person("match", "Jon Kerr"); await give("match", 60, 100); await give("match", 60, 70, { type: "matching gift credit" });
  await person("soft", "Kit Lowe"); await give("soft", 60, 100); await give("soft", 60, 70, { type: "soft credit" });
  await person("hidden", "Finn Gale"); await gives("hidden", 100, MONTHLY.slice(0, 6)); g = await give("hidden", 100, 130); await back(g, 100, 10);
  await person("older", "Hal Ives"); const olderGifts = await gives("older", 100, MONTHLY); await back(olderGifts[1], 100, 10);
  await person("quiet", "Gia Hart"); await gives("quiet", 100, MONTHLY);
  await person("undated", "Nia Orr"); g = await give("undated", 40, 400); await back(g, 40, 399); await q(`UPDATE gifts SET date='' WHERE id=$1`, [g]); await gives("undated", 40, [170, 140, 110]);
  await person("undatedC", "Oli Pike"); g = await give("undatedC", 40, 400); await q(`UPDATE gifts SET date=NULL WHERE id=$1`, [g]); await gives("undatedC", 40, [170, 140, 110]);
  // seven $100 months and one of them typed as $9,000, which nobody has confirmed: its day counts, at their usual amount
  await person("asked", "Pia Quill"); g = await give("asked", 100, 130);
  await q(`UPDATE gifts SET amount=9000, amount_asked_at=NOW(), amount_confirmed_at=NULL WHERE id=$1`, [g]); await gives("asked", 100, MONTHLY.slice(0, 6));

  // The same through a file.
  const grid = [["Name", "Email", "Amount", "Date", "Type"], ["Rex Shaw", "rex@fix261.invalid", "50", ago(70), "Gift"], ["Rex Shaw", "rex@fix261.invalid", "-10", ago(69), "Refund"]];
  const im = await api("POST", "/sheet-import/commit", tok, { fileName: "refund.csv", sheets: [{ name: "Sheet1", grid }], useModel: false, answers: {}, background: true });
  for (let i = 0; i < 400; i++) { const j = await api("GET", `/sheet-import/jobs/${encodeURIComponent(im.body.importId)}`, tok); if (j.status === 200 && j.body.status !== "running") break; await new Promise(r => setTimeout(r, 100)); }
  const [rex] = await q(`SELECT id, name FROM donors WHERE org_id=$1 AND name='Rex Shaw'`, [ORG]);
  if (!rex) throw new Error("the file did not come in: " + JSON.stringify(im.body).slice(0, 400));
  D.file = rex;
  const fileRows = await q(`SELECT amount::float AS a, refund_of IS NOT NULL AS r FROM gifts WHERE donor_id=$1 ORDER BY date`, [rex.id]);
  ok("§6 the file's refund came in as a refund of its gift", JSON.stringify(fileRows) === JSON.stringify([{ a: 50, r: false }, { a: -10, r: true }]), fileRows);
  await drainQueue({ orgId: ORG, scores: true, timeout: 120000 });

  // ── §6 everywhere it is said ──────────────────────────────────────────────
  console.log("\n§6 FIX-261: a refund, a returned gift and a credit row are not gifts");
  const keys = Object.keys(D);
  // Drift's list, the profile's badge, the Donors page's badge and the stored state, for everybody at once.
  const said = async () => {
    await q(`DELETE FROM org_summary WHERE org_key=$1`, [ORG]);
    const L = (await api("GET", "/drift?all=1&includeMedium=1", tok)).body, page = (await api("GET", "/donors?limit=200&offset=0", tok)).body;
    const row = new Map(L.list.map(r => [r.donorId, r])), badge = new Map((page.donors || page).map(d => [d.id, d.drift]));
    const out = { count: L.list.length };
    for (const k of Object.keys(D)) {
      const id = D[k].id, p = (await api("GET", `/donors/${id}`, tok)).body, rail = (await api("GET", `/donors/${id}/rail`, tok)).body.rhythm;
      const [s] = await q(`SELECT rhythm, drift_state FROM donor_rhythm WHERE donor_id=$1`, [id]);
      const words = d => (d && d.state === "drifting" ? d.reason : null);
      out[k] = { list: row.has(id) ? row.get(id).reason : null, usual: row.has(id) ? row.get(id).usualGift : null, profile: words(p.drift), page: words(badge.get(id)),
        stored: s && s.drift_state, rhythm: s && s.rhythm, rail: rail ? rail.sentence : null, late: !!(rail && rail.late) };
    }
    return out;
  };
  const S = await said();
  const quietOne = k => S[k].list === null && S[k].profile === null && S[k].page === null && S[k].stored !== "drifting";
  const listed = (k, re, usual) => !!S[k].list && re.test(S[k].list) && S[k].profile === S[k].list && S[k].page === S[k].list && S[k].stored === "drifting" && S[k].usual === usual;
  for (const [k, what] of [["check", "$50 once by check, $10 back"], ["card", "$50 once by card, $10 back"], ["file", "$50 once in a file, $10 back"], ["parts", "$50 once, back in two parts"],
    ["whole", "two gifts, the later one given back in full"], ["match", "one gift and a matching credit row"], ["soft", "one gift and a soft credit row"], ["once", "control: $50 once"]])
    ok(`§6 ${what}: one gift, so Drift, both badges and the stored state say nothing`, quietOne(k), S[k]);
  ok("§6 $500 twice, $50 of the last back: on time, as the rail says, and as with nothing back", quietOne("later") && quietOne("laterC") && !S.later.late && S.later.rail === S.laterC.rail && !!S.later.rail, [S.later, S.laterC]);
  ok("§6 gave every month and stopped, their last gift given back last week: listed, from the gift before it", listed("hidden", /^Gave about every month, usually around \$100\. Nothing for 5 months\./, 100) && S.hidden.late, S.hidden);
  ok("§6 the same, an older gift given back: listed, nothing for 4 months", listed("older", /Nothing for 4 months\./, 100) && S.older.late, S.older);
  ok("§6 …control, nothing given back: the same words", listed("quiet", /^Gave about every month, usually around \$100\. Nothing for 4 months\./, 100), S.quiet);
  ok("§6 an old gift with no date that was given back in full hides nobody", listed("undated", /Nothing for 3 months\./, 40), S.undated);
  ok("§6 …control: one with no date that they kept still does (INSIGHTS-1)", quietOne("undatedC") && S.undatedC.stored === "excluded", S.undatedC);
  ok("§6 a gift whose amount nobody confirmed still counts as a day they gave, at their usual amount (HONEST-16)", listed("asked", /^Gave about every month, usually around \$100\. Nothing for 4 months\./, 100), S.asked);
  const ask = (await api("POST", "/ask", tok, { text: "Who has gone quiet?" })).body, told = JSON.stringify(ask);
  ok("§6 \"Who has gone quiet?\" names them and nobody else", ["Finn Gale", "Hal Ives", "Gia Hart"].some(n => told.includes(n)) && !["Ada Birch", "Lia Moss", "Rex Shaw", "Max Nye", "Dev Ellis", "Ina Joss", "Jon Kerr", "Kit Lowe"].some(n => told.includes(n)), told.slice(0, 400));
  // §2 and §3's people are on Drift too; the sentence counts whoever the list counts.
  const NUM = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"], n = NUM[S.count] || String(S.count);
  ok("§6 …and its number is the list's", String(ask.sentence).startsWith(n + " "), [S.count, ask.sentence]);
  ok("§6 the stored rhythm and the rail: one real gift has no \"gives about every\"", ["check", "card", "file", "parts", "whole", "match", "soft"].every(k => !S[k].rail && S[k].rhythm === "none"), keys.map(k => [k, S[k].rhythm, S[k].rail]));
  // The scores keep their own word (late, on track) and their own on-time day, from the same gifts; a person is never told both.
  const score = Object.fromEntries((await q(`SELECT donor_id, pattern, on_time_through AS through FROM donor_scores WHERE org_id=$1`, [ORG])).map(r => [r.donor_id, r]));
  const day = Object.fromEntries((await q(`SELECT donor_id, expected_next AS through FROM donor_rhythm WHERE org_id=$1`, [ORG])).map(r => [r.donor_id, r.through])), at = k => score[D[k].id] || {};
  const same = ["check", "parts", "whole", "match", "hidden", "older", "quiet", "later"].filter(k => (at(k).through || null) !== (day[D[k].id] || null));
  ok("§6 the scores read the same days: no pattern for one gift, late for whoever stopped, and the same on-time day as the rhythm", at("whole").pattern === null && at("hidden").pattern === at("quiet").pattern && !!at("quiet").pattern && same.length === 0,
    ["whole", "hidden", "quiet", ...same].map(k => [k, at(k), day[D[k].id]]));
  const E = require("../../server/insights/engagement"), cents = MONTHLY.map(n => ({ date: ago(n), cents: 10000 })), returned = { date: ago(20), cents: 10000, back: true };
  ok("§6 …and a gift given back in full moves neither the word nor the day", E.patternOf([...cents, returned], today) === E.patternOf(cents, today) && E.onTimeThrough([...cents, returned], today) === E.onTimeThrough(cents, today)
    && E.patternOf([...cents, { ...returned, back: false }], today) === "on_track");
  // The script that puts every stored rhythm on the one rule finds nothing of the after-change step's to change.
  const redo = require("child_process").spawnSync(process.execPath, ["scripts/ops/status1-rhythm-recompute.js", `--org=${ORG}`], { cwd: require("path").join(__dirname, "../.."), encoding: "utf8", env: process.env });
  const others = redo.stdout.split("\n").filter(l => Object.values(D).some(p => l.includes(p.id + ":")));
  ok("§6 the recompute script reads the same days, so it would change none of them", redo.status === 0 && /Dry run/.test(redo.stdout) && others.length === 0, redo.stdout.slice(0, 500) + redo.stderr.slice(0, 300));

  // An answer the code before this one kept an hour ago is worked out again, not believed until midnight.
  await q(`UPDATE donor_drift SET assessment=$2, yesterday_high=true WHERE org_id=$1 AND donor_id=$3`, [ORG, JSON.stringify({ ...drift.assessDrift(MONTHLY.map(n => ({ date: ago(n), amount: 100 })), today), v: 3 }), D.check.id]);
  ok("§6 an answer the code before this one kept today is not used", (await said()).check.list === null);

  // A refund that is undone: their gift stands again.
  const [r1] = await q(`SELECT id FROM gifts WHERE refund_of=$1`, [olderGifts[1]]);
  const undone = await api("DELETE", `/gifts/${r1.id}`, tok);
  await drainQueue({ orgId: ORG, scores: true, timeout: 120000 });
  const after = await said(), [og] = await q(`SELECT refunded_in_full AS f FROM gifts WHERE id=$1`, [olderGifts[1]]);
  ok("§6 a refund that is undone: the gift stands again, and they read as the person who never asked", undone.status < 300 && og.f !== true && after.older.list === after.quiet.list && after.older.rail === after.quiet.rail, [undone.status, undone.body, og, after.older]);

  // Drift's whole list is kept too. One the code before this left, today, with nothing in the organization changed since.
  const url = "/drift?all=1&includeMedium=1", names = async () => (await api("GET", url, tok)).body.list.map(r => r.donorName);
  await names(); const kept = await q(`SELECT key, body FROM org_summary WHERE org_key=$1 AND path=$2`, [ORG, url]);
  await q(`INSERT INTO org_summary (org_key,key,path,user_id,body,snap_xmin,computed_for) SELECT org_key, 'drift|' || split_part(key,'|',2) || '|' || split_part(key,'|',3), path, user_id, $3, snap_xmin, computed_for FROM org_summary WHERE org_key=$1 AND path=$2
             ON CONFLICT (org_key,key) DO UPDATE SET body=EXCLUDED.body`, [ORG, url, JSON.stringify({ ...JSON.parse(kept[0].body), list: [{ donorName: "Kept from before" }] })]);
  const shown = await names();
  ok("§6 the list Drift kept before the update is not shown after it", kept.length === 1 && kept[0].key.startsWith(`drift-${drift.ANSWER_V}|`) && shown.length > 1 && !shown.includes("Kept from before"), [kept[0].key, shown]);

  const w = await justImported();
  ok("§6 straight after a first file, before Postgres has counted the rows: Drift's read goes through each gift and person about once, not once for every gift", w.people === 1000 && w.read > 0 && w.read <= 3 * w.rows, w);

  // ── §7 staff get one task for one quiet spell ─────────────────────────────
  console.log("\n§7 FIX-261: the \"goes quiet\" task");
  // Their last gift was 130 days ago and $20 of it went back 100 days ago. The code before this one read the refund's day as
  // their last gift, so that is the day its task is on file under.
  await person("spell", "Ora Pell"); const spellGifts = await gives("spell", 100, MONTHLY); await back(spellGifts[6], 20, 100);
  await person("again", "Sam Tarr"); await gives("again", 100, MONTHLY);
  await drainQueue({ orgId: ORG, scores: true, timeout: 120000 });
  const wf = "wf_f261";
  const action = JSON.stringify([{ type: "create_task", assignToOwner: true, title: "{donor} is drifting: {reason}", priority: "medium", dueDays: 5 }]);
  await q(`DELETE FROM workflows WHERE org_id=$1 AND trigger='donor_drifting'`, [ORG]);
  await q(`INSERT INTO workflows (id,org_id,recipe_key,name,trigger,conditions,actions,config,enabled) VALUES ($1,$2,'quiet_past_pattern','Goes quiet','donor_drifting','[]',$3,'{}',true)`, [wf, ORG, action]);
  const ran = (key, day, w = wf) => q(`INSERT INTO workflow_runs (id,org_id,workflow_id,recipe_key,trigger,dedup_key,entity_type,entity_id,donor_id) VALUES ($1,$2,$3,'quiet_past_pattern','donor_drifting',$4,'donor',$5,$5)`,
    [`wfr_${w}_${key}`, ORG, w, `drift:${D[key].id}:${day}`, D[key].id]);
  await ran("spell", ago(100)); await ran("quiet", ago(130)); await ran("again", ago(160));
  const tasks = async key => Number((await q(`SELECT COUNT(*)::int AS n FROM tasks WHERE org_id=$1 AND donor_id=$2 AND title LIKE '%is drifting%'`, [ORG, D[key].id]))[0].n);
  const sweep = async () => { const r = await api("POST", "/workflows/run-sweeps", tok); if (r.status !== 200) throw new Error("sweep " + r.status); return Object.fromEntries(await Promise.all(["spell", "quiet", "again", "hidden", "older", "check", "once"].map(async k => [k, await tasks(k)]))); };
  const t1 = await sweep(), t2 = await sweep();
  ok("§7 a task given while the refund's day was read as their last gift is not given a second time", (await said()).spell.list !== null && t1.spell === 0, t1);
  ok("§7 …control: nor is one given for their real last gift", t1.quiet === 0, t1);
  ok("§7 somebody the refund had hidden gets their first task, once", t1.hidden === 1 && t1.older === 1 && t2.hidden === 1 && t2.older === 1, [t1, t2]);
  ok("§7 a gift after an earlier task is a new spell: one more task, once", t1.again === 1 && t2.again === 1, [t1, t2]);
  ok("§7 somebody who gave once and had part of it back gets none", t2.check === 0 && t2.once === 0, t2);
  await q(`UPDATE workflows SET enabled=false WHERE id=$1`, [wf]);

  // ── §8 what is stored is put right once, and starts nothing ───────────────
  console.log("\n§8 FIX-261: the stored rhythm is put right once, as history");
  await person("turned", "Uma Vane"); await gives("turned", 100, MONTHLY); g = await give("turned", 100, 20); await back(g, 100, 10);
  await person("fresh", "Wes Yarrow"); await gives("fresh", 100, MONTHLY);
  await drainQueue({ orgId: ORG, scores: true, timeout: 120000 });
  const stored = k => q(`SELECT expected_next, rhythm, last_door FROM donor_rhythm WHERE donor_id=$1`, [D[k].id]).then(r => r[0]);
  const right = await stored("turned"), ahead = ago(-25);
  // As the code before this one left them: on time until a day still to come, on the strength of the gift that went back.
  const asBefore = k => q(`UPDATE donor_rhythm SET expected_next=$2, drift_state='ok', last_door='gift_form' WHERE donor_id=$1`, [D[k].id, ahead]);
  ok("§8 the rhythm stored for somebody whose newest gift went back is read from the gifts they still stand behind", right.expected_next < today && right.expected_next === (await stored("fresh")).expected_next, right);
  await asBefore("turned"); await asBefore("fresh");
  const gr = await api("POST", "/groups", tok, { name: "Cooling (261)", kind: "dynamic", rules: { closeness: "cooling" } }), gid = gr.body.id || (gr.body.group || {}).id;
  const jr = await api("POST", "/journeys", tok, { name: "Cooling call (261)", trigger: "joined_group", triggerFilters: { groupId: gid }, enabled: true, steps: [{ label: "Call them", type: "follow_up", channel: "call", offsetDays: 1, daysAfter: 1, dayOffset: 1 }] });
  const jid = (jr.body.journey || jr.body).id;
  const look = async now => { const r = await api("POST", "/journeys/run-sweep", tok, now ? { now } : {}); if (r.status !== 200) throw new Error("journey sweep " + r.status + JSON.stringify(r.body)); return r.body; };
  await look();
  const inIt = async k => ({ seen: (await q(`SELECT 1 FROM group_sweep_seen WHERE group_id=$1 AND donor_id=$2`, [gid, D[k].id])).length, noted: (await q(`SELECT door FROM group_crossings WHERE group_id=$1 AND donor_id=$2`, [gid, D[k].id])).map(r => r.door),
    journeys: (await q(`SELECT 1 FROM cultivation_plans WHERE template_id=$1 AND donor_id=$2`, [jid, D[k].id])).length });
  ok("§8 to begin with they read as on time, so they are not in Cooling", !!gid && !!jid && !(await inIt("turned")).seen && !(await inIt("fresh")).seen, [gr.body, jr.status]);
  const { enqueue } = require("../../server/jobs/jobQueue");
  let R = null; try { R = require("../../server/effects/returnedGifts"); } catch { /* red below */ }
  const waiting = async () => (await q(`SELECT 1 FROM ops_alert_marks WHERE hour_key=$1`, [R ? R.waitingKey(ORG) : "none"])).length > 0;
  const until = async f => { for (let i = 0; i < 200; i++) { if (await f()) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
  // Whatever comes first after the deploy: the job itself, the hourly look for who joined a group, or a change to that person.
  for (const [what, first] of [["the job", () => enqueue({ name: "rhythmsAfterRefunds", payload: {} })], ["the hourly look", () => look()],
    ["an older gift typed in for them", () => give("turned", 100, 340)]]) {
    await asBefore("turned");
    await q(`DELETE FROM group_sweep_seen WHERE group_id=$1 AND donor_id=$2`, [gid, D.turned.id]); await q(`DELETE FROM group_crossings WHERE group_id=$1`, [gid]);
    if (R) await q(`INSERT INTO ops_alert_marks (hour_key) VALUES ($1) ON CONFLICT DO NOTHING`, [R.waitingKey(ORG)]);
    await first();
    const done = R ? await until(async () => !(await waiting())) : false;
    await drainQueue({ orgId: ORG, scores: true, timeout: 120000 });
    await look(); await look(new Date(require("../clock").testNow() + 3600e3).toISOString());
    const now = await stored("turned"), g1 = await inIt("turned");
    ok(`§8 ${what} comes first: their rhythm is put right, joining Cooling is noted, and no journey starts, then or an hour later`,
      done && now.expected_next < today && now.expected_next <= right.expected_next && g1.seen === 1 && g1.noted.length === 1 && g1.journeys === 0, { done, now, right, g1 });
  }
  // It is done once. Somebody who cools afterwards is news, and the journey starts.
  await q(`UPDATE donor_rhythm SET expected_next=$2 WHERE donor_id=$1`, [D.fresh.id, right.expected_next]);
  await look();
  ok("§8 …control: somebody who joins Cooling afterwards does start the journey", (await inIt("fresh")).journeys === 1, await inIt("fresh"));

  // The "They are lapsing" journey and the at-risk sequence read the stored day themselves. Lena gave every three months, the last
  // nine months and four days ago, and one more 40 days ago that went back: the old code held her on time until next quarter.
  const nine = [...Array(30).keys()].map(i => 260 + i).find(n => ago(n) === require("../../shared/numbers/lapseRule").bounds(today).lapsingOnOrBefore);
  const QUARTERS = [270, 180, 90, 0].map(n => nine + 4 + n);
  await person("lena", "Lena Marsh"); await gives("lena", 2000, QUARTERS); g = await give("lena", 2000, 40); await back(g, 2000, 30);
  await person("cora", "Cora Finch"); await gives("cora", 2000, QUARTERS);
  // Gives once a year, so she is not late yet, with or without the gift that went back.
  await person("yearly", "Yara Dunn"); await gives("yearly", 2000, [nine + 4 + 730, nine + 4 + 365, nine + 4]); g = await give("yearly", 2000, 40); await back(g, 2000, 30);
  await drainQueue({ orgId: ORG, scores: true, timeout: 120000 });
  const THREE = ["lena", "cora", "yearly"].map(k => D[k].id);
  await q(`UPDATE donors SET email = lower(split_part(name,' ',1)) || '@fix261.invalid' WHERE id = ANY($1)`, [THREE]);
  const lj = await api("POST", "/journeys", tok, { name: "Lapsing call (261)", trigger: "lapsing", enabled: true, steps: [{ label: "Call them", type: "follow_up", channel: "call", offsetDays: 1, daysAfter: 1, dayOffset: 1 }] });
  const ljid = (lj.body.journey || lj.body).id;
  const pass = async () => { const r = await api("POST", "/sequences/process", tok, {}); if (r.status !== 200) throw new Error("sequences " + r.status); };
  await pass(); await q(`UPDATE sequences SET status='active' WHERE org_id=$1 AND trigger='at_risk'`, [ORG]);
  const began = async k => [(await q(`SELECT 1 FROM cultivation_plans WHERE template_id=$1 AND donor_id=$2`, [ljid, D[k].id])).length,
    (await q(`SELECT 1 FROM sequence_enrollments e JOIN sequences s ON s.id=e.sequence_id AND s.trigger='at_risk' WHERE e.org_id=$1 AND e.donor_id=$2`, [ORG, D[k].id])).length].join();
  const known = async k => (await q(`SELECT 1 FROM journey_start_skips WHERE org_id=$1 AND donor_id=$2 AND template_id='*'`, [ORG, D[k].id])).length;
  const held = k => q(`UPDATE donor_rhythm SET expected_next=$2, drift_state='ok', last_door='gift_form' WHERE donor_id=$1`, [D[k].id, ago(-50)]);
  const again = async () => { if (R) await q(`INSERT INTO ops_alert_marks (hour_key) VALUES ($1) ON CONFLICT DO NOTHING`, [R.waitingKey(ORG)]); };
  const file = async () => {
    const rows = [["Name", "Email", "Amount", "Date"], ["Lena Marsh", "lena@fix261.invalid", "2000", ago(nine + 4 + 360)]];
    const r = await api("POST", "/sheet-import/commit", tok, { fileName: "older.csv", sheets: [{ name: "Sheet1", grid: rows }], useModel: false, answers: {}, background: true });
    await until(async () => { const j = await api("GET", `/sheet-import/jobs/${encodeURIComponent(r.body.importId)}`, tok); return j.status === 200 && j.body.status !== "running"; });
  };
  for (const [what, first] of [["the job", () => enqueue({ name: "rhythmsAfterRefunds", payload: {} })], ["the hourly look", () => look()], ["a call logged with her", () => api("POST", `/donors/${D.lena.id}/interactions`, tok, { type: "call", note: "Said hello" })],
    ["a file with an older gift of hers", file]]) {
    for (const k of ["lena", "cora", "yearly"]) await held(k);
    if (R) await q(`DELETE FROM journey_start_skips WHERE org_id=$1 AND template_id='*'`, [ORG]);
    await pass(); const before = await began("lena");
    await again(); await first();
    const done = R ? await until(async () => !(await waiting())) : false;
    await drainQueue({ orgId: ORG, timeout: 120000 });
    await look(); await pass(); await look(new Date(require("../clock").testNow() + 3600e3).toISOString()); await pass();
    // cut off before it was marked done, it is done over
    await again(); await enqueue({ name: "rhythmsAfterRefunds", payload: {} }); await until(async () => !(await waiting())); await look(); await pass();
    const now = await stored("lena");
    ok(`§8 ${what} comes first: she reads as lapsing, and neither the lapsing journey nor the at-risk sequence starts, then, an hour later or when it is done over`,
      done && before === "0,0" && now.expected_next < today && (await began("lena")) === "0,0" && (await known("lena")) === 1, { done, before, now, began: await began("lena"), known: await known("lena") });
    ok(`§8 …and somebody whose usual time is still ahead is not written down, so the day she lapses is news`, (await stored("yearly")).expected_next >= today && (await known("yearly")) === 0 && (await began("yearly")) === "0,0", [await stored("yearly"), await known("yearly")]);
  }
  ok("§8 …to begin with, nobody else had started either", (await began("cora")) === "0,0", await began("cora"));
  await q(`UPDATE donor_rhythm SET expected_next=$2 WHERE donor_id = ANY($1)`, [[D.cora.id, D.yearly.id], ago(1)]);
  await look(); await pass();
  ok("§8 …control: somebody who starts lapsing for real starts both", (await began("cora")) === "1,1" && (await began("yearly")) === "1,1" && (await began("lena")) === "0,0", [await began("cora"), await began("yearly"), await began("lena")]);
  await q(`UPDATE cultivation_templates SET journey_enabled=false WHERE id = ANY($1)`, [[jid, ljid]]); await q(`UPDATE sequences SET status='paused' WHERE org_id=$1 AND trigger='at_risk'`, [ORG]);

  // ── §9 the other places that count somebody's gifts ───────────────────────
  console.log("\n§9 FIX-261: gave again within a year, the thank-you draft, \"3 gifts since\", volunteers, and monthly givers from a file");
  const applied = { match: 80, check: 70, whole: 250, laterC: 100, later: 100 };
  for (const [k, days] of Object.entries(applied)) await q(`INSERT INTO cultivation_plans (id,org_id,donor_id,template_id,template_name,applied_on,status,created_by,created_by_name) VALUES ($1,$2,$3,$4,'Cooling call (261)',$5,'done','system:test/fix261','FIX-261 test')`, [`cp_f261_${k}`, ORG, D[k].id, jid, ago(days)]);
  const sg = (await api("GET", `/journeys/${jid}/rows?rows=secondGift`, tok)).body;
  ok("§9 \"Gave again within a year\" is who gave again: not a refund, a gift given back or a credit row", (sg.donors || []).map(d => d.name).sort().join() === "Dev Ellis,Eve Frost", sg);
  const counts = async k => {
    await q(`INSERT INTO tasks (id,org_id,title,due,priority,type,done,donor_id,created_by,created_by_name) VALUES ($1,$2,'Thank them',$3,'high','donor',0,$4,'system:test/fix261','FIX-261 test') ON CONFLICT DO NOTHING`, [`t_f261_${k}`, ORG, today, D[k].id]);
    return (await api("GET", `/tasks/t_f261_${k}/thank`, tok)).body.giftCount;
  };
  const drafts = [await counts("whole"), await counts("match"), await counts("later"), await counts("check")];
  ok("§9 the thank-you draft counts the gifts they gave", drafts.join() === "1,1,2,1", drafts);
  const DM = require("../../server/donors/donorMatch"), { query } = require("../../server/db/query");
  const one = async (k, how) => { const m = how ? await DM.matchDonor(ORG, { name: D[k].name }, how) : await DM.matchDonor(ORG, { name: D[k].name }, query); return ((m.choices || []).find(c => c.id === D[k].id) || {}).history; };
  const snap = DM.snapshotQuery(await DM.orgSnapshot(ORG, query)), lines = [];
  for (const k of ["whole", "match", "later"]) lines.push(await one(k), await one(k, snap));
  const since = days => ago(days).slice(0, 4);
  ok("§9 \"gifts since\", beside a name in a file or a photographed check, one by one and for a whole file", lines.join() === [`1 gift since ${since(300)}`, `1 gift since ${since(100)}`, `2 gifts since ${since(181)}`].flatMap(x => [x, x]).join(), lines);
  await q(`UPDATE donors SET person_types='["donor","volunteer"]'::jsonb WHERE id = ANY($1)`, [["whole", "match", "later"].map(k => D[k].id)]);
  const vl = (await api("GET", "/volunteer-hub/list", tok)).body, vol = k => ((vl.rows || []).find(r => r.id === D[k].id) || {}).gifts;
  ok("§9 the volunteer list's gifts", [vol("whole"), vol("match"), vol("later")].join() === "1,1,2", vl.rows);
  // A credit row older than their first gift was the day a monthly gift "began".
  await person("monthly", "Zoe Arden"); await give("monthly", 25, 700, { type: "soft credit" }); await gives("monthly", 25, [300, 270, 240]);
  await q(`UPDATE donors SET imported_sustainer=TRUE, imported_sustainer_amount=25, imported_sustainer_last_gift=$2 WHERE id=$1`, [D.monthly.id, ago(240)]);
  const mo = (a, b) => (b.slice(0, 4) - a.slice(0, 4)) * 12 + (b.slice(5, 7) - a.slice(5, 7));
  const un = (await api("GET", "/recurring/unlinked", tok)).body, z = (un.unlinked || un.list || un.donors || []).find(r => r.donorId === D.monthly.id) || {};
  ok("§9 a monthly giver from a file: the months run from their first gift", new RegExp(`for ${mo(ago(300), ago(240))} months`).test(z.reason), [z, Object.keys(un)]);
  // The blank date goes with the test: seed-demo.js reads every organization's gift dates as dates, and stops on one.
  await q(`UPDATE gifts SET date=NULL WHERE org_id=$1 AND date=''`, [ORG]);
  return { close: () => new Promise(r => stripe.close(r)) };
}

// 1,000 people with five gifts each and some small refunds, in a transaction that is never committed: nothing is left behind, and
// autovacuum can't count rows it can't see. What is measured is work, not time: the gift and person rows the read went through.
async function justImported() {
  const { GIFTS_READ, GIFTS_ARGS } = require("../../shared/numbers/driftKeptSql");
  const { Client } = require("pg"), c = new Client({ connectionString: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest", ssl: false });
  await c.connect(); const O = "org_f261_new", by = "'system:test/fix261','FIX-261 test'";
  let n = 0; const sql = GIFTS_READ.replace(/\?/g, () => `$${++n}`);
  try {
    await c.query("BEGIN"); await c.query("SET LOCAL statement_timeout = '30s'");
    await c.query(`INSERT INTO orgs (id,name,org_slug) VALUES ($1,$1,$1)`, [O]);
    await c.query(`INSERT INTO donors (id,org_id,name,stage,person_types,created_by,created_by_name) SELECT $1||'_'||x, $1, 'P', 'active', '["donor"]'::jsonb, ${by} FROM generate_series(1,1000) x`, [O]);
    await c.query(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) SELECT $1||'_'||x||'g'||k, $1, $1||'_'||x, 100, '2026-0'||k||'-01', 'cash', ${by} FROM generate_series(1,1000) x, generate_series(1,5) k`, [O]);
    await c.query(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,refund_of,created_by,created_by_name) SELECT $1||'_'||x||'r', $1, $1||'_'||x, -10, '2026-06-01', 'refund', $1||'_'||x||'g1', ${by} FROM generate_series(1,1000,20) x`, [O]);
    const ids = Array.from({ length: 1000 }, (_, i) => `${O}_${i + 1}`);
    const plan = (await c.query(`EXPLAIN (ANALYZE, TIMING OFF, FORMAT JSON) ${sql}`, GIFTS_ARGS("2026-12-29", O, ids))).rows[0]["QUERY PLAN"][0].Plan;
    let read = 0;
    const walk = p => { if (/^(gifts|donors)$/.test(p["Relation Name"] || "")) read += p["Actual Loops"] * (p["Actual Rows"] + (p["Rows Removed by Filter"] || 0)); (p.Plans || []).forEach(walk); };
    walk(plan);
    return { people: plan["Actual Rows"], rows: 6050, read };
  } catch (e) { return { error: e.message };   // stopped at 30 seconds is the fault itself
  } finally { await c.query("ROLLBACK").catch(() => {}); await c.end(); }
}

module.exports = { refundsAreNotGifts };
