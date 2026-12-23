// tests/settings1-sections.test.js · SETTINGS-1. EVERY OLD LINK TO A SETTING STILL OPENS THAT SETTING, FOR THE SAME PEOPLE.
//
//   §1  one list: every setting is in exactly one group, and Settings.jsx draws every one that is listed and nothing
//       that is not
//   §2  every section id that worked before SETTINGS-1 (settings1/main-ids.json, generated from main's own list and
//       flags) opens a page, not blank and not the default, for an admin, staff and a viewer, with the same allow or
//       refuse as before
//
// HOW IT GOES RED (each is planted below, every run): the same setting in two groups, a setting drawn and never listed,
// one listed and never drawn, one control named in two places. In the browser: drop a line from SECTION_ALIAS and that
// id lands on Your preferences.
//
// Standard scratch stack (tests/README.md). Made-up org and people; sends nothing.
"use strict";
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const { ok, summary, api, q, closeDb, browserLegOrSkip } = require("./helpers");
const { DIST } = require("./lib/dist");
const { list, context, openSetting, onPages } = require("./settings1/walk");
const { freshOrg, person, give } = require("./fleet/lib/org");

const APP = process.env.APP_URL || "http://localhost:4173";
const ORG = "org_fleet_settings1";
const MAIN = require("./settings1/main-ids.json");

// What Settings.jsx draws: the settings, the tabs, and the panels, each with the place it is drawn at.
function drawnIn(src) {
  const settings = new Set(), tabs = new Set(), panels = new Map();
  for (const line of src.split("\n")) {
    const secs = [...line.matchAll(/section===?"([a-z-]+)"/g)].map(m => m[1]);
    secs.forEach(s => settings.add(s));
    const tab = (/&&tab==="([a-z]+)"/.exec(line) || [])[1];
    if (secs.length === 1 && tab) tabs.add(secs[0] + "/" + tab);
    if (secs.length === 1 && /^\s*(\)\})?\{section==="/.test(line)) for (const m of line.matchAll(/<([A-Z][A-Za-z]+)([^>]*)/g)) {
      const part = (/part="([a-z]+)"/.exec(m[2]) || [])[1];
      const key = m[1] + (part ? ":" + part : "");
      if (!panels.has(key)) panels.set(key, new Set());
      panels.get(key).add(secs[0] + (tab ? "/" + tab : ""));
    }
  }
  return { settings, tabs, panels };
}
function placeFaults(groups, drawn) {
  const out = [], where = new Map(), named = new Map();
  for (const g of groups) for (const t of g.items) {
    if (where.has(t.id)) out.push(`${t.id} is in ${where.get(t.id)} and in ${g.id}`);
    where.set(t.id, g.id);
    if (!drawn.settings.has(t.id)) out.push(`${t.id} is listed and never drawn`);
    for (const p of [t, ...(t.tabs || [])]) for (const h of p.has || []) {
      const at = t.id + (p === t ? "" : "/" + p.id);
      if (named.has(h.n) && named.get(h.n) !== at) out.push(`"${h.n}" is named in ${named.get(h.n)} and in ${at}`);
      named.set(h.n, at);
    }
    for (const x of t.tabs || []) if (drawn.tabs.size && !drawn.tabs.has(t.id + "/" + x.id) && !(t.id === "brandkit" && x.id === "address")) out.push(`${t.id}/${x.id} is listed and never drawn`);   // Address is BrandKitManager part={tab}
  }
  for (const s of drawn.settings) if (!where.has(s)) out.push(`${s} is drawn and in no group`);
  for (const [p, at] of drawn.panels) if (at.size > 1) out.push(`<${p}> is drawn in ${[...at].join(" and ")}`);
  return out;
}

