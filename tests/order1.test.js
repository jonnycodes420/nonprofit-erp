// tests/order1.test.js · ORDER-1. SHE READS HER ORDER, SIGNS IT, AND PUTS A CARD ON FILE.
//
// Money and the legal record, on fixture orgs with made-up names:
//   §1 the order page shows exactly the figures Jonathan typed (monthly and waived; yearly
//      with a setup fee), and opening it changes nothing;
//   §2 the signature can't be taken without the box and a name (and a title);
//   §3 a signature stores the snapshot as shown, the Terms version, the IP and the hash; the
//      PDF carries every figure of the snapshot to the cent and the "Signed by … ET" stamp;
//      the deal moves to Signed; the signed copy goes to the signer and nobody else;
//   §4 a changed order can't reuse an old signature: an edit after she opened it refuses the
//      old page ("This order was updated on …"), a signed order can't be edited, and a new
//      order needs its own signature;
//   §5 nothing charges before the first charge date: Checkout holds trial_end at the date she
//      saw, the setup fee waits for the subscription's first invoice, and no request that
//      moves money today is made; the deal moves to Card on file;
//   §6 item 5: the dry-run list of paid or closed orgs with no signed order, and Send.
//   §7 ORDER-2: a quote that bills once a year becomes a yearly order: Checkout's inline price is
//      interval year at the exact yearly amount, trial_end is noon on the start day in the org's own
//      zone, nothing moves money before it, "Make a new link" replaces the open order (her old link
//      opens the new one), and the deal header, the Steward account panel, Billing in her app and
//      the day-minus-7 reminder all say the same pair, "$1,788 a year ($149/mo)", with ARR the $1,788.
//
//   §8 ORDER-4: a deal whose organization never used Steward. "Make their Steward org" makes one org
//      (twice pressed, still one), in onboarding with every mail switch off, no account and nothing sent;
//      Undo stops its open order; Send to sign, she signs, the card step holds trial_end at noon on the
//      start day and lands her signed in with a one-time key (hash only, once, 24 hours); the card going in
//      makes her the org's first admin; an expired key gets "Set your password" by email, to her only.
//
// THE PLANTED DEFECTS (server env ORDER1_PLANT, TEST_MODE=1):
//   stale        → §4 goes red (a stale page's signature is taken)
//   chargeearly  → §5 goes red (Checkout has no trial_end)
//   ORDER2_PLANT=monthly → §7 goes red (a yearly quote is ordered with interval month)
//   ORDER4_PLANT=twice     → §8 goes red (a second press makes a second org for the same deal)
//   ORDER4_PLANT=keeporder → §8 goes red (after Undo her order link still signs, for an org that is gone)
//   ORDER1_PLANT=chargeearly → §8 goes red too (the new org's Checkout has no trial_end)
//   ORDER5_PLANT=onebox      → §2 goes red (a signature without the Agreement box is accepted)
//   PAYCHECK-1: a template with its own copy of Steward's address → §9 goes red (the address is in one file)
//   ORDER5_PLANT=twocopies   → §3 and §5 go red (a signed copy at signing as well as when the card is in)
// ORDER-5 (items 2 and 5): §2 needs all three boxes; §3 keeps the form's fields on the signature and draws them,
//   the boxes, Steward's signature line and the Agreement's text on the PDF; signing alone sends nothing; §5 and §8
//   send ONE signed copy when the card is in, to the signer and the billing contact.
const http = require("http");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const zlib = require("zlib");
const { ok, summary, login, api, q, closeDb, BILLING_MOCK_PORT, SINK_PORT, BASE } = require("./helpers");
const O = require("../server/onboard/order");
const TERMS = require("../shared/terms.json");
const PAY = require("../shared/billing/payByCheck");   // PAYCHECK-1
const { execFileSync } = require("child_process");

const SECRET = "whsec_localtest";
const stripe = require("stripe")("sk_test_dummy");
const PASS = "loadtest1234";
const ORD4_SIGNER = "ord4-signer@foxglove.example";
const ORG_G = "org_ord1_gum", ORG_H = "org_ord1_hawthorn";   // PAYCHECK-1
const ORG_A = "org_ord1_alder", ORG_B = "org_ord1_birch", ORG_C = "org_ord1_cedar", ORG_D = "org_ord1_dogwood", ORG_E = "org_ord1_elm";
const SUPER = "ord1-super@example.org", STAFF = "ord1-staff@example.org";
const PIPE = "spl_ord1";
const DAY = 86400000;
const ALL = { agreement: true, renewal: true, charge: true };   // ORDER-5: the order form's three boxes

// ── The billing Stripe mock: answers, and remembers every request ──
const seen = [];
const sessions = new Map();
const madeSubs = new Map();   // PAYCHECK-1: the invoiced subscriptions a check order makes   // ORDER-4: the Checkout Sessions the mock made, as Stripe would hand them back
function startBillingMock() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      let b = ""; req.on("data", c => b += c);
      req.on("end", () => {
        seen.push({ method: req.method, url: req.url, form: new URLSearchParams(b) });
        res.setHeader("Content-Type", "application/json");
        const send = o => res.end(JSON.stringify(o));
        const u = req.url.split("?")[0];
        if (req.method === "POST" && u === "/v1/checkout/sessions") {
          const id = "cs_test_ord1_" + seen.length;
          const f = seen[seen.length - 1].form, metadata = {};
          for (const [k, v] of f) { const m = k.match(/^metadata\[(\w+)\]$/); if (m) metadata[m[1]] = v; }
          sessions.set(id, { id, object: "checkout.session", status: "open", mode: f.get("mode"), customer: f.get("customer"), metadata, success_url: f.get("success_url") });
          return send({ id, object: "checkout.session", url: "https://checkout.stripe.test/ord1" });
        }
        if (req.method === "GET" && u === "/v1/checkout/sessions") { const c = new URL(req.url, "http://x").searchParams.get("customer"); return send({ object: "list", has_more: false, data: [...sessions.values()].filter(s => s.status === "open" && s.customer === c) }); }   // FIX-214: the pages still open are closed first
        if (req.method === "GET" && /^\/v1\/checkout\/sessions\//.test(u) && sessions.has(u.split("/")[4])) return send(sessions.get(u.split("/")[4]));   // ORDER-4
        if (req.method === "GET" && /^\/v1\/prices\//.test(u)) return send({ id: u.split("/")[3], object: "price", product: "prod_test_steward", unit_amount: 19900, currency: "usd", recurring: { interval: "month", interval_count: 1 } });
        if (req.method === "GET" && /^\/v1\/subscriptions\//.test(u) && !madeSubs.has(u.split("/")[3])) {
          const link = seen.filter(r => r.url === "/v1/checkout/sessions").pop();
          const te = link && link.form.get("subscription_data[trial_end]");
          return send({ id: u.split("/")[3], object: "subscription", status: "trialing", trial_end: te ? Number(te) : null,
            default_payment_method: { id: "pm_ord1", card: { brand: "visa", last4: "4242" } } });
        }
        if (req.method === "GET" && u === "/v1/subscriptions") return send({ object: "list", has_more: false, data: [] });   // FIX-175: asked before anything is sold
        if (req.method === "POST" && u === "/v1/invoiceitems") return send({ id: "ii_ord1_" + seen.length, object: "invoiceitem" });
        if (req.method === "POST" && u === "/v1/customers") return send({ id: "cus_ord1_new", object: "customer" });
        // PAYCHECK-1: a check order's subscription (invoiced, never charged), a footer on a customer, a Checkout closed.
        const f9 = seen[seen.length - 1].form;
        if (req.method === "POST" && u === "/v1/subscriptions") {
          const sub = { id: "sub_check_" + seen.length, object: "subscription", status: "trialing", trial_end: Number(f9.get("trial_end")), collection_method: f9.get("collection_method"), default_payment_method: null };
          madeSubs.set(sub.id, sub); return send(sub);
        }
        if (req.method === "POST" && /^\/v1\/subscriptions\//.test(u)) return send({ id: u.split("/")[3], object: "subscription", collection_method: f9.get("collection_method") });
        if (req.method === "GET" && madeSubs.has(u.split("/")[3])) return send(madeSubs.get(u.split("/")[3]));
        if (req.method === "POST" && /^\/v1\/customers\/[^/]+$/.test(u)) return send({ id: u.split("/")[3], object: "customer" });
        if (req.method === "POST" && /^\/v1\/checkout\/sessions\/[^/]+\/expire$/.test(u) && sessions.has(u.split("/")[4])) { sessions.get(u.split("/")[4]).status = "expired"; return send(sessions.get(u.split("/")[4])); }
        res.statusCode = 404; send({ error: { message: "mock: " + req.method + " " + req.url } });
      });
    });
    srv.listen(BILLING_MOCK_PORT, () => resolve(srv));
  });
}
function startSink() {
  const captured = [];
  const srv = http.createServer((req, res) => {
    let b = ""; req.on("data", c => b += c);
    req.on("end", () => { try { captured.push(JSON.parse(b)); } catch (_) { captured.push({}); } res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ id: "sunk_" + captured.length })); });
  });
  return new Promise(resolve => { srv.on("error", () => resolve(null)); srv.listen(SINK_PORT, () => resolve({ srv, captured })); });
}
async function fireBilling(id, type, object) {
  const payload = JSON.stringify({ id, type, data: { object } });
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  const r = await fetch(BASE + "/billing/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": header }, body: payload });
  return r.status;
}
const pub = (method, path, body, headers = {}) => fetch(BASE + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined })
  .then(async r => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const tokenOf = url => String(url).split("/start/")[1];
// Every request that could move money today.
const moneyMoves = from => seen.slice(from).filter(r => r.method === "POST" && (/^\/v1\/(payment_intents|charges|invoices)/.test(r.url)
  || (r.url === "/v1/checkout/sessions" && (!r.form.get("subscription_data[trial_end]") || r.form.get("subscription_data[add_invoice_items][0][price]") || r.form.get("mode") === "payment"))));

// The words in a PDF (pdfkit writes text as hex strings inside TJ arrays; uncompressed here,
// inflated if it ever is not).
function pdfText(buf) {
  let raw = buf.toString("latin1");
  raw = raw.replace(/stream\r?\n([\s\S]*?)\r?\nendstream/g, (m, body) => {
    try { return "stream\n" + zlib.inflateSync(Buffer.from(body, "latin1")).toString("latin1") + "\nendstream"; } catch { return m; }
  });
  const out = [];
  for (const arr of raw.match(/\[([^\]]*)\]\s*TJ/g) || []) {
    out.push((arr.match(/<([0-9a-fA-F]*)>/g) || []).map(h => Buffer.from(h.slice(1, -1), "hex").toString("latin1")).join(""));
  }
  return out.join("\n").replace(/\u0092/g, "'");
}

