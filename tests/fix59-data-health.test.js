// tests/fix59-data-health.test.js: FIX-59. DATA HEALTH THAT IS CURRENT, THAT
// NEVER CALLS SPOUSES DUPLICATES, AND THAT FIXES ONLY ON HER CLICK. Guards
// donor data (every fix to a record she already has is a click with an Undo
// that restores it exactly) and money (imported gifts marked deposited, and
// back).
//
//   §1 Grow (pure): second gifts first, then came-didn't-give, then the rest;
//      the tab says "N second gifts · M more".
//   §2 duplicates: spouses (one surname, two full first names, one address,
//      email or phone) and a shared phone with two names are not duplicates;
//      the spouses are under Possible families; real near-duplicates stay;
//      name-only near-duplicates show as low with the reason.
//   §3 couples written as one name: comma (a first name off the list too, a
//      record already in a household), "or" and "and"; Fix all and Undo.
//      FIX-179: both people keep every no (tests/lib/fix179Checks.js).
//   §4 names with markup or a note: listed, cleaned with the note moved to
//      Notes, and Undo restores name and Notes exactly.
//   §5 near-duplicates within an event: the question, Different (remembered,
//      Undo), Same (merged, Undo).
//   §6 Finance: imported gifts waiting for a deposit, marked deposited, Undo.
//   §7 Data health is current: the last check moves after an import and after
//      its undo, and says why.
//   §8 FIX-60: a line's example names are the org's own matching rows, or
//      none; no name is typed into the copy.
//   §10 DATA-1: Data health is a queue of suggestions, one row each, with
//      Accept (a merge with Undo), Edit, Dismiss (it sticks) and Accept all.
//   §11 FIX-291: each fix stays in Recent changes with its Undo, and the
//      pledge dates' Undo leaves one changed since (tests/lib/fix291Checks.js).
//   §9 SAFE-EDIT-1 item 4: a restore from Settings, Trash re-checks (it failed
//      the trigger constraint in the background, every time), and a guard: every
//      word a caller passes to recheckSoon or runDataHealth is one the
//      constraint allows and the page has words for. The guard is planted with
//      a bad word in-suite and must catch it. Red on main: no "restore" run.
//
// HOW IT GOES RED ON THE BASE (1c0bf5f): Grow sorts by dollars alone (§1);
// the spouses and the shared phone are pairs and nothing is a family, the
// name-only pairs are missing (§2); only the comma couple off a household is
// found (§3); §4, §5 and §6 have no endpoints (404); the sheet import never
// re-runs Data health, so the last check never moves (§7).
//
// Standard scratch stack (tests/README.md). Sends nothing. Fake people only.
"use strict";
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb } = require("./helpers");

const PASSWORD = "loadtest1234";
const ORG = "org_fix59_health";
const P = s => `${ORG}_${s}`;

async function freshOrg(id, name) {
  const all = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 5; pass++) {
    for (const t of all) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [id]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [id]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,$2,$3,1,'active','team')`, [id, name, id.replace(/_/g, "-")]);
  const email = `${id}@test.local`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Allie Test','admin')`, ["u_" + id, id, email, bcrypt.hashSync(PASSWORD, 4)]);
  return login(email, PASSWORD);
}
const one = async (sql, args) => (await q(sql, args))[0];
const person = (id, name, extra = {}) => q(
  `INSERT INTO donors (id,org_id,name,email,phone,address,city,state,zip,household_id,notes,created_by,created_by_name,created_at,updated_at)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'system:test/fix59','FIX-59 test',NOW()-INTERVAL '40 days',NOW()-INTERVAL '40 days')`,
  [P(id), ORG, name, extra.email || null, extra.phone || null, extra.address || null, extra.address ? "Portland" : null, extra.address ? "ME" : null,
   extra.address ? "04101" : null, extra.household || null, extra.notes || null]);
const pairOf = (list, a, b) => list.find(p => (p.a === P(a) && p.b === P(b)) || (p.a === P(b) && p.b === P(a)));
// a record as it stands, without the clock column every write moves
const snap = async ids => JSON.stringify((await q(`SELECT to_jsonb(d.*) - 'updated_at' AS j FROM donors d WHERE org_id=$1 AND id = ANY($2) ORDER BY id`, [ORG, ids])).map(r => r.j));

function growOrder() {
  const I = require("../server/insights/insights");
  const item = (key, cents) => ({ key, name: key, lead: key, ids: [key], cents, facts: [], how: {} });
  const cards = [
    { kind: "upgraded", title: "Moving up", words: { why: "" }, items: [item("up1", 900000), item("up2", 400000)] },
    { kind: "second_gift", title: "Second gift", words: { why: "" }, items: [item("sg1", 2500), item("sg2", 10000), item("sg3", 500)] },
  ];
  const deck = I.buildDeck(cards);
  const events = [{ id: "ev1", name: "Harvest Supper", date: "2026-10-10", cameNoGift: [{ id: "c1", name: "Cora Came" }, { id: "c2", name: "Cal Came" }] }];
  const out = I.withEventGuests(deck, events, { asOf: "2026-10-29" });
  const grow = out.tabs.find(t => t.key === "grow");
  const kinds = grow.moves.map(m => m.kind);
  ok("§1 Grow: second gifts first (by dollars), then came-didn't-give, then the others",
     JSON.stringify(kinds) === JSON.stringify(["second_gift", "second_gift", "second_gift", "came_no_gift", "came_no_gift", "upgraded", "upgraded"])
     && grow.moves[0].lead === "sg2" && grow.moves[5].lead === "up1", JSON.stringify(grow.moves.map(m => m.lead)));
  ok("§1 Grow's count says the split: 3 second gifts · 4 more", grow.count === 7 && grow.split && grow.split.words === "3 second gifts · 4 more", grow.split);
}

