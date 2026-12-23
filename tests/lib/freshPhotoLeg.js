// tests/lib/freshPhotoLeg.js · FIX-82 item 1, run by tests/smoke-walk.test.js (SMOKE_LEG=freshPagesHavePhotos).
//
// A PHOTO FROM DAY ONE. A new organization's Home and its own giving page showed a plain gradient or an empty column
// until somebody chose a photo. With none chosen both now use one from Steward's own library for the org's kind
// (server/org/brandUses.js stockPhotoFor), and a chosen photo that fails to load falls back to it.
//
//   §home      a fresh org (no photo chosen): Home's wallpaper is a photo that loaded, and Change photo is on screen.
//   §broken    the same org with a landscape chosen whose file doesn't load: Home still shows a photo that loaded.
//   §give      the org's own giving page, signed out, taking gifts: a photo that loaded.
//   §not-open  the same page for an org not taking gifts yet ("not open"): a photo that loaded.
//
// "A photo that loaded" is an <img> on screen at least 200px wide whose file decoded (naturalWidth > 0). A logo is
// smaller than that; a gradient, an empty slot or an <img> whose file 404ed is not one.
//
// HOW IT GOES RED ON MAIN (36be2d47b): §broken (the wallpaper's <img> is removed on error and Home shows its plain
// ground), §give and §not-open (neither page draws any photo for an org that has not chosen one).
"use strict";

const bcrypt = require("bcryptjs");

async function makeOrg(q, api, org, { takesGifts }) {
  const tables = (await q(`SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.table_name);
  for (let pass = 0; pass < 6; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [org]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [org]).then(() => true).catch(() => false)) break;
  }
  const slug = org.replace(/_/g, "-");
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,org_kind,stripe_account_id,stripe_connected,stripe_charges_enabled)
           VALUES ($1,$2,$3,1,'active','team','America/New_York','customer',$4,$5,$5)`,
    [org, "Fresh Photo " + org.slice(10), slug, takesGifts ? "acct_fix82_" + org.slice(-4) : null, !!takesGifts]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Fresh Walk','admin')`,
    ["u_" + org, org, `${org}@test.local`, bcrypt.hashSync("loadtest1234", 4)]);
  return { slug, login: (await api("POST", "/auth/login", null, { email: `${org}@test.local`, password: "loadtest1234" })).body };
}

// Every decoded photo on screen: an <img> 200px or wider whose file loaded.
const PHOTOS = () => [...document.querySelectorAll("img")].filter(i => i.getBoundingClientRect().width >= 200 && i.complete && i.naturalWidth > 0)
  .map(i => (i.currentSrc || i.src).replace(/^https?:\/\/[^/]+/, "").slice(0, 80));

async function photosOn(page, url, waitFor) {
  await page.goto(url, { waitUntil: "networkidle", timeout: 45000 }).catch(() => {});
  if (waitFor) await page.waitForSelector(waitFor, { timeout: 20000 }).catch(() => {});
  // A photo is in once it has decoded; give a slow file a few seconds, then read what is there.
  await page.waitForFunction(f => eval(f)().length > 0, String(PHOTOS), { timeout: 8000 }).catch(() => {});
  return page.evaluate(PHOTOS);
}

async function signedIn(browser, a) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
  await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
    [a.token, JSON.stringify(a.user), JSON.stringify(a.org)]);
  return ctx;
}

