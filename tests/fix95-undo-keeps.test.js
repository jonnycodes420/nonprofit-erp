// tests/fix95-undo-keeps.test.js: FIX-95's one new suite. Guards donor data.
//
// UNDOING AN IMPORT PUTS THE PEOPLE WHO WERE ALREADY HERE BACK AS THEY WERE, AND KEEPS EVERYTHING SHE CHANGED SINCE.
//
//   §1 one sheet over people already here. Nobody touched: every column is back. Changed since (phone, city, custom field,
//      household, a role, their own unsubscribe): that stays, whole. The confirm and the result say so from the same people.
//   §2 a stage Steward moved because of the file goes back with its line, both ways; a stage a person moved, or one a gift
//      she typed since calls for, stays.
//   §3 the workbook door fills six kinds of detail on people already here, and all of it goes back; what she changed stays.
//   §4 a second file over the first: undoing the first leaves the second's, undoing both leaves what was there before both.
//   §5 an import from before this build: what History kept decides; the workbook door's says plainly it can't be put back.
//   §6 an erased person's rows are gone and an undo writes nothing on them; the notes file, the deposit and the volunteer file.
//   §8 a value that reads the same can still be somebody's: set again between two files, held by a record merged in, said by
//      another door's file, written after an undo stopped, or unknown on an older import. All of those stay.
//   §7 an undo that stops half way and is picked up says the same thing, and the two sentences are built from one function.
//
// HOW IT GOES RED: on main (795ec290) see the count in docs/history/FIX-95.md. Standard scratch stack (tests/README.md). Sends nothing.
"use strict";
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb, civilToday, BASE } = require("./helpers");
const { testNow, dayOffset } = require("./clock");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");

const ORG = "org_fix95", PASSWORD = "fixninetyfive123";
const today = civilToday();
const ago = days => dayOffset(-days);
// what Steward works out for itself, and the stamps of when: never something a file or a person wrote
const STAMP = new Set(["updated_at", "score_last_updated", "wealth_score", "score_confidence", "score_rationale", "capacity_tier", "suggested_stage",
  "geocoded_at", "geocode_status", "geocode_provider", "geocode_key", "latitude", "longitude"]);

async function freshOrg(id) {
  const tables = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 5; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [id]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [id]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,legal_name,onboarded_at) VALUES ($1,'Fix Ninety Five',$2,1,'active','team','Fix Ninety Five',NOW())`, [id, id.replace(/_/g, "-")]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Wren Tester','admin')`, ["u_" + id, id, `${id}@test.local`, bcrypt.hashSync(PASSWORD, 4)]);
  return login(`${id}@test.local`, PASSWORD);
}
const person = async (id, name, more = {}) => {
  const row = { id, org_id: ORG, name, email: id + "@already.test", kind: "person", stage: "steward", status: "active", tags: "[]", person_types: '["donor"]', created_by: "system:test", created_by_name: "Test", ...more };
  const k = Object.keys(row);
  await q(`INSERT INTO donors (${k.join(",")}) VALUES (${k.map((_, i) => "$" + (i + 1)).join(",")})`, Object.values(row));
  return id;
};
const read = async id => (await q(`SELECT * FROM donors WHERE id=$1`, [id]))[0];
const differs = (a, b) => Object.keys(a).filter(k => !STAMP.has(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k])).map(k => [k, a[k], b[k]]);
const sheet = async (tok, fileName, rows, answers = {}) => {
  const b = { fileName, sheets: [{ name: "Sheet1", grid: rows }], answers };
  const u = (await api("POST", "/sheet-import/understand", tok, b)).body;
  const r = await api("POST", "/sheet-import/commit", tok, { ...b, fileKey: u.fileKey });
  if (r.status !== 201) console.log("        " + fileName + " was refused: " + JSON.stringify(r.body).slice(0, 600));
  return r.body.importId;
};
const preview = async (tok, id) => ((await api("GET", `/imports/${id}/undo-preview`, tok)).body.sentence || "");
const undo = async (tok, id) => { const r = await api("POST", `/imports/${id}/reverse`, tok, {}); if (r.status !== 200) console.log("        undo answered " + r.status + " " + JSON.stringify(r.body).slice(0, 300)); return r.body.sentence || ""; };
const stageLines = async id => (await q(`SELECT (SELECT COUNT(*) FROM moves WHERE donor_id=$1)::int + (SELECT COUNT(*) FROM interactions WHERE donor_id=$1 AND type='stage_change')::int AS n`, [id]))[0].n;
const field = async (tok, id, key, value) => api("PUT", `/donors/${id}/custom-fields`, tok, { values: { [key]: value } });
const keyOf = async label => ((await q(`SELECT key FROM custom_field_defs WHERE org_id=$1 AND label=$2`, [ORG, label]))[0] || {}).key;
const unsubscribe = async email => {
  const p = Buffer.from(JSON.stringify({ email, orgId: ORG, source: "campaign" })).toString("base64url");
  const sig = crypto.createHmac("sha256", process.env.JWT_SECRET || "local-test-secret").update(p).digest("base64url");
  return (await fetch(`${BASE}/unsubscribe?token=${p}.${sig}`, { method: "POST" })).status;
};
// the workbook's door, as its screen calls it: the people and gifts, then the run's own record
const workbook = async (tok, id, donors, gifts = [], shape = "workbook") => {
  const r = await api("POST", "/donors/import-combined", tok, { donors, gifts, identityResolved: true, linkToExisting: true, importId: id });
  const m = await api("POST", "/imports", tok, { id, name: id, sourceFilename: "workbook.xlsx", shape, rowsIn: donors.length + gifts.length, giftsCreated: gifts.length, donorsCreated: 0, summary: { donorsMatched: donors.length } });
  if (r.status !== 200 || m.status !== 200) console.log("        workbook answered " + r.status + "/" + m.status + " " + JSON.stringify(r.body).slice(0, 300));
  return id;
};

