// tests/fix37-import-thanks.test.js, FIX-37. AN IMPORT NEVER FLOODS THE
// THANK-YOU QUEUE, AND BIG FILES DON'T MAKE HER WAIT.
//
// Guards donor mail and donor data: LIVE-1 made a CSV's recent gifts draft
// thank-yous, which is right for a monthly file and wrong for a move from
// another system (those gifts were thanked there). Its test file made 9,644
// drafts in one go, and a file of recent gifts held the request for minutes.
//
// WHAT IS ASSERTED, with a first-gift journey switched on:
//   §1  a first import of 300 recent gifts: the preview defaults to "already
//       thanked", and with no answer the import drafts none and starts no
//       first-gift journey; its readout is "What your history shows" with no
//       "new donors" line; the run's history says what was answered
//   §2  the same file answered "No, draft them all" drafts 300 (and starts
//       the journey); answered "Only $250 or more" drafts exactly the gifts
//       of $250 or more
//   §3  a later import with a few recent gifts defaults to "draft them" and
//       its readout has the "new donors" line; the same count from a
//       Salesforce export defaults to "already thanked" and drafts none
//   §4  5,000 recent gifts: the request answers in under 3 seconds, progress
//       is shown while the work runs, and it finishes
//   §5  undo during the work stops it and removes everything it did
//
// HOW IT WOULD GO RED: on main the preview has no default and every recent
// gift drafts a thank-you (§1, §3), and the 5,000-gift request waits on every
// recordGift (§4). Drop `alreadyThanked` from recordGift and §1 drafts 300.

const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb, civilPlusDays, waitFor, importAutoSettle, drainQueue } = require("./helpers");
const { testNow } = require("./clock");
const { holdImport } = require("./lib/importHold");   // FLAKE-2
// This suite watches the background work run, so imports here do not wait for it.
importAutoSettle(false);

const ORG = "org_fix37thanks";
const ADMIN = "fix37-admin@example.org";
const DOMAIN = "fix37-thanks.org";

