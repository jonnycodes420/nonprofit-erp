// tests/lib/pretendQuickBooks.js · FIX-296. A QUICKBOOKS THAT ANSWERS AS INTUIT SAYS ITS OWN DOES, ON THIS MACHINE.
//
//   · a repeated `requestid` gets its FIRST answer, a refusal included, and isn't run again (`requests` below; the older
//     stand-ins use the same one). `forget()` is the day it no longer remembers;
//   · a renewal hands out a new second key and the old one stops working (`invalid_grant`);
//   · two customers can't have one name (6240), and every query's `where a = 'x' and b = 'y'`, `Id in (...)` and `TxnDate >=`
//     is honoured;
//   · an entry has a version number (SyncToken). An update names it: an old one is refused (5010) and changes nothing, a right
//     one bumps it. A sparse update leaves alone what it doesn't name, and one before `closeDate` is refused (6210).
// `touch(kind, id, x)` is somebody changing an entry in QuickBooks themselves.
// `books` is what the company holds, `calls` every request. The switches: `lose` (kind → how many answers are written and
// then lost), `hold` (kind → a promise the answer waits for, after it is written; `before: true` before), `answer` (kind →
// a function that may answer instead), `signIn` (what the sign-in service does).
"use strict";
const http = require("http");
const KINDS = { customer: "Customer", item: "Item", salesreceipt: "SalesReceipt", refundreceipt: "RefundReceipt", deposit: "Deposit", account: "Account", class: "Class" };

// One company's memory of request numbers. `again(rid)` is the first answer, or null the first time.
function requests() {
  const kept = new Map();
  return { repeated: [], forget: () => kept.clear(),
    again(rid) { const a = rid ? kept.get(rid) : null; if (a) this.repeated.push(rid); return a || null; },
    keep(rid, answer) { if (rid) kept.set(rid, answer); return answer; } };
}
const plain = s => String(s).replace(/\\(.)/g, "$1");
const field = (row, name) => (name === "PrimaryEmailAddr" ? (row.PrimaryEmailAddr || {}).Address : row[name]);

