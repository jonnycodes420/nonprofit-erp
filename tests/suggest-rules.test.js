// tests/suggest-rules.test.js · FIX-85. EVERY SUGGESTION IN A FILE KEEPS THE EIGHT RULES.
//
// server/insights/suggestRules.js is the list; suggestCheck.js reads it over everyone in an org. Made-up people, one or more
// who tempt each rule, all in one file. (The seeded demo is read by the same check in tests/script-guards.test.js, which
// is the suite that seeds it.)
//
//   §1 the whole file: every rule finds nobody.
//   §2 …and not because nothing was suggested: what each of those people is told, on Home, the profile and its Next line.
//   §3 THE CHECK CAN FAIL: for each rule, one person of this file is given a suggestion that breaks it, and that rule,
//      and only that rule, names that person.
//
// HOW IT WENT RED (main's engine under the same check): "asked" and its plan ask again inside 90 days, "bigdrift" is asked
// an amount of Drift's own, "nophone" and "noway" get a call with no number, "monthly" is Lapsing, "before" is "thanked"
// with no thank-you on record, and "bigdrift" and "guest" have a step on Home and none on the profile.
"use strict";
process.env.TEST_MODE = "1";
const { ok, summary, q, closeDb } = require("./helpers");
const { dayOffset, testNow } = require("./clock");
const db = require("../db");
const F = require("../shared/numbers/suggestFacts"), C = require("../server/insights/suggestCheck"), R = require("../server/insights/suggestRules");
const { driftFn } = require("../scripts/ops/fix85-suggestions-readonly");

