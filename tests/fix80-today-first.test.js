// tests/fix80-today-first.test.js: FIX-80. A BIG IMPORT NEVER HOLDS UP TODAY'S GIFT, OR HOME.
// Guards donor follow-up (the thank-you a person is owed) and donor data (an erased name).
//
// The fleet, night of 21 to 22 Dec on staging: after a 10,000-row import and its undo the queue
// held 8,527 jobs, the oldest 4 h 45 min old. A gift typed that morning got no thank-you draft
// for hours, and Home's five was empty and Drift read 0 from 4:04 AM on, because every
// gift.recorded job had priority 3 whoever wrote the gift, the org runs two jobs at a time, and
// the Insights rebuild an erasure needs was queued at 5, behind all of them.
//
//   §1 a real 5,000-gift import of recent gifts (1,000 people, in an org with 20,000 deleted people,
//      the walk org's shape) queues 5,000 thank-you draft jobs. Then one gift is
//      typed by hand and one donor is erased. The typed gift's draft and a fresh set of Insights
//      both exist before half the import's jobs are done, and the erased name is in neither.
//   §2 Home once rebuilt: the five is back, Drift has its number, and the erased name is not on it.
//      (While the rebuild is owed /home/five says preparing and Drift has no number, never 0; a
//      TEST_MODE read waits for the build, so that state is checked by eye in the walk.)
//   §3 bulk work is not starved: while gifts keep being typed, the import's jobs still finish
//      (its done count rises during the typing).
//   §4 the undo takes the import's waiting jobs with it: they are closed as not needed, and no
//      job of the import is left waiting.
//   §5 a delay says it's a delay: a gift waiting on its draft for more than two minutes says
//      "Draft on its way, queued N minutes ago" (GET /thank-yous, which Sending and the profile
//      read); /status (GET /status/summary) says thank-you drafts are slow once the oldest
//      person-made draft job is past ten minutes, and clears itself.
//
// RED ON MAIN (bff8e940d, FIX80_GIFTS=1250): 7 of 14 fail. §1 the draft came at 237 s and the
// Insights at 239 s, both after 1250 of 1250 import jobs (same priority, older, and a 1.4 s claim);
// §4 0 closed, 1250 ran; §5 neither /thank-yous nor /status says anything. Planted on the branch:
// every job at PERSON priority and closeImport a no-op: §1 (31 s, 2000 of 2000 ran) and §4 red.
//
// Standard scratch stack (tests/README.md). Sends nothing.
"use strict";
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb, civilPlusDays, queueAutoDrain } = require("./helpers");
const { undoAndWait } = require("./lib/undoWait");

const BASE = process.env.BASE || "http://localhost:5601";
const PASSWORD = "loadtest1234";
const ORG = "org_fix80";
const EMAIL = `${ORG}@test.local`;
const GIFTS = Number(process.env.FIX80_GIFTS || 5000), PEOPLE = 1000, DELETED = 20000;
const DEADLINE_MS = 420000;
const one = async (sql, args) => (await q(sql, args))[0];
const sleep = ms => new Promise(z => setTimeout(z, ms));

async function freshOrg() {
  const all = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  await q(`DELETE FROM job_queue WHERE org_id=$1`, [ORG]).catch(() => {});
  for (let pass = 0; pass < 5; pass++) {
    for (const t of all) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at)
           VALUES ($1,'Larkspur Reading Trust',$2,1,'active','team','America/New_York',NOW())`, [ORG, ORG.replace(/_/g, "-")]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Wren Ashgrove','admin')`, ["u_" + ORG, ORG, EMAIL, bcrypt.hashSync(PASSWORD, 4)]);
  return login(EMAIL, PASSWORD);
}

