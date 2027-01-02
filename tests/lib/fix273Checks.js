// tests/lib/fix273Checks.js · FIX-273, the "late-…" parts of tests/fix113-late-payments.test.js. A MONTHLY GIFT "DID NOT
// ARRIVE" ONLY ON THE WORD OF A GOOD, WHOLE READ, AND THE STEP IS TAKEN BACK WHEN THE GIFT COMES IN.
//
// everySource, for each of the five companies: it can't be read while this month's gifts are due. Nobody is called late. It
// answers again: whoever paid meanwhile is left alone, and whoever really stopped gets one step. Their late gift closes it,
// a one-time gift of another amount doesn't, and a step somebody moved stays theirs.
// theRest: a payment Steward has seen, two months missed, two companies with one down, a read stopped at its page limit, a
// failure the company tells of, a connection that sends its own gifts, and the "stopped working" task.
//
// HOW IT GOES RED: docs/history/FIX-273.md has the count on main, and with each rule taken out.
"use strict";
const { testNow } = require("../clock");

module.exports = ({ ok, api, q, fresh, back }) => {
  const stepsOf = o => q(`SELECT t.id, d.name, t.closed_at IS NULL AS open, t.close_reason AS why, t.opened_on, t.next_step_label AS label FROM threads t JOIN donors d ON d.id=t.donor_id
                           WHERE t.org_id=$1 AND t.next_step_label LIKE '%did not arrive%' ORDER BY d.name, t.created_at`, [o.org]);
  const said = s => s.map(x => `${x.name}: ${x.open ? "open" : x.why}`);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const clock = o => api("POST", "/giving-sources/run-schedule", o.tok, {});   // the six-hourly job, for this organization
  const idOf = async (o, name) => (await q("SELECT id FROM donors WHERE org_id=$1 AND name=$2", [o.org, name]))[0].id;
  const railOf = async (o, name) => (await api("GET", `/donors/${await idOf(o, name)}/rail`, o.tok)).body;
  const monthly = (o, id, name, cents, days) => days.forEach(n => o.S.list.push(o.pay(`${id}${n}`, name, cents, back(n), "ok", { sub: `sub_${id}` })));
  const pays = (o, id, name, cents, n, is = "ok") => o.S.list.push(o.pay(`${id}${n}`, name, cents, back(n), is, { sub: `sub_${id}` }));

  async function everySource(key) {
    const o = await fresh(key, "late", { from: 30, seed: o => { monthly(o, "ada", "Ada Pell", 2500, [98, 67, 37]); monthly(o, "cy", "Cy Marlowe", 4000, [99, 68, 38]); monthly(o, "di", "Di Novak", 7000, [98, 68, 38]); } });
    await o.check(8);
    ok(`${key}: three people give monthly, and nobody is late yet`, (await q("SELECT COUNT(*)::int AS n FROM giving_recurring WHERE org_id=$1 AND status='active'", [o.org]))[0].n === 3 && !(await stepsOf(o)).length, said(await stepsOf(o)));

    // The key is refused. Ada pays; Cy and Di don't.
    pays(o, "ada", "Ada Pell", 2500, 6); o.S.down = 401;
    await clock(o); await clock(o); await api("POST", "/giving-recurring/sweep", o.tok, {});   // the job, twice, and the look by itself
    const [s] = await q("SELECT status FROM giving_sources WHERE id=$1", [o.src.id]);
    ok(`${key}: while it can't be read, nobody is said to be late`, s.status === "error" && !(await stepsOf(o)).length, [s, said(await stepsOf(o))]);
    const r1 = await railOf(o, "Ada Pell");
    ok(`${key}: the profile says it can't read the company, and since when, and not that a gift failed or is late`, r1.recurring && r1.recurring.cantRead && r1.recurring.cantRead.since === back(8) && !r1.recurring.failed && !r1.recurring.expected
      && /^Gives \$25 monthly through /.test(r1.recurring.sentence) && r1.rhythm.late === false, [r1.recurring, r1.rhythm]);

    // It answers again.
    o.S.down = 0; await clock(o); await clock(o);
    const on = await stepsOf(o);
    ok(`${key}: once it can be read, whoever really stopped gets one step, that day, and whoever paid gets none`, same(said(on), ["Cy Marlowe: open", "Di Novak: open"]) && on.every(x => x.opened_on === back(0)), on);
    const r2 = await railOf(o, "Cy Marlowe");
    ok(`${key}: the profile says the gift did not come in and the day it was expected, and not that a charge failed`, /did not come in$/.test(r2.recurring.sentence) && r2.recurring.failed === false && /^\d{4}-\d\d-\d\d$/.test(r2.recurring.expected || "") && !r2.recurring.cantRead, r2.recurring);

    // Di's step is moved to another day. A one-time gift, then both late gifts.
    await q("UPDATE threads SET due_date=$2 WHERE id=$1", [on.find(x => x.name === "Di Novak").id, back(-3)]);
    o.S.list.push(o.pay("once", "Cy Marlowe", 50000, back(1))); await o.check(0);
    ok(`${key}: a one-time gift of another amount closes nothing`, same(said(await stepsOf(o)), ["Cy Marlowe: open", "Di Novak: open"]), said(await stepsOf(o)));
    pays(o, "cy", "Cy Marlowe", 4000, 0); pays(o, "di", "Di Novak", 7000, 0); await o.check(0);
    ok(`${key}: the late gift closes the step, and the one somebody moved stays theirs`, same(said(await stepsOf(o)), ["Cy Marlowe: gift_arrived", "Di Novak: open"]), said(await stepsOf(o)));
    const [task] = await q("SELECT done, closed_reason FROM tasks WHERE thread_id=$1", [on.find(x => x.name === "Cy Marlowe").id]);
    const lines = await q("SELECT note AS notes FROM interactions WHERE org_id=$1 AND donor_id=$2 AND note LIKE '%closed this step%'", [o.org, await idOf(o, "Cy Marlowe")]);
    ok(`${key}: its task is done and the timeline says why, once`, task && Number(task.done) === 1 && task.closed_reason === "Closed when the gift came in" && lines.length === 1 && /^Cy's \$40 came in on [A-Z][a-z]{2} \d/.test(lines[0].notes), [task, lines]);
    await clock(o);
    ok(`${key}: nothing opens again`, (await stepsOf(o)).length === 2, said(await stepsOf(o)));
  }

  async function theRest() {
    // A payment Steward has seen: not cleared, an amount it can't read, and somebody else's, which excuses nobody.
    const w = await fresh("stripe", "lateseen", { from: 30, seed: w => { monthly(w, "eve", "Eve Tran", 5000, [98, 67, 37]); monthly(w, "flo", "Flo Prewitt", 6000, [98, 67, 37]); monthly(w, "gus", "Gus Reyes", 7000, [98, 67, 37]); } });
    await w.check(8);
    pays(w, "eve", "Eve Tran", 5000, 6, "pending"); pays(w, "flo", "Flo Prewitt", 6000, 6, "noamount");
    await clock(w);
    ok("seen, not cleared or not readable: no step for them, and one for whoever has no payment at all", same(said(await stepsOf(w)), ["Gus Reyes: open"]), said(await stepsOf(w)));

    // Typed by hand first, so the company's payment asks "Same gift?".
    const g = await fresh("stripe", "lateasked", { from: 30, seed: g => monthly(g, "hal", "Hal Ives", 5000, [98, 67, 37]) }); await g.check(8);
    await api("POST", `/donors/${await idOf(g, "Hal Ives")}/gifts`, g.tok, { amount: 50, date: back(6), idempotencyKey: "typed" });
    pays(g, "hal", "Hal Ives", 5000, 6); await clock(g);
    const [ask] = await q("SELECT id FROM gift_duplicate_questions WHERE org_id=$1 AND status='open'", [g.org]);
    ok("\"Same gift?\" is asked: no step while it waits", !!ask && !(await stepsOf(g)).length, [ask, said(await stepsOf(g))]);
    if (ask) await api("POST", `/giving-sources/duplicates/${ask.id}/same-gift`, g.tok, {});
    await clock(g);
    const [plan] = await q("SELECT status, last_gift_on FROM giving_recurring WHERE org_id=$1", [g.org]);
    ok("…and answered yes, this month is paid", plan.status === "active" && plan.last_gift_on === back(6) && !(await stepsOf(g)).length, [plan, said(await stepsOf(g))]);

    // Two months missed, then a payment: one step all along, and it closes.
    const two = await fresh("stripe", "latetwo", { from: 75, seed: o => monthly(o, "ida", "Ida Stone", 5000, [135, 105, 75]) });
    await two.check(38); const a = await stepsOf(two); await two.check(5); const b = await stepsOf(two);
    pays(two, "ida", "Ida Stone", 5000, 0); await two.check(0);
    ok("two months missed: one step, and a payment closes it", a.length === 1 && b.length === 1 && b[0].open && same(said(await stepsOf(two)), ["Ida Stone: gift_arrived"]), [said(a), said(b), said(await stepsOf(two))]);

    // Two companies, one down: the other is still judged.
    const both = await fresh("stripe", "latepair", { from: 30, seed: o => monthly(o, "jo", "Jo Tarr", 5000, [98, 67, 37]) }), { PROVIDERS } = require("../fix113/providers");
    await both.check(8);
    const other = (await api("POST", "/giving-sources", both.tok, { provider: "givebutter", credentials: PROVIDERS.givebutter.creds, defaultFundId: `ff_${both.org}` })).body.id;
    await q("INSERT INTO donors (id,org_id,name,created_by,created_by_name) VALUES ($1,$2,'Kit Lowe','system:test/fix273','test')", [both.org + "_kit", both.org]);
    await q(`INSERT INTO giving_recurring (id,org_id,source_id,donor_id,amount_cents,interval,last_gift_on,expected_next,status,provider,confidence) SELECT $1,$2,s.id,$4,3000,'month',$5,$6,'active',s.provider,'inferred' FROM giving_sources s WHERE s.id=$3`,
      [both.org + "_plan", both.org, other, both.org + "_kit", back(40), back(9)]);
    await q("UPDATE giving_sources SET status='error', last_error='refused', last_error_at=NOW(), last_synced_at=NOW()-INTERVAL '12 days', credentials_sealed=NULL WHERE id=$1", [other]);
    await clock(both);
    ok("two companies, one down: whoever gives through the one that answers is judged, and nobody else", same(said(await stepsOf(both)), ["Jo Tarr: open"]), said(await stepsOf(both)));
    await q("DELETE FROM giving_recurring WHERE source_id=$1", [other]);

    // A read that stopped at its page limit has not read everything.
    const lim = await fresh("zeffy", "latelimit", { from: 30, seed: o => monthly(o, "lou", "Lou Vance", 5000, [98, 67, 37]) });
    await lim.check(8);
    lim.S.gap = 1000; const cut = await lim.check(0), during = said(await stepsOf(lim)); lim.S.gap = 0; await lim.check(0); const rest = said(await stepsOf(lim)); await lim.check(0);
    ok("stopped at the page limit: nobody is late on its word, or on the rest of it, and the next whole read says who is", /Stopped after/.test(JSON.stringify(cut.notices)) && !during.length && !rest.length && same(said(await stepsOf(lim)), ["Lou Vance: open"]), [cut.notices, during, said(await stepsOf(lim))]);

    // One that sends its own gifts (FIX-111). Nothing is fetched, so its silence counts once it has sent something since.
    const c = await fresh("stripe", "latesent", { from: 30 }), own = c.org + "_own";
    await q(`INSERT INTO giving_sources (id,org_id,provider,display_name,status,config,created_by,created_by_name) VALUES ($1,$2,'custom-00f2730000000001','Parish Office','active',$3,'system:test/fix273','test')`, [own, c.org, JSON.stringify({ onAt: new Date(testNow()).toISOString() })]);
    await q("INSERT INTO source_addresses (id,org_id,source_id,token_hash,hint,created_by,created_by_name) VALUES ($1,$2,$1,$1,'x','system:test/fix273','test')", [own, c.org]);
    await q("INSERT INTO donors (id,org_id,name,created_by,created_by_name) VALUES ($1,$2,'Max Nye','system:test/fix273','test')", [c.org + "_max", c.org]);
    await q(`INSERT INTO giving_recurring (id,org_id,source_id,donor_id,amount_cents,interval,last_gift_on,expected_next,status,provider,confidence) SELECT $1,$2,s.id,$4,3000,'month',$5,$6,'active',s.provider,'inferred' FROM giving_sources s WHERE s.id=$3`,
      [c.org + "_plan", c.org, own, c.org + "_max", back(40), back(9)]);
    await clock(c); const silent = said(await stepsOf(c));
    const sent = state => q(`INSERT INTO source_messages (id,org_id,source_id,body,body_hash,state,received_at,created_by,created_by_name) VALUES ($1,$2,$3,'{}',$1,$4,NOW()-INTERVAL '1 day','system:test/fix273','test')`, [c.org + state, c.org, own, state]);
    await sent("done"); await q("UPDATE source_addresses SET stopped_at=NOW() WHERE id=$1", [own]); await clock(c); const stopped = said(await stepsOf(c));
    await q("UPDATE source_addresses SET stopped_at=NULL WHERE id=$1", [own]); await clock(c);
    ok("one that sends its own gifts: silent since the day, or its address stopped, says nothing; one that has sent since does", !silent.length && !stopped.length && same(said(await stepsOf(c)), ["Max Nye: open"]), [silent, stopped, said(await stepsOf(c))]);

    // "Stripe stopped working" closes when it works again, and one somebody changed stays.
    const t = await fresh("stripe", "latetask", { from: 30 });
    const tasks = async () => (await q("SELECT id, done, closed_reason AS why FROM tasks WHERE org_id=$1 AND title LIKE '%stopped working%' ORDER BY created_at", [t.org]));
    const round = async edit => { t.S.down = 401; await clock(t); await api("POST", "/connections/sweep", t.tok, {}); const now = (await tasks()).pop(); if (edit) await api("PATCH", `/tasks/${now.id}`, t.tok, { notes: "I rang them" }); t.S.down = 0; await clock(t); return (await tasks()).pop(); };
    const left = await round(false), kept = await round(true);
    ok("the \"stopped working\" task closes when it can be read again, and says so", left && Number(left.done) === 1 && left.why === "Closed when Stripe could be read again.", left);
    ok("…a second break is a task of its own, and one somebody wrote on stays open", kept && kept.id !== left.id && Number(kept.done) === 0, [left, kept]);
  }

  return { everySource, theRest };
};
