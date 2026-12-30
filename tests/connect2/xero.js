// tests/connect2/xero.js, CONNECT-2 Part 3. A GIFT GOES TO XERO ONCE, AND
// ONLY WHEN EVERY PLACE IT COULD LAND HAS BEEN CHOSEN.
//
// Run by tests/connect2-sources.test.js, or alone. Against a stand-in for
// Xero's accounting API (nobody real is contacted; XERO_API_BASE points the
// server at XERO_MOCK_PORT, which tests/shard.sh already sets per shard).
//
// WHAT IS ASSERTED:
//   §X1 with a fund unmapped, Sync is refused, auto-sync cannot be turned on,
//       and Xero receives NO request at all
//   §X2 "Read from Xero" returns the organisation's name and its accounts
//   §X3 every fund mapped: one Sync sends exactly ONE RECEIVE bank
//       transaction, gross on the fund's account, the fee as a negative line,
//       into the chosen bank account, with an Idempotency-Key and the tenant
//   §X4 Sync again sends nothing new, and the gift says it is already there
//   §X5 the old deposit-per-payout send still refuses for Xero
//   §X6 FIX-317: Xero's answer is lost, and the gift is still there once. The
//       stand-in forgets an Idempotency-Key 6 minutes after its first call,
//       refuses a key that comes with another entry, and answers a search by
//       Reference, as Xero's guide says Xero does.
//
// HOW IT WOULD GO RED: drop the mapping-gap refusal in xeroSync.syncGifts
// (§X1 sees a request), or the claim row (§X4 sees a second transaction).
// Proven able to fail (2026-10-11): with the mapping-gap refusal removed, the
// claim bypassed and Pending's sent-gift filter removed, §X1, §X3 and §X4 went
// red (three BankTransactions PUT for one gift); restored, 22 of 22.
// §X6 (2026-12-30): on main ef4f8ffe 34 of its 40 checks go red. Planted in the fix:
// the look skipped (`claimed.open` never true) 30 of the 40 go red.

const http = require("http");
const bcrypt = require("bcryptjs");
const { ok, login, api, q } = require("../helpers");
const { testNow } = require("../clock");

const ORG = "org_c2xero", ADMIN = "c2xero-admin@c2xero-fixture.org";
const CONN = "bkc_c2xero", TENANT = "c2xero-tenant-0001";
const PORT = Number(process.env.XERO_MOCK_PORT || 5633);

const store = { requests: [], txns: [] };
// How the stand-in behaves next. `lose`: "502" saves the entry and answers 502, "cut" saves it and the answer is cut off, "never"
// saves nothing and answers 502. `deaf`: a search gets this status. `later`: its own clock, moved on. `blind`: it ignores the search.
// `bad`: searches for these gifts always get a 500.
const mood = { lose: null, deaf: 0, later: 0, blind: false, bad: [] };
const keys = new Map(), KEY_MS = 6 * 60000;
function put(raw, key, res) {
  const at = testNow() + mood.later, old = keys.get(key);
  if (old && at < old.until) {
    if (old.raw !== raw) { res.statusCode = 400; return res.end(JSON.stringify({ Title: "IdempotencyKeyError", Detail: "The Idempotency-Key was used with a different request." })); }
    return res.end(old.answer);
  }
  const lose = mood.lose; mood.lose = null;
  if (lose === "never") { res.statusCode = 502; return res.end("{}"); }
  let body = {}; try { body = JSON.parse(raw || "{}"); } catch { /* asserted below */ }
  const t = { ...(body.BankTransactions || [])[0], BankTransactionID: "bt-" + (store.txns.length + 1), Status: "AUTHORISED" };
  store.txns.push(t);
  const answer = JSON.stringify({ Status: "OK", BankTransactions: [t] });
  keys.set(key, { raw, answer, until: at + KEY_MS });
  if (lose === "502") { res.statusCode = 502; return res.end("{}"); }
  res.end(lose === "cut" ? answer.slice(0, 40) : answer);
}
function search(url, res) {
  if (mood.deaf) { res.statusCode = mood.deaf; return res.end("{}"); }
  const m = /Reference=="([^"]*)"/.exec(url.searchParams.get("where") || "");
  if (m && mood.bad.includes(m[1])) { res.statusCode = 500; return res.end("{}"); }
  res.end(JSON.stringify({ BankTransactions: store.txns.filter(t => mood.blind || !m || t.Reference === m[1]) }));
}
function startStub() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      let b = ""; req.on("data", c => b += c);
      req.on("end", () => {
        const path = new URL(req.url, "http://x").pathname.replace(/^\/api\.xro\/2\.0/, "");
        store.requests.push({ method: req.method, path, tenant: req.headers["xero-tenant-id"] || null,
                              key: req.headers["idempotency-key"] || null });
        res.setHeader("Content-Type", "application/json");
        if (req.method === "GET" && path === "/Organisation")
          return res.end(JSON.stringify({ Organisations: [{ Name: "C2 Xero Demo Company", OrganisationID: "org-x-1" }] }));
        if (req.method === "GET" && path === "/Accounts")
          return res.end(JSON.stringify({ Accounts: [
            { AccountID: "acc-bank", Code: null, Name: "Business Bank Account", Type: "BANK", Class: "ASSET", Status: "ACTIVE" },
            { AccountID: "acc-200", Code: "200", Name: "Donations", Type: "REVENUE", Class: "REVENUE", Status: "ACTIVE" },
            { AccountID: "acc-210", Code: "210", Name: "Capital gifts", Type: "OTHERINCOME", Class: "REVENUE", Status: "ACTIVE" },
            { AccountID: "acc-404", Code: "404", Name: "Bank fees", Type: "EXPENSE", Class: "EXPENSE", Status: "ACTIVE" }] }));
        if (req.method === "PUT" && path === "/BankTransactions") {
          return put(b, req.headers["idempotency-key"], res);
        }
        if (req.method === "GET" && path === "/BankTransactions") return search(new URL(req.url, "http://x"), res);
        res.statusCode = 404; res.end(JSON.stringify({ Message: "not in the stand-in" }));
      });
    });
    srv.on("error", () => resolve(null));
    srv.listen(PORT, () => resolve(srv));
  });
}

