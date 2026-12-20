// tests/lib/fix70ThanksChecks.js · FIX-70 items 2 and 3, read by tests/thanks1-receipt-vs-thanks.test.js (§15 to §18)
// and tests/parity3-volunteers.test.js (§F70).
//
// §15 (fleet F2, Bug 3) the thank-you queue's dollars are one number: the list's headline, its sentence, Home's rail, the
//     Dashboard tile, and the figure they open. A draft whose first gift was thanked another way still waits for the
//     day's other gift. Red on main: that draft left the list, and the headline fell $40 short of the sentence.
// §16 (Bug 6) no draft thanks for a $0 gift: a refunded gift folded into a day's draft is not named. Red: "$25 and $0".
// §17 (Ada) thanking a gift closes its "send a thank-you" task and step at every door, and only Undo opens them again.
// §18 one gift thanked of a draft's two: the draft stays for the other, at every mark door.
// hours(): one hours thank-you per person, never 0 hours. Red: 27 and 25 hours for one check-in; "0 hours".
"use strict";
const crypto = require("crypto");

async function thanks70({ ok, api, q, ORG, tok, TODAY, dayOffset, ACT }) {
  const one = async (sql, a) => (await q(sql, a))[0] || {};
  const person = async name => {
    const r = await api("POST", "/donors", tok, { name, email: `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@fix70.invalid` });
    return r.body && (r.body.id || (r.body.donor && r.body.donor.id));
  };
  const gift = async (donor, body) => {
    const r = await api("POST", `/donors/${donor}/gifts`, tok, { idempotencyKey: crypto.randomUUID(), date: TODAY, type: "cash", payment_method: "check", ...body });
    return r.body && (r.body.gift ? r.body.gift.id : r.body.id);
  };
  const queue = async () => (await api("GET", "/thank-yous", tok)).body || {};
  const draftFor = (Q, donor) => (Q.drafts || []).filter(d => d.donorId === donor);
  const thanked = async id => !!(await one(`SELECT thanked_at FROM gifts WHERE id=$1`, [id])).thanked_at;
  const toC = v => Math.round(Number(v) * 100);

  // ── §15 one number ────────────────────────────────────────────────────────
  const same = async label => {
    const Q = await queue();
    const cards = ((await api("GET", "/home/cards", tok)).body || {}).thankYous || {};
    const src = (Q.backlog || {}).source || {};
    const F = (await api("GET", `/figures/${src.key}/rows?${new URLSearchParams({ ...src.params, measure: "sum" })}`, tok)).body || {};
    const words = /\(\$([\d,]+(?:\.\d{2})?)\)/.exec((Q.backlog || {}).sentence || "");
    const want = (Q.backlog || {}).cents;
    ok(`§15 ${label}: the headline, its sentence, Home's rail and the rows they open are the same dollars, to the cent`,
      want > 0 && Q.cents === want && cards.cents === want && toC(F.value) === want && (!words || toC(words[1].replace(/,/g, "")) === want),
      { headline: Q.cents, backlog: want, rail: cards.cents, figure: F.value, words: words && words[0] });
    ok(`§15 ${label}: the same gifts too`, Q.gifts === Q.backlog.n && cards.n === Q.backlog.n, { headline: Q.gifts, backlog: Q.backlog.n, rail: cards.n });
    const tile = ((((await api("GET", "/dashboards/people", tok)).body || {}).metrics) || []).find(m => m.key === "giftsNotYetThanked") || {};
    const worth = (tile.also || []).find(a => a.key === "worth") || {};
    ok(`§15 ${label}: the Dashboard tile says the same gifts and the same dollars`, tile.value === Q.backlog.n && toC(worth.value) === want, { tile: tile.value, worth: worth.value, want, n: Q.backlog.n });
    const atlas = (await api("POST", "/ask", tok, { text: "How many gifts are waiting to be thanked?" })).body || {};
    const said = new RegExp(`\\b${Q.backlog.n} gifts? \\(\\$([\\d,]+(?:\\.\\d{2})?)\\) (?:is|are) waiting to be thanked`).exec(JSON.stringify(atlas));
    ok(`§15 ${label}: and Atlas answers them`, !!said && toC(said[1].replace(/,/g, "")) === want, { want, atlas: JSON.stringify(atlas).slice(0, 400) });
    const listed = (Q.drafts || []).reduce((n, d) => n + 1 + (d.alsoGifts || []).length, 0);
    ok(`§15 ${label}: the drafts listed name exactly the waiting gifts that have a draft`, listed === Q.backlog.drafted, { listed, drafted: Q.backlog.drafted });
    ok(`§15 ${label}: no draft names $0`, (Q.drafts || []).every(d => !/\$0(?![\d.,]*[1-9])/.test(d.body)), (Q.drafts || []).filter(d => /\$0(?![\d.,]*[1-9])/.test(d.body)).map(d => d.body));
    return Q;
  };
  const [fund] = await q(`SELECT id FROM fin_funds WHERE org_id=$1 LIMIT 1`, [ORG]);
  const TES = await person("Tessaly Brandreth");
  const g100 = await gift(TES, { amount: 100 }), g40 = await gift(TES, { amount: 40 });
  let Q = await same("a person's two gifts of one day");
  ok("§15 fixture: one draft thanks for $100 and $40", draftFor(Q, TES).length === 1 && /\$100 and \$40|\$40 and \$100/.test(draftFor(Q, TES)[0].body), draftFor(Q, TES));
  // her $100 is thanked on the gift form; the $40 still waits
  const put = await api("PUT", `/gifts/${g100}`, tok, { thanked: true });
  Q = await same("the first gift is thanked on its form");
  const left = draftFor(Q, TES);
  ok("§15 the draft stays for the $40 that still waits, and no longer thanks for the $100", put.status === 200 && left.length === 1
    && /your gift of \$40\b/.test(left[0].body) && !/\$100/.test(left[0].body) && left[0].giftId === g40 && left[0].amount === 40, { put: put.status, left });

  // ── §16 nothing thanks for $0, and the fund is the gift's ─────────────────
  const COR = await person("Corwin Applemarsh");
  const g25 = await gift(COR, { amount: 25 }), g60 = await gift(COR, { amount: 60 });
  const rf = await api("POST", `/gifts/${g60}/refund`, tok, { amount: 60, reason: "Paid twice", idempotencyKey: crypto.randomUUID() });
  if (!(await one(`SELECT refunded_in_full AS f FROM gifts WHERE id=$1`, [g60])).f) {
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,refund_of,created_by,created_by_name) VALUES ($1,$2,$3,-60,$4,'cash',$5,$6,$7)`, [`g70rf_${g60}`, ORG, COR, TODAY, g60, ...ACT]);
    await q(`UPDATE gifts SET refunded_in_full = true WHERE id=$1`, [g60]);
  }
  Q = await same("one of two gifts was refunded in full");
  const co = draftFor(Q, COR);
  ok("§16 the draft thanks for the $25 alone, as one gift", co.length === 1 && /your gift of \$25\b/.test(co[0].body) && !/\$0|\$60|Each one/.test(co[0].body), { refund: rf.status, co });
  const g15 = await gift(COR, { amount: 15 });
  const stored = await one(`SELECT body FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2 AND sent_at IS NULL`, [ORG, COR]);
  ok("§16 a third gift that day: the words written down name the gifts still held, never the refunded one", !!g15 && /\$25 and \$15/.test(stored.body || "") && !/\$60|\$0/.test(stored.body || ""), stored);
  if (fund) {
    const FUN = await person("Fenwright Oakes");
    await gift(FUN, { amount: 33, fund_id: fund.id });
    ok("§16 a draft row carries its gift's fund", !!(draftFor(await queue(), FUN)[0] || {}).fundName, draftFor(await queue(), FUN)[0]);
  }

  // ── §17 Ada: the gift's thanks and its task close each other, at every door ─
  const doors = {
    "the gift form's Thanked box": { go: g => api("PUT", `/gifts/${g}`, tok, { thanked: true }), back: g => api("PUT", `/gifts/${g}`, tok, { thanked: false }) },
    "Acknowledgments' Mark thanked": { go: g => api("POST", "/acknowledgments/mark", tok, { giftIds: [g], via: "email" }), back: g => api("POST", `/gifts/${g}/not-thanked`, tok, {}) },
    "I sent it": { go: async g => api("POST", `/thank-yous/${(await one(`SELECT id FROM thank_you_drafts WHERE gift_id=$1`, [g])).id}/sent`, tok, {}),
      back: async g => api("POST", `/thank-yous/${(await one(`SELECT id FROM thank_you_drafts WHERE gift_id=$1`, [g])).id}/unsent`, tok, {}) },
    "Mark called on Home": { go: g => api("POST", `/gifts/${g}/thank-call`, tok, {}), back: g => api("POST", `/gifts/${g}/not-thanked`, tok, {}) },
    "Atlas's approval": { go: async g => api("POST", `/agent/waiting/thank_you/${(await one(`SELECT id FROM thank_you_drafts WHERE gift_id=$1`, [g])).id}/approve`, tok, {}), back: g => api("POST", `/gifts/${g}/not-thanked`, tok, {}) },
  };
  const names = ["Adaline Prewitt", "Barnaby Tuckfield", "Clementia Rudd", "Dorothea Vance", "Everard Quillon"];
  let i = 0;
  for (const [door, D] of Object.entries(doors)) {
    const who = await person(names[i++]);
    const g = await gift(who, { amount: 70 + i });
    const tid = `t_f70_${i}`, other = `t_f70_other_${i}`, due = dayOffset(-23, TODAY);
    // the workflow's own "Send a thank-you" task for this gift, overdue, and a task of hers that is not about the thanks
    await q(`INSERT INTO tasks (id,org_id,title,due,priority,type,done,donor_id,thanks_gift_id,source_gift_id,created_by,created_by_name) VALUES ($1,$2,'Send a personal thank-you',$3,'high','donor',0,$4,$5,$5,$6,$7)`, [tid, ORG, due, who, g, ...ACT]);
    await q(`INSERT INTO tasks (id,org_id,title,due,priority,type,done,donor_id,source_gift_id,created_by,created_by_name) VALUES ($1,$2,'Ask about the match form',$3,'high','donor',0,$4,$5,$6,$7)`, [other, ORG, due, who, g, ...ACT]);
    const open = async () => ({ task: (await one(`SELECT done FROM tasks WHERE id=$1`, [tid])).done === 0, other: (await one(`SELECT done FROM tasks WHERE id=$1`, [other])).done === 0,
      step: !!(await one(`SELECT id FROM threads WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL AND next_step_type IN ('thank','thank_you_note')`, [ORG, who])).id });
    const at0 = await open();
    const r = await D.go(g), at1 = await open();
    ok(`§17 ${door}: the gift is thanked, and its thank-you task and step are closed; her other task is not`, r.status < 300 && (await thanked(g)) && at0.task && at0.step && !at1.task && !at1.step && at1.other, { status: r.status, body: r.status < 300 ? undefined : r.body, at0, at1 });
    const b = await D.back(g), at2 = await open();
    ok(`§17 ${door}, undone: the gift waits, and both are open again`, b.status < 300 && !(await thanked(g)) && at2.task && at2.step && at2.other, { status: b.status, at2 });
  }
  // a receipt is not a thank-you: it closes nothing
  const REC = await person("Florian Westgarth"), gR = await gift(REC, { amount: 81 });
  await q(`INSERT INTO tasks (id,org_id,title,due,priority,type,done,donor_id,thanks_gift_id,source_gift_id,created_by,created_by_name) VALUES ('t_f70_rec',$1,'Send a personal thank-you',$2,'high','donor',0,$3,$4,$4,$5,$6)`, [ORG, TODAY, REC, gR, ...ACT]);
  await api("POST", `/gifts/${gR}/receipt`, tok, { send: false });
  ok("§17 a receipt closes neither", (await one(`SELECT done FROM tasks WHERE id='t_f70_rec'`)).done === 0 && !(await thanked(gR)));
  // a task she finished herself is not opened by the gift's Undo
  await q(`UPDATE tasks SET done=1, completed_by_name='Odessa Vantreight' WHERE id='t_f70_rec'`);
  await api("PUT", `/gifts/${gR}`, tok, { thanked: true }); await api("PUT", `/gifts/${gR}`, tok, { thanked: false });
  ok("§17 a task she had finished herself stays finished when the gift's thanks is taken back", (await one(`SELECT done FROM tasks WHERE id='t_f70_rec'`)).done === 1);
  // rows from before this build: the gift is thanked and its task still open
  const OLD = await person("Gideon Larkmoor"), gO = await gift(OLD, { amount: 82 });
  await q(`UPDATE gifts SET thanked_at=NOW() WHERE id=$1`, [gO]);
  await q(`INSERT INTO tasks (id,org_id,title,due,priority,type,done,donor_id,thanks_gift_id,source_gift_id,created_by,created_by_name,created_at) VALUES ('t_f70_old',$1,'Send a personal thank-you',$2,'high','donor',0,$3,$4,$4,$5,$6,NOW() - INTERVAL '25 days')`, [ORG, dayOffset(-23, TODAY), OLD, gO, ...ACT]);
  let settled = null;
  try { settled = await require("../../server/thanks/giftCloses").settleStale(ORG); } catch (e) { settled = e.message; }
  const oldT = await one(`SELECT done, closed_reason FROM tasks WHERE id='t_f70_old'`);
  const oldS = await one(`SELECT closed_at, (SELECT done FROM tasks k WHERE k.thread_id = threads.id) AS task FROM threads WHERE org_id=$1 AND donor_id=$2`, [ORG, OLD]);
  ok("§17 a task left open from before closes with the reason in words, and so does the step", oldT.done === 1 && /thanked/.test(oldT.closed_reason || "") && !!oldS.closed_at && oldS.task === 1, { settled, oldT, oldS });
  // one she opens again herself afterwards stays open
  await q(`UPDATE tasks SET done=0, closed_reason=NULL, updated_at=NOW() WHERE id='t_f70_old'`);
  try { await require("../../server/thanks/giftCloses").settleStale(ORG); } catch { /* red on main */ }
  ok("§17 …and one she opens again is hers", (await one(`SELECT done FROM tasks WHERE id='t_f70_old'`)).done === 0);

  // ── §18 one of a draft's two gifts is thanked ─────────────────────────────
  const HES = await person("Hesper Dalloway");
  const gH1 = await gift(HES, { amount: 100 }), gH2 = await gift(HES, { amount: 41 });
  await api("POST", "/acknowledgments/mark", tok, { giftIds: [gH1], via: "phone" });
  Q = await same("one of a draft's two gifts marked thanked on Acknowledgments");
  const hq = draftFor(Q, HES), step = await one(`SELECT id FROM threads WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL`, [ORG, HES]);
  ok("§18 its draft stays for the other gift, and so does the step", hq.length === 1 && hq[0].giftId === gH2 && /your gift of \$41\b/.test(hq[0].body) && !!step.id, { hq, step });
  const both = await api("POST", `/thank-yous/${hq[0] && hq[0].id}/sent`, tok, {});
  ok("§18 sending it thanks the other gift, and Undo leaves the first one thanked", both.status === 200 && (await thanked(gH2))
    && (await api("POST", `/thank-yous/${hq[0] && hq[0].id}/unsent`, tok, {})).status === 200 && !(await thanked(gH2)) && (await thanked(gH1)));
  // Mark all sent, and that batch's Undo: the same two, over every ready draft
  const ALL = await person("Isolde Marchbank"), gA = await gift(ALL, { amount: 83 });
  const allOpen = async () => ({ thanked: await thanked(gA), step: !!(await one(`SELECT id FROM threads WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL AND next_step_type IN ('thank','thank_you_note')`, [ORG, ALL])).id });
  await q(`UPDATE thank_you_drafts SET opened_at=NOW() WHERE org_id=$1 AND sent_at IS NULL`, [ORG]);
  const a0 = await allOpen(), ma = await api("POST", "/thank-yous/mark-all-sent", tok, {}), a1 = await allOpen();
  const mu = await api("POST", ((ma.body || {}).undo || {}).path || "/none", tok, {}), a2 = await allOpen();
  ok("§18 Mark all sent closes the step with the gift, and the batch's Undo opens both", a0.step && !a0.thanked && ma.status === 200 && a1.thanked && !a1.step && mu.status === 200 && !a2.thanked && a2.step, { ma: ma.body, mu: mu.body, a0, a1, a2 });
}

// One hours thank-you per person, at whatever number is true, and none for 0 hours.
async function hours({ ok, api, q, ORG, tok, today, day1 }) {
  const one = async (sql, a) => (await q(sql, a))[0] || {};
  const RUN = crypto.randomBytes(3).toString("hex");
  const W = ["system:test/fix70", "FIX-70 test"];
  const vol = async (n, name) => { const id = `v70${n}_${RUN}`; await q(`INSERT INTO donors (id,org_id,name,email,kind,person_types,created_by,created_by_name) VALUES ($1,$2,$3,$4,'individual','["volunteer"]'::jsonb,$5,$6)`, [id, ORG, name, `${id}@fix70.example.org`, ...W]); return id; };
  await q(`INSERT INTO volunteer_opportunities (id,org_id,name,slug,created_by,created_by_name) VALUES ($1,$2,'Pantry line',$1,$3,$4)`, [`o70_${RUN}`, ORG, ...W]);
  let k = 0;
  const shift = async (who, date) => { const s = `s70${++k}_${RUN}`, su = `su70${k}_${RUN}`;
    await q(`INSERT INTO volunteer_slots (id,org_id,opportunity_id,date,start_time,end_time,capacity,created_by,created_by_name) VALUES ($1,$2,$3,$4,'09:00','12:00',5,$5,$6)`, [s, ORG, `o70_${RUN}`, date, ...W]);
    await q(`INSERT INTO volunteer_signups (id,org_id,slot_id,person_id,status,created_by,created_by_name) VALUES ($1,$2,$3,$4,'confirmed',$5,$6)`, [su, ORG, s, who, ...W]); return su; };
  const logged = (who, h) => q(`INSERT INTO volunteer_shifts (id,org_id,person_id,date,hours,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [`vs70${++k}_${RUN}`, ORG, who, today, h, ...W]);
  const checkin = (signupId, more = {}) => api("POST", "/volunteer-hub/checkin", tok, { signupId, ...more });
  // every place that lists a waiting hours draft for one person
  const waiting = async who => [...(((await api("GET", "/milestone-drafts", tok)).body || []).filter ? (await api("GET", "/milestone-drafts", tok)).body : ((await api("GET", "/milestone-drafts", tok)).body || {}).drafts || []).filter(d => (d.donor_id || d.donorId) === who && /hours/.test(d.body)),
    ...(((await api("GET", "/volunteer-hub/drafts", tok)).body || {}).drafts || []).filter(d => d.personId === who)];
  const texts = async who => [...new Map((await waiting(who)).map(d => [d.id, d.body])).values()];

  // 24 hours, then a 3-hour shift: 27 in all, across the 25-hour milestone
  const a = await vol(1, "Marisol Tennant"); await logged(a, 24);
  const c = await checkin(await shift(a, today));
  const t1 = await texts(a);
  ok("§F70 crossing 25 hours at a check-in leaves one hours thank-you, with one number", c.status === 200 && t1.length === 1 && !/\b0 hours/.test(t1[0]), { status: c.status, t1 });
  ok("§F70 …and one row waits, not two", (await one(`SELECT COUNT(*)::int AS n FROM milestone_drafts WHERE org_id=$1 AND donor_id=$2 AND status='pending_review'`, [ORG, a])).n === 1);
  // checked in again: the person's one thank-you has today's number
  await checkin(await shift(a, today));
  const t2 = await texts(a);
  ok("§F70 a second check-in: still one, naming 30 hours", t2.length === 1 && /\b30 hours/.test(t2[0]), t2);

  // checked in the day before the shift: no hours are served yet
  const b = await vol(2, "Nathaniel Orchard");
  const e = await checkin(await shift(b, day1), { forShiftDate: true });
  const t3 = await texts(b);
  ok("§F70 checked in before the shift's day: no thank-you for 0 hours, and the message does not promise one", e.status === 200 && t3.length === 0 && !/A thank-you is drafted/.test((e.body || {}).message || ""), { status: e.status, body: e.body, t3 });

  // rows stored before this build: 0 hours, and two numbers for one person
  const z = await vol(3, "Ottoline Fairweather");
  const old = (id, key, source, body, at) => q(`INSERT INTO milestone_drafts (id,org_id,donor_id,milestone_key,subject,body,status,source,created_by,created_by_name,created_at) VALUES ($1,$2,$3,$4,'Thank you',$5,'pending_review',$6,$7,$8,NOW() - $9::interval)`, [id, ORG, z, key, body, source, ...W, at]);
  await old(`m70a_${RUN}`, "volunteer_hours_25", null, "You have now given 25 hours to us.", "3 days");
  await old(`m70b_${RUN}`, `vol:thanks:x70_${RUN}`, "volunteer_thanks", "Thank you for the 27 hours you have given us this year.", "2 days");
  await old(`m70c_${RUN}`, `vol:thanks:y70_${RUN}`, "volunteer_thanks", "Thank you for the 0 hours you have given us this year.", "1 day");
  const t4 = await texts(z);
  ok("§F70 drafts stored before: the 0-hour one is never listed, and one number is", t4.length === 1 && /27 hours/.test(t4[0]), t4);
  const s0 = await api("POST", "/volunteer-hub/drafts/send", tok, { ids: [`m70c_${RUN}`] });
  ok("§F70 a 0-hour draft asked for by id is refused", s0.status === 409 && (await one(`SELECT status FROM milestone_drafts WHERE id=$1`, [`m70c_${RUN}`])).status !== "sent", { status: s0.status, body: s0.body });
  const s1 = await api("POST", `/milestone-drafts/m70a_${RUN}/send`, tok, { confirm: true });
  ok("§F70 …and so is the older number", s1.status >= 400 && (await one(`SELECT status FROM milestone_drafts WHERE id=$1`, [`m70a_${RUN}`])).status !== "sent", { status: s1.status, body: s1.body });
  // a milestone draft whose person has given nothing: "$0" is never listed
  const n = await vol(4, "Percival Stroud");
  await q(`INSERT INTO milestone_drafts (id,org_id,donor_id,milestone_key,subject,body,status,created_by,created_by_name) VALUES ($1,$2,$3,'crossed_1000','Thank you','Your giving has now reached {{total_giving}}. Thank you.','pending_review',$4,$5)`, [`m70d_${RUN}`, ORG, n, ...W]);
  const M = (await api("GET", "/milestone-drafts", tok)).body, list = Array.isArray(M) ? M : (M || {}).drafts || [];
  ok("§F70 a milestone thanking for $0 is never listed", !list.some(d => d.id === `m70d_${RUN}`), list.filter(d => d.id === `m70d_${RUN}`).map(d => d.body));
}

module.exports = { thanks70, hours };
