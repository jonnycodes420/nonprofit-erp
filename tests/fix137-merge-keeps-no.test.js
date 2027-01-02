// tests/fix137-merge-keeps-no.test.js · FIX-137. A MERGE NEVER LOSES A NO, AND NEITHER DOES UNDOING OR CANCELLING ONE.
// guards: INV-24 (docs/INVARIANTS.md)
//
// Do not call and "never send automatic email" were added to donors after the merge's list of marks was typed, so a merge
// dropped both: a campaign to the kept record sent 0 emails before the merge and 1 after. Undo wrote both records back from
// the copies, so a mark set since was gone. And "Bring them back and merge" restored somebody before the Merge screen opened,
// so Cancel left two live records.
//
//   §1 every mark, both ways round, through Compare and through the bulk merge     §2 the campaign: 0 before, 0 after
//   §3 a wrong-number mark stays with its number        §4 Undo: nothing changed, then each mark set since
//   §5 the Trash: Cancel, Merge, Undo, both ways round; who may not; a merge refused halfway        §6 the count script
//   Undo's sentence, word for word, beside each case (FIX-146 item 3): main sent none, so both screens made one up
//   §7 §8 FIX-146: an unsubscribe stays with the person, and the people who unsubscribed before (tests/lib/fix146Checks.js)
//
// What would make it fail: taking do_not_call out of OR_FLAGS (planted: §1 red), an Undo that writes the copies back without
// asking what is new (planted: §4 red), a second list of marks, today's date on the way back to the Trash.
"use strict";
const bcrypt = require("bcryptjs");
const http = require("http");
const path = require("path");
const { spawnSync } = require("child_process");
const { ok, summary, q, api, login, closeDb, mailTypesOn, SINK_PORT } = require("./helpers");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");

const ORG = "org_fix137", OTHER = "org_fix137b", ADMIN = "fix137admin@example.org", MEMBER = "fix137member@example.org";
const NOS = ["do_not_contact", "do_not_solicit", "do_not_mail", "do_not_email", "do_not_call", "auto_email_never", "is_client"];
const NEVER = { auto_email_never: true, auto_email: false, auto_email_by: "u_set", auto_email_by_name: "Who Set It", auto_email_at: "2026-10-05T14:00:00.000Z" };
const SAID = { do_not_contact: "do not contact", do_not_solicit: "do not ask for money", do_not_mail: "do not mail", do_not_email: "do not email", do_not_call: "do not call", auto_email_never: "never send automatic email" };
const setOf = m => (m === "auto_email_never" ? NEVER : { [m]: true });

let n = 0;
// Made-up people. `days` is how long ago the record was made: the bulk merge keeps the older one.
async function person(tag, set = {}, { org = ORG, days = 10, email = null, name = null, by = "u_fix137" } = {}) {
  const id = `d137_${tag}`, cols = Object.keys(set);
  await q(`INSERT INTO donors (id,org_id,name,email,status,stage,total_giving,gift_count,person_types,created_by,created_by_name,created_at${cols.map(c => "," + c).join("")})
    VALUES ($1,$2,$3,$4,'active','steward',0,0,'["donor"]'::jsonb,$5,'Test Admin',NOW() - make_interval(days => $6::int)${cols.map((_, i) => ",$" + (i + 7)).join("")})`,
  [id, org, name || `Person ${tag}`, email || `${tag}@fix137.test`, by, days, ...Object.values(set)]);
  return id;
}
// Two records of one person: the same name and email.
async function two(tag, a = {}, b = {}, { daysA = 20, daysB = 10 } = {}) {
  const k = `${tag}${++n}`, as = { email: `${k}@fix137.test`, name: `Marlow Tansy ${k.replace(/\d/g, d => "abcdefghij"[d])}` };
  return [await person(`${k}_a`, a, { ...as, days: daysA }), await person(`${k}_b`, b, { ...as, days: daysB })];
}
const row = id => q("SELECT * FROM donors WHERE id=$1", [id]).then(r => r[0]);
const whole = id => q("SELECT to_jsonb(d.*) AS j FROM donors d WHERE id=$1", [id]).then(r => JSON.stringify(r[0].j));
// The audit log's row is written once the answer has gone, so a check that reads it waits for it.
const written = async (sql, args) => { for (let i = 0; i < 100; i++) { const r = await q(sql, args); if (r.length) return r; await new Promise(z => setTimeout(z, 50)); } return []; };
const trashRows = id => q("SELECT id, row_data->'__why' AS why, created_by, created_by_name, created_at FROM deleted_records WHERE table_name='donors' AND record_id=$1 AND restored_at IS NULL", [id]);