async function main() {
  growOrder();

  const tok = await freshOrg(ORG, "FIX-59 data health (test)");
  // ── the people ──────────────────────────────────────────────────────────
  // spouses: one surname, two full first names, sharing an address, an email, a phone
  await person("jay", "Jay Acostino", { address: "12 Larkspur Lane" });
  await person("jami", "Jami Acostino", { address: "12 Larkspur Lane" });
  await person("erin", "Erin Hallberg", { email: "hallbergs@example.org" });
  await person("dan", "Dan Hallberg", { email: "hallbergs@example.org" });
  await person("jim", "Jim Rothmeyer", { phone: "207-555-0181" });
  await person("jen", "Jen Rothmeyer", { phone: "207-555-0181" });
  // one phone, two people with nothing else alike
  await person("mari", "Marisol Quintero", { phone: "207-555-0133" });
  await person("oswald", "Oswald Brandtner", { phone: "207-555-0133" });
  // real near-duplicates with something shared
  await person("jeffrey", "Jeffrey Yeltman", { address: "9 Quarry Road" });
  await person("jeff", "Jeff Yeltman", { address: "9 Quarry Road" });
  await person("patrick", "Patrick Nickelby", { phone: "207-555-0190" });
  await person("pat", "Pat Nickelby", { phone: "207-555-0190" });
  // a first name cut short is one person, not a family
  await person("anna", "Anna Pellworth", { email: "apellworth@example.org" });
  await person("ann", "Ann Pellworth", { email: "apellworth@example.org" });
  // near-duplicates by name alone
  await person("allanby", "Mark Allanby");
  await person("alanby", "Mark Alanby");
  await person("ferrant", "Stan Ferrant");
  await person("ferrand", "Stan Ferrand");
  await person("steve", "Steve Littleford");
  await person("stephen", "Stephen Littleford");
  // couples written as one name; one already in a household with an address-mate
  await q(`INSERT INTO households (id,org_id,name,created_by,created_by_name) VALUES ($1,$2,'The Dormandy Household','system:test/fix59','FIX-59 test')`, [P("hh_dorm"), ORG]);
  await person("alec", "Alec, Brad Hubbardson");
  await person("leslie", "Leslie, Kelly Dormandy", { address: "4 Tern Way", household: P("hh_dorm") });
  await person("dormmate", "Kelly Dormandy", { address: "4 Tern Way", household: P("hh_dorm") });
  await person("josh", "Josh, Kesi Satori");
  await person("rowan", "Randy or Jessamy Barlowe");
  await person("chris", "Christopher and Cynthia Hornby");
  // names with markup or a note in them
  await person("bryant", "**Bryant Mayfield", { notes: "Board alum." });
  await person("scarla", "Scarla (send with Tess's) Nesbitt");
  // one event's list with two spellings of one person
  await person("fran", "Fran Ostrander");
  await person("frances", "Frances Ostrander");
  await person("guest", "Odile Pemberton");
  await q(`INSERT INTO events (id,org_id,name,event_type,date) VALUES ($1,$2,'Marigold Test Supper','dinner',CURRENT_DATE - 20)`, [P("ev"), ORG]);
  for (const g of ["fran", "frances", "guest"]) await q(`INSERT INTO event_attendees (id,event_id,org_id,donor_id,name,status) VALUES ($1,$2,$3,$4,$5,'attended')`,
    [P("ea_" + g), P("ev"), ORG, P(g), g]);

  // ── §2 duplicates and families ──────────────────────────────────────────
  const dups = ((await api("GET", "/data-health/duplicates", tok)).body || {}).pairs || [];
  const spouses = [["jay", "jami"], ["erin", "dan"], ["jim", "jen"]];
  ok("§2 spouses (one surname, two full first names) are never possible duplicates",
     spouses.every(([a, b]) => !pairOf(dups, a, b)), spouses.map(([a, b]) => pairOf(dups, a, b)).filter(Boolean));
  ok("§2 a shared phone with two different names is not a duplicate", !pairOf(dups, "mari", "oswald"), pairOf(dups, "mari", "oswald"));
  const jy = pairOf(dups, "jeffrey", "jeff"), pn = pairOf(dups, "patrick", "pat"), ap2 = pairOf(dups, "anna", "ann");
  ok("§2 real near-duplicates still show (Jeffrey/Jeff at one address, Patrick/Pat on one phone, Anna/Ann on one email)", !!jy && !!pn && !!ap2, [jy, pn, ap2]);
  const nameOnly = [["allanby", "alanby"], ["ferrant", "ferrand"], ["steve", "stephen"]].map(([a, b]) => pairOf(dups, a, b));
  ok("§2 near-duplicates by name alone show as low confidence, with the reason",
     nameOnly.every(p => p && p.confidence === "low" && p.reasons.some(r => /^name only: .+no address, phone or email in common$/.test(r))), nameOnly);
  const fam = ((await api("GET", "/data-health/families", tok)).body || {}).rows || [];
  ok("§2 the spouses are under Possible families, each with what they share",
     spouses.every(([a, b]) => { const f = pairOf(fam, a, b); return f && f.reasons.length; }) && !pairOf(fam, "mari", "oswald"), fam.map(f => [f.left && f.left.name, f.right && f.right.name, f.reasons]));
  const h0 = (await api("GET", "/data-health", tok)).body || {};
  ok("§2 the page's counts are the rows: families and duplicates", h0.counts && h0.counts.families === fam.length && h0.counts.duplicates === dups.length, h0.counts);

  // ── §8 FIX-60: a line's examples are this org's own rows, or none ───────
  // HOW IT GOES RED ON MAIN (2b4951a): GET /data-health has no `examples`, and
  // DataHealth.jsx types example names into the sentences ("Alex, Brad ...",
  // "Fran" and "Frances", "**Bryn ..."), so an org with no such row reads them.
  const own = new Set((await q(`SELECT name FROM donors WHERE org_id=$1`, [ORG])).map(r => r.name));
  const ex0 = h0.examples || {};
  ok("§8 the couples line quotes the org's own couples (the first two, as written)",
     JSON.stringify(ex0.couples) === JSON.stringify(["Alec, Brad Hubbardson", "Christopher and Cynthia Hornby"]) && ex0.couples.every(n => own.has(n)), ex0);
  ok("§8 the names-with-notes line quotes the org's own names, as written",
     JSON.stringify(ex0.namesWithNotes) === JSON.stringify(["**Bryant Mayfield", "Scarla (send with Tess's) Nesbitt"]) && ex0.namesWithNotes.every(n => own.has(n)), ex0);
  ok("§8 the event line quotes the event's own pair",
     JSON.stringify((ex0.eventPairs || {})[P("ev")]) === JSON.stringify(["Fran Ostrander", "Frances Ostrander"]), ex0);
  const ORG_E = ORG + "_plain";
  const tokE = await freshOrg(ORG_E, "FIX-60 data health, nothing to quote (test)");
  await q(`INSERT INTO donors (id,org_id,name,created_by,created_by_name) VALUES ($1,$2,'Odile Plainfield','system:test/fix60','FIX-60 test')`, [ORG_E + "_odile", ORG_E]);
  const hE = (await api("GET", "/data-health", tokE)).body || {};
  ok("§8 an org with no couple, no marked-up name and no event pair gets no examples",
     hE.examples && JSON.stringify(hE.examples) === JSON.stringify({ couples: [], namesWithNotes: [], eventPairs: {} }), hE.examples);
  // the page builds every sentence from those examples: no quoted name is typed into its copy
  const dhSrc = require("fs").readFileSync(require("path").join(__dirname, "../client/src/components/DataHealth.jsx"), "utf8");
  const typed = dhSrc.split("\n").filter(l => /sentence:/.test(l) && /\(\s*\\?"\**[A-Z][a-z]+/.test(l));
  ok("§8 Data health's sentences type no example name (they come from the org's rows)", typed.length === 0, typed.map(l => l.trim().slice(0, 140)));

  // FIX-92 item 6: "everyone has a way to reach them" stood under ten givers with no address. RED ON MAIN: the line is typed in, whatever is listed above it.
  const CW = await import("../client/src/components/dataHealth/cleanWords.js").then(m => m.cleanWords, () => null);
  ok("§8 a clean page never says everyone can be reached over people with no address", !!CW && CW({ gifts_no_address: 10 }).includes("10 givers have no mailing address") && !/everyone has a way/.test(CW({ gifts_no_address: 10 })) && /everyone has a way to reach them/.test(CW({})) && !/everyone has a way/.test(CW(null)), CW && CW({ gifts_no_address: 10 }));

  // ── §3 couples written as one name ──────────────────────────────────────
  const cp = ((await api("GET", "/data-health/couples", tok)).body || {}).rows || [];
  const cpNames = cp.map(r => r.name).sort();
  const wantCouples = ["Alec, Brad Hubbardson", "Christopher and Cynthia Hornby", "Josh, Kesi Satori", "Leslie, Kelly Dormandy", "Randy or Jessamy Barlowe"];
  ok("§3 every couple written as one name is found: comma, a first name off the list, one in a household, \"or\" and \"and\"",
     JSON.stringify(cpNames) === JSON.stringify(wantCouples), cpNames);
  ok("§3 the count on the page is the same rows", h0.counts && h0.counts.couples === wantCouples.length, h0.counts && h0.counts.couples);
  const coupleIds = ["alec", "leslie", "dormmate", "josh", "rowan", "chris"].map(P);
  const beforeCouples = await snap(coupleIds);
  const [{ n: peopleBefore }] = await q(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1`, [ORG]);
  const [{ n: hhBefore }] = await q(`SELECT COUNT(*)::int AS n FROM households WHERE org_id=$1`, [ORG]);
  const ap = await api("POST", "/data-health/couples/apply", tok, { donorIds: cp.map(r => r.donorId) });
  const after = Object.fromEntries((await q(`SELECT id, name, spouse_name, household_id FROM donors WHERE org_id=$1 AND id = ANY($2)`, [ORG, coupleIds])).map(r => [r.id, r]));
  const [{ n: peopleMid }] = await q(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1`, [ORG]);
  ok("§3 Fix all: each record is the first person; the one in a household keeps it and is not given a second Kelly",
     ap.status === 201 && ap.body.applied === 5 && after[P("rowan")].name === "Randy Barlowe" && after[P("rowan")].spouse_name === "Jessamy Barlowe"
     && after[P("josh")].name === "Josh Satori" && after[P("chris")].name === "Christopher Hornby"
     && after[P("leslie")].name === "Leslie Dormandy" && after[P("leslie")].household_id === P("hh_dorm") && peopleMid === peopleBefore + 4,
     [ap.status, ap.body, after, peopleMid - peopleBefore]);
  const un = await api("POST", "/data-health/couples/undo", tok, { batchId: ap.body.batchId });
  const [{ n: peopleAfter }] = await q(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1`, [ORG]);
  const [{ n: hhAfter }] = await q(`SELECT COUNT(*)::int AS n FROM households WHERE org_id=$1`, [ORG]);
  ok("§3 Undo restores every record exactly, removes the people and households the fix made, and keeps the household that was there",
     un.status === 200 && (await snap(coupleIds)) === beforeCouples && peopleAfter === peopleBefore && hhAfter === hhBefore, [un.status, peopleAfter - peopleBefore, hhAfter - hhBefore]);

  // FIX-179: both people keep every no (an organization of its own)
  {
    const F179 = require("./lib/fix179Checks"), ORG_2 = "org_fix179_split";
    const k179 = F179.kit({ ORG: ORG_2, tok: await freshOrg(ORG_2, "FIX-179 splitting a couple (test)") });
    await F179.marks(k179);
    await F179.already(k179);
    await F179.undos(k179);
  }

  // ── §4 names with markup or a note ──────────────────────────────────────
  const nm = await api("GET", "/data-health/names", tok);
  const nmRows = (nm.body && nm.body.rows) || [];
  const br = nmRows.find(r => r.donorId === P("bryant")), sc = nmRows.find(r => r.donorId === P("scarla"));
  ok("§4 names with markup or a note in brackets are listed, cleaned as the import cleans them",
     nm.status === 200 && nmRows.length === 2 && br && br.after === "Bryant Mayfield" && sc && sc.after === "Scarla Nesbitt" && sc.notes[0] === "send with Tess's",
     [nm.status, nmRows]);
  const nameIds = [P("bryant"), P("scarla")];
  const beforeNames = await snap(nameIds);
  const na = await api("POST", "/data-health/names/apply", tok, { donorIds: nameIds });
  const nAfter = Object.fromEntries((await q(`SELECT id, name, notes FROM donors WHERE org_id=$1 AND id = ANY($2)`, [ORG, nameIds])).map(r => [r.id, r]));
  ok("§4 on her click the name is cleaned and the note moves to Notes, after what was there",
     na.status === 201 && nAfter[P("bryant")].name === "Bryant Mayfield" && nAfter[P("bryant")].notes === "Board alum."
     && nAfter[P("scarla")].name === "Scarla Nesbitt" && /send with Tess's/.test(nAfter[P("scarla")].notes || ""), [na.status, nAfter]);
  const nu = await api("POST", "/data-health/names/undo", tok, { batchId: na.body && na.body.batchId });
  ok("§4 Undo puts each name and its Notes back exactly", nu.status === 200 && (await snap(nameIds)) === beforeNames, nu.status);

  // ── §5 near-duplicates within an event ──────────────────────────────────
  const h1 = (await api("GET", "/data-health", tok)).body || {};
  const evLine = ((h1.counts && h1.counts.eventDuplicatesByEvent) || []).find(e => e.eventId === P("ev"));
  ok("§5 the page has one line for the event: 1 possible duplicate within Marigold Test Supper", evLine && evLine.count === 1 && evLine.eventName === "Marigold Test Supper", h1.counts && h1.counts.eventDuplicatesByEvent);
  const ep = ((await api("GET", `/data-health/event-pairs?eventId=${P("ev")}`, tok)).body || {}).rows || [];
  ok("§5 the question is the import's: \"Is Fran Ostrander the same as Frances Ostrander?\"", ep.length === 1 && ep[0].question === "Is Fran Ostrander the same as Frances Ostrander?" && ep[0].why === "nickname", ep);
  const d1 = await api("POST", "/data-health/event-pairs/answer", tok, { a: P("fran"), b: P("frances"), answer: "different" });
  const epAfterDiff = ((await api("GET", `/data-health/event-pairs?eventId=${P("ev")}`, tok)).body || {}).rows || [];
  const dupsAfterDiff = ((await api("GET", "/data-health/duplicates", tok)).body || {}).pairs || [];
  ok("§5 Different is remembered: neither the event nor the duplicates line asks again",
     d1.status === 201 && epAfterDiff.length === 0 && !pairOf(dupsAfterDiff, "fran", "frances"), [d1.status, epAfterDiff.length]);
  const ud = await api("POST", "/data-health/pairs/undismiss", tok, { a: P("fran"), b: P("frances") });
  const epBack = ((await api("GET", `/data-health/event-pairs?eventId=${P("ev")}`, tok)).body || {}).rows || [];
  ok("§5 Undo of Different asks the question again", ud.status === 200 && epBack.length === 1, [ud.status, epBack.length]);
  const pairIds = [P("fran"), P("frances")];
  const beforeMerge = await snap(pairIds);
  const sm = await api("POST", "/data-health/event-pairs/answer", tok, { a: P("fran"), b: P("frances"), answer: "same" });
  const [{ n: liveAfterSame }] = await q(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1 AND id = ANY($2) AND deleted_at IS NULL`, [ORG, pairIds]);
  const [{ n: attAfterSame }] = await q(`SELECT COUNT(*)::int AS n FROM event_attendees WHERE org_id=$1 AND event_id=$2 AND donor_id = ANY($3)`, [ORG, P("ev"), pairIds]);
  ok("§5 Same person merges the two through the one merge (one record left, on the list once)", sm.status === 201 && sm.body.mergeId && liveAfterSame === 1 && attAfterSame === 1, [sm.status, sm.body, liveAfterSame, attAfterSame]);
  const mu = await api("POST", `/data-health/merges/${sm.body.mergeId}/undo`, tok, {});
  const [{ n: attBack }] = await q(`SELECT COUNT(*)::int AS n FROM event_attendees WHERE org_id=$1 AND event_id=$2 AND donor_id = ANY($3)`, [ORG, P("ev"), pairIds]);
  ok("§5 Undo of Same brings both people back exactly, each on the list", mu.status === 200 && (await snap(pairIds)) === beforeMerge && attBack === 2, [mu.status, attBack]);

  // ── §6 Finance: imported gifts waiting for a deposit ────────────────────
  await q(`INSERT INTO imports (id,org_id,name,shape,actor_user_id) VALUES ($1,$2,'Spring checks.xlsx','sheet',$3)`, [P("imp1"), ORG, "u_" + ORG]);
  await q(`INSERT INTO imports (id,org_id,name,shape,actor_user_id) VALUES ($1,$2,'Deposit slip','deposit',$3)`, [P("dep1"), ORG, "u_" + ORG]);
  const gift = (id, donor, amount, daysAgo, importId, method = "check") => q(
    `INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,import_id,created_by,created_by_name)
     VALUES ($1,$2,$3,$4,to_char(CURRENT_DATE - $5::int,'YYYY-MM-DD'),'cash',$6,$7,'system:test/fix59','FIX-59 test')`,
    [P(id), ORG, P(donor), amount, daysAgo, method, importId]);
  await gift("g1", "guest", 125.5, 10, P("imp1"));
  await gift("g2", "guest", 40, 20, P("imp1"));
  await gift("g3", "jay", 300, 30, P("imp1"), "cash");
  await gift("g4", "jay", 75, 5, null);              // typed in, not imported: stays waiting
  await gift("g5", "dan", 60, 5, P("dep1"));         // on a deposit already
  const giftIds = ["g1", "g2", "g3", "g4", "g5"].map(P);
  const giftSnap = async () => JSON.stringify(await q(`SELECT id, deposited_on, deposit_ref FROM gifts WHERE org_id=$1 AND id = ANY($2) ORDER BY id`, [ORG, giftIds]));
  const fin0 = (await api("GET", "/finance/overview", tok)).body || {};
  const item0 = (fin0.needsYou || []).find(n => n.key === "importedUndeposited");
  const unm0 = (fin0.needsYou || []).find(n => n.key === "unmatched");
  ok("§6 Finance: \"3 imported gifts are waiting for a deposit\", with the run and its action",
     item0 && item0.count === 3 && /^3 imported gifts are waiting for a deposit/.test(item0.sentence) && item0.actionLabel === "They were already deposited"
     && item0.runs.length === 1 && item0.runs[0].importId === P("imp1") && unm0 && unm0.count === 4, [item0, unm0 && unm0.count]);
  const rows0 = (await api("GET", "/finance/overview/rows?rows=importedUndeposited", tok)).body || {};
  ok("§6 the item opens its rows and they foot", rows0.count === 3 && rows0.totalCents === 46550, [rows0.count, rows0.totalCents]);
  const gBefore = await giftSnap();
  const mk = await api("POST", "/finance/imported-deposited", tok, { importId: P("imp1") });
  const fin1 = (await api("GET", "/finance/overview", tok)).body || {};
  const [g1] = await q(`SELECT deposited_on, deposit_ref, date FROM gifts WHERE id=$1`, [P("g1")]);
  ok("§6 They were already deposited: the run's gifts leave Not yet on a deposit, dated the day given; the typed-in gift stays",
     mk.status === 201 && mk.body.marked === 3 && !(fin1.needsYou || []).some(n => n.key === "importedUndeposited")
     && ((fin1.needsYou || []).find(n => n.key === "unmatched") || {}).count === 1 && g1.deposited_on === g1.date && g1.deposit_ref === null,
     [mk.status, mk.body, (fin1.needsYou || []).map(n => [n.key, n.count]), g1]);
  const mu2 = await api("POST", "/finance/imported-deposited/undo", tok, { batchId: mk.body && mk.body.batchId });
  const fin2 = (await api("GET", "/finance/overview", tok)).body || {};
  ok("§6 Undo puts every gift's deposit columns back exactly, and the item returns",
     mu2.status === 200 && (await giftSnap()) === gBefore && ((fin2.needsYou || []).find(n => n.key === "importedUndeposited") || {}).count === 3, [mu2.status]);

  // ── §7 Data health is current ───────────────────────────────────────────
  const lastRun = async () => ((await api("GET", "/data-health", tok)).body || {}).lastRun || null;
  const waitRun = async (trigger, after) => {
    for (let i = 0; i < 60; i++) {
      const r = await lastRun();
      if (r && r.trigger === trigger && (!after || new Date(r.created_at) > new Date(after))) return r;
      await new Promise(res => setTimeout(res, 250));
    }
    return await lastRun();
  };
  const run0 = await lastRun();
  const R = await import("../shared/sheetRead.js");
  const sheets = [{ name: "Sheet1", grid: R.gridFromText("Name,Email\nPenelope Garrowby,pgarrowby@example.org\nTobias Wendleton,twendleton@example.org\n") }];
  const start = await api("POST", "/sheet-import/commit", tok, { fileName: "fix59-contacts.csv", sheets, background: true });
  let job = null;
  for (let i = 0; i < 400 && start.status === 202; i++) {
    const j = await api("GET", `/sheet-import/jobs/${encodeURIComponent(start.body.importId)}`, tok);
    if (j.status === 200 && j.body.status !== "running") { job = j.body; break; }
    await new Promise(res => setTimeout(res, 150));
  }
  // TRUST-1: the import's OWN run, found by its import id. The newest run is
  // not it when §5's merge-undo re-check (debounced) lands after it on a busy
  // server: CI read "merge_undo" twice, in a shard plan that ran fix59 late.
  const importRun = async importId => {
    for (let i = 0; i < 60 && importId; i++) {
      const [r] = await q(`SELECT trigger, import_id, created_at FROM data_health_runs WHERE org_id=$1 AND import_id=$2 ORDER BY created_at DESC LIMIT 1`, [ORG, importId]);
      if (r) return r;
      await new Promise(res => setTimeout(res, 250));
    }
    return null;
  };
  const run1 = await importRun(start.body && start.body.importId);
  ok("§7 after an import, Data health checks again and says so",
     job && job.status === "done" && run1 && run1.trigger === "import" && (!run0 || new Date(run1.created_at) > new Date(run0.created_at)), [start.status, job && job.status, run0, run1]);
  const undo = await api("POST", `/imports/${encodeURIComponent(start.body.importId)}/reverse`, tok, {});
  const run2 = await waitRun("undo", run1 && run1.created_at);
  ok("§7 after the import is undone, it checks again", undo.status === 200 && run2 && run2.trigger === "undo" && new Date(run2.created_at) > new Date(run1.created_at), [undo.status, run2]);

  // ── §9 SAFE-EDIT-1 · a restore re-checks, and every trigger is allowed ─────
  {
    const fs = require("fs"), path = require("path");
    const ROOT = path.join(__dirname, "..");
    const { TRIGGERS } = require("../server/dataHealth/triggers");
    // every literal trigger a caller names: recheckSoon(x, "w") and runDataHealth(x, { trigger: "w" })
    const callsIn = src => [...src.matchAll(/recheckSoon\(\s*[^,()]+,\s*["'`]([a-z_]+)["'`]/g), ...src.matchAll(/runDataHealth\(\s*[^,()]+,\s*\{\s*trigger:\s*["'`]([a-z_]+)["'`]/g)].map(m => m[1]);
    const unknown = src => callsIn(src).filter(w => !TRIGGERS.includes(w));
    const files = [];
    const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (["node_modules", "client", "tests", ".git", ".generated", "docs"].includes(e.name)) continue;
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f); else if (f.endsWith(".js")) files.push(f);
    } };
    walk(ROOT);
    const found = files.flatMap(f => callsIn(fs.readFileSync(f, "utf8")).map(w => [path.relative(ROOT, f), w]));
    const bad = found.filter(([, w]) => !TRIGGERS.includes(w));
    ok("§9 the guard can fail: a planted recheckSoon(orgId, \"restored\") is caught", unknown(`x; recheckSoon(orgId, "restored"); runDataHealth(o, { trigger: "nightly" })`).join() === "restored");
    ok("§9 every trigger a caller passes is in server/dataHealth/triggers.js (restore among them)",
      found.length >= 8 && !bad.length && found.some(([, w]) => w === "restore"), { bad, n: found.length });
    const [con] = await q(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname='data_health_runs_trigger_check'`);
    ok("§9 the table's constraint allows every one of them", con && TRIGGERS.every(w => con.def.includes(`'${w}'`)), con);
    const page = fs.readFileSync(path.join(ROOT, "client/src/components/DataHealth.jsx"), "utf8");
    const words = (page.match(/const RUN_WORDS = \{([\s\S]*?)\};/) || [])[1] || "";
    ok("§9 Data health has words for every trigger (\"Checked …, after …\")", TRIGGERS.every(w => new RegExp(`\\b${w}:`).test(words)), TRIGGERS.filter(w => !new RegExp(`\\b${w}:`).test(words)));

    await person("restore1", "Marisol Penhallow");
    await api("POST", "/donors/bulk-delete", tok, { ids: [P("restore1")] });
    const before = await lastRun();
    await new Promise(res => setTimeout(res, 50));
    const rs = await api("POST", "/trash/people/restore", tok, { ids: [P("restore1")] });
    const run9 = await waitRun("restore", before && before.created_at);
    ok("§9 a restore from Settings, Trash writes a Data health run that says why", rs.status === 200 && rs.body.restored === 1 && run9 && run9.trigger === "restore"
      && (!before || new Date(run9.created_at) > new Date(before.created_at)), [rs.status, rs.body && rs.body.restored, before, run9]);
  }

  // ── §10 DATA-1 · Data health is a queue of suggestions ───────────────────
  // One row per suggestion, each kind planted once: a likely duplicate, a name
  // in capitals, an email that bounced, an address missing its ZIP, a giver
  // with no address. The count at the top is the count of rows; Accept on a
  // duplicate merges with an Undo that restores both records; a dismissed
  // suggestion never comes back; Accept all of a kind takes every row of it.
  // RED ON MAIN (a64fb99): GET /data-health/suggestions is a 404.
  {
    const ORG_D = "org_data1_health";
    const D = s => `${ORG_D}_${s}`;
    const tokD = await freshOrg(ORG_D, "DATA-1 suggestions (test)");
    const snapD = async ids => JSON.stringify((await q(`SELECT to_jsonb(d.*) - 'updated_at' AS j FROM donors d WHERE org_id=$1 AND id = ANY($2) ORDER BY id`, [ORG_D, ids])).map(r => r.j));
    const add = (id, name, x = {}) => q(
      `INSERT INTO donors (id,org_id,name,email,email2,phone,address,city,state,zip,household_id,email_unreachable,email_unreachable_reason,created_by,created_by_name,created_at,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'system:test/data1','DATA-1 test',$14::timestamptz,$14::timestamptz)`,
      [D(id), ORG_D, name, x.email || null, x.email2 || null, x.phone || null, x.address || null, x.city || null, x.state || null, x.zip || null,
       x.household || null, !!x.bounced, x.bounced ? "bounced" : null, x.at || "2026-09-01T15:00:00Z"]);
    const giftD = (id, donor, amount, date) => q(
      `INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,created_by,created_by_name)
       VALUES ($1,$2,$3,$4,$5,'cash','check','system:test/data1','DATA-1 test')`, [D(id), ORG_D, D(donor), amount, date]);
    await q(`INSERT INTO households (id,org_id,name,created_by,created_by_name) VALUES ($1,$2,'The Tarrant household','system:test/data1','DATA-1 test')`, [D("hh1"), ORG_D]);
    await add("ruth1", "Ruthanne Vellacott", { email: "ruthanne.v@example.org", address: "40 Ferrule St", city: "Bangor", state: "ME", zip: "04401", at: "2026-01-05T15:00:00Z" });
    await add("ruth2", "Ruthanne Vellacott", { email: "ruthanne.v@example.org", at: "2026-06-05T15:00:00Z" });
    await giftD("rg1", "ruth1", 250, "2026-03-02");
    // the stored totals as the after-change step writes them, so a merge's recompute moves nothing
    await q(`UPDATE donors SET total_giving=250, gift_count=1, last_gift_date='2026-03-02', last_gift_amount=250, first_gift_date='2026-03-02' WHERE id=$1`, [D("ruth1")]);
    await add("caps", "ODALYS MCBRIDE-O'NEILL", { address: "7 Tamarack Way", city: "Orono", state: "ME", zip: "04473" });
    await add("low", "teodor brannigan", { address: "2 Spoke Ln", city: "Camden", state: "ME", zip: "04843" });
    await add("bounce", "Pelham Strake", { email: "pelham@bounce.example.org", email2: "p.strake@example.org", bounced: true, address: "3 Kettle Rd", city: "Bath", state: "ME", zip: "04530" });
    await add("nozip", "Imogen Tarrant", { address: "18 Weir Road", city: "Belfast", state: "ME", household: D("hh1") });
    await add("noaddr", "Linus Tarrant", { household: D("hh1") });
    await add("nozip2", "Corwin Ashgrove", { address: "18 Weir Road", city: "Belfast", state: "ME", zip: "04915" });
    await giftD("lg1", "noaddr", 80, "2026-04-11");
    const sug = async (qs = "") => (await api("GET", `/data-health/suggestions${qs}`, tokD)).body || {};
    const s0 = await sug();
    const rows0 = s0.rows || [];
    const kinds = rows0.map(r => r.kind);
    ok("§10 one row per suggestion: each planted kind is in the queue", ["duplicate", "name_case", "email_bounced", "address_no_zip", "gifts_no_address"].every(k => kinds.includes(k)), kinds);
    ok("§10 the count at the top is the count of rows", s0.total === rows0.length && s0.total === Object.values(s0.byKind || {}).reduce((a, b) => a + b, 0)
      && String(s0.sentence).startsWith(`${s0.total} suggestions`), { total: s0.total, rows: rows0.length, sentence: s0.sentence });
    const caps = rows0.find(r => r.kind === "name_case") || {};
    ok("§10 a name in capitals proposes the name a person would write", caps.proposal && caps.proposal.name === "Odalys McBride-O'Neill", caps);
    const zip = rows0.find(r => r.kind === "address_no_zip" && r.donorId === D("nozip")) || {};
    ok("§10 a missing ZIP is borrowed from another person at the same street", zip.proposal && zip.proposal.zip === "04915" && zip.canAccept, zip);
    const home = rows0.find(r => r.kind === "gifts_no_address") || {};
    ok("§10 a giver with no address is offered the household's address", home.donorId === D("noaddr") && home.proposal && home.proposal.address === "18 Weir Road", home);
    const bnc = rows0.find(r => r.kind === "email_bounced") || {};
    ok("§10 a bounced email proposes the other email", bnc.proposal && bnc.proposal.email === "p.strake@example.org", bnc);

    // Accept on a duplicate merges, and the merge's Undo restores both
    const dup = rows0.find(r => r.kind === "duplicate") || {};
    const beforeDup = await snapD([D("ruth1"), D("ruth2")]);
    const acc = await api("POST", "/data-health/suggestions/accept", tokD, { items: [{ kind: "duplicate", key: dup.key }] });
    const mergedAway = await one(`SELECT deleted_at FROM donors WHERE id=$1`, [D("ruth2")]);
    const accepted = (acc.body && acc.body.accepted) || [];
    ok("§10 Accept on a duplicate merges the pair (the one with the gift is kept)", acc.status === 201 && accepted.length === 1 && dup.keptId === D("ruth1")
      && !!(mergedAway && mergedAway.deleted_at), [acc.status, acc.body, mergedAway]);
    const und = accepted[0] ? await api("POST", `/data-health/merges/${encodeURIComponent(accepted[0].mergeId)}/undo`, tokD, {}) : { status: 0 };
    const afterDup = await snapD([D("ruth1"), D("ruth2")]);
    const moved = (() => { const b = JSON.parse(beforeDup), a = JSON.parse(afterDup); return b.flatMap((r, i) => Object.keys(r).filter(k => JSON.stringify(r[k]) !== JSON.stringify((a[i] || {})[k])).map(k => `${r.id}.${k}: ${JSON.stringify(r[k])} → ${JSON.stringify((a[i] || {})[k])}`)); })();
    ok("§10 the merge's Undo puts both records back exactly", und.status === 200 && !moved.length, [und.status, moved]);

    // Dismiss sticks: never back for the same reason, on the queue or the duplicates line
    const s1 = await sug();
    const dup1 = (s1.rows || []).find(r => r.kind === "duplicate") || {};
    // FIX-84 item 6: an undone merge is not a dismissal; the very suggestion is on the queue again (and on the duplicates line)
    ok("§10 FIX-84: after the merge's Undo the same suggestion is back, on the queue and the duplicates line", dup1.key === dup.key
      && ((await api("GET", "/data-health/duplicates", tokD)).body || {}).total >= 1, [dup.key, dup1.key]);
    const dis = await api("POST", "/data-health/suggestions/dismiss", tokD, { items: [{ kind: "duplicate", key: dup1.key }, { kind: "name_case", key: caps.key }] });
    await api("POST", "/data-health/run", tokD, {});
    const s2 = await sug();
    const dupLine = (await api("GET", "/data-health/duplicates", tokD)).body || {};
    ok("§10 a dismissed suggestion never comes back for the same reason (queue, duplicates line, after a re-check)", dis.status === 201 && dis.body.dismissed === 2
      && !(s2.rows || []).some(r => r.key === dup1.key || r.key === caps.key) && dupLine.total === 0 && s2.total === s1.total - 2, [dis.body, s2.total, s1.total, dupLine.total]);

    // Accept all of a kind, and an edit
    const all = await api("POST", "/data-health/suggestions/accept", tokD, { kind: "address_no_zip", all: true });
    const zipNow = await one(`SELECT zip FROM donors WHERE id=$1`, [D("nozip")]);
    ok("§10 Accept all of a kind writes every row of it to the person record", all.status === 201 && all.body.accepted.length === (s2.byKind || {}).address_no_zip && zipNow.zip === "04915", [all.body, zipNow]);
    const ed = await api("POST", "/data-health/suggestions/accept", tokD, { items: [{ kind: "email_bounced", key: bnc.key, edit: "pelham.s@example.org" }] });
    const em = await one(`SELECT email, email2, notes, email_unreachable FROM donors WHERE id=$1`, [D("bounce")]);
    ok("§10 Edit writes what she typed; the bounced address moves to Notes", ed.status === 201 && em.email === "pelham.s@example.org" && /pelham@bounce\.example\.org/.test(em.notes || "") && em.email_unreachable === false, em);
    // the staging re-check (DATA-1): Undo of a name is a line in that name's History, beside the Accept
    const low = ((await sug("?kind=name_case")).rows || []).find(r => r.donorId === D("low")) || {};
    const nacc = await api("POST", "/data-health/suggestions/accept", tokD, { items: [{ kind: "name_case", key: low.key }] });
    const nund = await api("POST", "/data-health/suggestions/undo", tokD, { batchId: nacc.body && nacc.body.nameBatchId });
    const fhist = (await api("GET", `/donors/${encodeURIComponent(low.donorId)}/field-history?field=name`, tokD)).body || {};
    const fromDH = (fhist.rows || []).filter(r => r.fromKind === "data_health");
    ok("§10 a name's History lists the Accept and its Undo, each from Data health", nacc.status === 201 && nund.status === 200 && fromDH.length === 2, [nacc.status, nund.status, (fhist.rows || []).map(r => r.from)]);
    const s3 = await sug();
    ok("§10 an accepted suggestion leaves the queue, and the count follows", s3.total === (s3.rows || []).length && s3.total === s2.total - ((all.body && all.body.accepted) || []).length - 1, [s3.total, s2.total]);

    // FIX-271 item 3: a box, unit or road number is never offered as a ZIP. Red on main: "Add the ZIP 11842, typed into the
    // address" for PO Box 11842, and Accept all saved it with no Undo. The ones below with a ZIP were right and stay right.
    const LEX = { city: "Lexington", state: "KY" }, TYPE = "Type the ZIP: Steward has no ZIP for this street on file.";
    const places = [
      ...["PO Box 11842", "P.O. Box 11842", "Box 11842", "12 Oak St, PMB 20114", "12 Oak St, Unit 10450", "12 Oak St, Suite 10450", "12 Oak St, #10450", "12 Oak St Apt. 10450", "County Road 10250",
        "9 Rural Route 10250", "State Hwy 10250", "PO Box 11842-1842", "PO Box No. 11842", "PO Box # 11842", "POB 11842", "PO Drawer 11842", "12 Oak St, Unit-10450", "11842",
        "POBOX 11842", "PO 11842", "P.O. 11842", "P.O.B. 11842", "P O B 11842", "PO Bx 11842", "Mailbox 11842", "Locked Bag 11842", "Casilla 11842", "12 Oak St PO Bx 11842", "12 Oak St Office 10450", "12 Oak St Bay 10450", "12 Oak St, Bay 10450", "12 Oak St Slip 10450",
        "12 Oak St Studio 10450", "12 Oak St Hangar 10450", "US 10250", "9 U.S. 10250", "Interstate 10250", "I-10250", "Loop 10250", "9 Loop 10250", "Highway US 10250", "9 Ranch-to-Market Road 10250"].map(address => [{ address, ...LEX }, null]),
      [{ address: "PSC 473 Box 11842", city: "FPO", state: "AP" }, null],
      [{ address: "12 Oak St", address2: "PO Box 11842", ...LEX }, null], [{ address: "14 Oak St", address2: "Unit 10450", ...LEX }, null], [{ address: "PO Box", address2: "11842", ...LEX }, null],
      [{ address: "12 Oak St, Lexington, KY 40509", ...LEX }, "40509"], [{ address: "16 Oak St 40509", ...LEX }, "40509"], [{ address: "18 Oak St", address2: "40509", ...LEX }, "40509"],
      [{ address: "20 Oak St", city: "Lexington KY 40509" }, "40509"], [{ address: "22 Oak St", city: "Lexington 40509-1234", state: "KY" }, "40509-1234"], [{ address: "PO Box 77 40509", ...LEX }, "40509"],
      [{ address: "PO Box 11842, Lexington, KY 40512", ...LEX }, "40512"], [{ address: "12 Oak St, Lexington, Kentucky 40509", ...LEX }, "40509"],
      [{ address: "9 Palm Way, Miami, FL 33101", city: "Miami", state: "FL" }, "33101"], [{ address: "44 Weir Road 04915", city: "Belfast", state: "ME" }, "04915"], [{ address: "5 Elm St, Lexington, KY-40509", ...LEX }, "40509"],
      [{ address: "3 Main St", address2: "KY 40509", ...LEX }, "40509"], [{ address: "7 Oak Loop 40509", ...LEX }, "40509"], [{ address: "8 Dock St Green Bay 54301", city: "Green Bay", state: "WI" }, "54301"], [{ address: "General Delivery 40509", ...LEX }, "40509"],
      [{ address: "One Broadway, 40509", ...LEX }, "40509"], [{ address: "Courthouse Square Lexington KY 40509", ...LEX }, "40509"], [{ address: "11 Weir Road", city: "Lexington KY 40509" }, "40509"],
    ];
    for (const [i, [p]] of places.entries()) { await add("zip" + i, `Willa Place${i}`, p); if (p.address2) await q("UPDATE donors SET address2=$2 WHERE id=$1", [D("zip" + i), p.address2]); }
    const zips = (await sug("?kind=address_no_zip")).rows || [];
    const wrongZip = places.map(([p, want], i) => { const r = zips.find(x => x.donorId === D("zip" + i)) || {}; return { typed: [p.address, p.address2, p.city].filter(Boolean).join(" / "), want, got: r.proposal ? r.proposal.zip : null, fix: r.fix, seen: !!r.key }; })
      .filter(r => !r.seen || (r.want ? r.got !== r.want : r.got || r.fix !== TYPE));
    ok("§10 FIX-271: a box, unit or road number is not offered as a ZIP, and a real one still is", !wrongZip.length, wrongZip);
    const allZip = await api("POST", "/data-health/suggestions/accept", tokD, { kind: "address_no_zip", all: true });
    const saved = await q("SELECT id, zip FROM donors WHERE org_id=$1 AND id = ANY($2)", [ORG_D, places.map((_, i) => D("zip" + i))]);
    const off = places.map(([, want], i) => [i, want, (saved.find(r => r.id === D("zip" + i)) || {}).zip || null]).filter(([, a, b]) => a !== b);
    ok("§10 FIX-271: Accept all saves the real ones and leaves every PO box alone", allZip.status === 201 && allZip.body.accepted.length === places.filter(p => p[1]).length && !off.length, [allZip.body.sentence, off]);

    const t0 = performance.now(), { zipIn } = require("../server/dataHealth/suggestions"), pad = " ".repeat(100000);
    const slow = [`12 Oak St box${pad}11842`, `box${pad}x 40509`, `box${".".repeat(100000)}11842`].map(a => zipIn(a, ""));
    ok("§10 FIX-271: a very long address is read in a moment, and its box number still isn't a ZIP", performance.now() - t0 < 1000 && slow[0] === null && slow[2] === null, [performance.now() - t0, slow]);

    // …and initials, degrees and curly apostrophes keep their capitals. Red on main: "J.r. Smith", "John Doe M.d.".
    const names = { "J.R. SMITH": "J.R. Smith", "j.r. smith": "J.R. Smith", "T.J. MCBRIDE": "T.J. McBride", "JOHN DOE M.D.": "John Doe M.D.", "MARY SMITH, PH.D.": "Mary Smith, Ph.D.", "MARY SMITH PHD": "Mary Smith PhD",
      "MARY SMITH, PHD": "Mary Smith, PhD", "BOB/SUE LEE": "Bob/Sue Lee", "ST.JOHN SMYTHE": "St.John Smythe", "D’ANGELO RUIZ": "D’Angelo Ruiz", "(BOB) LEE": "(Bob) Lee", "MARY-ANN O'NEILL": "Mary-Ann O'Neill", "ANN MCBRIDE": "Ann McBride", "JOSÉ NUÑEZ": "José Nuñez", "J. R. SMITH": "J. R. Smith",
      "TOM D'ANGELO-REY JR.": "Tom D'Angelo-Rey Jr.", "ROSE'S HOUSE": "Rose's House", "ALAN PIKE III": "Alan Pike III" };
    for (const [i, n] of Object.keys(names).entries()) await add("nm" + i, n, { address: `${i + 1} Larch Ln`, city: "Camden", state: "ME", zip: "04843" });
    const nrows = (await sug("?kind=name_case")).rows || [];
    const wrongName = Object.entries(names).map(([n, want], i) => [n, want, ((nrows.find(r => r.donorId === D("nm" + i)) || {}).proposal || {}).name]).filter(([, a, b]) => a !== b);
    ok("§10 FIX-271: initials, degrees, brackets and curly apostrophes keep their capitals, and the names that were right stay right", !wrongName.length, wrongName);
  }

  // FIX-291: the fixes in Recent changes (an organization of its own, two people on its staff, and another organization)
  {
    const ORG_3 = "org_fix291_recent", tok3 = await freshOrg(ORG_3, "FIX-291 fixes in Recent changes (test)"), mailB = `b_${ORG_3}@test.local`;
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Ben Test','admin')`, ["u_b_" + ORG_3, ORG_3, mailB, bcrypt.hashSync(PASSWORD, 4)]);
    await require("./lib/fix291Checks").run({ ORG: ORG_3, tok: tok3, tokB: await login(mailB, PASSWORD), tokX: tok });
  }

  await closeDb();
  summary();
}
main().catch(async e => { console.error(e); try { await closeDb(); } catch {} process.exit(1); });
