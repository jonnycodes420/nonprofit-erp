// tests/flows18.test.js · FLOWS-18 (lead-2026-11-17). The build's one new suite: it guards money
// (who is counted a donor, what a giving page says about its end) and donor email (what a starter
// and a draft say to a donor).
//
// §1 Days left (W-1117-Atlas-01X). One function, shared/numbers/endsOn.js, in the org's day: Dec 31
//    read on Nov 17 is 44 days, on Dec 31 itself "Last day" (never "Ended"), on Jan 1 "Ended"; a
//    leap day; an evening in the org's zone that is already tomorrow in UTC. The campaign list
//    reads it (a campaign ending today is Active, "Last day"), and no surface keeps its own count.
// §2 Starters (W-1116-Fundraising-15X). Every starter and template names only fields its engine
//    fills; the Thank-you starter, previewed for a person whose newest row is a refund, shows their
//    last real gift and no "{{".
// §3 Givers are donors (W-1117-Fundraising-01). A giver typed organisation only (Meridian's shape) is
//    on the Donors tab, found by a Donors search, Donor on their profile, in the portfolio file, and
//    assertSurfacesAgree's giversAreDonors check holds.
// §4 Peer-to-peer teams (W-1117-Volunteers-30). A row's team is the team card's own: a row never
//    names a team its card does not count, in the payload or on the first paint.
// §5 The morning email (W-1117-Volunteers-19). Every sentence reads shared/morningEmailState.js; Tasks
//    says it is off (with the link) when it is, and when the org's staff mail is off, and the hour
//    when it is on.
// §6 Draft an email (W-1113-Donors-26). The template opens with the About note's detail; the model is
//    told to use it, not "for tone only"; a model draft without it is not used.
//
// PROVEN ABLE TO FAIL (each planted, each red, then put back):
//   · endsOn reading a Dec 31 end as the end of the year before (`end.slice(5) === "12-31"` → ended)
//     → §1 Dec 31 in November red.
//   · the Thank-you starter back on {{gift_amount}} → §2 "every starter" and the refund preview red.
//   · groups.js role=donor back on PT.typeSql("donor") → §3 Donors search, counts and truth check red.
//   · the row's team read from the row before it in PeerToPeer.jsx → §4 first paint red.
//   · Tasks' line hard-coded "Your morning email lists these…" → §5 off/staff_mail_off red.
//   · draftTemplate without the About line → §6 template red.
"use strict";
const fs = require("fs");
const path = require("path");
const { ok, summary, api, q, closeDb, browserLegOrSkip, civilToday, waitFor } = require("./helpers");

const ROOT = path.join(__dirname, "..");
const BASE = process.env.BASE || "http://localhost:5601";
const APP = process.env.APP_URL || "http://localhost:4173";
const PW = path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright");
const { DIST } = require("./lib/dist");
const PASSWORD = "loadtest1234";
const read = p => fs.readFileSync(path.join(ROOT, p), "utf8");
const addDays = require("../shared/numbers/orgTime").addDays;