(async () => {
  const MAIL = [];
  const sink = http.createServer((req, res) => { let b = ""; req.on("data", c => { b += c; }); req.on("end", () => { let j = {}; try { j = JSON.parse(b); } catch { /* not json */ }
    MAIL.push(JSON.stringify(j.to || "")); res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ id: "sunk_" + MAIL.length })); }); });
  await new Promise(r => { sink.on("error", r); sink.listen(SINK_PORT, r); });
  const cols = await q("SELECT DISTINCT table_name AS t FROM information_schema.columns WHERE column_name='org_id' AND table_schema='public' AND table_name <> 'audit_log'");
  for (const org of [ORG, OTHER]) for (let pass = 0; pass < 5; pass++) {
    for (const { t } of cols) await q(`DELETE FROM "${t}" WHERE org_id = $1`, [org]).catch(() => {});
    if (await q("DELETE FROM orgs WHERE id = $1", [org]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,emails_enabled,onboarded_at,receipt_address,legal_name,ein,receipt_signature_name,receipt_signature_title)
    VALUES ($1,'Keeps No Org','fix137',1,'active','team','America/New_York',NOW(),true,NOW(),'12 Quay Street, Saltmarsh, ME 04101','Keeps No Inc','12-3456713','Test Admin','Director')`, [ORG]);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,emails_enabled) VALUES ($1,'Another Org','fix137b',1,'active','growth',false)`, [OTHER]);
  const pw = await bcrypt.hash("loadtest1234", 8);
  await q(`INSERT INTO users (id,org_id,name,email,password_hash,role) VALUES ('u_fix137',$1,'Test Admin',$2,$4,'admin'),('u_fix137m',$1,'Test Member',$3,$4,'member')`, [ORG, ADMIN, MEMBER, pw]);
  const tok = await login(ADMIN), member = await login(MEMBER);
  const merge = (keptId, mergedId, more = {}, t = tok) => api("POST", "/data-health/merge", t, { keptId, mergedId, ...more });
  const undo = r => api("POST", `/data-health/merges/${r.body.mergeId}/undo`, tok, {});
  // FIX-146 item 3: the one sentence both screens show, word for word, as Jonathan approved it.
  const says = (what, r, words) => ok(`Undo says it: ${what}`, r.body.sentence === words, { said: r.body.sentence, want: words });
  const BACK = "Undone. Both records are back as they were.", GONE = "Undone. One record is back, and the other is in the Trash again, where it was.",
    STAYS = why => `Undone. Both records are on file. The one that came from the Trash stays, because ${why}.`, SET = w => `Both are now marked ${w}, because that was set while they were one record.`;

  // ── §1 every mark, both ways round, by Compare and in bulk
  console.log("\n§1 the kept record has every no either one had");
  const made = [];
  for (const m of [...NOS, "deceased"]) for (const on of ["merged", "kept"]) for (const door of ["Compare", "bulk"]) {
    const [kept, merged] = await two(`m${m.replace(/_/g, "")}`, on === "kept" ? setOf(m) : {}, on === "merged" ? setOf(m) : {});
    made.push({ m, on, door, kept, merged });
  }
  const forBulk = made.filter(x => x.door === "bulk");
  const preview = (await api("GET", "/data-health/bulk-preview", tok)).body.pairs || [];
  const keys = forBulk.map(x => preview.find(p => p.keptId === x.kept && p.mergedId === x.merged)).filter(Boolean).map(p => p.key);
  const bulk = await api("POST", "/data-health/bulk-merge", tok, { keys });
  ok("fixture: the bulk merge took every pair, the older record kept", keys.length === forBulk.length && (bulk.body.merged || []).length === forBulk.length, { keys: keys.length, of: forBulk.length, skipped: bulk.body.skipped });
  for (const x of made.filter(y => y.door === "Compare")) x.res = await merge(x.kept, x.merged);
  for (const m of [...NOS, "deceased"]) {
    const lost = [];
    for (const x of made.filter(y => y.m === m)) if ((await row(x.kept))[m] !== true) lost.push(`${x.door}, marked on the ${x.on} one`);
    ok(`${m}: still marked, whichever record had it, by Compare and in bulk`, !lost.length, lost);
  }
  const mine = made.find(x => x.m === "auto_email_never" && x.on === "merged" && x.door === "Compare"), nv = await row(mine.kept);
  ok("Never says who set it and when, from the record that had it", nv.auto_email === false && nv.auto_email_by === "u_set" && nv.auto_email_by_name === "Who Set It" && new Date(nv.auto_email_at).toISOString() === NEVER.auto_email_at, { by: nv.auto_email_by, at: nv.auto_email_at });
  const ALWAYS = { auto_email: true, auto_email_never: false, auto_email_by: "u_always", auto_email_by_name: "Said Always", auto_email_at: "2026-10-20T14:00:00.000Z" };
  const [a1, a2] = await two("alw", ALWAYS, NEVER), [a3, a4] = await two("alw", NEVER, ALWAYS), [a5, a6] = await two("alw", {}, ALWAYS), [a7, a8] = await two("alw", NEVER, { ...NEVER, auto_email_by_name: "Somebody Else" });
  for (const [k, g] of [[a1, a2], [a3, a4], [a5, a6], [a7, a8]]) await merge(k, g);
  const [r1, r3, r5, r7] = [await row(a1), await row(a3), await row(a5), await row(a7)];
  ok("Never wins over Always, whichever is kept", r1.auto_email_never && !r1.auto_email && r1.auto_email_by_name === "Who Set It" && r3.auto_email_never && !r3.auto_email && r3.auto_email_by_name === "Who Set It", { r1: r1.auto_email_by_name, r3: r3.auto_email_by_name });
  ok("Always on the other record is not carried, and when both said Never the kept one's own stays", !r5.auto_email && !r5.auto_email_never && r7.auto_email_never && r7.auto_email_by_name === "Who Set It", { r5: r5.auto_email, r7: r7.auto_email_by_name });

  // ── §2 the campaign
  console.log("\n§2 a campaign to the kept record");
  await mailTypesOn(ORG, "everyone");
  const send = async (name, ids) => {
    const from = MAIL.length, blocks = [{ type: "header" }, { type: "richtext", blocks: [{ type: "p", text: "The garden gate is painted green." }] }, { type: "signature", name: "Test Admin", title: "Director" }, { type: "footer" }];
    const c = (await api("POST", "/campaigns", tok, { name, subject: "News from the garden", segment: { mode: "manual", donorIds: ids }, emailBlocks: blocks, body: "" })).body;
    const r = await api("POST", `/campaigns/${c.id}/send`, tok, {});
    for (let i = 0; i < 80; i++) { const [s] = await q("SELECT status FROM campaigns WHERE id=$1", [c.id]); if (!s || ["sent", "failed"].includes(s.status)) break; await new Promise(z => setTimeout(z, 100)); }
    return { status: r.status, emails: MAIL.length - from };
  };
  // two addresses, so nothing but the mark itself stops the email
  const c1 = await person("camp_kept", {}, { days: 20 }), c2 = await person("camp_never", NEVER), c3 = await person("camp_plain");
  const control = await send("To somebody unmarked", [c3]), before = await send("Before the merge", [c2]);
  await merge(c1, c2, { choices: { email: "other" } });
  const after = await send("After the merge", [c1]);
  ok("fixture: a campaign to somebody unmarked is one email", control.emails === 1, control);
  ok("a campaign to somebody on Never: 0 emails before the merge, 0 after", before.emails === 0 && after.emails === 0, { before, after });

  // ── §3 the wrong-number mark
  console.log("\n§3 a wrong number");
  const BAD = { phone_unreachable: true, phone_unreachable_reason: "Marked wrong in calls.csv" }, G = "(207) 555-0142", W = "207-555-0199";
  const phoneCase = async (a, b, choices) => { const [k, g] = await two("ph", a, b); const r = await merge(k, g, choices ? { choices } : {}); const d = await row(k); return { status: r.status, phone: d.phone, bad: d.phone_unreachable === true, why: d.phone_unreachable_reason }; };
  const p1 = await phoneCase({}, { phone: W, ...BAD }), p2 = await phoneCase({ phone: W, ...BAD }, { phone: G }, { phone: "other" }), p3 = await phoneCase({ phone: W, ...BAD }, { phone: G }, { phone: "kept" }),
    p4 = await phoneCase({ phone: G }, { phone: W, ...BAD }, { phone: "kept" }), p5 = await phoneCase({ phone: "1 (207) 555 0199" }, { phone: W, ...BAD }, { phone: "kept" }), p6 = await phoneCase({ phone: G }, { phone: W, ...BAD }, { phone: "other" });
  ok("the other's marked number comes across with its warning and its reason", p1.phone === W && p1.bad && p1.why === BAD.phone_unreachable_reason, p1);
  ok("the kept number was marked and she picks the other: the good number isn't marked", p2.phone === G && !p2.bad && !p2.why, p2);
  ok("the marked number stays marked, a good one stays good, and the marked one she picks is marked", p3.phone === W && p3.bad && p4.phone === G && !p4.bad && p6.phone === W && p6.bad && !!p6.why, { p3, p4, p6 });
  ok("the same number typed two ways is one number", p5.bad && p5.why === BAD.phone_unreachable_reason, p5);

  // ── §4 Undo
  console.log("\n§4 undoing a merge");
  const [u1, u2] = await two("same", { do_not_mail: true, phone: G }, { ...NEVER, do_not_call: true, phone: W, ...BAD });
  const was = [await whole(u1), await whole(u2)], um = await merge(u1, u2), uu = await undo(um);
  ok("nothing changed since: both records exactly as they were", uu.status === 200 && (await whole(u1)) === was[0] && (await whole(u2)) === was[1], uu.body);
  says("both are back", uu, BACK);
  for (const m of NOS) {
    const [k, g] = await two("since"); const r = await merge(k, g);
    if (m === "auto_email_never") await api("POST", `/donors/${k}/auto-email`, tok, { mode: "never" }); else await q(`UPDATE donors SET ${m}=true WHERE id=$1`, [k]);
    const un = await undo(r), [K, O] = [await row(k), await row(g)];
    ok(`${m} set since the merge: Undo leaves it on both`, un.status === 200 && K[m] === true && O[m] === true && !O.deleted_at && (m !== "auto_email_never" || (O.auto_email_by_name === "Test Admin" && !O.auto_email)), { undo: un.status, kept: K[m], other: O[m] });
    // the client mark is private: she isn't told it, nor that nothing changed
    says(m, un, m === "is_client" ? "Undone. Both records are back." : `Undone. Both records are back. ${SET(SAID[m])}`);
    const [line] = await written("SELECT summary, after_fields FROM fin_audit_log WHERE org_id=$1 AND entity_id=$2 AND request_path LIKE '%/undo' ORDER BY created_at DESC LIMIT 1", [ORG, k]);
    const said = JSON.stringify(line || {});
    ok(`${m}: the audit line ${m === "is_client" ? "never names the client mark" : "names it"}, and the timeline has no line about it`, !!line && (m === "is_client" ? !/client/i.test(said) : /Kept since the merge, on both: /.test(line.summary))
      && (await q("SELECT 1 FROM interactions WHERE donor_id = ANY($1) AND created_by LIKE 'system:%'", [[k, g]])).length === 0, line);
  }
  // Their two addresses differ, so Never can stay with the one who died.
  const [x1, x2] = await two("dead"); await q("UPDATE donors SET email='other.'||email WHERE id=$1", [x2]); const xm = await merge(x1, x2);
  const mark = await api("POST", `/donors/${x1}/deceased`, tok, { diedOn: "2026-11", note: "Told by a neighbor" });
  const xu = await undo(xm), [X1, X2] = [await row(x1), await row(x2)];
  ok("deceased since the merge stays on the kept record, with its date and note", mark.status === 200 && xu.status === 200 && X1.deceased === true && X1.deceased_date === "2026-11" && X1.deceased_note === "Told by a neighbor" && !!X1.deceased_marked_at && X1.auto_email_never === true, { deceased: X1.deceased, date: X1.deceased_date, never: X1.auto_email_never, undo: xu.body });
  ok("and the other person is not called dead, nor set to Never by it", X2.deceased !== true && !X2.deceased_date && X2.auto_email_never === false, { deceased: X2.deceased, never: X2.auto_email_never });
  says("deceased since, though that set Never too", xu, "Undone. Both records are back. The record you kept is still marked deceased.");
  const notDead = await api("POST", `/donors/${x1}/not-deceased`, tok, {});
  ok("and it can still be taken off", notDead.status === 200 && (await row(x1)).deceased !== true, notDead.body);
  // On one address, a Never left there by the death would stop the living one's email too: the send gate reads it by address.
  const [v1, v2] = await two("deadsame"), vm = await merge(v1, v2); await api("POST", `/donors/${v1}/deceased`, tok, { diedOn: "2026-11" });
  const during = (await row(v1)).auto_email_never, vu = await undo(vm), [V1, V2] = [await row(v1), await row(v2)];
  ok("deceased since, on one address: the living one isn't silenced by it, and the kept one is still deceased", during === true && vu.status === 200 && V1.deceased === true && V1.auto_email_never === false && V2.auto_email_never === false && V2.deceased !== true && !/never send/.test(vu.body.said), { during, V1: V1.auto_email_never, V2: V2.auto_email_never, said: vu.body.said });
  says("deceased since, on one address", vu, "Undone. Both records are back. The record you kept is still marked deceased.");
  const [yy1, yy2] = await two("deadsaid"), yym = await merge(yy1, yy2); await api("POST", `/donors/${yy1}/auto-email`, tok, { mode: "never" }); await api("POST", `/donors/${yy1}/deceased`, tok, { diedOn: "2026-11" }); const yyu = await undo(yym);
  ok("but a Never she set herself before that is still kept, on both", (await row(yy1)).auto_email_never === true && (await row(yy2)).auto_email_never === true);
  says("a mark on both, then the death", yyu, `Undone. Both records are back. ${SET("never send automatic email")} The record you kept is still marked deceased.`);
  const several = async (...marks) => { const [k, g] = await two("several"), r = await merge(k, g); await q(`UPDATE donors SET ${marks.map(m => m + "=true").join(", ")} WHERE id=$1`, [k]); return undo(r); };
  says("two marks", await several("do_not_call", "do_not_mail"), `Undone. Both records are back. ${SET("do not mail and do not call")}`);
  says("three marks, the private one left out", await several("do_not_call", "do_not_mail", "do_not_email", "is_client"), `Undone. Both records are back. ${SET("do not mail, do not email and do not call")}`);
  const [y1, y2] = await two("carried", {}, { do_not_call: true, ...NEVER }), ym = await merge(y1, y2); await q("UPDATE donors SET do_not_mail=true WHERE id=$1", [y1]); const yu = await undo(ym);
  const [Y1, Y2] = [await row(y1), await row(y2)];
  ok("a mark the merge itself carried comes off the kept record, one set since stays on both", !Y1.do_not_call && !Y1.auto_email_never && Y1.do_not_mail && Y2.do_not_call && Y2.auto_email_never && Y2.do_not_mail && Y2.auto_email_by_name === "Who Set It", { Y1: Y1.do_not_call, Y2: Y2.do_not_mail });

  says("only what was set since, never what the merge carried", yu, `Undone. Both records are back. ${SET("do not mail")}`);

  // ── §5 the Trash
  console.log("\n§5 somebody in the Trash");
  const toTrash = async id => { const r = await api("DELETE", `/donors/${id}`, tok, {}); if (r.status !== 200) throw new Error("trash " + id + ": " + JSON.stringify(r.body)); };
  const asked = async (id, trashed) => { const page = (await api("GET", `/people/${id}`, tok)).body.inTrash, home = ((await api("GET", "/home/cards", tok)).body.trashTwins || {}).rows || [];
    return !!page && page.trashedId === trashed && home.some(x => x.donorId === id && x.trashedId === trashed); };
  // The old record, in a household of two with a spouse link, deleted 3 days ago; the new one an online gift made since.
  const twins = async (tag, oldSet = {}, newSet = {}) => {
    const email = `${tag}@fix137.test`, name = `Rowan Tansy ${tag}`;
    const old = await person(`${tag}_old`, { ...oldSet, household_id: null }, { email, name, days: 40 }), mate = await person(`${tag}_mate`, {}, { days: 40 });
    await q("INSERT INTO households (id,org_id,name,primary_donor_id,created_by,created_by_name) VALUES ($1,$2,'The Tansy Household',$3,'u_fix137','Test Admin')", [`hh_${tag}`, ORG, old]);
    await q("UPDATE donors SET household_id=$1 WHERE id = ANY($2)", [`hh_${tag}`, [old, mate]]);
    await q("INSERT INTO donor_relationships (id,org_id,donor_id_a,donor_id_b,relationship_type,created_by,created_by_name) VALUES ($1,$2,$3,$4,'spouse','u_fix137','Test Admin')", [`rel_${tag}`, ORG, old, mate]);
    await q("INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,50,'2026-10-02','check','u_fix137','Test Admin')", [`g_${tag}_old`, ORG, old]);
    await toTrash(old);
    await q("UPDATE donors SET deleted_at = NOW() - INTERVAL '3 days' WHERE id=$1", [old]); await q("UPDATE deleted_records SET created_at = NOW() - INTERVAL '3 days' WHERE record_id=$1 AND restored_at IS NULL", [old]);
    const now = await person(`${tag}_new`, newSet, { email, name, days: 1, by: "system:stripe-webhook" });
    await q("INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,20,'2026-12-20','card','system:stripe-webhook','Stripe')", [`g_${tag}_new`, ORG, now]);
    await require("../shared/numbers/donorTotals").recomputeStoredTotals((s, a) => q(s, a), ORG, [old, now]);
    return { old, now, mate, hh: `hh_${tag}` };
  };
  const t1 = await twins("tw1", {}, { do_not_call: true, do_not_mail: true });
  ok("fixture: the question is asked, on their page and on Home", await asked(t1.now, t1.old));
  const lay = JSON.stringify([await whole(t1.old), await trashRows(t1.old)]);
  const pair = await api("GET", `/data-health/pair?a=${t1.now}&b=${t1.old}`, tok);
  ok("the Merge screen opens on the two of them, with the household they come back to", pair.status === 200 && !!pair.body.records[t1.old] && pair.body.records[t1.old].household_id === t1.hh && pair.body.households[t1.hh] === "The Tansy Household", { status: pair.status, hh: pair.body.records && pair.body.records[t1.old] && pair.body.records[t1.old].household_id });
  ok("Cancel: the old record is still in the Trash, untouched, and the question is still asked", JSON.stringify([await whole(t1.old), await trashRows(t1.old)]) === lay && await asked(t1.now, t1.old));

  // who may not
  const stranger = await person("stranger", {}, { days: 30 }); await toTrash(stranger);
  const theirs = await person("theirs", {}, { org: OTHER, email: "tw1@fix137.test", days: 30 }); await q("UPDATE donors SET deleted_at = NOW() - INTERVAL '2 days' WHERE id=$1", [theirs]);
  const plain = await person("plainlive");
  const refused = async (a, b, t) => { const p = await api("GET", `/data-health/pair?a=${a}&b=${b}`, t), m = await merge(a, b, {}, t), w = await merge(b, a, {}, t); return p.status === 404 && m.status === 404 && w.status === 404; };
  ok("somebody in the Trash who isn't their match is refused", await refused(t1.now, stranger, tok) && await refused(plain, t1.old, tok));
  ok("so is a member who isn't an admin, and another organization's record", await refused(t1.now, t1.old, member) && await refused(t1.now, theirs, tok));
  // the role is the one in this organization, never the home one (ACCESS-1)
  await q(`INSERT INTO users (id,org_id,name,email,password_hash,role) VALUES ('u_fix137x',$1,'Admin Elsewhere','fix137x@example.org',$2,'admin'),('u_fix137y',$1,'Admin Here','fix137y@example.org',$2,'member') ON CONFLICT (id) DO NOTHING`, [OTHER, pw]);
  await q(`INSERT INTO org_memberships (id,user_id,org_id,role,created_by,created_by_name) VALUES ('om_fix137x','u_fix137x',$1,'member','system:test','test'),('om_fix137y','u_fix137y',$1,'admin','system:test','test')`, [ORG]);
  const into = async email => (await api("POST", "/auth/switch-org", await login(email), { orgId: ORG })).body.token;
  const away = await into("fix137x@example.org"), here = await into("fix137y@example.org");
  ok("an admin of another organization who is a member here is refused, as Restore refuses them", !!away && (await api("POST", "/trash/people/restore", away, { ids: [t1.old] })).status === 403 && await refused(t1.now, t1.old, away) && !!(await row(t1.old)).deleted_at);
  ok("and an admin here whose home is another organization is not", !!here && (await api("GET", `/data-health/pair?a=${t1.now}&b=${t1.old}`, here)).status === 200);
  ok("and no other door takes one from the Trash", (await api("POST", "/donors/merge", tok, { primaryId: t1.now, secondaryId: t1.old })).status === 404 && !!(await row(t1.old)).deleted_at);

  // refused halfway: both hold the same journey, which the merge finds after it has brought them back
  for (const d of [t1.old, t1.now]) await q("INSERT INTO cultivation_plans (id,org_id,donor_id,template_id,template_name,applied_on,status,created_by,created_by_name) VALUES ($1,$2,$3,'tpl_137','A journey','2026-12-01','active','u_fix137','Test Admin')", [`cp_${d}`, ORG, d]);
  const half = await merge(t1.now, t1.old);
  ok("a merge refused halfway leaves them in the Trash, exactly as they were", half.status === 409 && JSON.stringify([await whole(t1.old), await trashRows(t1.old)]) === lay && await asked(t1.now, t1.old), half.body);
  await q("DELETE FROM cultivation_plans WHERE org_id=$1", [ORG]);

  const nowWas = await whole(t1.now), m1 = await merge(t1.now, t1.old), k1 = await row(t1.now);
  ok("Merge: one record with both gifts, their household and spouse, and no open Trash row", m1.status === 201 && Number(k1.total_giving) === 70 && k1.household_id === t1.hh && k1.do_not_call && k1.do_not_mail && (await trashRows(t1.old)).length === 0
    && (await q("SELECT 1 FROM donor_relationships WHERE id='rel_tw1' AND $1 IN (donor_id_a, donor_id_b)", [t1.now])).length === 1, { status: m1.status, body: m1.body, total: k1.total_giving, hh: k1.household_id });
  await q("UPDATE donors SET do_not_email=true WHERE id=$1", [t1.now]);
  const n1 = await undo(m1), o1 = await row(t1.old), [d1] = await trashRows(t1.old);
  ok("Undo: back in the Trash, with the day they were first deleted", n1.status === 200 && !!o1.deleted_at && JSON.parse(JSON.parse(lay)[0]).deleted_at === JSON.parse(await whole(t1.old)).deleted_at, { status: n1.status, body: n1.body, deleted: o1.deleted_at });
  says("one is in the Trash again, and a mark was set", n1, `${GONE} ${SET("do not email")}`);
  ok("one open Trash row, the same one: who, when and why", (await trashRows(t1.old)).length === 1 && JSON.stringify([d1]) === JSON.stringify(JSON.parse(lay)[1]), d1);
  ok("a no set since the merge is on both, and the kept record is as it was besides", o1.do_not_email && (await whole(t1.now)).replace('"do_not_email": true', '"do_not_email": false').replace('"do_not_email":true', '"do_not_email":false') === nowWas.replace(/"do_not_email": ?null/, '"do_not_email":false'), { old: o1.do_not_email });
  ok("the question is asked again, and their mate isn't linked to somebody in the Trash", await asked(t1.now, t1.old) && (await q("SELECT 1 FROM donor_relationships WHERE id='rel_tw1'")).length === 0 && !o1.household_id);
  const back = await api("POST", "/trash/people/restore", tok, { ids: [t1.old] });
  ok("and Restore still brings back their household and their spouse", back.body.restored === 1 && (await row(t1.old)).household_id === t1.hh && (await q("SELECT 1 FROM donor_relationships WHERE id='rel_tw1'")).length === 1, back.body);

  // the other way round: the one from the Trash is kept
  const t2 = await twins("tw2"), lay2 = JSON.stringify([await whole(t2.old), await trashRows(t2.old)]), was2 = await whole(t2.now);
  const m2 = await merge(t2.old, t2.now), live2 = await row(t2.old), n2 = await undo(m2);
  ok("the record from the Trash can be the one kept, and Undo puts it back there", m2.status === 201 && !live2.deleted_at && Number(live2.total_giving) === 70 && n2.status === 200 && JSON.stringify([await whole(t2.old), await trashRows(t2.old)]) === lay2 && (await whole(t2.now)) === was2 && await asked(t2.now, t2.old), { m2: m2.body, n2: n2.body });
  says("one is in the Trash again", n2, GONE);
  const m3 = await merge(t2.old, t2.now);
  await q("INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ('g_tw2_since',$1,$2,15,'2026-12-27','card','system:stripe-webhook','Stripe')", [ORG, t2.old]);
  const n3 = await undo(m3), l3 = await row(t2.old);
  ok("but a gift given to it since the merge never goes to the Trash with it: that record stays", n3.status === 200 && !l3.deleted_at && Number(l3.total_giving) === 65 && (await trashRows(t2.old)).length === 0, { undo: n3.body, deleted: l3.deleted_at, total: l3.total_giving });
  says("it stays, because money came in", n3, `${STAYS("money was added to it since the merge")} Gifts recorded since stay on Rowan Tansy tw2.`);
  const plans = { "an offline plan": id => api("POST", `/donors/${id}/offline-plans`, tok, { amount: 25, frequency: "monthly", startDate: "2027-01-01" }),
    "a planned gift": id => q("INSERT INTO planned_gifts (id,org_id,donor_id,type,estimated_value,created_by,created_by_name) VALUES ('pg_137',$1,$2,'bequest',10000,'u_fix137','Test Admin')", [ORG, id]),
    "a gift dated and typed long before": id => q("INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name,created_at) VALUES ('g_137old',$1,$2,30,'2025-02-01','check','u_fix137','Test Admin',NOW() - INTERVAL '1 year')", [ORG, id]) };
  for (const [what, write] of Object.entries(plans)) {
    const t = await twins(`tp${++n}`), m = await merge(t.old, t.now); await write(t.old); const u = await undo(m);
    ok(`nor does ${what} it has now and didn't have then`, m.status === 201 && u.status === 200 && !!u.body.stays && !(await row(t.old)).deleted_at, u.body);
  }
  const t6 = await twins("tw6"), third = await person("third", {}, { days: 60 });
  await q("INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name,created_at) VALUES ('g_third',$1,$2,5000,'2026-09-01','check','u_fix137','Test Admin',NOW() - INTERVAL '90 days')", [ORG, third]);
  await require("../shared/numbers/donorTotals").recomputeStoredTotals((s, a) => q(s, a), ORG, [third]);
  const m6 = await merge(t6.old, t6.now), m7 = await merge(t6.old, third), n6 = await undo(m6), l6 = await row(t6.old);
  ok("a third record merged into it since: it stays on file with that record's $5,000", m7.status === 201 && n6.status === 200 && !l6.deleted_at && Number(l6.total_giving) === 5050, { undo: n6.body, deleted: l6.deleted_at, total: l6.total_giving });
  says("it stays, because another record was merged into it, and the one with the $5,000 is still merged", n6, `${STAYS("another record has been merged into it since")} Person third is still merged into Rowan Tansy tw6.`);
  const n7 = await undo(m7), l7 = await row(third);
  ok("and that second merge can still be undone, the $5,000 back where it was", n7.status === 200 && !l7.deleted_at && Number(l7.total_giving) === 5000 && Number((await row(t6.old)).total_giving) === 50, { undo: n7.body, third: l7.total_giving });
  const t7 = await twins("tw7"), empty = await person("emptythird"), m8 = await merge(t7.old, t7.now), m9 = await merge(t7.old, empty), n8 = await undo(m8), n9 = await undo(m9);
  ok("even when the third record had no money: its merge can be undone", n8.status === 200 && !(await row(t7.old)).deleted_at && n9.status === 200 && !(await row(empty)).deleted_at, { n8: n8.body, n9: n9.body });
  says("it stays, because another record was merged into it", n8, `${STAYS("another record has been merged into it since")} Person emptythird is still merged into Rowan Tansy tw7.`);
  const t4 = await twins("tw4"), m4 = await merge(t4.now, t4.old);
  await q("UPDATE donor_merges SET from_trash = jsonb_set(from_trash, '{deletedAt}', to_jsonb((NOW() - INTERVAL '45 days')::text)) WHERE id=$1", [m4.body.mergeId]).catch(() => {});
  const n4 = await undo(m4), l4 = await row(t4.old);
  ok("and one whose 30 days ran out while they were merged is not emptied that night: that record stays", n4.status === 200 && !l4.deleted_at, { undo: n4.body, deleted: l4.deleted_at });
  says("it stays, because its 30 days ran out", n4, STAYS("its 30 days in the Trash ran out"));
  const t5 = await twins("tw5"), m5 = await merge(t5.now, t5.old), sp = await api("POST", `/donors/${t5.now}/split-to-household`, tok, { mergeId: m5.body.mergeId }), [k5, o5] = [await row(t5.now), await row(t5.old)];
  ok("split them into a household instead, and both are on file in it", sp.status === 200 && !k5.deleted_at && !o5.deleted_at && k5.household_id === t5.hh && o5.household_id === t5.hh && (await trashRows(t5.old)).length === 0, sp.body);
  ok("and that keeps the sentence of its own", /are two people again, in /.test(sp.body.sentence), sp.body.sentence);
  // campaignReach counts people where a campaign sends one email an address, and the undone twins here share theirs
  await assertSurfacesAgree(ORG, { token: tok, label: "after merges from the Trash and their undos", skip: ["atlas", "campaignReach"] }).then(() => ok("Donors, Finance and Reports count every gift once", true), e => ok("Donors, Finance and Reports count every gift once", false, e.message));

  // ── §6 the script
  console.log("\n§6 the merges that already lost one");
  const script = (...args) => { const r = spawnSync(process.execPath, [path.join(__dirname, "../scripts/ops/fix137-marks-lost-in-merges.js"), `--org=${ORG}`, ...args], { encoding: "utf8", env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL || "" } }); return { code: r.status, out: r.stdout + r.stderr }; };
  const people = () => q("SELECT id, do_not_call, auto_email, auto_email_never, auto_email_by, updated_at FROM donors WHERE org_id=$1 ORDER BY id", [ORG]).then(JSON.stringify);
  const LOST = "UPDATE donors SET do_not_call=false, auto_email_never=false, auto_email=false, auto_email_by=NULL, auto_email_by_name=NULL WHERE id=$1";
  // as an old merge left it: the mark gone, and nothing in the person's history about it
  const lose = async id => { await q(LOST, [id]); await q("DELETE FROM person_changes WHERE donor_id=$1", [id]); };
  const base = script();
  const [s1, s2] = await two("lost", {}, { do_not_call: true, ...NEVER }); await merge(s1, s2); await lose(s1);
  // An ordinary save of their profile afterwards decides nothing about the mark.
  const saved = await api("PUT", `/donors/${s1}`, tok, { name: "Marlow Tansy", city: "Saltmarsh", phone: "207-555-0100", email: (await row(s1)).email });
  const [line1] = await written("SELECT before_fields, after_fields, changes FROM fin_audit_log WHERE org_id=$1 AND entity_id=$2 AND request_method='PUT'", [ORG, s1]);
  ok("fixture: their profile was saved since", saved.status === 200 && !!line1, saved.body);
  const [h1, h2] = await two("chain", {}, { do_not_call: true }), h3 = await person("chain_end"); await merge(h1, h2); await lose(h1); await merge(h3, h1);
  const [z1, z2] = await two("undone", {}, { do_not_call: true }), zm = await merge(z1, z2); await undo(zm);
  const [w1, w2] = await two("chose", {}, NEVER); await merge(w1, w2); await api("POST", `/donors/${w1}/auto-email`, tok, { mode: "follows" });
  await written("SELECT 1 FROM fin_audit_log WHERE org_id=$1 AND entity_id=$2 AND after_fields ? 'automatic_emails'", [ORG, w1]);
  const lookAt = await people(), dry = script(), same = await people();
  ok("read only: it counts them by organization and mark and changes nothing", dry.code === 0 && same === lookAt && /READ ONLY/.test(dry.out) && new RegExp(`${ORG}\\s+do not call\\s+2\\b`).test(dry.out) && new RegExp(`${ORG}\\s+never send automatic email\\s+1\\b`).test(dry.out), dry.out);
  ok("it left out the merge undone and the person whose mark somebody changed since, and named nobody", /none/i.test(base.out) && /1 left out/.test(dry.out) && !/@|Marlow/.test(dry.out), { base: base.out, dry: dry.out });
  const done = script("--apply"), S1 = await row(s1), H3 = await row(h3), W1 = await row(w1), Z1 = await row(z1);
  ok("--apply sets only those marks, stamped", done.code === 0 && S1.do_not_call && S1.auto_email_never && !S1.auto_email && S1.auto_email_by === "system:fix137" && H3.do_not_call && !H3.auto_email_never && !W1.auto_email_never && !Z1.do_not_call, done.out);
  const once = await people(), again = script("--apply");
  ok("and a second run changes nothing", again.code === 0 && (await people()) === once, again.out);

  // ── §7 §8 FIX-146: an unsubscribe stays with the person
  await require("./lib/fix146Checks").run({ ORG, OTHER, tok, person, row, merge, undo, toTrash, twins, MAIL });

  sink.close(); await closeDb(); summary();
})().catch(e => { console.error(e); process.exit(1); });