async function wipe(org) {
  const tables = (await q(`SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.table_name);
  for (let pass = 0; pass < 4; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [org]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [org]).then(() => true).catch(() => false)) return;
  }
}
async function mkOrg(id, name) {
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,$2,$3,1,'trialing','trial','America/New_York')`, [id, name, id.replace(/_/g, "-")]);
  await q(`UPDATE orgs SET stripe_customer_id_test=$2, stripe_customer_id=$2 WHERE id=$1`, [id, "cus_" + id]);
}
async function mkUser(id, org, email, role, superAdmin = false) {
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,is_super_admin) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [id, org, email, bcrypt.hashSync(PASS, 10), email.split("@")[0], role, superAdmin]);
}
const SYS = ["system:test", "Test"];
// A pipeline of its own (the shared default one is other suites'), WITHOUT Signed or Card on
// file, as every pipeline made before ORDER-1 is: the first order adds them.
async function mkSales() {
  await q(`DELETE FROM sales_stage_history WHERE deal_id LIKE 'sde_ord1_%'`).catch(() => {});
  await q(`DELETE FROM sales_activity_links WHERE record_id LIKE 'sde_ord1_%'`).catch(() => {});
  await q(`DELETE FROM sales_links WHERE a_id LIKE 'sde_ord1_%'`);
  await q(`DELETE FROM sales_deals WHERE id LIKE 'sde_ord1_%'`);
  await q(`DELETE FROM sales_orgs WHERE id LIKE 'sor_ord1_%'`);
  await q(`DELETE FROM sales_quotes WHERE deal_id LIKE 'sde_ord1_%'`);
  await q(`DELETE FROM sales_contacts WHERE id LIKE 'sco_ord1_%'`);
  await q(`DELETE FROM sales_stages WHERE pipeline_id=$1`, [PIPE]);
  await q(`DELETE FROM sales_pipelines WHERE id=$1`, [PIPE]);
  await q(`INSERT INTO sales_pipelines (id,name,position,created_by,created_by_name) VALUES ($1,'Order one',9,$2,$3)`, [PIPE, ...SYS]);
  const names = [["Lead", "open", false], ["Demo done", "open", false], ["Verbal yes", "open", true], ["Trial", "open", true], ["Paying", "won", true], ["Lost", "lost", false]];
  for (let i = 0; i < names.length; i++) {
    await q(`INSERT INTO sales_stages (id,pipeline_id,name,position,probability,kind,onboarding,created_by,created_by_name) VALUES ($1,$2,$3,$4,50,$5,$6,$7,$8)`,
      [`sst_ord1_${i}`, PIPE, names[i][0], i, names[i][1], names[i][2], ...SYS]);
  }
  for (const [org, n] of [[ORG_A, "a"], [ORG_C, "c"], [ORG_E, "e"]]) {
    await q(`INSERT INTO sales_orgs (id,name,steward_org_id,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5)`, [`sor_ord1_${n}`, `Sales ${n}`, org, ...SYS]);
    await q(`INSERT INTO sales_deals (id,name,pipeline_id,stage_id,created_by,created_by_name) VALUES ($1,$2,$3,'sst_ord1_2',$4,$5)`, [`sde_ord1_${n}`, `Deal ${n}`, PIPE, ...SYS]);
    await q(`INSERT INTO sales_links (id,a_type,a_id,b_type,b_id,is_primary,created_by,created_by_name) VALUES ($1,'deal',$2,'org',$3,true,$4,$5)`,
      [`sli_ord1_${n}`, `sde_ord1_${n}`, `sor_ord1_${n}`, ...SYS]);
  }
}
const stageOf = async id => ((await q(`SELECT s.name FROM sales_deals d JOIN sales_stages s ON s.id=d.stage_id WHERE d.id=$1`, [id]))[0] || {}).name;

const ORDER_A = { signerName: "Marigold Petrakis", signerTitle: "Development Director", signerEmail: "marigold@alder-riding.example",
  planName: "Steward, everything included", interval: "month", price: "149", setupFee: "Waived", freeDays: "30",
  note: "Founding pilot price. Your $149 is locked for as long as you stay with Steward.", band: "b500" };

