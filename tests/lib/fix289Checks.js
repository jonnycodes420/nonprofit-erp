// tests/lib/fix289Checks.js · FIX-289, part 1. A "finish your gift" note opens a form that can take the gift, and one
// unfinished gift is one record. Used by parity4-started (payment pages that close) and declined-gift (declined cards).
//
// The gifts are started through the real door (POST /donate) against a stand-in Stripe that keeps what it was handed, so
// every message fired back carries exactly the marks the form put on the payment page.
"use strict";
const http = require("http");
const Stripe = require("stripe");
const { ok, q, api, BASE, STRIPE_MOCK_PORT } = require("../helpers");
const { testNow } = require("../clock");

const SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
const signer = new Stripe("sk_test_dummy");
const wait = (ms = 300) => new Promise(r => setTimeout(r, ms));
const nowSec = () => Math.floor(testNow() / 1000);

// The stand-in: opens payment pages, and says which page a payment belongs to unless `down` is set.
function standIn(tag) {
  const pages = {}, st = { pages, down: false, n: 0 };
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      let b = ""; req.on("data", c => b += c); req.on("end", () => {
        res.setHeader("Content-Type", "application/json");
        const u = new URL(req.url, "http://x"), say = o => res.end(JSON.stringify(o));
        if (u.pathname !== "/v1/checkout/sessions") return say({ ok: true });
        if (req.method === "POST") {
          const p = new URLSearchParams(b), id = `cs_${tag}_${++st.n}`, metadata = {};
          for (const [k, v] of p) { const m = k.match(/^metadata\[(.+)\]$/); if (m) metadata[m[1]] = v; }
          pages[id] = { id, object: "checkout.session", mode: p.get("mode"), status: "open", created: nowSec(), amount_total: Number(p.get("line_items[0][price_data][unit_amount]")),
            customer_email: p.get("customer_email"), payment_intent: "pi_" + id, metadata, url: "http://pay.invalid/" + id };
          return say(pages[id]);
        }
        if (st.down) { res.statusCode = 400; return say({ error: { type: "invalid_request_error", message: "no answer" } }); }
        say({ object: "list", data: Object.values(pages).filter(x => x.payment_intent === u.searchParams.get("payment_intent")), has_more: false });
      });
    });
    srv.on("error", () => resolve(null));
    srv.listen(STRIPE_MOCK_PORT, () => { st.close = () => new Promise(r => { srv.closeAllConnections(); srv.close(r); }); resolve(st); });
  });
}

function kit({ org, slug, acct, tok, stripe }) {
  let ev = 0;
  const tell = async (type, object, id = `evt_f289_${slug}_${++ev}`, ago = 0) => {
    const payload = JSON.stringify({ id, object: "event", type, account: acct, created: nowSec() - ago, data: { object } });
    const r = await fetch(BASE + "/stripe/webhook", { method: "POST", body: payload,
      headers: { "Content-Type": "application/json", "stripe-signature": signer.webhooks.generateTestHeaderString({ payload, secret: SECRET }) } });
    await wait();
    return r.status;
  };
  const give = async (email, amount, x = {}) => {
    const r = await fetch(`${BASE}/donate/${slug}`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amount, frequency: "once", firstName: "Wren", lastName: "Alder", email, ...x }) });
    const d = await r.json();
    if (!d.url) throw new Error("the gift could not start: " + JSON.stringify(d));
    return stripe.pages[d.url.split("/").pop()];
  };
  const closes = p => tell("checkout.session.expired", { ...p, status: "expired" });
  const declines = (p, id, ago) => tell("payment_intent.payment_failed", { id: p.payment_intent, object: "payment_intent", amount: p.amount_total, created: p.created, receipt_email: p.customer_email,
    metadata: p.mode === "payment" ? p.metadata : {}, last_payment_error: { code: "card_declined", decline_code: "generic_decline", message: "Your card was declined." } }, id, ago);
  // `by`: "paid", or "unpaid" for a payment by bank, which completes the page and can be refused days later.
  const pays = (p, email = p.customer_email, by = "paid") => {
    Object.assign(stripe.pages[p.id], { status: "complete", payment_status: by });
    return tell("checkout.session.completed", { ...p, status: "complete", payment_status: by, customer_email: email });
  };
  const rows = email => q("SELECT * FROM gift_starts WHERE org_id=$1 AND LOWER(email)=LOWER($2) ORDER BY started_at, id", [org, email]);
  const draft = async id => (await api("GET", `/gift-starts/${id}/draft`, tok)).body;
  const pathOf = async id => { const l = (await draft(id)).link; return l ? new URL(l).pathname : l; };
  const askOf = async id => { const l = (await draft(id)).link; return l ? new URL(l).search : l; };   // part 2: what the link opens the form at
  const listed = async email => ((await api("GET", "/gift-starts", tok)).body.rows || []).filter(r => r.email === email && r.status === "open");
  const page = (id, x = {}) => q(`INSERT INTO giving_pages (id, org_id, title, slug, status, page_kind) VALUES ($1,$2,$3,$4,$5,$6)`,
    [id, x.org || org, x.title || "Spring page", x.slug || "spring", x.status || "active", x.kind || "give"]);
  const start = (id, email, x = {}) => q(`INSERT INTO gift_starts (id, org_id, giving_page_id, form_name, form_path, amount, frequency, email, started_at, expired_at, created_by, created_by_name)
    VALUES ($1,$2,$3,$4,$5,40,'once',$6,NOW() - INTERVAL '2 days',NOW() - INTERVAL '1 day','system:test','test')`, [id, org, x.page || null, x.name || null, x.path || null, email]);
  return { slug, tell, give, closes, declines, pays, rows, draft, pathOf, askOf, listed, page, start };
}
// A payment page as Stripe describes it when Steward kept no record of its own.
const loosePage = (org, id, email, x = {}) => ({ id, object: "checkout.session", mode: "payment", created: nowSec(), amount_total: 4000, customer_email: email, payment_intent: "pi_" + id,
  metadata: { org_id: org, donor_email: email, donor_name: "Wren Alder", frequency: "once", ...x } });

