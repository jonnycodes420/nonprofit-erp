// tests/honor1-import-person.test.js · HONOR-1. AN IMPORT NEVER OVERRIDES A PERSON.
// battery: parts HONOR1_PART=1to4,5and6,7,8
// Three parts since FIX-138 and FIX-152 landed five minutes apart: together they took it from about 2 minutes to over 5, and the
// 6 minute limit from its old time stopped it partway. With no HONOR1_PART every section runs, as before.
// Guards donor data and email: what a file says about a person (deceased, do not contact, a soft credit) lands on
// that person, and a gift ID Steward has ever seen stays known, even after its import is undone. The fleet's own
// file shapes, with made-up names, through the calls the import screen makes (/sheet-import/understand, /commit,
// /imports/:id/reverse).
//
//   §1 deceased and do not contact (W-1201-Imports-01): a Deceased column and the notes "passed away last spring"
//      and "Asked not to be contacted" are each one grouped question, ticked by default; the default marks them,
//      the one send gate (donorMailDecision) then refuses them; "Leave them as they are" leaves them; on a person
//      already here an import only adds a flag, never clears one.
//   §2 a standalone soft credit (W-1201-Imports-02): a soft-credit row whose gift is already in Steward attaches
//      to it, never money; one with no gift is set aside in plain words and makes no $0 contact; Undo removes the
//      credit and leaves the gift.
//   §3 a gift ID after an undo (W-1201-Imports-03): undo keeps the ID's record; the same ID at $999 is "changed",
//      with the original amount and the undo said; the same ID at the same amount lands again.
//   §4 a soft-credit column with the credited person's email (FIX-66 F5, tests/fleet/fixtures/w14-soft-credit.csv):
//      the preview shows each credit as a line under its gift, never a new person; the credit lands on the person
//      already in Steward, by email even when the file spells the name another way; no $0 contact is made, the email
//      is no custom field on the giver; Undo's header counts the credits and Undo removes them.
//   §5 who died (FIX-144): a note about a husband, a mother or a past board chair marks nobody; a row marks only the person it
//      names, never a wife found by a shared email (FIX-152: her husband is his own person, with his own mark), and a row for two people marks neither. The question, the button and the
//      database agree; each row it wasn't sure about is a line on the person's timeline, and Undo takes marks, lines and people;
//      the send gate still lets the widow's mail go; the repair and the count of old mistakes read notes by the same rule.
//   §6 what a "do not" column means (FIX-153): each header and cell of the brief's table sets exactly the mark it names, on somebody new
//      and somebody already here, and the question, the button, the database and the workbook screen agree; two columns are both read; a
//      cell nobody could read is listed with its row; Undo and "Leave them as they are"; an appeal leaves the do-not-ask person out and a
//      newsletter reaches them; her own answer for the column stands; the script for earlier imports only adds.
//   §7 two people who share an email (FIX-152; the checks are in tests/lib/sharedEmailChecks.js): the names decide. One person's names join,
//      a close pair is asked about with Same person suggested, and anybody else is their own person, with their own gift, mark and phone, in both
//      row orders, against Steward, and on the workbook screen. The screen, the button and the database count the same people. A gift an
//      older import put on somebody else's record stays there and its row says so. "Mrs. John" and "Mr. John" stay two across files, because the
//      name is kept as written; somebody imported before that is never marked by a "Mr." row. The read-only list prints no name.
//      A greeting column ("Mr.", "Dear Mrs. Kerr") tells two people apart too, and is never used for who died (FIX-307).
//   §8 rows with only an email and a "do not" (FIX-189; the checks are in tests/lib/fix189Checks.js): everybody with the email is marked, an
//      email nobody has is remembered, whoever turns up with it later starts marked, and Undo takes back both. A client is never named, a mark
//      taken off since stays off, another organization is never touched, and a remembered address gets no campaign.
//   Each step ends on the truth check (assertSurfacesAgree).
//
// HOW IT GOES RED (each planted and seen red, 1 Dec):
//   §1 ignore the deceased column: in shared/importPersonFlags.js make `col` always null (Orla imports with no flag,
//      and the gate lets her mail through).
//   §2 create the $0 contact: in server/imports/softCreditsHeld.js make `leave` an empty list (Kit Varley is made).
//   §4 (FIX-66, 18 Dec) run against origin/main: "Soft Credit Email" is kept as a custom field on the giver and
//      "Okafor, Daniel" is made a new $0 contact beside Dan Okafor, so §4 is red; with the fix it is green.
//   §5 (FIX-144, 28 Dec) run against origin/main: every person in LIVING below is marked deceased. Three faults planted on the fix:
//      (a) in shared/sheetRead/deaths.js keepDeath, drop the noteSaysDonorDied test: "Husband passed away" marks the donor;
//      (b) in server/imports/personMarks.js placeDeaths, pass `here: () => null`: Bob's row marks Alice, already in Steward;
//      (c) in deaths.js settleDeath, make `why` ignore d.named.two and twoHere: Tom and Mary are both marked.
//   §6 (FIX-153, 28 Dec) run against origin/main: red. Three faults planted on the fix: (a) move the doNotSolicit headers into doNotContact in
//      shared/doNotWords.js; (b) in readDoNot there, answer `unread` for any cell that isn't a yes; (c) empty SAID_TWICE_ROLES in
//      shared/sheetRead/words.js: the second column marks nobody.
//      The review of f2d48d26 (28 Dec): headers with a small ending, "DNS, not DNC", "Do not mail and email", "Yes please", and the
//      people on the script's list A whose kept field says do not contact. Run against f2d48d26, 4 checks fail.
//   §7 (FIX-152, 29 Dec) run against origin/main: 28 of its checks are red. Four faults planted on the fix, each seen red:
//      (a) in shared/sheetRead/oneEmail.js make atOneEmail answer "same" for any two names: everybody at an email is one person;
//      (b) in server/imports/sameEmail.js place, take the oldest record at the email: his gift lands on her;
//      (c) in shared/sheetRead/plan.js drop who.name from the gift's key (sig): every key an older import made changes, so every old file would come in twice;
//      (d) in routes/sheetImport.js save null for file_name_as_written: the next file's "Mr. John, Deceased" meets Mrs. John.
//      FIX-307's greetings (2 Jan): run against origin/main, 10 checks are red. Two faults planted: (e) in plan.js writtenAs, drop named.greeted;
//      (f) in shared/sheetRead/deaths.js, let `both` read GREETING_HDR_RE: "Mr. and Mrs." beside a Deceased column marks nobody.
//   §8 (FIX-189, 2 Jan) run against origin/main: 31 checks are red. Four faults planted, each seen red: (a) in shared/sheetRead/plan.js, never let a
//      row with no name say anything; (b) in server/imports/addressMarks.js, mark only the first person with an email; (c) in the trigger
//      (server/db/changes/2027-01-02-fix189.js), look a remembered email up without the organization; (d) leave remembered emails on Undo.
//      The separate review (ddb06482): a state is never a mark, each list in a workbook has its own answer, somebody added while the file is
//      being saved is marked, and a row's ID says whose it is in either order. Run against ddb06482, 13 checks are red. One fault planted on
//      the fix: in the same trigger, ignore a mark taken off since (off_since), and somebody staff just cleared is marked again.
//   §3 drop the ID record on undo: in server/imports/giftIdLedger.js markUndone, DELETE the import's rows instead
//      (the $999 file asks nothing).
"use strict";
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb, mailTypesOn } = require("./helpers");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");
const sharedEmails = require("./lib/sharedEmailChecks");
const onlyEmails = require("./lib/fix189Checks");

const PASSWORD = "honorone12345";
const grid = text => text.trim().split("\n").map(l => l.split(","));
const sheet = (fileName, text, answers = {}) => ({ fileName, sheets: [{ name: "Sheet1", grid: grid(text) }], answers });
const one = async (sql, args) => (await q(sql, args))[0];
const cents = v => Math.round(Number(v || 0) * 100);

