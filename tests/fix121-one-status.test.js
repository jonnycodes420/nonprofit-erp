// tests/fix121-one-status.test.js · FIX-121. ONE STATUS, ONE NAME, AND A WAY BACK.
//
// Guards money totals (a retired campaign leaves every active total and no gift moves), the audit log (a rename and
// a removal are said once, under one name) and what the public can open (an archived page stays closed until Publish).
//
//   §status  a campaign retired inside its own dates reads "retired" everywhere it is listed, and is not in the total,
//            the count, the leading campaign, the sentence at the top or Home's goal. The year's raised doesn't move.
//            Undo puts it all back. With another running, with nothing else running, and inside a bigger campaign.
//   §rename  both rename routes leave one row, "renamed", with both names. The same name again leaves none. A row from
//            before this build reads as a rename that didn't keep the old name, and its filter agrees.
//   §filter  for every kind in the removal registry, its edits and its removals (new rows and old) are one choice.
//            An auction item and its winner, and an ask and a volunteer role, stay two.
//   §back    all three kinds of page: archived is closed, back as a draft is still closed, Publish opens it. A viewer
//            and a staff member are refused.
//   §settings (browser) Settings, Giving pages says the same: an archived page's button and its Edit window both bring
//            it back as a draft, Undo archives it again, and Publish is the step that opens it.
//
// Red on main (a33a6b3): §status read "active" with the money still in the total, §rename logged "created" with no old
// name, §filter offered "campaign" and "campaigns", §back answered Publish on an archived
// volunteer or membership page with "ok" and left it closed, and did the same once it was a draft.
// Red on main (5612963d8): §settings offered "Reactivate", and one press put the page straight back online.
"use strict";
const bcrypt = require("bcryptjs");
const h = require("./helpers");
const { landed } = require("./lib/auditLanded");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");
const { testNow, civilDay } = require("./clock");
const { ok, api, q, login, closeDb, summary, browserLegOrSkip } = h;
const fs = require("fs"), path = require("path");
const { DIST } = require("./lib/dist");
const APP = process.env.APP_URL || "http://localhost:4173";
const PLAY = path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright");

const ORG = "org_fix121", SLUG = "fix121-lantern", PW = "loadtest1234";
const mail = r => `${r}@fix121.local`;
const day = n => civilDay(testNow() + n * 864e5);
const cents = n => Math.round(Number(n || 0) * 100);

