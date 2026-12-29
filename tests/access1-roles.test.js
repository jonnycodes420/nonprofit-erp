// ACCESS-1 · the viewer role and the org switcher. Boots server.js in-process
// guards: INV-15 (docs/INVARIANTS.md)
// (like tenant-matrix) so the write-route list is generated from the LIVE
// router: a write route added tomorrow is probed tomorrow.
//
//   §1  VIEWER WRITES: every non-GET route in the router answers a viewer with
//       403 view_only, except the few named in shared/viewOnly.js (her own
//       account, Ask, Atlas's question) and public routes (no session at all).
//       Reads answer 200. Exports follow the org's switch.
//   §2  VIEWER'S ATLAS: a request that would log or note something writes
//       nothing and says why; a question still answers.
//   §3  TEAM AND BILLING: a viewer can't open Team, invites, billing or
//       connections; she can read the plan line the app's chrome needs.
//   §4  TWO ORGS: a person at home in A and a member of B switches. Every
//       param-less read in the router is scanned before (no B marker) and after
//       (no A marker); the old session stops; writes land in B; her role in B
//       is B's.
//   §5  SUPER-ADMIN: into a customer org needs a reason; the audit row is in
//       THAT org's Activity with the reason; a demo org needs none.
//
//   §7  EVERY PAIR OF ROLES (FIX-172): somebody at home in A and a member of B switches there and back, for all sixteen
//       pairs. The role is the one held in the organization they are in, and each switch ends the session before it.
//   §8  RIGHTS (FIX-172): an admin at home who is staff in B is refused there what a plain staff person is refused, and staff at
//       home who are an admin in B may do what B's admins may. And the role is asked one way: no new read of it from users.
//   §9  THEIR OWN ACCOUNT in the second organization (FIX-172): profile, photo, two-factor, morning email, and one list of
//       own-account routes that every role's rule reads.
//   §11 ONE READING OF AN ADDRESS (FIX-172): the rules and the router read a request's address the same way.
//   §12 TWO-FACTOR BY EVERY DOOR (FIX-172): an organization that requires two-factor sign-in gets it at sign-in, switching,
//       joining, a first invitation and a second tab, by the role held there. A demo organization is exempt.
//   §10 WHOSE NOTICE (FIX-172): each staff notice goes to somebody whose role covers it, by the role they hold now.
//
// Planted defects this suite was watched go red on (ACCESS-1 report):
//   - one write route forgets the viewer check (a write path added to the
//     viewer's allowed list in shared/viewOnly.js) → §1 red, naming the route.
//   - the switch keeps the old org_id in one read (GET /me answering from
//     users.org_id) → §4 red, naming /me.
// FIX-172's: switching taken out of shared/ownAccount.cjs → §7; one role read from the home row → §8; the key sealed with the
// organization they are in → §9; the question taken out of notifyUserOnce, or the owner's role not asked → §10.
// needsTwoFactor (server/auth/twoFactor.js) not asked at any one door, reading the home role, or without its demo line → §12.
// Setup that ends no other sign-in, or that asks the organization they are in whether the login is shared → §12.

const PORT = Number(process.env.MATRIX_PORT || 5698);
process.env.PORT = String(PORT);
process.env.BASE = `http://localhost:${PORT}`;
process.env.DATABASE_URL = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
if (/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)) process.env.DB_SSL = "disable";
process.env.DISABLE_BACKGROUND_TICKS = "1";
process.env.DISABLE_RATE_LIMIT = "1";
// SIGNAL-1: the in-process server is a test boot. Without TEST_MODE the closed
// sign-up door (SECURE-3, routes/billing.js legacyRegisterGate) answers 404, so
// §1 was red on every laptop run and green in CI, whose job sets TEST_MODE=1
// (ATLAS-18: "returned not_found on a Settings route this diff doesn't touch").
process.env.TEST_MODE = "1";
process.env.SESSION_CACHE_TTL_MS = "0";
process.env.JWT_SECRET = process.env.JWT_SECRET || "local-test-secret";
process.env.RESEND_API_KEY = "re_dummy_local";
process.env.RESEND_BASE_URL = `http://localhost:${process.env.SINK_PORT || 5617}`;
process.env.STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || "sk_test_dummy";
process.env.STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
process.env.STEWARD_CREDENTIAL_KEY = process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789";
delete process.env.ANTHROPIC_API_KEY;   // Atlas reads without a model; nothing leaves the machine

const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb, waitFor } = require("./helpers");
const PC = require("../server/give/planChanges"), told = {}, realDoor = PC.door;   // §10: what the donor's portal tells the staff, caught as it is registered
PC.door = (name, f) => { told[name] = f; return realDoor(name, f); };
const { buildInventory } = require("../scripts/lib/routeInventory");
const { civilDay, testNow } = require("./clock");

const A = "org_acc1a", B = "org_acc1b", DEMO = "org_acc1demo", HOME = "org_acc1int";
const ORG_NAME = { [A]: "Zzorga Alder Trust", [B]: "Zzorgb Birch Fund", [DEMO]: "Acc1 Demo Org", [HOME]: "Acc1 Internal" };
const KIND = { [A]: "customer", [B]: "customer", [DEMO]: "demo", [HOME]: "internal_test" };
const MARK = { [A]: ["zzmarka", "4411.07"], [B]: ["zzmarkb", "5522.09"] };
const PW = "loadtest1234";
const U = {
  adminA: ["u_acc1_admina", A, "acc1-admin-a@example.org", "admin"],
  adminB: ["u_acc1_adminb", B, "acc1-admin-b@example.org", "admin"],
  viewer: ["u_acc1_viewer", A, "acc1-viewer@example.org", "viewer"],
  two:    ["u_acc1_two", A, "acc1-two@example.org", "staff"],
  sa:     ["u_acc1_sa", HOME, "acc1-sa@example.org", "admin"],
};
const ORGS = [A, B, DEMO, HOME];
// FIX-172: everybody at home in A with a role in B, for each pair. "p_admin_staff" is an admin at home and staff in B.
const ROLES = ["staff", "viewer", "volunteer_coordinator", "admin"], PAIRS = ROLES.flatMap(h => ROLES.map(b => [h, b]));
const pid = (h, b) => `u_acc1_p_${h}_${b}`, pmail = (h, b) => `acc1-p-${h}-${b}@example.org`.replace(/_/g, "-");

async function wipe() {
  const ids = [...Object.values(U).map(u => u[0]), ...PAIRS.map(p => pid(...p))];
  await q(`DELETE FROM org_memberships WHERE user_id = ANY($1) OR org_id = ANY($2)`, [ids, ORGS]).catch(() => {});
  await q(`DELETE FROM user_sessions WHERE user_id = ANY($1)`, [ids]).catch(() => {});
  await q(`DELETE FROM support_sessions WHERE org_id = ANY($1)`, [ORGS]).catch(() => {});
  for (const t of ["notification_failures", "notification_sends", "workflow_runs", "threads", "deleted_records", "calendar_events", "imports", "media_items", "membership_levels", "grants", "support_tickets", "digest_sends", "atlas_actions", "voice_memos", "agent_instructions", "agent_actions", "interactions", "tasks", "gifts", "donors", "invites"])
    await q(`DELETE FROM ${t} WHERE org_id = ANY($1)`, [ORGS]).catch(() => {});
  await q(`DELETE FROM users WHERE id = ANY($1)`, [ids]).catch(() => {});
}

async function seed() {
  await wipe();
  for (const o of ORGS) {
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,plan,subscription_status) VALUES ($1,$2,$3,1,'team','active')
             ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, support_access_off=false`, [o, ORG_NAME[o], "acc1-" + o.slice(-4)]);
    await q(`UPDATE orgs SET viewer_exports_off=false WHERE id=$1`, [o]).catch(() => {});   // (absent on main: the suite then fails item by item)
    await q(`UPDATE orgs SET org_kind=$2, is_demo_org=$3 WHERE id=$1`, [o, KIND[o], KIND[o] === "demo"]).catch(() => {});
  }
  const hash = bcrypt.hashSync(PW, 10);
  for (const [id, org, email, role] of Object.values(U))
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,$5,$6)`, [id, org, email, hash, "Acc1 " + id.slice(8), role]);
  await q(`UPDATE users SET is_super_admin=true WHERE id=$1`, [U.sa[0]]);
  await q(`INSERT INTO org_memberships (id,user_id,org_id,role,created_by,created_by_name) VALUES ('mem_acc1_two',$1,$2,'staff','system:test','test')`, [U.two[0], B]).catch(() => {});
  const quick = bcrypt.hashSync(PW, 4);
  for (const [h, b] of PAIRS) {
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,created_at) VALUES ($1,$2,$3,$4,$5,$6, NOW() + interval '1 minute')`, [pid(h, b), A, pmail(h, b), quick, `Pair ${h} ${b}`, h]);
    await q(`INSERT INTO org_memberships (id,user_id,org_id,role,created_by,created_by_name) VALUES ($1,$2,$3,$4,'system:test','test')`, ["mem_" + pid(h, b), pid(h, b), B, b]).catch(() => {});
  }
  const day = civilDay();
  for (const o of [A, B]) {
    await q(`INSERT INTO donors (id,org_id,name,email,status,stage,total_giving,gift_count) VALUES ($1,$2,$3,$4,'active','cultivate',0,0)`,
      ["d_acc1_" + o.slice(-1), o, `${MARK[o][0]} Person`, `${MARK[o][0]}@example.org`]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type) VALUES ($1,$2,$3,$4,$5,'cash')`,
      ["g_acc1_" + o.slice(-1), o, "d_acc1_" + o.slice(-1), Math.round(Number(MARK[o][1]) * 100), day]);
  }
}