async function clean() {
  for (const t of ["gift_bookkeeping_syncs", "bookkeeping_deposits", "gifts", "donors", "fin_transactions", "budgets",
                   "accounts", "fin_funds", "bookkeeping_connections", "users"])
    await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).catch(() => {});
}

// ── §X6 · FIX-317 ──
async function lostAnswers(tok) {
  const LOOKS = "Xero did not answer cleanly, so Steward cannot tell whether it arrived. Sync looks for it in Xero first, and sends it only if it is not there.";
  const CANT = "Steward cannot tell whether this gift reached Xero, and could not look just now. Nothing was sent. Press Sync again later.";
  const MANY = "Xero has more than one entry for this gift. Open them there, delete the extra, then press Sync. Nothing was sent.";
  let n = 0;
  // Each case has its own $100 gift with a $3.20 fee, and is over before the next: the last one is taken off the list.
  const gift = async ({ beside = false } = {}) => {
    if (!beside) {
      await q(`DELETE FROM gift_bookkeeping_syncs WHERE org_id=$1`, [ORG]); await q(`DELETE FROM gifts WHERE org_id=$1`, [ORG]);
      Object.assign(mood, { lose: null, deaf: 0, later: 0, blind: false, bad: [] }); keys.clear();
    }
    const id = `g_c2x_lost_${++n}`;
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,fund_id,payment_method,processor_fee_amount) VALUES ($1,$2,'d_c2x_ruth',100,'2026-10-07','online','fnd_c2x_gen','card',3.20)`, [id, ORG]);
    return id;
  };
  const inXero = id => store.txns.filter(t => t.Reference === id && t.Status !== "DELETED");
  const dollarsIn = id => inXero(id).reduce((t, x) => t + x.LineItems[0].UnitAmount, 0);
  const sync = async () => (await api("POST", "/xero/sync", tok, { all: true })).body || {};
  const said = (r, id) => ((r.results || []).find(x => x.giftId === id) || {}).sentence;
  const panel = async () => (await api("GET", "/xero", tok)).body || {};
  const row = async id => (await q(`SELECT status, error_code, amount_cents::int AS cents, qbo_id FROM gift_bookkeeping_syncs WHERE org_id=$1 AND gift_id=$2`, [ORG, id]))[0] || {};
  // The last try was this many minutes ago, for Steward and for Xero.
  const later = async min => { mood.later += min * 60000; await q(`UPDATE gift_bookkeeping_syncs SET updated_at=updated_at - make_interval(mins => $2) WHERE org_id=$1`, [ORG, min]); };
  const puts = () => store.requests.filter(r => r.method === "PUT").length;

  let id = await gift(), r, p;
  mood.lose = "502"; r = await sync();
  ok("§X6 a lost answer says Steward looks first", said(r, id) === LOOKS && r.synced === 0, r);
  p = await panel();
  ok("§X6 …and the gift waits in Pending with that sentence", p.pending?.count === 1 && p.pending.rows[0].problem === LOOKS, p.pending);
  let before = puts(); r = await sync();
  ok("§X6 Sync within the minute sends nothing, and says when to press it", puts() === before && /press Sync again in a minute/.test(r.sentence || "") && r.synced === 0, r);
  await later(2); r = await sync();
  ok("§X6 two minutes later: one entry", inXero(id).length === 1 && r.found === 1, { r, n: inXero(id).length });

  id = await gift(); mood.lose = "502"; await sync(); await later(7); before = puts(); r = await sync();
  ok("§X6 seven minutes later: one entry, and nothing was sent", inXero(id).length === 1 && puts() === before, { r, $: dollarsIn(id) });
  ok("§X6 …said as already there, never as sent", r.synced === 0 && r.found === 1 && /^1 was already there/.test(r.sentence || "") && said(r, id) === "It had reached Xero already, so it was not sent again.", r);
  p = await panel();
  ok("§X6 …counted once at $100, nothing pending, nothing to fix", p.sent?.gifts === 1 && p.sent?.cents === 10000 && p.pending?.count === 0 && !p.lastError, { sent: p.sent, e: p.lastError });
  r = await sync();
  ok("§X6 …and another Sync finds nothing waiting", puts() === before && r.found === 0 && r.synced === 0, r);

  id = await gift(); mood.lose = "cut"; await sync(); await later(7); await sync();
  ok("§X6 an answer cut off on the way is a lost answer too: one entry", inXero(id).length === 1, dollarsIn(id));

  id = await gift(); mood.lose = "502"; await api("POST", "/xero/auto-sync/run", tok); await later(60);
  r = (await api("POST", "/xero/auto-sync/run", tok)).body || {};
  ok("§X6 auto-sync, the next hour: one entry, and its log says so", inXero(id).length === 1 && r.summary === "Xero auto-sync sent 0 and left 0 in Pending. 1 was already there.", { r, $: dollarsIn(id) });

  id = await gift(); mood.lose = "502"; await sync(); await q(`UPDATE gifts SET amount=150 WHERE id=$1`, [id]);
  await later(2); r = await sync(); const first = said(r, id); await later(5); await sync();
  const OTHER = "It had reached Xero already as $100.00, and the gift is $150.00 now. Change the entry in Xero; Steward did not send a second one.";
  ok("§X6 a gift corrected to $150 in between: one entry, $100", inXero(id).length === 1 && dollarsIn(id) === 100, dollarsIn(id));
  ok("§X6 …the sentence names both amounts", first === OTHER, first);
  p = await panel();
  ok("§X6 …and it is still said after the page is closed, with Xero's amount counted", (p.lastError || "").includes(`Ruth Okafor's gift of Oct 7, 2026: ${OTHER}`) && p.sent?.cents === 10000, { e: p.lastError, sent: p.sent });
  inXero(id)[0].LineItems[0].UnitAmount = 150; before = puts(); r = await sync(); p = await panel();
  ok("§X6 …until the entry is changed in Xero and Sync reads it", !p.lastError && p.sent?.cents === 15000 && puts() === before, { e: p.lastError, sent: p.sent });

  id = await gift(); mood.lose = "502"; await sync(); await q(`UPDATE gifts SET amount=150 WHERE id=$1`, [id]); await later(2); await sync();
  inXero(id)[0].Status = "DELETED"; before = puts(); await sync(); p = await panel();
  ok("§X6 …or is deleted there: Steward doesn't put it back, or say $150 went", !p.lastError && p.sent?.cents === 10000 && puts() === before, { e: p.lastError, sent: p.sent });

  id = await gift(); await sync();
  await q(`UPDATE gift_bookkeeping_syncs SET status='sending', qbo_id=NULL, request_id=NULL WHERE org_id=$1`, [ORG]); await later(11);
  p = await panel();
  ok("§X6 the server stopped before writing it down: Pending says so", p.pending?.rows?.[0]?.problem === LOOKS, p.pending);
  await sync();
  ok("§X6 …and Sync leaves one entry, sent", inXero(id).length === 1 && (await row(id)).status === "synced", dollarsIn(id));

  for (const status of [503, 429]) {
    id = await gift(); mood.lose = "502"; await sync(); await later(7); mood.deaf = status; before = puts(); r = await sync();
    ok(`§X6 Xero can't be asked (${status}): nothing is sent, and it says so`, puts() === before && inXero(id).length === 1 && said(r, id) === CANT && (await panel()).pending?.rows?.[0]?.problem === CANT, r);
    mood.deaf = 0; r = await sync();
    ok(`§X6 …and once it answers, it is found`, r.found === 1 && inXero(id).length === 1, r);
  }
  id = await gift(); mood.lose = "never"; await sync(); await later(7); mood.blind = true; before = puts(); r = await sync();
  ok("§X6 an answer that isn't about this gift proves nothing: nothing is sent", puts() === before && said(r, id) === CANT, r);

  id = await gift(); mood.lose = "502"; await sync(); store.txns.push({ ...inXero(id)[0], BankTransactionID: "bt-by-hand" }); await later(7); before = puts(); r = await sync();
  ok("§X6 two there already: nothing is sent, and a person looks", puts() === before && said(r, id) === MANY && (await row(id)).status === "failed", r);
  inXero(id)[1].Status = "DELETED"; r = await sync();
  ok("§X6 …and with the extra deleted, the other is this gift's", r.found === 1 && inXero(id).length === 1 && puts() === before, r);

  id = await gift(); mood.lose = "502"; await sync(); await later(7);
  const map = (await panel()).mapping;
  await api("PUT", "/xero/mapping", tok, { ...map, funds: { fnd_c2x_bld: map.funds.fnd_c2x_bld } }); await sync();
  await api("PUT", "/xero/mapping", tok, map); r = await sync();
  ok("§X6 a fund unmapped in between doesn't hide the lost answer: one entry", inXero(id).length === 1 && r.found === 1, { r, $: dollarsIn(id) });

  // Rows as main left them. It took a 200 cut off (200), a 200 with no entry (400) and a 408 for refusals, and after a lost answer
  // the next try's 429, 401, 403, 400 or refused sign-in was written over it. It kept the key of the try each time.
  for (const code of ["200", "400", "408", "429", "401", "403", "auth"]) {
    id = await gift(); mood.lose = "502"; await sync();
    await q(`UPDATE gift_bookkeeping_syncs SET error_code=$2, error='Xero would not take it.' WHERE org_id=$1 AND request_id IS NOT NULL`, [ORG, code]);
    await later(7); before = puts(); r = await sync();
    ok(`§X6 a lost answer an older build filed as ${code}: one entry, found`, (await row(id)).error_code == null && inXero(id).length === 1 && r.found === 1 && puts() === before, { r, $: dollarsIn(id) });
  }

  // One gift whose search always fails is set aside; the others are still found. Two in a row, and the run stops asking.
  const looks = () => store.requests.filter(x => x.method === "GET").length;
  const ids = [await gift(), await gift({ beside: true }), await gift({ beside: true })]; mood.bad = [ids[0]];
  for (const x of ids) { mood.lose = "502"; await api("POST", "/xero/sync", tok, { giftIds: [x] }); }
  await later(7); before = puts(); r = await sync();
  ok("§X6 a gift Xero can't search for doesn't hold the others: they are found, it waits", r.found === 2 && said(r, ids[0]) === CANT && ids.every(x => inXero(x).length === 1) && puts() === before, r);
  mood.bad = ids; await q(`UPDATE gift_bookkeeping_syncs SET status='failed', error_code='outcome_unknown', qbo_id=NULL WHERE org_id=$1`, [ORG]); await later(7);
  let asked = looks(); r = await sync();
  ok("§X6 …two of them in a row, and the run stops asking", looks() === asked + 2 && ids.every(x => said(r, x) === CANT) && puts() === before, { r, asked: looks() - asked });
  mood.bad = []; mood.deaf = 429; asked = looks(); r = await sync();
  ok("§X6 …and too many calls stops it at once", looks() === asked + 1 && r.found === 0 && puts() === before, { r, asked: looks() - asked });
  mood.deaf = 0; await sync(); await q(`UPDATE gifts SET amount=150 WHERE org_id=$1`, [ORG]);
  await q(`UPDATE gift_bookkeeping_syncs SET error_code='amount_differs' WHERE org_id=$1`, [ORG]);
  for (const x of ids) inXero(x)[0].LineItems[0].UnitAmount = 150;
  mood.bad = [ids[0]]; await sync(); p = await panel();
  ok("§X6 …nor does it hold the amounts of the others", p.sent?.cents === 40000 && /^Ruth Okafor's gift/.test(p.lastError || "") && !/more gift/.test(p.lastError), { e: p.lastError, sent: p.sent });

  // Controls: what isn't in Xero still goes, once.
  id = await gift(); mood.lose = "never"; await sync(); await q(`UPDATE gift_bookkeeping_syncs SET error_code='400' WHERE org_id=$1`, [ORG]); await later(7); r = await sync();
  ok("§X6 an older build's plain refusal: sent once", inXero(id).length === 1 && r.synced === 1, r);
  id = await gift(); mood.lose = "never"; await sync(); await later(7); r = await sync(); await sync();
  ok("§X6 it never arrived: sent once, and said as sent", inXero(id).length === 1 && r.synced === 1 && /^1 sent to Xero/.test(r.sentence || ""), r);
  id = await gift(); mood.lose = "502"; await sync(); inXero(id)[0].Status = "DELETED"; await later(7); r = await sync();
  ok("§X6 its entry was deleted in Xero: sent once", inXero(id).length === 1 && r.synced === 1, r);
  id = await gift(); before = store.requests.length; r = await sync();
  ok("§X6 a plain send asks Xero nothing first", r.synced === 1 && store.requests.length === before + 1, store.requests.slice(before));
}

async function run() {
  console.log("CONNECT-2 Xero: one bank transaction per gift, once, and only when every fund is mapped\n");
  const stub = await startStub();
  ok("§X0 the Xero stand-in is listening (without it this file proves nothing)", !!stub, PORT);
  await clean();
  try {
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan)
             VALUES ($1,'C2 Xero','c2xero',1,'active','team')`, [ORG]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_c2xero',$1,$2,$3,'C2 Xero Admin','admin')`,
      [ORG, ADMIN, bcrypt.hashSync("loadtest1234", 10)]);
    await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ('fnd_c2x_gen',$1,'General Operating',false),
                                                                     ('fnd_c2x_bld',$1,'Building Fund',true)`, [ORG]);
    await q(`INSERT INTO donors (id,org_id,name,email) VALUES ('d_c2x_ruth',$1,'Ruth Okafor','ruth@c2xero-fixture.org')`, [ORG]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,fund_id,payment_method,processor_fee_amount)
             VALUES ('g_c2x_one',$1,'d_c2x_ruth',100,'2026-10-05','online','fnd_c2x_gen','card',3.20)`, [ORG]);
    // FIX-70 item 5: a $9,999,999 gift nobody has confirmed. "One Sync sends one" and "nothing pending" below go red if it is sent.
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,fund_id,payment_method,amount_asked_at)
             VALUES ('g_c2x_unsure',$1,'d_c2x_ruth',9999999,'2026-10-06','one-time','fnd_c2x_gen','check',NOW())`, [ORG]);
    await q(`INSERT INTO bookkeeping_connections (id,org_id,vendor,status,realm_id,mapping,created_by,created_by_name)
             VALUES ($1,$2,'xero','active',$3,'{}'::jsonb,'system:test','connect2 xero')`, [CONN, ORG, TENANT]);
    const tok = await login(ADMIN);

    // §X1
    const half = await api("PUT", "/xero/mapping", tok, { startDate: "2026-10-01",
      bankAccount: { id: "acc-bank", name: "Business Bank Account" }, feeAccount: { code: "404", name: "Bank fees" },
      funds: { fnd_c2x_gen: { code: "200", name: "Donations" } } });
    ok("§X1 a half mapping saves", half.status === 200 && half.body?.mappingReady === false, half.body);
    const on = await api("PUT", "/xero/auto-sync", tok, { on: true });
    ok("§X1 auto-sync cannot be turned on while a fund is unmapped",
       on.status === 409 && /Building Fund/.test(on.body?.sentence || ""), on.body);
    const n0 = store.requests.length;
    const tick = await api("POST", "/xero/auto-sync/run", tok);
    ok("§X1 the auto-sync tick's door answers and sends nothing", tick.status === 200 && store.requests.length === n0, tick.body);
    const [{ xero_auto_sync }] = await q(`SELECT xero_auto_sync FROM orgs WHERE id=$1`, [ORG]);
    ok("§X1 auto-sync is still off", xero_auto_sync === false);
    // Remove the bank account too: then not even a press can send.
    await api("PUT", "/xero/mapping", tok, { startDate: "2026-10-01", funds: { fnd_c2x_gen: { code: "200", name: "Donations" } } });
    const s1 = await api("POST", "/xero/sync", tok, { all: true });
    ok("§X1 Sync with no bank account is refused", s1.status === 409 && s1.body?.error === "needs_mapping", s1.body);
    ok("§X1 …and Xero received no request at all", store.requests.length === n0, store.requests.slice(n0));

    // §X2
    const pv = await api("POST", "/xero/preview", tok);
    ok("§X2 Read from Xero names the organisation", pv.status === 200 && pv.body?.organisation?.name === "C2 Xero Demo Company", pv.body);
    ok("§X2 …and lists income and bank accounts", (pv.body?.income || []).length === 2 && (pv.body?.bank || []).length === 1, pv.body);
    ok("§X2 …reading only (two GETs, nothing written to Xero)",
       store.requests.slice(n0).every(r => r.method === "GET") && store.txns.length === 0, store.requests.slice(n0));

    // §X3
    const full = await api("PUT", "/xero/mapping", tok, { startDate: "2026-10-01",
      bankAccount: { id: "acc-bank", name: "Business Bank Account" }, feeAccount: { code: "404", name: "Bank fees" },
      funds: { fnd_c2x_gen: { code: "200", name: "Donations" }, fnd_c2x_bld: { code: "210", name: "Capital gifts" },
               __none: { code: "200", name: "Donations" } } });
    ok("§X3 the full mapping is ready", full.status === 200 && full.body?.mappingReady === true, full.body);
    const s3 = await api("POST", "/xero/sync", tok, { all: true });
    ok("§X3 one Sync sends one", s3.status === 200 && s3.body?.synced === 1 && store.txns.length === 1, s3.body);
    const t = store.txns[0] || {};
    const put = store.requests.find(r => r.method === "PUT") || {};
    ok("§X3 it is a RECEIVE bank transaction into the chosen bank account",
       t.Type === "RECEIVE" && t.BankAccount?.AccountID === "acc-bank" && t.Date === "2026-10-05", t);
    ok("§X3 gross on the fund's account, the fee as a negative line",
       t.LineItems?.length === 2 && t.LineItems[0].AccountCode === "200" && t.LineItems[0].UnitAmount === 100
       && t.LineItems[1].AccountCode === "404" && t.LineItems[1].UnitAmount === -3.2, t.LineItems);
    ok("§X3 donor names stay out of Xero unless the org turned them on",
       t.Contact?.Name === "Donations via Steward" && !/Ruth/.test(JSON.stringify(t)), t.Contact);
    ok("§X3 the request carries the tenant and an Idempotency-Key", put.tenant === TENANT && /^stw-xero-/.test(put.key || ""), put);
    const g3 = await api("GET", "/xero", tok);
    ok("§X3 the panel counts 1 sent, $100, and nothing pending",
       g3.body?.sent?.gifts === 1 && g3.body?.sent?.cents === 10000 && g3.body?.pending?.count === 0, g3.body?.sent);
    const cons = await api("GET", "/connections", tok);
    const card = (cons.body?.cards || []).find(c => c.provider === "xero");
    ok("§X3 the Connections card reads the same one", card && card.connected === true && card.deposits30 === 1 && card.deposits30Cents === 10000, card);
    const on2 = await api("PUT", "/xero/auto-sync", tok, { on: true });
    ok("§X3 auto-sync turns on once every fund is mapped", on2.status === 200 && on2.body?.autoSync === true, on2.body);

    // §X4
    const again = await api("POST", "/xero/sync", tok, { all: true });
    const again2 = await api("POST", "/xero/sync", tok, { giftIds: ["g_c2x_one"] });
    ok("§X4 Sync again sends nothing new", store.txns.length === 1 && again.body?.synced === 0 && again2.body?.synced === 0,
       { txns: store.txns.length, again: again.body, again2: again2.body });
    ok("§X4 …and says the gift is already there", (again2.body?.results || []).some(r => r.giftId === "g_c2x_one" && r.status === "already"), again2.body);

    // §X5
    const legacy = await api("POST", `/bookkeeping/${CONN}/send`, tok, { payouts: [{ payout: { id: "po_c2x", netCents: 100, sourceKey: "stripe" } }] });
    ok("§X5 the deposit-per-payout send still refuses for Xero", legacy.status === 409 && legacy.body?.error === "send_not_available", legacy.body);

    await lostAnswers(tok);
  } finally {
    await clean();
    if (stub) stub.close();
  }
}

module.exports = { run };
if (require.main === module) run().then(async () => { await require("../helpers").closeDb(); require("../helpers").summary(); })
  .catch(async e => { console.error(e); process.exit(1); });
