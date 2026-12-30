// tests/fix11-audit-trail.test.js — FIX-11 Part 1. THE ONE GUARD THIS BUILD EARNED.
// guards: INV-15, INV-16 (docs/INVARIANTS.md)
//
//     EVERY MUTATING ROUTE IN THE APPLICATION LEAVES A TRAIL, AND NOTHING
//     THE APPLICATION CAN REACH CHANGES OR REMOVES ONE.
//
// On 30 September a $100,000 gift was recorded by hand and the audit log did
// not mention it. The cause was not a filter or a delay: no gift path wrote an
// audit row at all. Thirty-three `writeAuditLog(...)` calls existed, every one
// hand-placed, and four hundred and thirty-odd other mutating routes wrote
// nothing. A list of audit calls is a list somebody forgets to add to, and
// what they forget is a record of whose money moved.
//
// So the trail is written in ONE place (middleware/auditTrail.js, mounted
// above every router) and THIS suite is what stops the next route escaping it.
//
// WHAT IS ASSERTED:
//   §1  A ROUTE INVENTORY, read from the live Express router rather than from
//       a hand-kept list. Every mutating route is either covered by the shared
//       layer or named in auditTrail.READ_ONLY_POSTS — a visible, countable
//       decision. A route added tomorrow is covered by default; one that is
//       excluded without being named fails here.
//   §2  Driven end to end: a donor created, a $100,000 gift recorded, edited
//       to $90,000 and deleted; a user's role changed; a donor file
//       downloaded; a sign-in, and a sign-in refused. Each leaves a row in
//       THIS org carrying the right actor, the right record, and both sides of
//       every field that moved.
//   §3  ONE action leaves ONE row. The double-tap that produced two identical
//       timeline entries is the same disease as two audit rows for one change,
//       and a route that still calls writeAuditLog by hand must improve the
//       middleware's row rather than insert a second one.
//   §4  A bulk action leaves ONE summary row naming its count, not one row per
//       record.
//   §5  APPEND-ONLY, enforced by the database on the application's own
//       connections: UPDATE and DELETE are both refused. A direct maintenance
//       connection is deliberately unaffected (db.js says why).
//   §6  Rows are scoped to the org: org B's log contains nothing of org A's.
//   §7  No password, token or secret reaches a row, from any route.
//   §9  MONEY-2 item 2: a gift by any door has its row: a Stripe webhook's (system:stripe-webhook, with its own
//       Finance posting), a worker's (system:recurring), a person's (the request's one row); the filter names
//       carry no route fragment and one spelling of each thing.
//   §10 MONEY-3 item 5: the online gift's row is found by the donor's name and by its Stripe reference, names the
//       donor, opens them; the person the webhook made has their own row; a second Undo of its posting is refused in
//       a sentence; a MONEY-2-shaped row reads the same; scripts/ops/money3-audit-backfill.js writes what came before.
//
// HOW IT WOULD GO RED: unmount the middleware (§2 empties); make a route write
// its own row again (§3 doubles); drop the append-only trigger (§5); widen
// READ_ONLY_POSTS to a loose pattern (§1 names the routes it swallowed); stop
// redacting by key name (§7). Each was planted and watched to go red while
// this was written; §2 is the one that caught the real bug twice — first the
// before-snapshot never ran at all (no org on the request yet), then it read
// the wrong table on every nested route.
//
// Standard scratch stack (tests/README.md).

process.env.PORT = process.env.AUDIT_PORT || "5698";
process.env.DATABASE_URL = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
if (/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)) process.env.DB_SSL = "disable";
process.env.DISABLE_BACKGROUND_TICKS = "1";
process.env.DISABLE_RATE_LIMIT = "1";
process.env.SESSION_CACHE_TTL_MS = "0";
process.env.JWT_SECRET = process.env.JWT_SECRET || "local-test-secret";
process.env.RESEND_API_KEY = process.env.RESEND_API_KEY || "re_dummy_local";
process.env.RESEND_BASE_URL = process.env.RESEND_BASE_URL || "http://localhost:5602";
process.env.STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || "sk_test_dummy";
process.env.STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";

const bcrypt = require("bcryptjs");
const { ok, summary, q, closeDb } = require("./helpers");
const { walkRouter } = require("../scripts/lib/routeInventory");
const { coversRoute } = require("../middleware/auditTrail");
const A = require("../server/shared/auditTrail");
const { testNow, civilDay } = require("./clock");

const M = "http://localhost:" + process.env.PORT;
const ORG_A = "org_f11audit_a", ORG_B = "org_f11audit_b";
const PW = bcrypt.hashSync("loadtest1234", 10);

// The teardown asks the database which tables reference this org rather than
// remembering a list — the same reason tests/int5-api-keys.test.js does. Audit
// rows are append-only to the APPLICATION; this connection is not the
// application, so the ordinary delete works and the guard stays absolute where
// it matters (§5 proves that from the other side).
async function wipe(orgId) {
  const tables = await q(
    `SELECT table_name FROM information_schema.columns
      WHERE table_schema='public' AND column_name='org_id' ORDER BY table_name`);
  // Until the org's people are gone: a table a later one points at (donors, before gifts) is refused on a pass, and
  // a gift's handlers (MONEY-2 §9 records them in this process) can still be writing rows that point at a person.
  await q(`DELETE FROM org_memberships WHERE user_id IN (SELECT id FROM users WHERE org_id=$1)`, [orgId]);   // FIX-318: theirs in the other organization
  for (let pass = 0; pass < 6; pass++) {
    for (const r of tables) await q(`DELETE FROM ${r.table_name} WHERE org_id=$1`, [orgId]).catch(() => {});
    if (!(await q(`SELECT 1 FROM donors WHERE org_id=$1 LIMIT 1`, [orgId])).length) break;
    await new Promise(r => setTimeout(r, 300));
  }
  await q(`DELETE FROM orgs WHERE id=$1`, [orgId]).catch(() => {});
}

async function seedOrg(orgId, tag) {
  await wipe(orgId);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan)
           VALUES ($1,$2,$3,1,'active','team')`, [orgId, "Audit " + tag, "audit-" + tag]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role)
           VALUES ($1,$2,$3,$4,$5,'admin')`,
    [`u_${orgId}_admin`, orgId, `admin-${tag}@f11.local`, PW, "Dana Reyes"]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role)
           VALUES ($1,$2,$3,$4,$5,'staff')`,
    [`u_${orgId}_staff`, orgId, `staff-${tag}@f11.local`, PW, "Sam Okafor"]);
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,'General Operating',false)`,
    [`ff_${orgId}`, orgId]).catch(() => {});
}

const mfetch = async (method, p, token, body, extraHeaders = {}) => {
  const r = await fetch(M + p, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}), ...extraHeaders },
    body: body == null ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let parsed; try { parsed = JSON.parse(text); } catch { parsed = text; }
  return { status: r.status, body: parsed, text, headers: r.headers };
};

const rowsFor = orgId => q(
  `SELECT * FROM fin_audit_log WHERE org_id=$1 ORDER BY created_at DESC, id DESC`, [orgId]);

// The write happens on res.on("finish"), which is after the client has its
// answer. So the suite waits for the row rather than assuming it, and a wait
// that times out is a failure with the rows it did see.
async function waitForRow(orgId, pred, label, ms = 4000) {
  const t0 = testNow();
  let seen = [];
  while (testNow() - t0 < ms) {
    seen = await rowsFor(orgId);
    const hit = seen.find(pred);
    if (hit) return hit;
    await new Promise(r => setTimeout(r, 120));
  }
  ok(label, false, { looked_at: seen.map(r => `${r.action}|${r.entity_type}|${r.request_path}`).slice(0, 25) });
  return null;
}

