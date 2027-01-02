// tests/fix183-mail-came-back.test.js · FIX-183. STEWARD NEVER PRINTS TO AN ADDRESS MAIL CAME BACK FROM, SAYS WHO IT LEFT OUT, AND
// STARTS AGAIN WHEN THE ADDRESS IS CORRECTED.
// touches INV-6 (Undo); changes no sentence in docs/INVARIANTS.md
//
// Guards donor data. Made-up people; boots server.js in-process, and nothing is sent.
//   §1 every door that writes an envelope or a mailing list leaves a marked person out and names them
//   §2 every door that writes an address: another address takes the mark off, the same one keeps it, and Undo puts back the
//      address with its mark, reason and day. Any other file that writes a donor's address is on the list here, with why
//   §3 the mark put on and taken off by hand: not by a viewer, not from another organization, not on an address since corrected
//
// HOW IT GOES RED: main (every door in §1 and §2). Planted: the letters' query without address_unmailable (§1); the helper reading
// "14 Elm Street" as another address than "14 Elm St" (§2); Undo's `before` without the three columns (§2); the export dropping
// people without the sentence (§1).
"use strict";
const crypto = require("crypto"), fs = require("fs"), path = require("path");
const PORT = Number(process.env.MATRIX_PORT || 5698);
process.env.PORT = String(PORT);
process.env.BASE = `http://localhost:${PORT}`;
process.env.DATABASE_URL = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
if (/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)) process.env.DB_SSL = "disable";
Object.assign(process.env, { DISABLE_BACKGROUND_TICKS: "1", DISABLE_RATE_LIMIT: "1", SESSION_CACHE_TTL_MS: "0", TEST_MODE: "1", RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: "http://localhost:9" });
for (const [k, v] of Object.entries({ JWT_SECRET: "local-test-secret", DEMO_SMTP_FROM: "noreply@stewardapp.dev", STRIPE_SECRET_KEY: "sk_test_dummy", STRIPE_WEBHOOK_SECRET: "whsec_localtest", STEWARD_CREDENTIAL_KEY: "local-scratch-credential-key-0123456789" })) process.env[k] = process.env[k] || v;

const bcrypt = require("bcryptjs");
const { dayOffset } = require("./clock");
const { ok, summary, login, api, q, closeDb, BASE } = require("./helpers");
const run = crypto.randomBytes(4).toString("hex"), PW = "loadtest1234", sys = "'system:test','test'", ROOT = path.join(__dirname, "..");
const ORG = `org_f183_${run}`, OTHER = `org_f183b_${run}`, D = id => `d_f183_${run}_${id}`;
const WHY = "note on the file", AT = "2026-11-03T15:00:00.000Z", MARK = { address_unmailable: true, address_unmailable_reason: WHY, address_unmailable_at: AT };

async function pdfText(buf) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: false, disableFontFace: true, verbosity: 0 }).promise;
  const out = [];
  for (let i = 1; i <= doc.numPages; i++) out.push((await (await doc.getPage(i)).getTextContent()).items.map(t => t.str).join(" "));
  return out.join(" ").replace(/\s+/g, " ");
}
async function file(method, p, tok, body) {
  const r = await fetch(BASE + p, { method, headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: body && JSON.stringify(body) });
  const buf = Buffer.from(await r.arrayBuffer());
  return { status: r.status, buf, head: h => decodeURIComponent(r.headers.get(h) || ""), json: () => JSON.parse(buf.toString()) };
}

