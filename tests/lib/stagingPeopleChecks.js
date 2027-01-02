// tests/lib/stagingPeopleChecks.js · FIX-171, for tests/stage1-staging.test.js §8c. THE WALK MAKES ITS OWN PEOPLE.
//
// scripts/ops/stagingWalkPeople.js, practiceCampaign (stagingWalkNeeds.js) and the walk's step 8 (staging-walk.js), against a
// server of its own that says it is staging, in organizations made here. Made-up people. What would make it fail:
//   the look at the team taken out        → the second run writes
//   the date not compared                 → "moved to next week" stays moved
//   the skip put back in step 8           → a walk with no staff person passes
//   a refusal dropped                     → a write is counted where none may be
"use strict";
const path = require("path");
const net = require("net");
const { spawn } = require("child_process");
const bcrypt = require("bcryptjs");
const { q, mailTypesOn } = require("../helpers");

const ROOT = path.join(__dirname, "..", "..");
const ORG = "org_st1_people", TWO = "org_st1_people2", ALL = [ORG, TWO];
const PW = "st1-walk-password-9Qz", D = "@walk.staging.invalid";
const MAILS = { admin: `st1-admin${D}`, walker: `st1-walker${D}`, second: `st1-second${D}`, outsider: "st1-outsider@example.invalid" };

const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once("error", rej); s.listen(0, () => { const { port } = s.address(); s.close(() => res(port)); }); });

// Every row of both organizations (the demo seed's own teardown, on one connection). The second goes first: it holds seats
// that point at people of the first.
async function wipe() {
  const { Client } = require("pg"), url = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
  const client = new Client({ connectionString: url }); await client.connect();
  try { for (const id of [TWO, ORG]) { const r = await require("../../scripts/ci/seed-demo").teardownOrg((sql, p = []) => client.query(sql, p).then(x => x.rows), id, { exit: false }); if (r && r.ok === false) throw new Error(r.message || `${id} was not cleared`); } }
  finally { await client.end(); }
}

