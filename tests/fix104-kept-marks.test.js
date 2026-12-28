// tests/fix104-kept-marks.test.js · FIX-104. MARKED DO NOT EMAIL, DELETED, AND BACK: STILL MARKED.
//
// Somebody marked do not email was put in the Trash, then registered for an event, or an import or a connected app sent
// them in. Steward made a new record with no marks, and the next campaign included them. The rule is on the donors table
// (server/db/changes/2026-12-28-fix104.js), so every door has it. This drives four real doors and Stripe's, then the cases
// where nothing may be carried.
//
// What would make it fail: dropping trg_new_person_keeps_marks (planted: 28 of these go red), a mark read from an erased
// person, an undone import or another organization, a widow marked deceased, two lines for one person, or a mark she took
// off coming back.
const bcrypt = require("bcryptjs");
const Stripe = require("stripe");
const { BASE, ok, summary, q, api, login, closeDb } = require("./helpers");

const ORG = "org_fix104", OTHER = "org_fix104b", ACCT = "acct_fix104", RUN = "imp_fix104aaaaaaaaaaaaaaaaaaaaaaaaaa", ADMIN = "fix104admin@example.org";
const MARKS = { do_not_contact: "do not contact", do_not_solicit: "do not solicit", do_not_mail: "do not mail", do_not_email: "do not email", do_not_call: "do not call",
  auto_email_never: "never send automatic email" };
const LINE = words => `Marked ${words}. That was on a record in the Trash, so it was kept here.`;
const lib = new Stripe("sk_test_dummy");

const person = (id, name, email, set = {}, org = ORG) => {
  const cols = Object.keys(set);
  return q(`INSERT INTO donors (id,org_id,name,email,status,stage,total_giving,gift_count,person_types,created_by,created_by_name${cols.map(c => "," + c).join("")})
    VALUES ($1,$2,$3,$4,'active','steward',0,0,'["donor"]'::jsonb,'u_fix104','Test Admin'${cols.map((_, i) => ",$" + (i + 5)).join("")})`, [id, org, name, email, ...Object.values(set)]);
};
const one = async email => { const r = await q("SELECT * FROM donors WHERE org_id=$1 AND LOWER(TRIM(email))=$2 AND deleted_at IS NULL AND erased_at IS NULL", [ORG, email]); return r.length === 1 ? r[0] : { id: "none", found: r.length }; };
const linesOf = id => q("SELECT type, note, date, created_by, logged_by_name FROM interactions WHERE donor_id=$1 AND (created_by='system:kept-marks' OR note LIKE '%so it was kept here%')", [id]);
const clean = d => d.id !== "none" && ![...Object.keys(MARKS), "is_client", "email_unreachable", "deceased"].some(m => d[m]) && d.marks_kept_at == null;