function legs({ api, ok, APP, q }) {
  async function freshPagesHavePhotos(browser) {
    const open = await makeOrg(q, api, "org_fix82_photo_open", { takesGifts: true });
    const shut = await makeOrg(q, api, "org_fix82_photo_shut", { takesGifts: false });
    // §home
    {
      const ctx = await signedIn(browser, open.login), page = await ctx.newPage();
      const got = await photosOn(page, APP + "/dashboard", '[data-testid="home-greeting-line"]');
      const change = await page.locator('[data-testid="home-change-photo"]').first().isVisible().catch(() => false);
      ok("§fix82-home a new org's Home opens on a photo that loaded, with none chosen", got.length > 0, got);
      ok("§fix82-home Change photo is on Home, one click away", change);
      await ctx.close();
    }
    // §broken
    {
      await q(`UPDATE orgs SET home_photo = 'landscape:' || $2 WHERE id = $1`, ["org_fix82_photo_open", require("../../server/shared/landscapes").LANDSCAPES[0].id]);
      const ctx = await signedIn(browser, open.login), page = await ctx.newPage();
      await page.route(/\/landscapes\//, r => r.fulfill({ status: 404, body: "" }));
      const got = await photosOn(page, APP + "/dashboard", '[data-testid="home-greeting-line"]');
      ok("§fix82-broken a chosen photo that doesn't load leaves Home on Steward's own photo, never the plain ground", got.length > 0 && !got.some(s => /\/landscapes\//.test(s)), got);
      await ctx.close();
    }
    // §give and §not-open, signed out
    for (const [tag, o, words] of [["give", open, "taking gifts"], ["not-open", shut, "not taking gifts yet"]]) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" }), page = await ctx.newPage();
      const got = await photosOn(page, `${APP}/give/${o.slug}`, null);
      ok(`§fix82-${tag} a new org's own giving page (${words}) shows a photo that loaded, signed out`, got.length > 0, got);
      await ctx.close();
    }
  }
  // FIX-82b (staging walk, 23 Dec): Skip on a Home thank-you took the row away at the click but showed no Undo, and the
  // tab still counted it, until the server answered. The skip is held 1.5 s here (a slow line); Undo and the count
  // must not wait for it. RED ON MAIN 2c4de5d1c: no Undo within 400 ms, and the tab still reads "1 draft ready".
  async function thanksUndoAtOnce(browser) {
    const ORG = "org_fix82_thanks", o = await makeOrg(q, api, ORG, { takesGifts: false });
    const { person, give } = require("../fleet/lib/org");
    const tok = o.login.token, who = await person(tok, "Perpetua Lindqvist");
    const gift = await give(tok, who, { amount: 120, date: require("../clock").dayOffset(0), payment_method: "cash" });
    // Recording the gift drafts its thank-you (one per gift); the leg skips that draft.
    const ready = async () => ((await api("GET", "/thank-yous", tok)).body.drafts || []).length;
    const [draft] = await q(`SELECT id FROM thank_you_drafts WHERE org_id=$1 AND gift_id=$2`, [ORG, gift]);
    ok("§fix82b the gift's thank-you draft is ready on Home's list", !!draft && (await ready()) === 1, { draft, ready: await ready() });
    const ctx = await signedIn(browser, o.login), page = await ctx.newPage();
    await page.goto(APP + "/dashboard", { waitUntil: "networkidle", timeout: 45000 }).catch(() => {});
    const tab = page.getByText(/^Thank-yous/).first();
    await tab.click({ timeout: 20000 });
    await page.getByRole("button", { name: "Read the draft" }).first().click({ timeout: 20000 });
    await page.route(new RegExp(`/thank-yous/${draft.id}/skip$`), async r => { await new Promise(res => setTimeout(res, 1500)); await r.continue(); });
    await page.locator('[data-testid="ty-skip"]').first().click();
    const undo = page.getByRole("button", { name: /^Undo/ }).first();
    const undoSoon = await undo.waitFor({ state: "visible", timeout: 400 }).then(() => true).catch(() => false);
    const tabNow = await tab.innerText().catch(() => "");
    ok("§fix82b Skip offers Undo at the click, before a slow server answers", undoSoon);
    ok("§fix82b the Thank-yous tab stops counting the skipped row at the click", !/1 draft ready/.test(tabNow), tabNow);
    if (undoSoon) await undo.click();
    await page.waitForTimeout(2500);
    const rows = await page.getByRole("button", { name: "Read the draft" }).count();
    ok("§fix82b Undo pressed before the server answered puts the row back, and the draft is ready again on the server", rows === 1 && (await ready()) === 1, { rows, ready: await ready() });
    await ctx.close();
  }
  return { freshPagesHavePhotos, thanksUndoAtOnce };
}

module.exports = { legs };
