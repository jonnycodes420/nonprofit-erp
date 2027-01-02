// ACCESS-2 · staff who see only the people assigned to them. Boots server.js
// in-process (like tenant-matrix and access1-roles), so every route list is
// the LIVE router's: a route added tomorrow is probed tomorrow.
//
//   §1  DECLARED: every route behind sign-in has a portfolio declaration
//       (server/auth/portfolioRoutes.js), and every path parameter of an open
//       one says what it names. A new person-linked route can't ship
//       undeclared. Proven able to fail on a made-up route.
//   §2  THE MATRIX: every open route that names a person (or a gift, a note,
//       a task, a pledge, a household, a relationship) in its path, asked by a
//       portfolio user about someone outside the portfolio, answers exactly as
//       it does about nobody at all (the route's own 404, or the body or role
//       refusal that comes first), for every method. Never a success, never
//       the data, and nothing that tells "hidden" from "not there".
//       Asked three ways (FIX-230): about somebody a colleague owns, somebody
//       nobody owns, and somebody a colleague owns who is in no household.
//   §3  BODIES: every open write, on her own person's paths, with someone
//       outside her portfolio in its body (every spelling at once, then each
//       id-shaped body field the route reads, one at a time), answers 404, and
//       afterwards nothing of hers points at them and their rows are as they were.
//   §4  LISTS: every open read, with no person or with her own, scanned for
//       the hidden person's markers. Home's bundle too.
//   §5  EXACT: her Everyone count, the list, search, ⌘K and export are her
//       portfolio, exactly (the household's member included); the cabinet
//       preset's export is a 403 (ACCESS-3); a new person is hers; her writes inside
//       land; an admin and a staff member who sees everyone are unaffected.
//   §6  ATLAS: asked about someone outside, it can't find them; asked about
//       her own, it answers. The control: an admin's Atlas finds the other.
//       Requests, their lines and their fixes are in §2 and §4 too: hers are the
//       ones she made, about people she sees (FIX-230).
//   §8  HER EDITS KEEP HER PEOPLE (FIX-230): the spouse suggested on a note comes
//       from her people, one she adds is hers, and nobody without an owner
//       leaves her people through her own change to a household.
//   §9  HOUSEHOLDS (FIX-232, tests/lib/theirHouseholds.js): a household is hers
//       only when everybody in it is, on every open read; a task by its person
//       and its household; an answer, and a follow-up to it, by who is hers now.
//   §11 THE EMAILS, UNDO AND HER ANSWERS (FIX-232, tests/lib/theirMail.js): every email
//       Steward writes to her names only her people; Undo brings back what she deleted while
//       it is about somebody of hers; Yes, No and Do all work on what she asked for.
//   §7  THE APP'S LIST (ACCESS-2B): GET /me/portfolio-routes, which the app
//       reads so it asks nothing closed, agrees with the live gate on every
//       param-less read, first match deciding as in Express; a bundle answers
//       a closed part 404 without running it; the Thread is hers only; her
//       sign-in answer carries the flag the app's first reads go by.
//
//   §10 A TASK HANDED TO HER (FIX-253): whoever gives it is told, in the server's own
//       sentence, when she won't see it; the task is saved either way; she is told
//       nothing herself. The sentence is asked of the same rule that hides the task.
//
// Planted defects this suite was watched go red on (ACCESS-2 report):
//   - the gifts route's scope dropped (POST /donors/:id/gifts declared with no
//     person parameter) → §2 red, naming it.
//   - visibleSql left out of the Donors list filter → §4 and §5 red.
//   - portfolio.hiddenOf answering for fewer people than the lists leave out → §2, §3 red (FIX-230).

const PORT = Number(process.env.MATRIX_PORT || 5698);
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
const R = require("../server/auth/portfolioRoutes");

const ORG = "org_acc2p";
const PW = "loadtest1234";
const U = {
  admin: ["u_acc2_admin", "acc2-admin@example.org", "admin", "everyone", true],
  staff: ["u_acc2_staff", "acc2-staff@example.org", "staff", "everyone", true],
  port:  ["u_acc2_port", "acc2-port@example.org", "staff", "assigned", true],
  cab:   ["u_acc2_cab", "acc2-cab@example.org", "staff", "assigned", false],
};
// Her people: two she owns, a household whose primary she owns, and its other
// member (owned by nobody, hers through the household).
const MINE = { a: "d_acc2_mine_a", b: "d_acc2_mine_b", head: "d_acc2_head", member: "d_acc2_member",
  mate: "d_acc2_mate" };   // FIX-230: hers, in a household whose main person nobody owns
// Outside: owned by the admin, and owned by nobody.
const HID = "d_acc2_hid", HID2 = "d_acc2_hid2";
// FIX-230: owned by nobody, the main person of their own household; and owned by the admin, in no household.
const LOOSE = "d_acc2_loose", AWAY = "d_acc2_away";
const OUTSIDE = [HID, HID2, LOOSE, AWAY];
const HIDDEN_MARKS = ["zzquillon", "zzhiddennote", "zzhiddentask", "zzhiddenthread", "7319.47", "731947", "d_acc2_hid", "zzhidden2",
  "zzloose", "acc2_loose", "8429.53", "842953", "zzaway", "acc2_away", "6547.31", "654731", "zzhiddenask", "zzcolleague", "acc2_coll"];
const IDS = {
  own:    { donor: MINE.a, gift: "g_acc2_mine", interaction: "i_acc2_mine", pledge: "p_acc2_mine", task: "t_acc2_mine", household: "h_acc2_mine", relationship: "r_acc2_mine", thread: "th_acc2_mine", request: "vm_acc2_mine", action: "aa_acc2_mine", fix: "af_acc2_mine" },
  nobody: { donor: "acc2_nobody_donor", gift: "acc2_nobody_gift", interaction: "acc2_nobody_note", pledge: "acc2_nobody_pledge", task: "acc2_nobody_task", household: "acc2_nobody_house", relationship: "acc2_nobody_rel", thread: "acc2_nobody_thread", request: "acc2_nobody_request", action: "acc2_nobody_action", fix: "acc2_nobody_fix" },
  hidden: { donor: HID, gift: "g_acc2_hid", interaction: "i_acc2_hid", pledge: "p_acc2_hid", task: "t_acc2_hid", household: "h_acc2_hid", relationship: "r_acc2_cross", thread: "th_acc2_hid", request: "vm_acc2_hid", action: "aa_acc2_hid", fix: "af_acc2_hid" },
  loose:  { donor: LOOSE, gift: "g_acc2_loose", interaction: "i_acc2_loose", pledge: "p_acc2_loose", task: "t_acc2_loose", household: "h_acc2_other", relationship: "r_acc2_loose", thread: "th_acc2_loose", request: "vm_acc2_loose", action: "aa_acc2_loose", fix: "af_acc2_loose" },
  away:   { donor: AWAY, gift: "g_acc2_away", interaction: "i_acc2_away", pledge: "p_acc2_away", task: "t_acc2_away", household: "h_acc2_hid", relationship: "r_acc2_away", thread: "th_acc2_away", request: "vm_acc2_away", action: "aa_acc2_away", fix: "af_acc2_away" },
};
const COLLEAGUES = { request: "vm_acc2_coll", action: "aa_acc2_coll", fix: "af_acc2_coll" };
const SIDES = { hidden: "owned by a colleague", loose: "owned by nobody", away: "owned by a colleague, in no household" };

