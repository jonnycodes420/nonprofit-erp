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
  for (const t of ["atlas_actions", "voice_memos", "opportunities", "tasks", "donor_scores", "gifts", "recurring_subscriptions"])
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

  await wipe();
  await closeDb();
  summary();
  process.exit(process.exitCode || 0);
})().catch(async e => { console.error(e); try { await closeDb(); } catch {} process.exit(1); });
