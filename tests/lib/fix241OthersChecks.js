// tests/lib/fix241OthersChecks.js · FIX-241. AN ERASURE TAKES ALL OF ONE PERSON, AND NOTHING OF ANYBODY ELSE.
// Run by tests/trust2-erase.test.js, in an organization this file makes and empties. Made-up people only.
//
//   names    somebody with the same name, with a longer name that holds it, or with an address that holds theirs, is as they were
//   short    a name of two short words is found too
//   lines    a line of a file goes only when it is theirs; one that only names them stays without the name
//   sealed   somebody else's synced email loses the name, and opens as before
//   inside   what went to the Trash inside somebody else's row, a street beside a name, a message on a support ticket
//   payment  a gift a person took off by hand stays accounted for, with no word on it
//   booking  a file another organization sent is theirs
//   list     a do not that came with a list outlasts them, as the do not email list does
//   copy     what an undone merge wrote in one history of somebody else is in no copy of it
//   unread   a stored file that can't be fetched stops the erasure, which changes nothing and can be tried again
"use strict";
const bcrypt = require("bcryptjs");
const { Client } = require("pg");
const SEALED = require("../../server/mail/sealedMail");
const ORG = "org_fx241oth", ORG2 = "org_fx241ot2", USER = "u_fx241oth", at = n => `${n}@fx241oth.invalid`;
const ssl = process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false };

async function checks({ ok, api, q, login }) {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl }); await c.connect();
  const wipe = async () => {
    const ts = (await c.query(`SELECT c.table_name AS t FROM information_schema.columns c JOIN information_schema.tables x USING (table_schema, table_name) WHERE c.table_schema = 'public' AND c.column_name = 'org_id' AND x.table_type = 'BASE TABLE'`)).rows.map(r => r.t);
    await c.query("SET session_replication_role = replica");
    for (const t of ts) await c.query(`DELETE FROM "${t}" WHERE org_id = ANY($1)`, [[ORG, ORG2]]);
    await c.query("DELETE FROM support_ticket_messages WHERE id LIKE 'fo\\_%'"); await c.query("DELETE FROM sequence_steps WHERE id LIKE 'fo\\_%'");
    await c.query("DELETE FROM sales_bookings WHERE id LIKE 'fo\\_%'"); await c.query("DELETE FROM sales_orgs WHERE id LIKE 'fo\\_%'");
    for (const t of ["org_summary", "org_changes_floor"]) await c.query(`DELETE FROM ${t} WHERE org_key = ANY($1)`, [[ORG, ORG2]]);
    await c.query("DELETE FROM orgs WHERE id = ANY($1)", [[ORG, ORG2]]);
    await c.query("SET session_replication_role = DEFAULT");
  };
  try { await wipe(); await run({ ok, api, q, login, c }); }
  finally { await wipe().catch(e => console.error("fix241 others: tidy up:", e.message)); await c.end(); }
}

