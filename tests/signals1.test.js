// tests/signals1.test.js · SIGNALS-1. EVERY PRODUCT TELLS CORE WHAT IT NOTICED ABOUT A PERSON, WITH THE ROW ITSELF.
//
// Guards donor data: a signal that is missing, doubled, left behind by an erasure or an Undo, or saved without its row.
//
//   §1  each door writes exactly one signal, with the right facts, and no words a person typed
//   §2  the same thing told twice is one signal
//   §3  a write and its signal are saved together or not at all, at every door
//   §4  somebody who has died is left out of what an ask reads; merge moves signals and its Undo moves them back
//   §5  undoing an import removes its signals
//   §6  an erasure leaves none of theirs, and the one it writes names no one
//   §7  nothing else is accepted: a kind off the list, free text, a signal outside its row's transaction
//   §8  the person's timeline and Atlas's "What's new with ...?" say them in plain sentences, each opening its row
//
// PLANTED (before this suite was trusted): the signal in server/boot/helpers-3.js insertShift moved after its
// `together` (its own transaction) turns §3 "hours" red: the hours stay with no signal.
"use strict";
process.env.JWT_SECRET = process.env.JWT_SECRET || "local-test-secret";   // signs the survey link, as the server reads it
const { api, ok, q } = require("./helpers");
const { freshOrg, run, person, give, wait } = require("./fleet/lib/org");
const { dayOffset, testNow } = require("./clock");
const { withoutSignals } = require("./lib/signalsRefused");

const ORG = "org_fleet_signals1", ACCT = "acct_signals1";
const BASE = process.env.BASE || "http://localhost:5601";
const SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
const stripe = require("stripe")("sk_test_local");
const of = (personId, kind) => q(`SELECT * FROM person_signals WHERE org_id=$1 AND person_id=$2 AND ($3::text IS NULL OR kind=$3) ORDER BY created_at`, [ORG, personId, kind || null]);
const fire = async evt => {
  const payload = JSON.stringify(evt);
  const r = await fetch(BASE + "/stripe/webhook", { method: "POST", body: payload,
    headers: { "Content-Type": "application/json", "stripe-signature": stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET }) } });
  return r.status;
};