(async () => {
  console.log("suggest-rules (FIX-85)");
  const run = require("crypto").randomBytes(4).toString("hex"), ORG = `org_sugg_${run}`, P = {}, started = -250;
  const at = days => new Date(testNow() + days * 864e5).toISOString();
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,emails_enabled,timezone,onboarded_at,created_at) VALUES ($1,'Suggestion Rules (test)',$1,1,'active','team',true,'America/New_York',$2,$2)`, [ORG, at(started)]);
  let n = 0;
  // gifts: [days ago, dollars, thanked]
  const person = async (key, gifts, cols = {}) => {
    const id = P[key] = `${ORG}_${key}`, c = { email: `${key}@${run}.invalid`, ...cols }, k = Object.keys(c);
    await q(`INSERT INTO donors (id,org_id,name,created_at${k.map(x => "," + x).join("")}) VALUES ($1,$2,$3,$4${k.map((_, i) => ",$" + (i + 5)).join("")})`, [id, ORG, `${key[0].toUpperCase()}${key.slice(1)} Tester`, at(started - 1), ...k.map(x => c[x])]);
    for (const [days, amount, thanked] of gifts) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,thanked_at,created_by,created_at) VALUES ($1,$2,$3,$4,$5,'one-time','check',$6,'system:test',$7)`,
      [`g_${run}_${++n}`, ORG, id, amount, dayOffset(-days), thanked ? at(0) : null, at(-days)]);
    await q(`UPDATE donors d SET total_giving=(SELECT COALESCE(SUM(amount),0) FROM gifts WHERE donor_id=d.id), gift_count=(SELECT COUNT(*) FROM gifts WHERE donor_id=d.id), first_gift_date=(SELECT MIN(date) FROM gifts WHERE donor_id=d.id),
               last_gift_date=(SELECT MAX(date) FROM gifts WHERE donor_id=d.id), last_gift_amount=(SELECT amount FROM gifts WHERE donor_id=d.id ORDER BY date DESC LIMIT 1) WHERE id=$1`, [id]);
    return id;
  };
  // gave every five months and stopped (thankFirstChecks.js says why five): a lapsing giver
  const quiet = amount => [875, 725, 575, 425].map(d => [d, amount, true]);
  const phone = { phone: "(555) 555-0142" };
  await person("owed", [[550, 500, true], [400, 500, true], [240, 500, false]], phone);                     // 1
  await person("first", [[20, 100, true]], phone);                       // 2, first-time
  await person("asked", quiet(500), phone);                              // 2, an ask on record
  await person("askedlong", quiet(500), phone);                          // …and one from 100 days ago holds nothing
  await person("proposed", quiet(400), phone);                           // 2, a proposal at Asked
  await person("bigdrift", [[290, 900, true], [165, 100, true]], phone);   // 3 and 7
  await person("linked", [[290, 900, true], [165, 100, true]], { ...phone, address: "9 Spring St" });   // NEWYEAR-1: drifting, with a record to link
  await person("kin", [[20, 100, true]], { ...phone, address: "9 Spring St" });
  await person("nophone", quiet(2000));                                  // 4
  await person("callable", quiet(2000), phone);                          // …and one who can be called still is
  await person("noway", quiet(2000), { email: null });                   // 4
  await person("nocall", quiet(2000), { ...phone, do_not_call: true });  // 4
  await person("private", quiet(2000), { ...phone, do_not_contact: true });
  await person("late", quiet(2000), { ...phone, deceased: true });
  await person("monthly", quiet(25), phone);                             // 5
  await person("before", [[300, 300, false]], phone);                    // 6: before the org started, so nothing waits and nothing is on record
  await person("soon", [...quiet(500), [-5, 600, false]], phone);        // FIX-92: a gift of theirs is on its way
  await person("guest", [], phone);                                      // 7
  const ask = (id, days) => q(`INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,created_at) VALUES ($1,$2,$3,'ask','Asked for a gift',$4,'system:test',$5)`, [`i_${run}_${id}`, ORG, P[id], dayOffset(-days), at(-days)]);
  await ask("asked", 30); await ask("askedlong", 100);
  await q(`INSERT INTO opportunities (id,org_id,donor_id,name,proposal_stage,target_amount,created_by,created_at) VALUES ($1,$2,$3,'The boathouse','asked',400,'system:test',$4)`, [`o_${run}`, ORG, P.proposed, at(-40)]);
  await q(`INSERT INTO offline_recurring_plans (id,org_id,donor_id,amount,frequency,start_date,status,created_by) VALUES ($1,$2,$3,25,'monthly',$4,'active','system:test')`, [`pl_${run}`, ORG, P.monthly, dayOffset(-900)]);
  await q(`INSERT INTO events (id,org_id,name,event_type,date,created_by) VALUES ($1,$2,'Harvest supper','community',$3,'system:test')`, [`e_${run}`, ORG, dayOffset(-10)]);
  await q(`INSERT INTO event_attendees (id,org_id,event_id,donor_id,name,status) VALUES ($1,$2,$3,$4,'Guest Tester','attended')`, [`a_${run}`, ORG, `e_${run}`, P.guest]);

  const today = dayOffset(0), driftFor = driftFn();
  const check = async () => { const s = await C.suggestionsFor(db.query, ORG, today, { driftFor }); return { ...s, facts: await F.factsFor(db.query, ORG, today, R.ASK_DAYS) }; };
  const { byPerson, people, facts } = await check();
  const say = r => r.rules.filter(x => x.broken).map(x => `${x.key}: ${JSON.stringify(x.whys)} ${x.ids.map(i => i.slice(ORG.length + 1))}`).join(" | ");
  const clean = C.judge(byPerson, facts);
  for (const x of clean.rules) ok(`§1 nobody breaks it: ${x.sentence}`, x.broken === 0, say(clean));
  ok("§1 everyone in the file was read", people.length === Object.keys(P).length && clean.suggestions >= people.length, `${people.length} people, ${clean.suggestions} suggestions`);

  const of = (key, surface) => (byPerson.get(P[key]) || []).filter(s => s.surface === surface), kind = (key, surface = "home") => of(key, surface).map(s => s.kind).join();
  const seen = key => JSON.stringify(byPerson.get(P[key]) || []);
  ok("§2 a gift waits for its thank-you: thank them, on Home, the profile and the Next line", ["home", "profile", "line"].every(s => kind("owed", s) === "thank"), seen("owed"));
  ok("§2 a first-time giver gets a note on what the gift did, with no ask", kind("first") === "impact_note" && !(byPerson.get(P.first) || []).some(s => s.asks), seen("first"));
  ok("§2 an ask on record: no move asks, and the line says to follow up on it", !of("asked", "home").length && /follow up on the ask/.test(of("asked", "line")[0].text) && !of("asked", "ask").length, seen("asked"));
  ok("§2 …so does a proposal at Asked", !of("proposed", "home").length && /follow up on the ask/.test(of("proposed", "line")[0].text), seen("proposed"));
  ok("§2 a gift on its way: nothing asks, and the line says to wait for it", !(byPerson.get(P.soon) || []).some(s => s.asks || s.askCents != null) && /wait for the gift on its way/.test(of("soon", "line")[0].text), seen("soon"));
  ok("§2 …and an ask 100 days old holds nothing", kind("askedlong") === "lapsing" && of("askedlong", "home")[0].askCents === 50000, seen("askedlong"));
  ok("§2 a $2,000 lapsing giver with a number is called; with none, or with no calls, written to; with neither, find a way first",
    of("callable", "home")[0]?.channel === "Call" && of("nophone", "home")[0]?.channel === "Note" && of("nocall", "home")[0]?.channel === "Note" && of("noway", "home")[0]?.channel === "Find contact details", [seen("callable"), seen("nophone"), seen("noway")].join("\n"));
  ok("§2 do not contact and deceased: nothing on Home, no line, no ask", ["private", "late"].every(k => !of(k, "home").length && !of(k, "line").length && !of(k, "ask").length), seen("private") + seen("late"));
  ok("§2 a running monthly giver is thanked for it, never asked back", !of("monthly", "home").length && /every month/.test(of("monthly", "line")[0].text), seen("monthly"));
  ok("§2 Drift's move is the profile's too, with the one rule's amount", ["home", "profile", "line"].every(s => kind("bigdrift", s) === "drift" && of("bigdrift", s)[0].askCents === facts.get(P.bigdrift).ownCents) && facts.get(P.bigdrift).ownCents === 100000, seen("bigdrift"));
  // NEWYEAR-1. RED before it: Home said drift, the profile and the line only "link these records" (the demo's Theresa Abernathy, from January 1).
  ok("§2 …and it comes before linking two records at one address, everywhere", ["home", "profile", "line"].every(s => kind("linked", s) === "drift" && of("linked", s)[0].askCents === facts.get(P.linked).ownCents) && kind("kin", "profile") === "impact_note", seen("linked") + seen("kin"));
  ok("§2 a guest who came and didn't give is thanked for coming, in both places", kind("guest") === "came_no_gift" && kind("guest", "profile") === "came_no_gift", seen("guest"));

  // §3 one wrong suggestion each. The base is a real one of that person's, so only the thing named is wrong.
  const base = (key, over) => ({ surface: "home", kind: "lapsing", lead: P[key], ids: [P[key]], asks: false, askCents: null, channel: null, contacts: true, text: "", ...over });
  const plants = {
    thank_first: ["owed", base("owed", { kind: "thank", asks: true })],
    on_its_way: ["soon", base("soon", { surface: "line", kind: null, asks: true })],
    ninety_days: ["asked", base("asked", { surface: "line", kind: null, asks: true })],
    amount: ["askedlong", base("askedlong", { surface: "ask", asks: true, askCents: 51000 })],
    reach: ["nophone", base("nophone", { channel: "Call" })],
    monthly: ["monthly", base("monthly", { surface: "line", kind: null, text: "Ask them back." })],
    on_record: ["before", base("before", { surface: "line", kind: of("before", "line")[0]?.kind || null, text: "First gift of $300, thanked. Nothing since." })],
    one_step: ["guest", base("guest", { surface: "profile", kind: null })],
  };
  ok("§3 every rule has a plant", R.ALL.every(r => plants[r.key]), Object.keys(plants).join());
  for (const [rule, [key, s]] of Object.entries(plants)) {
    const with1 = new Map(byPerson); with1.set(P[key], [...(byPerson.get(P[key]) || []), s]);
    const red = C.judge(with1, facts).rules.filter(x => x.broken);
    ok(`§3 the check catches it: ${rule}`, red.length === 1 && red[0].key === rule && red[0].ids.join() === P[key], say({ rules: red }));
  }

  // §4 a step Steward opens in its own words follows rule 4 too; one a person worded is left as she wrote it
  const CH = require("../server/insights/channel"), label = (key, l) => CH.stepLabel(db.query, ORG, P[key], l);
  const said = [await label("callable", "Call to say thank you"), await label("nophone", "Call to say thank you"), await label("nophone", "Call them the same week"), await label("noway", "Call to say thank you"), await label("nophone", "Call Bob's office")];
  ok("§4 a starter step's call becomes a note, or finding a way, when there is no number", said.join(" | ") === "Call to say thank you | Write to say thank you | Write to them the same week | Find their contact details, then call to say thank you | Call Bob's office", said.join(" | "));
  // FIX-91: in a process that has only just started, where nothing else has loaded the labels yet, the step still knows its own words
  const cold = require("child_process").spawnSync(process.execPath, ["-e", `require("./server/insights/channel").isOurs("Call to say thank you").then(v => { console.log("OURS:" + v); process.exit(0); })`], { cwd: require("path").join(__dirname, ".."), env: process.env, encoding: "utf8" });
  ok("§4 …and just after a restart, before anything else is loaded", /OURS:true/.test(cold.stdout), (cold.stdout + cold.stderr).slice(-300));
  await q(`INSERT INTO threads (id,org_id,donor_id,next_step_type,next_step_label,due_date,opened_on,created_by) VALUES ($1,$2,$3,'thank','Call to say thank you',$4,$4,'system:journey')`, [`th_${run}`, ORG, P.nophone, dayOffset(0)]);
  const again = await check(), found = C.judge(again.byPerson, again.facts).rules.find(r => r.key === "reach");
  ok("§4 …and the check finds one opened before that", found.ids.join() === P.nophone && /step: a call with no number/.test(JSON.stringify(found.whys)), JSON.stringify(found));

  // §5 one step, one name: a person finishes step one, and the next step she opened, the journey and the timeline agree
  {
    const { api, drainQueue } = require("./helpers"), O = require("./fleet/lib/org"), J = "org_fleet_sugg_step", tok = await O.freshOrg(J, "One Step One Name (test)");
    await api("POST", "/journeys", tok, { name: "Two steps", trigger: "first_gift", enabled: true, steps: [{ type: "send", label: "Send a handwritten note", offsetDays: 1 }, { type: "thank", label: "Call to say thank you", offsetDays: 2 }] });
    const d = await O.person(tok, "Orla Pennyfeather");   // an email and no number
    await api("POST", `/donors/${d}/gifts`, tok, { amount: 100, date: dayOffset(-1), idempotencyKey: require("crypto").randomUUID() });
    await drainQueue().catch(() => {});
    const open = async () => (await q(`SELECT id, next_step_label AS label, created_by FROM threads WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL`, [J, d]))[0] || {};
    const one = await open(), done = await api("POST", `/threads/${one.id}/done`, tok, {}), two = await open();
    const [step] = await q(`SELECT s.label FROM cultivation_plan_steps s WHERE s.org_id=$1 AND s.thread_id=$2`, [J, two.id || ""]);
    const lines = (await q(`SELECT note FROM interactions WHERE org_id=$1 AND donor_id=$2 AND note LIKE 'Journey step:%' ORDER BY created_at DESC LIMIT 1`, [J, d])).map(r => r.note);
    const W = "Write to say thank you";
    ok("§5 the next step, the journey's own step and the timeline all say Write, whoever finished the step before", one.label === "Send a handwritten note" && done.status === 200 && two.label === W && !!step && step.label === W && (lines[0] || "").includes(W), JSON.stringify({ one, done: done.body, two, step, lines }));
  }
  await summary();
})().catch(e => { console.error(e.stack); process.exitCode = 1; }).finally(() => { if (closeDb) closeDb(); setTimeout(() => process.exit(process.exitCode || 0), 200); });
