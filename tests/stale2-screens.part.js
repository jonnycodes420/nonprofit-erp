// tests/stale2-screens.part.js · FIX-90 item 1, folded into tests/stale2.test.js as §P (the fleet, 24 Dec on 62d68818).
//
// FIX-87's census asked whether each REMOVING route names a table some screen hears. All eleven the fleet found stale
// named one. The screens failed for three other reasons, and each is walked here, by the screen and not by the route:
//   · it read once and listened for nothing (planned gifts, a journey's steps, who the board pack goes to)
//   · it read again before the worker had finished, and the late change was marked as already seen
//   · it was a change or an addition, which that census never asked about
// Each step makes one change and compares the page with the page after a reload, line for line, in a window in front and
// in one behind another (tests/lib/screenAsReloaded.js). A step whose reload shows nothing new fails: it proves nothing.
// Red on main (74dda0970): planned gift made and deleted, journey step added, recipients saved, and all four late rows.
"use strict";
const { walk } = require("./lib/screenAsReloaded");

module.exports = async function screens({ ok, api, q, browser, app, org, tok, session, today }) {
  const T = "p90" + Math.random().toString(36).slice(2, 7), P = s => `${org}_${T}${s}`;   // new records on every run
  const person = (id, name, types = '["donor"]') => q(`INSERT INTO donors (id,org_id,name,email,stage,status,person_types,created_by,created_by_name)
    VALUES ($1,$2,$3,$4,'cultivate','active',$5::jsonb,'system:test','stale2 §P') ON CONFLICT DO NOTHING`, [P(id), org, name, `${id}.${T}@stale2.example.org`, types]);
  const idOf = r => { const b = r.body || {}; return b.id || (b.gift || b.event || b.plan || b.report || {}).id; };
  const drain = () => require("./lib/drainQueue").drainQueue(q, { orgId: org, scores: true }).catch(() => null);   // the server finishes what the change set off, the scores included
  const steps = [], reports = {};
  for (const [w, hidden] of [["f", false], ["h", true]]) {
    for (const [i, n] of [["pg", "Ada Quillon"], ["pd", "Bram Oduyale"], ["tk", "Cleo Vargas"], ["pl", "Eli Strandberg"]]) await person(i + w, `${n} ${w}`);
    await person("vo" + w, `Vic Larkspur ${w}`, '["volunteer"]');
    await api("POST", `/donors/${P("vo" + w)}/volunteer-hours`, tok, { date: "2025-11-01", hours: 2, role: "Shelving" });
    const planned = await api("POST", `/donors/${P("pd" + w)}/planned-gifts`, tok, { type: "bequest", estimated_value: 900 });
    const plan = await api("POST", `/donors/${P("pl" + w)}/offline-plans`, tok, { amount: 25, frequency: "monthly", startDate: "2025-11-01" });
    const event = await api("POST", "/events", tok, { name: `Heron Supper ${T}${w}`, date: today, eventType: "gala" });
    const report = await api("POST", "/saved-reports", tok, { name: `Heron givers ${T}${w}`, definition: { entity: "people", columns: ["name"] } });
    ok(`§P the fixtures are there (${hidden ? "behind" : "in front"})`, [planned, plan, event, report].every(r => r.status < 300 && idOf(r)), [planned, plan, event, report].map(r => [r.status, r.body && r.body.error]));
    reports[w] = idOf(report);
    const tab = t => p => p.locator(`[data-tab="${t}"]`).first().click({ timeout: 15000 });
    const profile = i => ({ url: `/donors/${P(i + w)}`, ready: '[data-testid="donor-profile"]' });
    steps.push(
      { hidden, what: "a planned gift made", ...profile("pg"), before: tab("giving"), change: ({ send }) => send("POST", `/donors/${P("pg" + w)}/planned-gifts`, { type: "bequest", estimated_value: 5000 }) },
      { hidden, what: "a planned gift deleted", ...profile("pd"), before: tab("giving"), change: ({ send }) => send("DELETE", `/planned-gifts/${idOf(planned)}`) },
      { hidden, what: "a task added: Next step", ...profile("tk"), change: ({ send }) => send("POST", "/tasks", { title: `Call Cleo ${T}`, donorId: P("tk" + w), dueDate: today }) },
      { hidden, what: "a plan canceled", ...profile("pl"), before: tab("giving"), change: ({ send }) => send("POST", `/offline-plans/${idOf(plan)}/cancel`, { confirmed: true }) },
      { hidden, what: "volunteer hours: the header and Last contact", url: "/app/volunteers", ready: '[data-testid="volunteers-line"]', change: ({ send }) => send("POST", `/donors/${P("vo" + w)}/volunteer-hours`, { date: today, hours: 3, role: "Shelving" }) },
      { hidden, what: "an event deleted", url: "/app/events", shows: `text=Heron Supper ${T}${w}`, sel: '[data-testid="events-list"]', change: ({ send }) => send("DELETE", `/events/${idOf(event)}`) },
    );
  }
  // The journey and the recipients are the organization's own, one each, and any write in the org has the reports counted
  // again, so these go one after the other with nothing else writing.
  const made = await api("POST", "/journeys", tok, { presetKey: "new_donor_first_year" });
  const journey = ((await api("GET", "/journeys", tok)).body.journeys || []).find(j => j.id === made.body.id) || {};
  const last = [false, true].flatMap(hidden => [[
    { hidden, what: "a journey's steps changed", url: "/app/journeys", ready: `text=${journey.name}`, change: ({ send }) => send("PATCH", `/journeys/${journey.id}`, { steps: (journey.steps || []).slice(0, hidden ? 2 : 1) }) },
    { hidden, what: "Board pack recipients saved in Settings", url: "/app/reports?report=board-pack", ready: '[data-testid="board-pack-test"]', change: ({ send }) => send("PATCH", `/orgs/${org}`, { boardPackEmails: [`${hidden ? "h" : "f"}.${T}@stale2.example.org`] }) },
  ], [
    { hidden, what: "a saved report deleted", url: "/app/reports", shows: `text=Heron givers ${T}${hidden ? "h" : "f"}`, change: ({ send }) => send("DELETE", `/saved-reports/${reports[hidden ? "h" : "f"]}`) },
  ]]);
  const say = rows => { for (const r of rows) ok(`§P ${r.what}: right without a reload (window ${r.hidden ? "behind another" : "in front"})`, r.ok, r); };
  // Different records, so the many go side by side; the last two pairs follow in turn.
  say(await walk(browser, app, session, steps, { width: 5, drain }));
  for (const pair of last) say(await walk(browser, app, session, pair, { width: 2, drain }));

  // THE LATE ROW. The server is still working when the screen reads again: what lands then must still reach it. On main
  // anything within 1.5 s of a press was marked as already seen. Written past the app, as a worker writes it: with
  // its job still waiting, which GET /changes/marks counts and the page follows. With nothing waiting the page rightly stops
  // looking about two seconds after a press, and on a busy machine the row could land after that. The job never runs.
  await Promise.all([450, 1000].flatMap(wait => [false, true].map(async hidden => {
    const who = P(`lt${wait}${hidden ? "h" : "f"}`), line = `Late row ${T}${wait}${hidden ? "h" : "f"}`, job = `job_${T}${wait}${hidden ? "h" : "f"}`;
    await q(`INSERT INTO donors (id,org_id,name,stage,status,person_types,created_by,created_by_name) VALUES ($1,$2,$3,'cultivate','active','["donor"]'::jsonb,'system:test','stale2 §P') ON CONFLICT DO NOTHING`, [who, org, `Dev Halloran ${wait}${hidden ? "h" : "f"}`]);
    const { ctx, page } = await require("./lib/screenAsReloaded").open(browser, session, hidden);
    try {
      await page.goto(`${app}/donors/${who}`, { waitUntil: "networkidle", timeout: 60000 });
      await page.locator('[data-testid="donor-profile"]').first().waitFor({ timeout: 20000 });
      await q(`INSERT INTO job_queue (id,name,org_id,key,run_after,created_by,created_by_name) VALUES ($1,'handler:stale2-late',$2,$1,NOW() + INTERVAL '25 seconds','system:test','stale2 §P')`, [job, org]);
      await page.evaluate(([w, d]) => window.__stewardFetch("/tasks", { method: "POST", body: JSON.stringify({ title: "Own task", donorId: w, dueDate: d }) }), [who, today]);
      await page.waitForTimeout(wait);
      await q(`INSERT INTO tasks (id,org_id,title,donor_id,due,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'system:test','stale2 §P')`, [`t_${line.replace(/\W/g, "")}`, org, line, who, today]);
      const seen = await page.getByText(line).first().waitFor({ timeout: 9000 }).then(() => true, () => false);
      ok(`§P a row the server writes ${wait} ms after her press still reaches the profile (window ${hidden ? "behind another" : "in front"})`, seen, { who, line });
    } finally { await ctx.close(); await q(`DELETE FROM job_queue WHERE id=$1`, [job]); }
  })));

  // THE BELL HEARS IT FIRST. The bell reads the same marks, and what it hears in a window behind another waits until she is
  // back. So a late row the bell met before the follow did was marked as heard, and the page stood still (CI, 28 Dec, once on
  // a slow machine). Here the order is forced: the row lands, the bell answers, and the follow then finds nothing new.
  {
    const who = P("bell"), line = `Late row ${T}bell`;
    await q(`INSERT INTO donors (id,org_id,name,stage,status,person_types,created_by,created_by_name) VALUES ($1,$2,'Dev Halloran bell','cultivate','active','["donor"]'::jsonb,'system:test','stale2 §P') ON CONFLICT DO NOTHING`, [who, org]);
    const { ctx, page } = await require("./lib/screenAsReloaded").open(browser, session, true);
    const gate = () => { let open; const p = new Promise(r => { open = r; }); return { p, open }; };
    const within = p => Promise.race([p.then(() => true), new Promise(r => setTimeout(() => r(false), 20000))]);
    try {
      await page.goto(`${app}/donors/${who}`, { waitUntil: "networkidle", timeout: 60000 });
      await page.locator('[data-testid="donor-profile"]').first().waitFor({ timeout: 20000 });
      const following = gate(), landed = gate(), rang = gate();
      let reads = 0, heard = null;
      await page.route("**/atlas/activity", async r => { await landed.p; const a = await r.fetch(); if (!heard) heard = (await a.json()).changes; await r.fulfill({ response: a }); rang.open(); });
      await page.route("**/changes/marks", async r => { if (++reads === 1) return r.continue(); following.open(); await rang.p; await new Promise(z => setTimeout(z, 200)); return r.fulfill({ json: { tables: (heard || {}).tables || {}, pending: 0 } }); });
      await page.evaluate(([w, d]) => window.__stewardFetch("/tasks", { method: "POST", body: JSON.stringify({ title: "Own task", donorId: w, dueDate: d }) }), [who, today]);
      const followed = await within(following.p);
      await q(`INSERT INTO tasks (id,org_id,title,donor_id,due,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'system:test','stale2 §P')`, [`t_${line.replace(/\W/g, "")}`, org, line, who, today]);
      landed.open();
      const bell = await within(rang.p);
      const seen = await page.getByText(line).first().waitFor({ timeout: 9000 }).then(() => true, () => false);
      ok("§P a late row the bell hears first still reaches the profile (window behind another)", followed && bell && !!(heard && heard.tables) && seen, { followed, bell, tables: !!(heard && heard.tables), seen });
      await page.unrouteAll({ behavior: "ignoreErrors" });
    } finally { await ctx.close(); }
  }
};
