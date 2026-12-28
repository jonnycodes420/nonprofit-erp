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
//   · take the role out of a staff email's recipients query → §7 goes red.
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
const { api, login, q, closeDb } = require("./helpers");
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
const addDays = (day, n) => { const d = new Date(day + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const textOf = b => (typeof b === "string" ? b : JSON.stringify(b === undefined ? "" : b));

async function wipe() {
  const ids = Object.values(WHO).map(w => w[0]);
  await q(`DELETE FROM user_sessions WHERE user_id = ANY($1)`, [ids]);
  for (const t of ["digest_sends", "calendar_events", "volunteer_shifts", "gifts", "donors"]) await q(`DELETE FROM ${t} WHERE org_id = $1`, [ORG]);
  await q(`DELETE FROM users WHERE id = ANY($1)`, [ids]);
}

async function seed() {
  await wipe();
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,plan,subscription_status,org_kind) VALUES ($1,'Zzvireo Garden Trust','vol1-scope',1,'team','active','customer')
           ON CONFLICT (id) DO UPDATE SET plan='team', subscription_status='active', org_kind='customer'`, [ORG]);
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
  const carried = [], answered = [];
  for (const p of paths) {
    const r = await api("GET", p, tok.coord);
    if (r.status === 200) answered.push(p);
    if (GIVING.test(textOf(r.body))) carried.push(p);
  }
  ok(`§6 a coordinator is answered on the volunteer screens' reads (${answered.length} of ${paths.size})`,
     answered.length >= 20 && ["/volunteer-hub/roster", "/volunteer-hub/list", "/people/photos", "/me"].every(p => answered.includes(p)), answered);
  ok("§6 none of those answers carries giving", carried.length === 0, carried);
  const roster = await api("GET", "/volunteer-hub/list", tok.coord);
  ok("§6 the volunteer list still names the volunteer, with their email", /Zzlark Bothroles/.test(textOf(roster.body)) && textOf(roster.body).includes(BOTH + "@example.org"), roster.status);
  const ctl = await api("GET", `/people/${BOTH}`, tok.staff);
  ok("§6 staff keep what they had (the control)", ctl.status === 200, ctl.status);
  for (const [m, p, body] of [["GET", `/people/${BOTH}`], ["PUT", `/people/${BOTH}/roles`, { role: "staff_board", on: true }]]) {
    const r = await api(m, p, tok.coord, body);
    ok(`§6 ${m} ${p} is refused with the role's own sentence`, r.status === 403 && r.body.error === "coordinator_scope" && /volunteers and hours/.test(r.body.message), r.status);
  }

  // ── §7 · the staff emails that carry giving aren't written for one ───────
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
  ];
  for (const p of MUST_REACH) ok(`§2 a coordinator may reach ${p}`, coordinatorMayReach(p) === true, p);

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
  ];
  for (const p of MUST_NOT_REACH) ok(`§3 a coordinator is refused ${p}`, coordinatorMayReach(p) === false, p);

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
