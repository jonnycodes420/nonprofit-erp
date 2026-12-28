// battery: solo — it measures time: the search's p95 with 1,200 people.
// SEARCH-2 · ⌘K FINDS EVERYTHING, AND NOTHING IT SHOULDN'T.
//
// The one test this build earns, because search is a way to READ donor data:
// what it hands back is exactly what a person may see, from their own org,
// never a deleted record, and never a gift to a volunteer coordinator.
//
// One record of each new kind is found by the words a person would type:
//   a gift by "$4,321.17", by its cheque number and by its day; a monthly plan
//   and a pledge by their amounts; a journey, a meeting, an email (by subject
//   and by sender), a note and an import by their words; "Saltmarsh gift" for
//   one person's gifts. Then: a deleted gift, and a deleted person's gift and
//   note, are not found; another org's gift of the same amount is not found;
//   a group with more than five says so, and "see all" returns them all; and a
//   coordinator is refused.
//
// WHAT WOULD MAKE THIS FAIL (planted and watched go red before it was trusted):
//   · drop `d.deleted_at IS NULL` from the gifts read in routes/search.js
//     → "a deleted person's gift is not found" goes red;
//   · drop `g.org_id = ?` from the gifts read → "another org's gift" goes red;
//   · drop the coordinator line in routes/search.js AND /search's absence from
//     auth.js's allowlist → "a coordinator cannot find a gift" goes red.
//
//   BASE=http://localhost:5601 node tests/search2-everything.test.js
const bcrypt = require("bcryptjs");
const { ok, summary, q, closeDb, login, api } = require("./helpers");

const ORG = "org_search2", OTHER = "org_search2b";
const ADMIN = "director@search2.local", COORD = "coord@search2.local", OTHER_ADMIN = "director@search2b.local";
const SALT = "d_s2_saltmarsh", GONE = "d_s2_gone", ELSE = "d_s2b_else";

