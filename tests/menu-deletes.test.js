// tests/menu-deletes.test.js · FIX-87. EVERY DELETE IN A MENU REMOVES THE ROW IT NAMES.
// Guards donor data.
//
// The fleet (23 Dec 2026, twice) chose Delete on "Planned gift indicated" in a profile's menu, read "Deleted the planned
// gift.", reloaded, and the planned gift was still there: the menu deleted the timeline's line about it and nothing else.
//
//   §1 each menu's Delete, pressed on its own row with real clicks; the page is reloaded; the row the menu named is
//      gone from the screen, and its record is deleted or in Trash. Its neighbour of the same kind stays.
//   §2 a line about a record kept elsewhere (an event registration) doesn't offer Delete: it says "Remove this line",
//      and the record is unchanged.
//   §3 a planned gift's Undo puts back both the gift and its line.
//   §4 the menus themselves (static): every menu in client/src that offers a removal is one §1 presses, or shares its
//      one component and route with one it does. A new menu fails until it is added.
//
// HOW IT GOES RED. On main 5340238be: §1 planned gift (the record stays, live), §2 (the menu says Delete), §3.
// Standard scratch stack (tests/README.md). Sends nothing. Fake people only.
"use strict";
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb, browserLegOrSkip } = require("./helpers");
const { dayOffset } = require("./clock");

const APP = process.env.APP_URL || "http://localhost:4173";
const PW = path.join(process.env.PLAYWRIGHT_DIR || path.join(process.env.HOME || "", "steward-qa"), "node_modules/playwright");
const ORG = "org_menudel", ME = "u_menudel", EMAIL = "menudel@test.local", PASS = "loadtest1234";
const SRC = path.join(__dirname, "../client/src");

// Where each menu lives → the §1 case that presses it.
const MENUS = {
  "components/profile/useProfilePipeline.jsx": "a call on the timeline", "components/MajorGifts.jsx": "an ask",
  "components/RecordHistory.jsx": "a call on the timeline", "components/RemoveMenu.jsx": "a group",
  "components/Groups.jsx": "a group", "components/Events.jsx": "a guest", "components/EventsDesk.jsx": "a guest",
  "components/donors/BulkTrash.jsx": "a person, from Donors", "components/profile/ProfileHeader.jsx": "a person, from their profile",
  "components/communications/SendingPanel.jsx": "a mailing draft",
  // RemoveMenu with another kind: one component, one route (POST /removals/:kind), pressed by "a group" and "a guest".
  "components/CampaignsList.jsx": "a group", "components/Finance.jsx": "a group", "components/Auctions.jsx": "a group", "components/Memberships.jsx": "a group",
  "components/VolunteerSchedule.jsx": "a group", "components/Fundraising.jsx": "a group", "components/PeerToPeer.jsx": "a group", "components/events/EventTicketTypes.jsx": "a group",
};
function menusIn(dir = SRC, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) menusIn(p, out);
    else if (/\.jsx$/.test(e.name)) {
      const s = fs.readFileSync(p, "utf8");
      if (/<ItemMenu\b[^]*?onDelete|<RemoveMenu kind|role="menuitem"[^>]*>\s*(?:Delete|Move to trash)|role="menuitem"[^\n]*\n?[^\n]*(?:Delete|Move to trash|deleteLabel|removeLabel)|"Delete donor"/.test(s)) out.push(path.relative(SRC, p).split(path.sep).join("/"));
    }
  }
  return out;
}

async function freshOrg() {
  const cols = await q(`SELECT DISTINCT table_name AS t FROM information_schema.columns WHERE column_name='org_id' AND table_schema='public' AND table_name <> 'audit_log'`);
  for (let pass = 0; pass < 5; pass++) {
    for (const { t } of cols) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,'Alder Menu Trust','alder-menu-trust',1,'active','team','America/New_York')`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Odile Marsh','admin')`, [ME, ORG, EMAIL, bcrypt.hashSync(PASS, 4)]);
  return login(EMAIL, PASS);
}

