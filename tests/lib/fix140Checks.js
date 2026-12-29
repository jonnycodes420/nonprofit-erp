// tests/lib/fix140Checks.js · FIX-140, §6 of tests/scale2-same-numbers.test.js. A KEPT DRIFT ANSWER IS USED ONLY IF IT SAW
// THE PERSON'S LAST GIFT CHANGE.
//
// Drift reads somebody's gifts, works out the answer and saves it for the day. A gift written in between used to leave the
// old answer saved, and it was believed until the next gift or the next day. Nothing here waits on timing: the server stops
// at `drift-save:<org>:all` (server/shared/raceHold.js) between the two, or an open transaction holds the gift as an import does.
"use strict";
const { Client } = require("pg");
const { hold, waiters, until } = require("./raceHold");
const { BASE, drainQueue } = require("../helpers");

const DB_URL = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
const LIST = "/drift?all=1&includeMedium=1";

async function keptDriftFollowsGifts({ ok, q, tok, ORG, day, forgetStore, raw }) {
  console.log("\n§6 · a gift changed while Drift is being worked out");
  const TODAY = day(0);
  const quiet = async (id, amount = 100) => {   // gave every three months, then stopped
    await q(`INSERT INTO donors (id,org_id,name,email,person_types,total_giving,gift_count) VALUES ($1,$2,$3,$4,'["donor"]'::jsonb,600,6)`, [id, ORG, `Kept ${id}`, `${id}@example.org`]);
    for (let i = 0; i < 6; i++) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method) VALUES ($1,$2,$3,$5,$4,'cash','Check')`,
      [`g_${id}_${i}`, ORG, id, day(-200 - 90 * i), amount]);
  };
  const gives = (id, run = q) => run(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method) VALUES ($1,$2,$3,100,$4,'cash','Check')`, [`g_${id}_new`, ORG, id, TODAY]);
  const forgetHome = () => q(`DELETE FROM org_summary WHERE org_key=$1`, [ORG]);
  const list = async () => { await forgetHome(); const r = await raw(LIST, tok); if (r.status !== 200) throw new Error("drift answered " + r.status); return r.body; };
  const listed = (body, id) => (JSON.parse(body).list || []).some(r => r.donorId === id);
  // The badge on the Donors page reads the same kept answers, and never saves one.
  const badges = async () => { const r = await raw("/donors?limit=100&offset=0&role=donor", tok); const j = JSON.parse(r.body); return new Map((j.donors || j).map(d => [d.id, JSON.stringify(d.drift)])); };
  const kept = async id => (await q(`SELECT assessment, computed_at::text AS at, xmin::text AS x, to_jsonb(s) AS row FROM donor_drift s WHERE org_id=$1 AND donor_id=$2`, [ORG, id]))[0];
  const client = async () => { const c = new Client({ connectionString: DB_URL, ssl: false }); await c.connect(); return c; };
  // Drift for the whole org, stopped after it has read the gifts and before it saves. `act` runs there.
  const whileWorkingOut = async act => {
    await forgetStore();
    const h = await hold(`drift-save:${ORG}:all`);
    const reading = raw(LIST, tok);
    try {
      const stopped = await until(async () => (await waiters(q, h.key)) > 0, 10000);
      if (stopped) await act(() => h.release().then(() => reading));
      return stopped;
    } finally { await h.release(); await reading; }
  };
  // What Drift says now, against the same question worked out from nothing.
  const verdict = async (n, what, who, should, stopped = true) => {
    const ids = [].concat(who);   // FIX-147: or several people, all wanted the same way
    const now = await list(), badge = await badges();
    await forgetStore();
    const badgeFresh = await badges(), fresh = await list();
    const badgeOff = [...badgeFresh].filter(([k, v]) => badge.get(k) !== v).map(r => r[0]);
    ok(`§6 ${n} ${what}: ${should ? "listed" : "not listed"}, as worked out from nothing, on Drift and on the Donors page`,
      stopped && ids.length > 0 && badgeOff.length === 0 && ids.every(id => badgeFresh.has(id) && listed(now, id) === should && listed(fresh, id) === should) && now === fresh,
      { stopped, now: ids.map(id => listed(now, id)), fresh: ids.map(id => listed(fresh, id)), same: now === fresh, badgeOff });
  };

  // Did Drift answer? Asked while a transaction holds somebody's gift open, so a Drift that waits for it never does.
  const answers = (reading, ms = 10000) => Promise.race([reading.then(() => true, () => false), new Promise(r => setTimeout(r, ms, false))]);

  await quiet("k1");
  ok("§6 the person is on Drift to begin with (else the rows below prove nothing)", listed(await list(), "k1"));
  await verdict(1, "they give today", "k1", false, await whileWorkingOut(() => gives("k1")));

  // An import saves its gifts in one long transaction. Until it ends nobody else can see them.
  for (const [n, id, yesterday] of [[2, "k2", false], [3, "k3", true]]) {
    await quiet(id);
    await forgetStore();
    if (yesterday) { await list(); await q(`UPDATE donor_drift SET computed_for='2000-01-01' WHERE org_id=$1`, [ORG]); await forgetHome(); }
    const c = await client();
    let stopped = true;
    try {
      await c.query("BEGIN");
      await gives(id, c.query.bind(c));
      const reading = list();
      stopped = await answers(reading);   // FIX-147: it steps around the rows the open transaction holds, and never waits for it
      await c.query("COMMIT");
      await reading;
    } finally { await c.end(); }
    await verdict(n, `an open import holds their gift${yesterday ? ", with yesterday's answer kept" : ""}`, id, false, stopped);
  }

  // FIX-147: the import writes one person's gift, Drift is opened, the import writes the next person's. The save used to lock
  // some people and wait for one the import held; when the import then came to one the save held, Postgres ended the import.
  await quiet("k3a"); await quiet("k3b");
  for (const [n, first, second] of [["3a", "k3a", "k3b"], ["3b", "k3b", "k3a"]]) {
    await q(`DELETE FROM gifts WHERE id = ANY($1)`, [["g_k3a_new", "g_k3b_new"]]);
    await forgetStore(); await list();
    await q(`UPDATE donor_drift SET computed_for='2000-01-01' WHERE org_id=$1`, [ORG]); await forgetHome();   // yesterday's answers
    const onFile = !!(await kept(first)) && !!(await kept(second));
    const c = await client(), h = await hold(`drift-save:${ORG}:all`);
    let held = false, whileOpen = false, failed = null, reading = null;
    try {
      await c.query("BEGIN");
      await gives(first, c.query.bind(c));
      reading = list();
      held = await until(async () => (await waiters(q, h.key)) > 0, 10000);
      await h.release();
      whileOpen = await answers(reading, 5000);
      await gives(second, c.query.bind(c));
      await c.query("COMMIT");
    } catch (e) { failed = e.message; await c.query("ROLLBACK").catch(() => {}); }
    finally { await h.release(); await c.end(); if (reading) await reading.catch(() => {}); }
    ok(`§6 ${n} Drift opened while an import runs (${first} first): the import finishes, and Drift answered before it did`,
      onFile && held && whileOpen && failed === null, { onFile, held, whileOpen, failed });
    await verdict(n, "both people the import gave gifts to", [first, second], false, failed === null);
  }

  await quiet("k4"); await gives("k4");
  await verdict(4, "their newest gift is deleted", "k4", true, await whileWorkingOut(() => q(`DELETE FROM gifts WHERE id='g_k4_new'`)));
  await quiet("k5");
  await verdict(5, "all their gifts are deleted", "k5", false, await whileWorkingOut(() => q(`DELETE FROM gifts WHERE org_id=$1 AND donor_id='k5'`, [ORG])));
  await quiet("k6");
  await verdict(6, "their newest gift is noted as a pledge payment", "k6", false, await whileWorkingOut(() => q(`UPDATE gifts SET notes='Pledge payment' WHERE id='g_k6_0'`)));
  await quiet("k7");
  await verdict(7, "their last gift's date is corrected to yesterday", "k7", false, await whileWorkingOut(() => q(`UPDATE gifts SET date=$1 WHERE id='g_k7_0'`, [day(-1)])));

  // FIX-261: a gift given back in part counts at what is left, read from its refund's row. Writing, changing or deleting that
  // row moves the mark of the person, as does a file, which says what the row refunds just after it writes it.
  await quiet("k10");
  const usual = async () => (JSON.parse(await list()).list.find(r => r.donorId === "k10") || {}).usualGift;
  const refunds = async (cents, run = q, of = true) => { for (let i = 0; i < 6; i++) await run(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,refund_of) VALUES ($1,$2,'k10',$3,$4,'cash','Check',$5)`,
    [`r_k10_${i}`, ORG, -cents / 100, day(-190 - 90 * i), of ? `g_k10_${i}` : null]); };
  const point = run => run(`UPDATE gifts SET refund_of=replace(id,'r_','g_') WHERE org_id=$1 AND donor_id='k10' AND id LIKE 'r_k10_%'`, [ORG]);
  const was100 = await usual();
  for (const [what, act, left] of [["$60 of each of their gifts is refunded", () => refunds(6000), 40],
    ["those refunds are corrected to $30", () => q(`UPDATE gifts SET amount=-30 WHERE org_id=$1 AND id LIKE 'r_k10_%'`, [ORG]), 70],
    ["those refunds are deleted", () => q(`DELETE FROM gifts WHERE org_id=$1 AND id LIKE 'r_k10_%'`, [ORG]), 100],
    ["a file writes refunds of $80, and then which gifts they refund", async () => {
      const c = await client();
      try { await c.query("BEGIN"); await refunds(8000, c.query.bind(c), false); await point(c.query.bind(c)); await c.query("COMMIT"); } finally { await c.end(); }
    }, 20]]) {
    const stopped = await whileWorkingOut(act), kept10 = await usual();
    await verdict(10, what, "k10", true, stopped);
    ok(`§6 10 ${what}: they usually give $${left}`, was100 === 100 && kept10 === left && (await usual()) === left, { was100, kept10, left });
  }

  // Row 1 through the gift form. The step that runs after a gift is kept off the queue until the old answer has been saved.
  await quiet("k8");
  let posted = null;
  const formStopped = await whileWorkingOut(async letSave => {
    const c = await client();
    try {
      await c.query("BEGIN"); await c.query("LOCK TABLE job_queue IN SHARE MODE");
      const saving = fetch(BASE + "/donors/k8/gifts", { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        body: JSON.stringify({ amount: 100, date: TODAY, type: "cash", paymentMethod: "Check" }) });
      await until(async () => (await q(`SELECT 1 FROM gifts WHERE org_id=$1 AND donor_id='k8' AND date=$2`, [ORG, TODAY])).length > 0, 10000);
      await letSave();
      await c.query("COMMIT");
      posted = (await saving).status;
    } finally { await c.end(); }
  });
  await drainQueue({ orgId: ORG });
  const [rhythm] = await q(`SELECT drift_state FROM donor_rhythm WHERE org_id=$1 AND donor_id='k8'`, [ORG]);
  ok("§6 the gift form: the step after the gift does not store them as gone quiet", formStopped && posted === 201 && !!rhythm && rhythm.drift_state !== "drifting", { formStopped, posted, rhythm });

  // Many people usually give the same amount, so the amount alone does not say who comes first. The donors table hands its
  // rows back in whatever order they were last written, and the worker writes a person's record after a gift: the same people
  // came back in another order (CI, 28 Dec), and Home, which shows only the first few, showed other people.
  for (let i = 0; i < 12; i++) await quiet(`tie${i}`, 7000);   // more than Home shows, and above everybody else
  const was = [await list(), (await forgetHome(), (await raw("/drift", tok)).body)];
  const rows = JSON.parse(was[0]).list, tied = rows.filter(r => r.usualGift === rows[0].usualGift);
  await q(`UPDATE donors SET name=name WHERE org_id=$1 AND id=$2`, [ORG, rows[0].donorId]);
  const is = [await list(), (await forgetHome(), (await raw("/drift", tok)).body)];
  ok("§6 people who usually give the same come in the same order after one of their records is written, on Drift and on Home",
    tied.length > JSON.parse(was[1]).cap && is[0] === was[0] && is[1] === was[1],
    { tied: tied.length, was: rows.slice(0, 6).map(r => r.donorName), is: JSON.parse(is[0]).list.slice(0, 6).map(r => r.donorName) });

  // An older answer, saved after a newer one for the same day, leaves the newer one where it is.
  await quiet("k9");
  let newer = null;
  const olderStopped = await whileWorkingOut(async () => { await gives("k9"); await raw("/donors/k9", tok); newer = await kept("k9"); });
  const after = await kept("k9");
  ok("§6 an older answer saved after a newer one leaves the newer one in place", olderStopped && !!newer && JSON.parse(newer.assessment).lastGiftDate === TODAY
    && !!after && after.x === newer.x && after.assessment === newer.assessment, { olderStopped, newer: newer && newer.at, after: after && after.at });

  // Nothing changed: nothing is saved again. One gift: one person is worked out again.
  const stamps = async () => new Map((await q(`SELECT donor_id, xmin::text AS x FROM donor_drift WHERE org_id=$1`, [ORG])).map(r => [r.donor_id, r.x]));
  await list();
  const s0 = await stamps(); await list(); const s1 = await stamps();
  ok("§6 with nothing changed, the second look uses the kept answers and saves none", s0.size >= 40 && s1.size === s0.size && [...s0].every(([id, x]) => s1.get(id) === x), s0.size);
  await gives("k4");
  await list();
  const s2 = await stamps(), redone = [...s2].filter(([id, x]) => s1.get(id) !== x).map(r => r[0]);
  ok("§6 a gift to one person has only that person worked out again", redone.join() === "k4" && s2.size === s1.size, redone);

  // The build before this one, still running through a deploy, saves its answer over a newer one and leaves the mark alone.
  const good = await kept("k4");
  await q(`UPDATE donor_drift SET assessment=(SELECT assessment FROM donor_drift WHERE org_id=$1 AND donor_id='k2'), computed_at=NOW() WHERE org_id=$1 AND donor_id='k4'`, [ORG]);
  await q(`UPDATE donor_drift SET assessment=replace(assessment, $2, $3), computed_at=NOW() WHERE org_id=$1 AND donor_id='k4'`, [ORG, TODAY, day(-200)]);
  await list();
  const mended = await kept("k4");
  ok("§6 an answer the build before this one saved over ours is not used", !!mended && mended.assessment === good.assessment, mended && mended.assessment.slice(0, 200));

  // The nightly gift-summary check writes everybody's row again for the new day. No gift changed, but the mark moved for all
  // of them, so the whole org is worked out again: by the check's own job, not by the first person to open Drift that morning.
  const unkept = async () => (await q(`SELECT COUNT(*)::int AS n FROM donor_drift s LEFT JOIN donor_gift_summary t ON t.org_id=s.org_id AND t.donor_id=s.donor_id
    WHERE s.org_id=$1 AND NOT (s.computed_for=$2 AND s.gifts_seen IS NOT NULL AND s.seen_at=s.computed_at AND CASE WHEN t.donor_id IS NULL THEN NOT s.had_gifts
      ELSE t.touched IS NULL OR pg_visible_in_snapshot(t.touched, s.gifts_seen) END)`, [ORG, TODAY]))[0].n;
  await q(`UPDATE orgs SET run_background_work=TRUE WHERE id=$1`, [ORG]);
  await list();
  await q(`UPDATE donor_gift_summary SET as_of=(as_of::date-1)::text WHERE org_id=$1`, [ORG]);
  const night = await require("../../server/money/giftSummary").check({ orgId: ORG, log: { log() {}, error: console.error } });
  const refilled = await until(async () => (await unkept()) === 0, 15000);
  const s3 = await stamps(); await list(); const s4 = await stamps();
  ok("§6 the morning after the nightly check, the first look at Drift works nobody out", night.fixed === 0 && night.rolled >= 40 && refilled
    && s4.size === s3.size && [...s3].every(([id, x]) => s4.get(id) === x), { rolled: night.rolled, refilled, unkept: await unkept() });

  // The deploy that brings the snapshot: every kept answer has none, for today. The refresh finds them and works them out.
  await q(`UPDATE donor_drift SET gifts_seen=NULL WHERE org_id=$1`, [ORG]);
  const before = await unkept();
  await require("../../server/jobs/jobQueue").enqueue({ name: "refreshOrgDrift", orgId: ORG, payload: { orgId: ORG } });
  ok("§6 answers kept before this build are worked out again by the refresh, not by whoever opens Drift", before >= 40 && await until(async () => (await unkept()) === 0, 15000), { before, unkept: await unkept() });

  // Every gift column Drift reads moves the mark. A new one that isn't in a list is caught here.
  let read = [], unlisted = ["(no such file)"], newerOf = null;
  try {
    const { GIFTS_READ, NOT_OLDER } = require("../../shared/numbers/driftKeptSql");
    const T = require("../../server/db/ddl/builds/2026-12-20-speed6");
    // FIX-261: the gift's own columns, and those of the refunds read beside it (rf) and of the look for whose they are (g2).
    // Two are on no list, and nothing else may be: `id`, which never changes, and a refund's `refund_of` (row 10 above).
    const cols = a => [...GIFTS_READ.matchAll(new RegExp(`\\b${a}\\.(\\w+)`, "g"))].map(m => m[1]);
    const aliases = [...GIFTS_READ.matchAll(/\b(?:FROM|JOIN) gifts (\w+)/g)].map(m => m[1]);
    read = [...new Set(aliases.flatMap(a => cols(a).map(c => (a === "g" ? c : `${a}.${c}`))))];
    unlisted = read.filter(c => c !== "id" && c !== "g2.id" && c !== "rf.refund_of" && ![...T.WATCHED, ...T.ROOM_ONLY, ...T.DRIFT_ONLY].includes(c.split(".").pop()));
    if (aliases.join() !== "g,rf,g2") unlisted.push(`gifts read as ${aliases.join()}`);
    newerOf = async (a, b) => (await q(`SELECT ${NOT_OLDER("$1::text::pg_snapshot", "$2::text::pg_snapshot")} AS y`, [a, b]))[0].y;
  } catch { /* red below */ }
  ok("§6 every gift column Drift reads is one that moves the mark", read.length >= 6 && unlisted.length === 0, { read, unlisted });
  const order = newerOf ? [await newerOf("10:20:10,15", "10:20:10"), await newerOf("10:20:10", "10:20:10,15"), await newerOf("10:20:10", "10:20:10"), await newerOf("5:19:", "10:20:10"), await newerOf("10:21:10,20", "10:20:")] : null;
  ok("§6 which of two answers saw more is told apart even when only an import's end lies between them", JSON.stringify(order) === "[false,true,true,false,true]", order);
}

module.exports = { keptDriftFollowsGifts };
