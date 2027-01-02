// tests/lib/fix273Checks.js · FIX-273, the "late-…" parts of tests/fix113-late-payments.test.js. A MONTHLY GIFT "DID NOT
// ARRIVE" ONLY ON THE WORD OF A GOOD, WHOLE READ, AND THE STEP IS TAKEN BACK WHEN THE GIFT COMES IN.
//
// everySource, for each of the five companies: it can't be read while this month's gifts are due. Nobody is called late. It
// answers again: whoever paid meanwhile is left alone, and whoever really stopped gets one step. Their late gift closes it,
// a one-time gift of another amount doesn't, and a step somebody moved stays theirs.
// theRest: a payment Steward has seen, two months missed, two companies with one down, a read stopped at its page limit, a
// failure the company tells of, a connection that sends its own gifts, and the "stopped working" task.
// held: what the separate review found (2027-01-02). Who an email about silence waits for, asked of heldBySilence itself, and Drift
// beside it: a gift from the company's own file, a payment that isn't a gift yet, half a read, a connection that sends its own
// gifts, a group of people who did give, two plans with one step, and a plan paused at the company.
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

  async function held() {
    const MISSED = require("../../server/core/missedStep"), DB = require("../../db"), by = "'system:test/fix273','test'"; let n = 0;
    // A journey began for this person two days ago. Everything on file was there by then.
    const mail = async (o, donor, key = "lapsed", event = null) => {
      const id = `cp_${o.org}_${n++}`;
      await q("DELETE FROM cultivation_plans WHERE org_id=$1", [o.org]); await q("UPDATE gifts SET created_at=date::timestamptz WHERE org_id=$1 AND created_by<>'system:late'", [o.org]);
      await q("INSERT INTO cultivation_plans (id,org_id,donor_id,template_name,applied_on,trigger_key,trigger_event,created_at) VALUES ($1,$2,$3,'T','2026-12-01',$4,$5,NOW()-INTERVAL '2 days')", [id, o.org, donor, key, event || `${key}:${donor}`]);
      const r = await MISSED.heldBySilence(DB.query, o.org, donor, id, "UTC"); return r ? r.why : "goes";
    };
    const person = (o, k, name, email = null) => q(`INSERT INTO donors (id,org_id,name,email,created_by,created_by_name) VALUES ($1,$2,$3,$4,${by})`, [`${o.org}_${k}`, o.org, name, email]).then(() => `${o.org}_${k}`);

    // Their gift came from the company's own file, and the connection matched it. The key is refused, and they give.
    const f = await fresh("givebutter", "heldfile", { from: 30 }), p = f.pay("fay1", "Fay Orr", 20000, back(370)); f.S.list.push(p);
    const fay = await person(f, "fay", "Fay Orr", p.email), typed = await person(f, "tia", "Tia Dunn");
    for (const [d, ext] of [[fay, p.id], [typed, null]]) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,external_id,created_by,created_by_name) VALUES ($1,$2,$3,200,$4,'cash',$5,${by})`, [`g_${d}`, f.org, d, back(370), ext]);
    await f.check(5); const [mark] = await q("SELECT giving_source_id AS via, also_external_ids AS ids FROM gifts WHERE donor_id=$1", [fay]), calm = await mail(f, fay);
    f.S.list.push(f.pay("fay2", "Fay Orr", 20000, back(2))); f.S.down = 401; await clock(f);
    const down = [await mail(f, fay), await mail(f, typed)];
    ok("a gift from the company's own file that the connection matched is a gift through it: the email waits, and goes to somebody who never gave there", !mark.via && !!mark.ids && calm === "goes" && same(down, ["source_wait", "goes"]), [mark, calm, down]);
    // Connected again since: what came in through the connection before is the same company's.
    const old = `${f.org}_old`; await q(`INSERT INTO giving_sources (id,org_id,provider,display_name,status,last_synced_at,created_by,created_by_name) VALUES ($1,$2,'givebutter','Before','disconnected',NOW(),${by})`, [old, f.org]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,external_id,giving_source_id,created_by,created_by_name) VALUES ($1,$2,$3,200,$4,'cash','givebutter:before',$5,${by})`, [`g2_${typed}`, f.org, typed, back(369), old]);
    const again = await mail(f, typed);
    ok("…and so is one that came in before the company was disconnected and connected again", again === "source_wait", again);

    // It answers, and the payment is there: not cleared, or can't be read. Cal has none.
    const w = await fresh("stripe", "heldseen", { from: 30 });
    for (const [k, name] of [["ann", "Ann Poe"], ["bob", "Bob Quay"], ["cal", "Cal Rudd"]]) w.S.list.push(w.pay(k + "1", name, 20000, back(28)));
    await w.check(20); w.S.list.push(w.pay("bob2", "Bob Quay", 9000, back(5), "noamount"), w.pay("ann2", "Ann Poe", 15000, back(4), "pending"), w.pay("new", "Dee Snow", 1000, back(1))); await clock(w);
    const seen = []; for (const x of ["Ann Poe", "Bob Quay", "Cal Rudd"]) seen.push(await mail(w, await idOf(w, x)));
    ok("a payment Steward has seen, of any amount, that hasn't cleared or can't be read: the email waits. Nobody else's does", same(seen, ["source_wait", "source_wait", "goes"]), seen);

    // The first read after an outage stops at its page limit, and the gift is in the rest.
    const h = await fresh("zeffy", "heldhalf", { from: 40, seed: o => o.S.list.push(o.pay("vic1", "Vic Ames", 20000, back(41))) }), vic = await idOf(h, "Vic Ames");
    h.S.list.push(h.pay("vic2", "Vic Ames", 20000, back(10))); h.S.gap = 1000; await h.check(0);
    const half = await mail(h, vic), look = (await MISSED.blind(DB.query, h.org, "UTC"))[0] || {}; await api("POST", "/giving-recurring/sweep", h.tok, {}); h.S.gap = 0; await h.check(0);
    ok("half a read is not a read: the email waits, counted from the last whole one, and the rest brings the gift in", half === "source_wait" && look.kind === "half" && look.since === back(40) && (await h.gifts("vic2")).length === 1, [half, look, await h.gifts("vic2")]);

    // One that sends its own gifts. Mo gave monthly through it until 65 days ago.
    for (const how of ["silent", "paused", "stopped", "unread", "heard"]) {
      const c = await fresh("stripe", "held" + how, { from: 30 }), own = `${c.org}_own`, mo = await person(c, "mo", "Mo Lind");
      await q(`INSERT INTO giving_sources (id,org_id,provider,display_name,status,config,created_by,created_by_name) VALUES ($1,$2,$3,'Parish Office','active',$4,${by})`,
        [own, c.org, `custom-00f27300000000${["silent", "paused", "stopped", "unread", "heard"].indexOf(how) + 10}`, JSON.stringify({ onAt: back(400) + "T00:00:00Z", ...(how === "paused" ? { paused: { byName: "Rosa", at: back(50) + "T12:00:00Z" } } : {}) })]);
      await q(`INSERT INTO source_addresses (id,org_id,source_id,token_hash,hint,stopped_at,created_by,created_by_name) VALUES ($1,$2,$1,$1,'x',$3,${by})`, [own, c.org, how === "stopped" ? back(50) + "T12:00:00Z" : null]);
      const message = (k, days, state) => q(`INSERT INTO source_messages (id,org_id,source_id,body,body_hash,state,received_at,created_by,created_by_name) VALUES ($1,$2,$3,'{}',$1,$4,$5,${by})`, [own + k, c.org, own, state, back(days) + "T12:00:00Z"]);
      await message("a", 52, "done");
      if (how === "paused") await message("b", 20, "new");
      if (how === "heard") await message("b", 0, "done");
      if (how === "unread") { await message("b", 20, "done"); await q(`INSERT INTO source_message_gifts (org_id,source_id,message_id,n,state,reason,problem,detail,created_by,created_by_name) VALUES ($1,$2,$3,0,'waiting','missing','missing:amount','{"field":"amount"}',${by})`, [c.org, own, own + "b"]); }
      for (const d of [215, 185, 155, 125, 95, 65]) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,external_id,giving_source_id,created_by,created_by_name) VALUES ($1,$2,$3,40,$4,'cash',$1,$5,${by})`, [`${mo}_${d}`, c.org, mo, back(d), own]);
      await q("UPDATE donors SET gift_count=6, total_giving=240, last_gift_date=$2 WHERE id=$1", [mo, back(65)]);
      const drift = (await api("GET", "/drift?all=1&includeMedium=1", c.tok)).body, quiet = drift.list.some(x => x.donorId === mo), line = (drift.unseen || []).map(l => l.words.join("")).join("|"), why = await mail(c, mo);
      const said = { silent: /^Parish Office hasn't sent anything since .*, so 1 person isn't judged\.$/, paused: /^Parish Office has been paused since .*, so 1 person/, stopped: /^Steward hasn't been able to read Parish Office since /, unread: /^Steward hasn't been able to read Parish Office since /, heard: /^$/ }[how];
      ok(`one that sends its own gifts, ${how}: ${how === "heard" ? "it has sent something since, so Drift calls Mo quiet and the email goes" : "Drift doesn't judge Mo and says why, and the email waits"}`, quiet === (how === "heard") && why === (how === "heard" ? "goes" : "source_wait") && said.test(line), { quiet, why, line });
    }

    // A group of people who did give, by a small amount, and one of people who never did.
    const g = await fresh("stripe", "heldgroup", { from: 30 }), hana = await idOf(g, "Hana Quill"), groups = {};
    g.S.down = 401; await clock(g);
    for (const [k, c] of Object.entries({ small: { field: "lifetime", op: "lte", value: 500 }, once: { field: "gift_count", op: "lte", value: 1 }, none: { field: "gift_count", op: "lte", value: 0 }, old: { field: "last_gift_date", op: "before", value: back(30) } })) {
      await q("INSERT INTO audiences (id,org_id,name,segment,kind,rules) VALUES ($1,$2,$1,'{}','dynamic',$3)", [`${g.org}_${k}`, g.org, JSON.stringify({ where: { match: "all", conditions: [c] } })]);
      groups[k] = await mail(g, hana, "joined_group", `joined_group:${g.org}_${k}:${hana}`);
    }
    ok("an email of a group who did give, a little or once, is never held. One of people who gave nothing, or not lately, is", same(groups, { small: "goes", once: "goes", none: "source_wait", old: "source_wait" }), groups);
    await q("DELETE FROM cultivation_plans WHERE org_id=$1", [g.org]); await q("DELETE FROM audiences WHERE org_id=$1", [g.org]);

    // Two plans of one person, both stopped, and one step. The first is paid.
    const t = await fresh("stripe", "heldtwo", { from: 30, seed: o => { monthly(o, "a", "Pat Noll", 2500, [98, 67, 37]); monthly(o, "b", "Pat Noll", 6000, [98, 67, 37]); } });
    await t.check(0); const first = await stepsOf(t), which = /\$25/.test((first[0] || {}).label) ? ["a", 2500, "$60"] : ["b", 6000, "$25"];
    pays(t, which[0], "Pat Noll", which[1], 0); await t.check(0); const then = await stepsOf(t); await t.check(0);
    ok("two plans missed, one step: when it closes, the other plan gets its own, once", first.length === 1 && same(said(then).sort(), ["Pat Noll: gift_arrived", "Pat Noll: open"]) && then.find(x => x.open).label.includes(which[2]) && (await stepsOf(t)).length === 2, [first, then]);

    // Paused at the company: nothing was charged, so nothing failed.
    const z = await fresh("stripe", "heldplan", { from: 30, seed: o => monthly(o, "sue", "Sue Tate", 5000, [98, 67, 37]) }); await z.check(8);
    await q("UPDATE giving_recurring SET status='missed', missed_for=expected_next, missed_told=TRUE, missed_charge=FALSE WHERE org_id=$1", [z.org]).catch(() => q("UPDATE giving_recurring SET status='missed', missed_for=expected_next, missed_told=TRUE WHERE org_id=$1", [z.org]));
    const rail = (await railOf(z, "Sue Tate")).recurring;
    ok("a plan paused or canceled at the company: the gift did not come in, on its day, and no charge failed", /did not come in$/.test(rail.sentence) && rail.failed === false && !!rail.expected, rail);
  }

  return { everySource, theRest, held };
};
