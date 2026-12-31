// tests/real-shaped.test.js: HARDEN-1. THE REAL-SHAPED FILES GO IN WHOLE AND
// guards: INV-5 (docs/INVARIANTS.md)
// COME BACK OUT WHOLE. Guards donor data and money: a real customer's two files
// (a gift history and a contacts list) were imported on prod and exposed six
// ways the reader lost or bent what they said. The fixtures were scrubbed from
// those files (tests/fixtures/import/real-shaped/); amounts, dates, categories
// and structure are real, every name is fake. expected.json is the answer key
// and never comes from the reader.
//
// Into one EMPTY fresh org: the gift file, then the dinner file, then the
// contacts file.
//   §1 the gift file to the cent: 278 gifts, $571,129.93, nine set aside each
//      with its reason, none undated; per year, landed + set aside = the key's
//      years (the key's years are NET of the negative rows), and landed alone =
//      the positives per year.
//   §2 a per-gift column lands on the gift: Category is each gift's campaign
//      or appeal and Memo its note; neither is a field on the person, and a
//      donor who gave to the gala and the 5K keeps both.
//   §3 a comma in a business name is not "Last, First": "…, U.S.A", "…, Inc",
//      "…, LLC", "…, Jr", "…, OAKWOOD" keep their order and their casing.
//   §4 businesses and foundations come in as organisations, by a whole word;
//      a Last Name with no First Name is an organisation (the farms).
//   §D the dinner file (jp-dinner-gifts-106): the totals row is checked and is
//      no person or gift; Completed Yes is a gift, No/NO a pledge; "x 3 years"
//      is a pledge of 3 × Amount in three yearly installments; "Reccuring" is
//      one $100 gift with its wording kept, never a plan or a $3,600 pledge;
//      the 3 Yr Total column is never counted as money; couples are two people
//      and one household; "Morley " twice is one person.
//   §5 the contacts file matches the gift file's people instead of making
//      duplicates, and the preview says how many; near-duplicate rows are one.
//   §6 undo the contacts, then the dinner, then the gifts: the org is exactly as before each;
//      and the gift file alone, then its undo.
//   §7 a name-only match to someone deleted is a question (Same person by
//      default, stays out; Different person, imported as new); a match by
//      email stays blocked with no question.
//   §10 HOME-3: an event's raised is received + pledged for its year, one
//      function (numbers.eventsRaised) on the event page, the first look and
//      Reports, each figure opening and footing; "Are we on pace?" leads with
//      received against the same days last year and splits the pledges; the
//      Offline box has no "?" inside parentheses; closing the import window
//      tells the pages behind it.
//   §S4 SAFE-4: a deposit line matching an imported gift (donor, amount, date), typed without ", Inc." or
//      "The", is "Already on file" and left out; no new person; the truth check after.
//   §F66 FIX-66: an unconfirmed gift, an undone posting and a future-dated gift count in no total (tests/lib/fix66Section.js)
//   §F70 FIX-70 item 5: a $9,999,999 gift nobody has confirmed shows in no answer of any GET route or figure source, and in
//      all of them once its amount is confirmed (tests/lib/unconfirmedNowhere.js)
//   §M2 MONEY-2 item 1: an import posted, then undone through Imports: Finance and Recent changes say
//      "Undone <date>" with no Undo, and a second Undo is refused in a sentence (tests/lib/money2PostingChecks.js).
//   §FJ FIX-60: the combined Finding Joy workbook (jp-finding-joy-combined-443,
//      its guest list and gifts in one file) into its own fresh org, against
//      Jonathan's key (expected-finding-joy.json): 443 rows, 172 attended, 104
//      gave, 77 attended and gave, 95 without a gift, $124,290 = $45,340
//      received + $78,950 pledged, on the event page, Home, Fundraising and
//      Ask; the truth check; Undo.
//
// assertSurfacesAgree(orgId, ctx) (tests/lib/surfacesAgree.js, another HARDEN-1
// item) is called after each import and each undo when it exists.
//
// HOW IT GOES RED ON MAIN: Category is one custom field on the person (§2);
// "Ringford Dunmore Blacklow, U.S.A" reads "U.s.a Ringford Dunmore Blacklow"
// and "Perel V. Warville, Jr" reads "Jr Perel V. Warville" (§3); the farms and
// "Kinmere Services, OAKWOOD" are people (§4); a name-only match to someone
// deleted is set aside with no question (§7).
//
// Standard scratch stack (tests/README.md). Sends nothing.
"use strict";
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb, mailTypesOn, drainQueue, BASE } = require("./helpers");

const XLSX = require(path.join(__dirname, "..", "client", "node_modules", "xlsx"));
const FX = path.join(__dirname, "fixtures", "import", "real-shaped");
const KEY = JSON.parse(fs.readFileSync(path.join(FX, "expected.json"), "utf8"));
const GK = KEY["jp-gift-history-287.xlsx"], CK = KEY["jp-contacts-656.xlsx"];
// The dinner file's key is Jonathan's (expected.json). The pledged total over
// the years follows from it: each "x 3 years" row is Amount × 3, computed below
// from the file's own cells, never from the reader.
const DKEY = KEY["jp-dinner-gifts-106.xlsx"];
const DK = { personRows: DKEY.rows, totalsRows: 1, gifts: DKEY.received.rows, gift_dollars: DKEY.received.dollars, pledges: DKEY.not_yet_received.rows,
  pledge_first_year_dollars: DKEY.not_yet_received.dollars, multi_year_pledges: DKEY.multi_year_pledges.rows, totals_row_amount: DKEY.file_total_row,
  totals_row_3yr: DKEY.three_year_total_row, recurring: DKEY.recurring.rows, giftTypeMethods: DKEY.methods_that_are_gift_types };
const PASSWORD = "loadtest1234";
// ── the surfaces hook (HARDEN-1 item 3 writes tests/lib/surfacesAgree.js) ──
// TRUTH-1: each file's key from its own cells (tests/keys/build-keys.js, no app code)
const FILE_KEYS = require("./keys/build-keys");
let assertSurfacesAgree = null;
try { ({ assertSurfacesAgree } = require("./lib/surfacesAgree")); } catch {}
async function surfaces(orgId, ctx) {
  if (typeof assertSurfacesAgree === "function") await assertSurfacesAgree(orgId, ctx);
}

// every org-child table an import can touch, children first
const TABLES = ["event_attendees", "email_suppressions", "pledge_installments", "pledges", "thank_you_drafts", "interactions", "gifts", "events",
  "fin_transactions", "imports", "sheet_import_jobs", "donor_scores", "readouts", "tasks", "cultivation_plans", "deleted_records", "custom_field_values",
  "custom_field_events", "custom_fields", "donors", "households", "custom_field_defs", "fin_funds", "budgets", "accounts", "users"];
// The whole org, every table that has an org_id, row by row, except the logs
// an import or an undo is allowed to leave (its own run, its job, the audit,
// the work queue), scores recomputed from the rows, and the chart of accounts
// every org gets with its first gift (setup, like the unrestricted fund).
const NOT_STATE = new Set(["person_changes", "import_person_changes", "accounts", "imports", "sheet_import_jobs", "fin_audit_log", "ai_log", "ai_usage", "ai_fallbacks", "api_call_log", "job_queue", "events_outbox", "user_sessions",
  "users", "question_log", "import_recent_jobs", "import_recent_work", "donor_scores", "donor_drift", "donor_rhythm", "metric_snapshots", "readouts",
  "readout_events", "deleted_records", "org_record_months", "agent_runs", "data_health_runs", "notification_sends", "notification_failures",
  // INSIGHTS-2: the org's stored Insights, rebuilt from the rows on the worker
  "stored_insights", "stored_insights_parts",
  // SPEED-7: Room to give's ranks as the worker last worked them out, a cache of the rows
  "room_rank_store"]);
// SPEED-6: donor_gift_summary.touched is the id of the last transaction to change the person's gifts, a stamp like updated_at
const SNAP_SKIP = new Set(["updated_at", "last_scored_at", "score_updated_at", "engagement_updated_at", "touched"]);
let ORG_TABLES = null;
async function snapshot(org) {
  ORG_TABLES = ORG_TABLES || (await q(`SELECT table_name AS t FROM information_schema.columns WHERE column_name='org_id' AND table_schema='public' ORDER BY 1`))
    .map(r => r.t).filter(t => !NOT_STATE.has(t));
  const out = {};
  const trashed = await require("./lib/undoTrashed").undoTrashed(q, org);   // INTEGRITY-3: an undo trashes, never deletes
  for (const t of ORG_TABLES) {
    const rows = (await q(`SELECT * FROM ${t} WHERE org_id=$1`, [org]).catch(() => [])).filter(require("./lib/undoTrashed").notUndoTrashed(trashed, t));
    out[t] = rows.filter(r => !(t === "fin_funds" && r.description === "General unrestricted operating fund"))
      .map(r => JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k]) => !SNAP_SKIP.has(k)).sort()))).sort();
  }
  return out;
}
function snapDiff(a, b) {
  const diffs = [];
  for (const t of Object.keys(a)) {
    const A = new Set(a[t]), B = new Set(b[t]);
    const gone = a[t].filter(x => !B.has(x)), extra = b[t].filter(x => !A.has(x));
    if (gone.length || extra.length) diffs.push(`${t}: ${gone.length} gone, ${extra.length} left behind or changed`
      + (extra.length ? " (" + extra[0].slice(0, 200) + ")" : gone.length ? " (gone: " + gone[0].slice(0, 200) + ")" : ""));
  }
  return diffs;
}
async function counts(org) {
  const n = async (sql) => (await q(sql, [org]))[0];
  return {
    donors: (await n("SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1 AND deleted_at IS NULL")).n,
    gifts: (await n("SELECT COUNT(*)::int AS n, COALESCE(SUM(amount),0)::numeric AS s FROM gifts WHERE org_id=$1")),
    fields: (await n("SELECT COUNT(*)::int AS n FROM custom_field_defs WHERE org_id=$1")).n,
  };
}

let R = null;
async function sheetsOf(file) {
  R = R || await import("../shared/sheetRead.js");
  return R.gridsFromWorkbook(XLSX.read(fs.readFileSync(path.join(FX, file)), { type: "buffer", cellDates: true }), XLSX);
}
async function freshOrg(id, name) {
  for (const t of TABLES) await q(`DELETE FROM ${t} WHERE org_id=$1`, [id]).catch(() => {});
  // then every other org-child table, a few passes for the foreign keys
  const all = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 4; pass++) {
    for (const t of all) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [id]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [id]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,$2,$3,1,'active','team')`, [id, name, id.replace(/_/g, "-")]);
  // TRUST-1: Campaign emails on for Everyone, so the truth check's campaign
  // reach (tests/lib/surfacesAgree.js) counts real people, not zero. Nothing is sent.
  await mailTypesOn(id, "everyone", ["campaign"]);
  const email = `${id}@test.local`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Allie Test','admin')`, ["u_" + id, id, email, bcrypt.hashSync(PASSWORD, 4)]);
  return login(email, PASSWORD);
}
const one = async (sql, args) => (await q(sql, args))[0];
const centsOf = v => Math.round(Number(v || 0) * 100);
async function importJob(tok, body) {
  const r = await api("POST", "/sheet-import/commit", tok, { ...body, background: true });
  if (r.status !== 202) return { start: r, end: null, importId: null };
  const t0 = performance.now();
  for (;;) {
    const j = await api("GET", `/sheet-import/jobs/${encodeURIComponent(r.body.importId)}`, tok);
    if (j.status === 200 && j.body.status !== "running") return { start: r, end: j.body, importId: r.body.importId };
    if (performance.now() - t0 > 120000) return { start: r, end: { status: "timeout" }, importId: r.body.importId };
    await new Promise(res => setTimeout(res, 150));
  }
}

// ── §S3 · SAFE-3 item 2. AN IMPORT NEVER DROPS A ROW WHILE SAYING NOTHING IS LOST ─────────────────────
// Fleet (3 to 4 Dec): a CSV whose Notes cell opens a quote and never closes it. The parser read Otto's and
// Perpetua's lines into Nell's Notes cell: the preview said "1 row … Nothing is lost", the receipt "0 errored",
// and Otto's $35 never landed. Now the file's lines are counted before it is parsed (shared/csvLineCheck.js),
// the preview names lines 3 and 4 in one sentence and holds the commit until she chooses, and the import she
// chooses to make counts the two lines as errored. Planted: drop the lostLines question
// (server/imports/lostLines.js askLostLines returns early) → §S3 red (ready, and the commit writes 1 gift silently).
// And a file with no Amount column says so: "No amount column, so this reads as a list of people, not gifts."
async function s3() {
  console.log("\n§S3 an unclosed quote never loses a row silently");
  const ORG = "org_s3lines";
  const tok = await freshOrg(ORG, "Unclosed quote (test)");
  const { sheetFromText } = await import("../shared/sheetRead.js");
  const text = 'Name,Email,Amount,Date,Notes\nNell Quarrington,nell.q@s3lines.invalid,50,2026-11-02,"Met at the fair\nOtto Brackwater,otto.b@s3lines.invalid,35,2026-11-03,\nPerpetua Lindqvist,perpetua.l@s3lines.invalid,20,2026-11-04,\n';
  const body = { fileName: "unclosed-quote.csv", sheets: [sheetFromText("Sheet1", text)] };
  ok("§S3 the browser's sheet carries its line check: lines 3 and 4 ran into line 2's quoted cell",
    !!body.sheets[0].lineCheck && body.sheets[0].lineCheck.lost.map(x => x.line).join(",") === "3,4" && body.sheets[0].lineCheck.into === 2, body.sheets[0].lineCheck);
  const u = (await api("POST", "/sheet-import/understand", tok, body)).body || {};
  const q1 = (u.questions || []).find(x => x.id === "lostLines");
  ok("§S3 the preview names the lines in one sentence and is not ready (main: \"1 row … Nothing is lost\", ready)",
    u.ready === false && !!q1 && q1.optional === false && !!u.lostLines && u.lostLines.count === 2
    && /^Lines 3 and 4 of unclosed-quote\.csv aren't read as rows: a quote mark on line 2 is never closed, so they ran into a cell on line 2\. Under its headings the file has 3 lines; Steward reads 1 row\.$/.test(u.lostLines.sentence),
    { ready: u.ready, q1, lostLines: u.lostLines });
  const held = await api("POST", "/sheet-import/commit", tok, { ...body });
  const [n0] = await q("SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1", [ORG]);
  ok("§S3 the commit is held until she chooses: nothing written", held.status === 409 && held.body.error === "questions_open" && n0.n === 0, { status: held.status, body: held.body && held.body.error, gifts: n0.n });
  const chosen = { ...body, answers: { lostLines: "without" } };
  const u2 = (await api("POST", "/sheet-import/understand", tok, chosen)).body || {};
  ok("§S3 \"Import without them\" makes the preview ready, still naming the lines", u2.ready === true && !!u2.lostLines && u2.lostLines.count === 2, { ready: u2.ready, q: (u2.questions || []).filter(x => !x.optional) });
  const imp = await importJob(tok, chosen);
  const [row] = await q("SELECT rows_errored, summary_json FROM imports WHERE org_id=$1 AND id=$2", [ORG, imp.importId]);
  const sum = row ? (typeof row.summary_json === "string" ? JSON.parse(row.summary_json) : row.summary_json) : {};
  ok("§S3 the import counts the two lines as errored, never \"0 errored\"",
    imp.end && imp.end.status === "done" && row && Number(row.rows_errored) === 2 && sum.lostLines && sum.lostLines.count === 2, { end: imp.end && imp.end.status, row: row && row.rows_errored, lost: sum.lostLines });
  const foot = ((sum.sheetRows && sum.sheetRows.sheets) || []).map(x => x.sentence);
  ok("§S3 the receipt's footing counts them too: 3 rows = 1 written + 2 errored ✓ (walk: \"1 row … + 0 errored ✓\")",
    foot.length === 1 && /^3 rows in this file = .*1 gift .* \+ 2 errored ✓$/.test(foot[0]), foot);
  // The file without an Amount column
  const np = { fileName: "no-amount.csv", sheets: [sheetFromText("Sheet1", "Name,Email,Date\nRhoswen Tallis,rhoswen.t@s3lines.invalid,2026-11-02\nSilas Whitcombe,silas.w@s3lines.invalid,2026-11-03\n")] };
  const un = (await api("POST", "/sheet-import/understand", tok, np)).body || {};
  ok("§S3 a file with no Amount column says so: \"No amount column, so this reads as a list of people, not gifts.\"",
    un.fileKind === "people" && un.noAmount === "No amount column, so this reads as a list of people, not gifts." && !un.lostLines, { kind: un.fileKind, noAmount: un.noAmount });
  const gf = (await api("POST", "/sheet-import/understand", tok, { fileName: "gifts.csv", sheets: [sheetFromText("Sheet1", "Name,Amount,Date\nRhoswen Tallis,25,2026-11-02\n")] })).body || {};
  ok("§S3 …and a gift file never does", gf.fileKind === "gifts" && !gf.noAmount, { kind: gf.fileKind, noAmount: gf.noAmount });
}

