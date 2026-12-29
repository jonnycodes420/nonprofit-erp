// tests/agree1-contract.test.js · AGREE-1. WHAT A CUSTOMER SIGNS SAYS WHAT STEWARD CHARGES.
//
// The invariant: the Customer Agreement, the order she signs, Billing and Stripe name the same
// price, the same record count and the same first-charge date, and CI fails the moment they don't.
// The fleet, night of 2 to 3 Dec 2026: Billing embedded the Agreement (version 2026-10-21) with
// $199 / $299 / $449 / $649 rows, while Billing's own next-band sentence said $399 and $529
// (shared/pricing.js, PRICING-2). Made-up orgs and people only.
//
//   §1 item 2: the Agreement's §2 table, read back row by row, is shared/pricing.js (every band's
//      monthly, yearly and setup figure, the quote row above the top band, ten months for twelve)
//      and its record rule names records.js's 24-month window. Proven able to fail: the old $299
//      row, planted into the text, is found.
//   §2 item 2: the same table through the surfaces: GET /public/agreement, Billing (band price and
//      next band) and /ops → Pricing, by assertSurfacesAgree's "agreement" check.
//   §3 item 3: an order opened before the version bump (a yearly order at a custom price whose
//      first charge is a start day, the shape of SW-2026-0004) shows the new text on its next load;
//      the old page's signature is refused once with the reloaded page; that page signs; and the
//      signature records the new version and its sha256.
//
// HOW IT GOES RED
//   on main                       §1 (the 2026-10-21 table and record rule), §3 (the snapshot
//                                 carries no sha256, so the signature can't name it)
//   ORDER1_PLANT=agreepinned      §3: the order keeps the version it was made with
//   ORDER1_PLANT=agreestuck       §3: the reloaded page never signs
//   ORDER5_PLANT=pasted           §3: the order page carries the Agreement's body again (ORDER-5 item 3)
"use strict";
const fs = require("fs");
const path = require("path");
const { ok, summary, login, api, q, closeDb } = require("./helpers");
const { testNow } = require("./clock");
const F = require("./lib/order3Fixture");
const T = require("./lib/agreementTable");
const O = require("../server/onboard/order");
const CA = require("../server/billing/customerAgreement");
const P = require("../shared/pricing.js");
const R = require("../shared/numbers/records");

const ORG = "org_agree1_quince", SUPER = "agree1-super@example.org", ADMIN = "agree1-admin@example.org";
const DAY = 86400000;
const OLD_VERSION = "2026-10-21";

