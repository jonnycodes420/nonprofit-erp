// tests/journeys4-triggers.test.js · JOURNEYS-4. JOURNEYS START FROM
// EVERYTHING A DONOR DOES, AND STILL NEVER REACH THE WRONG PERSON.
//
//   §1 EACH NEW TRIGGER ENTERS THE RIGHT PERSON ONCE. Pledge made, instalment
//      14 days late, pledge paid; first gift through a giving page, a
//      peer-to-peer page made; auction won (recorded at the desk), bid but
//      lost, item donated; event registered, came, didn't come; a call
//      finished with "Interested in a bigger gift"; an appeal opened with no
//      gift in 14 days. One fixture person per trigger, plus a bystander for
//      each (the loser is not the winner, the no-show is not the guest who
//      came). The sweep, run three times, enrols each person once, and the
//      90-day preview counts the same people.
//   §2 THE RULES THAT HOLD. Two journeys on one trigger: the 7-day gap holds
//      across them. An asking journey skips a do-not-solicit donor while a
//      thank-you journey includes them. Deceased and do-not-contact are never
//      entered, by a rule or by hand. The first step is on the Thread with
//      exactly one task (FIX-31).
//   §3 EVENT NO-SHOWS ARE AN AUDIENCE A GROUP CAN USE: the marked no-show and
//      the registrant never checked in at an event that kept a list; not the
//      person who came. A guest named on a registration is a person record.
//   §4 THE EMAIL TRIGGER WITH NO OPEN DATA SAYS SO AND STAYS OFF.
//   §5 JOURNEYS-5: the three ready-made journeys (each step a draft or a task), the
//      turn-on sentence, the by-amount steps, the lapsed ask, and a gift left
//      unfinished as a Thread step. Nothing reaches the send path without a click.
//   §6 FIX-166: HOWEVER MANY ORGANIZATIONS SAVE AT ONCE, every journey starts, once, and pages open. On a
//      server of its own with the default pool. What goes red with each part out: docs/history/FIX-166.md.
//   §7 FIX-265: A "JOINS A GROUP" JOURNEY STARTS WHATEVER PUT SOMEBODY THERE, and what was already so (a file, the Trash, an
//      Undo, a merge) starts nobody (tests/lib/fix265Checks.js). FIX265=1 runs only this part.
//
// HOW IT WOULD GO RED: a trigger missing or firing on the wrong person (§1);
// the sweep's event key dropped so a second run enrols again (§1 "once"); the
// do-not-solicit or deceased gate removed from maybeStartJourney (§2); the
// no-show rule reading only status='no_show' (§3 "never checked in"); the
// email trigger switchable with no opens (§4).
//
// Its own fixture org (org_j4trig), never the demo org.

const bcrypt = require("bcryptjs");
const { ok, summary, q, closeDb, login, api, civilToday, civilPlusDays, drainQueue, waitFor } = require("./helpers");

const ORG = "org_j4trig";
const ADMIN = "admin@j4trig.local";
const T = civilToday();
const P = id => `d_j4_${id}`;
const day = s => Math.round(Date.parse(String(s).slice(0, 10) + "T00:00:00Z") / 86400000);