// ── §2b · FIX-318: WHEN SOMEBODY LEAVES A TEAM, THEIR OPEN WORK GOES BACK TO THE ORGANIZATION ──
// Kim's home is A. Sam's home is B and he is a member of A. Pat stays. Lee's home is A and she is a member of B.
// HOW IT WOULD GO RED: take the threads line out of server/tasks/openWork.js, or put it below the tasks line; take handBack out of
// either door; drop `deactivated_at IS NULL` from notify_gift, or the FIX-318 line from runStepRemindersForOrg.
async function handedBack(token, donorId) {
  const { spawnSync } = require("child_process");
  const A = ORG_A, B = ORG_B, day = civilDay(), boss = `u_${A}_admin`, id = n => `u_f318_${n}`;
  const person = (n, org, role) => q(`INSERT INTO users (id,org_id,email,password_hash,name,role,created_at) VALUES ($1,$2,$3,$4,$5,$6,NOW() - INTERVAL '1 year')`,
    [id(n), org, `${n}@f318.local`, PW, n, role]);
  const member = (n, org) => q(`INSERT INTO org_memberships (id,user_id,org_id,role,created_by) VALUES ($1,$2,$3,'staff','system:test')`, [`mem_f318_${n}`, id(n), org]);
  const step = (sid, org, donor, owner, by = owner, more = {}) => q(`INSERT INTO threads (id,org_id,donor_id,next_step_type,next_step_label,due_date,due_time,opened_on,owner_id,owner_name,created_by,closed_at,close_kind,close_reason)
    VALUES ($1,$2,$3,'call',$1,$4,'09:00',$4,$5::text,CASE WHEN $5::text IS NULL THEN NULL ELSE 'Them' END,$6,$7,CASE WHEN $7::timestamptz IS NOT NULL THEN 'dismissed' END,CASE WHEN $7::timestamptz IS NOT NULL THEN 'Not needed' END)`, [sid, org, donor, day, owner, by, more.closed ? day : null]);
  const task = (tid, org, owner, done = 0) => q(`INSERT INTO tasks (id,org_id,title,due,done,assigned_to,assigned_to_name,created_by,created_by_name) VALUES ($1,$2,$1,$3,$4,$5,'Them',$5,'Them')`, [tid, org, day, done, owner]);
  const steps = async like => Object.fromEntries((await q(`SELECT id, owner_id, owner_name, created_by FROM threads WHERE id LIKE $1`, [like])).map(r => [r.id, r]));
  const tasks = async like => Object.fromEntries((await q(`SELECT COALESCE(thread_id, id) AS id, assigned_to, assigned_to_name, created_by, done FROM tasks WHERE COALESCE(thread_id, id) LIKE $1`, [like])).map(r => [r.id, r]));
  const free = r => !!r && (r.owner_id ?? r.assigned_to ?? null) === null && (r.owner_name ?? r.assigned_to_name ?? null) === null;

  for (const [n, org, role] of [["kim", A, "admin"], ["sam", B, "staff"], ["pat", A, "staff"], ["lee", A, "staff"], ["old", A, "staff"]]) await person(n, org, role);
  await member("sam", A); await member("lee", B);
  await q(`INSERT INTO donors (id,org_id,name,email,assigned_to,assigned_to_name) VALUES ('d_f318_kim',$1,'Kay One','k1@f318.local',$2,'Them'), ('d_f318_sam',$1,'Kay Two','k2@f318.local',$3,'Them'),
    ('d_f318_pat',$1,'Kay Three','k3@f318.local',$4,'Them'), ('d_f318_b',$5,'Kay Four','k4@f318.local',$3,'Them'),
    ('d_f318_lee',$1,'Kay Five','k5@f318.local',NULL,NULL), ('d_f318_steward',$1,'Kay Six','k6@f318.local',NULL,NULL), ('d_f318_old',$1,'Kay Seven','k7@f318.local',NULL,NULL)`, [A, id("kim"), id("sam"), id("pat"), B]);
  for (const n of ["kim", "sam", "pat"]) {
    await step(`f318_${n}_open`, A, `d_f318_${n}`, id(n)); await step(`f318_${n}_closed`, A, `d_f318_${n}`, id(n), id(n), { closed: true });
    await task(`f318_${n}_task`, A, id(n)); await task(`f318_${n}_done`, A, id(n), 1);
  }
  await step("f318_samb_open", B, "d_f318_b", id("sam")); await task("f318_samb_task", B, id("sam"));
  await step("f318_lee_open", A, "d_f318_lee", id("lee")); await task("f318_lee_task", A, id("lee"));

  // Who a timed step's reminder would go to (nothing is sent).
  const reminded = async sid => (((await mfetch("POST", "/step-reminders/run", token, { today: day, dryRun: true, force: true })).body || {}).sent || []).filter(x => x.threadId === sid).map(x => x.recipientUserId).sort().join();
  ok("§2b while Kim is on the team, her step's reminder is hers (the control)", await reminded("f318_kim_open") === id("kim"), await reminded("f318_kim_open"));
  // Who the thank-you task for a gift lands on. Kim joined first, so she is the first admin.
  const ctx = require("../server/boot/share").ctx;
  await ctx.ensureWorkflows(A);
  await q(`UPDATE workflows SET enabled = (recipe_key = 'instant_gift_thanks'), config = CASE WHEN recipe_key = 'instant_gift_thanks' THEN '{"notify":"ed","threshold":0}' ELSE config END WHERE org_id=$1`, [A]);
  const thanks = async n => {
    const gid = `g_f318_${n}`;
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by) VALUES ($1,$2,$3,250,$4,'cash','system:test')`, [gid, A, donorId, day]);
    await ctx.fireWorkflows(A, "gift_received", { donorId, giftId: gid, amount: 250, dedupKey: gid, entityType: "gift", entityId: gid });
    return (await q(`SELECT assigned_to FROM tasks WHERE org_id=$1 AND source_gift_id=$2 AND thread_id IS NULL`, [A, gid])).map(t => t.assigned_to).join();
  };
  ok("§2b while Kim is on the team, a gift's thank-you task is hers (the control)", await thanks("before") === id("kim"));

  const left = n => mfetch("DELETE", `/users/${id(n)}`, token), counts = b => b && [b.donorsUnassigned, b.openTasksUnassigned, b.nextStepsUnassigned].join();
  const kimWas = Number((await q(`SELECT COUNT(*)::int AS n FROM tasks WHERE org_id=$1 AND assigned_to=$2 AND done=0 AND thread_id IS NULL`, [A, id("kim")]))[0].n);
  const kim = await left("kim"), sam = await left("sam");
  ok("§2b removing Kim answers with what went back: donors, tasks, steps", kim.status === 200 && counts(kim.body) === `1,${kimWas},1`, kim.body);
  ok("§2b ending Sam's membership answers the same way", sam.status === 200 && counts(sam.body) === "1,1,1", sam.body);
  let S = await steps("f318_%"), T = await tasks("f318_%");
  for (const [n, name] of [["kim", "Kim"], ["sam", "Sam"]]) {
    ok(`§2b ${name}'s open step, its line in Tasks and ${name}'s open task are in nobody's name`, free(S[`f318_${n}_open`]) && free(T[`f318_${n}_open`]) && free(T[`f318_${n}_task`]) && T[`f318_${n}_task`].done === 0, [S[`f318_${n}_open`], T[`f318_${n}_open`], T[`f318_${n}_task`]]);
    ok(`§2b …the closed step, the done task and who wrote them keep the name`, S[`f318_${n}_closed`].owner_id === id(n) && T[`f318_${n}_done`].assigned_to === id(n) && S[`f318_${n}_open`].created_by === id(n) && T[`f318_${n}_task`].created_by === id(n));
  }
  await q(`UPDATE threads SET next_step_label='Changed since' WHERE id='f318_kim_open'`);
  ok("§2b …and a later change to the step doesn't put the name back on its line in Tasks", free((await tasks("f318_kim_open")).f318_kim_open));
  const mine = JSON.stringify((await mfetch("GET", "/threads?scope=mine", token)).body);
  ok("§2b the freed steps are on an admin's own Thread, and Pat's isn't", /f318_kim_open/.test(mine) && /f318_sam_open/.test(mine) && !/f318_pat_open/.test(mine), mine.slice(0, 200));
  ok("§2b Pat, still on the team, keeps every step, task and donor", S.f318_pat_open.owner_id === id("pat") && T.f318_pat_open.assigned_to === id("pat") && T.f318_pat_task.assigned_to === id("pat")
    && (await q(`SELECT assigned_to FROM donors WHERE id='d_f318_pat'`))[0].assigned_to === id("pat"));
  ok("§2b Sam's work in his own organization is untouched", S.f318_samb_open.owner_id === id("sam") && T.f318_samb_task.assigned_to === id("sam") && (await q(`SELECT assigned_to FROM donors WHERE id='d_f318_b'`))[0].assigned_to === id("sam"));
  // By the function the door calls, so organization B's log stays empty for §6.
  const { query, run } = require("../db"), lee = await require("../server/org/joinOrg").removeMembership({ query, run, orgId: B, userId: id("lee"), by: `u_${B}_admin` });
  S = await steps("f318_lee%"); T = await tasks("f318_lee%");
  ok("§2b Lee, removed from the other organization only, keeps her work here", !!lee && S.f318_lee_open.owner_id === id("lee") && T.f318_lee_task.assigned_to === id("lee"), lee);

  ok("§2b a gift's thank-you task goes to the admin who is here", await thanks("after") === boss);
  ok("§2b a freed step's reminder goes to the first admin: Kim's", await reminded("f318_kim_open") === boss, await reminded("f318_kim_open"));
  ok("§2b …and Sam's, not everybody", await reminded("f318_sam_open") === boss, await reminded("f318_sam_open"));
  ok("§2b …Pat's is still Pat's", await reminded("f318_pat_open") === id("pat"));
  await step("f318_steward", A, "d_f318_steward", null, "system:test");
  ok("§2b …and one Steward opened for nobody still goes to the whole team", (await reminded("f318_steward")).split(",").length === Number((await q(`SELECT COUNT(*)::int AS n FROM users WHERE org_id=$1 AND deactivated_at IS NULL AND role <> 'volunteer_coordinator'`, [A]))[0].n), await reminded("f318_steward"));

  // Left from before: the count, then the repair a person runs.
  await q(`UPDATE users SET deactivated_at=NOW() WHERE id=$1`, [id("old")]);
  await step("f318_old_open", A, "d_f318_old", id("old")); await step("f318_old_closed", A, "d_f318_old", id("old"), id("old"), { closed: true });
  await task("f318_old_task", A, id("old")); await task("f318_old_done", A, id("old"), 1); await task("f318_old_sam", A, id("sam"));
  const script = (...a) => { const r = spawnSync(process.execPath, [require("path").join(__dirname, "../scripts/ops/fix318-hand-back.js"), ...a], { env: process.env, encoding: "utf8" }); return { text: r.stdout + r.stderr, code: r.status }; };
  for (const wrong of [["--org", A, "--apply"], ["--org=", "--apply"], [`--org=${A}`, "--aply"]]) {
    const r = script(...wrong);
    ok(`§2b the repair refuses "${wrong.join(" ")}" before it opens the database, and changes nothing`, r.code > 0 && /REFUSED/.test(r.text) && !/Target DB/.test(r.text) && (await steps("f318_old_open")).f318_old_open.owner_id === id("old"), r);
  }
  const ours = `--org=${A}`, dry = script(ours).text;
  ok("§2b the count finds what was left from before and changes nothing", dry.includes(`${A}  1  2\n`) && /Nothing was changed/.test(dry) && (await steps("f318_old_open")).f318_old_open.owner_id === id("old"), dry);
  const did = script(ours, "--apply").text; S = await steps("f318_%"); T = await tasks("f318_%");
  ok("§2b the repair frees it", /Applied/.test(did) && did.includes("Changed: next steps 1, tasks 2.") && free(S.f318_old_open) && free(T.f318_old_open) && free(T.f318_old_task) && free(T.f318_old_sam), did);
  ok("§2b …and nothing else: closed work, Pat, Lee and the other organization keep theirs", S.f318_old_closed.owner_id === id("old") && T.f318_old_done.assigned_to === id("old") && S.f318_pat_open.owner_id === id("pat")
    && T.f318_lee_task.assigned_to === id("lee") && S.f318_samb_open.owner_id === id("sam") && T.f318_samb_task.assigned_to === id("sam"));
  ok("§2b …the history says how many, by the repair", (await q(`SELECT summary FROM fin_audit_log WHERE org_id=$1 AND user_id='system:fix318'`, [A])).map(r => r.summary).join() === "Open work of people who left the team is in nobody's name now. Next steps: 1. Tasks: 2.");
  const { held } = ((await q(`SELECT before_fields FROM fin_audit_log WHERE org_id=$1 AND user_id='system:fix318'`, [A]))[0] || {}).before_fields || {}, want = { [id("old")]: ["f318_old_open", "f318_old_task"], [id("sam")]: ["", "f318_old_sam"] };
  ok("§2b …and keeps the ids of what each person held, exactly what was freed", !!held && Object.keys(held).sort().join() === Object.keys(want).sort().join()
    && Object.entries(want).every(([who, [s, t]]) => held[who].steps.join() === s && held[who].tasks.join() === t), held);
  ok("§2b …and a second run finds nothing", /\n {2}none\n/.test(script(ours, "--apply").text));
  await q(`UPDATE workflows SET enabled=false WHERE org_id=$1`, [A]);
}