// 1,250 gifts from the last three weeks, 500 people: "recent", so each goes through the one gift
// path's bulk writer and earns its handler jobs (thank-you draft, sequences, journeys, after-change).
function giftRows() {
  const F = ["Avery", "Brin", "Calder", "Dace", "Elowen", "Farris", "Gale", "Hollis", "Isel", "Jory"];
  const L = ["Ashgrove", "Brackwell", "Cindermoor", "Dunlevy", "Eastholm", "Fallowmere", "Greystan", "Harrowgate", "Ivelund", "Jessamy",
    "Kettleburn", "Larchmont", "Mossbridge", "Nethercott", "Oakhaven", "Pellingham", "Quarrington", "Rookwood", "Saltmarsh", "Thistlewood",
    "Underhay", "Vantreese", "Wexcombe", "Yarborough", "Zennor", "Alderney", "Birchley", "Copperfield", "Dovecote", "Elmstead",
    "Fernleigh", "Gorsedene", "Hollowell", "Inchmore", "Juniper", "Kingsmere", "Lindenfield", "Marrowby", "Nettlefold", "Orchardleigh",
    "Penhallow", "Quillon", "Ravensworth", "Sedgewick", "Tallowby", "Umberleigh", "Verity", "Willowmere", "Yewdale", "Zephyrine"];
  const rows = [["First Name", "Last Name", "Email", "Amount", "Date", "Payment Method"]];
  for (let i = 0; i < GIFTS; i++) {
    const p = i % PEOPLE, f = F[p % F.length], l = L[Math.floor(p / F.length) % L.length];
    rows.push([f, l, `r${p}.${f.toLowerCase()}@fix80.example`, String(25 + (i % 30) * 5), civilPlusDays(-1 - (i % 20)), i % 2 ? "Check" : "Cash"]);
  }
  return rows;
}

async function importJob(tok, body) {
  const r = await api("POST", "/sheet-import/commit", tok, { ...body, background: true });
  if (r.status !== 202) return { start: r, end: r.body, importId: r.body && r.body.importId };
  const t0 = performance.now();
  for (;;) {
    const j = await api("GET", `/sheet-import/jobs/${encodeURIComponent(r.body.importId)}`, tok);
    if (j.status === 200 && j.body.status !== "running") return { start: r, end: j.body, importId: r.body.importId };
    if (performance.now() - t0 > 180000) return { start: r, end: { status: "timeout" }, importId: r.body.importId };
    await sleep(500);
  }
}

// The import's handler jobs, by status: the events it wrote, and the jobs they became.
const importJobs = importId => one(
  `SELECT COUNT(*) FILTER (WHERE j.status = 'done' AND j.last_error IS NULL)::int AS ran,
          COUNT(*) FILTER (WHERE j.status = 'done' AND j.last_error IS NOT NULL)::int AS closed,
          COUNT(*) FILTER (WHERE j.status IN ('waiting','running'))::int AS open,
          COUNT(*)::int AS total
     FROM job_queue j JOIN events_outbox e ON e.id = j.round
    WHERE j.org_id = $1 AND j.name LIKE 'handler:%' AND e.payload->>'importId' = $2`, [ORG, importId]);

