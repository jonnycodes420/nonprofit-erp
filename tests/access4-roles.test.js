// tests/access4-roles.test.js · ACCESS-4. STAFF SEES WHAT THE TEAM TABLE SAYS, AND NOTHING MORE.
// guards: INV-8 (docs/INVARIANTS.md)
//
// Boots server.js in-process (as tenant-matrix and access1-roles do) so every
// probe list is generated from the LIVE router: a route added tomorrow is
// probed tomorrow. A made-up org with one person per role in ROLE_CAN, and a
// staff member with the Major gifts tick.
//
//   §1  THE ROUTES: every route of the router, judged by THIS SUITE's own
//       reading of the Team table (written out below, never read from
//       server/auth/roleRules.js): billing is an admin's but for the chrome's two
//       reads; the Major Gifts page is an admin's or a ticked staff member's.
//       Every GET, for each role and with and without the tick, serves or
//       refuses exactly so; every write under a rule refuses those it should
//       (no write is ever sent to a route that might accept it). And no route
//       outside the rules refuses with a rule's error: the rules don't reach
//       past what the table says.
//   §2  THE CHROME: /billing/status and /billing/donor-band carry no price, no
//       records, no band and no card to anyone but an admin.
//   §3  HOME AND THE RAIL: /home/cards and /home/bundle carry the Major gifts
//       card only for an admin or a ticked staff member, and every boot,
//       shell and rail read the app makes is scanned for the pipeline's
//       markers (the asks' names, their total), the plan's price and records.
//   §4  GIVING STRENGTH: no answer to an unticked staff member, a viewer or a
//       coordinator carries a Giving strength key (every param-less GET and
//       every GET naming the fixture's person); the admin's do (the control);
//       a sort by it is refused; the list's columns leave it out.
//   §5  ATLAS: a question about a page the asker can't open is refused in one
//       sentence; the same words from someone who may open it are not.
//   §7  ANSWERS, THEN AND LATER (FIX-232, tests/lib/keptAnswers.js): what a page
//       is closed to is closed when asked about, when acted on by asking, and
//       when a colleague's answer is read afterwards.
//   §6  THE TEAM TABLE'S WORDS: staff's View says billing, everyone's tasks and
//       the Major gifts tick, and staff's Tasks "Everyone" read serves.
//
//   §8  THE SAME WORK, WHEREVER IT IS SHOWN (FIX-253): what an admin keeps for the
//       ticked is theirs on every other surface that shows it, file and kept copy
//       included, and the day the tick goes it goes; and a figure that reads one of
//       those tables says in its declaration who may open it.
//
// HOW IT GOES RED (planted on this branch, see docs/history/ACCESS-4.md):
//   - the Billing leak: "/billing" taken out of roleRules.ruleFor → §1 red
//     (GET /billing/records-gap and every billing write served to staff), §2
//     red (the price and records on staff's /billing/status).
//   - the Home card leak: the Major gifts tick dropped from homeCards.js → §3
//     red (staff's /home/cards and /home/bundle carry the card and the asks).
// On main (766a74a) §1, §2, §3, §4, §5 and §6 are red.
"use strict";
const PORT = Number(process.env.MATRIX_PORT || 5696);
process.env.PORT = String(PORT);
process.env.BASE = `http://localhost:${PORT}`;
process.env.DATABASE_URL = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
if (/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)) process.env.DB_SSL = "disable";
process.env.DISABLE_BACKGROUND_TICKS = "1";
process.env.DISABLE_RATE_LIMIT = "1";
process.env.SESSION_CACHE_TTL_MS = "0";
process.env.JWT_SECRET = process.env.JWT_SECRET || "local-test-secret";
process.env.RESEND_API_KEY = "re_dummy_local";
process.env.RESEND_BASE_URL = `http://localhost:${process.env.SINK_PORT || 5617}`;
process.env.STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || "sk_test_dummy";
process.env.STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
process.env.STEWARD_CREDENTIAL_KEY = process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789";
delete process.env.ANTHROPIC_API_KEY;   // Atlas reads without a model; nothing leaves the machine

// §8 hears every statement a figure sends, so it is put in before the server takes its pool.
let heard = null;
{ const { Client } = require("pg"), send = Client.prototype.query;
  Client.prototype.query = function (c, ...rest) { if (heard) heard.push(typeof c === "string" ? c : (c && c.text) || ""); return send.call(this, c, ...rest); }; }

const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb } = require("./helpers");
const { buildInventory } = require("../scripts/lib/routeInventory");
const { civilDay } = require("./clock");

const ORG = "org_acc4roles";
const PW = "loadtest1234";
// [id, email, role, Major gifts tick]
const U = {
  admin: ["u_acc4r_admin", "acc4r-admin@example.org", "admin", true],
  staff: ["u_acc4r_staff", "acc4r-staff@example.org", "staff", false],
  staffMG: ["u_acc4r_staffmg", "acc4r-staffmg@example.org", "staff", true],
  viewer: ["u_acc4r_viewer", "acc4r-viewer@example.org", "viewer", false],
  coord: ["u_acc4r_coord", "acc4r-coord@example.org", "volunteer_coordinator", false],
};
const PERSON = "d_acc4r_hyla";
// What only the pipeline, the plan and Giving strength carry.
const ASK_NAMES = ["Zzspring ask acc4", "Zzcapital ask acc4"];
const ASK_TOTAL = ["3500000", "35,000", "35000"];
const STRENGTH = /"(generosity|generosity_score|generosity_parts|generosityParts|generosityScore)"\s*:/;

