// tests/scale2-same-numbers.test.js · SCALE-2. FASTER, AND NOT ONE NUMBER DIFFERENT.
//
//     HOME, DRIFT, THE DONORS LIST AND THE GIVING SUMMARY ANSWER FROM STORED
//     ROWS AND IN ONE OR TWO REQUESTS, AND EVERY ANSWER IS THE SAME, BYTE FOR
//     BYTE, AS A FRESH COMPUTATION FROM THE GIFTS. A GIFT THROUGH ANY DOOR
//     MOVES THE STORED ANSWERS AT ONCE.
//
// SCALE-2 stores Home's org-wide figures per org (orgSummary.js, kept honest
// by a statement trigger on every org table) and each person's Drift answer
// (donor_drift, forgotten by a trigger on gifts). A store is only worth having
// if it can never show a number the gifts don't support, so this guards donor
// data and money figures.
//
// WHAT IS ASSERTED, on a 40-person org with real rhythms (quarterly givers gone
// quiet, yearly givers on time, monthly givers, one-off gifts, a refused-row tag):
//   §1  every Home read, the full Drift list, the donors list and both giving
//       summaries: read once from the gifts, then again from the store; the
//       two are identical bytes and the org-wide ones say they were stored;
//       wiping the store and reading again gives the same bytes again; one
//       person's Drift answer is stored per donor
//   §2  Home's first reads come back from GET /home/bundle exactly as each
//       separate read does
//   §3  a gift through the gift form, a Stripe gift, and a gift written
//       straight into the table (a door that skips the after-change step):
//       after each, the giving summary has moved by exactly the gift, Drift
//       no longer lists the person, and both equal a fresh computation; the
//       two doors that run the step leave the person's Drift answer already
//       recomputed for today, and the queue re-stores the org's answers
//   §4  the nightly comparison finds no difference, and finds the one
//       planted in a stored answer (the check is proven able to fail)
//   §5  (NIGHTLY-OFF) Home's answer is stored before it is sent; an answer
//       stored late with a mark from before a write is not served once
//       housekeeping has deleted the change rows below the org's floor
//   §6  (FIX-140) a gift changed while Drift is being worked out: the late,
//       older answer is saved and never used. Seven changes, each stopped
//       between the gifts being read and the answer being saved, and each
//       ending with the answer a fresh computation gives; and the nightly
//       gift-summary check has the org's answers worked out again itself
//
// HOW IT WOULD GO RED: drop the gifts trigger and §3's direct write leaves
// Drift listing someone who just gave; drop a table from the change triggers
// and its writes leave a stale stored answer; any reshaping in the store
// (JSONB instead of TEXT reorders keys) breaks §1's byte equality. Against
// main: §1's "stored" headers, the donor_drift rows, §2's bundle, §3's
// recomputed rows and §4's check route are all absent, so all are red.
// §6: read a kept answer without asking whether it saw the person's last gift
// change and all seven go red; take pledge_id or notes out of DRIFT_ONLY
// (server/db/ddl/builds/2026-12-20-speed6.js) and the column list goes red.
// Let the refresh look only for another day's answers and the last two go red.
//
// Take the order off sinceYesterday (server/reports/fundraising.js inOrder) and §3's last check goes red.
//
// Standard scratch stack (tests/README.md), booted with TEST_MODE=1.

const stripe = require("stripe")("sk_test_dummy");
const bcrypt = require("bcryptjs");
const { BASE, ok, summary, login, q, closeDb, civilPlusDays, waitFor, drainQueue } = require("./helpers");
const { testNow } = require("./clock");
const { settled: settledAnswer } = require("./lib/settledAnswer");
const { keptDriftFollowsGifts } = require("./lib/fix140Checks");
const { listAsksForDrift } = require("./lib/fix96Drift");

const ORG = "org_s2same";
const ADMIN = "s2same-admin@example.org";
const FIRST = "org_s2first", FIRST_EMAIL = "s2same-first@example.org";   // FIX-99: who works in ORG and whose login FIRST made
const ACCT = "acct_s2same";
const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
const day = n => civilPlusDays(n);
const TODAY = day(0);