// ── §6 · FIX-166 ────────────────────────────────────────────────────────────
const nap = ms => new Promise(r => setTimeout(r, ms));
async function manyAtOnce(orgTables) {
  const { spawn } = require("child_process"), path = require("path"), net = require("net");
  const port = await new Promise(res => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
  const base = `http://localhost:${port}`, hash = bcrypt.hashSync("loadtest1234", 4), run = "x" + Math.random().toString(36).slice(2, 8), made = [];
  // `run` starts with x: it is inside every person's id after a "_", and the searches below look for "_q", "_k", "_r" and "_late".
  const env = { ...process.env, PORT: String(port), STEWARD_PROCESS: "web", TEST_MODE: "1", DISABLE_BACKGROUND_TICKS: "1", DISABLE_RATE_LIMIT: "1",
    JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: "http://localhost:9", SENTRY_DSN: "" };
  for (const k of ["DB_POOL_MAX", "WEB_RESERVED_CONNECTIONS", "CONNECTION_WAIT_MS", "HOLD_WAIT_MS", "REQUEST_STATEMENT_TIMEOUT_MS"]) delete env[k];   // the defaults
  let log = "";
  const child = spawn(process.execPath, ["server.js"], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"], env });
  child.stdout.on("data", d => { log += d; }); child.stderr.on("data", d => { log += d; });
  const call = async (method, p, tok, body) => {
    const r = await fetch(base + p, { method, signal: AbortSignal.timeout(20000), headers: { "Content-Type": "application/json", ...(tok ? { Authorization: "Bearer " + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, changed: r.headers.get("x-steward-changed") || "", body: await r.json().catch(() => null) };
  };
  // An organization with a journey that starts seven days before a date it keeps about people.
  async function org(k, enabled) {
    const id = `org_j4many_${run}_${k}`, mail = `a${k}.${run}@j4many.local`;
    made.push(id);
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,'Many At Once',$2,1,'active','team','America/New_York')`, [id, id.replace(/_/g, "-")]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rae Dunn','admin')`, ["u_" + id, id, mail, hash]);
    const tok = (await call("POST", "/auth/login", null, { email: mail, password: "loadtest1234" })).body.token;
    const field = (await call("POST", "/custom-fields", tok, { entity: "donor", label: "Site tour", type: "date" })).body;
    const body = { name: "Before the tour", trigger: "field_date", triggerFilters: { fieldId: field.id, daysBefore: 7 }, steps: [{ type: "follow_up", label: "Call", offsetDays: 0 }], priority: 50, enabled };
    const j = (await call("POST", "/journeys", tok, body)).body.id;
    return { id, tok, field, j, body };
  }
  const due = (o, n, tag = "p") => q(`INSERT INTO donors (id,org_id,name,email,custom_fields,created_by,created_by_name)
    SELECT $1||'_'||$4||i,$1,'Person '||i,$1||$4||i||'@x.test',$2,'system:test','test' FROM generate_series(1,$3::int) i`, [o.id, JSON.stringify({ [o.field.key]: civilPlusDays(3) }), n, tag]);
  const save = o => call("POST", "/custom-fields", o.tok, { entity: "donor", label: "Note " + Math.random().toString(36).slice(2, 8), type: "text" });
  const started = async (os, like = "%") => (await q(`SELECT COUNT(*)::int AS n, COUNT(DISTINCT donor_id)::int AS people FROM cultivation_plans WHERE org_id = ANY($1) AND donor_id LIKE $2`, [os.map(o => o.id), like]))[0];
  // Started alone isn't enough (the review of FIX-166): each has their first step on their Thread, or another open one there
  // (the thank-you for a gift just typed) that the step waits behind, one open Thread each.
  const withStep = async (os, like = "%") => (await q(`SELECT COUNT(DISTINCT p.donor_id)::int AS n FROM cultivation_plans p JOIN threads t ON t.donor_id = p.donor_id AND t.org_id = p.org_id AND t.closed_at IS NULL WHERE p.org_id = ANY($1) AND p.donor_id LIKE $2`, [os.map(o => o.id), like]))[0].n;
  const until = async (is, ms) => { for (const end = performance.now() + ms; performance.now() < end;) { if (await is()) return true; await nap(100); } return false; };
  const locks = async os => (await q(`SELECT o, l.pid FROM unnest($1::text[]) o JOIN pg_locks l ON l.objid = (hashtext('journey-sweep:'||o)::bigint & 4294967295)::oid
    WHERE l.locktype='advisory' AND l.granted AND l.database = (SELECT oid FROM pg_database WHERE datname=current_database())`, [os.map(o => o.id)])).map(r => r.o + " " + r.pid);
  // Postgres doesn't say when a lock was taken. So each look keeps, for an organization whose people all have their step, the
  // locks that were there at every look since: a lock left behind is always one of them, and a check that began later never is.
  const lookFor = (os, each) => {
    const kept = new Map();
    return async () => {
      const full = new Set((await q(`SELECT p.org_id AS o FROM cultivation_plans p JOIN threads t ON t.donor_id = p.donor_id AND t.org_id = p.org_id AND t.closed_at IS NULL WHERE p.org_id = ANY($1) GROUP BY 1 HAVING COUNT(DISTINCT p.donor_id) >= $2`, [os.map(o => o.id), each])).map(r => r.o));
      const now = await locks(os);
      for (const { id } of os) { const its = now.filter(l => l.startsWith(id + " ")); kept.set(id, kept.get(id)?.full ? { full: true, its: its.filter(l => kept.get(id).its.includes(l)) } : { full: full.has(id), its }); }
      return { done: full.size === os.length, left: [...kept.values()].reduce((n, k) => n + k.its.length, 0) };
    };
  };
  async function rush(what, os, go, pagesToo = true) {
    await nap(2500);   // the checks their own set-up asked for
    for (const o of os) await due(o, 30);
    let slowest = 0, refused = 0, on = true;
    const pages = (async () => { while (on) { const t = performance.now(); const r = await call("GET", "/journeys", tokens.reader).catch(() => ({ status: 0 })); slowest = Math.max(slowest, Math.round(performance.now() - t)); if (r.status !== 200) refused++; await nap(150); } })();
    const answers = await Promise.all(os.map(o => go(o).then(r => r.status, () => 0)));
    const want = os.length * 30;
    const look = lookFor(os, 30);
    await until(async () => (await look()).done, 25000);
    on = false; await pages;
    for (let k = 0; k < 2; k++) { await nap(100); await look(); }
    await nap(100);
    const n = { ...await started(os), step: await withStep(os) }, { left } = await look();
    ok(`§6 ${os.length} organizations ${what} in the same instant: all ${want} people are started, once each, with their first step`, answers.every(s => s === 200) && n.n === want && n.people === want && n.step === want, { ...n, want, answers: [...new Set(answers)] });
    ok(`§6 … ${pagesToo ? "pages open while it runs, and " : ""}no check's lock is left`, (!pagesToo || (!refused && slowest < 3000)) && left === 0, { refused, slowest, left });
    return n.people === want && n.step === want;
  }
  const tokens = {}, said = [];
  try {
    const up = await until(async () => { if (child.exitCode !== null) throw new Error("the server stopped: " + log.slice(-600)); return (await fetch(base + "/ready").catch(() => null))?.status === 200; }, 90000);
    if (!up) throw new Error("the server did not start: " + log.slice(-600));
    tokens.reader = (await org("reader", false)).tok;
    const savers = [], doors = [], busy = [];
    for (let k = 0; k < 12; k++) savers.push(await org("s" + k, true));
    for (let k = 0; k < 12; k++) doors.push(await org("d" + k, false));
    for (let k = 0; k < 10; k++) busy.push(await org("b" + k, false));
    const turnOn = o => call("PATCH", "/journeys/" + o.j, o.tok, { ...o.body, enabled: true }).then(r => { if (r.status === 200) said.push(r.changed); return r; });
    const fine = await rush("save", savers, save) && await rush("turn a date journey on", doors, turnOn) && await rush("turn one on while gifts are typed", busy, o => {
      for (const k of [1, 2, 3]) call("POST", `/donors/${o.id}_p${k}/gifts`, o.tok, { amount: 70 + k, date: civilPlusDays(-2), type: "cash", paymentMethod: "Check" }).catch(() => {});   // the rush; its answers aren't what is tried
      return turnOn(o);
    }, false);   // typing that many gifts in one second makes pages wait by itself
    ok("§6 … and each answer tells her screens the check wrote on people's Threads and timelines", said.length > 0 && said.every(s => /\bnote\b/.test(s) && /\btask\b/.test(s)), [...new Set(said)]);
    if (!fine) return ok("§6 the rest can't be tried on a stuck server", false);

    // As many organizations as there are turns can't have their lock (it is kept here, as the worker's hourly check keeps it),
    // and one of them saves ten times. Another's still starts, and theirs do once the locks are let go.
    const [slow, other, ...rest] = savers, stopped = [slow, ...rest.slice(0, Math.max(1, turnsOf() - 1))];
    const { Client } = require("pg"), keeper = new Client({ connectionString: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest", ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
    await keeper.connect();
    for (const o of stopped) { await keeper.query("SELECT pg_advisory_lock(hashtext($1))", ["journey-sweep:" + o.id]); await due(o, 1, "k"); }
    try {
      for (const o of stopped) await save(o);
      for (let i = 0; i < 10; i++) { await save(slow); await nap(300); }   // over a second apart from first to last, so its checks queue
      await due(other, 5, "q"); await save(other);
      ok("§6 organizations waiting for their lock, one of them saving steadily, leave room for another's", await until(async () => (await started([other], "%\\_q%")).people === 5, 6000), await started([other], "%\\_q%"));
    } finally { await keeper.end(); }
    ok("§6 … and theirs start once the locks are let go", await until(async () => (await started(stopped, "%\\_k%")).people === stopped.length, 8000), await started(stopped, "%\\_k%"));

    // Two whose start stopped before their first step was opened: one just now, one long ago.
    const half = async (id, ago) => {
      await q(`WITH s AS (UPDATE cultivation_plan_steps s SET status='pending', thread_id=NULL FROM cultivation_plans p WHERE p.id=s.plan_id AND p.donor_id=$1 RETURNING s.id) DELETE FROM threads WHERE donor_id=$1`, [id]);
      await q(`UPDATE cultivation_plans SET created_at = NOW() - $2::interval WHERE donor_id=$1`, [id, ago]);
    };
    await half(other.id + "_q1", "5 minutes"); await half(other.id + "_q2", "10 days");
    await save(other);
    ok("§6 somebody whose start stopped before their first step gets it from the next check", await until(async () => await withStep([other], "%\\_q1") === 1, 6000));
    ok("§6 … and nobody hears from a journey that stopped long ago", await withStep([other], "%\\_q2") === 0);

    // Somebody who becomes due once a check has begun, by a save made then: the next check has them.
    await nap(2500);
    await due(slow, 250, "r"); await save(slow);
    await until(async () => (await started([slow], "%\\_r%")).people > 0, 8000);
    await due(slow, 1, "late"); await save(slow);
    const during = (await started([slow], "%\\_r%")).people;
    ok("§6 a save made after a check began is not missed: whoever it made due is started", await until(async () => (await started([slow], "%\\_late%")).people === 1, 15000), { during });
    ok("§6 (that save did come while the check was running)", during < 250, during);
    ok("§6 nothing had to give up waiting for a connection", !/\[conn-hold\]/.test(log), (log.match(/\[conn-hold\].*/g) || []).slice(0, 3));
  } finally {
    if (child.exitCode === null) { const gone = new Promise(r => child.once("exit", r)); child.kill("SIGKILL"); await gone; }
    for (let pass = 0; pass < 6; pass++) {
      for (const t of orgTables) await q(`DELETE FROM "${t}" WHERE org_id = ANY($1)`, [made]).catch(() => {});
      if (await q(`DELETE FROM orgs WHERE id = ANY($1)`, [made]).then(() => true).catch(() => false)) break;
    }
  }
}
const turnsOf = () => { try { return require("../server/outreach/journeyTurn").PLACES; } catch { return 2; } };
async function turns() {
  let J; try { J = require("../server/outreach/journeyTurn"); } catch { return ok("§6 journey checks take turns", false, "no server/outreach/journeyTurn.js"); }
  ok("§6 the number of turns comes from the pool: a quarter of what background work may use, never less than one",
    J.size(10, 2) === 2 && J.size(20, 2) === 4 && J.size(2, 2) === 1 && J.size(5, 0) === 1, [J.size(10, 2), J.size(20, 2), J.size(2, 2), J.size(5, 0)]);
  let at = 0, most = 0;
  await Promise.all(Array.from({ length: J.PLACES + 4 }, (_, i) => J.journeyTurn("j4_turn" + i, async () => { most = Math.max(most, ++at); await nap(60); at--; })));
  ok("§6 no more checks run at once than there are turns, however many ask", most === J.PLACES, { most, turns: J.PLACES });
  // Turning a journey on waits for its check, so the check begins inside a request that isn't answered yet.
  const LIMITS = require("../server/shared/requestLimits"), res = Object.assign(new (require("events"))(), { json() {} });
  const seen = await new Promise(done => LIMITS.middleware(async () => {})({ path: "/x", method: "PATCH" }, res, async () =>
    done({ request: !!LIMITS.live(), check: await J.journeyTurn("j4_request", async () => { await nap(20); return !!LIMITS.live(); }), after: !!LIMITS.live() })));
  ok("§6 a check a request waits for isn't under that request's limits", seen.request && !seen.check && seen.after, seen);
  const threw = [];
  for (let i = 0; i < J.PLACES + 2; i++) await Promise.race([J.journeyTurn("same", async () => { throw new Error("x"); }).catch(e => threw.push(e.message)), nap(2000)]);
  const after = await Promise.race([J.journeyTurn("same", async () => "ran"), nap(2000)]);
  ok("§6 a check that throws gives its place back", threw.length === J.PLACES + 2 && after === "ran", { threw: threw.length, after });
}

const joining = () => require("./lib/fix265Checks").fix265Checks({ ok, q, api, login, civilPlusDays, drainQueue, waitFor, bcrypt });   // §7
(async () => {
  if (process.env.FIX265) { await joining(); await closeDb(); return summary("journeys4-triggers (§7 only)"); }
  const orgTables = (await q(`SELECT table_name FROM information_schema.columns
                                WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.table_name);
  for (let pass = 0; pass < 6; pass++) {
    for (const t of orgTables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {});
    const gone = await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).then(() => true).catch(() => false);
    if (gone) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,'Journeys Four Fixture','journeys-four-t',1,'active','team','America/New_York')`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_j4trig',$1,$2,$3,'Journeys Admin','admin')`, [ORG, ADMIN, bcrypt.hashSync("loadtest1234", 10)]);
  const people = ["pledger", "late", "paid", "pagegiver", "p2p", "winner", "loser", "donated", "reg", "came", "noshow",
                  "unchecked", "caller", "opener", "dns", "dead", "dnc", "bystander"];
  for (const id of people) {
    await q(`INSERT INTO donors (id,org_id,name,email,created_by,created_by_name) VALUES ($1,$2,$3,$4,'system:test','test')`,
      [P(id), ORG, `J4 ${id[0].toUpperCase() + id.slice(1)}`, `${id}@j4trig.local`]);
  }
  await q(`UPDATE donors SET do_not_solicit=true WHERE id=$1`, [P("dns")]);
  await q(`UPDATE donors SET deceased=true WHERE id=$1`, [P("dead")]);
  await q(`UPDATE donors SET do_not_contact=true WHERE id=$1`, [P("dnc")]);
  const tok = await login(ADMIN);

  // ── the records that make each trigger true ──────────────────────────────
  await q(`INSERT INTO pledges (id,org_id,donor_id,amount,due_date,status,created_by,created_by_name) VALUES
             ('pl_j4_made',$1,$2,500,$5,'open','system:test','test'),
             ('pl_j4_late',$1,$3,1200,$6,'open','system:test','test'),
             ('pl_j4_paid',$1,$4,300,$7,'fulfilled','system:test','test')`,
    [ORG, P("pledger"), P("late"), P("paid"), civilPlusDays(90), civilPlusDays(200), civilPlusDays(-3)]);
  await q(`UPDATE pledges SET created_at=NOW() - interval '400 days' WHERE id IN ('pl_j4_late','pl_j4_paid')`);
  await q(`UPDATE pledges SET fulfilled_at=NOW() WHERE id='pl_j4_paid'`);
  await q(`INSERT INTO pledge_installments (id,org_id,pledge_id,seq,due_date,amount) VALUES
             ('pi_j4_1',$1,'pl_j4_late',1,$2,100), ('pi_j4_2',$1,'pl_j4_late',2,$3,100)`,
    [ORG, civilPlusDays(-15), civilPlusDays(15)]);
  await q(`INSERT INTO giving_pages (id,org_id,slug,title) VALUES ('gp_j4',$1,'j4-page','J4 Page')`, [ORG]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,giving_page_id,created_by,created_by_name) VALUES ('g_j4_page',$1,$2,40,$3,'gp_j4','system:test','test')`,
    [ORG, P("pagegiver"), civilPlusDays(-2)]);
  await q(`INSERT INTO peer_fundraisers (id,org_id,giving_page_id,name,email,slug,personal_goal_amount,status,person_id,edit_token)
             VALUES ('pf_j4',$1,'gp_j4','J4 P2p','p2p@j4trig.local','j4-p2p',500,'active',$2,'tok_j4_p2p')`, [ORG, P("p2p")]);
  // An auction still open, with an item the loser bid on online. It closes
  // after the winner is recorded at the desk.
  await q(`INSERT INTO auctions (id,org_id,title,public_slug,opens_at,closes_at,created_by,created_by_name)
             VALUES ('au_j4',$1,'J4 Spring Auction','j4-spring-auction',NOW() - interval '3 days',NOW() + interval '1 day','system:test','test')`, [ORG]);
  await q(`INSERT INTO auction_items (id,org_id,auction_id,title,donor_id,starting_bid,bid_increment,created_by,created_by_name)
             VALUES ('aui_j4_a',$1,'au_j4','Weekend at the lake',$2,100,10,'system:test','test')`, [ORG, P("donated")]);
  await q(`INSERT INTO auction_bidders (id,org_id,auction_id,donor_id,name,email,bidder_number,token_hash,created_by,created_by_name)
             VALUES ('aub_j4_l',$1,'au_j4',$2,'J4 Loser','loser@j4trig.local',101,'h_j4_l','system:test','test')`, [ORG, P("loser")]);
  await q(`INSERT INTO auction_bids (id,org_id,auction_id,item_id,bidder_id,amount,created_by,created_by_name)
             VALUES ('abid_j4_l',$1,'au_j4','aui_j4_a','aub_j4_l',120,'system:test','test')`, [ORG]);
  // Two events: one that has passed with a list kept at the door, one to come.
  await q(`INSERT INTO events (id,org_id,name,event_type,date) VALUES ('ev_j4_past',$1,'J4 Gala','gala',$2), ('ev_j4_next',$1,'J4 Spring Lunch','lunch',$3)`,
    [ORG, civilPlusDays(-3), civilPlusDays(20)]);
  await q(`INSERT INTO event_attendees (id,org_id,event_id,donor_id,name,status,checked_in_at) VALUES
             ('ea_j4_came',$1,'ev_j4_past',$2,'J4 Came','attended',NOW() - interval '3 days'),
             ('ea_j4_noshow',$1,'ev_j4_past',$3,'J4 Noshow','no_show',NULL),
             ('ea_j4_unchk',$1,'ev_j4_past',$4,'J4 Unchecked','registered',NULL)`,
    [ORG, P("came"), P("noshow"), P("unchecked")]);
  await q(`UPDATE event_attendees SET created_at=NOW() - interval '120 days' WHERE event_id='ev_j4_past'`);
  await q(`INSERT INTO event_attendees (id,org_id,event_id,donor_id,name,status) VALUES
             ('ea_j4_reg',$1,'ev_j4_next',$2,'J4 Reg','registered'),
             ('ea_j4_dns',$1,'ev_j4_next',$3,'J4 Dns','registered'),
             ('ea_j4_dead',$1,'ev_j4_next',$4,'J4 Dead','registered'),
             ('ea_j4_dnc',$1,'ev_j4_next',$5,'J4 Dnc','registered')`,
    [ORG, P("reg"), P("dns"), P("dead"), P("dnc")]);

  // ── §4 first: the email trigger, before this org has any opens ────────────
  const cat0 = await api("GET", "/journeys", tok);
  const avail0 = (cat0.body.triggerAvailability || {}).email_engaged_no_gift || {};
  ok("§4 with no opens on file the email trigger says so", avail0.ok === false && /no email opens or clicks/i.test(avail0.sentence || ""), JSON.stringify(avail0));
  const em = await api("POST", "/journeys", tok, { name: "J4 Opened, no gift", trigger: "email_engaged_no_gift", enabled: true,
    steps: [{ type: "follow_up", label: "Call to ask what they thought", offsetDays: 2 }] });
  ok("§4 and it cannot be switched on", em.status === 409 && em.body.error === "no_open_data", JSON.stringify(em.body).slice(0, 200));
  await q(`INSERT INTO campaigns (id,org_id,name,type,status,sent_at) VALUES ('cmp_j4',$1,'J4 Spring Appeal','appeal','sent',NOW() - interval '20 days')`, [ORG]);
  await q(`INSERT INTO campaign_recipients (id,org_id,campaign_id,donor_id,email,sent_at,opened_at) VALUES
             ('cr_j4_o',$1,'cmp_j4',$2,'opener@j4trig.local',NOW() - interval '20 days',NOW() - interval '19 days'),
             ('cr_j4_b',$1,'cmp_j4',$3,'bystander@j4trig.local',NOW() - interval '20 days',NOW() - interval '19 days')`,
    [ORG, P("opener"), P("bystander")]);
  // The bystander opened it too, and then gave: not a candidate.
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,created_by,created_by_name) VALUES ('g_j4_by',$1,$2,25,$3,'system:test','test')`,
    [ORG, P("bystander"), civilPlusDays(-10)]);
  const avail1 = ((await api("GET", "/journeys", tok)).body.triggerAvailability || {}).email_engaged_no_gift || {};
  ok("§4 with an open on file it can be used", avail1.ok === true, JSON.stringify(avail1));

  // ── §1 one journey per trigger, switched on ───────────────────────────────
  const WANT = {
    pledge_made: ["pledger"], pledge_late: ["late"], pledge_paid: ["paid"], page_first_gift: ["pagegiver"],
    p2p_created: ["p2p"], auction_won: ["winner"], auction_lost: ["loser"], auction_donated: ["donated"],
    attended_event: ["came"], event_no_show: ["noshow", "unchecked"], task_outcome: ["caller"],
    email_engaged_no_gift: ["opener"],
  };
  const jid = {};
  for (const key of Object.keys(WANT)) {
    const made = await api("POST", "/journeys", tok, { name: `J4 ${key}`, trigger: key, enabled: true,
      triggerFilters: key === "task_outcome" ? { outcome: "bigger_gift" } : undefined,
      steps: [{ type: "thank", label: `Thank for ${key}`, offsetDays: 1 }, { type: "follow_up", label: `Follow up ${key}`, offsetDays: 30 }] });
    ok(`§1 "${key}" is a trigger a journey can start from, switched on`, made.status === 201 && made.body.enabled === true, JSON.stringify(made.body).slice(0, 200));
    jid[key] = made.body.id;
  }
  const cat = await api("GET", "/journeys", tok);
  ok("§1 every new trigger is offered in plain words, with its sentence",
     Object.keys(WANT).concat(["event_registered"]).every(k => (cat.body.triggers || []).some(t => t.key === k && t.label && t.sentence && !/—/.test(t.sentence))));
  ok("§1 the outcomes a call can end with are offered, with the bigger gift one",
     (cat.body.taskOutcomes || []).some(o => o.key === "bigger_gift" && o.label === "Interested in a bigger gift"));
  // §2's two journeys on one trigger: a thank-you and an ask.
  const TY = await api("POST", "/journeys", tok, { name: "J4 Registered thank-you", trigger: "event_registered", enabled: true, priority: 60,
    steps: [{ type: "thank", label: "Thank them for registering", offsetDays: 1 }, { type: "send", label: "Send the details", offsetDays: 10 }] });
  const ASK = await api("POST", "/journeys", tok, { name: "J4 Registered ask", trigger: "event_registered", enabled: true, priority: 40,
    steps: [{ type: "follow_up", label: "Call before the lunch", offsetDays: 2 }, { type: "check_in_ask", label: "Make the ask", offsetDays: 40 }] });
  ok("§2 the thank-you and the asking journey are made on one trigger", TY.status === 201 && ASK.status === 201, [TY.status, ASK.status]);

  // The 90-day preview, before anything has fired: who would have entered.
  const prevWin = await api("GET", `/journeys/${jid.auction_won}/qualifying?days=90`, tok);
  ok("§1 the 90-day preview for 'won an auction item' is empty before the win is recorded", prevWin.status === 200 && prevWin.body.count === 0, JSON.stringify(prevWin.body).slice(0, 200));
  const prevAsk = await api("GET", `/journeys/${ASK.body.id}/qualifying?days=90`, tok);
  ok("§2 the asking journey's preview leaves out the do-not-solicit and the deceased or do-not-contact",
     prevAsk.body.count === 2 && prevAsk.body.willJoin === 1 && (prevAsk.body.donorIds || []).join() === P("reg") && /1 person is marked do not solicit/.test(prevAsk.body.sentence),
     JSON.stringify(prevAsk.body).slice(0, 400));

  // The win, recorded at the desk (the walk's path). The loser's online bid was lower.
  const win = await api("POST", "/auction-items/aui_j4_a/winner", tok, { donorId: P("winner"), amount: "450" });
  ok("§1 recording the winner at the desk works and says so", win.status === 200 && /J4 Winner won Weekend at the lake at \$450/.test(win.body.sentence || ""), JSON.stringify(win.body));
  const lowWin = await api("POST", "/auction-items/aui_j4_a/winner", tok, { donorId: P("loser"), amount: "200" });
  // EVENTS-4 item 6: once a winner is recorded the item is locked, so a second (lower) winner is refused as already won.
  ok("§1 a second, lower 'winning' bid is refused", lowWin.status === 409 && /already won/.test(lowWin.body.message || ""), JSON.stringify(lowWin.body));
  await q(`UPDATE auctions SET closes_at=NOW() - interval '1 minute' WHERE id='au_j4'`);   // the night ends
  // The call, finished with "Interested in a bigger gift".
  await q(`INSERT INTO tasks (id,org_id,title,due,kind,donor_id,created_by,created_by_name) VALUES ('t_j4_call',$1,'Call J4 Caller',$2,'call',$3,'system:test','test')`,
    [ORG, T, P("caller")]);
  const conv = await api("POST", `/donors/${P("caller")}/conversations`, tok, { touch: "call_reached", line: "Talked about the new building.",
    outcome: "bigger_gift", nextStep: { skipped: true } });
  ok("§1 the call is logged with the outcome she picked", conv.status === 200 || conv.status === 201, JSON.stringify(conv.body).slice(0, 200));
  const done = await api("POST", "/tasks/t_j4_call/complete", tok, { interactionId: conv.body.interactionId || (conv.body.interaction || {}).id });
  ok("§1 the call task is finished, carrying the outcome", done.status === 200 && (await q(`SELECT outcome FROM tasks WHERE id='t_j4_call'`))[0].outcome === "bigger_gift",
     JSON.stringify(done.body).slice(0, 200));

  // The sweep, three times. Each run after the first enrols nobody.
  await api("POST", "/journeys/run-sweep", tok, {});
  const countPlans = async () => Number((await q(`SELECT COUNT(*)::int n FROM cultivation_plans WHERE org_id=$1`, [ORG]))[0].n);
  const n1 = await countPlans();
  await api("POST", "/journeys/run-sweep", tok, {});
  await api("POST", "/journeys/run-sweep", tok, {});
  ok("§1 a trigger that fires again for the same thing enters nobody twice", (await countPlans()) === n1, `${n1} then ${await countPlans()}`);

  const plansIn = async tplId => (await q(`SELECT donor_id FROM cultivation_plans WHERE org_id=$1 AND template_id=$2 ORDER BY donor_id`, [ORG, tplId])).map(r => r.donor_id);
  for (const [key, who] of Object.entries(WANT)) {
    const got = await plansIn(jid[key]);
    const want = who.map(P).sort();
    ok(`§1 ${key}: exactly ${who.join(" and ")}, once`, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
  }
  const prevWin2 = await api("GET", `/journeys/${jid.auction_won}/qualifying?days=90`, tok);
  ok("§1 the 90-day preview names the winner, already in it", prevWin2.body.count === 1 && (prevWin2.body.alreadyIn || []).map(r => r.id).join() === P("winner"), JSON.stringify(prevWin2.body).slice(0, 300));

  // ── §2 THE RULES THAT HOLD ────────────────────────────────────────────────
  const tyIn = await plansIn(TY.body.id), askIn = await plansIn(ASK.body.id);
  ok("§2 the thank-you journey includes the do-not-solicit donor", tyIn.includes(P("dns")) && tyIn.includes(P("reg")), JSON.stringify(tyIn));
  ok("§2 the asking journey skips them", !askIn.includes(P("dns")) && askIn.includes(P("reg")), JSON.stringify(askIn));
  ok("§2 deceased and do-not-contact are in neither", ![...tyIn, ...askIn].some(id => id === P("dead") || id === P("dnc")), JSON.stringify([tyIn, askIn]));
  const byHand = await api("POST", `/journeys/${TY.body.id}/apply`, tok, { donorIds: [P("dead"), P("dnc")] });
  ok("§2 nor by hand, and the reason is named", byHand.body.started === 0
     && (byHand.body.detail.skipped || []).map(s => s.reason).sort().join() === "deceased,do_not_contact", JSON.stringify(byHand.body).slice(0, 300));
  const regSteps = await q(
    `SELECT st.id, st.plan_id, st.label, st.due_date, st.status FROM cultivation_plan_steps st
       JOIN cultivation_plans p ON p.id=st.plan_id WHERE p.org_id=$1 AND p.donor_id=$2 AND p.status='active'
        AND st.status IN ('pending','open') ORDER BY st.due_date`, [ORG, P("reg")]);
  ok("§2 the person in both has steps from both", new Set(regSteps.map(s => s.plan_id)).size === 2, JSON.stringify(regSteps));
  const clash = [];
  for (const a of regSteps) for (const b of regSteps) {
    if (a.id < b.id && a.plan_id !== b.plan_id && Math.abs(day(a.due_date) - day(b.due_date)) < 7) clash.push([a.label, a.due_date, b.label, b.due_date]);
  }
  ok("§2 the 7-day gap holds across the two journeys", clash.length === 0, JSON.stringify(clash));
  // FIX-31: every journey step lands on the Thread and the Calendar as ONE task.
  const [wPlan] = await q(`SELECT id FROM cultivation_plans WHERE org_id=$1 AND template_id=$2 AND donor_id=$3`, [ORG, jid.auction_won, P("winner")]);
  const [wStep] = wPlan ? await q(`SELECT id, status, thread_id, label FROM cultivation_plan_steps WHERE plan_id=$1 AND seq=1`, [wPlan.id]) : [];
  const wThread = wStep && wStep.thread_id ? (await q(`SELECT id, closed_at FROM threads WHERE id=$1`, [wStep.thread_id]))[0] : null;
  const wTasks = wStep && wStep.thread_id ? await q(`SELECT id FROM tasks WHERE org_id=$1 AND thread_id=$2`, [ORG, wStep.thread_id]) : [];
  ok("§2 the winner's first step is open on their Thread", wStep && wStep.status === "open" && wThread && !wThread.closed_at, JSON.stringify(wStep));
  ok("§2 and is one task (Thread and Calendar read the same row)", wTasks.length === 1, JSON.stringify(wTasks));

  // ── §3 EVENT NO-SHOWS AS AN AUDIENCE ──────────────────────────────────────
  const grp = await api("POST", "/groups", tok, { name: "J4 Gala no-shows", kind: "dynamic", rules: { eventGuest: "no_show" } });
  ok("§3 a group by rule from event no-shows is made", grp.status === 201, JSON.stringify(grp.body).slice(0, 200));
  const GR = require("../server/groups/groups");
  const members = grp.body && grp.body.id ? (await GR.memberIds(ORG, await GR.groupById(ORG, grp.body.id))).sort() : [];
  ok("§3 it holds the marked no-show and the registrant never checked in, not the person who came",
     JSON.stringify(members) === JSON.stringify([P("noshow"), P("unchecked")].sort()), JSON.stringify(members));
  const bad = await api("POST", "/groups", tok, { name: "J4 bad", kind: "dynamic", rules: { eventGuest: "everyone" } });
  ok("§3 an event-guest rule nobody understands is refused, never widened", bad.status === 400, bad.status);
  const narrowed = await api("POST", "/journeys", tok, { name: "J4 No-show audience", trigger: "by_hand", audience: { eventGuests: "no_show" },
    steps: [{ type: "follow_up", label: "Say we missed them", offsetDays: 1 }] });
  ok("§3 a journey's audience can be event no-shows", narrowed.status === 201 && (narrowed.body.audience || {}).eventGuests === "no_show", JSON.stringify(narrowed.body.audience));
  // A guest named on a registration is a person record of their own.
  await q(`INSERT INTO event_levels (id,org_id,event_id,kind,name,price) VALUES ('evl_j4',$1,'ev_j4_next','ticket','Lunch',40)`, [ORG]);
  await q(`UPDATE events SET public_slug='j4-spring-lunch' WHERE id='ev_j4_next'`);
  // SWEEP-4: an event page takes registrations only once payments are connected
  await q(`UPDATE orgs SET stripe_connected=true, stripe_account_id='acct_j4_fixture' WHERE id=$1`, [ORG]);
  const BASE = process.env.BASE || "http://localhost:5601";
  const reg = await fetch(`${BASE}/e/j4-spring-lunch/register`, { method: "POST", redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ name: "J4 Host", email: "host@j4trig.local", levelId: "evl_j4", quantity: "2", guests: "Wren Guestname" }).toString() });
  const [guestRow] = await q(`SELECT ea.donor_id, d.person_types FROM event_attendees ea LEFT JOIN donors d ON d.id=ea.donor_id
                               WHERE ea.org_id=$1 AND ea.name='Wren Guestname'`, [ORG]);
  ok("§3 a guest on a registration is a person record, not a donor yet", reg.status === 200 && guestRow && guestRow.donor_id
     && JSON.stringify(guestRow.person_types) === '["other"]', JSON.stringify({ status: reg.status, guestRow }));
  const guests = (await GR.memberIds(ORG, { kind: "dynamic", rules: { eventGuest: "brought_guest" }, org_id: ORG }).catch(() => null));
  ok("§3 'came as someone's guest, not a donor yet' finds them", Array.isArray(guests) && guestRow && guests.includes(guestRow.donor_id), JSON.stringify(guests));

  // ── §5 JOURNEYS-5 · READY-MADE JOURNEYS, AND A GIFT LEFT UNFINISHED ──────────
  // Three journeys arrive OFF, every step a draft or a task; turning one on says what
  // lands where first; the by-amount journey gives each first gift its one step; the
  // lapsed ask names the last gift; an unfinished gift becomes a Thread step once a day
  // has passed; and nothing reaches the send path without a click (no email_log row,
  // no journey_sends row, every draft waiting for review). How it goes red: drop the
  // band filter (a $300 giver gets all three thank-yous), give a step an automatic send,
  // or have the sweep send or mark the note sent.
  const mailBefore = Number((await q(`SELECT COUNT(*)::int n FROM email_log WHERE org_id=$1`, [ORG]))[0].n);
  const cat5 = await api("GET", "/journeys", tok);
  const READY = ["new_donor_welcome", "first_gift_by_amount", "lapsed_comeback"];
  const ready = READY.map(k => (cat5.body.presets || []).find(p => p.key === k));
  ok("§5 Journeys offers the three ready-made journeys", ready.every(p => p && p.lifecycle === true), ready.map(p => p && p.key));
  const J5 = await import("../shared/journeyShape.js");
  const PL5 = await import("../shared/planShape.js");
  ok("§5 every step of each is a draft (her own saved email) or a task, a step type the Thread knows, and none sends itself",
     ready.every(p => p.steps.every(st => PL5.PLAN_STEP_TYPES.some(t => t.type === st.type) && !st.auto && !st.autoSend
       && (st.starter ? !st.draft : (st.draft == null || J5.isKnownDraft(st.draft))))), JSON.stringify(ready.map(p => p.steps)));
  const made5 = {};
  for (const k of READY) {
    const m = await api("POST", "/journeys", tok, { presetKey: k });
    made5[k] = m.body;
    ok(`§5 "${k}" is made off, its emails drafting from her saved copies`, m.status === 201 && m.body.enabled === false
       && m.body.steps.every(st => st.draft == null || /^template:et_/.test(st.draft))
       && m.body.steps.filter(st => st.draft).length === J5.presetByKey(k).steps.filter(st => st.starter).length, JSON.stringify(m.body).slice(0, 300));
  }
  const plan5 = await api("GET", `/journeys/${made5.first_gift_by_amount.id}/turn-on`, tok);
  ok("§5 before turning it on: who is in it, what starts it, and each step's day, kind and queue",
     plan5.status === 200 && plan5.body.inIt.count === 0 && /Nobody is in it yet/.test(plan5.body.inIt.sentence) && /when this happens: they give for the first time\./.test(plan5.body.starts)
       && plan5.body.steps.length === 3 && plan5.body.steps.map(st => st.kind).join() === "task,task,draft"
       && /Drafts to review/.test(plan5.body.steps[2].sentence) && /for a gift of \$250 or more/.test(plan5.body.steps[0].sentence) && /for a gift of \$100 to \$249\)/.test(plan5.body.steps[1].sentence)
       && plan5.body.nothingSends === "Nothing in it is sent without a person pressing Send.", JSON.stringify(plan5.body).slice(0, 600));
  ok("§5 and reading it turned nothing on", (await q(`SELECT journey_enabled FROM cultivation_templates WHERE id=$1`, [made5.first_gift_by_amount.id]))[0].journey_enabled === false);
  for (const k of ["first_gift_by_amount", "lapsed_comeback"]) await api("PATCH", `/journeys/${made5[k].id}`, tok, { enabled: true });
  const firstGiver = [["big", 300], ["mid", 150], ["small", 40]];
  for (const [id, amt] of firstGiver) {
    await q(`INSERT INTO donors (id,org_id,name,email,phone,created_by,created_by_name) VALUES ($1,$2,$3,$4,'617-555-0147','system:test','test')`, [P("fg_" + id), ORG, `J5 First ${id}`, `fg_${id}@j4trig.local`]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'system:test','test')`, [`g_j5_${id}`, ORG, P("fg_" + id), amt, civilPlusDays(-1)]);
  }
  const ap5 = await api("POST", `/journeys/${made5.first_gift_by_amount.id}/apply`, tok, { donorIds: firstGiver.map(([id]) => P("fg_" + id)) });
  const stepsOf = async (tplId, donor) => (await q(`SELECT st.label, st.draft_kind, st.status FROM cultivation_plan_steps st JOIN cultivation_plans p ON p.id=st.plan_id
                                                     WHERE p.org_id=$1 AND p.template_id=$2 AND p.donor_id=$3 ORDER BY st.seq`, [ORG, tplId, donor]));
  const bands = {};
  for (const [id] of firstGiver) bands[id] = await stepsOf(made5.first_gift_by_amount.id, P("fg_" + id));
  ok("§5 by amount: $300 gets the call, $150 the handwritten note, $40 the email draft, one step each",
     ap5.body.started === 3 && bands.big.map(x => x.label).join() === "Call to say thank you" && bands.mid.map(x => x.label).join() === "Write a handwritten thank-you note"
       && bands.small.map(x => x.label).join() === "Send the thank-you email" && /^template:/.test(bands.small[0].draft_kind || ""), JSON.stringify({ r: ap5.body.started, bands }));
  const drafts5 = await q(`SELECT status, source FROM milestone_drafts WHERE org_id=$1 AND donor_id=$2`, [ORG, P("fg_small")]);
  ok("§5 the $40 thank-you is a draft waiting for review, not a send", drafts5.length === 1 && drafts5[0].status === "pending_review" && drafts5[0].source === "journey", JSON.stringify(drafts5));
  await q(`INSERT INTO donors (id,org_id,name,email,created_by,created_by_name) VALUES ($1,$2,'J5 Lapsed','lapsed@j4trig.local','system:test','test')`, [P("lapsed"), ORG]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,created_by,created_by_name) VALUES ('g_j5_lap1',$1,$2,100,$3,'system:test','test'),('g_j5_lap2',$1,$2,250,$4,'system:test','test')`,
    [ORG, P("lapsed"), civilPlusDays(-900), civilPlusDays(-700)]);
  await api("POST", `/journeys/${made5.lapsed_comeback.id}/apply`, tok, { donorIds: [P("lapsed")] });
  const lap = await stepsOf(made5.lapsed_comeback.id, P("lapsed"));
  ok("§5 the lapsed journey: a personal note, a story, then an ask for what they gave last ($250)",
     lap.map(x => x.label).join(" | ") === "Write them a personal note | Send a story of what giving did | Ask for $250, what they gave last time", JSON.stringify(lap));

  // A gift left unfinished. One started 25 hours ago on the Year-End page; one 2 hours ago (not yet).
  await q(`INSERT INTO gift_starts (id,org_id,form_name,form_path,amount,email,first_name,started_at,created_by,created_by_name) VALUES
             ('gs_j5_old',$1,'Year-End','/give/journeys-four-t/year-end',100,'opener@j4trig.local','J4',NOW() - interval '25 hours','system:give-form','Giving form'),
             ('gs_j5_new',$1,'Year-End','/give/journeys-four-t/year-end',60,'pledger@j4trig.local','J4',NOW() - interval '2 hours','system:give-form','Giving form')`, [ORG]);
  const sw1 = await api("POST", "/gift-starts/sweep", tok, {});
  const sw2 = await api("POST", "/gift-starts/sweep", tok, {});
  const gsTasks = await q(`SELECT id, title, donor_id, done, voided_at FROM tasks WHERE org_id=$1 AND gift_start_id IS NOT NULL`, [ORG]);
  ok("§5 a gift unfinished for a day is one step for the person, and only once",
     sw1.body.opened === 1 && sw2.body.opened === 0 && gsTasks.length === 1 && gsTasks[0].donor_id === P("opener")
       && gsTasks[0].title === "Started a $100 gift on the Year-End page and didn't finish", JSON.stringify({ sw1: sw1.body, sw2: sw2.body, gsTasks }));
  const th5 = await api("GET", "/threads?scope=all&cap=200", tok);
  const gsRow = (th5.body.list || []).find(r => r.giftStartId === "gs_j5_old");
  ok("§5 the Thread says what happened, with the note as the step", !!gsRow && gsRow.lastTouch.line === "Started a $100 gift on the Year-End page and didn't finish"
       && gsRow.nextStep.label === "Send the drafted note, or dismiss it", JSON.stringify(gsRow || th5.body.list.map(r => r.nextStep.label)).slice(0, 400));
  const [gs5] = await q(`SELECT note_sent_at FROM gift_starts WHERE id='gs_j5_old'`);
  const autoSends = Number((await q(`SELECT COUNT(*)::int n FROM journey_sends WHERE org_id=$1`, [ORG]))[0].n);
  const mailAfter = Number((await q(`SELECT COUNT(*)::int n FROM email_log WHERE org_id=$1`, [ORG]))[0].n);
  ok("§5 nothing reached the send path without a click: no note sent, no journey send, no email", !gs5.note_sent_at && autoSends === 0 && mailAfter === mailBefore,
     { note: gs5.note_sent_at, autoSends, mailBefore, mailAfter });
  const dis = await api("POST", "/gift-starts/gs_j5_old/dismiss", tok, {});
  const [gsT] = await q(`SELECT voided_at FROM tasks WHERE org_id=$1 AND gift_start_id='gs_j5_old'`, [ORG]);
  const th6 = await api("GET", "/threads?scope=all&cap=200", tok);
  ok("§5 dismissing it takes the step off the Thread", dis.status === 200 && !!gsT.voided_at && !(th6.body.list || []).some(r => r.giftStartId === "gs_j5_old"), JSON.stringify(gsT));

  await turns();
  await manyAtOnce(orgTables);
  await joining();

  await closeDb();
  summary("journeys4-triggers");
})().catch(async e => { console.error(e); await closeDb().catch(() => {}); process.exit(1); });