// THE INDEPENDENT KEY: the write routes a viewer may still call, written out
// here by hand, not read from shared/viewOnly.js. Her own account and session,
// and the questions asked with a POST. A route added to the app's allowed list
// and not here fails §1 by name: widening what a viewer can do is a review
// question, never a quiet edit.
const VIEWER_MAY = new Set([
  "POST /auth/logout", "POST /auth/switch-org", "POST /auth/invite/accept",
  "POST /me/mfa/setup", "POST /me/mfa/enable", "POST /me/mfa/email-code", "POST /me/mfa/disable", "POST /me/mfa/recovery-codes",
  "POST /me/sessions/:id/sign-out", "POST /me/sessions/sign-out-others", "POST /me/password",
  "PUT /me/phone-alerts", "POST /me/phone-alerts/devices", "POST /me/phone-alerts/here", "DELETE /me/phone-alerts/devices/:id", "POST /me/phone-alerts/test",   // FIX-119: her own phone
  "PUT /me/notification-prefs", "PUT /me/profile", "PUT /me/home-layout", "DELETE /me/home-layout", "PUT /me/nav-layout", "DELETE /me/nav-layout", "PUT /me/appearance", "PUT /donors/list-layout", "DELETE /donors/list-layout",
  "PUT /me/bell-prefs", "POST /me/bell-seen", "POST /me/morning-email/test",   // FIX-172: what rings her bell, her own count cleared, and a test to her own address
  "POST /perf/page-ready",   // FIX-172: how long a page took to draw; no person and no organization's data in it
  "POST /report-builder/run", "POST /report-builder/read", "POST /why/ask", "POST /ask", "POST /ask/preview", "POST /help/ask", "POST /atlas", "POST /atlas/:id/answer",
]);

// An Express path with its params filled. Parameters and wildcards become "x".
const fill = p => String(p).replace(/:\w+(\([^)]*\))?\??/g, "x").replace(/\*/g, "x");

const inOrg = async (h, b, orgId = B) => {   // signed in, and working in B
  const t = await login(pmail(h, b), PW);
  const r = await api("POST", "/auth/switch-org", t, { orgId });
  return r.body && r.body.token;
};

// ── §7 EVERY PAIR OF ROLES ────────────────────────────────────────────────
async function everyPair() {
  for (const [h, b] of PAIRS) {
    const steps = [], home = await login(pmail(h, b), PW);
    let t = home;
    for (const [orgId, role] of [[B, b], [A, h]]) {
      const s = await api("POST", "/auth/switch-org", t, { orgId }), was = t;
      t = s.body && s.body.token;
      const me = t ? await api("GET", "/me", t) : { body: {} }, old = await api("GET", "/me", was);
      steps.push(s.status, s.body.user && s.body.user.role === role, me.body.org && me.body.org.id === orgId, me.body.user && me.body.user.role === role, old.status);
    }
    ok(`§7 ${h} at home, ${b} in the second: there and back, with each one's own role, and the session before it ended`,
      JSON.stringify(steps) === JSON.stringify([200, true, true, true, 401, 200, true, true, true, 401]), steps);
  }
}