const HOME_FIRST = ["/data-health/notice", "/journey-sends/notice", "/recurring/exceptions", "/readouts/latest", "/move",
  "/sequences/home", "/agent/daily-line", "/threads/health", "/org/setup-status", "/me/home-layout", "/tasks/counts?scope=mine",
  "/dashboard/my-stats", "/donors/stage-counts", "/recurring/health", "/impact", "/fundraising/overview", "/goals/active", "/drift",
  "/threads?scope=mine", "/calendar/today", "/calendar/to-log", "/mailbox", "/home/calls", "/home/annual-goal", "/ask/pins",
  "/donors/birthdays-near"];
const HOME_SCOPE = ["/dashboard/today?scope=all", "/metrics/stewardship-summary?scope=all", "/dashboard/home?scope=all", "/thank-yous",
  "/dashboard/stewardship-debt/breakdown?scope=all", "/dashboard/retention/breakdown?scope=all"];
const OTHERS = ["/drift?all=1&includeMedium=1", "/donors?limit=50&offset=0&role=donor", "/reports/giving-summary?yearMode=fiscal",
  `/reports/giving-summary?year=${TODAY.slice(0, 4)}&yearMode=fiscal`];
// The org-wide figures the store answers.
const STORED = ["/impact", "/fundraising/overview", "/drift", "/home/calls", "/metrics/stewardship-summary?scope=all",
  "/dashboard/home?scope=all", "/dashboard/stewardship-debt/breakdown?scope=all", "/dashboard/retention/breakdown?scope=all",
  "/drift?all=1&includeMedium=1", "/reports/giving-summary?yearMode=fiscal"];
const ALL = [...HOME_FIRST, ...HOME_SCOPE, ...OTHERS];