async function closedPages({ org, slug, acct, tok }) {
  const S = await standIn("p4f289");
  ok("§9 the stand-in Stripe is up", !!S, STRIPE_MOCK_PORT);
  if (!S) return;
  const K = kit({ org, slug, acct, tok, stripe: S }), at = n => `${n}@f289.test`, own = `/give/${slug}`;
  await K.page("gp_f289");

  // The link of a record Steward wrote from Stripe's message.
  await K.closes(loosePage(org, "cs_f289_page", at("page"), { giving_page_id: "gp_f289" }));
  await K.closes(loosePage(org, "cs_f289_own", at("own")));
  const [a] = await K.rows(at("page")), [b] = await K.rows(at("own"));
  ok("§9 a payment page that closed with no record of its own: the note links to its giving page", !!a && await K.pathOf(a.id) === `${own}/spring`, a && await K.draft(a.id));
  ok("§9 ...and with no page, to the organization's own form, never the bare site", !!b && await K.pathOf(b.id) === own, b && await K.draft(b.id));
  const [la] = await K.listed(at("page"));
  ok("§9 the list says which page it was", !!la && la.form === "Spring page", la);
  await K.start("gs_f289_old", at("old"), { page: "gp_f289" });
  const [lo] = await K.listed(at("old"));
  ok("§9 a record from before this says it too, and links there", !!lo && lo.form === "Spring page" && await K.pathOf("gs_f289_old") === `${own}/spring`, lo);

  // Two tries sent from one open page.
  const tab = { startToken: "tok_f289_one", givingPageId: "gp_f289" };
  const p1 = await K.give(at("two"), 40, tab), p2 = await K.give(at("two"), 75, tab);
  await K.closes(p1);
  let two = await K.rows(at("two"));
  ok("§9 the first of two payment pages closes: still one record, and it isn't \"page closed\" while the newer one is open", two.length === 1 && !two[0].expired_at && (await K.listed(at("two"))).length === 0, two);
  await K.closes(p2);
  two = await K.listed(at("two"));
  ok("§9 both closed: one gift on the list, at the amount she came back to ($75)", two.length === 1 && two[0].amount === 75 && two[0].expired, two);
  const p3 = await K.give(at("two"), 60, tab);
  two = await K.rows(at("two"));
  ok("§9 she tries again from that page: it is open again, not \"page closed\"", two.length === 1 && !two[0].expired_at && two[0].checkout_session_id === p3.id, two);
  // A page opened before this shipped carries no mark: the old way stays.
  await K.closes({ ...p1, id: "cs_f289_before", metadata: { ...p1.metadata, gift_start_id: undefined } });
  ok("§9 a payment page opened before this shipped is still written down when it closes", (await K.rows(at("two"))).length === 2);

  await picksInLink({ org, K, at });

  // The page changes after the start.
  const s4 = await K.give(at("moved"), 40, { startToken: "tok_f289_moved", givingPageId: "gp_f289" });
  await K.closes(s4);
  const [mv] = await K.rows(at("moved"));
  await q("UPDATE giving_pages SET slug='spring-2' WHERE id='gp_f289'");
  ok("§9 the page's web address changed: the note links to the new one", await K.pathOf(mv.id) === `${own}/spring-2`, await K.pathOf(mv.id));
  await q("INSERT INTO peer_fundraisers (id, org_id, giving_page_id, name, email, slug, status) VALUES ('pf_f289',$1,'gp_f289','Ola Finch','ola@f289.test','ola','active')", [org]);
  await K.start("gs_f289_friend", at("friend"), { page: "gp_f289", path: `${own}/spring/ola` });
  await K.closes(loosePage(org, "cs_f289_friend", at("friend2"), { giving_page_id: "gp_f289", peer_fundraiser_id: "pf_f289" }));
  const [f2] = await K.rows(at("friend2"));
  ok("§9 started on a friend's page: the friend's page, at the campaign's new address", await K.pathOf("gs_f289_friend") === `${own}/spring-2/ola` && !!f2 && await K.pathOf(f2.id) === `${own}/spring-2/ola`,
    [await K.pathOf("gs_f289_friend"), f2 && await K.pathOf(f2.id)]);
  await q("UPDATE peer_fundraisers SET status='archived' WHERE id='pf_f289'");
  ok("§9 the friend's page was taken down: the campaign's page", await K.pathOf("gs_f289_friend") === `${own}/spring-2`);
  const shut = [];
  for (const st of ["archived", "draft"]) { await q("UPDATE giving_pages SET status=$1 WHERE id='gp_f289'", [st]); shut.push(await K.pathOf(mv.id), await K.pathOf("gs_f289_friend")); }
  ok("§9 the page was archived, or put back to draft: the organization's own form", shut.every(p => p === own), shut);
  await q("UPDATE giving_pages SET status='active' WHERE id='gp_f289'");
  await K.page("gp_f289_vol", { slug: "helpers", kind: "volunteer" });
  await q("INSERT INTO orgs (id, name, org_slug) VALUES ('org_f289_other','Other Org','f289-other') ON CONFLICT DO NOTHING");
  await K.page("gp_f289_other", { org: "org_f289_other", slug: "theirs" });
  await K.start("gs_f289_vol", at("vol"), { page: "gp_f289_vol", path: `${own}/helpers` });
  await K.start("gs_f289_other", at("other"), { page: "gp_f289_other", path: "/give/f289-other/theirs" });
  ok("§9 a volunteer page, or another organization's page, is never linked", await K.pathOf("gs_f289_vol") === own && await K.pathOf("gs_f289_other") === own, [await K.pathOf("gs_f289_vol"), await K.pathOf("gs_f289_other")]);

  // An event's page.
  await q("INSERT INTO events (id, org_id, name, event_type, date, status, public_slug) VALUES ('ev_f289',$1,'Pond Supper','gala','2099-05-01','planning','f289-supper')", [org]);
  await K.closes(loosePage(org, "cs_f289_event", at("event"), { event_gift_id: "ev_f289" }));
  await K.start("gs_f289_event", at("event2"), { name: "Event page", path: "/e/f289-supper" });
  const [e1] = await K.rows(at("event"));
  const v = [e1 && await K.pathOf(e1.id), await K.pathOf("gs_f289_event")];
  ok("§9 started from an event: the organization's own form (an event's page has no gift form), and the list says which event", v.every(p => p === own) && (await K.listed(at("event")))[0].form === "Pond Supper" && e1.form_path === "/e/f289-supper", v);

  // One note a form.
  await K.start("gs_f289_n1", at("noted")); await K.start("gs_f289_n2", at("noted"), { path: own });
  await q("INSERT INTO donors (id, org_id, name, email, created_by, created_by_name) VALUES ('d_f289_n',$1,'Nora Quill',$2,'system:test','test')", [org, at("noted")]);
  const no = [];
  for (const [sent, other] of [["gs_f289_n1", "gs_f289_n2"], ["gs_f289_n2", "gs_f289_n1"]]) {
    await q("UPDATE gift_starts SET note_sent_at = CASE WHEN id=$1 THEN NOW() END WHERE id IN ($1,$2)", [sent, other]);
    await q("DELETE FROM tasks WHERE donor_id='d_f289_n'");
    await api("POST", "/gift-starts/sweep", tok, {});
    const said = await K.draft(other), send = await api("POST", `/gift-starts/${other}/send`, tok, { subject: "x", body: "y" });
    no.push([/one at most/.test(said.refused || ""), send.status, (await K.listed(at("noted"))).every(r => r.noted), (await q("SELECT 1 FROM tasks WHERE donor_id='d_f289_n'")).length]);
  }
  ok("§9 a record with no address and one with the organization's own form are the same form: one note, no second step", no.every(r => r[0] && r[1] === 409 && r[2] && r[3] === 0), no);

  // Erased while the payment page was open.
  const s5 = await K.give(at("gone"), 40, { startToken: "tok_f289_gone", givingPageId: "gp_f289" });
  await q("INSERT INTO donors (id, org_id, name, email, created_by, created_by_name) VALUES ('d_f289_gone',$1,'Tam Birch',$2,'system:test','test')", [org, at("gone")]);
  const er = await api("POST", "/donors/d_f289_gone/erase", tok, { confirm: "ERASE" });
  await K.closes(s5);
  ok("§9 somebody erased while their payment page was open: when it closes, nothing about them is written", er.status === 200 && (await K.rows(at("gone"))).length === 0, [er.status, await K.rows(at("gone"))]);

  // A monthly gift staff proposed.
  await q("INSERT INTO donors (id, org_id, name, email, created_by, created_by_name) VALUES ('d_f289_p',$1,'Ivo Reed',$2,'system:test','test')", [org, at("prop")]);
  const propose = id => q("INSERT INTO recurring_proposals (id, org_id, donor_id, kind, proposed_amount, proposed_interval, token_hash, status, expires_at) VALUES ($1,$2,'d_f289_p','create',25,'month',$1,'pending',NOW() + INTERVAL '5 days')", [id, org]);
  await propose("rp_f289");
  const asked = (id, p = "rp_f289") => ({ ...loosePage(org, id, at("prop"), { proposal_id: p, frequency: "monthly", donor_name: undefined }), mode: "subscription", amount_total: 2500 });
  await K.closes(asked("cs_f289_p1")); await K.closes(asked("cs_f289_p2")); await K.closes(asked("cs_f289_p1"));
  const pr = await K.rows(at("prop"));
  ok("§9 a proposed monthly gift left at Stripe, opened twice: one record, linked to the organization's own form", pr.length === 1 && await K.pathOf(pr[0].id) === own, pr);
  await propose("rp_f289_done"); await q("UPDATE recurring_proposals SET status='completed' WHERE id='rp_f289_done'");
  await K.closes(asked("cs_f289_p3", "rp_f289_done"));
  ok("§9 ...and one they finished on another payment page isn't written as unfinished", (await K.rows(at("prop"))).length === 1);
  await propose("rp_f289_2");
  await api("POST", "/donors/d_f289_p/erase", tok, { confirm: "ERASE" });
  await K.closes(asked("cs_f289_p4", "rp_f289_2"));
  ok("§9 ...and somebody erased since isn't written back", (await K.rows(at("prop"))).length === 0, await K.rows(at("prop")));

  // Stripe takes 50 marks on a payment. The longest form there is.
  const Q = [1, 2, 3, 4, 5].map(i => ({ key: "k" + i, label: "Question " + i, type: "text" }));
  await q("UPDATE giving_pages SET form_config=$1 WHERE id='gp_f289'", [JSON.stringify({ showTribute: true, showEmployerMatch: true, questions: Q })]);
  const long = await K.give(at("long"), 40, { startToken: "tok_f289_long", givingPageId: "gp_f289", coverFees: true, showNamePublicly: true, variant: "a", tributeType: "honor", tributeName: "Mae", notifyName: "Jo", notifyEmail: "jo@f289.test",
    employer: "Finch Co", answers: Object.fromEntries(Q.map(x => [x.key, "yes"])), utm: { utm_source: "a", utm_medium: "b", utm_campaign: "c", utm_term: "d", utm_content: "e" } });
  const keys = Object.keys(long.metadata);
  ok("§9 the longest form still fits Stripe's 50 marks, the record's own among them", keys.length <= 50 && keys.includes("gift_start_id") && keys.includes("q_k5") && keys.includes("tribute_name") && keys.includes("employer") && keys.includes("utm_campaign"), [keys.length, keys.slice(-16)]);

  // An organization with no address: no link, and no sentence about one.
  await q("UPDATE orgs SET org_slug=NULL WHERE id=$1", [org]);
  const none = await K.draft("gs_f289_vol");
  await q("UPDATE orgs SET org_slug=$2 WHERE id=$1", [org, slug]);
  ok("§9 an organization with no address: the draft leaves the link and its sentence out", none.link === null && !/http|Here's the link/.test(none.body) && /didn't go through\.\n\nIf you meant/.test(none.body), none);

  await S.close();
  await q("DELETE FROM giving_pages WHERE org_id='org_f289_other'"); await q("DELETE FROM orgs WHERE id='org_f289_other'");
}

