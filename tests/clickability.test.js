// BUILD-12 Parts 1 & 2 — "everything clickable" + "no subtitle blurb" guards.
// Pure Node source analysis (no React runner exists in this repo; verification
// is committed as static assertions over the JSX + the backend route). Run:
//   node tests/clickability.test.js
//
// Part 2 proves: the shared interactive() treatment exists (role=button,
// keyboard-activatable, focus ring) and is applied to the Fundraising goal
// card, all four Overview stat tiles, the leading-campaign card, and the
// recent-gift rows (which deep-link to the donor), plus the Finance Overview
// stat cards / fund rows / monthly rows and the Funds-subtab drill link.
// Part 1 proves: the removed page-subtitle blurbs are gone.

const fs = require("fs");
const path = require("path");
const { readSource } = require("../scripts/lib/readSource");
const read = p => readSource(p);

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.error("  ✗ " + msg); } };
const has = (src, needle) => src.includes(needle);
const count = (src, needle) => src.split(needle).length - 1;

const shared = read("client/src/components/shared.jsx");
// POLISH-3: interactive()'s click and keyboard rules live in lib/rowOpen.js.
const rowOpen = read("client/src/lib/rowOpen.js");
const fund   = read("client/src/components/Fundraising.jsx");
const fin    = read("client/src/components/Finance.jsx");
const reports= read("client/src/components/Reports.jsx");
const grants = read("client/src/components/Grants.jsx");
const comms  = read("client/src/components/Communications.jsx");
const donors = read("client/src/components/Donors.jsx");
const server = read("server.js");