async function clear(org) {
  const tables = (await q(`SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.table_name);
  for (let pass = 0; pass < 6; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [org]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [org]).then(() => true).catch(() => false)) break;
  }
}

(async () => {
  console.log("search2-everything");
  await clear(ORG); await clear(OTHER);
  const hash = bcrypt.hashSync("loadtest1234", 10);
  for (const [id, name, slug] of [[ORG, "Search Two Harbour", "search2"], [OTHER, "Search Two Elsewhere", "search2b"]]) {
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,$2,$3,1,'active','team','America/New_York')`, [id, name, slug]);
  }
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_s2_admin',$1,$2,$3,'Perpetua Staffer','admin')`, [ORG, ADMIN, hash]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_s2_coord',$1,$2,$3,'Cora Ordinator','volunteer_coordinator')`, [ORG, COORD, hash]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_s2b_admin',$1,$2,$3,'Elsa Where','admin')`, [OTHER, OTHER_ADMIN, hash]);
  const person = (id, org, name, email) => q(`INSERT INTO donors (id,org_id,name,email,kind,stage,created_by,created_by_name) VALUES ($1,$2,$3,$4,'individual','steward','system:test','test')`, [id, org, name, email]);
  await person(SALT, ORG, "Wilhelmina Saltmarsh", "wil@saltmarsh.test");
  await q(`UPDATE donors SET email2='wilhelmina@oldfarm.test', mobile='508-555-0177' WHERE id=$1`, [SALT]);
  await person(GONE, ORG, "Ignatius Gone", "ig@gone.test");
  await person(ELSE, OTHER, "Elsewhere Giver", "else@where.test");
  const gift = (id, org, donor, amount, date, check = null) =>
    q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,check_number) VALUES ($1,$2,$3,$4,$5,'cash',$6,$7)`,
      [id, org, donor, amount, date, check ? "Check" : "Card", check]);
  await gift("g_s2_main", ORG, SALT, 4321.17, "2025-03-14", "88123");
  await gift("g_s2_doomed", ORG, SALT, 555.55, "2025-04-01");
  await gift("g_s2_gone", ORG, GONE, 777.77, "2025-04-02");
  await gift("g_s2b_same", OTHER, ELSE, 4321.17, "2025-03-14");
  for (let i = 0; i < 6; i++) await gift("g_s2_many_" + i, ORG, SALT, 12.34, `2025-01-0${i + 1}`);
  await q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,amount,interval,status) VALUES ('rs_s2',$1,$2,'sub_s2_test',37,'month','active')`, [ORG, SALT]);
  await q(`INSERT INTO pledges (id,org_id,donor_id,amount,due_date,status,notes) VALUES ('pl_s2',$1,$2,9876,'2026-12-01','open','toward the boathouse')`, [ORG, SALT]);
  await q(`INSERT INTO cultivation_templates (id,org_id,name,steps) VALUES ('ct_s2',$1,'Lighthouse welcome path','[{"type":"call","label":"Call","offsetDays":3}]'::jsonb)`, [ORG]);
  await q(`INSERT INTO cultivation_templates (id,org_id,name,steps,archived_at) VALUES ('ct_s2_old',$1,'Lighthouse retired path','[]'::jsonb,NOW())`, [ORG]);
  await q(`INSERT INTO calendar_events (id,org_id,owner_user_id,provider,provider_event_id,title,starts_at,ends_at,person_ids,created_by,created_by_name)
           VALUES ('ce_s2',$1,'u_s2_admin','google','evt_s2','Tidepool walkthrough','2025-03-14 12:00:00-04','2025-03-14 13:00:00-04',ARRAY[$2],'u_s2_admin','Perpetua Staffer')`, [ORG, SALT]);
  const touch = (id, donor, type, note, date, metadata = null, by = null) =>
    q(`INSERT INTO interactions (id,org_id,donor_id,type,note,date,metadata,created_by,logged_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,'u_s2_admin',$8)`,
      [id, ORG, donor, type, note, date, metadata, by]);
  await touch("i_s2_in", SALT, "email", "Replied to Perpetua Staffer: Quarterly kelp report\n\nLovely.", "2025-05-02", { subject: "Quarterly kelp report", direction: "inbound" }, "Perpetua Staffer");
  await touch("i_s2_out", SALT, "email", "Perpetua Staffer wrote: Barnacle invitation\n\nCome along.", "2025-05-03", { subject: "Barnacle invitation", direction: "outbound" }, "Perpetua Staffer");
  await touch("i_s2_note", SALT, "note", "She mentioned a zebrafish grant idea for next spring.", "2025-05-04");
  await touch("i_s2_meet", SALT, "meeting", "Harbour lunch at the pier.", "2025-05-05");
  await touch("i_s2_gone", GONE, "note", "A vanishing ledger story.", "2025-05-06");
  await q(`INSERT INTO imports (id,org_id,name,source_filename,rows_in,committed_at) VALUES ('imp_s2',$1,'Old CRM gifts','old-crm-export-2019.csv',42,'2025-06-01 15:00:00+00')`, [ORG]);
  await q(`UPDATE donors SET deleted_at=NOW() WHERE id=$1`, [GONE]);

  const tok = await login(ADMIN);
  const find = async (term, kinds) => {
    const r = await api("GET", `/search?q=${encodeURIComponent(term)}${kinds ? "&kinds=" + kinds : ""}`, tok);
    return { status: r.status, results: (r.body && r.body.results) || [], more: (r.body && r.body.more) || {} };
  };
  const has = (res, kind, id) => res.results.some(x => x.kind === kind && x.id === id);

  // ── one record of each new kind, by its natural search term ──────────────
  let r = await find("$4,321.17");
  ok("a gift by its amount", has(r, "gift", "g_s2_main"), r.results);
  ok("…and only this org's: another org's gift of the same amount is not found", !r.results.some(x => x.id === "g_s2b_same"), r.results);
  ok("a gift by its cheque number", has(await find("88123"), "gift", "g_s2_main"));
  r = await find("Mar 14 2025");
  ok("a day finds that day's gift", has(r, "gift", "g_s2_main"), r.results);
  ok("…and that day's meeting", has(r, "meeting", "ce_s2"), r.results);
  ok("a gift by who gave it", has(await find("Saltmarsh"), "gift", "g_s2_main"));
  r = await find("Saltmarsh gift");
  ok("a name and 'gift' jumps to that person's gifts", r.results[0] && r.results[0].kind === "personGifts" && r.results[0].id === SALT, r.results.slice(0, 2));
  ok("a monthly plan by its amount", has(await find("$37"), "plan", "rs_s2"));
  ok("a pledge by its amount", has(await find("$9,876"), "pledge", "pl_s2"));
  r = await find("Lighthouse");
  ok("a journey by its name", has(r, "journey", "ct_s2"), r.results);
  ok("…but not an archived one", !has(r, "journey", "ct_s2_old"));
  ok("a calendar meeting by its title", has(await find("Tidepool"), "meeting", "ce_s2"));
  ok("a logged meeting by its words", has(await find("Harbour lunch"), "meeting", "i_s2_meet"));
  ok("an email by its subject", has(await find("kelp report"), "email", "i_s2_in"));
  ok("an email they sent, by its sender", has(await find("Wilhelmina"), "email", "i_s2_in"));
  ok("an email we sent, by its sender", has(await find("Perpetua"), "email", "i_s2_out"));
  ok("a note by its words", has(await find("zebrafish"), "note", "i_s2_note"));
  ok("an import by its file name", has(await find("old-crm-export"), "import", "imp_s2"));
  ok("an import by the day it went in", has(await find("2025-06-01"), "import", "imp_s2"));

  // ── deleted records never show ──────────────────────────────────────────
  ok("the gift exists before it is deleted", has(await find("$555.55"), "gift", "g_s2_doomed"));
  const del = await api("DELETE", "/gifts/g_s2_doomed", tok);
  ok("the gift is deleted through the app", del.status === 200 || del.status === 204, del.status);
  ok("a deleted gift is not found", !(await find("$555.55")).results.some(x => x.id === "g_s2_doomed"));
  ok("a deleted person's gift is not found", !(await find("$777.77")).results.some(x => x.id === "g_s2_gone"));
  ok("a deleted person's note is not found", !(await find("vanishing ledger")).results.some(x => x.id === "i_s2_gone"));
  ok("a deleted person is not found", !(await find("Ignatius")).results.some(x => x.id === GONE));

  // ── three to a group, and "see all" ─────────────────────────────────────
  r = await find("$12.34");
  ok("a group with more than five says it has more", r.results.filter(x => x.kind === "gift").length === 5 && r.more.gifts === true, r.more);
  r = await find("$12.34", "gifts");
  ok("see all returns every one", r.results.filter(x => x.kind === "gift").length === 6 && !r.more.gifts, r.results.length);

  // ── POLISH-15 item 1: a full name, a surname, and "surname f" ───────────
  // The prod check typed a full name and a surname and did not find the
  // person: at Harborlight's size (about 1,200 people) seventeen share the
  // surname, the surname alone sent only the five with the latest gifts, and
  // "surname f" found nobody (the phrase was matched as one string).
  // RED ON MAIN (0e706e9): "every person with that surname" (5 of 17) and
  // "surname and an initial" (none) fail; planting FLOWS-4's old rank order
  // and one-string match back in personMatch.js turns both red again.
  await q(`INSERT INTO donors (id,org_id,name,email,kind,stage,last_gift_date,created_by,created_by_name)
           SELECT 'd_s2_crowd_' || i, $1, 'Crowd Person ' || i, 'crowd' || i || '@crowd.test', 'individual', 'steward',
                  to_char(DATE '2025-01-01' + (i % 300), 'YYYY-MM-DD'), 'system:test', 'test'
             FROM generate_series(1, 1200) i`, [ORG]);
  const FIRSTS = ["Thessaly", "Ambrose", "Briony", "Caspian", "Delphine", "Evander", "Fable", "Galen", "Honora", "Isidore",
    "Juniper", "Kestrel", "Lucian", "Marigold", "Nestor", "Odile", "Peregrine"];
  for (let i = 0; i < FIRSTS.length; i++) {
    // Thessaly has the OLDEST last gift, so a cut made before the name ranks drops her.
    await q(`INSERT INTO donors (id,org_id,name,email,kind,stage,last_gift_date,created_by,created_by_name) VALUES ($1,$2,$3,$4,'individual','steward',$5,'system:test','test')`,
      ["d_s2_wren_" + i, ORG, FIRSTS[i] + " Wrenfield", FIRSTS[i].toLowerCase() + "@wren.test", i === 0 ? "2019-02-01" : `2025-10-${String(10 + i).padStart(2, "0")}`]);
  }
  await q(`INSERT INTO donors (id,org_id,name,email,kind,stage,last_gift_date,created_by,created_by_name) VALUES ('d_s2_wrenson',$1,'Thessaly Wrenfieldson','tw@wrenson.test','individual','steward','2026-01-05','system:test','test')`, [ORG]);
  const THESS = "d_s2_wren_0";
  const people = res => res.results.filter(x => x.kind === "person");
  r = await find("Thessaly Wrenfield");
  ok("a full name finds the person, first", people(r)[0] && people(r)[0].id === THESS, people(r).map(x => x.title));
  r = await find("Wrenfield");
  const wrens = people(r).filter(x => /^d_s2_wren_/.test(x.id));
  ok("every person with that surname, by the surname alone", wrens.length === FIRSTS.length && wrens.every(x => x.wholeName), people(r).map(x => x.title));
  const sonAt = people(r).findIndex(x => x.id === "d_s2_wrenson");
  ok("…and a name that only contains it comes after them (or behind See all)", sonAt === -1 ? r.more.people === true : sonAt > people(r).findIndex(x => x.id === THESS), { titles: people(r).map(x => x.title), more: r.more });
  r = await find("wrenfield t");
  ok("surname and an initial finds the person, first (ahead of a longer surname)", people(r)[0] && people(r)[0].id === THESS, people(r).map(x => x.title));
  r = await find("Wrenfield Thessaly");
  ok("surname then first name finds the person, first", people(r)[0] && people(r)[0].id === THESS, people(r).map(x => x.title));
  r = await find("wren thess");
  ok("the start of each word finds the person", people(r).some(x => x.id === THESS), people(r).map(x => x.title));
  // The search stays quick at this size: twenty surname searches, the slowest
  // but one under a budget far above what it takes (a guard against a scan
  // per row, not a perf pin; perf-app holds the strict budgets).
  const times = [];
  for (let i = 0; i < 20; i++) { const t0 = process.hrtime.bigint(); await find(i % 2 ? "Wrenfield" : "wrenfield t"); times.push(Number(process.hrtime.bigint() - t0) / 1e6); }
  times.sort((a, b) => a - b);
  const p95 = times[18];
  console.log(`  search p95 at 1,218 people: ${p95.toFixed(0)} ms`);
  ok("the search stays under 1.5 s at p95 with 1,200 people", p95 < 1500, p95);

  // ── FIX-71 item 1: by what she has in hand ───────────────────────────────
  for (const [typed, what] of [["wil@saltmarsh.test", "the whole email"], ["WIL@Salt", "part of the email, any case"], ["saltmarsh.test", "the email's domain"], ["Saltm", "part of a last name"], ["Wilh", "part of a first name"], ["oldfarm", "their second email"], ["508-555-01", "their mobile"]])
    ok(`a person by ${what} ("${typed}")`, has(await find(typed), "person", SALT), (await find(typed)).results);
  for (const typed of ["4321.17", "$4,321.17", "4,321.17", "4321", "$4,321", "$4,321.00"]) { const g = await find(typed); ok(`a gift by its amount typed "${typed}", in a Gifts section`, has(g, "gift", "g_s2_main"), g.results); }
  ok("… the whole dollars find it whatever the cents (readAmount)", (a => a.from <= 162 && a.to >= 162.99)(require("../server/donors/searchTerms").readAmount("162")));
  ok("… and not by an amount a dollar away", !has(await find("$4,322"), "gift", "g_s2_main"));

  // ── FIX-83 item 6: a receipt or a statement by its whole number, and which it is ──
  // RED ON MAIN: a statement, and a receipt whose person is in the Trash, were found by nothing; a refunded one did not say so.
  await person("d_s2_erased", ORG, "Erskine Blotted", "eb@gone.test");
  await gift("g_s2_back", ORG, SALT, 88.8, "2025-05-01"); await gift("g_s2_trash", ORG, GONE, 99.9, "2025-05-02"); await gift("g_s2_live", ORG, SALT, 77.7, "2025-05-03");
  const paper = (id, donor, giftId, no, type = "gift", voided = null) => q(`INSERT INTO receipts (id,org_id,donor_id,gift_id,type,tax_year,receipt_number,amount,deductible_amount,snapshot,voided_at,void_reason)
     VALUES ($1,$2,$3,$4,$5,2025,$6,50,50,'{}'::jsonb,CASE WHEN $7::text IS NULL THEN NULL ELSE NOW() END,$7)`, [id, ORG, donor, giftId, type, no, voided]);
  await paper("rc_s2_back", SALT, "g_s2_back", "2025-09001", "gift", "Refunded in full");
  await paper("rc_s2_trash", GONE, "g_s2_trash", "2025-09002", "gift", "Refunded in full");
  await paper("rc_s2_void", GONE, null, "2025-09003", "gift", "Made by mistake");
  await paper("rc_s2_year", SALT, null, "2025-09004", "year_end");
  await paper("rc_s2_erased", "d_s2_erased", null, "2025-09005", "year_end");
  await paper("rc_s2_live", SALT, "g_s2_live", "2025-09006");
  await q(`UPDATE donors SET erased_at=NOW(), deleted_at=NOW() WHERE id='d_s2_erased'`);
  const rcOf = async no => (await find(no)).results;
  let rc = await rcOf("2025-09001");
  ok("a refunded gift's receipt is found by its number, once, and says refunded", rc.length === 1 && rc[0].id === "g_s2_back" && rc[0].receiptState === "refunded", rc);
  rc = await rcOf("2025-09006");
  ok("a receipt that stands is found with nothing said against it", rc.length === 1 && rc[0].id === "g_s2_live" && !rc[0].receiptState, rc);
  rc = await rcOf("2025-09002");
  ok("a refunded receipt whose person is in the Trash is found, and says both", rc.length === 1 && rc[0].kind === "receipt" && rc[0].id === "rc_s2_trash" && rc[0].state === "refunded" && rc[0].inTrash === true && /^Receipt 2025-09002 · /.test(rc[0].title) && /^Refunded · \$50\.00 · .* · in the Trash$/.test(rc[0].sub), rc);
  rc = await rcOf("2025-09003");
  ok("a voided receipt says voided", rc.length === 1 && rc[0].id === "rc_s2_void" && rc[0].state === "voided", rc);
  rc = await rcOf("2025-09004");
  ok("a year-end statement is found by its number", rc.length === 1 && rc[0].id === "rc_s2_year" && rc[0].statement === true && rc[0].taxYear === 2025 && !rc[0].state, rc);
  ok("an erased person's statement is never found", (await rcOf("2025-09005")).length === 0, await rcOf("2025-09005"));
  for (const part of ["2025-0900", "2025-09", "09004"]) { const g = (await api("GET", `/search?q=${part}`, tok)).body; ok(`part of a number ("${part}") finds nothing and is told to type the whole one`, g.results.length === 0 && g.partOfReceipt === true && /Type the whole number/.test(g.hint), g); }
  ok("words that find nothing are not called a receipt number", !(await api("GET", "/search?q=zzqqzz", tok)).body.partOfReceipt);

  // ── FIX-101 item 1: a name typed a letter wrong still finds the person ──
  // RED ON MAIN (795ec290): each slip below found nobody. PLANTED and watched go red: the organization taken out of
  // closeSpelling.js's read; the Trash taken out of it; the loose rule put into personMatchSql (the Donors list).
  const NAMES = { chen: "Margaret Chen", obrien: "Katherine O'Brien", kow: "Stephen Kowalski", rook: "Philippa Rookwood", schaefer: "Greg Schaefer", joan: "Joan Lee",
    accent: "Zoë Ångström", twin: "Mary-Ann Delacroix", org: "Tidewater Foundation" };
  for (const [k, name] of Object.entries(NAMES)) await person("d_s2_" + k, ORG, name, k + "@slip.test");
  await person("d_s2b_chen", OTHER, "Margaret Chen", "chen@where.test");
  await person("d_s2_chen_trash", ORG, "Margaret Chen", "chen2@slip.test"); await q(`UPDATE donors SET deleted_at=NOW() WHERE id='d_s2_chen_trash'`);
  await person("d_s2_chen_erased", ORG, "Margaret Chen", "chen3@slip.test"); await q(`UPDATE donors SET erased_at=NOW() WHERE id='d_s2_chen_erased'`);
  await gift("g_s2_chen", ORG, "d_s2_chen", 25, "2025-07-01");
  const close = async (term, kinds, t = tok) => (await api("GET", `/search?q=${encodeURIComponent(term)}&close=1${kinds ? "&kinds=" + kinds : ""}`, t)).body;
  const near = b => (b.results || []).filter(x => x.kind === "person" || x.kind === "personGifts");
  for (const [typed, who] of [["Margret Chen", "chen"], ["Margaret Chn", "chen"], ["Chen Margret", "chen"], ["margarte chen", "chen"], ["Kathrine Obrien", "obrien"], ["Katherine O'Brein", "obrien"],
    ["Steven Kowalski", "kow"], ["Kowalsky", "kow"], ["Rockwood", "rook"], ["Schafer", "schaefer"], ["Zoe Angstorm", "accent"], ["maryann delacriox", "twin"], ["Tidwater Foundation", "org"]]) {
    const b = await close(typed), got = near(b);
    ok(`"${typed}" offers ${NAMES[who]}, and says it is a close spelling`, got.length === 1 && got[0].id === "d_s2_" + who && got[0].close === true && got[0].why === "a close spelling", got);
    ok(`… and nobody unless the top bar asked (no close=1)`, near((await api("GET", `/search?q=${encodeURIComponent(typed)}`, tok)).body).length === 0);
  }
  ok("another org's, the Trash's and an erased Margaret Chen are never offered", near(await close("Margret Chen")).every(x => x.id === "d_s2_chen") && near(await close("Margret Chen", "people")).length === 1);
  const theirs = near(await close("Margret Chen", null, await login(OTHER_ADMIN)));
  ok("… and the other org is offered its own", theirs.length === 1 && theirs[0].id === "d_s2b_chen", theirs);
  const slip = near(await close("Margret gift"));
  ok("\"Margret gift\" reads the name the same way", slip.length === 1 && slip[0].kind === "personGifts" && slip[0].id === "d_s2_chen" && slip[0].close === true, slip);
  await person("d_s2_chan", ORG, "Margaret Chan", "chan@slip.test");
  const exactly = near(await close("Margaret Chen"));
  ok("an exact match never brings close ones with it", exactly.length === 1 && exactly[0].id === "d_s2_chen" && !exactly[0].close, exactly);
  await q(`DELETE FROM donors WHERE id='d_s2_chan'`);
  for (const typed of ["Jon Lee", "Chn", "Wargaret Chen", "Margret Margret", "Margret Chen 5", "margret@slip.test", "Bartholomew Finch"]) ok(`"${typed}" offers nobody`, near(await close(typed)).length === 0, near(await close(typed)));
  // Six a letter off: five and "See all", which shows them. The latest gift first, then the id.
  for (let i = 0; i < 6; i++) { await person("d_s2_six" + i, ORG, `Ottoline Farquh${"abcdef"[i]}r`, `six${i}@slip.test`); await q(`UPDATE donors SET last_gift_date=$2 WHERE id=$1`, ["d_s2_six" + i, i === 4 ? "2025-09-01" : null]); }
  const six = await close("Ottoline Farquhzr"), all6 = await close("Ottoline Farquhzr", "people");
  ok("more than five say so, the latest gift first", near(six).length === 5 && six.more.people === true && near(six)[0].id === "d_s2_six4" && near(six)[1].id === "d_s2_six0", near(six).map(x => x.id));
  ok("… and See all shows every one", near(all6).length === 6 && !all6.more.people, near(all6).length);
  // item 2: only an offer. What acts on people never reads a close spelling.
  const list = await api("GET", "/donors?limit=50&offset=0&role=auto&search=Margret%20Chen", tok), ids = await api("GET", "/donors/ids?search=Margret%20Chen", tok);
  ok("the Donors list and its select-all still find nobody by a misspelled name", list.status === 200 && (list.body.donors || []).length === 0 && ids.status === 200 && (ids.body.ids || ids.body || []).length === 0, { list: (list.body.donors || []).length, ids: ids.body });
  const pick = await api("GET", "/donors/pick?match=person&q=Margret%20Chen", tok);
  ok("… nor do the pickers", pick.status === 200 && !JSON.stringify(pick.body).includes("d_s2_chen"), pick.body);
  const slow = [];
  for (let i = 0; i < 20; i++) { const t0 = process.hrtime.bigint(); await close(i % 2 ? "Thesaly Wrenfield" : "Wrenfeild"); slow.push(Number(process.hrtime.bigint() - t0) / 1e6); }
  slow.sort((a, b) => a - b);
  console.log(`  misspelled search p95 at 1,240 people: ${slow[18].toFixed(0)} ms`);
  ok("a misspelled search stays under 1.5 s at p95 with 1,200 people", slow[18] < 1500, slow[18]);

  // ── FIX-101 item 4: an amount however she writes it ──────────────────────
  // RED ON MAIN: the first six found nothing ("$4,321.17 gift" was read as a person's name).
  for (const typed of ["$4,321.17 gift", "$4,321 gifts", "4321 dollars", "$4,000-$4,500", "$4,321.17 to $5,000", "$5,000 – 4,000", "$4,321.17", "4321", "$4,321"]) ok(`a gift by "${typed}"`, has(await find(typed), "gift", "g_s2_main"), (await find(typed)).results);
  ok("… a range leaves out what is past its ends", !has(await find("$4,322-$4,500"), "gift", "g_s2_main") && !has(await find("$4,000-$4,321"), "gift", "g_s2_main"));
  ok("… and without a $ it is not a range (a phone number, a receipt's number)", !has(await find("4000-4500"), "gift", "g_s2_main") && !require("../server/donors/searchTerms").readAmount("2026-00123"));
  ok("… a deleted person's gift stays out of a range too", !has(await find("$777-$778"), "gift", "g_s2_gone"));

  // ── FIX-101 item 5: the one reader of a typed date (Transactions reads it; tests/lib/numbers13Walk.js holds the screen) ──
  const { parseDateQuery } = require("../shared/numbers/dateQuery");
  for (const [typed, from, to] of [["Mar 15", "03-15", "03-15"], ["3/15", "03-15", "03-15"], ["Mar 15 2026", "2026-03-15", "2026-03-15"], ["3/15/2026", "2026-03-15", "2026-03-15"], ["2026-03-15", "2026-03-15", "2026-03-15"],
    ["Mar 2026", "2026-03-01", "2026-03-31"], ["February 2024", "2024-02-01", "2024-02-29"], ["2026-03", "2026-03-01", "2026-03-31"], ["Jan 1 to Mar 31", "01-01", "03-31"], ["Jan 2026 to Mar 2026", "2026-01-01", "2026-03-31"], ["Dec 2025 to Jan 2026", "2025-12-01", "2026-01-31"]]) {
    const d = parseDateQuery(typed);
    ok(`"${typed}" is ${from} to ${to}`, d && d.from === from && d.to === to, d);
  }
  for (const typed of ["250-300", "3-15", "250", "Feb 30", "Feb 1 to Feb 30", "Mar", "May", "Jan", "2026-13", "2026"]) ok(`"${typed}" is not a date`, parseDateQuery(typed) === null, parseDateQuery(typed));

  // ── a coordinator cannot find a gift ────────────────────────────────────
  const ctok = await login(COORD);
  const c1 = await api("GET", `/search?q=${encodeURIComponent("$4,321.17")}`, ctok);
  ok("a coordinator cannot find a gift", c1.status === 403 && !JSON.stringify(c1.body).includes("g_s2_main"), c1);
  const c2 = await api("GET", `/search?q=${encodeURIComponent("$4,321.17")}&kinds=gifts`, ctok);
  ok("…not by asking for gifts alone either", c2.status === 403 && !JSON.stringify(c2.body).includes("g_s2_main"), c2);

  // ── the other org sees only its own ─────────────────────────────────────
  const otok = await login(OTHER_ADMIN);
  const o = await api("GET", `/search?q=${encodeURIComponent("$4,321.17")}`, otok);
  const oids = ((o.body && o.body.results) || []).map(x => x.id);
  ok("the other org finds its own gift and not ours", oids.includes("g_s2b_same") && !oids.includes("g_s2_main"), oids);

  await clear(ORG); await clear(OTHER);
  await closeDb();
  summary("search2-everything");
})().catch(async e => { console.error(e); ok("the suite ran to the end", false, e.message); await closeDb().catch(() => {}); summary("search2-everything"); });