(async () => {
  const deadline = setTimeout(() => { console.error(`fix80: the suite passed its ${DEADLINE_MS / 1000} s deadline`); process.exit(1); }, DEADLINE_MS);
  deadline.unref();
  const tok = await freshOrg();
  // Two people typed in by hand: one gives today, one is erased.
  const typed = await api("POST", "/donors", tok, { name: "Marigold Fenwick", email: "marigold@fix80.example" });
  const erasee = await api("POST", "/donors", tok, { name: "Tobias Quellwater", email: "tobias@fix80.example" });
  const MARI = typed.body && (typed.body.id || (typed.body.donor && typed.body.donor.id));
  const TOBY = erasee.body && (erasee.body.id || (erasee.body.donor && erasee.body.donor.id));
  // Tobias has a gift of his own a while back, so the deck has something to say about him.
  await api("POST", `/donors/${TOBY}/gifts`, tok, { amount: 400, date: civilPlusDays(-200), type: "cash", paymentMethod: "Cash" });
  await api("POST", `/donors/${TOBY}/gifts`, tok, { amount: 400, date: civilPlusDays(-560), type: "cash", paymentMethod: "Cash" });
  ok("fixtures: two people typed in by hand", !!MARI && !!TOBY, { typed: typed.status, erasee: erasee.status });
  // The walk org's shape: a great many people deleted (earlier imports undone), each with the gifts they had.
  await q(`INSERT INTO donors (id, org_id, name, email, deleted_at, created_by, created_by_name)
           SELECT 'd_fix80_gone_' || i, $1, 'Gone Person ' || i, 'gone' || i || '@fix80.example', NOW() - INTERVAL '2 days', 'system:test/fix80', 'FIX-80 test'
             FROM generate_series(1, $2::int) i`, [ORG, DELETED]);
  await q(`INSERT INTO gifts (id, org_id, donor_id, amount, date, type, created_by, created_by_name)
           SELECT 'g_fix80_gone_' || i, $1, 'd_fix80_gone_' || i, 50, to_char(CURRENT_DATE - (i % 25), 'YYYY-MM-DD'), 'cash', 'system:test/fix80', 'FIX-80 test'
             FROM generate_series(1, $2::int) i`, [ORG, DELETED]);

  // ── §1 the import, its jobs queued
  // From here a write answers without waiting for the queue (helpers.api waits for it by default): the queue is what this measures.
  queueAutoDrain(false);
  const sheets = [{ name: "Gifts", grid: giftRows() }];
  const u = await api("POST", "/sheet-import/understand", tok, { fileName: "december-gifts.csv", sheets, useModel: false });
  const job = u.status === 200 ? await importJob(tok, { fileName: "december-gifts.csv", sheets, useModel: false, previewOrgId: ORG }) : { end: u.body };
  const IMP = job.importId;
  const queued = IMP ? await importJobs(IMP) : { total: 0 };
  ok(`§1 the import lands and queues its jobs (${queued.total} handler jobs, ${queued.open} not yet run)`,
    job.end && job.end.status === "done" && queued.total >= GIFTS * 0.9 && queued.open >= queued.total / 2, { end: job.end && job.end.status, err: job.end && job.end.error, ...queued });

  // One gift typed by hand, and one person erased, while the import's jobs wait.
  const tGift = performance.now();
  const g = await api("POST", `/donors/${MARI}/gifts`, tok, { amount: 150, date: civilPlusDays(0), type: "cash", paymentMethod: "Check" });
  const GIFT = g.body && (g.body.id || (g.body.gift && g.body.gift.id));
  const giftMs = Math.round(performance.now() - tGift);
  const tErase = performance.now();
  const erasedAt = (await one(`SELECT clock_timestamp()::text AS t`)).t;   // a build stored after this read the erasure
  const er = await api("POST", `/donors/${TOBY}/erase`, tok, { confirm: "ERASE" });
  const eraseMs = Math.round(performance.now() - tErase);
  ok(`§1 the gift is recorded and the person is erased (${giftMs} ms, ${eraseMs} ms)`, !!GIFT && er.status === 200, { gift: g.status, erase: er.status });

  let draftMs = null, insightsMs = null, atDraft = null, atInsights = null;
  const t0 = performance.now();
  while (performance.now() - t0 < 240000 && (draftMs == null || insightsMs == null)) {
    if (draftMs == null && await one(`SELECT 1 AS x FROM thank_you_drafts WHERE org_id=$1 AND (gift_id=$2 OR $2 = ANY(also_gift_ids))`, [ORG, GIFT])) {
      draftMs = Math.round(performance.now() - tGift); atDraft = await importJobs(IMP);
    }
    if (insightsMs == null && await one(`SELECT 1 AS x FROM stored_insights WHERE org_id=$1 AND built_at > $2::timestamptz`, [ORG, erasedAt])) {
      insightsMs = Math.round(performance.now() - tGift); atInsights = await importJobs(IMP);
    }
    await sleep(100);
  }
  const half = queued.total / 2;
  ok(`§1 the typed gift's draft exists before half the import's jobs ran (${draftMs} ms; ${atDraft && atDraft.ran} of ${queued.total} ran)`,
    draftMs != null && atDraft && atDraft.ran < half && draftMs < 60000, { draftMs, atDraft });
  ok(`§1 a fresh set of Insights exists before half the import's jobs ran (${insightsMs} ms; ${atInsights && atInsights.ran} of ${queued.total} ran)`,
    insightsMs != null && atInsights && atInsights.ran < half, { insightsMs, atInsights });
  const body = await one(`SELECT string_agg(body, ' ') AS b FROM stored_insights WHERE org_id=$1`, [ORG]);
  const parts = await one(`SELECT COUNT(*)::int AS n FROM stored_insights_parts WHERE org_id=$1 AND body LIKE '%Quellwater%'`, [ORG]).catch(() => ({ n: 0 }));
  ok("§1 the erased name is nowhere in the rebuilt Insights", !!body && !!body.b && !/Quellwater/.test(body.b) && !parts.n, { hasBody: !!(body && body.b), parts: parts.n });
  const five2 = await api("GET", "/home/five", tok);
  ok("§2 once rebuilt, Home's five is back and Drift has its number", five2.status === 200 && five2.body.preparing !== true && five2.body.drift && typeof five2.body.drift.count === "number"
    && !/Quellwater/.test(JSON.stringify(five2.body)), { preparing: five2.body && five2.body.preparing, drift: five2.body && five2.body.drift && five2.body.drift.count });

  // ── §3 steady typing does not starve the import
  const before = await importJobs(IMP);
  const tTyping = performance.now();
  for (let i = 0; i < 8; i++) {
    await api("POST", `/donors/${MARI}/gifts`, tok, { amount: 10 + i, date: civilPlusDays(-(i + 1)), type: "cash", paymentMethod: "Cash" });
    await sleep(500);
  }
  const after = await importJobs(IMP);
  ok(`§3 while gifts keep being typed, the import's jobs still run (${before.ran} → ${after.ran} in ${Math.round((performance.now() - tTyping) / 1000)} s)`,
    after.ran > before.ran || after.open === 0, { before, after });

  // ── §5 a delay says it's a delay (a person-made job, backdated past ten minutes and two minutes)
  const late = await api("POST", `/donors/${MARI}/gifts`, tok, { amount: 75, date: civilPlusDays(-15), type: "cash", paymentMethod: "Cash" });   // its own day: not folded into another draft
  const LATE = late.body && (late.body.id || (late.body.gift && late.body.gift.id));
  // Its draft job is quick now, so the backlog is set by hand: the draft taken away and its job put back on
  // the queue as a job would stand behind a backlog (queued twelve minutes ago, not reached yet).
  await sleep(1500);
  const ev = await one(`SELECT id FROM events_outbox WHERE org_id=$1 AND payload->>'giftId'=$2 AND type='gift.recorded'`, [ORG, LATE]);
  await q(`DELETE FROM thank_you_drafts WHERE org_id=$1 AND gift_id=$2`, [ORG, LATE]);
  await q(`DELETE FROM job_queue WHERE key=$1 AND status='waiting'`, [`ev:${ev && ev.id}:thankYouDraft`]);
  await q(`INSERT INTO job_queue (id, name, org_id, key, payload, status, priority, run_after, round, created_at, created_by, created_by_name)
           VALUES ($1,'handler:thankYouDraft',$2,$3,$4::jsonb,'waiting',3,NOW() + INTERVAL '10 minutes',$5,NOW() - INTERVAL '12 minutes','system:test/fix80','FIX-80 test')`,
    ["job_fix80late", ORG, `ev:${ev && ev.id}:thankYouDraft`, JSON.stringify({ eventId: ev && ev.id }), ev && ev.id]);
  const held = await one(`SELECT COUNT(*)::int AS n FROM job_queue j JOIN events_outbox e ON e.id = j.round
                           WHERE j.org_id=$1 AND e.payload->>'giftId'=$2 AND j.name='handler:thankYouDraft' AND j.status='waiting'`, [ORG, LATE]);
  // Sending and the profile's thank-yous both read GET /thank-yous (ThankYouDrafts.jsx; the profile keeps its person's).
  const ty = await api("GET", "/thank-yous", tok);
  const way = ((ty.body && ty.body.onTheWay) || []).find(w => w.giftId === LATE);
  ok("§5 the gift waiting on its draft says \"Draft on its way, queued 12 minutes ago\" (Sending, and the profile's thank-yous)",
    held.n === 1 && ty.status === 200 && !!way && way.donorId === MARI && /^Draft on its way, queued 12 minutes ago\.$/.test(way.sentence), { held: held.n, status: ty.status, code: ty.body && ty.body.code, way, onTheWay: ty.body && ty.body.onTheWay });
  ok("§5 a gift drafted on time is not listed as on its way", ty.status === 200 && !((ty.body.onTheWay || []).some(w => w.giftId === GIFT)), { onTheWay: ty.body && ty.body.onTheWay });
  const st = await api("GET", "/status/summary", null);
  ok("§5 /status says thank-you drafts are slow while the oldest person-made draft job is past ten minutes",
    st.status === 200 && st.body.drafts && st.body.drafts.slow === true && /Thank-you drafts are (<b>)?slow/.test(`${st.body.heading.h} ${st.body.heading.note}`) && !/Larkspur|Marigold/.test(JSON.stringify(st.body)),
    { status: st.status, drafts: st.body && st.body.drafts, h: st.body && st.body.heading && st.body.heading.h });
  await q(`UPDATE job_queue j SET run_after = NOW() FROM events_outbox e WHERE e.id = j.round AND j.org_id = $1 AND e.payload->>'giftId' = $2 AND j.status = 'waiting'`, [ORG, LATE]);

  // ── §4 the undo takes the import's waiting jobs with it
  const und = await undoAndWait(BASE, tok, IMP, { timeoutMs: 120000 });
  let left = await importJobs(IMP);
  for (let i = 0; i < 50 && left.open > 0; i++) { await sleep(200); left = await importJobs(IMP); }
  ok(`§4 after the undo none of the import's jobs is left waiting, and those that had not run are closed as not needed (${left.closed} closed, ${left.ran} ran)`,
    und.status === 200 && left.open === 0 && left.closed > 0, { undo: und.status, left });
  const notNeeded = await one(`SELECT last_error FROM job_queue j JOIN events_outbox e ON e.id = j.round
                                WHERE j.org_id=$1 AND e.payload->>'importId'=$2 AND j.status='done' AND j.last_error IS NOT NULL LIMIT 1`, [ORG, IMP]);
  ok("§4 each says why", !!notNeeded && /not needed/i.test(notNeeded.last_error), notNeeded);
  let st2 = null;
  for (let i = 0; i < 100; i++) { st2 = await api("GET", "/status/summary", null); if (st2.body && st2.body.drafts && !st2.body.drafts.slow) break; await sleep(200); }
  ok("§5 /status clears itself once the person-made work has run", st2.status === 200 && st2.body.drafts && st2.body.drafts.slow === false && !/Thank-you drafts are/.test(`${st2.body.heading.h} ${st2.body.heading.note}`),
    { status: st2.status, drafts: st2.body && st2.body.drafts });

  await q(`DELETE FROM job_queue WHERE org_id=$1 AND status='waiting'`, [ORG]).catch(() => {});
  await closeDb();
  summary();
})().catch(async e => { console.error(e); await closeDb().catch(() => {}); process.exit(1); });