run(async () => {
  const tok = await freshOrg(ORG, "Signals One (test)");
  await q(`UPDATE orgs SET stripe_account_id=$2 WHERE id=$1`, [ORG, ACCT]);
  const today = dayOffset(0), U = `u_${ORG}`;
  const ana = await person(tok, "Ansel Quartermaine"), bea = await person(tok, "Bettina Holloway"), cy = await person(tok, "Cyrus Vandermeer");
  const ev = `ev_${ORG}`, sv = `sv_${ORG}`, lv = `lv_${ORG}`;
  await q(`INSERT INTO events (id,org_id,name,event_type,date,created_by,created_by_name) VALUES ($1,$2,'Spring Showcase','other',$3,'system:test','test')`, [ev, ORG, today]);
  await q(`INSERT INTO surveys (id,org_id,slug,title,mode,sections,created_by) VALUES ($1,$2,'sig-one','How was it?','named','[{"title":"One","questions":[{"id":"q1","type":"long","label":"Tell us"}]}]'::jsonb,'system:test')`, [sv, ORG]);
  await q(`INSERT INTO membership_levels (id,org_id,name,price,term,created_by,created_by_name) VALUES ($1,$2,'Friend',60,'12_months','system:test','test')`, [lv, ORG]);
  await q(`INSERT INTO campaigns (id,org_id,name,subject,body,status) VALUES ($1,$2,'Spring letter','Hello','Hi','sent')`, [`cm_${ORG}`, ORG]);

  // ── The doors. Each: what it does, whose signal, the kind, the facts it must carry, and the row it writes. ──
  const doors = (tag, who, mail) => {
    const plan = `sub_${tag}_${ORG}`, att = { id: null };
    return [
      ["a gift", "gift.recorded", { cents: 4000, date: today }, () => give(tok, who, { amount: 40, date: today }), `SELECT id FROM gifts WHERE org_id=$1 AND donor_id=$2`],
      ["a pledge", "pledge.made", { cents: 50000 }, () => api("POST", `/donors/${who}/pledges`, tok, { amount: 500, dueDate: dayOffset(60) }), `SELECT id FROM pledges WHERE org_id=$1 AND donor_id=$2`],
      ["hours", "shift.worked", { hundredths: 250, date: today }, () => api("POST", `/donors/${who}/volunteer-hours`, tok, { date: today, hours: 2.5, role: "Front desk" }), `SELECT id FROM volunteer_shifts WHERE org_id=$1 AND person_id=$2`],
      ["a call", "touch.logged", { type: "call", date: today }, () => api("POST", `/donors/${who}/interactions`, tok, { type: "call", note: "Asked about the marigold bed", date: today }), `SELECT id FROM interactions WHERE org_id=$1 AND donor_id=$2 AND type='call'`],
      ["a registration", "event.registered", { eventId: ev, places: 1, state: "registered" }, () => api("PATCH", `/events/${ev}/attendees/${att.id}`, tok, { status: "confirmed" }), `SELECT id FROM event_attendees WHERE org_id=$1 AND donor_id=$2 AND status='confirmed'`,
        async () => { await api("POST", `/events/${ev}/attendees`, tok, { donorIds: [who] }); att.id = (await q(`SELECT id FROM event_attendees WHERE event_id=$1 AND donor_id=$2`, [ev, who]))[0].id; }],
      ["a check-in", "event.attended", { eventId: ev, date: today }, () => api("POST", `/events/${ev}/check-in`, tok, { attendeeId: att.id }), `SELECT id FROM event_attendees WHERE org_id=$1 AND donor_id=$2 AND checked_in_at IS NOT NULL`],
      ["a declined card", "recurring.failed", { cents: 2500, monthly: true }, () => fire({ id: `evt_${tag}_${ORG}`, type: "invoice.payment_failed", account: ACCT, data: { object: {
        id: `in_${tag}_${ORG}`, object: "invoice", subscription: plan, subscription_details: { metadata: { org_id: ORG, donor_email: mail } }, amount_due: 2500, customer: `cus_${tag}`, attempt_count: 1, created: Math.floor(testNow() / 1000) } } }),
        `SELECT id FROM payment_recovery_events WHERE org_id=$1 AND donor_id=$2 AND type='payment_failed'`,
        () => q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,stripe_customer_id,amount,interval,status) VALUES ($1,$2,$3,$1,$4,25,'month','active')`, [plan, ORG, who, `cus_${tag}`])],
      ["an email opened", "email.opened", { opened: true, via: "appeal" }, () => fetch(BASE + `/track/cr_${tag}_${ORG}/open.gif`), `SELECT id FROM campaign_recipients WHERE org_id=$1 AND donor_id=$2 AND opened_at IS NOT NULL`,
        () => q(`INSERT INTO campaign_recipients (id,org_id,campaign_id,donor_id,email,sent_at) VALUES ($1,$2,$3,$4,'x@fleet.invalid',NOW())`, [`cr_${tag}_${ORG}`, ORG, `cm_${ORG}`, who])],
      ["a survey", "survey.answered", { surveyId: sv }, () => fetch(BASE + "/survey/org-fleet-signals1/sig-one", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ q1: "The marigold bed was lovely", t: require("../server/mail/surveyLinks").personalToken(sv, who) }) }), `SELECT id FROM survey_responses WHERE org_id=$1 AND donor_id=$2`],
      ["a lapsed membership", "membership.lapsed", { levelId: lv }, () => api("POST", "/memberships/run-sweep", tok, {}), `SELECT id FROM memberships WHERE org_id=$1 AND donor_id=$2 AND status='lapsed'`,
        () => q(`INSERT INTO memberships (id,org_id,donor_id,level_id,status,joined_on,starts_on,expires_on,created_by,created_by_name) VALUES ($1,$2,$3,$4,'grace',$5,$5,$6,'system:test','test')`, [`mb_${tag}_${ORG}`, ORG, who, lv, dayOffset(-500), dayOffset(-135)])],
    ];
  };

  // §1
  for (const [name, kind, facts, act, , before] of doors("a", ana, "ansel.quartermaine@fleet.invalid")) {
    if (before) await before();
    await act(); await wait(150);
    const rows = await of(ana, kind), f = rows[0] ? rows[0].facts : {};
    ok(`§1 ${name}: exactly one ${kind}, with its facts, its source row and who did it`, rows.length === 1 && Object.entries(facts).every(([k, v]) => f[k] === v)
      && !!rows[0].source_id && !!rows[0].created_by, rows.map(r => [r.facts, r.source_id, r.created_by]));
  }
  const g1 = (await of(ana, "gift.recorded"))[0].source_id;
  const put = await api("PUT", `/gifts/${g1}`, tok, { amount: 45 });
  const ch = await of(ana, "gift.changed");
  ok("§1 an edited gift: one gift.changed with both amounts", put.status === 200 && ch.length === 1 && ch[0].facts.what === "edited" && ch[0].facts.wasCents === 4000 && ch[0].facts.cents === 4500, ch.map(r => r.facts));
  await api("PUT", `/gifts/${g1}`, tok, { amount: 45 });
  ok("§1 saving it again unchanged tells nothing", (await of(ana, "gift.changed")).length === 1);
  const th = await api("PUT", `/gifts/${g1}`, tok, { thanked: true });
  const ts = await of(ana, "thanks.sent");
  ok("§1 thanked: one thanks.sent for that gift, by the person who pressed it", th.status === 200 && ts.length === 1 && ts[0].facts.giftId === g1 && ts[0].created_by === U, [th.body, ts]);
  const all = JSON.stringify(await of(ana));
  ok("§1 and no signal holds a word anybody typed", !/marigold|Front desk|Ansel|Quartermaine/i.test(all.replace(/"created_by_name":"[^"]*"/g, "")), all.slice(0, 600));

  // §2
  const again = { id: `evt_a_${ORG}`, type: "invoice.payment_failed", account: ACCT, data: { object: { id: `in_a_${ORG}`, object: "invoice", subscription: `sub_a_${ORG}`, subscription_details: { metadata: { org_id: ORG, donor_email: "ansel.quartermaine@fleet.invalid" } }, amount_due: 2500, customer: "cus_a", attempt_count: 1, created: Math.floor(testNow() / 1000) } } };
  await fire(again); await fetch(BASE + `/track/cr_a_${ORG}/open.gif`);
  const at = (await of(ana, "event.attended"))[0].source_id;
  await api("POST", `/events/${ev}/check-in`, tok, { attendeeId: at });
  for (const k of ["recurring.failed", "email.opened", "event.attended"]) ok(`§2 ${k} told again is still one signal`, (await of(ana, k)).length === 1);

  // §8: what she reads. Every signal on the timeline is a sentence with the row it opens, and Atlas says the same ones.
  const { refPath } = await import("../shared/itemLinks.js");
  const rel = await api("GET", `/donors/${ana}/relationship`, tok), sg = (rel.body && rel.body.signals) || [];
  const says = kind => sg.filter(x => x.kind === kind).map(x => x.sentence).join(" | ");
  ok("§8 the timeline: came, declined, thanked by name, opened, answered, lapsed", /^Came to Spring Showcase$/.test(says("event.attended")) && /^Card declined, \w+ \d+ \(\$25, a monthly gift\)$/.test(says("recurring.failed"))
    && /^Thanked by \S/.test(says("thanks.sent")) && says("email.opened") === 'Opened "Spring letter"' && says("survey.answered") === 'Answered the survey "How was it?"' && says("membership.lapsed") === "Friend membership lapsed", sg);
  ok("§8 each opens its row", sg.length >= 6 && sg.every(x => x.ref && refPath(x.ref)), sg.filter(x => !(x.ref && refPath(x.ref))));
  ok("§8 somebody who came is not also listed as signed up", !sg.some(x => x.kind === "event.registered"));
  const asked = await api("POST", "/atlas", tok, { text: "What's new with Ansel Quartermaine?" });
  const said8 = JSON.stringify(asked.body || {});
  const facts8 = (((asked.body || {}).request || {}).lines || (asked.body.request || {}).actions || []).map(l => l.answer).filter(Boolean).flatMap(x => x.facts || []);
  ok("§8 Atlas names the call, the check-in, the hours and the declined card", /Call logged/.test(said8) && /Came to Spring Showcase/.test(said8) && /Volunteered 2\.5 hours/.test(said8) && /Card declined/.test(said8), said8.slice(0, 900));
  ok("§8 and each line opens its row", facts8.length >= 6 && facts8.every(f => f.ref && refPath(f.ref)), facts8.map(f => [f.line, f.ref]));
  const none = await api("POST", "/atlas", tok, { text: "What's new with Cyrus Vandermeer?" });
  ok("§8 nothing new is said plainly", /Nothing new with Cyrus Vandermeer/.test(JSON.stringify(none.body || {})), none.body);

  // A check-in taken back is taken back everywhere.
  const [gst] = await q(`SELECT id FROM event_attendees WHERE org_id=$1 AND donor_id=$2`, [ORG, ana]);
  await api("POST", `/events/${ev}/check-in`, tok, { attendeeId: gst.id, undo: true });
  const rel2 = await api("GET", `/donors/${ana}/relationship`, tok);
  ok("§8 a check-in undone: no signal and no line says they came", (await of(ana, "event.attended")).length === 0 && !/Came to/.test(JSON.stringify(rel2.body.signals)), rel2.body.signals);
  await api("POST", `/events/${ev}/check-in`, tok, { attendeeId: gst.id });

  // §3: the database refuses every signal of one person. The row each door writes must not be there either.
  await withoutSignals(bea, async () => {
    for (const [name, kind, , act, row, before] of doors("b", bea, "bettina.holloway@fleet.invalid")) {
      if (before) await before();
      await Promise.resolve(act()).catch(() => {}); await wait(150);
      const left = await q(row, [ORG, bea]);
      ok(`§3 ${name}: its ${kind} refused, and nothing of it was saved`, left.length === 0 && (await of(bea, kind)).length === 0, left);
    }
  });

  // §4
  const SIG = require("../server/core/signals");
  const dead = await api("POST", `/donors/${bea}/deceased`, tok, { confirm: true });
  const d1 = await of(bea, "person.deceased");
  ok("§4 marked deceased: one person.deceased", dead.status === 200 && d1.length === 1 && d1[0].facts.deceased === true, [dead.body, d1]);
  await give(tok, bea, { amount: 12, date: today });
  const qq = (sql, p = []) => { let i = 0; return q(sql.replace(/\?/g, () => `$${++i}`), p); };
  const open = await SIG.recentSignals(ORG, { q: qq }), ask = await SIG.recentSignals(ORG, { q: qq, forAsk: true });
  ok("§4 what an ask reads leaves them out, and nobody else", open.some(s => s.personId === bea) && !ask.some(s => s.personId === bea) && ask.some(s => s.personId === ana));
  await give(tok, cy, { amount: 9, date: today });
  const had = (await of(cy)).map(r => r.id);
  const mg = await api("POST", "/data-health/merge", tok, { keptId: ana, mergedId: cy });
  const mine = (await of(ana)).map(r => r.id), pm = await of(ana, "people.merged");
  ok("§4 merged: the other record's signals are on the one kept, and one people.merged says so", mg.status === 201 && had.length > 0 && had.every(i => mine.includes(i)) && (await of(cy)).length === 0 && pm.length === 1,
    { status: mg.status, had, mine: mine.length, left: await of(cy), pm });
  const un = await api("POST", `/data-health/merges/${pm[0] && pm[0].facts.mergeId}/undo`, tok, {});
  ok("§4 and Undo puts them back", un.status === 200 && (await of(cy)).length === had.length && (await of(ana, "people.merged")).length === 0, un.body);

  // §5
  const imp = `imp_${ORG}`.replace(/[^A-Za-z0-9_]/g, "");
  const sheets = [{ name: "Gifts", grid: [["Name", "Email", "Amount", "Date"], ["Delphine Ashgrove", "delphine@fleet.invalid", "75", today], ["Ansel Quartermaine", "ansel.quartermaine@fleet.invalid", "15", today]] }];
  const im = await api("POST", "/sheet-import/commit", tok, { fileName: "gifts.csv", sheets, importId: imp });
  const told = await q(`SELECT person_id, kind, facts FROM person_signals WHERE org_id=$1 AND import_id=$2`, [ORG, imp]);
  const landed = told.filter(t => t.kind === "import.landed");
  ok("§5 a file of two gifts: a gift.recorded each, and one import.landed for each person", im.status === 201 && told.filter(t => t.kind === "gift.recorded").length === 2
    && landed.length === 2 && landed.some(l => l.facts.cents === 7500 && l.facts.gifts === 1), [im.status, im.body && im.body.error, told]);
  const before5 = (await of(ana)).length;
  const back = await api("POST", `/imports/${imp}/reverse`, tok, {});
  await wait(600);
  const left5 = await q(`SELECT kind FROM person_signals WHERE org_id=$1 AND import_id=$2`, [ORG, imp]);
  ok("§5 undone: none of the file's signals are left, and everything else stays", back.status < 300 && left5.length === 0 && (await of(ana)).length === before5 - 2, [back.status, left5]);

  // §6
  const er = await api("POST", `/donors/${ana}/erase`, tok, { confirm: "ERASE", planStays: true });
  await wait(600);
  const gone = await q(`SELECT * FROM person_signals WHERE org_id=$1 AND (person_id=$2 OR facts::text LIKE '%'||$2||'%')`, [ORG, ana]);
  const said = await q(`SELECT * FROM person_signals WHERE org_id=$1 AND kind='person.erased'`, [ORG]);
  ok("§6 erased: no signal of theirs is left", er.status === 200 && gone.length === 0, [er.body, gone]);
  require("../server/boot/signalReaders");
  const readBack = await require("../server/core/signals").signalsFor(ana);
  const theirPage = await api("GET", `/donors/${ana}/relationship`, tok);
  ok("§6 and none is read back from a row that stays (an event's count)", readBack.length === 0 && ((theirPage.body || {}).signals || []).length === 0, [readBack.map(s => s.kind), (theirPage.body || {}).signals]);
  ok("§6 and the one person.erased names no one", said.length === 1 && said[0].person_id === null && said[0].source_id === null && JSON.stringify(said[0].facts) === "{}" && !JSON.stringify(said[0]).includes(ana), said);

  // §7
  const D = require("../server/db/query");
  const refused = async (fn, re) => { try { await fn(); return false; } catch (e) { return re.test(e.message) || e.message; } };
  ok("§7 a kind that is not on the list is refused", await refused(() => D.withTransaction(c => SIG.signal(cy, "gift.imagined", {}, { id: "t" }, { on: c, sourceId: "x" })), /not on the list/) === true);
  ok("§7 words are refused as facts", await refused(() => D.withTransaction(c => SIG.signal(cy, "touch.logged", { type: "call", note: "a note" }, { id: "t" }, { on: c, sourceId: "x" })), /does not carry/) === true);
  ok("§7 a signal outside its row's transaction is refused", await refused(() => SIG.signal(cy, "touch.logged", { type: "call" }, { id: "t" }, { orgId: ORG, sourceId: "x" }), /transaction/) === true);
  await D.closePool?.();
});
