// tests/lib/fix283Checks.js · FIX-283. ONCE SOMEBODY IS ERASED, NOTHING SAVED AT THAT SAME MOMENT KEEPS ANYTHING ABOUT THEM, AND
// STEWARD NEVER SAYS IT WAS SAVED. Run by tests/trust2-erase.test.js, in the org that suite makes and empties. Made-up people only.
//
//   list       every table that names a person is on the list with its rule, and one that isn't turns this red
//   saves      every kind of save about one person: 410 with the one sentence, no table and no audit line holds the words
//   other way  the save first, then the erasure: it clears it
//   several    a press on three people: the two are saved, and the answer says one was left out
//   money      typed: refused. Online, monthly, another program's, a file's: kept without a word, and every total agrees
//   file       a file that names them, among others: it comes in whole, and keeps no word about them
//   blank      an erased record stays blank whichever way it is written, and can be blanked again
//
// The erasure is held at its last step by a trigger and a lock this file owns, never by luck. PLANTED: docs/history/FIX-283.md.
"use strict";
const crypto = require("crypto");
const H = require("../helpers");
const { hold } = require("./raceHold");
const EVERY = require("../../server/erasure/everyTable");
const { assertSurfacesAgree } = require("./surfacesAgree");
const { dayOffset } = require("../clock");
const REFUSAL = /^This person was erased on [A-Z][a-z]{2} \d{1,2}, \d{4}\. Nothing can be added to or sent from their record\.$/;
const LEFT_OUT = /\b1 person was erased and was left out\.$/;
const wait = ms => new Promise(r => setTimeout(r, ms));
const word = () => "zq" + crypto.randomBytes(6).toString("hex").replace(/[0-9]/g, d => "ghjkmnpqrs"[d]);

