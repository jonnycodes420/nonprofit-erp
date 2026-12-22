// tests/honor1-import-person.test.js · HONOR-1. AN IMPORT NEVER OVERRIDES A PERSON.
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
//   Each step ends on the truth check (assertSurfacesAgree).
//
// HOW IT GOES RED (each planted and seen red, 1 Dec):
//   §1 ignore the deceased column: in shared/importPersonFlags.js make `col` always null (Orla imports with no flag,
//      and the gate lets her mail through).
//   §2 create the $0 contact: in server/imports/softCreditsHeld.js make `leave` an empty list (Kit Varley is made).
//   §4 (FIX-66, 18 Dec) run against origin/main: "Soft Credit Email" is kept as a custom field on the giver and
//      "Okafor, Daniel" is made a new $0 contact beside Dan Okafor, so §4 is red; with the fix it is green.
//   §3 drop the ID record on undo: in server/imports/giftIdLedger.js markUndone, DELETE the import's rows instead
//      (the $999 file asks nothing).
"use strict";
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb, mailTypesOn } = require("./helpers");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");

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
let EM = null;
function gate() {
  if (EM) return EM;
  EM = require("../routes/email");
  EM.mount({ isBlockedAddress: require("../server/mail/mailBlock").isBlockedAddress, orgMailGateCache: new Map(),
    query: (sql, args = []) => { let i = 0; return q(sql.replace(/\?/g, () => "$" + (++i)), args); } });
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

(async () => {
  for (const [name, fn] of [["§1", flags], ["§2", softCredits], ["§3", giftIds], ["§4", softCreditEmails]]) {
    try { await fn(); } catch (e) { ok(`${name} ran to the end`, false, String(e.stack || e).slice(0, 600)); }
  }
  await closeDb();
  summary("honor1-import-person");
})();
