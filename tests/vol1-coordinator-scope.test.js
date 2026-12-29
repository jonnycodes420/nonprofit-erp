// VOL-1 — THE VOLUNTEER COORDINATOR SEES VOLUNTEERS, NOT GIVING.
//
// The one new test this build earns, and it earns it because the rule is
// SECURITY: a new role exists, and the whole reason it exists is that the
// person holding it must not be able to read donors' giving.
//
// WHAT WOULD MAKE THIS FAIL (the guard-must-be-provable rule):
//   · delete one line from COORDINATOR_SEGMENTS in auth.js  → a route a
//     coordinator needs starts refusing, and §2 goes red;
//   · add a segment outside volunteering to that list       → §3 and §6 go red;
//   · drop `stripGiving` from the roster read               → §4 goes red;
//   · make the gate read `payload.role` (the JWT) rather than the live row
//                                                           → §5 goes red.
//   · take the role out of a staff email's recipients query → §7 goes red;
//   · answer the organization's row as it is stored         → §6 goes red;
//   · say who gives in an application or a file's preview    → §8 goes red;
//   · name a tenth route under /donors, or match one by prefix → §2, §3 go red;
//   · take the role out of the email switches                 → §7 goes red;
//   · keep two reasons in an undone file's answer            → §8 goes red.
// All of them were planted and watched go red before this was trusted.
//
// It is a PURE test of the allowlist plus a live-server check of what a
// coordinator is answered (§6) and which staff emails are written for them
// (§7), so it needs only the scratch stack.
//
//   BASE=http://localhost:5601 node tests/vol1-coordinator-scope.test.js

const assert = require("assert");
const { coordinatorMayReach, VOLUNTEER_COORDINATOR } = require("../server/auth/auth");

const bcrypt = require("bcryptjs");
const { api, login, q, closeDb, SINK_PORT } = require("./helpers");
const { civilDay } = require("./clock");

const BASE = process.env.BASE || "http://localhost:5601";
let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra !== undefined ? " — " + JSON.stringify(extra).slice(0, 300) : "")); }
};