async function wipe() {
  await q(`DELETE FROM org_memberships WHERE id='m_s2same'`).catch(() => {});
  await q(`DELETE FROM org_summary WHERE org_key=$1`, [FIRST]).catch(() => {});
  const tables = (await q(`SELECT table_name FROM information_schema.columns
                            WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.table_name);
  for (let pass = 0; pass < 4; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id = ANY($1)`, [[ORG, FIRST]]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id = ANY($1)`, [[ORG, FIRST]]).then(() => true).catch(() => false)) return;
  }
}
const forgetStore = async () => {
  await q(`DELETE FROM org_summary WHERE org_key=$1`, [ORG]).catch(() => {});
  await q(`DELETE FROM donor_drift WHERE org_id=$1`, [ORG]).catch(() => {});
};

async function seed() {
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,stripe_account_id)
           VALUES ($1,'Lantern Hill Food Pantry','lantern-hill-pantry',1,'active','team',$2)`, [ORG, ACCT]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_s2same',$1,$2,$3,'Lantern Admin','admin')`,
    [ORG, ADMIN, bcrypt.hashSync("loadtest1234", 10)]);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,'Lantern Hill Annex','lantern-hill-annex',1,'active','team')`, [FIRST]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_s2first',$1,$2,$3,'Annex Admin','admin')`, [FIRST, FIRST_EMAIL, bcrypt.hashSync("loadtest1234", 10)]);
  const donors = [], gifts = [];
  const add = (id, name, email, dates, amount, tags = []) => {
    donors.push([id, name, email, JSON.stringify(tags)]);
    dates.forEach((d, i) => gifts.push([`g_s2_${id}_${i}`, id, amount + (i % 3), d]));
  };
  // Quarterly givers who went quiet 200 days ago: Drift lists them.
  for (let i = 0; i < 10; i++) add(`q${i}`, `Quarterly Giver ${i}`, `q${i}@example.org`,
    [-200, -290, -380, -470, -560, -650].map(n => day(n - i)), 100 + i * 10, i === 3 ? ["has-refused-rows:2"] : []);
  // Yearly givers, on time.
  for (let i = 0; i < 10; i++) add(`y${i}`, `Yearly Giver ${i}`, `y${i}@example.org`, [-20, -385, -750, -1115].map(n => day(n - i)), 500);
  // Monthly givers, on time.
  for (let i = 0; i < 10; i++) add(`m${i}`, `Monthly Giver ${i}`, `m${i}@example.org`, [-5, -35, -65, -95, -125, -155].map(n => day(n - i)), 25);
  // One gift each, some recent, some long ago.
  for (let i = 0; i < 10; i++) add(`o${i}`, `Once Giver ${i}`, `o${i}@example.org`, [day(i < 5 ? -3 - i : -900 - i)], 60 + i);
  for (const [id, name, email, tags] of donors)
    await q(`INSERT INTO donors (id,org_id,name,email,tags,person_types) VALUES ($1,$2,$3,$4,$5::jsonb,'["donor"]'::jsonb)`,
      [`d_s2_${id}`, ORG, name, email, tags]);
  for (const [id, donor, amount, date] of gifts)
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method) VALUES ($1,$2,$3,$4,$5,'cash','Check')`,
      [id, ORG, `d_s2_${donor}`, amount, date]);
  await q(`UPDATE donors d SET total_giving = x.t, gift_count = x.n, last_gift_date = x.l
             FROM (SELECT donor_id, SUM(amount) t, COUNT(*) n, MAX(date) l FROM gifts WHERE org_id=$1 GROUP BY donor_id) x
            WHERE d.id = x.donor_id`, [ORG]);
}

async function raw(path, tok) {
  const r = await fetch(BASE + path, { headers: { authorization: `Bearer ${tok}` } });
  return { status: r.status, body: await r.text(), stored: r.headers.get("x-org-summary") === "stored" };
}
async function readAll(tok, paths = ALL) {
  const out = {};
  for (const p of paths) out[p] = await raw(p, tok);
  return out;
}
// The same reads, each again while the answer itself says it is being brought up to date (tests/lib/settledAnswer.js). An old
// number that doesn't say so comes straight back, and fails.
const json = b => { try { return JSON.parse(b); } catch { return null; } };
const nowSettled = async (path, tok) => { let got; await settledAnswer(async () => { got = await raw(path, tok); return { body: json(got.body) }; }); return got; };
async function readAllSettled(tok, paths) { const out = {}; for (const p of paths) out[p] = await nowSettled(p, tok); return out; }
const fySummaryTotal = b => { try { return JSON.parse(b).figures.total.value; } catch { return null; } };
const withoutNote = b => b.replace(/^\{"storedAnswer":\{[^{}]*\},?/, "{");
const driftIds = b => { try { const j = JSON.parse(b); return (j.donors || j.list || j.rows || []).map(r => r.donorId || r.id); } catch { return []; } };

async function fireStripe(evtId, piId, cents, email, name) {
  const payload = JSON.stringify({ id: evtId, type: "payment_intent.succeeded", account: ACCT,
    data: { object: { id: piId, amount_received: cents, receipt_email: email, metadata: { donor_name: name } } } });
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
  const r = await fetch(BASE + "/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": header }, body: payload });
  return r.status;
}

(async () => {
  console.log("SCALE-2: faster, and not one number different\n");
  await wipe();
  await seed();
  const tok = await login(ADMIN);

  // ── §1 · fresh, stored, fresh again ─────────────────────────────────────
  console.log("§1 · the store answers exactly what the gifts say");
  // The org-wide stewardship read writes the day's metric snapshot the first
  // time it runs, and a moved snapshot is a change. One read settles the day,
  // as Home's first visit does.
  await readAll(tok, ["/metrics/stewardship-summary?scope=all"]);
  // The claim is about what the store answers: every stored answer, and the
  // donors list (it reads the stored Drift answers). The other Home reads are
  // computed on every visit, as before, and some move with the clock inside a
  // day (Today's "days since"), so two reads of them need not be equal bytes.
  const CLAIMED = [...STORED, "/donors?limit=50&offset=0&role=donor",
    `/reports/giving-summary?year=${TODAY.slice(0, 4)}&yearMode=fiscal`];
  const changeMark = async () => (await q(`SELECT COALESCE(MAX(id),0)::bigint AS m FROM org_changes WHERE org_key=$1`, [ORG])
    .catch(() => [{ m: -1 }]))[0].m;
  // A background write for this org (a score recompute, a queued job) is a
  // real change, and the store is right to refuse its answers then; the pass
  // is repeated, up to three times, and only a refusal with NO change behind
  // it counts against the store.
  // HARDEN-1 · THE FLAKE WAS ANOTHER DATABASE'S TRANSACTION. A stored answer
  // remembers pg_snapshot_xmin, the oldest transaction open ANYWHERE on the
  // Postgres cluster, and is served only while no change for the org is at or
  // above it. Another worktree's battery (or this run's other shards) on the
  // same :5544 holding one transaction open across the seed meant the seed's
  // own writes stayed "newer than the mark", so nothing was ever served from
  // the store and the org-wide check went red with no change behind it.
  // Reproduced by holding `BEGIN; SELECT pg_current_xact_id(); pg_sleep(40)`
  // in a different database: red every time. So each attempt first waits
  // (bounded) until every transaction older than the org's last change has
  // ended, and then waits for the store's own rows, which are written just
  // after the response (orgSummary.cached does not await its insert).
  const settled = () => waitFor(async () => (await q(
    `SELECT NOT EXISTS (SELECT 1 FROM org_changes WHERE org_key=$1 AND xid >= pg_snapshot_xmin(pg_current_snapshot())) AS ok`,
    [ORG]))[0].ok, { timeout: 60000, interval: 100 });
  const storedRows = () => waitFor(async () => {
    const have = new Set((await q(`SELECT path FROM org_summary WHERE org_key=$1`, [ORG])).map(r => r.path));
    return STORED.every(p => have.has(p));
  }, { timeout: 10000, interval: 50 });
  let fresh, stored, notStored = CLAIMED, sameBytes = CLAIMED, unexplained = true;
  for (let attempt = 0; attempt < 3 && (notStored.length || sameBytes.length); attempt++) {
    await settled();
    await forgetStore();
    const mark = await changeMark();
    fresh = await readAll(tok);
    await storedRows();
    stored = await readAll(tok, CLAIMED);
    sameBytes = CLAIMED.filter(p => stored[p].body !== fresh[p].body);
    notStored = STORED.filter(p => !stored[p].stored);
    unexplained = String(await changeMark()) === String(mark);
    if (unexplained) break;
  }
  ok("§1 every read answers 200", ALL.every(p => fresh[p].status === 200),
    ALL.filter(p => fresh[p].status !== 200).map(p => `${p}:${fresh[p].status}`).join(" "));
  const drifting = driftIds(fresh["/drift?all=1&includeMedium=1"].body);
  ok("§1 the fixture has people Drift lists (else the Drift checks prove nothing)", drifting.length >= 5, drifting.length);
  ok("§1 read again, every stored answer and the donors list are the same bytes", sameBytes.length === 0, sameBytes.join(" "));
  ok("§1 the org-wide figures were answered from the store the second time", notStored.length === 0, notStored.join(" "));
  const [dd] = await q(`SELECT COUNT(*)::int n FROM donor_drift WHERE org_id=$1 AND computed_for=$2`, [ORG, TODAY]).catch(() => [{ n: -1 }]);
  ok("§1 each person's Drift answer is stored for today (40 people)", dd.n === 40, dd.n);
  await forgetStore();
  const again = await readAll(tok, CLAIMED);
  const drift2 = CLAIMED.filter(p => again[p].body !== fresh[p].body);
  ok("§1 with the store wiped, a fresh computation gives the same bytes again", drift2.length === 0, drift2.join(" "));

  // ── §2 · Home in one request ────────────────────────────────────────────
  console.log("\n§2 · Home's first reads in one request");
  const b = await fetch(BASE + "/home/bundle?" + HOME_FIRST.map(p => "p=" + encodeURIComponent(p)).join("&"),
    { headers: { authorization: `Bearer ${tok}` } });
  const bundle = b.status === 200 ? await b.json() : {};
  ok("§2 GET /home/bundle answers", b.status === 200, b.status);
  const single = await readAll(tok, HOME_FIRST);   // the separate reads, straight after
  const bundleOff = HOME_FIRST.filter(p => !bundle[p] || bundle[p].status !== 200 ||
    JSON.stringify(bundle[p].body) !== JSON.stringify(JSON.parse(single[p].body)));
  ok("§2 each of Home's first reads in the bundle equals the separate read", bundleOff.length === 0, bundleOff.join(" "));
  const refused = await fetch(BASE + "/home/bundle?p=" + encodeURIComponent("/donors/summaries"), { headers: { authorization: `Bearer ${tok}` } });
  ok("§2 a read that is not part of Home is refused, so the bundle is not a general proxy", refused.status === 400, refused.status);

  // ── §3 · a gift through any door ────────────────────────────────────────
  console.log("\n§3 · a gift through any door moves the stored answers at once");
  const doors = [
    ["the gift form", "q0", 140, async () => (await fetch(BASE + "/donors/d_s2_q0/gifts", { method: "POST",
      headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
      body: JSON.stringify({ amount: 140, date: TODAY, type: "cash", paymentMethod: "Check" }) })).status, true],
    ["a Stripe gift", "q1", 75.5, async () => fireStripe("evt_s2same_1", "pi_s2same_1", 7550, "q1@example.org", "Quarterly Giver 1"), true],
    ["a gift written straight into the table", "q2", 33.25, async () => {
      await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method) VALUES ('g_s2_direct',$1,'d_s2_q2',33.25,$2,'cash','Check')`, [ORG, TODAY]);
      return 201; }, false],
  ];
  // A gift's scores are recomputed 3 s after it, and the donors list shows them. On a slow runner the score of the gift BEFORE
  // landed between a door's read and its fresh computation: both right, not the same bytes (PR 949's CI). So the score job is
  // held while a door is compared, and let go after the last one. The first read stays as early as it was: no wait is added to it.
  const scoresDue = when => q(`UPDATE job_queue SET run_after = ${when} WHERE org_id=$1 AND name='handler:scores' AND status='waiting'`, [ORG]);
  const holdScores = async () => {
    await scoresDue("NOW() + INTERVAL '10 minutes'");
    await waitFor(async () => (await q(`SELECT COUNT(*)::int n FROM job_queue WHERE org_id=$1 AND name='handler:scores' AND status='running'`, [ORG]))[0].n === 0, { timeout: 15000, interval: 25 });
  };
  for (const [door, who, amount, act, runsStep] of doors) {
    await drainQueue();
    await holdScores();   // what the door before left
    await readAll(tok, OTHERS);   // make sure the answers are stored before the gift
    const before = await nowSettled("/reports/giving-summary?yearMode=fiscal", tok);
    const st = await act();
    ok(`§3 ${door}: the gift is recorded`, st === 200 || st === 201, st);
    if (runsStep) {
      await drainQueue();   // JOBS-1: the after-change step is the gift's handler now
      await holdScores();   // and its own
      const [row] = await q(`SELECT computed_for, assessment FROM donor_drift WHERE org_id=$1 AND donor_id=$2`, [ORG, `d_s2_${who}`]).catch(() => []);
      const a = row ? JSON.parse(row.assessment) : null;
      ok(`§3 ${door}: the after-change step already recomputed this person's Drift answer for today`,
        !!row && row.computed_for === TODAY && a.lastGiftDate === TODAY, row);
    }
    const after = await readAllSettled(tok, OTHERS);   // FIX-93: on a slow runner the first read is the stored answer, marked stale
    const moved = Math.round((fySummaryTotal(after["/reports/giving-summary?yearMode=fiscal"].body) - fySummaryTotal(before.body)) * 100) / 100;
    ok(`§3 ${door}: the giving summary moved by exactly the gift`, moved === amount, { moved, amount });
    ok(`§3 ${door}: Drift no longer lists the person who just gave`,
      !driftIds(after["/drift?all=1&includeMedium=1"].body).includes(`d_s2_${who}`), who);
    await forgetStore();
    const freshNow = await readAll(tok, OTHERS);
    // A stored report that something wrote near since is answered with a note in front of it (server/reports/storedServe.js:
    // "being brought up to date"). Whether a second write lands between the refresh and this read is the worker's timing; the
    // note is set aside and every byte behind it is held to the fresh answer, so an old number is still red.
    const off = OTHERS.filter(p => freshNow[p].body !== withoutNote(after[p].body));
    ok(`§3 ${door}: every answer equals a fresh computation`, off.length === 0, off.join(" "));
    if (runsStep) {
      // The queue re-stores what had been stored, a moment after the step.
      await readAll(tok, OTHERS);
      await fetch(BASE + "/donors/d_s2_y0/gifts", { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        body: JSON.stringify({ amount: 1, date: TODAY, type: "cash", paymentMethod: "Check" }) });
      const current = await waitFor(async () => {
        const [r] = await q(`SELECT COUNT(*)::int n FROM org_summary s WHERE s.org_key=$1 AND s.key LIKE 'report|%'
                               AND NOT EXISTS (SELECT 1 FROM org_changes c WHERE c.org_key = s.org_key AND c.xid >= s.snap_xmin)`, [ORG]);
        return r.n > 0;
      }, { timeout: 15000, interval: 250 }).then(() => true).catch(() => false);
      ok(`§3 ${door}: the queue re-stored the giving summary after the step, before anyone asked`, current);
    }
  }

  // DRIFT-ORDER-1: Postgres hands people back by an index or by where their rows lie, and changes its mind when it gathers
  // statistics, which is what made this suite red by chance (PRs 957 and 1044). Each of the three in turn is made the one
  // with the largest usual gift, so an order left to Postgres is wrong at least twice, whichever it is.
  const first = [];
  for (const n of [0, 1, 2]) {
    await q(`UPDATE gifts SET amount = $3 WHERE org_id=$1 AND donor_id=$2`, [ORG, `d_s2_q${n}`, 1000 + n * 100]);
    first.push(JSON.parse((await raw("/drift?all=1&includeMedium=1", tok)).body).sinceYesterday.left.map(x => x.donorId)[0]);
  }
  ok("§3 of the people back on pattern since yesterday, the largest usual gift is named first", first.join() === "d_s2_q0,d_s2_q1,d_s2_q2", first);

  // The Impact report's two lists had the same fault for people whose totals are equal (PR 1212's red in §4). The ten yearly
  // givers all came back with the same total, and two people gone quiet are given equal ones. Each of two is named first in turn.
  await q(`UPDATE donors SET total_giving = 5000 WHERE org_id=$1 AND id IN ('d_s2_o7','d_s2_o8')`, [ORG]);
  const ties = { came: [], quiet: [] };
  for (const n of [7, 8]) {
    await q(`UPDATE donors SET name = CASE WHEN id IN ('d_s2_y'||$2,'d_s2_o'||$2) THEN 'Aaron Same Total' ELSE 'Zed Same Total' END
              WHERE org_id=$1 AND id IN ('d_s2_y7','d_s2_y8','d_s2_o7','d_s2_o8')`, [ORG, String(n)]);
    await forgetStore();
    const im = JSON.parse((await raw("/impact", tok)).body);
    ties.came.push(im.reengagedDonors.map(x => x.id).find(id => /y[78]$/.test(id)));
    ties.quiet.push(im.reengageCandidates.map(x => x.id).find(id => /o[78]$/.test(id)));
  }
  ok("§3 people who came back with equal totals are listed by name", ties.came.join() === "d_s2_y7,d_s2_y8", ties.came);
  ok("§3 people gone quiet with equal totals are listed by name", ties.quiet.join() === "d_s2_o7,d_s2_o8", ties.quiet);

  await scoresDue("NOW()");

  // ── §4 · the nightly comparison ─────────────────────────────────────────
  console.log("\n§4 · the nightly comparison");
  // §3's gifts leave work behind (the scores, debounced; the queue's
  // refresh). Each is a real change, and the check rightly skips an answer a
  // change has overtaken, so it is run in a quiet moment, and again if a
  // write still lands while it runs.
  const quiet = async () => {
    let last = await changeMark(), since = testNow();
    for (const t0 = testNow(); testNow() - t0 < 60000 && testNow() - since < 3000;) {
      await new Promise(r => setTimeout(r, 250));
      const m = await changeMark();
      if (String(m) !== String(last)) { last = m; since = testNow(); }
    }
  };
  let c1, r1 = {};
  for (let attempt = 0; attempt < 4; attempt++) {
    await quiet();
    await readAll(tok, ["/metrics/stewardship-summary?scope=all"]);   // settle the day's snapshot after §3's gifts
    await forgetStore();
    await readAll(tok);
    c1 = await fetch(BASE + "/org-summary/check", { method: "POST", headers: { authorization: `Bearer ${tok}` } });
    r1 = c1.status === 200 ? await c1.json() : {};
    if (c1.status !== 200 || r1.compared >= STORED.length) break;
  }
  ok("§4 the comparison runs and compares every stored answer", c1.status === 200 && r1.compared >= STORED.length, r1);
  ok("§4 it finds no difference", c1.status === 200 && r1.differences.length === 0, r1.differences);
  let c2, r2 = {};
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) { await quiet(); await forgetStore(); await readAll(tok, ["/impact"]); }
    await q(`UPDATE org_summary SET body = regexp_replace(body, '[0-9]', '7') WHERE org_key=$1 AND key LIKE 'impact|%'`, [ORG]).catch(() => {});
    c2 = await fetch(BASE + "/org-summary/check", { method: "POST", headers: { authorization: `Bearer ${tok}` } });
    r2 = c2.status === 200 ? await c2.json() : {};
    if (c2.status !== 200 || (r2.differences || []).length) break;   // else a change overtook it: plant again
  }
  ok("§4 a planted difference in a stored answer is found and named", c2.status === 200 && r2.differences.length === 1
    && /impact/.test(r2.differences[0].key) && r2.lines.some(l => /DIFFERENCE/.test(l)), r2.differences);

  // FIX-99 · SOMEBODY WHOSE LOGIN WAS MADE BY ANOTHER ORGANIZATION. What is kept for them here is worked out again here: it was
  // worked out in their first organization, so it was never brought up to date, and the comparison set the two side by side.
  await q(`INSERT INTO org_memberships (id,user_id,org_id,role,created_by) VALUES ('m_s2same','u_s2first',$1,'admin','test')`, [ORG]);
  const sw = await fetch(BASE + "/auth/switch-org", { method: "POST", headers: { authorization: `Bearer ${await login(FIRST_EMAIL)}`, "content-type": "application/json" }, body: JSON.stringify({ orgId: ORG }) });
  const there = (await sw.json()).token, THEIRS = ["/org/setup-status", "/dashboard/home?scope=all", "/drift", "/metrics/stewardship-summary?scope=all"];
  const keptForThem = () => q(`SELECT key, body, computed_at::text AS at FROM org_summary WHERE org_key=$1 AND user_id='u_s2first' ORDER BY key`, [ORG]);
  let c3, r3 = {}, kept = [];
  for (let attempt = 0; attempt < 4; attempt++) {
    await quiet(); await forgetStore(); await readAll(there, THEIRS);
    kept = await keptForThem();
    c3 = await fetch(BASE + "/org-summary/check", { method: "POST", headers: { authorization: `Bearer ${there}` } });
    r3 = c3.status === 200 ? await c3.json() : {};
    if (c3.status !== 200 || r3.compared >= kept.length || (r3.differences || []).length) break;
  }
  ok("§4 what is kept for somebody from another organization is compared with a fresh one here, and agrees",
    c3.status === 200 && kept.length >= 3 && r3.compared >= kept.length && r3.differences.length === 0, { kept: kept.map(k => k.key), ...r3 });
  await quiet(); await forgetStore();
  await readAll(there, THEIRS);
  const before99 = Object.fromEntries((await keptForThem()).map(r => [r.key, r.at]));
  const gave = await fetch(BASE + "/donors/d_s2_y1/gifts", { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: JSON.stringify({ amount: 2, date: TODAY, type: "cash", paymentMethod: "Check" }) });
  const redone = await waitFor(async () => { const now = await keptForThem(); return now.length && now.every(r => r.at !== before99[r.key]); }, { timeout: 30000, interval: 250 }).then(r => !!r).catch(() => false);
  ok("§4 and after a gift it is worked out again before they ask", redone, `gift ${gave.status}: ` + (await keptForThem()).filter(r => r.at === before99[r.key]).map(r => r.key.split("|")[0]).join(" "));
  ok("§4 and nothing is kept for them in their first organization", (await q(`SELECT 1 FROM org_summary WHERE org_key=$1`, [FIRST])).length === 0);

  // §5 NIGHTLY-OFF · the store is written before the answer is sent, and an
  // answer marked before a write never comes back after housekeeping.
  await quiet();
  await forgetStore();
  let missing = 0;
  for (let i = 0; i < 10; i++) {
    await q(`DELETE FROM org_summary WHERE org_key=$1 AND key LIKE 'setup-status|%'`, [ORG]);
    const r = await raw("/org/setup-status", tok);
    const [row] = await q(`SELECT 1 FROM org_summary WHERE org_key=$1 AND key LIKE 'setup-status|%'`, [ORG]);
    if (r.status !== 200 || !row) missing++;
  }
  ok("§5 Home's answer is stored before it is sent (the next read finds it, 10 of 10)", missing === 0, { missing });
  // A computation takes its mark, a person is added that it did not see, a
  // fresh answer is stored, housekeeping deletes the change rows below the
  // org's floor, and THEN the first computation's store lands. Before the
  // floor that late answer was served. Housekeeping only deletes when no
  // other session's transaction holds the mark back, so it is tried again.
  const peopleOf = b => { try { return (JSON.parse(b).items || []).find(i => i.key === "donors").count; } catch { return null; } };
  let lateRun = null;
  for (let attempt = 0; attempt < 4 && !lateRun; attempt++) {
    await quiet();
    const before = await raw("/org/setup-status", tok);
    const [{ x: oldMark }] = await q(`SELECT pg_snapshot_xmin(pg_current_snapshot())::text AS x`);
    await q(`INSERT INTO donors (id,org_id,name,email,person_types) VALUES ($1,$2,'Late Mark ' || $3,$4,'["donor"]'::jsonb)`,
      [`d_s2_late${attempt}`, ORG, String(attempt), `late${attempt}@example.org`]);
    await raw("/org/setup-status", tok);
    await fetch(BASE + "/org-summary/check", { method: "POST", headers: { authorization: `Bearer ${tok}` } });
    const [{ n: left }] = await q(`SELECT COUNT(*)::int AS n FROM org_changes WHERE org_key=$1 AND xid >= $2::xid8`, [ORG, oldMark]);
    if (left) continue;   // a transaction elsewhere held the floor below the write: nothing was deleted
    const [row] = await q(`SELECT key, path, user_id, computed_for FROM org_summary WHERE org_key=$1 AND key LIKE 'setup-status|%'`, [ORG]);
    await q(`DELETE FROM org_summary WHERE org_key=$1 AND key=$2`, [ORG, row.key]);
    await q(`INSERT INTO org_summary (org_key,key,path,user_id,body,snap_xmin,computed_for) VALUES ($1,$2,$3,$4,$5,$6::xid8,$7)`,
      [ORG, row.key, row.path, row.user_id, before.body, oldMark, row.computed_for]);
    lateRun = { before: peopleOf(before.body), seen: await raw("/org/setup-status", tok) };
  }
  ok("§5 an answer stored late, marked before a write, is not served once housekeeping has run",
    !!lateRun && !lateRun.seen.stored && peopleOf(lateRun.seen.body) === lateRun.before + 1,
    lateRun ? { before: lateRun.before, seen: peopleOf(lateRun.seen.body), stored: lateRun.seen.stored } : "housekeeping never ran clear in 4 tries");

  await keptDriftFollowsGifts({ ok, q, tok, ORG, day, forgetStore, raw });
  await listAsksForDrift({ ok, q, tok: await login(FIRST_EMAIL), ORG: FIRST, day, raw });   // FIX-96

  await forgetStore();
  await q(`DELETE FROM org_changes_floor WHERE org_key=$1`, [ORG]).catch(() => {});
  await wipe();
  await closeDb();
  summary();
})().catch(async e => { console.error(e); await closeDb().catch(() => {}); process.exit(1); });