(async () => {
  console.log("AGREE-1: what a customer signs says what Steward charges\n");

  // ── §1 · THE AGREEMENT'S TABLE IS PRICING.JS ───────────────────────────
  const md = fs.readFileSync(path.join(__dirname, "..", "legal", "customer-agreement.md"), "utf8");
  const diffs = T.differences(md, P, R);
  ok("§1 the Agreement's table and record rule say what pricing.js and records.js say", diffs.length === 0, diffs);
  ok("§1 the document names the version customerAgreement.js stores (bumped together)", CA.verifyVersion() && CA.VERSION !== OLD_VERSION, CA.VERSION);
  const planted = md.replace(/\| Up to 2,500 \| \$\d[\d,]* \| \$[\d,]+ \|/, "| Up to 2,500 | $299 | $2,990 |");
  const caught = T.differences(planted, P, R);
  ok("§1 proven able to fail: the old $299 row, planted, is found", planted !== md && caught.some(d => /Up to 2,500" row says monthly 299; pricing\.js \(b2500\) says 399/.test(d)), caught);
  const noWindow = md.replace(/ in the last 24\s+months\./, ".");
  ok("§1 proven able to fail: a record rule with no window is found", T.differences(noWindow, P, R).some(d => /record rule names no window/.test(d)));

  // ── fixture ──
  const mock = await F.startMock();
  await F.mkOrg(ORG, "Quince Hollow Food Shelf");
  await F.mkUser("u_agree1_super", ORG, SUPER, "admin", true);
  await F.mkUser("u_agree1_admin", ORG, ADMIN, "admin");
  const sup = await login(SUPER);
  const opsGet = async p => (await api("GET", p, sup)).body;

  // ── §2 · THE SURFACES SAY THE SAME TABLE ───────────────────────────────
  const served = await F.pub("GET", "/public/agreement");
  ok("§2 /public/agreement serves the new version, its sha256 and the same table", served.status === 200 && served.body.version === CA.VERSION
    && served.body.sha256 === CA.agreement().sha256 && T.differences(served.body.markdown, P, R).length === 0, { v: served.body.version });
  // A trial org at 400 records: Billing quotes the b500 band and the next band's "$399 a month".
  await q(`UPDATE orgs SET plan='b500_monthly' WHERE id=$1`, [ORG]);
  const { assertSurfacesAgree } = require("./lib/surfacesAgree");
  const sa = await assertSurfacesAgree(ORG, { email: ADMIN, only: ["agreement"], opsGet, soft: true });
  const bill = (await api("GET", "/billing/status", await login(ADMIN))).body || {};
  ok("§2 Billing, /ops → Pricing and the Agreement agree (assertSurfacesAgree \"agreement\")", sa.ok, sa.diffs);
  ok("§2 …and the check read Billing's band and its next-band sentence, not nothing",
    Object.keys(sa.facts).some(k => /b500 a month/.test(k)) && (!bill.nextBand || Object.keys(sa.facts).some(k => /next band/.test(k)))
    && Object.keys(sa.facts).filter(k => /\/ops → Pricing/.test(k)).length === P.BANDS.length, Object.keys(sa.facts));

  // ── §3 · AN ORDER OPENED BEFORE THE NEW VERSION SIGNS ON IT ───────────
  // SW-2026-0004's shape (made-up): yearly, a custom $3,200 a year on the 501 to 2,500 band (list
  // $3,990), first charge on a start day 20 days out, made from a quote on Agreement 2026-10-21.
  const civil = ms => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
  const startOn = civil(testNow() + 20 * DAY);
  const { made, token } = await F.makeOrder(sup, ORG, { signerName: "Odalys Fenwick-Brae", signerEmail: "odalys@quince-hollow.example" },
    { price: "3,200", setupFee: "500", startOn, agreementVersion: OLD_VERSION, listCents: 399000, fromQuote: { id: "squ_agree1_fake", version: 1 }, term: "twelve_months" });
  ok("§3 the order is made, carrying the old Agreement version it was quoted on", made.status === 201 && token
    && ((await q(`SELECT order_json->>'agreementVersion' v FROM start_links WHERE id=$1`, [made.body.id]))[0] || {}).v === OLD_VERSION, made.body);
  const page = await F.pub("GET", `/public/start/${token}`);
  const s = page.body.order && page.body.order.snapshot;
  ok("§3 on its next load the order shows the new Agreement: version and sha256", s && s.agreement && s.agreement.version === CA.VERSION
    && s.agreement.sha256 === CA.agreement().sha256, s && s.agreement && { v: s.agreement.version, sha: s.agreement.sha256 });
  // ORDER-5 item 3: the order points to the Agreement (/agreement, which renders GET /public/agreement); it never pastes it.
  const body = JSON.stringify(page.body);
  ok("§3 ORDER-5: the order links the Agreement and carries none of its body (no section heading, no price table)",
    s && s.agreement && s.agreement.url === "/agreement" && s.agreement.text === undefined && !/\| Up to 2,500 \|/.test(body) && !body.includes("## 1.")
    && !/Customer Agreement[\s\S]{0,40}\n\n## /.test(body), s && s.agreement && Object.keys(s.agreement));
  const sa3 = await assertSurfacesAgree(ORG, { email: ADMIN, only: ["agreement"], orderToken: token, soft: true });
  ok("§3 the order page joins the money set: its Agreement is /public/agreement's", sa3.ok && Object.keys(sa3.facts).some(k => /open order's sha256/.test(k)), sa3.diffs);
  // The page she opened before the bump: the same order on the 2026-10-21 text, as main built it (no sha).
  const stale = { ...s, agreement: { version: OLD_VERSION, sha256: null, url: "/agreement" } };
  const first = await F.pub("POST", `/public/start/${token}/sign`, { phone: "(859) 555-0142", name: "Odalys Fenwick-Brae", title: "Board Chair", boxes: { agreement: true, renewal: true, charge: true }, sha256: O.shownSha(stale) });
  const reloaded = first.body.order;
  ok("§3 the stale page's signature is refused once, with the order reloaded on the new version",
    first.status === 409 && first.body.error === "order_changed" && reloaded && reloaded.snapshot.agreement.version === CA.VERSION, { status: first.status, body: first.body.error });
  const second = await F.pub("POST", `/public/start/${token}/sign`, { phone: "(859) 555-0142", name: "Odalys Fenwick-Brae", title: "Board Chair", boxes: { agreement: true, renewal: true, charge: true }, sha256: reloaded && reloaded.sha256 });
  ok("§3 the reloaded page signs cleanly", second.status === 200 && second.body.ok === true, { status: second.status, body: second.body });
  const [sig] = await q(`SELECT snapshot, snapshot_sha256 FROM order_signatures WHERE start_link_id=$1`, [made.body.id]);
  const [ss] = await q(`SELECT agreement_version, text_sha256, rendered_text FROM start_signatures WHERE start_link_id=$1`, [made.body.id]);
  const a = sig && sig.snapshot.agreement;
  ok("§3 the signature records the new version and its sha256, inside the hash of what she signed",
    a && a.version === CA.VERSION && a.sha256 === CA.agreement().sha256 && sig.snapshot_sha256 === O.snapshotSha(sig.snapshot), a && { v: a.version, sha: a.sha256 });
  ok("§3 ORDER-5: her signed record (not the page) carries the Agreement's full text, so her PDF is complete",
    a && typeof a.text === "string" && T.differences(a.text, P, R).length === 0 && !/\$299/.test(a.text), a && String(a.text).slice(0, 80));
  ok("§3 the org's signature row names the Agreement version too, and keeps the new table's text",
    ss && ss.agreement_version.endsWith(`· agreement ${CA.VERSION}`) && ss.text_sha256 === sig.snapshot_sha256 && /\| Up to 2,500 \| \$399 \| \$3,990 \| \$500 \|/.test(ss.rendered_text), ss && ss.agreement_version);
  ok("§3 the order kept its own figures: $3,200 a year, first charge on the start day, saying it's the order's date",
    sig && sig.snapshot.figures.priceCents === 320000 && sig.snapshot.figures.interval === "year" && sig.snapshot.figures.freeDays === null
    && sig.snapshot.total.detail.startsWith(O.OWN_DATE), sig && sig.snapshot.figures);

  // ── §4 · HONEST-7 item 1: THE SITE SAYS THE AGREEMENT'S FIRST-CHARGE RULE ───────
  // Fleet: "Public /pricing says the first charge is thirty days after signing ... the walk org's signed order charges
  // on Dec 15 for a Dec 5 signing." /pricing's step, its FAQ, the FAQ page and /why read one file
  // (client/src/marketing/data/firstCharge.js); its rule is the Agreement's own sentence, and no page words the first
  // charge itself. Red on main: firstCharge.js did not exist and /pricing said "thirty days after you sign".
  {
    const flat = s => String(s).replace(/\*\*/g, "").replace(/\s+/g, " ");
    const read = rel => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
    const firstChargeDiffs = (agreementMd, fc, pages) => {
      const d = [];
      if (!flat(agreementMd).includes(fc.FIRST_CHARGE_RULE)) d.push(`the Agreement does not say "${fc.FIRST_CHARGE_RULE}"`);
      for (const k of ["FIRST_CHARGE_STEP", "FIRST_CHARGE_ANSWER"]) if (!String(fc[k] || "").includes(fc.FIRST_CHARGE_RULE)) d.push(`${k} leaves out the rule`);
      if (!/added to that first charge, and nothing is charged the day you sign/.test(fc.FIRST_CHARGE_ANSWER || "")) d.push("FIRST_CHARGE_ANSWER does not say the setup fee rides on the first charge");
      for (const [file, src] of Object.entries(pages)) {
        if (/thirty days (after (you sign|signing)|before the first)/i.test(src)) d.push(`${file} words the first charge itself`);
      }
      return d;
    };
    const fc = require("../client/src/marketing/data/firstCharge.js");
    const pages = Object.fromEntries(["client/src/marketing/pages/pricing.jsx", "client/src/marketing/data/faqs.js", "client/src/marketing/pages/why.jsx"].map(f => [f, read(f)]));
    const md = read("legal/customer-agreement.md");
    const diffs = firstChargeDiffs(md, fc, pages);
    ok("§4 /pricing, its FAQ, the FAQ page and /why say the Agreement's first-charge rule, in its words", diffs.length === 0, diffs);
    ok("§4 …and /pricing and the FAQ page read it from firstCharge.js", /FIRST_CHARGE_STEP/.test(pages["client/src/marketing/pages/pricing.jsx"])
      && /FIRST_CHARGE_ANSWER/.test(pages["client/src/marketing/pages/pricing.jsx"]) && /FIRST_CHARGE_ANSWER/.test(pages["client/src/marketing/data/faqs.js"]));
    ok("§4 proven able to fail: an Agreement without the rule is found",
      firstChargeDiffs(md.replace("Unless your order names a different date, it is", "It is"), fc, pages).some(d => /Agreement does not say/.test(d)));
    ok("§4 proven able to fail: a page with the old promise is found",
      firstChargeDiffs(md, fc, { "why.jsx": "Thirty days before the first monthly charge, then month to month" }).length === 1);
    const terms = read("client/src/pages/TermsPage.jsx");
    ok("§4 the Terms page's setup-fee paragraph says what the Agreement says: on an order, added to the first charge",
      /If you sign an order, the fee is added to your first subscription charge, and nothing is charged the day you sign\./.test(terms)
      && /added to your first subscription charge, and nothing is charged the day you sign/.test(flat(md)));
    // HONEST-10 item 5: the Terms said Railway hosts the database; Privacy, the subprocessor list and the deploy config
    // say Supabase (production's DATABASE_URL host is Supabase's pooler; Railway runs the app and holds uploaded files).
    const privacy = read("client/src/pages/PrivacyPage.jsx"), subs = read("shared/subprocessors.js");
    // FIX-177: the Terms' own table is gone and they point at the one list, so the list is what names the host, and exactly one row may.
    const { SUBPROCESSORS } = await import(require("url").pathToFileURL(require("path").join(__dirname, "..", "shared", "subprocessors.js")).href);
    const dbHosts = SUBPROCESSORS.filter(s => /database/i.test(s.what + " " + s.why)).map(s => s.name);
    ok("§4 HONEST-10: the Terms, the Privacy policy and the subprocessor list name one database host, Supabase",
      dbHosts.join() === "Supabase" && /to="\/subprocessors"/.test(terms) && /SUBPROCESSORS\.map\(/.test(privacy) && /PostgreSQL databases hosted by Supabase/.test(privacy) && /name: "Supabase"[^}]*database/.test(subs)
      && !/<strong>(Railway|Supabase)<\/strong>/.test(terms + privacy), { dbHosts });
  }

  mock.close();
  await F.wipe(ORG);
  await q(`DELETE FROM users WHERE email LIKE 'agree1-%@example.org'`);
  await closeDb();
  summary();
})().catch(async e => { console.error(e); try { await closeDb(); } catch (_) { /* closing */ } process.exit(1); });
