// tests/lib/fix222Meetings.js · FIX-222 part 2, run by tests/flows1.test.js. A MEETING IS BOOKED AT THE TIME THE CALENDAR SHOWS,
// whatever clock the computer is on. The organization is on New York time; the browser is in Los Angeles, London and New York.
// A suite that only runs in New York can't see this fault: put the browser's clock back in the forms and New York stays green.
"use strict";
const { testNow, civilDay } = require("../clock");
const NY = "America/New_York";
const wall = (at, tz = NY) => new Date(at).toLocaleString("sv-SE", { timeZone: tz }).slice(0, 16).replace(" ", "T");
const CITIES = [
  { L: "Los Angeles", tz: "America/Los_Angeles", ten: "7:00 AM", who: "d_f222_la", name: "Tamsin Ferrywell", col: 0 },
  { L: "London", tz: "Europe/London", ten: "3:00 PM", who: "d_f222_lon", name: "Osric Dunmarrow", col: 1 },
  { L: "New York", tz: NY, ten: "", who: "d_f222_ny", name: "Wilhelmina Tarn", col: 2 },
];
const ZED = { who: "d_f222_zed", name: "Lysander Coppergate" };

// signedIn(options) opens a signed-in browser context; leg(name, fn) runs a part and reports one that stops.
async function meetingsOnTheOrgClock({ ORG, APP, ok, q, api, signedIn, leg }) {
  const meetings = who => q(`SELECT id, starts_at, ends_at FROM calendar_events WHERE org_id=$1 AND $2 = ANY(person_ids) ORDER BY created_at`, [ORG, who]);
  const last = async who => (await meetings(who)).pop();
  const zone = tz => q(`UPDATE orgs SET timezone=$2 WHERE id=$1`, [ORG, tz]);
  const T = (p, id) => p.locator(`[data-testid="${id}"]`);
  for (const [i, x] of [...CITIES, ZED].entries()) {
    await q(`INSERT INTO donors (id,org_id,name,email,kind,person_types,created_by,created_by_name) VALUES ($1,$2,$3,$4,'person','["donor"]'::jsonb,'system:test','test')`, [x.who, ORG, x.name, `f222.${i}@example.org`]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,20,'2026-02-02','check','system:test','test')`, [`g_${x.who}`, ORG, x.who]);
  }
  const calForm = async (p, name, n, open = true) => {   // next week's day n, its 9 AM slot, and Add meeting, filled in and not saved
    if (open) { await p.goto(`${APP}/app/calendar`, { waitUntil: "domcontentloaded" }); await T(p, "cal-col").first().waitFor({ timeout: 30000 });
      const was = await T(p, "cal-col").first().getAttribute("data-day"); await p.getByRole("button", { name: "Forward", exact: true }).click();
      await p.waitForFunction(d => document.querySelector('[data-testid="cal-col"]')?.getAttribute("data-day") > d, was, { timeout: 15000 }); }
    const col = T(p, "cal-col").nth(n);
    const day = await col.getAttribute("data-day");
    await col.locator('[data-testid="cal-slot"]').nth(2).click();
    const menu = await T(p, "cal-add-menu").innerText();
    await T(p, "cal-add-menu").locator('[data-testid="cal-add-meeting"]').click();
    await T(p, "cal-donor-search").fill(name);
    await T(p, "cal-quick-form").getByRole("button", { name, exact: true }).click();
    return { day, menu };
  };
  const visitForm = async (p, who) => {
    await p.goto(`${APP}/donors/${who}`, { waitUntil: "domcontentloaded" });
    await T(p, "dp-book-visit").first().click({ timeout: 30000 });
    return p.locator("form", { has: p.getByRole("button", { name: "Add to my calendar" }) });
  };
  const type = async (form, label, v) => { const b = form.getByLabel(label, { exact: true }); await b.fill(v); await b.blur(); };
  const note = async at => (await at.locator('[data-testid="meeting-time-note"]').allInnerTexts()).join("");
  // What hers reads at 9 AM New York time that day (London is four hours ahead, not five, for some weeks of the year).
  const clockOf = (guess, tz, day) => { const d = new Date(guess), at = wall(d) === `${day}T09:00` ? d : new Date(+d - 36e5); return at.toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }); };
  const said = (t, here) => (here ? `${t} Eastern Time, your organization's time zone. That's ${here} where you are.` : "");

  for (const c of CITIES) await leg(`§2c ${c.L}`, async () => {
    const ctx = await signedIn({ timezoneId: c.tz }), p = await ctx.newPage();
    try {
      const { day, menu } = await calForm(p, c.name, c.col), nine = c.tz === NY ? "" : clockOf(`${day}T14:00:00Z`, c.tz, day);
      ok(`§2c ${c.L}: the form says whose clock it is only when hers reads something else`, /9am/.test(menu) && await note(T(p, "cal-quick-form")) === said("9:00 AM", nine), { menu, note: await note(T(p, "cal-quick-form")) });
      await T(p, "cal-quick-save").click();
      await T(p, "cal-quick-form").waitFor({ state: "detached", timeout: 15000 });
      const m = await last(c.who);
      const [step] = await q(`SELECT due_date::text AS d, due_time AS t FROM threads WHERE org_id=$1 AND donor_id=$2 AND calendar_event_id=$3`, [ORG, c.who, m.id]);
      ok(`§2c ${c.L}: the 9 AM slot saves 9 AM, for an hour, and so does the next step (main, from Los Angeles: noon)`,
        wall(m.starts_at) === `${day}T09:00` && m.ends_at - m.starts_at === 3600e3 && step && step.d.slice(0, 10) === day && step.t === "09:00", { saved: wall(m.starts_at), step });

      let form = await visitForm(p, c.who);
      await type(form, "Day", "06/15/2027"); await type(form, "Time", "10:00 AM");
      ok(`§2c ${c.L}: Book a visit says the same`, await note(form) === said("10:00 AM", c.ten), await note(form));
      const booked = p.waitForResponse(r => /\/book-visit$/.test(r.url()) && r.request().method() === "POST", { timeout: 15000 });
      await form.getByRole("button", { name: "Add to my calendar" }).click(); await booked;
      const v = await last(c.who);
      ok(`§2c ${c.L}: a visit booked for 10 AM is at 10 AM`, wall(v.starts_at) === "2027-06-15T10:00", wall(v.starts_at));

      // Move it. A meeting from a connected calendar can start on any second and last 50 minutes.
      await q(`DELETE FROM calendar_events WHERE org_id=$1 AND id=$2`, [ORG, m.id]);
      const from = new Date(+testNow() + 3 * 864e5); from.setUTCHours(18, 5, 30, 0);
      await q(`UPDATE calendar_events SET starts_at=$2, ends_at=$3 WHERE id=$1`, [v.id, from, new Date(+from + 50 * 60000)]);
      const move = async change => {
        await p.goto(`${APP}/donors/${c.who}`, { waitUntil: "domcontentloaded" });
        const card = T(p, "dp-meeting-card"); await card.waitFor({ timeout: 30000 });
        const head = await card.innerText();
        await card.getByRole("button", { name: "Move it" }).click();
        const f = card.locator("form"); await change(f);
        const done = p.waitForResponse(r => /\/move$/.test(r.url()) && r.request().method() === "POST", { timeout: 15000 });
        await f.getByRole("button", { name: "Move it" }).click(); await done;
        const [now] = await q(`SELECT starts_at, ends_at FROM calendar_events WHERE id=$1`, [v.id]);
        return { head, starts: +now.starts_at, long: (now.ends_at - now.starts_at) / 60000 };
      };
      const none = await move(async () => {});
      const clock = `${+wall(from).slice(11, 13) - 12}:05 PM`;
      ok(`§2c ${c.L}: her page shows the organization's time${c.ten ? ", and whose it is" : ""}`, none.head.includes(`· ${clock}${c.ten ? " Eastern Time" : ""}\n`), none.head.slice(0, 120));
      ok(`§2c ${c.L}: Move it with nothing touched keeps the start and the length, to the second`, none.starts === +from && none.long === 50, none);
      const longer = await move(f => f.getByLabel("Minutes").fill("90"));
      ok(`§2c ${c.L}: with only the length changed, the start stays exactly`, longer.starts === +from && longer.long === 90, longer);
      const later = await move(f => type(f, "Time", "4:30 PM"));
      ok(`§2c ${c.L}: a new time is the organization's, and the length stays`, wall(later.starts) === `${wall(from).slice(0, 10)}T16:30` && later.long === 90, { at: wall(later.starts), long: later.long });
    } finally { await ctx.close(); }
  });

  await leg("§2c the hour the clocks skip", async () => {
    const ctx = await signedIn({ timezoneId: "America/Los_Angeles" }), p = await ctx.newPage(), { who } = ZED;
    try {
      const had = (await meetings(who)).length, form = await visitForm(p, who);
      await type(form, "Day", "03/14/2027"); await type(form, "Time", "2:30 AM");
      await form.getByRole("button", { name: "Add to my calendar" }).click();
      const line = p.getByText("There is no 2:30 AM on March 14, 2027, because the clocks change that night. Pick another time.");
      await line.waitFor({ timeout: 15000 });
      ok("§2c 2:30 AM on March 14, 2027 is refused in plain words, and nothing is booked", await line.count() === 1 && (await meetings(who)).length === had, await meetings(who));
    } finally { await ctx.close(); }
  });

  // An admin changes the organization's zone while this tab is open.
  await leg("§2c a changed zone", async () => {
    const ctx = await signedIn({ timezoneId: NY }), p = await ctx.newPage(), { who, name } = ZED;
    try {
      await calForm(p, name, 3); await T(p, "cal-quick-form").getByRole("button", { name: "Cancel" }).click();
      await zone("America/Chicago");
      const again = n => calForm(p, name, n, false);
      // Save pressed before the answer: it waits, and stops rather than save a time she read on the old clock.
      let let_go; const held = new Promise(y => { let_go = y; });
      const isOrg = u => /\/org$/.test(u.pathname);
      const out = new Set(), done = r => out.delete(r);   // the zone reads still waiting for their answer
      p.on("request", r => { if (isOrg(new URL(r.url()))) out.add(r); }); p.on("requestfinished", done); p.on("requestfailed", done);
      await p.route(isOrg, async r => { await held; await r.continue(); });
      const had = (await meetings(who)).length;
      await again(3); await T(p, "cal-quick-save").click(); let_go();
      const why = await T(p, "cal-quick-why").innerText({ timeout: 15000 });
      ok("§2c a zone changed since the tab opened stops a save she made on the old one, and says so", why === "Your organization's time zone is now Central Time. Check the time, then save." && (await meetings(who)).length === had, why);
      ok("§2c ...and the form shows the new clock", await note(T(p, "cal-quick-form")) === "9:00 AM Central Time, your organization's time zone. That's 10:00 AM where you are.", await note(T(p, "cal-quick-form")));
      await T(p, "cal-quick-save").click();
      await T(p, "cal-quick-form").waitFor({ state: "detached", timeout: 15000 });
      ok("§2c ...and pressed again, 9 AM is the new zone's", wall((await last(who)).starts_at, "America/Chicago").slice(11) === "09:00", (await last(who)).starts_at);
      // One changed while she writes: the meeting is at the time she read.
      // The form asks for the zone as it opens. On a slow machine that answer can come after the change below, and Save rightly stops.
      await again(4); await T(p, "meeting-time-note").waitFor({ timeout: 15000 });
      for (let i = 0; out.size && i < 300; i++) await p.waitForTimeout(50);
      await zone(NY); await T(p, "cal-quick-save").click();
      await T(p, "cal-quick-form").waitFor({ state: "detached", timeout: 15000 });
      ok("§2c one changed while the form is open: it is booked at the time she read", wall((await last(who)).starts_at, "America/Chicago").slice(11) === "09:00", (await last(who)).starts_at);
      // The zone can't be read: nothing is saved, and she is told.
      await p.unroute(isOrg); await p.route(isOrg, r => r.abort());
      const n = (await meetings(who)).length;
      await zone("America/Chicago"); await again(5); await T(p, "cal-quick-save").click();
      const cant = await T(p, "cal-quick-why").innerText({ timeout: 15000 });
      ok("§2c with the zone unread, nothing is saved and she is told", cant === "Steward couldn't check your organization's time zone, so nothing was saved. Try again." && (await meetings(who)).length === n, cant);
      await p.unroute(isOrg); await T(p, "cal-quick-save").click();
      await T(p, "cal-quick-form").waitFor({ state: "detached", timeout: 15000 });
      ok("§2c ...and pressing again, once it can be read, books it", (await meetings(who)).length === n + 1);
    } finally { await zone(NY); await ctx.close(); }
  });
  // PR review, round 1. The Calendar's own Reschedule and its drag, over the two clock changes of a year still ahead.
  const y = +civilDay().slice(0, 4) + 1, plus = (d, n) => new Date(Date.parse(d + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
  const sunday = (d, nth) => plus(d, (7 - new Date(d + "T12:00:00Z").getUTCDay()) % 7 + 7 * (nth - 1));
  const spring = sunday(`${y}-03-01`, 2), autumn = sunday(`${y}-11-01`, 1), us = d => `${d.slice(5, 7)}/${d.slice(8)}/${d.slice(0, 4)}`;
  const at9 = async (who, day, hour) => {   // a new person, so the meeting is their next step, booked at an hour UTC, and its row
    await q(`INSERT INTO donors (id,org_id,name,email,kind,person_types,created_by,created_by_name) VALUES ($1,$2,$3,$4,'person','["donor"]'::jsonb,'system:test','test')`, [who, ORG, "Perpetua " + who.slice(7), `${who}@example.org`]);
    const s = `${day}T${hour}:00:00.000Z`, r = await api("POST", `/donors/${who}/book-visit`, { startsAt: s, endsAt: new Date(Date.parse(s) + 3600e3).toISOString(), title: "Tea" });
    if (r.status >= 300) throw new Error("booking: " + JSON.stringify(r.body));
    return last(who);
  };
  const row = async id => (await q(`SELECT starts_at, ends_at FROM calendar_events WHERE id=$1`, [id]))[0];
  const stepOf = async id => { const [s] = await q(`SELECT due_date::text AS d, due_time AS t FROM threads WHERE org_id=$1 AND calendar_event_id=$2`, [ORG, id]); return s ? `${s.d.slice(0, 10)}T${s.t}` : null; };
  const onDay = async (p, day) => { await p.goto(`${APP}/app/calendar?day=${day}`, { waitUntil: "domcontentloaded" }); const b = p.locator(`[data-testid="cal-col"][data-day="${day}"] [data-testid="cal-item"][data-type="meeting"]`).first(); await b.waitFor({ timeout: 30000 }); return b; };
  const moved = p => p.waitForResponse(r => /\/move$/.test(r.url()) && r.request().method() === "POST", { timeout: 15000 });

  await leg("§2c Reschedule over a clock change", async () => {
    const ctx = await signedIn({ timezoneId: "America/Los_Angeles" }), p = await ctx.newPage();
    const resched = async (day, to, time) => { await (await onDay(p, day)).click(); await T(p, "cal-card-reschedule").click(); await type(T(p, "cal-card"), "New day", us(to)); if (time) await type(T(p, "cal-card"), "New time", time); };
    const go = async () => { const done = moved(p); await T(p, "cal-card-reschedule-save").click(); await done; };
    try {
      let m = await at9("d_f222_spring", plus(spring, -4), "14");
      await resched(plus(spring, -4), plus(spring, 3));
      ok("§2c Reschedule says whose clock its boxes are", await note(T(p, "cal-card")) === said("9:00 AM", "6:00 AM"), await note(T(p, "cal-card")));
      await go(); let r = await row(m.id);
      ok("§2c Reschedule to the week after the clocks change keeps 9 AM, its hour and its next step", wall(r.starts_at) === `${plus(spring, 3)}T09:00` && r.ends_at - r.starts_at === 3600e3 && await stepOf(m.id) === `${plus(spring, 3)}T09:00`, { at: wall(r.starts_at), step: await stepOf(m.id) });
      const back = moved(p); await p.getByRole("button", { name: "Undo", exact: true }).first().click(); await back;
      ok("§2c ...and Undo puts back the exact moments", +(await row(m.id)).starts_at === +m.starts_at && +(await row(m.id)).ends_at === +m.ends_at, await row(m.id));
      await resched(plus(spring, -4), spring, "2:30 AM"); await go();
      const no = await T(p, "cal-note").innerText({ timeout: 15000 });
      ok("§2c ...a time the clocks skip is refused, and nothing moves", /^There is no 2:30 AM on March \d+, \d{4}, because the clocks change that night\./.test(no) && +(await row(m.id)).starts_at === +m.starts_at, no);
      m = await at9("d_f222_autumn", plus(autumn, -11), "13");
      await resched(plus(autumn, -11), plus(autumn, 3), "2:00 PM"); await go(); r = await row(m.id);
      ok("§2c Reschedule over the autumn change, with 2 PM typed, is at 2 PM", wall(r.starts_at) === `${plus(autumn, 3)}T14:00` && await stepOf(m.id) === `${plus(autumn, 3)}T14:00`, { at: wall(r.starts_at), step: await stepOf(m.id) });
    } finally { await ctx.close(); }
  });
  await leg("§2c a drag over a clock change", async () => {
    const ctx = await signedIn({ timezoneId: "America/Los_Angeles", viewport: { width: 1440, height: 1000 } }), p = await ctx.newPage();
    try {
      const m = await at9("d_f222_drag", plus(spring, -1), "14"), b = await (await onDay(p, plus(spring, -1))).boundingBox(), w = (await T(p, "cal-col").first().boundingBox()).width;
      const done = moved(p); await p.mouse.move(b.x + 20, b.y + 10); await p.mouse.down(); await p.mouse.move(b.x + 20 + w / 2, b.y + 10); await p.mouse.move(b.x + 20 + w, b.y + 10); await p.mouse.up(); const sent = await done;
      const r = await row(m.id);
      ok("§2c a drag from Saturday 9 AM to the Sunday the clocks change lands on 9 AM, for an hour", wall(r.starts_at) === `${spring}T09:00` && r.ends_at - r.starts_at === 3600e3, { at: wall(r.starts_at), sent: sent.request().postData(), said: await sent.text() });
    } finally { await ctx.close(); }
  });
  await leg("§2c moved elsewhere while Move it is open", async () => {
    const ctx = await signedIn({ timezoneId: NY }), p = await ctx.newPage();
    try {
      const who = "d_f222_open", day = plus(civilDay(), 4), m = await at9(who, day, "19");
      await p.goto(`${APP}/donors/${who}`, { waitUntil: "domcontentloaded" });
      const card = T(p, "dp-meeting-card"); await card.waitFor({ timeout: 30000 }); await card.getByRole("button", { name: "Move it" }).click(); await card.getByLabel("Minutes").waitFor();
      const s = `${day}T21:00:00.000Z`; await api("POST", `/calendar/events/${m.id}/move`, { startsAt: s, endsAt: `${day}T22:00:00.000Z` });
      // Her page reads again because she books another visit, and that Save says it is working from the press.
      let let_go; const held = new Promise(z => { let_go = z; }), isOrg = u => /\/org$/.test(u.pathname);
      await p.route(isOrg, async r => { await held; await r.continue(); });
      await T(p, "dp-book-visit").first().click(); const f = T(p, "dp-book-form");
      await type(f, "Day", us(plus(day, 60))); await type(f, "Time", "9:00 AM"); await f.getByRole("button", { name: "Add to my calendar" }).click();
      ok("§2c Save says Saving… from the press, while it waits for the zone", await f.getByRole("button", { name: "Saving…" }).waitFor({ timeout: 3000 }).then(() => true, () => false));
      const read = p.waitForResponse(r => /\/relationship/.test(r.url()), { timeout: 15000 }).catch(() => null); let_go(); await read; await p.waitForTimeout(500);
      const box = await card.getByLabel("Time", { exact: true }).inputValue(); await card.getByLabel("Minutes").fill("90");
      const done = moved(p); await card.locator("form").getByRole("button", { name: "Move it" }).click(); await done;
      const r = await row(m.id), saved = wall(r.starts_at).slice(11), shown = new Date(`2000-01-01 ${box}`).toTimeString().slice(0, 5);
      ok("§2c a meeting moved elsewhere while Move it is open: the box follows it, and the time saved is the time in the box", saved === shown && +r.starts_at === Date.parse(s) && r.ends_at - r.starts_at === 5400e3, { box, saved });
    } finally { await ctx.close(); }
  });
  await leg("§2c the now line", async () => {
    const ctx = await signedIn({ timezoneId: "America/Los_Angeles" }), p = await ctx.newPage();
    try {
      const at = new Date(`${civilDay()}T17:00:00Z`); await p.clock.setFixedTime(at);
      await p.goto(`${APP}/app/calendar`, { waitUntil: "domcontentloaded" }); await T(p, "cal-now").waitFor({ timeout: 30000 });
      const top = parseFloat(await T(p, "cal-now").evaluate(e => e.style.top)), want = (+wall(at).slice(11, 13) - 7) * 48;
      ok("§2c the Calendar's now line is on the organization's clock", top === want, { top, want });
    } finally { await ctx.close(); }
  });
}
module.exports = { meetingsOnTheOrgClock };
