// tests/lib/fix282Checks.js · FIX-282, called by tests/input-integrity.test.js §2.
//
// WHATEVER FOLLOWS A GIFT HAPPENS FOR THE PERSON THE GIFT IS ON NOW. A gift waits (its amount is asked about, it is dated ahead, or
// the queue is behind), its person is merged into another record, and then what waited runs. Each case says what the kept person has
// afterwards: the drafts and how many gifts they name, the open steps, the journeys, the first-gift emails, and that nothing was
// written about the record nobody can see.
//
// RED ON MAIN (all seen): far, ahead, behind and chain end with nothing at all; a first gift that waited starts no journey.
//
// HOW IT GOES RED (planted, seen red, then put back):
//   · outbox.js `on` handing over the saved id                       → far, ahead, behind, chain, both, and nine more
//   · outbox.js `runNow` handing over the saved id                   → now
//   · giftFacts.js keeping the saved count for a gift that waited      → alone (both), a merge undone before it runs
//   · giftFacts.js not looking for a merge onto the gift's own person  → the kept person's own gift, both the other way round
//   · giftFacts.js forgetting what the gift already started           → again
//   · giftPlace without the tie rule (giftCount.js)                  → both, both the other way round
//   · TURN as the day the gift was saved, not let go (giftCount.js)  → an old gift that was on another record
//   · only gifts dated on or before counted; a refunded gift placed; no totals before the release; the year's rule with no merge
//     → the six checks marked "the review's four"
"use strict";
const HOLD = "fix282_hold";

