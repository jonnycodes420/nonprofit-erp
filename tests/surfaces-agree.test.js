// tests/surfaces-agree.test.js: HARDEN-1. EVERY SURFACE GIVES ONE ANSWER.
// guards: INV-1 (docs/INVARIANTS.md)
// The build's one new test (it guards donor data and money: a number on one
// screen that another screen contradicts is a number nobody can trust).
//
// 27 Oct, prod, three screens contradicted the file:
//   · the Move Report said "Steward holds 3,315 gifts, $2,887,186.01" in an
//     org whose people from that import had all been deleted, and did not say
//     it was comparing the whole move rather than the one file;
//   · Home said "Giving this year is $63,984 behind last year at this point"
//     while Fundraising said "↓ $210,535.51 vs last period", this year so far
//     against ALL of last year;
//   · Home said "This is your file, 40 people, and no giving history in it
//     yet" above 1,208 donors.
//
// Org A: two fiscal years of gifts, a deleted person who gave in both, a
// group, an event with attendance, a campaign with a goal, a giving page and two imports of
// one move whose first file's people are all deleted. Org B: a move whose one
// run carried 3 people and no gifts, then 5 people with gifts another way.
// tests/lib/surfacesAgree.js asks every surface and lists each disagreement.
//
// HOW IT GOES RED ON MAIN: the Move Report counts the deleted people's gifts
// and its headline names no scope; Fundraising's delta is against the whole of
// last year; the giving page counts the deleted person's gift; org B's Home
// line says 3 people above 8.
//
// Standard scratch stack (tests/README.md). Sends nothing.
//
// FLAKE-1: it runs on a clock of its own, noon in New York, on a server and
// database of its own (tests/lib/pinnedStack.js), so the Jan 1 / Dec 31
// fixtures and "today" are one day for the whole run, never CI's real hour
// (house.md: tests set their clock). A proof run that pins its own instant
// (STEWARD_TEST_NOW) keeps that instant. Its red runs on CI (4 Nov 22:07 and
// 5 Nov 23:10 New York) were not the hour: see agrees() below.
"use strict";
if (!require("./lib/pinnedStack").runPinnedOrContinue(__filename)) return;
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb, civilToday, drainQueue } = require("./helpers");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");
const orgTime = require("../shared/numbers/orgTime");

const PASSWORD = "loadtest1234";
const STAMP = require("crypto").randomBytes(5).toString("hex");
const ORG_A = "org_hs1sa_" + STAMP, ORG_B = "org_hs1sb_" + STAMP, ORG_C = "org_hs1sc_" + STAMP, ORG_D = "org_hs1sd_" + STAMP;

async function freshOrg(id) {
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,$2,$3,1,'active','team')`, [id, "Surfaces " + id, id.replace(/_/g, "-")]);
  const email = `${id}@test.local`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Allie Test','admin')`, ["u_" + id, id, email, bcrypt.hashSync(PASSWORD, 4)]);
  return login(email, PASSWORD);
}
// One check, reported as a PASS or the precise list of disagreements.
// FLAKE-1: asked once the org's work has settled (the import's score pass
// runs on the queue seconds after the import answers, and the lists read
// whichever of donor_rhythm and donor_scores was computed last). This does
// NOT cure "Pia January: the profile is tagged Lapsing and says On track":
// it still shows about once in ten local runs at a pinned noon with the
// queue drained. That is the product disagreeing with itself for a Jan 1
// yearly giver, a finding for the next brief (FLAKE-1 report), and this
// check is right to go red on it.
async function agrees(name, orgId, tok, extra = {}) {
  const settled = await drainQueue({ orgId, scores: true, timeout: 120000 });
  if (!settled.drained) console.log(`        (${orgId}: ${settled.waiting} queued job(s) still waiting after 120 s; checking anyway)`);
  const r = await assertSurfacesAgree(orgId, { token: tok, soft: true, ...extra });
  ok(`${name} (${r.ms}ms)`, r.ok, r.diffs.length);
  for (const d of r.diffs) console.log("        " + d);
  return r;
}

