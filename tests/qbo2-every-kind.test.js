// tests/qbo2-every-kind.test.js · QBO-2. EVERY KIND OF MONEY REACHES QUICKBOOKS ONCE, IN THE ACCOUNT ITS MAPPING NAMES, OR SITS
// IN PENDING WITH THE SENTENCE SAYING WHY.
//
// What would make it fail: a refund sent twice, a ticket's value posted as a gift, a refund of something that never went, a
// deposit that isn't what reached the bank, or a second press of Sync writing anything. The defect planted to prove it:
// refundsWaiting (server/qbo/entries.js) listing refunds already synced.
//
// Two stand-ins, nothing real: QuickBooks on BOOKKEEPING_MOCK_PORT, which takes every POST as a new entry and never removes a
// repeat for us, and Stripe on STRIPE_MOCK_PORT, which only says what a payout was made of. Dates are fixed days.
"use strict";
const http = require("http"), crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { BASE, ok, summary, login, api, q, closeDb, STRIPE_MOCK_PORT } = require("./helpers");
const { testNow } = require("./clock");

const ORG = "org_qbo2", REALM = "9341450000000222", ACCT = "acct_qbo2", D = "2026-09-10";
const GEN = "81", CAMP = "82", TICKETS = "83", MEMBERS = "84", SALES = "85", MONTHLY = "86", MATCH = "87", BANK = "35", FEES = "60", CLASS = "501", PLACE = "9";
const names = { [GEN]: "Donations", [CAMP]: "Camp", [TICKETS]: "Ticket sales", [MEMBERS]: "Membership benefits", [SALES]: "Store sales", [MONTHLY]: "Monthly giving", [MATCH]: "Matching" };
const to = id => ({ accountId: id, accountName: names[id] });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const is = (name, got, want) => ok(name, same(got, want), { got, want });

// ── THE STAND-INS ─────────────────────────────────────────────────────────
const books = { Customer: [], Item: [], SalesReceipt: [], RefundReceipt: [], Deposit: [] };
const KIND = { customer: "Customer", item: "Item", salesreceipt: "SalesReceipt", refundreceipt: "RefundReceipt", deposit: "Deposit" };
const payouts = [], parts = {}, numbers = require("./lib/pretendQuickBooks").requests();
let next = 1000, writes = 0;
const serve = (port, fn) => new Promise((res, rej) => {
  const s = http.createServer((rq, rs) => { let b = ""; rq.on("data", c => { b += c; }); rq.on("end", () => { rs.setHeader("Content-Type", "application/json"); const [code, body] = fn(rq, b); rs.statusCode = code; rs.end(JSON.stringify(body)); }); });
  s.on("error", rej); s.listen(port, () => res(s));
});
function quickbooks(rq, raw) {
  const u = new URL(rq.url, "http://x"), kind = KIND[u.pathname.split("/").pop()];
  if (rq.method === "POST" && kind) {
    const rid = u.searchParams.get("requestid"), first = numbers.again(rid); if (first) return first;   // as Intuit does (FIX-296)
    const t = { ...JSON.parse(raw), Id: String(next++), MetaData: { LastUpdatedTime: new Date(testNow()).toISOString() } };
    books[kind].push(t);
    if (kind !== "Customer" && kind !== "Item") writes++;
    return numbers.keep(rid, [200, { [kind]: t }]);
  }
  const s = u.searchParams.get("query") || "", m = s.match(/where (?:DisplayName|Name) = '([^']*)'/);
  if (/from Department/.test(s)) return [200, { QueryResponse: { Department: [{ Id: PLACE, Name: "Main hall", Active: true }] } }];
  if (/from Account/.test(s)) return [200, { QueryResponse: { Account: Object.entries(names).map(([Id, Name]) => ({ Id, Name, AccountType: "Income", Active: true })) } }];
  if (/from Item where/.test(s)) return [200, { QueryResponse: { Item: books.Item.filter(i => m && i.Name === m[1]) } }];
  if (/from Customer where DisplayName/.test(s)) return [200, { QueryResponse: { Customer: books.Customer.filter(c => m && c.DisplayName === m[1]) } }];
  return [200, { QueryResponse: {} }];
}
const others = {}, asks = [];   // FIX-314: another organization's account, with its own payouts
const stripe = rq => {
  const u = new URL(rq.url, "http://x"), own = others[rq.headers["stripe-account"]];
  if (own) {
    asks.push(u.pathname);
    if (own.down || (own.silent || []).includes(u.searchParams.get("payout"))) return [500, { error: { type: "api_error", message: "down" } }];
    return [200, { object: "list", data: u.pathname === "/v1/payouts" ? own.payouts.filter(p => p.arrival_date >= Number(u.searchParams.get("arrival_date[gte]") || 0)) : own.parts[u.searchParams.get("payout")] || [], has_more: false }];
  }
  if (u.pathname === "/v1/payouts") return [200, { object: "list", data: payouts, has_more: false }];
  if (u.pathname === "/v1/balance_transactions") return [200, { object: "list", data: parts[u.searchParams.get("payout")] || [], has_more: false }];
  return [404, { error: { message: "not here" } }];
};
const fire = async obj => {
  const raw = JSON.stringify({ id: `evt_qbo2_${obj.id}_${obj.amount_refunded}`, type: "charge.refunded", account: ACCT, data: { object: obj } }), t = Math.floor(testNow() / 1000);
  const v1 = crypto.createHmac("sha256", process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest").update(`${t}.${raw}`).digest("hex");
  return (await fetch(BASE + "/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": `t=${t},v1=${v1}` }, body: raw })).status;
};