(async () => {
  console.log("ORDER-1: the order on the close link\n");
  const mock = await startBillingMock();
  const sink = await startSink();
  if (!sink) { console.error(`could not bind the mail sink on :${SINK_PORT}`); process.exit(1); }
  for (const o of [ORG_A, ORG_B, ORG_C, ORG_D, ORG_E, ORG_G, ORG_H]) await wipe(o);
  await q(`DELETE FROM users WHERE email LIKE 'ord1-%@example.org'`);
  for (const r of await q(`SELECT steward_org_id FROM sales_made_orgs WHERE sales_org_id = 'sor_ord1_f'`).catch(() => [])) await wipe(r.steward_org_id);   // §8's made orgs
  await q(`DELETE FROM sales_made_orgs WHERE sales_org_id = 'sor_ord1_f'`).catch(() => {});
  await q(`DELETE FROM users WHERE email = $1`, [ORD4_SIGNER]);
  await mkOrg(ORG_A, "Alder Creek Riding"); await mkOrg(ORG_B, "Birchwood Pantry"); await mkOrg(ORG_C, "Cedar Hollow Arts"); await mkOrg(ORG_D, "Dogwood Literacy");
  await mkOrg(ORG_E, "Elmstead Commons"); await q(`UPDATE orgs SET timezone='America/Chicago' WHERE id=$1`, [ORG_E]);   // §7: not New York
  await q(`UPDATE orgs SET stripe_subscription_id='sub_ord1_paid', subscription_status='active', plan='b500_monthly' WHERE id=$1`, [ORG_D]);
  await mkUser("u_ord1_super", ORG_A, SUPER, "admin", true);
  await mkUser("u_ord1_staff", ORG_A, STAFF, "staff");
  await mkUser("u_ord1_dadmin", ORG_D, "ord1-dogwood-admin@example.org", "admin");
  await mkUser("u_ord1_eadmin", ORG_E, "ord1-elm-admin@example.org", "admin");
  await mkSales();
  const sup = await login(SUPER), staff = await login(STAFF);

  // ── §1 · THE ORDER PAGE SHOWS EXACTLY WHAT JONATHAN TYPED ──────────────
  const refused = await api("POST", `/admin/orgs/${ORG_A}/start-links`, staff, { order: ORDER_A });
  ok("§1 a staff user cannot make an order", refused.status === 403, refused.status);
  const mailBefore = sink.captured.length;
  const made = await api("POST", `/admin/orgs/${ORG_A}/start-links`, sup, { order: ORDER_A });
  ok("§1 the super-admin makes one: an order number SW-YYYY-NNNN, the link, the deal it moves", made.status === 201 && /^SW-\d{4}-\d{4}$/.test(made.body.orderNumber)
    && /\/start\/[A-Za-z0-9_-]{20,}$/.test(made.body.url) && made.body.deal && made.body.deal.id === "sde_ord1_a", made.body);
  const tokA = tokenOf(made.body.url);
  const pageA = await pub("GET", `/public/start/${tokA}`);
  const sA = pageA.body.order && pageA.body.order.snapshot;
  const amounts = sA ? Object.fromEntries([...sA.lines, sA.total].map(l => [l.key, [l.amount, l.cents]])) : {};
  ok("§1 the page: $149 / month, setup Waived, 30 days at $0, first charge $149", pageA.status === 200 && sA
    && amounts.plan[0] === "$149 / month" && amounts.plan[1] === 14900 && amounts.setup[0] === "Waived" && amounts.setup[1] === 0
    && amounts.free[0] === "$0" && sA.lines[2].label === "First 30 days" && amounts.first[0] === "$149" && amounts.first[1] === 14900, amounts);
  const firstAt = sA && Date.parse(sA.figures.firstChargeAt);
  const [{ created_at: madeAt }] = await q(`SELECT created_at FROM start_links WHERE id=$1`, [made.body.id]);   // the server's own clock
  ok("§1 the first charge is 30 days from now, and the cancel-by date and the total name that same day",
    sA && Math.abs(firstAt - (new Date(madeAt).getTime() + 30 * DAY)) < 5 * 60000 && sA.lines[2].detail.includes(`Cancel any time before ${sA.figures.firstChargeOn}`)
    && sA.total.label === `First charge, ${sA.figures.firstChargeOn}`, sA && sA.figures);
  const dom = Number(new Intl.DateTimeFormat("en-US", { day: "numeric", timeZone: "America/New_York" }).format(new Date(firstAt)));
  ok("§1 then \"$149 on the Nth of each month\", the note line, who signs, the billing email and the order number", sA
    && new RegExp(`Then \\$149 on the ${dom}(st|nd|rd|th) of each month`).test(sA.total.detail) && sA.note === ORDER_A.note
    && sA.signer.name === "Marigold Petrakis" && sA.signer.title === "Development Director" && sA.billingEmail === ORDER_A.signerEmail
    && sA.orderNumber === made.body.orderNumber && sA.orgName === "Alder Creek Riding" && sA.termsVersion === TERMS.version, sA);
  ok("§1 the page carries the hash of exactly what it shows", pageA.body.order.sha256 === O.shownSha(sA));
  // AGREE-1 item 4: only an order whose first charge isn't the thirty-day default says it set the date.
  ok("§1 AGREE-1: a thirty-day order's first-charge line doesn't claim its own date", sA && !sA.total.detail.includes(O.OWN_DATE), sA && sA.total.detail);
  ok("§7 a monthly order is unchanged by ORDER-2: no billing figures, no yearly words, month to month",
    sA && !("billing" in sA.figures) && !("yearlyCents" in sA.figures) && !/billed once|a year/.test(JSON.stringify(sA.lines) + sA.total.detail)
    && sA.shortTerms.includes("Month to month. No long contract."), sA && sA.figures);
  const [rowA0] = await q(`SELECT status, signed_at FROM start_links WHERE id=$1`, [made.body.id]);
  ok("§1 opening the page and making the order send nothing and sign nothing",
    rowA0.status === "open" && !rowA0.signed_at && sink.captured.length === mailBefore, { rowA0, mails: sink.captured.length - mailBefore });

  const ORDER_C = { ...ORDER_A, signerName: "Tobias Wren", signerEmail: "tobias@cedar-hollow.example", interval: "year", price: "1,490", setupFee: "500", freeDays: "14", note: "" };
  const madeC = await api("POST", `/admin/orgs/${ORG_C}/start-links`, sup, { order: ORDER_C });
  const sC = (await pub("GET", `/public/start/${tokenOf(madeC.body.url)}`)).body.order.snapshot;
  const amC = Object.fromEntries([...sC.lines, sC.total].map(l => [l.key, [l.amount, l.cents]]));
  ok("§1 yearly with a setup fee: $1,490 / year, setup $500, first 14 days, first charge $1,990",
    amC.plan[0] === "$1,490 / year" && amC.plan[1] === 149000 && amC.setup[0] === "$500" && amC.setup[1] === 50000 && sC.lines[2].label === "First 14 days"
    && amC.first[0] === "$1,990" && amC.first[1] === 199000 && /every year on/.test(sC.total.detail) && sC.note === null, amC);
  ok("§1 AGREE-1: a 14-day order's first-charge line says the date is the order's, not the thirty-day default",
    sC.total.detail.startsWith("This is your first-charge date. It's set by this order, not the thirty-day default. "), sC.total.detail);

  // ── §2 · NO BOX, NO NAME, NO SIGNATURE ─────────────────────────────────
  const sha = pageA.body.order.sha256;
  const noBox = await pub("POST", `/public/start/${tokA}/sign`, { phone: "(859) 555-0142", name: "Marigold Petrakis", title: "Development Director", sha256: sha });
  // ORDER-5 item 2: each of the three boxes is required; the Agreement box alone missing still refuses.
  const noAgreement = await pub("POST", `/public/start/${tokA}/sign`, { phone: "(859) 555-0142", name: "Marigold Petrakis", title: "Development Director", boxes: { renewal: true, charge: true }, sha256: sha });
  const noCharge = await pub("POST", `/public/start/${tokA}/sign`, { phone: "(859) 555-0142", name: "Marigold Petrakis", title: "Development Director", boxes: { agreement: true, renewal: true }, sha256: sha });
  const oldAgree = await pub("POST", `/public/start/${tokA}/sign`, { phone: "(859) 555-0142", name: "Marigold Petrakis", title: "Development Director", agree: true, sha256: sha });
  const noName = await pub("POST", `/public/start/${tokA}/sign`, { phone: "(859) 555-0142", name: " ", title: "Development Director", boxes: ALL, sha256: sha });
  const noTitle = await pub("POST", `/public/start/${tokA}/sign`, { phone: "(859) 555-0142", name: "Marigold Petrakis", title: "", boxes: ALL, sha256: sha });
  // ONBOARD-6 item 7: the signer's mobile is required, a 10-digit US number; the billing contact's phone is not asked.
  const signAs = phone => pub("POST", `/public/start/${tokA}/sign`, { ...(phone === undefined ? {} : { phone }), name: "Marigold Petrakis", title: "Development Director", boxes: ALL, sha256: sha });
  const noPhone = await signAs(undefined), blankPhone = await signAs("   "), shortPhone = await signAs("555-0142"), wordPhone = await signAs("call the office"), longPhone = await signAs("+44 20 7946 0958");
  const sigs0 = (await q(`SELECT COUNT(*)::int n FROM order_signatures WHERE org_id=$1`, [ORG_A]))[0].n;
  ok("§2 ORDER-5: without the Agreement box (the other two ticked), without the charge box, or with main's one \"agree\" it refuses",
    noAgreement.status === 400 && noAgreement.body.error === "agree_required" && (noAgreement.body.missing || []).join() === "agreement"
    && noCharge.status === 400 && (noCharge.body.missing || []).join() === "charge" && oldAgree.status === 400, { noAgreement: noAgreement.body, noCharge: noCharge.body, oldAgree: oldAgree.status });
  ok("§2 without the box, a name or a title it refuses, and nothing is stored", noBox.status === 400 && noBox.body.error === "agree_required"
    && noName.status === 400 && noName.body.error === "name_required" && noTitle.status === 400 && sigs0 === 0, { noBox: noBox.body, noName: noName.body, sigs0 });

  ok("§2 ONBOARD-6: no mobile, a blank one, seven digits, words or a number from abroad are refused, saying what is wanted, and nothing is stored",
    [noPhone, blankPhone, shortPhone, wordPhone, longPhone].every(r => r.status === 400 && r.body.error === "phone_required" && r.body.field === "phone")
    && /Type your mobile number/.test(noPhone.body.message) && /Type your mobile number/.test(blankPhone.body.message)
    && /10-digit US number/.test(shortPhone.body.message) && /10-digit US number/.test(longPhone.body.message) && sigs0 === 0,
    { noPhone: noPhone.body, shortPhone: shortPhone.body, longPhone: longPhone.body, sigs0 });
  const pageSrc = require("fs").readFileSync(require("path").join(__dirname, "../client/src/pages/order/OrderView.jsx"), "utf8");
  ok("§2 ONBOARD-6: the order page labels it \"Your mobile number\" with the one sentence under it, and the billing contact has no phone box",
    /label="Your mobile number"/.test(pageSrc) && pageSrc.includes("We'll only use this to reach you about your account, like billing or anything urgent. Never for marketing.")
    && !/id="order-billingPhone"/.test(pageSrc) && !/label="Phone"/.test(pageSrc));

  // ── §3 · THE SIGNATURE IS THE RECORD ───────────────────────────────────
  const from3 = seen.length, mail3 = sink.captured.length;
  const signed = await pub("POST", `/public/start/${tokA}/sign`, { name: "Marigold A. Petrakis", title: "Development Director", boxes: ALL, sha256: sha,
    address: "14 Bridle Path, Alder Creek, KY 40390", phone: "(859) 555-0142", billingName: "Hollis Grange", billingEmail: "books@alder-riding.example" },
    { "X-Forwarded-For": "203.0.113.77", "User-Agent": "Order1Test/1.0 (fixture)" });
  ok("§3 she signs and is handed the card step", signed.status === 200 && /checkout\.stripe\.test/.test(signed.body.checkoutUrl), signed.body);
  const [g] = await q(`SELECT * FROM order_signatures WHERE org_id=$1`, [ORG_A]);
  const want = { ...sA, signer: { ...sA.signer, name: "Marigold A. Petrakis" } };
  // ORDER-5: what she filled in and ticked, and the Agreement's text, are added to what was shown; the rest is as shown.
  const asShown = x => x && ({ ...x, customer: null, agreed: null, billingEmail: null, signer: { ...x.signer, phone: null }, agreement: x.agreement && { ...x.agreement, text: null }, payment: x.payment && { ...x.payment, payBy: null } });   // PAYCHECK-1: how she pays is hers to choose
  const sameButSigner = g && JSON.stringify(O.canonical({ ...asShown(g.snapshot), figures: { ...g.snapshot.figures, firstChargeAt: null, firstChargeOn: null }, lines: null, total: null }))
    === JSON.stringify(O.canonical({ ...asShown(want), figures: { ...want.figures, firstChargeAt: null, firstChargeOn: null }, lines: null, total: null }));
  ok("§3 the row keeps the order as shown, with the name she typed", g && sameButSigner && g.snapshot.lines.map(l => l.amount).join("|") === sA.lines.map(l => l.amount).join("|")
    && g.snapshot.total.amount === "$149" && g.snapshot.signer.name === "Marigold A. Petrakis", g && g.snapshot);
  ok("§3 …the Terms version, the IP address, the browser, and the SHA-256 of the snapshot", g && g.terms_version === TERMS.version && g.ip === "203.0.113.77"
    && g.user_agent === "Order1Test/1.0 (fixture)" && g.snapshot_sha256 === O.snapshotSha(g.snapshot) && g.signer_email === ORDER_A.signerEmail
    && g.order_number === made.body.orderNumber && g.order_version === 1, g && { tv: g.terms_version, ip: g.ip, sha: g.snapshot_sha256 });
  ok("§3 the first charge is 30 days from the moment she signed", g && Math.abs(new Date(g.first_charge_at).getTime() - (new Date(g.signed_at).getTime() + 30 * DAY)) < 1000
    && g.snapshot.figures.firstChargeAt === new Date(g.first_charge_at).toISOString(), g && { s: g.signed_at, f: g.first_charge_at });
  const upd = await q(`UPDATE order_signatures SET signer_name='Someone Else' WHERE id=$1`, [g.id]).then(() => "updated", e => e.message);
  ok("§3 the signature can't be edited (append-only)", /append-only/.test(upd), upd);
  const [ss] = await q(`SELECT rendered_text, text_sha256 FROM start_signatures WHERE start_link_id=$1`, [made.body.id]);
  ok("§3 ONBOARD-1's record is written too, so Settings → Billing and the paper gate read it", ss && ss.rendered_text.includes(made.body.orderNumber) && ss.text_sha256 === g.snapshot_sha256);

  const pdfRes = await fetch(`${BASE}/public/start/${tokA}/order.pdf`);
  const text = pdfText(Buffer.from(await pdfRes.arrayBuffer()));
  const missing = [...g.snapshot.lines, g.snapshot.total].flatMap(l => [l.label, l.amount]).filter(w => !text.includes(w));
  const stamp = O.signedStamp("Marigold A. Petrakis", g.signed_at);
  ok("§3 the PDF carries every line and figure of the snapshot, to the cent", pdfRes.status === 200 && missing.length === 0 && text.includes(made.body.orderNumber)
    && text.includes(g.snapshot.note), { missing, sample: text.slice(0, 400) });
  ok("§3 …stamped \"Signed by … on … at … ET\", with the Terms version, the IP and the hash", /^Signed by Marigold A\. Petrakis on \w{3} \d{1,2}, \d{4} at \d{1,2}:\d{2} (AM|PM) ET$/.test(stamp)
    && text.includes(stamp) && text.includes(TERMS.version) && text.includes("203.0.113.77") && text.includes(g.snapshot_sha256), { stamp });
  ok("§3 the deal moved to Signed (added after Verbal yes in a pipeline that had none)", (await stageOf("sde_ord1_a")) === "Signed"
    && (await q(`SELECT position FROM sales_stages WHERE pipeline_id=$1 AND name='Signed'`, [PIPE]))[0].position === 3);
  const mails3 = sink.captured.slice(mail3);
  // ORDER-5 item 5: the signed copy waits for the card (signature AND card = paper done); signing alone sends nothing.
  ok("§3 ORDER-5: signing alone sends nothing (the one signed copy waits for the card)", mails3.length === 0, mails3.map(m => ({ to: m.to, subject: m.subject })));
  ok("§3 ORDER-5: the fields she filled in are kept on her signature (address, phone, billing contact, the three boxes)",
    g && g.mailing_address === "14 Bridle Path, Alder Creek, KY 40390" && g.signer_phone === "(859) 555-0142" && g.billing_name === "Hollis Grange"
    && g.billing_email === "books@alder-riding.example" && g.signed_org_name === "Alder Creek Riding" && g.agreed && g.agreed.agreement && g.agreed.renewal && g.agreed.charge
    && g.snapshot.customer && g.snapshot.customer.billingEmail === "books@alder-riding.example" && g.snapshot.billingEmail === "books@alder-riding.example", g && { a: g.mailing_address, b: g.billing_email, agreed: g.agreed });
  ok("§3 ORDER-5: the signed PDF carries the form's fields, the boxes, Steward's signature line and the Agreement's full text after the order",
    text.includes("14 Bridle Path") && text.includes("books@alder-riding.example") && text.includes("[x]") && text.includes("For Steward Software LLC")
    && /CUSTOMER AGREEMENT \(VERSION /.test(text) && text.indexOf("CUSTOMER AGREEMENT (VERSION") > text.indexOf(g.snapshot.total.amount) && /\| ?Up to 2,500/.test(text), { sample: text.slice(-600) });
  const again = await pub("POST", `/public/start/${tokA}/sign`, { phone: "(859) 555-0142", name: "Someone Else", title: "Nobody", boxes: ALL, sha256: sha });
  ok("§3 signing again only re-opens the card step; the record is not replaced", again.status === 200
    && (await q(`SELECT COUNT(*)::int n FROM order_signatures WHERE org_id=$1`, [ORG_A]))[0].n === 1, again.body);

  // ── §5 · NOTHING CHARGES BEFORE THE FIRST CHARGE DATE ─────────────────
  const cs = seen.slice(from3).filter(r => r.url === "/v1/checkout/sessions").pop();
  const te = cs && Number(cs.form.get("subscription_data[trial_end]"));
  ok("§5 Checkout is a subscription whose trial ends at the first charge she signed for", cs && cs.form.get("mode") === "subscription"
    && te === Math.floor(new Date(g.first_charge_at).getTime() / 1000) && cs.form.get("line_items[0][price_data][unit_amount]") === "14900"
    && cs.form.get("line_items[0][price_data][recurring][interval]") === "month", cs && Object.fromEntries(cs.form));
  ok("§5 nothing in the card step moves money today", moneyMoves(from3).length === 0, moneyMoves(from3).map(r => r.url));

  // Cedar: yearly with a $500 setup fee. Sign, then Stripe says the card went in.
  const pageC = await pub("GET", `/public/start/${tokenOf(madeC.body.url)}`);
  const from5 = seen.length;
  const signedC = await pub("POST", `/public/start/${tokenOf(madeC.body.url)}/sign`, { phone: "(859) 555-0142", name: "Tobias Wren", title: "Board Chair", boxes: ALL, sha256: pageC.body.order.sha256, billingName: "Prue Ashdown", billingEmail: "accounts@cedar-hollow.example" });
  const csC = seen.slice(from5).filter(r => r.url === "/v1/checkout/sessions").pop();
  const [gC] = await q(`SELECT first_charge_at FROM order_signatures WHERE org_id=$1`, [ORG_C]);
  ok("§5 yearly: the price is per year, the trial ends 14 days on, and the setup fee is not on today's Checkout", signedC.status === 200 && csC
    && csC.form.get("line_items[0][price_data][recurring][interval]") === "year" && csC.form.get("line_items[0][price_data][unit_amount]") === "149000"
    && Number(csC.form.get("subscription_data[trial_end]")) === Math.floor(new Date(gC.first_charge_at).getTime() / 1000)
    && ![...csC.form.keys()].some(k => /add_invoice_items|setup/.test(k)), csC && Object.fromEntries(csC.form));
  const from5b = seen.length;
  const hook = await fireBilling("evt_ord1_c", "checkout.session.completed", { id: csC ? "cs_test_ord1_x" : "cs", object: "checkout.session", mode: "subscription",
    customer: `cus_${ORG_C}`, subscription: "sub_ord1_cedar", metadata: { startLinkId: madeC.body.id, orgId: ORG_C, plan: "b500_yearly" } });
  const ii = seen.slice(from5b).filter(r => r.url === "/v1/invoiceitems");
  ok("§5 the card went in: the $500 setup fee is an invoice item tied to the subscription (its first real invoice), once",
    hook === 200 && ii.length === 1 && ii[0].form.get("amount") === "50000" && ii[0].form.get("subscription") === "sub_ord1_cedar", ii.map(r => Object.fromEntries(r.form)));
  const [orgC] = await q(`SELECT subscription_status, trial_ends_at, paper_done_at, plan FROM orgs WHERE id=$1`, [ORG_C]);
  ok("§5 the org is trialing until the first charge, paper done, on the yearly plan, and nothing moved money", orgC.subscription_status === "trialing"
    && Math.abs(new Date(orgC.trial_ends_at).getTime() - new Date(gC.first_charge_at).getTime()) < 1000 && orgC.paper_done_at && orgC.plan === "b500_yearly"
    && moneyMoves(from5).length === 0, { orgC, moves: moneyMoves(from5).map(r => r.url) });
  ok("§5 the deal moved to Signed, then Card on file", (await stageOf("sde_ord1_c")) === "Card on file"
    && (await q(`SELECT to_name FROM sales_stage_history WHERE deal_id='sde_ord1_c' ORDER BY created_at`)).map(r => r.to_name).join(">") === "Signed>Card on file");
  await fireBilling("evt_ord1_c2", "checkout.session.completed", { id: "cs_test_ord1_y", object: "checkout.session", mode: "subscription",
    customer: `cus_${ORG_C}`, subscription: "sub_ord1_cedar", metadata: { startLinkId: madeC.body.id, orgId: ORG_C, plan: "b500_yearly" } });
  // ORDER-5 item 5: the card is in, so the signature and the card both exist: ONE signed copy, to the signer and the
  // billing contact, even though Stripe delivered the event twice.
  const copies5 = sink.captured.filter(m => String(m.subject || "").endsWith(madeC.body.orderNumber) && (m.attachments || []).length);   // every copy for this order, from signing on
  const to5 = copies5.flatMap(m => [].concat(m.to || []));
  ok("§5 ORDER-5: one signed-copy email once the card is in (redelivered or not), to the signer and the billing contact, with the signed PDF, $0 today and Continue setup",
    copies5.length === 1 && to5.join() === "tobias@cedar-hollow.example,accounts@cedar-hollow.example" && copies5[0].subject === `Your signed Steward order, ${madeC.body.orderNumber}`
    && (copies5[0].attachments || []).length === 1 && copies5[0].attachments[0].filename === `${madeC.body.orderNumber}-signed.pdf`
    && /Charged today[\s\S]*\$0\.00/.test(copies5[0].html) && /seven days before/.test(copies5[0].html) && /Continue setup/.test(copies5[0].html) && /\/setup"/.test(copies5[0].html)
    && pdfText(Buffer.from(copies5[0].attachments[0].content, "base64")).includes("Signed by Tobias Wren"), copies5.map(m => ({ to: m.to, subject: m.subject })));
  ok("§5 a redelivered event adds no second setup fee", seen.filter(r => r.url === "/v1/invoiceitems").length === 1
    && seen.filter(r => r.url === "/v1/invoiceitems").every(r => r.form.get("amount") === "50000"));

  // ── §4 · A CHANGED ORDER CAN'T REUSE AN OLD SIGNATURE ─────────────────
  const ORDER_B = { ...ORDER_A, signerName: "Odette Lin", signerEmail: "odette@birchwood.example", price: "199", note: "" };
  const madeB = await api("POST", `/admin/orgs/${ORG_B}/start-links`, sup, { order: ORDER_B });
  const tokB = tokenOf(madeB.body.url);
  const seenB = await pub("GET", `/public/start/${tokB}`);   // she opens it: $199
  const edit = await api("PATCH", `/admin/start-links/${madeB.body.id}/order`, sup, { order: { ...ORDER_B, price: "249" } });
  ok("§4 Jonathan edits the open order: version 2, the same link", edit.status === 200 && edit.body.version === 2, edit.body);
  const stale = await pub("POST", `/public/start/${tokB}/sign`, { phone: "(859) 555-0142", name: "Odette Lin", title: "Director", boxes: ALL, sha256: seenB.body.order.sha256 });
  ok("§4 her page from before the edit can't be signed: \"This order was updated on …\", and the new one comes back",
    stale.status === 409 && stale.body.error === "order_changed" && /^This order was updated on \w{3} \d{1,2}, \d{4} at .+ ET\. Read the new one and sign it\.$/.test(stale.body.message)
    && stale.body.order && stale.body.order.snapshot.lines[0].amount === "$249 / month" && stale.body.order.updatedOn
    && (await q(`SELECT COUNT(*)::int n FROM order_signatures WHERE org_id=$1`, [ORG_B]))[0].n === 0, stale.body);
  const fresh = await pub("POST", `/public/start/${tokB}/sign`, { phone: "(859) 555-0142", name: "Odette Lin", title: "Director", boxes: ALL, sha256: stale.body.order.sha256 });
  const [gB] = await q(`SELECT order_version, snapshot FROM order_signatures WHERE org_id=$1`, [ORG_B]);
  ok("§4 she signs the new one: version 2 at $249 is what is stored", fresh.status === 200 && gB && gB.order_version === 2 && gB.snapshot.lines[0].cents === 24900 && gB.snapshot.version === 2, gB);
  const editSigned = await api("PATCH", `/admin/start-links/${madeB.body.id}/order`, sup, { order: { ...ORDER_B, price: "99" } });
  ok("§4 a signed order is never edited", editSigned.status === 409 && editSigned.body.error === "order_not_editable", editSigned.body);
  const noReplace = await api("POST", `/admin/orgs/${ORG_B}/start-links`, sup, { order: { ...ORDER_B, price: "99" } });
  const replaced = await api("POST", `/admin/orgs/${ORG_B}/start-links`, sup, { order: { ...ORDER_B, price: "99" }, replace: true });
  const resume = await pub("POST", `/public/start/${tokenOf(replaced.body.url)}/sign`, {});
  const oldLink = await pub("POST", `/public/start/${tokB}/sign`, {});
  ok("§4 a change is a new order: a new number, and it needs its own signature (the old one is not reused)",
    noReplace.status === 409 && replaced.status === 201 && replaced.body.orderNumber !== madeB.body.orderNumber
    && resume.status === 400 && resume.body.error === "name_required" && oldLink.status === 410, { resume: resume.body, oldLink: oldLink.status });

  // ── §6 · ITEM 5: THE DRY-RUN LIST, AND SEND ───────────────────────────
  const mail6 = sink.captured.length;
  const list = await api("GET", `/admin/orders/unsigned`, sup);
  const ids = (list.body.orgs || []).map(o => o.id);
  ok("§6 the list names the paid org with no signed order, and not the orgs that signed", list.status === 200 && list.body.dryRun === true
    && ids.includes(ORG_D) && !ids.includes(ORG_A) && !ids.includes(ORG_C) && !ids.includes(ORG_B)
    && list.body.orgs.find(o => o.id === ORG_D).why.includes("paid plan"), list.body);
  const staffList = await api("GET", `/admin/orders/unsigned`, staff);
  ok("§6 only a super-admin reads it, and reading it sends nothing", staffList.status === 403 && sink.captured.length === mail6);
  const madeD = await api("POST", `/admin/orgs/${ORG_D}/start-links`, sup, { order: { ...ORDER_A, signerName: "Rafe Okonkwo", signerEmail: "ord1-dogwood-admin@example.org", note: "" } });
  ok("§6 an org already paying gets an order too (no second subscription is raised)", madeD.status === 201, madeD.body);
  const badSend = await api("POST", `/admin/start-links/${madeD.body.id}/send`, sup, { token: "not-the-token-at-all-0000000" });
  const goodSend = await api("POST", `/admin/start-links/${madeD.body.id}/send`, sup, { token: tokenOf(madeD.body.url) });
  const sent6 = sink.captured.slice(mail6);
  ok("§6 Send needs the link's own token, and sends one \"Review and sign your order\" to the signer only", badSend.status === 400 && goodSend.status === 200 && goodSend.body.sent
    && sent6.length === 1 && [].concat(sent6[0].to).join() === "ord1-dogwood-admin@example.org" && /^Review and sign your Steward order SW-/.test(sent6[0].subject)
    && sent6[0].html.includes(madeD.body.url), sent6.map(m => ({ to: m.to, subject: m.subject })));
  const pageD = await pub("GET", `/public/start/${tokenOf(madeD.body.url)}`);
  const from6 = seen.length;
  const signD = await pub("POST", `/public/start/${tokenOf(madeD.body.url)}/sign`, { phone: "(859) 555-0142", name: "Rafe Okonkwo", title: "Executive Director", boxes: ALL, sha256: pageD.body.order.sha256 });
  ok("§6 the paying org signs: no Checkout, no second subscription, the link is done", signD.status === 200 && signD.body.completed === true && !signD.body.checkoutUrl
    && seen.slice(from6).filter(r => r.method === "POST").length === 0
    && (await q(`SELECT status FROM start_links WHERE id=$1`, [madeD.body.id]))[0].status === "completed", signD.body);

  // ── §7 · ORDER-2: A QUOTE THAT BILLS ONCE A YEAR ──────────────────────
  // CKRH's shape: $149 × 12 = $1,788 for the year, from a quote, for an org in Chicago (not New York).
  // HOW IT GOES RED: on main the quote has no Billing and Send to sign orders it monthly, so Checkout
  // would bill $1,788 every month; ARR read $1,788 ÷ 12 × 12; Billing and the reminder read the band.
  const ZONE = "America/Chicago";
  const civilIn = (ms, tz) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
  const startE = civilIn(require("./clock").testNow() + 40 * DAY, ZONE);
  const noonE = require("../shared/numbers/orderFigures").noonIn(startE, ZONE).getTime();
  const startWordsE = new Date(noonE).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: ZONE });
  await q(`INSERT INTO sales_contacts (id,first_name,last_name,title,emails,created_by,created_by_name) VALUES ('sco_ord1_e','Wilhelmina','Fakename','Executive Director','["wilhelmina@elmstead.example"]'::jsonb,$1,$2)`, SYS);
  await q(`INSERT INTO sales_links (id,a_type,a_id,b_type,b_id,is_primary,created_by,created_by_name) VALUES ('sli_ord1_ec','deal','sde_ord1_e','contact','sco_ord1_e',true,$1,$2)`, SYS);
  const qData = await api("GET", `/ops/sales/deals/sde_ord1_e/quotes`, sup);
  const planE = qData.body.plans.plans[0];
  const savedE = await api("POST", `/ops/sales/deals/sde_ord1_e/quotes`, sup, { plan: planE.key, billing: "yearly", price: "1788", reason: "twelve months at the founding price",
    start_on: startE, setup_fee: "300", term: "twelve_months" });
  const vE = (await api("GET", `/ops/sales/deals/sde_ord1_e/quotes`, sup)).body.quotes[0];
  ok("§7 the quote saves as Yearly: $1,788 for the year, shown as \"$1,788 a year ($149/mo)\", against the annual list", savedE.status === 201 && vE && vE.billing === "yearly"
    && vE.price_cents === 178800 && vE.priceWords === "$1,788 a year ($149/mo)" && vE.list_cents === planE.listCents * qData.body.annualMonths && vE.term === "twelve_months", { saved: savedE.body, vE });
  const sendE1 = await api("POST", `/ops/sales/deals/sde_ord1_e/send-to-sign`, sup, {});
  const sendE2 = await api("POST", `/ops/sales/deals/sde_ord1_e/send-to-sign`, sup, {});   // "Make a new link"
  const [oldE] = await q(`SELECT status, replaced_by FROM start_links WHERE id=$1`, [sendE1.body.id]);
  ok("§7 \"Make a new link\" makes a new order number; the old unsigned one reads as replaced, pointing at the new one",
    sendE1.status === 201 && sendE2.status === 201 && sendE2.body.orderNumber !== sendE1.body.orderNumber && oldE.status === "revoked" && oldE.replaced_by === sendE2.body.id
    && (sendE2.body.replaced || []).includes(sendE1.body.orderNumber), { one: sendE1.body.orderNumber, two: sendE2.body.orderNumber, oldE });
  const viaOld = await pub("GET", `/public/start/${sendE1.body.token}`);
  const sE = viaOld.body.order && viaOld.body.order.snapshot;
  ok("§7 her old link opens the new order, and says which one it replaced", viaOld.status === 200 && sE && sE.orderNumber === sendE2.body.orderNumber
    && viaOld.body.replaces === sendE1.body.orderNumber, { status: viaOld.status, body: viaOld.body.replaces, n: sE && sE.orderNumber });
  ok("§7 the order says it plainly: \"$1,788 a year, billed once on <day> · that's $149 a month\", when it renews and the term",
    sE && sE.lines[0].detail.startsWith(`$1,788 a year, billed once on ${startWordsE} · that's $149 a month.`) && sE.lines[0].amount === "$1,788 / year"
    && /Then \$1,788 every year on \w{3} \d{1,2}, when it renews\. Term: Twelve months, renews yearly\./.test(sE.total.detail)
    && sE.total.amount === "$2,088" && sE.shortTerms.includes("Twelve months, renews yearly. Billed once a year."), sE && { plan: sE.lines[0], total: sE.total });
  ok("§7 AGREE-1: an order whose first charge is its start day says so on the first-charge line", sE && sE.total.detail.startsWith(O.OWN_DATE), sE && sE.total.detail);
  ok("§7 the snapshot carries billing: yearly and both figures, the first charge at noon on the start day in Chicago",
    sE && sE.figures.billing === "yearly" && sE.figures.yearlyCents === 178800 && sE.figures.monthlyCents === 14900 && sE.figures.priceCents === 178800 && sE.figures.interval === "year"
    && Date.parse(sE.figures.firstChargeAt) === noonE && new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hour: "numeric", hour12: false }).format(new Date(noonE)) === "12", sE && sE.figures);
  const from7 = seen.length;
  const signE = await pub("POST", `/public/start/${sendE1.body.token}/sign`, { phone: "(859) 555-0142", name: "Wilhelmina Fakename", title: "Executive Director", boxes: ALL, sha256: viaOld.body.order.sha256 });
  const csE = seen.slice(from7).filter(r => r.url === "/v1/checkout/sessions").pop();
  ok("§7 Checkout bills it yearly: an inline price of interval year at exactly 178800 cents, trial_end = noon on the start day in the org's zone",
    signE.status === 200 && csE && csE.form.get("mode") === "subscription" && csE.form.get("line_items[0][price_data][recurring][interval]") === "year"
    && csE.form.get("line_items[0][price_data][unit_amount]") === "178800" && csE.form.get("line_items[0][price_data][product]") === "prod_test_steward"
    && Number(csE.form.get("subscription_data[trial_end]")) === Math.floor(noonE / 1000), csE && Object.fromEntries(csE.form));
  const fromHook = seen.length;
  await fireBilling("evt_ord1_e", "checkout.session.completed", { id: "cs_test_ord1_e", object: "checkout.session", mode: "subscription",
    customer: `cus_${ORG_E}`, subscription: "sub_ord1_elm", metadata: { startLinkId: sendE2.body.id, orgId: ORG_E, plan: csE ? csE.form.get("metadata[plan]") : "" } });
  const iiE = seen.slice(fromHook).filter(r => r.url === "/v1/invoiceitems");
  ok("§7 nothing is charged before the start day: no request moves money, and the $300 setup fee rides the first real invoice",
    moneyMoves(from7).length === 0 && iiE.length === 1 && iiE[0].form.get("amount") === "30000" && iiE[0].form.get("subscription") === "sub_ord1_elm"
    && ![...(csE ? csE.form.keys() : [])].some(k => /add_invoice_items/.test(k)), { moves: moneyMoves(from7).map(r => r.url), ii: iiE.map(r => Object.fromEntries(r.form)) });
  // Every surface: the same pair, the same monthly figure, ARR the yearly amount exactly.
  const PAIR = "$1,788 a year ($149/mo)";
  const head = (await api("GET", `/ops/sales/deals/sde_ord1_e/header`, sup)).body.header || {};
  const rec = (await api("GET", `/ops/sales/rec/deal/sde_ord1_e`, sup)).body || {};
  const eAdmin = await login("ord1-elm-admin@example.org");
  const bill = (await api("GET", `/billing/status`, eAdmin)).body || {};
  const [orgE] = await q(`SELECT trial_ends_at FROM orgs WHERE id=$1`, [ORG_E]);
  const remind = await api("POST", `/billing/trial-reminders/run`, sup, { now: new Date(new Date(orgE.trial_ends_at).getTime() - 6 * DAY).toISOString(), dryRun: true });
  const rem = ((remind.body || {}).sent || []).find(x => x.id === ORG_E) || {};
  const chargeOn = require("../server/billing/closeLink").formatChargeDate(orgE.trial_ends_at, ZONE);
  const surfaces = [
    ["deal header", head.priceWords, head.valueCents, head.arrCents],
    ["Price tile", head.priceTile && head.priceTile.main.replace(/, signed .*$/, ""), head.valueCents, head.arrCents],
    ["Steward account panel", rec.steward && rec.steward.mrrRow && rec.steward.mrrRow.replace(/^Not billing yet · (.*) agreed.*$/, "$1"), rec.price && rec.price.cents, rec.steward && rec.steward.arrCents],
    ["Billing in her app", bill.priceWords, Math.round(bill.monthlyPriceUsd * 100), Math.round(bill.annualPriceUsd * 100)],
    ["day-minus-7 reminder", (String(rem.sentence || "").match(/^Your first charge is (.+), billed once on /) || [])[1], 14900, Math.round(rem.amount * 100)],
  ];
  const off = surfaces.filter(([, words, m, y]) => words !== PAIR || m !== 14900 || y !== 178800);
  ok("§7 every surface says \"$1,788 a year ($149/mo)\": MRR is the year ÷ 12 ($149) and ARR is the $1,788 exactly", off.length === 0, off);
  ok("§7 Billing and the reminder name the day it is billed, and Billing's setup fee is the order's $300 (not the band's), from the signed order",
    bill.priceSource === "order" && bill.firstChargeSentence === `Your first charge is ${PAIR}, billed once on ${chargeOn}, plus the $300 setup fee: $2,088 in all.` && rem.sentence === bill.firstChargeSentence
    && bill.setupFee && bill.setupFee.usd === 300 && bill.setupFee.waived === false, { billing: bill.firstChargeSentence, reminder: rem.sentence, src: bill.priceSource, setup: bill.setupFee });
  const drift = require("../server/admin/sales/customerPrice").pick({ dealValueCents: 0, order: { priceCents: 12417, yearlyCents: 149000, startOn: startE, at: 1 } });
  ok("§7 a year that doesn't divide by 12 has no drift: $1,490 a year is $124.17/mo and ARR $1,490.00, not $1,490.04", drift.cents === 12417 && drift.arrCents === 149000 && drift.words === "$1,490 a year ($124.17/mo)", drift);

  // ── §8 · ORDER-4: A NEW CUSTOMER SIGNS BEFORE SHE HAS A STEWARD ACCOUNT ──
  // The pantry's shape: a yes, a yearly quote, and an organization that has never used Steward.
  // HOW IT GOES RED: on main there is no "Make their Steward org" (404) and Send to sign stops at
  // "Link this deal's organization to its Steward org first"; nobody signs in after Checkout.
  const civil8 = ms => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
  const startF = civil8(require("./clock").testNow() + 45 * DAY);
  const noonF = require("../shared/numbers/orderFigures").noonIn(startF, "America/New_York").getTime();
  await q(`INSERT INTO sales_orgs (id,name,created_by,created_by_name) VALUES ('sor_ord1_f','Foxglove Valley Food Pantry',$1,$2)`, SYS);
  await q(`INSERT INTO sales_deals (id,name,pipeline_id,stage_id,created_by,created_by_name) VALUES ('sde_ord1_f','Foxglove pantry',$1,'sst_ord1_2',$2,$3)`, [PIPE, ...SYS]);
  await q(`INSERT INTO sales_contacts (id,first_name,last_name,title,emails,created_by,created_by_name) VALUES ('sco_ord1_f','Tobiah','Quillfeather','Board Chair',$1::jsonb,$2,$3)`, [JSON.stringify([ORD4_SIGNER]), ...SYS]);
  await q(`INSERT INTO sales_links (id,a_type,a_id,b_type,b_id,is_primary,created_by,created_by_name) VALUES ('sli_ord1_fo','deal','sde_ord1_f','org','sor_ord1_f',true,$1,$2), ('sli_ord1_fc','deal','sde_ord1_f','contact','sco_ord1_f',true,$1,$2)`, SYS);
  const planF = (await api("GET", `/ops/sales/deals/sde_ord1_f/quotes`, sup)).body.plans.plans[0];
  const savedF = await api("POST", `/ops/sales/deals/sde_ord1_f/quotes`, sup, { plan: planF.key, billing: "yearly", price: "1788", reason: "founding price", start_on: startF, setup_fee: "250", term: "twelve_months" });
  const noOrg = await api("POST", `/ops/sales/deals/sde_ord1_f/send-to-sign`, sup, {});
  ok("§8 before the org exists, Send to sign refuses and names the way: Make their Steward org", savedF.status === 201 && noOrg.status === 400 && /Make their Steward org/.test(noOrg.body.message || ""), noOrg.body);
  const recBefore = (await api("GET", `/ops/sales/rec/deal/sde_ord1_f`, sup)).body || {};
  ok("§8 the deal's Steward account section offers \"Make their Steward org\"", recBefore.makeOrg && recBefore.makeOrg.can === true && !recBefore.steward, recBefore.makeOrg);
  const namedBefore = new Set((await q(`SELECT id FROM orgs WHERE name='Foxglove Valley Food Pantry'`)).map(r => r.id));   // a rerun on the same database
  const staffMake = await api("POST", `/ops/sales/deals/sde_ord1_f/steward-org`, staff, {});
  const mail8 = sink.captured.length;
  const [m1, m2] = await Promise.all([api("POST", `/ops/sales/deals/sde_ord1_f/steward-org`, sup, {}), api("POST", `/ops/sales/deals/sde_ord1_f/steward-org`, sup, {})]);
  const m3 = await api("POST", `/ops/sales/deals/sde_ord1_f/steward-org`, sup, {});
  const madeRows = await q(`SELECT steward_org_id, created_by, created_by_name FROM sales_made_orgs WHERE sales_org_id='sor_ord1_f'`);
  const orgsNamed = (await q(`SELECT id FROM orgs WHERE name='Foxglove Valley Food Pantry'`)).filter(r => !namedBefore.has(r.id));
  const newOrg = (m1.body.orgId || m2.body.orgId);
  ok("§8 it is super-admin only (anyone else gets a 404), and three presses, two at once, make ONE org", staffMake.status === 404
    && [m1, m2, m3].filter(r => r.status === 201).length === 1 && madeRows.length === 1 && orgsNamed.length === 1 && orgsNamed[0].id === newOrg, { made: madeRows.length, orgs: orgsNamed.length, s: [m1.status, m2.status, m3.status] });
  const [fx] = await q(`SELECT name, onboarding_complete, emails_enabled, staff_mail_enabled, receipts_enabled, subscription_status, trial_ends_at, archived_at FROM orgs WHERE id=$1`, [newOrg]);
  const [linkedF] = await q(`SELECT steward_org_id FROM sales_orgs WHERE id='sor_ord1_f'`);
  const users0 = await q(`SELECT id FROM users WHERE org_id=$1`, [newOrg]);
  const journeysOn = await q(`SELECT id FROM workflows WHERE org_id=$1 AND enabled`, [newOrg]).catch(() => []);
  const [audit8] = await q(`SELECT user_id AS actor_id, user_name AS actor_name FROM fin_audit_log WHERE request_path='/ops/sales/deals/sde_ord1_f/steward-org' AND status_code=201 ORDER BY created_at DESC LIMIT 1`).catch(() => [null]);
  ok("§8 the org takes the organization's name, is linked, is in onboarding with donor mail, staff mail and receipts off, no trial and no plan status until she signs, no journey on, no account, nothing sent",
    fx && fx.name === "Foxglove Valley Food Pantry" && Number(fx.onboarding_complete) === 0 && fx.emails_enabled === false && fx.staff_mail_enabled === false && fx.receipts_enabled === false
    && !fx.archived_at && fx.subscription_status === null && fx.trial_ends_at === null && linkedF.steward_org_id === newOrg && users0.length === 0 && journeysOn.length === 0 && sink.captured.length === mail8, { fx, linked: linkedF, users: users0.length, journeysOn: journeysOn.length, mail: sink.captured.length - mail8 });
  ok("§8 the actor is stamped on its row, and the one audit write names who pressed it", madeRows[0] && madeRows[0].created_by === "u_ord1_super" && audit8 && audit8.actor_id === "u_ord1_super", { row: madeRows[0], audit8 });
  // Undo while an order is open: the order stops, so she can never sign for an org that is gone.
  const send8a = await api("POST", `/ops/sales/deals/sde_ord1_f/send-to-sign`, sup, {});
  const undo8 = await api("POST", `/ops/sales/deals/sde_ord1_f/steward-org/undo`, sup, {});
  const page8a = await pub("GET", `/public/start/${send8a.body.token}`);
  const sign8a = await pub("POST", `/public/start/${send8a.body.token}/sign`, { phone: "(859) 555-0142", name: "Tobiah Quillfeather", title: "Board Chair", boxes: ALL, sha256: "x" });
  const [afterUndo] = await q(`SELECT o.archived_at, s.steward_org_id FROM orgs o, sales_orgs s WHERE o.id=$1 AND s.id='sor_ord1_f'`, [newOrg]);
  ok("§8 Undo (nothing signed): the org is archived and unlinked, and its open order's link no longer opens or signs",
    send8a.status === 201 && undo8.status === 200 && afterUndo.archived_at && !afterUndo.steward_org_id && page8a.status === 410 && sign8a.status === 410
    && (undo8.body.stoppedOrders || []).includes(send8a.body.orderNumber), { send: send8a.status, undo: undo8.body, page: page8a.status, sign: sign8a.status });
  // Made again (the undone row no longer claims the organization), then the whole path.
  const again8 = await api("POST", `/ops/sales/deals/sde_ord1_f/steward-org`, sup, {});
  const orgF = again8.body.orgId;
  await q(`UPDATE sales_contacts SET emails=$1::jsonb WHERE id='sco_ord1_f'`, [JSON.stringify([SUPER])]);
  const taken = await api("POST", `/ops/sales/deals/sde_ord1_f/send-to-sign`, sup, {});
  await q(`UPDATE sales_contacts SET emails=$1::jsonb WHERE id='sco_ord1_f'`, [JSON.stringify([ORD4_SIGNER])]);
  ok("§8 a signer whose email is already a Steward account elsewhere can't be the new org's first admin: Send to sign says so", again8.status === 201 && taken.status === 400 && /already has a Steward account/.test(taken.body.message || ""), taken.body);
  const send8 = await api("POST", `/ops/sales/deals/sde_ord1_f/send-to-sign`, sup, {});
  const page8 = await pub("GET", `/public/start/${send8.body.token}`);
  const from8 = seen.length;
  const sign8 = await pub("POST", `/public/start/${send8.body.token}/sign`, { phone: "(859) 555-0142", name: "Tobiah Quillfeather", title: "Board Chair", boxes: ALL, sha256: page8.body.order && page8.body.order.sha256 });
  const cs8 = seen.slice(from8).filter(r => r.url === "/v1/checkout/sessions").pop();
  const csId = cs8 ? [...sessions.keys()].pop() : null;
  const succ = cs8 ? String(cs8.form.get("success_url") || "") : "";
  const key8 = decodeURIComponent((succ.match(/[?&]k=([^&]+)/) || [])[1] || "");
  const [link8] = await q(`SELECT signin_key_hash, org_id FROM start_links WHERE id=$1`, [send8.body.id]);
  ok("§8 Send to sign makes the order for the new org, signed by the deal's contact", send8.status === 201 && send8.body.to === ORD4_SIGNER && link8.org_id === orgF
    && page8.body.order && page8.body.order.snapshot.orgName === "Foxglove Valley Food Pantry", send8.body);
  ok("§8 her Checkout bills the year at exactly 178800 cents with trial_end at noon on the start day, and $0 moves today",
    sign8.status === 200 && cs8 && cs8.form.get("line_items[0][price_data][recurring][interval]") === "year" && cs8.form.get("line_items[0][price_data][unit_amount]") === "178800"
    && Number(cs8.form.get("subscription_data[trial_end]")) === Math.floor(noonF / 1000) && moneyMoves(from8).length === 0, cs8 && Object.fromEntries(cs8.form));
  ok("§8 Checkout lands her on /signed-up with a one-time key: only its SHA-256 is kept (on the order and the session), never the key",
    /\/signed-up\?session_id=\{CHECKOUT_SESSION_ID\}&k=[A-Za-z0-9_-]{30,}&o=1$/.test(succ) && link8.signin_key_hash === crypto.createHash("sha256").update(key8).digest("hex")
    && cs8.form.get("metadata[signinKeyHash]") === link8.signin_key_hash && !JSON.stringify(await q(`SELECT * FROM start_links WHERE id=$1`, [send8.body.id])).includes(key8)
    && !cs8.form.get("subscription_data[metadata][signinKeyHash]"), { succ, meta: cs8 && cs8.form.get("metadata[signinKeyHash]") });
  const undoSigned = await api("POST", `/ops/sales/deals/sde_ord1_f/steward-org/undo`, sup, {});
  const early = await pub("POST", `/public/order-signin`, { sessionId: csId, key: key8 });
  ok("§8 once she has signed, Undo is refused; before the card goes in, her key waits (202) and makes no account", undoSigned.status === 400 && early.status === 202
    && (await q(`SELECT id FROM users WHERE org_id=$1`, [orgF])).length === 0, { undo: undoSigned.body, early: early.status });
  // The card goes in.
  const mail8b = sink.captured.length;
  const evt8 = "evt_ord4_f_" + crypto.randomBytes(4).toString("hex");   // the server remembers event ids across runs
  const fromHook8 = seen.length;
  await fireBilling(evt8, "checkout.session.completed", { id: csId, object: "checkout.session", mode: "subscription", customer: "cus_ord1_new", subscription: "sub_ord4_fox",
    metadata: sessions.get(csId).metadata });
  await fireBilling(evt8, "checkout.session.completed", { id: csId, object: "checkout.session", mode: "subscription", customer: "cus_ord1_new", subscription: "sub_ord4_fox",
    metadata: sessions.get(csId).metadata });   // Stripe redelivers
  const admins = await q(`SELECT id, email, name, role, is_super_admin, first_password_due FROM users WHERE org_id=$1`, [orgF]);
  const [orgF2] = await q(`SELECT subscription_status, trial_ends_at FROM orgs WHERE id=$1`, [orgF]);
  const ii8 = seen.slice(fromHook8).filter(r => r.url === "/v1/invoiceitems");
  const sent8b = sink.captured.slice(mail8b);
  ok("§8 the card goes in: the signer is the org's one admin (her email, her name as she signed), due to choose a password (ORDER-5); the one mail is her signed copy",
    admins.length === 1 && admins[0].email === ORD4_SIGNER && admins[0].name === "Tobiah Quillfeather" && admins[0].role === "admin" && !admins[0].is_super_admin
    && admins[0].first_password_due === true && sent8b.length === 1 && [].concat(sent8b[0].to).join() === ORD4_SIGNER && sent8b[0].subject === `Your signed Steward order, ${send8.body.orderNumber}`,
    { admins, mail: sent8b.map(m => [m.to, m.subject]) });
  ok("§8 nothing is charged before the start day: trialing until noon on it, the $250 setup fee rides the first real invoice, once",
    orgF2.subscription_status === "trialing" && new Date(orgF2.trial_ends_at).getTime() === noonF && ii8.length === 1 && ii8[0].form.get("amount") === "25000"
    && moneyMoves(fromHook8).length === 0, { orgF2, ii: ii8.length });
  const wrongKey = await pub("POST", `/public/order-signin`, { sessionId: csId, key: "x".repeat(32) });
  const pending = await pub("POST", `/public/order-signin`, { sessionId: csId, key: key8 });   // Stripe hasn't said complete yet
  sessions.get(csId).status = "complete";
  await q(`UPDATE users SET mfa_enabled_at=NOW() WHERE id=$1`, [admins[0].id]);
  const twoStep = await pub("POST", `/public/order-signin`, { sessionId: csId, key: key8 });
  await q(`UPDATE users SET mfa_enabled_at=NULL WHERE id=$1`, [admins[0].id]);
  await q(`UPDATE orgs SET require_admin_mfa=true WHERE id=$1`, [link8.org_id]);   // FIX-172: an organization that requires two-factor gets it here too
  const ruled = await pub("POST", `/public/order-signin`, { sessionId: csId, key: key8 });
  await q(`UPDATE orgs SET require_admin_mfa=false WHERE id=$1`, [link8.org_id]);
  const traded = await pub("POST", `/public/order-signin`, { sessionId: csId, key: key8 });
  const twice = await pub("POST", `/public/order-signin`, { sessionId: csId, key: key8 });
  const me = traded.body.token ? await api("GET", `/billing/status`, traded.body.token) : { status: 0 };
  ok("§8 the key trades once for a session in her org, and she lands on setup: a wrong key 410s, Stripe's open session waits, two-step is refused, so is an organization that requires it, a second use 410s",
    wrongKey.status === 410 && pending.status === 202 && twoStep.status === 410 && ruled.status === 410 && !ruled.body.token && traded.status === 200 && traded.body.user && traded.body.user.email === ORD4_SIGNER
    && traded.body.org && traded.body.org.id === orgF && Number(traded.body.org.onboarding_complete) === 0 && me.status === 200 && twice.status === 410,
    { wrong: wrongKey.status, pending: pending.status, twoStep: twoStep.status, ruled: ruled.status, traded: traded.status, me: me.status, twice: twice.status });
  // An expired key: no session, but "Set your password" to the signer, and to nobody else.
  sessions.get(csId).metadata.signinKeyAt = "1";   // made at the epoch: long past its 24 hours, whatever the clock says
  await q(`UPDATE start_links SET signin_used_at=NULL WHERE id=$1`, [send8.body.id]);
  const stale8 = await pub("POST", `/public/order-signin`, { sessionId: csId, key: key8 });
  const mail8c = sink.captured.length;
  const emailMe = await pub("POST", `/public/order-signin/email`, { sessionId: csId, key: key8 });
  const sent8 = sink.captured.slice(mail8c);
  const emailWrong = await pub("POST", `/public/order-signin/email`, { sessionId: csId, key: "y".repeat(32) });
  ok("§8 an expired key signs nobody in, and \"Set your password\" goes to the signer only, because she signed",
    stale8.status === 410 && emailMe.status === 200 && emailMe.body.sent === true && sent8.length === 1 && [].concat(sent8[0].to).join() === ORD4_SIGNER
    && /Set your Steward password/.test(sent8[0].subject) && emailWrong.status === 410 && sink.captured.length === mail8c + 1, { stale: stale8.status, email: emailMe.body, sent: sent8.map(m => [m.to, m.subject]) });

  // ── §9 · PAYCHECK-1: A MAILED CHECK IS A NORMAL WAY TO PAY ──────────────
  // HOW IT GOES RED: on main the order lists no way to pay but a card, its emails and receipts carry no check line,
  // a signer can't sign without the card box, Stripe's invoices have no footer, and the board says "chase the card".
  // The planted defect (a template with its own copy of the address) goes red on the first check below.
  const L = PAY.CHECK_LINE, ADDRESS = L.split("Steward Software LLC, ")[1].replace(/\.$/, "");
  const copies = execFileSync("git", ["grep", "--untracked", "-l", "-F", ADDRESS.split(",")[0], "--", "server", "routes", "shared", "client/src", "scripts", "middleware", "server.js", "db.js"], { cwd: require("path").join(__dirname, ".."), encoding: "utf8" }).trim().split("\n");
  ok("§9 PAYCHECK-1: Steward's address is in one file, shared/legalEntity.js; the check line (shared/billing/payByCheck.js) and every surface read it from there", copies.join() === "shared/legalEntity.js", copies);
  ok("§9 the order email lists card, bank account and the check line", /Card<\/li><li>Bank account<\/li><li>/.test(sent6[0].html) && sent6[0].html.includes(L));
  ok("§9 the signed copy carries the check line too", copies5[0].html.includes(L));
  ok("§9 every Stripe customer Steward makes carries the line as its invoice footer (Stripe's email, page and PDF)",
    seen.filter(r => r.method === "POST" && r.url === "/v1/customers").length > 0 && seen.filter(r => r.method === "POST" && r.url === "/v1/customers").every(r => r.form.get("invoice_settings[footer]") === L));
  await mkOrg(ORG_G, "Gumtree Literacy");
  const madeG = await api("POST", `/admin/orgs/${ORG_G}/start-links`, sup, { order: { ...ORDER_A, signerName: "Wilhelmina Quarry", signerEmail: "wq@gumtree-literacy.example", note: "" } });
  const tokG = tokenOf(madeG.body.url), pageG = await pub("GET", `/public/start/${tokG}`);
  const ways = (pageG.body.order || {}).ways || [];
  ok("§9 the order page offers card, bank account and the check line, together", ways.map(w => w.key).join() === "card,bank,check" && ways[2].label === L
    && /check/.test(pageG.body.order.snapshot.boxes.check) && /charges no card/.test(pageG.body.order.snapshot.boxes.check), ways);
  const SIGN_G = { phone: "(859) 555-0142", name: "Wilhelmina Quarry", title: "Executive Director", payBy: "check", sha256: pageG.body.order.sha256 };
  const noCheckBox = await pub("POST", `/public/start/${tokG}/sign`, { ...SIGN_G, boxes: ALL });
  ok("§9 paying by check, the third box is the check one (the card box doesn't sign it)", noCheckBox.status === 400 && (noCheckBox.body.missing || []).join() === "check", noCheckBox.body);
  const from9 = seen.length, mail9 = sink.captured.length;
  const signG = await pub("POST", `/public/start/${tokG}/sign`, { ...SIGN_G, boxes: { agreement: true, renewal: true, check: true } });
  const asked9 = seen.slice(from9).filter(r => r.method === "POST");
  const subReq = asked9.find(r => r.url === "/v1/subscriptions");
  const [lG] = await q(`SELECT status, pay_by, first_charge_at FROM start_links WHERE id=$1`, [madeG.body.id]);
  const [oG] = await q(`SELECT subscription_status, paper_done_at, billing_card_saved_at, stripe_subscription_id FROM orgs WHERE id=$1`, [ORG_G]);
  ok("§9 she signs paying by check with no card: no Checkout, one subscription Stripe invoices (30 days to pay) from the first charge date, and the order is done",
    signG.status === 200 && signG.body.completed === true && !signG.body.checkoutUrl && /Paying by check/.test(signG.body.confirmation)
    && !asked9.some(r => r.url === "/v1/checkout/sessions") && asked9.filter(r => r.url === "/v1/subscriptions").length === 1
    && subReq.form.get("collection_method") === "send_invoice" && subReq.form.get("days_until_due") === "30"
    && Number(subReq.form.get("trial_end")) === Math.floor(new Date(lG.first_charge_at).getTime() / 1000) && moneyMoves(from9).length === 0
    && lG.status === "completed" && lG.pay_by === "check" && oG.subscription_status === "trialing" && !!oG.paper_done_at && !oG.billing_card_saved_at && /^sub_check_/.test(oG.stripe_subscription_id || ""),
    { body: signG.body, lG, oG, asked: asked9.map(r => r.url) });
  ok("§9 her existing Stripe customer gets the line as its invoice footer", asked9.some(r => r.url === `/v1/customers/cus_${ORG_G}` && r.form.get("invoice_settings[footer]") === L));
  const copyG = sink.captured.slice(mail9).filter(m => String(m.subject || "").endsWith(madeG.body.orderNumber));
  ok("§9 her signed copy goes now, saying she pays by check, with the line", copyG.length === 1 && copyG[0].html.includes("Paying by check") && copyG[0].html.includes(L), copyG.map(m => m.subject));
  const pw = sink.captured.slice(mail9).filter(m => m.subject === "Set your Steward password");
  const [admG] = await q(`SELECT email, role FROM users WHERE org_id=$1`, [ORG_G]);
  ok("§9 she is the org's first admin, and with no Checkout key to land her signed in, her own address gets \"Set your Steward password\" (the sign answer holds no link)",
    admG && admG.role === "admin" && pw.length === 1 && [].concat(pw[0].to).join() === "wq@gumtree-literacy.example" && !/reset-password/.test(JSON.stringify(signG.body)), { admG, pw: pw.map(m => m.to) });
  const boardRow = ((await api("GET", `/ops/onboarding`, sup)).body.rows || []).find(r => r.orgId === ORG_G);
  const chargeRow = ((await api("GET", `/admin/next-charges`, sup)).body.rows || []).find(r => r.orgId === ORG_G);
  const linksG = (await api("GET", `/admin/orgs/${ORG_G}/start-links`, sup)).body.links || [];
  ok("§9 the onboarding board shows \"Paying by check\" and chases no card; Next charges and the order list say the same",
    boardRow && boardRow.gates && boardRow.gates.paper.met && boardRow.gates.paper.card === "Paying by check" && !/chase the card/.test(boardRow.next || "")
    && chargeRow && chargeRow.payBy === "check" && linksG[0] && linksG[0].pay_by === "check", { board: boardRow && { paper: boardRow.gates && boardRow.gates.paper, next: boardRow.next }, chargeRow });
  // The customer this brief is about: she reached the card page, then asked to mail a check.
  await mkOrg(ORG_H, "Hawthorn Food Pantry");
  const madeH = await api("POST", `/admin/orgs/${ORG_H}/start-links`, sup, { order: { ...ORDER_A, signerName: "Ignatius Fenwright", signerEmail: "if@hawthorn-pantry.example", note: "" } });
  const tokH = tokenOf(madeH.body.url), pageH = await pub("GET", `/public/start/${tokH}`);
  const cardH = await pub("POST", `/public/start/${tokH}/sign`, { phone: "(859) 555-0142", name: "Ignatius Fenwright", title: "Director", boxes: ALL, sha256: pageH.body.order.sha256 });
  const from9b = seen.length;
  const switched = await pub("POST", `/public/start/${tokH}/sign`, { payBy: "check" });
  const asked9b = seen.slice(from9b).filter(r => r.method === "POST").map(r => r.url);
  ok("§9 a signer who reached the card page picks a check instead: her open Checkout is closed and one invoiced subscription made",
    cardH.status === 200 && !!cardH.body.checkoutUrl && switched.status === 200 && switched.body.completed === true && asked9b.some(u => /\/expire$/.test(u)) && asked9b.filter(u => u === "/v1/subscriptions").length === 1
    && (await q(`SELECT pay_by FROM start_links WHERE org_id=$1 AND status='completed'`, [ORG_H]))[0].pay_by === "check", { status: switched.status, body: switched.body, asked9b });

  mock.close(); sink.srv.close();
  await closeDb();
  summary();
})().catch(async e => { console.error(e); try { await closeDb(); } catch (_) { /* closing */ } process.exit(1); });
