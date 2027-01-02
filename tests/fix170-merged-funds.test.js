// tests/fix170-merged-funds.test.js · FIX-170. A GIFT NEVER LANDS IN A FUND THAT WAS MERGED AWAY.
// guards: INV-23 (docs/INVARIANTS.md)
//
// "Youth choir" is merged into "Garden beds". Every page, plan and gift follows, and Undo puts each one back. A gift is always
// followed to `gifts.fund_id` AND its books line, never to the page's own fund_id: that is what hid this.
//   §1  where the next gift goes, by every door
//   §2  a search of every text and JSON column in the database for the old fund's id, then Undo, and everything as it was
//   §3  what she reads: the count, and what an Undo had to leave
//   §4  three funds merged one into the next, undone in both orders
//   §5  a fund that is removed: with a page, with only a waiting draft, with nothing
//   §6  a gift and a merge at the same moment
//   §7  the client's fund lists
//   §8  two campaigns merged: every place that names one, and where the next gift goes
//   §9  two campaign pages, one merge after another, what was changed since, a group and its journey, gifts put back
//   §10 a gift, a pledge or a file and a campaigns' merge at the same moment
//   §11 what was done while two campaigns were one, and Undo: gifts cleared or moved, a refund, a file that says the old name
//
// HOW IT GOES RED (each planted, see docs/history/FIX-170.md for the counts): form_config taken out of the merge's places;
// awayMap finding no merge; settle() returning at once; unmap not comparing what is there now; wentLive doing nothing.
"use strict";
const http = require("http"), qs = require("querystring"), bcrypt = require("bcryptjs");
const { ok, summary, api, q, closeDb, BASE, STRIPE_MOCK_PORT, civilToday } = require("./helpers");
const stripeLib = require("stripe");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");
const RUN = require("crypto").randomBytes(3).toString("hex"), only = process.env.FIX170_ONLY;
const TODAY = civilToday();
const pause = ms => new Promise(r => setTimeout(r, ms));

// ── A stand-in for Stripe: which fund checkout hands over ───────────────────
const asked = [];
const bank = require("./lib/disputeStand").stand();   // what it says of a dispute: FIX-207 asks
const stripe = http.createServer((req, res) => {
  let b = ""; req.on("data", c => b += c);
  req.on("end", () => {
    if (bank.answer(req, res)) return;
    const f = qs.parse(b);
    if (/checkout\/sessions/.test(req.url) && req.method === "POST") asked.push(f);
    if (/payment_intents/.test(req.url) && req.method === "POST") asked.push(f);
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ id: "cs_f170_" + asked.length, object: "checkout.session", status: "succeeded", url: "https://checkout.stripe.test/f170", charges_enabled: true, data: [] }));
  });
});
const metadata = f => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [(/^metadata\[(\w+)\]$/.exec(k) || [])[1], v]).filter(([k]) => k));

let made = 0, events = 0;
const orgs = [];
async function org(funds = ["Garden beds", "Youth choir", "Meals"]) {
  const key = `${RUN}${++made}`, O = `org_f170_${key}`, U = `u_f170_${key}`, mail = `wren-${key}@f170.invalid`;
  orgs.push(O);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,onboarded_at,receipt_address,legal_name,ein,stripe_connected,stripe_charges_enabled,stripe_account_id)
           VALUES ($1,'Saltmarsh Commons',$1,1,'active','team','America/New_York',NOW(),'12 Quay St, Saltmarsh, ME 04101','Saltmarsh Commons Inc','12-3456781',true,true,'acct_'||$1)`, [O]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Wren Hale','admin')`, [U, O, mail, bcrypt.hashSync("loadtest1234", 4)]);
  const t = (await api("POST", "/auth/login", null, { email: mail, password: "loadtest1234" })).body.token, id = {}, name = {};
  const fund = async n => { id[n] = (await api("POST", "/finance/funds", t, { name: n })).body.id; name[id[n]] = n; await q("UPDATE fin_funds SET public_name=name WHERE id=$1", [id[n]]); return id[n]; };
  for (const n of funds) await fund(n);
  const nm = f => (f ? name[f] || `?${f}` : "no fund");
  const p = await api("POST", "/donors", t, { name: "Dana Whitlow", email: `dana-${key}@f170.invalid` }), D = p.body.id || p.body.donor.id;
  const k = { O, U, t, id, nm, D, key, fund };
  k.call = (m, path, body) => api(m, path, t, body);
  const good = async (what, r) => { const x = await r; if (x.status > 299) throw new Error(`${what}: ${x.status} ${x.text}`); return x.body; };
  // A page, its fund picked in the page editor (what the editor's Fund box saves) or offered as a list, and published.
  k.fixed = f => ({ fundId: f ? id[f] : null, form: { designation: f ? { mode: "fixed", fundId: id[f], fundIds: [] } : { mode: "none", fundId: null, fundIds: [] } }, formSet: true });
  k.choice = (...fs) => ({ form: { designation: { mode: "choice", fundId: null, fundIds: fs.map(f => id[f]) } }, formSet: true });
  k.wait = (pg, settings, from) => api("PUT", `/giving-pages/${pg}/page/settings`, t, { settings, ...(from ? { from } : {}) });
  k.publish = pg => api("POST", `/giving-pages/${pg}/page/publish`, t, {});
  k.page = async (title, settings, extra = {}) => {
    const b = await good("page", api("POST", "/giving-pages", t, { title, story: "Help us", goalAmount: 5000, ...extra }));
    await q("UPDATE giving_pages SET status='active' WHERE id=$1", [b.id]);
    if (settings) { await good("settings", k.wait(b.id, settings)); await good("publish", k.publish(b.id)); }
    return b.id;
  };
  k.row = async pg => (await q("SELECT * FROM giving_pages WHERE id=$1", [pg]))[0];
  k.fundOf = async g => { if (!g) return "no gift"; const [r] = await q("SELECT g.fund_id, f.fund_id AS books FROM gifts g LEFT JOIN fin_transactions f ON f.gift_id=g.id WHERE g.id=$1", [g]); return !r ? "no gift" : r.fund_id === r.books ? nm(r.fund_id) : `${nm(r.fund_id)}, books ${nm(r.books)}`; };
  k.hook = async (type, object) => {
    if (/^charge\.dispute\./.test(type)) bank.put(object);
    const payload = JSON.stringify({ id: `evt_${RUN}${++events}`, object: "event", type, account: "acct_" + O, created: Math.floor(Date.parse(TODAY) / 1000) + 50000, data: { object } });
    const sig = stripeLib.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest" });
    return (await fetch(BASE + "/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": sig }, body: payload })).status;
  };
  // Stripe's word that a payment went through, carrying what the checkout was given. Answers the gift's fund, books checked.
  k.paid = async (md, o = {}) => {
    const n = ++events, pi = `pi_${RUN}${n}`, cents = o.cents || 2500 + n;
    await k.hook("payment_intent.succeeded", { id: pi, object: "payment_intent", amount: cents, amount_received: cents, currency: "usd", receipt_email: o.customer ? null : `ada${n}@f170.invalid`, customer: o.customer || null, invoice: null, metadata: { donor_name: "Ada Fernwood", org_id: O, ...md } });
    const [g] = await q("SELECT id FROM gifts WHERE stripe_payment_id=$1", [pi]);
    return g ? g.id : null;
  };
  // A donor gives on a page: checkout, then Stripe's word. Answers where the money is, or why it was refused.
  k.give = async (pg, f) => {
    const at = asked.length;
    const r = await api("POST", `/donate/${O}`, null, { amount: 25, firstName: "Ada", lastName: "Fernwood", email: `ada${++events}@f170.invalid`, frequency: "once", ...(pg ? { givingPageId: pg } : {}), ...(f ? { fundId: id[f] } : {}) });
    if (asked.length === at) return `refused ${r.status} ${r.text}`;
    const md = metadata(asked[at]), says = asked[at]["line_items[0][price_data][product_data][name]"];
    const to = await k.fundOf(await k.paid(md));
    return nm(md.fund_id) === to ? (f && !pg && !String(says).includes(to) ? `${to}, but checkout said ${says}` : to) : `checkout ${nm(md.fund_id)}, gift ${to}`;
  };
  k.gift = async (parts, date = TODAY) => {   // the same amount on the same day is a second gift, she says
    const lines = Object.entries(parts).map(([n, a]) => ({ fundId: id[n], amount: a })), amount = lines.reduce((s, l) => s + l.amount, 0);
    const b = await good("gift", api("POST", `/donors/${D}/gifts`, t, { amount, date, confirmOnFile: true, ...(lines.length > 1 ? { fundLines: lines } : { fund_id: lines[0].fundId }) }));
    return (b.gift || b).id;
  };
  const body = (keep, gone) => ({ keeperId: id[keep], mergeIds: [].concat(gone).map(n => id[n]) });
  k.look = (a, b) => api("POST", "/finance/funds/merge/preview", t, body(a, b));
  k.merge = (a, b) => api("POST", "/finance/funds/merge", t, body(a, b));
  k.undo = m => api("POST", `/finance/funds/merge/${m.body.mergeId}/undo`, t, {});
  k.plan = (n, f) => k.hook("checkout.session.completed", { id: `cs_${key}${n}`, object: "checkout.session", mode: "subscription", subscription: `sub_${key}${n}`, customer: `cus_${key}${n}`, amount_total: 3000, payment_status: "paid",
    customer_details: { email: `mo${n}-${key}@f170.invalid`, name: "Mo Ray" }, metadata: { org_id: O, donor_email: `mo${n}-${key}@f170.invalid`, donor_name: "Mo Ray", frequency: "monthly", fund_id: id[f] } });
  k.planFund = async n => nm(((await q("SELECT fund_id FROM recurring_subscriptions WHERE stripe_subscription_id=$1", [`sub_${key}${n}`]))[0] || {}).fund_id);
  return k;
}

// ── Every text and JSON column of every table, and which still hold `id` ─────
let COLS = null;
async function searchAll(id) {
  COLS = COLS || await q(`SELECT c.table_name AS t, array_agg(c.column_name::text) AS cs FROM information_schema.columns c
     JOIN information_schema.tables x ON x.table_schema=c.table_schema AND x.table_name=c.table_name AND x.table_type='BASE TABLE'
    WHERE c.table_schema='public' AND c.data_type IN ('text','jsonb','json','ARRAY','character varying') GROUP BY 1 ORDER BY 1`);
  const out = [];
  for (const { t, cs } of COLS) {
    const [r] = await q(`SELECT ${cs.map((c, i) => `COUNT(*) FILTER (WHERE position($1 IN "${c}"::text) > 0) AS c${i}`).join(", ")} FROM "${t}"`, [id]);
    cs.forEach((c, i) => { if (Number(r["c" + i])) out.push(`${t}.${c}`); });
  }
  return out.sort();
}
// History, which says what was true that day. A new table that keeps a fund is not here, so it turns §2 red.
const HISTORY = new Set(["fin_funds.id", "fund_merges.merged_ids", "fund_merges.funds", "fund_merges.moved",   // the fund itself, and the merge's own row
  "fin_audit_log.before_fields", "fin_audit_log.after_fields", "fin_audit_log.changes", "fin_audit_log.entity_id", "fin_audit_log.path", "fin_audit_log.summary",   // the audit trail
  "giving_page_versions.snapshot",   // earlier versions of a page: Restore follows the merge
  "events_outbox.payload", "job_queue.payload", "webhook_deliveries.payload", "person_signals.facts", "person_signals.source_id",   // what happened, already told
  "source_mappings.mapping", "source_message_gifts.fund_id",   // a connected company: what she chose is only added to, and is read through the merge
  "bookkeeping_connections.mapping",   // which QuickBooks account each fund uses: decided there, never by a merge
  "insight_reviews.row_data"]);   // a row taken out as "Not a gift": it follows the merge when it is put back