async function wipe() {
  const tables = (await q(`SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.table_name);
  for (let pass = 0; pass < 6; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {});
    if (await q("DELETE FROM orgs WHERE id=$1", [ORG]).then(() => true).catch(() => false)) return;
  }
}

async function main() {
  console.log("\nFIX-121 · one status, one name, and a way back\n");
  await wipe();
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,emails_enabled,staff_mail_enabled,stripe_account_id,stripe_connected,stripe_charges_enabled)
           VALUES ($1,'Lantern Hill Arts',$2,1,'active','team','America/New_York',false,false,'acct_fix121',true,true)`, [ORG, SLUG]);
  await q(`INSERT INTO portal_settings (org_id, display_name, contact_email) VALUES ($1,'Lantern Hill Arts','hello@lanternhill.org')`, [ORG]);
  for (const [role, name] of [["admin", "Ada Brook"], ["staff", "Sol Reyes"], ["viewer", "Vic Lane"]])
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,$5,$6)`, ["u_f121_" + role, ORG, mail(role), bcrypt.hashSync(PW, 4), name, role]);
  const tok = await login(mail("admin"), PW), staff = await login(mail("staff"), PW), viewer = await login(mail("viewer"), PW);
  const donor = (await api("POST", "/donors", tok, { name: "Marta Quill", email: "marta@fix121.local" })).body;

  // ── §status ──────────────────────────────────────────────────────────────
  const make = async (name, goalAmount, extra = {}) => (await api("POST", "/fundraising/campaigns", tok, { name, goalAmount, startDate: day(-40), endDate: day(40), ...extra })).body;
  const give = async (c, amount) => { const r = await api("POST", `/donors/${donor.id}/gifts`, tok, { amount, date: day(-1), campaignId: c.id, method: "check" }); if (r.status >= 300) throw new Error("gift: " + JSON.stringify(r.body)); };
  const read = async () => {
    const [goals, over, home] = await Promise.all(["/fundraising/goals", "/fundraising/overview", "/home/annual-goal"].map(p => api("GET", p, tok)));
    const both = [goals, over];
    return { all: both.map(r => r.body.goals), rollups: both.map(r => r.body.rollup), over: over.body, home: home.body,
      of: id => both.map(r => (r.body.goals || []).find(g => g.id === id)), said: JSON.stringify(over.body.pagesDecision || null) };
  };
  const retire = async id => { const r = await api("POST", `/removals/campaign/${id}`, tok, {}); if (r.status !== 200) throw new Error("retire: " + JSON.stringify(r.body)); return r.body; };
  const undo = async r => { const u = await api("POST", "/removals/undo", tok, { undoIds: r.undoIds }); if (u.status !== 200) throw new Error("undo: " + JSON.stringify(u.body)); return u.body; };
  const today = day(0);

  const big = await make("Winter Warmth", 5000, { goalCategory: "annual" }), small = await make("Lantern Walk", 1000);
  await give(big, 700); await give(small, 100);
  const a = await read();
  ok("§status before: two running, the bigger one leads and is Home's goal", a.rollups.every(r => r && r.activeGoalCount === 2 && cents(r.totalRaised) === 80000) && a.over.campaigns?.top?.id === big.id && a.home.goal?.id === big.id, [a.rollups, a.over.campaigns?.top?.id, a.home]);
  const gone = await retire(big.id);
  const b = await read();
  ok("§status retired inside its dates: both lists say so, with the day", b.of(big.id).every(g => g && g.lifecycle === "retired" && g.retiredOn === today), b.of(big.id).map(g => g && [g.lifecycle, g.retiredOn]));
  ok("§status …with no days left and no pace, on the campaign or on the whole", b.of(big.id).every(g => g && g.daysLeft == null && !g.paceState && !g.paceSentence && !g.paceLabel && !g.rolledPaceState && !g.rolledPaceSentence && !g.rolledPaceLabel), b.of(big.id));
  ok("§status …and what it raised still says $700.00", b.of(big.id).every(g => g && cents(g.raised) === 70000), b.of(big.id).map(g => g && g.raised));
  ok("§status it is not in the active total or count", b.rollups.every(r => r && r.activeGoalCount === 1 && cents(r.totalRaised) === 10000 && cents(r.totalGoal) === 100000), b.rollups);
  ok("§status it doesn't lead, and the sentence at the top doesn't name it", b.over.campaigns?.top?.id === small.id && !b.said.includes("Winter Warmth") && b.said.includes("Lantern Walk"), [b.over.campaigns?.top, b.said]);
  ok("§status it is not Home's goal", !b.home.goal && b.home.running.length === 1 && b.home.running[0].id === small.id, b.home);
  ok("§status the year's raised doesn't move by a cent", cents(b.over.period.raised) === 80000 && cents(a.over.period.raised) === 80000, [a.over.period, b.over.period]);
  await assertSurfacesAgree(ORG, { token: tok, label: "after the retire", soft: true }).then(r => ok("§status every surface agrees after the retire", r.ok, r.diffs));

  const goneToo = await retire(small.id), c = await read();
  ok("§status nothing else running: no active total, nothing leads, Home has no goal", c.rollups.every(r => !r) && !c.over.campaigns?.top && !c.home.goal && c.home.running.length === 0, [c.rollups, c.over.campaigns?.top, c.home]);
  ok("§status …and the page asks for the next one", c.said.includes("No campaign with a goal is running today"), c.said);
  await undo(goneToo); await undo(gone);
  const d = await read();
  ok("§status Undo puts both back as they were", JSON.stringify(d.rollups) === JSON.stringify(a.rollups) && d.over.campaigns?.top?.id === big.id && d.home.goal?.id === big.id && d.of(big.id).every((g, i) => g.lifecycle === "active" && !g.retiredOn && g.daysLeft === a.of(big.id)[i].daysLeft), d.rollups);

  const child = await make("Winter Coats", 500, { parentGoalId: big.id }); await give(child, 50);
  const e = await read(), inside = await retire(child.id), f = await read();
  ok("§status one inside a bigger campaign: it reads retired, and the bigger one keeps its money and its status", f.of(child.id).every(g => g.lifecycle === "retired") && f.of(big.id).every((g, i) => g.lifecycle === "active" && cents(g.rolledRaised) === 75000 && g.rolledPaceState === e.of(big.id)[i].rolledPaceState), f.of(big.id).map(g => [g.lifecycle, g.rolledRaised]));
  ok("§status …and the active total still has it", JSON.stringify(f.rollups) === JSON.stringify(e.rollups), [e.rollups, f.rollups]);
  await undo(inside);

  // ── §rename ──────────────────────────────────────────────────────────────
  const log = async qs => (await api("GET", `/audit/log?limit=500&${qs}`, tok)).body;
  const rowsOf = id => q(`SELECT action, entity_type, before_fields, after_fields FROM fin_audit_log WHERE org_id=$1 AND request_path LIKE $2`, [ORG, `%/${id}/rename`]);
  const tpl = (await api("POST", "/email-templates", tok, { starterKey: "thank_you" })).body.template;
  for (const [path, id, was, now, noun] of [["campaigns", small.id, "Lantern Walk", "Lantern Stroll", "campaign"], ["email-templates", tpl.id, tpl.name, "May note", "email template"]]) {
    const r = await api("POST", `/${path}/${id}/rename`, tok, { name: now });
    await landed(q, `SELECT COUNT(*)::int AS n FROM fin_audit_log WHERE org_id=$1 AND request_path LIKE $2`, [ORG, `%/${id}/rename`]);
    const again = await api("POST", `/${path}/${id}/rename`, tok, { name: now });
    await new Promise(z => setTimeout(z, 300));
    const got = await rowsOf(id), shown = (await log(`record=${id}&action=renamed`)).rows || [];
    ok(`§rename ${path}: one row, renamed, and the same name again leaves none`, r.status === 200 && again.status === 200 && got.length === 1 && got[0].action === "renamed", got);
    ok(`§rename ${path}: the line has both names`, shown.length === 1 && shown[0].description === `Renamed the ${noun} "${was}" to "${now}".`, shown.map(x => x.description));
  }
  await q(`INSERT INTO fin_audit_log (id,org_id,user_id,user_name,actor_kind,action,entity_type,entity_id,entity_label,changes,request_method,request_path,status_code)
           VALUES ('al_f121_old',$1,'u_f121_admin','Ada Brook','user','created','campaign','cmp_f121_old','Warm Winter','{}'::jsonb,'POST','/campaigns/cmp_f121_old/rename',200)`, [ORG]);
  const old = (await log("record=cmp_f121_old&action=renamed")).rows || [], asCreated = (await log("record=cmp_f121_old&action=created")).rows || [];
  ok("§rename a row from before says it was a rename and that the old name wasn't kept", old.length === 1 && old[0].action === "renamed" && old[0].description === "Renamed a campaign to Warm Winter. The old name wasn't kept.", old);
  ok("§rename …and the filter agrees: it is under renamed, not created", asCreated.length === 0 && (await log("record=cmp_f121_old")).facets.actions.includes("renamed"), asCreated);

  // ── §filter ──────────────────────────────────────────────────────────────
  const { KINDS } = require("../server/removal/removal");
  const { nameForKind } = require("../server/shared/auditNames");
  const { describeRoute } = require("../server/shared/auditTrail");
  // The route a person edits (or, for the few with no edit, adds) each kind by.
  const EDIT = { ticket_type: "/event-levels/:id", sponsor_level: "/event-levels/:id", guest: "/events/:id/attendees/:attendeeId", waitlist: "/events/:id/waitlist", table: "/events/:id/tables/:tableId",
    auction_item: "/auction-items/:id", auction_winner: "/auction-items/:id/winner", p2p_page: "/peer-fundraisers/:id", p2p_team: "/p2p-teams/:id", membership_level: "/membership-levels/:id",
    volunteer_role: "/volunteer-hub/opportunities/:id", shift: "/volunteer-hub/slots/:id", volunteer_signup: "/volunteer-hub/signups/:id", volunteer_hours: "/volunteer-shifts/:id", group: "/groups/:id",
    saved_block: "/email-saved-blocks/:id", saved_report: "/saved-reports/:id", fund: "/finance/funds/:id", campaign: "/fundraising/campaigns/:id", tag: "/tags/:id", giving_page: "/giving-pages/:id",
    volunteer_page: "/giving-pages/:id", grant: "/grants/:id", transaction: "/finance/transactions/:id", opportunity: "/opportunities/:id", program: "/programs/:id", journey: "/journeys/:id" };
  const put = (id, type, path, label = null) => q(`INSERT INTO fin_audit_log (id,org_id,user_id,user_name,actor_kind,action,entity_type,entity_id,entity_label,changes,request_method,request_path,status_code)
    VALUES ($1,$2,'u_f121_admin','Ada Brook','user','updated',$3,$1,$5,'{}'::jsonb,'POST',$4,200)`, [id, ORG, type, path, label]);
  const wrong = [];
  for (const kind of Object.keys(KINDS)) {
    if (!EDIT[kind]) { wrong.push(`${kind}: this suite doesn't know how it is edited`); continue; }
    const winner = kind === "auction_winner", path = EDIT[kind].replace(/:\w+/g, "x1"), name = nameForKind(kind);
    await put(`al_${kind}_edit`, describeRoute("PUT", EDIT[kind]).entity, path);                       // an edit, as its route logs it
    await put(`al_${kind}_new`, name, `/removals/${kind}/x1`);                                         // a removal, as it is logged now
    await put(`al_${kind}_old`, KINDS[kind].table, `/removals/${kind}/x1`, winner ? "Winner: Marta Quill" : null);   // as it was logged before
    await put(`al_${kind}_undo`, kind, "/removals/undo");                                              // an old Undo
    const under = async t => ((await log(`entityType=${encodeURIComponent(t)}`)).rows || []).map(r => r.id);
    const now = await under(name), before = await under(KINDS[kind].table), want = ["edit", "new", "old", "undo"].map(s => `al_${kind}_${s}`);
    if (!want.every(id => now.includes(id))) wrong.push(`${kind}: "${name}" misses ${want.filter(id => !now.includes(id))}`);
    if (!winner && !want.every(id => before.includes(id))) wrong.push(`${kind}: an old link to "${KINDS[kind].table}" misses rows`);
  }
  ok("§filter every kind's edits, removals and undos, old and new, come back under its one name", wrong.length === 0, wrong);
  await put("al_ask", "opportunity", "/opportunities/x1");
  const types = async t => ((await log(`entityType=${encodeURIComponent(t)}`)).rows || []).map(r => r.id);
  const [items, winners, asks, roles] = [await types("auction item"), await types("winner"), await types("opportunity"), await types("volunteer role")];
  ok("§filter two different things never join: an item and its winner, an ask and a volunteer role", !items.some(i => i.startsWith("al_auction_winner")) && !winners.some(i => i.startsWith("al_auction_item")) && asks.includes("al_ask") && !roles.includes("al_ask") && !asks.some(i => i.startsWith("al_volunteer_role")), { items, winners, asks, roles });
  const choices = (await log("record=al_ask")).facets.entityTypes, tables = [...new Set(Object.values(KINDS).map(k => k.table.replace(/_/g, " ")))].filter(t => choices.includes(t));
  ok("§filter the choices offer one name each, and no table's", choices.includes("campaign") && tables.length === 0, { choices, tables });
  const csv = await fetch(`${h.BASE || process.env.BASE || "http://localhost:5601"}/audit/log.csv?entityType=campaigns`, { headers: { Authorization: "Bearer " + tok } }).then(r => r.text());
  ok("§filter the spreadsheet reads the same names", /renam/i.test(csv) && !/[",]campaigns[",]/.test(csv), csv.slice(0, 300));

  // ── §back ────────────────────────────────────────────────────────────────
  await q(`INSERT INTO membership_levels (id,org_id,name,price,term) VALUES ('ml_f121',$1,'Friend',60,'12_months')`, [ORG]);
  const WORDS = "This page is archived. Bring it back as a draft first.";
  for (const [kind, title, template] of [["give", "Coats for the coast", null], ["volunteer", "Paint the pier", "one_day"], ["membership", "Join the lantern", "story_first"]]) {
    const made = (await api("POST", "/giving-pages", tok, { title, ...(kind === "give" ? {} : { page_kind: kind, template }) })).body;
    const open = async () => { const r = await api("GET", `/org/${SLUG}/${kind === "give" ? "giving" : kind}-page/${made.slug}/public`, null); return r.status === 200 && JSON.stringify(r.body).includes(title); };
    const publish = t => api("POST", `/giving-pages/${made.id}/page/publish`, t, {}), status = (t, s) => api("PUT", `/giving-pages/${made.id}`, t, { status: s });
    const p0 = await publish(tok), was = await open();
    ok(`§back ${kind}: published, the public can open it`, p0.status === 200 && was, [p0.status, p0.body, was]);
    await status(tok, "archived");
    const no = await publish(tok);
    ok(`§back ${kind}: archived is closed, and Publish says what to do first`, no.status === 409 && no.body.sentence === WORDS && !(await open()), [no.status, no.body]);
    const [v, s] = [await status(viewer, "draft"), await status(staff, "draft")];
    ok(`§back ${kind}: a viewer and a staff member are refused`, v.status === 403 && s.status === 403, [v.status, s.status]);
    const back = await status(tok, "draft");
    ok(`§back ${kind}: back as a draft, the public still can't open it`, back.status === 200 && back.body.status === "draft" && !(await open()), back.body);
    const p1 = await publish(tok);
    ok(`§back ${kind}: Publish opens it`, p1.status === 200 && (await open()), p1.body);
  }
  await settingsLeg(tok);
}