async function wipe() {
  const ids = Object.values(U).map(u => u[0]);
  await require("./lib/theirHouseholds").wipe(q, ORG);
  await q(`DELETE FROM user_sessions WHERE user_id = ANY($1)`, [ids]).catch(() => {});
  for (const t of ["atlas_fixes", "atlas_actions", "voice_memos", "agent_actions", "donor_relationships", "pledge_installments", "pledges", "interactions", "tasks", "gifts", "threads"])
    await q(`DELETE FROM ${t} WHERE org_id = $1`, [ORG]).catch(() => {});
  await q(`UPDATE donors SET household_id = NULL WHERE org_id = $1`, [ORG]).catch(() => {});
  await q(`DELETE FROM households WHERE org_id = $1`, [ORG]).catch(() => {});
  await q(`DELETE FROM donors WHERE org_id = $1`, [ORG]).catch(() => {});
  await q(`DELETE FROM users WHERE id = ANY($1)`, [ids]).catch(() => {});
}

async function seed() {
  await wipe();
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,plan,subscription_status) VALUES ($1,'Zzacc Two Trust','acc2-portfolio',1,'team','active')
           ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name`, [ORG]);
  await q(`UPDATE orgs SET org_kind='fixture', wealth_scores_team=true WHERE id=$1`, [ORG]).catch(() => {});
  const hash = bcrypt.hashSync(PW, 10);
  for (const [id, email, role, sees, canExport] of Object.values(U)) {
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,$5,$6)`, [id, ORG, email, hash, "Acc2 " + id.slice(8), role]);
    await q(`UPDATE users SET sees=$2, can_export=$3, can_wealth=$3 WHERE id=$1`, [id, sees, canExport]);
  }
  const person = (id, name, owner, extra = "") => q(
    `INSERT INTO donors (id,org_id,name,email,status,stage,total_giving,gift_count,assigned_to,assigned_to_name,created_by,created_by_name)
     VALUES ($1,$2,$3,$4,'active','cultivate',0,0,$5,$6,'system:test','test')`,
    [id, ORG, name, `${id}${extra}@example.org`, owner, owner ? "Acc2 " + owner.slice(8) : null]);
  await person(MINE.a, "Marisol Zzmine", U.port[0]);
  await person(MINE.b, "Teodor Zzmine", U.port[0]);
  await person(MINE.head, "Ines Zzhouse", U.port[0]);
  await person(MINE.member, "Paulo Zzhouse", null);
  // Not a first name another suite could give an organization: morning-email leaves "Quillon Test Works" in the same database,
  // and Atlas then rightly read "Quillon" here as that organization (atlas/otherOrg.js), red whenever the two shared a shard.
  await person(HID, "Zzorvalden Zzquillon", U.admin[0]);
  await person(HID2, "Wren Zzhidden2", null);
  await person(MINE.mate, "Bettina Zzmate", U.port[0]);
  await person(LOOSE, "Ottoline Zzloose", null);
  await person(AWAY, "Casimir Zzaway", U.admin[0]);
  await q(`INSERT INTO households (id,org_id,name,primary_donor_id) VALUES ('h_acc2_other',$1,'The Zzother household',$2)`, [ORG, LOOSE]);
  await q(`UPDATE donors SET household_id='h_acc2_other' WHERE id = ANY($1)`, [[LOOSE, MINE.mate]]);
  await q(`INSERT INTO households (id,org_id,name,primary_donor_id) VALUES ('h_acc2_mine',$1,'The Zzhouse household',$2), ('h_acc2_hid',$1,'The Zzquillon household',$3)`, [ORG, MINE.head, HID]);
  await q(`UPDATE donors SET household_id='h_acc2_mine' WHERE id = ANY($1)`, [[MINE.head, MINE.member]]);
  await q(`UPDATE donors SET household_id='h_acc2_hid' WHERE id = ANY($1)`, [[HID, HID2]]);
  const day = civilDay();
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type) VALUES ('g_acc2_mine',$1,$2,125,$4,'cash'), ('g_acc2_hid',$1,$3,7319.47,$4,'cash')`, [ORG, MINE.a, HID, day]);
  await q(`INSERT INTO interactions (id,org_id,donor_id,type,date,note) VALUES ('i_acc2_mine',$1,$2,'note',$4,'a note on mine'), ('i_acc2_hid',$1,$3,'note',$4,'zzhiddennote about them')`, [ORG, MINE.a, HID, day]);
  await q(`INSERT INTO tasks (id,org_id,donor_id,title,due,assigned_to) VALUES ('t_acc2_mine',$1,$2,'call mine',$5,$4), ('t_acc2_hid',$1,$3,'zzhiddentask call',$5,$4)`, [ORG, MINE.a, HID, U.port[0], day]);
  await q(`INSERT INTO pledges (id,org_id,donor_id,amount,due_date,status) VALUES ('p_acc2_mine',$1,$2,500,$4,'open'), ('p_acc2_hid',$1,$3,9000,$4,'open')`, [ORG, MINE.a, HID, day]);
  // ACCESS-2B: the Thread. One follow-up on her own person, and one she owns on
  // someone outside her portfolio (an owner can change after a thread opens).
  await q(`INSERT INTO threads (id,org_id,donor_id,next_step_type,next_step_label,due_date,opened_on,owner_id,owner_name) VALUES
    ('th_acc2_mine',$1,$2,'call','call mine about spring',$4,$4,$5,'Acc2 port'), ('th_acc2_hid',$1,$3,'call','zzhiddenthread call',$4,$4,$5,'Acc2 port')`, [ORG, MINE.a, HID, day, U.port[0]]);
  await q(`INSERT INTO donor_relationships (id,org_id,donor_id_a,donor_id_b,relationship_type) VALUES ('r_acc2_mine',$1,$2,$3,'friend'), ('r_acc2_cross',$1,$2,$4,'friend')`, [ORG, MINE.a, MINE.b, HID]);
  // FIX-230: the same records on the other two, the task and the follow-up hers.
  for (const [side, amount] of [["loose", 8429.53], ["away", 6547.31]]) {
    const x = IDS[side];
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type) VALUES ($1,$2,$3,$4,$5,'cash')`, [x.gift, ORG, x.donor, amount, day]);
    await q(`INSERT INTO interactions (id,org_id,donor_id,type,date,note) VALUES ($1,$2,$3,'note',$4,$5)`, [x.interaction, ORG, x.donor, day, `zz${side} note`]);
    await q(`INSERT INTO tasks (id,org_id,donor_id,title,due,assigned_to) VALUES ($1,$2,$3,$4,$5,$6)`, [x.task, ORG, x.donor, `zz${side} call`, day, U.port[0]]);
    await q(`INSERT INTO pledges (id,org_id,donor_id,amount,due_date,status) VALUES ($1,$2,$3,9000,$4,'open')`, [x.pledge, ORG, x.donor, day]);
    await q(`INSERT INTO threads (id,org_id,donor_id,next_step_type,next_step_label,due_date,opened_on,owner_id,owner_name) VALUES ($1,$2,$3,'call',$4,$5,$5,$6,'Acc2 port')`, [x.thread, ORG, x.donor, `zz${side} thread`, day, U.port[0]]);
    await q(`INSERT INTO donor_relationships (id,org_id,donor_id_a,donor_id_b,relationship_type) VALUES ($1,$2,$3,$4,'friend')`, [x.relationship, ORG, MINE.a, x.donor]);
  }
  // FIX-230: what was asked of Atlas. Hers about her person, a colleague's about each outsider and about her person,
  // and (loose) one of her own about somebody who isn't hers any more.
  const asked = async ({ request, action, fix }, by, donorId, line) => {
    await q(`INSERT INTO voice_memos (id,org_id,text,source,status,donor_ids,read,created_by,created_by_name) VALUES ($1,$2,$3,'atlas','done',$4,'{"atlas":{},"took":{}}',$5,'test')`, [request, ORG, line, JSON.stringify([donorId]), by]);
    await q(`INSERT INTO atlas_actions (id,org_id,request_id,kind,state,line,donor_id,place,waits,undoable,actor_id,created_by,created_by_name) VALUES ($1,$2,$3,'task','waiting',$4,$5,'tasks',true,false,'system:atlas',$6,'test')`, [action, ORG, request, line, donorId, by]);
    await q(`INSERT INTO atlas_fixes (id,org_id,request_id,kind,card,plan,state,created_by,created_by_name) VALUES ($1,$2,$3,'edit',$4,'[]','proposed',$5,'test')`, [fix, ORG, request, JSON.stringify({ title: line, after: { tab: "donor", donorId } }), by]);
  };
  await asked(IDS.own, U.port[0], MINE.a, "asked by me about mine");
  await asked(IDS.hidden, U.admin[0], HID, "zzhiddenask about them");
  await asked(IDS.loose, U.port[0], LOOSE, "zzloose ask");
  await asked(IDS.away, U.admin[0], AWAY, "zzaway ask");
  await asked(COLLEAGUES, U.admin[0], MINE.b, "zzcolleague ask about one of hers");
}

