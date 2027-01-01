// tests/members2-isolation.test.js — MEMBERS-2. THE ONE GUARD THIS BUILD EARNED.
//
// "Your page" is a page with no password on it. Every defence it has is the
// link and the session behind it, so the only question worth pinning is the
// one that would end the product if it were ever answered wrongly:
//
//   can a link for person A ever show person B's data?
//
// Three ways it could: another person in the SAME org, a person in ANOTHER
// org, and a link that has already been spent or has run out. All three are
// here, and each one is checked against the rendered PAGE, not against a
// route's return code — a page that 200s and prints the wrong name is the
// failure this suite exists to catch.
//
// HOW IT WOULD GO RED. Take the `AND org_id=?` off `youSession`'s donor
// lookup, or take `person_id` out of `whatTheyHave` and read the org's rows
// instead, or drop `used_at IS NULL` from the consume: each one turns a
// different assertion below red. (Verified by planting all three.)
//
// FIX-188 added section 7: what the page says the person gave is their profile's Lifetime, with every gift behind it,
// and only the monthly gifts that really started. HOW IT WOULD GO RED: read `amount > 0` again, put a LIMIT back on the
// gifts, or let an `incomplete` plan through. (Verified by planting all three.)
//
// It runs against the scratch server + scratch Postgres, never production.
const { BASE, ok, summary, api, q, closeDb } = require("./helpers");
const { testNow, dayOffset } = require("./clock");

const ORG_A = "org_m2a", ORG_B = "org_m2b", ORG_C = "org_m2c";
const rand = () => Math.random().toString(36).slice(2, 10);

async function makeOrg(orgId, slug, name) {
  await q(`DELETE FROM supporter_sessions WHERE org_id=$1`, [orgId]);
  await q(`DELETE FROM supporter_links WHERE org_id=$1`, [orgId]);
  await q(`DELETE FROM gifts WHERE org_id=$1`, [orgId]);
  await q(`DELETE FROM donors WHERE org_id=$1`, [orgId]);
  await q(`DELETE FROM fin_audit_log WHERE org_id=$1`, [orgId]);
  await q(`DELETE FROM send_confirms WHERE org_id=$1`, [orgId]);
  await q(`DELETE FROM users WHERE org_id=$1`, [orgId]);
  await q(`DELETE FROM orgs WHERE id=$1`, [orgId]);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,onboarded_at,emails_enabled) VALUES ($1,$2,$3,1,NOW(),true)`, [orgId, name, slug]);
}

// What section 7 adds that makeOrg doesn't clear.
async function clearC() {
  await q(`DELETE FROM donor_accounts WHERE id='da_m2c'`);
  for (const t of ["portal_sessions", "portal_settings", "receipts", "recurring_subscriptions"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG_C]);
}

async function makePerson(orgId, id, name, email) {
  await q(`INSERT INTO donors (id,org_id,name,email,stage,status,tags,created_by,created_by_name)
           VALUES ($1,$2,$3,$4,'prospect','active','[]','system:test','members2 suite')`,
    [id, orgId, name, email]);
}

async function giveTo(orgId, donorId, amount, date) {
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name)
           VALUES ($1,$2,$3,$4,$5,'cash','system:test','members2 suite')`,
    ["g_" + rand(), orgId, donorId, amount, date]);
}

// Mint a link the way the product does, by asking for one. The token itself
// comes back only under TEST_MODE, which is the seam this suite drives.
async function linkFor(slug, personId, adminToken) {
  const r = await api("POST", `/donors/${personId}/your-page-link`, adminToken);
  if (r.status !== 200 || !r.body.link) throw new Error("no link: " + JSON.stringify(r.body).slice(0, 200));
  return String(r.body.link).split("#t=")[1];
}

// Spend a token and keep the cookie.
async function enter(slug, token) {
  const r = await fetch(`${BASE}/you/${slug}/enter`, {
    method: "POST", redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "t=" + encodeURIComponent(token),
  });
  const setCookie = r.headers.get("set-cookie") || "";
  const m = /steward_you=([^;]+)/.exec(setCookie);
  return { status: r.status, cookie: m ? "steward_you=" + m[1] : null };
}