// Part 2: the link carries the gift they were making: the amount before the card fee, how often, and the fund. Nothing else.
async function picksInLink({ org, K, at }) {
  await q("INSERT INTO fin_funds (id, org_id, name, public_name) VALUES ('ff_f289',$1,'Pond','Pond'),('ff_f289_b',$1,'Reeds','Reeds') ON CONFLICT DO NOTHING", [org]);
  const last = async email => (await K.rows(email)).pop();
  const p = await K.give(at("pick"), 40, { startToken: "tok_f289_pick", coverFees: true, fundId: "ff_f289" });
  let r = await last(at("pick"));
  const l = await K.askOf(r.id);
  ok("§9b $40 once to a fund, with the card fee added: the link says $40, once and the fund, though Stripe was asked for more", p.amount_total > 4000 && Number(r.amount) === p.amount_total / 100 && l === "?amount=40&frequency=once&fund=ff_f289", [p.amount_total, l]);
  const d = await K.draft(r.id);
  ok("§9b ...and no name, email or record's number is in it, and the note holds it whole", !!d.link && ![at("pick"), "pick", "Wren", "Alder", r.id].some(x => d.link.includes(x)) && d.body.includes(d.link + "\n"), d);
  await K.give(at("pick"), 75.5, { startToken: "tok_f289_pick", frequency: "monthly" });
  r = await last(at("pick"));
  ok("§9b they change their mind on the same open page: $75.50 a month and no fund, never half of each try", await K.askOf(r.id) === "?amount=75.50&frequency=monthly", await K.askOf(r.id));
  await K.give(at("pick2"), 40, { startToken: "tok_f289_pick2", fundId: "ff_f289_b" });
  r = await last(at("pick2"));
  await q("UPDATE fin_funds SET retired_at=NOW() WHERE id='ff_f289_b'");
  ok("§9b a fund that was closed since is left out", await K.askOf(r.id) === "?amount=40&frequency=once", await K.askOf(r.id));
  await K.start("gs_f289_before", at("before"));
  ok("§9b a record from before this may hold the fee in its amount: how often only", await K.askOf("gs_f289_before") === "?frequency=once", await K.askOf("gs_f289_before"));
  await K.closes({ ...loosePage(org, "cs_f289_fee", at("fee"), { cover_fees: "true", base_amount_cents: "4000", fund_id: "ff_f289", frequency: "annual" }), amount_total: 4151 });
  await K.closes(loosePage(org, "cs_f289_nofee", at("nofee")));
  const w = [await K.askOf((await last(at("fee"))).id), await K.askOf((await last(at("nofee"))).id)];
  ok("§9b a record Steward writes from Stripe's message carries the same, before the fee", w[0] === "?amount=40&frequency=annual&fund=ff_f289" && w[1] === "?amount=40&frequency=once", w);
  const step = await fetch(`${BASE}/give/${K.slug}/started`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ startToken: "tok_f289_step", email: at("step"), firstName: "Wren", lastName: "Alder", amount: 60, frequency: "once", fundId: "ff_f289" }) });
  r = await last(at("step"));
  ok("§9b somebody who stopped at the email step: what they had picked", step.status === 201 && await K.askOf(r.id) === "?amount=60&frequency=once&fund=ff_f289", [step.status, r && await K.askOf(r.id)]);
}