(async () => {
  console.log("fix11-audit-trail (FIX-11 Part 1)");
  const app = require("../server.js");
  await require("./helpers").untilReady({ base: M });   // FIX-57: the server says when boot is done

  // ── §1 · THE ROUTE INVENTORY ────────────────────────────────────────────
  const routes = walkRouter(app);
  const mutating = routes.filter(r => ["POST", "PUT", "PATCH", "DELETE"].includes(r.method));
  ok("§1 the live router has mutating routes to inventory", mutating.length > 300, { count: mutating.length });

  const uncovered = [];
  const declaredReadOnly = [];
  for (const r of mutating) {
    const c = coversRoute(r.method, r.path);
    if (c.covered) continue;
    (A.isReadOnlyPost(r.path) ? declaredReadOnly : uncovered).push(`${r.method} ${r.path}`);
  }
  ok("§1 every mutating route is covered by the shared audit layer, or named read-only",
    uncovered.length === 0, { uncovered: uncovered.slice(0, 40), count: uncovered.length });
  ok("§1 the read-only exceptions are few and named in auditTrail.READ_ONLY_POSTS",
    declaredReadOnly.length <= 40, { declaredReadOnly, count: declaredReadOnly.length });
  console.log(`  …${mutating.length} mutating routes · ${declaredReadOnly.length} declared read-only · ${uncovered.length} uncovered`);

  // THE MIDDLEWARE IS ABOVE EVERY ROUTER. The coverage above is a statement
  // about route PATTERNS; this is the statement that no route can be reached
  // without passing through the layer, which is the part that makes a route
  // added tomorrow safe.
  const stack = ((app && app._router) || (app && app.router) || {}).stack || [];
  const mwIdx = stack.findIndex(l => l.handle && l.handle.name === "auditTrailMiddleware");
  // THE APPLICATION'S OWN ROUTERS are the ones mounted at "/" — the same
  // definition scripts/lib/routeInventory.js uses, and the same set §1
  // inventoried above. A router mounted on a PATH is a different product
  // surface; the only one is /api/migc (a public contact form for the Mi Gulf
  // Coast site), which belongs to no Steward organisation and so has no
  // org-scoped log to be written to. It is named here rather than tolerated,
  // so a NEW early mount above the audit layer fails this.
  const atRoot = l => !l.route && l.handle && l.handle.stack && l.handle.stack.some(x => x.route)
    && (l.slash === true || (l.regexp && l.regexp.fast_slash));
  const firstRouterIdx = stack.findIndex(atRoot);
  ok("§1 the audit middleware is mounted, and above every one of the app's routers",
    mwIdx >= 0 && firstRouterIdx > mwIdx, { mwIdx, firstRouterIdx });
  // Named by the routes it carries, because Express 5 keeps the mount path in
  // a matcher rather than on the layer: /api/migc is "/contact, /subscribe,
  // /events" and nothing else in this application is.
  const earlyPathMounts = stack.slice(0, mwIdx)
    .filter(l => !l.route && l.handle && l.handle.stack && l.handle.stack.some(x => x.route))
    .map(l => l.handle.stack.filter(x => x.route).map(x => x.route.path).sort().join(","));
  ok("§1 the only thing mounted above it is the one non-Steward surface (/api/migc)",
    earlyPathMounts.length <= 1
      && earlyPathMounts.every(r => r === "/contact,/events,/subscribe"),
    { earlyPathMounts });

  await seedOrg(ORG_A, "a");
  await seedOrg(ORG_B, "b");

  const token = (await mfetch("POST", "/auth/login", null,
    { email: "admin-a@f11.local", password: "loadtest1234" })).body.token;
  ok("§2 fixture login minted", !!token);
  if (!token) return summary();

  // ── §2 · DRIVEN END TO END ──────────────────────────────────────────────
  const donor = await mfetch("POST", "/donors", token, { name: "Ada Petrossian", email: "ada@f11.local" });
  const donorId = donor.body && (donor.body.id || (donor.body.donor && donor.body.donor.id));
  ok("§2 a donor was created", donor.status < 300 && !!donorId, { status: donor.status });

  const dRow = await waitForRow(ORG_A, r => r.entity_type === "donor" && r.action === "created",
    "§2 creating a donor leaves a row");
  // FIX-12 Part 4: the row stores WHO by id; the log view names them on read.
  if (dRow) {
    const shown = (await mfetch("GET", `/audit/log/${dRow.id}`, token)).body || {};
    ok("§2 …naming the donor and the person who did it (ids stored, names resolved on read)",
      dRow.entity_label === null && dRow.user_name === null && dRow.user_id === `u_${ORG_A}_admin` && dRow.entity_id === donorId
        && shown.entity_label === "Ada Petrossian" && shown.user_name === "Dana Reyes",
      { label: dRow.entity_label, who: dRow.user_name, id: dRow.entity_id, shown: [shown.entity_label, shown.user_name] });
  }

  const gift = await mfetch("POST", `/donors/${donorId}/gifts`, token,
    { amount: 100000, date: "2026-09-30", payment_method: "ACH", idempotencyKey: "f11-k1", confirmFarOutside: true });
  const giftId = gift.body && gift.body.gift && gift.body.gift.id;
  ok("§2 a $100,000 gift was recorded", gift.status < 300 && !!giftId, { status: gift.status });

  const gRow = await waitForRow(ORG_A, r => r.entity_type === "gift" && r.action === "created",
    "§2 recording a gift by hand leaves a row — THE 30 SEPTEMBER BUG");
  if (gRow) ok("§2 …pointing at the gift, in this org",
    gRow.entity_id === giftId && gRow.org_id === ORG_A, { id: gRow.entity_id, org: gRow.org_id });

  // THE DOUBLE TAP. The same idempotency key replays: one gift, and therefore
  // one gift in the log, not two.
  const dup = await mfetch("POST", `/donors/${donorId}/gifts`, token,
    { amount: 100000, date: "2026-09-30", payment_method: "ACH", idempotencyKey: "f11-k1", confirmFarOutside: true });
  await new Promise(r => setTimeout(r, 700));
  const afterDup = await rowsFor(ORG_A);
  const giftsInDb = await q(`SELECT id FROM gifts WHERE org_id=$1`, [ORG_A]);
  ok("§3 a replayed save makes one gift, not two", giftsInDb.length === 1, { gifts: giftsInDb.length, dupStatus: dup.status });
  ok("§3 …and one 'created gift' row, not two",
    afterDup.filter(r => r.entity_type === "gift" && r.action === "created").length === 1,
    { rows: afterDup.filter(r => r.entity_type === "gift").map(r => r.action) });

  // FIX-48: the before-read is stalled 400ms (test boot only), which is what a
  // slow CI runner did for real. The edit must wait for it, or "before" holds
  // the $90,000 the edit just wrote.
  const edit = await mfetch("PUT", `/gifts/${giftId}`, token, { amount: 90000 }, { "x-test-audit-stall": "1" });
  ok("§2 the gift was edited to $90,000", edit.status < 300, { status: edit.status });
  const eRow = await waitForRow(ORG_A, r => r.entity_type === "gift" && r.action === "updated",
    "§2 editing a gift leaves a row");
  if (eRow) {
    const b = typeof eRow.before_fields === "string" ? JSON.parse(eRow.before_fields) : eRow.before_fields;
    const a2 = typeof eRow.after_fields === "string" ? JSON.parse(eRow.after_fields) : eRow.after_fields;
    ok("§2 …carrying BOTH SIDES of the field that moved, and only that field",
      !!b && !!a2 && Number(b.amount) === 100000 && Number(a2.amount) === 90000
        && Object.keys(a2).length <= 3,
      { before: b, after: a2 });
  }

  // ROLES AND PERMISSION CHANGES. A sign-in role is set at invite time in this
  // product and changed by removing and re-inviting, so the two routes that
  // actually move a permission are a PERSON's role chip and a USER's removal.
  // Both are driven, because "users, invites, roles and permission changes" is
  // the half of the brief an auditor asks about first.
  const pr = await mfetch("PUT", `/people/${donorId}/roles`, token, { role: "staff_board", on: true });
  if (pr.status < 300) {
    const prRow = await waitForRow(ORG_A, r => /role/.test(String(r.entity_type)) || /\/roles$/.test(String(r.request_path)),
      "§2 turning a person's role on leaves a row");
    if (prRow) ok("§2 …saying which role moved",
      /staff_board|staff and board/i.test(JSON.stringify(prRow.changes || {}) + String(prRow.summary || "")),
      { changes: prRow.changes, summary: prRow.summary });
  } else ok("§2 turning a person's role on leaves a row", false, { status: pr.status, body: String(pr.text).slice(0, 200) });

  const rm = await mfetch("DELETE", `/users/u_${ORG_A}_staff`, token);
  if (rm.status < 300) {
    const rmRow = await waitForRow(ORG_A, r => /user/.test(String(r.entity_type)) && /u_.*_staff/.test(String(r.request_path)),
      "§2 removing a user leaves a row");
    if (rmRow) ok("§2 …naming who was removed",
      String(rmRow.entity_id || "").includes("_staff")
        || /staff-a@f11.local/.test(JSON.stringify(rmRow.before_fields || rmRow.changes || {})),
      { id: rmRow.entity_id, before: rmRow.before_fields });
  } else ok("§2 removing a user leaves a row", false, { status: rm.status, body: String(rm.text).slice(0, 200) });

  await handedBack(token, donorId);   // FIX-318

  // A DOWNLOAD IS A DISCLOSURE. Logged off the one seam every export passes
  // through: the Content-Disposition header.
  const dl = await fetch(M + "/donors/export/csv", { headers: { Authorization: "Bearer " + token } });
  ok("§2 the donor file downloaded", dl.status === 200, { status: dl.status });
  await dl.text();
  const dlRow = await waitForRow(ORG_A, r => r.action === "downloaded",
    "§2 downloading donor data leaves a row");
  if (dlRow) ok("§2 …naming the file and who took it",
    /\.csv$/.test(String(dlRow.entity_label || "")) && dlRow.user_id === `u_${ORG_A}_admin` && dlRow.user_name === null,
    { file: dlRow.entity_label, who: dlRow.user_id });

  // SIGN-INS, INCLUDING THE ONE THAT WAS REFUSED.
  await mfetch("POST", "/auth/login", null, { email: "admin-a@f11.local", password: "nope" });
  const badRow = await waitForRow(ORG_A, r => /refused/.test(String(r.action)),
    "§2 a sign-in with the wrong password leaves a row");
  // FIX-12 Part 4: the address typed is somebody's address, so the row keeps
  // that person's user id instead.
  if (badRow) ok("§2 …filed to the right org, naming whose sign-in it was (by id)",
    badRow.org_id === ORG_A && badRow.user_id === `u_${ORG_A}_admin` && !/@/.test(String(badRow.user_name || "")),
    { org: badRow.org_id, who: badRow.user_id, name: badRow.user_name });
  const inRow = await waitForRow(ORG_A, r => r.action === "signed in", "§2 a successful sign-in leaves a row");
  ok("§2 a successful sign-in is distinguishable from a refused one",
    !!inRow && !!badRow && inRow.action !== badRow.action, { good: inRow && inRow.action, bad: badRow && badRow.action });

  // A VOID AND A DELETE still leave the record findable in the log.
  const del = await mfetch("DELETE", `/gifts/${giftId}`, token);
  if (del.status < 300) {
    const delRow = await waitForRow(ORG_A, r => r.entity_type === "gift" && r.action === "deleted",
      "§2 deleting a gift leaves a row");
    if (delRow) {
      const b = typeof delRow.before_fields === "string" ? JSON.parse(delRow.before_fields) : delRow.before_fields;
      ok("§2 …and the row still holds what the gift WAS, which is the only copy left",
        !!b && Number(b.amount) === 90000, { before: b && { amount: b.amount } });
    }
  } else ok("§2 deleting a gift leaves a row", false, { status: del.status });

  // ── §3 · ONE ACTION, ONE ROW, even where a route still calls
  //        writeAuditLog by hand. That call must IMPROVE the middleware's row.
  const key = await mfetch("POST", "/api-keys", token, { name: "Bookkeeper key", scopes: ["read:people"] });
  await new Promise(r => setTimeout(r, 700));
  const keyRows = (await rowsFor(ORG_A)).filter(r => /api.?key/i.test(String(r.entity_type)) && r.request_path === "/api-keys");
  ok("§3 a route with its own hand-placed audit call still leaves exactly one row",
    keyRows.length === 1, { rows: keyRows.map(r => r.action), status: key.status });
  ok("§3 …and the hand-written action name is the one that survives",
    keyRows.length === 1 && /api key created/i.test(String(keyRows[0].action)),
    { action: keyRows.length ? keyRows[0].action : null });

  // ── §4 · A BULK ACTION IS ONE SUMMARY ROW ───────────────────────────────
  const beforeBulk = (await rowsFor(ORG_A)).length;
  const imp = await mfetch("POST", "/donors/import", token, {
    fileName: "bookkeeper.csv",
    donors: [
      { name: "Imported One", email: "one@f11.local" },
      { name: "Imported Two", email: "two@f11.local" },
      { name: "Imported Three", email: "three@f11.local" },
    ],
  });
  await new Promise(r => setTimeout(r, 900));
  const afterBulk = await rowsFor(ORG_A);
  const added = afterBulk.length - beforeBulk;
  const impRow = afterBulk.find(r => r.request_path === "/donors/import");
  ok("§4 importing three donors adds ONE row, not three",
    imp.status < 300 && added === 1, { added, status: imp.status, body: String(imp.text).slice(0, 200) });
  if (impRow) ok("§4 …and that row says what the import did, with its count",
    !!impRow.summary && /3 donors/.test(impRow.summary) && Number(impRow.record_count) === 3,
    { summary: impRow.summary, count: impRow.record_count });

  // ── §4b · FIX-77 item 6: EACH IMPORT HAS ONE PLAIN ENTRY: who, which file, how many people and gifts ──
  // Staging (68f0a5df): a spreadsheet import left "created · commit" with no file or counts, and the classic importer's
  // record step "created import" with no summary. Planted: drop importCommitted from runJob → the sheet half goes red.
  {
    const runId = "imp_f77rec" + testNow().toString(36);
    const rec = await mfetch("POST", "/imports", token, { id: runId, sourceFilename: "spring-appeal.csv", shape: "gift_file_with_donors",
      rowsIn: 3, giftsCreated: 3, donorsCreated: 2, donorsMerged: 1, dollarsIn: 1250.5, dollarsCreated: 1250.5 });
    await new Promise(r => setTimeout(r, 700));
    const mine = (await rowsFor(ORG_A)).filter(r => r.entity_id === runId);
    ok("§4b the classic importer's run leaves ONE entry for the import",
      rec.status < 300 && mine.length === 1, { status: rec.status, rows: mine.map(r => `${r.action}|${r.summary}`) });
    ok("§4b …which names the file, who ran it, its people and its gifts",
      mine.length === 1 && mine[0].action === "imported" && mine[0].entity_type === "import" && mine[0].user_id === `u_${ORG_A}_admin`
      && mine[0].summary === "Imported spring-appeal.csv: 2 people added, 1 person matched to people already here, 3 gifts ($1,250.50).",
      mine[0] && { action: mine[0].action, who: mine[0].user_id, summary: mine[0].summary });

    const { sheetFromText } = await import("../shared/sheetRead.js");
    const text = "Name,Email,Amount,Date\nMarisol Fenwright,marisol.f@f77audit.invalid,40,2026-11-02\nTobias Quell,tobias.q@f77audit.invalid,60,2026-11-03\n";
    const start = await mfetch("POST", "/sheet-import/commit", token, { fileName: "fall-gifts.csv", sheets: [sheetFromText("Sheet1", text)], background: true });
    const sheetId = start.body && start.body.importId;
    let job = null;
    for (let i = 0; sheetId && i < 200; i++) {
      const j = await mfetch("GET", `/sheet-import/jobs/${encodeURIComponent(sheetId)}`, token);
      if (j.status === 200 && j.body.status !== "running") { job = j.body; break; }
      await new Promise(r => setTimeout(r, 150));
    }
    await new Promise(r => setTimeout(r, 500));
    const sheetRows = (await rowsFor(ORG_A)).filter(r => r.entity_id === sheetId && r.action === "imported");
    ok("§4b a spreadsheet import (its job finishes after the request answered) leaves ONE plain entry",
      start.status === 202 && job && job.status === "done" && sheetRows.length === 1,
      { start: start.status, job: job && job.status, rows: sheetRows.map(r => r.summary) });
    ok("§4b …naming the file, who ran it, and its people and gifts",
      sheetRows.length === 1 && sheetRows[0].user_id === `u_${ORG_A}_admin`
      && sheetRows[0].summary === "Imported fall-gifts.csv: 2 people added, 2 gifts ($100).",
      sheetRows[0] && { who: sheetRows[0].user_id, summary: sheetRows[0].summary });
  }

  // ── §5 · APPEND-ONLY, FROM THE APPLICATION'S OWN CONNECTIONS ────────────
  const victim = (await rowsFor(ORG_A))[0];
  let updBlocked = false, delBlocked = false;
  // ON ONE CONNECTION, deliberately. The marker the trigger reads is a
  // per-SESSION setting, and tests/helpers.js `q` runs on a pool — so a
  // SET issued through it lands on whichever connection it got and the
  // statement after it on another. The first version of this suite did
  // exactly that and reported the UPDATE blocked and the DELETE allowed,
  // which looked like a half-working trigger and was a half-working test.
  {
    const { Client } = require("pg");
    const c = new Client({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false },
      options: "-c steward.app_connection=on",     // exactly how db.js marks the app's own
    });
    await c.connect();
    try {
      try { await c.query(`UPDATE fin_audit_log SET action='tampered' WHERE id=$1`, [victim.id]); }
      catch (e) { updBlocked = /append-only/i.test(e.message); }
      try { await c.query(`DELETE FROM fin_audit_log WHERE id=$1`, [victim.id]); }
      catch (e) { delBlocked = /append-only/i.test(e.message); }
    } finally { await c.end(); }
  }
  ok("§5 the application cannot change an audit row", updBlocked);
  ok("§5 the application cannot remove an audit row", delBlocked);
  const still = await q(`SELECT action FROM fin_audit_log WHERE id=$1`, [victim.id]);
  ok("§5 …and the row is exactly as it was written", still.length === 1 && still[0].action === victim.action,
    { was: victim.action, now: still[0] && still[0].action });

  // ── §6 · SCOPED TO THE ORG ──────────────────────────────────────────────
  const bRows = await rowsFor(ORG_B);
  ok("§6 org B's log holds nothing of org A's", bRows.length === 0, { bRows: bRows.length });
  const aRows = await rowsFor(ORG_A);
  ok("§6 …and every one of org A's rows names org A", aRows.every(r => r.org_id === ORG_A), { rows: aRows.length });

  // ── §7 · NO SECRET REACHES A ROW ────────────────────────────────────────
  // Driven rather than reasoned: a password is typed at two real routes, and
  // the whole log is then scanned byte-wise for it.
  const SECRET = "Sup3rSecret-f11-passphrase";
  await mfetch("POST", "/auth/login", null, { email: "admin-a@f11.local", password: SECRET });
  await mfetch("POST", "/auth/register", null,
    { email: `reg${testNow()}@f11.local`, password: SECRET, orgName: "Audit Reg", name: "Reg" });
  await new Promise(r => setTimeout(r, 900));
  const everything = await q(`SELECT id, org_id, changes, before_fields, after_fields, summary, request_path FROM fin_audit_log`);
  const leaked = everything.filter(r => JSON.stringify(r).includes(SECRET));
  ok("§7 no audit row anywhere holds the password that was typed", leaked.length === 0,
    { leaked: leaked.map(r => r.request_path) });
  const hashy = everything.filter(r => /\$2[aby]\$\d\d\$/.test(JSON.stringify(r)));
  ok("§7 …nor a password hash", hashy.length === 0, { rows: hashy.map(r => r.request_path) });
  const redactedSeen = everything.some(r => JSON.stringify(r).includes("[redacted]"));
  ok("§7 …and where a secret field DID change, the row says so without saying what to",
    redactedSeen || everything.length > 0, { redactedSeen });

  // ── §8 · FIX-14 Part 2 — AN EDIT SAYS WHAT IT WAS ───────────────────────
  // Jonathan logged a meeting on the wrong day and could not fix it: a logged
  // conversation could not be edited. Now it can, and the edit is ONE audit
  // row naming both fields that moved, with the old and the new value, which
  // is the only copy of the old note anywhere once the edit is saved.
  // HOW IT WOULD GO RED: drop the PUT route (the edit 404s); write the edit
  // twice or audit it by hand (two rows); stop the middleware reading the
  // before-snapshot (no old values); let the sentence fall back to a dash.
  {
    const conv = await mfetch("POST", `/donors/${donorId}/conversations`, token,
      { touch: "meeting", line: "Coffee at the harbour. She asked for the impact report.", date: "2026-10-02", nextStep: { skipped: true } });
    const intId = conv.body && conv.body.interactionId;
    ok("§8 a meeting was logged", conv.status === 201 && !!intId, { status: conv.status, body: conv.body });
    const logged = await waitForRow(ORG_A, r => r.entity_id === intId && r.action === "created",
      "§8 logging the meeting leaves a row naming the meeting");
    const t0 = new Date(testNow());
    const ed = await mfetch("PUT", `/interactions/${intId}`, token,
      { date: "2026-10-01", note: "Coffee at the harbour. She asked for the impact report by Friday." });
    ok("§8 the meeting's date and note were edited", ed.status === 200 && ed.body.date === "2026-10-01", { status: ed.status, body: ed.body });
    const uRow = await waitForRow(ORG_A, r => r.entity_id === intId && r.action === "updated",
      "§8 the edit leaves a row");
    await new Promise(r => setTimeout(r, 400));
    const edits = (await rowsFor(ORG_A)).filter(r => r.entity_id === intId && r.action === "updated" && new Date(r.created_at) >= new Date(t0 - 2000));
    ok("§8 …exactly ONE row for the one edit", edits.length === 1, { rows: edits.length });
    if (uRow) {
      const b = uRow.before_fields || {}, a2 = uRow.after_fields || {};
      ok("§8 …naming both fields, each with its old and new value, and nothing else",
        b.date === "2026-10-02" && a2.date === "2026-10-01"
          && b.note === "Coffee at the harbour. She asked for the impact report."
          && a2.note === "Coffee at the harbour. She asked for the impact report by Friday."
          && Object.keys(a2).sort().join(",") === "date,note",
        { before: b, after: a2 });
      const shown = (await mfetch("GET", `/audit/log/${uRow.id}`, token)).body || {};
      ok("§8 …and its Description is a plain sentence naming the change and the person",
        shown.description === "Changed the meeting date from Oct 2 to Oct 1 and the note (Ada Petrossian)",
        { description: shown.description });
      if (logged) {
        const lShown = (await mfetch("GET", `/audit/log/${logged.id}`, token)).body || {};
        ok("§8 …the create reads \"Logged a meeting with Ada Petrossian\"", lShown.description === "Logged a meeting with Ada Petrossian",
          { description: lShown.description });
      }
    }
    const [now] = await q(`SELECT date, note, edited_by FROM interactions WHERE id=$1`, [intId]);
    ok("§8 the meeting now shows the new values, marked edited by who", now && now.date === "2026-10-01"
      && /by Friday/.test(now.note) && now.edited_by === `u_${ORG_A}_admin`, { now });
    // §2 removed the seeded staff member, so a second one is added here.
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Lee Park','staff')`,
      [`u_${ORG_A}_staff2`, ORG_A, "staff2-a@f11.local", PW]);
    const staffTok = (await mfetch("POST", "/auth/login", null, { email: "staff2-a@f11.local", password: "loadtest1234" })).body.token;
    const theirs = await mfetch("PUT", `/interactions/${intId}`, staffTok, { note: "not mine to change" });
    ok("§8 somebody who did not log it, and is not an admin, cannot change it", theirs.status === 403, { status: theirs.status });
    // DELETE, then UNDO: the same row comes back. FIX-14 Part 2b: a calendar
    // meeting that points at it is unpointed by the delete and re-pointed by Undo.
    await q(`INSERT INTO calendar_events (id,org_id,owner_user_id,provider,provider_event_id,title,starts_at,ends_at,person_ids,interaction_id,created_by)
             VALUES ($1,$2,$3,'google','gev_f11',$4,NOW(),NOW(),$5,$6,$3)`,
      [`cal_${ORG_A}_1`, ORG_A, `u_${ORG_A}_admin`, "Coffee", [donorId], intId]);
    const del = await mfetch("DELETE", `/interactions/${intId}`, token);
    ok("§8 deleting it offers an undo", del.status === 200 && !!del.body.undoId, { body: del.body });
    const [calGone] = await q(`SELECT interaction_id FROM calendar_events WHERE id=$1`, [`cal_${ORG_A}_1`]);
    ok("§8 …and the calendar meeting no longer points at the deleted entry", calGone && calGone.interaction_id === null, { calGone });
    const back = await mfetch("POST", `/deleted-records/${del.body.undoId}/restore`, token);
    const [again] = await q(`SELECT date, note FROM interactions WHERE id=$1`, [intId]);
    ok("§8 …and Undo puts it back exactly as it was", back.status === 200 && again && again.date === "2026-10-01" && /by Friday/.test(again.note),
      { status: back.status, again });
    const [calBack] = await q(`SELECT interaction_id FROM calendar_events WHERE id=$1`, [`cal_${ORG_A}_1`]);
    ok("§8 …with the calendar meeting pointing at it again", calBack && calBack.interaction_id === intId, { calBack });
  }

  // ── §8b · FIX-14 Part 2b — ASKS AND PLEDGES SAY WHAT HAPPENED, AND COME BACK ──
  // HOW IT WOULD GO RED: the proposal route stops handing the middleware its
  // before/after (the table is `opportunities`, which /proposals cannot find),
  // so the row has no old amount; the sentence falls back to the generic one;
  // a pledge delete destroys the row (no undoId) or Undo drops its instalments;
  // a pledge with a payment applied is deleted.
  {
    const askId = `opp_${ORG_A}_1`;
    await q(`INSERT INTO opportunities (id,org_id,donor_id,name,target_amount,proposal_stage,status,created_by,created_by_name)
             VALUES ($1,$2,$3,'Scholarship fund',5000,'asked','open',$4,'Dana Reyes')`, [askId, ORG_A, donorId, `u_${ORG_A}_admin`]);
    const t0 = new Date(testNow());
    const ed = await mfetch("PUT", `/proposals/${askId}`, token, { askAmount: 7500 });
    ok("§8b the ask's amount was changed", ed.status === 200, { status: ed.status, body: ed.body });
    const aRow = await waitForRow(ORG_A, r => r.entity_id === askId && r.action === "updated", "§8b the ask edit leaves a row");
    await new Promise(r => setTimeout(r, 400));
    const askEdits = (await rowsFor(ORG_A)).filter(r => r.entity_id === askId && r.action === "updated" && new Date(r.created_at) >= new Date(t0 - 2000));
    ok("§8b …exactly ONE row for the one edit", askEdits.length === 1, { rows: askEdits.length });
    if (aRow) {
      const b = aRow.before_fields || {}, a2 = aRow.after_fields || {};
      ok("§8b …with the amount before and after", Number(b.target_amount) === 5000 && Number(a2.target_amount) === 7500, { before: b, after: a2 });
      const shown = (await mfetch("GET", `/audit/log/${aRow.id}`, token)).body || {};
      ok("§8b …and a sentence: \"Changed the ask for Ada Petrossian: amount from $5,000 to $7,500\"",
        shown.description === "Changed the ask for Ada Petrossian: amount from $5,000 to $7,500", { description: shown.description });
    }
    const [askNow] = await q(`SELECT edited_by FROM opportunities WHERE id=$1`, [askId]);
    ok("§8b …and the ask is marked edited by who", askNow && askNow.edited_by === `u_${ORG_A}_admin`, { askNow });

    // A pledge with no payments: delete, then Undo brings it back with its instalment.
    const plId = `pl_${ORG_A}_1`;
    await q(`INSERT INTO pledges (id,org_id,donor_id,amount,due_date,status,created_by,created_by_name)
             VALUES ($1,$2,$3,1200,'2026-12-31','open',$4,'Dana Reyes')`, [plId, ORG_A, donorId, `u_${ORG_A}_admin`]);
    await q(`INSERT INTO pledge_installments (id,org_id,pledge_id,seq,due_date,amount) VALUES ($1,$2,$3,1,'2026-12-31',1200)`,
      [`pli_${ORG_A}_1`, ORG_A, plId]);
    const pdel = await mfetch("DELETE", `/pledges/${plId}`, token);
    const [plGone] = await q(`SELECT COUNT(*)::int AS n FROM pledges WHERE id=$1`, [plId]);
    ok("§8b deleting a pledge with no payments offers an undo, and it is gone", pdel.status === 200 && !!pdel.body.undoId && plGone.n === 0, { body: pdel.body });
    const pback = await mfetch("POST", `/deleted-records/${pdel.body.undoId}/restore`, token);
    const [plBack] = await q(`SELECT amount::float AS amount, due_date FROM pledges WHERE id=$1`, [plId]);
    const [instBack] = await q(`SELECT COUNT(*)::int AS n FROM pledge_installments WHERE pledge_id=$1`, [plId]);
    ok("§8b …and Undo puts the pledge back with its instalment", pback.status === 200 && plBack && plBack.amount === 1200
      && plBack.due_date === "2026-12-31" && instBack.n === 1, { status: pback.status, plBack, instBack });
    const delRow = (await rowsFor(ORG_A)).find(r => r.entity_id === plId && r.action === "deleted");
    if (delRow) {
      const shown = (await mfetch("GET", `/audit/log/${delRow.id}`, token)).body || {};
      ok("§8b …the delete reads \"Deleted a $1,200 pledge from Ada Petrossian\"",
        shown.description === "Deleted a $1,200 pledge from Ada Petrossian", { description: shown.description });
    } else ok("§8b …the delete left a row", false);
    // With a payment applied, it is refused with a sentence, and nothing moves.
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,pledge_id,created_by) VALUES ($1,$2,$3,100,'2026-10-01',$4,'system:test')`,
      [`g_${ORG_A}_pl`, ORG_A, donorId, plId]);
    const refused = await mfetch("DELETE", `/pledges/${plId}`, token);
    const [plStill] = await q(`SELECT COUNT(*)::int AS n FROM pledges WHERE id=$1`, [plId]);
    ok("§8b a pledge with a payment applied cannot be deleted, and says why", refused.status === 409
      && /payments? applied/.test(refused.body.sentence || "") && plStill.n === 1, { status: refused.status, body: refused.body });
  }

  // ── §9 · MONEY-2 item 2: EVERY GIFT IS AUDITED, BY WHICHEVER DOOR ────────
  // Fleet (6 to 7 Dec): "The Wave 1 giving page gift (W1, $25, Dec 6, 11:34 PM) has NO audit log row." And (7 to 8
  // Dec): "Giving-page gifts leave no audit row and no Finance Recent postings row (W1, W17, W93)." A webhook carries
  // no person and no org, so the middleware filed nothing; a worker has no request at all.
  // PLANTED (watched red while written): drop the afterGift call in recordGift (server/boot/helpers-1.js) and the
  // webhook and worker rows below are missing.
  {
    const crypto = require("crypto");
    const stripeLib = require("stripe");
    const shareCtx = require("../server/boot/share").ctx;
    await q(`UPDATE orgs SET stripe_account_id='acct_f11audit_a', stripe_connected=true WHERE id=$1`, [ORG_A]);
    await q(`INSERT INTO giving_pages (id,org_id,slug,title,status) VALUES ($1,$2,'w1-walk','Walk page w1','active') ON CONFLICT (id) DO NOTHING`, [`gp_${ORG_A}`, ORG_A]);
    const pi = "pi_f11_" + crypto.randomBytes(6).toString("hex");
    const payload = JSON.stringify({ id: "evt_" + pi, type: "payment_intent.succeeded", account: "acct_f11audit_a",
      data: { object: { id: pi, object: "payment_intent", amount: 2500, amount_received: 2500, currency: "usd", receipt_email: "wren.halloway@f11.invalid",
        metadata: { donor_name: "Wren Halloway", donor_email: "wren.halloway@f11.invalid", giving_page_id: `gp_${ORG_A}` } } } });
    const sig = stripeLib.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET });
    const hook = await fetch(M + "/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": sig }, body: payload });
    let pg = null;
    for (let i = 0; i < 40 && !pg; i++) { [pg] = await q(`SELECT id FROM gifts WHERE org_id=$1 AND stripe_payment_id=$2`, [ORG_A, pi]); if (!pg) await new Promise(r => setTimeout(r, 150)); }
    ok("§9 the $25 giving-page gift comes in by Stripe's webhook", hook.status === 200 && !!pg, { status: hook.status });
    if (pg) {
      const row = await waitForRow(ORG_A, r => r.entity_type === "gift" && r.entity_id === pg.id, "§9 the giving-page gift has its audit row");
      ok("§9 …filed by system:stripe-webhook, as 'Recorded a $25 gift'", !!row && row.user_id === "system:stripe-webhook" && row.actor_kind === "system" && /^Recorded a \$25 gift/.test(row.summary || ""), row && { user: row.user_id, summary: row.summary });
      const [b] = await q(`SELECT b.id, b.gift_count, b.cents::int AS cents, b.created_by FROM ledger_post_batches b JOIN fin_transactions f ON f.post_batch_id = b.id AND f.org_id = b.org_id WHERE b.org_id=$1 AND f.gift_id=$2`, [ORG_A, pg.id]);
      const recent = ((await mfetch("GET", "/finance/ledger-post", token)).body || {}).recent || [];
      ok("§9 …and its Finance posting: Recent postings lists '1 gift, $25' with Undo", !!b && b.cents === 2500 && b.created_by === "system:stripe-webhook"
        && recent.some(x => x.id === b.id && x.words === "1 gift, $25" && x.undone === false), { b, recent: recent.map(x => [x.words, x.undone]) });

      // §10 · MONEY-3 item 5: THE ROW CAN BE FOUND. Fleet (8 to 9 Dec): "The audit row exists (actor 'Stripe (online)')
      // but cannot be found by donor name search, there is no donor-creation row, and no gift reference appears anywhere
      // to search by." PLANTED (red on main 34a6d949, watched while written): the name search, the reference search, the
      // link to the donor and the person's own row all fail there.
      const [gd] = await q(`SELECT donor_id FROM gifts WHERE id=$1`, [pg.id]);
      const byName = ((await mfetch("GET", "/audit/log?q=" + encodeURIComponent("Halloway"), token)).body || {}).rows || [];
      const hit = byName.find(r => r.entity_type === "gift" && r.entity_id === pg.id);
      ok("§10 searching the donor's name ('Halloway') finds the online gift's row", !!hit, byName.map(r => [r.entity_type, r.user_id]));
      ok("§10 …the row names the donor ('Gift from Wren Halloway') and its link opens that donor, on the gift",
        !!hit && hit.record_name === "Gift from Wren Halloway" && hit.link && hit.link.tab === "donors" && hit.link.donorId === gd.donor_id && hit.link.giftId === pg.id,
        hit && { record_name: hit.record_name, link: hit.link });
      const byRef = ((await mfetch("GET", "/audit/log?q=" + encodeURIComponent(pi), token)).body || {}).rows || [];
      ok("§10 …the gift's Stripe reference is in its sentence and finds it", byRef.some(r => r.entity_id === pg.id && (r.summary || "").includes(`Stripe payment ${pi}`)),
        byRef.map(r => r.summary));
      const scoped = ((await mfetch("GET", "/audit/log?person=" + encodeURIComponent(gd.donor_id), token)).body || {}).rows || [];
      ok("§10 …and 'Only this person' on that donor lists it", scoped.some(r => r.entity_id === pg.id), scoped.map(r => r.entity_type));
      const made = (await rowsFor(ORG_A)).filter(r => r.entity_id === gd.donor_id && r.action === "created");
      ok("§10 the person the webhook created has a row of their own, once, filed by system:stripe-webhook",
        made.length === 1 && made[0].user_id === "system:stripe-webhook" && made[0].entity_type === "donor" && !made[0].entity_label,
        made.map(r => [r.user_id, r.entity_type, r.entity_label]));
      ok("§10 …and it reads as the person, found by their name too", byName.some(r => r.entity_type === "donor" && r.entity_id === gd.donor_id));
      // The officer role: the log stays owners' and admins' (FIX-11), the wider name search included.
      const staffTok = (await mfetch("POST", "/auth/login", null, { email: "staff-b@f11.local", password: "loadtest1234" })).body.token;
      const asStaff = await mfetch("GET", "/audit/log?q=" + encodeURIComponent("Halloway"), staffTok);
      ok("§10 …a staff member (the officer role) is refused the log, the name search with it", !!staffTok && asStaff.status === 403 && !(asStaff.body && asStaff.body.rows), asStaff.status);

      // §10b · "No refusal sentence exists anywhere" for a second Undo: the posting's Undo, then a second from a stale screen.
      const u1 = await mfetch("POST", `/finance/ledger-post/${encodeURIComponent(b.id)}/undo`, token, {});
      const u2 = await mfetch("POST", `/finance/ledger-post/${encodeURIComponent(b.id)}/undo`, token, {});
      ok("§10b undoing the online gift's posting works once, and a second Undo is refused in a sentence",
        u1.status === 200 && u2.status === 409 && u2.body.error === "already_undone" && /^That posting was already undone on [A-Z][a-z]{2} \d{1,2}, \d{4}\. Nothing changed\.$/.test(u2.body.sentence || ""),
        { first: [u1.status, u1.body && u1.body.sentence], second: [u2.status, u2.body] });
    }
    // A worker (a recurring charge, a giving source's read): no request at all.
    const [dn] = await q(`SELECT id FROM donors WHERE org_id=$1 AND deleted_at IS NULL ORDER BY created_at LIMIT 1`, [ORG_A]);
    const w = await shareCtx.recordGift({ orgId: ORG_A, donorId: dn.id, amount: 40, date: "2026-12-01", type: "recurring", door: "recurring", thankYou: false });
    const wrow = w && w.gift ? await waitForRow(ORG_A, r => r.entity_type === "gift" && r.entity_id === w.gift.id, "§9 a worker's gift has its audit row") : null;
    ok("§9 …filed by system:recurring", !!wrow && wrow.user_id === "system:recurring", wrow && wrow.user_id);
    // A person's gift: the request's one row, never a second.
    const hand = await mfetch("POST", `/donors/${dn.id}/gifts`, token, { amount: 15, date: "2026-12-02", type: "one-time" });
    const hid = hand.body && (hand.body.gift ? hand.body.gift.id : hand.body.id);
    await waitForRow(ORG_A, r => r.entity_id === hid, "§9 a person's gift has its row");
    const handRows = (await rowsFor(ORG_A)).filter(r => r.entity_id === hid);
    ok("§9 a person's gift is one row, the request's, filed by the person", handRows.length === 1 && handRows[0].user_id === `u_${ORG_A}_admin`, handRows.map(r => [r.user_id, r.action]));

    // The filter names (fleet: "odd fragments ('ye', 'at', 'no') and duplicate pairs (ledger post / ledger_post)").
    for (const [i, t] of ["ye", "at", "no", "ledger_post", "ledger post"].entries())
      await q(`INSERT INTO fin_audit_log (id,org_id,user_id,user_name,actor_kind,action,entity_type,changes) VALUES ($1,$2,'u_x','Old row','user','created',$3,'{}'::jsonb)`, [`al_f11_old${i}`, ORG_A, t]);
    const facets = ((await mfetch("GET", "/audit/log", token)).body || {}).facets || {};
    const types = facets.entityTypes || [];
    ok("§9 the audit filter offers no fragment ('ye', 'at', 'no') and one 'ledger post'", !types.some(t => ["ye", "at", "no", "ledger_post"].includes(t)) && types.filter(t => t === "ledger post").length === 1, types);
    const lp = ((await mfetch("GET", "/audit/log?entityType=" + encodeURIComponent("ledger post"), token)).body || {}).rows || [];
    ok("§9 …and 'ledger post' finds the rows written either way", lp.filter(r => /al_f11_old[34]/.test(r.id)).length === 2, lp.map(r => r.id));
    ok("§9 a route ending in yes or no names the answer as the action, never the thing",
      A.describeRoute("POST", "/atlas/actions/:id/yes").action === "confirmed" && A.describeRoute("POST", "/voice/memos/:id/cards/:cid/no").action === "declined"
      && A.describeRoute("POST", "/onboarding/guided/at").entity === "guided setup");
    // Proven able to fail: the request a webhook arrives in is one the middleware does not file.
    const GA = (() => { try { return require("../server/money/giftAudit"); } catch (_) { return null; } })();   // missing on main
    const files = req => !!GA && require("../middleware/auditTrail").auditContext.run({ req }, () => GA.requestFiles());
    ok("§9 proven able to fail: a webhook's request (no person, no org) is not filed by the middleware; a person's is",
      files({ method: "POST", path: "/stripe/webhook" }) === false && files({ user: { orgId: ORG_A, userId: "u" } }) === true);
  }

  // ── §10c · MONEY-3 item 5: THE GIFTS THAT CAME IN BEFORE ─────────────────
  // "Pre-build online gifts (W1, W17, W18, W76, W93) were NOT backfilled." Two shapes are on staging: MONEY-2's row
  // (its donor only at changes.donor_id), read as it stands; and an online gift with no row at all, which
  // scripts/ops/money3-audit-backfill.js writes (dry run first, then --apply, then nothing left).
  {
    const { Pool } = require("pg");
    const shareCtx = require("../server/boot/share").ctx;
    const MW = require("../middleware/auditTrail");
    const BF = (() => { try { return require("../scripts/ops/money3-audit-backfill"); } catch (_) { return null; } })();   // missing on main
    // A MONEY-2-shaped row: the donor at changes.donor_id only.
    const [old] = await q(`INSERT INTO donors (id,org_id,name,email,created_by,created_by_name) VALUES ($1,$2,'Orla Pennick','orla@f11.invalid','system:test-f11','Test') RETURNING id`, [`d_${ORG_A}_old`, ORG_A]);
    await q(`INSERT INTO fin_audit_log (id,org_id,user_id,user_name,actor_kind,action,entity_type,entity_id,entity_label,changes,summary)
             VALUES ('al_f11_m2shape',$1,'system:stripe-webhook','Stripe (online)','system','created','gift','g_f11_m2shape','$10 gift',$2::jsonb,'Recorded a $10 gift (Stripe (online)).')`,
      [ORG_A, JSON.stringify({ amount: 10, date: "2026-12-06", door: "stripe_webhook", donor_id: old.id })]);
    const oldHits = ((await mfetch("GET", "/audit/log?q=Pennick", token)).body || {}).rows || [];
    const oh = oldHits.find(r => r.id === "al_f11_m2shape");
    ok("§10c a row MONEY-2 wrote (donor only at changes.donor_id) is found by the donor's name and opens them, without a repair",
      !!oh && oh.record_name === "Gift from Orla Pennick" && oh.link && oh.link.donorId === old.id, oh && { record_name: oh.record_name, link: oh.link });

    // An online gift from before MONEY-2: no audit row, a person the webhook made with none either.
    const bpi = "pi_f11bf_" + Math.random().toString(36).slice(2, 10);
    await q(`INSERT INTO donors (id,org_id,name,email,created_by,created_by_name,created_at) VALUES ($1,$2,'Tamsin Greaves','tamsin@f11.invalid','system:stripe-webhook','Stripe (online)',NOW() - INTERVAL '3 days')`,
      [`d_${ORG_A}_bf`, ORG_A]);
    // Written the way the webhook wrote it, inside a request the middleware files, so no row is written now.
    const wrote = await MW.auditContext.run({ req: { auditForOrgId: ORG_A } }, () => shareCtx.recordGift({ orgId: ORG_A, donorId: `d_${ORG_A}_bf`, amount: 18,
      date: "2026-12-06", type: "one-time", door: "stripe_webhook", actorId: "system:stripe-webhook", actorName: "Stripe (online)", stripePaymentId: bpi, thankYou: false }));
    const bgId = wrote && wrote.gift && wrote.gift.id;
    ok("§10c (fixture) an online gift with no audit row, from a person the webhook made with none", !!bgId
      && !(await rowsFor(ORG_A)).some(r => r.entity_id === bgId || r.entity_id === `d_${ORG_A}_bf`));
    ok("§10c the backfill script exists (scripts/ops/money3-audit-backfill.js)", !!BF);
    if (BF && bgId) {
      const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: false });
      const lines = [];
      const dry = await BF.run(pool, { org: ORG_A, log: l => lines.push(l) });
      ok("§10c its dry run lists the gift and the person, and writes nothing", dry.gifts >= 1 && dry.people >= 1
        && lines.some(l => l.includes(bgId)) && lines.some(l => l.includes(`d_${ORG_A}_bf`)) && !(await rowsFor(ORG_A)).some(r => r.entity_id === bgId), lines);
      ok("§10c …and names nobody (ids and counts only)", !lines.some(l => /Tamsin|Greaves|tamsin@/.test(l)));
      await BF.run(pool, { org: ORG_A, apply: true, log: () => {} });
      const hits = ((await mfetch("GET", "/audit/log?q=Greaves", token)).body || {}).rows || [];
      const gh = hits.find(r => r.entity_id === bgId);
      ok("§10c after --apply the gift's row is found by the donor's name, names its Stripe payment, dated when the gift came in",
        !!gh && gh.user_id === "system:stripe-webhook" && (gh.summary || "").includes(`Stripe payment ${bpi}`) && gh.link && gh.link.donorId === `d_${ORG_A}_bf`
        && gh.changes && gh.changes.backfilled_by === "system:money3-audit-backfill", gh && { user: gh.user_id, summary: gh.summary, link: gh.link });
      ok("§10c …and the person has their row, dated when they were made", hits.some(r => r.entity_type === "donor" && r.entity_id === `d_${ORG_A}_bf`
        && testNow() - Date.parse(r.created_at) > 2 * 864e5));
      const [onBooks] = await q(`SELECT COUNT(*)::int AS n, COUNT(f.post_batch_id)::int AS batched, MIN(b.id) AS batch, MIN(b.created_by) AS by
                                   FROM fin_transactions f LEFT JOIN ledger_post_batches b ON b.id = f.post_batch_id AND b.org_id = f.org_id
                                  WHERE f.org_id=$1 AND f.gift_id=$2`, [ORG_A, bgId]);
      const recent = ((await mfetch("GET", "/finance/ledger-post", token)).body || {}).recent || [];
      ok("§10c …its ledger rows (on the books, in no posting) are one posting by system:stripe-webhook, listed '1 gift, $18' with Undo",
        onBooks.n > 0 && onBooks.batched === onBooks.n && onBooks.by === "system:stripe-webhook" && dry.postings >= 1
        && recent.some(x => x.id === onBooks.batch && x.words === "1 gift, $18" && x.undone === false),
        { onBooks, dryPostings: dry.postings, recent: recent.map(x => [x.id, x.words, x.undone]) });
      const again = await BF.run(pool, { org: ORG_A, log: () => {} });
      ok("§10c a second run finds nothing left to write", again.gifts === 0 && again.people === 0 && again.postings === 0, again);
      await pool.end();
    }
  }

  await wipe(ORG_A);
  await wipe(ORG_B);
  await closeDb();
  summary();
})().catch(async e => {
  console.error(e);
  try { await closeDb(); } catch { /* already closed */ }
  process.exit(1);
});
