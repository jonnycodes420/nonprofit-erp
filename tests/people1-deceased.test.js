// tests/people1-deceased.test.js: PEOPLE-1. MARK SOMEONE DECEASED WITH CARE,
// AND LINK A PARTNER LIKE A SPOUSE. Guards donor data (who is asked, listed,
// suggested and pooled) and email (every send gate refuses the deceased).
//
//   §1 marking a made-up person deceased through the profile's action takes
//      them out of Home's moves, Re-engage, a journey's next step and a
//      campaign audience at once; every kind of donor mail refuses them; their
//      active journey ends with reason 'deceased'; his open next step closes and
//      his profile suggests no next move; an open ask closes
//      ("Closed: marked deceased") and another task stays; their lifetime is
//      unchanged and the truth check holds; their spouse's profile reads
//      "Harold Lee (died March 2026)"; the anniversary reminder is a task.
//   §2 "Undo: they're not deceased" puts them back in the lists and reopens
//      the ask; the journey that ended stays ended, and the answer says so.
//   §4 a couple who share one email: Pat is marked deceased; every kind of mail
//      addressed to Lou still goes, to Pat never, and a campaign reaches Lou.
//   §3 a Partner link pools like a spouse: one household with both in its
//      total, and a gift from one keeps the other off Lapsed and Re-engage.
//
// HOW IT GOES RED ON MAIN (ca2eb4e): POST /donors/:id/deceased is a 404, so
// Harold stays on Re-engage, in the campaign audience and in his journey,
// Mae's pledge stays a Home move, and no gate refuses them; "partner" is not
// a relationship type (400), so Sam stays Lapsed.
// Planted (PEOPLE-1 report): the gate's deceased line dropped turns §1's
// audience and gate checks red; partner taken out of the lapse unit turns §3 red.
//
//   §5 (FIX-302) nobody is greeted with a husband or wife who has died, on a new
//      or waiting draft or an email from their profile, and Undo greets both
//      again; a monthly gift still running is said, tasked and never stopped by
//      marking; stopping it closes the task. Red on main: the drafts still open
//      "Dear Ruth and Desmond," and nothing says the gift is running.
//
// Standard scratch stack (tests/README.md). Sends nothing. Made-up people only.
"use strict";
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb, mailTypesOn } = require("./helpers");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");
const { testNow, dayOffset } = require("./clock");

const PASSWORD = "loadtest1234";
const ORG = "org_people1_deceased";
const P = s => `${ORG}_${s}`;
const SYS = ["system:test/people1", "PEOPLE-1 test"];
const day = n => new Date(testNow() - n * 86400000).toLocaleDateString("en-CA", { timeZone: "America/New_York" });

async function freshOrg(id, name) {
  const all = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 5; pass++) {
    for (const t of all) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [id]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [id]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,$2,$3,1,'active','team','America/New_York')`, [id, name, id.replace(/_/g, "-")]);
  const email = `${id}@test.local`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Allie Test','admin')`, ["u_" + id, id, email, bcrypt.hashSync(PASSWORD, 4)]);
  return login(email, PASSWORD);
}
const person = (id, name, email) => q(
  `INSERT INTO donors (id,org_id,name,kind,email,stage,auto_email,created_by,created_by_name,created_at,updated_at)
   VALUES ($1,$2,$3,'person',$4,'steward',true,$5,$6,NOW()-INTERVAL '3 years',NOW()-INTERVAL '3 years')`, [P(id), ORG, name, email, ...SYS]);