// ── Part 2: shared interactive() treatment ─────────────────────────────────
ok(/export function interactive\(/.test(shared), "shared.jsx exports interactive()");
ok(has(shared, "rowOpenProps(onClick, opts)") && has(rowOpen, '"button"'), "interactive() sets role=button (accessible name/role)");
ok(has(rowOpen, "tabIndex: 0"), "interactive() is keyboard-focusable (tabIndex 0)");
ok(has(rowOpen, '"Enter"') && has(rowOpen, "onKeyDown"), "interactive() activates on Enter/Space");
ok(has(shared, ".click-card:focus-visible"), "GlobalStyles gives .click-card a visible focus ring");
ok(has(shared, ".click-card:hover"), "GlobalStyles gives .click-card a hover wash");

// ── Part 2: Fundraising (the showcase) — everything clickable ───────────────
ok(has(fund, "interactive") && /import .*interactive.* from "\.\/shared"/.test(fund), "Fundraising imports interactive");
// FIX-2 C (Part C: "the ground of every page is cream or white") — the goal
// card and its chips are white now, so they take the light interactive().
ok(has(fund, 'interactive(() => onGoto && onGoto("campaigns"), { label: "View campaigns" })'), "Goal card → Campaigns (light card)");
ok(has(shared, ".click-card-dark:focus-visible"), "dark interactive panels get a focus ring too");
ok(has(shared, ".click-card-dark:hover") && !/click-card-dark:hover\{background/.test(shared), "dark hover keeps the pine gradient (no bg override)");
// StatTile forwards onClick through interactive()
ok(/function StatTile\(\{[^}]*onClick/.test(fund), "StatTile accepts onClick");
ok(/<div \{\.\.\.interactive\(onClick/.test(fund), "StatTile applies interactive(onClick)");
// All four Overview stat tiles route somewhere
ok(count(fund, 'onNavigate && onNavigate("reports")') >= 2, "Raised + Gifts tiles → Reports");
// FUNDRAISING-2: the Active campaigns tile is gone (the roll-up is the one total); Pledges took its place.
ok(has(fund, '<PledgeTile p={pledges} onOpen={() => onGoto && onGoto("pledges")}'), "Pledges tile → Pledges");
ok(has(fund, 'onClick={() => onGoto && onGoto("pages")}'), "Live giving pages tile → Giving Pages");
// Leading campaign card interactive; recent-gift rows deep-link to donor
ok(has(fund, 'interactive(onOpen, { label: `View campaign'), "Leading campaign card → its campaign");
ok(has(fund, 'onNavigate("donors", { selectDonorId: g.donorId })'), "Recent-gift row → donor profile");
// The old dead hidden button is gone
ok(!has(fund, 'style={{ display: "none" }}'), "dead hidden nav button removed");

// backend supplies donorId for the recent-gift deep-link
// (ERASE-2: through the one rule, so an erased person's gift carries no id; the old text matched another route's query)
ok(has(server, '${NUMBERS.giftPerson.PERSON_ID("d", "g.donor_id")} AS donor_id, ${NUMBERS.giftPerson.PERSON_NAME("d")} AS donor_name'), "/fundraising/overview selects g.donor_id, through PERSON_ID");
ok(has(server, "donorId: g.donor_id || null"), "/fundraising/overview returns donorId");

// ── Part 2: Finance app-wide pass ──────────────────────────────────────────
ok(/import \{[^}]*interactive[^}]*\} from "\.\/shared"/.test(fin), "Finance imports interactive");
ok(has(fin, "const gotoTxns = (patch = {}) =>"), "Finance has gotoTxns() drill helper");
ok(has(fin, 'gotoTxns({ type: "income" })') && has(fin, 'gotoTxns({ type: "expense" })'), "Revenue/Expense stat cards drill by type");
ok(/\.map\(\(\[label, value, color, caption, onClick(, basis)?\]\) => \(\s*<div key=\{label\} \{\.\.\.interactive\(onClick/.test(fin), "Finance stat cards are interactive");   // TRUTH-6: a card may carry its basis
ok(has(fin, "gotoTxns({ fund: f.id })"), "Fund rows drill to fund-filtered transactions");
ok(has(fin, "View txns →"), "Funds subtab row exposes a transactions drill link");
ok(has(fin, "View ${m.label} transactions"), "Monthly breakdown rows drill to transactions");

// ── Part 2: app-wide pass — Grants + Communications + Donors ────────────────
ok(/import \{[^}]*interactive[^}]*\} from "\.\/shared"/.test(grants), "Grants imports interactive");
// GRANTS-1: the pipeline moved to GrantBoard.jsx; its stage chips filter the list.
const grantBoard = read("client/src/components/GrantBoard.jsx");
ok(has(grantBoard, "stages: f.stages.includes(s.key) ? f.stages.filter(x => x !== s.key) : [...f.stages, s.key]"), "Grants pipeline stage chips toggle the filter");
ok(has(grantBoard, "(!f.stages.length || f.stages.includes(g.status))"), "Grant list respects the stage filter");
ok(has(grantBoard, 'data-record-link="grant"') && has(grantBoard, "onOpen={() => onOpenGrant(g.id)}"), "Grant names on the board and list open the grant (record links)");
ok(/import \{[^}]*interactive[^}]*\} from "\.\/shared"/.test(comms), "Communications imports interactive");
// FIX-40: Campaigns sent opens the Campaigns subtab filtered to Sent, and the
// best campaign opens its own page (the email as sent and who it went to).
ok(has(comms, 'data-testid="analytics-campaigns-sent" onClick={() => { setCampFilter("sent"); setNav("campaigns"); }}'), "Comms 'Campaigns sent' card → the sent campaigns");
ok(has(comms, 'data-testid="analytics-best" onClick={() => setAsSent(`/campaigns/${bestCampaign.id}/as-sent`)}'), "Comms 'Best campaign' card → the campaign's page");
// Donors entity rows already navigate (pre-existing) — spot-check they carry onSelectDonor.
// FIX-13 Part 6 — a Cmd-click on the row opens a new tab and the name is a real link.
// POLISH-3: the row is interactive() with the donor's href, so Enter opens it too.
ok(has(donors, "interactive(()=>onSelectDonor(d),{row:true,href:donorHref(d.id)"), "Donors TeamView rows open the donor profile");

// ── Part 1: no page-subtitle blurb clutter (removed strings) ────────────────
ok(!has(fund, "sub={narrative}") && !has(fund, "This is your fundraising command center"), "Fundraising subtitle blurb removed");
ok(!has(reports, "Six answers to the questions boards and funders actually ask"), "Reports subtitle blurb removed");
ok(!has(reports, "How much did we raise this period, and from whom?"), "Reports per-report question line removed");
ok(!has(fin, "sub={narrative}") && !has(fin, "You're operating on ${fmtFull"), "Finance headline blurb removed");
// PageTitle for these three renders title only (no sub= prop)
ok(/<HubTitle title="Your fundraising\."/.test(fund), "Fundraising opens on its title, on cream");   // COMMS-4 · HUB-1
// REPORTS-7: the page is called Reports now (its own page, not "Your reports", which is a section on it).
ok(/<PageTitle main="" accent="Reports\." \/>/.test(reports), "Reports PageTitle = title only");
// FIN-1 — Finance is "Your money." now. The assertion is the same one it
// always was (a title with no `sub=` blurb); only the word changed, because
// "finances" is what an accountant calls it and "money" is what everybody
// else does.
ok(/<PageTitle main="Your" accent="money\."\/>/.test(fin.replace(/\n/g, " ")) || fin.includes('<PageTitle main="Your" accent="money."/>'), "Finance PageTitle = title only");
// Part 1 information-not-lost: the one unique number (vs-prior delta) survives
ok(has(fin, "revDeltaCaption"), "Finance vs-prior-period delta surfaced on a stat card caption (not dropped)");

// ── Attribution FIX — Home hero chips are drillable ─────────────────────────
// The four dark-hero chips (Pace · This FY · This week · At risk) route
// through the ONE shared interactive() treatment (dark variant — keyboard
// focus/activation included) to destinations that show the SAME number the
// chip claimed (the count-matches-destination rule; the live agreement
// assertions run in tests/attribution-completeness.test.js Part 6).
const dash = read("client/src/components/Dashboard.jsx");
ok(/const GoalStat=\(\{label,value,valueColor,sub,onClick\}\)/.test(dash), "GoalStat accepts onClick");
ok(has(dash, "interactive(onClick,{label:onClick?`Open ${label}`:undefined})"), "GoalStat routes through interactive() (light card, keyboard-accessible)");
ok(count(dash, 'onClick={()=>onNavigate("fundraising")}/>') >= 2, "Pace chip → Fundraising Overview (both hero branches)");
ok(has(dash, 'onNavigate("reports",{report:"giving-summary",preset:"thisFY",yearMode:"fiscal"})'), "This-FY chip → Reports Giving Summary (current FY, fiscal)");
ok(has(dash, 'onNavigate("reports",{report:"giving-summary",from:tw.start,to:tw.end})'), "This-week chip → Giving Summary filtered to the chip's exact week");
ok(has(dash, "setReengBreakdownOpen(true)"), "At-risk chip opens its donor drill-down");
// BUILD-73 Part 3 — the chip now reads AT RISK and drills into impact.atRiskDonors.
// It used to read "Re-engaged" and drill into impact.reengagedDonors, which on
// the demo rendered "$2M · 610 lapsed donors came back" — a results claim on the
// first screen a prospect sees. See tests/reserved-recovered.test.js.
ok(has(dash, "impact?.atRiskDonors"), "At-risk drill-down lists the donors behind the number");
ok(!/label:"Re-engaged"/.test(dash), "the hero chip no longer claims re-engagement");
// Time Left has no destination — it must stay visibly static (no dead click).
ok(/label="Time Left"[^/]*sub="left to reach this goal"\/>/.test(dash), "Time Left chip stays static (no onClick — no dead click)");
// The Reports deep-link intent is real (App threads it, Reports consumes it).
const appSrc = read("client/src/App.jsx");
ok(has(appSrc, "setReportsIntent"), "App.jsx carries a reports intent");
ok(has(appSrc, "initialReport={reportsIntent?.report}"), "Reports receives initialReport");
ok(has(reports, "initialReport, initialParams"), "Reports consumes initialReport/initialParams");
ok(has(reports, 'initialParams?.from && initialParams?.to) ? "custom"'), "Reports maps a from/to intent onto the custom preset");

// FIX-30: App carries a Communications deep link as `subtab` (App.jsx
// navigateTo → setCommsInitialNav(opts.subtab)). The Dashboard's Sequences
// "Open" sent `section`, which App drops, so it landed on Overview.
// HOW IT WENT RED: on main, the Dashboard's call carried section:"sequences".
const commsCalls = [];
for (const f of fs.readdirSync(path.join(__dirname, "..", "client/src/components")).filter(n => n.endsWith(".jsx"))) {
  const src = read("client/src/components/" + f);
  for (const m of src.matchAll(/(?:onNavigate|navigateTo)\(\s*"communications"\s*,\s*\{([^}]*)\}/g)) commsCalls.push([f, m[1]]);
}
ok(appSrc.includes("setCommsInitialNav(opts?.subtab"), "App reads a Communications deep link from subtab");
ok(commsCalls.length > 0 && commsCalls.every(([, body]) => !/\bsection\s*:/.test(body)), "no link into Communications names a section App drops: " + commsCalls.filter(([, b]) => /\bsection\s*:/.test(b)).map(([f]) => f).join(", "));
ok(has(dash, 'onNavigate("communications",{subtab:"sequences"})') && /nav === "sequences"/.test(comms), "the Dashboard's sequences link opens Sequences");

console.log(`\nclickability.test.js — ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
