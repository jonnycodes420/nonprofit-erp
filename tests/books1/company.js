// tests/books1/company.js, BOOKS-1. TWO STAND-IN QUICKBOOKS COMPANIES, AND INTUIT'S SIGN-IN.
//
// Nothing real is contacted. Each company answers Intuit's v3 query endpoint in the documented entity shapes (the ones
// tests/qboin/standin.js uses), with MetaData.LastUpdatedTime, so "changed since the last check" is really asked and
// answered. `writes` holds every request that is not a GET to a company's books. POST /oauth2/v1/tokens/bearer is the
// sign-in swap, so a disconnect and a reconnect run through the app's own routes. `deny` makes QuickBooks refuse the
// sign-in, as it does when a token has expired.
"use strict";
const http = require("http");
const { testNow } = require("../clock");

const A = "9130350000000011", B = "9130350000000022";
const CONTRIB = "81", FEES = "82", BANK = "35", CLASS = "5000000000000079001";
const names = { 1: "Ada Okafor", 2: "Ben Hollis", 3: "Cara Lin", 4: "Dee Moss", 5: "Ed Park", 6: "Faye Dunn", 7: "Gil Reyes" };
const item = id => ({ ItemRef: { value: id === FEES ? "12" : "11" } });

const state = { deny: false, writes: [], queries: [], next: 5000, companies: {}, numbers: require("../lib/pretendQuickBooks").requests() };
function company() {
  return { Customer: Object.entries(names).map(([Id, n]) => ({ Id, DisplayName: n, GivenName: n.split(" ")[0], FamilyName: n.split(" ")[1] })),
    Item: [{ Id: "11", Name: "Donation", IncomeAccountRef: { value: CONTRIB } }, { Id: "12", Name: "Camp fee", IncomeAccountRef: { value: FEES } }],
    SalesReceipt: [], Payment: [], Invoice: [], Deposit: [], RefundReceipt: [] };
}
const stamp = at => ({ LastUpdatedTime: new Date(at || testNow()).toISOString() });
const put = (realm, kind, t) => { const list = state.companies[realm][kind], i = list.findIndex(x => x.Id === t.Id); if (i >= 0) list[i] = t; else list.push(t); return t; };
const receipt = (realm, id, date, who, dollars, { account = CONTRIB, kind = "SalesReceipt", at } = {}) => put(realm, kind, { Id: id, TxnDate: date, TotalAmt: dollars, MetaData: stamp(at),
  ...(who ? { CustomerRef: { value: String(who), name: names[who] } } : {}), PaymentMethodRef: { value: "2", name: "Check" },
  Line: [{ Id: "1", Amount: dollars, DetailType: "SalesItemLineDetail", SalesItemLineDetail: item(account) }] });
const deposit = (realm, id, date, dollars, who, { vendor, at } = {}) => put(realm, "Deposit", { Id: id, TxnDate: date, TotalAmt: dollars, MetaData: stamp(at), DepositToAccountRef: { value: BANK },
  Line: [{ Id: "1", Amount: dollars, DetailType: "DepositLineDetail", ...(vendor ? { Description: vendor + " TRANSFER" } : {}), DepositLineDetail: { AccountRef: { value: CONTRIB },
    ...(who ? { Entity: { value: String(who), name: names[who], type: "Customer" } } : vendor ? { Entity: { value: "77", name: vendor, type: "Vendor" } } : {}) } }] });

