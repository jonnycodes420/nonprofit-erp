// tests/lib/fix241Checks.js · FIX-241. ERASING SOMEBODY ALSO ERASES THE RECORDS MERGED INTO THEM AND WHAT THEY SENT.
// Run by tests/trust2-erase.test.js, each part in the org that suite makes and empties. Made-up people only.
//
//   answers    an erased person has no survey answers, and a survey link made for them asks for a name
//   family     a record merged into them, and one merged into that, are erased with them, on one record of the erasure; the merges
//              stay done; the other person of a merge that was undone is as they were; no total moves
//   lent       what an undone merge gave somebody else of theirs is in nobody's history and no merge row, however many merges deep
//   words      a one-word name a merged record had changes nobody else's words
//   together   an Undo, or a merge, pressed at the same moment as an erasure
//   marks      somebody marked do not email can't be emailed after the erasure
//   files      a file on their notes goes, and the same file on somebody else's note stays
//   links      no public link of theirs opens or writes anything
//
// PLANTED before it was trusted, each red: see docs/history/FIX-241.md.
"use strict";
const crypto = require("crypto");
const { Client } = require("pg");
const { testNow } = require("../clock");
const { until } = require("./raceHold");
const { hoursLink } = require("../../server/volunteers/hoursLink");
const SL = require("../../server/mail/surveyLinks");
const SECRET = process.env.JWT_SECRET || "local-test-secret";
process.env.JWT_SECRET = SECRET;