(async () => {
  console.log("flows18 (FLOWS-18)");
  const run = require("crypto").randomBytes(4).toString("hex");
  const EMAIL = `owner-${run}@flows18.local`;
  const reg = await fetch(BASE + "/auth/register-org", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orgName: `Flows Eighteen Wrenfield Trust ${run}`, userName: "Ottoline Brasher", email: EMAIL, password: PASSWORD, provisioned: true, demoData: false }) });
  const rb = await reg.json();
  if (reg.status !== 201 || !rb.token) throw new Error(`register-org: ${reg.status} ${JSON.stringify(rb).slice(0, 200)}`);
  const tok = rb.token, ORG = rb.org.id, USER = rb.user.id, today = civilToday();
  await q(`UPDATE orgs SET onboarding_complete=1, onboarded_at=NOW() WHERE id=$1`, [ORG]);
  await q(`UPDATE users SET welcomed_at=NOW() WHERE org_id=$1`, [ORG]);
  const person = async (name, extra = {}) => {
    const r = await api("POST", "/donors", tok, { name, email: `${name.split(" ")[0].toLowerCase()}-${run}@flows18.invalid`, ...extra });
    if (!r.body || !r.body.id) throw new Error(`fixture ${name}: ${r.status} ${JSON.stringify(r.body).slice(0, 160)}`);
    return r.body.id;
  };
  const give = async (id, amount, date) => {
    const g = await require("./lib/typedGift").typedGift(api, tok, id, { amount, date, type: "cash", paymentMethod: "Check" });
    const gid = g.body && (g.body.gift ? g.body.gift.id : g.body.id);
    if (!gid) throw new Error(`gift: ${g.status} ${JSON.stringify(g.body).slice(0, 160)}`);
    return gid;
  };

  // ── §1 days left ─────────────────────────────────────────────────────────
  const E = require("../shared/numbers/endsOn");
  const y = Number(today.slice(0, 4));
  const st = (end, t) => { const r = E.endsOn(end, { today: t }); return `${r.state}|${r.daysLeft}|${r.words}`; };
  ok("§1 Dec 31 read on Nov 17 is 44 days left, open (staging: \"0 days left\", \"Ended\")", st("2026-12-31", "2026-11-17") === "open|44|44 days left", st("2026-12-31", "2026-11-17"));
  ok("§1 Dec 31 read on Dec 31 is the last day: \"Last day\", never \"Ended\" or \"0 days left\"", st("2026-12-31", "2026-12-31") === "last_day|0|Last day", st("2026-12-31", "2026-12-31"));
  ok("§1 Dec 31 read on Jan 1 has ended", st("2026-12-31", "2027-01-01") === "ended|0|Ended", st("2026-12-31", "2027-01-01"));
  ok("§1 a leap day: Feb 29, 2028 is 1 day left on Feb 28, the last day on Feb 29, ended on Mar 1",
    st("2028-02-29", "2028-02-28") === "open|1|1 day left" && st("2028-02-29", "2028-02-29") === "last_day|0|Last day" && st("2028-02-29", "2028-03-01").startsWith("ended"),
    [st("2028-02-29", "2028-02-28"), st("2028-02-29", "2028-02-29"), st("2028-02-29", "2028-03-01")]);
  const eve = E.endsOn("2026-12-31", { tz: "America/New_York", at: new Date("2026-12-31T21:00:00-05:00") });
  ok("§1 9pm Eastern on Dec 31 (Jan 1 in UTC) is still the last day, in the org's zone", eve.state === "last_day", eve);
  const evePrev = E.endsOn("2026-12-31", { tz: "America/New_York", at: new Date("2026-12-30T20:00:00-05:00") });
  ok("§1 8pm Eastern on Dec 30 is 1 day left (the old count said Ended from 7pm, by UTC midnight)", evePrev.state === "open" && evePrev.daysLeft === 1, evePrev);
  ok("§1 \"Not open yet\" is never a days-left state: the rule has none", !Object.values(E.endsOn("2026-12-31", { today: "2026-11-17" })).some(v => /not open/i.test(String(v))), null);

  const camp = async (name, endDate, startDate) => {
    const r = await api("POST", "/fundraising/campaigns", tok, { name, goalAmount: 60000, startDate, endDate });
    if (!r.body || !(r.body.id || (r.body.campaign && r.body.campaign.id))) throw new Error(`campaign ${name}: ${r.status} ${JSON.stringify(r.body).slice(0, 160)}`);
    return r.body.id || r.body.campaign.id;
  };
  const cYear = await camp("Year-end Wrenfield", addDays(today, 44), addDays(today, -24));
  const cLast = await camp("Last Light Appeal", today, addDays(today, -30));
  const cGone = await camp("Spring Lanterns", addDays(today, -1), addDays(today, -60));
  const list = await api("GET", "/fundraising/campaigns", tok);
  const goals = (list.body && (list.body.goals || list.body.campaigns)) || (Array.isArray(list.body) ? list.body : []);
  const g = id => goals.find(x => x.id === id) || {};
  ok("§1 the campaign list: a goal 44 days out is Active with 44 days left", g(cYear).lifecycle === "active" && g(cYear).daysLeft === 44 && g(cYear).endsWords === "44 days left", g(cYear));
  ok("§1 the campaign list: a goal ending today is Active, \"Last day\" (main: Ended from 7pm the night before)",
    g(cLast).lifecycle === "active" && g(cLast).endsWords === "Last day", { lifecycle: g(cLast).lifecycle, words: g(cLast).endsWords });
  ok("§1 the campaign list: a goal that ended yesterday is Ended", g(cGone).lifecycle === "ended", g(cGone).lifecycle);
  // DEFINE-1 item 5: an ended campaign shows its result, never a pace (Jarvis: "ended campaigns say Behind pace").
  ok("§1 DEFINE-1 a goal that ended yesterday short of its goal reads its result, never Behind pace",
    g(cGone).paceState === "ended" && /^\$0 of \$60,000, ended /.test(String(g(cGone).paceSentence || "")), { pace: g(cGone).paceState, sentence: g(cGone).paceSentence });
  {
    const P = require("../shared/numbers/pace");
    const w = P.windowDays({ start: "2026-01-01", end: "2026-04-11", today: "2026-02-20" });
    const p = P.paceOf({ raised: 5000, goal: 10000, start: "2026-01-01", end: "2026-04-11", today: "2026-02-20" });
    ok("§1 DEFINE-1 one day count: the badge's share of time is the projection's \"day 51 of 101\", and days left is endsOn's",
      w.day === 51 && w.days === 101 && w.daysLeft === E.endsOn("2026-04-11", { today: "2026-02-20" }).daysLeft && p.window.share === p.math.day / p.math.days, { w, share: p.window && p.window.share });
    const done = P.paceOf({ raised: 8700, goal: 10000, start: "2026-01-01", end: "2026-04-11", today: "2026-05-01" });
    ok("§1 DEFINE-1 ended at 87%: \"Raised 87% of goal\"", done.state === "ended" && done.label === "Raised 87% of goal", done);
    const PS = require("../shared/numbers/pledgeSchedule");
    const sch = PS.scheduleOf({ amount: 1200, dueDate: "2026-09-28", installments: [{ seq: 1, dueDate: "2026-09-01", amount: 300 }, { seq: 2, dueDate: "2027-03-01", amount: 900 }] }, [{ id: "g1", date: "2026-09-02", amount: 300 }]);
    ok("§1 DEFINE-1 a pledge whose installments are paid to date is not overdue (it read \"56d overdue\" off its own due date)",
      PS.overdueOf && PS.overdueOf(sch, "2026-11-23").overdue === false && PS.overdueOf(sch, "2027-03-05").days === 4, PS.overdueOf && PS.overdueOf(sch, "2026-11-23"));
    const A = require("../shared/numbers/anniversary");
    ok("§1 DEFINE-1 a Mar 1 first gift's anniversary is Mar 1 to Mar 4, never Feb 27 or Mar 29",
      A.anniversaryDue("2023-03-01", "2026-03-01").key === "anniversary_year_3" && A.anniversaryDue("2023-03-01", "2026-02-27") === null && A.anniversaryDue("2023-03-01", "2026-03-29") === null, null);
    const DR = require("../shared/numbers/drift");
    ok("§1 DEFINE-1 one rhythm phrase: a 75-day gap is the same words on the rail and under About",
      DR.rhythmPhrase && DR.rhythmPhrase({ cadenceDays: 75 }) === "about every three months" && /drift\.rhythmPhrase\(a\)/.test(read("routes/profileStatus.js")) && /DR\.rhythmPhrase\(aR\)/.test(read("server/donors/routes.js")), null);
    const RF = require("../shared/numbers/refunds");
    ok("§1 DEFINE-1 refunds are said as money returned or gifts refunded, from refunds.js",
      RF.refundWords && RF.refundWords({ cents: 12000, gifts: 1 }) === "$120 returned on 1 gift refunded" && /GIFTS_AFFECTED/.test(read("server/numbers/screenTotals.js")) && /RF\.returnedWords/.test(read("server/reports/giftRows.js")), null);
  }
  const src = ["server/reports/helpers.js", "server/shared/givingPagePayload.js", "server/boot/helpers-8.js", "shared/campaignPage.js", "server/outreach/routes.js", "routes/give.js"];
  const readWhole = f => require("../scripts/lib/readSource").splitText(f);   // SPLIT-3: routes/give.js is read whole, as it was
  const own = src.filter(f => /Math\.(ceil|round)\(\(\s*(new Date|Date\.parse)\([^)]*(end|campaign_end_date)/i.test(readWhole(f)) || !/endsOn/.test(readWhole(f)));
  ok("§1 every days-left surface reads endsOn and keeps no count of its own", own.length === 0, own);
  ok("§1 the client's words come from the server's rule (0 days on an active goal is \"last day\")",
    /daysLeftText\(dl, words = null\)/.test(read("client/src/components/CampaignsList.jsx")) && /if \(dl === 0\) return "last day"/.test(read("client/src/components/CampaignsList.jsx"))
    && /givingPage\.ends\.words/.test(read("client/src/pages/Donate.jsx")), null);

  // ── §2 starters ──────────────────────────────────────────────────────────
  const EB = await import("../shared/emailBlocks.js");
  const ET = await import("../shared/emailTemplates.js");
  const LIB = await import("../shared/emailTemplateLibrary.js");
  const BK = await import("../shared/brandKit.js");
  const tags = s => [...String(s || "").matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)].map(m => m[1]);
  const blockKeys = new Set([...EB.EMAIL_MERGE_FIELDS.map(f => f.key), "first", "org"]);
  const bad = [];
  for (const t of ET.templatesFor({ orgName: "Wrenfield Trust" })) for (const k of tags(t.subject + t.body)) if (!blockKeys.has(k)) bad.push(`campaign starter "${t.key}": {{${k}}}`);
  for (const t of LIB.EMAIL_STARTERS) for (const k of tags(JSON.stringify(t))) if (!blockKeys.has(k) && k !== "tax_language") bad.push(`email template "${t.key}": {{${k}}}`);
  const personKeys = new Set(BK.MERGE_FIELDS.map(f => f.key));
  for (const t of BK.TEMPLATE_KINDS) for (const k of tags(t.subject + t.body)) if (!personKeys.has(k)) bad.push(`letter "${t.kind}": {{${k}}}`);
  ok("§2 every starter, template and letter names only fields its engine fills (staging: {{gift_amount}} in the block editor)", bad.length === 0, bad);
  for (const t of ET.templatesFor({ orgName: "Wrenfield Trust" })) {
    const blocks = LIB.campaignBlocksFromHtml(t.key, t.body);
    const r = EB.renderEmail({ blocks, brand: {}, fields: { first_name: "Silas", last_gift_amount: "$5,801", org_name: "Wrenfield Trust" }, subject: t.subject, mode: "preview" });
    if ((r.problems || []).some(p => /not a field/.test(p)) || /\{\{/.test(r.html || "")) bad.push(`${t.key}: ${(r.problems || []).join(" ")}`);
  }
  ok("§2 each campaign starter, opened as blocks the way New campaign opens it, renders with no unknown field and no \"{{\"", bad.length === 0, bad);
  const old = EB.renderEmail({ blocks: [{ id: "b1", type: "richtext", blocks: [{ type: "p", text: "Thank you for your gift of {{gift_amount}}." }] }], brand: {},
    fields: { first_name: "Silas", last_gift_amount: "$5,801", org_name: "Wrenfield Trust" }, subject: "Thanks", mode: "preview" });
  ok("§2 a draft already saved from the old starter ({{gift_amount}}) reads the last real gift, not the tag",
    /\$5,801/.test(old.html || "") && !/\{\{/.test(old.html || "") && !(old.problems || []).length, old.problems);
  const silas = await person("Silas Wexford-Pryce");
  const g1 = await give(silas, 5801, addDays(today, -40));
  const rf = await api("POST", `/gifts/${g1}/refund`, tok, { amount: 25, date: addDays(today, -2), reason: "Card charged twice for the parking add-on" });
  ok("§2 fixture: a $25 refund is Silas's newest row", rf.status < 300, rf.body);
  const tpls = await api("GET", "/campaigns/templates", tok);
  const ty = ((tpls.body && tpls.body.templates) || []).find(t => t.key === "thank_you");
  const pv = ty ? await api("POST", "/email-preview", tok, { blocks: LIB.campaignBlocksFromHtml("thank_you", ty.body), subject: ty.subject, as: silas, campaign: true }) : { body: {} };
  const pvText = String((pv.body && pv.body.html) || "").replace(/<[^>]+>/g, " ");
  // NUMBERS-9 item 3: the last gift is the gift as it is now, less the $25 refunded on it: $5,776.
  ok("§2 the Thank-you starter previewed for Silas (newest row a refund) names his last real gift, $5,776 after its $25 refund, and no \"{{\"",
    /\$5,776/.test(pvText) && !/\{\{/.test(pv.body && pv.body.html || "") && !/-\$?25|\$-25/.test(pvText) && !((pv.body.problems || []).length),
    { status: pv.status, problems: pv.body && pv.body.problems, text: pvText.replace(/\s+/g, " ").slice(0, 300) });

  // ── §3 givers are donors ─────────────────────────────────────────────────
  const mer = await person("Meridian Halyard Foundation", { kind: "organization" });
  await give(mer, 55000, addDays(today, -90));
  // The staging shape: roles written by an older path, organisation only, with the gift on file.
  await q(`UPDATE donors SET person_types='["organization"]'::jsonb WHERE id=$1`, [mer]);
  const search = await api("GET", `/donors?role=donor&search=${encodeURIComponent("Meridian Halyard")}&roleCounts=1&limit=25`, tok);
  ok("§3 a Donors search finds a $55,000 giver typed organisation only (staging: \"Donors 0\")",
    (search.body.donors || []).some(d => d.id === mer) && search.body.roleCounts && search.body.roleCounts.donors >= 1, { total: search.body.total, rc: search.body.roleCounts });
  const prof = await api("GET", `/donors/${mer}`, tok);
  const types = (prof.body && (prof.body.person_types || (prof.body.donor && prof.body.donor.person_types))) || [];
  // "organization" is not a person type; it reads as Other (shared/personType.js), and Donor is added beside it.
  ok("§3 their profile reads Donor beside their own role, on read", types[0] === "donor" && types.length === 2, types);
  const [stored] = await q(`SELECT person_types FROM donors WHERE id=$1`, [mer]);
  ok("§3 ...and nothing stored changed", JSON.stringify(stored.person_types) === '["organization"]', stored.person_types);
  const po = await api("GET", "/portfolio/officers", tok);
  ok("§3 the portfolio file counts their $55,000, and its sentence says every giver is on the Donors tab",
    po.body && po.body.file && Math.round(po.body.file.allGiving * 100) === Math.round(po.body.file.file.giving * 100) && /everyone who has given is on the Donors tab/.test(po.body.file.sentence || ""),
    po.body && po.body.file && { all: po.body.file.allGiving, file: po.body.file.file, sentence: po.body.file.sentence });
  const { assertSurfacesAgree } = require("./lib/surfacesAgree");
  const sa = await assertSurfacesAgree(ORG, { token: tok, only: ["giversAreDonors"], soft: true, label: "§3" });
  ok("§3 assertSurfacesAgree: the Donors and Contacts counts are the rule's, and no giver's money is off the Donors tab",
    sa.ok && sa.facts && Object.keys(sa.facts).some(k => /the Donors tab: has given/.test(k)), sa.diffs);

  // ── §4 peer-to-peer teams ────────────────────────────────────────────────
  const p1 = await api("POST", "/giving-pages", tok, { title: "Spring Oar Relay", goalAmount: 15000, p2pEnabled: true });
  const p2 = await api("POST", "/giving-pages", tok, { title: "Autumn Lantern Walk", goalAmount: 5000 });
  const P1 = p1.body.id || (p1.body.page && p1.body.page.id), P2 = p2.body.id || (p2.body.page && p2.body.page.id);
  // SAFE-2 item 1: a new page is a Draft until someone publishes it.
  // This org has no Stripe, so Publish would be refused; the fixture makes them live pages directly.
  for (const id of [P1, P2]) await q(`UPDATE giving_pages SET status='active' WHERE id=$1`, [id]);
  const tA = (await api("POST", `/giving-pages/${P1}/teams`, tok, { name: "Quayside Rowers" })).body.id;
  const tB = (await api("POST", `/giving-pages/${P2}/teams`, tok, { name: "Lamplighters" })).body.id;
  const fr = async (name, teamId) => (await api("POST", `/giving-pages/${P1}/fundraisers`, tok, { name, email: `${name.split(" ")[0].toLowerCase()}-${run}@flows18.invalid`, personalGoalAmount: 600, teamId })).body;
  const fa = await fr("Gideon Marlowe-Tate", tA);
  const fb = await fr("Noor Delafield", null);
  const fbId = fb.id || (fb.fundraiser && fb.fundraiser.id);
  // A row whose team is not this campaign's team (moved, or read a moment apart): staging's Noor.
  await q(`UPDATE peer_fundraisers SET team_id=$1 WHERE id=$2`, [tB, fbId]);
  const p2p = (await api("GET", `/giving-pages/${P1}/p2p`, tok)).body;
  const cardOf = id => (p2p.teams || []).find(t => t.id === id);
  const stray = (p2p.fundraisers || []).filter(f => f.teamName && (!cardOf(f.teamId) || cardOf(f.teamId).name !== f.teamName));
  ok("§4 no row names a team its campaign's team cards don't hold (staging: Noor read \"Dockside Paddlers\")", stray.length === 0, stray.map(f => `${f.name}: ${f.teamName}`));
  const unfooted = (p2p.teams || []).filter(t => t.members !== (p2p.fundraisers || []).filter(f => f.teamId === t.id && f.status === "active").length);
  ok("§4 each team card counts exactly the rows that carry its name", unfooted.length === 0 && cardOf(tA) && cardOf(tA).members === 1, (p2p.teams || []).map(t => `${t.name} ${t.members}`));
  void fa;
  // FIX-76 item 5: peer-to-peer admin reads the page's one state, the one Settings' page cards say. While the page is a
  // Draft, admin says Draft (and offers Publish, never a link that leads to "Not live yet"); live, both say the same.
  // Red on main: the p2p read carried no state, and admin showed the public link and Copy link on a Draft.
  const cardsOf = async () => ((await api("GET", "/public-pages/cards?kind=giving", tok)).body.cards || []).find(c => c.id === P1) || {};
  const stateOf = async () => ((await api("GET", `/giving-pages/${P1}/p2p`, tok)).body.page || {}).state || null;
  await q(`UPDATE giving_pages SET status='draft' WHERE id=$1`, [P1]);
  const [draftAdmin, draftCard] = [await stateOf(), await cardsOf()];
  ok("§4 FIX-76 a Draft peer-to-peer campaign reads Draft in admin and in Settings, from the one rule",
    !!draftAdmin && draftAdmin.status === "draft" && draftAdmin.statusWords === "Draft" && draftCard.status === "draft" && draftCard.statusWords === "Draft",
    { admin: draftAdmin, settings: [draftCard.status, draftCard.statusWords] });
  await q(`UPDATE giving_pages SET status='active' WHERE id=$1`, [P1]);
  const [liveAdmin, liveCard] = [await stateOf(), await cardsOf()];
  ok("§4 FIX-76 published, admin and Settings say the same state and the same why",
    !!liveAdmin && liveAdmin.status !== "draft" && liveAdmin.status === liveCard.status && liveAdmin.why === liveCard.why, { admin: liveAdmin, settings: [liveCard.status, liveCard.why] });
  // MONEY-5 item 2: a peer-to-peer campaign is a campaign everywhere, and a Draft one takes fundraisers.
  // Fleet (11 Dec): "'That campaign could not be found.' 10 times tonight … P2P campaigns never appear in
  // the goal campaigns list." Every campaign made from the tab is born a Draft (SAFE-2) and the route read
  // only published pages; and the tab made a page, never a campaign. Red on main: a 404 and no campaign.
  {
    const d = await api("POST", "/giving-pages", tok, { title: "Harbour Lights Swim", goalAmount: 8000, p2pEnabled: true });
    const D = d.body.id;
    const add = await api("POST", `/giving-pages/${D}/fundraisers`, tok, { name: "Ottoline Brack", email: `ottoline-${run}@flows18.invalid`, personalGoalAmount: 400 });
    ok("§MONEY-5 a Draft peer-to-peer campaign takes a fundraiser (staging: \"That campaign could not be found.\")",
      d.body.status === "draft" && add.status === 201, { page: d.body.status, add: add.status, body: add.body });
    const [cmp] = await q(`SELECT c.id, c.name, c.goal_amount FROM campaigns c JOIN giving_pages gp ON gp.campaign_id = c.id WHERE gp.id = $1`, [D]);
    const listed = (await api("GET", "/fundraising/campaigns", tok)).body;
    const rows = Array.isArray(listed) ? listed : (listed && (listed.campaigns || listed.rows)) || [];
    ok("§MONEY-5 the peer-to-peer campaign is a row in the one campaigns list, with its name and goal",
      !!cmp && cmp.name === "Harbour Lights Swim" && Number(cmp.goal_amount) === 8000 && rows.some(r => r.id === cmp.id), { cmp, listed: rows.map(r => r.name) });
    const again = await api("PUT", `/giving-pages/${D}`, tok, { p2pEnabled: true });
    ok("§MONEY-5 saving the page again makes no second campaign", again.status === 200
      && (await q(`SELECT COUNT(*)::int n FROM campaigns WHERE org_id = (SELECT org_id FROM giving_pages WHERE id=$1) AND name='Harbour Lights Swim'`, [D]))[0].n === 1);
    await api("PUT", `/giving-pages/${D}`, tok, { status: "archived" });
    const arch = await api("POST", `/giving-pages/${D}/fundraisers`, tok, { name: "Piet Calloway", email: `piet-${run}@flows18.invalid` });
    ok("§MONEY-5 an archived campaign says it is archived, not that it could not be found", arch.status === 409 && /archived/i.test(arch.body.error || ""), arch.body);
  }

  // SAFE-4 item 3: Turn off peer-to-peer unpublishes its supporter pages and the team cards still foot (0 active);
  // Undo puts every page back and the cards read as before. Red on main: POST /giving-pages/:id/p2p/off is a 404.
  const off = await api("POST", `/giving-pages/${P1}/p2p/off`, tok);
  const p2pOff = (await api("GET", `/giving-pages/${P1}/p2p`, tok)).body;
  const [pgOff] = await q(`SELECT p2p_enabled FROM giving_pages WHERE id=$1`, [P1]);
  ok("§SAFE-4 Turn off: the page is not peer-to-peer, both supporter pages unpublished, every team card counts 0",
    off.status === 200 && off.body.hidden === 2 && pgOff.p2p_enabled === false && (p2pOff.fundraisers || []).every(f => f.status !== "active")
    && (p2pOff.teams || []).every(t => t.members === 0), { off: off.body, teams: (p2pOff.teams || []).map(t => t.members) });
  const back = await api("POST", off.body.undo.path, tok, {});
  const p2pBack = (await api("GET", `/giving-pages/${P1}/p2p`, tok)).body;
  ok("§SAFE-4 Undo: peer-to-peer on again and the team cards read as before", back.status === 200
    && (await q(`SELECT p2p_enabled FROM giving_pages WHERE id=$1`, [P1]))[0].p2p_enabled === true
    && (p2pBack.teams || []).find(t => t.id === tA).members === 1 && (p2pBack.fundraisers || []).filter(f => f.status === "active").length === 2, back.body);

  // ── §5 the morning email ─────────────────────────────────────────────────
  const MS = await import("../shared/morningEmailState.js");
  const onOrg = { onboarded_at: "2026-01-01", staff_mail_enabled: true, timezone: "America/New_York" };
  const sOn = MS.morningEmailState({ morningEmail: true, brief: { hour: 7, days: "weekdays" } }, onOrg);
  const sOff = MS.morningEmailState({ morningEmail: false, brief: { hour: 8 } }, onOrg);
  const sOrg = MS.morningEmailState({ morningEmail: true, brief: { hour: 8 } }, { ...onOrg, staff_mail_enabled: false });
  ok("§5 on: Tasks names her own hour and days", sOn.state === "on" && /7:00 AM/.test(MS.morningEmailSentence(sOn)) && /weekday/.test(MS.morningEmailSentence(sOn)), MS.morningEmailSentence(sOn));
  ok("§5 off: Tasks says it is off, and promises no email", sOff.state === "off" && /is off/.test(MS.morningEmailSentence(sOff)) && !/lists these/.test(MS.morningEmailSentence(sOff)), MS.morningEmailSentence(sOff));
  ok("§5 the org's staff mail off: Tasks says Steward is not sending staff email, whatever her switch says (staging)", sOrg.state === "staff_mail_off" && /not sending staff email/.test(MS.morningEmailSentence(sOrg)), MS.morningEmailSentence(sOrg));
  ok("§5 a next step promises the morning email only when it is on",
    /morning email/.test(MS.morningEmailSentence(sOn, "step")) && !/morning email/.test(MS.morningEmailSentence(sOff, "step")), null);
  const hard = [];
  const walk = d => { for (const n of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, n.name);
    if (n.isDirectory()) { if (!/marketing|node_modules/.test(n.name)) walk(p); continue; }
    if (!/\.(jsx|js)$/.test(n.name)) continue;
    const lines = fs.readFileSync(p, "utf8").split("\n");
    // The code on the line, without a trailing // comment (a comment may say "morning email").
    lines.forEach((l, i) => { const code = l.replace(/\s\/\/ .*$/, "");
      if (/morning email/i.test(code) && !/^\s*(\/\/|\*|\{\/\*)/.test(code) && !/^\s*import /.test(code) && /["'`>]/.test(code)) hard.push(`${path.relative(ROOT, p)}:${i + 1}`); }); } };
  walk(path.join(ROOT, "client/src"));
  // Settings → Your email describes the email itself; everything else must ask the state.
  const allowed = /MyEmail\.jsx|MorningEmailPreview\.jsx|lib\/morningEmail\.js|settingsTabs\.js/;
  const loose = hard.filter(h => !allowed.test(h) && !/morningEmailSentence|mail && mail\.on|mail\.on/.test(fs.readFileSync(path.join(ROOT, h.split(":")[0]), "utf8").split("\n")[Number(h.split(":")[1]) - 1]));
  ok("§5 no screen outside Settings → Your email writes a morning-email sentence of its own", loose.length === 0, loose);

  // ── §6 Draft an email ────────────────────────────────────────────────────
  const DA = await import("../shared/draftAbout.js");
  const AT = await import("../shared/atlas.js");
  const NOTE = "Margaret funds the Harbor Skills Boat because her granddaughter Lily learned to sail on it. She also gave the pottery wheel for the art room.";
  const tpl = DA.draftTemplate({ firstName: "Margaret", opening: "Dear Margaret,", thanks: false,
    fact: "Thank you for your gift of $15,000 on September 14, 2026. It made a real difference here.", aboutThem: NOTE });
  const opening = tpl.body.split(/\n+/).filter(Boolean).slice(1, 4).join(" ");
  ok("§6 the template (AI off) opens with the About note's detail: the Harbor Skills Boat and Lily (staging: a form letter)",
    /Harbor Skills Boat/.test(opening) && /Lily/.test(opening) && DA.opensWithAbout(tpl.body, NOTE, { name: "Margaret Chen" }), tpl.body);
  ok("§6 a form-letter draft with none of it is caught (the model's draft is then not used)",
    !DA.opensWithAbout("Dear Margaret,\nThank you for your gift of $15,000 on September 14, 2026. It made a real difference here.\nWith gratitude,", NOTE, { name: "Margaret Chen" }), null);
  const pr = AT.buildDraftPrompt({ firstName: "Margaret", words: "Draft an email to Margaret Chen", aboutThem: NOTE, facts: ["Giving on record: $15,000 across 1 gifts."] });
  const said = pr.messages[0].content;
  ok("§6 the model is told to open with the note's detail, not \"for tone only\" (why FLOWS-10's draft stayed generic)",
    /Harbor Skills Boat/.test(said) && /first two sentences/.test(said) && !/for tone only|do not quote it/i.test(said), said.slice(0, 400));
  const atl = read("routes/atlas.js");
  ok("§6 Atlas's draft uses draftTemplate and refuses a model draft without the note (routes/atlas.js writeDraft)",
    /DA\.draftTemplate\(/.test(atl) && /DA\.opensWithAbout\(out\.body, aboutThem/.test(atl), null);

  // ── browser legs: §4 first paint, §5 Tasks ───────────────────────────────
  const why = (() => {
    if (!fs.existsSync(path.join(DIST, "assets"))) return "client/dist not built";
    const apiHost = BASE.replace(/^https?:\/\//, "");
    const js = fs.readdirSync(path.join(DIST, "assets")).filter(x => x.endsWith(".js"));
    if (!js.some(x => fs.readFileSync(path.join(DIST, "assets", x), "utf8").includes(apiHost))) return "client/dist not built against the local API";
    try { require(PW); } catch { return "Playwright not found (set PLAYWRIGHT_DIR)"; }
    return null;
  })();
  if (!browserLegOrSkip(why, "(browser legs)")) {
    const lg = await api("POST", "/auth/login", null, { email: EMAIL, password: PASSWORD });
    const { chromium } = require(PW);
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.addInitScript(([tk, u, o]) => { localStorage.setItem("npe_token", tk); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
      [lg.body.token, JSON.stringify(lg.body.user), JSON.stringify(lg.body.org)]);
    const step = async (name, fn) => { try { await fn(); } catch (e) { ok(`${name} ran to the end on the screen`, false, String(e.message || e).split("\n").slice(0, 3).join(" | ")); } };

    await step("§4 Peer-to-peer", async () => {
      await page.goto(`${APP}/app/fundraising?fr=p2p`, { waitUntil: "networkidle", timeout: 60000 });
      await page.locator('[data-testid="p2p-fundraiser-row"]').first().waitFor({ timeout: 20000 });
      const rows = await page.$$eval('[data-testid="p2p-fundraiser-row"]', rs => rs.map(r => ({
        name: (r.querySelector('[data-testid="p2p-fundraiser-open"]') || {}).innerText || "",
        team: (r.querySelector('[data-testid="p2p-fundraiser-team"]') || {}).innerText || "" })));
      const cards = await page.$$eval('[data-testid="p2p-team-row"]', rs => rs.map(r => r.innerText));
      const noor = rows.find(r => /Noor Delafield/.test(r.name)) || {};
      const quay = rows.filter(r => r.team === "Quayside Rowers").length;
      const quayCard = cards.find(c => /Quayside Rowers/.test(c)) || "";
      ok("§4 first paint: Noor's row names no team its cards don't count, and Quayside's card and its rows agree (staging: 4 rows, card 3)",
        !noor.team && quay === 1 && /\b1 fundraiser\b/.test(quayCard), { rows, cards });
    });

    await step("§5 Tasks", async () => {
      const prefs = on => api("PUT", "/me/notification-prefs", tok, { morningEmail: on });
      const line = async () => { await page.goto(`${APP}/app/tasks`, { waitUntil: "networkidle", timeout: 60000 });
        const el = page.locator('[data-testid="tasks-morning-email"]');
        await el.waitFor({ timeout: 20000 });
        return { state: await el.getAttribute("data-state"), text: await el.innerText(), link: await page.locator('[data-testid="tasks-morning-turn-on"]').count() }; };
      await q(`UPDATE orgs SET staff_mail_enabled=true WHERE id=$1`, [ORG]);
      await prefs(false);
      const off = await line();
      ok("§5 Tasks, her morning email off: says so, with Turn it on (staging: \"each morning at 8am\")", off.state === "off" && /is off/.test(off.text) && off.link === 1, off);
      await prefs(true);
      await q(`UPDATE users SET brief_hour=7 WHERE id=$1`, [USER]);
      const on = await line();
      ok("§5 Tasks, on: names her hour (7:00 AM), no link", on.state === "on" && /7:00 AM/.test(on.text) && on.link === 0, on);
      await q(`UPDATE orgs SET staff_mail_enabled=false WHERE id=$1`, [ORG]);
      const orgOff = await line();
      ok("§5 Tasks, the org's staff mail off: says Steward is not sending staff email (her switch on)", orgOff.state === "staff_mail_off" && /not sending staff email/.test(orgOff.text), orgOff);
    });
    await browser.close();
  }

  await closeDb();
  summary();
})().catch(async e => { console.error(e); try { await closeDb(); } catch {} process.exit(1); });