// ── READING WHAT QUICKBOOKS GOT ───────────────────────────────────────────
const cents = l => Math.round(l.Amount * 100), accountOf = l => books.Item.find(i => i.Id === l.SalesItemLineDetail.ItemRef.value).IncomeAccountRef.value;
const landed = t => t.Line.map(l => [accountOf(l), cents(l)]).sort();
const by = (kind, doc) => books[kind].filter(t => t.DocNumber === doc);
const TABLES = ["books_check_rows", "books_checks", "bookkeeping_entries", "gift_refund_facts", "processor_payouts", "gift_bookkeeping_syncs", "bookkeeping_customers", "bookkeeping_connections", "pos_sales", "memberships", "membership_levels",
  "auction_items", "auctions", "event_attendees", "events", "pledges", "peer_fundraisers", "thank_you_drafts", "receipts", "interactions", "fin_transactions", "tasks", "threads", "gifts", "campaigns", "donors", "fin_funds", "user_sessions", "users"];

(async () => {
  const S = [await serve(Number(process.env.BOOKKEEPING_MOCK_PORT || 5632), quickbooks), await serve(STRIPE_MOCK_PORT, stripe)];
  const wipe = async () => { for (const t of TABLES) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {}); await q("DELETE FROM orgs WHERE id=$1", [ORG]).catch(() => {}); };
  try {
    await wipe();
    await q("INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,qbo_sync_enabled,stripe_account_id) VALUES ($1,'Fernhill Players','fernhill-players',1,'active','team',true,$2)", [ORG, ACCT]);
    await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_qbo2',$1,'admin@qbo2-fixture.org',$2,'Every Kind','admin')", [ORG, bcrypt.hashSync("loadtest1234", 4)]);
    await q("INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ('fnd_q2',$1,'General',false)", [ORG]);
    await q("INSERT INTO campaigns (id,org_id,name) VALUES ('cmp_q2',$1,'Camp week')", [ORG]);
    await q("INSERT INTO donors (id,org_id,name,email,person_types) VALUES ('d_q2',$1,'Wren Adeyemi','wren@qbo2-fixture.org','[\"donor\"]'::jsonb)", [ORG]);
    const gift = (id, amount, x = {}) => { const row = { id, org_id: ORG, donor_id: "d_q2", amount, date: D, type: "online", fund_id: "fnd_q2", payment_method: "card", created_by: "system:test", ...x }, k = Object.keys(row);
      return q(`INSERT INTO gifts (${k.join(",")}) VALUES (${k.map((_, i) => "$" + (i + 1)).join(",")})`, Object.values(row)); };
    await gift("g_q2_one", 25); await gift("g_q2_monthly", 30, { provider_recurring_ref: "sub_q2", stripe_payment_id: "pi_q2_monthly" });
    await gift("g_q2_ticket", 100, { quid_pro_quo_value: 40, stripe_payment_id: "pi_q2_ticket" }); await gift("g_q2_member", 50, { quid_pro_quo_value: 15 }); await gift("g_q2_auction", 80, { quid_pro_quo_value: 80 });
    await gift("g_q2_peer", 35, { peer_fundraiser_id: "pf_q2", campaign_id: "cmp_q2" });
    await q("INSERT INTO pledges (id,org_id,donor_id,amount,is_match) VALUES ('pl_q2',$1,'d_q2',70,true)", [ORG]); await gift("g_q2_match", 70, { pledge_id: "pl_q2" });
    await gift("g_q2_kind", 500, { type: "in-kind" }); await gift("g_q2_stock", 900, { type: "stock" });
    await gift("g_q2_unsent", 20); await gift("g_q2_unsent_back", -5, { refund_of: "g_q2_unsent", type: "refund" });        // refunded before it ever went
    await q("INSERT INTO events (id,org_id,name,event_type,date) VALUES ('ev_q2',$1,'Autumn supper','gala',$2)", [ORG, D]);
    await q("INSERT INTO event_attendees (id,event_id,org_id,name,registration_gift_id) VALUES ('ea_q2','ev_q2',$1,'Wren Adeyemi','g_q2_ticket')", [ORG]);
    await q("INSERT INTO membership_levels (id,org_id,name,price,term) VALUES ('ml_q2',$1,'Friend',50,'12_months')", [ORG]);
    await q("INSERT INTO memberships (id,org_id,donor_id,level_id,joined_on,starts_on,gift_id) VALUES ('mb_q2',$1,'d_q2','ml_q2',$2,$2,'g_q2_member')", [ORG, D]);
    await q("INSERT INTO pos_sales (id,org_id,external_id,occurred_on,total_cents,gift_cents,other_cents) VALUES ('pos_q2',$1,'sq_q2',$2,1700,500,1200)", [ORG, D]);
    const mapping = { mode: "salesreceipt", bankChosen: true, startDate: "2026-09-01", depositAccount: { id: BANK, name: "Checking" }, feeAccount: { id: FEES, name: "Fees" },
      funds: { fnd_q2: { ...to(GEN), classId: CLASS, className: "Programs" } }, campaigns: { cmp_q2: to(CAMP) } };
    await q(`INSERT INTO bookkeeping_connections (id,org_id,vendor,status,realm_id,mapping,created_by,created_by_name) VALUES ('bkc_q2',$1,'quickbooks','active',$2,$3::jsonb,'system:test','qbo2 suite')`, [ORG, REALM, JSON.stringify({ qbo: mapping })]);
    const tok = await login("admin@qbo2-fixture.org"), sync = async () => { const w = writes, r = await api("POST", "/qbo/sync", tok, { all: true }); return { ...r.body, status: r.status, wrote: writes - w }; };
    const pending = async () => (await api("GET", "/qbo/pending", tok)).body, preview = async () => (await api("POST", "/qbo/sync/preview", tok, { all: true })).body;

    // Every refund, sale and void in Pending opens its one row, at its own amount.
    const opened = async p => { const out = []; for (const x of [...p.refunds, ...p.sales.rows, ...p.voided]) {
      const b = (await api("GET", `/figures/${x.source.key}/rows?${new URLSearchParams(x.source.params)}`, tok)).body; out.push([x.id, (b.rows || []).map(w => Math.round(w.amount * 100))]); } return out; };
    const asShown = p => [...p.refunds, ...p.sales.rows, ...p.voided].map(x => [x.id, [Math.round(x.amount * 100)]]);

    // ── §1 · A SALE WAITS FOR ITS OWN ACCOUNT ──────────────────────────────
    const p0 = await pending(), why = id => ((p0.rows || []).find(r => r.giftId === id) || {}).problem || "";
    ok("§1 a ticket with no account chosen waits, and says the $40.00 is a sale and not a gift", /\$40\.00 of this paid for a ticket, which is a sale and not a gift, and "Event tickets" has no QuickBooks account/.test(why("g_q2_ticket")), why("g_q2_ticket"));
    ok("§1 register sales say how many, how much and why", /^1 sale at the register \(\$12\.00\) isn't sent/.test(p0.sales.sentence || ""), p0.sales);
    ok("§1 in-kind gifts and stock aren't waiting, and Pending says they aren't sent", !p0.rows.some(r => /kind|stock/.test(r.giftId)) && /In-kind gifts and gifts of stock aren't sent/.test(p0.notSent), p0.notSent);
    const types = { recurring: to(MONTHLY), matching: to(MATCH), ticket: { ...to(TICKETS), locationId: PLACE, locationName: "Main hall" }, membership: to(MEMBERS), sale: to(SALES) };
    const lists = (await api("POST", "/qbo/lists", tok)).body;
    is("§1 the company's locations are offered", (lists.locations || []).map(x => x.name), ["Main hall"]);
    const put = await api("PUT", "/qbo/mapping", tok, { ...mapping, types });
    is("§1 the mapping keeps every kind's account and its location", [put.status, (await api("GET", "/qbo", tok)).body.mapping.types.ticket.locationId], [200, PLACE]);

    // ── §2 · EVERY KIND, ONCE, WHERE ITS MAPPING SAYS ──────────────────────
    const p2 = await pending(); is("§2 the register sale in Pending opens the sale", [p2.sales.rows.length, await opened(p2)], [1, asShown(p2)]);
    const list = await preview(), s1 = await sync();
    const want = { g_q2_one: [[GEN, 2500]], g_q2_monthly: [[MONTHLY, 3000]], g_q2_ticket: [[GEN, 6000], [TICKETS, 4000]], g_q2_member: [[GEN, 3500], [MEMBERS, 1500]], g_q2_auction: [[SALES, 8000]],
      g_q2_peer: [[CAMP, 3500]], g_q2_match: [[MATCH, 7000]], pos_q2: [[SALES, 1200]], g_q2_unsent: [[GEN, 1500]] };
    for (const [doc, lines] of Object.entries(want)) is(`§2 ${doc}: one sales receipt, ${lines.map(([a, c]) => `$${c / 100} on ${names[a]}`).join(" and ")}`, by("SalesReceipt", doc).map(landed), [lines]);
    is("§2 the ticket's receipt names the location its kind is mapped to", (by("SalesReceipt", "g_q2_ticket")[0] || {}).DepartmentRef, { value: PLACE });
    is("§2 nothing else was written, and a refund of a gift that hadn't gone sent nothing", [s1.wrote, books.SalesReceipt.length, books.RefundReceipt.length], [9, 9, 0]);
    is("§2 what was sent is what the list said", s1.sentCents, list.totalCents);
    is("§2 a second press writes nothing", [(await sync()).wrote, (await pending()).count], [0, 0]);

    // ── §3 · A REFUND, A PART REFUND, A VOID ───────────────────────────────
    await gift("g_q2_one_back", -25, { refund_of: "g_q2_one", date: "2026-09-20", type: "refund" });
    is("§3 Stripe's own refunds are taken", [await fire({ id: "ch_q2_t", payment_intent: "pi_q2_ticket", amount: 10000, amount_refunded: 1000 }), await fire({ id: "ch_q2_m", payment_intent: "pi_q2_monthly", amount: 3000, amount_refunded: 3000 })], [200, 200]);
    const del = await api("DELETE", "/gifts/g_q2_member?membership=keep", tok);
    ok("§3 the membership's gift is voided in Steward", del.status < 300, del);
    const pr = await pending(); is("§3 three refunds and the void each open one row at the amount shown", [pr.refunds.length, pr.voided.length, await opened(pr)], [3, 1, asShown(pr)]);
    const list2 = await preview();
    is("§3 the list shows three refunds as minus money", [list2.refunds, list2.totalCents], [3, -6500]);
    const s2 = await sync(), back = books.RefundReceipt.map(landed).map(x => JSON.stringify(x)).sort();
    is("§3 one refund receipt each: the whole gift, the whole monthly gift, and $10 of the ticket cut $6 gift and $4 ticket", back, [[[GEN, 2500]], [[GEN, 600], [TICKETS, 400]], [[MONTHLY, 3000]]].map(x => JSON.stringify(x)).sort());
    is("§3 nothing was sent for the void", [s2.wrote, s2.sentCents], [3, -6500]);
    is("§3 a second press refunds nothing twice", [(await sync()).wrote, books.RefundReceipt.length], [0, 3]);
    await fire({ id: "ch_q2_t", payment_intent: "pi_q2_ticket", amount: 10000, amount_refunded: 1000 }); await fire({ id: "ch_q2_t2", payment_intent: "pi_q2_ticket", amount: 10000, amount_refunded: 10000 });
    is("§3 the rest of the ticket goes back as exactly what was left on each account", [(await sync()).wrote, landed(books.RefundReceipt[3] || { Line: [] })], [1, [[GEN, 5400], [TICKETS, 3600]]]);
    const p3 = await pending();
    is("§3 only the void is named, with the link to its receipt", p3.voided.map(v => [v.id, v.cents, v.sentence, /salesreceipt\?txnId=\d+/.test(v.link)]), [["g_q2_member", 5000, "Voided in Steward after it was sent. Void it in QuickBooks too.", true]]);
    await api("POST", "/qbo/skip", tok, { giftIds: ["g_q2_member"], voided: true });
    is("§3 once somebody says it is done, it goes", (await pending()).voided.length, 0);

    // ── §4 · ONE PAYOUT, ONE DEPOSIT, FOR WHAT REACHED THE BANK ────────────
    await api("PUT", "/qbo/mapping", tok, { ...mapping, types, mode: "deposit" });
    await gift("g_q2_pa", 100, { stripe_payment_id: "pi_q2_a", processor_fee_amount: 3.2, date: "2026-10-01" }); await gift("g_q2_pb", 60, { stripe_payment_id: "pi_q2_b", processor_fee_amount: 2.04, date: "2026-10-01", quid_pro_quo_value: 20, event_id: "ev_q2" });
    await gift("g_q2_pc", 45, { stripe_payment_id: "pi_q2_c", date: "2026-10-01" }); await gift("g_q2_pb_back", -10, { refund_of: "g_q2_pb", date: "2026-10-02", type: "refund" });
    const bt = (id, type, amount, fee, pi) => ({ id, object: "balance_transaction", type, amount, fee, net: amount - fee, source: pi ? { id: "src_" + id, payment_intent: pi } : null });
    const paid = (id, amount, day, list_) => { payouts.unshift({ id, object: "payout", amount, automatic: true, status: "paid", arrival_date: Date.parse(day + "T00:00:00Z") / 1000 }); parts[id] = list_; };
    paid("po_q2_1", 10000 + 6000 - 320 - 204 - 1000 - 50, "2026-10-04", [bt("t1", "charge", 10000, 320, "pi_q2_a"), bt("t2", "charge", 6000, 204, "pi_q2_b"), bt("t3", "refund", -1000, 0, "pi_q2_b"), bt("t4", "stripe_fee", -50, 0)]);
    paid("po_q2_2", 4100, "2026-10-05", [bt("t5", "charge", 4500, 161, "pi_q2_c"), bt("t6", "adjustment", -239, 0)]);
    const l4 = await preview(), s4 = await sync(), dep = books.Deposit[0] || { Line: [] }, total = dep.Line.reduce((n, l) => n + cents(l), 0);
    is("§4 one deposit, adding up to the $144.26 that reached the bank", [books.Deposit.length, total, s4.sentCents, dep.TxnDate], [1, 14426, 14426, "2026-10-04"]);
    const lines = dep.Line.map(l => [l.DepositLineDetail.AccountRef.value, cents(l)]), only = f => lines.filter(([a, c]) => f(a, c)).reduce((n, [, c]) => n + c, 0);
    is("§4 the gifts, the ticket's value, the $10 refund and the $5.74 of fees are its lines", [only((a, c) => a !== FEES && c > 0), only((a, c) => a === TICKETS && c > 0), only((a, c) => a !== FEES && c < 0), only(a => a === FEES)], [16000, 2000, -1000, -574]);
    const held = (l4.held || []).find(h => h.giftId === "g_q2_pc") || {};
    ok("§4 the payout that doesn't foot is held, with the $2.39 named, and never rounded", /\$41\.00 reached the bank/.test(held.sentence) && /\$2\.39/.test(held.sentence) && !books.Deposit.some(d => d.Line.some(l => cents(l) === 4500)), held);
    is("§4 a second press writes nothing, and the refund inside the deposit isn't sent again by itself", [(await sync()).wrote, books.RefundReceipt.length], [0, 4]);
    const own = await q("SELECT status, txn_type FROM bookkeeping_entries WHERE org_id=$1 AND source_key='row:g_q2_pb_back'", [ORG]);
    is("§4 that refund is on file as part of the deposit", own.map(r => [r.status, r.txn_type]), [["synced", "Deposit"]]);
    const anon = await q("SELECT COUNT(*)::int AS n FROM bookkeeping_entries WHERE org_id=$1 AND (created_by IS NULL OR created_by='')", [ORG]);
    is("every entry says who sent it", anon[0].n, 0);
    is("no request number was sent to QuickBooks twice", numbers.repeated, []);

    // ── §5 · CARD PAYOUTS FOR EVERYONE, QUICKBOOKS OR NOT (FIX-314) ────────
    await require("./lib/fix314Checks").run({ stripeSays: (acct, says) => { others[acct] = says; }, asked: () => asks });
  } finally { await wipe(); S.forEach(s => { s.closeAllConnections(); s.close(); }); await closeDb(); }
  summary();
})().catch(e => { console.error(e); process.exit(1); });
