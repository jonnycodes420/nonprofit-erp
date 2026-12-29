// tests/connect5/providers.js · CONNECT-5. EVERY GIVING SOURCE'S STAND-IN, FROM ONE LIST OF PAYMENTS.
// payment: { id, first, last, email, cents, on (a day, or a moment), cust, back, backId, backOn }. `cust`: the payment names only a customer
// id, as the provider allows. `back`: cents given back. Each provider answers in its own documented shape, with its own
// defaults (Square: main location, one year; PayPal: 31 days a request, or it refuses the range).
"use strict";
const { testNow } = require("../clock");
const at = on => (on.length > 10 ? on : `${on}T15:04:05Z`);   // FIX-204: `on` may be the moment itself
const dollars = c => c / 100, unix = on => Math.floor(Date.parse(at(on)) / 1000);
const person = p => ({ first_name: p.first, last_name: p.last, email: p.email });

const PROVIDERS = {
  square: {
    creds: { accessToken: "sq_c5" }, config: { locationIds: ["LOC_C5"] }, customers: true, needs: /locations/i,
    answer(path, s, list) {
      if (path.endsWith("/locations")) return { locations: [{ id: "LOC_MAIN", name: "Desk", status: "ACTIVE" }, { id: "LOC_C5", name: "Giving", status: "ACTIVE" }] };
      const who = /\/customers\/(.+)$/.exec(path);
      if (who) { const p = list.find(x => x.id === who[1].slice(5)); return { customer: { id: who[1], given_name: p.first, family_name: p.last, email_address: p.email } }; }
      if (path.endsWith("/refunds")) return { refunds: list.filter(p => p.back && (!s.get("begin_time") || at(p.backOn) >= s.get("begin_time")))
        .map(p => ({ id: p.backId, payment_id: p.id, status: "COMPLETED", created_at: at(p.backOn), amount_money: { amount: p.back, currency: "USD" } })) };
      if (!path.endsWith("/payments")) return null;
      const from = s.get("begin_time") || new Date(testNow() - 365 * 86400000).toISOString();
      if ((s.get("location_id") || "LOC_MAIN") !== "LOC_C5") return { payments: [] };
      return { payments: list.filter(p => at(p.on) >= from).map(p => ({ id: p.id, location_id: "LOC_C5", status: p.status || "COMPLETED", created_at: at(p.on), source_type: "CARD",
        total_money: { amount: p.cents, currency: "USD" }, amount_money: { amount: p.cents, currency: "USD" }, ...(p.back ? { refunded_money: { amount: p.back, currency: "USD" } } : {}),
        ...(p.cust ? { customer_id: "cust_" + p.id } : { buyer_email_address: p.email, billing_address: { first_name: p.first, last_name: p.last } }) })) };
    },
  },
  stripe: {
    creds: { apiKey: "rk_test_c5" }, customers: true, needs: /permission/i,
    answer(path, s, list) {
      const who = /\/customers\/(.+)$/.exec(path);
      if (who) { const p = list.find(x => x.id === who[1].slice(5)); return { id: who[1], object: "customer", name: `${p.first} ${p.last}`, email: p.email }; }
      const from = Number(s.get("created[gte]") || 0), to = Number(s.get("created[lte]") || 9e12);
      if (path.endsWith("/refunds")) return { object: "list", has_more: false, data: list.filter(p => p.back && unix(p.backOn) >= from)
        .map(p => ({ id: p.backId, object: "refund", charge: p.id, amount: p.back, status: "succeeded", created: unix(p.backOn) })) };
      if (!path.endsWith("/charges")) return null;
      return { object: "list", has_more: false, data: list.filter(p => unix(p.on) >= from && unix(p.on) <= to).map(p => ({ id: p.id, object: "charge", amount: p.cents, amount_refunded: p.back || 0,
        refunded: p.back === p.cents, currency: "usd", status: p.status || "succeeded", created: unix(p.on), balance_transaction: { fee: 0 },
        ...(p.cust ? { customer: "cust_" + p.id, billing_details: {} } : { billing_details: { name: `${p.first} ${p.last}`, email: p.email } }) })) };
    },
  },
  givebutter: {
    creds: { apiKey: "gb_c5" }, customers: true, needs: /permission|allowed|access/i,
    answer(path, s, list) {
      const who = /\/contacts\/(.+)$/.exec(path);
      if (who) { const p = list.find(x => x.id === who[1].slice(5)); return { data: { id: who[1], first_name: p.first, last_name: p.last, primary_email: p.email } }; }
      if (path.endsWith("/plans")) return { data: [], meta: { last_page: 1 } };
      if (!path.endsWith("/transactions")) return null;
      return { data: list.map(p => ({ id: p.id, amount: dollars(p.cents), fee: 0, status: p.status || (p.back === p.cents ? "refunded" : "succeeded"), created_at: at(p.on),
        ...(p.back && p.back < p.cents ? { refunded_amount: dollars(p.back) } : {}), ...(p.back === p.cents ? { transactions: [{ id: p.id + "a", amount: dollars(p.cents), refunded: true, refunded_at: at(p.backOn) }] } : {}),
        ...(p.cust ? { contact_id: "cust_" + p.id } : person(p)) })), links: { next: null }, meta: { last_page: 1 } };
    },
  },
  zeffy: {
    creds: { apiKey: "zf_c5" }, customers: true, needs: /permission|allowed|access/i,
    answer(path, s, list) {
      const who = /\/contacts\/(.+)$/.exec(path);
      if (who) { const p = list.find(x => x.id === who[1].slice(5)); return { id: who[1], ...person(p) }; }
      if (!path.endsWith("/payments")) return null;
      const from = Number(s.get("created[gte]") || 0), to = Number(s.get("created[lte]") || 9e12);
      return { object: "list", has_more: false, next_cursor: null, data: list.filter(p => unix(p.on) >= from && unix(p.on) <= to).map(p => ({ id: p.id, object: "payment", created: unix(p.on), amount: p.cents,
        currency: "usd", status: p.status || "succeeded", refund_status: !p.back ? "none" : p.back === p.cents ? "full" : "partial", ...(p.back ? { refunded_amount: p.back } : {}),
        ...(p.cust ? { contact_id: "cust_" + p.id } : { buyer: person(p) }) })) };
    },
  },
  paypal: {
    creds: { clientId: "pp_c5", clientSecret: "pp_c5_secret" }, customers: false, needs: /Transaction Search/i,
    answer(path, s, list) {
      if (path.endsWith("/oauth2/token")) return { access_token: "t", token_type: "Bearer" };
      if (!path.endsWith("/reporting/transactions")) return null;
      const from = s.get("start_date").slice(0, 10), to = s.get("end_date").slice(0, 10);
      const span = (Date.parse(to) - Date.parse(from)) / 86400000, age = (testNow() - Date.parse(from)) / 86400000;
      if (span > 31 || age > 3 * 365 + 1) return { _status: 400, name: "INVALID_REQUEST", message: "Request is not well-formed", details: [{ field: "/start_date", issue: "INVALID" }] };
      const line = (id, on, cents, code, extra = {}) => ({ on, transaction_info: { transaction_id: id, transaction_event_code: code, transaction_status: "S", transaction_initiation_date: at(on),
        transaction_amount: { currency_code: "USD", value: dollars(cents).toFixed(2) }, ...extra } });
      const all = list.flatMap(p => [{ ...line(p.id, p.on, p.cents, "T0013", p.status ? { transaction_status: p.status } : {}), payer_info: { email_address: p.email, payer_name: { given_name: p.first, surname: p.last } } },
        ...(p.back ? [line(p.backId, p.backOn, -p.back, "T1107", { paypal_reference_id: p.id, paypal_reference_id_type: "TXN" })] : [])]);
      return { total_pages: 1, transaction_details: all.filter(x => x.on.slice(0, 10) >= from && x.on.slice(0, 10) <= to) };
    },
  },
};
// One server for all five. `world`: { <provider>: { list, deny } }.
function handler(world, seen) {
  return (req, res) => {
    const url = new URL(req.url, "http://x"), path = url.pathname;
    const send = (code, body) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
    const key = Object.keys(PROVIDERS).find(k => path.startsWith(`/${k}/`)) || (path.startsWith("/v1/") ? "stripe" : null);
    if (!key) return send(404, {});
    const token = path.endsWith("/oauth2/token");
    seen.push({ key, method: req.method, token });
    if (req.method !== "GET" && !token) return send(405, {});
    const w = world[key];
    if (w.deny && !token) return send(403, { name: "NOT_AUTHORIZED", message: "Authorization failed due to insufficient permissions.", error: { message: "insufficient permissions", code: "more_permissions_required" } });
    const body = PROVIDERS[key].answer(path, url.searchParams, w.list);
    return body ? send(body._status || 200, body) : send(404, { errors: [{ code: "NOT_FOUND" }] });
  };
}
module.exports = { PROVIDERS, handler };
