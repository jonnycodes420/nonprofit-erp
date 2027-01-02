// tests/fix113/providers.js · FIX-113. FIVE PAYMENT COMPANIES THAT KEEP THEIR OWN DATE WINDOW.
// A payment is { id, on, cents, name, email, is, loc }. `is` says how the company has it today:
//   ok | pending | failed | refunded | odd (a status nobody has seen) | noamount (an amount that can't be read)
// Each stand-in answers in its own shape and HONORS THE DATES IT IS ASKED FOR, as the real one does: a stand-in that
// sent everything every time would hide the very fault this suite is about. Givebutter alone has no window, because
// Steward asks the real one for none. `newKey` sends the list under a name Steward doesn't know.
// `sub` puts a Stripe charge on a monthly plan; `refunds` is Stripe's list of what it gave back. `gap` is a Zeffy history so
// long that its newest payments are followed by that many pages with nothing in them before the older ones; its cursor
// keeps the dates of the request that began it.
"use strict";
const http = require("http");
const { testNow, dayOffset } = require("../clock");
const unix = on => Math.floor(Date.parse(`${on}T15:04:05Z`) / 1000), at = on => `${on}T15:04:05Z`;
const [first, last] = [n => String(n).split(" ")[0], n => String(n).split(" ").slice(1).join(" ")];

