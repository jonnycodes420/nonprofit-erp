// tests/lib/fix242AfterMeeting.js · FIX-242, called by tests/gifts1-money.test.js §6.
//
// A PLEDGE OR GIFT CONFIRMED AFTER A MEETING IS SAVED ONCE, OR SHE IS TOLD IT ISN'T SAVED YET.
//
// One press of Save after a meeting is up to three saves. Each case here cuts it off between two of them, presses again,
// and counts the pledges, payments, gifts, books lines and notes, beside the sentence on screen.
//
// RED ON MAIN (all seen): the pledge's or gift's own request fails once and Save again is refused, so the money is lost;
// the note's answer is lost and the money is never sent; the same note twice at once makes two; a note rewritten after a
// confirmation records the new amount; a stop between a pledge and its payments leaves a pledge with none.
//
// HOW IT GOES RED (planted, seen red, then put back):
//   · the note sent before the money (MeetingPanels.jsx save)                         → A, B, C, F
//   · no idempotencyKey on the pledge and the gift                                    → C, D, F, G
//   · the claim without `AND logged_at IS NULL` (server/outreach/meetingNote.js)        → J
//   · chips confirmed by their place in the list (chipId answering the index)         → E
//   · the note closing every contact step (answerSteps without the gift)              → L
//   · the note sparing only the gift's journey (moneyFrom without the pledges)          → M
//   · the pledge and gift routes not asking meetingMoneyRefused                       → N, O
//   · a refusal after a lost answer said as "not saved yet" (MeetingPanels.jsx)          → P, Q
//   · a lost answer forgotten because one look found nothing                         → R
//   · the note's lost answer spoken for the money (meetingSave.js stoppedWords)       → S, T
//   · FIX-246: askBeforePledge answering null                                         → U, V, X
//   · FIX-246: gifts.js without atGate.enter before the pledge's questions            → W
//   · FIX-246: the form sending the meeting's day                                     → Y
//   · writeRows outside together() (server/pledges/pledgeWrite.js)                    → K
"use strict";
const { civilDay } = require("../clock");
const day = () => civilDay();
const wait = ms => new Promise(r => setTimeout(r, ms));