// ── §8 THE RIGHTS YOU HOLD WHERE YOU ARE ──────────────────────────────────
async function rightsHere() {
  const boss = await login(U.adminB[2], PW), bossId = U.adminB[0], day = civilDay();
  // Everything below is somebody else's, in B.
  const lay = async () => {
    for (const [t, id] of [["membership_levels", "lvl_acc1"], ["membership_levels", "lvl_acc1_gone"], ["fin_funds", "fund_acc1"], ["grants", "gr_acc1"], ["interactions", "int_acc1"], ["calendar_events", "ce_acc1"], ["imports", "imp_acc1_v"], ["imports", "imp_acc1_g"]])
      await q(`DELETE FROM ${t} WHERE id=$1`, [id]);
    for (const id of ["lvl_acc1", "lvl_acc1_gone"])
      await q(`INSERT INTO membership_levels (id,org_id,name,price,fmv,term,scope,benefits,active) VALUES ($1,$2,'Friend',50,0,'12_months','individual','[]',true)`, [id, B]);
    await q(`INSERT INTO fin_funds (id,org_id,name) VALUES ('fund_acc1',$1,'Trail Fund')`, [B]);
    await q(`INSERT INTO grants (id,org_id,funder,created_by,created_by_name) VALUES ('gr_acc1',$1,'Made-up Foundation',$2,'Boss')`, [B, bossId]);
    await q(`INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by) VALUES ('int_acc1',$1,'d_acc1_b','call','hello',$2,$3)`, [B, day, bossId]);
    await q(`INSERT INTO calendar_events (id,org_id,owner_user_id,provider,provider_event_id,title,starts_at,ends_at,person_ids,created_by) VALUES ('ce_acc1',$1,$2,'google','ce_acc1','Coffee',NOW(),NOW() + interval '1 hour','["d_acc1_b"]','system:test')`, [B, bossId])
      .catch(() => q(`INSERT INTO calendar_events (id,org_id,owner_user_id,provider,provider_event_id,title,starts_at,ends_at,person_ids,created_by) VALUES ('ce_acc1',$1,$2,'google','ce_acc1','Coffee',NOW(),NOW() + interval '1 hour',ARRAY['d_acc1_b'],'system:test')`, [B, bossId]));
    for (const [id, shape] of [["imp_acc1_v", "volunteers"], ["imp_acc1_g", "gifts"]])
      await q(`INSERT INTO imports (id,org_id,name,shape,committed_at,actor_user_id,actor_user_name,summary_json) VALUES ($1,$2,'File',$3,NOW(),$4,'Boss','{}')`, [id, B, shape, bossId]);
  };
  // What each asks, and how an admin's answer is told from a refusal.
  const asks = {
    "change a membership level's price": t => api("PUT", "/membership-levels/lvl_acc1", t, { price: 75 }),
    "remove a fund": t => api("POST", "/removals/fund/fund_acc1", t, {}),
    "remove a colleague's grant": t => api("POST", "/removals/grant/gr_acc1", t, {}),
    "undo an admin's own removal": async t => {
      const gone = await api("POST", "/removals/membership_level/lvl_acc1_gone", boss, {});
      return api("POST", "/removals/undo", t, { undoIds: gone.body.undoIds });
    },
    "export screening results": t => api("GET", "/donors/export/csv?includeScreening=1", t),
    "change a colleague's logged call": t => api("PUT", "/interactions/int_acc1", t, { note: "changed" }),
    "log a colleague's meeting": t => api("POST", "/calendar/events/ce_acc1/suggest", t, { note: "We talked about the garden." }),
    "undo a colleague's volunteer file": t => api("POST", "/volunteer-hub/import/imp_acc1_v/undo", t, {}),
    "undo a colleague's gift file": t => api("POST", "/imports/imp_acc1_g/reverse", t, {}),
  };
  for (const [h, b] of [["admin", "staff"], ["staff", "staff"], ["staff", "admin"]]) {
    await lay();
    const t = await inOrg(h, b), wrong = [];
    for (const [what, ask] of Object.entries(asks)) {
      const r = await ask(t);
      if (b === "admin" ? r.status === 403 || r.status === 401 || r.status >= 500 : r.status !== 403) wrong.push(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 90)}`);
    }
    ok(`§8 ${h} at home and ${b} in B: ${b === "admin" ? "may do there what its admins may" : "is refused there what is an admin's"} (${Object.keys(asks).length} asked)`, wrong.length === 0, wrong);
    const week = await api("GET", "/digests/preview?type=weekly", t);
    ok(`§8 …and their week in review is ${b === "admin" ? "the whole organization's" : "their own"}`, week.status === 200 && week.body.scope === (b === "admin" ? "org" : "officer"), week.body.scope);
    const [[lvl], [call]] = [await q(`SELECT price FROM membership_levels WHERE id='lvl_acc1'`), await q(`SELECT note FROM interactions WHERE id='int_acc1'`)];
    ok(`§8 …and the rows say so`, Number(lvl.price) === (b === "admin" ? 75 : 50) && call.note === (b === "admin" ? "changed" : "hello"), { lvl, call });
    const list = await api("GET", "/recent-changes", t);
    ok("§8 …and Recent changes opens", list.status === 200, list.status);
  }
  // Back in the first, where that person IS the admin, the same right is theirs.
  await q(`INSERT INTO membership_levels (id,org_id,name,price,fmv,term,scope,benefits,active) VALUES ('lvl_acc1_a',$1,'Friend',50,0,'12_months','individual','[]',true)`, [A]);
  const mine = await api("PUT", "/membership-levels/lvl_acc1_a", await login(pmail("admin", "staff"), PW), { price: 60 });
  ok("§8 and at home the admin still changes a level's price (the control)", mine.status === 200, mine.status);
  const hand = await api("POST", "/support/handoff", await inOrg("staff", "admin"), { messages: [{ role: "user", content: "How do I add a colleague?" }], screen: "settings" });
  ok("§8 asking for help from the second organization finds the person", hand.status !== 404 && hand.status !== 403, hand.status);

  // THE GUARD: a role is asked with isAdminHere or liveRoleIn (server/auth/access.js). Reading it off the users row answers for the
  // home organization. These read it to list a team or look up another person, never to decide what the asker may do.
  const LISTS = new Map(Object.entries({
    "server/org/migrationReads.js": 1,     // the team an import can assign to
    "server/org/routes.js": 1,             // the person an admin is removing
    "server/org/joinOrg.js": 1,            // the Team list, home people and members
    "server/boot/helpers-1.js": 1,         // an API key's creator
    "server/boot/helpers-4.js": 2,         // whom a digest or a saved report is written for
    "server/boot/helpers-5.js": 2,         // whom the weekly email and the morning email are written for
    "server/billing/adminOrgs.js": 1,      // Steward's own admin page
    "server/majorGifts/routes.js": 1,      // the people a prospect can be given to
    "server/onboard/walkNewOrg.js": 1,     // the staging walk's own check of a new organization
    "server/onboard/setupData.js": 1,      // the setup checklist's team
    "server/core/phone/devices.js": 1,     // each phone's owner, by the organization the phone is in
    "server/org/morningEmail.js": 1,       // the person the morning email is about, at home
    "routes/prospect.js": 1,               // the person an admin gives the Major gifts tick to
  }));
  const fs = require("fs"), path = require("path"), root = path.join(__dirname, ".."), over = [];
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.js$/.test(e.name) ? [path.join(d, e.name)] : []));
  const readsRole = src => (src.replace(/\/\/.*$/gm, "").match(/SELECT\b(?:(?!\bFROM\b)[^;])*?\brole\b(?:(?!\bFROM\b)[^;])*?\bFROM\s+users\b/gi) || []).length;
  for (const f of [...walk(path.join(root, "server")), ...walk(path.join(root, "routes"))]) {
    const rel = path.relative(root, f).split(path.sep).join("/");
    if (rel.startsWith("server/auth/") || rel.startsWith("server/db/")) continue;
    const n = readsRole(fs.readFileSync(f, "utf8"));
    if (n > (LISTS.get(rel) || 0)) over.push(`${rel}: ${n} read${n === 1 ? "" : "s"} of a role from users, ${LISTS.get(rel) || 0} named here`);
  }
  ok("§8 nothing new reads a role from the users row (ask isAdminHere or liveRoleIn)", over.length === 0, over);
  ok("§8 …and the check sees one", readsRole('const [u] = await query("SELECT role FROM users WHERE id=?", [id]);') === 1);
}

// ── §9 THEIR OWN ACCOUNT, WHEREVER THEY WORK ──────────────────────────────
async function ownAccount(inv) {
  const OWN = require("../shared/ownAccount.cjs"), { declarationFor } = require("../server/auth/portfolioRoutes"), { coordinatorMayReach } = require("../server/auth/auth");
  const VO = await import("../shared/viewOnly.js");
  const live = inv.map(r => `${r.method} ${r.path}`), strays = live.filter(l => /^\w+ \/me(\/|$)/.test(l) && !OWN.OWN_ACCOUNT.includes(l));
  ok("§9 every /me route is on the one list, and every line of the list is a real route", strays.length === 0 && OWN.OWN_ACCOUNT.every(l => live.includes(l)), { strays, gone: OWN.OWN_ACCOUNT.filter(l => !live.includes(l)) });
  const apart = OWN.OWN_ACCOUNT.filter(l => { const [m, p] = l.split(" "), f = fill(p); return !(declarationFor(m, p) || {}).cls || (m !== "GET" && !VO.viewerMayWrite(m, f)) || (!/phone-alerts/.test(p) && !coordinatorMayReach(f, m)); });
  ok("§9 the three rules agree on it", apart.length === 0, apart);
  const near = [["GET", "/me/anything-new"], ["POST", "/me/profile"], ["PUT", "/me/profile/x"], ["POST", "/me/phone-alerts/test"], ["PUT", "/me/phone-alerts"], ["GET", "/mexico"]].filter(([m, p]) => coordinatorMayReach(p, m));
  ok("§9 and it matches a whole path and method, never a prefix", near.length === 0 && !VO.viewerMayWrite("DELETE", "/me/password"), near);

  // My profile, with a photo from A's media library.
  for (const [o, a] of [[A, "pa_acc1_a"], [B, "pa_acc1_b"]]) await q(`INSERT INTO media_items (id,org_id,kind,title,asset_id) VALUES ($1,$2,'photo','Garden',$3)`, ["med_" + a, o, a]);
  const h = await login(pmail("staff", "viewer"), PW);
  const set = await api("PUT", "/me/profile", h, { signName: "Wren Abara", title: "Director", photoId: "med_pa_acc1_a" });
  ok("§9 at home a photo from the library shows on My profile (the control)", set.status === 200 && /pa_acc1_a/.test(set.body.photo || ""), set.body);
  const b = await inOrg("staff", "viewer"), there = await api("GET", "/me/profile", b);
  ok("§9 My profile opens in the second organization, the same signature, without the first one's photo", there.status === 200 && there.body.signName === "Wren Abara" && there.body.title === "Director" && there.body.photo === null, there.body);
  ok("§9 …and signs for the organization they are in", !JSON.stringify(there.body).includes(ORG_NAME[A]) && String(there.body.signature).includes(ORG_NAME[B]), there.body.signature);
  const saved = await api("PUT", "/me/profile", b, { title: "Volunteer lead" });
  const [kept] = await q(`SELECT sign_title, sign_photo FROM users WHERE id=$1`, [pid("staff", "viewer")]);
  ok("§9 saved there, it is saved, and the photo stays for the first", saved.status === 200 && saved.body.title === "Volunteer lead" && saved.body.photo === null && kept.sign_title === "Volunteer lead" && /pa_acc1_a/.test(kept.sign_photo || ""), { saved: saved.body, kept });
  const logged = await waitFor(async () => { const r = await q(`SELECT * FROM fin_audit_log WHERE org_id=$1 AND request_path='/me/profile'`, [B]); return r.length ? r : null; }, { timeout: 5000 });
  ok("§9 …and the second one's log doesn't name the first one's photo", !!logged && !JSON.stringify(logged).includes("pa_acc1_a"), logged && logged.length);

  // The morning email is home's, whichever they are in.
  const mail = await api("GET", "/me/morning-email", b);
  const said = JSON.stringify(mail.body);
  ok("§9 the morning email opens there, and it is the home organization's alone", mail.status === 200 && said.includes(ORG_NAME[A]) && !said.includes(ORG_NAME[B]) && !said.includes(MARK[B][0]), mail.status);

  // An authenticator app, set up while working in B.
  const TOTP = require("../server/auth/totp"), [hh, bb] = ["admin", "staff"];
  let t = await inOrg(hh, bb);
  const start = await api("POST", "/me/mfa/setup", t, {});
  const codeAt = ms => TOTP.hotp(start.body.secret, TOTP.counterAt(ms));
  const on = await api("POST", "/me/mfa/enable", t, { code: codeAt(+testNow()) });
  ok("§9 two-factor set up in the second organization is on", on.status === 200 && on.body.enabled === true, on.status);
  ok("§9 …and leaves them there, with the role they hold there", on.body.org && on.body.org.id === B && on.body.user.role === bb, on.body.org && on.body.org.id);
  t = on.body.token;
  const me = await api("GET", "/me", t);
  ok("§9 …in the session as well", me.status === 200 && me.body.org.id === B && me.body.user.role === bb, me.status);
  const again = await api("POST", "/auth/login", null, { email: pmail(hh, bb), password: PW, mfaCode: codeAt(+testNow() + 30000), code: codeAt(+testNow() + 30000) });
  ok("§9 …and the app's next code signs them in", again.status === 200 && !!again.body.token, [again.status, again.body.error]);
  // Turned off only when no organization they are in requires it.
  const homeTok = again.body.token, recovery = on.body.recoveryCodes || [];
  await q(`UPDATE orgs SET require_mfa=true WHERE id=$1`, [B]);
  const held = await api("POST", "/me/mfa/disable", homeTok, { code: recovery[0] }), st = await api("GET", "/me/mfa", homeTok);
  ok("§9 two-factor stays on while the second organization requires it, and says why", held.status === 409 && /Another organization/.test(held.body.error) && st.body.mustKeep === true && st.body.keptByAnother === true, [held.status, held.body, st.body.mustKeep]);
  await q(`UPDATE orgs SET require_mfa=false, require_admin_mfa=true WHERE id=$1`, [B]);
  const admins = await api("GET", "/me/mfa", homeTok);
  ok("§9 a rule for admins doesn't hold somebody who is staff there", admins.body.mustKeep === false, admins.body);
  const off = await api("POST", "/me/mfa/disable", homeTok, { code: recovery[0] });
  ok("§9 …so they may turn it off (the control)", off.status === 200 && off.body.enabled === false, off.body);
  await q(`UPDATE orgs SET require_admin_mfa=false WHERE id=$1`, [B]);
}

// ── §10 WHOSE NOTICE ──────────────────────────────────────────────────────
async function whoseNotice() {
  const ctx = require("../server/boot/share").ctx, day = civilDay(), donor = "d_acc1_a", mails = [];
  const sink = require("http").createServer((rq, rs) => { let b = ""; rq.on("data", c => (b += c)); rq.on("end", () => { try { mails.push(...[JSON.parse(b)].flat()); } catch { /* not a mail */ } rs.setHeader("Content-Type", "application/json"); rs.end('{"id":"em_acc1"}'); }); });
  await new Promise((yes, no) => sink.once("error", no).listen(Number(process.env.SINK_PORT || 5617), yes));
  const WHO = { coordinator: [pid("volunteer_coordinator", "staff"), pmail("volunteer_coordinator", "staff")], staff: [pid("staff", "staff"), pmail("staff", "staff")] };
  await q(`UPDATE orgs SET staff_mail_enabled=true, emails_enabled=true, onboarded_at=NOW() WHERE id=$1`, [A]);
  await q(`UPDATE users SET notify_portfolio_gifts=true, notify_task_assignments=true, notify_step_reminder=true WHERE id = ANY($1)`, [[U.adminA[0], WHO.coordinator[0], WHO.staff[0]]]);
  await ctx.ensureWorkflows(A);
  const boss = await login(U.adminA[2], PW), [org] = await q(`SELECT org_slug FROM orgs WHERE id=$1`, [A]);
  const recipe = async key => { await q(`UPDATE workflows SET enabled = (recipe_key = $2), config = CASE WHEN recipe_key='instant_gift_thanks' THEN $3 ELSE config END WHERE org_id=$1`, [A, key, JSON.stringify({ notify: "owner", threshold: 0 })]); };
  const to = (list, address) => list.filter(m => JSON.stringify(m.to || "").includes(address));
  for (const who of ["coordinator", "staff"]) {
    const [id, address] = WHO[who], first = who === "staff" ? address : U.adminA[2], firstId = who === "staff" ? id : U.adminA[0], n = who === "staff" ? 1 : 0;
    await q(`UPDATE donors SET assigned_to=$2, assigned_to_name='Owner' WHERE id=$1`, [donor, id]);
    const gift = async (key, amount) => {
      await recipe(key);
      const gid = `g_acc1_${key}_${n}`;
      await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type) VALUES ($1,$2,$3,$4,$5,'cash')`, [gid, A, donor, amount, day]);
      await ctx.fireWorkflows(A, "gift_received", { donorId: donor, giftId: gid, amount, dedupKey: gid, entityType: "gift", entityId: gid });
    };
    const portal = action => told.portal({ orgId: A, donorId: donor, action, plan: { id: `sub_acc1_${n}`, amount: 250, interval: "month" }, data: { slug: org.org_slug, reason: "", email: null } });
    for (const [what, go] of [["a new gift", () => gift("instant_gift_thanks", 250)], ["a major gift", () => gift("major_gift_alert", 2500)], ["a monthly gift paused", () => portal("pause")], ["a monthly gift canceled", () => portal("stop")]]) {
      await q(`DELETE FROM tasks WHERE org_id=$1`, [A]);
      const k = mails.length;
      await go();
      await waitFor(async () => (to(mails.slice(k), first).length ? true : null), { timeout: 4000 });
      const got = mails.slice(k), tasks = await q(`SELECT assigned_to FROM tasks WHERE org_id=$1 AND assigned_to IS NOT NULL`, [A]);
      ok(`§10 ${what}, ${who === "staff" ? "for staff (the control)" : "by role"}: the task and the email reach the right one person`,
        to(got, first).length === 1 && got.length === 1 && tasks.length >= 1 && tasks.every(t => t.assigned_to === firstId), { to: got.map(m => m.to), tasks });
    }
    const k = mails.length;
    const typed = await api("POST", "/tasks", boss, { title: "Thank them for $250", donorId: donor, assignedTo: id });
    if (n) await waitFor(async () => (mails.length > k ? true : null), { timeout: 4000 }); else await new Promise(r => setTimeout(r, 600));
    ok(`§10 a typed task's email, ${who === "staff" ? "for staff (the control)" : "by role"}`, typed.status < 300 && to(mails.slice(k), address).length === n, [typed.status, mails.length - k]);
    const [still] = await q(`SELECT assigned_to FROM donors WHERE id=$1`, [donor]);
    ok("§10 …and the donor's owner hasn't changed", still.assigned_to === id, still);
    await q(`DELETE FROM threads WHERE org_id=$1`, [A]);
    await q(`INSERT INTO threads (id,org_id,donor_id,next_step_type,next_step_label,due_date,due_time,opened_on,owner_id,owner_name,created_by) VALUES ('th_acc1',$1,$2,'call','Call about the gift',$3,'09:00',$3,$4,'Owner',$4)`, [A, donor, day, id]);
    const steps = await api("POST", "/step-reminders/run", boss, { today: day, dryRun: true, force: true });
    ok(`§10 a timed step's reminder, ${who === "staff" ? "for staff (the control)" : "by role"}, reaches the right one person`, JSON.stringify((steps.body.sent || []).map(x => x.recipientUserId)) === JSON.stringify([firstId]), steps.body);
  }
  // Written while they were staff, still waiting when they are a coordinator.
  for (const [who, [id, address]] of Object.entries(WHO)) for (const channel of ["gift", "task_assignment", "portal_drift", "import"])
    await q(`INSERT INTO notification_failures (id,org_id,event_key,recipient_user_id,recipient_email,channel,subject,body_html,attempts,next_retry_at) VALUES ($1,$2,$1,$3,$4,$5,$6,'<p>x</p>',1,NOW())`, [`nf_acc1_${who}_${channel}`, A, id, address, channel, `waiting ${channel}`]);
  const k = mails.length;
  await ctx.retryFailedNotifications({ force: true });
  const sent = who => to(mails.slice(k), WHO[who][1]).map(m => m.subject).filter(s => /^waiting/.test(s)).sort().join(",");
  const left = await q(`SELECT id FROM notification_failures WHERE org_id=$1`, [A]);
  const instead = to(mails.slice(k), U.adminA[2]).map(m => m.subject).filter(s => /^waiting/.test(s)).sort().join(",");
  ok("§10 a waiting notice follows the role somebody holds now, and none is lost", sent("coordinator") === "waiting import" && instead === "waiting gift,waiting portal_drift" && left.length === 0, { sent: sent("coordinator"), instead, left });
  // A step owned by somebody whose home is the other organization follows their role here.
  await q(`INSERT INTO org_memberships (id,user_id,org_id,role,created_by) VALUES ('om_acc1_step',$1,$2,'volunteer_coordinator','system:test')`, [U.adminB[0], A]);
  await q(`UPDATE threads SET owner_id=$2, created_by=$2 WHERE org_id=$1`, [A, U.adminB[0]]);
  const away = await api("POST", "/step-reminders/run", boss, { today: day, dryRun: true, force: true });
  ok("§10 a timed step's reminder, by the role held here, reaches one person", JSON.stringify((away.body.sent || []).map(x => x.recipientUserId)) === JSON.stringify([U.adminA[0]]), away.body);
  await q(`DELETE FROM org_memberships WHERE id='om_acc1_step'`);
  ok("§10 …and staff get theirs (the control)", sent("staff").split(",").length === 4, sent("staff"));
  await new Promise(done => sink.close(done));
}