// The hidden people's rows, so a refused write can be shown to have changed nothing.
async function hiddenPrint() {
  const [r] = await q(`SELECT
      (SELECT md5(string_agg(row_to_json(d)::text, '|' ORDER BY d.id)) FROM (SELECT id,name,email,stage,status,assigned_to,household_id,deleted_at,archived_at,tags,notes FROM donors WHERE id = ANY($1)) d) AS people,
      (SELECT COUNT(*) FROM gifts WHERE donor_id = ANY($1))::int AS gifts,
      (SELECT COUNT(*) FROM interactions WHERE donor_id = ANY($1))::int AS notes,
      (SELECT string_agg(t.id || ':' || COALESCE(t.done, 0) || ':' || t.title || ':' || (t.voided_at IS NULL), '|' ORDER BY t.id) FROM tasks t WHERE t.donor_id = ANY($1)) AS tasks,
      (SELECT string_agg(p.id || ':' || p.amount || ':' || p.status, '|' ORDER BY p.id) FROM pledges p WHERE p.donor_id = ANY($1)) AS pledges,
      (SELECT COUNT(*) FROM donor_relationships WHERE donor_id_a = ANY($1) OR donor_id_b = ANY($1))::int AS rels,
      (SELECT md5(string_agg(row_to_json(h)::text, '|' ORDER BY h.id)) FROM households h WHERE h.org_id = $2) AS households,
      (SELECT string_agg(a.id || ':' || a.state || ':' || (a.seen_at IS NULL), '|' ORDER BY a.id) FROM atlas_actions a WHERE a.org_id = $2 AND a.id = ANY($3)) AS atlas_lines,
      (SELECT string_agg(m.id || ':' || m.status || ':' || (m.undone_at IS NULL), '|' ORDER BY m.id) FROM voice_memos m WHERE m.org_id = $2 AND m.id = ANY($4)) AS atlas_requests,
      (SELECT string_agg(f.id || ':' || f.state, '|' ORDER BY f.id) FROM atlas_fixes f WHERE f.org_id = $2 AND f.id = ANY($5)) AS atlas_fixes`,
  [OUTSIDE, ORG, ...["action", "request", "fix"].map(k => [COLLEAGUES[k], ...Object.keys(SIDES).map(x => IDS[x][k])])]);
  return r;
}

// THE INDEPENDENT KEY: what a path parameter names, read by this suite from
// the path's own words, never from the declarations it is checking. A route
// declared as naming no person when its path says it does is still probed.
const SEG = { donors: "donor", people: "donor", gifts: "gift", interactions: "interaction", pledges: "pledge", tasks: "task",
  households: "household", "donor-relationships": "relationship", threads: "thread", drift: "donor" };
function kindOf(path, name) {
  if (/donor|person/i.test(name)) return "donor";
  if (/^gift/i.test(name)) return "gift";
  if (/^household/i.test(name)) return "household";
  const segs = String(path).split("/"), i = segs.indexOf(":" + name);
  if (name === "id" && segs[1] === "atlas") return { atlas: "request", actions: "action", fixes: "fix" }[segs[i - 1]] || null;
  return name === "id" && i > 0 ? SEG[segs[i - 1]] || null : null;
}
// An Express path with its params filled from one side's ids.
function fill(route, side) {
  return String(route.path).replace(/:(\w+)(\([^)]*\))?\??/g, (m, name) => {
    const kind = kindOf(route.path, name);
    return kind ? encodeURIComponent(IDS[side][kind] || "x") : "x";
  }).replace(/\*/g, "x");
}
const personParams = route => (String(route.path).match(/:(\w+)/g) || []).map(s => s.slice(1)).filter(n => kindOf(route.path, n));
// What a body field names, read from its own words (this suite's key, not the
// gate's list): a person, a household, or a record hanging off a person.
const bodyKind = k => /household/i.test(k) ? "household" : /gift/i.test(k) ? "gift" : /pledge/i.test(k) ? "pledge"
  : /interaction/i.test(k) ? "interaction" : /^task/i.test(k) ? "task"
  : /donor|person|people|member|related|attendee|recipient|match|^ids$|primary|secondary|kept|merged/i.test(k) ? "donor" : null;
const leaked = text => HIDDEN_MARKS.filter(m => String(text || "").toLowerCase().includes(m));
const WRITE = new Set(["POST", "PUT", "PATCH", "DELETE"]);
// Routes that end a session, or run far too long to probe in a loop; each named with its reason.
const SKIP = new Set([
  "POST /auth/logout",            // signs her out; probed last in §5 instead
  "POST /me/sessions/sign-out-others",
  "POST /auth/switch-org",
]);