// Part 2, in a browser: each of the three giving forms opens at the gift the note's link carries. `browser`: Playwright's.
async function formsOpenThere({ org, slug, acct, tok, browser, app }) {
  const S = await standIn("p4f289b");
  ok("§10 the stand-in Stripe is up", !!S, STRIPE_MOCK_PORT);
  if (!S) return;
  const K = kit({ org, slug, acct, tok, stripe: S }), at = n => `${n}@f289b.test`, FUND = "ff_f289c";
  await q("INSERT INTO fin_funds (id, org_id, name, public_name) VALUES ('ff_f289c',$1,'Heron','Heron'),('ff_f289d',$1,'Willow','Willow') ON CONFLICT DO NOTHING", [org]);
  const form = x => JSON.stringify({ amountsCents: [2500, 5000, 10000], offerMonthly: true, defaultFrequency: "monthly", designation: { mode: "choice", fundIds: [FUND, "ff_f289d"] }, ...x });
  await K.page("gp_f289b_steps", { slug: "steps" }); await K.page("gp_f289b_look", { slug: "look" });
  const setForm = (id, x) => q("UPDATE giving_pages SET form_config=$1 WHERE id=$2", [form(x), id]);
  await setForm("gp_f289b_steps"); await setForm("gp_f289b_look");
  await q(`UPDATE giving_pages SET design = '{"look":"evening"}' WHERE id='gp_f289b_look'`);

  const pg = await browser.newPage({ serviceWorkers: "block" });
  await pg.route("http://pay.invalid/**", r => r.fulfill({ body: "Stripe" }));
  await pg.route("**/framed-here", r => r.fulfill({ contentType: "text/html", body: framed }));
  // The three-step form is drawn where a page is framed on somebody's own site; every other page wears a look.
  let framed = "", view = pg;   // the form's own window: the page, or the frame
  const openAt = async url => {
    if (/\/steps/.test(url)) {
      framed = `<iframe width=700 height=1600 src="${(app + url).replace(/&/g, "&amp;")}"></iframe>`;
      await pg.goto(app + "/framed-here", { waitUntil: "networkidle" });
      view = await (await pg.locator("iframe").elementHandle()).contentFrame();
    } else { await pg.goto(app + url, { waitUntil: "networkidle", timeout: 45000 }); view = pg; }
    await view.locator("#give-form").first().waitFor({ timeout: 20000 });
  };
  // What the open form has picked.
  const picked = () => view.evaluate(() => {
    const shown = e => e.getClientRects().length > 0, on = [...document.querySelectorAll('button[aria-pressed="true"]')].filter(shown).map(e => e.innerText.trim().split("\n")[0].replace("/mo", ""));
    const box = [...document.querySelectorAll('input[inputmode="decimal"]')].filter(shown).map(e => e.value).find(Boolean) || "";
    const fund = [...document.querySelectorAll("select")].filter(shown).map(e => e.value)[0];
    return { on: on.filter(t => !/^Other/.test(t)), box, fund, typing: /^(INPUT|SELECT)$/.test(document.activeElement.tagName) };
  });
  const says = (p, often, amount, fund) => p.on.includes(often) && !p.on.some(t => t !== often && t !== amount) && (p.on.includes(amount) ? p.box === "" : amount === "$" + p.box) && p.fund === fund && !p.typing;
  const pageOf = async link => { const u = new URL(link); await openAt(u.pathname + u.search); return picked(); };
  const linkFor = async (who, amount, x) => { const s = await K.give(at(who), amount, { startToken: "tok_f289b_" + who, ...x }), [r] = await K.rows(at(who)); return { link: (await K.draft(r.id)).link, first: s }; };

  const FORMS = [
    { name: "the organization's own form", who: "own", x: {}, often: ["One-time", "Monthly"], fee: 'input[type="checkbox"]', give: 'button[type="submit"]' },
    { name: "the three-step form", who: "steps", x: { givingPageId: "gp_f289b_steps" }, often: ["One time", "Monthly"], steps: true },
    { name: "a page in a look", who: "look", x: { givingPageId: "gp_f289b_look" }, often: ["One time", "Monthly"], fee: '[data-testid="look-fee"] input', give: '[data-testid="look-give"]' },
  ];
  for (const f of FORMS) {
    const { link, first } = await linkFor(f.who, 40, { ...f.x, fundId: FUND, coverFees: true });
    const n = S.n, p = await pageOf(link);
    ok(`§10 ${f.name} is the form on screen`, await view.locator(".give-steps").count() === (f.steps ? 1 : 0) && await view.locator('[data-testid="look-form"]').count() === (f.who === "look" ? 1 : 0));
    ok(`§10 ${f.name}: $40 once to a fund, with the fee added, opens at One time, $40 and that fund, and moves nobody's cursor`, says(p, f.often[0], "$40", FUND), [link, p]);
    // The donor finishes it: the fee ticked as before is charged once, on $40.
    if (f.steps) {
      await view.locator(".give-next").click();
      const no = view.locator(".give-upsell-no");
      await view.locator(".give-upsell-no, .give-first").first().waitFor({ timeout: 10000 });
      if (await no.isVisible()) await no.click();
      await view.locator(".give-first").fill("Wren"); await view.locator(".give-last").fill("Alder"); await view.locator(".give-email").fill(at(f.who));
      await view.locator(".give-next").click();
      await view.locator(".give-cover input").check();
    } else {
      await view.locator(f.fee).first().check();
      const by = view.locator("#give-form");
      await by.locator('[autocomplete="given-name"]').fill("Wren"); await by.locator('[autocomplete="family-name"]').fill("Alder"); await by.locator('input[type="email"]').last().fill(at(f.who));
    }
    ok(`§10 ${f.name}: opening the link asked Stripe for nothing`, S.n === n, [n, S.n]);
    await view.locator(f.steps ? ".give-pay" : f.give).last().click();
    await view.waitForURL(/pay\.invalid/, { timeout: 15000 }).catch(() => {});
    const again = Object.values(S.pages).pop();
    ok(`§10 ${f.name}: finished from the link, the total is the first one's, to the cent, to the same fund`, S.n === n + 1 && again.amount_total === first.amount_total && again.mode === "payment" && again.metadata.fund_id === FUND, [first.amount_total, again]);

    const m = await linkFor(f.who + "m", 100, { ...f.x, fundId: "ff_f289d", frequency: "monthly" }), pm = await pageOf(m.link);
    ok(`§10 ${f.name}: $100 a month opens at Monthly, $100`, says(pm, f.often[1], "$100", "ff_f289d"), [m.link, pm]);
  }

  // What a page doesn't offer stays its own choice.
  const bare = async id => { await openAt(`/give/${slug}/${id}`); return picked(); };
  for (const [id, gp] of [["steps", "gp_f289b_steps"], ["look", "gp_f289b_look"]]) {
    const { link } = await linkFor(id + "off", 40, { givingPageId: gp, fundId: FUND, frequency: "monthly" });
    await setForm(gp, { offerMonthly: false, defaultFrequency: "once", designation: { mode: "choice", fundIds: ["ff_f289d"] } });
    let own = await bare(id), now = await pageOf(link);
    ok(`§10 ${id}: monthly and the fund aren't offered any more: the page's own choices, never $40 once`, JSON.stringify(now) === JSON.stringify(own) && !now.on.includes("$40") && now.box === "", [own, now]);
    await setForm(gp, { allowOther: false });
    own = await bare(id); now = await pageOf(link);
    ok(`§10 ${id}: an amount the page doesn't take: its own amount, and still Monthly and the fund`, now.on.includes("Monthly") && now.box === "" && now.fund === FUND && now.on.filter(t => t.startsWith("$")).join() === own.on.filter(t => t.startsWith("$")).join(), [own, now]);
    await setForm(gp);
  }
  // Only a gift: nothing here prices a membership, and a link with no gift in it changes nothing.
  const plain = await (async () => { await openAt(`/give/${slug}`); return picked(); })();
  await openAt(`/give/${slug}?amount=40&utm_source=news`);
  ok("§10 an amount with no \"how often\", and a tagged link, open the form as it always opens", JSON.stringify(await picked()) === JSON.stringify(plain), [plain, await picked()]);
  await pg.close(); await S.close();
}