// ── §11 ONE READING OF AN ADDRESS ─────────────────────────────────────────
// A request written by hand, byte for byte: fetch tidies an address before it sends it.
function rawStatus(method, target, token) {
  return new Promise((yes, no) => {
    const s = require("net").connect(PORT, "127.0.0.1", () => s.write(`${method} ${target} HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer ${token}\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}`));
    let b = ""; s.on("data", d => (b += d)); s.on("end", () => yes(/"bad_address"/.test(b) ? "refused at the door" : Number((/^HTTP\/1\.1 (\d+)/.exec(b) || [])[1] || 0))); s.on("error", no); s.setTimeout(20000, () => s.destroy(new Error("no answer: " + target)));
  });
}
async function oneReading(VO) {
  await q(`UPDATE orgs SET viewer_exports_off=true WHERE id=$1`, [A]);
  const coord = await login(pmail("volunteer_coordinator", "staff"), PW), view = await login(pmail("viewer", "staff"), PW), staff = await login(pmail("staff", "staff"), PW);
  const D = "d_acc1_a", FIELD = require("../server/wealth/access").FIELD, abs = `http://localhost:${PORT}`;
  const cases = [
    [coord, "GET", "/donors/#/volunteer-hours"], [coord, "GET", "/donors/summaries#/volunteer-hours"], [coord, "GET", `/donors/${D}#/volunteer-hours`], [coord, "POST", "/donors/bulk-tag#/make-volunteer"],
    [coord, "GET", "/donors\\x/volunteer-hours"], [coord, "GET", abs + "/donors/summaries"],
    [view, "GET", "/org/team#"], [view, "GET", "/connections#"], [view, "GET", "/ORG/TEAM"], [view, "GET", "/Connections"], [view, "GET", abs + "/connections"], [view, "GET", "/connections/"],
    [view, "GET", "/going-out/sent.csv#"], [view, "GET", "/volunteer-hub/report/export.csv#"], [view, "GET", "/Going-Out/sent.CSV"],
    [staff, "GET", `/DONORS?sort=${FIELD}`],
  ];
  const through = [];
  for (const [t, m, p] of cases) { const s = await rawStatus(m, p, t); if (s !== "refused at the door" && s !== 403) through.push([m, p, s]); }
  ok(`§11 ${cases.length} addresses are read the same way by the rules and by the router`, through.length === 0, through);
  const plain = [[coord, "/volunteer-hub/list"], [coord, "/me"], [coord, `/donors/${D}/volunteer-hours`], [coord, abs + "/me"], [view, "/donors?search=a%23b"], [view, "/donors?search=a\\b"], [view, "/billing/status"], [staff, "/donors"]], shut = [];
  for (const [t, p] of plain) { const s = await rawStatus("GET", p, t); if (s !== 200) shut.push([p, s]); }
  ok("§11 …and a plain address still opens (the control)", shut.length === 0, shut);
  const m = require("../shared/ownAccount.cjs").matcher(["GET /a/:id/b"]);
  ok("§11 each rule holds by itself, without the front door", m("GET", "/a/1/b") && !m("GET", "/a/#/b") && !m("GET", "/a/1#/b") && !m("GET", "/a/1\\/b") && VO.viewerHidden("/connections#") && VO.viewerHidden("/ORG/Team") && VO.isExportPath("/x.csv#"), null);
  const fs = require("fs"), path = require("path"), dir = path.join(__dirname, "../server/auth");
  const own = fs.readdirSync(dir).filter(f => f !== "routedPath.js" && /req\.(originalUrl|url)\b/.test(fs.readFileSync(path.join(dir, f), "utf8")));
  ok("§11 no rule in server/auth reads the raw address (ask routedPath)", own.length === 0, own);
  await q(`UPDATE orgs SET viewer_exports_off=false WHERE id=$1`, [A]);
}

