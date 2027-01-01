// tests/fix296-qbo-matches.test.js · FIX-296 part 2. WHAT QUICKBOOKS HAS MATCHES STEWARD AND THE BANK, AND EVERY GIFT THAT
// DIDN'T GO IS ON ONE LIST WITH ITS REASON.
//
// Guards money: a gift changed after it went is a wrong amount in the books that no screen showed, and an update of the wrong
// entry changes somebody's books. Against tests/lib/pretendQuickBooks.js, whose entries have version numbers as Intuit's do.
//   §1  EVERY KIND OF CHANGE is listed once with its reason, and putting it back takes it off. Another account in the mapping
//       and a refund that went list nothing.
//   §2  UPDATE QUICKBOOKS shows both sides and writes one entry once. It never writes when somebody changed it there, it's on a
//       bank deposit, the books are closed, a refund of it went, it went inside a deposit, or anything moved in between. With
//       a lost answer it looks first. Nobody but an admin, and no run, changes an entry.
//   §3  DONE IN QUICKBOOKS, and gifts sent before Steward kept the date and the person.
//   §4  THE FOUR TOTALS hold every gift once and add up to the fifth, to the cent, and the panel, Finance, the connection's
//       card and each total's own rows say the same.
//   §5  CARD MONEY. Nothing goes before somebody says how it reaches the bank; their last payout, both ways.
//
// HOW IT GOES RED: docs/history/FIX-296.md. On main ef4f8ff every section fails.
// Standard scratch stack (tests/README.md). It boots its own server, so QuickBooks can be the stand-in.
"use strict";
const net = require("net"), path = require("path"), { spawn } = require("child_process");
const ORG = "org_f296match", ROOT = path.join(__dirname, "..");
(async () => {
  const { testNow } = require("./clock"), bcrypt = require("bcryptjs"), Q = require("./lib/pretendQuickBooks").pretend();
  const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
  const wait = ms => new Promise(r => setTimeout(r, ms)), until = async (fn, ms = 20000) => { for (const end = testNow() + ms; testNow() < end; await wait(60)) if (await fn()) return true; return false; };
  const books = await Q.listen(), web = await freePort();
  process.env.BASE = `http://localhost:${web}`;
  const env = { ...process.env, PORT: String(web), TEST_MODE: "1", DISABLE_BACKGROUND_TICKS: "1", SESSION_CACHE_TTL_MS: "0", SENTRY_DSN: "", JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", RESEND_API_KEY: process.env.RESEND_API_KEY || "re_dummy_local",
    STEWARD_CREDENTIAL_KEY: process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789", INTUIT_API_BASE: `http://localhost:${books}`, OAUTH_TOKEN_BASE: `http://localhost:${books}`,
    INTUIT_CLIENT_ID: "f296-fake-id", INTUIT_CLIENT_SECRET: "f296-fake-secret", INTUIT_REDIRECT_URI: "https://app.example/oauth/intuit/callback" };
  const { ok, summary, login, api, q, closeDb } = require("./helpers");
  const is = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), { got, want });
  const server = spawn(process.execPath, ["server.js"], { cwd: ROOT, env, stdio: ["ignore", "ignore", process.env.FIX296_DEBUG ? "inherit" : "ignore"] });

  const REALM = "9341450000000299", D = "2026-10-10", GEN = "81", CAMP = "82", BANK = "35", FEES = "60";
  const to = (id, x = {}) => ({ accountId: id, accountName: { 81: "Donations", 82: "Camp income", 84: "Other income" }[id], ...x });
  const mapping = (x = {}) => ({ mode: "salesreceipt", bankChosen: true, startDate: "2026-09-01", depositAccount: { id: BANK, name: "Checking" }, feeAccount: { id: FEES, name: "Fees" }, funds: { f296m_gen: to(GEN), f296m_camp: to(CAMP) }, ...x });
  const TABLES = ["books_check_rows", "books_checks", "bookkeeping_entries", "gift_refund_facts", "processor_payouts", "gift_bookkeeping_syncs", "bookkeeping_customers", "pos_sales", "fin_transactions", "thank_you_drafts", "receipts", "interactions", "gift_fund_lines", "tasks", "threads", "gifts"];
  const clear = async tables => { for (const t of tables) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {}); };
  const wipe = async () => {
    const tables = (await q("SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'")).map(r => r.t);
    for (let n = 0; n < 4; n++) { await clear(tables); if (await q("DELETE FROM orgs WHERE id=$1", [ORG]).then(() => true).catch(() => false)) return; } };
  const gift = (id, amount, x = {}) => { const r = { id, org_id: ORG, donor_id: "p296m_ada", amount, date: D, type: "check", fund_id: "f296m_gen", payment_method: "check", created_by: "system:test", created_by_name: "fix296 suite", ...x }, k = Object.keys(r);
    return q(`INSERT INTO gifts (${k}) VALUES (${k.map((_, i) => "$" + (i + 1))})`, Object.values(r)); };
  const lines = (id, parts) => Promise.all(parts.map(([f, a], i) => q("INSERT INTO gift_fund_lines (id,org_id,gift_id,fund_id,amount,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'system:test','fix296 suite')", [`${id}_l${i}`, ORG, id, f, a])));
  const set = (id, x) => q(`UPDATE gifts SET ${Object.keys(x).map((k, i) => `${k}=$${i + 2}`)} WHERE id=$1`, [id, ...Object.values(x)]);
  const person = (id, name, email) => q("INSERT INTO donors (id,org_id,name,email,person_types) VALUES ($1,$2,$3,$4,'[\"donor\"]'::jsonb)", [id, ORG, name, email]);
  const map = m => q("UPDATE bookkeeping_connections SET mapping=$2::jsonb WHERE org_id=$1", [ORG, JSON.stringify({ qbo: m })]);
  const start = async (m = mapping()) => { await clear(TABLES); Q.reset(); await q("UPDATE bookkeeping_connections SET status='active', sync_lock_until=NULL, sync_stop=NULL, last_error=NULL WHERE org_id=$1", [ORG]);
    await q("UPDATE bookkeeping_connections SET sync_fail_streak=0, sync_paused_at=NULL WHERE org_id=$1", [ORG]).catch(() => {});   // the first run ever makes these two columns (qboPause.js)
    await map(m); };
  try {
    const one = await until(() => fetch(`http://localhost:${web}/health`).then(r => r.ok).catch(() => false), 150000);
    ok("the server is up", one); if (!one) return;
    await wipe();
    await q("INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,qbo_sync_enabled) VALUES ($1,'Quarry Lane Books','quarry-lane-books-296',1,'active','team',true)", [ORG]);
    for (const [id, role] of [["admin", "admin"], ["staff", "staff"]]) await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,$5,$6)", [`u_f296m_${id}`, ORG, `${id}@f296match-fixture.org`, bcrypt.hashSync("loadtest1234", 4), `Quarry ${id}`, role]);
    await q("INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ('f296m_gen',$1,'General',false),('f296m_camp',$1,'Camp',true),('f296m_none',$1,'Garden',true)", [ORG]);
    await person("p296m_ada", "Ada Quarrymoor", "ada@f296match-fixture.org"); await person("p296m_bo", "Bo Quarrymoor", "bo@f296match-fixture.org");
    await q("INSERT INTO bookkeeping_connections (id,org_id,vendor,status,realm_id,mapping,created_by,created_by_name) VALUES ('bkc_f296m',$1,'quickbooks','active',$2,'{}'::jsonb,'system:test','fix296 suite')", [ORG, REALM]);
    const tok = await login("admin@f296match-fixture.org"), staff = await login("staff@f296match-fixture.org");
    const post = (p, body = {}, t = tok) => api("POST", p, t, body), sync = async (b = { all: true }) => (await post("/qbo/sync", b)).body || {};
    const panel = async (more = "") => (await api("GET", `/qbo/pending${more}`, tok)).body || {};
    const changed = async () => ((await panel()).changed || []).map(r => [r.giftId, r.act, r.reason]);
    const look = id => post("/qbo/changed/look", { giftId: id }).then(r => r.body), press = (id, l) => post("/qbo/changed/update", { giftId: id, token: l.token, key: l.key }).then(r => r.body);
    const cents = t => Math.round(t.TotalAmt * 100), who = t => (Q.books.Customer.find(c => c.Id === t.CustomerRef.value) || {}).DisplayName;
    const acct = l => (Q.books.Item.find(i => i.Id === l.SalesItemLineDetail.ItemRef.value) || { IncomeAccountRef: {} }).IncomeAccountRef.value;
    const there = () => Q.books.SalesReceipt.map(t => [cents(t), t.Line.map(acct).join("+"), who(t), t.TxnDate]);
    const writes = () => Q.calls.filter(c => c.kind === "SalesReceipt").length;

    // ── §1 · EVERY KIND OF CHANGE ──────────────────────────────────────────
    const KINDS = [
      ["the amount", { amount: 85 }, { amount: 100 }, /amount was \$100\.00 when it went\. QuickBooks still says \$100\.00/],
      ["the fund", { fund_id: "f296m_camp" }, { fund_id: "f296m_gen" }, /moved from General to Camp/],
      ["the date", { date: "2026-10-12" }, { date: D }, /date moved from Oct 10 to Oct 12/],
      ["the person", { donor_id: "p296m_bo" }, { donor_id: "p296m_ada" }, /Bo Quarrymoor's now\. QuickBooks has it under Ada Quarrymoor/],
      ["the kind, to stock", { type: "stock" }, { type: "check" }, /doesn't belong in QuickBooks/],
      ["the date taken off", { date: null }, { date: D }, /no date now/],
    ];
    await start(); await gift("g296m_a", 100); await gift("g296m_other", 40); await sync();
    is("§1 two gifts went, and nothing is listed as changed", [there().length, await changed()], [2, []]);
    for (const [what, x, back, says] of KINDS) {
      await set("g296m_a", x); const c = await changed();
      ok(`§1 ${what} changed: listed once, with its reason`, c.length === 1 && c[0][0] === "g296m_a" && says.test(c[0][2]), c);
      await set("g296m_a", back); is(`§1 …and put back: off the list`, await changed(), []);
    }
    await lines("g296m_a", [["f296m_gen", 60], ["f296m_camp", 40]]);
    ok("§1 split between two funds after it went: listed", /split between accounts changed/.test(((await changed())[0] || [])[2]), await changed());
    await q("DELETE FROM gift_fund_lines WHERE org_id=$1", [ORG]);
    await map(mapping({ funds: { f296m_gen: to("84"), f296m_camp: to(CAMP) } })); is("§1 another account in the mapping lists nothing", await changed(), []); await map(mapping());
    await api("PUT", "/gifts/g296m_a", tok, { amount: 90 }); is("§1 a change made on the gift's own form is listed too", (await changed()).length, 1); await set("g296m_a", { amount: 100 });
    const refund = await post("/gifts/g296m_a/refund", { amount: 20, date: "2026-10-20", reason: "asked" }); await sync();
    is("§1 a refund that went as its own receipt lists nothing", [refund.status < 300, Q.books.RefundReceipt.length, await changed()], [true, 1, []]);
    await gift("g296m_part", 100); await post("/gifts/g296m_part/refund", { amount: 30, date: "2026-10-20", reason: "asked" }); await sync();
    is("§1 refunded in part before it went: it went at what was left, and isn't listed as changed", [there().map(t => t[0]).includes(7000), await changed()], [true, []]);
    is("§1 …and no run changed an entry", Q.calls.filter(c => c.id).length, 0);

    // ── §2 · UPDATE QUICKBOOKS ─────────────────────────────────────────────
    const sent = async (id, x = {}) => { await gift(id, 100, x); await sync(); return Q.books.SalesReceipt.find(t => t.PrivateNote && t.PrivateNote.includes(id)) || Q.books.SalesReceipt[Q.books.SalesReceipt.length - 1]; };
    await start(); await sent("g296m_b"); await set("g296m_b", { amount: 85, fund_id: "f296m_camp", date: "2026-10-12", donor_id: "p296m_bo" });
    const n0 = writes(), l1 = await look("g296m_b");
    is("§2 the first press shows both sides and writes nothing", [l1.can, (l1.sides || []).map(s => [s.label, s.was, s.will, s.changed]), writes() - n0],
      [true, [["Amount", "$100.00", "$85.00", true], ["Account", "Donations", "Camp income", true], ["Date", "Oct 10", "Oct 12", true], ["Customer", "Ada Quarrymoor", "Bo Quarrymoor", true]], 0]);
    ok("§2 …and tells nobody what it keeps for itself", !("_" in l1), Object.keys(l1));
    const u1 = await press("g296m_b", l1);
    is("§2 the second press changes that one entry, and it leaves the list", [u1.updated, there(), await changed()], [true, [[8500, CAMP, "Bo Quarrymoor", "2026-10-12"]], []]);
    await sync(); is("§2 …and nothing sends it again", [there().length, writes() - n0], [1, 1]);
    is("§2 somebody who isn't an admin can't", [(await post("/qbo/changed/look", { giftId: "g296m_b" }, staff)).status, (await post("/qbo/changed/update", { giftId: "g296m_b" }, staff)).status], [403, 403]);

    const never = async (name, says, before, act = "there") => {
      await start(name.mode || mapping()); const t = await sent("g296m_c", name.gift || {}); await set("g296m_c", { amount: 85 }); if (before) await before(t);
      const w = writes(), l = await look("g296m_c");
      ok(`§2 no update when ${name.name || name}: it says so, and offers Done`, l.can === false && says.test(l.sentence) && l.done === (act === "there") && writes() === w, l);
      const forced = await press("g296m_c", { token: t ? t.SyncToken : "0", key: "x" }); ok("§2 …and pressing anyway writes nothing", !forced.updated && writes() === w, forced); };
    await never("somebody changed it there", /Somebody changed this in QuickBooks on /, t => Q.touch("SalesReceipt", t.Id, { Line: [{ ...t.Line[0], Amount: 120 }] }));
    await never("it's on a bank deposit there", /part of a bank deposit/, t => Q.books.Deposit.push({ Id: "990", TxnDate: "2026-10-14", Line: [{ Amount: 100, LinkedTxn: [{ TxnId: t.Id, TxnType: "SalesReceipt" }] }] }));
    await never("the books are closed", /books are closed through Oct 31/, () => { Q.closeDate = "2026-10-31"; });
    await never("a refund of it went", /refund of it went too/, async () => { await set("g296m_c", { amount: 100 }); await post("/gifts/g296m_c/refund", { amount: 10, date: "2026-10-20", reason: "asked" }); await sync(); await set("g296m_c", { amount: 85 }); });
    await never({ name: "it went inside a deposit", mode: mapping({ mode: "deposit" }), gift: { deposit_ref: "dep-1", deposited_on: "2026-10-12" } }, /went inside a deposit, so change its line/);

    await start(); const t2 = await sent("g296m_d"); await set("g296m_d", { amount: 85 }); let l2 = await look("g296m_d");
    Q.touch("SalesReceipt", t2.Id, { CustomerMemo: { value: "seen by the bookkeeper" } });
    const stale = await press("g296m_d", l2); is("§2 changed there between the two presses: refused, nothing overwritten", [!!stale.updated, there()[0][0]], [false, 10000]);
    l2 = await look("g296m_d"); await set("g296m_d", { amount: 70 }); is("§2 changed here between the two presses: refused, and it asks again", [!!(await press("g296m_d", l2)).updated, there()[0][0]], [false, 10000]);
    l2 = await look("g296m_d"); Q.lose.SalesReceipt = 1; const lost = await press("g296m_d", l2);
    ok("§2 the answer was lost: it says it can't tell, and stays on the list", /can't tell whether this change reached/.test(lost.sentence) && (await changed()).length === 1, [lost, await changed()]);
    const w2 = writes(), fin = await look("g296m_d"); is("§2 …the next press looks first, finds it, and sends nothing", [fin.finished, writes() - w2, there()[0][0], await changed()], [true, 0, 7000, []]);
    await set("g296m_d", { amount: 60 }); l2 = await look("g296m_d"); Q.answer.SalesReceipt = () => ({ status: 503 }); await press("g296m_d", l2); Q.answer = {};
    const again = await look("g296m_d"); if (again.can) await press("g296m_d", again); is("§2 …and when it never arrived, the same change goes once", [there(), await changed()], [[[6000, GEN, "Ada Quarrymoor", D]], []]);
    await set("g296m_d", { amount: 55 }); l2 = await look("g296m_d"); const two = await Promise.all([press("g296m_d", l2), press("g296m_d", l2)]);
    is("§2 two presses at once make one change", [two.filter(x => x.updated).length, there()[0][0], Q.books.SalesReceipt[0].SyncToken], [1, 5500, String(Number(l2.token) + 1)]);
    // A slow database giving the turn back: the press right after an answer is never told that Steward is busy.
    await q("CREATE OR REPLACE FUNCTION f296m_slow() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.3); RETURN NEW; END $$");
    await q(`CREATE OR REPLACE TRIGGER f296m_slow BEFORE UPDATE ON bookkeeping_connections FOR EACH ROW WHEN (NEW.org_id = '${ORG}' AND OLD.sync_lock_until IS NOT NULL AND NEW.sync_lock_until IS NULL) EXECUTE FUNCTION f296m_slow()`);
    const quick = []; try { for (let i = 0; i < 3; i++) quick.push((await look("g296m_d")).error || null); } finally { await q("DROP TRIGGER IF EXISTS f296m_slow ON bookkeeping_connections"); await q("DROP FUNCTION IF EXISTS f296m_slow()"); }
    is("§2 a press right after an answer finds the turn given back", quick.filter(e => e === "busy"), []);
    await set("g296m_d", { fund_id: "f296m_none" }); const need = await changed(); is("§2 moved to a fund with no account: it asks for one", [need.length, (need[0] || [])[1]], [1, "choose"]);

    // The review's first: a refund recorded while an update has no answer goes to where the gift ends up, never to where it was.
    for (const landed of [true, false]) {
      const n = landed ? "it had landed" : "it hadn't landed";
      await start(); await gift("g296m_ref", 100); await sync(); await set("g296m_ref", { fund_id: "f296m_camp", donor_id: "p296m_bo" });
      const l = await look("g296m_ref"); if (landed) Q.lose.SalesReceipt = 1; else Q.answer.SalesReceipt = () => ({ status: 503 }); await press("g296m_ref", l); Q.answer = {};
      await post("/gifts/g296m_ref/refund", { amount: 20, date: "2026-10-20", reason: "asked" }); const said = (await sync()).sentence;
      const p = await panel(), r = (p.refunds || [])[0] || {}, plan = (await post("/qbo/sync/preview", { all: true })).body || {};
      is(`§2 an update with no answer (${n}): its refund waits and says why, on the panel and in the preview`, [Q.books.RefundReceipt.length, (p.refunds || []).length, r.waits, /can't tell whether a change to this gift.*Update QuickBooks/.test(r.problem), JSON.stringify(plan).includes(r.problem), said], [0, 1, true, true, true, "Nothing could go yet. Pending says why beside each one."]);
      const again = await look("g296m_ref"); if (again.can) await press("g296m_ref", again); await sync();
      const back = Q.books.RefundReceipt.map(t => [cents(t), t.Line.map(acct).join("+"), who(t)]);
      is(`§2 …and once it's answered (${n}) the refund goes to the same account and person as the gift`, [there().map(t => t.slice(0, 3)), back, await changed()], [[[10000, CAMP, "Bo Quarrymoor"]], [[2000, CAMP, "Bo Quarrymoor"]], []]);
    }
    // Round 2: the gift itself is on no list any more, so the refund's own row has the button and counts as needing somebody.
    const GONE = {
      "refunded whole": () => post("/gifts/g296m_end/refund", { amount: 100, date: "2026-10-20", reason: "asked" }),
      "its person in the Trash": async () => { await post("/gifts/g296m_end/refund", { amount: 20, date: "2026-10-20", reason: "asked" }); await q("UPDATE donors SET deleted_at=NOW() WHERE id='p296m_ada'"); },
      "deleted, Stripe gave it all back": async () => { await q("INSERT INTO gift_refund_facts (id,org_id,gift_id,cents,refunded_on,source,created_by) VALUES ('grf_f296m',$1,'g296m_end',9000,'2026-10-20','stripe_refund','system:test')", [ORG]); await q("DELETE FROM gifts WHERE id='g296m_end'"); },
    };
    for (const [n, leave] of Object.entries(GONE)) for (const how of ["landed", "not landed", "done by hand"]) {
      await start(); await gift("g296m_end", 100); await sync(); await set("g296m_end", { fund_id: "f296m_camp", amount: n.startsWith("deleted") ? 90 : 100 });
      const l = await look("g296m_end"); if (how === "landed") Q.lose.SalesReceipt = 1; else Q.answer.SalesReceipt = () => ({ status: 503 }); await press("g296m_end", l); Q.answer = {};
      await leave(); await sync();
      const p = await panel(), r = p.refunds[0] || {}, card = JSON.stringify((((await api("GET", "/connections", tok)).body || {}).cards || []).filter(c => c.provider === "quickbooks"));
      is(`§2 no answer, then ${n} (${how}): the refund's row has the button, the connection's card counts it, and nothing says to void it`, [card.includes("1 refund needs you"), p.changed.length, p.refunds.length, r.update, r.giftId, p.voided.length, Q.books.RefundReceipt.length], [true, 0, 1, true, "g296m_end", 0, 0]);
      if (how === "done by hand") { Q.touch("SalesReceipt", Q.books.SalesReceipt[0].Id, { CustomerMemo: { value: "x" } }); const no = await look("g296m_end"); ok(`§2 …somebody was there (${n}): it offers Done`, no.can === false && no.done === true, no); await post("/qbo/changed/done", { giftId: "g296m_end" }); }
      else { const again = await look("g296m_end"); if (again.can) await press("g296m_end", again); }
      await sync(); const after = await panel(), whole = n === "its person in the Trash" ? 2000 : n.startsWith("deleted") ? 9000 : 10000;
      is(`§2 …and answered (${n}, ${how}), the refund goes once, to the gift's account, and nothing is left to do`, [Q.books.RefundReceipt.map(t => [cents(t), t.Line.map(acct).join("+")]), after.refunds.length, after.changed.length, after.voided.length], [[[whole, CAMP]], 0, 0, 0]);
      await q("UPDATE donors SET deleted_at=NULL WHERE org_id=$1", [ORG]);
    }
    const PO = require("../server/qbo/payouts"), wq = { pi: "pi_w", cents: 2000, key: "k", id: "refund:k", giftId: "g", lines: [], waits: "It waits." };
    const money = { payouts: new Map([["po_w", { ref: "po_w", bankCents: 100, day: D, lines: [{ id: "x", kind: "refund", gross: -2000, fee: 0, net: -2000, pi: "pi_w" }] }]]), refundsByGift: new Map(), waiting: [wq], stripeOn: true };
    is("§2 …and no deposit takes that refund either, whatever payout it came out of", [PO.assemble({ ref: "po_w", gifts: [], money, map: {}, lines: new Map(), landingFor: null }).sentence, PO.groupsOf([], money).groups.size, PO.groupsOf([], money).alone[0].waits], ["It waits.", 0, "It waits."]);

    // ── §3 · DONE IN QUICKBOOKS, AND OLDER ROWS ────────────────────────────
    await start(mapping({ mode: "deposit" })); await gift("g296m_e", 100, { deposit_ref: "dep-2", deposited_on: "2026-10-12" }); await sync(); await set("g296m_e", { amount: 85 });
    const before = await changed(), done = await post("/qbo/changed/done", { giftId: "g296m_e" });
    is("§3 a gift inside a deposit, changed there by hand and marked done: off the list, and Steward sent nothing", [before.length, done.status, await changed(), Q.calls.filter(c => c.id).length], [1, 200, [], 0]);
    const [by] = await q("SELECT change_done_by, change_done_by_name, amount_cents FROM gift_bookkeeping_syncs WHERE gift_id='g296m_e'"); is("§3 …with who said so, and what is there now", [by.change_done_by, by.change_done_by_name, Number(by.amount_cents)], ["u_f296m_admin", "Quarry admin", 8500]);
    await set("g296m_e", { amount: 90 }); is("§3 …and changed again, it is listed again", (await changed()).length, 1);
    await start(); await gift("g296m_f1", 100); await gift("g296m_f2", 100); await sync();
    await q("UPDATE gift_bookkeeping_syncs SET sent_key=NULL, sent_donor_id=NULL, sent_customer=NULL, sent_on=NULL, customer_id=NULL, sent_lines=(SELECT jsonb_agg(l - 'fundId' - 'fundName' - 'campaignId' - 'said') FROM jsonb_array_elements(sent_lines) l) WHERE org_id=$1", [ORG]);
    await set("g296m_f2", { date: "2026-10-25" });
    const guess = await changed(), unread = (await panel()).unread, r3 = await post("/qbo/changed/read"), known = await changed();
    is("§3 sent before Steward kept the date: nothing is guessed, and once read from QuickBooks only the one that moved is listed", [guess, unread, r3.body.left, known.map(c => c[0]), (await panel()).unread], [[], 2, 0, ["g296m_f2"], 0]);

    // The review's second: it's Bo's now, Bo was never a customer there, and that customer is known to be Ada's.
    await start(); await gift("g296m_f3", 100); await sync();
    await q("UPDATE gift_bookkeeping_syncs SET sent_key=NULL, sent_donor_id=NULL, sent_customer=NULL, sent_on=NULL, customer_id=NULL WHERE org_id=$1", [ORG]);
    await set("g296m_f3", { donor_id: "p296m_bo" }); await post("/qbo/changed/read"); const moved = await changed(), lb = await look("g296m_f3"), upd = await press("g296m_f3", lb);
    is("§3 …and one given to somebody QuickBooks never had is listed, and goes to them", [moved.map(c => c.slice(0, 2)), /Ada Quarrymoor/.test((moved[0] || [])[2]), upd.updated, there().map(t => t[2]), await changed()], [[["g296m_f3", "update"]], true, true, ["Bo Quarrymoor"], []]);

    // ── §4 · THE FOUR TOTALS ───────────────────────────────────────────────
    await start(); const has = { in: ["s1", 11], ref: ["s2", 100], edit: ["s3", 30], wait: ["w1", 13.07], split: ["w2", 17], nofund: ["n1", 19, { fund_id: "f296m_none" }], stock: ["x1", 23, { type: "stock" }], undated: ["x2", 29, { date: null }], skip: ["x3", 31], old: ["x4", 500, { date: "2026-08-01" }], read: ["x5", 37, { read_from_vendor: "quickbooks" }] };
    for (const k of ["in", "ref", "edit"]) await gift(`g296m_${has[k][0]}`, has[k][1]); await sync();
    await post("/gifts/g296m_s2/refund", { amount: 25, date: "2026-10-20", reason: "asked" }); await sync(); await set("g296m_s3", { amount: 33 });
    for (const k of ["wait", "split", "nofund", "stock", "undated", "skip", "old", "read"]) await gift(`g296m_${has[k][0]}`, has[k][1], has[k][2]); await lines("g296m_w2", [["f296m_gen", 10], ["f296m_camp", 7]]);
    await gift("g296m_u1", 41); Q.answer.SalesReceipt = b => (/u1/.test(b.PrivateNote + b.DocNumber) ? { status: 400, body: { Fault: { type: "ValidationFault", Error: [{ code: "2020", Message: "Required param missing" }] } } } : null);
    await sync({ giftIds: ["g296m_u1"] }); Q.answer = {}; await post("/qbo/skip", { giftIds: ["g296m_x3"] });
    const p4 = await panel(), st = p4.standing || { figures: [], all: {} }, tot = Object.fromEntries(st.figures.map(f => [f.key, [f.count, f.cents]]));
    is("§4 every kind of gift is in one total", tot, { in: [2, 8600], waiting: [2, 3007], needs: [3, 9300], not: [4, 12000] });
    is("§4 …and the four add up to the fifth", [st.figures.reduce((n, f) => n + f.cents, 0), st.figures.reduce((n, f) => n + f.count, 0)], [st.all.cents, st.all.count]);
    ok("§4 the sentence names the day and the gift with no date", /^Every gift since Sep 1, 2026, and 1 with no date, is in one of these four/.test(st.sentence), st.sentence);
    const opened = {}; for (const f of [...st.figures, st.all]) { const r = await api("GET", `/figures/${f.source.key}/rows?bucket=${f.source.params.bucket}`, tok); const rs = (r.body || {}).rows || []; opened[f.key] = [rs.length, Math.round(rs.reduce((n, x) => n + x.amount * 100, 0))]; }
    is("§4 each total opens the gifts in it", opened, { ...tot, all: [st.all.count, st.all.cents] });
    ok("§4 every row that needs somebody has its reason and its button", p4.rows.filter(r => r.needs).length === 2 && p4.rows.filter(r => r.needs).every(r => r.reason) && p4.changed.length === 1, p4.rows);
    const flow = (((await api("GET", "/connections", tok)).body || {}).cards || []).filter(c => c.provider === "quickbooks").map(c => c.flow || {})[0] || {};
    is("§4 the connection's card, which Home and Finance read too, says the same numbers", [flow.head || flow.sentence, flow.state, (flow.parts || []).filter(p => p.figure).map(p => p.figure.source)], ["2 gifts ($30.07) waiting. 3 gifts ($93.00) need you.", "needs_you", [{ key: "qbo-standing", params: { bucket: "waiting" } }, { key: "qbo-standing", params: { bucket: "needs" } }]]);
    await start(); for (let i = 0; i < 60; i++) await gift(`g296m_m${i}`, 1, { fund_id: "f296m_none" });
    const few = await panel(), all4 = await panel(`?show=${few.more}`); is("§4 fifty, and then the rest", [few.rows.length, few.more, all4.rows.length, all4.more], [50, 100, 60, null]);

    // ── §5 · CARD MONEY ────────────────────────────────────────────────────
    await start(mapping({ mode: undefined, bankChosen: undefined })); await gift("g296m_p1", 100, { type: "online", payment_method: "Card", stripe_payment_id: "pi_m1", processor_fee_amount: 3.2 }); await gift("g296m_p2", 60, { type: "online", payment_method: "Card", stripe_payment_id: "pi_m2", processor_fee_amount: 2.54 });
    const card5 = (await api("GET", "/qbo", tok)).body, no5 = await sync();
    is("§5 nothing was ever sent: it asks how card money reaches the bank, and nothing goes before that", [card5.askBank, no5.error, there().length], [true, "needs_bank_choice", 0]);
    await q("INSERT INTO processor_payouts (id,org_id,provider,payout_ref,amount_cents,arrived_on,lines,created_by,created_by_name) VALUES ('ppo_296m',$1,'stripe','po_296m',14426,'2026-10-12',$2::jsonb,'system:test','fix296 suite')", [ORG, JSON.stringify([
      { id: "l1", kind: "charge", gross: 10000, fee: 320, net: 9680, pi: "pi_m1" }, { id: "l2", kind: "charge", gross: 6000, fee: 254, net: 5746, pi: "pi_m2" }, { id: "l3", kind: "refund", gross: -1000, fee: 0, net: -1000, pi: "pi_m1" }])]);
    const ch = ((await post("/qbo/bank-choice")).body || {}).payout || { rows: [], says: {} };
    is("§5 their last payout, both ways: only the deposit is what the bank says", [ch.bank, ch.says, ch.rows.map(r => r.label)], ["$144.26", { deposit: "$144.26", receipts: "$150.00" }, ["Gifts", "Refund", "Stripe fees"]]);
    for (const r of ch.rows) { const f = r.deposit.figure, got = (await api("GET", `/figures/${f.source.key}/rows?payout=${f.source.params.payout}&part=${f.source.params.part}`, tok)).body || {}; is(`§5 ${r.label} opens its lines`, Math.round((got.rows || []).reduce((n, x) => n + x.amount * 100, 0)), f.cents); }
    const auto = await api("PUT", "/qbo/auto-sync", tok, { on: true }); is("§5 auto-sync can't be turned on before it either", auto.status, 409);
    const save = m => api("PUT", "/qbo/mapping", tok, { ...mapping(), ...m });
    await save({ mode: "salesreceipt", bankChosen: true }); const plan = (await post("/qbo/sync/preview", { all: true })).body || {};
    ok("§5 as sales receipts, the fees that don't go are named before sending", /\$5\.74 in fees on these gifts isn't sent/.test(plan.feesNote || ""), plan.feesNote);
    await save({ mode: "deposit", feeAccount: null, bankChosen: true }); const gap = await sync(); ok("§5 as deposits, a fees account is needed first", gap.error === "needs_mapping" && /fee/i.test(gap.sentence), gap);
    await save({ mode: "deposit", bankChosen: true }); await gift("g296m_pback", -10, { type: "refund", refund_of: "g296m_p1", date: "2026-10-11" }); await gift("g296m_ck", 150); const waits = (await panel()).waitsFor || [];
    ok("§5 as deposits, a check says it waits for its deposit in Finance", waits.some(w => /1 gift \(\$150\.00\) goes when you record its deposit in Finance/.test(w.sentence)), waits);
    Q.reset(); await sync(); is("§5 …and the entry in QuickBooks is what reached the bank", Q.books.Deposit.map(t => Math.round(t.Line.reduce((n, l) => n + l.Amount * 100, 0))), [14426]);
    is("§5 once something went, the question isn't asked again", (await api("GET", "/qbo", tok)).body.askBank, false);
    is("no request went without its number", Q.calls.filter(c => c.kind && !c.rid && c.method === "POST").length, 0);
  } catch (e) { ok("the suite ran to the end", false, e.stack); }
  finally { await wipe().catch(() => {}); server.kill(); await Q.close(); await closeDb(); }
  summary();
})();