async function run({ ORG, tok, api, q, ok, drainQueue, civilPlusDays }) {
  const today = civilPlusDays(0), RUN = require("crypto").randomBytes(3).toString("hex");
  const { query } = require("../../db");
  const deps = { query, orgTz: async id => (await q(`SELECT timezone FROM orgs WHERE id=$1`, [id]))[0] || {}, orgToday: o => require("../../shared/numbers/orgTime").orgToday(o) };
  const GD = require("../../server/outreach/giftDay");
  await q(`UPDATE orgs SET timezone='America/New_York', timezone_confirmed_at=NOW() WHERE id=$1`, [ORG]);
  await api("PUT", "/settings/gift-check", tok, { over: "10000" });   // so $60,000 is asked about however many of them this suite has saved
  const step = [{ label: "Call them", type: "follow_up", offsetDays: 2 }];
  for (const [name, trigger] of [["Welcome", "first_gift"], ["Again", "next_gift"], ["Back", "lapsed_return"], ["Monthly", "first_recurring"]]) {
    const r = await api("POST", "/journeys", tok, { name, trigger, enabled: true, steps: step });
    if (r.status >= 300) throw new Error(`journey ${name}: ${r.status} ${JSON.stringify(r.body)}`);
  }
  await q(`INSERT INTO sequences (id,org_id,name,trigger,status,tracks) VALUES ($2,$1,'Hello','first_gift','active',$3::jsonb)`,
    [ORG, `seq_282_${RUN}`, JSON.stringify([{ key: "everyone", label: "Everyone else", rule: "everyone_else" }])]);
  await q(`INSERT INTO sequence_steps (id,sequence_id,step_order,delay_days,subject,body,track_key) VALUES ($1,$2,0,5,'Hello','Thank you.','everyone')`, [`ss_282_${RUN}`, `seq_282_${RUN}`]);

  let n = 0;
  const person = async (name) => (await api("POST", "/donors", tok, { name: `${name} ${RUN}${++n}`, email: `f282-${RUN}-${n}@input1.invalid` })).body.id;
  const pair = async () => ({ a: await person("Pat Lane"), b: await person("Patricia Lane") });
  const give = async (id, amount, date = today, more = {}) => {
    const r = await api("POST", `/donors/${id}/gifts`, tok, { amount: String(amount), date, type: "one-time", payment_method: "Check", confirmFarOutside: true, idempotencyKey: `f282-${RUN}-${++n}`, ...more });
    const g = r.body && r.body.gift; if (!g) throw new Error(`gift: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
    await drainQueue({ orgId: ORG });
    return g.id;
  };
  const merge = async (kept, gone) => { const r = await api("POST", "/data-health/merge", tok, { keptId: kept, mergedId: gone, choices: {} }); if (r.status !== 201) throw new Error(`merge: ${r.status} ${JSON.stringify(r.body)}`); await drainQueue({ orgId: ORG }); return r.body.mergeId; };
  const right = async g => { const r = await api("POST", `/gifts/${g}/confirm-amount`, tok); await settled(); return r.status; };
  // a gift far over the usual, saved through "Save anyway?": it waits for "The amount is right"
  const asked = async (id, amount) => { const g = await give(id, amount); const [r] = await q(`SELECT amount_asked_at FROM gifts WHERE id=$1`, [g]); if (!r.amount_asked_at) throw new Error(`$${amount} was not asked about`); return g; };
  // the queue is behind: this organization's work waits until it is let go
  const behind = async on => {
    await q(`DROP TRIGGER IF EXISTS ${HOLD} ON job_queue`);
    if (!on) return q(`UPDATE job_queue SET run_after=NOW() WHERE org_id=$1 AND status='waiting' AND name LIKE 'handler:%' AND name<>'handler:scores'`, [ORG]);
    await q(`CREATE OR REPLACE FUNCTION ${HOLD}() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN NEW.run_after := NOW() + INTERVAL '1 hour'; RETURN NEW; END $f$`);
    await q(`CREATE TRIGGER ${HOLD} BEFORE INSERT ON job_queue FOR EACH ROW WHEN (NEW.org_id = '${ORG}' AND NEW.name LIKE 'handler:%') EXECUTE FUNCTION ${HOLD}()`);
  };
  async function settled() { await drainQueue({ orgId: ORG }); await drainQueue({ orgId: ORG }); }
  const comes = async (g, totals = true) => {   // its day comes: the clock is moved by moving the gift, as §2 does
    const y = civilPlusDays(-1);
    await q(`UPDATE gifts SET date=$1, scheduled_on=$1 WHERE id=$2`, [y, g]); await q(`UPDATE gift_day_holds SET due_on=$1 WHERE gift_id=$2`, [y, g]);
    if (totals) await require("../../server/numbers/cameDue").recomputeCameDue(query, { orgId: ORG });
    const r = await GD.releaseDueHolds(deps, { orgId: ORG }); await settled(); return r.released;
  };
  // every handler of the gift's newest event, once more
  const again = async (g, more = {}) => {
    await q(`WITH e AS (SELECT * FROM events_outbox WHERE org_id=$1 AND type='gift.recorded' AND payload->>'giftId'=$2 ORDER BY created_at DESC LIMIT 1)
             INSERT INTO events_outbox (id,org_id,type,payload,donor_ids,ready,created_by,created_by_name) SELECT $3,org_id,type,payload || $4::jsonb,donor_ids,TRUE,'system:test','test' FROM e`, [ORG, g, `ev_again_${RUN}_${++n}`, JSON.stringify(more)]);
    for (let i = 0; i < 80 && (await q(`SELECT 1 FROM events_outbox WHERE org_id=$1 AND relayed_at IS NULL`, [ORG])).length; i++) await new Promise(r => setTimeout(r, 250));
    await settled();
  };
  const done = (...ids) => q(`DELETE FROM cultivation_plans WHERE org_id=$1 AND donor_id=ANY($2)`, [ORG, ids]);   // two records that both had one journey refuse a merge
  const has = async id => {
    const one = async sql => (await q(sql, [ORG, id])).map(r => r.x).join("+") || "none";
    return `drafts ${await one(`SELECT 1 + cardinality(COALESCE(also_gift_ids,'{}')) AS x FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2 ORDER BY 1`)}, `
      + `steps ${(await q(`SELECT COUNT(*)::int AS x FROM threads WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL`, [ORG, id]))[0].x}, `
      + `journeys ${await one(`SELECT template_name AS x FROM cultivation_plans WHERE org_id=$1 AND donor_id=$2 ORDER BY 1`)}, `
      + `emails ${(await q(`SELECT COUNT(*)::int AS x FROM sequence_enrollments WHERE org_id=$1 AND donor_id=$2`, [ORG, id]))[0].x}`;
  };
  const rhythm = async id => (await q(`SELECT 1 FROM donor_rhythm WHERE org_id=$1 AND donor_id=$2`, [ORG, id])).length;
  const check = async (words, id, want, more = true) => { const got = await has(id); ok(`§2 ${words}`, got === want && !!more, { got, want, more }); };
  const NONE = "drafts none, steps 0, journeys none, emails 0", WELCOME = "drafts 1, steps 1, journeys Welcome, emails 1", AGAIN = "drafts 1, steps 1, journeys Again, emails 0";

  try {
    { const a = await person("Control Lane"); await give(a, 80); await check("control: a first gift with no wait and no merge", a, WELCOME); }
    { const a = await person("Alone Lane"), g = await asked(a, 60000); await check("a first gift that waits for a yes has nothing yet", a, NONE);
      await right(g); await check("alone: the amount is right, and it is thanked and welcomed, with no merge", a, WELCOME); await again(g); await check("…and run again, nothing doubles", a, WELCOME); }
    { const a = await person("Ahead Alone"), g = await give(a, 75, civilPlusDays(20)); const r = await comes(g); await check("alone: dated ahead, its day comes, thanked and welcomed", a, WELCOME, r === 1); }
    { const { a, b } = await pair(), g = await asked(a, 60000); await merge(b, a); const s = await right(g);
      await check("far: a $60,000 gift that waited, merged, then confirmed: the kept person is thanked and welcomed", b, WELCOME, s === 200 && await has(a) === NONE);
      await again(g); await check("…and run again, nothing doubles", b, WELCOME); }
    { const { a, b } = await pair(), g = await give(a, 75, civilPlusDays(20)); await merge(b, a);
      const r = await comes(g), [ev] = await q(`SELECT donor_ids FROM events_outbox WHERE id=$1`, [`ev_day_${g}`.slice(0, 64)]);
      await check("ahead: dated ahead, merged, then its day comes; \"updating\" is on the kept person", b, WELCOME, r === 1 && ev && ev.donor_ids.join() === b && await has(a) === NONE); }
    { const { a, b } = await pair(); await behind(true); const g = await give(a, 80); await merge(b, a); await q(`DELETE FROM donor_rhythm WHERE org_id=$1 AND donor_id=ANY($2)`, [ORG, [a, b]]); await behind(false); await settled();
      await check("behind: merged while the queue is behind, and the giving pattern is the kept person's", b, WELCOME, await has(a) === NONE && await rhythm(b) === 1 && await rhythm(a) === 0);
      await again(g); await check("…and run again, nothing doubles", b, WELCOME); }
    { const { a, b } = await pair(); await give(b, 50, civilPlusDays(-100)); const g = await asked(a, 60000); const was = await has(b); await merge(b, a); await right(g);
      await check("the kept person gave before: a thank-you and the next-gift journey, no second welcome", b, "drafts 1+1, steps 1, journeys Again+Welcome, emails 1", was === WELCOME); }
    { const { a, b } = await pair(); await q(`UPDATE donors SET imported_total=500, imported_gift_count=3, imported_through='2026-01-31' WHERE id=$1`, [b]); const g = await asked(a, 60000); await merge(b, a); await right(g);
      await check("the kept person gave in the old system, as a total only: not called new", b, AGAIN); }
    { const { a, b } = await pair(); await behind(true); await give(b, 50); await give(a, 80); await merge(b, a); await behind(false); await settled();
      await check("both gave today: one draft names both gifts, and one welcome starts", b, "drafts 2, steps 1, journeys Again+Welcome, emails 1"); }
    { const { a, b } = await pair(); await behind(true); await give(a, 80); await give(b, 50); await merge(b, a); await behind(false); await settled();
      await check("both gave today, the other way round: the one saved first is the first", b, "drafts 2, steps 1, journeys Again+Welcome, emails 1"); }
    { const { a, b } = await pair(); await behind(true); await give(b, 50); await behind(false); await settled(); const { a: c } = await pair(); void a;
      await give(c, 40, civilPlusDays(-300)); await q(`DELETE FROM cultivation_plans WHERE donor_id=$1`, [c]); await q(`DELETE FROM sequence_enrollments WHERE donor_id=$1`, [c]);
      const d = await person("Dora Lane"); await behind(true); await give(d, 45); await merge(d, c); await behind(false); await settled();
      const got = await has(d); ok("§2 the kept person's own gift, still waiting when somebody who gave last year is merged in: not called new", /journeys Again, emails 0$/.test(got), { got, b: await has(b) }); }
    { const { a, b } = await pair(), c = await person("Trish Lane"), g = await asked(a, 60000); await merge(b, a); await merge(c, b); await right(g);
      await check("chain: a merge of a merge reaches the person who is left", c, WELCOME, await has(a) === NONE && await has(b) === NONE); }
    { const { a, b } = await pair(), g = await asked(a, 60000), m = await merge(b, a), u = await api("POST", `/data-health/merges/${m}/undo`, tok, {}); await right(g);
      await check("a merge undone before it runs: the first person has it, the other nothing", a, WELCOME, u.status === 200 && await has(b) === NONE); }
    { const { a, b } = await pair(); await behind(true); const g = await give(a, 80); await merge(b, a); const d = await api("DELETE", `/gifts/${g}`, tok); await behind(false); await settled();
      await check("a gift deleted meanwhile starts nothing for either", b, NONE, d.status < 300 && await has(a) === NONE && await rhythm(a) === 0); }
    { const { a, b } = await pair(), g = await give(a, 80); await merge(b, a); const early = await give(b, 20, civilPlusDays(-200));
      await q(`DELETE FROM cultivation_plans WHERE org_id=$1 AND source_gift_id=$2`, [ORG, early]); await again(g);   // only what g itself starts is looked at
      const got = await has(b); ok("§2 again: a gift that has already started a welcome keeps it, and never starts the next-gift journey too", /journeys Welcome, /.test(got), got); }
    { const { a, b } = await pair(); await behind(true); const g = await give(a, 80); await merge(b, a);
      await q(`UPDATE job_queue SET status='done' WHERE org_id=$1 AND status='waiting' AND round IN (SELECT id FROM events_outbox WHERE payload->>'giftId'=$2)`, [ORG, g]); await behind(false); await again(g, { fromImport: true });
      const got = await has(b); ok("§2 a gift from a file still starts no journey and no email", /journeys none, emails 0$/.test(got), got); }
    // the review's four: what "first" means for a gift that waited
    const old = async id => { for (const d of [-400, -200, -30]) await give(id, 50, civilPlusDays(d)); await done(id); await q(`DELETE FROM sequence_enrollments WHERE donor_id=$1`, [id]); };
    { const a = await person("Olda Lane"); await old(a); const g = await give(a, 60000, civilPlusDays(-900)); await right(g);
      const got = await has(a); ok("§2 an old gift typed late for somebody who has given since: not called new", /journeys Again, emails 0$/.test(got), got); }
    { const { a, b } = await pair(); const g = await give(a, 60000, civilPlusDays(-900)); await old(b); await merge(b, a); await right(g);
      const got = await has(b); ok("§2 …nor when it was on another record", /journeys Again, emails 0$/.test(got), got); }
    { const a = await person("Mona Lane"), m = await give(a, 15, civilPlusDays(-40)); await q(`UPDATE gifts SET type='recurring' WHERE id=$1`, [m]); await done(a);
      const g = await give(a, 60000, civilPlusDays(-900)); await q(`UPDATE gifts SET type='recurring' WHERE id=$1`, [g]);
      await q(`UPDATE gift_day_holds SET payload = payload || '{"recurring":true}' WHERE gift_id=$1`, [g]); await right(g);
      const got = await has(a); ok("§2 …nor called a new monthly giver", /Again/.test(got) && !/Monthly/.test(got), got); }
    { const a = await person("Refund Lane"), g = await asked(a, 60000), r = await api("POST", `/gifts/${g}/refund`, tok, { amount: "60000", date: today, reason: "x" }); await right(g);
      const got = await has(a); ok("§2 a first gift given back in full before its yes starts no welcome", r.status < 300 && /journeys none, emails 0$/.test(got), { s: r.status, got }); }
    { const a = await person("Tick Lane"), g = await give(a, 75, civilPlusDays(20)); await comes(g, false);
      const [e] = await q(`SELECT gift_count_at_enroll AS n FROM sequence_enrollments WHERE donor_id=$1`, [a]), [d] = await q(`SELECT gift_count AS n FROM donors WHERE id=$1`, [a]);
      ok("§2 its day comes before the totals' own tick: the welcome emails already count this gift, so it doesn't stop them", e && Number(e.n) === 1 && Number(d.n) === 1, { e, d }); }
    { const a = await person("Twice Lane"), g1 = await give(a, 75, civilPlusDays(20)), g2 = await give(a, 85, civilPlusDays(20)), y = civilPlusDays(-1);
      await q(`UPDATE gifts SET date=$1, scheduled_on=$1 WHERE id=$2`, [y, g2]); await q(`UPDATE gift_day_holds SET due_on=$1 WHERE gift_id=$2`, [y, g2]); await comes(g1, false);
      const got = await has(a); ok("§2 two dated the same day ahead: one welcome, one next gift", /journeys Again\+Welcome, emails 1$/.test(got), got); }
    for (const amount of [80, 60000]) { const a = await person("Lapsed Lane"); await give(a, 30, civilPlusDays(-600)); await give(a, 30, civilPlusDays(-300)); await done(a);
      await q(`UPDATE donors SET stage='lapsed' WHERE id=$1`, [a]); const g = await give(a, amount); if (amount > 10000) await right(g);
      const got = await has(a); ok(`§2 marked Lapsed by hand, last gift 300 days ago, $${amount}: they came back`, /Again\+Back/.test(got), got); }
    // back after lapsing: neither record had given lately
    for (const [words, keptGave, want] of [["both quiet for over a year: they came back", civilPlusDays(-500), /Back/], ["the kept person gave last month: nobody came back", civilPlusDays(-30), /^(?!.*Back)/]]) {
      const { a, b } = await pair(); await give(a, 30, civilPlusDays(-600)); await give(b, 30, keptGave); await done(a, b);
      await q(`UPDATE donors SET stage='lapsed' WHERE id=$1`, [a]); await behind(true); const g = await give(a, 80);
      await q(`UPDATE events_outbox SET payload = payload || '{"stage":"lapsed"}' WHERE org_id=$1 AND payload->>'giftId'=$2`, [ORG, g]);
      await merge(b, a); await behind(false); await settled(); const got = await has(b); ok(`§2 ${words}`, want.test(got) && /Again/.test(got), got); }
    // first monthly gift: both records' monthly gifts are looked at
    for (const [words, kept, want] of [["the kept person already gives monthly: not a first monthly gift", true, 0], ["neither gave monthly before: a first monthly gift", false, 1]]) {
      const { a, b } = await pair(), old = await give(b, 15, civilPlusDays(-40)); await done(a, b); if (kept) await q(`UPDATE gifts SET type='recurring' WHERE id=$1`, [old]);
      await behind(true); const g = await give(a, 25); await q(`UPDATE gifts SET type='recurring' WHERE id=$1`, [g]);
      await q(`UPDATE events_outbox SET payload = payload || '{"recurring":true}' WHERE org_id=$1 AND payload->>'giftId'=$2`, [ORG, g]);
      await merge(b, a); await behind(false); await settled(); const got = await has(b); ok(`§2 ${words}`, (got.match(/Monthly/g) || []).length === want, got); }
    // the draft a person is waiting on (To confirm) goes through the same place
    { const { a, b } = await pair(); await behind(true); const g = await give(a, 80); await merge(b, a);
      const [ev] = await q(`SELECT id FROM events_outbox WHERE org_id=$1 AND payload->>'giftId'=$2`, [ORG, g]), OUTBOX = require("../../server/shared/outbox"); let who = null;
      const JQ = require("../../server/jobs/jobQueue"); void JQ;
      OUTBOX.on("gift.recorded", "fix282Now", async p => { who = p; }); await OUTBOX.runNow(ev.id, "fix282Now"); await behind(false); await settled();
      ok("§2 now: a step run in the answer is handed the same person as the queued one", who && who.donorId === b && who.movedFrom === a && who.donorIds.join() === b, who && { donorId: who.donorId, movedFrom: who.movedFrom }); }
    // work that names people, not a gift
    { const { a, b } = await pair(), c = await person("Trish Lane"); await merge(b, a); await merge(c, b);
      const { peopleNow } = require("../../server/shared/outbox"), at = async ids => peopleNow && (await peopleNow({ orgId: ORG, donorIds: ids })).donorIds.join();
      const e = await person("Edna Lane"), f = await person("Fern Lane"), m = await merge(f, e); await api("POST", `/data-health/merges/${m}/undo`, tok, {});
      ok("§2 a change to people follows a merge of a merge, once each, and leaves out one that was undone", await at([a, b, c]) === c && await at([e, f]) === [e, f].join(), [await at([a, b, c]), await at([e, f])]); }
  } finally { await behind(false); await q(`DROP FUNCTION IF EXISTS ${HOLD}()`); }
}
module.exports = { run };