(async () => {
  console.log("fix183-mail-came-back (FIX-183)");
  require("../server.js");
  await require("./helpers").untilReady();
  const mail = who => `${who}-${run}@fix183.invalid`, hash = bcrypt.hashSync(PW, 4);
  for (const o of [ORG, OTHER]) await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,onboarded_at,receipt_address,legal_name,ein,receipt_signature_name)
      VALUES ($1,'Harbor Test Arts',$1,1,'active','team','America/New_York',NOW(),NOW(),'12 Quay Street, Saltmarsh, ME 04101','Harbor Test Arts Inc','12-3456781','Wren Halloway')`, [o]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Wren Halloway','admin'),($5,$2,$6,$4,'Theo Vance','viewer'),($7,$8,$9,$4,'Otto Lind','admin')`,
    [`u1_${run}`, ORG, mail("wren"), hash, `u2_${run}`, mail("theo"), `u3_${run}`, OTHER, mail("otto")]);
  const tok = await login(mail("wren"), PW), viewer = await login(mail("theo"), PW), other = await login(mail("otto"), PW);
  const person = async (id, name, extra = {}) => {
    const c = { id: D(id), org_id: ORG, name, stage: "steward", address: "14 Elm St", city: "Portland", state: "ME", zip: "04101", gift_count: 1, total_giving: 50, created_at: "2026-01-05", created_by: "system:test", created_by_name: "test", ...extra };
    const k = Object.keys(c);
    await q(`INSERT INTO donors (${k}) VALUES (${k.map((_, i) => `$${i + 1}`)})`, Object.values(c));
    return D(id);
  };
  const row = async id => (await q("SELECT name, address, address2, city, state, zip, address_unmailable AS on, address_unmailable_reason AS why, address_unmailable_at AS at FROM donors WHERE id=$1", [id]))[0];
  const off = r => r.on === false && r.why === null && r.at === null, kept = r => r.on === true && r.why === WHY && new Date(r.at).toISOString() === AT;

  console.log("\n§1 nothing is printed to it, and she is told");
  const given = dayOffset(-20), gifts = {};
  await q(`INSERT INTO campaigns (id,org_id,name,created_by,created_by_name) VALUES ($1,$2,'Winter Test',${sys})`, [`cp_${run}`, ORG]);
  for (const [id, name, x] of [["fay", "Fay Fineday", {}], ["bea", "Bea Backwell", MARK], ["nan", "Nan Noaddress", { address: null, city: null, state: null, zip: null }], ["dee", "Dee Ceasedon", { deceased: true }]]) {
    await person(id, name, x); gifts[id] = `g_${run}_${id}`;
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,campaign_id,created_by,created_by_name) VALUES ($1,$2,$3,50,$4,'Check',$5,${sys})`, [gifts[id], ORG, D(id), given, `cp_${run}`]);
    await q(`INSERT INTO tasks (id,org_id,donor_id,title,due,type,done,created_by,created_by_name) VALUES ($1,$2,$3,'Write a thank-you note',$4,'thank',0,${sys})`, [`t_${run}_${id}`, ORG, D(id), dayOffset(0)]);
  }
  const ids = { giftIds: Object.values(gifts) }, BACK = "Bea Backwell (mail to this address came back)";
  const names = l => (l || []).map(x => x.name).sort().join(", "), said = l => (l || []).map(s => `${s.name} (${s.why})`).join("; ");
  const pv = (await api("POST", "/acknowledgments/letters/preview", tok, ids)).body || {}, lp = (await api("POST", "/acknowledgments/letters/preview", tok, { ...ids, labels: true })).body || {};
  ok("§1 thank-you letters leave her out by name, though her gift was ticked", names(pv.letters) === "Fay Fineday" && said(pv.skipped).includes(BACK), { l: names(pv.letters), s: pv.skipped });
  ok("§1 and labels, asked the same way", names(lp.letters) === "Fay Fineday" && said(lp.skipped).includes(BACK) && lp.skipped.some(s => (s.giftIds || []).includes(gifts.bea)), { l: names(lp.letters), s: lp.skipped });
  for (const what of ["letters", "labels"]) {
    const f = await file("POST", `/acknowledgments/${what}/pdf`, tok, ids), t = f.status === 200 ? await pdfText(f.buf) : "";
    ok(`§1 the ${what} file holds only who can be posted to`, /Fay Fineday/.test(t) && !/Bea Backwell/.test(t), { status: f.status, t: t.slice(0, 200) });
    if (what === "labels") ok("§1 and says who has no label", f.head("x-labels-left-out").startsWith("Left out 3: Bea Backwell (mail to this address came back);"), f.head("x-labels-left-out"));
  }
  const back = ((await api("GET", "/acknowledgments/backlog", tok)).body || {}).gifts || [];
  ok("§1 the thank-yous list knows before she prints", back.length >= 3 && back.filter(g => g.mailBack).map(g => g.name).join() === "Bea Backwell", back);
  for (const ask of [{ group: "mail_only" }, { campaignId: `cp_${run}` }]) {
    const r = (await api("POST", "/letters/giving/preview", tok, ask)).body || {};
    ok(`§1 printed letters to ${ask.group ? "your mail-only donors" : "a campaign's donors"}: left out, and named`, names(r.letters) === "Fay Fineday" && said(r.skipped).includes(BACK), { l: names(r.letters), s: r.skipped });
  }
  const list = async (p, t = tok) => { const f = await file("GET", "/donors/export/csv" + p, t); return { s: f.head("x-steward-export-sentence"), n: ["Fay Fineday", "Bea Backwell", "Nan Noaddress", "Dee Ceasedon"].filter(x => f.buf.toString().includes(x)), csv: f.buf.toString() }; };
  const post = await list("?purpose=mail"), ring = await list("?purpose=call"), all = await list("");
  ok("§1 a list for a mailing holds who mail can reach", post.n.join() === "Fay Fineday", post.n);
  ok("§1 and names who it left out", /Left out 3: /.test(post.s) && ["Bea Backwell (mail came back)", "Nan Noaddress (no full address)", "Dee Ceasedon (marked deceased)"].every(x => post.s.includes(x)), post.s);
  ok("§1 a call list leaves out only who has died, and says so", ring.n.join() === "Fay Fineday,Bea Backwell,Nan Noaddress" && /Left out 1: Dee Ceasedon \(marked deceased\)\.$/.test(ring.s), ring);
  ok("§1 Everyone is everyone, with the mark in Contact preferences", all.n.length === 4 && !/Left out/.test(all.s) && /Bea Backwell.*Mail came back/.test(all.csv), { s: all.s, n: all.n });
  await person("ned", "Ned Nomailer", { do_not_mail: true });
  ok("§1 more than three are counted by reason", /Left out 4: 1 who asked for no mail, 1 whose mail came back, 1 with no full address, 1 marked deceased\.$/.test((await list("?purpose=mail")).s), (await list("?purpose=mail")).s);
  const note = (((await api("GET", "/notes/this-week", tok)).body || {}).people || []).find(p => p.id === D("bea")) || {};
  ok("§1 a note to write this week has no address to copy, and why", note.address === null && note.mailBack === true, note);
  const [tpl] = [].concat(((await api("GET", "/templates", tok)).body || {}).templates || []);
  await api("PUT", `/templates/${tpl.kind}`, tok, { subject: "Hello", body: "Dear friend, thank you." });
  const one = await file("POST", `/templates/${tpl.kind}/letter.pdf`, tok, { donorId: D("bea") });
  ok("§1 the one-person letter is refused in a sentence", one.status === 409 && one.json().sentence === "Mail to Bea Backwell's address came back, so this letter wasn't made. Correct the address on their record first.", one.status);
  const R = require("../shared/numbers/reach"), { query } = require("../db"), counts = async () => (await R.reachCounts(query, ORG)).parts;
  const c1 = await counts(), beaIn = (await query(R.reachRowsSql(ORG, "none").sql, R.reachRowsSql(ORG, "none").args)).some(r => r.id === D("bea"));
  ok("§1 Audience counts her with no way to reach, not mail only", beaIn && c1.mail.count >= 1, c1);
  const found = (await api("GET", `/donors?where=${encodeURIComponent(JSON.stringify({ join: "and", conditions: [{ field: "address_unmailable", op: "yes" }] }))}`, tok)).body || {}, rows = found.donors || found.rows || found;
  ok("§1 Donors has the filter", Array.isArray(rows) && rows.map(d => d.name).join() === "Bea Backwell", Array.isArray(rows) ? rows.map(d => d.name) : found);
  const rep = (await api("POST", "/report-builder/run", tok, { definition: { entity: "people", columns: ["name", "address_unmailable"] } })).body || {};
  ok("§1 and the People report the column", (rep.columns || []).some(c => c.label === "Mail came back"), rep.columns || rep);

  console.log("\n§2 the mark is the address's");
  const NEW = { address: "99 New Rd", city: "Bangor", state: "ME", zip: "04401" }, SAME = { address: "14 elm street", city: "PORTLAND", state: "Maine", zip: "04101-2210" };
  const patch = (id, b) => api("PATCH", `/donors/${id}/contact`, tok, b), put = (id, b) => api("PUT", `/donors/${id}`, tok, { name: "Somebody Made Up", stage: "steward", tags: [], ...b });
  const key = (await api("POST", "/api-keys", tok, { name: "Connected app", scopes: ["read:people", "write:people"] })).body.key;
  const app = b => fetch(`${BASE}/api/v1/people`, { method: "POST", headers: { "Content-Type": "application/json", "x-api-key": key }, body: JSON.stringify(b) });
  const door = async (name, id, change, wants, extra = {}) => { const d = await person(id, "Door " + id, { ...MARK, ...extra }), r = await change(d), now = await row(d); ok(`§2 ${name}`, (r == null || r.status < 300) && wants(now), { status: r && r.status, body: r && r.body, now }); return { d, r }; };
  await door("Edit record, another address: off", "e1", d => put(d, NEW), off);
  await door("Edit record, the same one written another way: stays", "e2", d => put(d, SAME), kept);
  await door("Edit record, only the name: stays", "e3", d => put(d, { address: "14 Elm St", city: "Portland", state: "ME", zip: "04101" }), kept);
  await door("Edit record, the address taken off: off", "e4", d => put(d, { address: "", address2: "", city: "", state: "", zip: "" }), off);
  await door("Atlas's and Tell Steward's door, the same address: stays", "p1", d => patch(d, SAME), kept);
  await door("there, a missing apartment: off", "p2", d => patch(d, { address2: "Apt 3" }), off);
  await door("there, only the ZIP: off", "p3", d => patch(d, { zip: "04102" }), off);
  const atl = await door("there, another address: off", "p4", d => patch(d, NEW), off);
  const aw = `aw_${run}`, before = ((atl.r || {}).body || {}).before || {};
  await q(`INSERT INTO agent_writes (id,org_id,tool,entity_table,entity_id,before_row,after_row) VALUES ($1,$2,'update_contact','donors',$3,$4::jsonb,$5::jsonb)`, [aw, ORG, atl.d, JSON.stringify(before), JSON.stringify(NEW)]);
  const un = await api("POST", `/agent/writes/${aw}/undo`, tok, {}), then = await row(atl.d);
  ok("§2 and Atlas's Undo: the old address with its mark, reason and day", un.status === 200 && then.address === "14 Elm St" && then.zip === "04101" && kept(then), { un: un.body, then });
  const card = `cap_${run}`, scan = async d => { await q(`INSERT INTO capture_items (id,org_id,kind,stakes,status,source,read,proposal,created_by,created_by_name) VALUES ($1,$2,'address_change','low','waiting','photo',$3::jsonb,$4::jsonb,${sys})`,
    [card, ORG, JSON.stringify({ line1: NEW.address, city: NEW.city, state: NEW.state, postal: NEW.zip }), JSON.stringify({ donor: { state: "matched", selectedId: d } })]); return api("POST", `/capture/${card}/apply`, tok, { donorId: d }); };
  const sc = await door("a scanned change-of-address card: off", "c1", scan, off), un2 = await api("POST", `/capture/${card}/undo`, tok, {}), then2 = await row(sc.d);
  ok("§2 and its Undo: the old address with its mark, reason and day", un2.status === 200 && then2.address === "14 Elm St" && kept(then2), { un: un2.body, then: then2 });
  await door("a ZIP accepted in Data Health: off", "z1", async d => {
    const s = (await api("GET", "/data-health/suggestions?kind=address_no_zip", tok)).body || {}, it = (s.rows || s.items || s.suggestions || []).find(x => x.kind === "address_no_zip" && x.donorId === d) || {};
    return api("POST", "/data-health/suggestions/accept", tok, { items: [{ kind: "address_no_zip", key: it.key || d, edit: "04101" }] }); }, r => off(r) && r.zip === "04101", { zip: null });
  await door("a connected app fills in a missing ZIP: off", "k1", () => app({ name: "Door k1", email: mail("k1"), zip: "04101" }), r => off(r) && r.zip === "04101", { zip: null, email: mail("k1") });
  await door("a connected app changes nothing about the address: stays", "k2", () => app({ name: "Door k2", email: mail("k2"), phone: "555-010-0142" }), kept, { email: mail("k2") });
  const M = require("../server/donors/addressMark"), at = o => ({ address: "14 N Elm St", address2: "Apt 4", city: "St. Louis", state: "MO", zip: "63101", ...o });
  const same = [at({ address: "14 North Elm Street, #4", address2: "" }), at({ address2: "Unit 4" }), at({ city: "Saint Louis", state: "Missouri" }), at({ zip: "63101-0099" })];
  const not = [at({ address2: "" }), at({ address2: "Apt 5" }), at({ address: "14 N Elm Ave" }), at({ address: "14 S Elm St" }), at({ city: "Ladue" }), at({ state: "IL" }), at({ zip: "" }), at({ address: "", address2: "", city: "", state: "", zip: "" })];
  ok("§2 what is the same address", same.every(x => !M.isMove(at(), x)) && !M.isMove({ address: "P.O. Box 9", zip: "4101" }, { address: "PO Box 9", zip: "04101" }), same.filter(x => M.isMove(at(), x)));
  ok("§2 and what is another", not.every(x => M.isMove(at(), x)), not.filter(x => !M.isMove(at(), x)));

  const pairs = [["22 Rt 9", "22 Route 9"], ["9 Elm St Apt 4B", "9 Elm St #4-B"], ["9 Elm St Unit 4 B", "9 Elm St Apt 4B"], ["9 1st St", "9 First Street"], ["9 N E Oak St", "9 NE Oak St"], ["9 Co Rd 12", "9 County Road 12"],
    ["9 Oak Pky", "9 Oak Parkway"], ["9 Oak Trace", "9 Oak Trce"], ["14½ Elm St", "14 1/2 Elm St"]], box = { address: "14 Elm St", address2: "Apt 4", city: "Portland", state: "ME", zip: "04101" };
  const wrong = pairs.filter(([a, b]) => M.isMove(at({ address: a }), at({ address: b })));
  ok("§2 nor do the other short ways to write a street", !wrong.length, wrong);
  ok("§2 one line, then split into its boxes, is the same; another town on one line is not", !M.isMove({ address: "14 Elm Street, Apt 4, Portland, Maine 04101-2210" }, box) && M.isMove({ address: "14 Elm St, Apt 4, Bangor, ME 04401" }, box));

  // The review's: a merge, its Undo, a household's address, and a file's note.
  const merge = async (a, b, choices) => (await api("POST", "/data-health/merge", tok, { keptId: a, mergedId: b, choices })).body || {};
  const ka = await person("ma", "Mo Twice", MARK), kb = await person("mb", "Mo Twice", { address: "14 Elm Street", created_at: "2026-06-05" }), kc = await person("mc", "Mo Thrice"), kd = await person("md", "Mo Thrice", MARK);
  const m1 = await merge(ka, kb), m2 = await merge(kc, kd);
  ok("§2 a merge keeps either record's mark when it is on the address kept", m1.mergeId && m2.mergeId && kept(await row(ka)) && kept(await row(kc)), { a: await row(ka), c: await row(kc), m1, m2 });
  const ua = await person("ua", "Una Merged"), ub = await person("ub", "Una Merged", { address: "99 New Rd" }), m3 = await merge(ua, ub, { address: "kept" });
  await api("POST", `/donors/${ua}/mail-came-back`, tok, { on: true });
  const unm = await api("POST", `/data-health/merges/${m3.mergeId}/undo`, tok, {}), ra = await row(ua), rb = await row(ub);
  ok("§2 its Undo keeps a mark put on since, only on the copy with that address, and says so", unm.status === 200 && ra.on === true && /^Marked by /.test(ra.why) && off(rb) && /mail came back from is still marked/.test(JSON.stringify(unm.body)), { unm: unm.body, ra, rb });
  const hh = D("hh"); await q(`INSERT INTO households (id,org_id,name) VALUES ($1,$2,'The Made Ups')`, [hh, ORG]);
  await person("h1", "Holt Madeup", { ...MARK, household_id: hh }); const h2 = await person("h2", "Hope Madeup", { household_id: hh, address: null, city: null, state: null, zip: null });
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,20,$4,'cash',${sys})`, [D("gh2"), ORG, h2, given]);
  const offered = async () => { const s = (await api("GET", "/data-health/suggestions?kind=gifts_no_address", tok)).body || {}; return (s.rows || s.items || s.suggestions || []).find(x => x.donorId === h2) || {}; };
  const o1 = await offered(); await person("h3", "Hart Madeup", { household_id: hh, address: "5 Good Ln" }); const o2 = await offered();
  ok("§2 Data Health never offers a household's address that mail came back from, and offers another member's", o1.canAccept === false && !/14 Elm/.test(JSON.stringify(o1)) && /5 Good Ln/.test(o2.fix || ""), { o1, o2 });
  const inFile = [["i1", "14 Elm Street", "Portland", "04101"], ["i2", "14 Elm St", "Bangor", "04401"], ["i3", "14 Elm St", "", ""]];
  for (const [i] of inFile) await person(i, "Filed " + i, { email: mail(i) });
  const book = { fileName: `returned ${run}.xlsx`, sheets: [{ name: "Donors", grid: [["Name", "Email", "Address", "City", "State", "Zip", "Notes"], ...inFile.map(([i, a, c, z]) => ["Filed " + i, mail(i), a, c, c && "ME", z, "mail returned, bad address"])] }] };
  const read = (await api("POST", "/sheet-import/understand", tok, book)).body || {}; let put1 = (await api("POST", "/sheet-import/commit", tok, { ...book, fileKey: read.fileKey, answers: {} })).body || {};
  for (let i = 0; put1.jobId && i < 100; i++) { await new Promise(z => setTimeout(z, 200)); const j = (await api("GET", `/sheet-import/jobs/${put1.jobId}`, tok)).body || {}; if (j.status === "done" || j.status === "failed" || j.result) break; }
  const got = []; for (const [i] of inFile) got.push((await row(D(i))).on === true);
  ok("§2 a file's returned mail marks the address it was written beside, however it is typed, and never another town's", got.join() === "true,false,true", { got, put1 });

  // Whatever writes a donor's address asks the helper, or is here with why it needn't. `writes` is how many such writes are known.
  const FINE = {
    "routes/dataHealth.js": "tidies the same address; the mailing house's new address, which takes the mark off itself; a merge, which carries the kept address's mark (mergeMarks.js)",
    "routes/sheetImport.js": "fills a blank address, and puts the mark on from the file",
    "server/core/importPeople.js": "an import's Undo, which carries the mark", "server/core/takeBack.js": "puts back what was there, mark and all",
    "server/donors/personData.js": "erases the person", "routes/grantSystem.js": "a funder's own fields, never the address",
    "server/donors/personTrash.js": "the do-not marks, never the address", "server/core/importSaved.js": "the do-not marks, never the address",
    "server/donors/contactMarks.js": "the do-not marks, never the address", "routes/historyImport.js": "one do-not mark, never the address",
  };
  const walk = dir => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(`${dir}/${e.name}`) : e.name.endsWith(".js") ? [`${dir}/${e.name}`] : []));
  const WRITES = /UPDATE\s+(?:donors(?:\s+d)?|\$\{table\(t\)\})\s+SET\s+(?:\$\{|[^;`"]*\b(?:address2?|city|state|zip)\s*=)/i;
  const writers = ["db.js", "server.js", ...walk("routes"), ...walk("server"), ...walk("shared")].filter(f => !f.startsWith("server/db/") && WRITES.test(fs.readFileSync(path.join(ROOT, f), "utf8")));
  const loose = writers.filter(f => !/addressMark\b/.test(fs.readFileSync(path.join(ROOT, f), "utf8")) && !FINE[f]);
  ok("§2 every file that writes a donor's address asks, or says here why it needn't", writers.length >= 8 && !loose.length, { loose, writers });

  console.log("\n§3 put on and taken off by hand");
  const p = await person("hand", "Hana Byhand"), mark = (t, b, id = p) => api("POST", `/donors/${id}/mail-came-back`, t, b), seen = { address: "14 Elm St", city: "Portland", state: "ME", zip: "04101" };
  const v = await mark(viewer, { on: true, seen }), o = await mark(other, { on: true, seen });
  ok("§3 a viewer can't, and another organization has no such person", v.status === 403 && o.status === 404 && off({ ...(await row(p)), on: (await row(p)).on === true }), { v: v.status, o: o.status });
  const on = await mark(tok, { on: true, seen }), r1 = await row(p), rail = ((await api("GET", `/donors/${p}/rail`, tok)).body || {}).contact || {};
  ok("§3 on: whose word it is and the day, by name", on.status === 200 && r1.on === true && r1.why === "Marked by Wren Halloway" && rail.addressBad === true && rail.addressBadWhy === r1.why && /^\d{4}-\d{2}-\d{2}$/.test(rail.addressBadDay), { on, r1, rail });
  const again = await mark(tok, { on: true, seen }, D("bea")); ok("§3 marked already: who said it first stays", again.status === 200 && kept(await row(D("bea"))), again);
  const undo = await mark(tok, { on: false, seen }); ok("§3 this address is right: off", undo.status === 200 && off(await row(p)), undo);
  await patch(p, NEW); const late = await mark(tok, { on: true, seen });
  ok("§3 an address corrected since she opened the page isn't marked", late.status === 409 && /changed since you opened this/.test(late.body.sentence) && off(await row(p)), late);
  // Corrected while her press is on its way: the press read the old address, and waits behind the correction to write.
  const race = await person("race", "Race Corrected"), { Client } = require("pg"), other1 = new Client({ connectionString: process.env.DATABASE_URL });
  await other1.connect(); await other1.query("BEGIN"); await other1.query("UPDATE donors SET address='99 New Rd' WHERE id=$1", [race]);
  const pressed = mark(tok, { on: true, seen }, race);
  for (let i = 0; i < 100 && !(await q("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ILIKE '%UPDATE donors SET address_unmailable%'")).length; i++) await new Promise(z => setTimeout(z, 50));
  await other1.query("COMMIT"); await other1.end(); const lost = await pressed;
  ok("§3 nor one corrected while she pressed it", lost.status === 409 && /changed since you opened this/.test(lost.body.sentence) && off(await row(race)), { lost, now: await row(race) });
  const none = await mark(tok, { on: true }, D("nan")); ok("§3 nor one that isn't there", none.status === 409 && /no address on file/.test(none.body.sentence), none);

  await closeDb();
  summary();
  process.exit(process.exitCode || 0);
})().catch(e => { console.error(e); process.exit(1); });