async function checks({ ok, api, q, tok, ORG, slug, BASE, findAnywhere, totals }) {
  const raw = async (m, p, body, headers = {}) => {
    const r = await fetch(BASE + p, { method: m, redirect: "manual", headers: { "Content-Type": "application/json", Authorization: "Bearer " + tok, ...headers }, body: body && JSON.stringify(body) });
    const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch { /* a page */ }
    return { status: r.status, body: j, text };
  };
  const page = async (m, p, form, cookie) => {   // as anybody on the web: no sign-in
    const r = await fetch(BASE + p, { method: m, redirect: "manual", headers: { ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: form && new URLSearchParams(form) });
    return { status: r.status, text: await r.text() };
  };
  const mk = async (name, email, extra = {}) => (await api("POST", "/donors", tok, { name, email, ...extra })).body.id;
  const merge = async (keptId, mergedId, choices) => { const r = await api("POST", "/data-health/merge", tok, { keptId, mergedId, ...(choices ? { choices } : {}) }); if (r.status !== 201 && r.status !== 200) throw new Error("merge: " + JSON.stringify(r.body)); return (await q("SELECT id FROM donor_merges WHERE org_id=$1 AND merged_id=$2 ORDER BY created_at DESC LIMIT 1", [ORG, merged(mergedId)]))[0].id; };
  const merged = id => id;
  const erase = (id, more = {}) => api("POST", `/donors/${id}/erase`, tok, { confirm: "ERASE", ...more });
  const people = ids => q("SELECT id, name, email, email2, phone, notes, erased_at IS NOT NULL AS erased, deleted_at IS NOT NULL AS away FROM donors WHERE org_id=$1 AND id = ANY($2) ORDER BY array_position($2, id)", [ORG, ids]);
  const gone = d => d.erased && d.name === "Erased person" && !d.email && !d.email2 && !d.phone && !d.notes;
  const nowhere = async (label, needles) => { for (const n of needles) { const hits = await findAnywhere(n); ok(`${label}: "${n}" is nowhere`, hits.length === 0, hits.join(", ")); } };
  const records = async () => (await q("SELECT COUNT(*)::int AS n FROM erasure_records WHERE org_id=$1", [ORG]))[0].n;

  // ── answers ──────────────────────────────────────────────────────────────
  const survey = async (title, mode) => (await api("POST", "/surveys", tok, { title, mode, audience: "anyone", sections: [{ id: "s1", title: "", questions: [{ id: "note", type: "long", label: "Anything else?", required: false }] }] })).body;
  const sv = await survey("How are we doing", "named"), quiet = await survey("Between us", "anonymous");
  const at = s => `/survey/${slug}/${s.slug}`;
  await page("POST", at(sv), { __name: "Isolde Fenwright", __email: "Isolde.F@fx241.invalid", note: "typed before she was on file, my surgery" });
  await page("POST", at(sv), { __name: "Isolde F.", __email: "isolde.home@fx241.invalid", note: "from her other address, my surgery" });
  await q("UPDATE survey_responses SET respondent_email = 'Isolde.F@FX241.invalid ' WHERE org_id=$1 AND respondent_name = 'Isolde Fenwright'", [ORG]);   // capitals and a space, as an older row may have
  await page("POST", at(sv), { __name: "Barnaby Stroud", __email: "barnaby@fx241.invalid", note: "somebody else's" });
  await page("POST", at(quiet), { note: "nobody knows who" });
  const isolde = await mk("Isolde Fenwright", "isolde.f@fx241.invalid");
  await q("UPDATE donors SET email2 = 'Isolde.Home@fx241.invalid' WHERE id=$1", [isolde]);
  const link = SL.personalToken(sv.id, isolde);
  await page("POST", at(sv), { t: link, note: "through her own link, my surgery" });
  const answers = async s => (await api("GET", "/surveys", tok)).body.surveys.find(x => x.id === s.id).responses;
  ok("setup: four named answers and one anonymous", await answers(sv) === 4 && await answers(quiet) === 1, [await answers(sv), await answers(quiet)]);
  await erase(isolde);
  ok("an erased person has no survey answers, and the count says so", await answers(sv) === 1, await answers(sv));
  ok("an anonymous answer is nobody's, and stays", await answers(quiet) === 1, await answers(quiet));
  await nowhere("survey answers", ["fenwright", "isolde.", "my surgery"]);
  const again = await page("POST", at(sv), { t: link, note: "one more" });
  ok("a survey link made for an erased person asks for a name and an email", again.status === 400 && /__email/.test(again.text) && await answers(sv) === 1, [again.status, await answers(sv)]);

  const clinic = `the clinic ${crypto.randomBytes(4).toString("hex")}`;   // the audit log outlives this suite's org, so a second run needs its own words
  // ── family ───────────────────────────────────────────────────────────────
  const eve = await mk("Evangeline Marshgate", "evangeline@fx241.invalid", { phone: "555-0171" }), evie = await mk("Evie Marshgate", "evie@fx241.invalid", { phone: "555-0172" });
  const initial = await mk("E. M. Marshgate-Orr", "em.orr@fx241.invalid"), other = await mk("Linnet Averdale", "linnet@fx241.invalid", { phone: "555-0174", notes: "Linnet's own note" });
  for (const [who, amount, date, fundId] of [[eve, 120.25, "2025-02-03", "fnd_t2_gen"], [evie, 80.10, "2025-06-07", "fnd_t2_sch"], [initial, 15, "2026-01-09", "fnd_t2_gen"], [other, 60, "2025-02-04", "fnd_t2_gen"]])
    await api("POST", `/donors/${who}/gifts`, tok, { amount, date, fundId });
  await api("POST", `/donors/${evie}/interactions`, tok, { type: "note", note: `Evie Marshgate told us about ${clinic}` });
  await api("PATCH", `/donors/${evie}/contact`, tok, { phone: "555-0173" });   // a line in that record's own history
  // A merge with somebody else, since undone; two that stand; and one with an address the kept record gave up.
  const undone = await merge(eve, other);
  const back = await api("POST", `/data-health/merges/${undone}/undo`, tok, {});
  const inner = await merge(evie, initial), outer = await merge(eve, evie, { email: "other" });
  ok("setup: one merge undone, and one record inside another inside a third", back.status === 200 && (await people([evie, initial])).every(d => d.away), back.status);
  await q("UPDATE donor_merges SET created_at = NOW() - INTERVAL '40 days' WHERE id=$1", [inner]);
  await api("POST", "/tasks", tok, { donor_id: other, title: "Ask Linnet about Evie Marshgate and E. M. Marshgate-Orr" });
  await q("INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,stripe_customer_id,amount,interval,status) VALUES ('rs_fx241',$1,$2,'sub_fx241','cus_fx241',15,'month','active')", [ORG, initial]);

  const said = await api("GET", `/donors/${eve}/erase-check`, tok), names = (said.body.merged || []).map(m => m.name);
  ok("the Erase box is told which records go too, on which day, and whether the merge can still be undone",
    JSON.stringify(names) === JSON.stringify(["Evie Marshgate", "E. M. Marshgate-Orr"]) && said.body.merged.every(m => /^[A-Z][a-z]{2} \d{1,2}, \d{4}$/.test(m.on)) && said.body.merged[0].canUndo === true && said.body.merged[1].canUndo === false, said.body);
  ok("and of a plan that is on a merged record", /\$15 a month/.test(said.body.sentence || "") && (said.body.plans || []).length === 1, said.body);
  ok("somebody with nothing merged in is told of nothing", JSON.stringify((await api("GET", `/donors/${other}/erase-check`, tok)).body.merged) === "[]");

  const n0 = await records(), inward = await erase(evie);
  ok("a record merged into another isn't erased by itself, and nobody else is named", inward.status === 409 && inward.body.message === "This record was merged into another one. Erase that one instead."
    && await records() === n0 && (await people([evie]))[0].name === "Evie Marshgate", inward);
  const plan = await erase(eve);
  ok("a plan on a merged record is said before anything is erased", plan.status === 409 && plan.body.error === "active_plan" && !(await people([eve]))[0].erased, [plan.body, await people([eve])]);

  const hers = async () => JSON.stringify([await q("SELECT to_jsonb(d.*) - 'updated_at' AS d FROM donors d WHERE id=$1", [other]), await q("SELECT id, amount, date, fund_id FROM gifts WHERE donor_id=$1 ORDER BY id", [other])]);
  const before = await totals(), linnet = await hers();
  const done = await erase(eve, { planStays: true, asked: "donor_email" });
  ok("the erasure runs", done.status === 200, done);
  ok("the person and both records merged into them are erased", (await people([eve, evie, initial])).every(gone), await people([eve, evie, initial]));
  await nowhere("the family", ["Evangeline Marshgate", "Evie Marshgate", "Marshgate-Orr", "evangeline@", "evie@", "em.orr@", "555-0171", "555-0172", "555-0173", clinic]);
  ok("their own history went with every one of them", (await q("SELECT COUNT(*)::int AS n FROM person_changes WHERE org_id=$1 AND donor_id = ANY($2)", [ORG, [eve, evie, initial]]))[0].n === 0);
  const [rec] = await q("SELECT person_id, gifts_kept, gifts_kept_cents::int AS cents, notes_removed, plans_left FROM erasure_records WHERE org_id=$1 ORDER BY seq DESC LIMIT 1", [ORG]);
  ok("one record of the erasure, and its counts cover them all", await records() === n0 + 1 && rec.person_id === eve && rec.gifts_kept === 3 && rec.cents === 21535 && rec.notes_removed >= 1 && rec.plans_left === 1, rec);
  ok("every total, by fund and year, is what it was", JSON.stringify(await totals()) === JSON.stringify(before), { before, after: await totals() });
  ok("the other person of the undone merge is exactly as they were", await hers() === linnet, await hers());
  const [half] = await q("SELECT kept_name, merged_name, kept_before, merged_before FROM donor_merges WHERE id=$1", [undone]);
  ok("and only this person's side of that merge was cleared", half.kept_name === "Erased person" && JSON.stringify(half.kept_before) === "{}" && half.merged_name === "Linnet Averdale" && half.merged_before.email === "linnet@fx241.invalid", half);

  const undo = await api("POST", `/data-health/merges/${outer}/undo`, tok, {}), split = await api("POST", `/donors/${eve}/split-to-household`, tok, { mergeId: outer });
  ok("the merge can't be undone, and Steward says why", undo.status === 409 && undo.body.sentence === "This person was erased, so the merge can't be undone.", undo);
  ok("nor split into a household", split.status >= 400 && (await people([eve, evie, initial])).every(gone), split);
  ok("the record offers no Split", (await api("GET", `/donors/${eve}/merged-from`, tok)).body.merge === null);
  ok("Data health offers no Undo for it", !(await api("GET", "/data-health/merges", tok)).body.merges.some(m => m.id === outer));
  ok("the erased line counts one person", (await require("../../server/erasure/records").line((s, a) => { let i = 0; return q(s.replace(/\?/g, () => `$${++i}`), a); }, ORG)).people === await records());

  // The other way round: they were merged into somebody else by mistake, and that was undone. The living person keeps their own.
  const living = await mk("Marcellus Thornbury", "marcellus@fx241.invalid", { phone: "555-0181" }), wrong = await mk("Cressida Vell", "cressida@fx241.invalid", { phone: "555-0182" });
  await q("UPDATE donors SET email2 = NULL, address = '9 Cressida Lane' WHERE id=$1", [wrong]);
  const mistake = await merge(living, wrong), put2 = await api("POST", `/data-health/merges/${mistake}/undo`, tok, {});
  const his = async () => JSON.stringify(await q("SELECT to_jsonb(d.*) - 'updated_at' AS d FROM donors d WHERE id=$1", [living]));
  const him = await his();
  await erase(wrong);
  ok("somebody merged into another by mistake, undone, then erased: only they are", put2.status === 200 && (await people([wrong])).every(gone) && await his() === him, [put2.status, await people([wrong, living])]);
  await nowhere("the undone merge", ["Cressida", "555-0182"]);
  const [theirs] = await q("SELECT kept_name, merged_name, kept_before, merged_before FROM donor_merges WHERE id=$1", [mistake]);
  ok("and the living person's side of it stays", theirs.kept_name === "Marcellus Thornbury" && theirs.kept_before.email === "marcellus@fx241.invalid" && theirs.merged_name === "Erased person" && JSON.stringify(theirs.merged_before) === "{}", theirs);
  // A plan that only a merged record names.
  const top = await mk("Philippa Dray", "philippa@fx241.invalid"), low = await mk("Pip Dray", "pip@fx241.invalid");
  await merge(top, low);
  await q("UPDATE donors SET stripe_subscription_id = 'sub_fx241_record', stripe_subscription_status = 'active' WHERE id=$1", [low]);
  ok("a plan only a merged record names stops the erasure until it is settled", (await erase(top)).body.error === "active_plan" && !!(await api("GET", `/donors/${top}/erase-check`, tok)).body.sentence);
  await q("UPDATE donors SET stripe_subscription_status = 'canceled' WHERE id=$1", [low]);
  ok("and one that has ended doesn't", (await erase(top)).status === 200 && (await people([top, low])).every(gone));

  // ── lent ─────────────────────────────────────────────────────────────────
  // Merged into somebody, who was merged into somebody else, both undone since. Each living person keeps every word of their own.
  const w = crypto.randomBytes(4).toString("hex"), tag = `Ward ${w}`, street = `9 Larch ${w} Row`;
  const lentBy = await mk("Ottoline Hazelgrove", "ottoline@fx241.invalid", { phone: "555-0191" }), near = await mk("Rupert Ingleby", null), far = await mk("Saskia Mountjoy", "saskia@fx241.invalid");
  const set = (id, o) => q(`UPDATE donors SET ${Object.keys(o).map((k, i) => `${k} = $${i + 2}`).join(", ")} WHERE id=$1`, [id, ...Object.values(o)]);
  await set(lentBy, { tags: JSON.stringify([tag, "Gala"]), custom_fields: JSON.stringify({ unit: `bay ${w}` }), address: street, city: "Sorrel Bay", employer: `Hazel ${w} Ltd`, notes: `Lent ${w} words`, deceased_note: null });
  await set(near, { tags: JSON.stringify(["Board", "Gala"]), city: "Dunmere", address: "1 Own Street", custom_fields: JSON.stringify({ seat: "aisle" }) });
  const l1 = await merge(near, lentBy, { address: "kept", city: "kept" });
  await set(near, { tags: JSON.stringify(["Board", "Gala", tag, "Choir"]) });   // a tag she added while they were one
  await set(near, { phone: "555-0199" });                                       // their phone put right, in place of the one that was lent
  await set(near, { city: "Sorrel Bay" });                                      // typed for this person: the merge kept Dunmere
  await set(near, { notes: `Lent ${w} words. Rupert likes tea.` });             // her own words, written after the lent ones
  const extra = await mk("Rory Ingleby", "rory@fx241.invalid"), l3 = await merge(near, extra);
  await q("INSERT INTO import_person_changes (org_id, import_id, donor_id, before, after) VALUES ($1,'imp_fx241',$2,$3,$4)", [ORG, near, JSON.stringify({ email: "ottoline@fx241.invalid" }), JSON.stringify({ email: "rupert.new@fx241.invalid" })]);
  const l2 = await merge(far, near);
  for (const m of [l2, l1]) { const r = await api("POST", `/data-health/merges/${m}/undo`, tok, {}); if (r.status !== 200) throw new Error("undo: " + JSON.stringify(r.body)); }
  const liveNow = async () => JSON.stringify(await q("SELECT to_jsonb(d.*) - 'updated_at' AS d FROM donors d WHERE id = ANY($1) ORDER BY id", [[near, far]])), liveWas = await liveNow();
  const lent = async () => JSON.stringify([await q("SELECT before, after FROM person_changes WHERE org_id=$1 AND donor_id = ANY($2)", [ORG, [near, far]]), await q("SELECT before, after FROM import_person_changes WHERE org_id=$1", [ORG]),
    await q("SELECT kept_name, merged_name, kept_before, merged_before, set_aside, reasons, gift_undo FROM donor_merges WHERE org_id=$1 AND id = ANY($2)", [ORG, [l1, l2, l3]])]);
  const THEIRS = [tag, `bay ${w}`, street, `Hazel ${w}`, `Lent ${w}`, "ottoline", "Hazelgrove", "555-0191"], held = t => THEIRS.filter(x => t.toLowerCase().includes(x.toLowerCase()));
  ok("setup: what was lent is in the other people's history", held(await lent()).length >= 6, held(await lent()));
  await erase(lentBy);
  ok("what an undone merge lent is in nobody's history and no merge row, however many merges deep", held(await lent()).length === 0, held(await lent()));
  const pages = JSON.stringify([(await api("GET", `/donors/${near}/history`, tok)).body, (await api("GET", `/donors/${far}/history`, tok)).body]);
  ok("nor on the page she reads it on", held(pages).length === 0, held(pages));
  const own = JSON.stringify(await q("SELECT before, after FROM person_changes WHERE org_id=$1 AND donor_id=$2", [ORG, near]));
  ok("every edit made to the living person meanwhile stays", ["Choir", "555-0199", "Sorrel Bay", "Rupert likes tea."].every(x => own.includes(x)), own);
  ok("a tag both of them had stays", (await q("SELECT 1 FROM person_changes WHERE org_id=$1 AND donor_id=$2 AND before->>'tags' LIKE '%Gala%' AND after->>'tags' LIKE '%Gala%' AND after->>'tags' LIKE '%Choir%'", [ORG, near])).length >= 1, own);
  ok("and both living records are untouched", await liveNow() === liveWas);
  // A merge that still stands kept a copy of the living person as they were then. Undoing it now brings back nothing of the erased one.
  const late = await api("POST", `/data-health/merges/${l3}/undo`, tok, {});
  ok("undoing the other merge later brings nothing of theirs back", late.status === 200 && held(JSON.stringify([await liveNow(), await lent()])).length === 0, [late.status, held(await liveNow()), held(await lent())]);

  // The wrong merge undone and the right one made straight after: that one is between two living people, and its Undo puts everything back.
  const slip = await mk("Hesper Quillgate", "hesper@fx241.invalid", { phone: "555-0195" }), right = await mk("Alban Trewick", "alban@fx241.invalid"), twin = await mk("A. Trewick", "alban2@fx241.invalid"), giver = await mk("Dorcas Penhale", "dorcas@fx241.invalid");
  await api("POST", `/donors/${giver}/gifts`, tok, { amount: 40, date: "2025-03-03", fundId: "fnd_t2_gen" });
  const shared = (await q("SELECT id FROM gifts WHERE org_id=$1 AND donor_id=$2", [ORG, giver]))[0].id;
  for (const [id, who] of [["sc_fx1", right], ["sc_fx2", twin]]) await q("INSERT INTO gift_soft_credits (id, org_id, gift_id, donor_id, amount, created_by) VALUES ($1,$2,$3,$4,40,'system:test')", [id, ORG, shared, who]);
  const credits = async () => JSON.stringify(await q("SELECT id, donor_id, amount::text FROM gift_soft_credits WHERE org_id=$1 AND gift_id=$2 ORDER BY id", [ORG, shared]));
  const two2 = async () => JSON.stringify(await q("SELECT to_jsonb(d.*) - 'updated_at' AS d FROM donors d WHERE id = ANY($1) ORDER BY id", [[right, twin]]));
  await api("POST", `/data-health/merges/${await merge(right, slip)}/undo`, tok, {});
  // The same phone, but Alban's own now: typed for them after the Undo.
  await q("UPDATE donors SET phone='555-0195' WHERE id=$1", [right]);
  const creditsWas = await credits(), twoWas = await two2();
  const next = await merge(twin, right), copy = async () => JSON.stringify(await q("SELECT set_aside, gift_undo, kept_before, merged_before FROM donor_merges WHERE id=$1", [next])), copyWas = await copy();
  ok("setup: the right merge set a credit aside", (await q("SELECT jsonb_array_length(set_aside) AS n FROM donor_merges WHERE id=$1", [next]))[0].n === 1);
  await erase(slip);
  ok("a merge made just after the undone one keeps everything its own Undo needs", await copy() === copyWas, await copy());
  const righted = await api("POST", `/data-health/merges/${next}/undo`, tok, {});
  ok("and undoing it puts both people and both soft credits back", righted.status === 200 && await credits() === creditsWas && await two2() === twoWas, [righted.status, creditsWas, await credits()]);

  // ── words ────────────────────────────────────────────────────────────────
  const full = await mk("Marigold Ellisander", "marigold@fx241.invalid"), short = await mk("Marigold", "m2@fx241.invalid"), namesake = await mk("Marigold Thornquist", "mt@fx241.invalid");
  await merge(full, short, { name: "kept" });
  await api("POST", `/donors/${namesake}/interactions`, tok, { type: "note", note: "Marigold Thornquist called about Marigold Ellisander." });
  await q("INSERT INTO import_file_rows (org_id, import_id, n, line, kind, who, cents) VALUES ($1,'imp_fx241',1,1,'skipped','Marigold',0)", [ORG]);
  await q("INSERT INTO households (id, org_id, name, created_by) VALUES ('hh_fx241',$1,'The Thornquists','system:test')", [ORG]);
  await set(short, { household_id: "hh_fx241" });
  const home = await mk("Marigold", "m3@fx241.invalid");
  await q("INSERT INTO receipts (id, org_id, donor_id, type, household_id, receipt_number, amount, deductible_amount, snapshot, created_by) VALUES ('rcp_fx241', $1, $2, 'household_year_end', 'hh_fx241', 'FX241', 0, 0, $3, 'system:test')", [ORG, namesake, JSON.stringify({ donorName: "The Thornquists", members: [{ name: "Marigold", id: home }], lineItems: [] })]);
  await q("INSERT INTO receipts (id, org_id, donor_id, type, household_id, receipt_number, amount, deductible_amount, snapshot, created_by) VALUES ('rcp_fx241b', $1, $2, 'household_year_end', 'hh_fx241', 'FX241B', 0, 0, $3, 'system:test')", [ORG, namesake, JSON.stringify({ memberIds: [short, namesake], members: [{ name: "Marigold" }, { name: "Marigold Thornquist" }], lineItems: [{ giver: "Marigold" }] })]);
  // The one-word name can be the one the merge kept: the fuller name is still the only one looked for.
  const longer = await mk("Clement Ashgrove", "clement@fx241.invalid"), clipped = await mk("Clement", "c2@fx241.invalid");
  await merge(longer, clipped, { name: "other" });
  await api("POST", `/donors/${namesake}/interactions`, tok, { type: "note", note: "In clement weather we call Clement Ashgrove." });
  await erase(full); await erase(longer);
  ok("the same when the merge kept the shorter name", (await q("SELECT 1 FROM interactions WHERE org_id=$1 AND donor_id=$2 AND note = 'In clement weather we call an erased person.'", [ORG, namesake])).length === 1, await q("SELECT note FROM interactions WHERE org_id=$1 AND donor_id=$2", [ORG, namesake]));
  const paper1 = (await q("SELECT snapshot, voided_at FROM receipts WHERE id='rcp_fx241b'"))[0];
  ok("a household's statement they are on no longer names them, one word or not", !!paper1.voided_at && paper1.snapshot.members[0].name === "Erased person" && paper1.snapshot.members[1].name === "Marigold Thornquist" && paper1.snapshot.lineItems[0].giver === "Erased person", paper1);
  const note = (await q("SELECT note FROM interactions WHERE org_id=$1 AND donor_id=$2 AND type='note' AND note LIKE '%Thornquist%'", [ORG, namesake]))[0].note;
  ok("a one-word name a merged record had changes nobody else's words, and the full name still goes", note === "Marigold Thornquist called about an erased person.", note);
  ok("nor a file row, nor a household's statement, that only says that word", (await q("SELECT who FROM import_file_rows WHERE org_id=$1 AND import_id='imp_fx241'", [ORG]))[0].who === "Marigold"
    && (await q("SELECT voided_at FROM receipts WHERE id='rcp_fx241'"))[0].voided_at === null, await q("SELECT snapshot, voided_at FROM receipts WHERE id='rcp_fx241'"));

  const target = await mk("Quillfeather", "office@fx241.invalid");
  await api("POST", `/donors/${namesake}/interactions`, tok, { type: "note", note: "Marigold works at Quillfeather." });
  await erase(target);
  ok("somebody whose only name is one word is still taken out of others' words", (await q("SELECT 1 FROM interactions WHERE org_id=$1 AND note = 'Marigold works at an erased person.'", [ORG])).length === 1);

  // ── twice, and an address two people share ───────────────────────────────
  const twice = await erase(full);
  ok("somebody already erased can't be erased again, and Steward says so", twice.status === 409 && twice.body.message === "This person was already erased.", twice);
  const pat = await mk("Patience Orrick", "home.orrick@fx241.invalid"), jude = await mk("Jude Orrick", null);
  for (const [id, who, name] of [["va_fx1", jude, "Jude Orrick"], ["va_fx2", pat, "Patience Orrick"], ["va_fx3", null, "Patience O."]])
    await q("INSERT INTO volunteer_applications (id, org_id, person_id, name, email) VALUES ($1,$2,$3,$4,'home.orrick@fx241.invalid')", [id, ORG, who, name]);
  await erase(pat);
  ok("a living person's volunteer application stays, though it came from an address they shared", JSON.stringify((await q("SELECT id FROM volunteer_applications WHERE org_id=$1 AND id LIKE 'va_fx%'", [ORG])).map(r => r.id)) === '["va_fx1"]');

  // ── together ─────────────────────────────────────────────────────────────
  const pair = async n => { const a = await mk(`Kestrel Vantongeren ${n}`, `kestrel${n}@fx241.invalid`), b = await mk(`Kes Vantongeren ${n}`, `kes${n}@fx241.invalid`); return { a, b, m: await merge(a, b) }; };
  const locked = async n => until(async () => (await q("SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'"))[0].n >= n, 8000);
  // The erasure has done everything but number itself when Undo is pressed.
  const one = await pair(1), pg = new Client({ connectionString: process.env.DATABASE_URL, ssl: false });
  await pg.connect();
  await pg.query("SELECT pg_advisory_lock(hashtext($1))", ["erasure-number:" + ORG]);
  const e1 = raw("POST", `/donors/${one.a}/erase`, { confirm: "ERASE" }), w1 = await locked(1);
  const u1 = raw("POST", `/data-health/merges/${one.m}/undo`, {}), w2 = await locked(2);
  await pg.query("SELECT pg_advisory_unlock(hashtext($1))", ["erasure-number:" + ORG]);
  const [r1, r2] = [await e1, await u1];
  ok("an Undo pressed while the erasure is finishing is refused, and both stay erased", w1 && w2 && r1.status === 200 && r2.status === 409 && (await people([one.a, one.b])).every(gone), [w1, w2, r1.status, r2.status, r2.text.slice(0, 200), await people([one.a, one.b])]);
  // The erasure has them and is part of the way through their gifts when Undo is pressed: neither waits for the other for good.
  const four = await pair(4);
  await api("POST", `/donors/${four.a}/gifts`, tok, { amount: 10, date: "2026-01-10", fundId: "fnd_t2_gen" });
  await pg.query("BEGIN"); await pg.query("SELECT 1 FROM gifts WHERE donor_id=$1 FOR UPDATE", [four.a]);
  const e4 = raw("POST", `/donors/${four.a}/erase`, { confirm: "ERASE" }), w7 = await locked(1);
  const u4 = raw("POST", `/data-health/merges/${four.m}/undo`, {}), w8 = await locked(2);
  await pg.query("COMMIT");
  const [r7, r8] = [await e4, await u4];
  ok("an Undo pressed half way through the erasure is refused, and neither fails", w7 && w8 && r7.status === 200 && r8.status === 409 && (await people([four.a, four.b])).every(gone), [w7, w8, r7.status, r8.status]);
  // The Undo is half way when Erase is pressed: they are two people again, and only the one she erased goes.
  const two = await pair(2);
  await pg.query("BEGIN"); await pg.query("SELECT 1 FROM donors WHERE id=$1 FOR UPDATE", [two.b]);
  const u2 = raw("POST", `/data-health/merges/${two.m}/undo`, {}), w3 = await locked(1);
  const e2 = raw("POST", `/donors/${two.a}/erase`, { confirm: "ERASE" }), w4 = await locked(2);
  await pg.query("COMMIT");
  const [r3, r4] = [await u2, await e2], [ka, kb] = await people([two.a, two.b]);
  ok("an erasure pressed while the Undo is finishing takes only the person it named", w3 && w4 && r3.status === 200 && r4.status === 200 && gone(ka) && !kb.erased && !kb.away && kb.name === "Kes Vantongeren 2" && kb.email === "kes2@fx241.invalid", [w3, w4, r3.status, r4.status, ka, kb]);
  // Somebody is being merged into them as they are erased.
  const third = await mk("Ambrose Tillinghast", "ambrose@fx241.invalid"), into = await mk("Rosalind Tillinghast", "rosalind@fx241.invalid");
  await pg.query("SELECT pg_advisory_lock(hashtext($1))", ["erasure-number:" + ORG]);
  const e3 = raw("POST", `/donors/${into}/erase`, { confirm: "ERASE" }), w5 = await locked(1);
  const m3 = raw("POST", "/data-health/merge", { keptId: into, mergedId: third }), w6 = await locked(2);
  await pg.query("SELECT pg_advisory_unlock(hashtext($1))", ["erasure-number:" + ORG]);
  const [r5, r6] = [await e3, await m3], [am] = await people([third]);
  ok("nobody is merged into a record that was erased a moment before", w5 && w6 && r5.status === 200 && r6.status >= 400 && !am.away && am.name === "Ambrose Tillinghast", [w5, w6, r5.status, r6.status, am]);
  await pg.end();
  const [{ n: bad }] = await q("SELECT COUNT(*)::int AS n FROM erasure_records r JOIN donors d ON d.id = r.person_id WHERE r.org_id=$1 AND d.erased_at IS NULL", [ORG]);
  ok("no erasure is on record for somebody who isn't erased", bad === 0, bad);

  // ── marks ────────────────────────────────────────────────────────────────
  const list = async like => (await q("SELECT email, source, reason FROM email_suppressions WHERE org_id=$1 AND LOWER(email) LIKE $2 ORDER BY email, id", [ORG, like]));
  const quietly = await mk("Tobias Wrenfield", "Tobias.W@fx241.invalid"), never = await mk("Ione Pellworth", "ione@fx241.invalid"), fine = await mk("Casper Dunmore", "casper@fx241.invalid"), already = await mk("Maud Ellery", "maud@fx241.invalid");
  await q("UPDATE donors SET do_not_email = true, email2 = 'Tobias.Two@fx241.invalid' WHERE id=$1", [quietly]);
  await q("UPDATE donors SET do_not_contact = true WHERE id=$1", [never]);
  await q("UPDATE donors SET do_not_email = true WHERE id=$1", [already]);
  await q("INSERT INTO email_suppressions (id,org_id,email,reason,source) VALUES ('sup_fx241',$1,'maud@fx241.invalid','unsubscribed','unsubscribe_link')", [ORG]);
  for (const id of [quietly, never, fine, already]) await erase(id);
  const kept = await list("%@fx241.invalid");
  const of = e => kept.filter(r => r.email === e);
  ok("somebody marked do not email: every address they had is on the do-not-email list, once, in small letters", of("tobias.w@fx241.invalid").length === 1 && of("tobias.two@fx241.invalid").length === 1, kept);
  ok("the same for do not contact", of("ione@fx241.invalid").length === 1, kept);
  ok("each line says it came from an erasure, and names nobody", [...of("tobias.w@fx241.invalid"), ...of("ione@fx241.invalid")].every(r => /erasure/.test(r.source) && !/wrenfield|pellworth|tobias|ione/i.test(r.source + r.reason)), kept);
  ok("nobody who wasn't marked is put on it", kept.length === 4, kept);
  ok("a line that was there stays as it was, and isn't doubled", of("maud@fx241.invalid").length === 1 && of("maud@fx241.invalid")[0].source === "unsubscribe_link", kept);
  // The mark is on the record that was merged in, taken off the kept one by hand since.
  const plain = await mk("Leopold Ashcombe", "leopold@fx241.invalid"), marked = await mk("Leo Ashcombe", "leo@fx241.invalid");
  await q("UPDATE donors SET do_not_email = true WHERE id=$1", [marked]); await merge(plain, marked); await q("UPDATE donors SET do_not_email = false WHERE id=$1", [plain]);
  await erase(plain);
  ok("a mark on a merged record keeps that record's address", (await list("leo@%")).length === 1 && (await list("leopold@%")).length === 0, await list("leo%"));

  // ── files ────────────────────────────────────────────────────────────────
  const paper = await mk("Gwendolyn Harrowgate", "gwen@fx241.invalid"), friend = await mk("Silas Brook", "silas@fx241.invalid");
  const put = async (who, text) => { const n = (await api("POST", `/donors/${who}/interactions`, tok, { type: "note", note: "a letter" })).body, id = n.id || n.interaction.id;
    const f = await api("POST", `/interactions/${id}/attachments`, tok, { fileName: "Letter.txt", file: "data:text/plain;base64," + Buffer.from(text).toString("base64") }); if (f.status !== 201) throw new Error(JSON.stringify(f.body));
    return (await q("SELECT asset_id FROM interaction_attachments WHERE org_id=$1 AND interaction_id=$2", [ORG, id]))[0].asset_id; };
  const only = await put(paper, "a private letter"), both = await put(paper, "the same leaflet"); await put(friend, "the same leaflet");
  await erase(paper);
  const stored = async id => (await q("SELECT (deleted_at IS NULL) AS live FROM portal_assets WHERE id=$1", [id]))[0];
  ok("a file on their notes is gone, the row and the file", (await q("SELECT 1 FROM interaction_attachments WHERE org_id=$1 AND donor_id=$2", [ORG, paper])).length === 0 && !(await stored(only)), await stored(only));
  ok("the same file on somebody else's note stays", !!(await stored(both)) && (await stored(both)).live && (await api("GET", `/donors/${friend}/attachments`, tok)).body.attachments.length === 1, await stored(both));
  ok("the record of the erasure counts both", (await q("SELECT files_removed AS n FROM erasure_records WHERE org_id=$1 ORDER BY seq DESC LIMIT 1", [ORG]))[0].n === 2);

  // ── links ────────────────────────────────────────────────────────────────
  const vol = await mk("Perpetua Langstroth", "perpetua@fx241.invalid");
  await q("UPDATE donors SET last_gift_amount = 4321, stripe_customer_id = 'cus_fx241p', express_pm_id = 'pm_fx241' WHERE id=$1", [vol]);
  const hours = new URL(hoursLink("http://x", ORG, vol, 30)).searchParams.get("token"), session = "s".repeat(40), video = "v".repeat(43);
  const signed = o => { const p = Buffer.from(JSON.stringify(o)).toString("base64url"); return `${p}.${crypto.createHmac("sha256", process.env.RECOVERY_LINK_SECRET || SECRET).update(p).digest("base64url")}`; };
  await q("INSERT INTO supporter_sessions (id,org_id,person_id,token_hash,expires_at) VALUES ('ss_fx241',$1,$2,$3,NOW() + INTERVAL '1 day')", [ORG, vol, crypto.createHash("sha256").update(session).digest("hex")]);
  await q("INSERT INTO video_thanks (id,org_id,donor_id,token,created_by) VALUES ('vt_fx241',$1,$2,$3,'system:test')", [ORG, vol, video]);
  const open = async () => ({ hours: (await page("GET", `/volunteer/log?token=${encodeURIComponent(hours)}`)).status, you: /Perpetua/.test((await page("GET", `/you/${slug}`, null, `steward_you=${session}`)).text), video: (await page("GET", `/v/${video}`)).status });
  const was = await open();
  ok("setup: each link opens for somebody on file", was.hours === 200 && was.you && was.video === 200, was);
  await erase(vol);
  const now = await open();
  ok("an erased person's hours page, own page and video open for nobody", now.hours === 404 && !now.you && now.video === 404, now);
  const wrote = await page("POST", "/volunteer/log", { token: hours, date: "2026-02-02", hours: "2" });
  ok("and no hours can be logged from their link", wrote.status === 404 && (await q("SELECT 1 FROM volunteer_shifts WHERE org_id=$1 AND person_id=$2", [ORG, vol])).length === 0, wrote.status);
  const tap = await raw("POST", `/express/${slug}/charge`, { session: signed({ donorId: vol, orgId: ORG, k: "express", exp: Math.floor(testNow() / 1000) + 600 }), amount: 25 });
  ok("a card they saved can't be charged from an old one-tap window", tap.status >= 400 && tap.status !== 401, [tap.status, tap.text.slice(0, 200)]);
}

module.exports = { checks };