async function run({ ORG, tok, login, api, q, ok, person, browser, APP }) {
  let n = 0;
  const meet = async (key, name) => {
    const donor = await person(key, name), ev = `cal_${ORG}_${key}`;
    await q(`INSERT INTO calendar_events (id,org_id,owner_user_id,provider,provider_event_id,title,starts_at,ends_at,location,person_ids,created_by,created_by_name)
             VALUES ($1,$2,$3,'google',$1,'Coffee',NOW()-INTERVAL '10 minutes',NOW()-INTERVAL '5 minutes','Harbor Cafe',$4,'system:test','test')`, [ev, ORG, `u_${ORG}`, [donor]]);
    n++;
    return { donor, ev };
  };
  // pledges/payments/gifts/books/notes, for one person
  const counts = async d => { const [r] = await q(
    `SELECT (SELECT COUNT(*) FROM pledges WHERE donor_id=$1) || ' pledges ' || (SELECT COALESCE(SUM(amount),0)::int FROM pledges WHERE donor_id=$1)
         || ', ' || (SELECT COUNT(*) FROM pledge_installments i JOIN pledges p ON p.id=i.pledge_id WHERE p.donor_id=$1) || ' payments, '
         || (SELECT COUNT(*) FROM gifts WHERE donor_id=$1) || ' gifts ' || (SELECT COALESCE(SUM(amount),0)::int FROM gifts WHERE donor_id=$1)
         || ', ' || (SELECT COUNT(*) FROM fin_transactions t JOIN gifts g ON g.id=t.gift_id WHERE g.donor_id=$1) || ' books, '
         || (SELECT COUNT(*) FROM interactions WHERE donor_id=$1 AND type='meeting') || ' notes' AS s`, [d]); return r.s; };
  const steps = async d => (await q(`SELECT next_step_label l, COALESCE(close_kind,'open') k FROM threads WHERE org_id=$1 AND donor_id=$2 ORDER BY closed_at NULLS LAST, created_at`, [ORG, d])).map(t => `${t.l}: ${t.k}`).join("; ");
  const until = async (read, want) => { let v; for (let i = 0; i < 60; i++) { v = await read(); if (v === want) return v; await wait(250); } return v; };
  const NONE = "0 pledges 0, 0 payments, 0 gifts 0, 0 books, 0 notes", PLEDGE = "1 pledges 500, 1 payments, 0 gifts 0, 0 books, 1 notes", GIFT = "0 pledges 0, 0 payments, 1 gifts 500, 1 books, 1 notes";

  // ── the server's half ──────────────────────────────────────────────────
  const j = await meet("j242", "Isolde Marrowby");
  const log = (m, body) => api("POST", `/calendar/events/${m.ev}/log`, tok, body);
  const same = { note: "Good talk.", nextStep: "Call Isolde", nextStepDate: "2027-02-01", takeaways: "Loves the camp" };
  const three = await Promise.all([1, 2, 3].map(() => log(j, same)));
  ok("§6 J the same note pressed three times at once is one note and one step, and each press is told it is saved",
    three.every(r => r.status === 200) && await counts(j.donor) === "0 pledges 0, 0 payments, 0 gifts 0, 0 books, 1 notes" && await steps(j.donor) === "Call Isolde: open",
    { said: three.map(r => r.status), counts: await counts(j.donor), steps: await steps(j.donor) });
  const other = [await log(j, { ...same, note: "Other words." }), await log(j, { ...same, takeaways: "Something else" })];
  ok("§6 J …and different words, or a different card, are refused as before", other.every(r => r.status === 409 && r.body.error === "already_logged"), other.map(r => r.body));

  // A payment that can't be saved is what a stop between the pledge and its payments leaves: the first is in, the second isn't.
  const k = await meet("k242", "Osric Penhallow");
  const plan = { amount: 1200, dueDate: "2027-01-05", installmentCount: 4, frequency: "quarterly", idempotencyKey: `half:${k.donor}` };
  await q(`CREATE OR REPLACE FUNCTION fix242_stop() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
             IF NEW.org_id = '${ORG}' THEN RAISE EXCEPTION 'stopped here by a test'; END IF; RETURN NEW; END $$`);
  await q(`DROP TRIGGER IF EXISTS fix242_stop ON pledge_installments`);
  await q(`CREATE TRIGGER fix242_stop BEFORE INSERT ON pledge_installments FOR EACH ROW EXECUTE FUNCTION fix242_stop()`);
  let cut, half;
  try { cut = await api("POST", `/donors/${k.donor}/pledges`, tok, plan); half = await counts(k.donor); }
  finally { await q(`DROP TRIGGER IF EXISTS fix242_stop ON pledge_installments`); await q(`DROP FUNCTION IF EXISTS fix242_stop()`); }
  const whole = await api("POST", `/donors/${k.donor}/pledges`, tok, plan);
  ok("§6 K a pledge whose payments could not be saved is not there without them, and sent again it is whole",
    cut.status >= 500 && half === NONE && whole.status === 201 && await counts(k.donor) === "1 pledges 1200, 4 payments, 0 gifts 0, 0 books, 0 notes",
    { cut: cut.status, half, whole: whole.status, after: await counts(k.donor) });

  // The money goes first, so the gift's own thank-you can be open when the note lands. The note never answers it.
  const give = m => api("POST", `/donors/${m.donor}/gifts`, tok, { amount: 500, date: day(), idempotencyKey: `meeting:${m.ev}:${m.donor}:gift`, askIfOnFile: true });
  const thanks = async (key, name, { older, typed, first }) => {
    const m = await meet(key, name);
    if (older) await q(`INSERT INTO threads (id,org_id,donor_id,next_step_type,next_step_label,due_date,opened_on,created_by,created_by_name,created_at)
                        VALUES ($1,$2,$3,'follow_up','Older follow-up','2026-01-05','2026-01-02','system:test','test',NOW()-INTERVAL '3 days')`, [`th_${m.donor}`, ORG, m.donor]);
    const g = await give(m);
    if (first) await until(() => steps(m.donor), first);   // the gift's own step has opened (or found one in its way)
    if (older) await until(async () => String((await q(`SELECT COUNT(*)::int n FROM events_outbox e JOIN job_queue j ON j.key = 'ev:' || e.id || ':journeys' AND j.status = 'done' WHERE e.org_id=$1 AND e.payload->>'giftId'=$2`, [ORG, g.body.gift.id]))[0].n), "1");
    const l = await log(m, { note: "Good talk.", ...(typed ? { nextStep: "Send photos", nextStepDate: "2027-01-05" } : {}) });
    return { m, codes: [g.status, l.status].join() };
  };
  const T = "Send thank-you note";
  const cases = await Promise.all([
    thanks("l1", "Perpetua Dunmore", { first: `${T}: open` }).then(async r => ["with no next step the thank-you stays open", r, `${T}: open`]),
    thanks("l2", "Quillon Ashdown", { first: `${T}: open`, typed: true }).then(async r => ["a next step she typed is the open one, and the thank-you is set aside, never done", r, `${T}: dismissed; Send photos: open`]),
    thanks("l3", "Rosamund Tilbury", { older: true }).then(async r => ["an older step in its way is answered by the meeting, and then the thank-you opens", r, `Older follow-up: outcome; ${T}: open`]),
  ]);
  for (const [what, r, want] of cases) { const got = await until(() => steps(r.m.donor), want); ok(`§6 L ${what}`, r.codes === "201,200" && got === want, { codes: r.codes, got, want }); }

  // A pledge's thank-you is a journey's step ("They make a pledge"), opened a moment after the pledge. The note never answers it either.
  const pledgeIn = (m, d = m.donor) => api("POST", `/donors/${d}/pledges`, tok, { amount: 500, dueDate: day(), idempotencyKey: `meeting:${m.ev}:${d}:pledge` });
  const jy = await api("POST", "/journeys", tok, { name: "Pledge thanks 242", trigger: "pledge_made", enabled: true, steps: [{ label: "Thank them for the pledge", type: "thank", offsetDays: 0 }, { label: "Follow up", type: "follow_up", offsetDays: 20 }] });
  const P = "Thank them for the pledge";
  const promised = async (key, name, { older, typed }) => {
    const m = await meet(key, name);
    if (older) await q(`INSERT INTO threads (id,org_id,donor_id,next_step_type,next_step_label,due_date,opened_on,created_by,created_by_name,created_at)
                        VALUES ($1,$2,$3,'follow_up','Older follow-up','2026-01-05','2026-01-02','system:test','test',NOW()-INTERVAL '3 days')`, [`th_${m.donor}`, ORG, m.donor]);
    const g = await pledgeIn(m);
    const started = await until(async () => String((await q(`SELECT COUNT(*)::int n FROM cultivation_plans WHERE org_id=$1 AND donor_id=$2`, [ORG, m.donor]))[0].n), "1");
    await until(() => steps(m.donor), older ? "Older follow-up: open" : `${P}: open`);
    const l = await log(m, { note: "Good talk.", ...(typed ? { nextStep: "Send photos", nextStepDate: "2027-01-05" } : {}) });
    const plan = async () => (await q(`SELECT s.status FROM cultivation_plan_steps s JOIN cultivation_plans c ON c.id=s.plan_id WHERE c.org_id=$1 AND c.donor_id=$2 ORDER BY s.seq LIMIT 1`, [ORG, m.donor]))[0]?.status;
    return { m, plan, codes: [g.status, l.status, started].join() };
  };
  const vows = await Promise.all([
    promised("m1", "Septimus Garland", {}).then(r => ["with no next step it stays open", r, `${P}: open`, "open"]),
    promised("m2", "Tamsin Okonjo", { typed: true }).then(r => ["a next step she typed takes its place, and it waits its turn", r, `${P}: dismissed; Send photos: open`, "pending"]),
    promised("m3", "Ulric Penrose", { older: true }).then(r => ["an older step in its way is answered by the meeting, and then it opens at once", r, `Older follow-up: outcome; ${P}: open`, "open"]),
  ]);
  for (const [what, r, want, turn] of vows) { const got = await until(() => steps(r.m.donor), want), plan = await r.plan(); ok(`§6 M a pledge's own thank-you: ${what}`, r.codes === "201,200,1" && got === want && plan === turn, { codes: r.codes, got, want, plan, turn }); }
  await q(`UPDATE cultivation_plans SET status='abandoned' WHERE org_id=$1 AND donor_id = ANY($2)`, [ORG, vows.map(v => v[1].m.donor)]);
  const off = await api("PATCH", `/journeys/${(jy.body.journey || jy.body).id}`, tok, { enabled: false });
  ok("§6 M (the journey is put away)", jy.status < 300 && off.status < 300, { on: jy.status, off: off.status, body: off.body });

  // The money goes before the note, so the note's refusal can't stop it: a meeting already written up takes no more money.
  const pair = await meet("n1", "Verity Saltonstall"), ben = await person("n2", "Wilfred Saltonstall");
  await q(`UPDATE calendar_events SET person_ids = person_ids || $2::text WHERE id=$1`, [pair.ev, ben]);
  const n1 = await pledgeIn(pair), early = await pledgeIn(pair, ben), noted = await log(pair, { note: "They pledged $500." });
  const late = await pledgeIn(pair, ben), lateGift = await api("POST", `/donors/${ben}/gifts`, tok, { amount: 500, date: day(), idempotencyKey: `meeting:${pair.ev}:${ben}:gift`, askIfOnFile: true }), again = await pledgeIn(pair);
  ok("§6 N a couple on one meeting, saved from both profiles: one pledge, before the note and after it, and a retry is still answered",
    [n1, early, noted, late, lateGift, again].map(r => r.status).join() === "201,409,200,409,409,200" && early.body.code === "meeting_money_elsewhere" && late.body.code === "meeting_has_note" && lateGift.body.code === "meeting_has_note"
      && again.body.id === n1.body.id && await counts(pair.donor) === PLEDGE && await counts(ben) === "0 pledges 0, 0 payments, 0 gifts 0, 0 books, 1 notes",
    { said: [n1, early, noted, late, lateGift, again].map(r => [r.status, r.body.code]), one: await counts(pair.donor), two: await counts(ben) });

  // FIX-246 · the pledge's two questions. Nothing is saved until she answers, and a pledge that is finished is never asked about.
  const plus = n => { const [y, m, d] = day().split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
  const say = d => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const promise = (d, body) => api("POST", `/donors/${d}/pledges`, tok, { amount: 500, dueDate: plus(33), ...body });
  const many = async d => (await q(`SELECT COUNT(*)::int n FROM pledges WHERE donor_id=$1`, [d]))[0].n;
  const u = await person("u246", "Una Marchbanks"), [{ name: me }] = await q(`SELECT name FROM users WHERE id=$1`, [`u_${ORG}`]);
  const u1 = await promise(u, { idempotencyKey: "u246-1" }), u2 = await promise(u, { idempotencyKey: "u246-2", dueDate: plus(200) }), held = await many(u), replay = await promise(u, { idempotencyKey: "u246-1" });
  const odds = await promise(u, { amount: 500.01, idempotencyKey: "u246-3" }), yes = await promise(u, { idempotencyKey: "u246-2", dueDate: plus(200), secondPledge: true });
  ok("§6 U the same total again is asked about, names who recorded it, and nothing is saved until she answers; the same press again never is",
    u1.status === 201 && u2.status === 409 && u2.body.code === "pledge_on_file" && u2.body.sentence === `Una Marchbanks already has an open $500 pledge, recorded ${say(day())} by ${me}, due ${say(plus(33))}. Is this a second one?`
      && held === 1 && replay.status === 200 && replay.body.id === u1.body.id && odds.status === 201 && yes.status === 201 && await many(u) === 3, { said: [u1, u2, replay, odds, yes].map(r => r.status), sentence: u2.body.sentence, held, now: await many(u) });
  const old = await person("v246", "Vesper Holloway");
  await promise(old, { idempotencyKey: "v246-1" });
  const again2 = async set => { await q(`UPDATE pledges SET ${set} WHERE donor_id=$1`, [old]); const r = await promise(old, { idempotencyKey: "v246-2" }); if (r.status === 201) await q(`DELETE FROM pledge_installments WHERE pledge_id=$1`, [r.body.id]).then(() => q(`DELETE FROM pledges WHERE id=$1`, [r.body.id])); return r.status; };
  const seen = [await again2(`status='open'`), await again2(`status='fulfilled'`), await again2(`status='written_off'`), await again2(`status='open', created_at=NOW()-INTERVAL '100 days', due_date='${plus(-60)}'`), await again2(`due_date='${plus(27)}'`)];
  ok("§6 V open is asked about, paid and written off are not; an old one only when it is due within a week of this one", seen.join() === "409,201,201,201,409", seen);
  const x = await person("x246", "Xanthe Loveday");
  const slip = await promise(x, { dueDate: "0202-06-01", idempotencyKey: "x246" }), far = await promise(x, { dueDate: `${Number(day().slice(0, 4)) + 21}-06-01`, idempotencyKey: "x246" }), none = await many(x), keep = await promise(x, { dueDate: "0202-06-01", idempotencyKey: "x246", confirmDate: true });
  ok("§6 X a due date in the year 0202, or 21 years ahead, is asked about once and saves nothing until she says it's right", [slip, far].every(r => r.status === 409 && r.body.code === "odd_date") && slip.body.title === "Is June 1, 0202 right?" && none === 0 && keep.status === 201,
    { slip: slip.body, far: far.body, none, keep: keep.status });
  // To confirm is a door too: a pledge form that shows no date waits for one, and the same pledge is asked about before anything is logged.
  await q(`INSERT INTO capture_items (id,org_id,kind,stakes,status,source,headline,created_by) VALUES ($1,$2,'pledge','money','waiting','upload','A pledge form','system:test')`, ["cap_f246_" + ORG, ORG]);
  const t = await person("t246", "Tobias Fairweather"), cap = b => api("POST", `/capture/cap_f246_${ORG}/confirm`, tok, { kind: "pledge", amountCents: 50000, donorId: t, ...b });
  await promise(t, { idempotencyKey: "t246" });
  const c1 = await cap({}), c2 = await cap({ startDate: plus(33) }), still = await many(t), c3 = await cap({ startDate: plus(33), secondPledge: true });
  ok("§6 X a pledge form in To confirm asks for its day, then asks about the same pledge, and logs only what she says", c1.status === 400 && c1.body.sentence === "Pick when it is due." && c2.status === 409 && c2.body.code === "pledge_on_file" && still === 1
    && c3.status === 200 && await many(t) === 2, { said: [c1, c2, c3].map(r => [r.status, r.body.code || r.body.error]), still });
  // Two staff press Save at the same moment: the first is held just after its question, so the second is waiting for its turn.
  const race = require("./raceHold"), w = await person("w246", "Wystan Ferrars"), h = await race.hold(`pledge-gap:${ORG}`);
  let both;
  try {
    const first = promise(w, { idempotencyKey: "w246-1" });
    await race.until(async () => await race.waiters(q, h.key) === 1);
    const second = promise(w, { idempotencyKey: "w246-2" });
    await wait(600);
    await h.release();
    both = await Promise.all([first, second]);
  } finally { await h.release(); }
  ok("§6 W two staff save the same pledge at once: one is in, and the other is asked", both.map(r => r.status).sort().join() === "201,409" && await many(w) === 1, { said: both.map(r => r.status), saved: await many(w) });

  if (!browser) return;
  // ── the form, in the app ───────────────────────────────────────────────
  const lg = (await login()).body;
  const cors = { "access-control-allow-origin": APP, "access-control-allow-credentials": "true" };
  const busy = r => r.fulfill({ status: 503, contentType: "application/json", headers: cors, body: JSON.stringify({ error: "Steward is busy, try again.", code: "busy", sentence: "Steward is busy, try again." }) });
  const PLEDGED = "Great talk. She pledged $500 for the camp.", GAVE = "Great talk. She gave $500 for the camp.";
  const form = p => p.locator('[data-testid="after-meeting"]').first();
  const chip = (p, words) => form(p).locator("[data-chip]", { hasText: words }).first();
  // Opens the form for a new person, writes the note, confirms the chip.
  const start = async (key, name, note, chipWords, cut = []) => {
    const m = await meet(key, name);
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
    await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
      [lg.token, JSON.stringify(lg.user), JSON.stringify(lg.org)]);
    const p = await ctx.newPage();
    for (const [url, how] of cut) { let hit = 0; await p.route(url, async r => (r.request().method() === "POST" && !hit++ ? how(r) : r.continue())); }
    await p.goto(`${APP}/donors/${m.donor}`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await p.getByRole("button", { name: "Write it down" }).first().click({ timeout: 30000 });
    await write(p, note);
    if (chipWords) await confirmIt(p, chipWords);
    return { ...m, p, ctx };
  };
  const write = async (p, note) => { await form(p).locator("textarea").first().fill(note); const no = form(p).getByRole("checkbox").last(); if (!(await no.isChecked())) await no.check(); };
  const confirmIt = async (p, words) => { await chip(p, words).locator("button").first().click({ timeout: 15000 }); await chip(p, "✓").waitFor({ timeout: 5000 }); };
  // Presses Save and reads what she is told: the form's own line, or the profile's once it has closed.
  const press = async p => {
    await form(p).locator("button[type=submit]").click();
    const line = p.locator('[data-testid="after-meeting-said"], [data-testid="dp-meeting-saved"] span');
    await wait(150);
    await p.waitForFunction(() => { const f = document.querySelector('[data-testid="after-meeting"]'); const b = f && f.querySelector("button[type=submit]"); return !f || !/Saving/.test(b.innerText); }, null, { timeout: 30000 }).catch(() => {});
    const text = (await line.first().innerText({ timeout: 5000 }).catch(() => "(nothing)")).replace(/\s+/g, " ").trim();
    return `${await form(p).count() ? "open" : "closed"}: ${text}`;
  };
  const lose = async r => { await r.fetch(); return r.abort("connectionreset"); };   // the server did it, and its answer never came
  const CASES = {
    async A() {
      const c = await start("a242", "Ada Lanewood", PLEDGED, "Pledge $500", [["**/donors/*/pledges", busy]]);
      await form(c.p).locator('input[id^="next-"]').fill("Send the camp photos");
      const one = await press(c.p), then = await counts(c.donor), two = await press(c.p);
      ok("§6 A the pledge's request fails once: nothing is in, and she is told so", one === "open: Steward is busy. The $500 pledge and your note are not saved yet. Press Save again, or turn off the pledge to save your note alone." && then === NONE, { one, then });
      ok("§6 A …pressed again: one pledge, one payment, one note, and the profile says what was saved", two === "closed: Saved the $500 pledge, your note and the next step." && await counts(c.donor) === PLEDGE, { two, counts: await counts(c.donor) });
      return c;
    },
    async B() {
      const c = await start("b242", "Bettina Farrow", GAVE, "Gift $500", [["**/donors/*/gifts", busy]]);
      const one = await press(c.p), then = await counts(c.donor), two = await press(c.p);
      ok("§6 B the same with a gift: told it is not saved, then one gift, in the books once, and one note", one === "open: Steward is busy. The $500 gift and your note are not saved yet. Press Save again, or turn off the gift to save your note alone." && then === NONE
        && two === "closed: Saved the $500 gift and your note." && await counts(c.donor) === GIFT, { one, then, two, counts: await counts(c.donor) });
      return c;
    },
    async C() {
      const c = await start("c242", "Corin Westlake", PLEDGED, "Pledge $500", [["**/calendar/events/*/log", lose]]);
      const one = await press(c.p), two = await press(c.p);
      ok("§6 C the note's answer is lost: she is told what is known, and pressed again there is still one of each", one === "open: The $500 pledge is saved. Steward lost the connection before it heard back, so your note may or may not be in. Press Save again. Nothing is recorded twice."
        && two === "closed: Saved the $500 pledge and your note." && await counts(c.donor) === PLEDGE, { one, two, counts: await counts(c.donor) });
      return c;
    },
    async D() {
      const c = await start("d242", "Delphine Marsh", PLEDGED, "Pledge $500", [["**/donors/*/pledges", lose]]);
      const one = await press(c.p);
      await chip(c.p, "Pledge $500").locator("button").first().click();   // turned off: her note alone, and it still tells the truth
      const two = await press(c.p);
      ok("§6 D the pledge's answer is lost and she turns it off: the last line says it is in, because it is", one === "open: Steward lost the connection before it heard back, so the $500 pledge may or may not be in. Press Save again. Nothing is recorded twice."
        && two === "closed: Saved the $500 pledge and your note." && await counts(c.donor) === PLEDGE, { one, two, counts: await counts(c.donor) });
      return c;
    },
    async E() {
      const c = await start("e242", "Edmund Hartley", "She pledged $500.", "Pledge $500");
      await write(c.p, "She pledged $5,000 for the building, not now, she will think about it.");
      await chip(c.p, "Pledge $5,000").waitFor({ timeout: 15000 });
      const asks = (await chip(c.p, "Pledge $5,000").innerText()).replace(/\s+/g, " "), one = await press(c.p);
      ok("§6 E the note changes after she confirmed: the chip asks again, and what she didn't press is not recorded", /^Confirm Pledge \$5,000/.test(asks) && one === "closed: Saved your note."
        && await counts(c.donor) === "0 pledges 0, 0 payments, 0 gifts 0, 0 books, 1 notes", { asks, one, counts: await counts(c.donor) });
      return c;
    },
    async F() {
      const c = await start("f242", "Fenella Brook", PLEDGED, "Pledge $500", [["**/calendar/events/*/log", busy]]);
      const one = await press(c.p);
      await write(c.p, "Great talk. She pledged $600 for the camp."); await confirmIt(c.p, "Pledge $600");
      const two = await press(c.p);
      ok("§6 F the pledge is in and the note is not: she is told which", one === "open: The $500 pledge is saved. Steward is busy. Your note is not saved yet. Press Save again.", one);
      ok("§6 F …and a changed amount never makes a second", two === "closed: Saved the $500 pledge and your note. The $500 pledge was already saved, so $600 was not. Change it on the profile."
        && await counts(c.donor) === PLEDGE, { two, counts: await counts(c.donor) });
      return c;
    },
    async G() {
      const c = await start("g242", "Gideon Falk", GAVE, "Gift $500", [["**/donors/*/gifts", async r => { await r.fetch(); return busy(r); }]]);
      const one = await press(c.p);
      ok("§6 G a gift that was saved just before Steward said it was busy is found, never called unsaved", one === "closed: Saved the $500 gift and your note." && await counts(c.donor) === GIFT, { one, counts: await counts(c.donor) });
      return c;
    },
    async H() {
      const c = await start("h242", "Harriet Vale", GAVE, "Gift $500");
      // The day the meeting was on, which is what the form saves: for ten minutes after midnight that is yesterday.
      const [{ at }] = await q(`SELECT starts_at AS at FROM calendar_events WHERE id=$1`, [c.ev]);
      await api("POST", `/donors/${c.donor}/gifts`, tok, { amount: 500, date: civilDay(new Date(at).getTime()) });
      await form(c.p).locator("button[type=submit]").click();
      await c.p.getByRole("button", { name: /^It's the same/ }).click({ timeout: 15000 });
      const line = await c.p.locator('[data-testid="dp-meeting-saved"] span').innerText({ timeout: 15000 }).catch(() => "(nothing)");
      ok("§6 H \"It's the same, don't save\": the profile says the gift was not recorded, and there is one", line === "Saved your note. The gift was not recorded." && await counts(c.donor) === GIFT, { line, counts: await counts(c.donor) });
      return c;
    },
  };
  CASES.O = async () => {
    const c = await start("o242", "Oswin Thackeray", PLEDGED, "Pledge $500");
    await log(c, { note: "Told to Steward." });   // written up another way while the form was open, with its pledge
    await api("POST", `/donors/${c.donor}/pledges`, tok, { amount: 500, dueDate: day() });
    const one = await press(c.p);
    ok("§6 O the meeting was written up another way, with its pledge, while the form was open: nothing is saved twice, and she is told", one === "open: This meeting already has a note, so nothing was saved. Check Giving before you add the $500 pledge there. Your words are still here to copy."
      && await counts(c.donor) === PLEDGE, { one, counts: await counts(c.donor) });
    return c;
  };
  // Pressed again after a lost answer, and refused for something else: what nobody could say is still not known, unless Steward can look.
  const refused = r => r.fulfill({ status: 429, contentType: "application/json", headers: cors, body: JSON.stringify({ error: "Too many requests." }) });
  CASES.P = async () => {
    let hit = 0, look = false;
    const c = await start("p242", "Petronella Ashby", GAVE, "Gift $500");
    await c.p.route("**/donors/*/gifts", r => r.request().method() !== "POST" ? r.continue() : ++hit === 1 ? lose(r) : hit <= 3 ? refused(r) : r.continue());
    await c.p.route(`**/donors/${c.donor}`, r => r.request().method() === "GET" && !look ? refused(r) : r.continue());
    const one = await press(c.p), two = await press(c.p);
    look = true;
    const three = await press(c.p);
    ok("§6 P the gift's answer is lost and the next press is refused: it is never called unsaved, and once Steward can look, it is found", one === "open: Steward lost the connection before it heard back, so the $500 gift may or may not be in. Press Save again. Nothing is recorded twice."
      && two === "open: Steward could not check, so the $500 gift may or may not be in. Press Save again. Nothing is recorded twice." && three === "closed: Saved the $500 gift and your note." && await counts(c.donor) === GIFT, { one, two, three, counts: await counts(c.donor) });
    return c;
  };
  CASES.Q = async () => {
    let hit = 0;
    const c = await start("q242", "Quentin Larkmoor", GAVE, "Gift $500");
    await c.p.route("**/calendar/events/*/log", r => ++hit === 1 ? lose(r) : hit === 2 ? refused(r) : r.continue());
    const one = await press(c.p), two = await press(c.p), three = await press(c.p);
    ok("§6 Q the same with the note", /so your note may or may not be in\. /.test(one) && two === "open: The $500 gift is saved. Too many requests. Your note may or may not be in. Press Save again. Nothing is recorded twice."
      && three === "closed: Saved the $500 gift and your note." && await counts(c.donor) === GIFT, { one, two, three, counts: await counts(c.donor) });
    return c;
  };
  CASES.R = async () => {
    let hit = 0, late;
    const c = await start("r242", "Rowena Castleton", GAVE, "Gift $500");
    await c.p.route("**/donors/*/gifts", r => { if (r.request().method() !== "POST") return r.continue(); if (++hit > 1) return refused(r); late = r.request().postDataJSON(); return r.abort("connectionreset"); });
    const one = await press(c.p), two = await press(c.p);   // looked for, and not there: it is still on its way
    const g = await api("POST", `/donors/${c.donor}/gifts`, tok, late);
    await chip(c.p, "Gift $500").locator("button").first().click();
    const three = await press(c.p);
    ok("§6 R a gift still on its way when Steward looks, then turned off: looked for again, and the last line says it is in", /may or may not be in/.test(one) && /are not saved yet/.test(two) && g.status === 201
      && three === "closed: Saved the $500 gift and your note." && await counts(c.donor) === GIFT, { one, two, late: g.status, three, counts: await counts(c.donor) });
    return c;
  };
  // The note's answer is lost, then she confirms the pledge, and it is refused: the money keeps its own reason, and the note is said apart.
  const noteLost = async (key, name, how) => {
    let hit = 0;
    const c = await start(key, name, PLEDGED);
    await c.p.route("**/calendar/events/*/log", r => ++hit === 1 ? how.log(r) : r.continue());
    if (how.pledge) await c.p.route("**/donors/*/pledges", r => r.request().method() === "POST" ? how.pledge(r) : r.continue());
    const one = await press(c.p);
    await confirmIt(c.p, "Pledge $500");
    return { c, one, two: await press(c.p) };
  };
  CASES.S = async () => {
    const tooBig = r => r.fulfill({ status: 400, contentType: "application/json", headers: cors, body: JSON.stringify({ error: "This amount is more than Steward can record." }) });
    const { c, one, two } = await noteLost("s242", "Sybilla Wrenfield", { log: r => r.abort("connectionreset"), pledge: tooBig });
    ok("§6 S the note's answer is lost, and the pledge she then confirms is refused: she reads why, and the note is said apart", /your note may or may not be in/.test(one)
      && two === "open: This amount is more than Steward can record. The $500 pledge is not saved yet, and your note may or may not be in. Press Save again, or turn off the pledge to save your note alone." && await counts(c.donor) === NONE, { one, two, counts: await counts(c.donor) });
    return c;
  };
  CASES.T = async () => {
    const { c, one, two } = await noteLost("t242", "Thaddeus Moorcroft", { log: lose });
    ok("§6 T …and when her note was in all along, it is never called unsaved", /your note may or may not be in/.test(one)
      && two === "open: This meeting already has a note, so the $500 pledge was not saved. Check Giving before you add it there. Your words are still here to copy." && await counts(c.donor) === "0 pledges 0, 0 payments, 0 gifts 0, 0 books, 1 notes", { one, two, counts: await counts(c.donor) });
    return c;
  };
  // FIX-246 · she picks the day the pledge is due, and "It's the same" saves her note alone.
  const metOn = async (c, n = 0) => { const [{ at }] = await q(`SELECT starts_at AS at FROM calendar_events WHERE id=$1`, [c.ev]); const [yy, mm, dd] = civilDay(new Date(at).getTime()).split("-").map(Number); return new Date(Date.UTC(yy, mm - 1, dd + n)).toISOString().slice(0, 10); };
  const setDay = async (p, v) => { const box = form(p).locator('[data-testid="after-pledge-due"]'); await box.fill(v ? `${v.slice(5, 7)}/${v.slice(8)}/${v.slice(0, 4)}` : ""); await box.blur(); };
  const dues = async d => (await q(`SELECT LEFT(due_date,10) d FROM pledges WHERE donor_id=$1`, [d])).map(r => r.d).join();
  CASES.Y = async () => {
    const c = await start("y246", "Yolande Pettifer", PLEDGED, "Pledge $500", [["**/calendar/events/*/log", busy]]);
    const why = await form(c.p).locator('[data-testid="after-pledge-due-why"]').innerText({ timeout: 5000 }).catch(() => "(nothing)"), start30 = await form(c.p).locator('[data-testid="after-pledge-due"]').inputValue();
    await setDay(c.p, "");
    await form(c.p).locator("button[type=submit]").click(); await wait(300);
    const empty = await form(c.p).locator('[data-testid="after-pledge-due-needed"]').innerText({ timeout: 5000 }).catch(() => "(nothing)"), then = await counts(c.donor);
    const picked = await metOn(c, 45);
    await setDay(c.p, picked);
    const gone = await form(c.p).locator('[data-testid="after-pledge-due-why"]').count(), one = await press(c.p), kept = await form(c.p).locator('[data-testid="after-pledge-due"]').inputValue(), two = await press(c.p);
    const m30 = await metOn(c, 30);
    ok("§6 Y the due box starts 30 days after they met and says so, can't be empty, and the day she picks is kept through Save again and saved once",
      why === "30 days after you met. Change it if you agreed another day." && start30.replace(/\D/g, "") === m30.slice(5, 7) + m30.slice(8) + m30.slice(0, 4) && empty === "Pick when it is due." && then === NONE && gone === 0
        && /^open: /.test(one) && kept.replace(/\D/g, "") === picked.slice(5, 7) + picked.slice(8) + picked.slice(0, 4) && two === "closed: Saved the $500 pledge and your note." && await dues(c.donor) === picked, { why, start30, empty, then, gone, one, kept, two, dues: await dues(c.donor), picked });
    return c;
  };
  CASES.Z = async () => {
    const c = await start("z246", "Zelda Thornbury", PLEDGED, "Pledge $500");
    await promise(c.donor, { idempotencyKey: "z246" });
    await form(c.p).locator("button[type=submit]").click();
    await c.p.getByText("Same pledge?").waitFor({ timeout: 15000 });
    await c.p.keyboard.press("Escape");
    const line = c.p.locator('[data-testid="after-meeting-said"], [data-testid="dp-meeting-saved"] span').first();
    const closed = `${await form(c.p).count() ? "open" : "closed"}: ${await line.innerText({ timeout: 5000 }).catch(() => "(nothing)")}`, then = await counts(c.donor);
    await form(c.p).locator("button[type=submit]").click();
    await c.p.getByRole("button", { name: /^It's the same/ }).click({ timeout: 15000 });
    const said = await c.p.locator('[data-testid="dp-meeting-saved"] span').innerText({ timeout: 15000 }).catch(() => "(nothing)");
    ok("§6 Z the pledge is on file already: closing the question saves nothing and keeps the form; \"It's the same\" saves her note, and says so", /^open: .*not saved yet/.test(closed) && then === "1 pledges 500, 1 payments, 0 gifts 0, 0 books, 0 notes"
      && said === "Saved your note. The $500 pledge was already on file." && await counts(c.donor) === PLEDGE, { closed, then, said, counts: await counts(c.donor) });
    return c;
  };
  const only = Object.keys(CASES);
  for (let i = 0; i < only.length; i += 4) await Promise.all(only.slice(i, i + 4).map(async name => {
    try { const c = await CASES[name](); await c.ctx.close(); } catch (e) { ok(`§6 ${name} ran to its end`, false, String(e.message).slice(0, 400)); }
  }));
}
module.exports = { run };