(async () => {
  const cols = await q("SELECT DISTINCT table_name AS t FROM information_schema.columns WHERE column_name='org_id' AND table_schema='public' AND table_name <> 'audit_log'");
  for (const org of [ORG, OTHER]) for (let pass = 0; pass < 5; pass++) {
    for (const { t } of cols) await q(`DELETE FROM "${t}" WHERE org_id = $1`, [org]).catch(() => {});
    if (await q("DELETE FROM orgs WHERE id = $1", [org]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,stripe_account_id,emails_enabled,onboarded_at) VALUES ($1,'Kept Marks Org','fix104',1,'active','growth',$2,false,NOW())`, [ORG, ACCT]);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,emails_enabled) VALUES ($1,'Another Org','fix104b',1,'active','growth',false)`, [OTHER]);
  await q(`INSERT INTO users (id,org_id,name,email,password_hash,role) VALUES ('u_fix104',$1,'Test Admin',$2,$3,'admin')`, [ORG, ADMIN, await bcrypt.hash("loadtest1234", 8)]);
  const tok = await login(ADMIN);
  const toTrash = async id => { const r = await api("DELETE", `/donors/${id}`, tok, {}); if (r.status !== 200) throw new Error("trash " + id + ": " + JSON.stringify(r.body)); };
  const key = (await api("POST", "/api-keys", tok, { name: "Connected app", scopes: ["read:people", "write:people"] })).body.key;
  const byApi = (name, email) => fetch(`${BASE}/api/v1/people`, { method: "POST", headers: { "Content-Type": "application/json", "x-api-key": key }, body: JSON.stringify({ name, email }) }).then(r => r.status);
  await q(`INSERT INTO events (id,org_id,name,event_type,date,status,public_slug,created_by,created_by_name) VALUES ('ev_fix104',$1,'Open House','gala','2027-06-01','planned','fix104-open-house','u_fix104','Test Admin')`, [ORG]);
  await q(`INSERT INTO event_levels (id,org_id,event_id,kind,name,price,fmv,position,created_by,created_by_name) VALUES ('lv_fix104',$1,'ev_fix104','ticket','Free place',0,0,0,'u_fix104','Test Admin')`, [ORG]);
  const register = (name, email) => fetch(`${BASE}/e/fix104-open-house/register`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ name, email, levelId: "lv_fix104", quantity: "1" }) }).then(r => r.status);
  const leftOut = async () => {
    // Campaign emails are off for this org, so whoever would get one once they are on is the group that waits for the switch.
    const aud = (await api("POST", "/campaigns/segment-preview", tok, { segment: { mode: "everyone" } })).body;
    return Object.fromEntries((aud.leftOut || []).map(x => [x.reason, (x.people || []).map(p => p.id)]));
  };

  // ── four doors
  const DOORS = { api: "By Api", combined: "By Combined", plain: "By People File", event: "By Event" };
  for (const [k, name] of Object.entries(DOORS)) { await person(`d104_${k}`, name, `${k}@fix104.test`, { do_not_email: true }); await toTrash(`d104_${k}`); }
  await byApi(DOORS.api, "Api@Fix104.test");
  const combined = await api("POST", "/donors/import-combined", tok, { donors: [{ name: DOORS.combined, email: "combined@fix104.test" }], gifts: [] });
  const plain = await api("POST", "/donors/import", tok, { donors: [{ name: DOORS.plain, email: "plain@fix104.test" }] });
  const reg = await register(DOORS.event, "event@fix104.test");
  await byApi("Somebody New", "new@fix104.test");
  const back = {};
  for (const k of Object.keys(DOORS)) back[k] = await one(`${k}@fix104.test`);
  ok("each door made one new person", Object.entries(back).every(([k, d]) => d.id !== "none" && d.id !== `d104_${k}`), { back: Object.values(back).map(d => d.id), combined: combined.body, plain: plain.body, reg });
  for (const [k, d] of Object.entries(back)) ok(`marked do not email, deleted, back by ${k}: still marked`, d.do_not_email === true, d.do_not_email);
  const fresh = await one("new@fix104.test"), out = await leftOut();
  ok("a campaign to everyone would reach the new person and none of the four", (out.type_off || []).includes(fresh.id) && !Object.values(back).some(d => (out.type_off || []).includes(d.id)), out);
  ok("somebody nobody has marked has no mark and no line", clean(fresh) && !(await linesOf(fresh.id)).length);
  for (const [k, d] of Object.entries(back)) { const l = await linesOf(d.id); ok(`${k}: the timeline says why, once`, l.length === 1 && l[0].note === LINE("do not email"), l); }
  const [l0] = await linesOf(back.api.id), [{ day }] = await q("SELECT to_char(NOW() AT TIME ZONE 'America/New_York','YYYY-MM-DD') AS day");
  ok("the line is Steward's, on the organization's day, and never counts as a contact", l0 && l0.type === "activity" && l0.created_by === "system:kept-marks" && l0.logged_by_name === "Steward" && l0.date === day, l0);

  // ── every mark; deceased only with the same name; a client's mark is carried and never said
  const all = { ...Object.fromEntries(Object.keys(MARKS).map(m => [m, true])), is_client: true, email_unreachable: true, email_unreachable_at: "2026-11-01T12:00:00Z", email_unreachable_reason: "bounced", deceased: true, deceased_date: "2026-11-02" };
  await person("d104_all", "Every Mark", "every@fix104.test", all); await person("d104_wid", "Late Husband", "house@fix104.test", all);
  await toTrash("d104_all"); await toTrash("d104_wid");
  await byApi("every mark", "every@fix104.test"); await byApi("Living Wife", "house@fix104.test");
  const every = await one("every@fix104.test"), wife = await one("house@fix104.test");
  ok("every mark is carried, a bounce with its date and reason", Object.keys(MARKS).every(m => every[m] === true) && every.is_client === true && every.email_unreachable === true && every.email_unreachable_reason === "bounced" && new Date(every.email_unreachable_at).toISOString() === "2026-11-01T12:00:00.000Z"
    && every.auto_email_by === "system:kept-marks" && every.auto_email_at != null, every);
  ok("deceased too, for the same name", every.deceased === true && every.deceased_date === "2026-11-02", every.deceased);
  const el = await linesOf(every.id);
  ok("one line names them all, and never says client", el.length === 1 && el[0].note === LINE([...Object.values(MARKS), "email not reaching them", "deceased"].join(", ")), el);
  ok("another name at a shared address keeps the do-nots and is never marked deceased", Object.keys(MARKS).every(m => wife[m] === true) && !wife.deceased && !wife.deceased_date && !/deceased/.test((await linesOf(wife.id))[0]?.note || "deceased"), wife);
  await person("d104_cl", "Private Client", "client@fix104.test", { is_client: true }); await toTrash("d104_cl"); await byApi("Private Client", "client@fix104.test");
  const client = await one("client@fix104.test");
  ok("a client's mark alone is carried without a word", client.is_client === true && client.marks_kept_at == null && !(await linesOf(client.id)).length, client);

  // ── empty marks, a stray space, and a mark that came with the new record
  await person("d104_null", "Null Marks", " Spaced@fix104.test ", { do_not_email: true, do_not_call: null, do_not_mail: null }); await toTrash("d104_null");
  await person("d104_null2", "Null Marks", "spaced@fix104.test", { do_not_email: null, do_not_mail: true, do_not_call: null });
  const nul = await one("spaced@fix104.test"), nl = await linesOf("d104_null2");
  ok("an empty mark isn't a no, an old address with stray spaces is found, and what came with the record stays", nul.do_not_email === true && nul.do_not_mail === true && !nul.do_not_call && nl.length === 1 && nl[0].note === LINE("do not email"), { nul: [nul.do_not_email, nul.do_not_mail, nul.do_not_call], nl });

  // ── Stripe
  const fire = async (id, email, name) => {
    const payload = JSON.stringify({ account: ACCT, id: "evt_104" + id, type: "payment_intent.succeeded", data: { object: { id: "pi_104" + id, object: "payment_intent", amount_received: 2000, receipt_email: email, metadata: { donor_name: name } } } });
    await fetch(BASE + "/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": lib.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest" }) }, body: payload });
    await new Promise(r => setTimeout(r, 200));
  };
  await person("d104_st", "Card Giver", "card@fix104.test", { do_not_email: true, do_not_call: true }); await toTrash("d104_st");
  await fire("a", "card@fix104.test", "Card Giver"); await fire("b", "card@fix104.test", "Card Giver");
  const card = await one("card@fix104.test"), cl = await linesOf(card.id);
  ok("a gift from Stripe gives the marks once, with one line", card.do_not_email === true && card.do_not_call === true && cl.length === 1 && cl[0].note === LINE("do not email, do not call"), cl);

  // ── the line is never what keeps a person on file
  await person("d104_qa", "Refused Gift", "refused@fix104.test", { do_not_email: true }); await toTrash("d104_qa");
  const qa = await api("POST", "/gifts/new-person", tok, { person: { firstName: "Refused", lastName: "Gift", email: "refused@fix104.test" }, amount: 30, date: day, fund_id: "nobodys_fund" });
  ok("a gift that is refused still adds nobody, marks or none", qa.status >= 400 && (await one("refused@fix104.test")).found === 0, qa.body);

  await person("d104_qb", "Books Reader", "books@fix104.test", { do_not_email: true }); await toTrash("d104_qb");
  await q("INSERT INTO qbo_read_runs (id,org_id,status,import_id,created_by) VALUES ('qr104',$1,'saved','imp_fix104qbo','u_fix104')", [ORG]);
  await person("d104_qb2", "Books Reader", "books@fix104.test", { created_import_id: "imp_fix104qbo" });
  const qr = await require("../server/qbo/qboRead").undoRun({ orgId: ORG, runId: "qr104", who: { id: "u_fix104", name: "Test Admin" }, deps: { recalcDonorSummary: async () => {} } });
  ok("undoing a QuickBooks read still takes away the person it made", (await linesOf("d104_qb2")).length === 1 && qr.donorsRemoved === 1, qr);

  // ── who nothing may be read from
  await person("d104_er", "Erased One", "erased@fix104.test", { do_not_email: true });
  const erased = await api("POST", "/donors/d104_er/erase", tok, { confirm: "ERASE" });
  await q("UPDATE donors SET email='erased@fix104.test', deleted_at=NOW() WHERE id='d104_er'");   // the worst case: an address left on an erased row
  await byApi("Erased One", "erased@fix104.test");
  ok("an erased person carries nothing", erased.status === 200 && clean(await one("erased@fix104.test")), erased.body);
  await person("d104_oth", "Other Org", "other@fix104.test", { do_not_email: true, deleted_at: new Date("2026-12-01T12:00:00Z") }, OTHER); await byApi("Other Org", "other@fix104.test");
  ok("another organization's record carries nothing", clean(await one("other@fix104.test")));
  const bad = await api("POST", "/donors/import-combined", tok, { donors: [{ name: "Wrong Column", email: "wrong@fix104.test", doNotEmail: true }], gifts: [], importId: RUN });
  const filed = await api("POST", "/imports", tok, { id: RUN, name: "opted-out.csv", sourceFilename: "opted-out.csv", shape: "workbook", summary: bad.body });
  const wrong = await one("wrong@fix104.test"), undo = await api("POST", `/imports/${RUN}/reverse`, tok, {});
  await byApi("Wrong Column", "wrong@fix104.test");
  ok("a file with a wrong opted-out column, undone, marks nobody", wrong.do_not_email === true && undo.status === 200 && (await one("wrong@fix104.test")).id !== wrong.id && clean(await one("wrong@fix104.test")), { filed: filed.body, undo: undo.body });
  // An undone import takes back what its file said, and only that: a mark somebody set on a person it added stays theirs.
  const file = async (n, people) => {
    const id = `imp_fix104${n}`.padEnd(34, "a");
    const r = await api("POST", "/donors/import-combined", tok, { donors: people, gifts: [], importId: id });
    await api("POST", "/imports", tok, { id, name: `${n}.csv`, sourceFilename: `${n}.csv`, shape: "workbook", summary: r.body });
    return { people: Object.fromEntries(await Promise.all(people.map(async p => [p.email.split("@")[0], await one(p.email)]))), undo: () => api("POST", `/imports/${id}/reverse`, tok, {}) };
  };
  const hers = await file("hers", [{ name: "Hers Contact", email: "h1@fix104.test", doNotEmail: true }, { name: "Hers Deceased", email: "h2@fix104.test" }, { name: "Hers Then Not", email: "h3@fix104.test" }]);
  const put = await api("PUT", `/donors/${hers.people.h1.id}`, tok, { name: "Hers Contact", email: "h1@fix104.test", doNotContact: true });
  const died = await api("POST", `/donors/${hers.people.h2.id}/deceased`, tok, { deceased: true });
  for (const on of [true, false]) await q("UPDATE donors SET do_not_call=$2 WHERE id=$1", [hers.people.h3.id, on]);
  await q("UPDATE donors SET email_unreachable=true, is_client=true, auto_email_never=true WHERE id=$1", [hers.people.h3.id]);
  const u1 = await hers.undo();
  for (const [n, e] of [["Hers Contact", "h1"], ["Hers Deceased", "h2"], ["Hers Then Not", "h3"]]) await byApi(n, `${e}@fix104.test`);
  const [h1, h2, h3] = await Promise.all(["h1", "h2", "h3"].map(e => one(`${e}@fix104.test`)));
  ok("a mark she set on somebody an import added outlives that import's undo", put.status === 200 && u1.status === 200 && h1.id !== "none" && h1.id !== hers.people.h1.id && h1.do_not_contact === true, [put.status, u1.status, h1.id, h1.do_not_contact]);
  ok("and what the file itself said about them doesn't", h1.id !== "none" && h1.do_not_email !== true && (await linesOf(h1.id))[0]?.note === LINE("do not contact"), await linesOf(h1.id));
  ok("deceased, set by her, outlives it too", died.status === 200 && h2.id !== hers.people.h2.id && h2.deceased === true, [died.status, h2.id, h2.deceased]);
  ok("a mark she took off again isn't hers; never automatic, a bounce and the client mark, which no file sets, are carried", h3.id !== "none" && h3.do_not_call !== true && h3.auto_email_never === true && h3.email_unreachable === true && h3.is_client === true, h3);
  // kept from the Trash by the row an import made, undone, the first record gone for good
  await person("d104_ch", "Chain Kept", "chain@fix104.test", { do_not_mail: true }); await toTrash("d104_ch");
  const chain = await file("chain", [{ name: "Chain Kept", email: "chain@fix104.test" }]); await chain.undo();
  await q("DELETE FROM interactions WHERE donor_id='d104_ch'"); await q("DELETE FROM donors WHERE id='d104_ch'");
  await byApi("Chain Kept", "chain@fix104.test");
  ok("a mark Steward kept on somebody an import added is not the file's either", (await one("chain@fix104.test")).do_not_mail === true);

  const gone = await file("gone", [{ name: "Gone First", email: "g1@fix104.test", doNotEmail: true }, { name: "Gone Marked", email: "g2@fix104.test", doNotEmail: true }, { name: "Gone After", email: "g3@fix104.test", doNotEmail: true }]);
  await q("UPDATE donors SET do_not_mail=true WHERE id=$1", [gone.people.g2.id]);
  await toTrash(gone.people.g1.id); await toTrash(gone.people.g2.id);
  await q("INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by) VALUES ('i104g3',$1,$2,'note','Called about the gala',$3,'u_fix104')", [ORG, gone.people.g3.id, day]);
  const u2 = await gone.undo(), held = await one("g3@fix104.test");
  await toTrash(gone.people.g3.id);
  for (const [n, e] of [["Gone First", "g1"], ["Gone Marked", "g2"], ["Gone After", "g3"]]) await byApi(n, `${e}@fix104.test`);
  const [g1, g2, g3] = await Promise.all(["g1", "g2", "g3"].map(e => one(`${e}@fix104.test`)));
  ok("deleted by hand before the undo: the undone file's mark isn't carried", u2.status === 200 && clean(g1), [u2.status, g1.id, g1.do_not_email]);
  ok("but one somebody set on them is", g2.do_not_mail === true && g2.do_not_email !== true, [g2.id, g2.do_not_mail, g2.do_not_email]);
  ok("somebody the undo left on file keeps every mark they had when she deletes them later", held.id === gone.people.g3.id && g3.id !== held.id && g3.do_not_email === true, [held.id, g3.id, g3.do_not_email]);
  // The same people again, after the Undo: the import screen brings their own records back from the Trash, by the email.
  const sheet = async (name, head, rows) => {
    const file = { fileName: name, sheets: [{ name: "Sheet1", grid: [head, ...rows] }] };
    const r = await api("POST", "/sheet-import/commit", tok, { ...file, answers: {}, useModel: false });
    return { status: r.status, body: r.body, undo: () => api("POST", `/imports/${r.body.importId}/reverse`, tok, {}) };
  };
  const PPL = [["Back Wrong", "b1@fix104.test"], ["Back Hers", "b2@fix104.test"], ["Back Unsubscribed", "b3@fix104.test"], ["Back Again", "b4@fix104.test"]];
  const HEAD = ["Name", "Email"], OUT = "Do Not Email", at = () => Promise.all(PPL.map(([, e]) => one(e)));
  const s1 = await sheet("marked.csv", [...HEAD, OUT], PPL.map(x => [...x, "Yes"])), first2 = await at();
  await q("UPDATE donors SET do_not_contact=true WHERE id=$1", [first2[1].id]);
  await q("INSERT INTO email_suppressions (id,org_id,email,reason,source) VALUES ('sup104',$1,'b3@fix104.test','unsubscribed','link')", [ORG]);
  const s1u = await s1.undo();
  const s2 = await sheet("again.csv", [...HEAD, OUT], PPL.map((x, i) => [...x, i === 3 ? "Yes" : ""])), back2 = await at();
  ok("imported again after an undo, the same records come back", s1.status === 201 && s1u.status === 200 && s2.status === 201 && first2.every(d => d.do_not_email === true) && back2.every((d, i) => d.id === first2[i].id), [s1.status, s1u.status, s2.status, s2.body.error, first2.map(d => [d.id, d.do_not_email]), back2.map(d => d.id)]);
  ok("without the undone file's mark", back2[0].id !== "none" && back2[0].do_not_email === false, back2[0].do_not_email);
  ok("with one somebody set on them", back2[1].do_not_contact === true && back2[1].do_not_email === false, [back2[1].do_not_contact, back2[1].do_not_email]);
  ok("still marked when they unsubscribed themselves, and when the new file says so", back2[2].do_not_email === true && back2[3].do_not_email === true, [back2[2].do_not_email, back2[3].do_not_email]);
  // Undoing the second import mustn't put the first one's marks back, on somebody in the Trash or on somebody it left on file.
  const [w0] = back2; await q("INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by) VALUES ('i104b1',$1,$2,'note','Called',$3,'u_fix104')", [ORG, w0.id, day]);
  const s2u = await s2.undo(), stayed = await one("b1@fix104.test");
  const s3 = await sheet("third.csv", HEAD, PPL), third = await at();
  ok("undoing the second import doesn't mark somebody it left on file again", s2u.status === 200 && stayed.id === w0.id && stayed.do_not_email === false, [s2u.status, stayed.id, stayed.do_not_email]);
  ok("nor does a third import bring back what two undone files said, and what somebody set is still there", s3.status === 201 && third[3].id === back2[3].id && third[3].do_not_email === false && third[1].do_not_contact === true && third[1].do_not_email === false && third[2].do_not_email === true,
    [s3.status, third.map(d => [d.id, d.do_not_email, d.do_not_contact])]);
  // They pressed the link while the file's mark was on, so nothing changed on them, and their address changed afterwards (FIX-146).
  const MOVED = [["Moved Same", "m1@fix104.test"], ["Moved New Row", "m2@fix104.test"], ["Moved Never Asked", "m3@fix104.test"], ["Moved By Merge", "m4@fix104.test"]], to = e => e.replace("@", "new@");
  const m1 = await sheet("moved.csv", [...HEAD, OUT], MOVED.map(x => [...x, "Yes"])), mv = await Promise.all(MOVED.map(([, e]) => one(e)));
  const press = async email => { const t = Buffer.from(JSON.stringify({ email, orgId: ORG, source: "campaign" })).toString("base64url");
    return (await fetch(`${BASE}/unsubscribe?token=${t}.${require("crypto").createHmac("sha256", process.env.JWT_SECRET || "local-test-secret").update(t).digest("base64url")}`, { method: "POST" })).status; };
  const pressed = [await press(MOVED[0][1]), await press(MOVED[1][1])];
  await person("d104_mm", "Moved By Merge", "m4old@fix104.test"); pressed.push(await press("m4old@fix104.test"));
  const mm = await api("POST", "/data-health/merge", tok, { keptId: mv[3].id, mergedId: "d104_mm" });
  for (const d of mv) await q("UPDATE donors SET email=$2 WHERE id=$1", [d.id, to(d.email)]);
  const m1u = await m1.undo(), again2 = MOVED.map(([n, e]) => [n, to(e)]);
  await sheet("moved-again.csv", HEAD, [again2[0], again2[2], again2[3]]); await byApi(...again2[1]);
  const mb = await Promise.all(again2.map(([, e]) => one(e)));
  ok("somebody who unsubscribed is still marked after their address changed, on their own record and on a new one", pressed.every(x => x === 200) && m1u.status === 200 && mb[0].id === mv[0].id && mb[0].do_not_email === true && mb[1].id !== mv[1].id && mb[1].do_not_email === true,
    [pressed, m1u.status, mb[0].id === mv[0].id, mb[0].do_not_email, mb[1].id, mb[1].do_not_email]);
  ok("and so is somebody whose merged record had unsubscribed; one who never asked isn't", mm.status === 201 && mb[3].do_not_email === true && mb[2].id === mv[2].id && mb[2].do_not_email === false, [mm.status, mb[3].id === mv[3].id, mb[3].do_not_email, mb[2].do_not_email]);
  // An import from before Steward kept who set what (FIX-95): it can't tell, so the mark stays, by either way back.
  const OLD = [["Old Same", "o1@fix104.test"], ["Old New Row", "o2@fix104.test"]];
  const o1 = await sheet("older.csv", HEAD, OLD), olds = await Promise.all(OLD.map(([, e]) => one(e)));
  await q("UPDATE donors SET do_not_contact=true WHERE id = ANY($1)", [olds.map(d => d.id)]);
  await q("DELETE FROM person_changes WHERE donor_id = ANY($1)", [olds.map(d => d.id)]); await q("UPDATE imports SET keeps_people=NULL WHERE id=$1", [o1.body.importId]);
  const o1u = await o1.undo(); await sheet("older-again.csv", HEAD, [OLD[0]]); await byApi(...OLD[1]);
  const [oa, ob] = await Promise.all(OLD.map(([, e]) => one(e)));
  ok("an import from before the history: a mark on them stays, on their own record and on a new one", o1u.status === 200 && oa.id === olds[0].id && oa.do_not_contact === true && ob.id !== olds[1].id && ob.do_not_contact === true, [o1u.status, oa.id === olds[0].id, oa.do_not_contact, ob.id, ob.do_not_contact]);
  await person("d104_live", "Still Here", "live@fix104.test", { do_not_email: true }); await person("d104_live2", "Still Here Too", "live@fix104.test");
  ok("a live person at the address isn't one she deleted, and carries nothing", clean((await q("SELECT * FROM donors WHERE id='d104_live2'"))[0]));

  // ── merged
  await person("d104_mk", "Kept One", "kept@fix104.test", { do_not_contact: true }); await person("d104_mg", "Merged Away", "merged@fix104.test", { do_not_email: true });
  const mr = await api("POST", "/data-health/merge", tok, { keptId: "d104_mk", mergedId: "d104_mg" });
  await q("UPDATE donors SET email='kept@fix104.test' WHERE id='d104_mk'");   // whichever address the merge kept, the other one comes back
  await byApi("Merged Away", "merged@fix104.test");
  const mer = await one("merged@fix104.test");
  ok("a merged record's old address carries its marks, and those of the record that was kept", mr.status === 201 && mer.do_not_email === true && mer.do_not_contact === true, [mr.body, mer.do_not_email, mer.do_not_contact]);
  await person("d104_ek", "Kept Then Erased", "ek@fix104.test"); await person("d104_eg", "Merged Gone", "eg@fix104.test", { do_not_email: true });
  const mr2 = await api("POST", "/data-health/merge", tok, { keptId: "d104_ek", mergedId: "d104_eg" }), er2 = await api("POST", "/donors/d104_ek/erase", tok, { confirm: "ERASE" });
  await q("UPDATE donors SET email='eg@fix104.test' WHERE id='d104_eg'");
  await byApi("Merged Gone", "eg@fix104.test");
  ok("unless the record that was kept has been erased", mr2.status === 201 && er2.status === 200 && clean(await one("eg@fix104.test")), er2.body);

  // ── a mark she takes off stays off
  await q("UPDATE donors SET do_not_email=false WHERE id=$1", [back.api.id]);
  await byApi(DOORS.api, "api@fix104.test");
  const again = await one("api@fix104.test");
  ok("she takes the mark off, the app sends them again, and it stays off with no second line", again.id === back.api.id && again.do_not_email === false && (await linesOf(again.id)).length === 1, again.do_not_email);

  // ── the line never gets in the way
  await person("d104_tz", "Odd Zone", "zone@fix104.test", { do_not_email: true }); await toTrash("d104_tz");
  await q("UPDATE orgs SET timezone='Nowhere/Land' WHERE id=$1", [ORG]);
  await person("d104_tz2", "Odd Zone", "zone@fix104.test");
  await q("UPDATE orgs SET timezone='America/New_York' WHERE id=$1", [ORG]);
  ok("a time zone nobody can read doesn't stop the person being saved, or the line", (await q("SELECT do_not_email FROM donors WHERE id='d104_tz2'"))[0]?.do_not_email === true && /^\d{4}-\d{2}-\d{2}$/.test((await linesOf("d104_tz2"))[0]?.date || ""));

  await closeDb(); summary();
})().catch(e => { console.error(e); process.exit(1); });