async function pageWith(slug, cookie) {
  const r = await fetch(`${BASE}/you/${slug}`, { headers: cookie ? { Cookie: cookie } : {} });
  return { status: r.status, html: await r.text() };
}

// ── 7. WHAT THEY GAVE (FIX-188) ───────────────────────────────────────────
// Everything under "Your giving", as a person reads it: the total, each row and its amount, and the monthly gifts.
const text = h => h.replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const centsIn = t => { const m = /(-?)\$([\d,]+(?:\.\d\d)?)/.exec(t); return m ? (m[1] ? -1 : 1) * Math.round(Number(m[2].replace(/,/g, "")) * 100) : null; };
function givingOn(html) {
  const part = html.split("Your giving</h2>")[1] || "";
  const rows = [...part.matchAll(/<div class="row" style="border-top[^>]*>\s*<span>([\s\S]*?)<\/span>\s*<span[^>]*>([\s\S]*?)<\/span>/g)]
    .map(m => ({ words: text(m[1]), cents: centsIn(m[2]), receipt: (/receipt\/([^"]+)\.pdf/.exec(m[2]) || [])[1] || null }));
  const more = part.split("<details>")[1];
  return { total: centsIn((/>([^<]* in all)</.exec(part) || [])[1] || ""), rows, sum: rows.reduce((n, r) => n + r.cents, 0), text: text(part),
    shown: more === undefined ? rows.length : givingOnRows(part.split("<details>")[0]), more: more === undefined ? null : (/<summary[^>]*>([^<]*)/.exec(more) || [])[1],
    plans: [...part.matchAll(/Your regular gift<\/h2>\s*<p class="muted">([\s\S]*?)<\/p>/g)].map(m => text(m[1])) };
}
const givingOnRows = h => (h.match(/<div class="row" style="border-top/g) || []).length;

async function whatTheyGave(slug, tokC, day) {
  const sha = t => require("crypto").createHash("sha256").update(t).digest("hex");
  const insert = async (table, c) => { const k = Object.keys(c); await q(`INSERT INTO ${table} (${k}) VALUES (${k.map((_, i) => "$" + (i + 1))})`, Object.values(c)); };
  const by = { created_by: "system:test", created_by_name: "members2 suite" };
  const G = async (d, amount, date, x = {}) => { const id = "g_" + rand() + rand(); await insert("gifts", { id, org_id: ORG_C, donor_id: d, amount, date, type: "cash", ...by, ...x }); return id; };
  const P = async (key, x = {}) => { const id = "d_m2_c" + key; await makePerson(ORG_C, id, `Person ${key}`, `c${key}.${slug}@example.test`);
    for (const [k, v] of Object.entries(x)) await q(`UPDATE donors SET ${k}=$1 WHERE id=$2`, [v, id]); return id; };
  const page = async d => givingOn((await pageWith(slug, (await enter(slug, await linkFor(slug, d, tokC))).cookie)).html);
  // Lifetime as the profile and the Donors list say it.
  const TOTALS = require("../shared/numbers/donorTotals");
  const lifetime = async d => { await TOTALS.recomputeStoredTotals((s, a) => q(s, a), ORG_C, [d]);
    return Math.round(Number((await q(`SELECT total_giving FROM donors WHERE id=$1`, [d]))[0].total_giving) * 100); };
  const same = async (what, d, cents) => { const p = await page(d), life = await lifetime(d);
    ok(`${what}: the page's total is the profile's Lifetime`, p.total === cents && life === cents, { page: p.total, life, cents });
    ok(`${what}: its rows add up to it`, p.sum === cents, { sum: p.sum, rows: p.rows.slice(0, 6) });
    return p; };
  const noted = (p, words) => p.rows.filter(r => r.words.includes(words)).map(r => r.cents).join();

  const many = await P("many");
  for (let i = 0; i < 130; i++) await G(many, 10, day(-i - 1));
  let p = await same("130 gifts", many, 130000);
  ok("130 gifts: twelve show, and the rest open in place", p.rows.length === 130 && p.shown === 12 && p.more === "Show 118 more", { rows: p.rows.length, shown: p.shown, more: p.more });

  const mix = await P("mix"), part = await G(mix, 100.5, day(-60)), whole = await G(mix, 40, day(-50), { refunded_in_full: true });
  await G(mix, -25.25, day(-40), { type: "refund", refund_of: part });
  await G(mix, -40, day(-30), { type: "refund", refund_of: whole });
  await G(mix, 70000, day(-5), { amount_asked_at: new Date(testNow()) });
  await G(mix, 5000, day(200));
  await G(mix, 600, day(-3), { scheduled_on: day(30) });
  await G(mix, 1000, day(-20), { type: "soft_credit" });
  await G(mix, 7, null);
  p = await same("refunds, and money that isn't theirs yet", mix, 8225);
  ok("each refund is a row of its own, and says so", noted(p, "refunded to you") === "-4000,-2525", p.rows);
  ok("a gift with no date says so", noted(p, "No date") === "700", p.rows);
  ok("an unconfirmed, a future and a credited gift are not on the page", !/70,000|5,000|1,000|\$600/.test(p.text), p.text);

  const back = await P("back"), b1 = await G(back, 40, day(-9), { refunded_in_full: true });
  await G(back, -40, day(-8), { type: "refund", refund_of: b1 });
  p = await same("a gift given back in full", back, 0);
  ok("a gift given back in full: both rows show", p.rows.length === 2, p.rows);

  // A total brought in from an old system: $500 through 3 March 2024.
  const old = { imported_total: 500, imported_through: "2024-03-03", imported_import_id: "imp_m2" };
  p = await same("an old system's total and no gifts", await P("old0", old), 50000);
  ok("the old total is its own row", p.rows.length === 1 && p.rows[0].words === "Given through 3 March 2024, from earlier records", p.rows);
  const old1 = await P("old1", old);
  await G(old1, 120, "2024-01-05"); await G(old1, 30, null, { import_id: "imp_m2" }); await G(old1, 60, "2024-03-04"); await G(old1, 9, null);
  p = await same("an old total that already holds some of the gifts", old1, 56900);
  ok("the row is what is left of the old total", noted(p, "Also given through 3 March 2024") === "35000", p.rows);
  const old2 = await P("old2", old);
  await G(old2, 450, "2024-01-05"); await G(old2, 150, "2024-02-05"); await G(old2, 60, "2024-03-04");
  p = await page(old2);
  ok("gifts that come to more than the old total: the total is still Lifetime", p.total === 56000 && await lifetime(old2) === 56000, p);
  const NOTE = "This is the amount in the organization's earlier records for that time. The total uses it in place of the gifts listed above from that time.";
  ok("and the page says the total uses the old amount in their place", noted(p, "Given through 3 March 2024") === "50000" && p.text.includes(NOTE), p.text);
  const old3 = await P("old3", { ...old, imported_total: 100 });
  await G(old3, 5000, "2024-01-05");
  p = await page(old3);
  ok("one gift far bigger than the old total: the total is still Lifetime", p.total === 10000 && await lifetime(old3) === 10000, p);
  ok("and the page never says that gift is part of the smaller amount", p.text.includes(NOTE) && !/part of this amount/.test(p.text), p.text);
  // An older row can hold a blank date ('' and not null). The total calls it inside the old total, so the rows must too.
  const old4 = await P("old4", old);
  await G(old4, 20, ""); await G(old4, 60, "2024-03-04");
  await same("an old total and a gift whose date is blank", old4, 56000);

  // A receipt link is there only when it opens.
  const rec = await P("rec"), pdf = Buffer.from("%PDF-1.4 test").toString("base64");
  for (const [k, x] of [["good", { pdf_data: pdf }], ["nofile", {}], ["void", { pdf_data: pdf, voided_at: new Date(testNow()) }], ["unsent", { pdf_data: pdf, type: "year_end" }]])
    await insert("receipts", { id: `rc_m2_${k}`, org_id: ORG_C, donor_id: rec, gift_id: await G(rec, 10, day(-2)), type: "gift", receipt_number: `M2-${k}`, amount: 10, deductible_amount: 10, snapshot: "{}", ...x });
  p = await same("receipts", rec, 4000);
  ok("only the receipt that opens is linked", p.rows.map(r => r.receipt).filter(Boolean).join() === "rc_m2_good", p.rows);

  // Monthly gifts, as they are.
  const FAILED = "Your $15 a month gift did not go through.", CARD = FAILED, RUNS = "You give $15 a month.";
  for (const [status, says, interval] of [["incomplete", null], ["incomplete_expired", null], ["canceled", null], ["active", RUNS], ["recovered", RUNS],
    ["past_due", CARD], ["recovering", CARD], ["unpaid", FAILED], ["paused", "Your $15 a month gift is paused. Nothing is being charged."],
    ["trialing", "We can't tell from here if your $15 a month gift is still running. The organization can tell you."],
    ["active", "You give $15 a year.", "year"], ["active", "You give $15 every three months.", "quarter"]]) {
    const d = await P("plan" + rand());
    await insert("recurring_subscriptions", { id: "rs_" + rand(), org_id: ORG_C, donor_id: d, stripe_subscription_id: "sub_" + rand(), amount: 15, interval: interval || "month", status });
    p = await page(d);
    ok(`a ${status} plan${interval ? ` (${interval})` : ""}: ${says || "not shown"}`, p.plans.join() === (says || ""), p.plans);
  }

  // One person, every place they can look: this page, the portal, their account, the total kept on the profile.
  const [{ email }] = await q(`SELECT email FROM donors WHERE id=$1`, [mix]);
  await q(`INSERT INTO portal_settings (org_id, enabled, network_listed) VALUES ($1,true,true) ON CONFLICT (org_id) DO UPDATE SET enabled=true, network_listed=true`, [ORG_C]);
  await insert("donor_accounts", { id: "da_m2c", email, email_verified_at: new Date(testNow()) });
  const see = async (path, org, acct) => { const t = rand() + rand(); await insert("portal_sessions", { id: "ps_" + t, org_id: org, email, token_hash: sha(t), expires_at: new Date(testNow() + 36e5), donor_account_id: acct });
    const r = await fetch(BASE + path, { headers: { Cookie: "steward_portal=" + t } }); return r.json(); };
  const portal = await see(`/portal/${slug}/me`, ORG_C, null), account = await see("/account/dashboard", null, "da_m2c");
  const card = (account.orgs || []).find(o => o.orgSlug === slug) || {};
  const drawer = (await api("GET", `/figures/donor-lifetime/rows?donor=${mix}`, tokC)).body;   // the rows staff open from Lifetime
  const everywhere = { page: (await page(mix)).total / 100, portal: portal.giving && portal.giving.lifetime, account: card.lifetime, profile: await lifetime(mix) / 100, drawer: Number(drawer.total ?? drawer.value) };
  const portalOf = async d => { const [r] = await q(`SELECT email FROM donors WHERE id=$1`, [d]), t = rand() + rand(); await insert("portal_sessions", { id: "ps_" + t, org_id: ORG_C, email: r.email, token_hash: sha(t), expires_at: new Date(testNow() + 36e5) });
    return (await fetch(`${BASE}/portal/${slug}/me`, { headers: { Cookie: "steward_portal=" + t } })).json(); };
  await require("./lib/fix236Names").onPages({ ORG: ORG_C, slug, tok: tokC, insert, person: P, page, portal: portalOf, day: day(-4) });   // FIX-236
  ok("Your page, the portal, their account and the profile say the same total", Object.values(everywhere).every(v => v === 82.25), everywhere);
}

(async () => {
  console.log("MEMBERS-2 — a link opens one person's page and nobody else's\n");

  const suffix = rand();
  const slugA = "m2-alpha-" + suffix, slugB = "m2-beta-" + suffix, slugC = "m2-gamma-" + suffix;
  await makeOrg(ORG_A, slugA, "Alpha Harbour Trust");
  await makeOrg(ORG_B, slugB, "Beta Shore Fund");
  await clearC();
  await makeOrg(ORG_C, slugC, "Gamma Cove Trust");

  // Two people in org A, one in org B. Each has a gift of a different,
  // unmistakable size, so a leak shows up as a number on a page.
  await makePerson(ORG_A, "d_m2_a1", "Alma Redgrave", `alma.${suffix}@example.test`);
  await makePerson(ORG_A, "d_m2_a2", "Bruno Castellan", `bruno.${suffix}@example.test`);
  await makePerson(ORG_B, "d_m2_b1", "Cleo Winterbourne", `cleo.${suffix}@example.test`);
  await giveTo(ORG_A, "d_m2_a1", 111, "2026-01-05");
  await giveTo(ORG_A, "d_m2_a2", 222, "2026-01-06");
  await giveTo(ORG_B, "d_m2_b1", 333, "2026-01-07");

  // An admin in each org, to drive the staff "send their page link" route.
  // Hashed here rather than pasted, so the suite never depends on a literal
  // that a bcrypt version bump could quietly stop verifying.
  const pw = require("bcryptjs").hashSync("password", 10);
  for (const [orgId, uid, email] of [[ORG_A, "u_m2_a", `admin.a.${suffix}@example.test`],
                                     [ORG_B, "u_m2_b", `admin.b.${suffix}@example.test`],
                                     [ORG_C, "u_m2_c", `admin.c.${suffix}@example.test`]]) {
    await q(`DELETE FROM users WHERE id=$1`, [uid]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Suite Admin','admin')`,
      [uid, orgId, email, pw]);
  }
  const loginAs = async email => {
    const r = await fetch(BASE + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "password" }) });
    const j = await r.json();
    if (!j.token) throw new Error("login failed: " + JSON.stringify(j).slice(0, 200));
    return j.token;
  };
  const tokA = await loginAs(`admin.a.${suffix}@example.test`);
  const tokB = await loginAs(`admin.b.${suffix}@example.test`);

  // ── 1. A's link opens A's page, and A's page is A's ──────────────────────
  const tA1 = await linkFor(slugA, "d_m2_a1", tokA);
  const sA1 = await enter(slugA, tA1);
  ok("A's link mints a session", sA1.status === 303 && !!sA1.cookie, sA1);
  const proved = async cookie => (await q("SELECT proved_at FROM supporter_sessions WHERE token_hash=$1", [require("crypto").createHash("sha256").update(cookie.split("=")[1]).digest("hex")]))[0];
  ok("a one-use link opened just now is proof enough to change a gift (FIX-199)", !!(await proved(sA1.cookie)).proved_at);
  const pageA1 = await pageWith(slugA, sA1.cookie);
  ok("A's page greets A", pageA1.status === 200 && /Hello, Alma/.test(pageA1.html));
  ok("A's page shows A's $111", /\$111\b/.test(pageA1.html));

  // ── 2. NOBODY ELSE IN THE SAME ORG ──────────────────────────────────────
  ok("A's page never names the other person in the same org", !/Bruno/.test(pageA1.html));
  ok("A's page never shows the other person's $222", !/\$222\b/.test(pageA1.html));
  // And the total is A's alone: a leak that summed the org would read $333.
  ok("A's giving total is A's own, to the cent", /\$111 in all/.test(pageA1.html),
    (pageA1.html.match(/\$[\d,]+ in all/) || [])[0]);

  // ── 3. NOBODY IN ANOTHER ORG ────────────────────────────────────────────
  ok("A's page never names the other org's person", !/Cleo/.test(pageA1.html));
  ok("A's page never shows the other org's $333", !/\$333\b/.test(pageA1.html));
  // A session minted in org A is not a session in org B. Same cookie, other
  // org's page: it must fall back to the sign-in form, not open anything.
  const crossOrg = await pageWith(slugB, sA1.cookie);
  ok("A's session opens nothing on the other org's page",
    crossOrg.status === 200 && !/Hello, Alma/.test(crossOrg.html) && /Send me my link/.test(crossOrg.html));
  ok("the other org's page leaks no name to A's cookie", !/Cleo|Bruno/.test(crossOrg.html));

  // A token minted for org B cannot be spent on org A's page.
  const tB1 = await linkFor(slugB, "d_m2_b1", tokB);
  const wrongDoor = await enter(slugA, tB1);
  ok("a token from another org opens no session here", wrongDoor.status === 400 && !wrongDoor.cookie, wrongDoor);

  // ── 4. A SPENT LINK, AND AN EXPIRED ONE, SHOW NOTHING ───────────────────
  const tA2 = await linkFor(slugA, "d_m2_a2", tokA);
  const firstUse = await enter(slugA, tA2);
  ok("a fresh link opens once", firstUse.status === 303 && !!firstUse.cookie);
  const replay = await enter(slugA, tA2);
  ok("the same link opens nothing the second time", replay.status === 400 && !replay.cookie, replay);
  const replayPage = await pageWith(slugA, replay.cookie);
  ok("a replayed link shows no name", !/Hello, Bruno/.test(replayPage.html));

  // An expired one: minted, then aged past its life in the database.
  const tA3 = await linkFor(slugA, "d_m2_a1", tokA);
  await q(`UPDATE supporter_links SET expires_at = NOW() - INTERVAL '1 minute' WHERE used_at IS NULL AND org_id=$1`, [ORG_A]);
  const stale = await enter(slugA, tA3);
  ok("an expired link opens nothing", stale.status === 400 && !stale.cookie, stale);

  // A revoked session (signing out) stops opening the page.
  await q(`UPDATE supporter_sessions SET revoked_at=NOW() WHERE org_id=$1`, [ORG_A]);
  const afterSignOut = await pageWith(slugA, sA1.cookie);
  ok("a revoked session shows no name", !/Hello, Alma/.test(afterSignOut.html) && /Send me my link/.test(afterSignOut.html));

  // ── 5. THE STAFF ROUTE IS ORG-SCOPED TOO ────────────────────────────────
  // An admin in org B asking for a link to org A's person gets a 404, the
  // same answer an unknown id gets: no oracle that the person exists.
  const reach = await api("POST", `/donors/d_m2_a1/your-page-link`, tokB);
  ok("an admin cannot mint a link into another org", reach.status === 404, reach.body);

  // ── 6. THE LINK ITSELF IS NEVER A ROW ANYBODY CAN READ ──────────────────
  const stored = await q(`SELECT token_hash FROM supporter_links WHERE org_id=$1 LIMIT 5`, [ORG_A]);
  ok("every stored link is a hash, never the token",
    stored.length > 0 && stored.every(r => /^[0-9a-f]{64}$/.test(r.token_hash)));

  // ── 7. WHAT THEY GAVE (FIX-188) ─────────────────────────────────────────
  await whatTheyGave(slugC, await loginAs(`admin.c.${suffix}@example.test`), dayOffset);   // days in the organization's own calendar
  await clearC();

  // ── 8. THE CARD AT THE DOOR (FIX-217) ───────────────────────────────────
  await require("./lib/fix217Checks").door({ ok, api, q, BASE });

  // Tidy up after ourselves, so a re-run starts where this one did.
  for (const orgId of [ORG_A, ORG_B, ORG_C]) {
    await q(`DELETE FROM supporter_sessions WHERE org_id=$1`, [orgId]);
    await q(`DELETE FROM supporter_links WHERE org_id=$1`, [orgId]);
    await q(`DELETE FROM gifts WHERE org_id=$1`, [orgId]);
    await q(`DELETE FROM fin_audit_log WHERE org_id=$1`, [orgId]);
    await q(`DELETE FROM send_confirms WHERE org_id=$1`, [orgId]);
    await q(`DELETE FROM users WHERE org_id=$1`, [orgId]);
    await q(`DELETE FROM donors WHERE org_id=$1`, [orgId]);
    await q(`DELETE FROM orgs WHERE id=$1`, [orgId]);
  }
  await closeDb();
  summary();
})().catch(e => { console.error(e); process.exit(1); });