// ── §12 TWO-FACTOR BY EVERY DOOR ──────────────────────────────────────────
async function twoFactorDoors() {
  const LINK = "/app/settings?section=preferences&subtab=signin", TOTP = require("../server/auth/totp");
  const rule = (o, all, admins) => q(`UPDATE orgs SET require_mfa=$2, require_admin_mfa=$3 WHERE id=$1`, [o, all, admins]);
  const setUp = async t => {   // an authenticator app, from the settings page; the session that comes back
    const s = await api("POST", "/me/mfa/setup", t, {});
    return (await api("POST", "/me/mfa/enable", t, { code: TOTP.hotp(s.body.secret, TOTP.counterAt(+testNow())) })).body.token;
  };
  // A tab still showing `page` while the browser's session is another organization's.
  const inTab = async (t, id, page, path = "/donors") => { const r = await fetch(process.env.BASE + path, { headers: { Authorization: "Bearer " + t, "X-Steward-Org": page, "X-Steward-User": id } }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
  const invited = async (email, role, orgId = B) => {
    const id = "inv_acc1_" + Math.random().toString(36).slice(2, 10), token = "acc1" + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    await q(`INSERT INTO invites (id,org_id,email,token,role,invited_by,expires_at) VALUES ($1,$2,$3,$4,$5,$6,NOW() + interval '1 day')`, [id, orgId, email, token, role, U.adminB[0]]);
    return { token, spent: async () => !!(await q(`SELECT accepted_at FROM invites WHERE id=$1`, [id]))[0].accepted_at };
  };
  const sw = (t, orgId = B) => api("POST", "/auth/switch-org", t, { orgId });
  const refusal = (r, words) => r.status === 403 && r.body.error === "two_factor_required" && r.body.message === words && r.body.setupUrl === LINK && !r.body.token;
  const switches = async () => (await q(`SELECT COUNT(*)::int AS n FROM fin_audit_log WHERE org_id=$1 AND request_path='/auth/switch-org'`, [B]))[0].n;

  // Somebody already working in B when its admin turns the rule on.
  const inside = await inOrg("volunteer_coordinator", "viewer");
  await rule(B, true, false);
  const stays = await api("GET", "/me", inside);
  ok("§12 somebody already working there when the rule is turned on is not thrown out", stays.status === 200 && stays.body.org.id === B, stays.status);

  // Everyone. Switching.
  const WORDS = `${ORG_NAME[B]} requires two-factor sign-in. Set it up, then switch again.`;
  const id = pid("viewer", "staff"), home = await login(pmail("viewer", "staff"), PW), rows0 = await switches();
  const no = await sw(home), still = await api("GET", "/me", home);
  ok("§12 switching without it is refused in one sentence, with the link to set it up", refusal(no, WORDS), [no.status, no.body.message]);
  ok("§12 …and they stay where they are, still signed in", still.status === 200 && still.body.org.id === A, still.status);
  await new Promise(r => setTimeout(r, 400));
  ok("§12 …and nobody's log says a switch happened", await switches() === rows0, [rows0, await switches()]);
  const tab = await inTab(home, id, B), tabMe = await inTab(home, id, B, "/me");
  ok("§12 a tab that shows it is told the organization changed", tab.status === 409 && tab.body.error === "org_changed" && tabMe.body.org && tabMe.body.org.id === A, [tab.status, tabMe.body.org && tabMe.body.org.id]);
  const done = await setUp(home), yes = await sw(done);
  ok("§12 with it set up, they switch (the control)", yes.status === 200 && yes.body.org.id === B, yes.status);
  const back = await login2(pmail("viewer", "staff")), tab2 = await inTab(back, id, B);
  ok("§12 …and so does a tab", tab2.status === 200, tab2.status);

  // Setting it up ends every sign-in made without it, the one it was set up from included.
  const OLD = ["viewer", "viewer"], oid = pid(...OLD), jwt = require("jsonwebtoken");
  const [one, two] = [await login(pmail(...OLD), PW), await login(pmail(...OLD), PW)];
  const sidOf = t => jwt.decode(t).sid;   // the phone alerts of each browser, by the sign-in they were turned on in
  for (const [n, t] of [["one", one], ["two", two]]) await q(`INSERT INTO push_devices (id,org_id,user_id,endpoint_hash,device_sealed,vapid_id,name,kind,session_id,created_by,created_by_name) VALUES ($1,$2,$3,$1,'x','x','Mac','computer',$4,'system:test','test')`, ["pd_acc1_" + n, A, oid, sidOf(t)]);
  await api("POST", "/me/mfa/setup", one, {});
  const wrong = await api("POST", "/me/mfa/enable", one, { code: "000000" }), kept = await api("GET", "/me", two);
  ok("§12 a wrong code at setup ends nobody's sign-in", wrong.status === 400 && kept.status === 200, [wrong.status, kept.status]);
  const fresh = await setUp(one), olds = [];
  for (const t of [one, two]) olds.push((await api("GET", "/me", t)).status, (await sw(t)).status, (await inTab(t, oid, B)).status);
  ok("§12 setting it up ends every sign-in made without it", olds.every(s => s === 401), olds);
  const atHome = await api("GET", "/me", fresh), phones = await q(`SELECT id, session_id FROM push_devices WHERE user_id=$1`, [oid]);
  ok("§12 …this browser's phone alerts follow its new sign-in, and only those stay", phones.length === 1 && phones[0].id === "pd_acc1_one" && phones[0].session_id === sidOf(fresh), phones.map(p => p.id));
  const across = await sw(fresh);
  ok("§12 …and the new sign-in works at home and switches", atHome.status === 200 && across.status === 200 && across.body.org.id === B, [atHome.status, across.status]);
  await q(`DELETE FROM push_devices WHERE user_id=$1`, [oid]);

  // Joining with an account they already have.
  const [xid, xmail] = ["u_acc1_x", "acc1-x@example.org"];
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Acc1 Joiner','staff')`, [xid, A, xmail, bcrypt.hashSync(PW, 4)]);
  const inv = await invited(xmail, "staff"), x = await login(xmail, PW), j = await api("POST", "/auth/invite/accept", x, { token: inv.token });
  const memberOf = async u => (await q(`SELECT COUNT(*)::int AS n FROM org_memberships WHERE user_id=$1 AND org_id=$2`, [u, B]))[0].n;
  ok("§12 joining without it is refused, and the invitation isn't used up", refusal(j, `${ORG_NAME[B]} requires two-factor sign-in. Set it up, then open this invitation again.`) && !(await inv.spent()) && await memberOf(xid) === 0, [j.status, j.body.message]);
  const j2 = await api("POST", "/auth/invite/accept", await setUp(x), { token: inv.token });
  ok("§12 …and it works once it is set up (the control)", j2.status === 201 && j2.body.org.id === B && await inv.spent(), j2.status);

  // Somebody new to Steward.
  const newMail = "acc1-new@example.org", first = await invited(newMail, "staff"), f = await api("POST", "/auth/invite/accept", null, { token: first.token, name: "Acc1 New", password: PW });
  ok("§12 a first invitation makes the account and no session", f.status === 201 && !f.body.token && !f.body.org && f.body.twoFactorRequired === true
    && f.body.message === `${ORG_NAME[B]} requires two-factor sign-in. Sign in once more, and Steward will walk you through setting it up.` && await first.spent(), [f.status, Object.keys(f.body)]);
  const li = await api("POST", "/auth/login", null, { email: newMail, password: PW }), peek = await api("GET", "/donors", li.body.token);
  ok("§12 …and signing in opens the setup and nothing else", li.body.mfaSetupRequired === true && peek.status === 403 && peek.body.error === "mfa_setup_required", [li.status, peek.status]);

  // For admins only, by the role held in B and never the one at home.
  await rule(B, false, true);
  const adminThere = await login(pmail("volunteer_coordinator", "admin"), PW), aid = pid("volunteer_coordinator", "admin"), staffThere = await login(pmail("admin", "volunteer_coordinator"), PW), sid = pid("admin", "volunteer_coordinator");
  const a1 = await sw(adminThere), a2 = await inTab(adminThere, aid, B), s2 = await inTab(staffThere, sid, B, "/me"), s1 = await sw(staffThere);
  ok("§12 a rule for admins holds somebody who is an admin there", refusal(a1, `${ORG_NAME[B]} requires two-factor sign-in for admins. Set it up, then switch again.`) && a2.status === 409, [a1.status, a1.body.message, a2.status]);
  ok("§12 …and not an admin at home who isn't one there", s1.status === 200 && s2.body.org && s2.body.org.id === B, [s1.status, s2.status]);
  const adm = await invited("acc1-newadmin@example.org", "admin"), pl = await invited("acc1-newstaff@example.org", "staff");
  const [r1, r2] = [await api("POST", "/auth/invite/accept", null, { token: adm.token, name: "Acc1 Na", password: PW }), await api("POST", "/auth/invite/accept", null, { token: pl.token, name: "Acc1 Ns", password: PW })];
  ok("§12 …and a first invitation follows the role it names", r1.status === 201 && !r1.body.token && /for admins\. Sign in once more/.test(r1.body.message) && r2.status === 201 && !!r2.body.token, [r1.status, !!r1.body.token, r2.status, !!r2.body.token]);

  // Home is an organization like any other.
  await rule(B, false, false); await rule(A, true, false);
  const away = r2.body.token, awayId = r2.body.user.id;
  await q(`INSERT INTO org_memberships (id,user_id,org_id,role,created_by,created_by_name) VALUES ('mem_acc1_ns',$1,$2,'staff','system:test','test')`, [awayId, A]);
  const w1 = await sw(away, A), w2 = await sw(inside, A);
  ok("§12 an organization that requires it asks on the way home too", w1.body.error === "two_factor_required" && w2.body.error === "two_factor_required", [w1.status, w2.status]);
  await rule(A, false, false);

  // A demo organization is exempt, whatever its switches say.
  await rule(DEMO, true, true);
  await q(`INSERT INTO org_memberships (id,user_id,org_id,role,created_by,created_by_name) VALUES ('mem_acc1_dm',$1,$2,'admin','system:test','test')`, [awayId, DEMO]);
  const d2 = await inTab(away, awayId, DEMO, "/me"), dj = await invited("acc1-newdemo@example.org", "admin", DEMO), d3 = await api("POST", "/auth/invite/accept", null, { token: dj.token, name: "Acc1 Nd", password: PW }), d1 = await sw(away, DEMO);
  ok("§12 a demo organization never asks for it", d1.status === 200 && d2.body.org && d2.body.org.id === DEMO && !!d3.body.token, [d1.status, d2.status, d3.status]);
  await rule(DEMO, false, false);

  // Working in a demo organization doesn't make somebody's own account a shared one; an account that lives in one is.
  await rule(B, true, false); await rule(A, true, false);
  const inDemo = d1.body.token, homeward = await sw(inDemo, A), page = await api("GET", "/me/mfa", inDemo), own = await setUp(inDemo), homeNow = await sw(own, A);
  ok("§12 somebody sent to set it up from a demo organization can, and then gets home", homeward.body.error === "two_factor_required" && page.body.demo === false && !!own && homeNow.status === 200 && homeNow.body.org.id === A, [homeward.status, page.body.demo, !!own, homeNow.status]);
  const shared = d3.body.token, sharedInv = await invited("acc1-newdemo@example.org", "staff");
  const SHARED = `${ORG_NAME[B]} requires two-factor sign-in, and this is a shared demo login, which can't have it. Ask them to invite your own email address.`;
  const plainNo = r => r.status === 403 && r.body.error === "two_factor_required" && r.body.message === SHARED && !r.body.setupUrl && !r.body.token;
  const sj = await api("POST", "/auth/invite/accept", shared, { token: sharedInv.token });
  await q(`INSERT INTO org_memberships (id,user_id,org_id,role,created_by,created_by_name) VALUES ('mem_acc1_sh',$1,$2,'staff','system:test','test')`, [d3.body.user.id, B]);
  const ss = await sw(shared);
  await rule(B, false, false);
  const sharedIn = await sw(shared), sSet = await api("POST", "/me/mfa/setup", sharedIn.body.token, {}), sPage = await api("GET", "/me/mfa", sharedIn.body.token);
  ok("§12 a shared demo login is refused without a link that can't help", plainNo(sj) && plainNo(ss) && !(await sharedInv.spent()), [sj.status, sj.body.message, sj.body.setupUrl, ss.status, ss.body.message]);
  ok("§12 …and can't set it up by standing somewhere else", sSet.status === 409 && sSet.body.error === "demo_org" && sPage.body.demo === true, [sSet.status, sPage.body.demo]);
  await rule(A, false, false);
  const LEFT = ["acc1-x@example.org", "acc1-new@example.org", "acc1-newadmin@example.org", "acc1-newstaff@example.org", "acc1-newdemo@example.org"];
  await q(`DELETE FROM org_memberships WHERE user_id IN (SELECT id FROM users WHERE email = ANY($1))`, [LEFT]);
  await q(`DELETE FROM users WHERE email = ANY($1)`, [LEFT]).catch(() => {});
}
// Signing in again with an authenticator app already on.
const login2 = async email => {
  const TOTP = require("../server/auth/totp"), { open } = await import("../shared/secretBox.js");
  const [u] = await q(`SELECT id, org_id, mfa_secret_sealed FROM users WHERE email=$1`, [email]), secret = open(u.mfa_secret_sealed, { aad: "mfa:" + u.org_id + ":" + u.id });
  return (await api("POST", "/auth/login", null, { email, password: PW, code: TOTP.hotp(secret, TOTP.counterAt(+testNow() + 30000)) })).body.token;
};

(async () => {
  console.log("access1-roles (ACCESS-1)");
  const app = require("../server.js");
  await require("./helpers").untilReady();
  await seed();
  const VO = await import("../shared/viewOnly.js");
  const inv = buildInventory(app);
  ok(`live router walked: ${inv.length} routes`, inv.length > 300, inv.length);
  const tok = {};
  for (const k of Object.keys(U)) tok[k] = await login(U[k][2], PW);
  ok("every fixture signed in", Object.values(tok).every(Boolean));

  // ── §1 VIEWER WRITES ────────────────────────────────────────────────────
  const writes = inv.filter(r => !["GET", "HEAD", "OPTIONS"].includes(r.method));
  const leaked = [], unsure = [];
  let refused = 0, allowed = 0, publicRoutes = 0, otherDoor = 0;
  for (const r of writes) {
    const path = fill(r.path);
    if (VIEWER_MAY.has(`${r.method} ${r.path}`)) { allowed++; continue; }   // never probed with junk (logout would end her session)
    if (VO.viewerMayWrite(r.method, path)) { leaked.push(`${r.method} ${r.path} → allowed for a viewer, and not in this suite's list`); continue; }
    const v = await api(r.method, path, tok.viewer, {});
    if (v.status === 403 && v.body && v.body.error === "view_only") { refused++; continue; }
    // A staff session doesn't open it at all (a donor's portal cookie, an API key, a provider's push).
    if (v.status === 401) { otherDoor++; continue; }
    // Otherwise it must be a route with no session at all.
    const anon = await api(r.method, path, null, {});
    if (anon.status === 401 || anon.status === 403) leaked.push(`${r.method} ${r.path} → ${v.status}`);
    else { publicRoutes++; if (v.status < 300) unsure.push(`${r.method} ${r.path}`); }
  }
  ok(`§1 every signed-in write route refuses a viewer with 403 view_only (${refused} refused, ${allowed} her own account or a question, ${publicRoutes} public, ${otherDoor} not a staff door)`,
    leaked.length === 0 && refused > 400, leaked.slice(0, 20));
  const one = await api("POST", "/donors", tok.viewer, { name: "Viewer Made This" });
  ok("§1 the refusal is one sentence", one.status === 403 && /view-only access/.test(one.body.message || ""), one.body);
  const [{ n: viewerRows }] = await q(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1 AND name='Viewer Made This'`, [A]);
  ok("§1 and nothing was written", viewerRows === 0, viewerRows);
  for (const p of ["/donors", "/tasks", "/grants", "/me", "/org", "/billing/status", `/donors/d_acc1_a`]) {
    const r = await api("GET", p, tok.viewer);
    ok(`§1 a viewer reads ${p} (200)`, r.status === 200, r.status);
  }
  const ex1 = await api("GET", "/donors/export/csv", tok.viewer);
  ok("§1 with Viewers can export on, a viewer exports", ex1.status === 200, ex1.status);
  const off = await api("PUT", "/org/viewer-exports", tok.adminA, { on: false });
  ok("§1 an admin turns viewer exports off", off.status === 200 && off.body.on === false, off.body);
  const ex2 = await api("GET", "/donors/export/csv", tok.viewer);
  ok("§1 then a viewer's export is refused", ex2.status === 403 && ex2.body.scope === "export", ex2.status);
  const ex3 = await api("GET", "/donors/export/csv", tok.adminA);
  ok("§1 and an admin's still works", ex3.status === 200, ex3.status);
  await api("PUT", "/org/viewer-exports", tok.adminA, { on: true });
  const sw = await api("PUT", "/org/viewer-exports", tok.viewer, { on: false });
  ok("§1 a viewer can't change that switch", sw.status === 403, sw.status);
  // POLISH-14 item 5: a NEW org starts with viewer exports off (an admin turns
  // them on). Through the real sign-up. Red on main: the column defaulted false.
  const runTag = Math.random().toString(36).slice(2, 8);
  const reg = await fetch(process.env.BASE + "/auth/register-org", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orgName: `Acc1 Fresh Wren ${runTag}`, userName: "Odessa Brightwater", email: `fresh-${runTag}@acc1.local`, password: PW, provisioned: true, demoData: false }) });
  const rb = await reg.json().catch(() => ({}));
  // SIGNAL-1: when sign-up itself is refused, say so. ATLAS-18's "§1 returned
  // not_found on a Settings route" was /auth/register-org answering 404; this
  // line used to print that body as if the Settings route had said it.
  const fresh = rb.token ? await api("GET", "/org/viewer-exports", rb.token) : { status: reg.status, body: { refusedBy: "POST /auth/register-org", status: reg.status, ...rb } };
  ok("§1 a new org starts with Viewers can export off", fresh.status === 200 && fresh.body.on === false && /can't download/.test(fresh.body.description || ""), fresh.body);
  if (rb.org && rb.org.id) {
    const [{ off: freshOff }] = await q(`SELECT viewer_exports_off AS off FROM orgs WHERE id=$1`, [rb.org.id]);
    ok("§1 …stored as off on the org", freshOff === true, freshOff);
  }

  // ── §2 VIEWER'S ATLAS ───────────────────────────────────────────────────
  const ATLAS_WORDS = "Had lunch with Zzmarka Person today, it went well. Zzmarka Person gave $50 today.";
  const before = await q(`SELECT (SELECT COUNT(*) FROM interactions WHERE org_id=$1)::int AS i, (SELECT COUNT(*) FROM gifts WHERE org_id=$1)::int AS t`, [A]);
  const at = await api("POST", "/atlas", tok.viewer, { text: ATLAS_WORDS });
  const after = await q(`SELECT (SELECT COUNT(*) FROM interactions WHERE org_id=$1)::int AS i, (SELECT COUNT(*) FROM gifts WHERE org_id=$1)::int AS t`, [A]);
  const acts = (at.body && at.body.request && at.body.request.lines) || [];
  ok("§2 a viewer's Atlas logged no conversation and recorded no gift", before[0].i === after[0].i && before[0].t === after[0].t, { before: before[0], after: after[0] });
  ok("§2 and says why, in one line", acts.some(x => x.line === VO.VIEWER_ATLAS_SENTENCE), acts.map(x => x.line));
  // The control: the same words from an admin DO write, so §2 is not passing on a parse that found nothing.
  const atA = await require("./helpers").atlasSaved(tok.adminA, { text: ATLAS_WORDS });   // SENDS-1: written on her Save
  const afterA = await q(`SELECT (SELECT COUNT(*) FROM interactions WHERE org_id=$1)::int AS i, (SELECT COUNT(*) FROM gifts WHERE org_id=$1)::int AS t`, [A]);
  ok("§2 control: the same words from an admin do write", atA.status < 300 && (afterA[0].i > after[0].i || afterA[0].t > after[0].t), { status: atA.status, after: afterA[0] });
  for (const p of ["/atlas/actions/x/yes", "/atlas/x/undo", "/atlas/x/all"]) {
    const r = await api("POST", p, tok.viewer, {});
    ok(`§2 a viewer can't approve or undo through Atlas (${p})`, r.status === 403 && r.body.error === "view_only", r.status);
  }

  // ── §3 TEAM AND BILLING ─────────────────────────────────────────────────
  for (const p of ["/org/team", "/org/invites", "/billing/donor-band", "/connections", "/api-keys", "/giving-sources"]) {
    const r = await api("GET", p, tok.viewer);
    ok(`§3 a viewer can't open ${p}`, r.status === 403 && r.body.error === "view_only", r.status);
  }
  const inv1 = await api("POST", "/auth/invite", tok.viewer, { email: "acc1-new@example.org", role: "admin" });
  ok("§3 a viewer can't invite", inv1.status === 403, inv1.status);
  const team = await api("GET", "/org/team", tok.adminA);
  ok("§3 an admin's Team lists the viewer as a viewer", team.status === 200 && team.body.some(m => m.id === U.viewer[0] && m.role === "viewer"), team.status);
  const teamB = await api("GET", "/org/team", tok.adminB);
  ok("§3 B's Team lists the member from A, with her role in B", teamB.status === 200 && teamB.body.some(m => m.id === U.two[0] && m.role === "staff" && m.member === true), teamB.body);

  // ── §4 TWO ORGS ─────────────────────────────────────────────────────────
  const mine = await api("GET", "/me/orgs", tok.two);
  ok("§4 she sees both her orgs", mine.status === 200 && mine.body.orgs.length === 2 && mine.body.current === A, mine.body);
  const reads = inv.filter(r => r.method === "GET" && !/[:*]/.test(r.path) && !/^\/(admin|ops|internal|me\/orgs|auth|health|ready)\b/.test(r.path) && r.path !== "/org/public-list");   // the public directory names every listed org by design
  const scan = async (token, forbidden) => {
    const hits = [];
    for (const r of reads) {
      const x = await api("GET", r.path, token);
      const text = String(x.text || "").toLowerCase();
      for (const m of forbidden) if (text.includes(m.toLowerCase())) { hits.push(`${r.path} (${m})`); break; }
    }
    return hits;
  };
  const beforeHits = await scan(tok.two, [...MARK[B], ORG_NAME[B]]);
  ok(`§4 before the switch: no read of ${reads.length} carries B's data`, beforeHits.length === 0, beforeHits.slice(0, 10));
  const notMine = await api("POST", "/auth/switch-org", tok.two, { orgId: DEMO });
  ok("§4 she can't switch into an org she isn't in (404)", notMine.status === 404, notMine.status);
  const s = await api("POST", "/auth/switch-org", tok.two, { orgId: B });
  ok("§4 the switch re-issues the session for B", s.status === 200 && s.body.token && s.body.org.id === B, s.status);
  const tB = s.body.token;
  const old = await api("GET", "/me", tok.two);
  ok("§4 the old session stops", old.status === 401, old.status);
  const me = await api("GET", "/me", tB);
  ok("§4 /me is B, with her role in B", me.status === 200 && me.body.org.id === B && me.body.user.role === "staff", me.body.org && me.body.org.id);
  // FIX-172: the morning email is only ever made for a person's home organization, so it is home's on purpose; §9 checks it holds nothing of B's.
  const afterHits = (await scan(tB, [...MARK[A], ORG_NAME[A]])).filter(h => !h.startsWith("/me/morning-email ("));
  ok(`§4 after the switch: no read of ${reads.length} carries A's data`, afterHits.length === 0, afterHits.slice(0, 10));
  const sees = await api("GET", "/donors?search=zzmarkb", tB);
  ok("§4 and B's own rows are what she reads", JSON.stringify(sees.body).includes("zzmarkb"), sees.status);
  const made = await api("POST", "/donors", tB, { name: "Acc1 Made In B" });
  const [row] = await q(`SELECT org_id, created_by FROM donors WHERE name='Acc1 Made In B'`);
  ok("§4 a write after the switch lands in B, signed by her", made.status < 300 && row && row.org_id === B && row.created_by === U.two[0], row);
  const adm = await api("GET", "/org/team", tB);
  const admA = await api("GET", "/audit/log", tB);
  ok("§4 her role in B is B's (staff): admin pages refuse", adm.status === 200 && admA.status === 403, [adm.status, admA.status]);
  await q(`UPDATE org_memberships SET revoked_at=NOW() WHERE user_id=$1 AND org_id=$2`, [U.two[0], B]).catch(() => {});
  const gone = await api("GET", "/donors", tB);
  ok("§4 ending the membership ends B's session on its next request", gone.status === 401, gone.status);
  await q(`UPDATE org_memberships SET revoked_at=NULL WHERE user_id=$1 AND org_id=$2`, [U.two[0], B]).catch(() => {});

  // ── §5 SUPER-ADMIN ──────────────────────────────────────────────────────
  const noWhy = await api("POST", "/auth/switch-org", tok.sa, { orgId: B });
  ok("§5 a super-admin into a customer org without a reason is refused", noWhy.status === 400 && noWhy.body.error === "reason_required", noWhy.body);
  const REASON = "Ticket 4471: their deposit report total looks off";
  const why = await api("POST", "/auth/switch-org", tok.sa, { orgId: B, reason: REASON });
  ok("§5 with a reason she opens it read-only (a support session)", why.status === 200 && why.body.user && why.body.user.support && why.body.user.support.writable === false, why.status);
  // SIGNAL-1: the audit row is written after the response finishes (middleware/auditTrail.js); wait for it.
  const rowsBQ = () => q(`SELECT summary, org_id FROM fin_audit_log WHERE org_id=$1 AND request_path='/auth/switch-org' ORDER BY created_at DESC LIMIT 1`, [B]);
  const rowsB = (await waitFor(async () => { const r = await rowsBQ(); return r.length === 1 && String(r[0].summary).includes(REASON) ? r : null; }, { timeout: 5000 })) || await rowsBQ();
  ok("§5 the audit row is in B's own log, with the reason", rowsB.length === 1 && String(rowsB[0].summary).includes(REASON), rowsB);
  const log = await api("GET", "/audit/log", tok.adminB);
  ok("§5 and B's admin sees it in their Activity", log.status === 200 && JSON.stringify(log.body).includes(REASON), log.status);
  const demo = await api("POST", "/auth/switch-org", tok.sa, { orgId: DEMO });
  ok("§5 a demo org needs no reason", demo.status === 200 && demo.body.token, demo.body);

  // ── §6 JOINING A SECOND ORG ─────────────────────────────────────────────
  // An address that already has an account accepts SIGNED IN as it, never with
  // a password typed on the public invite page (that would be a guessing door
  // around sign-in and its two-step code).
  const inv6 = await api("POST", "/auth/invite", tok.adminB, { email: U.viewer[2], role: "viewer" });
  ok("§6 B's admin can invite an address that has an account in A", inv6.status === 200, inv6.body);
  const [it] = await q(`SELECT token FROM invites WHERE org_id=$1 AND lower(email)=$2 ORDER BY created_at DESC LIMIT 1`, [B, U.viewer[2]]);
  const info = await api("GET", "/auth/invite/" + (it && it.token), null);
  ok("§6 the invite page knows the account exists", info.status === 200 && info.body.existingAccount === true, info.body);
  const noSession = await api("POST", "/auth/invite/accept", null, { token: it && it.token, password: PW });
  ok("§6 her password alone does not accept it", noSession.status === 401 && noSession.body.error === "sign_in_first", noSession.body);
  const wrongOne = await api("POST", "/auth/invite/accept", tok.adminA, { token: it && it.token });
  ok("§6 someone else's session does not accept it", wrongOne.status === 401 && wrongOne.body.error === "sign_in_first", wrongOne.body);
  const [none] = await q(`SELECT COUNT(*)::int AS n FROM org_memberships WHERE user_id=$1 AND org_id=$2`, [U.viewer[0], B]).catch(() => [{ n: -1 }]);
  ok("§6 and nothing joined", none.n === 0, none.n);
  const joined = await api("POST", "/auth/invite/accept", tok.viewer, { token: it && it.token });
  const [m6] = await q(`SELECT role, created_by FROM org_memberships WHERE user_id=$1 AND org_id=$2 AND revoked_at IS NULL`, [U.viewer[0], B]).catch(() => []);
  ok("§6 signed in as herself, she joins B with the invite's role", joined.status === 201 && joined.body.org.id === B && m6 && m6.role === "viewer" && m6.created_by === U.adminB[0], { status: joined.status, m6 });
  const b6 = await api("POST", "/donors", joined.body.token, { name: "Acc1 Viewer In B" });
  ok("§6 and in B she is a viewer too", b6.status === 403 && b6.body.error === "view_only", b6.status);

  await everyPair();
  await rightsHere();
  await ownAccount(inv);
  await whoseNotice();
  await oneReading(VO);
  await twoFactorDoors();

  await wipe();
  await closeDb().catch(() => {});
  summary();
  process.exit(process.exitCode || 0);
})().catch(e => { console.error(e); process.exit(1); });