// ── THE INDEPENDENT KEY: THE TEAM TABLE, READ BY HAND ──────────────────────
// Staff: "Every page but billing". The Major gifts tick: "Sees the Major Gifts
// page, Room to give, screening results, prospect briefs and Wealth Scores".
// The app's chrome reads the plan's state on every page; those two reads are
// everyone's.
const CHROME = new Set(["GET /billing/status", "GET /billing/donor-band"]);
const MG_PREFIX = ["/major-gifts", "/top100", "/prospects", "/screening", "/donors/:id/care-plan"];
const MG_EXACT = new Set(["GET /pipeline", "GET /pipeline/officer-activity", "GET /pipeline/stage-top", "POST /pipeline/stage-top", "GET /proposals",
  "GET /portfolio/unassigned-prospects", "GET /portfolio/:officerId", "PUT /portfolio/:officerId/target",
  "GET /donors/:id/room-to-give", "GET /donors/:id/public-filing", "POST /donors/:id/public-filing/refresh",
  "POST /donors/:id/prospect-brief", "DELETE /donors/:id/screening", "GET /care-templates", "POST /care-templates"]);
const under = (p, pre) => p === pre || p.startsWith(pre + "/");
function ruleOf(method, path) {
  const m = method === "HEAD" ? "GET" : method;
  if (under(path, "/billing")) return CHROME.has(`${m} ${path}`) ? "chrome" : "billing";
  if (MG_EXACT.has(`${m} ${path}`) || MG_PREFIX.some(p => under(path, p))) return "majorGifts";
  return null;
}
// May this fixture user open a route under this rule?
function mayOpen(who, rule, path = "") {
  const [, , role, tick] = U[who];
  // VOL-1 and ACCESS-1: a coordinator and a viewer get the plan line the chrome draws, and no other billing read.
  if (role === "volunteer_coordinator" || role === "viewer") {
    if (rule === "chrome" || rule === "billing") return path === "/billing/status";
    if (role === "volunteer_coordinator") return false;
  }
  if (rule === "billing") return role === "admin";
  if (rule === "majorGifts") return role === "admin" || tick;
  return true;
}
const ROLE_ERRORS = new Set(["admin_only", "major_gifts_only"]);
const fill = (p, id) => String(p).replace(/:id\b|:donorId\b/g, id || "x").replace(/:\w+(\([^)]*\))?\??/g, "x").replace(/\*/g, "x");

async function wipe() {
  const ids = Object.values(U).map(u => u[0]);
  await require("./lib/keptAnswers").wipe(q, ORG);
  await q(`DELETE FROM user_sessions WHERE user_id = ANY($1)`, [ids]).catch(() => {});
  for (const t of ["report_schedule_sends", "report_schedules", "saved_dashboards", "audiences", "saved_reports", "care_plans", "interactions", "portfolio_members", "portfolio_lists", "atlas_actions", "voice_memos", "opportunities", "tasks", "donor_scores", "gifts", "recurring_subscriptions"])
    await q(`DELETE FROM ${t} WHERE org_id = $1`, [ORG]).catch(() => {});
  await q(`DELETE FROM donors WHERE org_id = $1`, [ORG]).catch(() => {});
  await q(`DELETE FROM users WHERE id = ANY($1)`, [ids]).catch(() => {});
}

async function seed() {
  await wipe();
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,plan,subscription_status,nav_layout) VALUES ($1,'Zzosprey Reach Arts','acc4-roles',1,'team','active',$2)
           ON CONFLICT (id) DO UPDATE SET nav_layout=EXCLUDED.nav_layout, plan='team', subscription_status='active'`, [ORG, JSON.stringify([{ id: "majorgifts", visible: true }])]);
  await q(`UPDATE orgs SET org_kind='fixture', custom_price_cents=49900 WHERE id=$1`, [ORG]).catch(() => {});
  const hash = bcrypt.hashSync(PW, 8);
  for (const [id, email, role, tick] of Object.values(U))
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,can_major_gifts) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [id, ORG, email, hash, "Acc4 " + id.slice(8), role, tick]);
  const day = civilDay();
  for (const [id, name, amt] of [[PERSON, "Hyla Zzlarkmoor", 12000], ["d_acc4r_marta", "Marta Zzchenoweth", 40000]]) {
    await q(`INSERT INTO donors (id,org_id,name,email,status,stage,total_giving,gift_count,created_by,created_by_name) VALUES ($1,$2,$3,$4,'active','solicit',$5,1,'system:test','ACCESS-4 fixture')`,
      [id, ORG, name, id + "@example.org", amt]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'cash','system:test','ACCESS-4 fixture')`, ["g_" + id, ORG, id, amt, day]);
    await q(`INSERT INTO donor_scores (org_id,donor_id,engagement,generosity,band,parts,created_by) VALUES ($1,$2,55,77,'warm',$3,'system:test')`,
      [ORG, id, JSON.stringify({ engagement: [], generosity: [{ key: "lifetime", points: 24, raw: amt, pct: 80, count: 1 }] })]);
  }
  const close = d => { const t = new Date(day + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };
  await q(`INSERT INTO opportunities (id,org_id,donor_id,name,target_amount,status,proposal_stage,expected_close,officer_id,officer_name,created_by,created_by_name) VALUES
    ('op_acc4r_1',$1,$2,$3,10000,'open','asked',$5,$6,'Acc4 staffmg','system:test','ACCESS-4 fixture'),
    ('op_acc4r_2',$1,'d_acc4r_marta',$4,25000,'open','asked',$7,$6,'Acc4 staffmg','system:test','ACCESS-4 fixture')`,
    [ORG, PERSON, ASK_NAMES[0], ASK_NAMES[1], close(20), U.staffMG[0], close(45)]);
  await q(`INSERT INTO tasks (id,org_id,title,due,priority,type,done,assigned_to,assigned_to_name,created_by,created_by_name) VALUES
    ('t_acc4r_admin',$1,'Zzadmin call the bank',$2,'high','call',0,$3,'Acc4 admin','system:test','ACCESS-4 fixture')`, [ORG, close(3), U.admin[0]]);
}