const gift = (tok, id, amount, date) => api("POST", `/donors/${P(id)}/gifts`, tok, { amount, date, type: "one-time", payment_method: "check" });
async function summaries(tok) {
  const out = [];
  for (let off = 0; ; off += 500) {
    const r = await api("GET", `/donors/summaries?limit=500&offset=${off}`, tok);
    out.push(...(r.body || []));
    if (!r.body || r.body.length < 500) break;
  }
  return new Map(out.map(d => [d.id, d]));
}
const onReengage = async (tok, id) => !!((await summaries(tok)).get(P(id)) || {}).reengage;
async function homeMoveIds(tok) {
  const r = await api("GET", "/insights?view=deck", tok);
  const deck = (r.body && (r.body.deck || r.body)) || {};
  return new Set((deck.tabs || []).flatMap(t => (t.moves || []).flatMap(m => [...(m.ids || []), m.lead])));
}
async function audienceIds(tok) {
  const r = await api("POST", "/campaigns/segment-preview", tok, { segment: {} });
  const b = r.body || {};
  // who it reaches: everyone in the segment less those it leaves out
  const out = new Set((b.leftOut || []).flatMap(g => (g.people || []).map(p => p.id)));
  return new Set((await q(`SELECT id FROM donors WHERE org_id = $1 AND deleted_at IS NULL`, [ORG])).map(r => r.id).filter(id => !out.has(id) && (b.audience || {}).total > 0));
}
const MAIL_KINDS = (() => {
  const src = fs.readFileSync(path.join(__dirname, "..", "routes", "email.js"), "utf8");
  const body = src.slice(src.indexOf("const DONOR_MAIL_POLICY = {"), src.indexOf("};", src.indexOf("const DONOR_MAIL_POLICY = {")));
  return [...body.matchAll(/^\s*["']?([a-z_][a-z0-9_]*)["']?\s*:/gim)].map(m => m[1]).filter(k => k !== "const");
})();

(async () => {
  const tok = await freshOrg(ORG, "People One Trust");
  // Donor mail and campaign mail on for Everyone, so an audience has people in it (the sink receives; nothing leaves).
  await q(`UPDATE orgs SET emails_enabled = true, onboarded_at = NOW() WHERE id = $1`, [ORG]);
  await mailTypesOn(ORG, "everyone");
  // Harold and Ruth Lee: spouses, both lapsed (his last gift 400 days ago, hers 500).
  await person("harold", "Harold Lee", "harold.lee@people1.test");
  await person("ruth", "Ruth Lee", "ruth.lee@people1.test");
  await person("mae", "Mae Ostrander", "mae.o@people1.test");
  await gift(tok, "harold", 300, day(800));
  await gift(tok, "harold", 250, day(400));
  await gift(tok, "ruth", 100, day(500));
  await gift(tok, "mae", 1000, day(200));
  const link = await api("POST", `/donors/${P("harold")}/relationships`, tok, { relatedDonorId: P("ruth"), relationshipType: "spouse" });
  ok("setup: Harold and Ruth are linked as spouses", link.status === 201, link.body);
  // Mae owes on a pledge (Home's "collect" move).
  await q(`INSERT INTO pledges (id,org_id,donor_id,amount,status,due_date,created_by,created_by_name,created_at) VALUES ($1,$2,$3,2000,'open',$4,$5,$6,NOW()-INTERVAL '200 days')`,
    [P("pl_mae"), ORG, P("mae"), day(30), ...SYS]);
  // Harold's journey, with its next step to come.
  await q(`INSERT INTO cultivation_plans (id,org_id,donor_id,template_name,applied_on,status,created_by,created_by_name) VALUES ($1,$2,$3,'Welcome back',$4,'active',$5,$6)`,
    [P("plan"), ORG, P("harold"), day(10), ...SYS]);
  await q(`INSERT INTO cultivation_plan_steps (id,org_id,plan_id,seq,step_type,label,due_date,status) VALUES ($1,$2,$3,1,'call','Call Harold',$4,'pending')`,
    [P("step"), ORG, P("plan"), day(-5)]);
  // Two open tasks: an ask, and a task that is not one.
  for (const [id, title] of [["t_ask", "Ask Harold about the year-end gift"], ["t_other", "Return Harold's photo album"]])
    await q(`INSERT INTO tasks (id,org_id,title,due,done,donor_id,created_by,created_by_name) VALUES ($1,$2,$3,$4,0,$5,$6,$7)`, [P(id), ORG, title, day(-3), P("harold"), ...SYS]);

  // ── §1 MARK AS DECEASED ──────────────────────────────────────────────────
  console.log("\n§1 marked deceased: out of every ask, list and send at once");
  ok("§1 before: Harold is on Re-engage", await onReengage(tok, "harold"), null);
  const audBefore = await audienceIds(tok);
  ok("§1 before: Harold is in a campaign audience of everyone", audBefore.has(P("harold")), [...audBefore]);
  ok("§1 before: Mae's pledge is one of Home's moves", (await homeMoveIds(tok)).has(P("mae")), null);
  const openStep = async id => (await q(`SELECT id FROM threads WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL`, [ORG, P(id)])).length;
  ok("§1 before: Harold has an open next step (thank him for his gift)", (await openStep("harold")) === 1, null);
  ok("§1 before: Home's thank-you queue offers a draft to Harold", ((await api("GET", "/thank-yous", tok)).body.drafts || []).some(x => x.donorId === P("harold")), null);
  const lifeBefore = (await q(`SELECT id, total_giving::text AS t FROM donors WHERE org_id=$1 ORDER BY id`, [ORG])).map(r => `${r.id}:${r.t}`).join(",");

  const mk = await api("POST", `/donors/${P("harold")}/deceased`, tok, { diedOn: "2026-03", note: "Ruth called on Tuesday.", remind: true });
  ok("§1 Mark as deceased answers", mk.status === 200 && mk.body && mk.body.deceased === true, mk);
  const mk2 = await api("POST", `/donors/${P("mae")}/deceased`, tok, {});
  ok("§1 a date of death is optional", mk2.status === 200, mk2);
  const fut = await api("POST", `/donors/${P("ruth")}/deceased`, tok, { diedOn: dayOffset(2) });
  ok("§1 a date after today is refused, and Ruth is not marked", fut.status === 400 && !(await q(`SELECT deceased FROM donors WHERE id=$1`, [P("ruth")]))[0].deceased, fut.body);

  ok("§1 Harold is off Re-engage", !(await onReengage(tok, "harold")), null);
  const audAfter = await audienceIds(tok);
  ok("§1 Harold is out of the campaign audience; Ruth is still in it", !audAfter.has(P("harold")) && audAfter.has(P("ruth")), [...audAfter]);
  ok("§1 Mae is gone from Home's moves", !(await homeMoveIds(tok)).has(P("mae")), null);
  const [plan] = await q(`SELECT status, end_reason FROM cultivation_plans WHERE id=$1`, [P("plan")]).catch(() => [{}]);   // (no end_reason column on main)
  const [step] = await q(`SELECT status FROM cultivation_plan_steps WHERE id=$1`, [P("step")]);
  ok("§1 his journey ended with reason 'deceased', its next step skipped", plan.status === "abandoned" && plan.end_reason === "deceased" && step.status === "skipped", [plan, step]);
  const tasks = Object.fromEntries((await q(`SELECT id, done, closed_reason FROM tasks WHERE org_id=$1 AND id = ANY($2)`, [ORG, [P("t_ask"), P("t_other")]]).catch(() => [{ id: P("t_ask") }, { id: P("t_other") }])).map(t => [t.id, t]));
  ok("§1 the ask closed: 'Closed: marked deceased'", tasks[P("t_ask")].done === 1 && tasks[P("t_ask")].closed_reason === "Closed: marked deceased", tasks);
  ok("§1 the task that is not an ask stays open", tasks[P("t_other")].done === 0, tasks);
  const memo = await q(`SELECT title, recur FROM tasks WHERE org_id=$1 AND donor_id=$2 AND title LIKE 'Anniversary%'`, [ORG, P("ruth")]);
  ok("§1 the reminder is a yearly task: 'Anniversary of Harold Lee's passing: a note to Ruth Lee'",
    memo.length === 1 && memo[0].title === "Anniversary of Harold Lee's passing: a note to Ruth Lee" && memo[0].recur && memo[0].recur.every === "year", memo);
  ok("§1 his open next step closed (none is suggested for him now)", (await openStep("harold")) === 0, null);
  const nm = await api("GET", `/insights/donor/${P("harold")}`, tok);
  ok("§1 his profile suggests no next move", nm.status === 200 && nm.body.move == null, nm.body && nm.body.move);
  const ty = await api("GET", "/thank-yous", tok);
  ok("§1 Home's thank-you queue offers no draft to him or Mae", ty.status === 200 && !(ty.body.drafts || []).some(x => [P("harold"), P("mae")].includes(x.donorId)), (ty.body.drafts || []).map(x => x.donorName));
  const starts = await q(`SELECT 1 FROM cultivation_plans WHERE org_id=$1 AND donor_id=$2 AND status='active'`, [ORG, P("harold")]);
  ok("§1 no journey is active for him", starts.length === 0, starts);

  // The one gate, in this process, bound to the scratch database (the server binds it at boot).
  const EM = require("../routes/email");
  EM.mount({ isBlockedAddress: require("../server/mail/mailBlock").isBlockedAddress, orgMailGateCache: new Map(),
    query: (sql, args = []) => { let i = 0; return q(sql.replace(/\?/g, () => "$" + (++i)), args); } });
  const wrong = [];
  for (const kind of MAIL_KINDS) {
    const d = await EM.donorMailDecision(kind, "harold.lee@people1.test", ORG, null).catch(e => ({ send: true, reason: e.message }));
    // the onboarding sequence is off for every org and person (MAIL-1); every other kind answers "deceased"
    if (d.send !== false || !(d.reason === "deceased" || d.reason === "onboarding_sequence_off")) wrong.push([kind, d]);
  }
  const ruthGate = await EM.donorMailDecision("receipt", "ruth.lee@people1.test", ORG, null);
  ok(`§1 every send gate refuses him, for all ${MAIL_KINDS.length} kinds of donor mail, because he is deceased`, MAIL_KINDS.length > 10 && wrong.length === 0, wrong.slice(0, 5));
  ok("§1 (the gate is live for this org: Ruth's receipt may send)", ruthGate.send === true, ruthGate);

  const lifeAfter = (await q(`SELECT id, total_giving::text AS t FROM donors WHERE org_id=$1 ORDER BY id`, [ORG])).map(r => `${r.id}:${r.t}`).join(",");
  ok("§1 everyone's lifetime is unchanged", lifeAfter === lifeBefore, [lifeBefore, lifeAfter]);
  const truth = await assertSurfacesAgree(ORG, { token: tok, soft: true, label: "after marking" });
  ok("§1 every surface agrees with the gifts (TRUTH-1 and LEDGER-1 keys)", truth.ok, truth.diffs.join(" | "));
  const rel = await api("GET", `/donors/${P("ruth")}/relationships`, tok);
  ok("§1 Ruth's profile: 'Harold Lee (died March 2026)', and the household stays",
    ((rel.body && rel.body.relationships) || []).some(r => r.relatedDonorName === "Harold Lee (died March 2026)") && rel.body.householdTotal != null, rel.body);
  const info = await api("GET", `/donors/${P("harold")}/deceased`, tok);
  ok("§1 the banner: 'In memory · died March 2026'", info.body && info.body.banner === "In memory · died March 2026", info.body);

  // ── §2 UNDO ──────────────────────────────────────────────────────────────
  console.log("\n§2 Undo: they're not deceased");
  const un = await api("POST", `/donors/${P("harold")}/not-deceased`, tok, {});
  ok("§2 undo answers, and says the journey stays ended", un.status === 200 && /stays ended/.test((un.body && un.body.sentence) || ""), un.body);
  ok("§2 Harold is back on Re-engage", await onReengage(tok, "harold"), null);
  ok("§2 and back in the campaign audience", (await audienceIds(tok)).has(P("harold")), null);
  const [ask2] = await q(`SELECT done, closed_reason FROM tasks WHERE id=$1`, [P("t_ask")]).catch(() => [{}]);
  ok("§2 the ask reopened", ask2.done === 0 && ask2.closed_reason === null, ask2);
  ok("§2 his next step is open again", (await openStep("harold")) === 1, null);
  const [plan2] = await q(`SELECT status FROM cultivation_plans WHERE id=$1`, [P("plan")]);
  ok("§2 the journey that ended stays ended", plan2.status === "abandoned", plan2);
  const memo2 = await q(`SELECT voided_at FROM tasks WHERE org_id=$1 AND title LIKE 'Anniversary%'`, [ORG]);
  ok("§2 the anniversary reminder is withdrawn", memo2.length === 1 && memo2[0].voided_at != null, memo2);

  // ── §3 PARTNER ───────────────────────────────────────────────────────────
  console.log("\n§3 a Partner link pools like a spouse");
  await person("sam", "Sam Ortiz", "sam.o@people1.test");
  await person("alex", "Alex Park", "alex.p@people1.test");
  await gift(tok, "sam", 400, day(420));
  await gift(tok, "alex", 150, day(25));
  ok("§3 before: Sam (last gift 420 days ago) is on Re-engage", await onReengage(tok, "sam"), null);
  const pl = await api("POST", `/donors/${P("sam")}/relationships`, tok, { relatedDonorId: P("alex"), relationshipType: "partner" });
  ok("§3 Partner is a relationship type", pl.status === 201, pl.body);
  ok("§3 Alex's gift keeps Sam off Re-engage", !(await onReengage(tok, "sam")), null);
  const st = await api("GET", `/donors/${P("sam")}/status`, tok).catch(() => null);
  const tags = ((st && st.body && st.body.tags) || []).map(t => t.key);
  ok("§3 and off Lapsed", st && st.status === 200 && !tags.includes("lapsed"), st && st.body);
  const hh = await q(`SELECT household_id FROM donors WHERE id = ANY($1)`, [[P("sam"), P("alex")]]);
  ok("§3 the two are one household", hh.length === 2 && hh[0].household_id && hh[0].household_id === hh[1].household_id, hh);
  const r3 = await api("GET", `/donors/${P("alex")}/relationships`, tok);
  ok("§3 the household's total includes both ($550)", Number(r3.body.householdTotal) === 550, r3.body);
  const truth3 = await assertSurfacesAgree(ORG, { token: tok, soft: true, label: "after the partner link" });
  ok("§3 every surface agrees with the gifts", truth3.ok, truth3.diffs.join(" | "));

  // ── §4 A SHARED ADDRESS ──────────────────────────────────────────────────
  // Deceased is a person, not an address: Pat and Lou Moss share one email;
  // Pat is marked deceased. Mail addressed to Lou still goes; to Pat, never.
  console.log("\n§4 a couple who share one email: deceased is the person, not the address");
  const SHARED = "moss.home@people1.test";
  await person("pat", "Pat Moss", SHARED);
  await person("lou", "Lou Moss", SHARED);
  await gift(tok, "pat", 200, day(60));
  await gift(tok, "lou", 120, day(50));
  await api("POST", `/donors/${P("pat")}/relationships`, tok, { relatedDonorId: P("lou"), relationshipType: "spouse" });
  const mkPat = await api("POST", `/donors/${P("pat")}/deceased`, tok, { diedOn: "2026-09" });
  ok("§4 Pat is marked deceased", mkPat.status === 200, mkPat.body);
  const louWrong = [], patWrong = [];
  for (const kind of MAIL_KINDS) {
    if (kind === "onboarding" || /onboard/.test(kind)) continue;   // off for good for everyone (MAIL-1)
    const lou = await EM.donorMailDecision(kind, SHARED, ORG, { donorId: P("lou") }).catch(e => ({ send: false, reason: e.message }));
    if (lou.reason === "deceased") louWrong.push([kind, lou]);
    const pat = await EM.donorMailDecision(kind, SHARED, ORG, { donorId: P("pat") }).catch(e => ({ send: true, reason: e.message }));
    if (pat.send !== false || pat.reason !== "deceased") patWrong.push([kind, pat]);
  }
  ok("§4 no kind of mail addressed to Lou is refused as deceased", louWrong.length === 0, louWrong.slice(0, 4));
  ok("§4 every kind of mail addressed to Pat is refused as deceased", patWrong.length === 0, patWrong.slice(0, 4));
  const louReceipt = await EM.donorMailDecision("receipt", SHARED, ORG, { donorId: P("lou") });
  ok("§4 Lou's receipt sends", louReceipt.send === true, louReceipt);
  const many = await EM.donorMailDecisions("campaign", [{ id: P("pat"), email: SHARED }, { id: P("lou"), email: SHARED }], ORG);
  ok("§4 a campaign's list: Lou in, Pat out as deceased", many.get(P("lou")).send === true && many.get(P("pat")).reason === "deceased",
    [many.get(P("lou")), many.get(P("pat"))]);
  const aud4 = await audienceIds(tok);
  ok("§4 the campaign audience reaches Lou and leaves out Pat", aud4.has(P("lou")) && !aud4.has(P("pat")), [...aud4]);
  const noOne = await EM.donorMailDecision("receipt", SHARED, ORG, null);
  ok("§4 mail to the address with no person named still goes (someone living reads it)", noOne.send === true, noOne);

  // ── §5 FIX-302: NOBODY IS GREETED WITH SOMEBODY WHO HAS DIED, AND A RUNNING GIFT IS SAID ─────────────────
  console.log("\n§5 greeted without them; a monthly gift that still charges is said, never stopped");
  const firstLine = async id => ((await q(`SELECT body FROM thank_you_drafts WHERE donor_id=$1 AND sent_at IS NULL ORDER BY created_at LIMIT 1`, [P(id)]))[0] || { body: "" }).body.split("\n")[0];
  const rec = async id => (await api("GET", `/donors/${P(id)}`, tok)).body;
  // Four ways a record names a husband or wife, and a control couple where both are alive.
  const couples = [["link", "Lin"], ["home", "Hale"], ["typed", "Tay"], ["saved", "Sato"], ["alive", "Ames"]];
  for (const [k, ln] of couples) {
    await person(`${k}_r`, `Ruth ${ln}`, `ruth.${k}@people1.test`);
    await person(`${k}_d`, `Desmond ${ln}`, `des.${k}@people1.test`);
    await q(`UPDATE donors SET spouse_name='Desmond', salutation=$2 WHERE id=$1`, [P(`${k}_r`), k === "saved" ? "Ruth and Desmond" : null]);
    if (k === "link" || k === "saved" || k === "alive") await api("POST", `/donors/${P(`${k}_r`)}/relationships`, tok, { relatedDonorId: P(`${k}_d`), relationshipType: "spouse" });
    if (k === "home") await api("POST", "/households", tok, { name: ln, memberIds: [P(`${k}_r`), P(`${k}_d`)], primaryDonorId: P(`${k}_r`) });
    await gift(tok, `${k}_r`, 100, day(1));
  }
  ok("§5 before: a waiting thank-you greets both", (await firstLine("link_r")) === "Dear Ruth and Desmond,", await firstLine("link_r"));
  // A draft she edited is hers: it is left as she wrote it.
  await q(`UPDATE thank_you_drafts SET body = 'Dear both of you,' || SUBSTRING(body FROM POSITION(E'\n' IN body)) WHERE donor_id=$1`, [P("home_r")]);
  for (const k of ["link", "home", "typed", "saved"]) await api("POST", `/donors/${P(`${k}_d`)}/deceased`, tok, {});
  for (const k of ["link", "typed", "saved"]) ok(`§5 ${k}: the waiting thank-you is written again to Ruth alone`, (await firstLine(`${k}_r`)) === "Dear Ruth,", await firstLine(`${k}_r`));
  ok("§5 a first line somebody wrote is left", (await firstLine("home_r")) === "Dear both of you,", await firstLine("home_r"));
  for (const k of ["link", "home", "typed", "saved"]) {
    await gift(tok, `${k}_r`, 101, day(0));
    const newest = ((await q(`SELECT body FROM thank_you_drafts WHERE donor_id=$1 ORDER BY created_at DESC LIMIT 1`, [P(`${k}_r`)]))[0] || { body: "" }).body.split("\n")[0];
    const g = (await rec(`${k}_r`)).greetAs || {};
    ok(`§5 ${k}: a new draft and an email from the profile greet Ruth alone`, newest === "Dear Ruth," && g.spouse_name === "" && (k !== "saved" || g.salutation === ""), [newest, g]);
  }
  const video = await fetch(`${process.env.BASE || "http://localhost:5601"}/donors/${P("link_r")}/video-thanks`, { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "video/webm" }, body: Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from("webm"), Buffer.alloc(2048, 1)]) });   // a WebM file's first bytes
  const vt = await video.json();
  const [vd] = await q(`SELECT body FROM milestone_drafts WHERE id=(SELECT draft_id FROM video_thanks WHERE org_id=$1 AND donor_id=$2 LIMIT 1)`, [ORG, P("link_r")]);
  ok("§5 a video thank-you's email greets Ruth alone", video.ok && (vd || { body: "" }).body.split("\n")[0] === "Dear Ruth,", [video.status, vt, vd]);
  const [kept] = await q(`SELECT spouse_name, salutation FROM donors WHERE id=$1`, [P("saved_r")]);
  ok("§5 nothing on her record is changed", kept.spouse_name === "Desmond" && kept.salutation === "Ruth and Desmond", kept);
  await gift(tok, "alive_r", 101, day(0));
  ok("§5 a living spouse is still greeted", (await firstLine("alive_r")) === "Dear Ruth and Desmond," && !(await rec("alive_r")).greetAs, await firstLine("alive_r"));
  // Two records of one name, a father who died and a son who lives: nothing changes.
  await person("sr", "Desmond Vance", "sr@people1.test"); await person("jr", "Desmond Vance", "jr@people1.test");
  await person("wife", "Nia Vance", "nia@people1.test");
  await q(`UPDATE donors SET spouse_name='Desmond', email='nia@people1.test' WHERE id=$1`, [P("wife")]);
  await q(`UPDATE donors SET deceased=true WHERE id=$1`, [P("sr")]);
  ok("§5 a living one of the same name keeps the greeting", !(await rec("wife")).greetAs, (await rec("wife")).greetAs);
  await api("POST", `/donors/${P("link_d")}/not-deceased`, tok, {});
  ok("§5 Undo writes the waiting thank-you to both again", (await firstLine("link_r")) === "Dear Ruth and Desmond,", await firstLine("link_r"));

  // The closest record decides, a saved greeting is read without the last name, and every waiting draft follows,
  // however the death arrived (the review's five).
  const pair = async (k, ln, sal = null) => {
    await person(`${k}_r`, `Ruth ${ln}`, `ruth.${k}@people1.test`); await person(`${k}_d`, `Desmond ${ln}`, `des.${k}@people1.test`);
    await q(`UPDATE donors SET spouse_name='Desmond', salutation=$2 WHERE id=$1`, [P(`${k}_r`), sal]);
    await api("POST", `/donors/${P(`${k}_r`)}/relationships`, tok, { relatedDonorId: P(`${k}_d`), relationshipType: "spouse" });
    await gift(tok, `${k}_r`, 100, day(1));
  };
  await pair("son", "Quill"); await person("son_jr", "Desmond Quill Jr", "jr.quill@people1.test");
  await pair("mrs", "Okafor", "Mrs. Okafor"); await pair("both", "Tindall", "Mr. and Mrs. Tindall");
  await pair("own", "Moss"); await pair("file", "Cedar");
  await q(`UPDATE thank_you_drafts SET body = 'Hello Ruth and Desmond,' || SUBSTRING(body FROM POSITION(E'\n' IN body)) WHERE donor_id=$1`, [P("own_r")]);
  await q(`UPDATE threads SET draft_note=$2 WHERE donor_id=$1 AND closed_at IS NULL`, [P("own_r"), "Dear Ruth and Desmond,\n\nA note about your pledge."]);
  for (const k of ["son", "mrs", "both", "own"]) await api("POST", `/donors/${P(`${k}_d`)}/deceased`, tok, {});
  ok("§5 a living son of the same name brings nobody back", (await firstLine("son_r")) === "Dear Ruth,", await firstLine("son_r"));
  ok("§5 her own saved greeting stays", (await firstLine("mrs_r")) === "Dear Mrs. Okafor,", await firstLine("mrs_r"));
  ok("§5 a saved greeting for two is not used", (await firstLine("both_r")) === "Dear Ruth,", await firstLine("both_r"));
  ok("§5 a draft that opens Hello is written again", (await firstLine("own_r")) === "Hello Ruth,", await firstLine("own_r"));
  const note = async () => String((await q(`SELECT draft_note FROM threads WHERE donor_id=$1 AND closed_at IS NULL`, [P("own_r")]))[0]?.draft_note || "").split("\n")[0];
  ok("§5 the waiting pledge reminder is written again", (await note()) === "Dear Ruth,", await note());
  await api("PUT", `/donors/${P("file_d")}`, tok, { name: "Desmond Cedar", email: "des.file@people1.test", deceased: true });
  ok("§5 a death that doesn't come through the mark rewrites waiting drafts too", (await firstLine("file_r")) === "Dear Ruth,", await firstLine("file_r"));
  await api("POST", `/donors/${P("own_d")}/not-deceased`, tok, {});
  ok("§5 Undo writes Hello and the reminder to both again", (await firstLine("own_r")) === "Hello Ruth and Desmond," && (await note()) === "Dear Ruth and Desmond,", [await firstLine("own_r"), await note()]);

  // A held copy is judged by what it says, and a rewrite never lands on words saved in between.
  const HELD = require("../server/outreach/whoIsGreeted"), shareCtx = require("../server/boot/share").ctx;
  shareCtx.displayNameCase = shareCtx.displayNameCase || (v => v);
  const copy = line => ({ html: `<p>${line}</p><p>A note.</p>` }), asRow = { donor_id: P("both_r"), greeted_donor_id: null, greeted_spouse: false };
  ok("§5 a held copy that greets her alone can be let go", (await HELD.heldNamesTheDead(ORG, asRow, copy("Dear Ruth,"))) === null);
  ok("§5 a held copy that names him cannot", /marked deceased/.test(await HELD.heldNamesTheDead(ORG, asRow, copy("Dear Mr. and Mrs. Tindall,")) || ""));
  await pair("race", "Elm");
  const ADm = require("../server/core/afterDeath"); require("../server/boot/signalReaders");
  const pg = new (require("pg").Client)({ connectionString: process.env.DATABASE_URL }); await pg.connect();
  await q(`UPDATE donors SET deceased=true WHERE id=$1`, [P("race_d")]);
  await pg.query("BEGIN");
  await pg.query(`UPDATE thank_you_drafts SET body = E'Dear Ruth and Desmond,\n\nHER NEW WORDS' WHERE donor_id=$1`, [P("race_r")]);
  const sweeping = ADm.sweep(ORG); await new Promise(r => setTimeout(r, 600)); await pg.query("COMMIT"); await sweeping; await pg.end();
  const raced = (await q(`SELECT body FROM thank_you_drafts WHERE donor_id=$1`, [P("race_r")]))[0].body;
  ok("§5 words saved while a draft is being rewritten are kept, and the greeting still follows", raced === "Dear Ruth,\n\nHER NEW WORDS", raced);

  // A monthly gift on a card.
  await person("walter", "Walter Finch", "walter@people1.test");
  await q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,stripe_customer_id,amount,interval,status,failure_count,dunning_step,created_at,updated_at,current_period_end)
    VALUES ($1,$2,$3,$4,$5,50,'month','active',0,0,NOW(),NOW(),NOW()+INTERVAL '9 days')`, [P("rs"), ORG, P("walter"), P("sub"), P("cus")]);
  const running = ((await api("GET", `/donors/${P("walter")}/deceased`, tok)).body.stillCharging) || [];
  ok("§5 the box is told the amount and the next charge", running.length === 1 && running[0].gift === "$50 monthly gift" && /^The next charge is .+\.$/.test(running[0].nextSentence), running);
  // a stand-in for Stripe, so every call to it is counted
  const stripe = [], stub = require("http").createServer((r, s) => { stripe.push(r.method + " " + r.url); s.setHeader("content-type", "application/json"); s.end(JSON.stringify({ id: P("sub"), object: "subscription", status: "canceled" })); });
  await new Promise(done => stub.listen(Number(require("./helpers").STRIPE_MOCK_PORT), done));
  await q(`UPDATE orgs SET stripe_account_id='acct_people1', stripe_connected=true, stripe_charges_enabled=true WHERE id=$1`, [ORG]);
  const mkW = await api("POST", `/donors/${P("walter")}/deceased`, tok, {});
  ok("§5 the sentence after says it is still running", /Their \$50 monthly gift is still running, and a task says so\.$/.test(mkW.body.sentence || ""), mkW.body);
  const tasksOf = () => q(`SELECT title, done, voided_at, closed_reason FROM tasks WHERE org_id=$1 AND link_kind=$2 ORDER BY updated_at`, [ORG, "after_death:" + P("rs")]);
  let t = await tasksOf();
  ok("§5 one task, due now", t.length === 1 && t[0].done === 0 && t[0].title === "Walter Finch's $50 monthly gift is still charging. Speak with the family, then stop it or keep it.", t);
  const [plan5] = await q(`SELECT status FROM recurring_subscriptions WHERE id=$1`, [P("rs")]);
  ok("§5 the gift is not stopped by marking", plan5.status === "active", plan5);
  await api("POST", `/donors/${P("walter")}/not-deceased`, tok, {});
  t = await tasksOf();
  ok("§5 Undo takes the task back", t.length === 1 && t[0].voided_at != null, t);
  await api("POST", `/donors/${P("walter")}/deceased`, tok, {});
  ok("§5 marking and undoing never call Stripe", stripe.length === 0, stripe);
  const stop = await api("POST", `/recurring/subs/${P("rs")}/cancel`, tok, {});
  ok("§5 staff stop the gift", stop.status === 200, stop.body);
  const notes = await q(`SELECT note FROM interactions WHERE org_id=$1 AND donor_id=$2`, [ORG, P("walter")]);
  ok("§5 the timeline says it was stopped after they died, not at their request", notes.some(n => /recurring gift after they died/.test(n.note || "")), notes);
  stub.close();
  t = await tasksOf();
  ok("§5 the task closes when the gift is stopped", t.filter(x => x.done === 1 && x.closed_reason === "Closed: the gift was stopped").length === 1, t);

  await closeDb();
  summary();
})().catch(async e => { console.error(e); ok("the suite ran", false, e.message); await closeDb().catch(() => {}); summary(); });
