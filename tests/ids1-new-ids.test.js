// IDS-1 · Every new id is long enough never to collide.
// Run: node tests/ids1-new-ids.test.js   (boots server.js in-process on MATRIX_PORT)
//
// On 3 Nov a battery hit `duplicate key value violates unique constraint
// "threads_pkey"`: ids were "th_" + uuid().slice(0, 8), and 8 hex characters
// are even odds of a repeat at ~77,000 rows. server/shared/newId.js makes every
// new row id prefix + "_" + 20 hex from crypto.randomBytes.
//
// §1 newId's shape, and 1,000,000 ids with no duplicate.
// §2 FAILS ON MAIN: crypto.randomUUID is pinned so every UUID starts with the
//    same 8 characters, then two threads are opened for two donors. On main the
//    second insert throws threads_pkey (500); with newId it cannot.
// §3 Old ids still work: an email template with a 12-hex id loads, and a
//    widget with an 8-hex id keeps it.
// §4 The arch-check's short-ids rule goes red on a planted uuid().slice(0, 8).
// §5 HOUSE-2: the arch-check's one-gift-rule, silent-download and census rules each go red on the defect planted for it
//    (PRODUCTS-1: and cross-product; FIX-185: and donor-send-names).

"use strict";

// §2's seam: installed BEFORE server.js loads (db.js takes randomUUID at require
// time). It passes through until PIN is set.
const crypto = require("crypto");
const realUUID = crypto.randomUUID.bind(crypto);
let PIN = null;
crypto.randomUUID = (...a) => { const u = realUUID(...a); return PIN ? PIN + u.slice(8) : u; };

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const bcrypt = require("bcryptjs");

const PORT = Number(process.env.MATRIX_PORT || 5698);
process.env.PORT = String(PORT);
process.env.BASE = `http://localhost:${PORT}`;
process.env.DATABASE_URL = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
if (/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)) process.env.DB_SSL = "disable";
process.env.DISABLE_BACKGROUND_TICKS = "1";
process.env.DISABLE_RATE_LIMIT = "1";
process.env.SESSION_CACHE_TTL_MS = "0";
process.env.JWT_SECRET = process.env.JWT_SECRET || "local-test-secret";
process.env.RESEND_API_KEY = process.env.RESEND_API_KEY || "re_dummy_local";
process.env.RESEND_BASE_URL = process.env.RESEND_BASE_URL || "http://localhost:5602";
process.env.STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || "sk_test_dummy";
process.env.STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
process.env.STEWARD_CREDENTIAL_KEY = process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789";

const { ok, summary, login, api, q, closeDb } = require("./helpers");
const { newId } = require("../server/shared/newId");

const ROOT = path.join(__dirname, "..");
const O = "org_ids1test";
const EMAIL = "ada.quill@ids1.example";
const sys = "'system:test','test'";
const TABLES = ["threads", "interactions", "tasks", "email_templates", "portal_pages", "donors", "user_sessions", "users"];

async function reset() {
  for (const t of TABLES) await q(`DELETE FROM ${t} WHERE org_id=$1`, [O]).catch(() => {});
}