// Everything of the organization's that a merge or its Undo may write, whole rows.
const PLACES = ["gifts", "gift_fund_lines", "fin_transactions", "giving_pages", "portal_pages", "recurring_subscriptions", "offline_recurring_plans", "impact_updates", "cultivation_templates", "saved_reports", "audiences", "donor_list_views",
  "saved_dashboards", "fin_funds", "grants", "receipts"];
const snapshot = async O => { const out = {}; for (const t of PLACES) out[t] = (await q(`SELECT to_jsonb(x) - 'updated_at' AS r FROM ${t} x WHERE org_id=$1 ORDER BY 1`, [O])).map(r => r.r); return out; };
const differs = (a, b) => PLACES.filter(t => JSON.stringify(a[t]) !== JSON.stringify(b[t]));

// An organization with three campaigns as well. c: their ids. Every gift is followed to gifts.campaign_id AND the name it carries.
async function campaigns() {
  const k = await org(), c = k.c = {}, name = {};
  for (const n of ["Spring appeal", "Winter appeal", "Fall appeal"]) { c[n] = (await k.call("POST", "/gift-attribution/campaign", { name: n })).body.id; name[c[n]] = n; await q("UPDATE campaigns SET goal_amount=900 WHERE id=$1", [c[n]]); }
  k.camp = async n => (await q("SELECT * FROM campaigns WHERE id=$1", [c[n]]))[0];
  k.join = (keep, gone) => k.call("POST", "/campaign-tidy/merge", { keepId: c[keep], mergeIds: [c[gone]] });
  k.split = m => k.call("POST", `/campaign-tidy/merge/${m.body.mergeId}/undo`, {});
  k.campOf = async g => { const [r] = g ? await q("SELECT campaign_id AS c, campaign AS n FROM gifts WHERE id=$1", [g]) : []; const on = r && (name[r.c] || "none"); return !r ? "no gift" : !r.n || r.n === on ? on : `${on}, named ${r.n}`; };
  k.toward = async (pg, body = {}) => {
    const at = asked.length, r = await api("POST", `/donate/${k.O}`, null, { amount: 25, firstName: "Ada", lastName: "Fernwood", email: `ada${++events}@f170.invalid`, frequency: "once", ...(pg ? { givingPageId: pg } : {}), ...body });
    if (asked.length === at) return `refused ${r.status} ${r.text}`;
    const md = metadata(asked[at]), to = await k.campOf(await k.paid(md));
    return name[md.campaign_id] === to ? to : `checkout ${name[md.campaign_id]}, gift ${to}`;
  };
  return k;
}
// A campaign's own row, its merge, and the email it may be: who it went to stays with the email that went out.
const CAMPAIGN_HISTORY = new Set(["campaigns.id", "campaign_merges.merged_ids", "campaign_merges.detail", "campaign_merges.moved", "ask_pins.plan"]);   // a pinned question is read through the merge
const campaignRows = async O => { const out = {}; for (const t of [...PLACES, "campaigns", "pledges", "tasks", "events", "appeals"]) out[t] = JSON.stringify((await q(`SELECT to_jsonb(x) - 'updated_at' AS r FROM ${t} x WHERE org_id=$1 ORDER BY 1`, [O])).map(r => r.r)); return out; };