const refused = r => r.status === 403;
const served = r => r.status !== 401 && r.status !== 403;
const text = b => (typeof b === "string" ? b : JSON.stringify(b || ""));

(async () => {
  console.log("access4-roles (ACCESS-4)");
  const app = require("../server.js");
  await require("./helpers").untilReady();
  await seed();
  const RC = await import("../shared/roleCan.js");
  const inv = buildInventory(app);
  ok(`live router walked: ${inv.length} routes`, inv.length > 300, inv.length);
  ok("the fixture has one person per role in the Team table", Object.keys(RC.ROLE_CAN).every(r => Object.values(U).some(u => u[2] === r)), Object.keys(RC.ROLE_CAN));
  const tok = {};
  for (const k of Object.keys(U)) tok[k] = await login(U[k][1], PW);
  ok("every fixture signed in", Object.values(tok).every(Boolean), Object.keys(tok).filter(k => !tok[k]));

  // ── §1 THE ROUTES ───────────────────────────────────────────────────────
  // Signed-in routes only: a route that answers no one without a session.
  const gets = inv.filter(r => r.method === "GET" && !/[*(]/.test(r.path));
  const ruled = inv.filter(r => ruleOf(r.method, r.path));
  ok(`§1 the router has billing and Major Gifts routes to judge (${ruled.length})`, ruled.filter(r => ruleOf(r.method, r.path) === "billing").length >= 10
    && ruled.filter(r => ruleOf(r.method, r.path) === "majorGifts").length >= 20, ruled.length);
  // A route under a rule that answers someone with no session at all is a public door (a cancel link, a webhook).
  const publicRoute = new Set();
  for (const r of ruled) {
    const anon = await api(r.method, fill(r.path, PERSON), null, r.method === "GET" ? undefined : {});
    if (anon.status !== 401 && anon.status !== 403) publicRoute.add(`${r.method} ${r.path}`);
  }
  ok(`§1 the public doors under the rules are only token links and webhooks (${publicRoute.size})`, [...publicRoute].every(k => /token|webhook/.test(k)), [...publicRoute]);
  for (const who of Object.keys(U)) {
    const wrong = [];
    for (const r of ruled) {
      const rule = ruleOf(r.method, r.path);
      const want = mayOpen(who, rule, r.path);
      if (r.method !== "GET" && want) continue;   // never send junk to a write that would take it
      if (publicRoute.has(`${r.method} ${r.path}`)) continue;   // a token link or a provider's push: no session, not the Team table's
      const res = await api(r.method, fill(r.path, PERSON), tok[who], r.method === "GET" ? undefined : {});
      if (want ? !served(res) : !refused(res)) wrong.push(`${r.method} ${r.path} → ${res.status} (${want ? "should serve" : "should refuse"})`);
    }
    ok(`§1 ${who}: every billing and Major Gifts route serves or refuses as the Team table says`, wrong.length === 0, wrong.slice(0, 15));
  }
  // The rules reach no further: no GET outside them refuses an unticked staff member with a rule's error.
  const over = [];
  for (const r of gets.filter(r => !ruleOf(r.method, r.path))) {
    const res = await api("GET", fill(r.path, PERSON), tok.staff);
    if (res.status === 403 && res.body && ROLE_ERRORS.has(res.body.error)) over.push(`GET ${r.path} → ${res.body.error}`);
  }
  ok(`§1 no route outside billing and the Major Gifts page refuses staff with a rule's error (${gets.length} GETs)`, over.length === 0, over.slice(0, 15));
  const refusal = await api("GET", "/pipeline", tok.staff);
  ok("§1 a refusal says why in a sentence", refusal.status === 403 && /Major gifts permission/.test(String(refusal.body && refusal.body.message)), refusal.body);

  // ── §2 THE CHROME ───────────────────────────────────────────────────────
  const PLAN_KEYS = ["records", "priceUsd", "monthlyUsd", "usage", "band", "cardLast4", "customPrice", "signedAt"];
  for (const who of ["staff", "staffMG", "viewer", "coord"]) {
    const s = await api("GET", "/billing/status", tok[who]);
    const carried = PLAN_KEYS.filter(k => s.body && k in s.body);
    ok(`§2 ${who}'s /billing/status carries the banners' state and no price, records, band or card`, s.status === 200 && s.body.accessState && carried.length === 0, { status: s.status, carried });
  }
  const sa = await api("GET", "/billing/status", tok.admin);
  ok("§2 the admin's /billing/status carries the plan (the control)", sa.status === 200 && "records" in sa.body && "usage" in sa.body, Object.keys(sa.body || {}));
  const band = await api("GET", "/billing/donor-band", tok.staff);
  ok("§2 staff's /billing/donor-band carries no band and no notice", band.status === 200 && !("band" in band.body) && !("notice" in band.body), band.body);

  // ── §3 HOME AND THE RAIL ────────────────────────────────────────────────
  const HR = await import("../client/src/lib/homeReads.js");
  const reads = [...new Set([...HR.BOOT_READS, ...HR.SHELL_READS, ...HR.RAIL_READS, "/home/five"])];
  for (const who of ["admin", "staffMG", "staff", "viewer"]) {
    const cards = await api("GET", "/home/cards", tok[who]);
    const has = !!(cards.body && cards.body.major);
    const want = mayOpen(who, "majorGifts");
    ok(`§3 ${who}'s /home/cards ${want ? "carries" : "leaves out"} the Major gifts card`, cards.status === 200 && has === want, { status: cards.status, major: cards.body && cards.body.major && cards.body.major.open });
    const bundle = await api("GET", HR.bundlePath(reads), tok[who]);
    const body = text(bundle.body);
    const asks = ASK_NAMES.filter(n => body.includes(n));
    const total = ASK_TOTAL.filter(n => body.includes(n));
    if (want) ok(`§3 ${who}'s Home bundle carries the asks' total (the control)`, total.length > 0, { total });
    else ok(`§3 ${who}'s boot, shell and rail reads carry no ask, no asks' total and no plan price`, bundle.status === 200 && !asks.length && !total.length && !/"(priceUsd|monthlyUsd)"/.test(body),
      { status: bundle.status, asks, total });
  }

  // ── §4 GIVING STRENGTH ──────────────────────────────────────────────────
  const scanList = gets.filter(r => !r.path.includes(":") || /^\/donors\/:id(\/[a-z-]+)?$/.test(r.path));
  for (const who of ["staff", "viewer"]) {
    const carried = [];
    for (const r of scanList) {
      const res = await api("GET", fill(r.path, PERSON), tok[who]);
      if (res.status < 300 && STRENGTH.test(text(res.body))) carried.push(`GET ${r.path}`);
    }
    ok(`§4 no answer to ${who} carries Giving strength (${scanList.length} reads)`, carried.length === 0, carried.slice(0, 15));
  }
  const adminScores = await api("GET", `/donors/${PERSON}/scores`, tok.admin);
  ok("§4 the admin's profile scores carry Giving strength (the control)", STRENGTH.test(text(adminScores.body)), adminScores.status);
  const mgScores = await api("GET", `/donors/${PERSON}/scores`, tok.staffMG);
  ok("§4 a ticked staff member's profile scores carry Giving strength", STRENGTH.test(text(mgScores.body)), mgScores.status);
  const staffScores = await api("GET", `/donors/${PERSON}/scores`, tok.staff);
  ok("§4 staff's profile scores keep Engagement", staffScores.status === 200 && staffScores.body.engagement === 55, staffScores.body && staffScores.body.engagement);
  const sorted = await api("GET", "/donors?sort=generosity&dir=desc", tok.staff);
  ok("§4 a sort by Giving strength is refused for staff", refused(sorted), sorted.status);
  const sortedMG = await api("GET", "/donors?sort=generosity&dir=desc", tok.staffMG);
  ok("§4 and served to a ticked staff member", sortedMG.status === 200, sortedMG.status);
  const setup = await api("GET", "/donors/list-setup", tok.staff);
  const fieldKeys = ((setup.body && setup.body.fields) || []).map(f => f.key);
  ok("§4 staff's Donors list offers no Giving strength column", setup.status === 200 && fieldKeys.length > 5 && !fieldKeys.includes("generosity"), { status: setup.status, n: fieldKeys.length });

  // ── §5 ATLAS ────────────────────────────────────────────────────────────
  const atlasSays = async (who, words) => {
    const r = await api("POST", "/atlas", tok[who], { text: words });
    const id = r.body && (r.body.id || (r.body.request && r.body.request.id));
    const got = id ? await api("GET", `/atlas/${id}`, tok[who]) : r;
    return text(got.body);
  };
  const ATLAS = [["How much is in the pipeline?", "staff", /Major Gifts page.*can't answer/], ["What does Steward cost us?", "staff", /Billing is for admins/]];
  for (const [words, who, re] of ATLAS) {
    const said = await atlasSays(who, words);
    ok(`§5 Atlas refuses ${who} "${words}" in a sentence`, re.test(said), said.slice(0, 300));
  }
  const mgSaid = await atlasSays("staffMG", "How much is in the pipeline?");
  ok("§5 the same pipeline question from a ticked staff member is not refused", !/can't answer it for you/.test(mgSaid), mgSaid.slice(0, 200));

  // ── §6 THE TEAM TABLE'S WORDS ───────────────────────────────────────────
  const view = RC.ROLE_CAN.staff.View;
  ok("§6 staff's View says billing, everyone's tasks and the Major gifts tick", /but billing/.test(view) && /everyone's tasks/i.test(view) && /Major gifts tick/.test(view), view);
  const everyone = await api("GET", "/tasks?scope=all", tok.staff);
  ok("§6 staff's Tasks Everyone serves, as the table now says", everyone.status === 200 && text(everyone.body).includes("Zzadmin call the bank"), everyone.status);

  // ── §7 AN ANSWER, THEN AND LATER (FIX-232) ──────────────────────────────
  await require("./lib/keptAnswers").run({ ok, q, api, ORG, U, tok, PERSON, isMajor: p => ["GET", "POST"].some(m => ruleOf(m, p.split("?")[0]) === "majorGifts") });

  // ── §8 THE SAME WORK, WHEREVER IT IS SHOWN (FIX-253) ────────────────────
  {
    const day = civilDay(), sentence = refusal.body.message, set = (k, on) => q("UPDATE users SET can_major_gifts=$2 WHERE id=$1", [U[k][0], on]);
    const raw = async (path, who) => { const r = await fetch(process.env.BASE + path, { headers: { authorization: `Bearer ${tok[who]}` } }); const t = await r.text(); let b = null; try { b = JSON.parse(t); } catch { /* a file */ } return { status: r.status, text: t, body: b }; };
    await q("UPDATE donors SET assigned_to=$2, assigned_to_name='Acc4 staff' WHERE id=$1", [PERSON, U.staff[0]]);
    const F = "/figures/pipeline-stage", S = "stage=solicit";
    const asks = encodeURIComponent(JSON.stringify({ entity: "proposals", measure: "count" }));
    const DOORS = [`${F}/rows?${S}`, `${F}/people?${S}`, `${F}/export.csv?${S}`, "/reports/solicitations?yearMode=calendar", "/reports/solicitations?yearMode=calendar&format=csv",
      "/reports/open?id=solicitations&yearMode=calendar", "/reports/file.xlsx?id=solicitations&yearMode=calendar", "/reports/file.pdf?id=solicitations&yearMode=calendar"];
    // The admin and the ticked read first, so a kept copy exists when the others ask.
    const wrong = [];
    for (const who of ["admin", "staffMG", "staff", "viewer"]) for (const p of DOORS) {
      const r = await raw(p, who), may = mayOpen(who, "majorGifts");
      // A report with no table to put in a file says so with a 409 to whoever may open it.
      if (may ? !(r.status === 200 || (r.status === 409 && /\/file\./.test(p))) : !(r.status === 403 && r.body && (r.body.message === sentence || r.body.error === "view_only") && !ASK_NAMES.some(n => r.text.includes(n)))) wrong.push(`${who} door ${DOORS.indexOf(p) + 1} → ${r.status} ${r.text.slice(0, 80)}`);
    }
    ok(`§8 ${DOORS.length} doors, four people: each opens or refuses as the Team table says, in the same sentence`, !wrong.length, wrong);
    const home = async who => (await raw("/dashboard/home?scope=all", who));
    const H = {}; for (const who of ["admin", "staffMG", "staff", "viewer"]) H[who] = await home(who);
    ok("§8 the asks' total is in the answer for the admin and the ticked, and in nobody else's", ["admin", "staffMG"].every(w => H[w].body && H[w].body.pipeline && H[w].body.pipeline.forecastOpen === 10000)
      && ["staff", "viewer"].every(w => H[w].status === 200 && !H[w].body.pipeline && !/forecastOpen|10000/.test(H[w].text)), Object.fromEntries(Object.entries(H).map(([k, v]) => [k, [v.status, !!(v.body && v.body.pipeline)]])));
    // A shared report built from everybody's asks, and its answer beside its name: read by the admin first, so it is kept.
    await q(`INSERT INTO saved_reports (id, org_id, name, definition, shared, owner_id, created_by, created_by_name) VALUES ('rpt_acc4_asks', $1, 'Asks', $2, true, $3, $3, 'Acc4 staff')`,
      [ORG, JSON.stringify({ entity: "proposals", columns: ["donor", "ask"], filter: { op: "and", rules: [] } }), U.staff[0]]);
    const SAVED = [], ID = "rpt_acc4_asks";
    for (const who of ["admin", "staffMG", "staff", "viewer"]) {
      const run = await raw(`/saved-reports/${ID}/run`, who), one = await raw(`/reports/answer?id=${ID}`, who);
      let all = null;   // an answer is kept a moment after it is given
      for (let k = 0; k < 20; k++) { all = await raw("/reports/answers", who); if (who !== "admin" || !all.body || (all.body.answers || {})[ID]) break; await new Promise(r => setTimeout(r, 250)); }
      const got = [run.status, one.status, all.status, !!(all.body && all.body.answers && all.body.answers[ID])].join(" ");
      if (got !== (mayOpen(who, "majorGifts") ? "200 200 200 true" : "403 403 200 false")) SAVED.push(`${who}: ${got}`);
    }
    ok("§8 a saved report about asks, and its answer beside its name, open for the admin and the ticked alone, and everybody's Reports page still answers", !SAVED.length, SAVED);
    // Ticked in the morning, not in the afternoon, and no kept answer in between.
    await set("staffMG", false);
    const later = [];
    for (const p of DOORS) { const r = await raw(p, "staffMG"); if (r.status !== 403) later.push([DOORS.indexOf(p) + 1, r.status]); }
    const h2 = await home("staffMG");
    ok("§8 the tick taken away takes all of it away at once", !later.length && h2.status === 200 && !h2.body.pipeline, { later, home: h2.body && h2.body.pipeline });
    await set("staffMG", true);
    const back = await raw(DOORS[0], "staffMG"), h3 = await home("staffMG");
    ok("§8 and given back, it is back", back.status === 200 && !!h3.body.pipeline, [back.status, !!h3.body.pipeline]);
    // One named person's own asks stay with their profile.
    const one = await raw(`/figures/donor-open-ask/rows?donor=${PERSON}`, "staff");
    ok("§8 one named person's own asks stay on their profile for staff", one.status === 200 && /10,?000/.test(one.text), [one.status, one.text.slice(0, 120)]);

    // A place on the admin's list, and a visit due today, given to each in turn: the visit is theirs; the place is for the ticked.
    await q("UPDATE orgs SET top100_enabled=true, email_enabled=true WHERE id=$1", [ORG]).catch(() => q("UPDATE orgs SET top100_enabled=true WHERE id=$1", [ORG]));
    const on = await api("POST", "/top100/members", tok.admin, { donorIds: [PERSON] });
    const touch = await api("POST", `/donors/${PERSON}/care-plan/touches`, tok.admin, { type: "visit", due: day, ownerId: U.staff[0] });
    ok("§8 the fixture has a place on the list and a visit due today", on.status < 300 && touch.status === 201, [on.status, touch.status]);
    const MB = require("../server/mail/morningBrief");
    const [org] = await q(`SELECT ${MB.ORG_COLS} FROM orgs WHERE id=$1`, [ORG]);
    const LIST_WORDS = /top100(Rank|Touch)|Top 100|#1 Hyla/;
    for (const who of ["admin", "staffMG", "staff"]) {
      await q("UPDATE tasks SET assigned_to=$2 WHERE id=$1", [touch.body.taskId, U[who][0]]);
      const r = await raw("/threads", who), rows = r.body ? Object.values(r.body).filter(Array.isArray).flat() : [];
      const [u] = await q(`SELECT ${MB.USER_COLS} FROM users WHERE id=$1`, [U[who][0]]);
      const parts = await MB.composeFor(org, u, day, null), mail = String(MB.renderFor(org, u, day, parts).body), may = mayOpen(who, "majorGifts");
      ok(`§8 ${who}'s visit is on their day and in their morning email, ${may ? "with" : "without"} the place on the list`, r.text.includes("Hyla Zzlarkmoor") && rows.length > 0 && LIST_WORDS.test(r.text) === may
        && mail.includes("Hyla Zzlarkmoor") && LIST_WORDS.test(mail) === may, { status: r.status, day: (r.text.match(LIST_WORDS) || [])[0], mail: (mail.match(LIST_WORDS) || [])[0], named: [r.text.includes("Hyla Zzlarkmoor"), mail.includes("Hyla Zzlarkmoor")] });
    }

    // SCHEDULES, DASHBOARDS AND GROUPS: each is shown for the person looking, and saved as the person saving.
    const send = (m, path, who, body) => api(m, path, tok[who], body), quiet = t => !ASK_NAMES.some(n => t.includes(n)) && !/35,?000|Marta Zzchen/.test(t);
    const asksDef = { entity: "proposals", columns: ["donor", "purpose", "ask"], filter: { op: "and", rules: [] } }, WEALTH = "std:donors-by-wealth";
    const mine = await send("POST", "/saved-reports", "admin", { name: "Zz kept by the admin", definition: asksDef, shared: false }), RPT = mine.body && mine.body.id;
    ok("§8 the fixture has a report the admin keeps to themselves", mine.status < 300 && !!RPT, mine.body);
    // 1. What a report is about is one word. Anything else is refused, typed now or saved before.
    const odd = [];
    await q(`INSERT INTO saved_reports (id, org_id, name, definition, shared, owner_id, created_by, created_by_name) VALUES ('rpt_acc4_odd', $1, 'Odd', $2, true, $3, $3, 'Acc4 staff')`,
      [ORG, JSON.stringify({ ...asksDef, entity: ["proposals"] }), U.staff[0]]);
    for (const entity of [["proposals"], [["proposals"]], { toString: 1 }]) for (const who of ["admin", "staff", "viewer"]) {
      const def = { ...asksDef, entity };
      for (const [way, r] of [["run", await send("POST", "/report-builder/run", who, { definition: def })], ["save", await send("POST", "/saved-reports", who, { name: "Odd " + who, definition: def })],
        ["people", await raw(`/report-people?ids=1&spec=${encodeURIComponent(JSON.stringify({ kind: "builder", def }))}`, who)]]) {
        const t = r.text || text(r.body), n = (r.body && r.body.ids || []).length;
        if (way === "people" ? !(r.status === 200 && !n && r.body.cannot) : !(r.status === 400 || (who !== "admin" && r.status === 403)) || !quiet(t)) odd.push([way, who, JSON.stringify(entity), r.status, t.slice(0, 90)]);
      }
    }
    for (const who of ["admin", "staff", "viewer"]) { const r = await raw("/saved-reports/rpt_acc4_odd/run", who); if (r.status < 400 || r.status >= 500 || !quiet(r.text)) odd.push(["saved before", who, r.status, r.text.slice(0, 90)]); }
    ok("§8 what a report is about is one word Steward knows, typed now or saved before", !odd.length, odd);
    // 2 and 3. A schedule's preview is for the person looking; what it sends is still the admin's.
    const RH = require("../routes/crm").reportHooks, compose = RH.composeBoardDeck; let decks = [];
    RH.composeBoardDeck = async (...a) => { const d = await compose(...a); decks.push(d.pages.some(p => p.key === "pipeline")); return d; };
    const sched = {}, shown = [], key = process.env.RESEND_API_KEY;
    for (const [k, target] of [["asks", "report:" + RPT], ["wealth", "report:" + WEALTH], ["deck", "board-deck"]])
      sched[k] = (await send("POST", "/report-schedules", "admin", { target, frequency: "monthly", day: 1, hour: 8, recipients: ["zzboard-acc4@example.org"], enabled: true })).body.id;
    ok("§8 the fixture has the admin's three schedules", Object.values(sched).every(Boolean), sched);
    for (const who of ["admin", "staffMG", "staff", "viewer"]) {
      const may = mayOpen(who, "majorGifts");
      for (const k of ["asks", "wealth"]) { const r = await raw(`/report-schedules/${sched[k]}/preview.pdf`, who); if (may ? !(r.status === 200 && r.text.startsWith("%PDF")) : !(r.status === 403 && r.body)) shown.push([k, who, r.status]); }
      for (const p of [`/report-schedules/${sched.deck}/preview.pdf`, "/report-schedules/preview.pdf?target=board-deck"]) {
        decks = []; const r = await raw(p, who); if (r.status !== 200 || decks.length !== 1 || decks[0] !== may) shown.push(["deck", who, r.status, decks]);
      }
    }
    ok("§8 a schedule's preview shows the person looking what they may open, and no more", !shown.length, shown);
    await q("UPDATE orgs SET staff_mail_enabled=true, onboarded_at=NOW() WHERE id=$1", [ORG]);
    decks = []; delete process.env.RESEND_API_KEY;   // nothing leaves: with no key a send is only composed
    const went = [];
    for (const k of Object.keys(sched)) { const r = await send("POST", "/report-schedules/run", "admin", { force: true, scheduleId: sched[k] }); went.push([k, r.body && r.body.sent, r.body && r.body.schedules]); }
    process.env.RESEND_API_KEY = key; await q("UPDATE orgs SET staff_mail_enabled=false, onboarded_at=NULL WHERE id=$1", [ORG]); RH.composeBoardDeck = compose;
    ok("§8 what the admin scheduled still goes whole to the addresses the admin typed", went.every(w => w[1] === 1) && decks.length === 1 && decks[0] === true, { went, decks });
    // 4. A dashboard's list and its numbers: the owner decides whose private report it is, the person looking what they may see.
    const STAGE = { kind: "figure", source: "pipeline-stage", params: { stage: "solicit" } }, MORE = { kind: "figure", source: "why", params: { q: "more", part: "room" } };
    const board = (await send("POST", "/saved-dashboards", "admin", { name: "Zz board", shared: true, tiles: [{ kind: "list", report: RPT, limit: 10 }, { kind: "list", report: WEALTH, limit: 10 }, STAGE] })).body.id;
    const tiles = [];
    for (const who of ["admin", "staffMG", "staff", "viewer"]) for (const p of [`/saved-dashboards/${board}/run`, `/board-pack?dashboard=${board}`]) {
      const r = await raw(p, who), S = (r.body && r.body.sections) || [], may = mayOpen(who, "majorGifts");
      if (r.status !== 200 || S.length !== 3 || (may ? !(ASK_NAMES.every(n => r.text.includes(n)) && S[1].rows.length === 2) : !(quiet(r.text) && !S[0].rows.length && !S[1].rows.length && S[0].definition === sentence))) tiles.push([who, p.split("/")[1], r.status, S.map(x => [x.kind, (x.rows || []).length, String(x.definition).slice(0, 60)])]);
      if (!(S[2] && S[2].kind === "figures")) tiles.push([who, "a plain total on an admin's shared dashboard stays", S[2]]);
    }
    ok("§8 a shared dashboard's lists are for the person looking, and its plain totals stay", !tiles.length, tiles);
    const own = [];
    for (const who of ["staffMG", "staff"]) {
      const made = await send("POST", "/saved-dashboards", who, { name: "Zz own " + who, shared: false, tiles: [STAGE, MORE] });
      const r = await raw(`/saved-dashboards/${made.body && made.body.id}/run`, who), S = (r.body && r.body.sections) || [], may = mayOpen(who, "majorGifts");
      if (made.status !== 201 || r.status !== 200 || S.length !== 2 || !S.every(x => (may ? x.kind === "figures" : x.kind === "missing" && x.definition === sentence)) || (!may && !quiet(r.text))) own.push([who, made.status, r.status, S.map(x => [x.kind, x.definition])]);
    }
    ok("§8 a number somebody puts on their own dashboard is one they may open", !own.length, own);
    // 5. A group kept in step with a report reads it as whoever saved it, whatever the request says.
    const rule = (def, by) => ({ report: JSON.stringify({ kind: "builder", def, label: "Zz asks", by }) }), over = { ...asksDef, filter: { op: "and", rules: [{ field: "ask", cmp: "gte", value: 20000 }] } };
    const inIt = async id => { const [g] = (await raw("/groups", "admin")).body.groups.filter(x => x.id === id); return g ? [g.count, JSON.parse(g.rules.report).by] : null; };
    const g1 = (await send("POST", "/groups", "staff", { name: "Zz one", kind: "dynamic", rules: rule(asksDef, U.admin[0]) })).body.id, G = { made: await inIt(g1) };
    await send("PATCH", `/groups/${g1}`, "staff", { rules: rule(over, U.admin[0]) }); G.changed = await inIt(g1);
    const g2 = (await send("POST", "/groups", "admin", { name: "Zz two", kind: "dynamic", rules: rule(asksDef, U.admin[0]) })).body.id; G.admins = await inIt(g2);
    await send("PATCH", `/groups/${g2}`, "staff", { name: "Zz two again", rules: rule(asksDef, U.staff[0]) }); G.renamed = await inIt(g2);
    await send("PATCH", `/groups/${g2}`, "staff", { rules: rule(over, U.admin[0]) }); G.taken = await inIt(g2);
    await send("PATCH", `/groups/${g2}`, "admin", { rules: rule({ ...over, columns: ["donor"] }, null) }); G.back = await inIt(g2);
    ok("§8 a group kept in step with a report reads it as whoever saved that rule", JSON.stringify(G) === JSON.stringify({ made: [0, U.staff[0]], changed: [0, U.staff[0]], admins: [2, U.admin[0]], renamed: [2, U.admin[0]], taken: [0, U.staff[0]], back: [1, U.admin[0]] }), G);
    // 6 and 7. Somebody who sees only their own people: the place on the list is said to the ticked; and who would see a task, never.
    await q("UPDATE users SET sees='assigned' WHERE id = ANY($1)", [[U.staff[0], U.staffMG[0]]]);
    await q("UPDATE donors SET assigned_to=$1 WHERE id='d_acc4r_marta'", [U.staffMG[0]]);
    const H1 = (await raw("/home/portfolio", "staff")).body || {};
    await set("staff", true); const H2 = (await raw("/home/portfolio", "staff")).body || {}; await set("staff", false);
    ok("§8 their own people's card says the place on the list only to the ticked", H1.scoped === true && H1.top100 === false && !(H1.next || []).length && !H1.onTop100 && H2.top100 === true && H2.onTop100 === 1 && H2.next.length > 0, { H1: [H1.top100, H1.next, H1.onTop100], H2: [H2.top100, H2.next, H2.onTop100] });
    const seen = [];
    for (const b of [{ donorId: "d_acc4r_marta" }, { donorId: "d_acc4r_nobody" }, { taskIds: ["t_acc4r_admin"] }, { taskIds: ["t_acc4r_none"] }, { taskIds: ["t_acc4r_none", "t_acc4r_nor"] }, { householdId: "h_acc4r_none" }]) { const r = await send("POST", "/tasks/owner-sees", "staff", { ownerId: U.admin[0], ...b }); seen.push(r.status + text(r.body)); }
    const theirs = await send("POST", "/tasks/owner-sees", "staff", { ownerId: U.admin[0], donorId: PERSON });
    ok("§8 who would see a task is answered the same for somebody hidden and somebody who isn't there", new Set(seen).size === 1 && seen[0].startsWith("404") && theirs.status === 200 && theirs.body.sentence === null, { seen, theirs: theirs.body });
    await q("UPDATE users SET sees='everyone' WHERE id = ANY($1)", [[U.staff[0], U.staffMG[0]]]);

    // Every figure that reads those tables says who may open it. What it reads is heard from the figure itself, asked as the
    // admin, and read from its declaration, so one that needs an answer this can't guess is judged too.
    const READS = /\b(opportunities|portfolio_members|planned_gifts)\b/, { SOURCES } = require("../server/figures/registry");
    const GUESS = { id: PERSON, ids: PERSON, word: "solicit", date: day, bool: "1", int: "1", measure: "count" };
    const silent = [], found = []; let ran = 0;
    const said = d => ["boolean", "function", "string"].includes(typeof d.majorGifts) && d.majorGifts !== "";
    for (const [key, d] of Object.entries(SOURCES)) {
      const qs = new URLSearchParams(Object.entries(d.params || {}).filter(([, s]) => /:required/.test(s)).map(([k, s]) => [k, GUESS[s.split(":")[0]] || "x"]));
      heard = [];
      const r = await raw(`/figures/${encodeURIComponent(key)}/rows?${qs}`, "admin");
      const sent = heard.join("\n"); heard = null;
      if (r.status === 200) ran++;
      const written = Object.values(d).filter(f => typeof f === "function").map(String).join("\n");
      if (!READS.test(sent) && !READS.test(written)) continue;
      found.push(key); if (!said(d)) silent.push(key);
    }
    ok(`§8 every figure that reads that work says who may open it (${found.length} do; ${ran} of ${Object.keys(SOURCES).length} asked and answered)`, !silent.length && found.length >= 4 && ran > 100, { silent, found, ran });
  }

  await wipe();
  await closeDb();
  summary();
  process.exit(process.exitCode || 0);
})().catch(async e => { console.error(e); try { await closeDb(); } catch {} process.exit(1); });