(async () => {
  // ── §4 · static ──────────────────────────────────────────────────────────
  const found = menusIn();
  ok("§4 every menu that offers a removal is one this suite presses", found.length >= 10 && found.every(f => MENUS[f]), found.filter(f => !MENUS[f]));

  const tok = await freshOrg();
  const today = dayOffset(0);
  const made = async (method, url, body) => {
    const r = await api(method, url, tok, body);
    if (r.status >= 300) ok(`fixture ${method} ${url}`, false, { status: r.status, body: r.body });
    return r.body || {};
  };
  const person = async name => (await made("POST", "/donors", { name, email: name.split(" ")[0].toLowerCase() + "@example.org" })).id;
  const [ada, bram, cleo, devi, eli] = [await person("Ada Quill"), await person("Bram Oduya"), await person("Cleo Varga"), await person("Devi Halloran"), await person("Eli Strand")];
  for (const note of ["Alder call one", "Alder call two"]) await made("POST", `/donors/${ada}/interactions`, { type: "call", note, date: today });
  await made("POST", `/donors/${bram}/planned-gifts`, { type: "bequest", estimated_value: 10000, date_indicated: today });
  const pg = (await q(`SELECT id FROM planned_gifts WHERE org_id=$1`, [ORG]))[0].id;
  const ev = await made("POST", "/events", { name: "Alder Supper", date: today, eventType: "community", description: "A supper." });
  const EV = ev.id || (ev.event && ev.event.id);
  await made("POST", `/events/${EV}/attendees`, { donorIds: [cleo, bram] });
  const guest = async d => ((await q(`SELECT id FROM event_attendees WHERE org_id=$1 AND event_id=$2 AND donor_id=$3`, [ORG, EV, d]))[0] || {}).id;
  const guestCleo = await guest(cleo);
  const group = await made("POST", "/groups", { name: "Alder Readers", kind: "static", type: "static" });
  const GID = group.id || (group.group && group.group.id);
  const ask = await made("POST", `/donors/${ada}/proposals`, { purpose: "Alder wing ask", askAmount: 5000, stage: "asked", expectedClose: dayOffset(60) });
  const ASK = ask.id || (ask.proposal && ask.proposal.id);
  const camp = await made("POST", "/campaigns", { name: "Alder spring note", subject: "Hello", body: "Hi", type: "email" });
  const CID = camp.id || (camp.campaign && camp.campaign.id);

  const why = !fs.existsSync(PW) ? "(playwright is not installed at " + PW + ")" : null;
  if (browserLegOrSkip(why, "(browser leg)")) { await closeDb(); summary(); return; }
  const lg = (await api("POST", "/auth/login", null, { email: EMAIL, password: PASS })).body;
  const { chromium } = require(PW);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); }, [lg.token, JSON.stringify(lg.user), JSON.stringify(lg.org)]);

  const live = async (table, id) => (await q(`SELECT 1 FROM ${table} WHERE org_id=$1 AND id=$2${table === "donors" ? " AND deleted_at IS NULL" : ""}`, [ORG, id])).length;
  const intId = async (d, like) => ((await q(`SELECT id FROM interactions WHERE org_id=$1 AND donor_id=$2 AND note LIKE $3`, [ORG, d, like]))[0] || {}).id;
  const yes = async page => { const b = page.locator("[data-testid=confirm-yes]"); await b.waitFor({ timeout: 4000 }).then(() => b.click()).catch(() => {}); };
  // The ⋯ on the row that holds `text`.
  const itemMenu = async (page, text) => {
    await page.getByText(text).first().locator(`xpath=ancestor::*[.//*[@data-testid="item-menu"]][1]`).locator("[data-testid=item-menu]").first().click();
    const item = page.locator('[role=menu] [role=menuitem]').last();
    const label = (await item.innerText()).trim();
    return { label, press: () => item.click() };
  };
  const rowMore = async (page, text) => {
    const row = page.getByText(text).first().locator(`xpath=ancestor::*[.//*[@data-testid="row-more"]][1]`);
    await row.locator("[data-testid=row-more]").first().click();
    await page.locator("[data-testid=row-remove]").click();
    await yes(page);
  };

  // what, where, the words the row shows, its record, the press, and a neighbour that must stay.
  const CASES = [
    { what: "a call on the timeline", url: `/donors/${ada}`, words: "Alder call one", stays: "Alder call two", table: "interactions", id: await intId(ada, "Alder call one%"),
      press: async p => (await itemMenu(p, "Alder call one")).press() },
    { what: "a planned gift, from the timeline's menu", url: `/donors/${bram}`, words: /Planned gift indicated/, table: "planned_gifts", id: pg,
      press: async p => { await (await itemMenu(p, /Planned gift indicated/)).press(); await yes(p); } },
    { what: "an ask", url: `/app/fundraising?fr=proposals`, words: "Alder wing ask", table: "opportunities", id: ASK,
      press: async p => { await (await itemMenu(p, "Alder wing ask")).press(); await yes(p); } },
    { what: "a guest", url: `/app/events?event=${EV}`, words: "Cleo Varga", stays: "Bram Oduya", table: "event_attendees", id: guestCleo,
      shown: p => p.locator("div:has(> span > [data-testid=row-more])", { hasText: "Cleo Varga" }),   // the add box beside it lists everyone on file
      press: p => rowMore(p, "Cleo Varga") },
    { what: "a group", url: "/app/groups", words: "Alder Readers", table: "audiences", id: GID, press: p => rowMore(p, "Alder Readers") },
    { what: "a mailing draft", url: "/app/communications", words: "Alder spring note", table: "campaigns", id: CID, open: p => p.getByRole("tab", { name: "Sending" }).or(p.getByRole("button", { name: "Sending" })).first().click(),
      press: async p => { await p.getByText("Alder spring note").first().locator(`xpath=ancestor::*[.//*[@data-testid="camp-more"]][1]`).locator("[data-testid=camp-more]").first().click(); await p.locator("[data-testid=camp-delete]").click(); await yes(p); } },
    { what: "a person, from their profile", url: `/donors/${devi}`, after: "/donors", words: "Devi Halloran", stays: "Ada Quill", table: "donors", id: devi,
      press: async p => { await p.getByRole("button", { name: /^More/ }).first().click(); await p.getByText("Delete donor").first().click(); await p.locator("[role=dialog]").getByRole("button", { name: "Move to trash" }).click(); } },
    { what: "a person, from Donors", url: "/donors", words: "Eli Strand", stays: "Ada Quill", table: "donors", id: eli,
      press: async p => { await p.getByText("Eli Strand").first().locator(`xpath=ancestor::*[.//input[@type="checkbox"]][1]`).locator("input[type=checkbox]").first().click();
        await p.click("[data-testid=bulk-more]"); await p.click("[data-testid=bulk-trash]"); await p.click("[data-testid=bulk-trash-go]"); } },
  ];
  ok("§4 …and each named case is one of §1's", Object.values(MENUS).every(w => CASES.some(c => c.what === w)), Object.values(MENUS).filter(w => !CASES.some(c => c.what === w)));

  const run = async c => {
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    page.on("dialog", d => d.accept().catch(() => {}));
    try {
      await page.goto(APP + c.url, { waitUntil: "networkidle", timeout: 60000 });
      if (c.open) await c.open(page);
      const shown = () => (c.shown ? c.shown(page) : page.getByText(c.words));
      await shown().first().waitFor();
      const before = await live(c.table, c.id);
      await c.press(page);
      let now = 1;
      for (let i = 0; i < 40 && now; i++) { await page.waitForTimeout(150); now = await live(c.table, c.id); }
      await page.goto(APP + (c.after || c.url), { waitUntil: "networkidle", timeout: 60000 });
      if (c.open) await c.open(page);
      if (c.stays) await page.getByText(c.stays).first().waitFor();
      await page.waitForTimeout(500);
      const seen = await shown().count();
      now = await live(c.table, c.id);
      ok(`§1 ${c.what}: Delete pressed, page reloaded, it is off the screen and off the record`, before === 1 && seen === 0 && now === 0,
        { onFileBefore: before, stillOnScreen: seen, stillOnFile: now });
    } catch (e) {
      ok(`§1 ${c.what}: the menu's Delete was pressed`, false, String(e.message).split("\n")[0]);
      if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, c.what.replace(/\W+/g, "-") + ".png") }).catch(() => {});
    }
    await page.close();
  };
  // Three at a time; the two that open Donors come last, so neither changes the list another case reads.
  await Promise.all(CASES.slice(0, 3).map(run));
  await Promise.all(CASES.slice(3, 6).map(run));
  await Promise.all(CASES.slice(6).map(run));

  // ── §2 · a line about a record kept elsewhere ─────────────────────────────
  {
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    try {
      await page.goto(`${APP}/donors/${bram}`, { waitUntil: "networkidle", timeout: 60000 });
      const m = await itemMenu(page, "Registered for Alder Supper");
      ok("§2 a registration's line offers \"Remove this line\", never Delete", m.label === "Remove this line", m.label);
      await m.press();
      await page.waitForTimeout(1200);
      ok("§2 …and the registration itself is unchanged", !!(await guest(bram)) && !(await intId(bram, "Registered for Alder Supper%")), { guest: await guest(bram) });
    } catch (e) { ok("§2 the registration's menu opened", false, String(e.message).split("\n")[0]); }
    await page.close();
  }
  await browser.close();

  // ── §3 · Undo ─────────────────────────────────────────────────────────────
  {
    await made("POST", `/donors/${cleo}/planned-gifts`, { type: "bequest", estimated_value: 2500, date_indicated: today });
    const [g] = await q(`SELECT id FROM planned_gifts WHERE org_id=$1 AND donor_id=$2`, [ORG, cleo]);
    const line = await intId(cleo, "Planned gift indicated%");
    const del = await api("DELETE", `/interactions/${line}`, tok);
    const goneBoth = !(await live("planned_gifts", g.id)) && !(await live("interactions", line));
    const back = await api("POST", `/deleted-records/${del.body && del.body.undoId}/restore`, tok);
    ok("§3 a planned gift deleted by its line takes both, and Undo puts both back", del.status === 200 && goneBoth && back.status === 200 && (await live("planned_gifts", g.id)) === 1 && (await live("interactions", line)) === 1,
      { del: del.status, goneBoth, back: back.status, gift: await live("planned_gifts", g.id), line: await live("interactions", line) });
  }
  await closeDb();
  summary();
})().catch(async e => { console.error("SUITE ERROR:", e); try { await closeDb(); } catch { /* closing */ } process.exit(1); });