async function checks({ ok, api, q, tok, ORG, BASE, findAnywhere, totals }) {
  const today = dayOffset(0), HOLD = `erase-last:${ORG}`;
  const mk = async (name, extra = {}) => (await api("POST", "/donors", tok, { name, email: `${word()}@fx283.invalid`, ...extra })).body.id;
  const erase = id => api("POST", `/donors/${id}/erase`, tok, { confirm: "ERASE" });
  const inAudit = async w => (await q("SELECT action, request_path FROM fin_audit_log WHERE org_id=$1 AND to_jsonb(fin_audit_log.*)::text ILIKE $2", [ORG, `%${w}%`])).map(r => `${r.action} ${r.request_path || ""}`);
  const person = async id => (await q("SELECT * FROM donors WHERE id=$1", [id]))[0];
  const blankNow = d => d.name === "Erased person" && !d.email && !d.phone && !d.notes && !d.address && !d.about_them && (!d.tags || d.tags === "[]");

  // The last thing an erasure writes waits for this file's lock, in this org only.
  await q(`CREATE OR REPLACE FUNCTION fx283_hold() RETURNS TRIGGER AS $$ BEGIN PERFORM pg_advisory_xact_lock(hashtext('test-hold:erase-last:' || NEW.org_id)); RETURN NEW; END $$ LANGUAGE plpgsql`);
  await q("DROP TRIGGER IF EXISTS fx283_hold ON erasure_records");
  await q(`CREATE TRIGGER fx283_hold BEFORE INSERT ON erasure_records FOR EACH ROW WHEN (NEW.org_id = '${ORG}') EXECUTE FUNCTION fx283_hold()`);
  const { waiters, until } = require("./raceHold");
  // Erases `id`, and does `meanwhile` while that erasure is at its last step. What was sent then is answered after it is done.
  const during = async (id, meanwhile) => {
    const h = await hold(HOLD);
    try {
      const erasing = erase(id);
      if (!await until(() => waiters(q, h.key), 15000)) throw new Error("the erasure never reached its last step");
      const sent = meanwhile();
      await wait(1500);   // each save is under way: it has passed its first look, and is saving or waiting
      await h.release();
      const [er, out] = await Promise.all([erasing, Promise.all(sent)]);
      if (er.status !== 200) throw new Error(`the erasure answered ${er.status}`);
      return out;
    } finally { await h.release(); }
  };
  H.queueAutoDrain(false);
  try {
    // ── list ─────────────────────────────────────────────────────────────────
    const missing = await EVERY.missing(q);
    ok("FIX-283 list: every table that names a person is on the list, and the database follows it", missing.length === 0, missing);
    await q("CREATE TABLE fx283_made_up (id text, donor_id text, words text)");
    const red = await EVERY.missing(q);
    await q("DROP TABLE fx283_made_up");
    ok("FIX-283 list: a table nobody put on it is named", red.length === 1 && /^fx283_made_up /.test(red[0]), red);

    // ── saves, all about one person, all under way as the erasure ends ────────
    const p = await mk("Philippa Renwick-Oake"), other = await mk("Lionel Farthing"), w = Object.create(null);
    await q(`INSERT INTO calendar_events (id,org_id,owner_user_id,provider,provider_event_id,title,starts_at,ends_at,person_ids,created_by)
             VALUES ('cal_fx283',$1,'u_trust2','google','g_fx283','Budget review',NOW(),NOW(),ARRAY[$2],'system:test')`, [ORG, other]);
    const SAVES = {
      "contact details": m => ["PUT", `/donors/${p}`, { name: `${m} Renwick`, email: `${m}@fx283.invalid`, phone: "555-0142", address: `${m} Lane` }],
      "a tag": m => ["POST", "/donors/bulk-tag", { ids: [p], tag: m }],
      "a note": m => ["POST", `/donors/${p}/interactions`, { type: "note", note: `Spoke with ${m}`, date: today }],
      "a gift": m => ["POST", `/donors/${p}/gifts`, { amount: 25, date: today, notes: `From ${m}` }],
      "a task": m => ["POST", "/tasks", { title: `Call ${m}`, donorId: p, due: today }],
      "a pledge": m => ["POST", `/donors/${p}/pledges`, { amount: 100, dueDate: today, notes: `Pledge ${m}` }],
      "volunteer hours": m => ["POST", `/donors/${p}/volunteer-hours`, { date: today, hours: 2, note: `Shift ${m}`, role: m }],
      "a qualification": m => ["POST", `/donors/${p}/volunteer-qualifications`, { kind: "skill", name: m }],
      "about them": m => ["PATCH", `/donors/${p}/about-them`, { about: `About ${m}`, about_them: `About ${m}`, text: `About ${m}`, aboutThem: `About ${m}` }],
      "an email and phone": m => ["PATCH", `/donors/${p}/contact`, { email: `${m}@fx283.invalid`, phone: "555-0143" }],
      "an ask": m => ["POST", `/donors/${p}/opportunities`, { name: `Roof ${m}`, target_amount: 500, targetAmount: 500 }],
      "a planned gift": m => ["POST", `/donors/${p}/planned-gifts`, { type: "bequest", notes: `Will ${m}`, estimated_value: 500 }],
      "a conversation": m => ["POST", `/donors/${p}/conversations`, { touchKind: "call", line: `Said ${m}`, note: `Said ${m}`, date: today, nextStep: { skipped: true } }],
      "a plan paid by check": m => ["POST", `/donors/${p}/offline-plans`, { amount: 25, frequency: "monthly", startDate: today, start_date: today, note: `Plan ${m}`, notes: `Plan ${m}`, method: "check" }],
      "a meeting": m => ["PUT", "/calendar/events/cal_fx283", { personIds: [p], note: `Met ${m}` }],
    };
    const names = Object.keys(SAVES);
    const said = await during(p, () => names.map(n => { w[n] = word(); const [m, path, body] = SAVES[n](w[n]); return api(m, path, tok, body); }));
    await wait(700);   // an audit line is written after its answer
    for (const [i, n] of names.entries()) {
      ok(`FIX-283 saves: ${n} is answered with the one sentence`, said[i].status === 410 && REFUSAL.test(said[i].body.sentence || ""), { status: said[i].status, body: JSON.stringify(said[i].body).slice(0, 220) });
      const hits = [...await findAnywhere(w[n]), ...(await inAudit(w[n])).map(x => `audit log: ${x}`)];
      ok(`FIX-283 saves: ${n} is nowhere`, hits.length === 0, hits);
    }
    ok("FIX-283 saves: the record is as the erasure left it", blankNow(await person(p)), await person(p).then(d => [d.name, d.email, d.phone, d.tags]));
    const rows = (await q("SELECT (SELECT COUNT(*)::int FROM gifts WHERE donor_id=$1) AS gifts, (SELECT COUNT(*)::int FROM pledges WHERE donor_id=$1) AS pledges, (SELECT COUNT(*)::int FROM interactions WHERE donor_id=$1) AS lines, (SELECT COUNT(*)::int FROM tasks WHERE donor_id=$1 AND done=0) AS tasks", [p]))[0];
    ok("FIX-283 saves: no gift, pledge, line or open task is theirs", !rows.gifts && !rows.pledges && !rows.lines && !rows.tasks, rows);
    const [c] = await q("SELECT person_ids, title, starts_at IS NOT NULL AS timed FROM calendar_events WHERE id='cal_fx283'");
    ok("FIX-283 saves: the meeting is still on the calendar, and says only that somebody was erased", !!c && c.timed && c.title === "Meeting with somebody since erased", c);

    // ── the other way round ───────────────────────────────────────────────────
    const o = await mk("Leopold Strangways"), m2 = word();
    await q(`CREATE OR REPLACE FUNCTION fx283_slow() RETURNS TRIGGER AS $$ BEGIN PERFORM pg_sleep(1); RETURN NEW; END $$ LANGUAGE plpgsql`);
    await q("DROP TRIGGER IF EXISTS fx283_slow ON interactions");
    await q(`CREATE TRIGGER fx283_slow AFTER INSERT ON interactions FOR EACH ROW WHEN (NEW.org_id = '${ORG}') EXECUTE FUNCTION fx283_slow()`);
    const saving = api("POST", `/donors/${o}/interactions`, tok, { type: "note", note: `Lunch with ${m2}`, date: today });
    await until(async () => (await q("SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'PgSleep'"))[0].n > 0, 5000);
    const er2 = await erase(o); await saving;
    await q("DROP TRIGGER fx283_slow ON interactions"); await q("DROP FUNCTION fx283_slow()");
    await wait(300);
    ok("FIX-283 other way: a note saved first is cleared by the erasure", er2.status === 200 && (await findAnywhere(m2)).length === 0, await findAnywhere(m2));

    // ── several people ────────────────────────────────────────────────────────
    const three = [await mk("Agatha Penhallow"), await mk("Bertram Quayle"), await mk("Cressida Holt")], [a, b, gone] = three, tag = word();
    const grp = (await api("POST", "/groups", tok, { name: "Friday helpers", kind: "static" })).body.id;
    const PRESS = {
      "a tag": ["POST", "/donors/bulk-tag", { ids: three, tag }, r => r.tagged === 2 && r.changedIds.length === 2 && !r.changedIds.includes(gone) && LEFT_OUT.test(r.sentence) && /^Tagged 2 people/.test(r.sentence)],
      "a stage": ["PATCH", "/donors/bulk-stage", { ids: three, stage: "cultivate" }, r => r.updated === 2],
      "an owner": ["PATCH", "/donors/bulk-assign", { ids: three, assignedTo: "u_trust2" }, r => r.updated === 2],
      "a Wealth Score": ["POST", "/donors/bulk-wealth-score", { ids: three, score: 3 }, r => r.changed === 2 && /for 2 people\./.test(r.sentence) && LEFT_OUT.test(r.sentence)],
      "a touch": ["POST", "/touch-batches", { ids: three, touchKind: "call", title: `Invited ${tag}`, date: today }, r => r.people === 2 && LEFT_OUT.test(r.sentence)],
      "a group": ["POST", `/groups/${grp}/members`, { donorIds: three }, r => r.added === 2 && r.already === 0 && LEFT_OUT.test(r.sentence)],
      "a follow-up": ["POST", "/threads/plan", { donorIds: three, label: `Call about ${tag}`, due: today }, r => r.planned === 2 && LEFT_OUT.test(r.sentence)],
    };
    const press = Object.keys(PRESS);
    const got = await during(gone, () => press.map(n => api(PRESS[n][0], PRESS[n][1], tok, PRESS[n][2])));
    for (const [i, n] of press.entries()) {
      const r = got[i];
      ok(`FIX-283 several: ${n} is saved for the two, and the answer says one was left out`, r.status < 300 && r.body.erasedLeftOut === 1 && LEFT_OUT.test(r.body.erasedSentence || "") && PRESS[n][3](r.body), { status: r.status, body: JSON.stringify(r.body).slice(0, 260) });
    }
    const [pa, pb, pg] = [await person(a), await person(b), await person(gone)];
    ok("FIX-283 several: the two have the tag, the third is blank", pa.tags.includes(tag) && pb.tags.includes(tag) && blankNow(pg), [pa.tags, pb.tags, pg.tags]);
    const whole = await api("POST", "/donors/bulk-tag", tok, { ids: three, tag: word() });
    ok("FIX-283 several: a press on somebody erased before it is still refused whole", whole.status === 410 && REFUSAL.test(whole.body.sentence), whole.body);

    // ── a bank slip ───────────────────────────────────────────────────────────
    const stays = await mk("Thaddeus Corwin"), goes = await mk("Ursula Finchley"), slip = { paste: "Thaddeus Corwin\t61.00\tGeneral\nUrsula Finchley\t62.00\tGeneral", depositDate: today, slipTotal: "123" };
    const [dep] = await during(goes, () => [api("POST", "/deposits/commit", tok, slip)]), no = ((dep.body || {}).refused || [])[0] || {};
    const held = await q("SELECT donor_id, ROUND(amount*100)::int AS c FROM gifts WHERE org_id=$1 AND donor_id = ANY($2)", [ORG, [stays, goes]]);
    ok("FIX-283 slip: the line for somebody erased isn't saved, and is named by its place and amount", /^Line 2, \$62\.00, was not saved\. This person was erased on /.test(no.sentence || "") && held.length === 1 && held[0].donor_id === stays && held[0].c === 6100, { status: dep.status, body: JSON.stringify(dep.body).slice(0, 300), held });

    // ── money ─────────────────────────────────────────────────────────────────
    const ACCT = `acct_fx283_${word()}`, giver = `${word()}@fx283.invalid`, words = [word(), word(), word(), word()];
    await q("UPDATE orgs SET stripe_account_id=$1 WHERE id=$2", [ACCT, ORG]);
    const pays = (await api("POST", "/donors", tok, { name: "Winifred Applegarth", email: giver })).body.id;
    await api("POST", `/donors/${pays}/gifts`, tok, { amount: 40, date: dayOffset(-40), fundId: "fnd_t2_gen" });
    const key = (await api("POST", "/api-keys", tok, { name: "Another program", scopes: ["read:people", "write:gifts"] })).body.key;
    const before = await totals();
    const online = () => {
      const payload = JSON.stringify({ id: `evt_${word()}`, type: "payment_intent.succeeded", account: ACCT, data: { object: { id: `pi_${word()}`, amount_received: 1200, receipt_email: giver, metadata: { donor_name: `Winifred ${words[0]}` } } } });
      const sig = require("stripe")("sk_test_dummy").webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest" });
      return fetch(`${BASE}/stripe/webhook`, { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": sig }, body: payload }).then(r => ({ status: r.status }));
    };
    const program = () => fetch(`${BASE}/api/v1/gifts`, { method: "POST", headers: { "Content-Type": "application/json", "x-api-key": key }, body: JSON.stringify({ personId: pays, amount: 13, date: today, notes: `Sent by ${words[1]}`, paymentId: `x_${word()}` }) }).then(async r => ({ status: r.status, body: await r.json().catch(() => ({})) }));
    const row = (id, cents, extra) => {
      const cols = { id, org_id: ORG, donor_id: pays, amount: cents / 100, date: today, type: "cash", created_by: "system:stripe-webhook", created_by_name: "Stripe", ...extra }, k = Object.keys(cols);
      return q(`INSERT INTO gifts (${k}) VALUES (${k.map((_, i) => `$${i + 1}`)}) RETURNING id`, Object.values(cols)).then(r => ({ status: r.length === 1 ? 201 : 0 }), e => ({ status: 0, body: e.message }));
    };
    const res = await during(pays, () => [online(), program(),
      row("g_fx283_month", 1400, { stripe_payment_id: `pi_${word()}`, notes: `Monthly ${words[2]}` }),
      row("g_fx283_file", 1500, { created_by: "u_trust2", import_id: "imp_fx283", notes: `Line ${words[3]}` }),
      api("POST", `/donors/${pays}/gifts`, tok, { amount: 99, date: today, notes: "typed" })]);
    ok("FIX-283 money: an online gift, another program's, a monthly charge and a line of a file are all kept", res[0].status === 200 && res[1].status === 201 && res[2].status === 201 && res[3].status === 201, res.map(r => [r.status, JSON.stringify(r.body || "").slice(0, 160)]));
    ok("FIX-283 money: one typed for the same person is refused", res[4].status === 410 && REFUSAL.test(res[4].body.sentence), res[4].body);
    H.queueAutoDrain(true);
    await require("./drainQueue").drainQueue(q, { background: false }).catch(() => null);
    const kept = await q("SELECT ROUND(amount*100)::int AS c FROM gifts WHERE org_id=$1 AND donor_id=$2 ORDER BY 1", [ORG, pays]);
    ok("FIX-283 money: to the cent, the earlier gift and the four", kept.map(r => r.c).join() === "1200,1300,1400,1500,4000", kept);
    const sum = t => t.reduce((n, r) => n + Math.round(Number(r.total) * 100), 0);
    ok("FIX-283 money: the organization's total rose by exactly those four", sum(await totals()) - sum(before) === 5400, [sum(before), sum(await totals())]);
    for (const x of words) { const hits = await findAnywhere(x); ok("FIX-283 money: without a word of theirs", hits.length === 0 && !(await inAudit(x)).length, [hits, await inAudit(x)]); }
    ok("FIX-283 money: and the record is still blank", blankNow(await person(pays)), await person(pays).then(d => [d.name, d.email]));
    const agree = await assertSurfacesAgree(ORG, { token: tok, soft: true, label: "after gifts that landed with an erasure" });
    ok("FIX-283 money: every screen agrees", agree.ok !== false, (agree.diffs || agree.fresh || []).slice(0, 6));

    // ── a whole file ──────────────────────────────────────────────────────────
    const mail = `${word()}@fx283.invalid`, line = word(), lister = (await api("POST", "/donors", tok, { name: "Leopold Haversham", email: mail })).body.id;
    const [file] = await during(lister, () => [api("POST", "/donors/import-combined", tok, { donors: [{ name: "Leopold Haversham", email: mail, stage: "prospect" }, { name: "Marguerite Oakes", email: `${word()}@fx283.invalid`, stage: "prospect" }],
      gifts: [{ donorIndex: 0, amount: 17, date: dayOffset(-90), type: "cash", notes: `Line ${line}` }, { donorIndex: 1, amount: 18, date: dayOffset(-90), type: "cash" }, { donorIndex: 1, amount: 19, date: dayOffset(-91), type: "cash" }] })]);
    H.queueAutoDrain(true);
    await require("./drainQueue").drainQueue(q, { background: false }).catch(() => null);
    const inFile = await q("SELECT donor_id, ROUND(amount*100)::int AS c FROM gifts WHERE org_id=$1 AND date = ANY($2) ORDER BY 2", [ORG, [dayOffset(-90), dayOffset(-91)]]);
    ok("FIX-283 file: it comes in whole, every gift to the cent, one on the erased record", file.status === 200 && file.body.reconciliation.balanced === true && inFile.map(r => r.c).join() === "1700,1800,1900" && inFile[0].donor_id === lister, [file.status, JSON.stringify(file.body).slice(0, 300), inFile]);
    for (const x of [line, mail]) ok("FIX-283 file: and keeps no word about them", !(await findAnywhere(x)).length && !(await inAudit(x)).length, [x === line ? "the note" : "the email", await findAnywhere(x), await inAudit(x)]);
    ok("FIX-283 file: their record is still blank", blankNow(await person(lister)), await person(lister).then(d => [d.name, d.email, d.notes]));

    // ── blank ─────────────────────────────────────────────────────────────────
    await q("UPDATE donors SET name='Somebody Back', email='back@fx283.invalid', notes='x', stage='steward' WHERE id=$1", [p]);
    ok("FIX-283 blank: an erased record can't be written on", blankNow(await person(p)), await person(p).then(d => [d.name, d.email, d.notes]));
    await q("UPDATE donors SET name='Erased person', email='', notes='', phone='' WHERE id=$1", [p]);
    ok("FIX-283 blank: and can be blanked again", blankNow(await person(p)) && !!(await person(p)).erased_at, "");
  } finally {
    H.queueAutoDrain(true);
    await q("DROP TRIGGER IF EXISTS fx283_hold ON erasure_records").catch(() => {});
    await q("DROP FUNCTION IF EXISTS fx283_hold()").catch(() => {});
    await q("DROP TRIGGER IF EXISTS fx283_slow ON interactions").catch(() => {});
    await q("DROP FUNCTION IF EXISTS fx283_slow()").catch(() => {});
    await q("DROP TABLE IF EXISTS fx283_made_up").catch(() => {});
  }
}

module.exports = { checks };