async function main() {
  const today = civilToday();
  const t = orgTime.parseCivil(today);
  const fyStart = `${t.m < 7 ? t.y - 1 : t.y}-07-01`;               // the default July year
  const lyStart = `${Number(fyStart.slice(0, 4)) - 1}-07-01`;        // same days last year begin here
  const lyLate = orgTime.addDays(fyStart, -1);                        // last year, after the same days
  const older = orgTime.addDays(fyStart, -500);

  // ── ORG A ────────────────────────────────────────────────────────────────
  const tok = await freshOrg(ORG_A);
  const RUN1 = "imp_hs1a1_" + STAMP, RUN2 = "imp_hs1a2_" + STAMP;
  const file1 = [{ name: "Marta Oldfile", email: "marta@hs1.test" }, { name: "Milo Oldfile", email: "milo@hs1.test" }];
  const gifts1 = [{ donorIndex: 0, amount: 700, date: older }, { donorIndex: 1, amount: 900, date: lyLate }];
  const r1 = await api("POST", "/donors/import-combined", tok, { importId: RUN1, donors: file1, gifts: gifts1 });
  const moveFile = (rows) => ({ people: new Set(rows.map(r => r.k)).size, households: 0, gifts: rows.length,
    cents: rows.reduce((a, r) => a + r.c, 0), recurringPeople: 0, byYear: [], topDonors: [], undatedGifts: 0 });
  await api("POST", "/imports", tok, { id: RUN1, name: "Old system, first file", migrationSource: "donorperfect", shape: "combined",
    giftsCreated: 2, donorsCreated: 2, summary: { moveFile: moveFile([{ k: "marta", c: 70000 }, { k: "milo", c: 90000 }]) } });

  const people = ["Ada Lively", "Bram Lively", "Cleo Lively", "Dov Lively", "Esme Lively", "Zed Goner"].map((n, i) => ({ name: n, email: `p${i}@hs1.test` }));
  const gifts = [
    { donorIndex: 0, amount: 1000, date: fyStart }, { donorIndex: 1, amount: 500, date: today }, { donorIndex: 2, amount: 250, date: fyStart },
    { donorIndex: 5, amount: 5000, date: today },                                       // Zed, this year
    { donorIndex: 0, amount: 2000, date: lyStart }, { donorIndex: 3, amount: 1500, date: lyStart },
    { donorIndex: 5, amount: 3000, date: lyStart },                                     // Zed, same days last year
    { donorIndex: 0, amount: 4000, date: lyLate }, { donorIndex: 4, amount: 800, date: lyLate },
    { donorIndex: 4, amount: 300, date: older },
  ];
  const r2 = await api("POST", "/donors/import-combined", tok, { importId: RUN2, donors: people, gifts });
  await api("POST", "/imports", tok, { id: RUN2, name: "Old system, whole file again", migrationSource: "donorperfect", shape: "combined",
    giftsCreated: gifts.length, donorsCreated: people.length, summary: { moveFile: moveFile(gifts.map(g => ({ k: people[g.donorIndex].email, c: g.amount * 100 }))) } });
  ok("setup: two imports of one move land", r1.status === 200 && r2.status === 200, [r1.status, r2.status]);

  const ids = Object.fromEntries((await q(`SELECT id, name FROM donors WHERE org_id=$1`, [ORG_A])).map(r => [r.name, r.id]));
  const Z = ids["Zed Goner"];
  // a campaign with a goal, Ada's and Zed's this-year gifts in it
  await q(`INSERT INTO campaigns (id,org_id,name,type,status,goal_amount,start_date,end_date,created_by,created_by_name)
           VALUES ($1,$2,'Autumn Appeal','appeal','active',10000,$3,$4,'system:test','test')`,
    ["cmp_hs1_" + STAMP, ORG_A, orgTime.addDays(fyStart, -30), orgTime.addDays(today, 60)]);
  await q(`UPDATE gifts SET campaign_id=$1 WHERE org_id=$2 AND donor_id = ANY($3) AND date >= $4`, ["cmp_hs1_" + STAMP, ORG_A, [ids["Ada Lively"], Z], fyStart]);
  // a group of three, one of them Zed
  const grp = await api("POST", "/groups", tok, { name: "Front row", kind: "static" });
  await api("POST", `/groups/${grp.body.id}/members`, tok, { donorIds: [ids["Ada Lively"], ids["Bram Lively"], Z] });
  // an event: Ada and Zed attended, Bram confirmed
  await q(`INSERT INTO events (id,org_id,name,event_type,date,status,created_by,created_by_name) VALUES ($1,$2,'Harvest Supper','gala',$3,'completed','system:test','test')`,
    ["ev_hs1_" + STAMP, ORG_A, fyStart]);
  for (const [n, st] of [["Ada Lively", "attended"], ["Bram Lively", "confirmed"], ["Zed Goner", "attended"]]) {
    await q(`INSERT INTO event_attendees (id,event_id,org_id,donor_id,name,status) VALUES ($1,$2,$3,$4,$5,$6)`,
      [`ea_hs1_${STAMP}_${n.split(" ")[0]}`, "ev_hs1_" + STAMP, ORG_A, ids[n], n, st]);
  }
  // a giving page Ada and Zed gave through
  await q(`INSERT INTO giving_pages (id,org_id,slug,title,status,created_by,created_by_name) VALUES ($1,$2,$3,'Give to the Supper','active','system:test','test')`,
    ["gp_hs1_" + STAMP, ORG_A, "supper-" + STAMP]);
  await q(`UPDATE gifts SET giving_page_id=$1 WHERE org_id=$2 AND donor_id = ANY($3) AND date >= $4`, ["gp_hs1_" + STAMP, ORG_A, [ids["Ada Lively"], Z], fyStart]);
  await agrees("A: before any delete, every surface agrees", ORG_A, tok);

  // delete Zed and both people of the first file
  const gone = [Z, ids["Marta Oldfile"], ids["Milo Oldfile"]];
  const del = await api("POST", "/donors/bulk-delete", tok, { ids: gone, count: gone.length });
  ok("A: three deleted", del.status === 200 && del.body.deleted === 3, del.body);
  const after = await agrees("A: after the delete, every surface agrees and none shows them", ORG_A, tok);
  ok("A: the helper saw the deleted person's money gone from this year", after.facts["giving this year so far"]
     && Object.values(after.facts["giving this year so far"]).every(v => v === 175000), after.facts["giving this year so far"]);
  // HARDEN-1: /annual-fund has no screen today, but it is still a route that
  // answers "raised this year", so it counts nobody deleted either.
  const af = (await api("GET", "/annual-fund", tok)).body || {};
  const [{ live }] = await q(`SELECT COALESCE(SUM(g.amount),0)::float AS live FROM gifts g
     WHERE g.org_id=$1 AND LEFT(g.date::text,4)=$2
       AND NOT EXISTS (SELECT 1 FROM donors d WHERE d.id=g.donor_id AND d.deleted_at IS NOT NULL)`, [ORG_A, String(af.year)]);
  ok("A: /annual-fund raised this year counts no deleted person", Math.round(Number(af.totalRaised) * 100) === Math.round(live * 100),
     { annualFund: af.totalRaised, live, year: af.year });

  // Undo brings Zed back, and every surface counts him again
  const undoZ = await api("POST", `/deleted-records/${del.body.undoIds[0]}/restore`, tok, {});
  ok("A: the Undo restores one person", undoZ.status === 200, undoZ.status + " " + JSON.stringify(undoZ.body).slice(0, 200));
  await agrees("A: after the Undo, every surface agrees", ORG_A, tok);
  await api("POST", "/donors/bulk-delete", tok, { ids: [Z], count: 1 });

  // ── ORG B: the stale Home line ───────────────────────────────────────────
  const tokB = await freshOrg(ORG_B);
  await q(`UPDATE orgs SET migration_source='donorperfect', migration_started_at=NOW() WHERE id=$1`, [ORG_B]);
  const RUNB = "imp_hs1b_" + STAMP;
  await api("POST", "/donors/import-combined", tokB, { importId: RUNB, donors: [1, 2, 3].map(i => ({ name: `Only Person${i}`, email: `o${i}@hs1.test` })), gifts: [] });
  await api("POST", "/imports", tokB, { id: RUNB, name: "People only", migrationSource: "donorperfect", shape: "donors", donorsCreated: 3,
    summary: { moveFile: { people: 3, households: 0, gifts: 0, cents: 0, recurringPeople: 0, byYear: [], topDonors: [] } } });
  await api("POST", "/donors/import-combined", tokB, { donors: [1, 2, 3, 4, 5].map(i => ({ name: `Giving Person${i}`, email: `g${i}@hs1.test` })),
    gifts: [1, 2, 3, 4, 5].map(i => ({ donorIndex: i - 1, amount: 40 * i, date: fyStart })) });
  const mv = (await api("GET", "/move", tokB)).body.move || {};
  ok("B: Home's file line reads the file as it is now", !/3 people/.test(mv.homeLine || ""), mv.homeLine);
  await agrees("B: every surface agrees", ORG_B, tokB);
  await janFirst();
  await blindSpots();
  await onlyARefund();
}