(async () => {
  console.log("ids1-new-ids (IDS-1)");

  // §1 ─────────────────────────────────────────────────────────────────────
  const one = newId("th");
  ok("§1 newId gives the prefix, an underscore and 20 lowercase hex", /^th_[0-9a-f]{20}$/.test(one), one);
  ok("§1 a prefix with an underscore of its own is kept as written", /^task_mp_[0-9a-f]{20}$/.test(newId("task_mp")));
  ok("§1 the separator can be kept as it was (none, for imp_qbo)", /^imp_qbo[0-9a-f]{20}$/.test(newId("imp_qbo", "")));
  const N = 1000000, seen = new Set();
  for (let i = 0; i < N; i++) seen.add(newId("g"));
  ok("§1 1,000,000 ids contain no duplicate", seen.size === N, `${N - seen.size} duplicate(s)`);
  seen.clear();

  // §2 ─────────────────────────────────────────────────────────────────────
  require("../server.js");
  await require("./helpers").untilReady();
  await reset();
  const pw = bcrypt.hashSync("loadtest1234", 4);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at)
           VALUES ($1,'Ids One Trust','ids1-trust',1,'active','team','America/New_York',NOW()) ON CONFLICT (id) DO NOTHING`, [O]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_ids1test',$1,$2,$3,'Ada Quill','admin')`, [O, EMAIL, pw]);
  await q(`INSERT INTO donors (id,org_id,name,email,stage,created_by,created_by_name) VALUES
           ('d_ids1_a',$1,'Wren Halloway','wren@ids1.example','active',${sys}),
           ('d_ids1_b',$1,'Otto Brisk','otto@ids1.example','active',${sys})`, [O]);
  const tok = await login(EMAIL);
  ok("§2 the test admin signs in", !!tok);

  PIN = "deadbeef";   // every UUID from here starts with the same 8 characters
  const due = "2031-04-01";
  const a = await api("POST", "/donors/d_ids1_a/threads", tok, { label: "Call to say thank you", due });
  const b = await api("POST", "/donors/d_ids1_b/threads", tok, { label: "Call to say thank you", due });
  PIN = null;
  ok("§2 the first thread opens", a.status === 201, JSON.stringify(a.body).slice(0, 300));
  ok("§2 the second thread opens too, though every UUID began 'deadbeef' (main: 500 threads_pkey)",
    b.status === 201, JSON.stringify(b.body).slice(0, 300));
  const ids = (await q(`SELECT id FROM threads WHERE org_id=$1 ORDER BY id`, [O])).map(r => r.id);
  ok("§2 two threads, each th_ + 20 hex", ids.length === 2 && ids.every(i => /^th_[0-9a-f]{20}$/.test(i)), JSON.stringify(ids));

  // §3 ─────────────────────────────────────────────────────────────────────
  const OLD_ET = "et_0123456789ab";
  await q(`INSERT INTO email_templates (id,org_id,name,purpose,subject,blocks,created_by,created_by_name)
           VALUES ($1,$2,'Spring letter','appeal','Spring at the trust','[]'::jsonb,${sys})`, [OLD_ET, O]);
  const et = await api("GET", `/email-templates/${OLD_ET}/usage`, tok);
  ok("§3 an email template with an old 12-hex id still loads", et.status === 200, JSON.stringify(et.body).slice(0, 200));
  const NEW_ET = newId("et");
  await q(`INSERT INTO email_templates (id,org_id,name,purpose,subject,blocks,created_by,created_by_name)
           VALUES ($1,$2,'Autumn letter','appeal','Autumn at the trust','[]'::jsonb,${sys})`, [NEW_ET, O]);
  const et2 = await api("GET", `/email-templates/${NEW_ET}/usage`, tok);
  ok("§3 …and one with a new 20-hex id loads", et2.status === 200, JSON.stringify(et2.body).slice(0, 200));

  const OLD_WID = "wid_1a2b3c4d", NEW_WID = newId("wid");
  const w = await api("PUT", "/portal-page/draft", tok, { widgets: [
    { id: OLD_WID, type: "richtext", blocks: [] },
    { id: NEW_WID, type: "richtext", blocks: [] },
    { id: "wid_not-an-id", type: "richtext", blocks: [] },
  ] });
  const got = (w.body && w.body.draft || []).map(x => x.id);
  ok("§3 a widget with an old 8-hex id keeps it", w.status === 200 && got[0] === OLD_WID, JSON.stringify(w.body).slice(0, 300));
  ok("§3 a widget with a new 20-hex id keeps it", got[1] === NEW_WID, JSON.stringify(got));
  ok("§3 a widget with a malformed id is given a new 20-hex one", /^wid_[0-9a-f]{20}$/.test(got[2] || ""), JSON.stringify(got));

  // §4 ─────────────────────────────────────────────────────────────────────
  // A tree holding the real baselines and one route with a short id: the
  // short-ids rule must go red and name the file (proven able to fail).
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ids1-arch-"));
  try {
    fs.cpSync(path.join(ROOT, "docs", "architecture", "baseline"), path.join(tmp, "docs", "architecture", "baseline"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "routes"));
    const plant = (body) => {
      fs.writeFileSync(path.join(tmp, "routes", "planted.js"), body);
      execFileSync("git", ["init", "-q"], { cwd: tmp });
      execFileSync("git", ["add", "-A"], { cwd: tmp });
      try { return { code: 0, out: execFileSync("node", [path.join(ROOT, "scripts", "ci", "arch-check.js"), "--root", tmp], { encoding: "utf8", stdio: "pipe" }) }; }
      catch (e) { return { code: e.status, out: String(e.stdout || "") + String(e.stderr || "") }; }
    };
    const clean = plant(`const { newId } = require("../server/shared/newId");\nconst id = newId("th");\n`);
    ok("§4 a route that uses newId passes the short-ids rule", clean.code === 0 && /✓ short-ids/.test(clean.out), clean.out);
    const red = plant(`const { randomUUID: uuid } = require("crypto");\nconst id = "th_" + uuid().slice(0, 8);\n`);
    ok("§4 a planted uuid().slice(0, 8) turns short-ids red, naming the file (proven able to fail)",
      red.code === 1 && /✗ short-ids/.test(red.out) && /routes\/planted\.js/.test(red.out), red.out);
    const red2 = plant(`const id = "th_" + crypto.randomUUID().replace(/-/g, "").slice(0, 10);\n`);
    ok("§4 …and so does a dash-stripped UUID cut to 10 hex", red2.code === 1 && /✗ short-ids/.test(red2.out), red2.out);

    // §5 HOUSE-2 items 2, 3 and 5: each new rule of the ratchet, given the defect it was written for.
    const CLEAN = `module.exports = {};\n`;
    const red5 = (what, rule, names, files) => {
      for (const [f, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true }); fs.writeFileSync(path.join(tmp, f), body); }
      const r = plant(CLEAN);
      ok(`§5 ${what}`, r.code === 1 && new RegExp(`✗ ${rule}`).test(r.out) && names.every(n => r.out.includes(n)), r.out);
      for (const f of Object.keys(files)) fs.rmSync(path.join(tmp, f));
      const back = plant(CLEAN);
      ok(`§5 …and ${rule} is green again without it`, back.code === 0 && new RegExp(`✓ ${rule}`).test(back.out), back.out);
    };
    red5("a second GIFT, planted, turns money-predicates red and names the file", "money-predicates", ["server/donors/second.js"],
      { "server/donors/second.js": "const GIFT = (g = \"g\") => `(${g}.amount > 0)`;\nmodule.exports = { GIFT };\n" });
    red5("the SQL that decides which gift rows count, copied into a query, turns it red", "money-predicates", ["routes/copied.js"],
      { "routes/copied.js": "const q = `SELECT COUNT(g.id) FILTER (WHERE g.refunded_in_full IS NOT TRUE) FROM gifts_view g`;\n" });
    // The board deck's button as it was until SAFE-5 (the fleet: "then reverts, with no dialog, download, toast").
    const OLD_DECK = [
      "export default function Deck({ board }) {", "  async function makeDeck() {", "    setDeckBusy(true);", "    try {",
      "      const r = await fetch(`${API}/board-deck/pdf`, { headers: { Authorization: \"Bearer \" + localStorage.getItem(\"npe_token\") } });",
      "      if (!r.ok) return;", "      const a = document.createElement(\"a\");", "      a.href = URL.createObjectURL(await r.blob());",
      "      a.download = `board-deck-${board?.asOf || \"today\"}.pdf`;", "      document.body.appendChild(a); a.click(); a.remove();",
      "    } finally { setDeckBusy(false); }", "  }", "  return <button onClick={makeDeck}>Make the board deck</button>;", "}", ""].join("\n");
    red5("the board deck's old code turns silent-downloads red and names the file", "silent-downloads", ["client/src/components/Deck.jsx"], { "client/src/components/Deck.jsx": OLD_DECK });
    red5("so does a download whose `say` drops what happened", "silent-downloads", ["client/src/components/Hush.jsx"],
      { "client/src/components/Hush.jsx": "export const get = () => downloadFile(\"/x.csv\", \"x.csv\", { say: () => {} });\n" });
    red5("a figure module the census doesn't list turns figure-census red and names it", "figure-census", ["shared/numbers/orphan.js"],
      { "shared/numbers/orphan.js": "module.exports = { ORPHAN: () => 1 };\n", "shared/numberCensus.js": "export const FIGURE_MODULES = {\n};\n" });
    // FIX-185: a donor email that names nobody; one that names its person, in either form, is fine.
    const SEND = named => `const go = async (d, html) => { const i = await donorSendOpts(d.org_id, d.email); await resend.emails.send({ ...i, to: d.email, html${named} }); await resend.emails.send({ ...(await donorSendOpts(d.org_id, d.email)), to: d.email, html${named} }); };\n`;
    red5("donor emails that name nobody turn donor-send-names red and name the file", "donor-send-names", ["routes/nobody.js: 2 donor email(s)"], { "routes/nobody.js": SEND("") });
    red5("so does an id written as nothing", "donor-send-names", ["routes/nobody.js: 2 donor email(s)"], { "routes/nobody.js": SEND(", _stewardDonorId: null") });
    const says = plant(SEND(", _stewardDonorId: d.id || null"));
    ok("§5 …and emails that name their person pass", says.code === 0 && /✓ donor-send-names/.test(says.out), says.out);
    // PRODUCTS-1: Money reading Programs' hours table, and Money importing Programs' module, each go red; through Core is fine.
    const MAP = JSON.stringify({ folders: { "server/receipts/": "money", "server/volunteers/": "programs", "server/donors/": "core", "routes/": "core", "docs/": "core" },
      files: {}, tables: { core: ["donors"], programs: ["volunteer_shifts"] }, wiring: {}, movesTo: {}, becomes: [], signals: [] });
    const HOURS = { "docs/architecture/products.json": MAP, "server/volunteers/hours.js": CLEAN, "server/donors/person.js": CLEAN };
    red5("SQL in one product naming another's table turns cross-product red and names both", "cross-product", ["server/receipts/planted.js > volunteer_shifts"],
      { ...HOURS, "server/receipts/planted.js": "const p = require(\"../donors/person\");\nconst q = `SELECT SUM(x)\n  FROM volunteer_shifts s`;\n" });
    red5("…and so does importing another product's module", "cross-product", ["server/receipts/planted.js > programs modules"],
      { ...HOURS, "server/receipts/planted.js": "const p = require(\"../donors/person\");\nconst h = require(\"../volunteers/hours\");\n" });
    // FIX-98: a place that adds a person outside server/core/newPerson.js. In small pieces, so no scan reads this file as one.
    const ADDS = "INSERT INTO " + "donors (id,org_id) VALUES (?,?)", ONE = `await run(\`${ADDS}\`, []);\n`;
    const adds = (what, file, body) => red5(`${what} turns person-inserts red and names the one writer`, "person-inserts", [file, "server/core/newPerson.js"], { [file]: body });
    adds("a new place that adds a person", "routes/adds.js", ONE);
    adds("…one split over lines", "routes/adds.js", "await run(`INSERT\n     INTO\n  donors\n (id) VALUES (?)`, []);\n");
    adds("…one in small letters, quoted, with its schema", "server/donors/adds.js", "run('insert into public.\"donors\"(id) values (1)');\n");
    adds("…one built from two strings, after a web address and a comment", "shared/numbers/adds.js", `/* here */ const u = "https://example.org"; run("INSERT INTO " + "${ADDS.slice(12)}");\n`);
    adds("…a second one in a file that has one already", "routes/auctions.js", ONE + ONE);
    const fine = { "server/core/newPerson.js": ONE + ONE, "routes/auctions.js": ONE, "scripts/seed/adds.js": ONE, "tests/adds.test.js": ONE,
      "routes/said.js": `// ${ADDS}\n/* ${ADDS} */\nconst n = 1;   // ${ADDS}\nrun("${ADDS.replace("donors", "donors_archive")}");\nrun("${ADDS.slice(0, 18)} SELECT * FROM jsonb_populate_record(NULL::donors, ?::jsonb)");\n` };
    for (const [f, body] of Object.entries(fine)) { fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true }); fs.writeFileSync(path.join(tmp, f), body); }
    const okay = plant(CLEAN);
    ok("§5 the writer, the places left, a script, a test, a comment, another table and a stored row put back are all fine", /✓ person-inserts: 1 file/.test(okay.out), okay.out);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }

  await reset();
})().catch(e => ok("ids1-new-ids crashed", false, e.stack)).finally(async () => {
  await closeDb().catch(() => {});
  summary();
});