// ── §N10A · NUMBERS-10 item 1 (W-1122-Finance-F7). One fund total, covered fees said ──────────────
// A fund with a covered-fee gift posted at the charge (the product's way), one posted before the fee
// (the old demo seed's way), a plain gift, hand-entered income and an expense. The card, its dialog,
// Transactions (every year, this fund) and Finance's fund balances give one balance and one "in" to the
// cent (tests/lib/numbers10FundChecks.js, inside the truth check); the repair script finds exactly the
// row posted before the fee, and after --apply the gifts on the books and transactions in agree.
async function n10Fund() {
  console.log("\n§N10A one fund total, covered card fees said");
  const ORG = "org_n10fund";
  const tok = await freshOrg(ORG, "Fund total (test)");
  const today = require("./clock").civilDay();
  const p = await api("POST", "/donors", tok, { name: "Odile Farrant", email: "odile@n10fund.invalid" });
  const pid = p.body && (p.body.id || (p.body.donor && p.body.donor.id));
  const give = async amount => { const g = await api("POST", `/donors/${pid}/gifts`, tok, { type: "cash", paymentMethod: "Card", amount, date: today });
    return g.body && (g.body.id || (g.body.gift && g.body.gift.id)); };
  const plain = await give(300), atCharge = await give(26.06), beforeFee = await give(51.81);
  const [{ fund_id: gen }] = await q(`SELECT fund_id FROM gifts WHERE id=$1`, [plain]);
  // A donor covered the fee on two: one row at the charge (as recordGift posts), one at the gift before the fee.
  await q(`UPDATE gifts SET cover_fee_amount = 1.06 WHERE id=$1`, [atCharge]);
  await q(`UPDATE gifts SET cover_fee_amount = 1.81 WHERE id=$1`, [beforeFee]);
  await q(`UPDATE fin_transactions SET amount = 50.00 WHERE gift_id=$1 AND type='income'`, [beforeFee]);
  await api("POST", "/finance/transactions", tok, { date: today, description: "Raffle cash box", amount: 40, type: "income", fundId: gen });
  await api("POST", "/finance/transactions", tok, { date: today, description: "Hall hire", amount: 120, type: "expense", fundId: gen });
  const card = (((await api("GET", "/finance/funds-detail", tok)).body || {}).funds || []).find(f => f.id === gen) || {};
  ok("§N10A fixture: the fund's balance is $300 + $26.06 + $50 + $40 - $120 = $296.06", card.balanceCents === 29606, card.balanceCents);
  ok("§N10A the card says covered fees are in ($1.06) and names the one left out ($1.81 on 1 gift)",
    /Card fees donors covered are in: \$1\.06 of the \$416\.06 in\./.test(card.balanceWords || "") && /\$1\.81 of card fees donors covered on 1 gift is not in it/.test(card.feeWords || ""), card.balanceWords);
  await surfaces(ORG, { token: tok, step: "N10A before the repair", only: ["numbers10fund"] });
  const env = { ...process.env, DATABASE_URL: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest" };
  const run = args => require("child_process").execFileSync(process.execPath, [require("path").join(__dirname, "..", "scripts", "ops", "numbers10-fee-rows.js"), ...args], { env, encoding: "utf8" });
  const dry = run(["--org", ORG]);
  ok("§N10A the repair's dry run lists exactly the row posted before the fee, and writes nothing",
    /: 1 in org_n10fund/.test(dry) && dry.includes(beforeFee) && (await q(`SELECT amount FROM fin_transactions WHERE gift_id=$1`, [beforeFee]))[0].amount == 50, dry);
  run(["--org", ORG, "--apply"]);
  const after = (((await api("GET", "/finance/funds-detail", tok)).body || {}).funds || []).find(f => f.id === gen) || {};
  ok("§N10A after --apply the gifts on the books and transactions in agree, and both fees are in",
    /Card fees donors covered are in: \$2\.87 of/.test(after.balanceWords || "") && !/is not in it/.test(after.feeWords || "") && !(after.gapLines || []).some(l => l.kind === "fee"), [after.balanceWords, after.gapWords]);
  await surfaces(ORG, { token: tok, step: "N10A after the repair", only: ["numbers10fund"] });
}

async function main() {
  // TRASH-1: REAL_SHAPED_ONLY=T runs §T alone (a quick local loop); CI runs everything.
  if (process.env.REAL_SHAPED_ONLY === "T") { await trashMoney(); await closeDb(); summary(); return; }
  if (process.env.REAL_SHAPED_ONLY === "L") { await ledgerOne(); await closeDb(); summary(); return; }
  if (process.env.REAL_SHAPED_ONLY === "H7") { await h7Undo(); await closeDb(); summary(); return; }
  // MONEY-2 item 1: REAL_SHAPED_ONLY=M2 runs §M2 alone (tests/lib/money2PostingChecks.js); CI runs everything.
  const m2 = () => require("./lib/money2PostingChecks").money2Postings({ ok, api, q, freshOrg, surfaces });
  if (process.env.REAL_SHAPED_ONLY === "M2") { await m2(); await closeDb(); summary(); return; }
  // IMPORT-11: REAL_SHAPED_ONLY=I11 runs §I11 alone (tests/lib/import11Checks.js); CI runs everything.
  const i11 = () => require("./lib/import11Checks").import11({ ok, api, q, freshOrg, importJob, surfaces, XLSX, drainQueue });
  if (process.env.REAL_SHAPED_ONLY === "I11") { await i11(); await closeDb(); summary(); return; }
  // NUMBERS-10 item 1: REAL_SHAPED_ONLY=N10A runs §N10A alone (one fund total, covered fees said).
  if (process.env.REAL_SHAPED_ONLY === "N10A") { await n10Fund(); await closeDb(); summary(); return; }
  // FIX-66 items 1 and 2: REAL_SHAPED_ONLY=F66 runs §F66 alone (tests/lib/fix66Section.js); CI runs everything.
  const f66 = () => require("./lib/fix66Section").fix66Money({ ok, api, q, freshOrg, surfaces, login });
  if (process.env.REAL_SHAPED_ONLY === "F66") { await f66(); await closeDb(); summary(); return; }
  // FIX-70 item 5: REAL_SHAPED_ONLY=F70 runs §F70 alone (tests/lib/unconfirmedNowhere.js); CI runs everything.
  const f70 = () => require("./lib/unconfirmedNowhere").unconfirmedNowhere({ ok, api, q, freshOrg, surfaces });
  if (process.env.REAL_SHAPED_ONLY === "F70") { await f70(); await closeDb(); summary(); return; }
  // NUMBERS-10 items 3 and 5: REAL_SHAPED_ONLY=N10C runs §N10C alone (tests/lib/numbers10SoftEventChecks.js); CI runs everything.
  const n10c = () => require("./lib/numbers10SoftEventChecks").n10SoftEvent({ ok, api, q, freshOrg, surfaces });
  if (process.env.REAL_SHAPED_ONLY === "N10C") { await n10c(); await closeDb(); summary(); return; }
  // NUMBERS-10 item 6: REAL_SHAPED_ONLY=N10D runs §N10D alone (tests/lib/numbers10DeleteChecks.js); CI runs everything.
  const n10d = () => require("./lib/numbers10DeleteChecks").n10Delete({ ok, api, q, freshOrg, surfaces, drainQueue });
  if (process.env.REAL_SHAPED_ONLY === "N10D") { await n10d(); await closeDb(); summary(); return; }
  // NUMBERS-11 items 2 and 4: REAL_SHAPED_ONLY=N11B runs §N11B alone (tests/lib/numbers11MoveChecks.js); CI runs everything.
  const n11b = () => require("./lib/numbers11MoveChecks").n11Moves({ ok, api, q, freshOrg, surfaces });
  if (process.env.REAL_SHAPED_ONLY === "N11B") { await n11b(); await closeDb(); summary(); return; }
  // NUMBERS-11 item 3: REAL_SHAPED_ONLY=N11C runs §N11C alone (tests/lib/numbers11FinanceChecks.js); CI runs everything.
  const n11c = () => require("./lib/numbers11FinanceChecks").n11Finance({ ok, api, q, freshOrg, surfaces });
  if (process.env.REAL_SHAPED_ONLY === "N11C") { await n11c(); await closeDb(); summary(); return; }
  // IMPORT-13: REAL_SHAPED_ONLY=I13 runs §I13 alone (tests/lib/import13Checks.js, the gauntlet in order); CI runs everything.
  const i13 = () => require("./lib/import13Checks").import13({ ok, api, q, freshOrg, importJob, surfaces, XLSX, snapshot, snapDiff, drainQueue });
  if (process.env.REAL_SHAPED_ONLY === "I13") { await i13(); await closeDb(); summary(); return; }
  // IMPORT-14: REAL_SHAPED_ONLY=I14 runs §I14 alone (tests/lib/import14Round2.js, round 2 of the stress test); I14_SCALE=1 adds the 100K import (nightly)
  const i14 = async () => {
    const F = require("./lib/import14/funds");   // item 6: funds asked, Bloomerang's fund columns, every system
    await F.fundChecksPure({ ok });
    await F.fundChecks({ ok, api, q, freshOrg, importJob, surfaces });
    const RD = require("./lib/import14/reader");   // item 3: the European file, read or refused; a mapping choice sticks or says why
    await RD.readerPure(ok);
    await RD.readerChecks({ ok, api, q, freshOrg, importJob, surfaces });
    await require("./lib/import14Round2").import14Round2({ ok, api, q, freshOrg, importJob, surfaces, drainQueue });
  };
  if (process.env.REAL_SHAPED_ONLY === "I14") { await i14(); await closeDb(); summary(); return; }
  // TYPES-1: REAL_SHAPED_ONLY=T1 runs §T1 alone (tests/lib/types1Checks.js, the fleet's typed file); CI runs everything.
  const t1 = () => require("./lib/types1Checks").types1({ ok, api, q, freshOrg, importJob, surfaces });
  if (process.env.REAL_SHAPED_ONLY === "T1") { await t1(); await closeDb(); summary(); return; }
  // FIX-112: REAL_SHAPED_ONLY=F112 runs §F112 alone (tests/lib/fix112Checks.js, reports from a giving company, a fund, Stripe and a bank); CI runs everything.
  const f112 = () => require("./lib/fix112Checks").fix112({ ok, api, q, freshOrg, importJob, surfaces, snapshot, snapDiff });
  if (process.env.REAL_SHAPED_ONLY === "F212") { await require("./lib/fix212Checks").fix212({ ok, api, q, freshOrg, importJob, surfaces, R: await import("../shared/sheetRead.js") }); await closeDb(); summary(); return; }   // FIX-212 alone
  if (process.env.REAL_SHAPED_ONLY === "F112") { await f112(); await closeDb(); summary(); return; }
  // SAFE-2 item 6: REAL_SHAPED_ONLY=S6 runs §S6 alone (tests/lib/safe2ReceiptChecks.js); CI runs everything.
  const s6 = () => require("./lib/safe2ReceiptChecks").safe2Receipt({ ok, api, q, freshOrg, importJob, surfaces, BASE });
  if (process.env.REAL_SHAPED_ONLY === "S6") { await s6(); await closeDb(); summary(); return; }
  // SAFE-4 item 4: REAL_SHAPED_ONLY=S4 runs §S4 alone (tests/lib/safe4DepositChecks.js); CI runs everything.
  const s4 = () => require("./lib/safe4DepositChecks").safe4Deposit({ ok, api, q, freshOrg, importJob, surfaces });
  if (process.env.REAL_SHAPED_ONLY === "S4") { await s4(); await closeDb(); summary(); return; }
  // SAFE-5 items 1 and 2: REAL_SHAPED_ONLY=S5 runs §S5 alone (tests/lib/safe5GiftChecks.js); CI runs everything.
  const s5 = () => require("./lib/safe5GiftChecks").safe5Gifts({ ok, api, q, freshOrg, surfaces });
  if (process.env.REAL_SHAPED_ONLY === "S5") { await s5(); await closeDb(); summary(); return; }
  // SAFE-6 items 2 to 4: REAL_SHAPED_ONLY=S6G runs §S6 (the gift doors) alone (tests/lib/safe6GiftDoors.js).
  const s6g = () => require("./lib/safe6GiftDoors").safe6GiftDoors({ ok, api, q, freshOrg, surfaces });
  if (process.env.REAL_SHAPED_ONLY === "S6G") { await s6g(); await closeDb(); summary(); return; }
  // MONEY-5 items 3 and 4: REAL_SHAPED_ONLY=M5 runs the two profiles alone (tests/lib/money5ProfileChecks.js).
  const m5 = () => require("./lib/money5ProfileChecks").money5Profiles({ ok, api, q, freshOrg });
  if (process.env.REAL_SHAPED_ONLY === "M5") { await m5(); await closeDb(); summary(); return; }
  const ORG = "org_hs1real";
  const tok = await freshOrg(ORG, "Real-shaped (test)");
  const gSheets = await sheetsOf("jp-gift-history-287.xlsx");
  const cSheets = await sheetsOf("jp-contacts-656.xlsx");
  const gRows = gSheets[0].grid.slice(1);
  ok("the gift fixture has the key's rows and names", gRows.length === GK.rows && new Set(gRows.map(r => r[1])).size === GK.distinct_donor_names, [gRows.length]);
  // the answer key per year, and the positives per year, from the file's own rows
  const posYear = {}, netYear = {};
  for (const r of gRows) {
    const y = String(r[0]).slice(0, 4), c = centsOf(r[2]);
    netYear[y] = (netYear[y] || 0) + c;
    if (c > 0) posYear[y] = (posYear[y] || 0) + c;
  }
  ok("the key's years are the file's net per year", Object.entries(GK.years).every(([y, v]) => centsOf(v) === netYear[y]), JSON.stringify(netYear));
  const S0 = await snapshot(ORG);
  await surfaces(ORG, { step: "empty org" });

  // §1 the gift file
  const gBody = { fileName: "jp-gift-history-287.xlsx", sheets: gSheets };
  const gu = await api("POST", "/sheet-import/understand", tok, gBody);
  const GU = gu.body || {}, gc = GU.counts || {};
  ok("§1 the preview is ready", gu.status === 200 && GU.ready === true, gu.status + " " + JSON.stringify((GU.questions || []).filter(x => !x.optional)).slice(0, 300));
  // IMPORT-13: a negative row that matches the same person's earlier gift is its refund (the file key, from the
  // cells: tests/keys/build-keys.js); Jonathan's key's nine set-aside rows are that refund and eight still set aside
  const GREF = FILE_KEYS.load("gift-history-287").refunds;
  ok(`§1 the preview: ${GK.gifts} gifts, $${GK.gift_dollars}, ${GK.set_aside - GREF.count} set aside and ${GREF.count} refund, ${GK.undated_gifts} undated`,
     gc.gifts === GK.gifts && gc.giftCents === centsOf(GK.gift_dollars) && gc.aside === GK.set_aside - GREF.count && (GU.refunds || []).length === GREF.count && gc.undatedGifts === GK.undated_gifts, JSON.stringify(gc));
  const gImp = await importJob(tok, gBody);
  const G_RUN = gImp.importId;
  ok("§1 the gift import ends done", gImp.end && gImp.end.status === "done", JSON.stringify(gImp.end || gImp.start.body).slice(0, 400));
  const landed = await one("SELECT COUNT(*)::int AS n, COALESCE(SUM(amount),0)::numeric AS s, COUNT(*) FILTER (WHERE date IS NULL)::int AS undated FROM gifts WHERE org_id=$1 AND import_id=$2", [ORG, G_RUN]);
  ok(`§1 ${GK.gifts} gifts and ${GREF.count} refund landed, $${GK.gift_dollars} less the refund to the cent, ${GK.undated_gifts} undated`,
     landed.n === GK.gifts + GREF.count && centsOf(landed.s) === centsOf(GK.gift_dollars) + GREF.cents && landed.undated === GK.undated_gifts, JSON.stringify(landed));
  const rc = (await api("GET", `/imports/${G_RUN}`, tok)).body.import || {};
  const aside = (rc.setAside || rc.asideRows || (rc.summary && rc.summary.aside) || GU.aside || []);
  ok(`§1 ${GK.set_aside - GREF.count} rows set aside, each with its reason`, rc.rowsSetAside === GK.set_aside - GREF.count && (GU.aside || []).length === GK.set_aside - GREF.count
     && (GU.aside || []).every(a => a.reason && a.line), JSON.stringify([rc.rowsSetAside, (GU.aside || []).map(a => [a.line, a.cents, a.reason])]));
  const asideCents = (GU.aside || []).reduce((n, a) => n + (a.cents || 0), 0);
  ok("§1 the set-aside rows are the five negatives with no gift to match or money paid out, and the three zeros (-$4,940.00)", asideCents === -494600 - GREF.cents
     && (GU.aside || []).filter(a => a.cents < 0).length === 6 - GREF.count && (GU.aside || []).filter(a => a.cents === 0).length === 3, asideCents);
  const horse = (GU.aside || []).find(a => a.cents === -480000) || {};
  ok("§1 the -$4,800 \"Purchase of Oakwell Horse\" is set aside as money paid out, not a refund", /paid out|expense|purchase/i.test(horse.reason || ""), horse.reason);
  ok("§1 the receipt reconciles and offers Undo", rc.reconciled === true && rc.canUndo === true, JSON.stringify([rc.reconciled, rc.canUndo, rc.findings]));
  // DATA-1 item 3: the receipt downloads as one page, and its figures are the screen's (GET /imports/:id)
  // and the check page's (GET /imports/:id/verify): every figure, each set-aside reason, and agree or the differences.
  // RED ON MAIN (a64fb99): /imports/:id/receipt/pdf is a 404.
  {
    const pr = await fetch(`${BASE}/imports/${G_RUN}/receipt/pdf`, { headers: { Authorization: `Bearer ${tok}` } });
    const buf = Buffer.from(await pr.arrayBuffer());
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const pdoc = pr.status === 200 ? await pdfjs.getDocument({ data: new Uint8Array(buf), verbosity: 0 }).promise : null;
    let text = "";
    if (pdoc) for (let i = 1; i <= pdoc.numPages; i++) text += (await (await pdoc.getPage(i)).getTextContent()).items.map(t => t.str).join(" ") + " ";
    text = text.replace(/\s+/g, " ");
    const vf = (await api("GET", `/imports/${G_RUN}/verify`, tok)).body || {};
    const m$ = d => "$" + Number(d || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const n = v => Number(v || 0).toLocaleString("en-US");
    const fig = (label, v) => (` ${text} `).includes(` ${label} ${v} `);
    const want = [["Rows in the file", n(rc.rowsIn)], ["People added", n(rc.donorsCreated)], ["People already here", n(rc.peopleMatched ?? rc.donorsMerged)],
      ["Gifts", n(rc.giftLine ? rc.giftLine.rows : rc.giftsCreated)], ["Given", m$(rc.dollarsGiven ?? rc.dollarsCreated)], ["Set aside", n(rc.rowsSetAside)]];
    const missing = want.filter(([l, v]) => !fig(l, v));
    ok("§1 DATA-1: the receipt downloads as a one-page PDF", pr.status === 200 && /attachment/.test(pr.headers.get("content-disposition") || "") && pdoc && pdoc.numPages === 1,
      [pr.status, pdoc && pdoc.numPages]);
    ok("§1 DATA-1: the PDF's figures are the receipt screen's (rows in, people added and matched, gifts, given, set aside)",
      !missing.length && text.includes(rc.name) && text.includes("Allie Test"), { missing, want });
    const gaps = ((vf.money || {}).gaps || []).map(g => g.sentence);
    const differ = [...(vf.lines || []), ...(vf.byYear || [])].filter(l => !l.matches);
    ok("§1 DATA-1: each set-aside reason is the check page's own, and the check page's answer is on it", gaps.length > 0 && gaps.every(g => text.includes(g))
      && (differ.length ? text.includes(`finds ${differ.length === 1 ? "1 difference" : differ.length + " differences"}`) && differ.every(l => text.includes(`${l.label}: your file`)) : text.includes("The check page agrees")),
      { gaps: gaps.filter(g => !text.includes(g)), differ: differ.map(l => l.label) });
  }
  // FIX-65 item 3: the check page's money is ONE table, Your file · In Steward · ✓, and the refund the file matched to its gift sits
  // on that gift's row. The two set-aside kinds are rows of their own, with Steward holding nothing for them. (Each figure opening
  // its rows, and the columns footing, is the truth check's leg: tests/lib/checkPageAgrees.js.)
  {
    const vt = ((await api("GET", `/imports/${G_RUN}/verify`, tok)).body || {}).table || { rows: [], total: {} };
    const row = k => vt.rows.find(r => r.key === k) || {};
    ok("§1 FIX-65: the check page is one money table: gifts with their refund, refunds with no gift, rows that aren't gifts",
      JSON.stringify(vt.rows.map(r => r.key)) === JSON.stringify(["gifts", "refund", "notgift"]) && row("gifts").file === row("gifts").held && row("gifts").refunds === GREF.count
      && row("notgift").file === -480000 && row("notgift").held === 0 && row("refund").held === 0
      && row("gifts").file + row("refund").file + row("notgift").file === vt.total.file && vt.total.held === row("gifts").held,
      vt.rows.map(r => [r.key, r.file, r.held, r.refunds]));
  }
  const byYear = await q("SELECT LEFT(date::text,4) AS y, SUM(amount)::numeric AS s FROM gifts WHERE org_id=$1 AND import_id=$2 GROUP BY 1", [ORG, G_RUN]);
  const landedYear = Object.fromEntries(byYear.map(r => [String(r.y), centsOf(r.s)]));
  const asideYear = {};
  for (const a of GU.aside || []) { const y = String(gSheets[0].grid[a.line - 1][0]).slice(0, 4); asideYear[y] = (asideYear[y] || 0) + a.cents; }
  ok("§1 per year, landed + set aside = the key's years, to the cent", Object.entries(GK.years).every(([y, v]) => (landedYear[y] || 0) + (asideYear[y] || 0) === centsOf(v)),
     JSON.stringify({ landedYear, asideYear, key: GK.years }));
  ok("§1 per year, landed = the file's positive rows less the one refund (2024 258,033.90 · 2025 239,318.07 · 2026 73,771.96)",
     Object.keys(posYear).every(y => landedYear[y] === posYear[y] + (y === "2024" ? GREF.cents : 0)) && landedYear["2024"] === 25803390 && landedYear["2025"] === 23931807 && landedYear["2026"] === 7377196,
     JSON.stringify({ landedYear, posYear }));
  await surfaces(ORG, { step: "after gifts", importId: G_RUN, fileKey: FILE_KEYS.load("gift-history-287") });

  // §2 a per-gift column lands on the gift
  const catCol = (GU.columns || []).find(c => c.header === "Category") || {};
  ok("§2 Category is read as each gift's category, not kept on the person", catCol.disposition === "mapped" && catCol.role === "category", JSON.stringify(catCol));
  ok("§2 no custom field called Category or Memo", !(await one("SELECT 1 AS x FROM custom_field_defs WHERE org_id=$1 AND LOWER(label) IN ('category','memo')", [ORG])), "");
  const catMismatch = gRows.map((r, i) => [i + 2, r]).filter(([, r]) => centsOf(r[2]) > 0);
  const gifts = await q("SELECT g.campaign, g.notes, g.amount, g.date::text AS date, d.name FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND g.import_id=$2", [ORG, G_RUN]);
  // Jonathan, 27 Oct: only an event or appeal label becomes a campaign; an
  // accounting label ("Business Contributions") stays on the gift as its category.
  const EVENT_LABELS = new Set(["Bourbon & Breeders Gala", "Gallop & Glow 5K"]);
  const wantCat = {}; for (const [, r] of catMismatch) { const k = EVENT_LABELS.has(String(r[4] || "").trim()) ? String(r[4]).trim() : ""; wantCat[k] = (wantCat[k] || 0) + 1; }
  const gotCat = {}; for (const g of gifts.filter(x => Number(x.amount) > 0)) gotCat[g.campaign || ""] = (gotCat[g.campaign || ""] || 0) + 1;   // IMPORT-13: a refund row is its gift's, not another gift
  ok("§2 only the event and appeal labels become the gift's campaign", JSON.stringify(Object.entries(wantCat).sort()) === JSON.stringify(Object.entries(gotCat).sort()), JSON.stringify({ wantCat, gotCat }));
  const acct = catMismatch.filter(([, r]) => r[4] && !EVENT_LABELS.has(String(r[4]).trim()));
  const acctNotes = {}; for (const [, r] of acct) acctNotes[String(r[4]).trim()] = (acctNotes[String(r[4]).trim()] || 0) + 1;
  const gotNotes = {}; for (const g of gifts) { const m = /(?:^|\. |\n|; )Category: ([^\n;.]+)/.exec(g.notes || ""); if (m) gotNotes[m[1].trim()] = (gotNotes[m[1].trim()] || 0) + 1; }
  ok("§2 every accounting label stays on its own gift as its category", JSON.stringify(Object.entries(acctNotes).sort()) === JSON.stringify(Object.entries(gotNotes).sort()), JSON.stringify({ acctNotes, gotNotes }));
  ok("§2 no campaign is named after an accounting label", !gifts.some(g => g.campaign && !EVENT_LABELS.has(g.campaign)), JSON.stringify([...new Set(gifts.map(g => g.campaign))]));
  const memoOk = catMismatch.every(([, r]) => !r[3] || gifts.some(g => (g.notes || "").includes(String(r[3]).trim())));
  ok("§2 every gift's Memo is on the gift's note", memoOk, "");
  const both = await q(`SELECT d.name FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND g.import_id=$2
                         GROUP BY d.name HAVING COUNT(DISTINCT g.campaign) FILTER (WHERE g.campaign ~* 'gala|5k') >= 2`, [ORG, G_RUN]);
  const multiCatPeople = await q(`SELECT d.name FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND g.import_id=$2 GROUP BY d.name HAVING COUNT(DISTINCT COALESCE(g.campaign,'')) > 1`, [ORG, G_RUN]);
  ok("§2 a donor whose gifts carry different categories keeps every one of them, on the gifts", multiCatPeople.length > 0, JSON.stringify(both));
  const personCat = await one(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1 AND custom_fields::text ~* 'Business Contributions|Gala'`, [ORG]).catch(() => ({ n: -1 }));
  ok("§2 no person carries a gift's category", personCat.n === 0, personCat.n);

  // §3 a comma in a business name is not "Last, First"
  const nameOf = async (startsWith) => (await q("SELECT name, kind FROM donors WHERE org_id=$1 AND deleted_at IS NULL AND name LIKE $2", [ORG, startsWith + "%"]));
  for (const [raw, kind] of [["Ringford Dunmore Blacklow, U.S.A", "organisation"], ["Darlie Roswick Foundation, Inc", "organisation"], ["The Thornford Group, LLC", "organisation"],
                             ["Perel V. Warville, Jr", "person"], ["Cranwick Allow Glenstead, OAKWOOD", null], ["Kinmere Services, OAKWOOD", "organisation"]]) {
    const rows = await nameOf(raw.split(",")[0]);
    const hit = rows.find(r => r.name === raw || r.name === raw + ".");
    ok(`§3 "${raw}" keeps its order and casing${kind ? `, as ${kind === "person" ? "a person" : "an organisation"}` : ""}`,
       !!hit && rows.length === 1 && (!kind || (hit.kind || "person") === kind), JSON.stringify(rows));
  }
  ok("§3 nobody is named \"U.s.a …\", \"Jr …\" or \"Oakwood …\"", (await q("SELECT name FROM donors WHERE org_id=$1 AND (name ~ '^(U\\.s\\.a|Jr|Oakwood) ')", [ORG])).length === 0, "");

  // §4 businesses and foundations are organisations
  const orgWords = gRows.map(r => r[1]).filter(n => /\b(Inc|LLC|Foundation|Church|Company|Store|Farm|Group|Bank|Services|Realty|Construction|Excavating|Club|Inn|Community|Unlimited)\b/.test(n));
  const kinds = await q("SELECT name, kind FROM donors WHERE org_id=$1 AND deleted_at IS NULL AND name = ANY($2)", [ORG, [...new Set(orgWords)]]);
  ok(`§4 every donor named with an organisation word is an organisation (${new Set(orgWords).size} names)`, kinds.length >= new Set(orgWords).size - 1 && kinds.every(k => k.kind === "organisation"),
     JSON.stringify(kinds.filter(k => k.kind !== "organisation")));
  ok("§4 \"Ulis & Verin Cranville Family Foundation\" is one organisation, not a couple", (await q("SELECT kind FROM donors WHERE org_id=$1 AND name='Ulis & Verin Cranville Family Foundation'", [ORG])).every(r => r.kind === "organisation"), "");
  ok("§4 \"Nelton Wardale\" (a person) stays a person", !(await q("SELECT kind FROM donors WHERE org_id=$1 AND name='Whitgate Holdale'", [ORG])).some(r => r.kind === "organisation"), "");
  const S1 = await snapshot(ORG);
  const C1 = await counts(ORG);

  // §D the dinner file
  const dSheets = await sheetsOf("jp-dinner-gifts-106.xlsx");
  // IMPORT-5: the file names a dinner and no date, so its date is asked, as are
  // the gifts (No: they stay No date) and the pledges (from the event's date)
  const dBody = { fileName: "jp-dinner-gifts-106.xlsx", sheets: dSheets,
                  answers: { eventName: "Finding Joy Dinner", eventDate: "2026-10-22", useEventDate: false, pledgeDue: "event" } };
  const dRows = dSheets[0].grid.slice(1).filter(r => r.some(x => x != null && String(x).trim() !== ""));
  const dPeople = dRows.filter(r => r[0] || r[1]);
  const notYet = dPeople.filter(r => /^no$/i.test(String(r[5]).trim()));
  DK.pledged_total_dollars = notYet.reduce((n, r) => n + (/x\s*3\s*years/i.test(String(r[4])) ? 3 : 1) * centsOf(r[2]), 0) / 100;
  ok("§D the key's counts are the file's cells: received + not yet received = rows; 7 \"x 3 years\" pledges; 1 recurring",
     dPeople.length === DK.personRows && dPeople.filter(r => /^yes$/i.test(String(r[5]).trim())).length === DK.gifts && notYet.length === DK.pledges
     && notYet.filter(r => /x\s*3\s*years/i.test(String(r[4]))).length === DK.multi_year_pledges && dPeople.filter(r => /reccuring/i.test(String(r[4]))).length === DK.recurring, "");
  ok(`§D the dinner fixture: ${DK.personRows} person rows and ${DK.totalsRows} totals row`, dRows.length === DK.personRows + DK.totalsRows && !dRows[dRows.length - 1][0] && !dRows[dRows.length - 1][1], dRows.length);
  const du = await api("POST", "/sheet-import/understand", tok, dBody);
  const DU = du.body || {}, dc = DU.counts || {};
  ok("§D the dinner preview is ready once its date, its gifts and its pledges are answered", du.status === 200 && DU.ready === true, du.status + " " + JSON.stringify((DU.questions || []).filter(x => !x.optional)).slice(0, 300));
  ok(`§D the preview: ${DK.gifts} gifts $${DK.gift_dollars}, ${DK.pledges} pledges $${DK.pledged_total_dollars} ($${DK.pledge_first_year_dollars} this year)`,
     dc.gifts === DK.gifts && dc.giftCents === centsOf(DK.gift_dollars) && dc.pledges === DK.pledges && dc.pledgeCents === centsOf(DK.pledged_total_dollars)
     && dc.pledgeThisYearCents === centsOf(DK.pledge_first_year_dollars), JSON.stringify(dc));
  const tot = (DU.totals || []).find(t => t.column === "Amount") || {}, tot3 = (DU.totals || []).find(t => t.column === "3 Yr Total") || {};
  ok("§D the key's dollars are the file's cells, to the cent", dPeople.filter(r => /^yes$/i.test(String(r[5]).trim())).reduce((n, r) => n + centsOf(r[2]), 0) === centsOf(DK.gift_dollars)
     && notYet.reduce((n, r) => n + centsOf(r[2]), 0) === centsOf(DK.pledge_first_year_dollars), "");
  ok(`§D the totals row is recognised because it foots: $${DK.totals_row_amount} = gifts + first-year pledges`, tot.matches === true && tot.statedCents === DK.totals_row_amount * 100
     && DK.totals_row_amount * 100 === centsOf(DK.gift_dollars) + centsOf(DK.pledge_first_year_dollars) && tot3.statedCents === DK.totals_row_3yr * 100, JSON.stringify(DU.totals));
  const c3 = (DU.columns || []).find(c => c.header === "3 Yr Total") || {};
  ok("§D the 3 Yr Total column is a per-row total, never counted as money", c3.role === "pledgeTotal" && dc.rowCents === DK.totals_row_amount * 100, JSON.stringify([c3.role, dc.rowCents]));
  ok(`§D ${DK.personRows} rows are ${DK.personRows - 1} records ("Morley " twice is one person), couples two people each`,
     dc.records === DK.personRows - 1 && dc.households === dRows.filter(r => /&/.test(r[1] || "")).length, JSON.stringify([dc.records, dc.households, dc.persons]));
  console.log(`  [real-shaped] dinner preview: ${DU.matchedPeople} matched to people already here (from the gift file), ${DU.newPeople} new, ${dc.households} couples as households`);
  const S1d = S1;
  const dImp = await importJob(tok, dBody);
  const D_RUN = dImp.importId;
  ok("§D the dinner import ends done", dImp.end && dImp.end.status === "done", JSON.stringify(dImp.end || dImp.start.body).slice(0, 400));
  const dg = await one("SELECT COUNT(*)::int AS n, COALESCE(SUM(amount),0)::numeric AS s FROM gifts WHERE org_id=$1 AND import_id=$2", [ORG, D_RUN]);
  const dp = await one("SELECT COUNT(*)::int AS n, COALESCE(SUM(amount),0)::numeric AS s FROM pledges WHERE org_id=$1 AND import_id=$2", [ORG, D_RUN]);
  ok(`§D ${DK.gifts} gifts ($${DK.gift_dollars}) and ${DK.pledges} pledges ($${DK.pledged_total_dollars}) landed, to the cent`,
     dg.n === DK.gifts && centsOf(dg.s) === centsOf(DK.gift_dollars) && dp.n === DK.pledges && centsOf(dp.s) === centsOf(DK.pledged_total_dollars), JSON.stringify({ dg, dp }));
  const multi = await q(`SELECT p.amount, COUNT(i.id)::int AS k, MIN(i.amount)::numeric AS lo, MAX(i.amount)::numeric AS hi FROM pledges p JOIN pledge_installments i ON i.pledge_id=p.id
                          WHERE p.org_id=$1 AND p.import_id=$2 GROUP BY p.id, p.amount HAVING COUNT(i.id) > 1`, [ORG, D_RUN]);
  ok(`§D the ${DK.multi_year_pledges} "x 3 years" pledges are 3 × Amount in three yearly installments of Amount`, multi.length === DK.multi_year_pledges
     && multi.every(m => m.k === 3 && centsOf(m.lo) === centsOf(m.hi) && centsOf(m.amount) === 3 * centsOf(m.lo)), JSON.stringify(multi));
  ok("§D the totals row is no person and no gift", !(await one("SELECT 1 AS x FROM gifts WHERE org_id=$1 AND import_id=$2 AND amount IN (124290, 152890)", [ORG, D_RUN]))
     && !(await one("SELECT 1 AS x FROM donors WHERE org_id=$1 AND created_import_id=$2 AND (name ~* '^total' OR name IS NULL OR TRIM(name) = '')", [ORG, D_RUN])), "");
  const gold = await q(`SELECT g.amount, g.notes FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND g.import_id=$2 AND d.name ~ 'Goldley'`, [ORG, D_RUN]);
  const goldPl = await q(`SELECT p.id FROM pledges p JOIN donors d ON d.id=p.donor_id WHERE p.org_id=$1 AND p.import_id=$2 AND d.name ~ 'Goldley'`, [ORG, D_RUN]);
  const subs = (await one("SELECT COUNT(*)::int AS n FROM recurring_subscriptions WHERE org_id=$1", [ORG]).catch(() => ({ n: 0 }))).n;
  ok("§D \"Reccuring\" is one $100 gift with its wording kept: no plan, no $3,600 pledge", gold.length === 1 && centsOf(gold[0].amount) === 10000 && /Reccuring/.test(gold[0].notes || "")
     && goldPl.length === 0 && subs === 0, JSON.stringify({ gold, goldPl, subs }));
  const miss = await q(`SELECT amount, notes, payment_method, date FROM gifts WHERE org_id=$1 AND import_id=$2 AND notes ~ '\\(Miss\\)'`, [ORG, D_RUN]);
  ok("§D the 2 \"Online (Miss)\" rows are received gifts (Completed Yes, per the key), method Other (IMPORT-3) with the \"(Miss)\" wording kept", miss.length === 2 && miss.every(m => m.payment_method === "Other"), JSON.stringify(miss));
  ok("§D the file has no dates: every dinner gift is undated (gifts.date NULL)", (await one("SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1 AND import_id=$2 AND date IS NOT NULL", [ORG, D_RUN])).n === 0, "");
  const methodRows = dPeople.filter(r => DK.giftTypeMethods.includes(String(r[3] || "").trim()));
  const pnotes = (await q("SELECT p.notes FROM pledges p WHERE p.org_id=$1 AND p.import_id=$2", [ORG, D_RUN])).map(r => r.notes || "");
  const gpm = (await q("SELECT payment_method, notes FROM gifts WHERE org_id=$1 AND import_id=$2", [ORG, D_RUN]));
  const kept = methodRows.every(r => { const w = String(r[3]).trim(); return pnotes.some(n => n.includes(`Method in your file: ${w}`)) || gpm.some(g => g.payment_method === w || (g.notes || "").includes(w)); });
  ok(`§D the gift-type methods (${DK.giftTypeMethods.join(", ")}) are how each gift or pledge is paid, kept on it`, methodRows.length >= DK.giftTypeMethods.length && kept, JSON.stringify(methodRows.map(r => r[3])));
  ok("§D no method or completed column became a field on the person", !(await one("SELECT 1 AS x FROM custom_field_defs WHERE org_id=$1 AND LOWER(label) IN ('method','completed','frequency','3 yr total')", [ORG])), "");
  ok("§D \"Morley Brookwood\" is one person", (await q("SELECT id FROM donors WHERE org_id=$1 AND deleted_at IS NULL AND name ~ '^Morley\\s+Brookwood'", [ORG])).length === 1, "");
  const drc = (await api("GET", `/imports/${D_RUN}`, tok)).body.import || {};
  ok("§D the receipt reconciles (every row of the file, the totals row set aside) and offers Undo", drc.reconciled === true && drc.canUndo === true && drc.rowsIn === DK.personRows + DK.totalsRows, JSON.stringify([drc.reconciled, drc.rowsIn, drc.findings]));
  await surfaces(ORG, { step: "after dinner", importId: D_RUN });
  // §D FIX-60 · A FRESH PLEDGE IS ACTIVITY. A $15,000 pledger with no gift in
  // a year read Lapsed: the rule read gifts only. Nobody who pledged at the
  // dinner reads Lapsed or Lapsing: not the tags under their name, the list's
  // filters, the ladder, nor Home's lapsing card. Red on main: the dinner's
  // pledgers who last gave in 2024 or 2025 were tagged Lapsed.
  {
    const pledgers = (await q("SELECT DISTINCT donor_id FROM pledges WHERE org_id=$1 AND import_id=$2", [ORG, D_RUN])).map(r => r.donor_id);
    const quietTags = [];
    for (const id of pledgers) {
      const st = (await api("GET", `/donors/${id}/status`, tok)).body || {};
      for (const t of st.tags || []) if (t.key === "lapsed" || t.key === "lapsing") quietTags.push(`${id}:${t.key}`);
    }
    const listed = async qs => ((await api("GET", `/donors?${qs}&limit=500`, tok)).body.donors || []).map(d => d.id);
    const inLists = [...await listed("lifecycle=lapsed"), ...await listed("lapsing=1")].filter(id => pledgers.includes(id));
    const ins = (await api("GET", "/insights", tok)).body || {};
    const lapsingCard = (ins.cards || []).filter(c => c.kind === "lapsing").flatMap(c => (c.items || []).flatMap(i => i.ids || [i.donorId || i.lead])).filter(id => pledgers.includes(id));
    const hist = (await q("SELECT COUNT(DISTINCT p.donor_id)::int AS n FROM pledges p WHERE p.org_id=$1 AND p.import_id=$2 AND EXISTS (SELECT 1 FROM gifts g WHERE g.donor_id=p.donor_id AND g.amount > 0 AND g.date < $3)",
      [ORG, D_RUN, require("../shared/numbers/lapseRule").bounds(require("../shared/numbers/orgTime").orgToday({})).lapsedOnOrBefore]))[0].n;
    console.log(`  [real-shaped] ${pledgers.length} dinner pledgers, ${hist} with a gift more than a year ago`);
    ok(`§D FIX-60 no dinner pledger (${pledgers.length}) reads Lapsed or Lapsing: tags, list filters, Home's lapsing card`,
       pledgers.length > 0 && hist > 0 && quietTags.length === 0 && inLists.length === 0 && lapsingCard.length === 0,
       JSON.stringify({ quietTags: quietTags.slice(0, 8), inLists: inLists.slice(0, 8), lapsingCard }));
  }
  const S2 = await snapshot(ORG);
  const C2 = await counts(ORG);

  // §5 the contacts file
  const cBody = { fileName: "jp-contacts-656.xlsx", sheets: cSheets };
  const cu = await api("POST", "/sheet-import/understand", tok, cBody);
  const CU = cu.body || {}, cc = CU.counts || {};
  ok("§5 the contacts preview is ready, with no gifts", cu.status === 200 && CU.ready === true && cc.gifts === CK.gifts, cu.status + " " + JSON.stringify((CU.questions || []).filter(x => !x.optional)).slice(0, 300));
  ok("§5 the preview says how many of them are already here (matched to the gift file's people)", CU.matchedPeople > 0 && new RegExp(`${CU.matchedPeople} already in Steward`).test((CU.button || {}).text || ""),
     JSON.stringify([CU.matchedPeople, CU.newPeople, CU.button]));
  console.log(`  [real-shaped] contacts preview: ${CU.matchedPeople} matched, ${CU.newPeople} new, ${cc.records} records from ${CK.rows} rows`);
  // §5 IMPORT-5 item 7, from the file's own cells (never the reader): the
  // one-column addresses, the rows merged into a near-duplicate, the notes that
  // say a phone is wrong or the mail came back, and one count of people.
  const cRows = cSheets[0].grid.slice(1).filter(r => r.some(v => String(v ?? "").trim()));
  const cell = (r, i) => String(r[i] ?? "").trim();
  // a street, maybe a suite, then a city and a state spelled right (the file's typos, "Kentucly", stay whole)
  const CLEAN_ADDR = /^\d+ [A-Za-z ]+(, Suite \d+)?, [A-Za-z ]+ (Kentucky|Illinois|South Carolina|New Mexico|Michigan|Ohio)( +\d{5})?$/;
  const addrCells = cRows.filter(r => cell(r, 4));
  const wantSplit = addrCells.filter(r => CLEAN_ADDR.test(cell(r, 4))).length, wantCheck = addrCells.length - wantSplit;
  const wantPhoneBad = cRows.filter(r => cell(r, 2) && /incorrect number|wrong number/i.test(cell(r, 5))).length;
  const wantAddrBad = cRows.filter(r => cell(r, 4) && /got returned|returned mail/i.test(cell(r, 5))).length;
  // rows that name one person: the same email and the same name, or the same name (no email that disagrees). Two couples in the file
  // share an email (rows 298 and 299, 588 and 589), and each of the four is their own person (FIX-152)
  const comp = cRows.map((_, i) => i), root = i => (comp[i] === i ? i : (comp[i] = root(comp[i])));
  const firstBy = new Map();
  cRows.forEach((r, i) => {
    const em = cell(r, 3).toLowerCase(), nm = `${cell(r, 1).replace(/^(dr|mr|mrs|ms|rev)\.?\s+/i, "")} ${cell(r, 0)}`.trim().toLowerCase();   // "Dr. Sellie" is Sellie
    for (const k of [em && `e:${em} ${nm}`, "n:" + nm].filter(Boolean)) {
      if (!firstBy.has(k)) { firstBy.set(k, i); continue; }
      const j = firstBy.get(k), ej = cell(cRows[j], 3).toLowerCase();
      if (k.startsWith("n:") && em && ej && em !== ej) continue;
      comp[root(i)] = root(j);
    }
  });
  const wantMerged = cRows.length - new Set(cRows.map((_, i) => root(i))).size;
  ok(`§5 7a: ${wantSplit} one-column addresses split, ${wantCheck} kept whole and marked "Check this address"`,
     cc.addressesSplit === wantSplit && cc.addressesToCheck === wantCheck && wantSplit + wantCheck === addrCells.length, JSON.stringify([cc.addressesSplit, cc.addressesToCheck, wantSplit, wantCheck]));
  const wilin = (CU.people || []).find(p => p.name === "Wilin Stangate") || {};
  const ex = CU.addressExample || {};
  ok("§5 7a: \"1815 Juniper Way, Lexington Kentucky 40502\" is 1815 Juniper Way · Lexington · KY · 40502, and the preview shows it",
     wilin.address === "1815 Juniper Way" && wilin.city === "Lexington" && wilin.state === "KY" && wilin.zip === "40502" && !wilin.address2
     && ex.from === "1815 Juniper Way, Lexington Kentucky 40502" && ex.city === "Lexington" && ex.state === "KY", JSON.stringify([wilin, ex]));
  const ra = CU.rowAccount || {};
  const sharing = (CU.sharedEmails || { rows: [] }).rows.map(r => r.sentence).sort();
  ok("FIX-152: the two couples who share an email are named, and stay two people each",
     JSON.stringify(sharing) === JSON.stringify(["Ulwen Linville and Ivoen Linville share an email. They stay two people.", "Wilett Elland and Selana Elland share an email. They stay two people."]), sharing);
  ok(`§5 7c: "${CK.rows} rows · ${CK.people} people · ${CK.merged_rows} merged with a near-duplicate", and the rows open`,
     ra.rows === CK.rows && ra.people === CK.people && ra.merged === CK.merged_rows && wantMerged === CK.merged_rows && ra.balanced === true
     && ra.sentence === `${CK.rows} rows · ${CK.people} people · ${CK.merged_rows} merged with a near-duplicate` && (CU.merged || []).length === CK.merged_rows
     && (CU.merged || []).every(m => m.line && m.into), JSON.stringify([ra, (CU.merged || []).map(m => [m.line, m.into])]));
  ok(`§5 7d: ${wantPhoneBad} phones marked wrong and ${wantAddrBad} addresses marked returned, from the notes`,
     cc.phonesMarkedWrong === wantPhoneBad && wantPhoneBad === CK.phones_marked_wrong && cc.addressesMarkedReturned === wantAddrBad && wantAddrBad === CK.addresses_marked_returned,
     JSON.stringify([cc.phonesMarkedWrong, wantPhoneBad, cc.addressesMarkedReturned, wantAddrBad]));
  const btnN = +(String(((CU.button || {}).importText) || "").match(/Import ([\d,]+) people/) || [])[1]?.replace(/,/g, "");
  const pl = CU.peopleLine || {};
  ok("§5 7b: the button and the People line say the same number of people, and new + already here + waiting = that number",
     btnN === pl.persons && pl.persons === cc.persons && pl.balanced === true && pl.matched === CU.matchedPeople && pl.new === CU.newPeople
     && new RegExp(`${pl.matched} already in Steward`).test(CU.button.importText), JSON.stringify([CU.button, pl]));
  const farms = (CU.people || []).filter(p => /Farm$/.test(p.name));
  ok("§4 the farms in the Last Name column (no First Name) are organisations", farms.length === 3 && farms.every(p => p.kind === "organization"), JSON.stringify(farms.map(p => [p.name, p.kind])));
  const cImp = await importJob(tok, cBody);
  const C_RUN = cImp.importId;
  ok("§5 the contacts import ends done", cImp.end && cImp.end.status === "done", JSON.stringify(cImp.end || cImp.start.body).slice(0, 400));
  const crc = (await api("GET", `/imports/${C_RUN}`, tok)).body.import || {};
  const made = (await one("SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1 AND created_import_id=$2", [ORG, C_RUN])).n;
  ok("§5 the contacts import makes only the new people, and no gifts", made === CU.newPeople && (await one("SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1 AND import_id=$2", [ORG, C_RUN])).n === 0,
     JSON.stringify([made, CU.newPeople]));
  ok("§5 the receipt counts the file's rows in people (never \"0 rows in the file\") and offers Undo", crc.canUndo === true && crc.peopleRowsIn === CK.rows
     && crc.peopleSentence === `${CK.rows} rows of people in the file = ${CU.newPeople} added + ${CU.matchedPeople} already here + ${CK.rows - CU.newPeople - CU.matchedPeople} rows for someone named on another row. No gifts in this file.`,
     JSON.stringify([crc.rowsIn, crc.canUndo, crc.peopleRowsIn, crc.peopleSentence]));
  const crow = ((await api("GET", "/imports", tok)).body.imports || []).find(x => x.id === C_RUN) || {};
  ok("§5 the Imports list row claims no thank-yous for a file with no gifts", !crow.thanks && crow.peopleSentence === crc.peopleSentence, JSON.stringify(crow).slice(0, 300));
  const dupes = await q(`SELECT LOWER(name) AS n, COUNT(*)::int AS k FROM donors WHERE org_id=$1 AND deleted_at IS NULL AND kind IS DISTINCT FROM 'organisation' GROUP BY 1 HAVING COUNT(*) > 1`, [ORG]);
  ok("§5 no person is here twice after both files", dupes.length === 0, JSON.stringify(dupes.slice(0, 10)));
  const badRows = await one(`SELECT COUNT(*) FILTER (WHERE phone_unreachable)::int AS ph, COUNT(*) FILTER (WHERE address_unmailable)::int AS ad,
       COUNT(*) FILTER (WHERE name='Wilin Stangate' AND address='1815 Juniper Way' AND city='Lexington' AND state='KY' AND zip='40502')::int AS wilin
     FROM donors WHERE org_id=$1 AND deleted_at IS NULL`, [ORG]);
  ok(`§5 7d: after the import, ${wantPhoneBad} phones are marked wrong and ${wantAddrBad} addresses as returned mail, and Wilin Stangate's address is split`,
     badRows.ph === wantPhoneBad && badRows.ad === wantAddrBad && badRows.wilin === 1, JSON.stringify(badRows));
  for (const nm of ["Torina Fairbury", "Isia Whitshaw", "Isora Duncombe", "Nelyn Thornby"]) {
    const r = await q("SELECT address FROM donors WHERE org_id=$1 AND deleted_at IS NULL AND name=$2", [ORG, nm]);
    ok(`§5 the near-duplicate rows of ${nm} (one row blank) are one person, with the address`, r.length === 1 && !!r[0].address, JSON.stringify(r));
  }
  await surfaces(ORG, { step: "after contacts", importId: C_RUN });

  // §5 7b: a question unanswered is waiting, never a match; answering it moves
  // the button and the People line together (its own org: two Ulis Cranvilles)
  {
    const ORG7 = "org_hs1real7b";
    const tok7 = await freshOrg(ORG7, "Real-shaped 7b (test)");
    for (const id of ["d_7b_ulis1", "d_7b_ulis2"]) await q(`INSERT INTO donors (id, org_id, name, status, created_by, created_by_name) VALUES ($1,$2,'Ulis Cranville','active','system:test','Test')`, [id, ORG7]);
    const read7 = async answers => (await api("POST", "/sheet-import/understand", tok7, { ...cBody, answers })).body || {};
    const num = b => +(String((b.button || {}).importText || "").match(/Import ([\d,]+) people/) || [])[1]?.replace(/,/g, "");
    const a7 = await read7({});
    const q7 = (a7.questions || []).find(x => x.kind === "person");
    const p7 = a7.peopleLine || {};
    ok("§5 7b: with the who-question open, Ulis Cranville is waiting, not a match, on the button and the People line",
       !!q7 && p7.waiting === 1 && p7.matched === 0 && a7.matchedPeople === 0 && p7.balanced === true && num(a7) === p7.persons
       && /1 waiting on your answer/.test(a7.button.importText) && !/already in Steward/.test(a7.button.importText), JSON.stringify([q7 && q7.key, p7, a7.button]));
    const b7 = q7 ? await read7({ people: { [q7.key]: "d_7b_ulis1" } }) : {};
    const p7b = b7.peopleLine || {};
    ok("§5 7b: once answered, both say 1 already in Steward and nobody waiting",
       p7b.waiting === 0 && p7b.matched === 1 && b7.matchedPeople === 1 && p7b.persons === p7.persons && num(b7) === p7b.persons && p7b.balanced === true
       && /1 already in Steward/.test(b7.button.importText) && !/waiting/.test(b7.button.importText), JSON.stringify([p7b, b7.button]));
  }

  // §6 undo the contacts, then the gifts; then the gift file alone
  const u1 = await api("POST", `/imports/${C_RUN}/reverse`, tok, {});
  ok("§6 the contacts undo answers 200", u1.status === 200, u1.status + " " + JSON.stringify(u1.body).slice(0, 300));
  let d = snapDiff(S2, await snapshot(ORG));
  ok("§6 after the contacts undo, the org is exactly as it was after the dinner", d.length === 0, d.join("\n"));
  const C2b = await counts(ORG);
  ok("§6 the same people, gifts, dollars and fields as after the dinner", JSON.stringify(C2) === JSON.stringify(C2b), JSON.stringify([C2, C2b]));
  await surfaces(ORG, { step: "after contacts undo" });
  const ud = await api("POST", `/imports/${D_RUN}/reverse`, tok, {});
  ok("§6 the dinner undo answers 200", ud.status === 200, ud.status + " " + JSON.stringify(ud.body).slice(0, 300));
  d = snapDiff(S1d, await snapshot(ORG));
  ok("§6 after the dinner undo, the org is exactly as it was after the gifts", d.length === 0, d.join("\n"));
  const C1b = await counts(ORG);
  ok("§6 the same people, gifts, dollars and fields as after the gifts", JSON.stringify(C1) === JSON.stringify(C1b), JSON.stringify([C1, C1b]));
  await surfaces(ORG, { step: "after dinner undo" });
  const u2 = await api("POST", `/imports/${G_RUN}/reverse`, tok, {});
  ok("§6 the gifts undo answers 200", u2.status === 200, u2.status + " " + JSON.stringify(u2.body).slice(0, 300));
  d = snapDiff(S0, await snapshot(ORG));
  ok("§6 after both undos, the org is exactly as it was empty", d.length === 0, d.join("\n"));
  await surfaces(ORG, { step: "after gifts undo" });
  const g2 = await importJob(tok, gBody);
  const again = await one("SELECT COUNT(*)::int AS n, COALESCE(SUM(amount),0)::numeric AS s FROM gifts WHERE org_id=$1 AND import_id=$2", [ORG, g2.importId]);
  ok("§6 the gift file again, alone: the same 278 gifts, the same refund, and the same dollars", g2.end && g2.end.status === "done" && again.n === GK.gifts + GREF.count && centsOf(again.s) === centsOf(GK.gift_dollars) + GREF.cents, JSON.stringify(again));
  await surfaces(ORG, { step: "after gifts again", importId: g2.importId, fileKey: FILE_KEYS.load("gift-history-287") });
  await api("POST", `/imports/${g2.importId}/reverse`, tok, {});
  d = snapDiff(S0, await snapshot(ORG));
  ok("§6 and its undo leaves the org exactly as it was empty", d.length === 0, d.join("\n"));
  await surfaces(ORG, { step: "after gifts-alone undo" });

  // §7 a name-only match to someone deleted is a question
  await q(`INSERT INTO donors (id,org_id,name,email,stage,status,tags,person_types,created_by,created_by_name) VALUES
           ('d_hs1_gray',$1,'Stephen Gray',NULL,'prospect','active','[]','["donor"]','system:test','test'),
           ('d_hs1_mail',$1,'Mara Quill','mara.quill@example.org','prospect','active','[]','["donor"]','system:test','test')`, [ORG]);
  const del = await api("POST", "/donors/bulk-delete", tok, { ids: ["d_hs1_gray", "d_hs1_mail"] });
  ok("§7 two people deleted by hand", del.status === 200, del.status + " " + JSON.stringify(del.body).slice(0, 200));
  const grid7 = [["Date", "Donor", "Email", "Amount"], ["2026-10-01", "Stephen Gray", "", "40"], ["2026-10-02", "Someone Else", "mara.quill@example.org", "60"], ["2026-10-03", "Brand Newperson", "", "75"]];
  const b7 = { fileName: "next.csv", sheets: [{ name: "Sheet1", grid: grid7 }] };
  const u7 = (await api("POST", "/sheet-import/understand", tok, b7)).body || {};
  const qn = (u7.questions || []).find(x => x.kind === "deletedPerson");
  ok("§7 the name-only match is a question: \"Is this the same Stephen Gray you deleted?\"", !!qn && /Is this the same Stephen Gray you deleted\?/.test(qn.text)
     && qn.optional === true && qn.default === "same" && (qn.options || []).map(o => o.key).join(",") === "same,different", JSON.stringify(u7.questions));
  ok("§7 the email match is not a question, and stays out", !(u7.questions || []).some(x => x.kind === "deletedPerson" && /Someone Else|Mara Quill/.test(x.text))
     && (u7.deletedMatches || []).some(x => x.id === "d_hs1_mail"), JSON.stringify(u7.deletedMatches));
  ok("§7 by default (Same person) Stephen Gray stays out", (u7.deletedMatches || []).some(x => x.id === "d_hs1_gray") && u7.newPeople === 1, JSON.stringify([u7.newPeople, u7.deletedMatches]));
  const a7 = { ...b7, answers: { deletedPeople: { [qn ? qn.key : "x"]: "different" } } };
  const u7b = (await api("POST", "/sheet-import/understand", tok, a7)).body || {};
  ok("§7 answered Different person, the preview imports him as new", u7b.newPeople === 2 && !(u7b.deletedMatches || []).some(x => x.id === "d_hs1_gray"), JSON.stringify([u7b.newPeople, u7b.deletedMatches]));
  const r7 = await importJob(tok, a7);
  const grays = await q("SELECT id, deleted_at FROM donors WHERE org_id=$1 AND name='Stephen Gray' ORDER BY id", [ORG]);
  ok("§7 the answer rides the commit: a new Stephen Gray, the deleted one stays deleted", r7.end && r7.end.status === "done"
     && grays.length === 2 && grays.filter(g => g.deleted_at === null).length === 1 && grays.find(g => g.id === "d_hs1_gray").deleted_at !== null, JSON.stringify(grays));
  ok("§7 the email match stayed out", (await one("SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1 AND deleted_at IS NULL AND LOWER(email)='mara.quill@example.org'", [ORG])).n === 0, "");

  // §8 a past run of the OLD "Import Donors" mapper (a contacts file, shape
  // "aggregate", rows_in 0): its receipt counts people and offers Undo, its list
  // row claims no thank-yous, and the Undo takes back the people it made.
  const ORG8 = "org_hs1old";
  const tok8 = await freshOrg(ORG8, "Old mapper (test)");
  const S8 = await snapshot(ORG8);
  const people = cSheets[0].grid.slice(1).map(r => ({ name: [r[1], r[0]].filter(Boolean).join(" "), email: r[3] || undefined, phone: r[2] || undefined }));
  const RUN8 = "imp_hs1old" + require("crypto").randomBytes(5).toString("hex");
  const ic = await api("POST", "/donors/import-combined", tok8, { importId: RUN8, donors: people, gifts: [] });
  ok("§8 the old mapper's write (import-combined) answers 200", ic.status === 200, ic.status + " " + JSON.stringify(ic.body).slice(0, 200));
  const made8 = (await one("SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1 AND created_import_id=$2", [ORG8, RUN8])).n;
  const rec8 = await api("POST", "/imports", tok8, { id: RUN8, name: "jp-contacts-656.xlsx", shape: "aggregate", rowsIn: 0, giftsCreated: 0, donorsCreated: made8,
    donorsMerged: 0, thanks: { mode: "all" }, summary: { rowsIn: 0, giftsCreated: 0, donorsCreated: made8, donorsMatched: 0 } });
  ok("§8 the old mapper's run is recorded", rec8.status === 200 || rec8.status === 201, rec8.status + " " + JSON.stringify(rec8.body).slice(0, 200));
  const r8 = (await api("GET", `/imports/${RUN8}`, tok8)).body.import || {};
  ok("§8 its receipt offers Undo", r8.canUndo === true, JSON.stringify([r8.shape, r8.canUndo]));
  ok("§8 its receipt counts its people, never \"0 rows in the file\"", new RegExp(`^${made8.toLocaleString("en-US")} people in the file = ${made8.toLocaleString("en-US")} added \\+ 0 already here\\.`).test(r8.peopleSentence || ""), r8.peopleSentence);
  const row8 = ((await api("GET", "/imports", tok8)).body.imports || []).find(x => x.id === RUN8) || {};
  ok("§8 its list row does not say thank-yous were drafted (it had no gifts)", !row8.thanks, row8.thanks);
  const un8 = await api("POST", `/imports/${RUN8}/reverse`, tok8, {});
  ok("§8 Undo from its receipt answers 200", un8.status === 200, un8.status + " " + JSON.stringify(un8.body).slice(0, 300));
  d = snapDiff(S8, await snapshot(ORG8));
  ok("§8 and the org is exactly as it was before the old mapper's run", d.length === 0, d.join("\n"));

  // §9 every import door opens the one reader, so the contacts file gives the
  // same preview (§5) from each: no screen renders the old mapper any more
  // SCREENS-1: Settings and Home are read with their parts folders
  const src = f => /^components\/(Settings|Dashboard)\.jsx$/.test(f) ? require("../scripts/lib/readSource").readSource("client/src/" + f) : fs.readFileSync(path.join(__dirname, "..", "client", "src", f), "utf8");
  const doors = ["components/Donors.jsx", "components/Settings.jsx", "pages/WelcomePage.jsx", "components/Dashboard.jsx", "App.jsx"];
  const oldDoors = doors.filter(f => /<(DonorImport|GiftHistoryImport|WorkbookImport)\b/.test(src(f)));
  ok("§9 no import door renders the old mapper (DonorImport, GiftHistoryImport, WorkbookImport)", oldDoors.length === 0, oldDoors);
  ok("§9 the Donors page, Settings and onboarding each open SpreadsheetImport", doors.slice(0, 3).every(f => /<SpreadsheetImport\b/.test(src(f)))
     && /setShowSheetImport\(true\)/.test(src("components/Donors.jsx").match(/initialOpenImport&&[^\n]*/)[0]), "");

  // §10 FIX-55: the move plan ("Here is the plan") hands every spreadsheet to
  // the one reader. For the event workbook and the three real-shaped files,
  // POST /setup/runs (the plan's own route) carries exactly what POST
  // /sheet-import/understand says (gifts, cents, pledges) and counts nothing
  // itself: no plan.counts, no "Import N people and N gifts" line of its own,
  // and the workbook is one file, its "Check these" sheet not a file of data.
  // HOW IT GOES RED ON MAIN: setup read the workbook its own way, sheet by sheet,
  // and said "Import 443 people and 0 gifts ($0.00)".
  const planFiles = [[path.join(__dirname, "fixtures", "import", "fix52", "event-workbook-shape.xlsx")],
    ...["jp-gift-history-287.xlsx", "jp-dinner-gifts-106.xlsx", "jp-contacts-656.xlsx"].map(f => [path.join(FX, f)])];
  for (const [fp] of planFiles) {
    const name = path.basename(fp);
    R = R || await import("../shared/sheetRead.js");
    const sheets = R.gridsFromWorkbook(XLSX.read(fs.readFileSync(fp), { type: "buffer", cellDates: true }), XLSX);
    const want = ((await api("POST", "/sheet-import/understand", tok, { fileName: name, sheets })).body || {}).counts || {};
    const made = await api("POST", "/setup/runs", tok, { files: [{ name, sheets, bytes: fs.readFileSync(fp).toString("base64") }], tools: [] });
    const plan = (made.body && made.body.plan) || {};
    const files = plan.files || [];
    const got = (files[0] && files[0].reader && files[0].reader.counts) || {};
    ok(`§10 the move plan reads ${name} as one file, with the one reader's counts (${want.gifts} gifts, ${want.giftCents} cents, ${want.pledges} pledges)`,
      made.status === 201 && files.length === 1 && files[0].role === "sheet"
      && ["gifts", "giftCents", "pledges"].every(k => typeof want[k] === "number" && got[k] === want[k]),
      JSON.stringify({ status: made.status, files: files.map(f => [f.name, f.role]), got, want: { gifts: want.gifts, giftCents: want.giftCents, pledges: want.pledges } }));
    ok(`§10 the move plan counts nothing in ${name} on its own`, made.status === 201 && !plan.counts && !(plan.auto || []).some(a => /^Import /.test(a.sentence || "")),
      JSON.stringify({ counts: plan.counts, auto: (plan.auto || []).map(a => a.sentence) }).slice(0, 300));
    if (made.body && made.body.id) await q("DELETE FROM setup_runs WHERE org_id=$1 AND id=$2", [ORG, made.body.id]);
  }

  // §10 (HOME-3) (a pilot equine center, 27 Oct): the gift file, then the dinner file
  // answered as the Finding Joy Dinner on Oct 22, into a fresh org.
  await homeThree();

  // §FJ FIX-60: the combined Finding Joy workbook against Jonathan's key.
  await findingJoy();

  // §T TRASH-1: one meaning of delete, for people and everything with money on it.
  await trashMoney();
  await i11();
  await n10Fund();   // NUMBERS-10 item 1
  await f66();   // FIX-66 items 1 and 2
  await f70();   // FIX-70 item 5
  await n10c();
  await n10d();   // NUMBERS-10 item 6
  await n11b();   // NUMBERS-11 items 2 and 4 (§N11B)
  await n11c();   // NUMBERS-11 item 3 (§N11C)
  await i13();   // IMPORT-13: the gauntlet
  await i14();   // IMPORT-14: round 2
  await t1();   // TYPES-1: the fleet's typed file
  await s6();   // SAFE-2 item 6: the receipt foots on the trash-restore path
  await s4();   // SAFE-4 item 4: the deposit sheet catches a gift already on file
  await s5();   // SAFE-5 items 1 and 2: every gift path asks before an outlier or a gift already on file
  await f112();   // FIX-112: reports from a giving company, a fund, Stripe and a bank
  await s6g();   // SAFE-6: the two questions on every door a person types a gift into, shown above every sheet
  await s3();   // SAFE-3 item 2: an unclosed quote never loses a row silently
  await ledgerOne();   // LEDGER-1: one pipeline, Drift's heading, draft text, paged lists
  await h7Undo();   // HONEST-7 item 6: Undo takes every gift it wrote, or names the one it didn't
  await m2();   // MONEY-2 item 1: one posting, one undo state
  await m5();   // MONEY-5 items 3 and 4: the soft-credited and bequest profiles load every fact; a planned gift on file everywhere

  await closeDb();
  summary();
}

// ── §10 HOME-3 · "raised" the way she says it, "Are we on pace?", the
// Offline box, and the pages behind the import window ────────────────────
// HOW IT GOES RED ON MAIN: there is no event-raised figure and no `money` on
// an event, the first look or the giving summary (§10a); the Fundraising
// answer reads "$104,050 is pledged and still to come, and 0 grant deadlines
// fall in the next ninety days" with "Pledged and paid $0" beside it (§10b);
// the Offline box draws "(<count>)" with its "?" inside (§10c); closing the
// import window while the job runs tells no page behind it (§10d, and the
// breaker's "refresh" case in a browser).
async function homeThree() {
  const src = f => fs.readFileSync(path.join(__dirname, "..", "client", "src", f), "utf8");
  const ORG = "org_hs1home3";
  const tok = await freshOrg(ORG, "Home three (test)");
  const fmt = c => "$" + (c / 100).toLocaleString("en-US", c % 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {});
  const dSheets = await sheetsOf("jp-dinner-gifts-106.xlsx");
  const dPeople = dSheets[0].grid.slice(1).filter(r => r[0] || r[1]);
  const notYet = dPeople.filter(r => /^no$/i.test(String(r[5]).trim()));
  const receivedC = centsOf(DK.gift_dollars), firstYearC = centsOf(DK.pledge_first_year_dollars);
  const allYearsC = notYet.reduce((n, r) => n + (/x\s*3\s*years/i.test(String(r[4])) ? 3 : 1) * centsOf(r[2]), 0);
  const laterC = allYearsC - firstYearC;
  ok("§10 the key: $124,290 = $45,340 received + $78,950 pledged; $104,050 pledged over all years",
     receivedC + firstYearC === DK.totals_row_amount * 100 && receivedC === 4534000 && firstYearC === 7895000 && allYearsC === 10405000, [receivedC, firstYearC, allYearsC]);
  const g = await importJob(tok, { fileName: "jp-gift-history-287.xlsx", sheets: await sheetsOf("jp-gift-history-287.xlsx") });
  const dBody = { fileName: "jp-dinner-gifts-106.xlsx", sheets: dSheets, answers: { date: "2026-10-22", eventName: "Finding Joy Dinner", linkEvent: true } };
  const du = (await api("POST", "/sheet-import/understand", tok, dBody)).body || {};
  const d = await importJob(tok, dBody);
  ok("§10 both files import, the dinner as the Finding Joy Dinner on Oct 22", g.end && g.end.status === "done" && du.ready === true && d.end && d.end.status === "done",
     JSON.stringify([g.end && g.end.status, du.ready, (du.questions || []).filter(x => !x.optional).map(x => x.id), d.end && d.end.status]));
  const [ev] = await q("SELECT id, LEFT(date::text,10) AS date FROM events WHERE org_id=$1 AND name='Finding Joy Dinner'", [ORG]);
  ok("§10 the event exists, dated Oct 22", !!ev && ev.date === "2026-10-22", ev);
  const evId = ev && ev.id;
  const WORDS = `Finding Joy Dinner: ${fmt(receivedC + firstYearC)} raised (${fmt(receivedC)} received, ${fmt(firstYearC)} pledged), and ${fmt(laterC)} more pledged for later years`;

  // §10a one function, three surfaces, every figure opens and foots
  const list = ((await api("GET", "/events", tok)).body || []).find(e => e.id === evId) || {};
  const m = list.money || {};
  ok(`§10a the event card: "${WORDS}"`, m.words === WORDS && m.raisedCents === 12429000 && m.receivedCents === receivedC && m.pledgedCents === firstYearC, m.words || JSON.stringify(list).slice(0, 200));
  const foot = async (src, want) => {
    if (!src) return false;
    const qs = Object.entries(src.params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
    let cents = 0, page = 1, r;
    do { r = (await api("GET", `/figures/${src.key}/rows?${qs}&page=${page}&pageSize=200`, tok)).body || {}; cents += (r.rows || []).reduce((n, x) => n + centsOf(x.amount), 0); page++; }
    while (r.rows && r.rows.length === 200);
    return centsOf(r.value) === want && cents === want && !!r.sentence;
  };
  const S = m.sources || {};
  ok("§10a raised, received, pledged and later each open their rows, and the rows foot to the figure",
     await foot(S.raised, 12429000) && await foot(S.received, receivedC) && await foot(S.pledged, firstYearC) && await foot(S.later, laterC), S);
  const rep = (await api("GET", `/events/${evId}/report`, tok)).body || {};
  ok("§10a the event page says the same, and its goal progress counts raised", rep.money && rep.money.words === WORDS
     && centsOf((rep.figures || []).find(f => f.key === "raised").value) === 12429000, rep.money && rep.money.words);
  const fl = (await api("GET", "/insights?asOf=2026-10-27&view=first", tok)).body || {};
  ok("§10a the first look (What your file says) says the same", (fl.events || []).some(e => e.id === evId && e.words === WORDS), (fl.events || []).map(e => e.words));
  const gs = (await api("GET", "/reports/giving-summary?from=2026-10-01&to=2026-10-31", tok)).body || {};
  ok("§10a Reports, October: $45,340 received, and the dinner's line beside it", centsOf(gs.total) === receivedC
     && (gs.events || []).some(e => e.id === evId && e.words === WORDS), [gs.total, (gs.events || []).map(e => e.words)]);
  const rsrc = fs.readFileSync(path.join(__dirname, "..", "client", "src", "components", "Reports.jsx"), "utf8");
  ok("§10a Reports labels the gifts it counts as received (no \"Total raised\", no \"You've raised\")",
     !/"Total raised"|You've raised|label="Raised this period"/.test(rsrc) && /"Total received"/.test(rsrc) && /<EventRaised\b/.test(rsrc), "");

  // §10b Are we on pace? Received against the same days last year, pledges split, no grant clause
  const fr = (await api("GET", "/dashboards/fundraising", tok)).body || {};
  const board = (await api("GET", "/dashboards/board", tok)).body || {};
  const parts = (fr.answer && fr.answer.parts) || [];
  const figOf = k => (parts.find(p => p.figure && p.figure.key === k) || {}).figure;
  const thisY = figOf("receivedThisYear"), lastY = figOf("receivedSamePointLastYear");
  const bThis = (board.metrics || []).find(x => x.key === "revenueThisYear") || {}, bLast = (board.metrics || []).find(x => x.key === "revenueLastYear") || {};
  ok("§10b the answer leads with received since the fiscal year began against the same days last year: the Board's two numbers",
     /^Received since the fiscal year began: /.test(fr.answer && fr.answer.text || "") && !!thisY && !!lastY
     && centsOf(thisY.value) === centsOf(bThis.value) && centsOf(lastY.value) === centsOf(bLast.value) && lastY.value > 0, fr.answer && fr.answer.text);
  ok(`§10b pledges are split: ${fmt(firstYearC)} due this year · ${fmt(allYearsC)} over all years`,
     (fr.answer.text || "").includes(`Pledged and still to come: ${fmt(firstYearC)} due this year · ${fmt(allYearsC)} over all years.`), fr.answer && fr.answer.text);
  ok("§10b an org with no grants hears nothing about grant deadlines", !/grant/i.test(fr.answer.text || ""), fr.answer && fr.answer.text);
  ok("§10b no \"Pledged and paid $0\" beside the open pledges", !(fr.metrics || []).some(x => x.key === "pledgedPaid"), (fr.metrics || []).map(x => x.key));
  ok("§10b every figure in the answer opens and foots", (await Promise.all(parts.filter(p => p.figure).map(p => foot(p.figure.source, centsOf(p.figure.value))))).every(Boolean), parts.filter(p => p.figure).map(p => p.figure.key));

  // §10c the Offline box: the amount, then the count, no "?" inside parentheses
  ok("§10c the Online and Offline boxes draw no figure inside parentheses", !/\(\s*<RF\b|<RF[^>]*\/>\s*\)/.test(rsrc) && /<AmountAndCount\b/.test(rsrc), "");
  const year = (await api("GET", "/reports/giving-summary?from=2025-01-01&to=2025-12-31", tok)).body || {};
  const offC = (await q("SELECT COUNT(*)::int AS n, COALESCE(SUM(g.amount),0)::numeric AS s FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND d.deleted_at IS NULL AND g.date BETWEEN '2025-01-01' AND '2025-12-31'", [ORG]))[0];
  ok("§10c on the gift file's 2025, Offline is every gift (imported, so not paid online), amount and count", year.figures && centsOf(year.figures.offlineTotal.value) === centsOf(offC.s)
     && year.figures.offlineCount.value === offC.n && offC.n > 0, [year.figures && year.figures.offlineTotal.value, year.figures && year.figures.offlineCount.value, offC]);

  // §10d closing the import window tells the pages behind it, even mid-import
  const si = fs.readFileSync(path.join(__dirname, "..", "client", "src", "components", "SpreadsheetImport.jsx"), "utf8");
  const fin = (si.match(/const finish = \(\) => \{[\s\S]*?\n  \};/) || [""])[0];
  ok("§10d closing the window after (or during) an import tells the pages behind it (told), and Donors and the App listen",
     /told\(/.test(fin) && /tellWhenDone\(job\.id\)/.test(fin) && /useStewardTold\(\(\)=>\{reloadDonors\(\);\}\)/.test(src("components/Donors.jsx"))
     && /useStewardTold\(d=>\{if\(d&&d\.import\)loadData\(\{quiet:true\}\);\}\)/.test(src("App.jsx")), fin.slice(0, 200));
}
// ── §FJ FIX-60 · THE FINDING JOY WORKBOOK, AGAINST JONATHAN'S KEY ─────────
// jp-finding-joy-combined-443.xlsx is the dinner's guest list and its gifts in
// one workbook (People, Gifts); expected-finding-joy.json is Jonathan's key and
// the source of every number here. The key counts the guest list's rows: a
// couple's row ("Cleo & Lyle Underhill") is one entry. Steward makes a couple
// two people and one household (§D), and EVENTS-3 counts an event by party (a
// household once), so every surface says the key's own number: 172 came, with
// "252 people" beside it. Money is compared as it is.
// HOW IT GOES RED ON MAIN (EVENTS-3): the event page said 252 came, 149 gave,
// 122 came and gave, 130 came without a gift: persons, not the key's rows.
// Into a fresh org, the dinner dated Oct 22, 2026 (the import's date answer);
// Home is asked as of that day through the insights test seam (asOf, honoured
// only in TEST_MODE), so the battery's clock is not pinned.
// HOW IT GOES RED ON MAIN: the 21 givers the file marks not invited (Invited No,
// RSVP No) went onto the event as Declined, so its invited list was every row
// (443 rows, 558 people) instead of the key's 422.
async function findingJoy() {
  const FJ = "jp-finding-joy-combined-443.xlsx";
  const K = JSON.parse(fs.readFileSync(path.join(FX, "expected-finding-joy.json"), "utf8"));
  const D = n => n.toLocaleString("en-US");
  const ORG = "org_hs1fjoy";
  const tok = await freshOrg(ORG, "Finding Joy (test)");
  const wb = XLSX.read(fs.readFileSync(path.join(FX, FJ)), { type: "buffer", cellDates: true });
  const P = XLSX.utils.sheet_to_json(wb.Sheets.People, { defval: null }), G = XLSX.utils.sheet_to_json(wb.Sheets.Gifts, { defval: null });
  // the key is the file's own cells, row by row (never the reader)
  const gaveIds = new Set(G.map(g => g.ID)), yes = v => /^yes$/i.test(String(v || "").trim());
  const rows = f => P.filter(f).length;
  const cells = { people: P.length, invited: rows(r => yes(r.Invited)), rsvp_yes: rows(r => yes(r.RSVP)), attended: rows(r => yes(r.Attended)),
    gave: rows(r => gaveIds.has(r.ID)), attended_and_gave: rows(r => yes(r.Attended) && gaveIds.has(r.ID)), attended_no_gift: rows(r => yes(r.Attended) && !gaveIds.has(r.ID)),
    gave_not_invited: rows(r => gaveIds.has(r.ID) && !yes(r.Invited)), gift_rows: G.length, dinner_total: G.reduce((n, g) => n + centsOf(g.Amount), 0) / 100,
    received: G.filter(g => g.Status === "Received").reduce((n, g) => n + centsOf(g.Amount), 0) / 100,
    not_yet_received: G.filter(g => g.Status === "Not yet received").reduce((n, g) => n + centsOf(g.Amount), 0) / 100,
    three_year_total: G.reduce((n, g) => n + centsOf(g["3-year total"]), 0) / 100 };
  ok("§FJ the key is the file's cells: 443 rows, 172 attended, 104 gave, 77 attended and gave, 95 without a gift, $124,290 = $45,340 + $78,950",
     Object.keys(K).every(k => cells[k] === K[k]) && K.attended_and_gave + K.attended_no_gift === K.attended && K.received + K.not_yet_received === K.dinner_total,
     JSON.stringify({ cells, key: K }));
  const S0 = await snapshot(ORG);
  const sheets = await sheetsOf(FJ);
  const body = { fileName: FJ, sheets, answers: { eventName: "Finding Joy Dinner", eventDate: "2026-10-22", useEventDate: true, pledgeDue: "event" } };
  const u = (await api("POST", "/sheet-import/understand", tok, body)).body || {}, c = u.counts || {};
  ok("§FJ the preview is ready once the dinner's name and date are answered", u.ready === true, JSON.stringify((u.questions || []).filter(x => !x.optional)).slice(0, 300));
  ok(`§FJ the preview's rows are the key's: ${K.people} rows, ${K.invited} invited, ${K.rsvp_yes} RSVP'd, ${K.attended} attended`,
     c.records === K.people && c.invitedRecords === K.invited && c.rsvpRecords === K.rsvp_yes && c.attendedRecords === K.attended,
     JSON.stringify([c.records, c.invitedRecords, c.rsvpRecords, c.attendedRecords]));
  ok(`§FJ the reader leads with the key's ${K.people} on the list (SWEEP-2's 558 was its people, a couple's row two)`,
     (u.button && u.button.importText || "").includes(`, ${K.people} on the list`) && c.records === K.people && c.persons > K.people, (u.button || {}).importText);
  ok(`§FJ the preview's money is the key's: ${K.gift_rows} gift rows, $${D(K.received)} received, $${D(K.not_yet_received)} pledged this year, $${D(K.dinner_total)} in all`,
     c.gifts + c.pledges === K.gift_rows && c.giftCents === K.received * 100 && c.pledgeThisYearCents === K.not_yet_received * 100 && c.rowCents === K.dinner_total * 100,
     JSON.stringify([c.gifts, c.pledges, c.giftCents, c.pledgeThisYearCents, c.rowCents]));
  ok(`§FJ the 3-year total column ($${D(K.three_year_total)}) is never money: "Reccuring" is one $100 gift, not $3,600`,
     c.pledgeCents === G.filter(g => g.Status === "Not yet received").reduce((n, g) => n + (/x\s*3\s*years/i.test(g.Frequency) ? 3 : 1) * centsOf(g.Amount), 0)
     && c.rowCents !== K.three_year_total * 100 && c.monthly === 1, JSON.stringify([c.pledgeCents, c.rowCents, c.monthly]));
  const imp = await importJob(tok, body);
  ok("§FJ the import ends done", imp.end && imp.end.status === "done", JSON.stringify(imp.end || imp.start.body).slice(0, 300));
  const [ev] = await q("SELECT id, LEFT(date::text,10) AS date FROM events WHERE org_id=$1 AND name='Finding Joy Dinner'", [ORG]);
  ok("§FJ one event, the Finding Joy Dinner on Oct 22, 2026", !!ev && ev.date === "2026-10-22" && (await q("SELECT id FROM events WHERE org_id=$1", [ORG])).length === 1, ev);
  const evId = ev && ev.id;
  // a person's row on the guest list: their household (a couple's row), or themselves
  const rowsOf = async ids => (await one(`SELECT COUNT(DISTINCT COALESCE(household_id, id))::int AS n FROM donors WHERE org_id=$1 AND id = ANY($2)`, [ORG, [...new Set(ids)]])).n;
  const opened = async (key, params) => {
    const qs = Object.entries({ ...params, event: evId }).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
    const ids = [], raw = []; let page = 1, r, value;
    do { r = (await api("GET", `/figures/${key}/rows?${qs}&page=${page}&pageSize=200`, tok)).body || {}; value = r.value; raw.push(...(r.rows || []));
         ids.push(...(r.rows || []).flatMap(x => x.people ? x.people.map(p => p.donorId) : [x.donorId]).filter(Boolean)); page++; }
    while (r.rows && r.rows.length === 200);
    return { value: Number(value), people: new Set(ids).size, rows: await rowsOf(ids), ids, raw, partyRows: raw.length,
             peopleUnder: raw.reduce((n, x) => n + (x.people ? x.people.length : 1), 0) };
  };
  const everyone = (await q("SELECT id FROM donors WHERE org_id=$1 AND deleted_at IS NULL", [ORG])).map(r => r.id);
  ok(`§FJ ${K.people} rows came in, each person once (a couple two people, one household)`, await rowsOf(everyone) === K.people, everyone.length);
  const dg = await one("SELECT COUNT(*)::int AS n, COALESCE(SUM(amount),0)::numeric AS s FROM gifts WHERE org_id=$1 AND import_id=$2", [ORG, imp.importId]);
  const dp = await one("SELECT COUNT(*)::int AS n FROM pledges WHERE org_id=$1 AND import_id=$2", [ORG, imp.importId]);
  ok(`§FJ ${K.gift_rows} gift rows: the received gifts are $${D(K.received)} to the cent, the rest pledges`, dg.n + dp.n === K.gift_rows && centsOf(dg.s) === K.received * 100, JSON.stringify([dg, dp]));

  // the event page
  const rep = (await api("GET", `/events/${evId}/report`, tok)).body || {}, st = rep.story || {};
  const fig = k => ((rep.figures || []).find(f => f.key === k) || {}).value;
  const pm = rep.money || {};
  ok(`§FJ the event page: $${D(K.dinner_total)} raised = $${D(K.received)} received + $${D(K.not_yet_received)} pledged`,
     centsOf(fig("raised")) === K.dinner_total * 100 && pm.raisedCents === K.dinner_total * 100 && pm.receivedCents === K.received * 100 && pm.pledgedCents === K.not_yet_received * 100,
     JSON.stringify([fig("raised"), pm.words]));
  // EVENTS-3: every figure is the key's own number (parties: a couple's row is
  // one), with its people beside it, and opens one row per party with its
  // people under it. Red on main: 252 came against the key's 172.
  const S = st.sources || {};
  const src = (k, list) => S[k] || { key: "event-guests", params: { event: evId, list } };
  const L = {};
  for (const [k, sk, list] of [["invited", "invited", "invited"], ["registered", "registered", "registered"], ["attended", "attended", "came"], ["gave", "gave", "gave"],
                               ["cameGave", "cameGave", "cameGave"], ["cameNoGift", "cameDidntGive", "cameNoGift"], ["gaveNotInvited", "gaveNotInvited", "gaveNotInvited"]]) {
    L[k] = await opened(src(sk, list).key, src(sk, list).params);
  }
  const raisedRows = await opened(S.raised.key, S.raised.params);
  const figPeople = k => ((rep.figures || []).find(f => f.key === k) || {}).people;
  for (const [k, kk, f] of [["invited", "invited", "invited"], ["registered", "rsvp_yes", "registered"], ["attended", "attended", "attended"], ["gave", "gave", "gave"],
                            ["cameGave", "attended_and_gave", "cameGave"], ["cameNoGift", "attended_no_gift", "cameNoGift"], ["gaveNotInvited", "gave_not_invited", "gaveNotInvited"]]) {
    ok(`§FJ the event page's ${f} is the key's ${K[kk]}, and opens ${K[kk]} rows, one per party (its ${figPeople(f)} people under them)`,
       fig(f) === K[kk] && L[k].value === K[kk] && L[k].partyRows === K[kk] && L[k].rows === K[kk] && L[k].peopleUnder === figPeople(f) && L[k].peopleUnder >= K[kk],
       JSON.stringify({ figure: fig(f), opened: L[k].value, partyRows: L[k].partyRows, rows: L[k].rows, people: figPeople(f), under: L[k].peopleUnder, key: K[kk] }));
  }
  ok(`§FJ the page says the people beside the parties: "${K.attended} came · ${figPeople("attended")} people"`,
     ((rep.figures || []).find(f => f.key === "attended") || {}).peopleWords === `${figPeople("attended")} people` && figPeople("attended") > K.attended
     && (st.peopleWords || {}).attended === `${figPeople("attended")} people`, JSON.stringify((st.peopleWords || {})));
  ok("§FJ the page's story says the same: came = came and gave + came and didn't, in parties",
     st.attended === K.attended && st.cameGave + st.cameDidntGive === st.attended && st.gave === K.gave && st.cameGave + st.gaveNotCame === st.gave
     && st.addsUp.startsWith(`${K.attended} came, and ${K.attended_and_gave} of them gave; ${K.attended_no_gift} ${K.attended_no_gift === 1 ? "hasn't" : "haven't"} yet.`)   // FEEL-1
     // a clause whose count is 0 is left out: nobody is "no reply" on this list
     && st.listAddsUp === `${K.invited} invited: ${K.rsvp_yes} said yes or came and ${K.invited - K.rsvp_yes} declined. Of the ${K.rsvp_yes}, ${K.attended} came and ${K.rsvp_yes - K.attended} didn't.`,
     JSON.stringify([st.attended, st.cameGave, st.cameDidntGive, st.gave, st.addsUp, st.listAddsUp]));
  const couple = (L.attended.raw || []).find(r => (r.people || []).length === 2);
  ok("§FJ a couple who came is one row, named the way the household reads, with both people under it",
     !!couple && couple.type === "party" && /^\S.* and \S.* \S+$/.test(couple.name) && couple.people.every(x => x.donorId)
     && !(L.attended.raw || []).some(r => /household of/i.test(r.name) || ((r.people || []).length === 1 && r.name !== r.people[0].name)),
     JSON.stringify(couple));
  // a party's row is all its people when it is saved as a group (a couple is two members)
  const asGroup = (await api("GET", `/figures/${S.attended.key}/people?${Object.entries(S.attended.params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`, tok)).body || {};
  ok(`§FJ "Save as a group" from Came takes its ${figPeople("attended")} people, both of a couple`,
     (asGroup.donorIds || []).length === figPeople("attended") && asGroup.rows === K.attended, JSON.stringify([(asGroup.donorIds || []).length, asGroup.rows]));
  const notInvited = P.filter(r => gaveIds.has(r.ID) && !yes(r.Invited)).map(r => `${String(r.First).trim()} ${String(r.Last).trim()}`);
  const listed = new Set(L.invited.ids);
  const strays = (await q("SELECT id, name FROM donors WHERE org_id=$1 AND name = ANY($2)", [ORG, notInvited])).filter(d => listed.has(d.id));
  ok(`§FJ the ${K.gave_not_invited} givers the file marks not invited are on no list (never Invited or Declined), and still gave`,
     notInvited.length === K.gave_not_invited && strays.length === 0 && L.gave.rows - L.cameGave.rows === K.gave - K.attended_and_gave, JSON.stringify(strays.slice(0, 5)));
  ok(`§FJ raised opens its ${K.gift_rows} gift rows`, raisedRows.value === K.dinner_total && (await q(`SELECT 1 FROM gifts WHERE org_id=$1 UNION ALL SELECT 1 FROM pledges WHERE org_id=$1`, [ORG])).length === K.gift_rows, raisedRows.value);

  // Home, as of the dinner's day: the first look's line and the Grow moves
  const fl = (await api("GET", "/insights?asOf=2026-10-22&view=first", tok)).body || {};
  const line = (fl.events || []).find(e => e.id === evId) || {};
  ok(`§FJ Home's first look: "$${K.dinner_total.toLocaleString("en-US")} raised ($${K.received.toLocaleString("en-US")} received, $${K.not_yet_received.toLocaleString("en-US")} pledged)"`,
     (line.words || "").includes(`$${K.dinner_total.toLocaleString("en-US")} raised ($${K.received.toLocaleString("en-US")} received, $${K.not_yet_received.toLocaleString("en-US")} pledged)`), line.words);
  const deck = (await api("GET", "/insights?view=deck&moves=all&asOf=2026-10-22", tok)).body || {};   // PERF-2: every move
  const grow = (((deck.deck || deck).tabs) || []).flatMap(t => t.moves || []).find(m => m.kind === "came_no_gift" && m.group && m.group.eventId === evId);
  const growMoves = (((deck.deck || deck).tabs) || []).flatMap(t => t.moves || []).filter(m => m.kind === "came_no_gift" && m.eventId === evId);
  ok(`§FJ Home's Grow: "Came to the Finding Joy Dinner, didn't give" counts the key's ${K.attended_no_gift}, and a couple is one move with both people`,
     !!grow && grow.group.count === K.attended_no_gift && grow.group.people === figPeople("cameNoGift")
     && growMoves.every(m => m.ids.length >= 1) && new Set(growMoves.flatMap(m => m.ids)).size === growMoves.reduce((n, m) => n + m.ids.length, 0),
     JSON.stringify(grow && grow.group));
  // the Events list and the door: the same parties, the people beside them
  const evList = (await api("GET", "/events", tok)).body || [];
  const card = (Array.isArray(evList) ? evList : []).find(e => e.id === evId) || {};
  ok(`§FJ the Events list: ${K.attended} came, ${K.rsvp_yes} registered, ${K.invited} on the list (people beside them)`,
     card.attendee_count === K.attended && card.registered_count === K.rsvp_yes && card.invited_count === K.invited
     && card.people && card.people.came === figPeople("attended"), JSON.stringify([card.attendee_count, card.registered_count, card.invited_count, card.people]));
  const door = (await api("GET", `/events/${evId}/kiosk`, tok)).body || {};
  ok(`§FJ the check-in door: ${K.attended} of ${K.rsvp_yes} checked in, the people beside them`,
     door.checkedIn === K.attended && door.expected === K.rsvp_yes && (door.sentence || "").startsWith(`${K.attended} of ${K.rsvp_yes} checked in (${figPeople("attended")} of ${figPeople("registered")} people).`), door.sentence);
  // After the event: every tile opens its rows, First-time givers and Sponsors included
  ok("§FJ After the event: every figure carries a source", (rep.figures || []).every(f => f.source && f.source.key), JSON.stringify((rep.figures || []).filter(f => !f.source).map(f => f.key)));
  const ft = await opened("event-first-time", {});
  ok("§FJ After the event: First-time givers opens exactly its count", ft.value === ((rep.figures || []).find(f => f.key === "firstTime") || {}).value && ft.partyRows === ft.value, JSON.stringify([ft.value, ft.partyRows]));

  // Fundraising: the lead card is the dinner, as its page tells it; the answer leads with received
  const fo = (await api("GET", "/fundraising/overview", tok)).body || {}, le = fo.leadEvent || {};
  ok("§FJ Fundraising's lead card is the dinner: the same money and the same people as its page",
     le.id === evId && le.raisedCents === K.dinner_total * 100 && le.receivedCents === K.received * 100 && le.pledgedCents === K.not_yet_received * 100
     && le.attended === K.attended && le.cameGave === K.attended_and_gave && le.cameDidntGive === K.attended_no_gift && le.gave === K.gave,
     JSON.stringify([le.id, le.raisedCents, le.receivedCents, le.attended, le.cameGave, le.cameDidntGive, le.gave]));
  const fr = (await api("GET", "/dashboards/fundraising", tok)).body || {};
  ok(`§FJ Fundraising's answer: received $${K.received.toLocaleString("en-US")}, $${K.not_yet_received.toLocaleString("en-US")} pledged due this year`,
     (fr.answer && fr.answer.text || "").startsWith(`Received since the fiscal year began: $${K.received.toLocaleString("en-US")}.`)
     && (fr.answer.text || "").includes(`$${K.not_yet_received.toLocaleString("en-US")} due this year`), fr.answer && fr.answer.text);

  // Ask
  const a1 = (await api("POST", "/ask", tok, { text: "How much did the Finding Joy Dinner raise?" })).body || {};
  const af = a1.figures || {};
  ok(`§FJ Ask, "How much did the Finding Joy Dinner raise?": $${D(K.received)} received + $${D(K.not_yet_received)} pledged = $${D(K.dinner_total)}`,
     af.value && af.value.value === K.received && af.also && af.also.value === K.not_yet_received && af.value.value + af.also.value === K.dinner_total, a1.sentence);
  const a2 = (await api("POST", "/ask", tok, { text: "Who came to the Finding Joy Dinner and didn't give?" })).body || {};
  const v2 = a2.figures && a2.figures.value;
  ok(`§FJ Ask, "Who came … and didn't give?": the key's ${K.attended_no_gift}, said in one number, the people beside it`,
     !!v2 && v2.value === K.attended_no_gift && v2.source && v2.source.params.event === evId && (await opened(v2.source.key, v2.source.params)).partyRows === K.attended_no_gift
     && (a2.sentence || "").startsWith(`${K.attended_no_gift} came to the Finding Joy Dinner`) && (a2.people || []).length === K.attended_no_gift, a2.sentence);

  // the truth check, then Undo leaves the org as it was
  await surfaces(ORG, { step: "after the Finding Joy workbook", token: tok, fileKey: FILE_KEYS.load("finding-joy-443") });
  const un = await api("POST", `/imports/${imp.importId}/reverse`, tok, {});
  const d = snapDiff(S0, await snapshot(ORG));
  ok("§FJ Undo leaves the org exactly as it was", un.status === 200 && d.length === 0, un.status + " " + d.join("\n"));
  await surfaces(ORG, { step: "after the Finding Joy undo", token: tok });
}
// §T TRASH-1 (Jarvis, 22 Nov: "Finance keeps the deleted gifts forever ($735 of
// test gifts still showing). Single gift deletes work; the trash path misses.")
//   · trash a person: every fund's Balance drops by their gifts, as Received
//     already did, and so does the Finance dashboard's revenue; restore them
//     and both come back to the cent; the truth check agrees after each;
//   · a person with a receipt is asked "1 receipt was issued to Tobin. Void
//     it?"; her yes voids it with the move, and Restore does not un-void it;
//   · a grant with a gift and a pledge on the funder names them, offers to keep
//     them, goes to the trash with its deadlines, and Undo brings it all back.
// HOW IT GOES RED ON MAIN: the Balance keeps the $735 after the trash (the
// ledger never asked whether the person was live); the delete goes through
// with the receipt still live; GET /removals/grant/:id is unknown_kind (404)
// and DELETE /grants/:id hard-deletes the grant and its deadlines.
async function trashMoney() {
  const ORG = "org_trash1real";
  const tok = await freshOrg(ORG, "Trash one (test)");
  const today = require("./clock").civilDay();
  const fund = (await api("POST", "/finance/funds", tok, { name: "Pantry Fund", restricted: false })).body || {};
  const person = (await api("POST", "/donors", tok, { name: "Tobin Quarrel", email: "tobin.quarrel@trash1.test" })).body || {};
  const other = (await api("POST", "/donors", tok, { name: "Wren Ashdown", email: "wren.ashdown@trash1.test" })).body || {};
  const g1 = await api("POST", `/donors/${person.id}/gifts`, tok, { amount: "735.00", date: today, type: "cash", fundId: fund.id });
  const g2 = await api("POST", `/donors/${other.id}/gifts`, tok, { amount: "120.50", date: today, type: "cash", fundId: fund.id });
  ok("§T two gifts to the Pantry Fund are recorded", g1.status === 201 && g2.status === 201, JSON.stringify([g1.status, g2.status, g1.body]).slice(0, 300));
  // Post anything still waiting (the books carry both gifts), through Finance's Post to the books.
  const waiting = (await api("GET", "/finance/ledger-post", tok)).body || {};
  if (waiting.waiting && waiting.waiting.n) await api("POST", "/finance/ledger-post", tok, { all: { rows: waiting.groups.reduce((a, g) => a + g.rows, 0), cents: waiting.waiting.cents } });
  const posted = await one("SELECT COUNT(*)::int AS n FROM fin_transactions WHERE org_id=$1 AND gift_id IS NOT NULL", [ORG]);
  ok("§T both gifts are on the books", posted.n === 2, posted.n);
  const pantry = async () => {
    const r = (await api("GET", "/finance/funds-detail", tok)).body || {};
    const f = (r.funds || []).find(x => x.id === fund.id) || {};
    const rows = (await api("GET", `/finance/funds-detail/rows?fund=${fund.id}`, tok)).body || {};
    return { balance: Number(f.balanceCents), received: Number(f.received && f.received.cents), rowsNet: Number(rows.netCents) };
  };
  const B0 = await pantry();
  ok("§T the Pantry Fund carries both gifts: Balance $855.50, Received $855.50, its rows foot", B0.balance === 85550 && B0.received === 85550 && B0.rowsNet === 85550, JSON.stringify(B0));
  await surfaces(ORG, { step: "§T before the trash", token: tok });

  // Trash Tobin. No receipt, so no question.
  const del = await api("DELETE", `/donors/${person.id}`, tok);
  ok("§T Tobin moves to the trash", del.status === 200 && !!del.body.undoId, del.status + " " + JSON.stringify(del.body).slice(0, 200));
  const B1 = await pantry();
  ok("§T the Balance drops by Tobin's $735, as Received does, and the rows behind it foot", B1.balance === 12050 && B1.received === 12050 && B1.rowsNet === 12050, JSON.stringify(B1));
  const fin = (await api("GET", "/finance/transactions", tok)).body;
  const txns = Array.isArray(fin) ? fin : (fin && (fin.transactions || fin.rows)) || [];
  ok("§T Tobin's ledger line is off the Transactions list", !txns.some(t => t.donor_id === person.id), JSON.stringify(txns.map(t => t.donor_id)));
  await surfaces(ORG, { step: "§T after the trash", token: tok });

  // Restore: the money comes back to the cent, and nothing was deleted to make that so.
  const back = await api("POST", "/trash/people/restore", tok, { ids: [person.id] });
  const B2 = await pantry();
  ok("§T Restore brings the $735 back to the cent", back.status === 200 && B2.balance === B0.balance && B2.received === B0.received && B2.rowsNet === B0.rowsNet, JSON.stringify([back.status, B2]));
  await surfaces(ORG, { step: "§T after the restore", token: tok });

  // A receipt issued to Tobin: the delete asks, and voids on her yes.
  await q(`UPDATE orgs SET receipts_enabled=true, legal_name='Trash One Test Inc', ein='12-3456789', receipt_address='1 Test Way' WHERE id=$1`, [ORG]);
  const rc = await api("POST", `/gifts/${(g1.body.gift || g1.body).id}/receipt`, tok, { send: false });
  ok("§T a receipt is issued to Tobin (not sent)", rc.status === 201, rc.status + " " + JSON.stringify(rc.body).slice(0, 200));
  const check = (await api("POST", "/donors/trash-check", tok, { ids: [person.id] })).body || {};
  const ask = await api("DELETE", `/donors/${person.id}`, tok);
  ok("§T the delete asks \"1 receipt was issued to Tobin. Void it?\" and moves nobody until she answers",
    ask.status === 409 && ask.body.error === "receipts_live" && ask.body.question === "1 receipt was issued to Tobin. Void it?"
    && check.receiptQuestion && check.receiptQuestion.question === ask.body.question && /does not un-void/.test(ask.body.note || "")
    && !!(await one("SELECT 1 AS x FROM donors WHERE id=$1 AND deleted_at IS NULL", [person.id])), JSON.stringify([ask.status, ask.body, check.receiptQuestion]).slice(0, 400));
  const yes = await api("DELETE", `/donors/${person.id}?voidReceipts=1`, tok);
  const rcRow = (await one("SELECT voided_at, void_reason FROM receipts WHERE id=$1", [rc.body.id])) || {};
  ok("§T on her yes the receipt is voided with the move, with a note that says why", yes.status === 200 && yes.body.voidedReceipts === 1 && !!rcRow.voided_at && /moved this person to the trash/.test(rcRow.void_reason || ""),
    JSON.stringify([yes.status, yes.body.voidedReceipts, rcRow]));
  await api("POST", "/trash/people/restore", tok, { ids: [person.id] });
  const rcAfter = (await one("SELECT voided_at FROM receipts WHERE id=$1", [rc.body.id])) || {};
  ok("§T Restore brings Tobin back and leaves the receipt void", !!rcAfter.voided_at && (await pantry()).balance === B0.balance, JSON.stringify(rcAfter));
  await surfaces(ORG, { step: "§T after the receipt void and restore", token: tok });

  // A grant with a gift and a pledge on the funder.
  const funder = (await api("POST", "/donors", tok, { name: "Harrowgate Trust", email: "grants@harrowgate.trash1.test" })).body || {};
  await q(`UPDATE donors SET kind='organisation' WHERE id=$1 AND org_id=$2`, [funder.id, ORG]);
  const gr = await api("POST", `/funders/${funder.id}/grants`, tok, { program: "After-school reading", amountRequested: "7500", status: "submitted" });
  const grantId = gr.body && (gr.body.id || (gr.body.grant && gr.body.grant.id));
  const aw = await api("PUT", `/grants/${grantId}/award`, tok, { amountAwarded: "7500" });
  const pledgeId = aw.body && (aw.body.award_pledge_id || (aw.body.grant && aw.body.grant.award_pledge_id))
    || ((await one("SELECT award_pledge_id FROM grants WHERE id=$1", [grantId])) || {}).award_pledge_id;
  const pay = await api("POST", `/donors/${funder.id}/gifts`, tok, { amount: "5000", date: today, type: "cash", pledgeId });
  await api("POST", `/grants/${grantId}/interactions`, tok, { note: "Site visit booked" });
  ok("§T a $7,500 grant is awarded and $5,000 of it is paid", gr.status === 201 && aw.status === 200 && pay.status === 201 && !!pledgeId,
    JSON.stringify([gr.status, aw.status, pay.status, pledgeId]));
  const plan = await api("GET", `/removals/grant/${grantId}`, tok);
  ok("§T the grant's confirm names its money: \"This grant has a $5,000 gift and a $7,500 pledge on the funder's record. Keep them on the funder, or remove them too?\"",
    plan.status === 200 && (plan.body.body || "").startsWith("This grant has a $5,000 gift and a $7,500 pledge on the funder's record. Keep them on the funder, or remove them too?")
    && plan.body.choice && plan.body.choice.keep === "Keep them on the funder" && plan.body.choice.remove === "Remove them too" && /1 note/.test(plan.body.body), JSON.stringify(plan.body).slice(0, 500));
  const gdel = await api("DELETE", `/grants/${grantId}`, tok);
  const gone = await one("SELECT COUNT(*)::int AS n FROM grants WHERE id=$1", [grantId]);
  const kept = await one(`SELECT (SELECT COUNT(*) FROM pledges WHERE id=$1)::int AS p, (SELECT COUNT(*) FROM gifts WHERE pledge_id=$1)::int AS g`, [pledgeId]);
  ok("§T Keep: the grant moves to the trash; its gift and pledge stay on the funder", gdel.status === 200 && gdel.body.success === true && (gdel.body.undoIds || []).length === 1
    && gone.n === 0 && kept.p === 1 && kept.g === 1, JSON.stringify([gdel.status, gdel.body, gone, kept]).slice(0, 300));
  const und = await api("POST", "/removals/undo", tok, { undoIds: gdel.body.undoIds || [] });
  const again = await one(`SELECT (SELECT COUNT(*) FROM grants WHERE id=$1)::int AS g, (SELECT COUNT(*) FROM grant_interactions WHERE grant_id=$1)::int AS notes`, [grantId]);
  ok("§T Undo brings the grant back with its note", und.status === 200 && again.g === 1 && again.notes === 1, JSON.stringify([und.status, again]));
  await surfaces(ORG, { step: "§T after the grant's delete and undo", token: tok });
}

// ── §L LEDGER-1 · every figure computed once ───────────────────────────────
// HOW IT GOES RED ON MAIN (tests/lib/ledger1Checks.js through the truth check): Home's Major gifts
// card counted a person's placed stage only, so an assigned person whose stage is only suggested
// was on the board and not on Home (the fleet's 836 vs 718); Drift's heading counted a person
// reached in the last 30 days that its rows leave out (43 vs 40, $26,185 vs $22,185); a thank-you
// draft kept the amount it was written with after the gift was edited ($2,608 vs $2,686.20).
async function ledgerOne() {
  const ORG = "org_ledger1real";
  const tok = await freshOrg(ORG, "Ledger one (test)");
  const clock = require("./clock");
  const today = clock.civilDay();
  await q(`UPDATE orgs SET nav_layout=$2 WHERE id=$1`, [ORG, JSON.stringify([{ id: "majorgifts", visible: true }])]);
  const me = "u_" + ORG;
  const person = async (name, extra = {}) => {
    const d = (await api("POST", "/donors", tok, { name, email: `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@ledger1.test` })).body || {};
    // a new person lands as a Prospect on the board of whoever added them; each here says its own
    const sets = Object.entries({ stage: null, suggested_stage: null, assigned_to: null, assigned_to_name: null, ...extra });
    if (sets.length) await q(`UPDATE donors SET ${sets.map(([k], i) => `${k}=$${i + 3}`).join(", ")} WHERE id=$1 AND org_id=$2`, [d.id, ORG, ...sets.map(([, v]) => v)]);
    return d;
  };
  const gift = (id, amount, date) => api("POST", `/donors/${id}/gifts`, tok, { amount: String(amount), date, type: "cash" });
  // The pipeline: placed, suggested only, lapsed on a board, and staged but nobody's.
  const placed = await person("Odessa Fairweather", { assigned_to: me, assigned_to_name: "Allie Test", stage: "cultivate" });
  const suggested = await person("Linus Pembright", { assigned_to: me, assigned_to_name: "Allie Test", suggested_stage: "qualify" });
  await person("Merrit Calloway", { assigned_to: me, assigned_to_name: "Allie Test", stage: "lapsed" });
  await person("Quill Danforth", { stage: "prospect" });
  await gift(placed.id, 1320, clock.dayOffset(-40));
  await gift(suggested.id, 19869, clock.dayOffset(-50));
  await api("POST", `/donors/${placed.id}/opportunities`, tok, { name: "Spring ask", targetAmount: 10000 });
  // Drift: two people who gave every quarter for three years and then stopped eight months ago;
  // one of them was called this week (off the list, and so off its heading).
  const drifters = [await person("Tamsin Orrell"), await person("Bastian Velloway")];
  for (const d of drifters) for (let m = 44; m >= 8; m -= 3) await gift(d.id, 250, clock.dayOffset(-Math.round(m * 30.4)));
  const called = await api("POST", `/drift/${drifters[0].id}/done`, tok, { note: "Called, left a message", type: "call" });
  ok("§L a call is logged against one drifting person", called.status === 200 || called.status === 201, JSON.stringify([called.status, called.body]).slice(0, 200));
  // A gift with its thank-you draft, then the gift is corrected.
  const g = await gift((await person("Flavia Quenneville")).id, 2608, today);
  const gid = (g.body && (g.body.gift || g.body).id);
  const fix = await api("PUT", `/gifts/${gid}`, tok, { amount: "2686.20" });
  ok("§L a $2,608 gift is corrected to $2,686.20", g.status === 201 && fix.status === 200, JSON.stringify([g.status, fix.status, fix.body]).slice(0, 200));
  const draft = ((await api("GET", "/thank-yous", tok)).body.drafts || []).find(x => x.giftId === gid);
  ok("§L the gift's thank-you draft thanks her for $2,686.20, the gift as it is now", !!draft && /\$2,686\.20/.test(draft.body) && !/\$2,608\b/.test(draft.body), draft && draft.body);
  // Two gifts on one day share one draft (ONE-MOVE-1); the second one is corrected. Main rewrote a draft
  // only when its first gift was edited, so the draft kept "$1,000 and $25".
  const two = await person("Corwin Ashgrove");
  const a1 = await gift(two.id, 1000, today), a2 = await gift(two.id, 25, today);
  const a2id = a2.body && (a2.body.gift || a2.body).id;
  const fix2 = await api("PUT", `/gifts/${a2id}`, tok, { amount: "30" });
  const d2 = ((await api("GET", "/thank-yous", tok)).body.drafts || []).find(x => x.donorId === two.id);
  ok("§L one day's two gifts, the second corrected from $25 to $30: the draft names $1,000 and $30",
    a1.status === 201 && fix2.status === 200 && !!d2 && /\$1,000 and \$30\b/.test(d2.body) && !/\$25\b/.test(d2.body), d2 && d2.body);
  const board = (await api("GET", "/pipeline?scope=all", tok)).body || {};
  ok("§L the board says Lapsed is not a stage and counts 2 in the pipeline, 1 Lapsed beside it",
    !!board.pipeline && board.pipeline.inPipeline === 2 && board.pipeline.lapsed === 1 && /Lapsed is not a stage/.test(board.pipeline.definition), JSON.stringify(board.pipeline));
  // LEDGER-1 walk (staging, 29 Nov): her board is every board here, so the board says its count once, and the
  // definition uses the board's own words for the fifth stage ("Ongoing care", never "Steward").
  const mineB = (await api("GET", "/pipeline", tok)).body || {};
  ok("§L her board is every board: the count is said once; the definition names Ongoing care",
    !!mineB.pipeline && mineB.pipeline.all === null && /Solicit and Ongoing care\./.test(mineB.pipeline.definition), JSON.stringify(mineB.pipeline).slice(0, 300));
  await surfaces(ORG, { step: "§L the ledger's surfaces", token: tok, only: ["ledger1"] });
}

// ── §H7 · HONEST-7 item 6. UNDO TAKES EVERY GIFT IT WROTE, OR THE RECEIPT NAMES THE ONE IT DIDN'T ────────────────
// Fleet (4 to 5 Dec): "Import undo left $25 gifts on a person." On staging the $25 gifts were the walk's own step 4
// gift, written outside any import and never taken back (scripts/ops/honest7-walk-gifts.js lists them; the walk now
// deletes its own). This is the walk's step 5, its file and its clicks verbatim (import-combined, the run recorded, then
// Undo), with a $25 gift recorded by hand on the import's person between the import and its Undo. Every gift the
// import wrote is gone; the hand gift is not the import's, so it stays, and its person stays and is named in the
// receipt. Planted: a check that lets a surviving outside gift go unnamed, or a batch gift survive, goes red (below).
const undoAccounts = ({ batchLeft, outside, sentence }) => {
  const d = [];
  if (batchLeft.length) d.push(`${batchLeft.length} gift(s) the import wrote are still on file: ${batchLeft.join(", ")}`);
  for (const o of outside) if (o.onFile && !String(sentence || "").includes(o.name)) d.push(`${o.name} keeps a gift written outside the import, and the receipt does not name them`);
  return d;
};
async function h7Undo() {
  console.log("\n§H7 Undo takes every gift it wrote, or names the one it didn't");
  const ORG = "org_h7undoreal";
  const tok = await freshOrg(ORG, "Honest seven undo (test)");
  const SHA = "h7test", stamp = require("./clock").testNow().toString(36);
  const runId = `imp_walk_${SHA}_${stamp}`.slice(0, 44);
  const who = `Walk Person ${SHA} ${stamp}`;
  const email = `walk.${stamp}@walk.staging.invalid`;
  const imp = await api("POST", "/donors/import-combined", tok, { donors: [{ name: who, email }],
    gifts: [{ donorIndex: 0, amount: 40, date: "2026-01-15", type: "cash", paymentMethod: "check", externalId: runId }], importId: runId });
  const rec = await api("POST", "/imports", tok, { id: runId, name: "staging-walk.csv", sourceFilename: "staging-walk.csv", shape: "gift_file_with_donors", rowsIn: 1, donorsCreated: 1, giftsCreated: 1, dollars: 40 });
  ok("§H7 the walk's file goes in and its run is recorded", imp.status === 200 && (rec.status === 200 || rec.status === 201), [imp.status, rec.status, JSON.stringify(imp.body).slice(0, 160)]);
  const person = await one(`SELECT id, name FROM donors WHERE org_id=$1 AND email=$2`, [ORG, email]);
  const batch = (await q(`SELECT id FROM gifts WHERE org_id=$1 AND import_id=$2`, [ORG, runId])).map(r => r.id);
  ok("§H7 the import wrote its one $40 gift, marked with its run", !!person && batch.length === 1, { person, batch });
  const hand = await api("POST", `/donors/${encodeURIComponent(person.id)}/gifts`, tok, { amount: 25, date: require("./clock").civilDay(), type: "one-time", payment_method: "check", notes: `staging walk ${SHA}` });
  const handId = hand.body && (hand.body.id || (hand.body.gift && hand.body.gift.id));
  ok("§H7 a $25 gift is recorded by hand on that person, outside the import", hand.status === 201 && !!handId, [hand.status, hand.body]);
  const undo = await api("POST", `/imports/${runId}/reverse`, tok, {});
  let sentence = (undo.body && (undo.body.sentence || (undo.body.result && undo.body.result.sentence))) || "";
  for (let i = 0; undo.status === 202 && i < 80 && !/^Undone/.test(sentence); i++) {
    await new Promise(r => setTimeout(r, 250));
    const s = await api("GET", `/imports/${runId}/undo-status`, tok);
    sentence = (s.body && s.body.sentence) || "";
  }
  ok("§H7 Undo answers", undo.status === 200 || undo.status === 202, [undo.status, JSON.stringify(undo.body).slice(0, 200)]);
  const batchLeft = (await q(`SELECT id FROM gifts WHERE org_id=$1 AND id = ANY($2)`, [ORG, batch])).map(r => r.id);
  const handOn = !!(await one(`SELECT id FROM gifts WHERE org_id=$1 AND id=$2`, [ORG, handId]));
  const diffs = undoAccounts({ batchLeft, outside: [{ name: person.name, onFile: handOn }], sentence });
  ok("§H7 every gift the import wrote is gone, and the $25 gift it didn't write stays with its person named in the receipt", diffs.length === 0, { diffs, sentence, handOn });
  ok("§H7 …the receipt says why: activity since the import", /stayed because they have activity since the import/.test(sentence), sentence);
  // Proven able to fail: the check, handed a receipt that names nobody, and a batch gift left behind.
  ok("§H7 proven able to fail: a surviving outside gift whose person the receipt leaves out is found",
    undoAccounts({ batchLeft: [], outside: [{ name: person.name, onFile: true }], sentence: "Undone." }).length === 1);
  ok("§H7 proven able to fail: a gift the import wrote, still on file, is found", undoAccounts({ batchLeft: ["g_planted"], outside: [], sentence }).length === 1);
  await surfaces(ORG, { step: "§H7 after the undo, every surface agrees", token: tok });
}

main().catch(async e => { console.error(e); await closeDb().catch(() => {}); process.exit(1); });