// ── §settings ──────────────────────────────────────────────────────────────
async function settingsLeg(tok) {
  let chromium = null; try { ({ chromium } = require(PLAY)); } catch { /* said below */ }
  const why = !chromium ? "(playwright is not installed at " + PLAY + ")" : !fs.existsSync(path.join(DIST, "index.html")) && !fs.existsSync(path.join(DIST, "app.html")) ? "(no client dist at " + DIST + ")" : null;
  if (browserLegOrSkip(why, "(browser leg)")) return;
  const title = "Boots for the boardwalk";
  const made = (await api("POST", "/giving-pages", tok, { title })).body;
  const set = s => api("PUT", `/giving-pages/${made.id}`, tok, { status: s });
  const saved = async () => (await q("SELECT status FROM giving_pages WHERE id=$1", [made.id]))[0].status;
  const open = async () => (await api("GET", `/org/${SLUG}/giving-page/${made.slug}/public`, null)).status === 200;
  await api("POST", `/giving-pages/${made.id}/page/publish`, tok, {});
  await set("archived");
  const lg = (await api("POST", "/auth/login", null, { email: mail("admin"), password: PW })).body;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); }, [lg.token, JSON.stringify(lg.user), JSON.stringify(lg.org)]);
    const visit = () => page.goto(APP + "/app/settings?section=giving", { waitUntil: "networkidle", timeout: 60000 });
    const step = page.locator('[data-testid="page-status-step"]'), words = () => mine().innerText({ timeout: 20000 });
    const mine = () => page.locator("div").filter({ has: page.getByText(title, { exact: true }) }).filter({ has: step }).last().locator('[data-testid="page-status-step"]');
    const press = async () => { const put = page.waitForResponse(r => r.request().method() === "PUT" && r.url().includes(made.id), { timeout: 20000 }); await mine().click(); await put; };
    const says = w => mine().filter({ hasText: w }).waitFor({ timeout: 10000 }).then(() => true, () => false);
    await visit();
    const first = await words();
    await press();
    ok("§settings an archived page comes back as a draft, closed to the public until Publish", first === "Bring back as a draft" && (await saved()) === "draft" && !(await open()) && await says("Publish"), [first, await saved(), await open()]);
    await page.getByRole("button", { name: "Undo" }).first().click({ timeout: 10000 }).catch(() => {});
    ok("§settings Undo archives it again", await says("Bring back as a draft") && (await saved()) === "archived", await saved());
    // the Edit window's own box follows the same rule
    await page.locator("div").filter({ has: page.getByText(title, { exact: true }) }).filter({ has: step }).last().getByRole("button", { name: "Edit", exact: true }).click();
    const box = page.locator("label", { hasText: "Archived" }).locator("input");
    await box.uncheck({ timeout: 10000 });
    const put = page.waitForResponse(r => r.request().method() === "PUT" && r.url().includes(made.id), { timeout: 20000 });
    await page.getByRole("button", { name: /^Save/ }).last().click();
    await put;
    ok("§settings unticking Archived in the Edit window brings it back as a draft too", (await saved()) === "draft" && !(await open()), [await saved(), await open()]);
    await visit();
    await press();
    ok("§settings Publish opens it", (await saved()) === "active" && (await open()) && await says("Archive"), [await saved(), await open()]);
    const off = await page.evaluate(() => [...document.querySelectorAll('[data-testid="page-remove"],[data-testid="page-status-step"]')].filter(b => b.getBoundingClientRect().right > innerWidth).length);
    ok("§settings on a phone every button is inside the screen", off === 0, off);
  } finally { await browser.close(); }
}

main().catch(e => { console.error(e); ok("the suite ran to the end", false, e.message); })
  .finally(async () => { await wipe().catch(() => {}); await closeDb(); summary(); });