async function declinedPages({ org, slug, acct, tok }) {
  const S = await standIn("m3f289");
  ok("FIX-289: the stand-in Stripe is up", !!S, STRIPE_MOCK_PORT);
  if (!S) return;
  const K = kit({ org, slug, acct, tok, stripe: S }), at = n => `${n}@f289d.test`;
  await q("UPDATE orgs SET stripe_connected=true WHERE id=$1", [org]);
  const [{ run0 }] = await q("SELECT NOW() AS run0");   // audit rows are append-only: count only this run's
  await K.page("gp_f289d");
  const tab = k => ({ startToken: "tok_f289d_" + k, givingPageId: "gp_f289d" });
  const steps = email => q("SELECT k.* FROM tasks k JOIN donors d ON d.id=k.donor_id WHERE k.org_id=$1 AND LOWER(d.email)=LOWER($2) AND k.title LIKE 'Their card was declined%'", [org, email]);
  const plans = email => q("SELECT r.* FROM recurring_subscriptions r JOIN donors d ON d.id=r.donor_id WHERE r.org_id=$1 AND LOWER(d.email)=LOWER($2) ORDER BY r.stripe_subscription_id", [org, email]);
  const people = email => q("SELECT id FROM donors WHERE org_id=$1 AND LOWER(email)=LOWER($2)", [org, email]);

  // Two tries from one open page, the first one's card declined.
  const a1 = await K.give(at("first"), 40, tab("a")); await K.give(at("first"), 75, tab("a"));
  await K.declines(a1);
  const a = await K.rows(at("first"));
  ok("FIX-289: a decline on the first of two payment pages marks the donor's own record, with one step", a.length === 1 && !!a[0].declined_at && a[0].payment_intent_id === a1.payment_intent && (await steps(at("first"))).length === 1
    && (await K.listed(at("first"))).length === 1, a);
  ok("FIX-289: ...and its note links to the page", await K.pathOf(a[0].id) === `/give/${slug}/spring`);

  // Stripe doesn't say which page it was.
  const b1 = await K.give(at("silent"), 40, tab("b"));
  S.down = true; await K.declines(b1); S.down = false; await K.closes(b1);
  const b = await K.rows(at("silent"));
  ok("FIX-289: declined while Stripe can't say which payment page: the donor's own record, once", b.length === 1 && !!b[0].declined_at && !!b[0].expired_at, b);

  // A one-tap gift: nothing was started on a form.
  await K.tell("payment_intent.payment_failed", { id: "pi_f289d_tap", object: "payment_intent", amount: 5000, created: nowSec(), receipt_email: at("tap"),
    metadata: { donor_email: at("tap"), donor_name: "Ola Finch", fund_id: "", frequency: "once", giving_page_id: "", peer_fundraiser_id: "", org_id: org, utm_medium: "express" }, last_payment_error: { code: "card_declined" } });
  const [t] = await K.rows(at("tap"));
  ok("FIX-289: a one-tap gift declined: the note links to the organization's own form", !!t && await K.pathOf(t.id) === `/give/${slug}`, t && await K.draft(t.id));
  ok("FIX-289: ...at the amount they were giving", !!t && await K.askOf(t.id) === "?amount=50&frequency=once", t && await K.askOf(t.id));

  // Monthly, declined on both pages: one record, one step, one plan that never started.
  const m = { ...tab("m"), frequency: "monthly" }, m1 = await K.give(at("month"), 15, m), m2 = await K.give(at("month"), 20, m);
  await K.declines(m2, "evt_f289d_m2"); await K.declines(m1, "evt_f289d_m1"); await K.declines(m2, "evt_f289d_m2");
  const mr = await K.rows(at("month")), mp = await plans(at("month")), live = mp.filter(p => p.status === "incomplete");
  ok("FIX-289: a monthly gift declined on both payment pages: one record, one step, one plan that never started", mr.length === 1 && (await steps(at("month"))).length === 1 && live.length === 1 && mr[0].declined_plan_id === live[0].id,
    [mr, mp.map(p => [p.id, p.status])]);
  const audits = await q("SELECT id FROM fin_audit_log WHERE org_id=$1 AND action='declined' AND created_at >= $3 AND changes::text LIKE '%' || $2 || '%'", [org, m2.payment_intent, run0]);
  ok("FIX-289: ...and Stripe saying one of them again writes nothing twice", audits.length === 1, audits);
  const both = { ...tab("w"), frequency: "monthly" }, w1 = await K.give(at("both"), 15, both), w2 = await K.give(at("both"), 20, both);
  await Promise.all([K.declines(w1, "evt_f289d_w1"), K.declines(w2, "evt_f289d_w2")]);
  const wp = (await plans(at("both"))).filter(p => p.status === "incomplete"), [w] = await K.rows(at("both"));
  ok("FIX-289: ...and both declines told at the same moment leave one plan that never started", wp.length === 1 && w.declined_plan_id === wp[0].id, wp.map(p => [p.id, p.stripe_subscription_id]));

  // They pay on the first page, from another address, after a second page was opened and declined.
  const c1 = await K.give(at("pays"), 40, tab("c")), c2 = await K.give(at("pays"), 40, tab("c"));
  await K.declines(c2);
  await K.pays(c1, "work@f289d.test");
  const c = await K.rows(at("pays")), cs = await steps(at("pays"));
  ok("FIX-289: paid on the first page after a second was declined: finished, off the list, and the step is done", c.length === 1 && c[0].closed_reason === "gave" && (await K.listed(at("pays"))).length === 0 && cs.length === 1 && cs[0].done === 1 && cs[0].outcome === "gave", [c, cs]);

  // They paid on the second page; Stripe tells us of the first page's decline afterwards.
  const d1 = await K.give(at("late"), 40, tab("d")), d2 = await K.give(at("late"), 40, tab("d"));
  await K.pays(d2, "home@f289d.test"); await K.declines(d1); await K.closes(d1);
  const d = await K.rows(at("late"));
  ok("FIX-289: a gift that came in isn't put back on the list by an older page's decline", d.length === 1 && d[0].closed_reason === "gave" && (await K.listed(at("late"))).length === 0 && (await steps(at("late"))).length === 0, d);

  // Erased while the payment page was open, then the card is declined.
  const g1 = await K.give(at("gone"), 40, tab("g"));
  await q("INSERT INTO donors (id, org_id, name, email, created_by, created_by_name) VALUES ('d_f289d_gone',$1,'Tam Birch',$2,'system:test','test')", [org, at("gone")]);
  const er = await api("POST", "/donors/d_f289d_gone/erase", tok, { confirm: "ERASE" });
  await K.declines(g1);
  ok("FIX-289: somebody erased while their payment page was open isn't written back by a decline", er.status === 200 && (await K.rows(at("gone"))).length === 0 && (await people(at("gone"))).length === 0, [er.status, await people(at("gone"))]);

  // A payment by bank on the first page completes, and is refused days later.
  const h1 = await K.give(at("bank"), 40, tab("h")), h2 = await K.give(at("bank"), 75, tab("h"));
  await K.declines(h2); await K.pays(h1, undefined, "unpaid"); await K.declines(h1);
  const hs = await steps(at("bank"));
  ok("FIX-289: a bank payment refused after its page completed is unfinished again, with an open step", (await K.listed(at("bank"))).length === 1 && hs.length === 1 && hs[0].done === 0 && hs[0].outcome === null && hs[0].completed_at === null, hs);
  await K.pays(h2);
  ok("FIX-289: ...and paying after that finishes it", (await K.listed(at("bank"))).length === 0 && (await steps(at("bank")))[0].done === 1);
  // The same page: the card is declined, then they pay by bank, then the bank refuses.
  const h3 = await K.give(at("bank2"), 40, { ...tab("h3"), frequency: "monthly" });
  await K.declines(h3); await K.pays(h3, undefined, "unpaid"); await K.declines(h3);
  const [hr] = await K.rows(at("bank2")), hl = (await plans(at("bank2"))).filter(p => p.status === "incomplete");
  ok("FIX-289: declined, paid by bank and refused, all on one payment page: unfinished, with an open step and one plan that never started", (await K.listed(at("bank2"))).length === 1 && (await steps(at("bank2"))).filter(k => k.done === 0).length === 1 && hl.length === 1 && hr.declined_plan_id === hl[0].id, [hr, hl]);

  // One open page, two people: he starts $40, she types her own address and starts $75.
  const i1 = await K.give(at("him"), 40, tab("i")), i2 = await K.give(at("her"), 75, tab("i"));
  await K.declines(i1);
  let him = await K.rows(at("him")), her = await K.rows(at("her"));
  ok("FIX-289: two people on one open page: his declined card is his own record, and hers isn't touched", him.length === 1 && Number(him[0].amount) === 40 && !!him[0].declined_at && her.length === 1 && !her[0].declined_at, [him, her]);
  ok("FIX-289: ...the note in his step is to him, about $40", him.length === 1 && (await K.draft(him[0].id)).to === at("him") && /\$40 /.test((await K.draft(him[0].id)).body) && (await steps(at("him")))[0].gift_start_id === him[0].id);
  await K.pays(i2);
  ok("FIX-289: ...and when she pays, his is still unfinished", (await K.listed(at("him"))).length === 1 && (await steps(at("him")))[0].done === 0);
  const j1 = await K.give(at("him2"), 40, tab("j")), j2 = await K.give(at("her2"), 75, tab("j"));
  await K.pays(j1); await K.closes(j2);
  ok("FIX-289: ...and when he pays, hers is still unfinished", (await K.listed(at("her2"))).length === 1, await K.rows(at("her2")));

  // Paid on the first page; the second page's earlier decline is told late.
  const k1 = await K.give(at("told"), 40, { ...tab("k"), frequency: "monthly" }), k2 = await K.give(at("told"), 75, { ...tab("k"), frequency: "monthly" });
  await K.pays(k1); await K.declines(k2, undefined, 60);
  ok("FIX-289: a decline from before they paid, told afterwards, puts nothing back", (await K.listed(at("told"))).length === 0 && (await steps(at("told"))).length === 0 && (await plans(at("told"))).every(p => p.status !== "incomplete"), await K.rows(at("told")));
  // The same card declined and then paid on one page, the decline told last.
  const l1 = await K.give(at("told2"), 40, tab("l"));
  await K.pays(l1, "elsewhere@f289d.test"); await K.declines(l1, undefined, 60);
  ok("FIX-289: ...on one payment page too", (await K.listed(at("told2"))).length === 0 && (await steps(at("told2"))).length === 0, await K.rows(at("told2")));

  // At one moment. A trigger holds one save open, so each pair meets every time.
  const hold = async (table, when) => { await q(`CREATE OR REPLACE FUNCTION f289_hold() RETURNS trigger AS $$ BEGIN IF NEW.org_id = '${org}' AND ${when} THEN PERFORM pg_sleep(1.2); END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
    await q(`CREATE TRIGGER f289_hold BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION f289_hold()`); };
  const free = async table => { await q(`DROP TRIGGER IF EXISTS f289_hold ON ${table}`); await q("DROP FUNCTION IF EXISTS f289_hold()"); };
  try {
    const n1 = await K.give(at("race"), 40, { ...tab("n"), frequency: "monthly" }), n2 = await K.give(at("race"), 75, { ...tab("n"), frequency: "monthly" });
    await hold("recurring_subscriptions", "NEW.status = 'incomplete'");
    const no = K.declines(n2); await wait(400); await Promise.all([no, K.pays(n1)]);
    await free("recurring_subscriptions");
    ok("FIX-289: paid on one page while the other's decline is being saved: finished, no open step, no plan that never started", (await K.listed(at("race"))).length === 0 && (await steps(at("race"))).every(k => k.done === 1) && (await plans(at("race"))).every(p => p.status !== "incomplete"),
      [await K.rows(at("race")), await plans(at("race"))]);

    await q("INSERT INTO donors (id, org_id, name, email, created_by, created_by_name) VALUES ('d_f289d_prop',$1,'Ivo Reed',$2,'system:test','test')", [org, at("prop")]);
    await q("DELETE FROM recurring_proposals WHERE id='rp_f289d'");
    await q("INSERT INTO recurring_proposals (id,org_id,donor_id,kind,proposed_amount,proposed_interval,token_hash,status,expires_at) VALUES ('rp_f289d',$1,'d_f289d_prop','create',25,'month','rp_f289d','pending',NOW()+INTERVAL '5 days')", [org]);
    const prop = id => S.pages[id] = { ...loosePage(org, id, at("prop"), { proposal_id: "rp_f289d", frequency: "monthly" }), mode: "subscription", amount_total: 2500, payment_intent: "pi_" + id };
    const o1 = prop("cs_f289d_p1"), o2 = prop("cs_f289d_p2");
    await hold("gift_starts", "NEW.declined_at IS NULL AND NEW.expired_at IS NULL");
    const po = K.declines(o2); await wait(400); await Promise.all([po, K.closes(o1)]);
    await free("gift_starts");
    const pr = await K.rows(at("prop"));
    ok("FIX-289: a proposed gift's card declined as its other page closes: one record, declined, with its step", pr.length === 1 && !!pr[0].declined_at && (await steps(at("prop"))).length === 1, pr);
  } finally { await free("recurring_subscriptions"); await q("DROP TRIGGER IF EXISTS f289_hold ON gift_starts"); }
  await S.close();
}
module.exports = { formsOpenThere, closedPages, declinedPages };