async function run({ ok, api, q, login, c }) {
  const J = JSON.stringify, by = { created_by: "system:test", created_by_name: "test" };
  const has = new Map();   // the columns a table has, so a row here only says what matters
  const put = async (t, r, org = ORG) => {
    if (!has.has(t)) has.set(t, new Set((await c.query("SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1", [t])).rows.map(x => x.c)));
    const row = { org_id: org, ...by, ...r }, ks = Object.keys(row).filter(k => has.get(t).has(k));
    await c.query("SET session_replication_role = replica");
    try { await c.query(`INSERT INTO "${t}" (${ks.map(k => `"${k}"`).join(",")}) VALUES (${ks.map((_, i) => "$" + (i + 1)).join(",")})`, ks.map(k => (row[k] && typeof row[k] === "object" && !Buffer.isBuffer(row[k]) && !Array.isArray(row[k]) ? J(row[k]) : row[k]))); }
    finally { await c.query("SET session_replication_role = DEFAULT"); }
  };
  const one = async (t, id) => (await q(`SELECT to_jsonb(t) AS r FROM ${t} t WHERE id = $1`, [id])).map(x => x.r)[0] || null;
  const person = (id, name, email, more = {}) => put("donors", { id, name, email, stage: "active", ...more });
  for (const [o, n] of [[ORG, "Others Pantry"], [ORG2, "Another Pantry"]]) await q("INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,$2,$3,1,'active','team')", [o, n, o.replace(/_/g, "-")]);
  await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Owner','admin')", [USER, ORG, at("owner"), bcrypt.hashSync("loadtest1234", 10)]);
  const s = await login(at("owner"), "loadtest1234"), tok = s.token || s, erase = id => api("POST", `/donors/${id}/erase`, tok, { confirm: "ERASE", planStays: true });

  // ── who is who ──────────────────────────────────────────────────────────
  await person("fo_ann", "Ann Lee", at("ann"));
  const living = [["fo_ann2", "Ann Lee", at("ann.two")], ["fo_mary", "Mary Ann Lee", at("maryann")], ["fo_porter", "Ann Lee-Porter", at("alp")]];
  for (const [id, name, email] of living) await person(id, name, email);
  await person("fo_joann", "Joann Reed", at("joann"), { notes: `write to ${at("joann")}, ${at("ann")}.au or ${at("ann")}` });
  for (const id of ["fo_g", "fo_g2"]) await put("gifts", { id, donor_id: "fo_joann", amount: 25, date: "2026-06-01", type: "check" });
  await put("tribute_notices", { id: "fo_tn1", gift_id: "fo_g", donor_id: "fo_joann", tribute_type: "honor", honouree_name: "Her class", notify_name: "Joann Reed", notify_email: at("joann"), notify_address: "9 Elm Street", body: "Dear Joann" });
  for (const [id, name, email] of living) {
    await put("auction_bidders", { id: `fo_ab_${id}`, auction_id: "fo_auction", donor_id: id, name, email, bidder_number: living.findIndex(l => l[0] === id) + 1, token_hash: `h_${id}` });
    await put("bookkeeping_customers", { id: `fo_bc_${id}`, vendor: "quickbooks", realm_id: "r", donor_id: id, customer_id: `c_${id}`, customer_name: name });
    await put("peer_fundraisers", { id: `fo_pf_${id}`, giving_page_id: "fo_page", person_id: id, name, email, slug: `fo-${id}`, status: "active" });
    await put("survey_responses", { id: `fo_sr_${id}`, survey_id: "fo_survey", donor_id: id, anonymous: false, respondent_name: name, respondent_email: email });
    await put("person_changes", { id: `fo_pc_${id}`, donor_id: id, before: { name: "Somebody", phone: "1" }, after: { name, phone: "2" } });
  }
  const theirRows = async () => J(await Promise.all(living.flatMap(([id]) => [one("donors", id), ...["auction_bidders:ab", "bookkeeping_customers:bc", "peer_fundraisers:pf", "survey_responses:sr", "person_changes:pc"].map(x => x.split(":")).map(([t, k]) => one(t, `fo_${k}_${id}`))])));
  await put("tasks", { id: "fo_task", title: "Seat Ann Lee beside Mary Ann Lee", donor_id: "fo_joann" });
  await put("peer_fundraisers", { id: "fo_pf_none", giving_page_id: "fo_page", name: "Ruth Ann Lee", email: at("ruth"), slug: "fo-none", status: "active" });   // on nobody's record, and nobody here
  await person("fo_bob", "Bob Lee", at("bob"));
  await put("person_changes", { id: "fo_pc_bob", donor_id: "fo_bob", before: { name: "Bob and Ann Lee" }, after: { name: "Bob Lee" } });

  // ── files ───────────────────────────────────────────────────────────────
  const file = [["First", "Last", "Email", "Spouse", "Gift"], ["Ann", "Lee", at("ann"), "", "50"], ["Lee", "Smith", at("lsmith"), "Ann Ellison", "75"], ["Bea", "Vole", at("bea"), "Ann Lee", "20"], ["Ann", "Lee", at("ann.two"), "", "60"], ["Cy", "Dent", "", "Ann Lee", "15"]], text = file.map(r => r.join(",")).join("\n");
  await put("setup_files", { id: "fo_setup", run_id: "fo_run", name: "donors.csv", body: J({ sheets: [{ name: "Sheet1", grid: file }], text }) });
  await put("onboard_concierge_jobs", { id: "fo_job", file_name: "donors.csv", file_size: text.length, file_data: Buffer.from(text), sheets: J([{ name: "Sheet1", grid: file }]) });

  const two = `Donor,Email,Gift\nAnn Lee,${at("ann")},10\nAnn Lee,${at("ann.two")},12\nSue Poe,${at("sue")},14\n`;
  await put("onboard_concierge_jobs", { id: "fo_job2", file_name: "waiting.csv", file_size: two.length, file_data: Buffer.from(two) });

  // ── another organization's file ─────────────────────────────────────────
  const sent = Buffer.from(`Name,Email\nAnn Lee,${at("ann")}`);
  await put("sales_orgs", { id: "fo_so", name: "Another Pantry", steward_org_id: ORG2, props: "{}" });
  await put("sales_bookings", { id: "fo_sb_other", name: "x", org_name: "Another Pantry", email: at("owner"), sales_org_id: "fo_so", file_name: "a.csv", file_size: sent.length, file_data: sent });
  await put("sales_bookings", { id: "fo_sb_own", name: "x", org_name: "Others Pantry", email: at("owner"), file_name: "a.csv", file_size: sent.length, file_data: sent });

  // ── inside other rows ───────────────────────────────────────────────────
  await put("deleted_records", { id: "fo_del", table_name: "volunteer_slots", record_id: "fo_slot", row_data: { id: "fo_slot", name: "Packing", contact_person_id: "fo_ann", __with: { roles: [], signups: [{ id: "fo_su1", person_id: "fo_ann", note: "in chemo on Tuesdays" }, { id: "fo_su2", person_id: "fo_joann", note: "brings her own gloves" }] } } });
  await put("tribute_notices", { id: "fo_tn2", gift_id: "fo_g2", donor_id: "fo_joann", tribute_type: "honor", honouree_name: "Her class", notify_name: "Ann Lee", notify_email: at("ann"), notify_address: "12 Quince Lane", body: "Dear Ann Lee" });
  await put("support_tickets", { id: "fo_st", user_id: USER, user_email: at("owner"), subject: "A question" });
  await put("support_ticket_messages", { id: "fo_sm", ticket_id: "fo_st", from_kind: "user", body: `Why is Ann Lee (${at("ann")}) on two lists?` });
  await put("sequences", { id: "fo_seq", name: "Welcome", trigger: "manual" });
  await put("sequence_steps", { id: "fo_ss", sequence_id: "fo_seq", step_order: 1, delay_days: 0, subject: "Hello", body: "Ann Lee says hello" });
  const seal = (id, body) => { const x = SEALED.sealText(body, { aad: SEALED.interactionAad(ORG, id) }); return { id, type: "email", donor_id: "fo_joann", date: "2026-06-01", note: "An email", body_sealed: x.envelope, body_key_id: x.keyId }; };
  const open = async id => SEALED.openText((await one("interactions", id)).body_sealed, { aad: SEALED.interactionAad(ORG, id) });
  await put("interactions", seal("fo_mail1", `Ann Lee is very ill, ${at("ann")}. Call Mary Ann Lee.`)); await put("interactions", seal("fo_mail2", "The roof report is ready."));
  const quiet = (await one("interactions", "fo_mail2")).body_sealed;

  await put("kept_address_marks", { id: "fo_km", email: at("ann"), do_not_email: true, import_id: "fo_imp", file_name: "Ann Lee no mail.csv" });
  // One address each: only no calls; no contact at all; and no calls again, for an address a colleague of theirs staying has too.
  await person("fo_dee", "Dee Farrant", at("dee")); await person("fo_con", "Con Farrant", at("con")); await person("fo_hal", "Hal Farrant", at("desk")); await person("fo_ivo", "Ivo Farrant", at("desk"));
  const said = [["fo_km_call", "dee", { do_not_call: true, do_not_mail: true, do_not_solicit: true }], ["fo_km_none", "con", { do_not_contact: true }], ["fo_km_desk", "desk", { do_not_call: true }]];
  for (const [id, who, marks] of said) await put("kept_address_marks", { id, email: at(who), ...marks, import_id: "fo_imp", file_name: "No list.csv" });
  const lists = ((await api("GET", "/donors/fo_ann/export-data", tok)).body.optOuts || {}).listsThatSaidDoNot;
  const before = await theirRows(), er = await erase("fo_ann"), joann = await one("donors", "fo_joann");
  ok("FIX-241 names: living people with the same name or a longer one are as they were, in every place that says who they are", er.status === 200 && await theirRows() === before, { er: er.status, now: er.status === 200 ? await theirRows() : er.body });
  ok("FIX-241 names: an address inside another address isn't theirs", joann.notes === `write to ${at("joann")}, ${at("ann")}.au or an erased person` && ((r => r && r.notify_email === at("joann") && r.notify_address === "9 Elm Street")(await one("tribute_notices", "fo_tn1"))), joann.notes);
  ok("FIX-241 names: in words, the name comes out and a longer one stays", (await one("tasks", "fo_task")).title === "Seat an erased person beside Mary Ann Lee", await one("tasks", "fo_task"));
  const none = await one("peer_fundraisers", "fo_pf_none"), bob = await one("person_changes", "fo_pc_bob");
  ok("FIX-241 names: a longer name on nobody's record stays; a couple's old name loses their half", none.name === "Ruth Ann Lee" && bob.before.name === "Bob and an erased person" && bob.after.name === "Bob Lee", { none, bob });
  const want = [file[0], file[2], ["Bea", "Vole", at("bea"), "an erased person", "20"], file[4], ["Cy", "Dent", "", "an erased person", "15"]];
  const set = JSON.parse((await one("setup_files", "fo_setup")).body), [job] = await q("SELECT sheets, convert_from(file_data, 'UTF8') AS t FROM onboard_concierge_jobs WHERE id = 'fo_job'");
  ok("FIX-241 lines: only their own line goes; one that names them as a spouse stays without the name, and a namesake's isn't touched", J(set.sheets[0].grid) === J(want) && J(job.sheets[0].grid) === J(want) && [set.text, job.t].every(t => t === want.map(r => r.join(",")).join("\n")), { set, job });
  const [wait] = await q("SELECT convert_from(file_data, 'UTF8') AS t, map_error FROM onboard_concierge_jobs WHERE id = 'fo_job2'");
  ok("FIX-241 lines: a file nobody has mapped yet keeps a living namesake's line, and only theirs goes", wait.t === two.replace(`Ann Lee,${at("ann")},10\n`, "") && !wait.map_error, wait);
  const files = Object.fromEntries((await q("SELECT id, file_data IS NULL AS gone FROM sales_bookings WHERE id LIKE 'fo\\_%'")).map(r => [r.id, r.gone]));
  ok("FIX-241 booking: the file another organization sent is as it was, and this one's is gone", files.fo_sb_other === false && files.fo_sb_own === true, files);
  const del = await one("deleted_records", "fo_del"), tn = await one("tribute_notices", "fo_tn2"), [msg] = await q("SELECT body FROM support_ticket_messages WHERE id = 'fo_sm'"), [step] = await q("SELECT body FROM sequence_steps WHERE id = 'fo_ss'");
  ok("FIX-241 inside: a deleted shift keeps everybody's sign-up but theirs", !!del && J(del.row_data.__with.signups.map(x => x.id)) === '["fo_su2"]' && !J(del).includes("fo_ann"), del);
  ok("FIX-241 inside: somebody else's letter keeps no street of theirs, and a support message and a sequence no name", tn.notify_address === null && tn.notify_name === "an erased person" && msg.body === "Why is an erased person (an erased person) on two lists?" && step.body === "an erased person says hello", { tn, msg, step });
  ok("FIX-241 sealed: somebody else's synced email loses the name and opens; one that doesn't name them is the same bytes", await open("fo_mail1") === "an erased person is very ill, an erased person. Call Mary Ann Lee." && (await one("interactions", "fo_mail2")).body_sealed === quiet, await open("fo_mail1"));
  const may = await require("../../server/erasure/ownRows").mayReturn(async (sql, a) => { let n = 0; return q(sql.replace(/\?/g, () => `$${++n}`), a); }, ORG, [{ table_name: "volunteer_slots", record_id: "fo_slot", row_data: { donor_id: "fo_joann", contact_person_id: "fo_ann", tribute_donor_id: "fo_ann" } }]);
  ok("FIX-241 inside: a row of somebody else's that only points at them may come back", may === true, may);

  const km = await one("kept_address_marks", "fo_km");
  ok("FIX-241 list: what a do not list said about their address is in their copy, and lasts without their name", lists.length === 1 && lists[0].do_not_email === true && !!km && km.email === at("ann") && km.do_not_email === true && km.file_name === "an erased person no mail.csv", { lists, km });
  const stay = async () => (await q("SELECT id FROM kept_address_marks WHERE org_id = $1 AND id LIKE 'fo\\_km\\_%' ORDER BY id", [ORG])).map(r => r.id).join(), had = await stay();
  for (const id of ["fo_dee", "fo_con", "fo_hal"]) await erase(id);
  const left = await stay(); await erase("fo_ivo");
  ok("FIX-241 list: a list that said only no calls, mail or asks keeps no address of theirs; one that said no contact does, and so does one somebody staying has too, until they go", had === "fo_km_call,fo_km_desk,fo_km_none" && left === "fo_km_desk,fo_km_none" && await stay() === "fo_km_none", { had, left, now: await stay() });

  // ── short ───────────────────────────────────────────────────────────────
  await person("fo_bo", "Bo Li", null); await put("tasks", { id: "fo_task2", title: "Ask Bo Li about the Bo Lightfoot fund", donor_id: "fo_joann" });
  await erase("fo_bo");
  ok("FIX-241 short: a name of two short words is found, and only as whole words", (await one("tasks", "fo_task2")).title === "Ask an erased person about the Bo Lightfoot fund", await one("tasks", "fo_task2"));

  // ── payment ─────────────────────────────────────────────────────────────
  await person("fo_stroud1", "Gwenllian Marrable", at("gwen"));
  await put("gifts", { id: "fo_gift", donor_id: "fo_stroud1", amount: 40, date: require("../clock").dayOffset(0), type: "online", stripe_payment_id: "pi_fo241", external_id: "stripe:pi_fo241", idempotency_key: "fo-key", import_id: "fo_imp", notes: "for her surgery" });
  const gone = await api("DELETE", "/gifts/fo_gift", tok), ask = async () => {
    const Q = async (sql, a) => { let n = 0; return q(sql.replace(/\?/g, () => `$${++n}`), a); };
    return [await require("../../server/core/unrecordedCharges").removedByHand(Q, ORG, "pi_fo241"), (await require("../../server/core/giftsByKey").deletedKeys(Q, ORG, "fo_imp")).has("fo-key"), (await require("../../server/connections/takenOut").takenOut(Q, ORG, "stripe", [{ externalId: "pi_fo241", amountCents: 4000 }])).has("pi_fo241")];
  };
  const was = await ask(); await erase("fo_stroud1");
  const line = J(await q("SELECT to_jsonb(w) AS w FROM write_effects w WHERE org_id = $1", [ORG])), back = await api("POST", "/gifts/fo_gift/restore", tok);
  ok("FIX-241 payment: a gift taken off by hand stays accounted for once its person is erased", gone.status < 300 && J(was) === "[true,true,true]" && J(await ask()) === "[true,true,true]", { gone, was, now: await ask() });
  ok("FIX-241 payment: with no word of theirs, and it can't be put back", !/Gwen|Marrable|surgery/i.test(line) && back.status === 410 && !/Gwen|surgery/i.test(J((await api("GET", "/recent-changes", tok)).body)), { line: line.match(/.{80}(Gwen|Marrable|surgery).{20}/gi), back });

  // ── copy ────────────────────────────────────────────────────────────────
  const E = { name: "Edda Vance", email: at("edda"), phone: "555-0142", address: "4 Birch Row" }, K = { name: "Kit Vance", email: null, phone: null, address: null };
  await person("fo_e", E.name, E.email, { phone: E.phone }); await person("fo_k", K.name, null);
  await put("donor_merges", { id: "fo_merge", kept_id: "fo_k", merged_id: "fo_e", kept_name: K.name, merged_name: E.name, kept_before: K, merged_before: E, created_at: "2026-06-01T12:00:00Z", undone_at: "2026-06-03T12:00:00Z" });
  await put("person_changes", { id: "fo_pc_m", donor_id: "fo_k", before: { email: null, phone: null }, after: { email: E.email, phone: E.phone }, created_at: "2026-06-01T12:00:01Z" });
  await put("person_changes", { id: "fo_pc_n", donor_id: "fo_k", before: { phone: E.phone, city: null }, after: { phone: null, city: "Lexington" }, created_at: "2026-06-02T12:00:01Z" });
  await put("import_person_changes", { import_id: "fo_imp", donor_id: "fo_k", before: { address: E.address, city: "Austin" }, after: { address: E.address, city: "Dallas" }, created_at: "2026-06-02T12:00:00Z" });
  const rows = async () => J(await q("SELECT id, before, after FROM person_changes WHERE donor_id = 'fo_k' ORDER BY id")) + J(await q("SELECT before, after FROM import_person_changes WHERE donor_id = 'fo_k'"));
  const kept = await rows(), copy = J((await api("GET", "/donors/fo_k/export-data", tok)).body);
  ok("FIX-241 copy: a person's copy has nothing of somebody they were merged with by mistake, and their own history is in it", ![E.email, E.phone, E.address].some(x => copy.includes(x)) && /Lexington/.test(copy) && /Dallas/.test(copy), copy.match(/.{60}(edda@|555-0142|4 Birch).{20}/g));
  ok("FIX-241 copy: making it changes nothing", await rows() === kept, "");

  // ── unread ──────────────────────────────────────────────────────────────
  await person("fo_ida", "Ida Marchbanks", at("ida"));
  await put("portal_assets", { id: "pa_0123456789abcdef0124aaaa", kind: "ixfile", content_type: "text/csv", bytes: 9, storage: "s3", s3_key: "nowhere/fo241", data: null });
  await put("stored_sheets", { id: "fo_sheet", kind: "table", title: "Top givers", file_name: "top.csv", content_type: "text/csv", asset_id: "pa_0123456789abcdef0124aaaa", headers: J(["Name"]), rows: J([["Somebody"]]) });
  const no = await erase("fo_ida"), still = await one("donors", "fo_ida"); await q("DELETE FROM portal_assets WHERE id = 'pa_0123456789abcdef0124aaaa'"); const yes = await erase("fo_ida");
  ok("FIX-241 unread: a stored file that can't be fetched stops the erasure, which says so and changes nothing; then it goes through", no.status === 503 && /nothing was erased/.test(no.body.message) && still.name === "Ida Marchbanks" && !still.erased_at && yes.status === 200, { no, yes });
}
module.exports = { checks };