function pretend() {
  const s = { calls: [], renewals: 0, refresh: "refresh-0", access: "access-0", numbers: requests(), lose: {}, hold: {}, answer: {}, signIn: null, next: 100, closeDate: null, classPer: null };
  s.reset = () => { s.books = Object.fromEntries(Object.values(KINDS).map(k => [k, []])); s.numbers = requests(); Object.assign(s, { calls: [], renewals: 0, lose: {}, hold: {}, answer: {}, signIn: null, closeDate: null, classPer: null }); };
  s.reset();
  s.posts = kind => s.calls.filter(c => c.kind === kind);
  const query = text => {
    const m = text.match(/from (\w+)(?: where (.*?))?(?: startposition (\d+))?(?: maxresults (\d+))?$/i);
    if (!m) return {};
    const want = [...String(m[2] || "").matchAll(/(?:^|[ (])(\w+) = '((?:[^'\\]|\\.)*)'/g)].map(x => [x[1], plain(x[2]).toLowerCase()]), from = Number(m[3] || 1) - 1;
    const among = String(m[2] || "").match(/Id in \(([^()]*)\)/i), after = String(m[2] || "").match(/TxnDate >= '([^']*)'/), ids = among && new Set([...among[1].matchAll(/'([^']*)'/g)].map(x => x[1]));
    const rows = (s.books[m[1]] || []).filter(r => (!ids || ids.has(String(r.Id))) && (!after || String(r.TxnDate) >= after[1])).filter(r => want.every(([k, v]) => String(field(r, k) == null ? "" : field(r, k)).toLowerCase() === v)).slice(from, from + Number(m[4] || 100));
    return rows.length ? { [m[1]]: rows } : {};
  };
  const total = b => (b.Line ? { TotalAmt: b.Line.reduce((t, l) => t + Math.round(l.Amount * 100), 0) / 100 } : {});
  const named = b => (b.Line ? { Line: b.Line.map((l, i) => ({ Id: String(i + 1), ...l })) } : {}), whose = b => (b.CustomerRef && !b.CustomerRef.name ? { CustomerRef: { ...b.CustomerRef, name: (s.books.Customer.find(c => c.Id === b.CustomerRef.value) || {}).DisplayName } } : {});
  const stamp = () => ({ MetaData: { LastUpdatedTime: new Date(require("../clock").testNow()).toISOString() } });
  const fault = (code, Message, Detail = "") => ({ status: 400, body: { Fault: { type: "ValidationFault", Error: [{ code, Message, Detail }] } } });
  s.touch = (kind, id, x) => { const row = s.books[kind].find(r => r.Id === String(id)); Object.assign(row, x, named(x), total(x), { SyncToken: String(Number(row.SyncToken) + 1) }, stamp()); return row; };
  s.server = http.createServer((req, res) => {
    let raw = ""; req.on("data", c => { raw += c; }); req.on("end", async () => {
      const u = new URL(req.url, "http://books"), say = (code, body, headers = {}) => { res.writeHead(code, { "Content-Type": "application/json", ...headers }); res.end(JSON.stringify(body)); };
      if (/token|oauth/i.test(u.pathname) && req.method === "POST") {
        s.renewals++;
        await new Promise(r => setTimeout(r, 120));
        if (s.signIn === "silence") return;
        if (s.signIn) return say(s.signIn.status, s.signIn.body || {}, s.signIn.headers);
        if (new URLSearchParams(raw).get("refresh_token") !== s.refresh) return say(400, { error: "invalid_grant" });
        s.refresh = `refresh-${s.next++}`; s.access = `access-${s.next++}`;
        return say(200, { access_token: s.access, refresh_token: s.refresh, expires_in: 3600, token_type: "bearer" });
      }
      const path = u.pathname.split("/"), one = KINDS[path[path.length - 2]] && req.method !== "POST" ? path[path.length - 1] : null, kind = KINDS[one ? path[path.length - 2] : path[path.length - 1]], rid = u.searchParams.get("requestid"), realm = (u.pathname.match(/company\/([^/]+)/) || [])[1];
      s.calls.push({ method: req.method, kind: req.method === "POST" ? kind : null, rid, realm, query: u.searchParams.get("query"), id: req.method === "POST" && raw ? JSON.parse(raw).Id : undefined, body: req.method === "POST" && raw ? raw : undefined });
      if (req.headers.authorization && req.headers.authorization !== `Bearer ${s.access}`) return say(401, {});
      if (req.method !== "POST") {
        const text = u.searchParams.get("query") || "", odd = s.answer.query && s.answer.query(text);
        if (s.hold.query) { const h = s.hold.query; h.reached(); await h.until; }
        if (one) { const row = s.books[kind].find(r => r.Id === one); return row ? say(200, { [kind]: row }) : say(400, fault("610", "Object Not Found").body); }
        if (/\/preferences$/.test(u.pathname)) return say(200, { Preferences: { AccountingInfoPrefs: { ...(s.closeDate ? { BookCloseDate: s.closeDate } : {}), ClassTrackingPerTxnLine: s.classPer === "line", ClassTrackingPerTxn: s.classPer === "entry" } } });
        return odd ? say(odd.status, odd.body || {}, odd.headers) : say(200, { QueryResponse: query(text) });
      }
      const odd = s.answer[kind] && s.answer[kind](JSON.parse(raw), s.posts(kind).length);
      if (odd && !odd.keep) return say(odd.status, odd.body || {}, odd.headers);
      const first = s.numbers.again(rid);
      let out = first;
      if (!first) {
        const body = JSON.parse(raw), was = body.Id ? s.books[kind].find(r => r.Id === body.Id) : null, taken = kind === "Customer" && s.books.Customer.some(c => c.DisplayName.toLowerCase() === body.DisplayName.toLowerCase());
        if (!odd && body.Id) {
          if (!was) out = fault("610", "Object Not Found");
          else if (was.SyncToken !== body.SyncToken) out = fault("5010", "Stale Object Error");
          else if (s.closeDate && [was.TxnDate, body.TxnDate].some(d => d && d <= s.closeDate)) out = fault("6210", "Account Period Closed");
          else { if (!body.sparse) for (const k of Object.keys(was)) if (!["Id", "realm"].includes(k)) delete was[k]; Object.assign(was, { ...body, sparse: undefined }, named(body), whose(body), total(body), { SyncToken: String(Number(body.SyncToken) + 1) }, stamp()); out = { status: 200, body: { [kind]: { ...was } } }; }
          s.numbers.keep(rid, out);
        } else if (odd || taken) out = s.numbers.keep(rid, odd ? { status: odd.status, body: odd.body } : { status: 400, body: { Fault: { type: "ValidationFault", Error: [{ code: "6240", Message: "Duplicate Name Exists Error" }] } } });
        else {
          const made = { ...body, Id: String(s.next++), realm, SyncToken: "0", ...named(body), ...whose(body), ...total(body), ...stamp() };
          s.books[kind].push(made);
          out = s.numbers.keep(rid, { status: 200, body: { [kind]: made } });
        }
      }
      if (s.hold[kind]) { const h = s.hold[kind]; h.reached(); await h.until; }
      if (s.lose[kind] > 0) { s.lose[kind]--; return req.socket.destroy(); }
      say(out.status, out.body);
    });
  });
  // Holds the next answers of one kind: { reached: Promise, go() }.
  s.holdOn = kind => { let reached, go; const got = new Promise(r => { reached = r; }), until = new Promise(r => { go = r; }); s.hold[kind] = { reached, until }; return { reached: got, go: () => { delete s.hold[kind]; go(); } }; };
  s.listen = () => new Promise(r => s.server.listen(0, () => r(s.server.address().port)));
  s.close = () => { s.server.closeAllConnections(); return new Promise(r => s.server.close(r)); };
  return s;
}
module.exports = { pretend, requests };