function runQuery(books, stmt) {
  let m;
  const page = (rows, s, n) => rows.slice(Number(s) - 1, Number(s) - 1 + Number(n));
  if (/ from Account /i.test(stmt)) return { Account: [[CONTRIB, "Contributed income", "Income"], [FEES, "Camp fees", "Income"], [BANK, "Checking", "Bank"]].map(([Id, Name, AccountType]) => ({ Id, Name, FullyQualifiedName: Name, AccountType, Active: true })) };
  if (/ from Class /i.test(stmt)) return { Class: [{ Id: CLASS, Name: "Camp", FullyQualifiedName: "Camp", Active: true }] };
  if ((m = stmt.match(/^select \* from (\w+) where TxnDate >= '([\d-]{10})' startposition (\d+) maxresults (\d+)$/i))) return { [m[1]]: page(books[m[1]].filter(t => t.TxnDate >= m[2]), m[3], m[4]) };
  if ((m = stmt.match(/^select \* from (\w+) where MetaData\.LastUpdatedTime >= '([^']+)' startposition (\d+) maxresults (\d+)$/i)))
    return { [m[1]]: page(books[m[1]].filter(t => new Date(t.MetaData.LastUpdatedTime) >= new Date(m[2])), m[3], m[4]) };
  if ((m = stmt.match(/^select \* from (\w+) startposition (\d+) maxresults (\d+)$/i))) return { [m[1]]: page(books[m[1]] || [], m[2], m[3]) };
  if ((m = stmt.match(/^select \* from (\w+) where Id in \(([^)]*)\)/i))) { const ids = m[2].split(",").map(x => x.trim().replace(/^'|'$/g, "")); return { [m[1]]: (books[m[1]] || []).filter(x => ids.includes(x.Id)) }; }
  if ((m = stmt.match(/from Customer where DisplayName = '([^']*)'/i))) return { Customer: books.Customer.filter(c => c.DisplayName === m[1]) };
  if ((m = stmt.match(/from Item where Name = '([^']*)'/i))) return { Item: books.Item.filter(i => i.Name === m[1]) };
  return {};
}

const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", c => { raw += c; });
  req.on("end", () => {
    const send = (status, obj) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
    const u = new URL(req.url, "http://company");
    if (u.pathname.endsWith("/tokens/bearer")) return send(200, { access_token: "books1-access", refresh_token: "books1-refresh", expires_in: 3600, token_type: "bearer" });
    if (u.pathname.endsWith("/revoke")) return send(200, {});
    const m = u.pathname.match(/^\/v3\/company\/([^/]+)\/(\w+)/), books = m && state.companies[m[1]];
    if (req.method !== "GET") state.writes.push({ realm: m && m[1], kind: m && m[2], body: JSON.parse(raw || "{}") });
    if (state.deny) return send(401, { Fault: { Error: [{ code: "3200", Message: "AuthenticationFailed" }] } });
    if (!books) return send(400, { Fault: { Error: [{ code: "2020", Message: "unknown company" }] } });
    if (m[2] === "query") { const s = u.searchParams.get("query") || ""; state.queries.push({ realm: m[1], s }); return send(200, { QueryResponse: runQuery(books, s) }); }
    if (m[2] === "companyinfo") return send(200, { CompanyInfo: { CompanyName: "Stand-in books" } });
    const kind = { salesreceipt: "SalesReceipt", deposit: "Deposit", customer: "Customer", item: "Item", refundreceipt: "RefundReceipt" }[m[2]];
    // A repeated request number gets its first answer, in its own company, as Intuit's does (FIX-296).
    const rid = u.searchParams.get("requestid"), key = rid && `${m[1]}:${rid}`, first = req.method === "POST" && kind ? state.numbers.again(key) : null;
    if (first) return send(200, first);
    if (req.method === "POST" && kind) { const b = { ...JSON.parse(raw || "{}"), Id: String(state.next++), MetaData: stamp() }; if (/Receipt$/.test(kind)) b.TotalAmt = b.Line.reduce((n, l) => n + l.Amount, 0); books[kind].push(b); return send(200, state.numbers.keep(key, { [kind]: b })); }
    send(400, { Fault: { Error: [{ code: "2020", Message: "unsupported" }] } });
  });
});
const start = port => new Promise((resolve, reject) => { server.on("error", reject); server.listen(port || 0, () => resolve(server.address().port)); });
module.exports = { A, B, CONTRIB, FEES, BANK, CLASS, state, company, receipt, deposit, start, stop: () => { server.closeAllConnections(); server.close(); } };