async function freshOrg(id, name) {
  const all = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 5; pass++) {
    for (const t of all) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [id]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [id]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,$2,$3,1,'active','team','America/New_York')`, [id, name, id.replace(/_/g, "-")]);
  const email = `${id}@test.local`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Hollis Tester','admin')`, ["u_" + id, id, email, bcrypt.hashSync(PASSWORD, 4)]);
  return login(email, PASSWORD);
}
async function commit(tok, body, importId) {
  const r = await api("POST", "/sheet-import/commit", tok, { ...body, importId });
  if (r.status !== 201) throw new Error(`commit ${importId}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body;
}
async function undo(tok, importId) {
  const r = await api("POST", `/imports/${encodeURIComponent(importId)}/reverse`, tok, {});
  if (r.status !== 200) throw new Error(`undo ${importId}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body;
}
async function agree(org, tok, step) {
  try { await assertSurfacesAgree(org, { token: tok, step }); ok(`${step}: the truth check agrees`, true); }
  catch (e) { ok(`${step}: the truth check agrees`, false, String(e.message).slice(0, 600)); }
}
let EM = null, fault = null;   // fault: a read the next checks want to fail (§8)
function gate(f) {
  if (f !== undefined) fault = f;
  if (EM) return EM;
  EM = require("../routes/email");
  EM.mount({ isBlockedAddress: require("../server/mail/mailBlock").isBlockedAddress, orgMailGateCache: new Map(),
    query: (sql, args = []) => { const bad = fault && fault(sql, args); if (bad) return bad; let i = 0; return q(sql.replace(/\?/g, () => "$" + (++i)), args); } });
  return EM;
}

// ── §1 deceased and do not contact ──────────────────────────────────────────
async function flags() {
  const ORG = "org_honor1_flags";
  const tok = await freshOrg(ORG, "Honor One Flags");
  // already here: Wendell, marked Do not contact by hand; the file's own "DNC" column says No for him
  await q(`INSERT INTO donors (id, org_id, name, email, do_not_contact, created_by, created_by_name) VALUES ('d_honor1_wendell', $1, 'Wendell Ashcombe', 'wendell@honor1.test', true, 'u_${ORG}', 'Hollis Tester')`, [ORG]);
  const FILE = `Name,Email,Amount,Date,Deceased,DNC,Notes
Orla Pennywhistle,orla@honor1.test,100,2026-03-01,Yes,,
Bram Tuckett,bram@honor1.test,50,2026-04-01,,,passed away last spring
Celia Marchbank,celia@honor1.test,75,2026-05-01,,,Asked not to be contacted
Dov Hartree,dov@honor1.test,20,2026-06-01,,,
Wendell Ashcombe,wendell@honor1.test,30,2026-06-02,,No,`;
  const u = (await api("POST", "/sheet-import/understand", tok, sheet("donors.csv", FILE))).body;
  const qd = (u.questions || []).find(x => x.id === "personFlag:deceased"), qc = (u.questions || []).find(x => x.id === "personFlag:doNotContact");
  ok("§1 'Deceased' and 'passed away' are one question: '2 people are marked deceased in this file. Mark them deceased in Steward?', ticked by default",
    qd && qd.text === "2 people are marked deceased in this file. Mark them deceased in Steward?" && qd.default === "yes" && qd.answer === "yes"
      && qd.rows.some(r => r.name === "Orla Pennywhistle" && !r.fromNote) && qd.rows.some(r => r.name === "Bram Tuckett" && r.fromNote && r.note === "passed away last spring"), JSON.stringify(qd));
  ok("§1 'Asked not to be contacted' is asked too, and the note is listed with its row (never applied unseen)",
    qc && qc.count === 1 && qc.rows[0].name === "Celia Marchbank" && qc.rows[0].line === 4 && qc.default === "yes", JSON.stringify(qc));
  // "Leave them as they are" first: nothing is set
  const no = await commit(tok, sheet("donors.csv", FILE, { "personFlag:deceased": "no", "personFlag:doNotContact": "no" }), "imp_honor1_flags_no");
  const none = await q(`SELECT name FROM donors WHERE org_id=$1 AND (deceased OR (do_not_contact AND id <> 'd_honor1_wendell'))`, [ORG]);
  ok("§1 'Leave them as they are' leaves them", none.length === 0, none);
  await undo(tok, no.importId || "imp_honor1_flags_no");
  // the default: ticked
  const yes = await commit(tok, sheet("donors.csv", FILE), "imp_honor1_flags_yes");
  const by = Object.fromEntries((await q(`SELECT name, deceased, do_not_contact FROM donors WHERE org_id=$1 AND deleted_at IS NULL`, [ORG])).map(r => [r.name, r]));
  ok("§1 the default marks Orla (column) and Bram (note) deceased, Celia Do not contact, Dov nothing",
    by["Orla Pennywhistle"].deceased && by["Bram Tuckett"].deceased && by["Celia Marchbank"].do_not_contact && !by["Celia Marchbank"].deceased && !by["Dov Hartree"].deceased && !by["Dov Hartree"].do_not_contact, by);
  ok("§1 an import only adds a flag: Wendell stays Do not contact though his row says No", by["Wendell Ashcombe"].do_not_contact === true, by["Wendell Ashcombe"]);
  ok("§1 the button said it", /2 deceased/.test(yes.button || "") && /1 do not contact/.test(yes.button || ""), yes.button);
  await q(`UPDATE orgs SET emails_enabled = true, onboarded_at = NOW() WHERE id = $1`, [ORG]);
  await mailTypesOn(ORG, "everyone");
  const G = gate();
  const wrong = [];
  // deceased: every kind of donor mail (people1-deceased reads the same policy); do not contact: every send, campaign and automatic email
  const ALL = ["campaign", "sequence", "workflow", "milestone", "pledge_reminder", "receipt", "year_end", "recurring_change", "card_expiring", "auction_winner", "gift_unfinished"];
  const AUTO = ["campaign", "sequence", "workflow", "milestone", "pledge_reminder"];
  for (const [who, why, kinds] of [["orla@honor1.test", "deceased", ALL], ["bram@honor1.test", "deceased", ALL], ["celia@honor1.test", "do_not_contact", AUTO]]) {
    for (const kind of kinds) {
      const d = await G.donorMailDecision(kind, who, ORG, null).catch(e => ({ send: true, reason: e.message }));
      if (d.send !== false || d.reason !== why) wrong.push([kind, who, d]);
    }
  }
  const dov = await G.donorMailDecision("campaign", "dov@honor1.test", ORG, null);
  ok("§1 the one send gate refuses the imported deceased and do-not-contact people for every send, campaign and automatic email", wrong.length === 0, wrong.slice(0, 4));
  ok("§1 (the gate is live: Dov may be sent a campaign)", dov.send === true, dov);
  await agree(ORG, tok, "§1 after the import");
}

// ── §2 a standalone soft credit ─────────────────────────────────────────────
async function softCredits() {
  const ORG = "org_honor1_soft";
  const tok = await freshOrg(ORG, "Honor One Soft");
  await commit(tok, sheet("gifts.csv", `Name,Email,Amount,Date,Gift ID
Hale Foundation,grants@halefdn.test,500,2026-03-03,HF-1
Pim Ostrander,pim@honor1.test,40,2026-03-04,PO-1`), "imp_honor1_gifts");
  const CREDITS = sheet("credits.csv", `Name,Email,Amount,Date,Type
Juno Ashgrove,juno@honor1.test,500,2026-03-03,Soft Credit
Kit Varley,kit@honor1.test,700,2026-03-09,Soft Credit
Lark Penhallow,lark@honor1.test,40,2026-03-04,soft_credit`);
  const u = (await api("POST", "/sheet-import/understand", tok, CREDITS)).body;
  ok("§2 the soft credit with no gift anywhere is set aside in plain words",
    (u.aside || []).length === 1 && u.aside[0].reason === "No gift in Steward matches this soft credit: $700 on Mar 9, 2026, credited to Kit Varley. Add the ID of the gift it credits, or the donor, date and amount of that gift", JSON.stringify(u.aside));
  const c = await commit(tok, CREDITS, "imp_honor1_credits");
  const sc = await q(`SELECT d.name AS credited, g.external_id AS gift, s.amount::text AS amount FROM gift_soft_credits s JOIN donors d ON d.id=s.donor_id JOIN gifts g ON g.id=s.gift_id WHERE s.org_id=$1 ORDER BY 1`, [ORG]);
  ok("§2 Juno's and Lark's credits attach to the gifts already in Steward (by date, amount and someone else's gift)",
    sc.length === 2 && sc[0].credited === "Juno Ashgrove" && sc[0].gift === "HF-1" && cents(sc[0].amount) === 50000 && sc[1].credited === "Lark Penhallow" && sc[1].gift === "PO-1", sc);
  const kit = await q(`SELECT id FROM donors WHERE org_id=$1 AND name='Kit Varley'`, [ORG]);
  ok("§2 Kit Varley is not made a $0 contact because of a credit with no gift", kit.length === 0, kit);
  const life = Object.fromEntries((await q(`SELECT name, total_giving::text AS t FROM donors WHERE org_id=$1`, [ORG])).map(r => [r.name, cents(r.t)]));
  const sum = await one(`SELECT COALESCE(SUM(amount),0)::text AS s FROM gifts WHERE org_id=$1`, [ORG]);
  ok("§2 a soft credit is never money: Juno's Lifetime $0, Hale's $500, Steward holds $540", life["Juno Ashgrove"] === 0 && life["Hale Foundation"] === 50000 && cents(sum.s) === 54000, [life, sum]);
  await agree(ORG, tok, "§2 after the credits");
  await undo(tok, c.importId || "imp_honor1_credits");
  const left = await one(`SELECT (SELECT COUNT(*) FROM gift_soft_credits WHERE org_id=$1)::int sc, (SELECT COUNT(*) FROM gifts WHERE org_id=$1)::int g`, [ORG]);
  ok("§2 Undo takes the credits it put on gifts already here, and leaves the gifts", left.sc === 0 && left.g === 2, left);
  await agree(ORG, tok, "§2 after the undo");
  // FIX-73 item 5 (fleet W220): one row, the donor and the soft_credit the same person. Red on main: a $45 gift.
  const OWN = sheet("fleet-w220-softcredit.csv", `donor,email,amount,date,soft_credit
Solo Credenza,solo@honor1.test,45,2026-03-10,Solo Credenza`);
  const o = (await api("POST", "/sheet-import/understand", tok, OWN)).body;
  ok("§2 a lone row that credits its own person is set aside in plain words on the preview",
    (o.gifts || []).length === 0 && (o.aside || []).length === 1 && o.softAsideSentence === "1 soft credit has no gift to credit. It wasn't added.", [o.softAsideSentence, o.aside, (o.gifts || []).length]);
  await api("POST", "/sheet-import/commit", tok, { ...OWN, importId: "imp_honor1_own" });
  const after = await one(`SELECT (SELECT COUNT(*) FROM gifts WHERE org_id=$1)::int g, (SELECT COUNT(*) FROM donors WHERE org_id=$1 AND name='Solo Credenza' AND deleted_at IS NULL)::int d`, [ORG]);
  ok("§2 … and importing it writes no gift and no $0 contact", after.g === 2 && after.d === 0, after);
  await agree(ORG, tok, "§2 after a soft credit with no gift");
  // FIX-83: a "Soft Credit" column that holds the dollars, with no other amount in the file. Red on main: the column was
  // read as a name, the file as a list of people, and Tansy was made a $0 contact.
  const DOLLARS = sheet("soft-dollars.csv", `Name,Email,Date,Soft Credit
Tansy Orrell,tansy@honor1.test,2026-03-11,$615.00`);
  const ds = (await api("POST", "/sheet-import/understand", tok, DOLLARS)).body;
  ok("§2 a lone row whose Soft Credit column holds dollars is set aside as a soft credit, never a person",
    (ds.gifts || []).length === 0 && (ds.aside || []).length === 1 && /soft credit/.test(ds.aside[0].reason) && /\$615/.test(ds.aside[0].reason), [ds.aside, (ds.gifts || []).length]);
  await api("POST", "/sheet-import/commit", tok, { ...DOLLARS, importId: "imp_honor1_dollars" });
  const tansy = await q(`SELECT id FROM donors WHERE org_id=$1 AND name='Tansy Orrell'`, [ORG]);
  ok("§2 … and importing it makes no $0 contact", tansy.length === 0, tansy);
  // FIX-76 item 4 (fleet, every build): a plain row that is only a soft credit, naming the hard gift it credits by the
  // file's own headers, lands as a soft credit on that gift and adds no dollars. Red on main: "Credit Type: Soft" and
  // "Soft Credit Amount" rows were each read as a gift of their own, and "Hard Credit Donor" was a column nobody read.
  await commit(tok, sheet("twin-day.csv", `Name,Email,Amount,Date,Gift ID
Orrin Tamsworth,orrin@honor1.test,250,2026-04-02,OT-1
Wren Halloway,wren@honor1.test,250,2026-04-02,WH-1`), "imp_honor1_twinday");
  const before76 = await one(`SELECT COALESCE(SUM(amount),0)::text AS s, COUNT(*)::int AS n FROM gifts WHERE org_id=$1`, [ORG]);
  const BY_ID = sheet("credit-by-id.csv", `Name,Email,Amount,Date,Credit Type,Original Gift ID
Ivy Brannock,ivy@honor1.test,250,2026-04-02,Soft,WH-1`);
  const BY_DONOR = sheet("credit-by-donor.csv", `Name,Email,Soft Credit Amount,Date,Hard Credit Donor
Moss Calder,moss@honor1.test,250,2026-04-02,Orrin Tamsworth
Nell Quayle,nell@honor1.test,90,2026-04-02,Orrin Tamsworth`);
  const ui = (await api("POST", "/sheet-import/understand", tok, BY_ID)).body, ud = (await api("POST", "/sheet-import/understand", tok, BY_DONOR)).body;
  ok("§2 FIX-76 a soft-credit row is never a gift on the preview: no gift, no dollars, on either file",
    (ui.gifts || []).length === 0 && (ud.gifts || []).length === 0 && !(ui.counts || {}).giftCents && !(ud.counts || {}).giftCents, [ui.counts, ud.counts, (ud.gifts || []).length]);
  ok("§2 FIX-76 the one that names no matching gift is set aside with the reason and what to add",
    (ud.aside || []).length === 1 && /^No gift in Steward matches this soft credit: \$90 on Apr 2, 2026, credited to Nell Quayle\. Add the ID of the gift it credits/.test(ud.aside[0].reason), ud.aside);
  const ci = await commit(tok, BY_ID, "imp_honor1_by_id"), cd = await commit(tok, BY_DONOR, "imp_honor1_by_donor");
  const sc76 = await q(`SELECT d.name AS credited, g.external_id AS gift, s.amount::text AS amount FROM gift_soft_credits s JOIN donors d ON d.id=s.donor_id JOIN gifts g ON g.id=s.gift_id
                         WHERE s.org_id=$1 AND d.name IN ('Ivy Brannock','Moss Calder','Nell Quayle') ORDER BY 1`, [ORG]);
  ok("§2 FIX-76 each lands as a soft credit on the gift it names: Ivy on WH-1 by its ID, Moss on Orrin's gift of that day (two $250 gifts that day)",
    sc76.length === 2 && sc76[0].credited === "Ivy Brannock" && sc76[0].gift === "WH-1" && sc76[1].credited === "Moss Calder" && sc76[1].gift === "OT-1" && cents(sc76[1].amount) === 25000, sc76);
  const after76 = await one(`SELECT COALESCE(SUM(amount),0)::text AS s, COUNT(*)::int AS n FROM gifts WHERE org_id=$1`, [ORG]);
  const life76 = Object.fromEntries((await q(`SELECT name, total_giving::text AS t FROM donors WHERE org_id=$1`, [ORG])).map(r => [r.name, cents(r.t)]));
  ok("§2 FIX-76 and adds no dollars: the same gifts and sum, Ivy's and Moss's Lifetime $0, Nell not made a contact",
    after76.n === before76.n && after76.s === before76.s && life76["Ivy Brannock"] === 0 && life76["Moss Calder"] === 0 && !("Nell Quayle" in life76), { before76, after76, life76 });
  await agree(ORG, tok, "§2 FIX-76 after the credits that name their gift");
  await undo(tok, cd.importId || "imp_honor1_by_donor"); await undo(tok, ci.importId || "imp_honor1_by_id");
  const gone76 = await one(`SELECT COUNT(*)::int AS n FROM gift_soft_credits s JOIN donors d ON d.id=s.donor_id WHERE s.org_id=$1 AND d.name IN ('Ivy Brannock','Moss Calder')`, [ORG]);
  ok("§2 FIX-76 Undo takes both credits off and leaves the gifts", gone76.n === 0 && (await one(`SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1`, [ORG])).n === before76.n, gone76);
  await agree(ORG, tok, "§2 FIX-76 after the undo");
  // FIX-257: a credit's row has no anonymous mark of its own. What it says goes on the note of the gift it credits, once, and off again
  const noteOf = async () => (await one(`SELECT notes, anonymous FROM gifts WHERE org_id=$1 AND external_id='WH-1'`, [ORG])), was = await noteOf(), WORDS = "A soft credit on this gift says Is Anonymous?: Yes";
  const quiet = n => sheet(`quiet ${n}.csv`, `Name,Email,Date,Amount,Gift Type,Gift ID,Parent Gift ID,Is Anonymous?\nIvy Brannock,ivy.b@honor1.test,2026-06-0${n},25,Soft Credit,Q-${n},WH-1,Yes`);
  const q1 = await commit(tok, quiet(1), "imp_honor1_quiet_1"), on1 = await noteOf(), q2 = await commit(tok, quiet(2), "imp_honor1_quiet_2"), on2 = await noteOf();
  ok("§2 FIX-257 a soft credit that says anonymous puts the words on the gift already in Steward, once, and doesn't mark it", on1.notes === [was.notes, WORDS].filter(Boolean).join(". ") && on2.notes === on1.notes && !on2.anonymous, { was, on1, on2 });
  await undo(tok, q2.importId || "imp_honor1_quiet_2"); await undo(tok, q1.importId || "imp_honor1_quiet_1");
  ok("§2 FIX-257 and Undo leaves the gift's note as it was", (await noteOf()).notes === was.notes, [was, await noteOf()]);
}

// ── §3 a gift ID after an undo ──────────────────────────────────────────────
async function giftIds() {
  const ORG = "org_honor1_ids";
  const tok = await freshOrg(ORG, "Honor One IDs");
  const AT = amount => sheet("ids.csv", `Name,Email,Amount,Date,Gift ID
Rhea Calloway,rhea@honor1.test,${amount},2026-11-30,ST-001
Silas Dunmore,silas@honor1.test,60,2026-11-29,ST-002`);
  const first = await commit(tok, AT(250), "imp_honor1_ids_1");
  const kept = await q(`SELECT external_id, amount::text AS amount, undone_at FROM import_gift_ids WHERE org_id=$1 ORDER BY external_id`, [ORG]);
  ok("§3 every gift ID the import wrote is kept, with its amount", kept.length === 2 && kept[0].external_id === "ST-001" && cents(kept[0].amount) === 25000 && !kept[0].undone_at, kept);
  await undo(tok, first.importId || "imp_honor1_ids_1");
  const after = await q(`SELECT external_id, undone_at FROM import_gift_ids WHERE org_id=$1`, [ORG]);
  const gifts = await one(`SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1`, [ORG]);
  ok("§3 Undo removes the gifts, not their record: both IDs are kept and marked undone", gifts.n === 0 && after.length === 2 && after.every(r => r.undone_at), [gifts, after]);
  const u = (await api("POST", "/sheet-import/understand", tok, AT(999))).body;
  const cq = (u.questions || []).find(x => x.id === "changedGifts");
  const day = ((await one(`SELECT TO_CHAR(created_at AT TIME ZONE 'America/New_York', 'Mon FMDD') AS d FROM import_gift_ids WHERE org_id=$1 AND external_id='ST-001'`, [ORG])) || {}).d;
  const want = `This gift ID (ST-001) came in on ${day} at $250 and that import was undone; the file now says $999`;
  ok("§3 ST-001 at $999 is changed since the last import, with the original amount and the undo said", cq && cq.count === 1 && cq.rows[0].sentence === want
    && (u.aside || []).some(a => a.changed && a.changed.undone && a.changed.wasCents === 25000 && a.changed.fileCents === 99900), JSON.stringify([cq && cq.rows, want]));
  const held = await commit(tok, AT(999), "imp_honor1_ids_2");
  const n2 = await q(`SELECT external_id, amount::text AS a FROM gifts WHERE org_id=$1 ORDER BY 1`, [ORG]);
  ok("§3 set aside by default: only ST-002 lands", n2.length === 1 && n2[0].external_id === "ST-002", n2);
  await undo(tok, held.importId || "imp_honor1_ids_2");
  const again = await commit(tok, AT(250), "imp_honor1_ids_3");
  const n3 = await q(`SELECT external_id, amount::text AS a FROM gifts WHERE org_id=$1 ORDER BY 1`, [ORG]);
  ok("§3 the same file at the same amount after an undo imports again as it always did", !(again.aside > 0) && n3.length === 2 && cents(n3[0].a) === 25000, [again.aside, n3]);
  await agree(ORG, tok, "§3 after the re-import");
}

// ── §4 a soft-credit column with the credited person's email (FIX-66 F5) ─────────
const csvGrid = t => t.trim().split("\n").map(l => { const out = []; let cur = "", inQ = false; for (const ch of l) { if (ch === '"') inQ = !inQ; else if (ch === "," && !inQ) { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out; });
async function softCreditEmails() {
  const ORG = "org_honor1_w14";
  const tok = await freshOrg(ORG, "Honor One W14");
  // already here: Mara under the file's own name, Dan under a shorter one than the file's "Okafor, Daniel"
  await q(`INSERT INTO donors (id, org_id, name, email, created_by, created_by_name) VALUES ('d_honor1_mara', $1, 'Mara Ellison', 'mara.ellison@example.org', 'u_${ORG}', 'Hollis Tester'),
             ('d_honor1_dan', $1, 'Dan Okafor', 'dokafor@example.org', 'u_${ORG}', 'Hollis Tester')`, [ORG]);
  const text = require("fs").readFileSync(require("path").join(__dirname, "fleet", "fixtures", "w14-soft-credit.csv"), "utf8");
  const FILE = { fileName: "w14-soft-credit.csv", sheets: [{ name: "Sheet1", grid: csvGrid(text) }], answers: {} };
  const u = (await api("POST", "/sheet-import/understand", tok, FILE)).body;
  const col = (u.columns || []).find(c => c.header === "Soft Credit Email");
  ok("§4 the Soft Credit Email column is the credited person's email, never a custom field", col && col.role === "softCreditEmail" && col.disposition === "mapped", JSON.stringify(col));
  const lines = (u.softCreditLines || []).map(x => [x.line, x.credited, x.status, x.donorId]);
  ok("§4 the preview shows each credit as a line under its gift, on the person already here (Dan by email)",
    JSON.stringify(lines) === JSON.stringify([[2, "Mara Ellison", "matched", "d_honor1_mara"], [4, "Dan Okafor", "matched", "d_honor1_dan"]]), JSON.stringify(u.softCreditLines));
  ok("§4 the credited people are not new people: the button and the People line count the file's three givers",
    u.button && /^Import 3 people \(3 donors\)/.test(u.button.text) && u.peopleLine && u.peopleLine.new === 3 && u.peopleLine.matched === 0 && u.peopleLine.balanced, JSON.stringify([u.button, u.peopleLine]));
  const c = await commit(tok, FILE, "imp_honor1_w14");
  const sc = await q(`SELECT s.donor_id, s.amount::text AS amount, gd.name AS giver FROM gift_soft_credits s JOIN gifts g ON g.id=s.gift_id JOIN donors gd ON gd.id=g.donor_id WHERE s.org_id=$1 ORDER BY 1`, [ORG]);
  ok("§4 the soft credits land on Mara and Dan, at their gifts' amounts",
    sc.length === 2 && sc[0].donor_id === "d_honor1_dan" && cents(sc[0].amount) === 100000 && sc[1].donor_id === "d_honor1_mara" && cents(sc[1].amount) === 250000, sc);
  const people = await q(`SELECT name, total_giving::text AS t, custom_fields FROM donors WHERE org_id=$1 AND deleted_at IS NULL ORDER BY name`, [ORG]);
  ok("§4 no $0 contact is made for a credit (five people: three givers, Mara, Dan), and no giver carries the email as a custom field",
    people.length === 5 && !people.some(p => p.custom_fields && JSON.stringify(p.custom_fields).includes("@")), people);
  ok("§4 a soft credit is never money: Mara and Dan stay at $0", people.filter(p => /Mara|Dan/.test(p.name)).every(p => cents(p.t) === 0), people);
  await agree(ORG, tok, "§4 after the import");
  const pre = (await api("GET", `/imports/${encodeURIComponent(c.importId || "imp_honor1_w14")}/undo-preview`, tok)).body;
  ok("§4 Undo's header counts the soft credits it takes", pre.counts && pre.counts.softCredits === 2 && /2 soft credits/.test(pre.sentence || ""), pre.sentence);
  await undo(tok, c.importId || "imp_honor1_w14");
  const left = await one(`SELECT (SELECT COUNT(*) FROM gift_soft_credits WHERE org_id=$1)::int sc,
                                 (SELECT COUNT(*) FROM donors WHERE org_id=$1 AND deleted_at IS NULL)::int people`, [ORG]);
  const post = (await api("GET", `/imports/${encodeURIComponent(c.importId || "imp_honor1_w14")}/undo-preview`, tok)).body;
  ok("§4 Undo removes the credits and leaves Mara and Dan; the header then says nothing is left to take", left.sc === 0 && left.people === 2 && post.counts.softCredits === 0 && !!post.reversedAt, [left, post.sentence]);
  await agree(ORG, tok, "§4 after the undo");
}

// ── §5 who died, and nobody else ────────────────────────────────────────────
async function whoDied() {
  const SEED = `Alice Shore,shore@honor1.test;Mrs. John Vale,vale@honor1.test;Robert Poe,poe@honor1.test;Hope Lane,hope@honor1.test;Ivy Oak,ivy@honor1.test;Tess Marsh,marsh@honor1.test;José Núñez-Fox,nunez@honor1.test;Olive Shaw,shaw@honor1.test`;
  // a note, and whether it is the donor's own death
  const NOTES = [["Husband passed away in 2021", 0], ["Her mother died last spring", 0], ["Gives in memory of his deceased wife", 0], ["Tom passed away in 2021", 0],
    ["Former board chair Bill died 2020", 0], ["Deceased? please check", 0], ["Not deceased; returned mail was a mistake", 0], ["Deceased: 0", 0], ["Deceased: yes; husband", 0],
    ["Passed away last spring", 1], ["Deceased 2024", 1], ["Donor died 3/2022", 1], ["Deceased; send condolences to spouse", 1], ["Deceased: yes", 1],
    ["She passed away in 2023", 0], ["Deceased; but she called and is alive", 0], ["Tom - deceased", 0],
    ["Returned mail - deceased", 1], ["Major donor. Passed away 2023.", 1], ["Recently deceased", 1], ["Died peacefully at home", 1], ["Status: deceased", 1], ["Deceased 2021 per NCOA", 1]];
  const FIRST = ["Ada", "Bea", "Cleo", "Dina", "Elsa", "Fern", "Gwen", "Hana", "Iris", "Jean", "Kate", "Lena", "Mona", "Nora", "Opal", "Prue", "Ruth", "Sara", "Tina", "Una", "Vera", "Wren", "Yara"], who = i => `${FIRST[i]} Quarrington`, mail = i => `q${i}@honor1.test`;
  const DIED = NOTES.map((n, i) => (n[1] ? who(i) : null)).filter(Boolean);
  const FILE = ["Name,Email,Amount,Date,Deceased,Notes,Spouse Notes", ...NOTES.map((n, i) => `${who(i)},${mail(i)},10,2026-03-01,,${n[0]},`),
    "Hope Lane,hope@honor1.test,20,2026-03-02,,,Died 2021", "Bob Shore,shore@honor1.test,20,2026-03-03,Yes,,", "Mr. John Vale,vale@honor1.test,20,2026-03-04,Yes,,",
    "Tom and Mary Reed,reed@honor1.test,20,2026-03-05,Yes,,", "Ann Birch,birch@honor1.test,20,2026-03-06,,,", "Ben Birch,birch@honor1.test,20,2026-03-07,Yes,,",
    "Bob Poe,poe@honor1.test,20,2026-03-08,Yes,,", "Ivy Oak,ivy@honor1.test,20,2026-03-09,,Husband passed away,", "Ivy Oak,ivy@honor1.test,20,2026-03-10,,Passed away June 2025,",
    "Max Marsh,marsh@honor1.test,20,2026-03-11,,,", "Tess Marsh,marsh@honor1.test,20,2026-03-12,Yes,,"].join("\n");
  // a note about a death that may not be hers is on her timeline; a plain no ("Deceased: 0") isn't
  const N = NOTES.length, UNSURE = [...NOTES.map((n, i) => [who(i), i + 2, `Notes: ${n[0]}`, n[1]]).filter(x => !x[3] && x[2] !== "Notes: Deceased: 0"), ["Hope Lane", N + 2, "Spouse Notes: Died 2021"]]
    .map(([name, row, said]) => [name, row, `${name}, "${said}". Steward couldn't be sure the note is about them`]);
  // FIX-152: Bob Shore, Mr. John Vale and Ben Birch are their own people now, so no line is about them. Bob Poe at Robert
  // Poe's email is a close name that still joins, so this rule still has a row to hold back.
  const CHECK = [...UNSURE,
    ["Tom Reed", N + 5, 'Tom and Mary Reed, "Deceased: Yes". Two people share that row'], ["Mary Reed", N + 5, 'Tom and Mary Reed, "Deceased: Yes". Two people share that row'],
    ["Robert Poe", N + 8, 'Bob Poe, "Deceased: Yes". That row matched Robert Poe']]
    .map(([name, row, said]) => `${name} | Check this record. From your import of spring-gifts.csv, row ${row}: ${said}, so nobody was marked deceased.`).sort();
  for (const here of [false, true]) {
    const ORG = `org_honor1_died_${here ? "here" : "new"}`, tok = await freshOrg(ORG, "Honor One Died"), label = here ? "everybody already here" : "the notes on new people";
    const seed = SEED.split(";").map(x => x.split(",")).concat(here ? NOTES.map((n, i) => [who(i), mail(i)]) : []);
    for (const [i, [name, email]] of seed.entries()) await q(`INSERT INTO donors (id, org_id, name, email, created_by, created_by_name) VALUES ($1,$2,$3,$4,$5,'Hollis Tester')`, [`d_${ORG}_${i}`, ORG, name, email, `u_${ORG}`]);
    const marked = async () => (await q(`SELECT name FROM donors WHERE org_id=$1 AND deceased AND deleted_at IS NULL ORDER BY name`, [ORG])).map(r => r.name);
    // Tess is named on the second of two rows that share her email, so the first row's name alone would miss her
    // FIX-152: the file writes "Mr. John Vale", and his own record says John Vale (titles are taken off names)
    const asWritten = [...DIED, "Ivy Oak", "Tess Marsh", "Bob Shore", "Mr. John Vale", "Ben Birch"].sort(), want = asWritten.map(n => n.replace("Mr. ", "")).sort();
    // a Title column's "Mrs." beside a record with no title is still her; a "Mr." at Mrs. John Vale's email is somebody new, her record isn't in it
    const titledFile = await api("POST", "/sheet-import/understand", tok, sheet("titled.csv", "Title,First Name,Last Name,Email,Deceased\nMrs.,Alice,Shore,shore@honor1.test,Yes\nMr.,John,Vale,vale@honor1.test,Yes")), titled = titledFile.body.questions.find(x => x.id === "personFlag:deceased");
    ok(`§5 ${label}: a Title column keeps a real death on the right person`, titled && JSON.stringify(titled.rows.map(r => r.name)) === '["Alice Shore","John Vale"]' && titledFile.body.newPeople === 1, JSON.stringify([titled, titledFile.body.newPeople]));
    await q(`UPDATE donors SET salutation='Mrs. Shaw' WHERE org_id=$1 AND name='Olive Shaw'`, [ORG]);
    for (const [what, head, row, name] of [["a spouse's First and Last beside hers", "First Name,Last Name,Spouse First Name,Spouse Last Name", "Alice,Shore,Bob,Shore", "Alice Shore"],
      ["a partner's First and Last beside hers", "First Name,Last Name,Partner First Name,Partner Last Name", "Alice,Shore,Bob,Shore", "Alice Shore"],
      ["a Preferred Name", "First Name,Last Name,Preferred Name", "Alice,Shore,Ali", "Alice Shore"], ["a Household Name", "Household Name,First Name,Last Name", "The Shore Family,Alice,Shore", "Alice Shore"],
      ["accents and a hyphen the file left out", "First Name,Last Name", "Jose,Nunez Fox", "José Núñez-Fox"], ["a greeting with a title kept on her record", "First Name,Last Name", "Olive,Shaw", "Olive Shaw"],
      ["a Title of Mr. & Mrs. marks neither", "Title,First Name,Last Name", "Mr. & Mrs.,Alice,Shore", null]]) {
      const email = { "José Núñez-Fox": "nunez", "Olive Shaw": "shaw" }[name] || "shore";
      const asked = ((await api("POST", "/sheet-import/understand", tok, sheet("layout.csv", `${head},Email,Deceased\n${row},${email}@honor1.test,Yes\n${"x,".repeat(head.split(",").length - 2)}Zed,Zim,zz@honor1.test,`))).body.questions || []).find(x => x.id === "personFlag:deceased");
      ok(`§5 ${label}: the row is read as ${name || "two people"}, with ${what}`, JSON.stringify(asked ? asked.rows.map(r => r.name) : null) === JSON.stringify(name ? [name] : null), JSON.stringify(asked));
    }
    const no = await commit(tok, sheet("spring-gifts.csv", FILE, { "personFlag:deceased": "no" }), `imp_honor1_died_no_${here}`);
    ok(`§5 ${label}: 'Leave them as they are' leaves everybody`, (await marked()).length === 0, await marked());
    await undo(tok, no.importId || `imp_honor1_died_no_${here}`);
    const u = (await api("POST", "/sheet-import/understand", tok, sheet("spring-gifts.csv", FILE))).body, qd = (u.questions || []).find(x => x.id === "personFlag:deceased");
    ok(`§5 ${label}: the question, the button and the line name the same ${want.length}, and nobody a relative's note or somebody else's row names`,
      qd && qd.text === `${want.length} people are marked deceased in this file. Mark them deceased in Steward?` && qd.answer === "yes" && JSON.stringify(qd.rows.map(r => r.name).sort()) === JSON.stringify(asWritten)
        && new RegExp(` ${want.length} deceased`).test(u.button.importText) && (u.commsLines || []).some(l => l.kind === "deceased" && l.count === want.length), JSON.stringify([qd && qd.text, qd && qd.rows.map(r => r.name), u.button, u.commsLines]));
    // the box under the question: every row the file mentions a death on and nobody is marked for, the same rows that get a line on a timeline
    // (FIX-152: Bob Shore, Mr. John Vale and Ben Birch are their own people and are marked, so none of them is in it)
    const box = u.deathsHeld || {}, boxed = (box.rows || []).map(r => `row ${r.line}: ${r.name}, "${r.words.join('", "')}"${r.why ? `. ${r.why}` : ""}`);
    const WANT = [...UNSURE.map(([name, row]) => `row ${row}: ${name}, "${row === N + 2 ? "Died 2021" : NOTES[row - 2][0]}"`),
      `row ${N + 5}: Tom and Mary Reed, "Deceased: Yes". Two people share this row.`, `row ${N + 8}: Bob Poe, "Deceased: Yes". This row matched Robert Poe.`];
    ok(`§5 ${label}: before the import, the box lists the ${WANT.length} rows that mark nobody, and nobody who is marked by another row`, box.count === WANT.length && box.text === `${WANT.length} rows mention a death, and nobody is marked for them.` && JSON.stringify(boxed) === JSON.stringify(WANT), [box.text, boxed]);
    ok(`§5 ${label}: "notes mention mail or email" counts no note about a death`, u.prefNotes === null, u.prefNotes);
    const c = await commit(tok, sheet("spring-gifts.csv", FILE), `imp_honor1_died_yes_${here}`), importId = c.importId || `imp_honor1_died_yes_${here}`;
    ok(`§5 ${label}: only the people the file says died are marked`, JSON.stringify(await marked()) === JSON.stringify(want), await marked());
    const couples = (await q(`SELECT split_part(email,'@',1) || ': ' || string_agg(name || CASE WHEN deceased THEN ' (died)' ELSE '' END, ', ' ORDER BY name) AS t FROM donors
      WHERE org_id=$1 AND deleted_at IS NULL AND email IN ('shore@honor1.test','vale@honor1.test','birch@honor1.test','poe@honor1.test') GROUP BY email ORDER BY 1`, [ORG])).map(r => r.t);
    ok(`§5 ${label}: each of two people at one email has their own record and only their own mark, and Bob Poe is still Robert Poe`,
      JSON.stringify(couples) === JSON.stringify(["birch: Ann Birch, Ben Birch (died)", "poe: Robert Poe", "shore: Alice Shore, Bob Shore (died)", "vale: John Vale (died), Mrs. John Vale"]), couples);
    const lines = async like => (await q(`SELECT d.name || ' | ' || i.note AS t FROM interactions i JOIN donors d ON d.id=i.donor_id WHERE i.org_id=$1 AND i.note LIKE $2 ORDER BY 1`, [ORG, like])).map(r => r.t).sort();
    const checks = await lines("Check this record%");
    ok(`§5 ${label}: each row it wasn't sure about is on that person's timeline, both of a couple`, JSON.stringify(checks) === JSON.stringify(CHECK), checks);
    await q(`UPDATE orgs SET emails_enabled = true, onboarded_at = NOW() WHERE id = $1`, [ORG]);
    await mailTypesOn(ORG, "everyone");
    const mailTo = async e => (await gate().donorMailDecision("campaign", e, ORG, null)).send;
    ok(`§5 ${label}: mail still goes to the widow and to Alice, and not to the donor who died`,
      (await mailTo(mail(0))) === true && (await mailTo("shore@honor1.test")) === true && (await mailTo(mail(9))) === false, [await mailTo(mail(0)), await mailTo("shore@honor1.test"), await mailTo(mail(9))]);
    await agree(ORG, tok, `§5 ${label}, after the import`);
    if (here) {   // "Undo: they're not deceased" works on a mark an import made, not only on one made by hand
      const [d] = await q(`SELECT id FROM donors WHERE org_id=$1 AND name=$2`, [ORG, who(9)]), un = await api("POST", `/donors/${d.id}/not-deceased`, tok, {});
      ok("§5 \"Undo: they're not deceased\" takes an import's mark off one person", un.status === 200 && !(await marked()).includes(who(9)), [un.status, un.body]);
    }
    await undo(tok, importId);
    const left = (await q(`SELECT name FROM donors WHERE org_id=$1 AND deleted_at IS NULL`, [ORG])).map(r => r.name);
    ok(`§5 ${label}: Undo takes the marks, the lines and the people it made, and leaves who was here`,
      (await marked()).length === 0 && (await lines("Check this record%")).length === 0 && (await lines("Marked deceased%")).length === 0 && left.length === seed.length, [await marked(), left.length, seed.length]);
    await agree(ORG, tok, `§5 ${label}, after the undo`);
  }
  {
    const ORG = "org_honor1_died_box", tok = await freshOrg(ORG, "Honor One Box"), read = async rows => (await api("POST", "/sheet-import/understand", tok, sheet("box.csv", ["Name,Email,Amount,Date,Deceased,Notes", ...rows].join("\n")))).body;
    await q(`INSERT INTO donors (id, org_id, name, email, deceased, created_by, created_by_name) VALUES ('d_honor1_box',$1,'Cora Lyle','cora@honor1.test',true,'system:test','test')`, [ORG]);
    const one = await read(["Ada Marlowe,ada@honor1.test,10,2026-03-01,,Husband passed away in 2021", "Cora Lyle,cora@honor1.test,10,2026-03-01,,Tom passed away in 2021", "Max Orr,max@honor1.test,10,2026-03-01,,Prefers a letter to an email", "Wes Poe,wes@honor1.test,10,2026-03-01,,Please do not email"]);   // FIX-189: Wes is marked, so something was changed
    ok("§5 one row, said for one; somebody already marked deceased in Steward isn't in the box; and a note about email is counted, unless it marked somebody", one.deathsHeld && one.deathsHeld.count === 1 && one.deathsHeld.text === "1 row mentions a death, and nobody is marked for it." && one.deathsHeld.rows[0].name === "Ada Marlowe"
      && one.prefNotes && one.prefNotes.count === 1 && one.prefNotes.sentence === "1 note mentions mail or email; nothing was changed", [one.deathsHeld, one.prefNotes]);
    const many = await read(Array.from({ length: 62 }, (_, i) => `Fay${"abcdefghijklmnopqrstuvwxyz"[i % 26]}${"xyz"[Math.floor(i / 26)]} Marlowe,f${i}@honor1.test,10,2026-03-01,,Husband passed away in 2021`));
    ok("§5 62 rows are counted, and 50 are listed", many.deathsHeld && many.deathsHeld.count === 62 && many.deathsHeld.rows.length === 50, many.deathsHeld && [many.deathsHeld.count, many.deathsHeld.rows.length]);
    const none = await read(["Ada Marlowe,ada@honor1.test,10,2026-03-01,,Liked the tour", "Bo Fox,bo@honor1.test,10,2026-03-01,,Passed away last spring"]);
    ok("§5 no box when every death in the file is asked about", none.deathsHeld === null && none.questions.some(x => x.id === "personFlag:deceased"), none.deathsHeld);
  }
  // the two scripts a person runs by hand (docs/needs-jonathan): the repair's dry run, and the count of marks already made by mistake
  const ORG = "org_honor1_died_old";
  await freshOrg(ORG, "Honor One Old");
  const old = { husband: ["Una Old", "Husband passed away in 2021"], died: ["Vic Old", "Passed away last spring"], kept: ["Wyn Old", null], spouse: ["Xan Old", null], both: ["Yve Old", null], twice: ["Zoe Old", null] };
  await q(`INSERT INTO imports (id, org_id, name, shape, summary_json, actor_user_id, started_at, committed_at) VALUES ('imp_honor1_old', $1, 'old.csv', 'sheet', '{}', 'system:steward', NOW(), NOW())`, [ORG]);
  for (const [k, [name, note]] of Object.entries(old)) {
    await q(`INSERT INTO donors (id, org_id, name, created_by, created_by_name) VALUES ($1,$2,$3,'system:test','test')`, [`d_honor1_old_${k}`, ORG, name]);
    if (note) await q(`INSERT INTO gifts (id, org_id, donor_id, amount, date, notes, import_id, created_by, created_by_name) VALUES ($1,$2,$3,10,'2026-01-05',$4,'imp_honor1_old','system:test','test')`, [`g_honor1_old_${k}`, ORG, `d_honor1_old_${k}`, note]);
    else if (k !== "both" && k !== "twice") await q(`INSERT INTO interactions (id, org_id, donor_id, type, note, date, import_id, created_by, logged_by_name) VALUES ($1,$2,$3,'note',$4,'2026-01-05','imp_honor1_old','system:test','test')`,
      [`int_honor1_old_${k}`, ORG, `d_honor1_old_${k}`, k === "kept" ? "From your import (old.csv): Lot: 4; Remarks: deceased 2024" : "From your import (old.csv): Lot: 4; Spouse Notes: deceased 2024"]);
  }
  const script = (f, ...a) => require("child_process").execFileSync("node", [require("path").join(__dirname, "../scripts/ops", f), ...a], { env: process.env, encoding: "utf8" });
  const list = script("honor1-repair.js", `--org=${ORG}`);
  ok("§5 the repair's list has the donors whose own note says they died, and not the husband's or the spouse's", /: 2 to mark deceased/.test(list) && /d_honor1_old_died/.test(list) && /d_honor1_old_kept/.test(list) && !/_husband|_spouse/.test(list.slice(list.indexOf(": 2 to mark"))), list);
  ok("§5 the repair prints whose note may be about somebody else, to check by hand", /may be somebody else's\): .*d_honor1_old_husband/.test(list) && !/may be somebody else's\): .*d_honor1_old_(died|kept)/.test(list) && !/Una Old|passed away/i.test(list), list);
  // both names of a couple's row matched one record: marked, and the import wrote no line. And one person made from two rows, Yes on one
  await q(`UPDATE donors SET deceased = true WHERE id='d_honor1_old_both'`);
  const before = script("fix144-marked-by-mistake-readonly.js"), row = before.slice(before.indexOf(ORG)).split("\norg_")[0];
  ok("§5 the read-only count finds a mark an import gave no reason for", before.includes(ORG) && /kept no reason: 1 \(d_honor1_old_both\)/.test(row), before);
  await q(`UPDATE donors SET deceased = true, created_import_id = 'imp_honor1_old' WHERE id='d_honor1_old_twice'`);
  for (const n of [1, 2]) await q(`INSERT INTO gifts (id, org_id, donor_id, amount, date, import_id, created_by, created_by_name) VALUES ($1,$2,'d_honor1_old_twice',10,'2026-01-05','imp_honor1_old','system:test','test')`, [`g_honor1_old_twice${n}`, ORG]);
  await q(`INSERT INTO interactions (id, org_id, donor_id, type, note, date, import_id, metadata, created_by, logged_by_name) VALUES ('int_honor1_mark_twice',$1,'d_honor1_old_twice','note','Marked deceased. From your import: old.csv, "Deceased": Yes.','2026-01-05','imp_honor1_old',$2,'system:test','test')`,
    [ORG, JSON.stringify({ source: "sheet-import", kind: "preference", preference: "deceased", header: "Deceased", value: "Yes" })]);
  for (const [k, header, value] of [["husband", "Notes (the note)", old.husband[1]], ["died", "Notes (the note)", old.died[1]]]) {
    await q(`UPDATE donors SET deceased = true WHERE id=$1`, [`d_honor1_old_${k}`]);
    await q(`INSERT INTO interactions (id, org_id, donor_id, type, note, date, import_id, metadata, created_by, logged_by_name) VALUES ($1,$2,$3,'note',$4,'2026-01-05','imp_honor1_old',$5,'system:test','test')`,
      [`int_honor1_mark_${k}`, ORG, `d_honor1_old_${k}`, `Marked deceased. From your import: old.csv, "${header}": ${value}.`, JSON.stringify({ source: "sheet-import", kind: "preference", preference: "deceased", header, value })]);
  }
  const found = script("fix144-marked-by-mistake-readonly.js"), mine = found.slice(found.indexOf(ORG)).split("\norg_")[0];
  ok("§5 the read-only count finds the husband's, by record id and no name, and not the donor who died, and counts the one made from two rows", /1 made from more than one row/.test(mine) && /death: 1 \(d_honor1_old_husband\)/.test(mine) && !/d_honor1_old_died/.test(mine) && !/Una Old|passed away/i.test(found), found);
}

// ── §6 what a "do not" column means (FIX-153) ───────────────────────────────
const ASK = "doNotSolicit", CON = "doNotContact", MAIL = "doNotMail", EML = "doNotEmail", CALL = "doNotCall";
const MARKS6 = { [CON]: ["do_not_contact", "do not contact"], [ASK]: ["do_not_solicit", "do not ask for money"], [MAIL]: ["do_not_mail", "do not mail"], [EML]: ["do_not_email", "do not email"], [CALL]: ["do_not_call", "do not call"] };
const marksOn = d => Object.keys(MARKS6).filter(k => d && d[MARKS6[k][0]]).sort().join(",");
const wants = list => [...list].sort().join(",");
async function doNots() {
  const ORG = "org_honor1_donot", tok = await freshOrg(ORG, "Honor One Do Not");
  const XLSX = require(require("path").join(__dirname, "..", "client", "node_modules", "xlsx")), S = await import("../shared/importShape.js");
  let n = 0;
  const here = async (name, email, set = {}) => { const id = `d_honor1_dn_${++n}`; await q(`INSERT INTO donors (id, org_id, name, email, do_not_contact, created_by, created_by_name) VALUES ($1,$2,$3,$4,$5,$6,'Hollis Tester')`, [id, ORG, name, email, !!set.contact, `u_${ORG}`]); return id; };
  const held = async like => new Map((await q(`SELECT * FROM donors WHERE org_id=$1 AND deleted_at IS NULL AND email LIKE $2`, [ORG, like])).map(d => [d.email.split(".")[0], d]));
  const read = async (body) => (await api("POST", "/sheet-import/understand", tok, body)).body;
  const flagQ = (u, k) => (u.questions || []).find(x => x.id === `personFlag:${k}`);
  // The workbook screen's own reader, on the same cells
  const workbook = grid => {
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(grid), "People");
    const file = XLSX.read(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }), { type: "buffer", cellNF: true, cellFormula: true, cellStyles: true });
    const sheets = S.classifyWorkbookSheets(S.extractWorkbookFromSheetJS(file, XLSX).map(sh => { const a = S.analyzeWorkbookSheet(sh.records); return { name: sh.name, ...a, rowCount: a.records, meta: sh.meta, formulaCellRatio: sh.formulaCellRatio }; }));
    return new Map(S.buildWorkbookSubmission(sheets, { currentYear: 2026 }).donors.map(d => [String(d.email).split(".")[0], Object.keys(MARKS6).filter(k => d[k] === true).sort().join(",")]));
  };

  // Every row of the brief's table: the header, the cell, and the marks it means. ada is already in Steward, cy is new, bo's cell is blank.
  // One org, so each file's people have a surname of their own: two files never look like one person
  const SUR = ["Lane", "Reed", "Poe", "Fox", "Orr", "Oak"], FIRST = ["Ada", "Bo", "Cy", "Dee", "Eli", "Fay"];
  const kin = (k, tag) => `${FIRST[k]} ${SUR[k]}${String(tag).replace(/\d/g, x => "abcdefghij"[x])}`;
  const TABLE = [
    ...["Do Not Solicit", "Do Not Solicit?", "DoNotSolicit", "No Solicitation", "DNS", "Don't Solicit", "Don\u2019t Solicit", "No Solicit", "No Appeals", "Do Not Ask", "npsp__Do_Not_Solicit__c"].map(h => [h, "Yes", [ASK]]),
    ...["x", "TRUE", "1", "2024-03-01", "Do not solicit", "DNS", "D.N.S."].map(v => ["Do Not Solicit", v, [ASK]]),
    ["Do Not Contact", "Yes", [CON]], ["DNC", "Yes", [CON]], ["No Contact", "Yes", [CON]], ["Do Not Contact", "Do not contact", [CON]], ["Do Not Contact", "DNC", [CON]],
    ["Do Not Email", "Do not email", [EML]], ["Do Not Mail", "No mail please", [MAIL]], ["Do Not Call", "Do not call", [CALL]],
    ["Do Not Solicit", "Do not contact", [ASK, CON]], ["Do Not Contact", "Do not solicit", [ASK, CON]],
    ["Communication Restrictions", "Do Not Solicit", [ASK]], ["Communication Restrictions", "Do Not Contact", [CON]], ["Communication Restrictions", "Do Not Solicit; Do Not Call", [ASK, CALL]],
    // the review's: headers with a small ending, a mark taken back beside one that stands, lists of verbs, and other ways to say yes
    ...["Do Not Contact:", "Do Not Contact (Y/N)", "Do Not Contact Flag", "Do_Not_Contact__c", "Is Do Not Contact", "Do Not Contact!"].map(h => [h, "Yes", [CON]]),
    ["Communication Restrictions", "DNS not DNC", [ASK]], ["Communication Restrictions", "Do not solicit. Not DNC", [ASK]], ["Do Not Contact", "DNS, not DNC", [ASK]],
    ["Communication Restrictions", "No longer do not mail or call", []],
    ...["Do not mail and email", "Do not mail & email", "Do not mail, email", "Do not mail; email", "No mail, and no email"].map(v => ["Do Not Mail", v, [MAIL, EML]]), ["Do Not Mail", "Do not mail, solicit and email", [MAIL, ASK, EML]],
    ["Do Not Mail", "Do not mail, email only", [MAIL]], ["Do Not Mail", "Do not mail but email is fine", [MAIL]], ["Do Not Mail", "Do not mail and email only", [MAIL]],
    ...["Yes please", "Yes - per phone call 3/4", "T", "checked"].map(v => ["Do Not Contact", v, [CON]]), ["Do Not Solicit", "DNS - No", []], ["Do Not Solicit", "Do not solicit: No", []],
    ["Notes", "Do not ask for money", [ASK]], ["Notes", "Do not ask about her brother", []],
    ["Do Not Solicit", "No", []], ["Do Not Solicit", "OK to solicit", []], ["Do Not Contact", "N/A", []], ["Do Not Contact", "None", []],
    ["Notes", "Do not solicit", [ASK]], ["Notes", "Don't solicit", [ASK]], ["Notes", "No solicitation please", [ASK]], ["Notes", "No more asks", [ASK]], ["Notes", "No more appeals", [ASK]], ["Notes", "Do not contact", [CON]],
  ];
  const wrong = [], screens = [];
  for (const [i, [head, cell, marks]] of TABLE.entries()) {
    const at = `t${i}.honor1.test`, want = wants(marks), say = `${head} = ${cell}`;
    await here(kin(0, `t${i}`), `ada.x@${at}`);
    const rows = [["Name", "Email", head], [kin(0, `t${i}`), `ada.x@${at}`, cell], [kin(1, `t${i}`), `bo.x@${at}`, ""], [kin(2, `t${i}`), `cy.x@${at}`, cell]];
    const body = { fileName: "people.csv", sheets: [{ name: "Sheet1", grid: rows }], answers: {} }, u = await read(body);
    const asked = Object.keys(MARKS6).filter(k => flagQ(u, k)).sort().join(",");
    // the button names the two that stop mail; a Do Not Call column has a line and no question, as before
    const text = marks.every(k => { const x = flagQ(u, k); return (k === CALL ? !x : x && x.count === 2 && x.answer === "yes" && x.text.startsWith(`2 people are marked ${MARKS6[k][1]} in this file.`))
      && (![CON, ASK].includes(k) || new RegExp(`\\b2 ${MARKS6[k][1]}\\b`).test(u.button.importText)); });
    const c = await commit(tok, body, `imp_honor1_dn_${i}`), d = await held(`%@${at}`);
    if (asked !== wants(marks.filter(k => k !== CALL)) || !text) wrong.push(`${say}: asked ${asked || "nothing"}, button "${u.button && u.button.importText}"`);
    if (marksOn(d.get("ada")) !== want || marksOn(d.get("cy")) !== want || marksOn(d.get("bo")) !== "") wrong.push(`${say}: ada ${marksOn(d.get("ada")) || "none"}, cy ${marksOn(d.get("cy")) || "none"}, bo ${marksOn(d.get("bo")) || "none"}`);
    if (u.unreadMarks) wrong.push(`${say}: listed as a cell nobody could read`);
    if (["ada", "cy"].some(k => (d.get(k).custom_fields || {})[Object.keys(d.get(k).custom_fields || {})[0]])) wrong.push(`${say}: kept as a custom field`);
    if (!/^(Notes|Communication|Do Not Call)/.test(head)) { const w = workbook(rows); if (w.get("ada") !== want || w.get("bo") !== "") screens.push(`${say}: ${w.get("ada") || "none"}`); }
    if (!c) wrong.push(`${say}: no answer`);
  }
  ok(`§6 each of the ${TABLE.length} columns and cells marks somebody new and somebody already here with exactly that, and the question, the button and the database agree`, !wrong.length, wrong);
  ok("§6 the workbook screen (which has never read a Do Not Call column) reads the same cells as the same marks", !screens.length, screens);

  // Two columns that mean the same, or not; five different cells; and the box of cells nobody could read
  const file = (rows, answers = {}, extra = {}) => ({ fileName: "people.csv", sheets: [{ name: "Sheet1", grid: rows }], answers, ...extra });
  const person = (tag, k) => `${k}.x@${tag}.honor1.test`;
  const both = [["Name", "Email", "Do Not Solicit", "Do Not Contact"], [kin(0, "two"), person("two", "ada"), "Yes", ""], [kin(1, "two"), person("two", "bo"), "", "Yes"], [kin(2, "two"), person("two", "cy"), "Yes", "Yes"], [kin(3, "two"), person("two", "dee"), "", ""]];
  await commit(tok, file(both), "imp_honor1_dn_two");
  const two = await held("%@two.honor1.test"), list = m => ["ada", "bo", "cy", "dee"].map(k => marksOn(m.get(k))).join(" | ");
  ok("§6 Do Not Solicit and Do Not Contact in one file: each person gets their own, and one with a yes in each gets both", list(two) === `${ASK} | ${CON} | ${wants([ASK, CON])} | `, list(two));
  const w2 = workbook(both);
  ok("§6 ...on the workbook screen too", ["ada", "bo", "cy", "dee"].map(k => w2.get(k)).join(" | ") === list(two), [...w2]);
  const same = [["Name", "Email", "DNC", "Do Not Contact"], [kin(0, "same"), person("same", "ada"), "Yes", ""], [kin(1, "same"), person("same", "bo"), "", "Yes"], [kin(2, "same"), person("same", "cy"), "No", "DNC"], [kin(3, "same"), person("same", "dee"), "", "No"]];
  const uSame = await read(file(same));
  await commit(tok, file(same), "imp_honor1_dn_same");
  const sm = await held("%@same.honor1.test");
  ok("§6 two columns that mean the same are both read", list(sm) === `${CON} | ${CON} | ${CON} | ` && flagQ(uSame, CON).count === 3, [list(sm), flagQ(uSame, CON)]);
  const five = [["Name", "Email", "Do Not Solicit"], ...["Yes", "DNS", "No", "maybe next year", "OK to solicit", "Do not solicit"].map((v, i) => [kin(i, "five"), person("five", ["ada", "bo", "cy", "dee", "eli", "fay"][i]), v])];
  const u5 = await read(file(five));
  ok("§6 the cell nobody could read is listed with its row, and No and OK to solicit aren't", u5.unreadMarks && u5.unreadMarks.count === 1 && u5.unreadMarks.rows[0].name === kin(3, "five") && u5.unreadMarks.rows[0].line === 5 && u5.unreadMarks.rows[0].value === "maybe next year"
    && u5.unreadMarks.text === `1 cell in "Do Not Solicit" isn't a yes or a no, so nobody is marked for it.` && u5.unreadMarks.hint === "If it means yes, change that cell to Yes in your file and choose the file again.", u5.unreadMarks);
  await commit(tok, file(five), "imp_honor1_dn_five");
  const f5 = await held("%@five.honor1.test"), got5 = ["ada", "bo", "cy", "dee", "eli", "fay"].map(k => marksOn(f5.get(k))).join("|");
  ok("§6 a column with six different cells is read cell by cell, and the box doesn't hold up the import", got5 === `${ASK}|${ASK}||||${ASK}`, got5);
  const many = await read(file([["Name", "Email", "Do Not Solicit", "Do Not Contact"], ...Array.from({ length: 62 }, (_, i) => [`Person ${String.fromCharCode(65 + i % 26)}${"abc"[Math.floor(i / 26)]}`, `p${i}@many.honor1.test`, i % 2 ? "ask Hollis" : "Yes", i % 2 ? "" : "see file"])]));
  ok("§6 the box counts every cell, shows 50 rows and names both columns", many.unreadMarks && many.unreadMarks.count === 62 && many.unreadMarks.rows.length === 50 && /^62 cells in "Do Not (Solicit|Contact)" and "Do Not (Solicit|Contact)" aren't a yes or a no, so nobody is marked for them\.$/.test(many.unreadMarks.text), many.unreadMarks && [many.unreadMarks.count, many.unreadMarks.rows.length, many.unreadMarks.text]);

  const kept = await read(file([["Name", "Email", "Do Not Contact Reason", "Do Not Contact Date", "Do Not Contact"], [kin(0, "kept"), person("kept", "ada"), "Moved away", "2024-03-01", ""], [kin(1, "kept"), person("kept", "bo"), "", "", "Not DNC"], [kin(2, "kept"), person("kept", "cy"), "", "", "Yes to contact"]]));
  ok("§6 a Do Not Contact Reason or Date marks nobody, and a mark taken back or a yes to contact is hers to read", !flagQ(kept, CON) && kept.unreadMarks && kept.unreadMarks.rows.map(r => r.value).join("|") === "Not DNC|Yes to contact", [flagQ(kept, CON), kept.unreadMarks]);

  // Her answers, what was on before, and Undo
  await here(kin(0, "keep"), person("keep", "ada"), { contact: true }); await here(kin(1, "keep"), person("keep", "bo"));
  const keep = [["Name", "Email", "Do Not Solicit"], [kin(0, "keep"), person("keep", "ada"), "Yes"], [kin(1, "keep"), person("keep", "bo"), "Yes"], [kin(2, "keep"), person("keep", "cy"), "Yes"]], trio = m => ["ada", "bo", "cy"].map(k => marksOn(m.get(k))).join(" | ");
  await commit(tok, file(keep, { [`personFlag:${ASK}`]: "no" }), "imp_honor1_dn_no");
  let k = await held("%@keep.honor1.test");
  ok("§6 'Leave them as they are' marks nobody", trio(k) === `${CON} |  | `, trio(k));
  await undo(tok, "imp_honor1_dn_no");
  const uk = await read(file(keep));
  ok("§6 the question says what yes does, in the approved words", flagQ(uk, ASK) && flagQ(uk, ASK).text === "3 people are marked do not ask for money in this file. Mark them Do not ask for money in Steward?"
    && flagQ(uk, ASK).hint === "Yes keeps them out of emails that ask for a gift. They still get your news, receipts and thank-yous. An import only ever adds this flag; it never clears one."
    && uk.commsLines.some(l => l.sentence === "3 marked Do not ask for money (column 'Do Not Solicit')"), [flagQ(uk, ASK), uk.commsLines]);
  await commit(tok, file(keep), "imp_honor1_dn_yes"); k = await held("%@keep.honor1.test");
  ok("§6 somebody already Do not contact keeps it, and gets the new mark too", trio(k) === `${wants([ASK, CON])} | ${ASK} | ${ASK}`, trio(k));
  const line = (await q(`SELECT note FROM interactions WHERE org_id=$1 AND donor_id=$2`, [ORG, k.get("bo").id])).map(r => r.note);
  ok("§6 the timeline says what the file said", line.some(t => /^Do not ask for money\. From your import: people\.csv, Sheet1 sheet, "Do Not Solicit": Yes\.$/.test(t)), line);

  // What the marks do: an email that asks, then a newsletter. The send's own record says who was left out and why.
  await here("Gus Moor", person("keep", "gus")); await here("Hal Dunn", person("keep", "hal"), { contact: true });
  await q(`UPDATE orgs SET emails_enabled=true, onboarded_at=NOW(), timezone_confirmed_at=NOW(), receipt_address='12 Quay Street, Saltmarsh, ME 04101', legal_name='Saltmarsh Arts Inc', ein='12-3456781' WHERE id=$1`, [ORG]);
  await mailTypesOn(ORG, "everyone");
  const ids = Object.fromEntries([...(await held("%@keep.honor1.test"))].map(([w, d]) => [w, d.id]));
  const sent = async body => {
    const made = (await api("POST", "/campaigns", tok, { name: "Spring", subject: "News from the garden", body: "", segment: { mode: "manual", donorIds: [ids.bo, ids.gus, ids.hal] }, emailBlocks: [{ type: "richtext", blocks: [{ type: "p", text: body }] }] })).body;
    const r = await api("POST", `/campaigns/${made.id}/send`, tok, {});
    for (let i = 0; i < 100; i++) { const [c] = await q(`SELECT status FROM campaigns WHERE id=$1`, [made.id]); if (["sent", "failed"].includes(c.status)) break; await new Promise(x => setTimeout(x, 100)); }
    const rows = new Map((await q(`SELECT donor_id, failure_reason FROM campaign_recipients WHERE campaign_id=$1`, [made.id])).map(x => [x.donor_id, String(x.failure_reason || "")]));
    const out = id => !rows.has(id) || /^suppressed/.test(rows.get(id));
    return { status: r.status, body: r.body, bo: out(ids.bo), gus: out(ids.gus), hal: out(ids.hal), why: rows.get(ids.bo) || "" };
  };
  const appeal = await sent("Would you chip in $25 this spring?"), news = await sent("The garden opens in April.");
  ok("§6 an email that asks for a gift leaves out the person the file marked, for that reason, and the Do not contact person", appeal.status < 300 && appeal.bo && /do_not_ask/.test(appeal.why) && !appeal.gus && appeal.hal, appeal);
  ok("§6 a newsletter reaches them, and still not the Do not contact person", news.status < 300 && !news.bo && !news.gus && news.hal, news);
  await undo(tok, "imp_honor1_dn_yes"); k = await held("%@keep.honor1.test");
  ok("§6 Undo takes off only what the file added", trio(k) === `${CON} |  | ` && !k.has("cy"), trio(k));

  // She said the column is Do not contact, on this file and so on the next one like it: that is her answer
  const own = [["Name", "Email", "Do Not Solicit"], ["Ivy Lund", person("own", "ivy"), "Yes"]], tkey = (await read(file(own))).tables[0].key;
  const chosen = file(own, {}, { overrides: { [`${tkey}|2`]: CON } }), uo = await read(chosen);
  await commit(tok, chosen, "imp_honor1_dn_own");
  const saved = await read(file([own[0], ["Jo Marsh", person("own", "jo"), "Yes"]]));
  ok("§6 when she says the column is Do not contact it is, and on her saved choice too", !!flagQ(uo, CON) && !flagQ(uo, ASK) && marksOn((await held("%@own.honor1.test")).get("ivy")) === CON && !!flagQ(saved, CON) && !flagQ(saved, ASK),
    [(uo.questions || []).map(x => x.id), (saved.questions || []).map(x => x.id)]);
  await agree(ORG, tok, "§6 after all of it");

  // the script a person runs by hand for people imported before (docs/needs-jonathan/FIX-153.md)
  const OLD = "org_honor1_donot_old", tokOld = await freshOrg(OLD, "Honor One Do Not Old"), id = w => `d_honor1_dno_${w}`;
  await q(`INSERT INTO custom_field_defs (id, org_id, entity, key, label, type, options, position, created_by, created_by_name, created_source) VALUES
    ('cfd_h1_dns',$1,'donor','dns','DNS','text','[]',1,'system:test','test','import:old.csv'), ('cfd_h1_dnc',$1,'donor','do_not_contact','Do Not Contact','text','[]',2,'system:test','test','import:old.csv'),
    ('cfd_h1_hand',$1,'donor','no_appeals','No Appeals','text','[]',3,'system:test','test',NULL)`, [OLD]);
  // who: [Do not contact on, the import's lines about it, what a kept field says]
  const WAS = { solicit: [true, [["Do Not Solicit", "Yes"]]], restrict: [true, [["Communication Restrictions", "Do Not Solicit"]]], real: [true, [["Do Not Solicit", "Yes"], ["DNC", "Yes"]]], cell: [true, [["Do Not Solicit", "Do not contact"]]],
    note: [true, [["Notes (the note)", "Do not contact"]]], later: [true, [["Do Not Solicit", "Yes"]]], trash: [true, [["Do Not Solicit", "Yes"]]],
    // main gave the mark to Do Not Solicit and kept Do Not Contact as a field: they did ask not to be contacted
    bothyes: [true, [["Do Not Solicit", "Yes"]], { do_not_contact: "Yes" }], bothdnc: [true, [["Do Not Solicit", "Yes"]], { do_not_contact: "DNC" }], bothno: [true, [["Do Not Solicit", "Yes"]], { do_not_contact: "No" }],
    dns: [false, [], { dns: "Yes" }], dnc: [false, [], { do_not_contact: "DNC" }],
    no: [false, [], { dns: "No" }], maybe: [false, [], { dns: "maybe next year" }], off: [false, [], { dns: "Yes" }], hand: [false, [], { no_appeals: "Yes" }] };
  for (const [w, [on, said, cf]] of Object.entries(WAS)) {
    await q(`INSERT INTO donors (id, org_id, name, do_not_contact, custom_fields, created_by, created_by_name) VALUES ($1,$2,$3,$4,$5::jsonb,'system:test','test')`, [id(w), OLD, `Quill ${w}`, on, cf ? JSON.stringify(cf) : null]);
    for (const [i, [header, value]] of said.entries()) await q(`INSERT INTO interactions (id, org_id, donor_id, type, note, date, metadata, created_by, logged_by_name) VALUES ($1,$2,$3,'note','Do not contact.','2026-01-05',$4,'system:test','test')`,
      [`int_h1_dno_${w}${i}`, OLD, id(w), JSON.stringify({ source: "sheet-import", kind: "preference", preference: CON, header, value })]);
  }
  const set = (w, col, on) => q(`UPDATE donors SET ${col}=$2 WHERE id=$1`, [id(w), on]);
  await set("later", "do_not_contact", false); await set("later", "do_not_contact", true);   // somebody marked them again after the import
  await set("off", "do_not_solicit", true); await set("off", "do_not_solicit", false);       // somebody took that one off
  await q(`UPDATE donors SET deleted_at=NOW() WHERE id=$1`, [id("trash")]);
  const repair = (...a) => require("child_process").execFileSync("node", [require("path").join(__dirname, "../scripts/ops/fix153-do-not-repair.js"), `--org=${OLD}`, ...a], { env: process.env, encoding: "utf8" });
  const state = async () => (await q(`SELECT id, do_not_contact AS c, do_not_solicit AS s, (SELECT COUNT(*)::int FROM interactions i WHERE i.donor_id=d.id) AS lines FROM donors d WHERE org_id=$1 ORDER BY id`, [OLD])).map(r => `${r.id.slice(13)}:${r.c ? "contact" : ""}${r.s ? "+ask" : ""}:${r.lines}`).join(" ");
  const who = (text, part) => (text.split(/^(?=[ABC]\. |   Rightly)/m).find(x => x.startsWith(part)) || "").match(/d_honor1_dno_\w+/g) || [];
  const was = await state(), dry = repair();
  ok("§6 the script lists who to ask about, and who a kept field marks, by record id and with no name or cell", JSON.stringify([who(dry, "A").sort(), who(dry, "B").sort()]) === JSON.stringify([[id("bothno"), id("restrict"), id("solicit")], [id("dnc"), id("dns")]])
    && !/Quill|maybe next|Yes/.test(dry) && dry.includes(`People whose cell said "DNC" or "Do not contact" can't be listed. Import that file again, and read the preview first. It adds the marks to the people it finds in Steward.`), dry);
  ok("§6 ...somebody whose kept field says do not contact is apart, as rightly marked, and the list says it is people to ask about", JSON.stringify(who(dry, "   Rightly").sort()) === JSON.stringify([id("bothdnc"), id("bothyes")]) && /A\. People to ask about/.test(dry), dry);
  ok("§6 ...and changes nothing without --apply", (await state()) === was, await state());
  const applied = repair("--apply"), now = await state();
  const expect = was.replace(/(both\w+):contact:1/g, "$1:contact+ask:2").replace("restrict:contact:1", "restrict:contact+ask:2").replace("solicit:contact:1", "solicit:contact+ask:2").replace("dns::0", "dns:+ask:1").replace("dnc::0", "dnc:contact:1");
  ok("§6 --apply adds those marks with one timeline line each, and takes nothing off", /7 marks added/.test(applied) && now === expect, [applied, now, expect]);
  const by = await q(`SELECT DISTINCT p.created_by AS a FROM person_changes p WHERE p.org_id=$1 AND p.donor_id = ANY($2) UNION SELECT created_by FROM interactions WHERE org_id=$1 AND metadata->>'source'='fix153-repair'`, [OLD, ["dns", "dnc", "solicit"].map(id)]);
  ok("§6 each write carries system:fix153-repair", by.length === 1 && by[0].a === "system:fix153-repair", by);
  ok("§6 a second run finds nothing", /0 marks added/.test(repair("--apply")) && (await state()) === now, await state());
  await agree(OLD, tokOld, "§6 after the script");
}

// A section belongs to the first part unless a part names it, so a new section is never left out of the battery.
const PART = process.env.HONOR1_PART || "", partOf = n => ({ "§5": "5and6", "§6": "5and6", "§7": "7", "§8": "8" })[n] || "1to4";
(async () => {
  if (!["", "1to4", "5and6", "7", "8"].includes(PART)) ok(`no part is called "${PART}"`, false);
  for (const [name, fn] of [["§1", flags], ["§2", softCredits], ["§3", giftIds], ["§4", softCreditEmails], ["§5", whoDied], ["§6", doNots], ["§7", () => sharedEmails({ ok, q, api, freshOrg, commit, undo, agree, one })], ["§8", () => onlyEmails({ ok, q, api, freshOrg, commit, undo, agree, one, gate })]]) {
    if (PART && partOf(name) !== PART) continue;
    if (process.env.ONLY && !process.env.ONLY.split(",").includes(name)) continue;
    try { await fn(); } catch (e) { ok(`${name} ran to the end`, false, String(e.stack || e).slice(0, 600)); }
  }
  await closeDb();
  summary("honor1-import-person");
})();