const P = {
  zeffy: {
    creds: { apiKey: "zf_113" }, label: "Zeffy", list: "data",
    answer(path, s, L, w) {
      if (!path.endsWith("/payments")) return null;
      const seen = JSON.parse(["cursor", "after", "starting_after"].map(k => s.get(k)).find(Boolean) || "null");
      const page = seen ? seen.page : 0, from = seen ? seen.from : Number(s.get("created[gte]") || 0), to = seen ? seen.to : Number(s.get("created[lte]") || 9e12);
      const gap = w.gap || 0, recent = unix(dayOffset(-2, testNow(), "UTC")), more = page < gap;
      const mine = L.filter(p => unix(p.on) >= from && unix(p.on) <= to && (!gap || (page === 0 ? unix(p.on) >= recent : page === gap && unix(p.on) < recent)));
      return { object: "list", has_more: more, next_cursor: more ? JSON.stringify({ page: page + 1, from, to }) : null, data: mine.map(p => ({
        id: p.id, object: "payment", created: unix(p.on), amount: p.is === "noamount" ? { value_in: "later" } : p.cents, currency: "usd",
        status: { pending: "processing", failed: "failed", odd: "on_hold_for_review" }[p.is] || "succeeded", refund_status: p.is === "refunded" ? "full" : "none",
        buyer: { first_name: first(p.name), last_name: last(p.name), email: p.email } })) };
    },
  },
  givebutter: {
    creds: { apiKey: "gb_113" }, label: "Givebutter", list: "data",
    answer(path, s, L) {
      if (path.endsWith("/plans")) return { data: [], meta: { last_page: 1 } };
      if (!path.endsWith("/transactions")) return null;
      return { links: { next: null }, meta: { last_page: 1 }, data: L.map(p => ({ id: p.id, amount: p.is === "noamount" ? "see receipt" : p.cents / 100, fee: 0, transacted_at: at(p.on),
        status: { pending: "pending", failed: "failed", refunded: "refunded", odd: "on_hold_for_review" }[p.is] || "succeeded",
        first_name: first(p.name), last_name: last(p.name), email: p.email })) };
    },
  },
  stripe: {
    creds: { apiKey: "rk_test_113" }, label: "Stripe", list: "data",
    answer(path, s, L, w) {
      if (path.endsWith("/refunds")) return { object: "list", has_more: false, data: (w.refunds || []).filter(r => r.created >= Number(s.get("created[gte]") || 0)) };
      if (!path.endsWith("/charges")) return null;
      const from = Number(s.get("created[gte]") || 0), to = Number(s.get("created[lte]") || 9e12);
      return { object: "list", has_more: false, data: L.filter(p => unix(p.on) >= from && unix(p.on) <= to).map(p => ({ id: p.id, object: "charge", ...(p.sub ? { invoice: { subscription: p.sub } } : {}), amount: p.is === "noamount" ? null : p.cents,
        amount_refunded: p.is === "refunded" ? p.cents : 0, refunded: p.is === "refunded", currency: "usd", created: unix(p.on), balance_transaction: { fee: 0 },
        status: { pending: "pending", failed: "failed", odd: "on_hold_for_review" }[p.is] || "succeeded", payment_method_details: { type: p.is === "pending" ? "us_bank_account" : "card" },
        billing_details: { name: p.name, email: p.email } })) };
    },
  },
  square: {
    creds: { accessToken: "sq_113" }, label: "Square", list: "payments", config: { locationIds: ["LOC_A", "LOC_B"] },
    answer(path, s, L) {
      if (path.endsWith("/locations")) return { locations: [{ id: "LOC_A", name: "Desk", status: "ACTIVE" }, { id: "LOC_B", name: "Barn", status: "ACTIVE" }] };
      if (path.endsWith("/refunds")) return {};
      if (!path.endsWith("/payments")) return null;
      const from = s.get("begin_time") || "", loc = s.get("location_id") || "LOC_A";
      const mine = L.filter(p => (p.loc || "LOC_A") === loc && at(p.on) >= from);
      // Square leaves an empty list out of its answer.
      return mine.length ? { payments: mine.map(p => ({ id: p.id, location_id: loc, created_at: at(p.on), source_type: p.is === "pending" ? "BANK_ACCOUNT" : "CARD",
        status: { pending: "PENDING", failed: "FAILED", odd: "ON_HOLD_FOR_REVIEW" }[p.is] || "COMPLETED", ...(p.is === "noamount" ? { total_money: { amount: "later" } } : { total_money: { amount: p.cents, currency: "USD" } }),
        ...(p.is === "refunded" ? { refunded_money: { amount: p.cents, currency: "USD" } } : {}),
        buyer_email_address: p.email, billing_address: { first_name: first(p.name), last_name: last(p.name) } })) } : {};
    },
  },
  paypal: {
    creds: { clientId: "pp_113", clientSecret: "pp_113_secret" }, label: "PayPal", list: "transaction_details",
    answer(path, s, L) {
      if (path.endsWith("/oauth2/token")) return { access_token: "t", token_type: "Bearer" };
      if (!path.endsWith("/reporting/transactions")) return null;
      const from = s.get("start_date").slice(0, 10), to = s.get("end_date").slice(0, 10);
      const mine = L.filter(p => p.on >= from && p.on <= to);
      return { total_pages: 1, total_items: mine.length, transaction_details: mine.map(p => ({
        transaction_info: { transaction_id: p.id, transaction_event_code: "T0013", transaction_initiation_date: at(p.on), transaction_status: { pending: "P", failed: "D", refunded: "V", odd: "H" }[p.is] || "S",
          transaction_amount: { currency_code: "USD", value: p.is === "noamount" ? "later" : (p.cents / 100).toFixed(2) } },
        payer_info: { email_address: p.email, payer_name: { given_name: first(p.name), surname: last(p.name) } } })) };
    },
  },
};

// One server for all five. world[key] = { list: [], newKey, hits: [query strings] }.
function start(world, port) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x"), path = url.pathname;
    const send = (code, body) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
    const key = Object.keys(P).find(k => path.startsWith(`/${k}/`)) || (path.startsWith("/v1/") ? "stripe" : null);
    if (!key) return send(404, {});
    const w = world[key];
    w.hits.push(`${req.method} ${path}?${url.searchParams}`);
    if (w.down) return send(w.down, { error: "stand-in is down" });   // FIX-273: 401 a refused key, 500 a company that is out
    let body = P[key].answer(path, url.searchParams, w.list, w);
    if (body && w.newKey && P[key].list in body && !path.endsWith("/plans")) { const { [P[key].list]: rows, ...rest } = body; body = { ...rest, [w.newKey]: rows }; }
    return body ? send(200, body) : send(404, { errors: [{ code: "NOT_FOUND" }] });
  });
  return new Promise((r, j) => server.once("error", j).listen(port, () => r(server)));
}
module.exports = { PROVIDERS: P, start, unix };