(async () => {
  const tok = await freshOrg(ORG);

  // ── §1 ONE SHEET, AND WHAT SHE CHANGED SINCE ────────────────────────────
  const names = { still: "Ines Untouched", dov: "Dov Marsh", ada: "Ada Quill", hal: "Hal Household", hope: "Hope Household", vic: "Vic Volunteer", una: "Una Subscribed", cal: "Cal Called", tess: "Tess Tagged", city: "Cy Cityonly" };
  const P = {}, was = {};
  for (const [k, n] of Object.entries(names)) P[k] = await person("d95_" + k, n);
  for (const k of Object.keys(P)) was[k] = await read(P[k]);
  const head = ["Name", "Email", "Phone", "Address", "City", "State", "Zip", "Shirt size", "Tags", "Household", "Do Not Email", "Do Not Call", "Volunteer"];
  const line = (k, o = {}) => [names[k], P[k] + "@already.test", o.phone || "", o.addr ? "12 Elm St" : "", o.addr ? "Duluth" : "", o.addr ? "MN" : "", o.addr ? "55802" : "", o.shirt || "", o.tag || "", o.house || "", o.noEmail || "", o.noCall || "", o.vol || ""];
  const all = { phone: "218-555-0101", addr: 1, shirt: "M", tag: "Choir", noEmail: "Yes", noCall: "Yes", vol: "Yes" };
  const fileA = await sheet(tok, "spring list.csv", [head, line("still", all), line("dov", { phone: "218-555-0102", addr: 1 }), line("ada", { shirt: "L" }), line("hal", { house: "The Householders" }), line("hope", { house: "The Householders" }),
    line("vic", { vol: "Yes" }), line("una", { noEmail: "Yes" }), line("cal", { noCall: "Yes" }), line("tess", { tag: "Choir" }), line("city", { addr: 1 }), ["Nell Newcomer", "nell@new.test", "", "", "", "", "", "XS", "", "", "", "", ""]]);
  const shirt = await keyOf("Shirt size");
  const mid = {}; for (const k of Object.keys(P)) mid[k] = await read(P[k]);
  ok("§1 the file did fill them in (or nothing below means anything)", mid.still.phone && mid.still.address && mid.still.do_not_email && mid.still.do_not_call && /Choir/.test(mid.still.tags) && (mid.still.custom_fields || {})[shirt] === "M"
    && mid.still.person_types.includes("volunteer") && mid.hal.household_id && mid.hal.household_id === mid.hope.household_id && mid.una.do_not_email && mid.dov.phone && mid.ada.custom_fields[shirt] === "L",
  [mid.still.phone, mid.still.address, mid.still.do_not_email, mid.still.do_not_call, mid.still.tags, mid.still.custom_fields, mid.still.person_types, mid.hal.household_id]);
  await api("PATCH", `/donors/${P.dov}/contact`, tok, { phone: "218-555-0999", address: "40 Birch Ave" });
  await api("PATCH", `/donors/${P.city}/contact`, tok, { city: "Superior" });
  await field(tok, P.ada, shirt, "XXL");
  await q(`UPDATE donors SET household_id=NULL WHERE id=$1`, [P.hal]);   // out of the file's household, into one she makes
  await api("POST", "/households", tok, { name: "Hal alone", memberIds: [P.hal, P.vic], primaryDonorId: P.hal });
  const halsHouse = (await read(P.hal)).household_id;
  await q(`UPDATE donors SET person_types='["donor","volunteer","staff"]' WHERE id=$1`, [P.vic]);
  const unsub = await unsubscribe(P.una + "@already.test");
  await q(`UPDATE donors SET tags='["Choir","Board night"]' WHERE id=$1`, [P.tess]);
  const sayA = await preview(tok, fileA), endA = await undo(tok, fileA);
  const now = {}; for (const k of Object.keys(P)) now[k] = await read(P[k]);
  ok("§1 someone nobody touched is back as they were, every column", !differs(was.still, now.still).length, differs(was.still, now.still));
  ok("§1 the phone and address she corrected stay", /0999$/.test(now.dov.phone) && now.dov.address === "40 Birch Ave" && now.dov.city === "Duluth" && now.dov.zip === "55802", [now.dov.phone, now.dov.address, now.dov.city, now.dov.zip]);
  ok("§1 she changed only the city: the whole address stays, not half of it", now.city.city === "Superior" && now.city.address === "12 Elm St" && now.city.state === "MN" && now.city.zip === "55802", [now.city.address, now.city.city, now.city.state, now.city.zip]);
  ok("§1 the custom field she changed stays, with its field; nobody else has one", (now.ada.custom_fields || {})[shirt] === "XXL" && !!(await keyOf("Shirt size")) && !now.still.custom_fields, [now.ada.custom_fields, now.still.custom_fields]);
  ok("§1 the household she moved him to stays; his wife is out of the file's, which is gone", now.hal.household_id === halsHouse && !!halsHouse && now.hope.household_id === null && !(await q(`SELECT 1 FROM households WHERE org_id=$1 AND import_id=$2`, [ORG, fileA])).length, [halsHouse, now.hal.household_id, now.hope.household_id]);
  ok("§1 only the role the file added comes off", JSON.stringify(now.vic.person_types) === '["donor","staff"]', now.vic.person_types);
  ok("§1 only the tag the file added comes off", now.tess.tags === '["Board night"]', now.tess.tags);
  ok("§1 they unsubscribed themselves since: Do not email stays on", unsub === 200 && now.una.do_not_email === true, [unsub, now.una.do_not_email]);
  ok("§1 the no-calls mark nobody touched goes back off", !now.cal.do_not_call, now.cal.do_not_call);
  ok("§1 the result names who kept what, in the profile's words, before Nothing was sent", /5 people have details changed since the import, and those stay: Ada Quill \(Shirt size\), Cy Cityonly \(address\), Dov Marsh \(phone, address\), Hal Household \(household\) and Una Subscribed \(do not email\)\. Nothing was sent\.$/.test(endA), endA);
  ok("§1 … never the value, a column name, or that nothing else was touched", endA && !/0999|XXL|Superior|_|Nothing else was touched/.test(endA), endA);
  ok("§1 the confirm said it first, of the same number of people", /5 people have details changed since the import\. Undo leaves those as they are\./.test(sayA), sayA);

  // ── §2 THE STAGE ────────────────────────────────────────────────────────
  const old = ago(900), oldGift = async (id, date = old) => { await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,created_by,created_by_name) VALUES ($1,$2,$3,50,$4,'cash','Check','system:test','Test')`, ["g95_" + id, ORG, id, date]);
    await q(`UPDATE donors SET total_giving=50, gift_count=1, last_gift_date=$2, first_gift_date=$2, last_gift_amount=50 WHERE id=$1`, [id, date]); };
  const L = {};
  for (const [k, n] of Object.entries({ back: "Lena Lapsed", gave: "Gus Gaveagain", hand: "Hana Handmoved" })) { L[k] = await person("d95_l_" + k, n, { stage: "lapsed" }); await oldGift(L[k]); }
  L.sank = await person("d95_l_sank", "Sol Sinking", { stage: "cultivate" });
  const wasL = await read(L.back), wasS = await read(L.sank);
  const gl = (k, n, d) => [n, L[k] + "@already.test", "75", d];
  const fileB = await sheet(tok, "gifts.csv", [["Name", "Email", "Gift Amount", "Gift Date"], gl("back", "Lena Lapsed", today), gl("gave", "Gus Gaveagain", today), gl("hand", "Hana Handmoved", today), gl("sank", "Sol Sinking", old)]);
  await api("POST", "/pipeline/run-auto-lapse", tok, {});
  const moved = {}; for (const k of Object.keys(L)) moved[k] = (await read(L[k])).stage;
  ok("§2 Steward moved them because of the file, both ways", moved.back === "steward" && moved.gave === "steward" && moved.hand === "steward" && moved.sank === "lapsed", moved);
  await api("PATCH", `/donors/${L.hand}/stage`, tok, { stage: "cultivate" });
  const typed = await api("POST", `/donors/${L.gave}/gifts`, tok, { amount: 20, date: today, notAMatch: true, confirmDuplicate: true });
  const endB = await undo(tok, fileB);
  const s = {}; for (const k of Object.keys(L)) s[k] = await read(L[k]);
  ok("§2 a Lapsed donor the file's gift moved is Lapsed again, every column, with no line left about it", !differs(wasL, s.back).length && (await stageLines(L.back)) === 0, [differs(wasL, s.back), await stageLines(L.back)]);
  ok("§2 the other way too: moved to Lapsed by the file's old gift, back where they were", !differs(wasS, s.sank).length && (await stageLines(L.sank)) === 0, [differs(wasS, s.sank), await stageLines(L.sank)]);
  ok("§2 she typed a real gift since, so they stay in Stewardship and the line stays", typed.status < 300 && s.gave.stage === "steward" && (await stageLines(L.gave)) > 0, [typed.status, typed.body && typed.body.error, s.gave.stage]);
  ok("§2 a stage she moved herself stays, and so does her line", s.hand.stage === "cultivate" && (await stageLines(L.hand)) > 0, s.hand.stage);
  ok("§2 nothing of hers was changed, so nothing else was touched", /Nothing was sent\. Nothing else was touched\.$/.test(endB), endB);

  // ── §3 THE WORKBOOK'S DOOR ──────────────────────────────────────────────
  await api("POST", "/custom-fields", tok, { entity: "donor", label: "Pew", type: "text" });
  const W = { all: await person("d95_w_all", "Wilma Workbook"), ids: await person("d95_w_ids", "Ira Idholder", { external_donor_id: "A1" }), kept: await person("d95_w_kept", "Kit Keeps") };
  const wasW = {}; for (const k of Object.keys(W)) wasW[k] = await read(W[k]);
  const pew = await keyOf("Pew"), fill = (k, n, extra) => ({ name: n, email: W[k] + "@already.test", externalDonorId: "X-" + k, birthday: { month: 4, day: 9, year: 1961 }, aboutThem: "Sings alto.", wealthScore: 4, ...(pew ? { customFields: { [pew]: "Row 9" } } : {}), ...extra });
  const fileC = await workbook(tok, "imp_f95c" + testNow().toString(36), [fill("all", "Wilma Workbook"), fill("ids", "Ira Idholder"), fill("kept", "Kit Keeps")], [{ donorIndex: 0, amount: 30, date: ago(400), type: "cash", externalId: "wb1" }]);
  const midW = await read(W.all), midI = await read(W.ids);
  ok("§3 the workbook did fill them in", midW.external_donor_id === "X-all" && midW.birth_month === 4 && midW.about_them && midW.wealth_rating === 4 && JSON.stringify(midI.external_donor_ids || []).includes("X-ids"), [midW.external_donor_id, midW.birth_month, midW.about_them, midW.wealth_rating, midW.custom_fields, midI.external_donor_ids]);
  await api("PATCH", `/donors/${W.kept}/about-them`, tok, { aboutThem: "Sings bass." });
  await q(`UPDATE donors SET wealth_rating=2, wealth_rating_set_at=NOW(), wealth_rating_set_by=$2, wealth_rating_set_by_name='Wren Tester' WHERE id=$1`, [W.kept, "u_" + ORG]);
  const endC = await undo(tok, fileC), nowW = {}; for (const k of Object.keys(W)) nowW[k] = await read(W[k]);
  ok("§3 the workbook's birthday, IDs, About them, wealth rating and custom field are gone again, every column", !differs(wasW.all, nowW.all).length && !differs(wasW.ids, nowW.ids).length, [differs(wasW.all, nowW.all), differs(wasW.ids, nowW.ids)]);
  ok("§3 … and the two she changed stay, with who set the rating", nowW.kept.about_them === "Sings bass." && nowW.kept.wealth_rating === 2 && nowW.kept.wealth_rating_set_by_name === "Wren Tester" && nowW.kept.birth_month === null && nowW.kept.external_donor_id === null, [nowW.kept.about_them, nowW.kept.wealth_rating, nowW.kept.birth_month, nowW.kept.external_donor_id]);
  ok("§3 one person: the sentence is for one", /1 person has details changed since the import, and those stay: Kit Keeps \(wealth rating, About them\)\. Nothing was sent\.$/.test(endC), endC);

  // ── §4 A SECOND FILE ────────────────────────────────────────────────────
  const T = { two: await person("d95_t_two", "Tam Twofiles"), opt: await person("d95_t_opt", "Opal Optout") }, wasT = await read(T.two);
  const f1 = await workbook(tok, "imp_f95d" + testNow().toString(36), [{ name: "Tam Twofiles", email: T.two + "@already.test", aboutThem: "From file one." }]);
  await q(`UPDATE donors SET about_them=NULL WHERE id=$1`, [T.two]);
  const f2 = await workbook(tok, "imp_f95e" + testNow().toString(36), [{ name: "Tam Twofiles", email: T.two + "@already.test", aboutThem: "From file two." }]);
  const s1 = await sheet(tok, "calls one.csv", [["Name", "Email", "Do Not Call"], ["Opal Optout", T.opt + "@already.test", "Yes"]]);
  const s2 = await sheet(tok, "calls two.csv", [["Name", "Email", "Do Not Call", "City"], ["Opal Optout", T.opt + "@already.test", "Yes", "Ely"]]);
  const end1 = await undo(tok, f1), after1 = await read(T.two);
  await undo(tok, s1); const opted = await read(T.opt);
  ok("§4 the second file's value stays when the first is undone", after1.about_them === "From file two." && /Tam Twofiles \(About them\)/.test(end1), [after1.about_them, end1]);
  ok("§4 the second file said no calls as well, so the mark stays when the first is undone", opted.do_not_call === true, opted.do_not_call);
  await undo(tok, f2); await undo(tok, s2);
  ok("§4 undoing both leaves what was there before either", !differs(wasT, await read(T.two)).length, differs(wasT, await read(T.two)));

  // ── §5 IMPORTS FROM BEFORE THIS BUILD ───────────────────────────────────
  // The import as main wrote it: the lists on its own row, no saved rows.
  const hasTable = !!(await q(`SELECT to_regclass('import_person_changes') AS t`))[0].t;
  const O = { still: await person("d95_o_still", "Olga Oldstill"), chg: await person("d95_o_chg", "Omar Oldchanged") }, wasO = await read(O.still);
  const fO = await sheet(tok, "older.csv", [["Name", "Email", "Phone", "Shirt size", "Do Not Call"], ["Olga Oldstill", O.still + "@already.test", "218-555-0301", "S", "Yes"], ["Omar Oldchanged", O.chg + "@already.test", "218-555-0302", "S", "Yes"]]);
  if (hasTable) {
    await q(`DELETE FROM import_person_changes WHERE org_id=$1 AND import_id=$2`, [ORG, fO]);
    await q(`UPDATE imports SET keeps_people=NULL, summary_json=(summary_json::jsonb || $2::jsonb)::text WHERE id=$1`, [fO, JSON.stringify({ householdAssigned: [], sustainerFlagged: [], suppressions: [],
      personChanges: [O.still, O.chg].map(id => ({ id, before: { phone: null, do_not_call: wasO.do_not_call } })), customValuesSet: [O.still, O.chg].map(id => ({ donorId: id, keys: [shirt], wasNull: true })) })])
      .catch(() => q(`UPDATE imports SET keeps_people=NULL, summary_json=summary_json || $2::jsonb WHERE id=$1`, [fO, JSON.stringify({ householdAssigned: [], sustainerFlagged: [], suppressions: [],
        personChanges: [O.still, O.chg].map(id => ({ id, before: { phone: null, do_not_call: wasO.do_not_call } })), customValuesSet: [O.still, O.chg].map(id => ({ donorId: id, keys: [shirt], wasNull: true })) })]));
  }
  await api("PATCH", `/donors/${O.chg}/contact`, tok, { phone: "218-555-0777" });
  await field(tok, O.chg, shirt, "XL");
  await q(`UPDATE donors SET do_not_call=false WHERE id=$1`, [O.chg]); await q(`UPDATE donors SET do_not_call=true WHERE id=$1`, [O.chg]);
  const sayO = await preview(tok, fO), endO = await undo(tok, fO), nO = await read(O.chg);
  const stillO = await read(O.still), diffO = differs(wasO, stillO).filter(d => d[0] !== "do_not_call");
  ok("§5 an older import still goes back where nobody changed anything, all but the no-calls mark", !diffO.length && stillO.do_not_call === true, [diffO, stillO.do_not_call]);
  ok("§5 … a mark an older import set stays on, and the confirm and the result say so", /marks it set on 2 people stay on\./.test(sayO) && /marks it set on 2 people stay on\./.test(endO), [sayO, endO]);
  ok("§5 … and keeps what History shows was changed since", /0777/.test(nO.phone || "") && (nO.custom_fields || {})[shirt] === "XL" && nO.do_not_call === true, [nO.phone, nO.custom_fields, nO.do_not_call]);
  ok("§5 … and says so", /1 person has details changed since the import\. Undo leaves/.test(sayO) && /Omar Oldchanged \(phone, Shirt size\)/.test(endO), [sayO, endO]);
  const OW = await person("d95_o_wb", "Orla Oldbook");
  const fW = await workbook(tok, "imp_f95f" + testNow().toString(36), [{ name: "Orla Oldbook", email: OW + "@already.test", aboutThem: "Old words." }]);
  if (hasTable) { await q(`DELETE FROM import_person_changes WHERE org_id=$1 AND import_id=$2`, [ORG, fW]); await q(`UPDATE imports SET keeps_people=NULL WHERE id=$1`, [fW]); }
  const NOTE = "Steward didn't keep what this older import filled in on people who were already here, so those details stay.";
  const sayW = await preview(tok, fW), endW = await undo(tok, fW);
  ok("§5 an older workbook import says plainly those details stay, before and after", sayW.includes(NOTE) && endW.includes(NOTE) && !/Nothing else was touched/.test(endW), [sayW, endW]);

  // ── §6 ERASED, AND THE OTHER DOORS ──────────────────────────────────────
  const E = await person("d95_e", "Edda Erased"), H = await person("d95_h", "Hugo History"), D = await person("d95_dep", "Dora Deposit", { stage: "lapsed" }), V = await person("d95_v", "Vera Volunteer");
  await oldGift(D);
  const wasD = await read(D), wasV = await read(V), wasH = await read(H);
  const fE = await sheet(tok, "erased.csv", [["Name", "Email", "Phone", "City"], ["Edda Erased", E + "@already.test", "218-555-0401", "Ely"], ["Extra Person", "extra@new.test", "", ""]]);
  const er = await api("POST", `/donors/${E}/erase`, tok, { confirm: "ERASE" });
  const left = hasTable ? (await q(`SELECT COUNT(*)::int AS n FROM import_person_changes WHERE donor_id=$1`, [E]))[0].n : -1, erased = await read(E);
  const endE = await undo(tok, fE);
  ok("§6 an erased person's saved rows are gone, and the undo writes nothing onto them", er.status === 200 && left === 0 && !differs(erased, await read(E)).length && !/Edda/.test(endE), [er.status, left, differs(erased, await read(E)), endE]);
  const saidOf = async () => JSON.stringify((await q(`SELECT undo_state FROM imports WHERE id=$1`, [fileA]))[0].undo_state || {}), named = /Cy Cityonly/.test(await saidOf());
  const erC = await api("POST", `/donors/${P.city}/erase`, tok, { confirm: "ERASE" }), afterC = await saidOf();
  ok("§6 … and their name leaves what an earlier undo said it kept", named && erC.status === 200 && !/Cityonly/.test(afterC) && /an erased person \(address\)/.test(afterC), [named, erC.status, afterC.slice(0, 600)]);
  const hb = { importId: "imp_f95h" + testNow().toString(36), fileName: "notes.csv", headers: ["Name", "Email", "Date", "Type", "Note", "Tags"], rows: [{ Name: "Hugo History", Email: H + "@already.test", Date: "2024-02-02", Type: "Note", Note: "Please do not call. Email only, no calls.", Tags: "Choir" }] };
  const hp = await api("POST", "/history-import/preview", tok, hb);
  const prefs = (hp.body.prefs || []).map(x => ({ donorId: x.donorId, flag: x.flag }));
  const hc = await api("POST", "/history-import/commit", tok, { ...hb, mapping: hp.body.mapping, confirmFlags: prefs });
  const midH = await read(H);
  await q(`UPDATE donors SET do_not_call=false WHERE id=$1`, [H]); await q(`UPDATE donors SET do_not_call=true WHERE id=$1`, [H]);
  const endH = hc.body.importId ? await undo(tok, hc.body.importId) : "", nH = await read(H);
  ok("§6 the notes file: its tag comes off, and the no-calls mark she set again stays and is named", hc.status === 200 && midH.do_not_call === true && /Choir/.test(midH.tags) && nH.tags === wasH.tags && nH.do_not_call === true && /Hugo History \(do not call\)/.test(endH), [hp.status, prefs, hc.status, hc.body, midH.tags, nH.tags, nH.do_not_call, endH]);
  const dep = await api("POST", "/deposits/commit", tok, { paste: "Dora Deposit\t65.00\tGeneral Operating", depositDate: today, slipTotal: "65.00" });
  const midD = await read(D), endD = dep.body.id ? await undo(tok, dep.body.id) : "";
  ok("§6 a deposit's gift moved her out of Lapsed; undone, she is as she was", dep.status === 201 && midD.stage === "steward" && !differs(wasD, await read(D)).length && (await stageLines(D)) === 0, [dep.status, dep.body.message, midD.stage, differs(wasD, await read(D)), endD]);
  const vi = await api("POST", "/volunteer-hub/import", tok, { filename: "volunteers.csv", headers: ["Name", "Email", "Phone"], rows: [{ Name: "Vera Volunteer", Email: V + "@already.test", Phone: "218-555-0501" }] });
  const midV = await read(V), uv = vi.body.importId ? await api("POST", `/volunteer-hub/import/${vi.body.importId}/undo`, tok, {}) : { status: 0 };
  ok("§6 the volunteer file's phone and role come off someone who was already here", vi.status === 201 && !!midV.phone && midV.person_types.includes("volunteer") && uv.status === 200 && !differs(wasV, await read(V)).length, [vi.status, vi.body.message, midV.phone, uv.status, differs(wasV, await read(V))]);

  const SA = await person("d95_s", "Sela Setaside", { person_types: '["volunteer"]' }), wasSA = await read(SA);
  const fS = await sheet(tok, "one bad date.csv", [["Name", "Email", "Gift Amount", "Gift Date"], ["Sela Setaside", SA + "@already.test", "35.00", "3/14/2O25"], ["Otto Other", "otto@new.test", "20.00", "2025-04-02"]], { unreadableDates: "skip" });
  const list = (JSON.parse(JSON.stringify((await q(`SELECT summary_json FROM imports WHERE id=$1`, [fS]))[0] || {})).summary_json || {}), aside = (typeof list === "string" ? JSON.parse(list) : list).aside || [];
  const fix = await api("POST", `/imports/${fS}/set-aside/fix`, tok, { rows: aside.map(x => ({ sheet: x.sheet, line: x.line })) }), midSA = await read(SA);
  await undo(tok, fS);
  ok("§6 a set-aside row fixed after the import made her a donor; undone, she is the volunteer she was", fix.status === 201 && midSA.person_types.includes("donor") && !differs(wasSA, await read(SA)).length, [aside, fix.status, fix.body, midSA.person_types, differs(wasSA, await read(SA))]);

  // ── §8 WHAT THE REVIEW FOUND: A YES THAT READS THE SAME IS STILL SOMEBODY'S ──
  const at = id => id + "@already.test", again = async (id, f) => { await q(`UPDATE donors SET ${f}=false WHERE id=$1`, [id]); await q(`UPDATE donors SET ${f}=true WHERE id=$1`, [id]); };
  const one = (id, n, col, v = "Yes", city = "") => sheet(tok, id + col + city + ".csv", [["Name", "Email", col, "City"], [n, at(id), v, city]]);
  const merge = async (kept, gone) => (await api("POST", "/data-health/merge", tok, { keptId: kept, mergedId: gone, choices: {} }));
  { // two files, both undone
    const a = await person("d95_r1", "Abe Chain"), b = await person("d95_r2", "Ann Chain");
    const x1 = await one(a, "Abe Chain", "Do Not Call"); await again(a, "do_not_call"); const x2 = await one(a, "Abe Chain", "Do Not Call", "Yes", "Ely");
    const y1 = await one(b, "Ann Chain", "Do Not Email"), st = await unsubscribe(at(b)), y2 = await one(b, "Ann Chain", "Do Not Email", "Yes", "Ely");
    for (const f of [x1, x2, y1, y2]) await undo(tok, f);
    ok("§8 two files say no calls, she set it herself between them: undoing both keeps it", (await read(a)).do_not_call === true);
    ok("§8 … and the same where they unsubscribed themselves between the two", st === 200 && (await read(b)).do_not_email === true, st);
    const c = await person("d95_r3", "Cat Columns"), wasC = await read(c);
    const z1 = await one(c, "Cat Columns", "Shoe size", "7"), z2 = await one(c, "Cat Columns", "Glove size", "9");
    await undo(tok, z1); await undo(tok, z2);
    ok("§8 two files each filled a custom field: undoing both leaves neither", !Object.keys((await read(c)).custom_fields || {}).length, [differs(wasC, await read(c))]);
  }
  { // a merge
    for (const [i, f, col] of [[1, "do_not_mail", "Do Not Mail"], [2, "do_not_email", "Do Not Email"], [3, "deceased", "Deceased"]]) {
      const kept = await person("d95_b" + i, "Bea Merge"), gone = await person("d95_b" + i + "x", "Bea Merge", { [f]: true, created_by_name: "Wren" });
      const file = await one(kept, "Bea Merge", col), had = (await read(kept))[f], m = await merge(kept, gone), end = await undo(tok, file);
      ok(`§8 a record merged in already said ${f}: undoing the import keeps it, and names them`, had === true && m.status === 201 && (await read(kept))[f] === true && /Bea Merge \(/.test(end), [had, m.status, end]);
    }
    const kept = await person("d95_b4", "Bo Phone"), gone = await person("d95_b4x", "Bo Phone", { phone: "218-555-0444", tags: '["Choir"]', person_types: '["donor","volunteer"]', custom_fields: JSON.stringify({ [shirt]: "M" }) });
    const file = await sheet(tok, "bo.csv", [["Name", "Email", "Phone", "Tags", "Volunteer", "Shirt size"], ["Bo Phone", at(kept), "218-555-0444", "Choir", "Yes", "M"]]);
    const mid = await read(kept), m = await merge(kept, gone); await undo(tok, file); const n = await read(kept);
    ok("§8 … and the phone, tag, role and custom field both records held", !!mid.phone && m.status === 201 && !!n.phone && /Choir/.test(n.tags) && n.person_types.includes("volunteer") && (n.custom_fields || {})[shirt] === "M", [mid.phone, m.status, n.phone, n.tags, n.person_types, n.custom_fields]);
    const k2 = await person("d95_b5", "Bix Split"), g2 = await person("d95_b5x", "Bix Split", { phone: "218-555-0445" });
    const f2 = await one(k2, "Bix Split", "Phone", "218-555-0445"), m2 = await merge(k2, g2), um = await api("POST", `/data-health/merges/${m2.body.mergeId}/undo`, tok, {});
    await undo(tok, f2);
    ok("§8 … but a merge that was undone leaves nothing behind: the file's phone comes off", um.status === 200 && !(await read(k2)).phone && !!(await read(g2)).phone, [um.status, um.body, (await read(k2)).phone]);
  }
  { // older imports
    const older = async (id, before) => { if (hasTable) { await q(`DELETE FROM import_person_changes WHERE import_id=$1`, [id]);
      await q(`UPDATE imports SET keeps_people=NULL, summary_json=summary_json || $2::jsonb WHERE id=$1`, [id, JSON.stringify({ householdAssigned: [], sustainerFlagged: [], personChanges: before, customValuesSet: [] })]); } };
    const c = await person("d95_c1", "Cam Legacy"), f = await sheet(tok, "c1.csv", [["Name", "Email", "Phone", "Do Not Call"], ["Cam Legacy", at(c), "218-555-0201", "Yes"]]);
    await older(f, [{ id: c, before: { phone: null, do_not_call: false } }]);
    await api("PATCH", `/donors/${c}/contact`, tok, { phone: "218-555-0888" }); await q(`DELETE FROM person_changes WHERE donor_id=$1`, [c]);
    const say = await preview(tok, f), end = await undo(tok, f), n = await read(c);
    ok("§8 an older import History says nothing about: her corrected phone stays, and Undo says so", /0888/.test(n.phone || "") && n.do_not_call === true && /1 person has details/.test(say) && /Cam Legacy \(phone\)/.test(end), [n.phone, n.do_not_call, say, end]);
    const d = await person("d95_c2", "Cy Legacy"), col = ["Do Not Email", "Do Not Contact", "Do Not Mail", "Do Not Call", "Deceased"], key = ["do_not_email", "do_not_contact", "do_not_mail", "do_not_call", "deceased"];
    const g = await sheet(tok, "c2.csv", [["Name", "Email", ...col, "Unsubscribed"], ["Cy Legacy", at(d), "Yes", "Yes", "Yes", "Yes", "Yes", "Yes"]]);
    const mid = await read(d), listed = async () => (await q(`SELECT 1 FROM email_suppressions WHERE org_id=$1 AND LOWER(email)=$2`, [ORG, at(d)])).length;
    const was = await listed(); await older(g, [{ id: d, before: Object.fromEntries(key.map(k => [k, false])) }]);
    const endG = await undo(tok, g), nD = await read(d);
    ok("§8 an older import's do-not marks and deceased all stay on, and so does its line on the do-not-email list", key.every(k => mid[k] === true && nD[k] === true) && was === 1 && (await listed()) === 1 && /stay on/.test(endG), [key.map(k => [k, mid[k], nD[k]]), was, await listed(), endG]);
  }
  { // another file says it too, at every door
    const a = await person("d95_n1", "Dee Notes"), f = await one(a, "Dee Notes", "Do Not Call");
    const nb = { importId: "imp_f95n" + testNow().toString(36), fileName: "n.csv", headers: ["Name", "Email", "Date", "Type", "Note"], rows: [{ Name: "Dee Notes", Email: at(a), Date: "2024-02-02", Type: "Note", Note: "Please do not call. Email only, no calls." }] };
    const np = await api("POST", "/history-import/preview", tok, nb), nc = await api("POST", "/history-import/commit", tok, { ...nb, mapping: np.body.mapping, confirmFlags: [] });
    await undo(tok, f);
    ok("§8 a notes file that says no calls as well keeps the mark when the first file is undone", nc.status === 200 && (np.body.prefs || []).some(p => p.already) && (await read(a)).do_not_call === true, [nc.status, np.body.prefs]);
    const c = await person("d95_n3", "Wes Workbook"), h = await one(c, "Wes Workbook", "Do Not Mail");
    await workbook(tok, "imp_f95o" + testNow().toString(36), [{ name: "Wes Workbook", email: at(c), doNotMail: true }]); await undo(tok, h);
    ok("§8 … and so does a workbook that says it", (await read(c)).do_not_mail === true);
    const b = await person("d95_n2", "Dot Deceased"), wasB = await read(b), x = await one(b, "Dot Deceased", "Deceased"), y = await one(b, "Dot Deceased", "Deceased", "Yes", "Ely");
    await undo(tok, x); const mid = (await read(b)).deceased; await undo(tok, y);
    ok("§8 deceased said by a second file stays when the first is undone, and undoing both leaves neither", mid === true && !differs(wasB, await read(b)).length, [mid, differs(wasB, await read(b))]);
  }
  if (hasTable) { // an undo that stopped after it had put people back
    const a = await person("d95_g1", "Gil Halfway"), b = await person("d95_g2", "Gia Halfway");
    const file = rows => sheet(tok, "g" + rows.length + ".csv", [["Name", "Email", "Phone"], ...rows]), ga = ["Gil Halfway", at(a), "218-555-0700"], gb = ["Gia Halfway", at(b), "218-555-0701"];
    const f = await file([ga, gb]), PEOPLE = require("../server/core/importPeople"), DB = require("../db");
    await PEOPLE.putBack(DB, ORG, await PEOPLE.source(DB.query, ORG, (await DB.query("SELECT * FROM imports WHERE id=?", [f]))[0]));
    await q(`UPDATE imports SET undo_state='{"status":"failed","removed":{}}'::jsonb WHERE id=$1`, [f]);
    const mid = [(await read(a)).phone, (await read(b)).phone];
    await api("PATCH", `/donors/${a}/contact`, tok, { phone: "218-555-0700" }); await file([gb]);
    const end = await undo(tok, f);
    ok("§8 an undo stopped, she typed the same phone back or imported it again, and it finished: both stay", !mid[0] && !mid[1] && !!(await read(a)).phone && !!(await read(b)).phone, [mid, (await read(a)).phone, (await read(b)).phone, end]);
  } else ok("§8 an undo stopped, she typed the same phone back or imported it again, and it finished: both stay", false, "main keeps nothing");
  { // the roles
    const e = await person("d95_e1", "Eve Hours"), vf = await api("POST", "/volunteer-hub/import", tok, { filename: "v.csv", headers: ["Name", "Email"], rows: [{ Name: "Eve Hours", Email: at(e) }] });
    const hrs = await api("POST", `/donors/${e}/volunteer-hours`, tok, { hours: 3, date: today, activity: "Pantry", task: "Pantry" });
    await api("POST", `/volunteer-hub/import/${vf.body.importId}/undo`, tok, {});
    ok("§8 hours logged by hand since keep them a volunteer", hrs.status < 300 && (await read(e)).person_types.includes("volunteer"), [vf.status, hrs.status, (await read(e)).person_types]);
    const s2 = await person("d95_f1", "Fay Setaside", { person_types: '["volunteer"]' });
    const f = await sheet(tok, "f.csv", [["Name", "Email", "Gift Amount", "Gift Date"], ["Fay Setaside", at(s2), "35.00", "3/14/2O25"], ["Otto Two", "otto2@new.test", "20.00", "2025-04-02"]], { unreadableDates: "skip" });
    if (hasTable) await require("../server/core/importPeople").snapshot(require("../db").query, ORG, f, [s2]);   // what the file's own background job does first
    await q(`UPDATE donors SET person_types='["volunteer","staff"]' WHERE id=$1`, [s2]);
    const js = (await q(`SELECT summary_json AS s FROM imports WHERE id=$1`, [f]))[0].s, rows = ((typeof js === "string" ? JSON.parse(js) : js).aside || []).map(x => ({ sheet: x.sheet, line: x.line }));
    const fx = await api("POST", `/imports/${f}/set-aside/fix`, tok, { rows }), mid = (await read(s2)).person_types; await undo(tok, f);
    ok("§8 a role she added before the file's gift made them a donor stays, and donor comes off", fx.status === 201 && mid.includes("donor") && JSON.stringify((await read(s2)).person_types) === '["volunteer","staff"]', [fx.status, mid, (await read(s2)).person_types]);
  }

  // ── §7 PICKED UP HALF WAY, AND MANY ─────────────────────────────────────
  const M = []; for (let i = 0; i < 17; i++) M.push(await person("d95_m_" + String(i).padStart(2, "0"), `Many ${String.fromCharCode(65 + i)} Person`));
  const fM = await sheet(tok, "many.csv", [["Name", "Email", "Phone"], ...M.map((id, i) => [`Many ${String.fromCharCode(65 + i)} Person`, id + "@already.test", `218-555-06${String(i).padStart(2, "0")}`])]);
  await q(`UPDATE donors SET phone='218-555-0999' WHERE id=ANY($1)`, [M]);
  const sayM = await preview(tok, fM);
  await q(`UPDATE imports SET undo_state='{"status":"failed","removed":{}}'::jsonb WHERE id=$1`, [fM]);   // an undo that stopped, picked up again
  const endM = await undo(tok, fM);
  ok("§7 five are named, then how many more, and the confirm counts the same", /17 people have details changed since the import\. Undo leaves/.test(sayM) && /17 people have details changed since the import, and those stay: (Many [A-E] Person \(phone\), ){4}Many E Person \(phone\) and 12 more\. Nothing was sent\.$/.test(endM), [sayM, endM]);
  ok("§7 an undone import keeps no copy of anybody's details", hasTable && !(await q(`SELECT 1 FROM import_person_changes c JOIN imports i ON i.id=c.import_id WHERE c.org_id=$1 AND i.reversed_at IS NOT NULL LIMIT 1`, [ORG])).length);
  const agree = await assertSurfacesAgree(ORG, { token: tok, soft: true, label: "after the undos" });
  ok("§7 every screen says the same numbers after them all", agree.ok !== false && !(agree.diffs || []).length, agree.diffs);

  // ── §9 FIX-319: WHO THE FILE MADE AND UNDO KEEPS, AND A DECEASED MARK THAT STAYS ──
  const fK = await sheet(tok, "new people.csv", [["Name", "Email", "Deceased"], ["Kit Kept", "kit@new.test", "Yes"], ["Lou Living", "lou@new.test", ""]]);
  const made = async email => (await q(`SELECT id, deceased, deleted_at FROM donors WHERE org_id=$1 AND email=$2`, [ORG, email]))[0];
  const kit = await made("kit@new.test"), lou = await made("lou@new.test");
  for (const d of [kit, lou]) await api("POST", `/donors/${d.id}/interactions`, tok, { type: "note", note: "Sent the family a card." });
  await api("POST", `/donors/${lou.id}/deceased`, tok, {});   // her own mark, after the import
  await api("PUT", `/donors/${lou.id}`, tok, { name: "Lou Living", deceased: false });
  const ifMoved = (await api("GET", `/imports/${fK}/undo-preview`, tok)).body.sentenceIfMoved || "";
  ok("§9 moving them too, the confirm counts both and says nobody is kept or stays marked", /^Undo removes 2 people/.test(ifMoved) && !/keeps|stays/.test(ifMoved), ifMoved);
  const sayK = await preview(tok, fK), endK = await undo(tok, fK);
  const stays = "Kit Kept stays marked deceased, as the file said. If that's wrong, open Kit Kept's page and choose Undo: they're not deceased.";
  ok("§9 the confirm removes nobody it keeps, and names them and why", !/removes \d+ (person|people)/.test(sayK) && /Undo keeps 2 people with activity since the import: Kit Kept \(a note was added [A-Z][a-z]{2} \d+\); Lou Living \(/.test(sayK), sayK);
  ok("§9 the confirm and the result both say the file's mark stays, and only that one", sayK.includes(stays) && endK.includes(stays) && !/Lou Living[^.]*stays? marked/.test(sayK + endK), [sayK, endK]);
  ok("§9 the result does not say nothing was left, and the mark is still on", !/Nothing it wrote was left/.test(endK) && /^Undone, except 2 people you kept/.test(endK) && (await made("kit@new.test")).deceased === true && !(await made("kit@new.test")).deleted_at, endK);

  await closeDb();
  summary();
})().catch(async e => { console.error(e); try { await closeDb(); } catch { /* closing */ } process.exit(1); });