(async () => {
  const M = await list();
  const src = fs.readFileSync(path.join(__dirname, "..", "client", "src", "components", "Settings.jsx"), "utf8");
  const drawn = drawnIn(src);

  // §1
  const faults = placeFaults(M.SETTINGS_GROUPS, drawn);
  ok("§1 every setting is in exactly one place, drawn once and listed once", faults.length === 0 && drawn.settings.size > 20 && drawn.panels.size > 15, { faults, n: drawn.settings.size, panels: drawn.panels.size });
  const [g0, g1, ...rest] = M.SETTINGS_GROUPS;
  const org = g1.items[0];
  const says = (groups, d, re) => placeFaults(groups, d).some(f => re.test(f));
  ok("§1 planted: the same setting in two groups is caught", says([{ ...g0, items: [...g0.items, org] }, g1, ...rest], drawn, /^org is in you and in your-organization$/));
  ok("§1 planted: a setting in no group is caught", says([g0, { ...g1, items: g1.items.slice(1) }, ...rest], drawn, /^org is drawn and in no group$/));
  ok("§1 planted: a setting listed and never drawn is caught", says([g0, { ...g1, items: [...g1.items, { id: "nowhere", label: "Nowhere" }] }, ...rest], drawn, /^nowhere is listed and never drawn$/));
  ok("§1 planted: one panel drawn on two settings is caught", says(M.SETTINGS_GROUPS, drawnIn(src + '\n      {section==="team"&&<TaxReceiptsManager orgId="x"/>}'), /^<TaxReceiptsManager> is drawn in receipts and team$/));

  // §2 · where each old id lands, before any browser
  const ids = Object.keys(MAIN.ids);
  const lands = Object.fromEntries(ids.map(id => [id, M.landing(id)]));
  const lost = ids.filter(id => !lands[id] || (lands[id].section === M.DEFAULT_SECTION && lands[id].tab !== (id === "security" ? null : id)));
  ok(`§2 all ${ids.length} section ids of before SETTINGS-1 name a setting, and none falls to the default`, ids.length >= 28 && lost.length === 0, lost);
  ok("§2 the portal plan's own setting still has its id", MAIN.portalTierOnly.every(id => M.landing(id) && M.landing(id).section === id), MAIN.portalTierOnly);
  ok("§2 an old link to your voice opens Your words", (M.landing("account", null, "voice") || {}).section === "words");

  let chromium;
  try { ({ chromium } = require(path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright"))); } catch { /* said below */ }
  if (!chromium || !fs.existsSync(path.join(DIST, "index.html"))) { browserLegOrSkip(!chromium ? "Playwright not found" : "client/dist not built"); await closeDb(); return summary("settings1-sections"); }

  const adminTok = await freshOrg(ORG, "Fernhollow Reading Room (test)");
  const emails = { admin: `${ORG}@fleet.test` };
  for (const [role, name] of [["staff", "Sorrel Staffly"], ["viewer", "Vesper Lookwell"]]) {
    emails[role] = `${ORG}.${role}@fleet.test`;
    await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,$5,$6)", [`u_${ORG}_${role}`, ORG, emails[role], bcrypt.hashSync("loadtest1234", 4), name, role]);
  }
  const browser = await chromium.launch();
  await Promise.all(Object.keys(emails).map(async role => {
    const a = (await api("POST", "/auth/login", null, { email: emails[role], password: "loadtest1234" })).body;
    const ctx = await context(browser, a);
    const wrong = [];
    await onPages(ctx, ids, async (page, id) => {
      const got = await openSetting(page, `${APP}/app/settings?section=${id}`);
      const allowed = MAIN.ids[id][role], to = lands[id];
      const label = (M.SETTINGS_TABS.find(t => t.id === to.section) || {}).label;
      const right = got.title.startsWith(label) && got.refused === !allowed && !got.trouble.length && (!allowed || (got.setting === to.section && got.tab === to.tab && got.chars > 20));
      if (!right) wrong.push({ id, allowed, ...got });
    }, 2);
    ok(`§2 every old section id opens its own page for ${role === "admin" ? "an admin" : role === "staff" ? "staff" : "a viewer"}, with the same allow or refuse as before`, wrong.length === 0, wrong);
    await ctx.close();
  }));

  // §3 · FIX-84 item 5 (fleet: "No editable timezone anywhere"; it sat under Giving pages). The time zone is on
  // Organization beside the name, in plain names; a new zone says what it changes and is saved only on the second click;
  // changing it and changing it back moves no gift to another day. Main: no Time Zone on Organization, the list read
  // "Eastern · America/New_York", and choosing a zone saved it at once.
  {
    const who = await person(adminTok, "Odalys Brightwater");
    const gid = await give(adminTok, who, { amount: 85, date: "2026-11-30", paymentMethod: "check" });
    const dateOf = async () => ((await q("SELECT date::text AS d FROM gifts WHERE id=$1", [gid]))[0] || {}).d;
    const zoneOf = async () => ((await q("SELECT timezone FROM orgs WHERE id=$1", [ORG]))[0] || {}).timezone;
    const before = await dateOf();
    const a = (await api("POST", "/auth/login", null, { email: emails.admin, password: "loadtest1234" })).body;
    const ctx = await context(browser, a), page = await ctx.newPage();
    const got = await openSetting(page, `${APP}/app/settings?section=org`);
    const card = page.locator("#settings-timezone");
    const shown = await card.isVisible().catch(() => false);
    const label = shown ? await page.locator('[data-testid="tz-select"] option:checked').innerText() : "";
    ok("§3 FIX-84: Organization has the Time Zone card, in plain names", got.setting === "org" && shown && label === "Eastern Time, New York", { got, shown, label });
    let pend = "", held = null, after1 = null, back = null;
    if (shown) {
      await page.locator('[data-testid="tz-select"]').selectOption("America/Chicago");
      pend = await page.locator('[data-testid="tz-pending"]').innerText().catch(() => "");
      held = await zoneOf();
      await page.locator('[data-testid="tz-save"]').click();
      await page.waitForFunction(() => !document.querySelector('[data-testid="tz-pending"]'), null, { timeout: 10000 }).catch(() => {});
      for (let i = 0; i < 20 && (after1 = await zoneOf()) !== "America/Chicago"; i++) await new Promise(r => setTimeout(r, 250));
      await page.locator('[data-testid="tz-select"]').selectOption("America/New_York");
      await page.locator('[data-testid="tz-save"]').click();
      for (let i = 0; i < 20 && (back = await zoneOf()) !== "America/New_York"; i++) await new Promise(r => setTimeout(r, 250));
    }
    ok("§3 FIX-84: before saving it says what changes, dates and when emails go out, and that no gift date or issued receipt moves",
      /Change to Central Time, Chicago\?/.test(pend) && /dates are shown/.test(pend) && /emails/.test(pend) && /every gift keeps the date it has/.test(pend) && /receipts already issued/.test(pend), pend);
    ok("§3 FIX-84: nothing is saved until Change time zone is clicked", held === "America/New_York", held);
    ok("§3 FIX-84: changed, and changed back", after1 === "America/Chicago" && back === "America/New_York", { after1, back });
    ok("§3 FIX-84: the gift is on the day it was, after both changes", !!before && (await dateOf()) === before, { before, now: await dateOf() });
    const giving = await openSetting(page, `${APP}/app/settings?section=giving`);
    ok("§3 FIX-84: and Giving pages no longer has a second one", giving.setting === "giving" && !(await page.locator("#settings-timezone").count()), giving);
    await ctx.close();
  }
  await browser.close();
  await closeDb();
  summary("settings1-sections");
})().catch(e => { console.error(e); process.exit(1); });