(async () => {
  console.log("access2-portfolio (ACCESS-2)");
  const app = require("../server.js");
  await require("./helpers").untilReady();
  // §0 THE WINDOW (FLAKE-5): this suite's server shares its event loop. A kept-alive
  // socket from /ready, then the loop blocked past Node's 5 s keep-alive timeout
  // (the router walk below took ~5.4 s on CI), then a request: on Linux the server's
  // timer used to close that socket under the request (ECONNRESET, "fetch failed").
  const srv0 = require("./lib/inProcessServer").inProcessServer(process.env.BASE);
  ok("§0 the in-process server closes no kept-alive socket on its own timer", !!srv0 && srv0.keepAliveTimeout === 0, srv0 && srv0.keepAliveTimeout);
  await api("GET", "/ready");
  const blockedAt = performance.now();
  while (performance.now() - blockedAt < 7000) { /* the loop blocked 7 s, as a long synchronous walk does */ }
  const after = await api("POST", "/auth/login", null, { email: "nobody-acc2@example.org", password: "not-it" }).catch(e => ({ status: 0, err: (e.cause && e.cause.code) || e.message }));
  ok("§0 a request on that socket after the loop was blocked 7 s is answered, not reset", after.status === 401, after.err || after.status);
  await seed();
  const inv = buildInventory(app);
  ok(`live router walked: ${inv.length} routes`, inv.length > 300, inv.length);
  const signed = inv.filter(r => r.auth.some(a => /requireAuth/.test(a)) && !r.auth.includes("requireSuperAdmin"));
  const tok = {};
  for (const k of Object.keys(U)) tok[k] = await login(U[k][1], PW);
  ok("every fixture signed in", Object.values(tok).every(Boolean));

  // ── §1 DECLARED ───────────────────────────────────────────────────────────
  const undeclared = signed.filter(r => !R.declarationFor(r.method, r.path)).map(r => `${r.method} ${r.path}`);
  ok(`§1 every one of ${signed.length} signed-in routes has a portfolio declaration`, !undeclared.length, undeclared.slice(0, 40));
  const open = signed.filter(r => R.declarationFor(r.method, r.path).cls !== "closed");
  const unnamed = [];
  for (const r of open) for (const n of (String(r.path).match(/:(\w+)/g) || []).map(s => s.slice(1)))
    if (R.paramKind(r.path, n, R.declarationFor(r.method, r.path)) === undefined) unnamed.push(`${r.method} ${r.path} :${n}`);
  ok(`§1 every parameter of the ${open.length} open routes says what it names`, !unnamed.length, unnamed.slice(0, 40));
  // Proven able to fail: a route nobody declared, and an open one with an unnamed parameter.
  ok("§1 the check fails on a made-up route nobody declared", R.declarationFor("GET", "/zz-new-surface/:personRef") === null);
  ok("§1 and on an open route whose parameter says nothing", R.paramKind("/donors/:id/zz/:thing", "thing", R.declarationFor("GET", "/donors/:id/zz/:thing")) === undefined);

  // The control for the Atlas rows: hers opens, and the bell and a page's notes hold hers alone, counted alone.
  const bell0 = await api("GET", "/atlas/activity", tok.port), notes0 = await api("GET", "/atlas/notes?place=tasks", tok.port), own0 = await api("GET", `/atlas/${IDS.own.request}`, tok.port);
  const idsIn = t => [...new Set(String(t || "").match(/aa_acc2_[a-z]+/g) || [])].sort().join(",");
  ok("§4 the bell and a page's notes show her own lines about her own people, and the bell counts only those",
    idsIn(bell0.text) === IDS.own.action && bell0.body.waiting === 1 && idsIn(notes0.text) === IDS.own.action, { bell: idsIn(bell0.text), waiting: bell0.body && bell0.body.waiting, notes: idsIn(notes0.text) });
  const bellA = await api("GET", "/atlas/activity", tok.admin), bellS = await api("GET", "/atlas/activity", tok.staff);
  ok("§4 an admin's bell, and that of staff who see everyone, are as they were", [bellA, bellS].every(b => b.body && b.body.waiting === 5 && b.text.includes(IDS.hidden.action) && b.text.includes(IDS.own.action)), [bellA, bellS].map(b => b.body && b.body.waiting));
  ok("§6 her own request opens", own0.status === 200 && own0.text.includes(IDS.own.action), own0.status);
  const about = [];
  for (const [m, path] of [["GET", `/atlas/${COLLEAGUES.request}`], ["POST", `/atlas/${COLLEAGUES.request}/undo`], ["POST", `/atlas/${COLLEAGUES.request}/discard`], ["POST", `/atlas/actions/${COLLEAGUES.action}/dismiss`], ["POST", `/atlas/fixes/${COLLEAGUES.fix}/discard`]]) {
    const r = await api(m, path, tok.port, m === "POST" ? {} : undefined);
    if (r.status !== 404) about.push(`${m} ${path} → ${r.status}`);
  }
  ok("§6 a colleague's request is a 404 to her, even about one of her people", !about.length, about);

  // ── §2 THE MATRIX ─────────────────────────────────────────────────────────
  const before = await hiddenPrint();
  const paramRoutes = open.filter(r => personParams(r).length && !SKIP.has(`${r.method} ${r.path}`));
  // The same request about nobody at all: the answer a hidden person must get,
  // byte for byte (ids aside). A write carries a plausible body, so a route
  // whose scope was dropped WRITES, and the answers differ.
  const SINK = { amount: 25, date: civilDay(), due: civilDay(), type: "note", note: "acc2 probe", title: "acc2 probe", name: "Acc2 Probe",
    stage: "cultivate", status: "active", text: "acc2 probe", kind: "note", tag: "acc2", relationshipType: "friend", interval: "month" };
  const norm = t => String(t || "").replace(/(d|g|i|p|t|h|r|th|vm|aa|af)_acc2_(hid|cross|loose|away|other)|acc2_nobody_[a-z]+/g, "<id>")
    .replace(/"(at|now|created_at|updated_at|ms|took)":"?[^",}]*"?/g, "");
  for (const [side, who] of Object.entries(SIDES)) {
    const notHidden = [];
    let as404 = 0;
    for (const r of paramRoutes) {
      const body = WRITE.has(r.method) ? SINK : undefined;
      const res = await api(r.method, fill(r, side), tok.port, body);
      const nob = await api(r.method, fill(r, "nobody"), tok.port, body);
      if (res.status === 404) as404++;
      if (res.status !== nob.status || norm(res.text) !== norm(nob.text) || res.status < 300 || leaked(res.text).length)
        notHidden.push(`${r.method} ${r.path} → ${res.status} (nobody: ${nob.status}) ${leaked(res.text).join(",")}`);
    }
    ok(`§2 all ${paramRoutes.length} open person-linked routes answer about someone outside her portfolio (${who}) exactly as about nobody, never a success`, !notHidden.length, notHidden.slice(0, 40));
    ok(`§2 and most are the route's own 404 (${as404} of ${paramRoutes.length}; the rest refuse the body or the role first, as for nobody)`, as404 > paramRoutes.length / 2, as404);
  }
  const after2 = await hiddenPrint();
  ok("§2 and nothing of theirs changed", JSON.stringify(before) === JSON.stringify(after2), { before, after: after2 });

  const seenAll = await api("POST", "/atlas/notes/seen", tok.port, { ids: [COLLEAGUES.action, IDS.hidden.action, IDS.own.action] });
  const seenRows = await q(`SELECT id FROM atlas_actions WHERE org_id=$1 AND seen_at IS NOT NULL`, [ORG]);
  ok("§2 marking notes seen marks only hers", seenAll.status === 200 && seenRows.length === 1 && seenRows[0].id === IDS.own.action, seenRows);

  // ── §3 BODIES ─────────────────────────────────────────────────────────────
  const writes = open.filter(r => WRITE.has(r.method) && !SKIP.has(`${r.method} ${r.path}`));
  const every = x => ({ donor_id: x.donor, donorId: x.donor, donor_ids: [x.donor], donorIds: [x.donor], ids: [x.donor], personId: x.donor, person_id: x.donor,
    household_id: x.household, householdId: x.household, relatedDonorId: x.donor, primaryDonorId: x.donor, memberIds: [x === IDS.hidden ? HID2 : x.donor],
    giftId: x.gift, gift_id: x.gift, pledgeId: x.pledge, interactionId: x.interaction, taskId: x.task, matchId: x.donor });
  for (const [side, who] of Object.entries(SIDES)) {
    const theirs = IDS[side], allAtOnce = [], oneAtATime = [];
    for (const r of writes) {
      const path = fill(r, "own");
      const res = await api(r.method, path, tok.port, every(theirs));
      if (res.status !== 404) allAtOnce.push(`${r.method} ${r.path} → ${res.status}`);
      const fields = [...new Set([...((r.params && r.params.body) || []).filter(k => /(^|_)(id|ids)$|Id[s]?$/i.test(k)), "donorId"])];
      for (const k of fields) {
        const kind = bodyKind(k);
        const id = kind ? theirs[kind] : theirs.donor;
        const one = await api(r.method, path, tok.port, { [k]: /ids$/i.test(k) ? [id] : id });
        if (kind && one.status !== 404) oneAtATime.push(`${r.method} ${r.path} {${k}} → ${one.status}`);
      }
    }
    ok(`§3 all ${writes.length} open writes answer 404 with someone outside her portfolio (${who}) in the body (every spelling at once)`, !allAtOnce.length, allAtOnce.slice(0, 40));
    ok("§3 and with each person-shaped body field the route reads, one at a time (the others are judged by the rows below)", !oneAtATime.length, oneAtATime.slice(0, 40));
  }
  const after3 = await hiddenPrint();
  ok("§3 their rows are as they were", JSON.stringify(before) === JSON.stringify(after3), { before, after: after3 });
  const pointing = await q(`SELECT 'gift' AS t, id FROM gifts WHERE org_id=$1 AND (donor_id = ANY($2) OR soft_credit_donor_id = ANY($2)) AND id NOT LIKE 'g_acc2_%'
                            UNION ALL SELECT 'rel', id FROM donor_relationships WHERE org_id=$1 AND NOT (id = ANY($3)) AND (donor_id_a = ANY($2) OR donor_id_b = ANY($2))
                            UNION ALL SELECT 'task', id FROM tasks WHERE org_id=$1 AND donor_id = ANY($2) AND NOT (id = ANY($4))
                            UNION ALL SELECT 'member', id FROM donors WHERE org_id=$1 AND household_id IN ('h_acc2_hid', 'h_acc2_other') AND NOT (id = ANY($2)) AND id <> $5`,
      [ORG, OUTSIDE, Object.keys(SIDES).map(k => IDS[k].relationship), Object.keys(SIDES).map(k => IDS[k].task), MINE.mate])
    .catch(async () => q(`SELECT 'gift' AS t, id FROM gifts WHERE org_id=$1 AND donor_id = ANY($2) AND id NOT LIKE 'g_acc2_%'`, [ORG, OUTSIDE]));
  ok("§3 nothing of hers points at them afterwards", !pointing.length, pointing);

  // ── §4 LISTS ──────────────────────────────────────────────────────────────
  const reads = open.filter(r => r.method === "GET" && !SKIP.has(`GET ${r.path}`));
  const leaks4 = [];
  for (const r of reads) {
    const res = await api("GET", fill(r, "own"), tok.port);
    const l = leaked(res.text);
    if (l.length) leaks4.push(`GET ${r.path} → ${res.status} ${l.join(",")}`);
  }
  // Home's bundle: each part is its own route, run as her.
  const homeReads = ["/donors/counts", "/tasks", "/tasks/counts", "/donors/stage-counts", "/drift", "/threads", "/dashboard/home", "/fundraising/overview", "/insights", "/me", "/org/team", "/donors/birthdays-near", "/home/owners", "/home/lead"];
  const hb = await api("GET", "/home/bundle?" + homeReads.map(p => "p=" + encodeURIComponent(p)).join("&"), tok.port);
  if (leaked(hb.text).length) leaks4.push(`GET /home/bundle → ${leaked(hb.text).join(",")}`);
  const pb = await api("GET", `/donors/${MINE.a}/bundle`, tok.port);
  if (leaked(pb.text).length) leaks4.push(`GET /donors/:id/bundle (her own) → ${leaked(pb.text).join(",")}`);
  ok(`§4 none of ${reads.length} open reads (her own person where one is named), nor Home's bundle, shows anyone outside her portfolio`, !leaks4.length, leaks4.slice(0, 40));
  ok("§4 Home's bundle answers (its parts are each gated)", hb.status === 200, hb.status);

  // ── §5 EXACT ──────────────────────────────────────────────────────────────
  const mineSet = Object.values(MINE).sort();
  const list = await api("GET", "/donors?limit=500&roleCounts=1", tok.port);
  const listIds = ((list.body && list.body.donors) || []).map(d => d.id).sort();
  ok("§5 her Donors list is her portfolio exactly (the household's member included)", JSON.stringify(listIds) === JSON.stringify(mineSet), listIds);
  ok("§5 its total and Everyone count are hers", list.body && list.body.total === mineSet.length && list.body.roleCounts && list.body.roleCounts.everyone === mineSet.length, list.body && { total: list.body.total, rc: list.body.roleCounts });
  const sums = await fetch(`${process.env.BASE}/donors/summaries`, { headers: { Authorization: "Bearer " + tok.port } });
  ok("§5 the shell's Everyone (X-Total-Count) is hers", sums.headers.get("x-total-count") === String(mineSet.length), sums.headers.get("x-total-count"));
  const cnt = await api("GET", "/donors/counts", tok.port);
  ok("§5 /donors/counts counts her people", cnt.body && cnt.body.total === mineSet.length, cnt.body);
  const s1 = await api("GET", "/search?q=zz", tok.port);
  const found = ((s1.body && s1.body.results) || []).filter(x => x.kind === "person").map(x => x.id).sort();
  ok("§5 search (⌘K) finds her people and nobody else", JSON.stringify(found) === JSON.stringify(mineSet) && !leaked(s1.text).length, { found, leak: leaked(s1.text) });
  const s2 = await api("GET", "/search?q=Zzorvalden", tok.port);
  ok("§5 search for someone outside finds nothing", ((s2.body && s2.body.results) || []).length === 0, s2.body);
  // FIX-101: a close spelling is offered from her own people only.
  const s3 = await api("GET", "/search?q=Zzorvaldn&close=1", tok.port), s4 = await api("GET", "/search?q=Marisl&close=1", tok.port), s5 = await api("GET", "/search?q=Zzorvaldn&close=1", tok.admin);
  ok("§5 a misspelled name never offers someone outside her people", ((s3.body && s3.body.results) || []).length === 0 && !leaked(s3.text).length && ((s5.body && s5.body.results) || []).some(x => x.id === HID), s3.body);
  ok("§5 and still offers one of hers", ((s4.body && s4.body.results) || []).some(x => x.id === MINE.a && x.close), s4.body);
  const ex = await api("GET", "/donors/export/csv", tok.port);
  const rows = String(ex.text || "").trim().split("\n").slice(1);
  ok("§5 her export is her portfolio exactly", ex.status === 200 && rows.length === mineSet.length && !leaked(ex.text).length, { status: ex.status, rows: rows.length });
  const exCab = await api("GET", "/donors/export/csv", tok.cab);
  ok("§5 the Campaign cabinet's export is off (403: a capability, not a person; ACCESS-3)", exCab.status === 403 && !leaked(exCab.text).length, exCab.status);
  const wsCab = await api("GET", `/donors/${MINE.a}`, tok.cab);
  ok("§5 the Campaign cabinet sees no Wealth Score", wsCab.status === 404 || !/"wealth_rating":\s*\d/.test(wsCab.text || ""), wsCab.status);
  const touch = await api("POST", `/donors/${MINE.a}/interactions`, tok.port, { type: "call", note: "acc2 call inside", date: civilDay() });
  ok("§5 logging a touch on her own person works", touch.status < 300, touch.status);
  const gift = await api("POST", `/donors/${MINE.a}/gifts`, tok.port, { amount: 40, date: civilDay(), type: "cash" });
  ok("§5 adding a gift to her own person works", gift.status < 300, [gift.status, gift.body]);
  const made = await api("POST", "/donors", tok.port, { name: "Odalys Zznewone", assignedTo: U.admin[0] });
  const [owner] = made.body && made.body.id ? await q(`SELECT assigned_to FROM donors WHERE id=$1`, [made.body.id]) : [null];
  ok("§5 a person she creates is hers, whoever the form named", made.status < 300 && owner && owner.assigned_to === U.port[0], [made.status, owner]);
  const adm = await api("GET", "/donors?limit=500&roleCounts=1", tok.admin);
  ok("§5 an admin is unaffected: everyone, theirs included", adm.body && adm.body.total >= 7 && (adm.body.donors || []).some(d => d.id === HID), adm.body && adm.body.total);
  const admOne = await api("GET", `/donors/${HID}`, tok.admin);
  ok("§5 and opens someone outside her portfolio", admOne.status === 200, admOne.status);
  // FIX-230: nobody's people stay open to everyone who sees everyone, and somebody she adds is hers to open and change.
  const sees = [];
  for (const k of ["admin", "staff"]) for (const side of ["loose", "away"]) {
    const x = IDS[side];
    const got = [await api("GET", `/donors/${x.donor}`, tok[k]), await api("PUT", `/tasks/${x.task}`, tok[k], { title: `zz${side} call` }), await api("POST", `/donors/${x.donor}/interactions`, tok[k], { type: "call", note: "acc2 call by someone who sees everyone", date: civilDay() })];
    if (got.some(g => g.status >= 300)) sees.push([k, side, got.map(g => g.status)]);
  }
  ok("§5 an admin and a staff member who sees everyone open and change someone nobody owns, and someone in no household", !sees.length, sees);
  const madeId = made.body && made.body.id;
  const hers = [await api("GET", `/donors/${madeId}`, tok.port), await api("POST", `/donors/${madeId}/gifts`, tok.port, { amount: 15, date: civilDay(), type: "cash" }), await api("GET", `/donors/${MINE.member}`, tok.port), await api("GET", `/donors/${MINE.mate}`, tok.port)];
  ok("§5 she opens and changes the person she added, and opens her household's member nobody owns", hers.every(h => h.status < 300), hers.map(h => h.status));
  const st = await api("GET", "/donors?limit=500", tok.staff);
  ok("§5 a staff member who sees everyone is unaffected", st.body && st.body.total >= 7, st.body && st.body.total);
  const team = await api("GET", "/org/team", tok.admin);
  const portRow = (team.body || []).find(u => u.id === U.port[0]);
  ok("§5 Team says who she sees", portRow && portRow.sees === "assigned", portRow);
  const flip = await api("PUT", `/org/users/${U.staff[0]}/access`, tok.admin, { preset: "cabinet" });
  const stNow = await api("GET", "/donors?limit=500", tok.staff);
  ok("§5 an admin's change in Team takes effect on the next request", flip.status === 200 && stNow.body && stNow.body.total === 0, [flip.status, stNow.body && stNow.body.total]);
  const self = await api("PUT", `/org/users/${U.port[0]}/access`, tok.port, { sees: "everyone" });
  ok("§5 she can't widen her own scope", self.status === 403 || self.status === 404, self.status);

  // ── §7 THE APP'S LIST (ACCESS-2B) ─────────────────────────────────────────
  // GET /me/portfolio-routes is what the app reads to ask nothing closed. Its
  // verdict for each param-less read must be the live gate's own answer.
  const pr = await api("GET", "/me/portfolio-routes", tok.port);
  const pats = ((pr.body && pr.body.open) || []).map(([m, re, on]) => [m, new RegExp(re), on]);
  const says = (m, p) => { const h = pats.find(([mm, re]) => mm === m && re.test(p)); return !!(h && h[2]); };
  const disagree = [];
  for (const r of signed.filter(x => x.method === "GET" && !/[:*]/.test(x.path))) {
    const res = await api("GET", r.path, tok.port);
    const gateClosed = res.status === 404 && res.body && res.body.scope === "portfolio";
    if (says("GET", r.path) === gateClosed) disagree.push(`${r.path}: list ${says("GET", r.path) ? "open" : "closed"}, gate ${gateClosed ? "closed" : "open"}`);
  }
  ok(`§7 the app's list of open routes agrees with the gate on every param-less read`, pats.length > 300 && !disagree.length, disagree.slice(0, 20));
  ok("§7 the first matching route decides, as in Express (birthdays is its own route, not /donors/:id)", says("GET", "/donors/birthdays-near") && !says("GET", "/donors/duplicates") && says("GET", `/donors/${MINE.a}`));
  const adminList = await api("GET", "/me/portfolio-routes", tok.admin);
  ok("§7 someone who sees everyone gets no list (the app asks as it always has)", adminList.body && adminList.body.open === null && adminList.body.portfolio === false, adminList.body);
  const hb2 = await api("GET", "/home/bundle?p=" + encodeURIComponent("/grants") + "&p=" + encodeURIComponent("/threads"), tok.port);
  ok("§7 a bundle answers a closed part 404 and runs the open one", hb2.status === 200 && hb2.body["/grants"].status === 404 && hb2.body["/threads"].status === 200, hb2.body && Object.fromEntries(Object.entries(hb2.body).map(([k, v]) => [k, v.status])));
  const th = await api("GET", "/threads", tok.port);
  const thNames = ((th.body && th.body.list) || []).map(x => x.donor_id || x.donorId);
  ok("§7 the Thread is hers: her person's follow-up, not the one on someone outside", th.status === 200 && thNames.includes(MINE.a) && !leaked(th.text).length, { status: th.status, thNames, leak: leaked(th.text) });
  const login2 = await fetch(`${process.env.BASE}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: U.port[1], password: PW }) }).then(r => r.json()).catch(() => null);
  ok("§7 her sign-in answer says she sees only her people (the app's first reads keep to her routes)", login2 && login2.user && login2.user.portfolio === true, login2 && login2.user);

  // ── §8 HER EDITS KEEP HER PEOPLE (FIX-230) ────────────────────────────────
  const noteOn = async (donorId, name) => {
    const n = await api("POST", `/donors/${donorId}/interactions`, tok.port, { type: "call", note: `Lovely call. His wife ${name} joined us.`, date: civilDay() });
    return n.body && (n.body.id || (n.body.interaction && n.body.interaction.id));
  };
  const spouseOf = async (donorId, name) => ((await api("POST", `/interactions/${await noteOn(donorId, name)}/suggest`, tok.port, {})).body.suggestions || []).find(c => c.kind === "spouse");
  const asNobody = await spouseOf(MINE.b, "Zelda Zznobody"), told = [];
  for (const name of ["Zzorvalden Zzquillon", "Ottoline Zzloose", "Casimir Zzaway"]) {
    const c = await spouseOf(MINE.b, name);
    if (!c || c.matchId || !asNobody || JSON.stringify(c).split(name).join("X") !== JSON.stringify(asNobody).split("Zelda Zznobody").join("X")) told.push({ name, c });
  }
  ok("§8 a spouse on a note who is outside her people reads exactly as somebody new", !told.length, { asNobody, told });
  const inHers = await spouseOf(MINE.b, "Marisol Zzmine");
  ok("§8 and one of her people is still offered", inHers && inHers.matchId === MINE.a, inHers);
  const yes = [];
  for (const side of Object.keys(SIDES)) {
    const r = await api("POST", `/interactions/${await noteOn(MINE.b, "Somebody")}/chips`, tok.port, { kind: "spouse", answer: "yes", name: "Somebody Zzelse", matchId: IDS[side].donor });
    const open1 = await api("GET", `/donors/${IDS[side].donor}`, tok.port);
    if (r.status !== 404 || open1.status !== 404) yes.push([side, r.status, open1.status]);
  }
  ok("§8 saying yes to somebody outside her people is a 404, and they stay closed", !yes.length, yes);
  const wed = await api("POST", `/interactions/${await noteOn(MINE.mate, "Freshly Zzwed")}/chips`, tok.port, { kind: "spouse", answer: "yes", name: "Freshly Zzwed" });
  const [w] = await q(`SELECT id, assigned_to, assigned_to_name, household_id FROM donors WHERE org_id=$1 AND name='Freshly Zzwed'`, [ORG]);
  const wOpen = w ? await api("GET", `/donors/${w.id}`, tok.port) : { status: 0 };
  ok("§8 a spouse she adds is hers and opens, whoever leads the household", wed.status === 200 && w.assigned_to === U.port[0] && !!w.assigned_to_name && w.household_id === "h_acc2_other" && wOpen.status === 200, [wed.status, w, wOpen.status]);
  const wedA = await api("POST", `/interactions/${await noteOn(MINE.a, "Another Zzwed")}/chips`, tok.admin, { kind: "spouse", answer: "yes", name: "Another Zzwed" });
  const [wa] = await q(`SELECT id, assigned_to FROM donors WHERE org_id=$1 AND name='Another Zzwed'`, [ORG]);
  ok("§8 one an admin adds has no owner, as before", wedA.status === 200 && wa && wa.assigned_to === null, [wedA.status, wa]);

  const H = "/households/h_acc2_mine", mineAgain = async () => {
    await q(`INSERT INTO households (id,org_id,name,primary_donor_id,created_by) VALUES ('h_acc2_mine',$1,'The Zzhouse household',$2,$3) ON CONFLICT (id) DO UPDATE SET primary_donor_id=$2, created_by=$3`, [ORG, MINE.head, U.port[0]]);
    await q(`UPDATE donors SET household_id = CASE WHEN id = ANY($2) THEN 'h_acc2_mine' END, assigned_to = CASE WHEN id = $3 THEN NULL WHEN id = $5 THEN $6 ELSE $4 END WHERE org_id=$1 AND id = ANY($2)`,
      [ORG, [MINE.head, MINE.b, MINE.member, HID2], MINE.member, U.port[0], HID2, U.admin[0]]);
  };
  const ownerOf = async id => (await q(`SELECT assigned_to FROM donors WHERE id=$1`, [id]))[0].assigned_to;
  const opens = async id => (await api("GET", `/donors/${id}`, tok.port)).status;
  await mineAgain();   // her household: two of hers, one nobody owns, and one a colleague owns
  const out1 = await api("PUT", H, tok.port, { memberIds: [MINE.head, MINE.b, HID2] });
  const o1 = [out1.status, await opens(MINE.member), await ownerOf(MINE.member)];
  const back1 = await api("PUT", H, tok.port, { memberIds: [MINE.head, MINE.b, HID2, MINE.member] });
  ok("§8 a member nobody owns, taken out of her household, is still hers and can be put back", o1[0] === 200 && o1[1] === 200 && o1[2] === U.port[0] && back1.status === 200, [...o1, back1.status, back1.body]);
  await mineAgain();
  const lead = await api("PUT", H, tok.port, { primaryDonorId: MINE.member });
  const l1 = [lead.status, (await api("GET", H, tok.port)).status, await opens(MINE.member), (await api("PUT", H, tok.port, { primaryDonorId: MINE.head })).status];
  ok("§8 a member nobody owns can lead her household and step down again", l1.every(x => x === 200), l1);
  await mineAgain();
  const out2 = await api("PUT", H, tok.port, { memberIds: [MINE.head, MINE.b, MINE.member] });
  ok("§8 a colleague's person taken out stays the colleague's", out2.status === 200 && await ownerOf(HID2) === U.admin[0] && await opens(HID2) === 404 && await ownerOf(MINE.member) === null, [out2.status, await ownerOf(HID2)]);
  await mineAgain();
  const outA = await api("PUT", H, tok.admin, { memberIds: [MINE.head, MINE.b, HID2] });
  ok("§8 an admin's change gives nobody an owner", outA.status === 200 && await ownerOf(MINE.member) === null, outA.status);
  await mineAgain();
  const del = await api("DELETE", H, tok.port);
  ok("§8 removing her household leaves its member nobody owned with her", del.status === 200 && await opens(MINE.member) === 200, [del.status, await ownerOf(MINE.member)]);

  // ── §6 ATLAS ──────────────────────────────────────────────────────────────
  const at = await api("POST", "/atlas", tok.port, { text: "Tell me about Zzorvalden Zzquillon" });
  const lines = ((at.body && at.body.request && at.body.request.lines) || []).map(x => `${x.kind}: ${x.line}`);
  ok("§6 Atlas asked about someone outside her portfolio can't find them", at.status < 300 && lines.length > 0 && lines.every(l => !/^(found|answer):/.test(l))
    && !lines.join(" ").includes("7,319") && !(at.text || "").includes(HID), { status: at.status, lines });
  const at2 = [];
  for (const [side, name] of [["loose", "Ottoline Zzloose"], ["away", "Casimir Zzaway"]]) {
    const a = await api("POST", "/atlas", tok.port, { text: `Tell me about ${name}` });
    const ls = ((a.body && a.body.request && a.body.request.lines) || []).map(x => `${x.kind}: ${x.line}`);
    if (a.status >= 300 || !ls.length || ls.some(l => /^(found|answer):/.test(l)) || /8,429|6,547/.test(ls.join(" ")) || (a.text || "").includes(IDS[side].donor)) at2.push({ side, status: a.status, ls });
  }
  ok("§6 nor someone nobody owns, nor someone in no household", !at2.length, at2);
  const atMine = await api("POST", "/atlas", tok.port, { text: "Tell me about Marisol Zzmine" });
  const mineLines = ((atMine.body && atMine.body.request && atMine.body.request.lines) || []).map(x => `${x.kind}: ${x.line}`);
  ok("§6 and about her own, it answers", atMine.status < 300 && mineLines.some(l => /^answer:|^found:/.test(l)), mineLines);
  const atAdm = await api("POST", "/atlas", tok.admin, { text: "Tell me about Zzorvalden Zzquillon" });
  const admLines = ((atAdm.body && atAdm.body.request && atAdm.body.request.lines) || []).map(x => `${x.kind}: ${x.line}`);
  ok("§6 the control: an admin's Atlas finds them", admLines.some(l => /^answer:|^found:/.test(l)), admLines);

  // ── §10 A TASK HANDED TO HER (FIX-253) ────────────────────────────────────
  {
    const her = U.port[0], made = [];
    const [was] = await q("SELECT sees, can_export, can_wealth FROM users WHERE id=$1", [U.staff[0]]);
    await q("UPDATE users SET sees='everyone' WHERE id=$1", [U.staff[0]]);   // §5 left them limited
    const isnt = (name, first) => `Acc2 sees only people assigned to them, and ${name} isn't one of them. This task won't show for Acc2 until ${first} is assigned to them.`;
    const house = "Acc2 sees only people assigned to them, and not everybody in this household is. This task won't show for Acc2.";
    // [what it is about, who gets it, what the giver is told, whether it shows for whoever it is given to]
    const CASES = [
      ["a colleague's person", { donorId: HID }, her, isnt("Zzorvalden Zzquillon", "Zzorvalden"), false],
      ["somebody nobody owns", { donorId: LOOSE }, her, isnt("Ottoline Zzloose", "Ottoline"), false],
      ["her own person", { donorId: MINE.a }, her, null, true],
      ["a household partly hers", { householdId: "h_acc2_other" }, her, house, false],
      ["nobody at all", {}, her, null, true],
      ["a colleague's person, given to somebody who sees everyone", { donorId: HID }, U.staff[0], null, true],
    ];
    for (const who of ["admin", "staff"]) for (const [what, about, owner, want, shows] of CASES) {
      const before = await api("POST", "/tasks/owner-sees", tok[who], { ownerId: owner, ...about });
      const t = await api("POST", "/tasks", tok[who], { title: "Zzhanded over", due: civilDay(), assignedTo: owner, ...about });
      const id = t.body && t.body.id, ownerTok = owner === her ? tok.port : tok.staff;
      made.push(id);
      const after = await api("POST", "/tasks/owner-sees", tok[who], { ownerId: owner, taskIds: [id] });
      const again = await api("PATCH", `/tasks/${id}`, tok[who], { assignedTo: owner });
      const old = await api("PUT", `/tasks/${id}`, tok[who], { title: "Zzhanded over", due: civilDay(), assignedTo: owner });
      const [row] = await q("SELECT assigned_to FROM tasks WHERE id=$1", [id]);
      const seen = (await api("GET", `/tasks/${id}`, ownerTok)).status;
      ok(`§10 ${who} gives a task about ${what}: saved, and told ${want ? "it won't show" : "nothing"}`, before.status === 200 && before.body.sentence === want && t.status === 201 && (t.body.ownerNote || null) === want
        && after.body.sentence === want && again.status === 200 && (again.body.ownerNote || null) === want && old.status === 200 && (old.body.ownerNote || null) === want && row.assigned_to === owner && (seen === 200) === shows,
        { before: before.body, made: t.status, note: t.body && t.body.ownerNote, after: after.body, again: again.body && again.body.ownerNote, old: old.body && old.body.ownerNote, seen });
    }
    // Several at once: two of five aren't hers.
    const five = [];
    for (const donorId of [HID, AWAY, MINE.a, MINE.b, null]) five.push((await api("POST", "/tasks", tok.admin, { title: "Zzmany", due: civilDay(), donorId })).body.id);
    made.push(...five);
    const line = "2 of these 5 tasks won't show for Acc2: they are about people who aren't assigned to them.";
    const ask = await api("POST", "/tasks/owner-sees", tok.admin, { ownerId: her, taskIds: five });
    const many = await api("POST", "/tasks/bulk", tok.admin, { action: "reassign", ids: five, assignedTo: her });
    ok("§10 five at once, two not hers: counted before and after, and all five saved", ask.body.sentence === line && many.status === 200 && many.body.changed.length === 5 && many.body.sentence === `Reassigned 5 tasks to Acc2 ort. ${line}`, { ask: ask.body, many: many.body && many.body.sentence });
    const [saved] = await q("SELECT sentence FROM write_effects WHERE org_id=$1 AND parent_kind='tasks_bulk' ORDER BY created_at DESC LIMIT 1", [ORG]);
    ok("§10 the line the whole team reads says only what was done", saved && saved.sentence === "Reassigned 5 tasks to Acc2 ort.", saved);
    const all = await api("POST", "/tasks/bulk", tok.admin, { action: "reassign", ids: five, assignedTo: U.staff[0] });
    ok("§10 five given to somebody who sees everyone: nothing to say", all.body.sentence === "Reassigned 5 tasks to Acc2 taff.", all.body && all.body.sentence);
    // She is told nothing: not about herself, not about a colleague's person, and not that a household hides anybody.
    const hers = [];
    for (const [side, body] of [["person", { donorId: HID }], ["nobody's", { donorId: LOOSE }], ["household", { householdId: "h_acc2_other" }], ["task", { taskIds: [made[0]] }], ["her own", { donorId: MINE.a }]]) {
      const r = await api("POST", "/tasks/owner-sees", tok.port, { ownerId: U.cab[0], ...body });
      if ((r.body && r.body.sentence) || /zzquillon|zzloose|assigned to them/i.test(r.text || JSON.stringify(r.body))) hers.push({ side, r: r.body });
    }
    const own = await api("POST", "/tasks", tok.port, { title: "Zzfrom her", due: civilDay(), donorId: MINE.a, assignedTo: U.cab[0] });
    made.push(own.body && own.body.id);
    ok("§10 somebody limited themselves is told nothing, and their task is saved", !hers.length && own.status === 201 && !("ownerNote" in own.body), { hers, own: own.status });
    await q("DELETE FROM tasks WHERE org_id=$1 AND id = ANY($2)", [ORG, made.filter(Boolean)]);
    await q("DELETE FROM write_effects WHERE org_id=$1 AND parent_kind='tasks_bulk'", [ORG]);
    await q("UPDATE users SET sees=$2 WHERE id=$1", [U.staff[0], was.sees]);
  }

  // ── §9 HOUSEHOLDS, TASKS AND ANSWERS (FIX-232) ────────────────────────────
  await require("./lib/theirHouseholds").run({ ok, q, api, ORG, U, tok, reads, civilDay });

  // ── §11 STAFF EMAILS, UNDO, AND ANSWERING WHAT THEY ASKED FOR (FIX-232 part 2) ──
  await require("./lib/theirMail").run({ ok, q, api, ORG, U, tok, civilDay });

  await wipe();
  await closeDb();
  summary();
  process.exit(process.exitCode || 0);
})().catch(async e => { console.error(e); process.exitCode = 1; try { await closeDb(); } catch {} process.exit(1); });