const SECTIONS = {
  // ── §1 ─────────────────────────────────────────────────────────────────
  async "§1"() {
    const k = await org(), { t, O, D, id } = k, C = "Youth choir", G = "Garden beds";
    const fixed = await k.page("Fixed", k.fixed(C)), both = await k.page("Both", k.choice(G, C)), three = await k.page("Three", k.choice(C, "Meals"));
    const plain = await k.page("Settings", null, { fundId: id[C] });
    const draft = await k.page("Draft", null); await k.wait(draft, { title: "Waiting", ...k.fixed(C) });
    const old = await k.page("Old", k.fixed(C)); await k.wait(old, { title: "Second", ...k.fixed(null) }); await k.publish(old);
    const settled = await k.page("Saved later", null);
    await api("PUT", "/portal-page/draft", t, { widgets: [{ type: "funds", heading: "Give", fundIds: [id[G], id[C]] }] });
    await api("POST", "/portal-page/publish", t, {});
    await k.plan("a", C);
    const off = await api("POST", `/donors/${D}/offline-plans`, t, { amount: 20, interval: "month", frequency: "monthly", startDate: TODAY, startedOn: TODAY, method: "Check", fundId: id[C] });
    const A = "acct_" + O, disputed = `pi_dp${k.key}`, dispute = (type, status) => k.hook(`charge.dispute.${type}`, { id: `dp_${k.key}`, object: "dispute", payment_intent: disputed, charge: `ch_${k.key}`, amount: 2500, currency: "usd", status, reason: "fraudulent" });
    await k.hook("payment_intent.succeeded", { id: disputed, object: "payment_intent", amount: 2500, amount_received: 2500, currency: "usd", receipt_email: `lost-${k.key}@f170.invalid`, metadata: { donor_name: "Lou Ash", org_id: O, fund_id: id[C] } });
    await dispute("created", "needs_response"); await dispute("closed", "lost");
    const [acc] = await q("SELECT id FROM accounts WHERE org_id=$1 AND type='expense' LIMIT 1", [O]);
    await k.call("POST", "/finance/transactions", { date: TODAY, description: "Robes", vendorDonor: "Shop", amount: 40, type: "expense", accountId: acc && acc.id, fundId: id[C] });
    await k.call("POST", "/grants", { funder: "Reed Trust", program: "Choir", amount: 500, status: "researching", fundId: id[C], restriction: "program_restricted" }); await q("UPDATE grants SET fund_id=$2 WHERE org_id=$1", [O, id[C]]);
    const rowOf = async (tb, more = "") => (await q(`SELECT id, fund_id FROM ${tb} WHERE org_id=$1 ${more}`, [O]))[0], undos = [];
    for (const [kind, tb, more] of [["transaction", "fin_transactions", "AND type='expense'"], ["grant", "grants"]]) { const row = await rowOf(tb, more), r = await k.call("POST", `/removals/${kind}/${(row || {}).id}`, { choice: "keep" }); undos.push([tb, more, (row || {}).fund_id, (r.body.undoIds || [])[0], !(await rowOf(tb, more))]); }
    const before = await k.gift({ [C]: 10 }), trashed = [await k.gift({ [C]: 11 }), await k.gift({ [G]: 6, [C]: 4 })]; for (const g of trashed) await k.call("DELETE", `/gifts/${g}`);
    const m = await k.merge(G, C);
    ok("§1 the merge goes through", m.status === 200, m.body);
    const lands = async (what, got) => { const to = await got; ok(`§1 ${what}: the gift and its books line are on Garden beds`, to === G, to); };
    await lands("a gift made before", k.fundOf(before));
    for (const [g, what] of [[trashed[0], "a gift deleted before the merge and put back after"], [trashed[1], "one split between the two, the same"]]) { const r = await k.call("POST", `/gifts/${g}/restore`, {}); await lands(what, r.status === 200 ? k.fundOf(g) : `${r.status} ${r.text}`); }
    const lost = await q("SELECT r.id, r.fund_id FROM gifts g JOIN gifts r ON r.refund_of=g.id WHERE g.stripe_payment_id=$1", [disputed]); await dispute("funds_reinstated", "won");
    const [won] = await q("SELECT id FROM gifts WHERE stripe_payment_id=$1", [disputed]);
    ok("§1 what the bank took moved with its gift when the funds were merged", lost.length === 1 && k.nm(lost[0].fund_id) === G, lost); await lands("a dispute lost before the merge and won back after", k.fundOf(won && won.id));
    for (const [tb, more, was, undoId, gone] of undos) { await k.call("POST", "/removals/undo", { undoId }); const row = await rowOf(tb, more); ok(`§1 a row of ${tb} taken out before the merge and put back after is on Garden beds`, was === id[C] && gone && row && k.nm(row.fund_id) === G, [was, undoId, gone, row]); }
    const OLD = `${+TODAY.slice(0, 4) - 2}-03-0`, file = async (path, body) => { const r = await k.call("POST", path, body); return [r.status, r.body.sentence || r.body, (await q("SELECT fund_id FROM gifts WHERE org_id=$1 AND campaign='File'", [O])).map(g => k.nm(g.fund_id)).join()]; };
    const row = { donorName: "Dana Whitlow", name: "Dana Whitlow", campaign: "File" };
    const f1 = await file("/donors/import-combined", { donors: [], linkToExisting: true, gifts: [{ ...row, amount: 61, date: OLD + 1, fund: C }, { ...row, amount: 62, date: OLD + 2, fund: "The choir" }], fundMatches: { "The choir": id[C] } });
    ok("§1 a workbook with gifts older than a month: the fund's old name, and her own answer that named it, are Garden beds", f1[0] < 300 && f1[2] === `${G},${G}`, f1);
    const f2 = await file("/gifts/import-history", { gifts: [{ donorId: D, amount: 63, date: OLD + 3, fund_id: id[C], campaign: "File" }] });
    ok("§1 …and so is an old gift in a gift history file", f2[0] < 300 && f2[2] === `${G},${G},${G}`, f2);
    await lands("a page whose fund was picked in the page editor", k.give(fixed));
    await lands("a page where the donor chooses, and picks the kept fund", k.give(both, G));
    await lands("a page opened before the merge, where the donor picks Youth choir", k.give(both, C));
    await lands("the same, on a list that didn't have the kept fund", k.give(three, C));
    await lands("a page whose fund was picked in Settings", k.give(plain));
    await k.publish(draft); await lands("a waiting draft that named Youth choir, then published", k.give(draft));
    ok("§1 …and the page itself says so, in both places it keeps a fund", k.nm((await k.row(draft)).fund_id) === G && k.nm(((await k.row(draft)).form_config || {}).designation.fundId) === G, await k.row(draft).then(r => [r.fund_id, r.form_config]));
    const vs = (await k.call("GET", `/giving-pages/${old}/page/history`)).body.versions, was = vs.find(v => v.number === 2);
    const re = await k.call("POST", `/giving-pages/${old}/page/history/${was.id}/restore`, {});
    await lands("an older version of the page, restored", re.status === 200 ? k.give(old) : JSON.stringify(re.body));
    ok("§1 …and that page names it in both places too", k.nm((await k.row(old)).fund_id) === G && k.nm((await k.row(old)).form_config.designation.fundId) === G);
    await lands("a donor portal fund card, or the organization's own form", k.give(null, C));
    await lands("a donor who was already paying when the merge happened", k.fundOf(await k.paid({ fund_id: id[C] })));
    await lands("a monthly card plan that was running", k.fundOf(await k.paid({}, { customer: `cus_${k.key}a` })));
    await k.plan("b", C);
    ok("§1 a monthly card plan whose first payment was under way names Garden beds", await k.planFund("b") === G, await k.planFund("b"));
    await lands("…and so does its next charge", k.fundOf(await k.paid({}, { customer: `cus_${k.key}b` })));
    const [op] = await q("SELECT fund_id FROM offline_recurring_plans WHERE org_id=$1", [O]);
    ok("§1 a monthly plan staff record by hand names Garden beds", off.status < 300 && op && k.nm(op.fund_id) === G, [off.status, off.body, op]);
    for (const [how, body] of [["one fund", { amount: 12, fund_id: id[C], fundId: id[C] }], ["split between both, from an older screen", { amount: 30, fundLines: [{ fundId: id[G], amount: 10 }, { fundId: id[C], amount: 20 }] }]]) {
      const r = await k.call("POST", `/donors/${D}/gifts`, { date: TODAY, ...body }), g = (r.body.gift || r.body).id;
      await lands(`a typed gift naming Youth choir (${how})`, k.fundOf(g));
      const n = g ? await q("SELECT 1 FROM gift_fund_lines WHERE gift_id=$1", [g]) : [0];
      ok("§1 …with no split left of one part", n.length === 0, n.length);
    }
    const three3 = await k.call("POST", `/donors/${D}/gifts`, { date: TODAY, amount: 60, fundLines: [{ fundId: id[G], amount: 10 }, { fundId: id[C], amount: 20 }, { fundId: id.Meals, amount: 30 }] }), g3 = (three3.body.gift || three3.body).id;
    const parts3 = (await q("SELECT fund_id, amount::float AS a FROM gift_fund_lines WHERE gift_id=$1", [g3])).map(l => `${k.nm(l.fund_id)} ${l.a}`).sort().join(", ");
    ok("§1 a gift split three ways from an older screen joins the two parts that are one fund now", parts3 === "Garden beds 30, Meals 30", [three3.status, parts3]);
    const mv = await k.gift({ Meals: 9 }), e = await k.call("PUT", `/gifts/${mv}`, { fund_id: id[C] });
    await lands("a gift edited onto Youth choir from an older screen", e.status === 200 ? k.fundOf(mv) : JSON.stringify(e.body));
    const s = await k.call("PUT", `/giving-pages/${settled}`, { fundId: id[C] });
    ok("§1 Settings saves a page onto Youth choir from an older list: the page is on Garden beds", s.status === 200 && k.nm((await k.row(settled)).fund_id) === G, [s.status, k.nm((await k.row(settled)).fund_id)]);
    const ed = await k.wait(settled, k.fixed(C)), ds = (await k.row(settled)).draft_settings || {};
    ok("§1 …and so is what the page editor saves", ed.status === 200 && k.nm(ds.fundId) === G && k.nm(ds.form.designation.fundId) === G, [ed.status, ed.body.error, ds.fundId]);
    const list = await k.wait(settled, k.choice(C, G, "Meals")), dl = ((await k.row(settled)).draft_settings || {}).form.designation;
    ok("§1 …a list naming both keeps it once, never refused", list.status === 200 && dl.mode === "choice" && dl.fundIds.map(k.nm).join() === "Garden beds,Meals", [list.status, list.body.error, dl]);
    const offered = async p => { const r = (await api("GET", `/forms/${p}/public`, null)).body, d = JSON.stringify(r); return [...d.matchAll(/"fundName":"([^"]+)"/g)].map(x => x[1]).join(); };
    ok("§1 the donor's list shows Garden beds once", await offered(both) === G && await offered(three) === "Garden beds,Meals", [await offered(both), await offered(three)]);
    const new1 = await k.call("POST", "/giving-pages", { title: "New", story: "x", fundId: id[C] });
    ok("§1 a page made on Youth choir from an older list is on Garden beds", new1.status === 201 && k.nm(new1.body.fund_id) === G, [new1.status, k.nm(new1.body.fund_id)]);
    const imp = await k.call("POST", "/impact-updates", { title: "News", body: "b", targets: [{ kind: "fund", id: id[C] }, { kind: "fund", id: id[G] }] });
    ok("§1 an impact update saved from an older list names Garden beds, once", imp.status === 201 && imp.body.targets.map(t => `${t.kind} ${k.nm(t.id)}`).join() === `fund ${G}`, imp.body);

    // Merged before this shipped: the page, its list and its card still hold the old id.
    await q(`UPDATE giving_pages SET fund_id=$2, form_config=jsonb_set(form_config,'{designation}',$3::jsonb), draft_settings=NULL WHERE id=$1`, [fixed, id[C], JSON.stringify({ mode: "fixed", fundId: id[C], fundIds: [] })]);
    await q(`UPDATE giving_pages SET form_config=jsonb_set(form_config,'{designation}',$2::jsonb), draft_settings=NULL WHERE id=$1`, [both, JSON.stringify({ mode: "choice", fundId: null, fundIds: [id[C], id[G]] })]);
    await q(`UPDATE portal_pages SET published=jsonb_set(published,'{0,fundIds}',$2::jsonb) WHERE org_id=$1`, [O, JSON.stringify([id[C], id[G]])]);
    await lands("a page merged away before this was built", k.give(fixed)); await lands("…and its list", k.give(both, C));
    const saw = (await k.call("GET", `/giving-pages/${fixed}/page`)).body.settings || {};
    ok("§1 …the page editor shows Garden beds, and the donor's list shows it once", k.nm(saw.fundId) === G && k.nm(saw.form.designation.fundId) === G && await offered(both) === G, [saw.fundId, saw.form && saw.form.designation, await offered(both)]);
    const agree = await assertSurfacesAgree(O, "after the merge", { ok, api, q, tok: t }).then(() => null, x => x.message);
    if (agree) ok("§1 the truth check ran", false, agree);
    // Later she makes a new fund with the merged one's name. A file that says it means the fund she has now.
    const y = await org(), old1 = y.id[C]; await y.merge(G, C); const now1 = await y.fund(C);
    await y.call("POST", "/donors/import-combined", { donors: [], linkToExisting: true, gifts: [{ ...row, amount: 64, date: OLD + 4, fund: C }], proposals: [{ donorName: "Dana Whitlow", purpose: "Robes", askAmount: "500", fund: C }] });
    const named = tb => q(`SELECT fund_id FROM ${tb} WHERE org_id=$1`, [y.O]).then(r => r.map(x => x.fund_id === now1 ? "new" : x.fund_id === old1 ? "put away" : y.nm(x.fund_id)).join()), took = [await named("gifts"), await named("opportunities")];
    ok("§1 a new fund that takes the merged fund's old name gets the gifts and the asks of a file that names it", took.join() === "new,new", took);
    // A company she connected by its own address says "Youth choir" in every message, and she matched that word to the fund.
    const z = await org(), co = (await z.call("POST", "/giving-sources/custom", { name: "Harvest Give" })).body, R = `/giving-sources/custom/${co.id}`; let sent = 0;
    const send = async () => {
      const pid = `HG-${++sent}`, said = { donation_id: pid, amount: "25.00", date: `${TODAY.slice(5, 7)}/${TODAY.slice(8)}/${TODAY.slice(0, 4)}`, donor_name: "Dana Whitlow", donor_email: `dana-${z.key}@f170.invalid`, designation: C, status: "paid" };
      const r = await fetch(`${BASE}/in/${co.address.split("/in/")[1]}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(said) });
      if (sent === 1) { await pause(300); const o = await z.call("POST", `${R}/on`, { mapping: { ...(await z.call("GET", R)).body.mapping, dateOrder: "mdy" } }); if (o.status !== 200) return `${o.status} ${o.text}`; }
      for (let i = 0; i < 60; i++) { const [g] = await q("SELECT id FROM gifts WHERE org_id=$1 AND external_id LIKE $2", [z.O, `%${pid}`]); if (g) { await pause(600); return z.fundOf(g.id); } await pause(250); }
      return [r.status, "no gift", ((await z.call("GET", R)).body.waiting || []).map(w => w.title)].join();
    };
    // The sample she matched the fields on, before it was turned on: history, with no books line. It says 01/02/2027 on January 2, which
    // Steward never guesses at, so she says the month comes first, as its screen asks her to.
    const sample = await send();
    const first = await send(), zm = await z.merge(G, C), second = await send(); await z.undo(zm);
    // "Finish your gift" opens the form at the fund they had picked (FIX-289), also one picked on a page opened before the merge.
    const fin = await org(), picked = async n => { const gs = `gs_${fin.key}_${n}`; await q("INSERT INTO gift_starts (id,org_id,email,amount,frequency,picked_amount,picked_fund_id,created_by) VALUES ($1,$2,$3,40,'once',40,$4,'t')", [gs, fin.O, `lee${n}@f170.invalid`, fin.id[C]]); return gs; };
    const opens = async gs => { const r = await fin.call("GET", `/gift-starts/${gs}/draft`), f = new URL((r.body && r.body.link) || "http://none/").searchParams.get("fund"); return f ? fin.nm(f) : `no fund (${r.status})`; };
    const s1 = await picked(1), o1 = await opens(s1), sm = await fin.merge(G, C), s2 = await picked(2), o2 = [await opens(s1), await opens(s2)]; await fin.undo(sm);
    const o3 = [await opens(s1), await opens(s2)];
    ok("§1 the link in a finish your gift note opens at Youth choir before, at Garden beds after the merge, and at Youth choir after Undo", o1 === C && o2.join() === `${G},${G}` && o3.join() === `${C},${C}`, [o1, o2, o3]);
    ok("§1 a connected company's gifts say Youth choir: on it before, on Garden beds after the merge, on it again after Undo", sample === `${C}, books no fund` && first === C && second === G && await send() === C, [sample, first, second]);
  },

  // ── §2 ─────────────────────────────────────────────────────────────────
  async "§2"() {
    const k = await org(), other = await org(), { id, O, t, D } = k, C = "Youth choir", G = "Garden beds";
    const fill = async x => {
      const X = x.id[C], pages = [await x.page("Spring appeal", x.fixed(C)), await x.page("Choir robes", x.choice(G, C)), await x.page("Tour", x.choice(C, "Meals")), await x.page("Settings", null, { fundId: X })];
      const d = await x.page("Waiting", null); await x.wait(d, { title: "Waiting too", ...x.fixed(C) });
      await api("PUT", "/portal-page/draft", x.t, { widgets: [{ type: "funds", heading: "Give", fundIds: [X, x.id.Meals] }, { type: "hero", heading: "Hello" }] }); await api("POST", "/portal-page/publish", x.t, {});
      await x.plan("a", C);
      await q("INSERT INTO offline_recurring_plans (id,org_id,donor_id,amount,frequency,start_date,fund_id,created_by) VALUES ($1,$2,$3,20,'monthly',$5,$4,'t')", [`orp_${x.key}`, x.O, x.D, X, TODAY]);
      await api("POST", "/impact-updates", x.t, { title: "News", body: "b", targets: [{ kind: "fund", id: X }] });
      await q("INSERT INTO cultivation_templates (id,org_id,name,trigger_key,trigger_filters,journey_enabled) VALUES ($1,$2,'Choir gift','gift',$3,false)", [`ct_${x.key}`, x.O, JSON.stringify({ fundId: X })]);
      await q("INSERT INTO saved_reports (id,org_id,name,definition,created_by) VALUES ($1,$2,'Choir gifts',$3,'t')", [`sr_${x.key}`, x.O, JSON.stringify({ entity: "gifts", columns: [], filter: { op: "and", rules: [{ field: "fund", cmp: "in", value: [X, x.id.Meals] }] } })]);
      const rep = { kind: "tab", key: "giving-summary", query: { fundId: X, yearMode: "calendar", year: TODAY.slice(0, 4) } }, gr = await api("POST", "/groups", x.t, { name: "Choir givers", kind: "dynamic", rules: { report: rep } });   // the route keeps the report as text
      if (gr.status > 299) throw new Error(`group: ${gr.text}`);
      await q("INSERT INTO audiences (id,org_id,name,segment,kind,source_report,created_by) VALUES ($1,$2,'Choir givers that day','{}','static',$3,'t')", [`au_${x.key}`, x.O, JSON.stringify(rep)]);
      await q("INSERT INTO donor_list_views (id,org_id,user_id,name,filters,created_by) VALUES ($1,$2,$3,'Choir',$4,$3)", [`dv_${x.key}`, x.O, x.U, JSON.stringify([{ field: "fund", value: X }])]);
      await q("INSERT INTO saved_dashboards (id,org_id,name,tiles,filters,owner_id,created_by) VALUES ($1,$2,'Choir','[]',$3,$4,'t')", [`sd_${x.key}`, x.O, JSON.stringify({ fund: X }), x.U]);
      await q("INSERT INTO bookkeeping_connections (id,org_id,vendor,mapping) VALUES ($1,$2,'quickbooks',$3)", [`bk_${x.key}`, x.O, JSON.stringify({ qbo: { funds: { [X]: { accountId: "44" } } } })]);
      await q("INSERT INTO gift_starts (id,org_id,email,amount,frequency,picked_amount,picked_fund_id,created_by) VALUES ($1,$2,'lee@f170.invalid',40,'once',40,$3,'t')", [`gs_${x.key}`, x.O, X]);
      await x.gift({ [C]: 10 }); await x.gift({ [G]: 60, [C]: 40 });
      return pages;
    };
    await fill(k); await fill(other);
    const start = await snapshot(O), theirs = await snapshot(other.O), counts = async () => (await q("SELECT (SELECT COUNT(*) FROM fin_audit_log WHERE org_id=$1)::int AS audit, (SELECT COUNT(*) FROM events_outbox WHERE org_id=$1)::int AS told, (SELECT COUNT(*) FROM tasks WHERE org_id=$1)::int AS tasks", [O]))[0];
    const seen = (await k.look(G, C)).body; await pause(600); const n0 = await counts();
    const m = await k.merge(G, C); await pause(300); const n1 = await counts();
    ok("§2 See what moves counts the groups that follow a report on the fund", /\b2 groups\b/.test(seen.sentence || ""), seen.sentence);
    const left = (await searchAll(id[C])).filter(c => !HISTORY.has(c));
    ok("§2 after the merge nothing in the database names Youth choir but history", m.status === 200 && left.length === 0, [m.status, m.body, left]);
    const lists = await q("SELECT id, form_config->'designation'->'fundIds' AS f FROM giving_pages WHERE org_id=$1 AND form_config->'designation'->>'mode'='choice' ORDER BY title", [O]);
    ok("§2 …and a list that had both names Garden beds once", lists.map(l => l.f.map(k.nm).join("+")).join(" ") === "Garden beds Garden beds+Meals", lists);
    const u = await k.undo(m); await pause(300); const n2 = await counts(), end = await snapshot(O);
    ok("§2 Undo: every row is as it was before the merge", u.status === 200 && differs(start, end).length === 0, [u.body, differs(start, end)]);
    ok("§2 …and says so", u.body.sentence === "Undone: Youth choir is back, with every row that moved.", u.body.sentence);
    ok("§2 the merge and its Undo write one audit row each, and tell nobody anything", n1.audit - n0.audit === 1 && n2.audit - n1.audit === 1 && n2.told === n0.told && n2.tasks === n0.tasks, [n0, n1, n2]);
    ok("§2 another organization with the same fund names: nothing of theirs changed", differs(theirs, await snapshot(other.O)).length === 0, differs(theirs, await snapshot(other.O)));
  },

  // ── §3 ─────────────────────────────────────────────────────────────────
  async "§3"() {
    const k = await org(), { id, O } = k, C = "Youth choir", G = "Garden beds";
    await k.gift({ [C]: 10 });
    const p = [await k.page("One", k.fixed(C)), await k.page("Two", k.choice(G, C)), await k.page("Three", k.choice(C, "Meals")), await k.page("Four", null, { fundId: id[C] })];
    const d = await k.page("Five", null); await k.wait(d, k.fixed(C)); await k.wait(p[0], { title: "One, again" });
    await k.plan("a", C); await q("INSERT INTO offline_recurring_plans (id,org_id,donor_id,amount,frequency,start_date,fund_id,created_by) VALUES ($1,$2,$3,20,'monthly',$5,$4,'t')", [`orp_${k.key}`, O, k.D, id[C], TODAY]);
    const iu = (await k.call("POST", "/impact-updates", { title: "News", body: "b", targets: [{ kind: "fund", id: id[C] }] })).body;
    const LIST = "1 gift, 1 ledger row, 5 giving pages, 2 recurring gifts and 1 impact update";
    const look = (await k.look(G, C)).body, m = await k.merge(G, C);
    ok("§3 See what moves counts each page once, card plans and hand-recorded ones together, and one of something in the singular", look.sentence === `Youth choir will merge into Garden beds: ${LIST} will move. You can undo it.`, look.sentence);
    ok("§3 …and the merge says the same", m.body.sentence === `Merged Youth choir into Garden beds: ${LIST} moved.`, m.body.sentence);
    // Edits made since stay: the fund of one page, the list of another, one impact update.
    await k.wait(p[0], k.fixed("Meals")); await k.publish(p[0]); await k.wait(p[2], k.choice(G, "Meals"));
    const g = await k.paid({ fund_id: id[C] });   // a gift that came in while they were one
    const u = await k.undo(m), one = await k.row(p[0]), two = await k.row(p[1]);
    ok("§3 Undo leaves a page she changed since", k.nm(one.fund_id) === "Meals" && k.nm(one.form_config.designation.fundId) === "Meals", [one.fund_id, one.form_config.designation]);
    ok("§3 …puts the rest back", two.form_config.designation.fundIds.map(k.nm).join() === "Garden beds,Youth choir" && k.nm((await k.row(p[3])).fund_id) === C && k.nm((await k.row(d)).draft_settings.fundId) === C
      && (await q("SELECT targets FROM impact_updates WHERE id=$1", [iu.id]))[0].targets[0].id === id[C], [two.form_config.designation, u.body]);
    ok("§3 …says what it left", u.body.sentence === "Undone: Youth choir is back. 1 giving page has changed since, so it stays as it is.", u.body.sentence);
    ok("§3 …and a gift that came in between stays on the kept fund", await k.fundOf(g) === G, await k.fundOf(g));

    const cards = async () => (await q("SELECT published FROM portal_pages WHERE org_id=$1", [O]))[0].published;
    await k.call("PUT", "/portal-page/draft", { widgets: [{ type: "hero", heading: "Hi" }, { type: "funds", heading: "Give", fundIds: [id[C], id.Meals] }] }); await k.call("POST", "/portal-page/publish", {});
    const m2 = await k.merge(G, C), now = (await k.call("GET", "/portal-page")).body;
    const cs = (now.published || []).slice().reverse();   // she moves the card to the top
    await k.call("PUT", "/portal-page/draft", { widgets: cs.map(({ funds, ...w }) => w) }); await k.call("POST", "/portal-page/publish", {});   // eslint-disable-line no-unused-vars
    const mid = await cards(); await k.undo(m2); const back = await cards();
    ok("§3 a fund card is found by its own id, wherever she moved it", mid[0].type === "funds" && mid[0].fundIds.map(k.nm).join() === "Garden beds,Meals" && back[0].fundIds.map(k.nm).join() === "Youth choir,Meals", [mid, back]);

    // A draft the merge rewrote is published before Undo: it named Youth choir, so the live page does again. One thrown away is nobody's.
    const w = await org(), [pub, off] = [await w.page("Pub", w.fixed(G)), await w.page("Off", w.fixed(G))]; for (const pg of [pub, off]) await w.wait(pg, { title: "Later", ...w.fixed(C) });
    const wm = await w.merge(G, C); await w.publish(pub); await w.call("POST", `/giving-pages/${off}/page/revert`, {}); await w.wait(off, { title: "Another" }); await w.publish(off);
    const wu = await w.undo(wm);
    ok("§3 a waiting draft published in between goes back to Youth choir, on the page and in its form; one thrown away doesn't", await w.give(pub) === C && w.nm((await w.row(pub)).fund_id) === C && await w.give(off) === G && w.nm((await w.row(off)).fund_id) === G
      && wu.body.sentence === "Undone: Youth choir is back, with every row that moved.", [wu.body, (await w.row(pub)).form_config, await w.row(off)]);

    // A group kept in step with a report, and a journey that starts when somebody joins it.
    for (const kind of ["tab", "saved"]) {
      const j = await org(), person = async n => { const r = (await j.call("POST", "/donors", { name: n, email: `${n.split(" ")[0]}-${j.key}@f170.invalid`.toLowerCase() })).body; return r.id || r.donor.id; };
      const give = async (who, f) => j.call("POST", `/donors/${who}/gifts`, { amount: 11, date: TODAY, fund_id: j.id[f] });
      await give(await person("Ann Reed"), C); for (const n of ["Bob Lane", "Cy Holt", "Dee Marsh"]) await give(await person(n), G);
      let report = { kind, key: "giving-summary", query: { fundId: j.id[C], yearMode: "calendar", year: TODAY.slice(0, 4) } };
      if (kind === "saved") report = { kind, id: (await j.call("POST", "/saved-reports", { name: "Choir people", shared: true, definition: { entity: "people", columns: ["name"], filter: { op: "and", rules: [{ field: "gave_to_fund", cmp: "yes", value: [j.id[C]], period: "ever" }] } } })).body.id };
      const gid = (await j.call("POST", "/groups", { name: "Choir givers", kind: "dynamic", rules: { report } })).body.id;
      await j.call("POST", "/journeys", { name: "Welcome", trigger: "joined_group", triggerFilters: { groupId: gid }, enabled: true, steps: [{ label: "Call them", type: "follow_up", channel: "call", offsetDays: 1, daysAfter: 1, dayOffset: 1 }] });
      const look = async () => { await j.call("POST", "/journeys/run-sweep", {}); return (await q("SELECT 1 FROM cultivation_plans WHERE org_id=$1", [j.O])).length; }, size = async () => (((await j.call("GET", `/groups/${gid}`)).body || {}).members || []).length;
      const n0 = [await size(), await look()], jm = await j.merge(G, C), n1 = [await size(), await look()];
      await give(await person("Eve Stone"), G); await pause(700); const n2 = [await size(), await look()];
      await j.undo(jm); const n3 = [await size(), await look()];
      ok(`§3 a group on a ${kind === "tab" ? "report tab" : "saved report"} follows the merge and its Undo, and starts its journey only for somebody who gives after`, JSON.stringify([n0, n1, n2, n3]) === "[[1,0],[4,0],[5,1],[1,1]]", [n0, n1, n2, n3]);
    }

    // Saved while a merge ran, a gift and its books line can be on its list one without the other. Undo ends with both on one fund.
    const h = await org(), [ha, hb] = [await h.gift({ [C]: 21 }), await h.gift({ [C]: 22 })], hm = await h.merge(G, C), [doc] = await q("SELECT id, funds FROM fund_merges WHERE id=$1", [hm.body.mergeId]);
    const [line] = await q("SELECT id FROM fin_transactions WHERE gift_id=$1", [ha]), sp = doc.funds.split, C1 = h.id[C];
    sp.fin_transactions[C1] = sp.fin_transactions[C1].filter(x => x !== line.id); sp.gifts[C1] = sp.gifts[C1].filter(x => x !== hb);
    await q("UPDATE fund_merges SET funds=$2 WHERE id=$1", [doc.id, JSON.stringify(doc.funds)]); await h.undo(hm);
    ok("§3 after Undo a gift and its books line are on one fund, whichever of the two the merge had listed", await h.fundOf(ha) === C && await h.fundOf(hb) === G, [await h.fundOf(ha), await h.fundOf(hb)]);

    // 1124's leftover: the same split saved again by hand writes new rows, which Undo can't find by row.
    const s = await org(), sg = await s.gift({ [C]: 30, Meals: 70 }), sm = await s.merge(G, C);
    await s.call("PUT", `/gifts/${sg}`, { fundLines: [{ fundId: s.id[G], amount: 30 }, { fundId: s.id.Meals, amount: 70 }] });
    const su = await s.undo(sm), parts = (await q("SELECT fund_id, amount::float AS a FROM gift_fund_lines WHERE gift_id=$1", [sg])).map(l => `${s.nm(l.fund_id)} ${l.a}`).sort().join(", ");
    ok("§3 a split saved again by hand since stays, and Undo never says every row moved back", parts === "Garden beds 30, Meals 70" && su.body.sentence === "Undone: Youth choir is back. 1 split gift has changed since, so it stays as it is.", [parts, su.body]);
    const pg = await org(), one1 = await pg.gift({ [C]: 5 }), two1 = await pg.gift({ [C]: 6 }), gone = await pg.gift({ [C]: 7 }), pm = await pg.merge(G, C);
    await pg.call("PUT", `/gifts/${one1}`, { fund_id: pg.id.Meals }); await pg.call("DELETE", `/gifts/${gone}`);
    const pu = await pg.undo(pm);
    ok("§3 a gift moved by hand since stays and is counted once; a deleted one isn't counted", pu.body.sentence === "Undone: Youth choir is back. 1 gift has changed since, so it stays as it is." && await pg.fundOf(one1) === "Meals" && await pg.fundOf(two1) === C, [pu.body, await pg.fundOf(one1), await pg.fundOf(two1)]);
  },

  // ── §4 ─────────────────────────────────────────────────────────────────
  async "§4"() {
    const k = await org(), C = "Youth choir", G = "Garden beds";
    const p = await k.page("Page", k.fixed(C)), g = await k.gift({ [C]: 10 }), start = await snapshot(k.O);
    const a = await k.merge(G, C), b = await k.merge("Meals", G);
    ok("§4 Choir into Garden, Garden into Meals: the page's next gift is on Meals", await k.give(p) === "Meals", await k.give(p));
    ok("§4 …and so is one naming the first fund", await k.fundOf(await k.paid({ fund_id: k.id[C] })) === "Meals");
    const no = await k.undo(a);
    ok("§4 undoing the first while the second stands is refused, and nothing changes", no.status === 409 && no.body.sentence === "Garden beds was merged into Meals after this. Undo that merge first." && await k.fundOf(g) === "Meals", [no.status, no.body]);
    for (const x of await q("SELECT id FROM gifts WHERE org_id=$1 AND id<>$2", [k.O, g])) await k.call("DELETE", `/gifts/${x.id}`);
    const u2 = await k.undo(b), mid = await k.fundOf(g), u1 = await k.undo(a), end = await snapshot(k.O);
    ok("§4 newest first: each step is back as it was", u2.status === 200 && mid === G && u1.status === 200 && await k.fundOf(g) === C && differs(start, end).filter(t => !["gifts", "fin_transactions", "receipts"].includes(t)).length === 0, [u2.body, mid, u1.body, differs(start, end)]);

    const n = await org(["Garden beds", "Youth choir", "Boat"]), names = async () => (await q("SELECT aliases FROM fin_funds WHERE id=$1", [n.id[G]]))[0].aliases || [];
    const n1 = await n.merge(G, C), n2 = await n.merge(G, "Boat"), was = await names(); await n.undo(n1); const left = await names(); await n.undo(n2);
    ok("§4 undoing one merge takes off only the other name it added", was.join() === "Youth choir,Boat" && left.join() === "Boat" && (await names()).length === 0, [was, left, await names()]);
  },

  async "§4b"() {
    // Three funds on one list, two of them merged into the third, undone in every order.
    const k = await org(["Garden beds", "Youth choir", "Boat", "Meals"]), G = "Garden beds", list = async p => (await k.row(p)).form_config.designation.fundIds.map(k.nm).join();
    const all = [G, "Youth choir", "Boat", "Meals"], out = [];
    for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [2, 1, 0]]) {
      const p = await k.page("All", k.choice(...all)), ms = []; for (const f of all.slice(1)) ms.push(await k.merge(G, f));
      const said = []; for (const i of order) { said.push((await k.undo(ms[i])).body.sentence); if (i === 0 && order[0] === 0 && said.length === 1) said.push(await list(p)); }
      if (await list(p) !== all.join() || said.some(s => /changed since/.test(s)) || (order[0] === 0 && said[1] !== "Garden beds,Youth choir")) out.push([order, await list(p), said]);
    }
    ok("§4 a page that offers all three has all three back, in whatever order the merges are undone, and nobody is told it changed", out.length === 0, out);
    const p = await k.page("Hers", k.choice(...all)), a = await k.merge(G, "Youth choir"), b = await k.merge(G, "Boat"); await k.wait(p, k.choice("Meals", G)); await k.publish(p);
    const ua = await k.undo(a); await k.undo(b);
    ok("§4 …and a list she did change stays hers", await list(p) === "Meals,Garden beds" && /1 giving page has changed since/.test(ua.body.sentence), [await list(p), ua.body]);
  },

  // ── §5 ─────────────────────────────────────────────────────────────────
  async "§5"() {
    const k = await org(["Garden beds", "Old roof", "Porch repairs", "Draft only", "Nothing", "Many"]);
    const box = async f => (await k.call("GET", `/removals/fund/${k.id[f]}`)).body, remove = f => k.call("POST", `/removals/fund/${k.id[f]}`, {}), there = async f => (await q("SELECT retired_at FROM fin_funds WHERE id=$1", [k.id[f]]))[0];
    const sp = await k.page("Spring appeal", k.fixed("Old roof")); await k.page("Choir robes", k.choice("Garden beds", "Old roof")); await k.gift({ "Old roof": 10 });
    const a = await box("Old roof");
    ok("§5 the box names the pages that still send gifts to it", a.body === "1 gift is designated to it; it stays designated. It is retired, not deleted: it is not offered for new gifts, and every past gift and report keeps it. 2 giving pages still send gifts to it: Spring appeal and Choir robes. Pick another fund on each one, or gifts there keep going to Old roof.", a.body);
    await k.page("Fix the porch", k.fixed("Porch repairs")); const b = await box("Porch repairs");
    ok("§5 no gifts yet, but a page: retired, and it says why", b.mode === "retire" && b.body === "No gift is designated to it yet, but 1 giving page sends gifts to it: Fix the porch. So it is retired, not deleted, and it is not offered for new gifts. Pick another fund on that page, or gifts there keep going to Porch repairs.", b);
    for (const n of ["A page", "B page", "C page", "D page", "E page"]) await k.page(n, k.fixed("Many"));
    await k.plan("m", "Many"); const many = await box("Many");
    ok("§5 more than two pages: two names, then how many more; and a plan", /5 giving pages send gifts to it: A page, B page and 3 more\./.test(many.body) && /1 monthly gift still goes to it\./.test(many.body), many.body);
    const c = await box("Nothing"); await remove("Nothing");
    ok("§5 with nothing at all it is deleted, as before", c.mode === "delete" && c.body === "No gift is designated to it, so it is deleted." && !(await there("Nothing")), c);
    const d = await k.page("Waiting", null); await k.wait(d, k.fixed("Draft only"));
    const r = await remove("Draft only"), pub = await k.publish(d);
    ok("§5 a fund only a waiting draft names is retired, and Publish works", r.status === 200 && !!((await there("Draft only")) || {}).retired_at && pub.status === 200 && await k.give(d) === "Draft only", [r.status, r.body, pub.body]);
    await remove("Old roof"); ok("§5 a fund that was retired, not merged, is left alone: its page's gifts still go there", await k.give(sp) === "Old roof", await k.give(sp));
    // A fund deleted before this was built, with a draft that names it.
    const e = await k.page("Deleted", null); await k.wait(e, { title: "Named a deleted fund", ...k.fixed("Garden beds") });
    await q("UPDATE giving_pages SET draft_settings=replace(draft_settings::text,$2,'fund_gone')::jsonb WHERE id=$1", [e, k.id["Garden beds"]]);
    const pe = await k.publish(e), row = await k.row(e);
    ok("§5 a draft that names a deleted fund publishes, with no fund", pe.status === 200 && row.fund_id === null && row.title === "Named a deleted fund", [pe.status, pe.body, row.fund_id]);
  },

  // ── §6 ─────────────────────────────────────────────────────────────────
  async "§6"() {
    const { Client } = require("pg"), c = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } }); await c.connect();
    const C = "Youth choir", G = "Garden beds";
    // The merge has moved the gifts it can see and is held on a budget line; then somebody saves.
    const halfway = async then => {
      const k = await org(), first = await k.gift({ Meals: 9 }), [a] = await q("SELECT id FROM accounts WHERE org_id=$1 ORDER BY id LIMIT 1", [k.O]);
      await q("INSERT INTO budgets (id,org_id,account_id,year,amount,fund_id) VALUES ($1,$2,$3,2026,5,$4)", [`b_${k.key}`, k.O, a.id, k.id[C]]);
      await c.query("BEGIN"); await c.query("SELECT 1 FROM budgets WHERE org_id=$1 FOR UPDATE", [k.O]);
      const m = k.merge(G, C); await pause(350); const x = then(k, first); await pause(700);
      const seen = (await q("SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1", [k.O]))[0].n;   // a donor's gift is saved before anything waits
      await c.query("COMMIT"); const [mm, xx] = await Promise.all([m, x]);
      const put = (await q("SELECT 1 FROM gifts g JOIN fin_funds f ON f.id=g.fund_id WHERE g.org_id=$1 AND f.retired_at IS NOT NULL UNION ALL SELECT 1 FROM gift_fund_lines l JOIN fin_funds f ON f.id=l.fund_id WHERE l.org_id=$1 AND f.retired_at IS NOT NULL UNION ALL SELECT 1 FROM fin_transactions x JOIN fin_funds f ON f.id=x.fund_id WHERE x.org_id=$1 AND f.retired_at IS NOT NULL", [k.O])).length;
      return { k, first, m: mm, x: xx, seen, put };
    };
    try {
      const card = await halfway(k => k.paid({ fund_id: k.id[C] }));
      ok("§6 a card gift that arrives half way through a merge is saved at once, and ends on Garden beds in the gift and the books", card.m.status === 200 && card.seen === 2 && card.put === 0 && await card.k.fundOf(card.x) === G, [card.m.status, card.seen, card.put, await card.k.fundOf(card.x)]);
      const typed = await halfway(k => k.gift({ [C]: 20 }));
      ok("§6 …so does a typed one", typed.m.status === 200 && typed.seen === 2 && typed.put === 0 && await typed.k.fundOf(typed.x) === G, [typed.seen, typed.put, await typed.k.fundOf(typed.x)]);
      const split = await halfway(k => k.gift({ [G]: 40, [C]: 60 })), n = await q("SELECT 1 FROM gift_fund_lines WHERE gift_id=$1", [split.x]);
      ok("§6 …and one split between the two is one gift on Garden beds", split.put === 0 && n.length === 0 && await split.k.fundOf(split.x) === G, [split.put, n.length, await split.k.fundOf(split.x)]);
      const edit = await halfway((k, g) => k.call("PUT", `/gifts/${g}`, { fund_id: k.id[C] }));
      ok("§6 …and one edited onto Youth choir at that moment", edit.x.status === 200 && edit.put === 0 && await edit.k.fundOf(edit.first) === G, [edit.x.status, edit.put, await edit.k.fundOf(edit.first)]);
      // The edit has moved the gift and waits to move its books line; the whole merge runs in between.
      const l = await org(), lg = await l.gift({ Meals: 9 }); await c.query("BEGIN"); await c.query("SELECT 1 FROM fin_transactions WHERE gift_id=$1 FOR UPDATE", [lg]);
      const le = l.call("PUT", `/gifts/${lg}`, { fund_id: l.id[C] }); await pause(400); const lm = l.merge(G, C); await pause(700); await c.query("COMMIT"); const [e1, m1] = await Promise.all([le, lm]);
      ok("§6 …and one whose books line is written after the merge", e1.status === 200 && m1.status === 200 && await l.fundOf(lg) === G, [e1.status, m1.status, m1.body, await l.fundOf(lg)]);
      const f = await org(), n1 = 2500; let wrong = [], at = 0;
      for (const wait of [60, 150, 260, 400]) {
        const to = await f.fund(`Trip ${wait}`), gifts = Array.from({ length: n1 }, (_, i) => ({ donorName: "Dana Whitlow", name: "Dana Whitlow", amount: 1 + i % 90, date: `20${18 + i % 7}-0${1 + i % 9}-1${i % 10}`, fund: `Trip ${wait}` }));
        const im = f.call("POST", "/donors/import-combined", { donors: [], linkToExisting: true, gifts }); await pause(wait); const mm = await f.merge(G, `Trip ${wait}`), r = await im;
        const [n] = await q("SELECT COUNT(*) FILTER (WHERE fund_id=$2)::int AS n, COUNT(*) FILTER (WHERE fund_id=$3)::int AS kept FROM gifts WHERE org_id=$1", [f.O, to, f.id[G]]); if (r.status > 299 || mm.status !== 200 || n.n || n.kept < at + n1 / 2) wrong.push([wait, r.status, mm.status, n, r.body.giftsInserted]); at = n.kept;
      }
      ok("§6 a file being written while its fund is merged: none of its gifts is on the fund that was put away", wrong.length === 0, wrong);
      const plan = await halfway(k => k.plan("z", C));
      ok("§6 …and a monthly plan that starts then", await plan.k.planFund("z") === G, await plan.k.planFund("z"));
      const pages = await halfway(async k => { const id = await k.page("Mid", null); await k.wait(id, k.fixed(C)); await k.publish(id); return id; });
      ok("§6 …and a page saved and published then sends its gifts to Garden beds", await pages.k.give(pages.x) === G, await pages.k.give(pages.x));
    } finally { await c.query("ROLLBACK").catch(() => null); await c.end(); }
    const k = await org(), bad = [];
    for (let i = 0; i < 12; i++) {
      const gifts = [k.paid({ fund_id: k.id[C] }), k.gift({ [C]: 3 }), k.gift({ [G]: 2, [C]: 5 })];
      await pause(i * 7); const m = await k.merge(G, C); const ids = await Promise.all(gifts);
      if (m.status !== 200) { bad.push([i, m.status, m.body]); continue; }
      const on = await Promise.all(ids.map(k.fundOf)); if (on.some(x => x !== G)) bad.push([i, on]);
      const u = await k.undo(m); if (u.status !== 200) bad.push([i, "undo", u.status, u.body]);
    }
    ok("§6 12 merges, each with three gifts saved around it: none is ever on the fund that was put away", bad.length === 0, bad);
    const agree = await assertSurfacesAgree(k.O, "after 12 merges", { ok, api, q, tok: k.t }).then(() => null, x => x.message);
    if (agree) ok("§6 the truth check ran", false, agree);
  },

  // ── §7 ─────────────────────────────────────────────────────────────────
  async "§7"() {
    const L = await import("../client/src/lib/fundsToOffer.js"), funds = [{ id: "a", name: "A" }, { id: "b", name: "B", retired_at: "2026-01-01" }, { id: "c", name: "C", retired_at: "2026-01-01" }];
    const ids = (...chosen) => (L.fundsToOffer ? L.fundsToOffer(funds, ...chosen).map(f => f.id).join() : "not built");
    ok("§7 a fund list leaves out the funds that were put away, except the one already chosen on that record", ids() === "a" && ids("b") === "a,b" && ids(["c", null]) === "a,c", [ids(), ids("b"), ids(["c", null])]);
  },

  // ── §8 ─────────────────────────────────────────────────────────────────
  // Campaigns. "Winter appeal" is merged into "Spring appeal".
  async "§8"() {
    const k = await campaigns(), { O, t, D, c } = k, W = "Winter appeal", S = "Spring appeal";
    const live = await k.page("Coats", null, { campaignId: c[W] }), draft = await k.page("Waiting", null), old = await k.page("Old", { campaignId: c[W] }), both = await k.page("Settings", null);
    await k.wait(draft, { title: "Waiting", campaignId: c[W] }); await k.wait(old, { title: "Second", campaignId: null }); await k.publish(old);
    await k.call("PUT", `/giving-pages/${live}/page/draft`, { widgets: [{ type: "hero", heading: "Coats" }, { type: "campaign", campaignId: c[W] }] }); await k.publish(live);
    await k.call("PUT", "/portal-page/draft", { widgets: [{ type: "campaign", campaignId: c[W] }, { type: "hero", heading: "Hello" }] }); await k.call("POST", "/portal-page/publish", {});
    await k.call("POST", "/impact-updates", { title: "News", body: "b", targets: [{ kind: "campaign", id: c[W] }, { kind: "campaign", id: c[S] }] });
    await k.call("POST", "/journeys", { name: "Coats thanks", trigger: "next_gift", triggerFilters: { campaignId: c[W] }, enabled: true, steps: [{ label: "Call them", type: "follow_up", channel: "call", offsetDays: 1, daysAfter: 1, dayOffset: 1 }] });
    await k.plan("w", "Meals"); await q("UPDATE recurring_subscriptions SET campaign_id=$2 WHERE org_id=$1", [O, c[W]]);
    const group = (await k.call("POST", "/groups", { name: "Coat givers", kind: "dynamic", rules: { gaveCampaign: c[W] } })).body.id;
    await k.call("PUT", `/campaigns/${c["Fall appeal"]}/compare`, { compareId: c[W] }); await k.call("PUT", `/campaigns/${c[S]}/compare`, { compareId: c[W] });
    await q("UPDATE campaigns SET parent_goal_id=$2 WHERE id=$1", [c["Fall appeal"], c[W]]);
    await q("INSERT INTO ask_pins (id,org_id,user_id,question,plan,created_by) VALUES ($1,$2,$3,'How did Winter do?',$4,$3)", [`ap_${k.key}`, O, k.U, JSON.stringify({ shape: "total", filters: { campaign: c[W] } })]);
    for (const [tb, more] of [["events", "name,event_type,date,status"], ["appeals", "name"]]) await q(`INSERT INTO ${tb} (id,org_id,campaign_id,${more}) VALUES ($1,$2,$3,${tb === "events" ? "'Coat drive','other','2026-12-01','upcoming'" : "'Coat letter'"})`, [`${tb}_${k.key}`, O, c[W]]);
    await k.call("POST", "/tasks", { title: "Count coats", campaignId: c[W] }); await k.call("POST", "/grants", { funder: "Reed Trust", program: "Coats", amount: 500, status: "researching", campaignId: c[W] });
    const typed = (x, more = {}) => k.call("POST", `/donors/${D}/gifts`, { amount: 20, date: TODAY, confirmOnFile: true, campaignId: x, ...more }).then(r => (r.body.gift || r.body).id);
    await typed(c[W]); await typed(c[S], { amount: 31 }); await k.call("POST", `/donors/${D}/pledges`, { amount: 90, dueDate: TODAY, campaignId: c[W] }); await pause(700);
    const card = async () => ((await api("GET", `/forms/${live}/public`, null)).body, JSON.stringify((await k.row(live)).published)), pin = async () => (((await k.call("GET", "/ask/pins")).body.pins || [])[0] || { plan: {} }).plan.filters;

    // everything that names it, and back again
    const start = await campaignRows(O), told = async () => (await q("SELECT (SELECT COUNT(*) FROM events_outbox WHERE org_id=$1)::int AS a, (SELECT COUNT(*) FROM cultivation_plans WHERE org_id=$1)::int AS b, (SELECT COUNT(*) FROM fin_audit_log WHERE org_id=$1)::int AS c", [O]))[0], n0 = await told();
    const m1 = await k.join(S, W); await pause(300); const n1 = await told();
    const left = (await searchAll(c[W])).filter(x => !HISTORY.has(x) && !CAMPAIGN_HISTORY.has(x));
    ok("§8 after the merge nothing in the database names Winter appeal but history", m1.status === 200 && left.length === 0, [m1.status, m1.body, left]);
    const [s, f] = [await k.camp(S), await k.camp("Fall appeal")];
    ok("§8 a campaign compared with it, or part of it, is so with Spring appeal, and Spring appeal never with itself", f.compare_campaign_id === c[S] && f.parent_goal_id === c[S] && s.compare_campaign_id === null, [f.compare_campaign_id, f.parent_goal_id, s.compare_campaign_id]);
    ok("§8 a question pinned to Home asks about Spring appeal", JSON.stringify(await pin()) === JSON.stringify({ campaign: c[S] }), await pin());
    const u1 = await k.split(m1); await pause(300); const end = await campaignRows(O), n2 = await told(), moved = Object.keys(start).filter(x => start[x] !== end[x]);
    ok("§8 Undo: every row is as it was before the merge, and says so", u1.status === 200 && moved.length === 0 && u1.body.sentence === "The merge is undone: every row is back on its own campaign.", [u1.body, moved]);
    ok("§8 …one audit row each, no journey started, nobody told", n1.c - n0.c === 1 && n2.c - n1.c === 1 && n2.a === n0.a && n2.b === n0.b, [n0, n1, n2]);

    // where the next gift goes
    const m = await k.join(S, W), lands = async (what, got) => { const to = await got; ok(`§8 ${what}: the gift counts toward Spring appeal`, to === S, to); };
    await lands("a page that counted toward Winter appeal", k.toward(live));
    await k.publish(draft); await lands("a waiting draft that named it, then published", k.toward(draft));
    const was = (await k.call("GET", `/giving-pages/${old}/page/history`)).body.versions.find(v => v.number === 2), re = await k.call("POST", `/giving-pages/${old}/page/history/${was.id}/restore`, {});
    await lands("an older version of a page, restored", re.status === 200 && (await k.row(old)).campaign_id ? k.toward(old) : JSON.stringify([re.body, (await k.row(old)).campaign_id]));
    await lands("an old payment link that carries its id", k.campOf(await k.paid({ campaign_id: c[W] })));
    await lands("a form opened from an email about it", k.toward(null, { campaignId: c[W] }));
    await lands("a monthly plan that was running", k.campOf(await k.paid({}, { customer: `cus_${k.key}w` })));
    await k.hook("checkout.session.completed", { id: `cs_${k.key}n`, object: "checkout.session", mode: "subscription", subscription: `sub_${k.key}n`, customer: `cus_${k.key}n`, amount_total: 3000, payment_status: "paid", customer_details: { email: `mo-${k.key}@f170.invalid`, name: "Mo Ray" },
      metadata: { org_id: O, donor_email: `mo-${k.key}@f170.invalid`, donor_name: "Mo Ray", frequency: "monthly", campaign_id: c[W] } });
    const [pl] = await q("SELECT campaign_id FROM recurring_subscriptions WHERE stripe_subscription_id=$1", [`sub_${k.key}n`]); ok("§8 a monthly plan whose first payment was under way names Spring appeal", pl && pl.campaign_id === c[S], pl);
    await lands("a gift typed on a screen opened before the merge", k.campOf(await typed(c[W], { amount: 23 })));
    const mv = await typed(null, { amount: 24 }), e = await k.call("PUT", `/gifts/${mv}`, { campaignId: c[W] }); await lands("a gift edited onto it from an older screen", e.status === 200 ? k.campOf(mv) : e.text);
    const imp = await k.call("POST", "/donors/import-combined", { donors: [], linkToExisting: true, gifts: [{ donorName: "Dana Whitlow", name: "Dana Whitlow", amount: 61, date: `${+TODAY.slice(0, 4) - 2}-03-01`, campaign: W }] });
    await lands("an old gift in a file that says its name", k.campOf((await q("SELECT id FROM gifts WHERE org_id=$1 AND amount=61", [O]))[0]?.id).then(x => (imp.status < 300 ? x : imp.text)));
    const rows = async (what, r, tb, more) => { const [x] = await q(`SELECT campaign_id FROM ${tb} WHERE org_id=$1 AND ${more}`, [O]); ok(`§8 ${what} saved from an older screen names Spring appeal`, r.status < 300 && x && x.campaign_id === c[S], [r.status, r.text && r.text.slice(0, 200), x]); };
    await rows("a pledge", await k.call("POST", `/donors/${D}/pledges`, { amount: 91, dueDate: TODAY, campaignId: c[W] }), "pledges", "amount=91");
    await rows("a grant", await k.call("POST", "/grants", { funder: "Ash Trust", program: "x", amount: 5, status: "researching", campaignId: c[W] }), "grants", "funder='Ash Trust'");
    await rows("a task", await k.call("POST", "/tasks", { title: "Later", campaignId: c[W] }), "tasks", "title='Later'");
    await rows("an appeal", await k.call("POST", "/gift-attribution/appeal", { name: "Later", campaignId: c[W] }), "appeals", "name='Later'");
    await rows("a page's Settings", await k.call("PUT", `/giving-pages/${both}`, { campaignId: c[W] }), "giving_pages", `id='${both}'`);
    const cmp = await k.call("PUT", `/campaigns/${c["Fall appeal"]}/compare`, { compareId: c[W] }), self = await k.call("PUT", `/campaigns/${c[S]}/compare`, { compareId: c[W] });
    ok("§8 …and so does a comparison, which is still never with itself", cmp.body.compareId === c[S] && self.status === 400, [cmp.body, self.status]);
    ok("§8 the card on the page shows Spring appeal", (await card()).includes(c[S]) && !(await card()).includes(c[W]), await card());
    // Merged before this was built: the page and its card still hold the old id.
    await q("UPDATE giving_pages SET campaign_id=$2 WHERE id=$1", [live, c[W]]); await lands("a page merged away before this was built", k.toward(live));
    const plans = async () => (await q("SELECT 1 FROM cultivation_plans WHERE org_id=$1", [O])).length, eve = (await k.call("POST", "/donors", { name: "Eve Stone", email: `eve-${k.key}@f170.invalid` })).body, E = eve.id || eve.donor.id;
    const gives = more => k.call("POST", `/donors/${E}/gifts`, { amount: 25, date: TODAY, confirmOnFile: true, ...more }); await gives({}); await pause(700); const p0 = await plans(); await gives({ campaignId: c[S] }); await pause(900);
    ok("§8 the journey for its gifts starts for a gift to Spring appeal", await plans() === p0 + 1, [p0, await plans()]);
    const undone = await k.split(m); ok("§8 a gift given while they were one stays on Spring appeal", undone.status === 200 && await k.campOf(mv) === S, [undone.body, await k.campOf(mv)]);
    ok("§8 a draft published in between is back on Winter appeal", await k.toward(draft) === W, await k.toward(draft));
    const agree = await assertSurfacesAgree(O, "after the campaigns' merge", { ok, api, q, tok: t }).then(() => null, x => x.message); if (agree) ok("§8 the truth check ran", false, agree);
    void group;
  },

  // ── §9 ─────────────────────────────────────────────────────────────────
  async "§9"() {
    const k = await campaigns(), { O, c } = k, W = "Winter appeal", S = "Spring appeal", F = "Fall appeal";
    const own = async (title, camp) => { const id = await k.page(title, null, { campaignId: c[camp] }); await q("UPDATE giving_pages SET is_campaign_page=TRUE WHERE id=$1", [id]); return id; };
    const a = await own("Spring page", S), b = await own("Winter page", W), other = await own("Fall page", F); await k.wait(other, { title: "Fall page", campaignId: c[W] });
    const opens = async id => (await api("GET", `/org/${O}/giving-page/${(await k.row(id)).slug}/public`, null)).status, flag = async () => Promise.all([a, b].map(async x => (await k.row(x)).is_campaign_page)), at = await opens(b);
    const m = await k.join(S, W), on = await flag();
    ok("§9 two campaigns that each have a campaign page merge: the kept one's page stays its page, the other is an ordinary page", m.status === 200 && on.join() === "true,false", [m.status, m.body, on]);
    ok("§9 …both addresses still open, and both send gifts to Spring appeal", at === 200 && await opens(a) === 200 && await opens(b) === 200 && await k.toward(a) === S && await k.toward(b) === S, [at, await opens(a), await opens(b), await k.toward(b)]);
    const pub = await k.publish(other); ok("§9 …a third campaign's page with a draft that named Winter appeal publishes as well", pub.status === 200 && (await k.row(other)).campaign_id === c[S], [pub.status, pub.text]);
    const u = await k.split(m); ok("§9 …and Undo makes it Winter appeal's page again", u.status === 200 && (await flag()).join() === "true,true" && (await k.row(b)).campaign_id === c[W], [u.body, await flag()]);

    // one into the next, and what was changed since
    const x = await campaigns(), p = await x.page("Page", null, { campaignId: x.c[W] }), d = await x.page("Changed", null, { campaignId: x.c[W] });
    const m1 = await x.join(S, W), m2 = await x.join(F, S);
    ok("§9 Winter into Spring, Spring into Fall: the next gift counts toward Fall appeal, and so does one that names the first", await x.toward(p) === F && await x.campOf(await x.paid({ campaign_id: x.c[W] })) === F, await x.toward(p));
    const no = await x.split(m1); ok("§9 undoing the first while the second stands is refused", no.status === 409 && no.body.sentence === "Spring appeal was merged into Fall appeal after this. Undo that merge first.", [no.status, no.body]);
    const u2 = await x.split(m2), mid = await x.toward(p); await x.call("PUT", `/giving-pages/${d}`, { campaignId: x.c[F] });
    const u1 = await x.split(m1);
    ok("§9 newest first: each step is back", u2.status === 200 && mid === S && u1.status === 200 && await x.toward(p) === W, [u2.body, mid, u1.body]);
    ok("§9 …a page she changed since stays, and Undo says so", (await x.row(d)).campaign_id === x.c[F] && u1.body.sentence === "The merge is undone. 1 giving page has changed since, so it stays as it is.", u1.body);

    // a group by campaign, and a journey that starts when somebody joins it
    const j = await campaigns(), person = async n => { const r = (await j.call("POST", "/donors", { name: n, email: `${n.split(" ")[0]}-${j.key}@f170.invalid`.toLowerCase() })).body; return r.id || r.donor.id; };
    const give = async (who, y) => j.call("POST", `/donors/${who}/gifts`, { amount: 11, date: TODAY, campaignId: j.c[y] });
    await give(await person("Ann Reed"), W); for (const n of ["Bob Lane", "Cy Holt"]) await give(await person(n), S);
    const gid = (await j.call("POST", "/groups", { name: "Coat givers", kind: "dynamic", rules: { gaveCampaign: j.c[W] } })).body.id;
    await j.call("POST", "/journeys", { name: "Welcome", trigger: "joined_group", triggerFilters: { groupId: gid }, enabled: true, steps: [{ label: "Call them", type: "follow_up", channel: "call", offsetDays: 1, daysAfter: 1, dayOffset: 1 }] });
    const look = async () => { await j.call("POST", "/journeys/run-sweep", {}); return [(((await j.call("GET", `/groups/${gid}`)).body || {}).members || []).length, (await q("SELECT 1 FROM cultivation_plans WHERE org_id=$1", [j.O])).length]; };
    const n0 = await look(), jm = await j.join(S, W), n1 = await look(); await give(await person("Eve Stone"), S); await pause(700); const n2 = await look(); await j.split(jm); const n3 = await look();
    ok("§9 a group by campaign follows the merge and its Undo, and starts its journey only for somebody who gives after", JSON.stringify([n0, n1, n2, n3]) === "[[1,0],[3,0],[4,1],[1,1]]", [n0, n1, n2, n3]);

    // taken out before the merge, put back after
    const z = await campaigns(), g = (await z.call("POST", `/donors/${z.D}/gifts`, { amount: 12, date: TODAY, campaignId: z.c[W] })).body, gone = (g.gift || g).id, pi = `pi_dc${z.key}`;
    await z.hook("payment_intent.succeeded", { id: pi, object: "payment_intent", amount: 2500, amount_received: 2500, currency: "usd", receipt_email: `lost-${z.key}@f170.invalid`, metadata: { donor_name: "Lou Ash", org_id: z.O, campaign_id: z.c[W] } });
    const dispute = (type, status) => z.hook(`charge.dispute.${type}`, { id: `dc_${z.key}`, object: "dispute", payment_intent: pi, charge: `ch_${z.key}`, amount: 2500, currency: "usd", status, reason: "fraudulent" });
    await z.call("DELETE", `/gifts/${gone}`); await dispute("created", "needs_response"); await dispute("closed", "lost");
    const zm = await z.join(S, W), back = await z.call("POST", `/gifts/${gone}/restore`, {}); await dispute("funds_reinstated", "won"); const [won] = await q("SELECT id FROM gifts WHERE stripe_payment_id=$1", [pi]);
    const after = [await z.campOf(gone), await z.campOf(won && won.id)]; await z.split(zm); const again = [await z.campOf(gone), await z.campOf(won && won.id)];
    ok("§9 a gift deleted, and one lost to a dispute, before the merge and back after count toward Spring appeal, and go back with its Undo", back.status === 200 && after.join() === `${S},${S}` && again.join() === `${W},${W}`, [back.text && back.status, after, again]);
  },

  // ── §10 ────────────────────────────────────────────────────────────────
  async "§10"() {
    const { Client } = require("pg"), db = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } }); await db.connect();
    const W = "Winter appeal", S = "Spring appeal", wrong = async O => (await q("SELECT g.id FROM gifts g JOIN campaigns c ON c.id=g.campaign_id WHERE g.org_id=$1 AND c.retired_at IS NOT NULL UNION ALL SELECT p.id FROM pledges p JOIN campaigns c ON c.id=p.campaign_id WHERE p.org_id=$1 AND c.retired_at IS NOT NULL", [O])).length;
    const halfway = async then => {   // the merge has moved the gifts it can see and is held on a task
      const k = await campaigns(); await k.call("POST", "/tasks", { title: "Count coats", campaignId: k.c[W] });
      await db.query("BEGIN"); await db.query("SELECT 1 FROM tasks WHERE org_id=$1 FOR UPDATE", [k.O]);
      const m = k.join(S, W); await pause(350); const x = then(k); await pause(700); const seen = (await q("SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1", [k.O]))[0].n;
      await db.query("COMMIT"); const [mm, xx] = await Promise.all([m, x]); return { k, m: mm, x: xx, seen };
    };
    try {
      const card = await halfway(k => k.paid({ campaign_id: k.c[W] }));
      ok("§10 a card gift that arrives half way through a merge is saved at once, and counts toward Spring appeal", card.m.status === 200 && card.seen === 1 && await card.k.campOf(card.x) === S, [card.m.status, card.seen, await card.k.campOf(card.x)]);
      const pledge = await halfway(k => k.call("POST", `/donors/${k.D}/pledges`, { amount: 90, dueDate: TODAY, campaignId: k.c[W] }));
      ok("§10 …so does a pledge", pledge.x.status < 300 && await wrong(pledge.k.O) === 0, [pledge.x.status, await wrong(pledge.k.O)]);
      const gifts = Array.from({ length: 2500 }, (_, i) => ({ donorName: "Dana Whitlow", name: "Dana Whitlow", amount: 1 + i % 90, date: `20${18 + i % 7}-0${1 + i % 9}-1${i % 10}`, campaign: W })), bad = [];
      for (const wait of [80, 300]) { const f = await campaigns(), im = f.call("POST", "/donors/import-combined", { donors: [], linkToExisting: true, gifts }); await pause(wait); const mm = await f.join(S, W), r = await im; if (mm.status !== 200 || r.status > 299 || await wrong(f.O)) bad.push([wait, mm.status, r.status, await wrong(f.O)]); }
      ok("§10 …and a file being written then", bad.length === 0, bad);
    } finally { await db.query("ROLLBACK").catch(() => null); await db.end(); }
    const k = await campaigns(), bad = [];
    for (let i = 0; i < 10; i++) {
      const gifts = [k.paid({ campaign_id: k.c[W] }), k.call("POST", `/donors/${k.D}/gifts`, { amount: 3, date: TODAY, confirmOnFile: true, campaignId: k.c[W] }).then(r => (r.body.gift || r.body).id)];
      await pause(i * 8); const m = await k.join(S, W), on = await Promise.all((await Promise.all(gifts)).map(g => k.campOf(g)));
      if (m.status !== 200 || on.some(x => x !== S)) bad.push([i, m.status, on]);
      const u = await k.split(m); if (u.status !== 200) bad.push([i, "undo", u.status, u.body]);
    }
    ok("§10 10 merges, each with two gifts saved around it: none counts toward the campaign that was put away", bad.length === 0, bad);
  },

  // ── §11 ────────────────────────────────────────────────────────────────
  async "§11"() {
    const W = "Winter appeal", S = "Spring appeal", F = "Fall appeal";
    const typed = (k, y, amount, date = TODAY) => k.call("POST", `/donors/${k.D}/gifts`, { amount, date, confirmOnFile: true, confirmDuplicate: true, campaignId: k.c[y] }).then(r => (r.body.gift || r.body).id);
    const edit = (k, g, campaignId) => k.call("PUT", `/gifts/${g}`, { campaignId });
    const total = async (k, y) => { const b = (await k.call("GET", `/figures/goal-raised/rows?campaign=${k.c[y]}`)).body; return b.cents / 100; };

    const k = await campaigns(), cleared = await typed(k, W, 50), toFall = await typed(k, W, 100), kept = await typed(k, W, 10), m = await k.join(S, W);
    await edit(k, cleared, null); await edit(k, toFall, k.c[F]); const u = await k.split(m), on = [await k.campOf(cleared), await k.campOf(toFall), await k.campOf(kept)], raised = await total(k, W);
    ok("§11 a gift she cleared, and one she moved, stay as she left them when the merge is undone", on[0].startsWith("none") && !on[0].includes(W) && on[1] === F && on[2] === W && u.body.sentence.includes("2 gifts have changed since"), [on, u.body]);
    ok("§11 …so Winter appeal comes to its own $10", raised === 10, raised);

    const r = await campaigns(), back = await typed(r, W, 100), rm = await r.join(S, W), rf = await r.call("POST", `/gifts/${back}/refund`, { amount: 40, reason: "asked" });
    await r.split(rm); const left = [await total(r, W), await total(r, S)], follows = await Promise.all((await q("SELECT id FROM gifts WHERE org_id=$1 AND refund_of=$2", [r.O, back])).map(x => r.campOf(x.id)));
    ok("§11 a refund made while they were one goes back with its gift: $60 and $0", rf.status < 300 && left.join() === "60,0" && follows.join() === W, [rf.status, rf.text && rf.text.slice(0, 200), left, follows]);

    const old = `${+TODAY.slice(0, 4) - 2}-03-01`, f = await campaigns(), fm = await f.join(S, W), row = (amount, date) => ({ donorName: "Dana Whitlow", name: "Dana Whitlow", donorId: f.D, amount, date, campaign: W });
    const one = await f.call("POST", "/donors/import-combined", { donors: [], linkToExisting: true, gifts: [row(61, old), row(62, TODAY)] }), two = await f.call("POST", "/gifts/import-history", { gifts: [row(63, old), row(64, TODAY)] });
    let rows = []; for (let i = 0; i < 40 && rows.length < 4; i++) { await pause(250); rows = await q("SELECT id FROM gifts WHERE org_id=$1 AND amount BETWEEN 61 AND 64 ORDER BY amount", [f.O]); }
    const files = await Promise.all(rows.map(x => f.campOf(x.id)));
    ok("§11 a file that says the merged campaign's name saves gifts that name Spring appeal and nothing else, old ones and new ones", files.join() === [S, S, S, S].join(), [files, one.status, two.status, two.text && two.text.slice(0, 200)]);
    await f.split(fm); const gave = (await f.call("GET", `/donors?gaveCampaign=${f.c[W]}&gaveCampaignYear=${old.slice(0, 4)}`)).body;
    ok("§11 …so after Undo nobody \"gave to\" Winter appeal whose gift isn't in its total", (gave.donors || gave.rows || gave).length === 0 && await total(f, W) === 0, [(gave.donors || gave.rows || gave).length, await total(f, W)]);

    const e = await campaigns(), g = await typed(e, W, 30), e1 = await e.join(S, W); await edit(e, g, e.c[F]); const e2 = await e.join(S, F), v1 = await e.split(e1), mid = await e.campOf(g); await e.split(e2);
    ok("§11 a gift she moved to Fall appeal, which was merged as well, goes back to Fall appeal, never to Winter appeal", mid === S && await e.campOf(g) === F && v1.body.sentence.includes("1 gift has changed since"), [mid, await e.campOf(g), v1.body]);

    const bad = [], s = await campaigns(), own = async (title, y) => { const id = await s.page(title, null, { campaignId: s.c[y] }); await q("UPDATE giving_pages SET is_campaign_page=TRUE WHERE id=$1", [id]); return id; };
    await own("Spring page", S); const pg = await own("Winter page", W);
    for (let i = 0; i < 12; i++) {
      const [sm, put] = await Promise.all([s.join(S, W), pause(i * 4).then(() => s.call("PUT", `/giving-pages/${pg}`, { title: `Winter ${i}`, campaignId: s.c[W] }))]), at = (await s.row(pg)).campaign_id;
      if (sm.status !== 200 || put.status !== 200 || at !== s.c[S]) bad.push([i, sm.status, put.status, s.c[W] === at ? "put away" : at]);
      await s.split(sm); await s.call("PUT", `/giving-pages/${pg}`, { campaignId: s.c[W] }); await q("UPDATE giving_pages SET is_campaign_page=TRUE WHERE id=$1", [pg]);
    }
    ok("§11 a page's Settings saved at the moment of a merge is saved, and names Spring appeal, 12 times of 12", bad.length === 0, bad);
  },
};

(async () => {
  await new Promise((yes, no) => { stripe.on("error", no); stripe.listen(STRIPE_MOCK_PORT, yes); });
  try {
    for (const [name, run] of Object.entries(SECTIONS)) {
      if (only && !only.split(",").includes(name)) continue;
      console.log(`\n── ${name} ──`);
      try { await run(); } catch (e) { ok(`${name} ran to the end`, false, e.stack || e.message); }
    }
  } finally {
    await new Promise(r => stripe.close(r));
    await closeDb();
  }
  summary();
})();
