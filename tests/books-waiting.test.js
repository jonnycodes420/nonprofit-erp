// tests/books-waiting.test.js · FIX-81's one new suite. Guards money: what goes into QuickBooks and Xero.
//
// Fleet (21 Dec): both waiting lists held gifts of people already deleted, shown as "Anonymous gift". A gift whose person is
// in the trash or erased, or that is itself in the trash, is in no waiting count, no total and no sync. Restoring puts it
// back. What was already sent stays as it was sent.
//
//   §1 five gifts wait in each list, to the cent
//   §2 trash one person, erase another, trash one gift: each list drops by exactly those gifts
//   §3 restore the person and the gift: both are back; the erased person's never is
//   §4 trashed again, a sync sends the live gifts and nothing for the others, and QuickBooks and Xero heard no other amount
//
// HOW IT GOES RED: put `d.deleted_at IS NULL` back for LIVE("d") in pendingWhere (server/qbo/qboSync.js) or pendingRowsSql
// (server/finance/xeroSync.js), as on main at bff8e940d: an erased person's gift stays in the list and is sent.
// Stand-ins only: QuickBooks on BOOKKEEPING_MOCK_PORT, Xero on XERO_MOCK_PORT.
"use strict";
const http = require("http");
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb } = require("./helpers");
const { testNow } = require("./clock");

const RUN = require("crypto").randomBytes(4).toString("hex");   // the record of an erasure is kept for good, so each run is its own org
const ORG = `org_f81books_${RUN}`, ADMIN = `admin@${RUN}.f81books.org`, DAY = "2026-10-05", FUND = `fnd_${RUN}`, START = "2026-10-01";
const GIFTS = { keep: 40, trash: 55.25, erase: 130, gone: 21.5, keep2: 300 };   // `gone` is trashed as a gift; the rest belong to one person each
const donorId = k => `d_f81b_${k}_${RUN}`, donorOf = k => donorId(k === "gone" ? "keep" : k);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const total = ks => ks.reduce((n, k) => n + Math.round(GIFTS[k] * 100), 0);

const serve = (port, fn) => new Promise((res, rej) => {
  const s = http.createServer((rq, rs) => { let b = ""; rq.on("data", c => { b += c; }); rq.on("end", () => { rs.setHeader("Content-Type", "application/json"); rs.end(JSON.stringify(fn(rq, b))); }); });
  s.on("error", rej); s.listen(port, () => res(s));
});
const sent = { qbo: [], xero: [] }, numbers = require("./lib/pretendQuickBooks").requests();
let next = 500; const items = [], customers = [];
function quickbooks(rq, raw) {
  const u = new URL(rq.url, "http://x"), kind = u.pathname.split("/").pop();
  if (rq.method === "POST" && ["customer", "item", "salesreceipt", "refundreceipt", "deposit"].includes(kind)) {
    const rid = u.searchParams.get("requestid"), first = numbers.again(rid); if (first) return first;   // as Intuit does (FIX-296)
    const t = { ...JSON.parse(raw), Id: String(next++), MetaData: { LastUpdatedTime: new Date(testNow()).toISOString() } };
    if (kind === "item") items.push(t); else if (kind === "customer") customers.push(t); else sent.qbo.push(Math.round(t.Line.reduce((n, l) => n + l.Amount, 0) * 100));
    return numbers.keep(rid, { [{ customer: "Customer", item: "Item", salesreceipt: "SalesReceipt", refundreceipt: "RefundReceipt", deposit: "Deposit" }[kind]]: t });
  }
  const s = u.searchParams.get("query") || "", m = s.match(/where (?:DisplayName|Name) = '([^']*)'/);
  if (/from Item where/.test(s)) return { QueryResponse: { Item: items.filter(i => m && i.Name === m[1]) } };
  if (/from Customer where DisplayName/.test(s)) return { QueryResponse: { Customer: customers.filter(c => m && c.DisplayName === m[1]) } };
  return { QueryResponse: {} };
}
function xero(rq, raw) {
  const path = new URL(rq.url, "http://x").pathname.replace(/^\/api\.xro\/2\.0/, "");
  if (rq.method === "PUT" && path === "/BankTransactions") {
    const t = { ...(JSON.parse(raw).BankTransactions || [])[0], BankTransactionID: `bt-${next++}` };
    sent.xero.push(Math.round((t.LineItems || []).reduce((n, l) => n + Number(l.UnitAmount) * Number(l.Quantity || 1), 0) * 100));
    return { Status: "OK", BankTransactions: [t] };
  }
  return { Organisations: [{ Name: "Stand-in" }], Accounts: [] };
}

const wipe = async () => {
  const tables = (await q("SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'")).map(r => r.t);
  for (let pass = 0; pass < 4; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {});
    if (await q("DELETE FROM orgs WHERE id=$1", [ORG]).then(() => true).catch(() => false)) break;
  }
};