// ── ORG E: THE YEAR'S ONLY MONEY IS A REFUND ───────────────────────────────
// On New Year's Eve at 7 PM in New York an org on UTC is in its new year, and money given back that evening is all the
// new year holds: connect5-every-source went red there, and so would every merge until somebody gave. Planted on any
// day: Noor and Ola (one household) gave on Dec 31 of last year, and $20 of Noor's came back on Jan 1. This year is
// -$20 on every screen, and Ask and Atlas say it with its minus.
// HOW IT GOES RED: the check that read "$20" out of "-$20", and one that asked Top donors for a refund's minus (FIX-211 settles what that list says).
async function onlyARefund() {
  const Y = orgTime.parseCivil(civilToday()).y, ORG_E = "org_hs1se_" + STAMP, tok = await freshOrg(ORG_E);
  await q(`UPDATE orgs SET vocabulary_json=$2 WHERE id=$1`, [ORG_E, JSON.stringify({ fiscal_year_start_month: 1 })]);
  const r = await api("POST", "/donors/import-combined", tok, { donors: [{ name: "Noor Backward", email: "noor@hs1.test" }, { name: "Ola Backward", email: "ola@hs1.test" }],
    gifts: [{ donorIndex: 0, amount: 50, date: `${Y - 1}-12-31` }, { donorIndex: 1, amount: 30, date: `${Y - 1}-12-31` }] });
  const [noor] = await q(`SELECT g.id, g.donor_id FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND d.name='Noor Backward'`, [ORG_E]);
  const [ola] = await q(`SELECT id FROM donors WHERE org_id=$1 AND name='Ola Backward'`, [ORG_E]);
  const hh = await api("POST", "/households", tok, { memberIds: [noor.donor_id, ola.id], primaryDonorId: noor.donor_id });
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,refund_of,created_by,created_by_name) VALUES ($1,$2,$3,-20,$4,'refund',$5,'system:test','test')`,
    ["g_hs1e_" + STAMP, ORG_E, noor.donor_id, `${Y}-01-01`, noor.id]);
  ok("E: two gifts last year, one household, $20 given back on Jan 1", r.status === 200 && hh.status === 201, [r.status, hh.status]);
  const f = (await agrees("E: every surface agrees when a refund is the year's only money", ORG_E, tok)).facts;
  const fact = re => Object.entries(f).find(([k]) => re.test(k))?.[1] || {};
  const said = fact(/^money raised in calendar year/), year = f["giving this year so far"] || {};
  ok("E: Atlas, asked for the year, says -$20, and so does this year on every screen that says it", Object.keys(said).length === 2 && Object.values(said).every(v => v === -2000)
     && Object.keys(year).length >= 3 && Object.values(year).every(v => v === -2000), { said, year });
}

// ── ORG D: TRUTH-1, THE FOUR BLIND SPOTS ───────────────────────────────────
// The truth check summed every gift row, so a soft or matching credit was
// money; compared the lapsed count to a list that shares its code; had no
// households; and never looked at deposits. Org D holds each, and the check
// compares every surface to the key (tests/keys/truthKey.js), which is
// computed from the rows with no app code:
//   Ivy and Jon Hearth share a household; Ivy's check and Jon's cash came in
//   from a file and she marks them already deposited (FIX-59); Ivy's later
//   check is on no deposit, and soft-credits Kit (a pointer, recognition).
//   Kit Worker gave long ago; his recent row is a Matching Gift Credit, so he
//   is lapsed: the money is Lux Industries' Matching Gift.
//   Moss Pledger gave long ago and has an open pledge: held, not lapsed.
//   Nell Quiet gave 400 days ago: lapsed.
//   Oona Credit's $5,000 this month is a Soft Credit row; her own giving is $50.
//   A campaign holds Lux's matching gift and Kit's credit row; a giving page
//   holds Ivy's later check and Oona's soft credit row.
// HOW IT GOES RED ON MAIN: Kit and Oona read Current (a credit row counted as
// a gift in the lifecycle), so the lapsed list leaves out two the key calls
// lapsed; the Board's and Home's this year count $5,300 of credit rows as
// money; Reports' giving summary counts Kit and Oona as people who gave.
async function blindSpots() {
  const today = civilToday();
  const d = n => orgTime.addDays(today, n);
  const tok = await freshOrg(ORG_D);
  const RUN = "imp_hs1d_" + STAMP;
  const people = ["Ivy Hearth", "Jon Hearth", "Kit Worker", "Lux Industries", "Moss Pledger", "Nell Quiet", "Oona Credit"]
    .map((n, i) => ({ name: n, email: `d${i}@hs1.test` }));
  const gifts = [
    { donorIndex: 0, amount: 120, date: d(-10), paymentMethod: "check" },
    { donorIndex: 1, amount: 80, date: d(-20), paymentMethod: "cash" },
    { donorIndex: 2, amount: 300, date: d(-500), paymentMethod: "check" },
    { donorIndex: 2, amount: 300, date: d(-30), type: "Matching Gift Credit" },
    { donorIndex: 3, amount: 300, date: d(-30), type: "Matching Gift", paymentMethod: "check" },
    { donorIndex: 4, amount: 200, date: d(-450), paymentMethod: "check" },
    { donorIndex: 5, amount: 150, date: d(-400), paymentMethod: "check" },
    { donorIndex: 6, amount: 5000, date: d(-15), type: "Soft Credit" },
    { donorIndex: 6, amount: 50, date: d(-700), paymentMethod: "cash" },
  ];
  const r = await api("POST", "/donors/import-combined", tok, { importId: RUN, donors: people, gifts });
  const ids = Object.fromEntries((await q(`SELECT id, name FROM donors WHERE org_id=$1`, [ORG_D])).map(x => [x.name, x.id]));
  const hh = await api("POST", "/households", tok, { memberIds: [ids["Ivy Hearth"], ids["Jon Hearth"]], primaryDonorId: ids["Ivy Hearth"] });
  const pl = await api("POST", `/donors/${ids["Moss Pledger"]}/pledges`, tok, { amount: 1000, dueDate: d(200) });
  const marked = await api("POST", "/finance/imported-deposited", tok, { importId: RUN });
  const later = await api("POST", `/donors/${ids["Ivy Hearth"]}/gifts`, tok, { amount: 40, date: d(-5), payment_method: "check",
    softCredits: [{ donorId: ids["Kit Worker"], amount: 40 }] });
  ok("D: the fixture lands (9 rows, a household, a pledge, three gifts marked deposited, one later check)",
     r.status === 200 && hh.status === 201 && pl.status < 300 && marked.status === 201 && marked.body.marked === 3 && later.status < 300,
     [r.status, hh.status, pl.status, marked.status, marked.body && marked.body.marked, later.status]);
  // a matching campaign holding Lux's matching gift and Kit's credit row, and
  // a giving page holding Ivy's later check and Oona's soft credit row
  await q(`INSERT INTO campaigns (id,org_id,name,type,status,goal_amount,start_date,end_date,created_by,created_by_name)
           VALUES ($1,$2,'Spring Match','appeal','active',5000,$3,$4,'system:test','test')`, ["cmp_hs1d_" + STAMP, ORG_D, d(-60), d(60)]);
  await q(`UPDATE gifts SET campaign_id=$1 WHERE org_id=$2 AND donor_id = ANY($3) AND date >= $4`, ["cmp_hs1d_" + STAMP, ORG_D, [ids["Lux Industries"], ids["Kit Worker"]], d(-60)]);
  await q(`INSERT INTO giving_pages (id,org_id,slug,title,status,created_by,created_by_name) VALUES ($1,$2,$3,'Give in spring','active','system:test','test')`,
    ["gp_hs1d_" + STAMP, ORG_D, "spring-" + STAMP]);
  await q(`UPDATE gifts SET giving_page_id=$1 WHERE org_id=$2 AND donor_id = ANY($3) AND date >= $4`, ["gp_hs1d_" + STAMP, ORG_D, [ids["Ivy Hearth"], ids["Oona Credit"]], d(-16)]);
  const f = await agrees("D: every surface agrees with the key (credits, lapsed by person, households, deposits, campaigns, first-time)", ORG_D, tok);
  const k = f.facts.key || {};
  // NUMBERS-3 fixed the four TRUTH-1 logged here (Ask and Atlas, Finance's
  // money in, the bookkeeper's deposits, the onboarding count): org D agrees
  // with the key with nothing marked KNOWN, and stays green when KNOWN is off.
  ok("D: nothing is logged as KNOWN any more (D-3, D-4, D-6, D-7 fixed)", (f.known || []).length === 0, f.known);
  const strict = await assertSurfacesAgree(ORG_D, { token: tok, soft: true, noKnown: true });
  ok("D: with nothing allowed as KNOWN, the check is green", strict.ok && strict.diffs.length === 0, strict.diffs);
  // the key is the reference: a key that says one more lapsed person, or one
  // less household, turns the check red
  const p1 = await assertSurfacesAgree(ORG_D, { token: tok, soft: true, plantKey: K => ({ ...K, lapsed: [...K.lapsed, ids["Moss Pledger"] || "x"].sort() }) });
  const p2 = await assertSurfacesAgree(ORG_D, { token: tok, soft: true, plantKey: K => ({ ...K, households: K.households + 1 }) });
  ok("D: the check goes red when the key and the screens part (a lapsed person, a household)",
     p1.diffs.some(x => /^lapsed people/.test(x)) && p2.diffs.some(x => /^households/.test(x)), [p1.diffs, p2.diffs]);
  ok("D: the key: 7 people, 1 household, 8 hard gifts $1,240.00, $5,300 of credit rows, $40 undeposited",
     k.people === 7 && k.households === 1 && k.gifts && k.gifts.count === 8 && k.gifts.cents === 124000 && k.credits.cents === 530000
     && k.deposits && k.deposits.cents === 4000, JSON.stringify(k));
}

// ── ORG C: HARDEN-1, A GIFT DATED JANUARY 1 COUNTS IN JANUARY ──────────────
// gifts.date is text, and `new Date("2026-01-01")` is UTC midnight: every zone
// west of UTC reads it with a local getter or formatter as Dec 31, 2025. The
// mirror: pg hands a DATE column back as a Date at LOCAL midnight, so
// toISOString() reads the day before east of UTC, and String() of it is not a
// day at all. Org C keeps a January year. Pia gave on Jan 1 of last year and
// of this year; Quin gave on Dec 31 of last year, so a one-day shift is seen;
// Rae gave $7 on Jan 1 of the two years before, for Reports' completed years.
//
// HOW IT GOES RED ON THE UNFIXED CODE: the public event page answers the date
// "Thu Jan 01" (String of a pg Date); /billing/status answers the custom
// price's end as a UTC timestamp; the helpers below do not exist; the static
// scan lists every `new Date(<stored day>)` read in local time. The API
// checks run in the battery server's zone (New York on the scratch box, UTC
// on CI), so the pure ones also run in a child at TZ=America/New_York and
// TZ=Asia/Tokyo, where the bug shows whatever zone the runner is in.
const ROOT = require("path").join(__dirname, "..");
function zoneProbe(tz, Y) {
  const code = `
    import { createRequire } from "module";
    const require = createRequire(${JSON.stringify(ROOT + "/")});
    const O = require("./shared/numbers/orgTime.js");
    const D = await import(${JSON.stringify("file://" + ROOT + "/shared/displayDate.js")});
    const jan = "${Y}-01-01", dec = "${Y - 1}-12-31";
    console.log(JSON.stringify({
      year: D.civilYear(jan), decYear: D.civilYear(dec), month: D.displayMonth(jan), day: D.displayDate(jan),
      longMonth: O.civilLocale(jan, { month: "long", year: "numeric" }), longDay: O.civilLocale(jan, { month: "long", day: "numeric" }),
      text: O.civilOf(jan), pgDate: O.civilOf(new Date(${Y}, 0, 1)), stamp: O.civilOf("${Y}-01-01T00:00:00.000Z"),
      blank: O.civilOf(""), bad: O.civilLocale("not a day") }));`;
  const out = require("child_process").execFileSync(process.execPath, ["--input-type=module", "-e", code],
    { env: { ...process.env, TZ: tz, NODE_OPTIONS: "" }, encoding: "utf8" });
  return JSON.parse(out.trim().split("\n").pop());
}
// A stored day (a field named for one) built into a Date and read in local
// time, or pg's DATE turned into a day with toISOString(). The two allowed
// below are moments, not days: a CSV cell of any value, and a grant file's
// saved-at stamp.
const SCAN_SKIP = /(^|\/)(node_modules|dist[^/]*|tests|scripts|docs|audit|marketing|\.git|\.claude)(\/|$)/;
const SCAN_ALLOW = [/^server\/shared\/csv\.js: const cell = v => reportCsvCell\(v instanceof Date/, /^server\/shared\/csvCell\.js: let s = v instanceof Date \? v\.toISOString\(\)/, /^routes\/grantLibrary\.js: const iso = d => \(d instanceof Date/];
function localDayReads() {
  const fs = require("fs"), path = require("path");
  const FIELD = String.raw`(?:[\w$]+\??\.)*(?:date|due_date|dueDate|last_gift_date|first_gift_date|lastGift|firstGift|lastGiftDate|firstGiftDate|start_date|end_date|ends_on|endsOn|deadline|expected_close)`;
  const LOCAL = String.raw`\.(?:getFullYear|getMonth|getDate|getDay|toLocaleDateString|toLocaleString|toDateString)\(`;
  const INLINE = new RegExp(String.raw`new Date\(\s*${FIELD}\s*\)\s*${LOCAL}`);
  const ASSIGN = new RegExp(String.raw`(?:const|let|var)\s+([\w$]+)\s*=\s*new Date\(\s*${FIELD}\s*\)\s*;`);
  const MIRROR = /([\w$]+(?:\.[\w$]+)*) instanceof Date \? \1\.toISOString\(\)/;
  const hits = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name), rel = path.relative(ROOT, p);
      if (SCAN_SKIP.test(rel)) continue;
      if (e.isDirectory()) { walk(p); continue; }
      if (!/\.(c|m)?jsx?$/.test(e.name)) continue;
      const L = fs.readFileSync(p, "utf8").split("\n");
      const hit = (i, l) => { const h = `${rel}: ${l.trim()}`; if (!SCAN_ALLOW.some(a => a.test(h))) hits.push(`${rel}:${i + 1}: ${l.trim().slice(0, 120)}`); };
      L.forEach((l, i) => {
        if (/^\s*\/\//.test(l)) return;
        if (INLINE.test(l) && !/timeZone/.test(l)) hit(i, l);
        const a = ASSIGN.exec(l);
        if (a) for (let j = i; j < Math.min(L.length, i + 8); j++) {
          if (new RegExp(String.raw`\b${a[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}${LOCAL}`).test(L[j]) && !/timeZone/.test(L[j])) { hit(j, L[j]); break; }
        }
        const m = MIRROR.exec(l);
        if (m && !/(_at|current_period_end)\b/.test(m[1])) hit(i, l);
      });
    }
  })(ROOT);
  return hits;
}

async function janFirst() {
  const Y = orgTime.parseCivil(civilToday()).y, P = Y - 1;
  const tokC = await freshOrg(ORG_C);
  await q(`UPDATE orgs SET vocabulary_json=$2, custom_price_cents=4900, custom_price_ends_on=$3 WHERE id=$1`,
    [ORG_C, JSON.stringify({ fiscal_year_start_month: 1 }), `${Y}-12-31`]);
  const r = await api("POST", "/donors/import-combined", tokC, { donors: [{ name: "Pia January", email: "pia@hs1.test" }, { name: "Quin December", email: "quin@hs1.test" }, { name: "Rae Early", email: "rae@hs1.test" }],
    gifts: [{ donorIndex: 0, amount: 100, date: `${P}-01-01` }, { donorIndex: 0, amount: 300, date: `${Y}-01-01` }, { donorIndex: 1, amount: 50, date: `${P}-12-31` },
      { donorIndex: 2, amount: 7, date: `${P - 1}-01-01` }, { donorIndex: 2, amount: 7, date: `${P}-01-01` }] });
  ok("C: Jan 1 and Dec 31 gifts land", r.status === 200, r.status);
  const c = v => Math.round(Number(v) * 100);
  const get = path => api("GET", path, tokC).then(x => x.body || {});

  // /annual-fund: the year, its January, and retention
  const [afY, afP] = await Promise.all([get(`/annual-fund?year=${Y}`), get(`/annual-fund?year=${P}`)]);
  ok("C: /annual-fund counts this year's Jan 1 gift in this year's January", c(afY.totalRaised) === 30000 && c(afY.monthly?.[0]?.raised) === 30000,
     { total: afY.totalRaised, jan: afY.monthly?.[0] });
  ok("C: /annual-fund counts last year's Jan 1 in its January and Dec 31 in its December", c(afP.totalRaised) === 15700
     && c(afP.monthly?.[0]?.raised) === 10700 && c(afP.monthly?.[11]?.raised) === 5000, { total: afP.totalRaised, jan: afP.monthly?.[0], dec: afP.monthly?.[11] });
  ok("C: retention: Pia, who gave only on Jan 1 each year, is retained (1 of 3)", afY.donors?.retained === 1 && afY.donors?.retentionRate === 33, afY.donors);

  // Reports: the giving summary by year and by month, and retention by year
  const [gsY, gsP, ret] = await Promise.all([get(`/reports/giving-summary?year=${Y}&yearMode=calendar`),
    get(`/reports/giving-summary?year=${P}&yearMode=calendar`), get(`/reports/retention?year=${Y}&yearMode=calendar`)]);
  const mo = (gs, ym) => c((gs.monthly || []).find(m => m.month === ym)?.total || 0);
  ok("C: Reports' giving summary puts each Jan 1 in its year and its January", c(gsY.total) === 30000 && c(gsP.total) === 15700
     && mo(gsY, `${Y}-01`) === 30000 && mo(gsP, `${P}-01`) === 10700 && mo(gsP, `${P}-12`) === 5000 && mo(gsP, `${P - 1}-12`) === 0,
     { y: gsY.total, p: gsP.total, monthsY: gsY.monthly, monthsP: gsP.monthly });
  const rowP = (ret.rows || []).find(x => x.year === P) || {};   // completed years only
  ok("C: Reports' retention counts Rae, who gave only on Jan 1, retained last year", rowP.priorDonors === 1 && rowP.retainedDonors === 1, (ret.rows || []).map(x => [x.year, x.label, x.priorDonors, x.retainedDonors]));

  // Home, Fundraising and the Board: one this-year figure, one difference
  const f = await agrees("C: every surface agrees", ORG_C, tokC);
  // MONEY-3 · THE WRITE ORDER THAT LOST. The import answers, then its
  // background job (importRecent) writes each person's stored on-time date.
  // The check that ran in between (FLAKE-1: 2 runs in 10) found Pia with no
  // stored date: tagged Lapsing and left out of the Directory's On track
  // (both read the stored date), while the profile, reading her gifts, said On
  // track. Planted at that order, every run: her stored rows not written yet.
  {
    const [pia] = await q(`SELECT id FROM donors WHERE org_id=$1 AND name='Pia January'`, [ORG_C]);
    const gone = await q(`DELETE FROM donor_rhythm WHERE org_id=$1 AND donor_id=$2 RETURNING donor_id`, [ORG_C, pia.id]);
    await q(`DELETE FROM donor_scores WHERE org_id=$1 AND donor_id=$2`, [ORG_C, pia.id]);
    const r = await assertSurfacesAgree(ORG_C, { token: tokC, soft: true, skip: ["atlas", "ask"] });
    const piaDiffs = r.diffs.filter(d => /Pia January/.test(d));
    ok("C: before the import's job writes Pia's stored date, every surface still gives one answer (never Lapsing and On track)", gone.length === 1 && piaDiffs.length === 0, piaDiffs.length ? piaDiffs : "no stored rhythm to take away");
  }
  const thisYear = f.facts["giving this year so far"] || {};
  const ahead = Object.entries(f.facts).find(([k]) => /^ahead of or behind/.test(k))?.[1] || {};
  ok("C: Home, Fundraising and the Board all count the Jan 1 gift this year", Object.keys(thisYear).length >= 3
     && Object.values(thisYear).every(v => v === 30000), thisYear);
  // Last year's same days hold its Jan 1 gifts ($107). On this year's Dec 31 they hold its Dec 31 gift ($50) as well.
  const lastSoFar = 10700 + (civilToday().slice(5) === "12-31" ? 5000 : 0);
  ok("C: and last year's Jan 1 in the same days last year", Object.keys(ahead).length >= 2 && Object.values(ahead).every(v => v === 30000 - lastSoFar), { ahead, lastSoFar });
  const prof = await get(`/donors/${(await q(`SELECT id FROM donors WHERE org_id=$1 AND name='Pia January'`, [ORG_C]))[0].id}`);
  ok("C: the profile's first and last gift are Jan 1", String(prof.first_gift_date).slice(0, 10) === `${P}-01-01` && String(prof.last_gift_date).slice(0, 10) === `${Y}-01-01`,
     [prof.first_gift_date, prof.last_gift_date]);
  // Year-end statements: each Jan 1 in its own tax year, Dec 31 never in the next (send: false writes the
  // statement row and sends nothing)
  await q(`UPDATE orgs SET receipts_enabled=true, legal_name='Surfaces Fixture Inc', ein='00-5193820', receipt_address='3 Fixture Way, Rockport, MA 01966' WHERE id=$1`, [ORG_C]);
  const idOf = async n => (await q(`SELECT id FROM donors WHERE org_id=$1 AND name=$2`, [ORG_C, n]))[0].id;
  const [pia, quin] = [await idOf("Pia January"), await idOf("Quin December")];
  const stmt = (id, year) => api("POST", `/donors/${id}/year-end-statement`, tokC, { year, send: false });
  const [sPiaP, sPiaY, sQuinP, sQuinY] = [await stmt(pia, P), await stmt(pia, Y), await stmt(quin, P), await stmt(quin, Y)];
  ok("C: year-end statements put each Jan 1 in its own tax year and Dec 31 in its own",
    sPiaP.status === 201 && c(sPiaP.body.amount) === 10000 && sPiaY.status === 201 && c(sPiaY.body.amount) === 30000
      && sQuinP.status === 201 && c(sQuinP.body.amount) === 5000 && sQuinY.status === 400,
    [[sPiaP.status, sPiaP.body && sPiaP.body.amount], [sPiaY.status, sPiaY.body && sPiaY.body.amount], [sQuinP.status, sQuinP.body && sQuinP.body.amount], sQuinY.status]);

  // A DATE column, read as its day: an event on Jan 1 and a price that ends Dec 31
  const EV = "ev_hs1c_" + STAMP;
  await q(`INSERT INTO events (id,org_id,name,event_type,date,status,created_by,created_by_name) VALUES ($1,$2,'New Year Walk','walk',$3,'upcoming','system:test','test')`,
    [EV, ORG_C, `${Y}-01-01`]);
  const pub = (await api("GET", `/org/${ORG_C.replace(/_/g, "-")}/event/${EV}/public`, null)).body || {};
  ok("C: the public event page dates a Jan 1 event Jan 1", pub.event?.date === `${Y}-01-01`, pub.event);
  const bill = await get("/billing/status");
  ok("C: Billing says the agreed price ends on its own day", bill.customPrice?.endsOn === `${Y}-12-31`, bill.customPrice);

  // The helpers every fixed place reads through, in a zone west and east of UTC
  for (const tz of ["America/New_York", "Asia/Tokyo"]) {
    let z = null; try { z = zoneProbe(tz, Y); } catch (e) { z = { error: String(e.message).slice(0, 300) }; }
    ok(`C: at TZ=${tz}, a Jan 1 day stays Jan 1 through the civil helpers`, z && z.year === Y && z.decYear === P && z.month === `Jan ${Y}`
       && z.day === `Jan 1, ${Y}` && z.longMonth === `January ${Y}` && z.longDay === "January 1" && z.text === `${Y}-01-01`
       && z.pgDate === `${Y}-01-01` && z.stamp === `${Y}-01-01` && z.blank === null && z.bad === "", z);
  }
  const reads = localDayReads();
  ok("C: no source file reads a stored day through a Date in local time", reads.length === 0, reads.length);
  for (const h of reads) console.log("        " + h);
}

main().then(async () => { await closeDb(); summary(); }).catch(async e => { console.error(e); await closeDb(); process.exit(1); });