// ── §6 and §7 · FIX-172 · the same boundary, asked of the running server ──
const ORG = "org_vol1scope", PW = "loadtest1234";
const WHO = {
  admin: ["u_vol1s_admin", "vol1s-admin@example.org", "admin"],
  staff: ["u_vol1s_staff", "vol1s-staff@example.org", "staff"],
  coord: ["u_vol1s_coord", "vol1s-coord@example.org", "volunteer_coordinator"],
};
const GIVER = "d_vol1s_giver", BOTH = "d_vol1s_both";   // one only gives, one gives and volunteers
// The two gifts on file and what they add up to, however an answer writes them.
const GIVING = /(?<![\d.])(4,?411|8,?123|12,?534)(?!\d)/;
// The last import's own facts, kept on the organization, and its other income.
const ORG_FACTS = /9,?321\.77|6,?204\.55|Zzfern Importgift|last_import_stats|66,?117|zz_mail_secret|912,?345/;
// Any way an answer says that somebody gives: the key, the count, or the words.
const WHO_GIVES = /"(gives|alsoGives?|giving)":(?!null)|already gives?\b|somebody who gives|have given|"donor"/;
// Where the rows behind an hours figure are read: the same words for everybody, whether or not they give.
const HOURS_FROM = /"source":\{"key":"volunteer-hours","params":\{[^{}]*\}\}/g;
const addDays = (day, n) => { const d = new Date(day + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const textOf = b => (typeof b === "string" ? b : JSON.stringify(b === undefined ? "" : b));

async function wipe() {
  const ids = Object.values(WHO).map(w => w[0]);
  await q(`DELETE FROM user_sessions WHERE user_id = ANY($1)`, [ids]);
  for (const t of ["digest_sends", "calendar_events", "saved_report_sends", "saved_reports", "volunteer_applications", "imports", "volunteer_shifts", "gifts", "donors"]) await q(`DELETE FROM ${t} WHERE org_id = $1`, [ORG]);
  await q(`DELETE FROM users WHERE id = ANY($1)`, [ids]);
}

async function seed() {
  await wipe();
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,plan,subscription_status,org_kind) VALUES ($1,'Zzvireo Garden Trust','vol1-scope',1,'team','active','customer')
           ON CONFLICT (id) DO UPDATE SET plan='team', subscription_status='active', org_kind='customer'`, [ORG]);
  await q(`UPDATE orgs SET last_import_stats=$2, other_income_this_year=66117.25, annual_budget='912345', smtp_pass='zz_mail_secret', smtp_user='zz_mail_secret', onboarded_at=NOW(), staff_mail_enabled=true, emails_enabled=true WHERE id=$1`, [ORG,
    JSON.stringify({ rows: 9, refused: 1, refusedDollars: 6204.55, largestGifts: [{ name: "Zzfern Importgift", dollars: 9321.77, line: 2 }] })]);
  const hash = bcrypt.hashSync(PW, 4);
  for (const [k, [id, email, role]] of Object.entries(WHO)) {
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,notify_weekly,notify_week_in_review,notify_monthly_report,notify_meeting_brief)
             VALUES ($1,$2,$3,$4,$5,$6,true,true,true,true)`, [id, ORG, email, hash, "Vol1 " + k, role]);
  }
  // One gift last week and one last month, so every email's own window has giving in it.
  const today = civilDay(), dow = (new Date(today + "T12:00:00Z").getUTCDay() + 6) % 7;
  const lastWeek = addDays(today, -dow - 5), lastMonth = addDays(today.slice(0, 8) + "01", -10);
  for (const [id, name, types, amt, day] of [[GIVER, "Zzwren Giveronly", ["donor"], "4411.07", lastWeek], [BOTH, "Zzlark Bothroles", ["donor", "volunteer"], "8123.31", lastMonth]]) {
    await q(`INSERT INTO donors (id,org_id,name,email,status,stage,total_giving,gift_count,last_gift_date,person_types,assigned_to,created_by,created_by_name)
             VALUES ($1,$2,$3,$4,'active','cultivate',$5,1,$6,$7,$8,'system:test','test')`, [id, ORG, name, id + "@example.org", amt, day, JSON.stringify(types), WHO.staff[0]]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'cash','system:test','test')`, ["g_" + id, ORG, id, amt, day]);
  }
  // Two people applied to volunteer: one gives, one is new.
  for (const [k, email] of [["giver", GIVER + "@example.org"], ["fresh", "vol1s-fresh@example.org"]])
    await q(`INSERT INTO volunteer_applications (id,org_id,name,email) VALUES ($1,$2,$3,$4)`, ["va_vol1s_" + k, ORG, "Zz Applicant " + k, email]);
  for (const [k, [id]] of Object.entries(WHO))
    await q(`INSERT INTO calendar_events (id,org_id,owner_user_id,provider,provider_event_id,title,starts_at,ends_at,person_ids,created_by)
             VALUES ($1,$2,$3,'google',$1,'Coffee',$4::timestamptz,$4::timestamptz + interval '1 hour',$5,'system:test')`, ["ce_vol1s_" + k, ORG, id, today + "T17:00:00Z", [GIVER]]);
}

async function live() {
  const inv = require("./lib/routeInventoryFile").load().routes;
  await seed();
  const tok = {};
  for (const k of Object.keys(WHO)) tok[k] = await login(WHO[k][1], PW);

  // ── §6 · no answer to a coordinator carries giving ──────────────────────
  const fill = (p, id) => String(p).replace(/:\w+(\([^)]*\))?\??/g, id);
  const paths = new Set();
  for (const r of inv.filter(r => r.method === "GET" && !/[*(]/.test(r.path)))
    for (const id of [GIVER, BOTH]) if (coordinatorMayReach(fill(r.path, id))) paths.add(fill(r.path, id));
  paths.add("/volunteer-hub/people/search?q=zz");
  const carried = [], answered = [], orgFacts = [], whoGives = [];
  for (const p of paths) {
    const r = await api("GET", p, tok.coord);
    if (r.status === 200) answered.push(p);
    const said = textOf(r.body).replace(HOURS_FROM, "");
    if (GIVING.test(said)) carried.push(p);
    if (ORG_FACTS.test(said)) orgFacts.push(p);
    if (r.status === 200 && WHO_GIVES.test(said) && p !== "/volunteer-hub/import/presets") whoGives.push(p);
  }
  ok(`§6 a coordinator is answered on the volunteer screens' reads (${answered.length} of ${paths.size})`,
     answered.length >= 20 && ["/volunteer-hub/roster", "/volunteer-hub/list", "/people/photos", "/me"].every(p => answered.includes(p)), answered);
  ok("§6 none of those answers carries giving", carried.length === 0, carried);
  ok("§6 none carries the last import's facts or the other income", orgFacts.length === 0, orgFacts);
  ok("§6 none says who gives", whoGives.length === 0, whoGives);
  for (const k of ["coord", "staff"]) {
    const signedIn = await api("POST", "/auth/login", null, { email: WHO[k][1], password: PW });
    ok(`§6 the ${k} sign-in answer carries none of the last import's facts`, signedIn.status === 200 && signedIn.body.org.id === ORG && !/Zzfern|last_import_stats|zz_mail_secret|smtp_/.test(textOf(signedIn.body)), signedIn.status);
  }
  const staffOrg = await api("GET", "/org", tok.staff);
  ok("§6 staff's organization keeps its other income (the control)", /66,?117/.test(textOf(staffOrg.body)) && !/last_import_stats/.test(textOf(staffOrg.body)), staffOrg.status);
  for (const k of ["admin", "staff"]) for (const p of ["/org", "/me"]) {
    const r = await api("GET", p, tok[k]);
    ok(`§6 ${k}'s ${p} keeps the yearly budget and never carries the old mail settings`, /912345/.test(textOf(r.body)) && !/zz_mail_secret|"smtp_/.test(textOf(r.body)), r.status);
  }
  // Whatever is planted in the row, a coordinator gets the named fields and nothing else.
  const { orgForBrowser, COORDINATOR_KEEPS } = require("../server/org/orgForBrowser");
  const [row] = await q(`SELECT * FROM orgs WHERE id=$1`, [ORG]);
  const theirs = orgForBrowser({ ...row, a_new_column: "x" }, VOLUNTEER_COORDINATOR), staffs = orgForBrowser({ ...row, a_new_column: "x" }, "staff");
  ok("§6 a coordinator's organization is the named fields only, so a new column isn't theirs", Object.keys(theirs).every(k => COORDINATOR_KEEPS.includes(k)) && theirs.name === row.name && !("a_new_column" in theirs) && "a_new_column" in staffs, Object.keys(theirs));
  const money = COORDINATOR_KEEPS.filter(k => /cents|budget|income|revenue|stripe|billing|receipt|smtp|import|price|goal|failed/.test(k));
  ok("§6 …and none of those fields is about money", money.length === 0, money);
  // Every door that answers with the organization's row goes through the one function.
  for (const f of ["server/org/me.js", "server/org/routes.js", "server/org/switchOrg.js", "server/org/joinOrg.js", "server/billing/signIn.js", "server/billing/orders.js", "server/onboard/orderSignin.js"]) {
    const src = require("fs").readFileSync(require("path").join(__dirname, "..", f), "utf8");
    const bare = src.match(/\borg: (orgs\[0\]|full\b|\{ \.\.\.org,|org \? \{ \.\.\.org,)|res\.json\((orgs\[0\]\)|\{ \.\.\.org,)/g) || [];
    ok(`§6 ${f} answers with orgForBrowser, never the stored row`, /orgForBrowser\(/.test(src) && bare.length === 0, bare);
  }
  const roster = await api("GET", "/volunteer-hub/list", tok.coord);
  ok("§6 the volunteer list still names the volunteer, with their email", /Zzlark Bothroles/.test(textOf(roster.body)) && textOf(roster.body).includes(BOTH + "@example.org"), roster.status);
  const ctl = await api("GET", `/people/${BOTH}`, tok.staff);
  ok("§6 staff keep what they had (the control)", ctl.status === 200, ctl.status);
  for (const [m, p, body] of [["GET", `/people/${BOTH}`], ["PUT", `/people/${BOTH}/roles`, { role: "staff_board", on: true }]]) {
    const r = await api(m, p, tok.coord, body);
    ok(`§6 ${m} ${p} is refused with the role's own sentence`, r.status === 403 && r.body.error === "coordinator_scope" && /volunteers and hours/.test(r.body.message), r.status);
  }

  // FIX-172 · the nine a volunteer's window asks, answered, and with no giving in any of them. Zzlark gives AND volunteers.
  await q(`INSERT INTO donors (id,org_id,name,email,total_giving,gift_count,last_gift_date,person_types,created_by,created_by_name) VALUES ('d_vol1s_new',$1,'Zztern Newhelper','d_vol1s_new@example.org',4411.07,1,$2,'["donor"]','system:test','test')`, [ORG, civilDay()]);
  const asked = [["GET", `/donors/${BOTH}/volunteer-hours`], ["POST", `/donors/${BOTH}/volunteer-hours`, { hours: 2, date: civilDay() }], ["GET", `/donors/${BOTH}/volunteer-hours.csv`], ["GET", `/donors/${BOTH}/volunteer-profile`],
    ["POST", `/donors/d_vol1s_new/make-volunteer`, {}], ["POST", `/donors/${BOTH}/volunteer-link`, {}], ["PATCH", `/donors/d_vol1s_new/volunteer-record`, { hoursPerWeek: 3 }],
    ["POST", `/donors/d_vol1s_new/volunteer-status`, { status: "paused" }], ["POST", `/donors/d_vol1s_new/volunteer-status/undo`, {}], ["POST", `/donors/d_vol1s_new/volunteer-qualifications`, { kind: "skill", name: "Driving" }]];
  for (const [m, p, body] of asked) {
    const r = await api(m, p, tok.coord, body), said = textOf(r.body).replace(HOURS_FROM, "");
    ok(`§6 a coordinator's ${m} ${p.replace(/d_vol1s_\w+/, ":id")} is answered, with no giving in it`, r.status < 300 && !GIVING.test(said) && !WHO_GIVES.test(said), [r.status, (said.match(GIVING) || said.match(WHO_GIVES) || [])[0], said.slice(0, 200)]);
  }
  for (const [m, p] of [["GET", `/donors/${BOTH}`], ["GET", `/donors/${BOTH}/profile`], ["GET", `/donors/${BOTH}/pledges`], ["POST", `/donors/${BOTH}/gifts`]]) {
    const r = await api(m, p, tok.coord);
    ok(`§6 and ${m} ${p.replace(BOTH, ":id")} is still refused`, r.status === 403 && r.body.error === "coordinator_scope", r.status);
  }

  // ── §7 · the staff emails that carry giving aren't written for one ───────
  // Nor can one be turned on. The morning email leaves giving out for them, so it can; turning any of them off always works.
  const cols = { weekly: "notify_weekly", weekInReview: "notify_week_in_review", monthlyReport: "notify_monthly_report", meetingBrief: "notify_meeting_brief", portfolioGifts: "notify_portfolio_gifts", taskAssignments: "notify_task_assignments", stepReminder: "notify_step_reminder" };
  const refusedOn = [];
  for (const [k, col] of Object.entries(cols)) {
    await q(`UPDATE users SET ${col}=false WHERE id=$1`, [WHO.coord[0]]);
    const r = await api("PUT", "/me/notification-prefs", tok.coord, { [k]: true, morningEmail: true });
    const [now] = await q(`SELECT ${col} AS v FROM users WHERE id=$1`, [WHO.coord[0]]);
    if (r.status === 403 && r.body.error === "coordinator_scope" && /volunteers and hours/.test(r.body.message) && now.v === false) refusedOn.push(k);
    await q(`UPDATE users SET ${col}=true WHERE id=$1`, [WHO.coord[0]]);
  }
  ok("§7 the email switches follow the role, and the refusal says why", refusedOn.length === Object.keys(cols).length, refusedOn);
  const am = await api("PUT", "/me/notification-prefs", tok.coord, { morningEmail: true, weekly: false });
  ok("§7 …the morning email can be turned on, and the weekly one off", am.status === 200 && am.body.notifications.morningEmail === true && am.body.notifications.weekly === false, am.body);
  const sOn = await api("PUT", "/me/notification-prefs", tok.staff, { portfolioGifts: true, weekly: true });
  ok("§7 …and staff turn on what they like (the control)", sOn.status === 200 && sOn.body.notifications.portfolioGifts === true, sOn.status);
  await q(`UPDATE users SET notify_weekly=true WHERE id=$1`, [WHO.coord[0]]);
  // Composed only (dryRun): nothing is sent and nothing is reserved. Every one of the three people has all four turned on.
  const today = civilDay();
  const run = (path, body) => api("POST", path, tok.admin, { dryRun: true, ...body }).then(r => r.body);
  const weekly = await run("/nudges/run", { kind: "weekly", force: true, today });
  const morning = await run("/nudges/run", { force: true, today });
  const digests = await run("/digests/run", {});
  const lists = { "weekly email": weekly.sent, "week in review": digests.weekly && digests.weekly.sent,
    "monthly report": digests.monthly && digests.monthly.sent, "meeting brief": morning.meetingBriefs && morning.meetingBriefs.sent };
  for (const [name, sent] of Object.entries(lists)) {
    const to = (sent || []).map(p => p.recipientUserId);
    ok(`§7 the ${name} is written for staff and admins (the control)`, to.includes(WHO.staff[0]) && to.includes(WHO.admin[0]), to);
    ok(`§7 the ${name} is not written for a coordinator`, Array.isArray(sent) && !to.includes(WHO.coord[0]), to);
  }
  ok("§7 the weekly email does carry giving, so the check above means something (the control)", GIVING.test(textOf(weekly.sent)));
  // A weekly saved report goes to its owner: one belongs to staff, one to somebody who is a coordinator now.
  const RB = await import("../shared/reportBuilder.js");
  const def = { ...RB.STANDARD_REPORTS.find(x => x.kind === "builder").definition, entity: "gifts", columns: ["amount", "date"], filters: [], group: null, sort: null };
  const report = {};
  for (const k of ["staff", "coord"]) {
    const made = await api("POST", "/saved-reports", tok.staff, { name: "Zz report " + k, definition: def, schedule: "weekly" });
    const [row] = await q(`UPDATE saved_reports SET owner_id=$1 WHERE org_id=$2 AND name=$3 RETURNING id`, [WHO[k][0], ORG, "Zz report " + k]);
    report[k] = row && row.id;
    ok(`§7 a weekly report owned by ${k} is on file`, made.status < 300 && !!report[k], made.body);
  }
  const mails = [];
  const sink = require("http").createServer((rq, rs) => { let b = ""; rq.on("data", c => (b += c)); rq.on("end", () => { mails.push(b); rs.setHeader("Content-Type", "application/json"); rs.end('{"id":"em_vol1s"}'); }); });
  await new Promise((yes, no) => sink.once("error", no).listen(SINK_PORT, yes));
  const ran = await api("POST", "/saved-reports/run-schedule", tok.admin, {});
  await new Promise(done => sink.close(done));
  const reserved = (await q(`SELECT report_id FROM saved_report_sends WHERE org_id=$1`, [ORG])).map(x => x.report_id);
  ok("§7 the weekly report goes to the staff owner, with the gifts (the control)", ran.body.sent === 1 && mails.some(m => m.includes(WHO.staff[1]) && GIVING.test(m)), ran.body);
  ok("§7 a weekly report isn't sent to an owner who is a coordinator, and its week isn't used up", !mails.some(m => m.includes(WHO.coord[1])) && !reserved.includes(report.coord) && reserved.includes(report.staff), { reserved, ran: ran.body });

  // ── §8 · who gives is not said while adding volunteers ──────────────────
  const file = email => ({ headers: ["Name", "Email", "Date", "Hours"], rows: [{ Name: "Zz Row", Email: email, Date: today, Hours: "2" }] });
  const words = {};
  for (const k of ["coord", "staff"]) {
    const apps = await api("GET", "/volunteer-hub/applications", tok[k]);
    const prev = await api("POST", "/volunteer-hub/import/preview", tok[k], file(BOTH + "@example.org"));
    ok(`§8 ${k} is answered: the applicant on file is named, and the file's match`, /Zzwren Giveronly/.test(textOf(apps.body.applications)) && prev.status === 200 && prev.body.counts.matched === 1 && /already on file/.test(prev.body.matchSentence), prev.status);
    words[k] = { apps: textOf(apps.body.applications), prev: textOf(prev.body) };
  }
  ok("§8 staff are told who gives in both (the control)", WHO_GIVES.test(words.staff.apps) && WHO_GIVES.test(words.staff.prev));
  ok("§8 a coordinator's applications don't say who gives", !WHO_GIVES.test(words.coord.apps), words.coord.apps);
  ok("§8 a coordinator's file preview doesn't say who gives", !WHO_GIVES.test(words.coord.prev), words.coord.prev);
  const yes = await api("POST", "/volunteer-hub/applications/va_vol1s_giver/approve", tok.coord, {});
  ok("§8 approving one says they were on file, and not that they give", yes.status === 200 && /already on file/.test(yes.body.message) && !WHO_GIVES.test(textOf(yes.body)), yes.body);
  // An import undone: one is kept for a gift and one for hours this file didn't write. A coordinator reads the same words for both.
  for (const k of ["coord", "staff"]) {
    const two = { headers: ["Name", "Email", "Date", "Hours"], rows: ["gave", "came"].map(x => ({ Name: `Zz${k} ${x}by`, Email: `vol1s-${k}-${x}@example.org`, Date: today, Hours: "2" })) };
    const imp = await api("POST", "/volunteer-hub/import", tok[k], two);
    const idOf = async x => (await q(`SELECT id FROM donors WHERE org_id=$1 AND email=$2`, [ORG, `vol1s-${k}-${x}@example.org`]))[0].id;
    const gave = await idOf("gave"), came = await idOf("came");
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,25,$4,'cash','system:test','test')`, ["g_vol1s_" + k, ORG, gave, today]);
    await q(`INSERT INTO volunteer_shifts (id,org_id,person_id,date,hours,created_by,created_by_name) VALUES ($1,$2,$3,$4,1,'system:test','test')`, ["vs_vol1s_" + k, ORG, came, today]);
    const undone = await api("POST", `/volunteer-hub/import/${imp.body.importId}/undo`, tok[k], {});
    const why = Object.fromEntries((undone.body.kept || []).map(x => [x.id, x.reason]));
    const [{ n }] = await q(`SELECT COUNT(*)::int AS n FROM donors WHERE id = ANY($1) AND deleted_at IS NULL`, [[gave, came]]);
    ok(`§8 undoing a file keeps both people (${k})`, undone.status === 200 && Object.keys(why).length === 2 && n === 2, undone.body);
    ok(k === "coord" ? "§8 …and a coordinator reads one reason for both, which doesn't say who gives" : "§8 …and staff read which is which (the control)",
      k === "coord" ? why[gave] === "they have something on their record now" && why[gave] === why[came] && !WHO_GIVES.test(textOf(undone.body)) : /given since/.test(why[gave]) && /hours or a shift/.test(why[came]), why);
  }
  await wipe();
}

(async () => {
  console.log("vol1-coordinator-scope");

  // ── §1 · the role has a name, and it is the one the invite writes ───────
  ok("§1 the role value is `volunteer_coordinator`", VOLUNTEER_COORDINATOR === "volunteer_coordinator", VOLUNTEER_COORDINATOR);

  // ── §2 · what a coordinator MUST be able to reach ───────────────────────
  // If any of these start refusing, the role is unusable and this goes red.
  const MUST_REACH = [
    "/health", "/me", "/me/mfa", "/org",
    "/volunteer-hub/roster", "/volunteer-hub/shifts", "/volunteer-hub/opportunities",
    "/volunteer-hub/slots/vsl_1/signups", "/volunteer-hub/credentials", "/volunteer-hub/report",
    "/volunteer-hub/report/export.csv", "/volunteer-hub/kiosk/vsl_1", "/volunteer-hub/checkin",
    "/volunteer-hub/signup-link", "/volunteer-shifts/vs_1", "/volunteer-hours/import",
    "/people/photos",
    // FIX-172: their own account, whichever organization they are in, and what a volunteer's window asks.
    "POST /auth/switch-org", "POST /auth/invite/accept", "POST /auth/logout", "POST /me/password", "PUT /me/profile", "PUT /me/bell-prefs", "POST /me/bell-seen", "POST /perf/page-ready",
    "/donors/d_1/volunteer-hours", "POST /donors/d_1/volunteer-hours", "/donors/d_1/volunteer-hours.csv", "/donors/d_1/volunteer-profile", "POST /donors/d_1/volunteer-link", "POST /donors/d_1/make-volunteer",
    "POST /donors/d_1/volunteer-status", "POST /donors/d_1/volunteer-status/undo", "PATCH /donors/d_1/volunteer-record", "POST /donors/d_1/volunteer-qualifications",
  ];
  const reaches = line => { const [m, p] = line.includes(" ") ? line.split(" ") : ["GET", line]; return coordinatorMayReach(p, m); };
  for (const p of MUST_REACH) ok(`§2 a coordinator may reach ${p}`, reaches(p) === true, p);

  // ── §3 · what a coordinator MUST NOT reach ──────────────────────────────
  // Money, donors, and everything that is somebody else's job. An allowlist
  // means a route added tomorrow is refused by default; these are the ones
  // whose refusal is the POINT.
  const MUST_NOT_REACH = [
    "/donors", "/donors/summaries", "/donors/d_1", "/donors/d_1/plan", "/donors/d_1/gifts",
    "/gifts", "/gifts/g_1", "/grants", "/finance/summary", "/finance/funds", "/reports/major",
    "/pledges", "/campaigns", "/giving-pages", "/billing/create-checkout", "/org/export",
    "/org/export/csv", "/admin/orgs", "/journeys", "/threads", "/dashboard",
    // FIX-172: photos are the only read here that is a coordinator's.
    "/people", "/people/d_1", "/people/d_1/roles", "/people/everyone-breakdown",
    // The near-misses that a sloppy prefix would let through.
    "/donorsomething", "/peopleexport", "/people/photos/d_1", "/volunteers-of-other-things",
    // FIX-172: beside the nine, and beside their own account. The whole path and the method, never the start of one.
    "/donors/d_1/volunteer-hoursx", "/donors/d_1/volunteer-hours/x", "/donors/d_1/x/volunteer-hours", "/donors/volunteer-hours", "DELETE /donors/d_1/volunteer-hours", "/donors/d_1/volunteer-link", "DELETE /donors/d_1", "PATCH /donors/d_1",
    "/me/anything-new", "/auth/switch-org", "PUT /me/phone-alerts", "/groups", "/email-templates", "/public-pages/volunteers",
  ];
  for (const p of MUST_NOT_REACH) ok(`§3 a coordinator is refused ${p}`, reaches(p) === false, p);

  // ── §4 · the roster hands a coordinator no giving ───────────────────────
  // The allowlist lets them READ the roster; this is the other half of the
  // same boundary. A roster carrying `lifetimeGiving` would hand over
  // exactly what the allowlist refused, and the VOL-1 walk caught that the
  // rows were stripped while the SUMMARY SENTENCE still said "and three of
  // them also give" — a count of donors, on a screen that must not have one.
  const health = await fetch(BASE + "/health").then(r => r.json()).catch(() => null);
  if (!health || health.product !== "steward") {
    console.log("  SKIP-REFUSED: no scratch server on " + BASE + " — the live half of this suite cannot run");
    fail++;   // A skip here is a hole in a SECURITY guard. It fails.
  } else {
    const src = require("fs").readFileSync(require("path").join(__dirname, "..", "routes", "volunteer.js"), "utf8");
    ok("§4 the roster read strips giving for a coordinator",
       /stripGiving\(req, people\)/.test(src) && /const stripGiving = \(req, people\)/.test(src));
    ok("§4 …including lifetimeGiving, lastGiftDate and alsoGives, by name",
       /\{ lifetimeGiving, lastGiftDate, alsoGives, \.\.\.rest \}/.test(src));
    ok("§4 …and the roster SENTENCE drops the count of donors too",
       /if \(givers && req\.user\.role !== COORD\)/.test(src));
    ok("§4 …and the `alsoGives` definition is not sent either",
       /req\.user\.role === COORD \? \{\} : \{ alsoGives:/.test(src));
    ok("§4 the givers view refuses the role outright rather than answering empty",
       /This view IS giving[\s\S]{0,400}coordinator_scope/.test(src));
  }

  // ── §5 · the gate reads the LIVE role, never the JWT's ──────────────────
  // A coordinator promoted to admin must gain access on the next request,
  // and an admin demoted to coordinator must lose it on the next request —
  // not in up to seven days, which is what a role baked into the token
  // would mean. requireAuth already overlays the live role for exactly this
  // reason; the gate must sit AFTER that overlay and read `req.user.role`.
  const authSrc = require("fs").readFileSync(require("path").join(__dirname, "..", "server", "auth", "auth.js"), "utf8");
  // ACCESS-1: the live role is the home row's or the membership's (`role`), set on this line.
  const overlayAt = authSrc.indexOf("req.user = { ...payload, role, orgId,");
  const gateAt = authSrc.indexOf("if (req.user.role === VOLUNTEER_COORDINATOR)");
  ok("§5 the gate reads req.user.role (the live row), not payload.role", gateAt > 0 && overlayAt > 0 && gateAt > overlayAt,
     { overlayAt, gateAt });
  ok("§5 …and it refuses with a sentence, never a bare code",
     /coordinator_scope[\s\S]{0,200}message: "Your account covers volunteers and hours\./.test(authSrc));

  if (health && health.product === "steward") await live();

  console.log(`\nvol1-coordinator-scope: ${pass} passed, ${fail} failed`);
  await closeDb();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