// The real server, saying staging, with the real scheduled sender run when asked. It is held to this suite's organization,
// so it never takes a campaign another suite made due on the same database. FIX-201: the sender's job is run here too, by its
// own handler and never through the shared queue, where the suite's other server could take it.
async function boot() {
  const port = await freePort();
  const src = `const J = require("./server/jobs/jobQueue"), put = J.enqueue, take = J.handle, jobs = []; let turn;
    J.handle = (n, fn, o) => { if (n === "campaignSend") turn = fn; return take(n, fn, o); };
    J.enqueue = async o => (o.name === "campaignSend" ? (jobs.push(o.payload), "held") : put(o));
    require("./server.js"); const P = require("./server/mail/mailPolicy"), was = P.orgSendsSql; P.orgSendsSql = a => was(a) + " AND " + a + ".id = '${ORG}'";
    process.on("message", async () => { await require("./routes/jobs").processScheduledCampaigns(); while (jobs.length) await turn(jobs.shift()); process.send("sent"); });`;
  const child = spawn(process.execPath, ["-e", src], { cwd: ROOT, stdio: ["ignore", "ignore", process.env.ST1_DEBUG ? "inherit" : "ignore", "ipc"],
    env: { ...process.env, STEWARD_ENV: "staging", PORT: String(port), TEST_MODE: "1", DISABLE_BACKGROUND_TICKS: "1", DISABLE_RATE_LIMIT: "1", SESSION_CACHE_TTL_MS: "0", SENTRY_DSN: "",
      JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: "", DEMO_SMTP_FROM: "noreply@stewardapp.dev", STRIPE_SECRET_KEY: "sk_test_dummy",
      STEWARD_CREDENTIAL_KEY: process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789" } });
  const base = `http://localhost:${port}`;
  await require("../helpers").untilReady({ base });
  return { child, base, send: () => new Promise(r => { child.once("message", r); child.send("send"); }) };
}

module.exports = async function stagingPeopleChecks(ok) {
  const P = require("../../scripts/ops/stagingWalkPeople"), N = require("../../scripts/ops/stagingWalkNeeds");
  await wipe();
  for (const [id, name] of [[ORG, "Stage One People"], [TWO, "Stage One Second"]])
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,emails_enabled,receipt_address,legal_name,org_kind)
             VALUES ($1,$2,$3,1,'active','team','America/New_York',NOW(),false,'12 Quay Street, Saltmarsh, ME 04101','Saltmarsh Trust Inc','fixture')`, [id, name, id.replace(/_/g, "-")]);
  const hash = bcrypt.hashSync(PW, 4);
  const user = (id, org, email, role, gone = false) => q(`INSERT INTO users (id,org_id,email,password_hash,name,role,deactivated_at) VALUES ($1,$2,$3,$4,$1,$5,${gone ? "NOW()" : "NULL"})`, [id, org, email, hash, role]);
  await user("u_st1p_admin", ORG, MAILS.admin, "admin"); await user("u_st1p_walker", ORG, MAILS.walker, "admin");
  await user("u_st1p_second", TWO, MAILS.second, "admin"); await user("u_st1p_out", TWO, MAILS.outsider, "admin");
  for (const [i, name] of ["Bettina Marsh", "Corwin Vale", "Agnes Thorne"].entries()) {
    await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,total_giving,gift_count,created_by,created_by_name) VALUES ($1,$2,$3,$4,'active','["donor"]'::jsonb,$5,$6,'system:test','Test')`,
      [`d_st1p_${i}`, ORG, name, `st1p-${i}@example.invalid`, i === 2 ? 0 : 50, i === 2 ? 0 : 1]);
    if (i < 2) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,created_by,created_by_name) VALUES ($1,$2,$3,50,'2026-12-01','system:test','Test')`, [`g_st1p_${i}`, ORG, `d_st1p_${i}`]);
  }

  const srv = await boot();
  const secrets = new Set([PW]), spoken = [];
  const saysSecret = text => [...secrets].some(s => String(text).includes(s));
  // Every request, counted at the caller. A sign-in is not a write, and nor is asking whether a coordinator may switch.
  let writes = [], over = {};
  const api = async (method, p, token, body) => {
    if (over[`${method} ${p}`]) { const r = await over[`${method} ${p}`](token, body); if (r) return r; }
    const r = await fetch(srv.base + p, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => null);
    if (method !== "GET" && !["/auth/login", "/auth/switch-org"].includes(p)) writes.push(`${method} ${p} ${r.status}`);
    if (j && j.token) secrets.add(j.token);
    if (j && j.inviteLink) { secrets.add(j.inviteLink); secrets.add(j.inviteLink.split("/").pop()); }
    return { status: r.status, body: j };
  };
  const say = r => { spoken.push(JSON.stringify([r.sentence, r.why, r.lines, r.trouble])); return r; };
  const count = async fn => { writes = []; const r = say(await fn()); return { r, n: writes.length, writes: [...writes] }; };
  const tokenOf = async (email, org) => { const l = await api("POST", "/auth/login", null, { email, password: PW }); if (!org) return l.body.token; return (await api("POST", "/auth/switch-org", l.body.token, { orgId: org })).body.token; };

  const STAFF = { ...P.STAFF, stem: "st1-officer" }, COORD = { ...P.COORDINATOR, stem: "st1-coordinator" };
  const second = { org: TWO, email: MAILS.second };
  const realEnv = {}; for (const k of ["STAGING_API_URL", "STAGING_APP_URL", "STAGING_WALK_PASSWORD"]) realEnv[k] = process.env[k];
  try {
    const token = await tokenOf(MAILS.admin);
    const staff = () => P.ensurePerson({ api, token, password: PW, who: STAFF }), coord = () => P.ensurePerson({ api, token, password: PW, who: COORD });
    const camp = () => N.practiceCampaign({ api, token });
    const people = async stem => q(`SELECT email, role, name, can_major_gifts, sees, deactivated_at IS NOT NULL AS gone FROM users WHERE org_id=$1 AND email LIKE $2 ORDER BY email`, [ORG, stem + "%"]);
    const camps = async () => q(`SELECT id, status, scheduled_at, created_by, created_by_name FROM campaigns WHERE org_id=$1 AND name=$2 ORDER BY created_at`, [ORG, N.PRACTICE.name]);
    const right = c => c && c.status === "scheduled" && new Date(c.scheduled_at).toISOString() === "2099-01-06T15:00:00.000Z";

    // ── made once ──
    // A run that stopped halfway left this one open.
    const left = await api("POST", "/auth/invite", token, { email: `st1-officer${D}`, role: "staff" });
    const s1 = await count(staff), c1 = await count(camp), k1 = await count(coord), v1 = await count(() => P.practiceVolunteer({ api, token })), i1 = await count(() => P.longIdle({ api, token }));
    const [who] = await people("st1-officer"), [row] = await camps();
    ok("§8c the first run makes one staff person, through an invitation, and signs in as them", s1.r.ok && s1.r.made && s1.r.user.role === "staff" && who.name === "Walk Officer" && !who.can_major_gifts && who.sees === "everyone", [s1, who]);
    ok("§8c …the invitation a stopped run left open is withdrawn first, and none is left open", (await q(`SELECT revoked_at FROM invites WHERE id=$1`, [left.body.id]))[0].revoked_at !== null
      && !(await q(`SELECT 1 FROM invites WHERE org_id=$1 AND accepted_at IS NULL AND revoked_at IS NULL`, [ORG])).length, s1.writes);
    ok("§8c …one campaign, scheduled for 10:00 AM on January 6, 2099, with an admin's name on it", c1.r.ok && (await camps()).length === 1 && right(row) && row.created_by === "u_st1p_admin", [c1, row]);
    ok("§8c …one volunteer coordinator, one 3 hour shift for the first person by name who has given, and an 8 hour sign-out",
      k1.r.ok && k1.r.user.role === "volunteer_coordinator" && v1.r.ok && v1.r.id === "d_st1p_0" && (await q(`SELECT hours FROM volunteer_shifts WHERE org_id=$1`, [ORG])).map(x => Number(x.hours)).join() === "3"
        && i1.r.ok && (await q(`SELECT idle_minutes FROM orgs WHERE id=$1`, [ORG]))[0].idle_minutes === 480, [k1, v1, i1]);
    const again = []; for (const f of [staff, camp, coord, () => P.practiceVolunteer({ api, token }), () => P.longIdle({ api, token })]) again.push(await count(f));
    ok("§8c the second run writes nothing", again.every(x => x.r.ok && x.n === 0), again.map(x => x.writes));

    // ── put right ──
    const mends = async (label, sql, params, fn, good) => { await q(sql, params); const x = await count(fn); ok(`§8c ${label}`, x.r.ok && x.n > 0 && await good(x.r), [x.r.why, x.writes]); };
    const first = `st1-officer${D}`;
    await mends("Major Gifts ticked by a tester is put back off", `UPDATE users SET can_major_gifts=true WHERE email=$1`, [first], staff, async () => !(await people("st1-officer"))[0].can_major_gifts);
    await mends("…and so is seeing only their own people", `UPDATE users SET sees='assigned' WHERE email=$1`, [first], staff, async () => (await people("st1-officer"))[0].sees === "everyone");
    await mends("a practice campaign left waiting for approval is approved again", `UPDATE campaigns SET status='awaiting_approval', subject='x' WHERE org_id=$1`, [ORG], camp, async () => { const c = await camps(); return c.length === 1 && right(c[0]); });
    await mends("…and one moved to next week goes back to 2099", `UPDATE campaigns SET scheduled_at=NOW() + INTERVAL '7 days' WHERE org_id=$1`, [ORG], camp, async () => { const c = await camps(); return c.length === 1 && right(c[0]); });
    await mends("…and so does one moved within 2099", `UPDATE campaigns SET scheduled_at='2099-02-06T15:00:00Z' WHERE org_id=$1`, [ORG], camp, async () => right((await camps())[0]));
    await q(`INSERT INTO campaigns (id,org_id,name,type,subject,body,segment,status,scheduled_at,created_by,created_by_name) VALUES
      ('c_st1p_twin',$1,$2,'newsletter',$3,$4,'{"mode":"all"}','scheduled','2027-01-05T15:00:00Z','u_st1p_admin','Test'), ('c_st1p_other',$1,$5,'newsletter','x','x','{"mode":"all"}','draft',NULL,'u_st1p_admin','Test')`,
      [ORG, N.PRACTICE.name, N.PRACTICE.subject, N.PRACTICE.body, N.PRACTICE.name + " 2"]);
    await mends("a second one with the same name is deleted, and the right one stays", `SELECT 1`, [], camp, async r => { const c = await camps(); return c.length === 1 && right(c[0]) && r.id === c[0].id && c[0].id !== "c_st1p_twin"; });
    ok("§8c …one with another name is never touched", (await q(`DELETE FROM campaigns WHERE id='c_st1p_other' RETURNING status, name`))[0]?.status === "draft");
    ok("§8c …and the next run writes nothing", (await count(camp)).n === 0);
    await mends("a staff person removed from the team is followed by the second address", `UPDATE users SET deactivated_at=NOW() WHERE email=$1`, [first], staff, async r => r.email === `st1-officer-2${D}` && r.user.role === "staff");
    ok("§8c …which is not asked for again on the next run", (await count(staff)).n === 0);
    await mends("…and one made an admin, by the third", `UPDATE users SET role='admin' WHERE email=$1`, [`st1-officer-2${D}`], staff, async r => r.email === `st1-officer-3${D}` && r.user.role === "staff");
    await mends("a coordinator removed is followed by the second address", `UPDATE users SET deactivated_at=NOW() WHERE email=$1`, [`st1-coordinator${D}`], coord, async r => r.email === `st1-coordinator-2${D}` && r.user.role === "volunteer_coordinator");
    // Three testers, three changes: a password of their own, two-step sign-in, and a removal.
    for (const n of ["", "-2", "-3"]) await user(`u_st1p_worn${n}`, ORG, `st1-worn${n}${D}`, "staff", n === "-3");
    await q(`UPDATE users SET password_hash=$1 WHERE id='u_st1p_worn'`, [bcrypt.hashSync("another-password-1", 4)]);
    await q(`UPDATE users SET mfa_enabled_at=NOW(), mfa_method='totp' WHERE id='u_st1p_worn-2'`);
    const worn = () => P.ensurePerson({ api, token, password: PW, who: { ...STAFF, stem: "st1-worn" } }), worn1 = await count(worn), worn2 = await count(worn);
    ok("§8c three addresses spoiled three ways, and the fourth takes over and stays", worn1.r.ok && worn1.r.made && worn1.r.email === `st1-worn-4${D}` && worn2.r.ok && worn2.n === 0 && worn2.r.email === worn1.r.email, [worn1.r.why, worn2.r.why, worn1.writes]);
    const busy = { "POST /auth/login": () => ({ status: 429, body: { error: "rate_limited" } }) };
    over = busy; const wait = await count(staff); over = {};
    ok("§8c a sign-in told to wait is a failure, and never costs an address", !wait.r.ok && wait.n === 0 && /429 rate_limited/.test(wait.r.why), wait);
    await mends("a volunteer taken off the list is followed by the next person who gives", `UPDATE donors SET deleted_at=NOW() WHERE id='d_st1p_0'`, [], () => P.practiceVolunteer({ api, token }), async r => r.id === "d_st1p_1");

    // ── it can never go ──
    const force = async () => { const from = (await q(`SELECT NOW() AS t`))[0].t; const [c] = (await camps()).filter(x => x.status === "scheduled");
      await q(`UPDATE campaigns SET scheduled_at=NOW() - INTERVAL '1 minute' WHERE id=$1`, [c.id]); await srv.send();
      return { status: (await q(`SELECT status FROM campaigns WHERE id=$1`, [c.id]))[0].status, out: await q(`SELECT failure_reason, sent_at FROM campaign_recipients WHERE campaign_id=$1`, [c.id]),
        stopped: ((await q(`SELECT state, stopped_why FROM campaign_sends WHERE campaign_id=$1`, [c.id]))[0]) || null,
        mail: (await q(`SELECT COUNT(*)::int AS n FROM staging_mail_capture WHERE subject=$1 AND captured_at >= $2`, [N.PRACTICE.subject, from]))[0].n }; };
    await q(`DELETE FROM staging_mail_capture WHERE subject=$1`, [N.PRACTICE.subject]);
    const off = await force();
    ok("§8c forced to come due with donor mail off, the real sender sends 0 emails, stops, and says it is because donor mail is off", off.mail === 0 && !off.out.some(x => x.sent_at) && off.stopped && off.stopped.state === "stopped" && off.stopped.stopped_why === "mail_off", off);
    const after = await count(camp);
    ok("§8c one that has gone is replaced by a new one for 2099", after.r.ok && (await camps()).filter(right).length === 1, after);
    await q(`UPDATE orgs SET emails_enabled=true, onboarded_at=NOW() WHERE id=$1`, [ORG]); await mailTypesOn(ORG, "everyone");
    await new Promise(r => setTimeout(r, 5200));   // the server reads the switch at most every 5 seconds (ORG_MAIL_GATE_TTL_MS)
    const on = await force();
    ok("§8c …and the same sender does send it once donor mail is on (the control)", on.mail > 0 && on.status === "sent", on);
    await q(`UPDATE orgs SET emails_enabled=false WHERE id=$1`, [ORG]); await camp();

    // ── the second organization ──
    const c2 = await coord();
    // Whether a coordinator may join and switch is FIX-172's to change, so both answers are stood in here.
    const closed = { "POST /auth/switch-org": () => ({ status: 403, body: { error: "coordinator_scope" } }) };
    const opened = { "POST /auth/switch-org": () => ({ status: 400, body: { error: "already_here" } }),
      "POST /auth/invite/accept": async (t, b) => { if (t !== c2.token) return null;
        const [i] = await q(`UPDATE invites SET accepted_at=NOW() WHERE token=$1 RETURNING org_id, role`, [b.token]);
        await q(`INSERT INTO org_memberships (id,user_id,org_id,role,created_by,created_by_name) VALUES ('m_st1p_c',$1,$2,$3,'system:test','Test')`, [c2.user.id, i.org_id, i.role]); return { status: 201, body: {} }; } };
    const seats = (x = {}) => P.secondSeats({ api, password: PW, coordinator: c2, second, walker: MAILS.walker, ...x });
    const held = async () => (await q(`SELECT u.email, m.role FROM org_memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=$1 AND m.revoked_at IS NULL ORDER BY u.email`, [TWO])).map(x => `${x.email.split("@")[0]} ${x.role}`).join(", ");
    over = closed; const w1 = await count(seats);
    ok("§8c while a coordinator is refused, their second seat waits and no invitation goes out; the walker's staff seat is made",
      w1.r.trouble.length === 1 && w1.r.trouble[0].waits === true && await held() === "st1-walker staff" && !(await q(`SELECT 1 FROM invites WHERE org_id=$1 AND email LIKE 'st1-coordinator%'`, [TWO])).length, w1);
    const w2 = await count(seats); over = opened; const w3 = await count(seats), w4 = await count(seats); over = {};
    ok("§8c …the walker's seat is made once", w2.n === 0, w2.writes);
    ok("§8c …the coordinator's is made when they aren't refused, once", !w3.r.trouble.length && await held() === "st1-coordinator-2 volunteer_coordinator, st1-walker staff" && w4.n === 0, [w3, w4]);
    await q(`UPDATE org_memberships SET role='viewer' WHERE user_id='u_st1p_walker'`); over = opened; const w5 = await count(seats); over = {};
    ok("§8c a seat with the wrong role is ended and made again, and the account stays", !w5.r.trouble.length && /st1-walker staff/.test(await held()) && !!(await tokenOf(MAILS.walker)), w5);
    await q(`UPDATE org_memberships SET revoked_at=NOW() WHERE org_id=$1`, [TWO]); over = opened;
    const lost = await count(() => seats({ second: { org: TWO, email: `st1-nobody${D}` } })), wrong = await count(() => seats({ second: { org: TWO, email: MAILS.admin } })); over = {};
    ok("§8c a second organization that can't be reached is said, not failed, and nothing is written", lost.r.trouble.length === 2 && lost.n === 0, lost);
    ok("§8c an admin of any other organization can't be used to make the seats", wrong.r.trouble.length === 2 && wrong.n === 0, wrong);

    // ── it refuses ──
    const everything = t => [() => P.ensurePerson({ api, token: t, password: PW, who: { ...STAFF, stem: "st1-refused" } }), () => N.practiceCampaign({ api, token: t }), () => P.practiceVolunteer({ api, token: t }), () => P.longIdle({ api, token: t })];
    const refuses = async (label, t, o = {}) => { over = o; const got = []; for (const f of everything(t)) got.push(await count(f)); over = {}; ok(`§8c ${label}: refused, and nothing is written`, got.every(x => x.r.ok === false && x.n === 0 && /nothing was written/.test(x.r.why)), got); };
    await q(`UPDATE campaigns SET status='draft' WHERE org_id=$1`, [ORG]); await q(`UPDATE orgs SET idle_minutes=60 WHERE id=$1`, [ORG]);   // so each has something it would write
    const prod = { "GET /health": () => ({ status: 200, body: { env: "production" } }) };
    await refuses("a server that doesn't say staging", token, prod);
    over = prod; const ps = await count(seats); over = {};
    ok("§8c …the second seats too", ps.n === 0 && ps.r.trouble.length === 2, ps);
    await refuses("an account that isn't the walk's", await tokenOf(MAILS.outsider));
    await q(`INSERT INTO org_memberships (id,user_id,org_id,role,created_by,created_by_name) VALUES ('m_st1p_s','u_st1p_second',$1,'admin','system:test','Test')`, [ORG]);
    await refuses("a seat in another organization, even an admin's", await tokenOf(MAILS.second, ORG));
    await q(`DELETE FROM org_memberships WHERE id='m_st1p_s'`);

    // ── the walk's step 8 ──
    Object.assign(process.env, { STAGING_API_URL: srv.base, STAGING_APP_URL: srv.base, STAGING_WALK_PASSWORD: PW });
    const file = require.resolve("../../scripts/ci/staging-walk.js"), kept = require.cache[file]; delete require.cache[file];
    const W = require(file); if (kept) require.cache[file] = kept; else delete require.cache[file];
    const walk = async x => { W.steps.length = 0; W.skips.length = 0; const log = console.log; console.log = (...a) => spoken.push(a.join(" "));
      try { await W.roleChecks({ token, pw: null, staff: STAFF, coordinator: COORD, second, walker: MAILS.walker, ...x }); } finally { console.log = log; }
      return { ok: W.steps.length > 0 && W.steps.every(s => s.ok), steps: [...W.steps], skips: [...W.skips], line: W.summaryLine(W.steps, W.skips) }; };
    // FIX-322: an admin approves first, or nobody does. Step 8 passes under either, and each holds staff to its own rule.
    const approval = on => q(`UPDATE orgs SET campaign_approval_first=$1 WHERE id=$2`, [on, ORG]);
    const clean = async w => w.ok && w.steps.length > 15 && (await camps()).some(right) && !(await q(`SELECT 1 FROM campaigns WHERE org_id=$1 AND name <> $2`, [ORG, N.PRACTICE.name])).length;
    const did = (w, what) => w.steps.some(s => s.ok && s.name === what);
    await approval(true); const strict = await walk();
    ok("§8c step 8 passes as staff and as a volunteer coordinator with approval on, and leaves no campaign behind", await clean(strict) && did(strict, "8 staff can't delete it") && did(strict, "8 a campaign staff ask to schedule stays a draft"), strict.steps.filter(s => !s.ok));
    await approval(false); const good = await walk();
    ok("§8c …and with approval off, where staff can schedule one", await clean(good) && did(good, "8 staff can schedule a campaign, as nobody approves first here"), good.steps.filter(s => !s.ok));
    const api0 = global.fetch;   // a server that lets staff schedule although approval is on
    await approval(true); global.fetch = async (u, o) => { const on = /\/campaigns$/.test(u) && o.method === "POST"; if (on) await approval(false); try { return await api0(u, o); } finally { if (on) await approval(true); } };
    const broken = await walk().finally(() => { global.fetch = api0; }); await approval(false);
    ok("§8c …and it goes red when staff can schedule although approval is on", !broken.ok && broken.steps.filter(s => !s.ok).map(s => s.name).join() === "8 a campaign staff ask to schedule stays a draft", broken.steps.filter(s => !s.ok));
    for (const [stem, role] of [["st1-gone-s", "staff"], ["st1-gone-c", "volunteer_coordinator"]]) for (const n of ["", "-2", "-3", "-4", "-5", "-6", "-7", "-8", "-9"]) await user(`u_${stem}${n}`, ORG, stem + n + D, role, true);
    const noStaff = await walk({ staff: { ...STAFF, stem: "st1-gone-s" } }), noCoord = await walk({ coordinator: { ...COORD, stem: "st1-gone-c" } });
    const red = (w, what) => !w.ok && w.steps.some(s => !s.ok && s.name === `8 there is no ${what} on staging` && s.why) && /^\d+ of \d+ failed/.test(w.line) && !w.skips.some(s => /role checks|officer|staff person/.test(s.name));
    ok("§8c with no staff person the walk fails, it doesn't skip", red(noStaff, "staff person"), [noStaff.line, noStaff.skips]);
    ok("§8c with no volunteer coordinator it fails too", red(noCoord, "volunteer coordinator"), [noCoord.line, noCoord.skips]);

    ok("§8c …and either line says a full rebuild is the cure, inside its 140 characters", [noStaff, noCoord].every(w => w.line.length <= 140 && /Run a full staging rebuild/.test(w.line)), [noStaff.line, noCoord.line]);

    // ── the commit's line ──
    const many = [...Array(60)].map((_, i) => ({ name: `4 thing ${i}`, ok: true })).concat({ name: "8 the staff person signs in", ok: true }, { name: "8 the volunteer coordinator signs in", ok: true });
    const line = W.summaryLine(many, [{ name: "9b-5 the welcome screen's screenshot", why: "x" }, { name: "8 coordinator's second seat", why: "y" }]);
    ok("§8c the commit's line fits, says staff near its start, and says what was skipped before what passed", line.length <= 140 && /^All 62 checks passed, as an admin and as staff/.test(line) && /Skipped: coordinator's second seat, the welcome screen's screenshot/.test(line), line);

    // ── nothing secret is said ──
    const leaky = { "POST /auth/invite": () => ({ status: 500, body: { error: `no: ${PW}`, message: PW } }) };
    over = leaky; const bad = say(await P.ensurePerson({ api, token, password: PW, who: { ...STAFF, stem: "st1-leaky" } })); over = {};
    over = { "GET /org/team": () => { throw new Error(`could not post ${PW}`); } }; const threw = say(await staff()); over = {};
    ok("§8c an answer or an error that quotes the password is reported without it", !bad.ok && /500/.test(bad.why) && !threw.ok && !saysSecret(bad.why + threw.why), [bad.ok, threw.ok]);
    ok("§8c nothing said or printed holds the password, a session, an invitation or its link", secrets.size > 8 && spoken.length > 30 && !spoken.some(saysSecret), spoken.length);
    ok("§8c …and the look for one catches a planted link", saysSecret(`see ${[...secrets].find(s => /\/invite\//.test(s))}`));
  } finally {
    for (const [k, v] of Object.entries(realEnv)) if (v == null) delete process.env[k]; else process.env[k] = v;
    srv.child.kill("SIGKILL");
    await wipe();
  }
};