(async () => {
  const servers = [await serve(Number(process.env.BOOKKEEPING_MOCK_PORT || 5632), quickbooks), await serve(Number(process.env.XERO_MOCK_PORT || 5633), xero)];
  try {
    await q("INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,qbo_sync_enabled) VALUES ($1,'Alder Books',$1,1,'active','team',true)", [ORG]);
    await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($3,$1,$4,$2,'Books Tester','admin')", [ORG, bcrypt.hashSync("loadtest1234", 4), `u_${RUN}`, ADMIN]);
    await q("INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,'General',false)", [FUND, ORG]);
    for (const k of ["keep", "trash", "erase", "keep2"]) await q("INSERT INTO donors (id,org_id,name,email,person_types) VALUES ($1,$2,$3,$4,'[\"donor\"]'::jsonb)", [donorId(k), ORG, `Person ${k}`, `${k}@f81books.org`]);
    for (const [k, amount] of Object.entries(GIFTS)) await q("INSERT INTO gifts (id,org_id,donor_id,amount,date,type,fund_id,payment_method,created_by) VALUES ($1,$2,$3,$4,$5,'one-time',$6,'check','system:test')", [`g_${RUN}_${k}`, ORG, donorOf(k), amount, DAY, FUND]);
    const acct = { accountId: "81", accountName: "Donations" };
    await q("INSERT INTO bookkeeping_connections (id,org_id,vendor,status,realm_id,mapping,created_by,created_by_name) VALUES ('bkq_' || $3,$1,'quickbooks','active','9341450000000081',$2::jsonb,'system:test','fix81'), ('bkx_' || $3,$1,'xero','active','f81-' || $3,'{}'::jsonb,'system:test','fix81')",
      [ORG, JSON.stringify({ qbo: { mode: "salesreceipt", bankChosen: true, startDate: START, depositAccount: { id: "35", name: "Checking" }, feeAccount: { id: "60", name: "Fees" }, funds: { [FUND]: acct } } }), RUN]);
    const tok = await login(ADMIN);
    const map = await api("PUT", "/xero/mapping", tok, { startDate: START, bankAccount: { id: "acc-bank", name: "Bank" }, feeAccount: { code: "404", name: "Fees" }, funds: { [FUND]: { code: "200", name: "Donations" }, __none: { code: "200", name: "Donations" } } });
    ok("§0 Xero's mapping is ready", map.status === 200 && map.body.mappingReady === true, map.body);

    const list = async vendor => {
      const rows = vendor === "qbo" ? (await api("GET", "/qbo/pending", tok)).body.rows : (await api("GET", "/xero", tok)).body.pending.rows;
      return { ids: rows.map(r => String(r.giftId).replace(`g_${RUN}_`, "")).sort(), cents: rows.reduce((n, r) => n + (r.cents != null ? r.cents : Math.round(Number(r.amount) * 100)), 0), names: rows.map(r => r.donorName || "Anonymous").join("|") };
    };
    const waits = async (label, ks) => {
      for (const v of ["qbo", "xero"]) {
        const l = await list(v);
        ok(`${label} · ${v === "qbo" ? "QuickBooks" : "Xero"} waits on ${ks.length} gifts, $${(total(ks) / 100).toFixed(2)}`, same(l.ids, [...ks].sort()) && l.cents === total(ks) && !/Anonymous/.test(l.names), l);
      }
    };

    await waits("§1 before", ["keep", "trash", "erase", "gone", "keep2"]);

    const t1 = await api("DELETE", `/donors/${donorId("trash")}`, tok), e1 = await api("POST", `/donors/${donorId("erase")}/erase`, tok, { confirm: "ERASE" }), g1 = await api("DELETE", `/gifts/g_${RUN}_gone`, tok);
    ok("§2 one person is trashed, one erased, one gift trashed", [t1, e1, g1].every(r => r.status < 300), [t1, e1, g1].map(r => [r.status, r.body]));
    await waits("§2 after", ["keep", "keep2"]);

    const r1 = await api("POST", "/trash/people/restore", tok, { ids: [donorId("trash")] }), r2 = await api("POST", `/gifts/g_${RUN}_gone/restore`, tok);
    ok("§3 the person and the gift are restored", r1.status < 300 && r2.status < 300, [r1.status, r1.body, r2.status, r2.body]);
    await waits("§3 restored", ["keep", "keep2", "gone", "trash"]);

    await api("DELETE", `/donors/${donorId("trash")}`, tok); await api("DELETE", `/gifts/g_${RUN}_gone`, tok);
    const s = [await api("POST", "/qbo/sync", tok, { all: true }), await api("POST", "/xero/sync", tok, { all: true })];
    const want = [4000, 30000], up = a => [...a].sort((x, y) => x - y);
    ok("§4 a sync sends QuickBooks the two live gifts and nothing else", same(up(sent.qbo), want), { sent: sent.qbo, r: s[0].body });
    ok("§4 a sync sends Xero the two live gifts and nothing else", same(up(sent.xero), want), { sent: sent.xero, r: s[1].body });
    ok("no request number was sent to QuickBooks twice", numbers.repeated.length === 0, numbers.repeated);
  } finally {
    await wipe();
    for (const s of servers) s.close();
  }
})().then(async () => { await closeDb(); summary("books-waiting"); }).catch(e => { console.error(e); process.exit(1); });