async function wipe() {
  const tables = (await q(`SELECT table_name FROM information_schema.columns
                            WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.table_name);
  for (let pass = 0; pass < 4; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).then(() => true).catch(() => false)) return;
  }
}

const runId = tag => `imp_fix37${tag}${testNow().toString(36)}`;
// n people, one recent gift each (1 to 29 days ago); every other gift $300, the rest $100.
const file = (tag, n, perDonor = 1) => ({
  donors: Array.from({ length: n }, (_, i) => ({ name: `Person ${tag} ${i}`, email: `${tag}${i}@${DOMAIN}` })),
  gifts: Array.from({ length: n * perDonor }, (_, k) => ({ donorIndex: Math.floor(k / perDonor), amount: k % 2 ? 300 : 100,
    date: civilPlusDays(-(1 + (k % 29))), type: "cash", paymentMethod: "Check", externalId: `F37-${tag}-${k}` })),
});

(async () => {
  console.log("FIX-37: an import never floods the thank-you queue\n");
  await wipe();
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan)
           VALUES ($1,'Cedar Row Youth','cedar-row-youth',1,'active','team')`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_fix37',$1,$2,$3,'Sam Admin','admin')`,
    [ORG, ADMIN, bcrypt.hashSync("loadtest1234", 10)]);
  const tok = await login(ADMIN);
  const j = await api("POST", "/journeys", tok, { name: "Welcome, first gift", trigger: "first_gift", enabled: true,
    steps: [{ type: "thank", label: "Call to say thank you", offsetDays: 2 }] });
  ok("a first-gift journey is made and switched on", j.status === 201 && j.body?.enabled === true, j.body);

  const drafts = async run => Number((await q(
    `SELECT COUNT(*)::int AS n FROM thank_you_drafts t JOIN gifts g ON g.id = t.gift_id WHERE t.org_id=$1 AND g.import_id=$2`, [ORG, run]))[0].n);
  const plans = async run => Number((await q(
    `SELECT COUNT(*)::int AS n FROM cultivation_plans WHERE org_id=$1 AND started_import_id=$2`, [ORG, run]))[0].n);
  const giftsOf = async run => Number((await q(`SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1 AND import_id=$2`, [ORG, run]))[0].n);
  // JOBS-1: a gift's thank-you draft is its event's handler; done means its
  // handlers have run too, so the count is read again after the queue drains.
  const settled = async (run, timeout = 60000) => {
    const r = await waitFor(async () => {
      const p = await api("GET", `/imports/${run}/progress`, tok);
      return p.body?.status === "done" ? p : null;
    }, { timeout, interval: 250 }).catch(() => null);
    if (!r) return { body: null };
    await drainQueue({ timeout });
    return api("GET", `/imports/${run}/progress`, tok);
  };
  // SQUARE-1: the request ends with ANALYZE on donors and gifts (PERF-2), on purpose. Its cost is the size of the
  // whole database, not of this file: straight after import-systems the same 5,000 gifts took 0.5 s on an empty
  // database and 3.8 s on CI's full one. So that cost is measured here, on the same tables, and the three seconds
  // are for the rest of the request. Thanking inside the request still breaks the bar.
  const statsCost = async () => { const t = testNow(); await q("ANALYZE donors"); await q("ANALYZE gifts"); return testNow() - t; };
  // One import, the way the screen does it: the rows, then the run recorded.
  const importFile = async (run, f, extra = {}) => {
    const t0 = testNow();
    const imp = await api("POST", "/donors/import-combined", tok, { importId: run, ...f, ...extra });
    const ms = testNow() - t0;
    const statsMs = await statsCost();
    const rec = await api("POST", "/imports", tok, { id: run, name: `File ${run.slice(-6)}`, shape: "gift_file_with_donors",
      rowsIn: f.gifts.length, giftsCreated: f.gifts.length, donorsCreated: f.donors.length, summary: {},
      ...(extra.thanks ? { thanks: extra.thanks } : {}) });
    return { imp, rec, ms, statsMs, own: ms - statsMs };
  };
  const readoutOf = async run => {
    const [r] = await q(`SELECT id, title, lines FROM readouts WHERE org_id=$1 AND source_id=$2 AND removed_at IS NULL`, [ORG, run]);
    return r ? { ...r, kinds: (typeof r.lines === "string" ? JSON.parse(r.lines) : r.lines).map(l => l.kind) } : null;
  };
  const undo = run => api("POST", `/imports/${run}/reverse`, tok, {});

  // ── §1 · A FIRST IMPORT ASSUMES ITS RECENT GIFTS WERE THANKED ──────────
  const f300 = file("a", 300);
  const pv1 = await api("POST", "/imports/thank-you-preview", tok, { dates: f300.gifts.map(g => g.date), headers: ["Name", "Email", "Date", "Amount"] });
  ok("§1 the preview asks, for 300 recent gifts, and defaults to 'already thanked' because it is the first import",
     pv1.status === 200 && pv1.body?.ask === true && pv1.body?.thankYous === 300 && pv1.body?.defaultAnswer?.mode === "none"
       && pv1.body?.defaultWhy === "first_import", pv1.body);
  const runA = runId("a");
  const a = await importFile(runA, f300);
  ok("§1 the import is saved", a.imp.status === 200 && a.imp.body?.giftsInserted === 300, a.imp.body);
  const doneA = await settled(runA);
  ok("§1 its work finishes", doneA.body?.status === "done" && doneA.body?.done === 300, doneA.body);
  ok("§1 every gift is recorded", (await giftsOf(runA)) === 300);
  ok("§1 no thank-you is drafted", (await drafts(runA)) === 0 && doneA.body?.thankYouDrafts === 0, await drafts(runA));
  ok("§1 no first-gift journey starts", (await plans(runA)) === 0, await plans(runA));
  const roA = await readoutOf(runA);
  ok("§1 the readout is 'What your history shows'", roA && roA.title === "What your history shows", roA);
  ok("§1 …with no 'new donors' line", roA && !roA.kinds.includes("new_donors") && !roA.kinds.includes("new_above_median"), roA && roA.kinds);
  const hist = await api("GET", "/imports", tok);
  const histA = (hist.body?.imports || []).find(r => r.id === runA);
  ok("§1 the run's history says what was answered", /already been thanked/.test(histA?.thanks || ""), histA);
  ok("§1 undo", (await undo(runA)).body?.reversed === true);

  // ── §2 · THE OTHER TWO ANSWERS ─────────────────────────────────────────
  const runB = runId("b");
  await importFile(runB, file("b", 300), { thanks: { mode: "all" } });
  await settled(runB);
  ok("§2 'No, draft them all' drafts 300", (await drafts(runB)) === 300, await drafts(runB));
  ok("§2 …and starts no journey: an import fires no trigger (SEND-GATE-1)", (await plans(runB)) === 0, await plans(runB));
  ok("§2 undo", (await undo(runB)).body?.reversed === true);
  const runC = runId("c");
  await importFile(runC, file("c", 300), { thanks: { mode: "min", min: 250 } });
  await settled(runC);
  const big = Number((await q(`SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1 AND import_id=$2 AND amount >= 250`, [ORG, runC]))[0].n);
  ok("§2 'Only $250 or more' drafts only those", big === 150 && (await drafts(runC)) === 150, { big, drafts: await drafts(runC) });
  const big0 = Number((await q(
    `SELECT COUNT(*)::int AS n FROM thank_you_drafts t JOIN gifts g ON g.id=t.gift_id WHERE t.org_id=$1 AND g.import_id=$2 AND g.amount < 250`, [ORG, runC]))[0].n);
  ok("§2 …and none below it", big0 === 0, big0);

  // ── §3 · A LATER IMPORT, AND A SALESFORCE EXPORT ───────────────────────
  const fewDates = [civilPlusDays(-3), civilPlusDays(-4), civilPlusDays(-5)];
  const pv2 = await api("POST", "/imports/thank-you-preview", tok, { dates: fewDates, headers: ["Name", "Email", "Date", "Amount"] });
  ok("§3 a later import of a few recent gifts defaults to drafting them", pv2.body?.defaultAnswer?.mode === "all" && pv2.body?.firstImport === false, pv2.body);
  const sfHeaders = ["Opportunity Name", "Close Date", "Amount", "Stage", "Primary Contact", "Email"];
  const pv3 = await api("POST", "/imports/thank-you-preview", tok, { dates: fewDates, headers: sfHeaders });
  ok("§3 the same gifts from a Salesforce export default to 'already thanked'",
     pv3.body?.defaultAnswer?.mode === "none" && pv3.body?.system === "Salesforce", pv3.body);
  const runD = runId("d");
  await importFile(runD, file("d", 3));
  await settled(runD);
  ok("§3 the later import drafts its thank-yous", (await drafts(runD)) === 3, await drafts(runD));
  const roD = await readoutOf(runD);
  ok("§3 the second import's readout keeps the 'new donors' line", roD && roD.kinds.includes("new_donors") && roD.title !== "What your history shows", roD);
  const runS = runId("s");
  await importFile(runS, file("s", 3), { headers: sfHeaders });
  await settled(runS);
  ok("§3 a Salesforce export with no answer drafts none", (await giftsOf(runS)) === 3 && (await drafts(runS)) === 0, await drafts(runS));

  // ── §4 · 5,000 RECENT GIFTS DON'T MAKE HER WAIT ────────────────────────
  const runE = runId("e");
  const e = await importFile(runE, file("e", 1000, 5));
  ok(`§4 5,000 recent gifts: the request answers in under 3 seconds (${e.own}ms, and ${e.statsMs}ms of table statistics)`, e.imp.status === 200 && e.own < 3000, { ms: e.ms, statsMs: e.statsMs, body: e.imp.body });
  ok("§4 …and says the gifts are queued", e.imp.body?.recentQueued === 5000 && e.rec.body?.working === true, { imp: e.imp.body?.recentQueued, rec: e.rec.body });
  const p1 = await api("GET", `/imports/${runE}/progress`, tok);
  ok("§4 progress is shown while it runs", p1.body?.status === "running" && p1.body?.total === 5000
     && /^(Thanking and checking|Checking) 5,000 recent gifts: [\d,]+ done$/.test(p1.body?.sentence || ""), p1.body);
  const t0 = testNow();
  const doneE = await settled(runE, 240000);
  ok(`§4 it finishes (${Math.round((testNow() - t0) / 1000)}s after the request)`, doneE.body?.status === "done" && doneE.body?.done === 5000, doneE.body);
  ok("§4 every gift is recorded", (await giftsOf(runE)) === 5000);
  ok("§4 the readout appears when it finishes", !!doneE.body?.readout?.id, doneE.body);

  // ── §5 · UNDO DURING THE WORK ──────────────────────────────────────────
  // FLAKE-1: CI, 5 Nov: this request took 24,621 ms on a runner where the
  // same-size import in §4 had just answered under the bar, and by the time
  // it answered its work was done, so every §5 check after it failed too.
  // The bar stays 3 s. An answer over it is logged beside §4's same-run
  // time, that import is undone (and seen gone), and a fresh file is imported
  // once more; that second import is the one held to the bar and undone
  // below. A route that is really slow is slow both times and fails.
  // FLAKE-2: and on a fast runner the work finished before the suite looked
  // ("the work is part way through" found it done), or had gone far enough
  // that the undo was over the inline limit and was queued. The suite now
  // holds the work at its first batch (tests/lib/importHold.js, TEST_MODE
  // only), reads it part way through, presses Undo, and lets the work go only
  // once the undo has stopped it: the moment is held, never raced.
  let runF = runId("f");
  let hold = await holdImport(runF);
  let fF = await importFile(runF, file("f", 1000, 5), { thanks: { mode: "all" } });
  if (!(fF.imp.status === 200 && fF.own < 3000)) {
    console.log(`  §5: the import answered ${fF.imp.status} in ${fF.ms} ms (bar 3,000 ms; §4's 5,000 gifts answered in ${e.ms} ms on this run). The runner or the route? Undoing it and importing once more`);
    await hold.release();
    await undo(runF);
    const gone = await waitFor(async () => ((await giftsOf(runF)) === 0 ? true : null), { timeout: 180000, interval: 500 }).catch(() => null);
    await drainQueue({ timeout: 120000 });
    console.log(`  §5: the first import ${gone ? "is undone" : "was NOT gone after 180 s"}; importing a fresh file`);
    runF = runId("f2");
    hold = await holdImport(runF);
    fF = await importFile(runF, file("f2", 1000, 5), { thanks: { mode: "all" } });
  }
  ok("§5 a second 5,000-gift import answers quickly too", fF.imp.status === 200 && fF.own < 3000, { ms: fF.ms, statsMs: fF.statsMs });
  const progressF = () => api("GET", `/imports/${runF}/progress`, tok);
  const mid = (await waitFor(async () => { const r = await progressF(); return r.body?.done > 0 ? r : null; }, { timeout: 60000, interval: 100 })) || await progressF();
  ok("§5 the work is part way through", mid.body?.status === "running" && mid.body.done > 0 && mid.body.done < 5000, mid.body);
  const undoing = undo(runF);
  const stopped = await waitFor(async () => {
    const [r] = await q(`SELECT status FROM import_recent_jobs WHERE import_id=$1`, [runF]);
    return r && r.status === "cancelled" ? true : null;
  }, { timeout: 60000, interval: 100 });
  await hold.release();
  const u = await undoing;
  ok("§5 undo during the work stops it first", stopped === true, stopped);
  ok("§5 undo during the work answers", u.status === 200 && u.body?.reversed === true, u.body);
  ok("§5 no gift from it is left", (await giftsOf(runF)) === 0, await giftsOf(runF));
  // INTEGRITY-3: an undo puts the people its file created in the trash, never deletes them outright
  ok("§5 no person it created is left (they are in the trash)", Number((await q(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1 AND created_import_id=$2 AND deleted_at IS NULL`, [ORG, runF]))[0].n) === 0);
  ok("§5 no thank-you draft or journey from it is left",
     (await drafts(runF)) === 0 && (await plans(runF)) === 0
       && Number((await q(`SELECT COUNT(*)::int AS n FROM thank_you_drafts WHERE org_id=$1 AND gift_id NOT IN (SELECT id FROM gifts)`, [ORG]))[0].n) === 0);
  ok("§5 nothing is left to do", Number((await q(`SELECT COUNT(*)::int AS n FROM import_recent_work WHERE import_id=$1`, [runF]))[0].n) === 0);
  await new Promise(r => setTimeout(r, 1500));
  ok("§5 and nothing is written after the undo", (await giftsOf(runF)) === 0, await giftsOf(runF));
  const pF = await api("GET", `/imports/${runF}/progress`, tok);
  ok("§5 its progress says it stopped", pF.body?.status === "cancelled", pF.body);

  // ── §6 · FIX-45 1.4: A JOINT RECORD IS THANKED AS BOTH PEOPLE ──────────
  // "Desmond & Ruth Okafor" used to open "Dear Desmond,". The draft and the
  // queue read the record's greeting: both names, or its salutation.
  const mk = async (name) => (await api("POST", "/donors", tok, { name, email: `${name.replace(/\W+/g, "").toLowerCase()}@${DOMAIN}` })).body;
  const joint = await mk("Desmond & Ruth Okafor");
  const saluted = await mk("Ann Lee");
  await q(`UPDATE donors SET salutation='Dr. Lee' WHERE id=$1 AND org_id=$2`, [saluted.id, ORG]);
  for (const d of [joint, saluted]) await api("POST", `/donors/${d.id}/gifts`, tok, { amount: 1500, date: civilPlusDays(0), paymentMethod: "Check" });
  const draftOf = async id => (await q(`SELECT body FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2`, [ORG, id]))[0]?.body || "";
  const jb = await draftOf(joint.id), sb = await draftOf(saluted.id);
  ok("§6 a joint record's thank-you greets both people", /^Dear Desmond and Ruth,/.test(jb), jb.slice(0, 60));
  ok("§6 a record's salutation is the greeting", /^Dear Dr\. Lee,/.test(sb), sb.slice(0, 60));
  const queue = await api("GET", "/thank-yous", tok);
  const qj = (queue.body?.drafts || []).find(d => d.donorId === joint.id);
  ok("§6 …and the thank-you queue reads it the same way", !!qj && /^Dear Desmond and Ruth,/.test(qj.body), qj && qj.body.slice(0, 60));

  // ── §7 · FIX-46: A SAVED TEMPLATE'S "Dear {{donor_name}}" GREETS ─────────
  // The merge field that greets is the greeting, not the full name ("Dear
  // Margaret Chen,"): an Agent draft started from a saved email template, and
  // a one-person template previewed against the record.
  await q(`INSERT INTO email_templates (id,org_id,name,purpose,subject,preheader,blocks,created_by,created_by_name)
           VALUES ('et_fix46g',$1,'Greets','person','Hello {{donor_name}}','',$2::jsonb,'system:test','test')`,
    [ORG, JSON.stringify([{ type: "header" }, { type: "richtext", blocks: [{ type: "p", text: "Dear {{donor_name}}," }, { type: "p", text: "A gift from {{first_name}} matters." }] }])]);
  for (const [d, want, tag] of [[joint, "Desmond and Ruth", "j"], [saluted, "Dr. Lee", "s"]]) {
    await q(`INSERT INTO agent_drafts (id,org_id,donor_id,subject,body,status,purpose) VALUES ($1,$2,$3,'x','x','pending','thank')`, [`ad_fix46${tag}`, ORG, d.id]);
    const ft = await api("POST", `/agent/drafts/ad_fix46${tag}/from-template`, tok, { templateId: "et_fix46g" });
    const body = ft.body?.body || "";
    ok(`§7 an Agent draft from a saved template greets "Dear ${want},"`, body.includes(`Dear ${want},`) && !body.includes("{{"), body.slice(0, 120));
    ok(`§7 …and its subject's greeting too`, ft.body?.subject === `Hello ${want}`, ft.body?.subject);
  }
  // Jonathan, 19 Oct: "Dear {{first_name}}" is first names only (both on a
  // joint record), never the salutation; only the full-name field greets.
  await q(`INSERT INTO email_templates (id,org_id,name,purpose,subject,preheader,blocks,created_by,created_by_name)
           VALUES ('et_fix46f',$1,'First names','person','Hi {{first_name}}','',$2::jsonb,'system:test','test')`,
    [ORG, JSON.stringify([{ type: "header" }, { type: "richtext", blocks: [{ type: "p", text: "Dear {{first_name}}," }, { type: "p", text: "Thank you." }] }])]);
  for (const [d, want, tag] of [[saluted, "Ann", "sf"], [joint, "Desmond and Ruth", "jf"]]) {
    await q(`INSERT INTO agent_drafts (id,org_id,donor_id,subject,body,status,purpose) VALUES ($1,$2,$3,'x','x','pending','thank')`, [`ad_fix46${tag}`, ORG, d.id]);
    const ft = await api("POST", `/agent/drafts/ad_fix46${tag}/from-template`, tok, { templateId: "et_fix46f" });
    ok(`§7 "Dear {{first_name}}" in an Agent draft reads first names only: "Dear ${want},"`,
       (ft.body?.body || "").includes(`Dear ${want},`) && ft.body?.subject === `Hi ${want}`, { body: ft.body?.body, subject: ft.body?.subject });
  }
  const pf = await api("POST", "/templates/thanks_first/preview", tok, { donorId: saluted.id, subject: "Thanks", body: "Dear {{first_name}},\n\nThank you." });
  ok("§7 …and in a one-person template, never the salutation", /^Dear Ann,/.test(pf.body?.body || ""), pf.body?.body);
  const pv = await api("POST", "/templates/thanks_first/preview", tok, { donorId: joint.id, subject: "Thanks", body: "Dear {{full_name}},\n\nThank you, {{full_name}}." });
  ok("§7 a one-person template's greeting reads both people, the rest keeps the full name",
     /^Dear Desmond and Ruth,/.test(pv.body?.body || "") && (pv.body?.body || "").includes("Thank you, Desmond & Ruth Okafor."), pv.body?.body);

  // ── §8 · FIX-56: AN ORGANISATION IS GREETED AS ONE, AND THE SIGNATURE IS
  // THE SENDER'S. A foundation's thank-you opened "Dear Lynn and Rovena," and
  // its preview said the foundation had "nothing on file for: signature". Red
  // on main (970d9cf): §8 greets "Dear Alder and Birch,", reports signature
  // missing, and the email editor's preview is signed by the sample person.
  const fdn = await mk("Alder & Birch Family Foundation");
  await q(`UPDATE donors SET kind='organisation' WHERE id=$1 AND org_id=$2`, [fdn.id, ORG]);
  const withContact = await mk("Harbor Tools Inc.");
  await q(`UPDATE donors SET kind='organisation', contact_name='Pat Rivera' WHERE id=$1 AND org_id=$2`, [withContact.id, ORG]);
  await q(`UPDATE orgs SET receipt_signature_name=NULL, receipt_signature_title=NULL, brand_signature_extra=NULL WHERE id=$1`, [ORG]);
  const thanks = "Dear {{first_name}},\n\nThank you.\n\nWith thanks,\n{{signature}}";
  const pfd = await api("POST", "/templates/thanks_first/preview", tok, { donorId: fdn.id, subject: "Thanks", body: thanks });
  const [orgRow] = await q(`SELECT name FROM orgs WHERE id=$1`, [ORG]);
  ok("§8 a foundation is greeted \"Dear friends at <name>,\", never by the first words of its name",
     /^Dear friends at Alder & Birch Family Foundation,/.test(pfd.body?.body || ""), pfd.body?.body);
  ok("§8 with no signature in Brand, it is signed with the org's name and nothing is missing for the donor",
     (pfd.body?.body || "").trim().endsWith(orgRow.name) && !(pfd.body?.missing || []).includes("signature") && pfd.body?.signatureFromBrand === false,
     { body: pfd.body?.body, missing: pfd.body?.missing, fromBrand: pfd.body?.signatureFromBrand });
  const pfc = await api("POST", "/templates/thanks_first/preview", tok, { donorId: withContact.id, subject: "Thanks", body: thanks });
  ok("§8 an organisation with a named contact is greeted by the contact", /^Dear Pat,/.test(pfc.body?.body || ""), pfc.body?.body);
  await api("PUT", "/brand-kit", tok, { signatureName: "Sam Ortiz", signatureTitle: "Director" });
  const pfs = await api("POST", "/templates/thanks_first/preview", tok, { donorId: fdn.id, subject: "Thanks", body: thanks });
  ok("§8 with a signature in Brand, that is the signature", (pfs.body?.body || "").includes("Sam Ortiz\nDirector") && pfs.body?.signatureFromBrand === true, pfs.body?.body);
  await q(`UPDATE orgs SET receipt_signature_name=NULL, receipt_signature_title=NULL WHERE id=$1`, [ORG]);
  const et = await api("POST", "/email-templates", tok, { starterKey: "person_thanks_first" });
  ok("§8 the first-gift thank-you opens in the email editor as a one-person email", (et.status === 201 || et.status === 200) && et.body?.template?.personKind === "thanks_first", et.body);
  if (et.body?.template?.id) {
    const pe = await api("POST", `/email-templates/${et.body.template.id}/preview`, tok, {});
    const html = JSON.stringify(pe.body || {});
    ok("§8 the email editor's preview is never signed by the brand kit's sample person", !/Dana Reyes/.test(html) && html.includes(orgRow.name), html.slice(0, 200));
  }

  // ── §9 · FIX-57, reversed by FIX-75 item 3: THE BRAND KIT SIGNS. My profile still saves her own lines, but every
  // draft, the one she opens and a task's alike, is signed by the Brand kit's signer for the org (fleet: drafts signed
  // "Walk Account" though the Brand kit named Rowena Hartsfield). Never the donor's name, never the account's.
  await api("PUT", "/brand-kit", tok, { signatureName: "Brand Signer", signatureTitle: "Board Chair" });
  const prof = await api("PUT", "/me/profile", tok, { signName: "Sam Ortiz-Bell", title: "Executive Director", phone: "555-0100" });
  ok("§9 My profile saves her lines, and says drafts are signed by the Brand kit", prof.status === 200 && prof.body?.from === "brand"
     && prof.body?.signature === "Brand Signer\nBoard Chair" && prof.body?.signName === "Sam Ortiz-Bell", prof.body);
  const p9 = await api("POST", "/templates/thanks_first/preview", tok, { donorId: fdn.id, subject: "Thanks", body: thanks });
  ok("§9 a draft she opens is signed by the Brand kit, not by her account",
     (p9.body?.body || "").endsWith("With thanks,\nBrand Signer\nBoard Chair") && !(p9.body?.body || "").includes("Sam Ortiz-Bell")
     && p9.body?.signatureFrom === "brand", p9.body?.body);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,sign_block) VALUES ('u_fix37_b',$1,$2,$3,'Robin Lee','staff',$4)`,
    [ORG, "robin-fix37@" + DOMAIN, bcrypt.hashSync("loadtest1234", 4), "Robin Lee\nVolunteer Lead"]);
  await q(`INSERT INTO tasks (id,org_id,title,donor_id,assigned_to,assigned_to_name,created_by,created_by_name)
           VALUES ('t_fix37_ty',$1,'Thank Alder & Birch',$2,'u_fix37_b','Robin Lee','u_fix37','Sam Admin')`, [ORG, fdn.id]);
  const p9t = await api("POST", "/templates/thanks_first/preview", tok, { donorId: fdn.id, taskId: "t_fix37_ty", subject: "Thanks", body: thanks });
  ok("§9 a thank-you task's email is signed by the Brand kit too, not its assignee or whoever opened it",
     (p9t.body?.body || "").endsWith("With thanks,\nBrand Signer\nBoard Chair") && !/Robin Lee|Sam Ortiz-Bell/.test(p9t.body?.body || ""), p9t.body?.body);
  ok("§9 the signature is never the donor's name", !/With thanks,\n[^]*Alder & Birch/.test(p9t.body?.body || "") && !/With thanks,\n[^]*Alder & Birch/.test(p9.body?.body || ""),
     [p9.body?.body, p9t.body?.body]);
  if (et.body?.template?.id) {
    const pe9 = await api("POST", `/email-templates/${et.body.template.id}/preview`, tok, {});
    const h9 = JSON.stringify(pe9.body || {});
    ok("§9 the email editor's preview is signed by the Brand kit", h9.includes("Brand Signer") && !h9.includes("Sam Ortiz-Bell"), h9.slice(0, 200));
  }
  // ── §9b · FIX-57 item 3: NAMES, NOT EMAILS. "Reviewed by robin@fix56.test"
  // was the actor stamp writing the email. Red on main: the stamp is the
  // email, and an old row reads as one.
  const put9 = await api("PUT", "/templates/thanks_first", tok, { subject: "Thank you", body: thanks });
  const [rv] = await q(`SELECT reviewed_by_name FROM message_templates WHERE org_id=$1 AND kind='thanks_first'`, [ORG]);
  ok("§9b a new save is stamped with the person's name", put9.status === 200 && rv && rv.reviewed_by_name === "Sam Admin" && put9.body?.reviewedBy === "Sam Admin", { rv, by: put9.body?.reviewedBy });
  const ROBIN = "robin-fix37@" + DOMAIN;
  await q(`UPDATE message_templates SET reviewed_by_name=$2 WHERE org_id=$1 AND kind='thanks_first'`, [ORG, ROBIN]);
  const tl = await api("GET", "/templates", tok);
  const tf = (tl.body?.templates || []).find(t => t.kind === "thanks_first") || {};
  ok("§9b a card reviewed by a teammate shows her name, not her email", tf.reviewedBy === "Robin Lee", tf.reviewedBy);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_fix37_c',$1,$2,$3,NULL,'staff')`, [ORG, "noname-fix37@" + DOMAIN, bcrypt.hashSync("loadtest1234", 4)]);
  await q(`UPDATE message_templates SET reviewed_by_name=$2 WHERE org_id=$1 AND kind='thanks_first'`, [ORG, "noname-fix37@" + DOMAIN]);
  const tl2 = await api("GET", "/templates", tok);
  ok("§9b someone who never set a name still reads as their email", ((tl2.body?.templates || []).find(t => t.kind === "thanks_first") || {}).reviewedBy === "noname-fix37@" + DOMAIN, null);

  await api("PUT", "/me/profile", tok, { signName: "", title: "", phone: "", block: "" });
  const p9b = await api("POST", "/templates/thanks_first/preview", tok, { donorId: fdn.id, subject: "Thanks", body: thanks });
  ok("§9 with her profile empty, Brand's signature signs again (FIX-56's order is the fallback)",
     (p9b.body?.body || "").endsWith("Brand Signer\nBoard Chair") && p9b.body?.signatureFrom === "brand", p9b.body?.body);

  await wipe();
  await closeDb();
  summary();
})().catch(async e => { ok("ran to the end", false, e.stack || e.message); await closeDb().catch(() => {}); summary(); });
