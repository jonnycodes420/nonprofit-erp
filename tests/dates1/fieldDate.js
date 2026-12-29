// tests/dates1/fieldDate.js · FIX-116. §6 of tests/dates1.test.js: A JOURNEY
// THAT STARTS FROM A DATE THE ORGANIZATION KEEPS ITSELF.
//
// Twelve cases, numbered as the brief numbers them. Dates near today are worked
// from the org's own today, because a value saved through the app starts what
// it starts at once. The every-year and far-side-of-midnight cases run the
// sweep at an instant years ahead, for dates first due then.
//
// HOW IT WOULD GO RED: a window that is one exact day (2, 3); today's year in
// the event key, which starts a January date twice (4); a reminder that stays
// behind when its date moves, or never comes back (6); a cast that one "spring"
// breaks (7); a card that names people the sweep doesn't start (10); a call
// spaced past the visit it is for (12); a file that sets off mail (9); a moved
// date counted as a step somebody skipped, or a hand skip that stops counting
// once the date moves; a card that shows the export's words (FIX-196).
"use strict";

module.exports = async function fieldDate({ ok, q, api, sleep, makeOrg, section, captured }) {
  const ORG = "org_dates1fd", WEST = "org_dates1fw", OTHER = "org_dates1fo";
  const tok = await makeOrg(ORG, "fd", "America/New_York");
  const tokW = await makeOrg(WEST, "fw", "America/Los_Angeles");
  const tokO = await makeOrg(OTHER, "fo", "America/New_York");
  const add = (iso, n) => new Date(Date.parse(iso + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);
  const today = (await api("GET", "/journeys", tok)).body.today;
  const field = async (t, label, type = "date", entity = "donor") => (await api("POST", "/custom-fields", t, { entity, label, type })).body;
  const visit = await field(tok, "Pledge visit"), wed = await field(tok, "Wedding anniversary");
  const CALL = [{ type: "follow_up", label: "Call about the visit", offsetDays: 0 }];
  const make = (t, name, tf, steps = CALL, extra = {}) => api("POST", "/journeys", t, { name, trigger: "field_date", triggerFilters: tf, steps, priority: 50, ...extra });
  const sweep = (t, at) => api("POST", "/journeys/run-sweep", t, at ? { now: at } : {});
  const put = (t, id, key, value) => api("PUT", `/donors/${id}/custom-fields`, t, { values: { [key]: value } });
  const person = (org, id, name, cf = {}, extra = {}) => q(`INSERT INTO donors (id,org_id,name,email,custom_fields,do_not_contact,created_by,created_by_name)
      VALUES ($1,$2,$3,$4,$5::jsonb,$6,'system:test','test')`, [id, org, name, `${id}@dates1.local`, JSON.stringify(cf), extra.dnc === true]);
  const plans = (tpl, donor) => q(`SELECT p.id, p.donor_id, p.status, p.trigger_event, p.end_reason, p.created_by,
      (SELECT json_agg(json_build_object('due', s.due_date, 'status', s.status, 'label', s.label) ORDER BY s.seq) FROM cultivation_plan_steps s WHERE s.plan_id=p.id) AS steps
      FROM cultivation_plans p WHERE p.template_id=$1 ${donor ? "AND p.donor_id=$2" : ""} ORDER BY p.created_at, p.id`, donor ? [tpl, donor] : [tpl]);
  const live = async (tpl, donor) => (await plans(tpl, donor)).filter(p => p.status === "active");
  const lines = async donor => (await q(`SELECT note FROM interactions WHERE donor_id=$1 ORDER BY created_at`, [donor])).map(r => r.note).join(" | ");
  const threads = async donor => (await q(`SELECT COUNT(*)::int AS n FROM threads WHERE donor_id=$1 AND closed_at IS NULL`, [donor]))[0].n;
  // A connection of this suite's own, holding a row until end(); waited(): something is now queued behind it.
  const lock = async (sql, params) => {
    const c = new (require("pg").Client)({ connectionString: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest", ssl: false });
    await c.connect(); await c.query("BEGIN"); await c.query(sql, params);
    return { pid: c.processID, end: async () => { await c.query("COMMIT"); await c.end(); }, letGo: async () => { await c.query("ROLLBACK"); await c.end(); } };
  };
  const waited = async h => { for (let i = 0; i < 80; i++) { if ((await q(`SELECT 1 FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid)) LIMIT 1`, [h.pid])).length) return true; await sleep(100); } return false; };
  const names = list => list.map(r => r.name).sort().join(", ");
  const mail0 = captured.length;
  const V = visit.key;
  let main;

  await section("§6 the window", async () => {
    ok("§6 the date is offered", ((await api("GET", "/journeys", tok)).body.dateFields || []).some(f => f.id === visit.id && f.label === "Pledge visit"));
    const r = await make(tok, "Before a pledge visit", { fieldId: visit.id, daysBefore: 7 }, [...CALL, { type: "follow_up", label: "Say thank you", offsetDays: 8 }]);
    ok("§6 a journey starts from it, once by default", r.status === 201, JSON.stringify(r.body).slice(0, 300));
    main = r.body.id;
    await person(ORG, "fd_seven", "Sev Seven", { [V]: add(today, 7) });
    await person(ORG, "fd_late", "Lat Later", { [V]: add(today, 5) });
    await person(ORG, "fd_word", "Wes Word", { [V]: "spring" });
    await person(ORG, "fd_past", "Pat Past", { [V]: add(today, -1) });
    await person(ORG, "fd_far", "Fay Far", { [V]: add(today, 30) });
    await person(ORG, "fd_dnc", "Don Donot", { [V]: add(today, 3) }, { dnc: true });
    await person(ORG, "fd_typed", "Ty Typed");

    // (10) the card and the dialog, before anything runs
    const card = (await api("GET", `/journeys/${main}/field-date`, tok)).body;
    const dialog = (await api("GET", `/journeys/${main}/turn-on`, tok)).body.fieldDate;
    const list = (await api("GET", `/journeys/${main}/field-date?rows=coming`, tok)).body;
    const said = names(card.people.filter(p => p.startsToday));
    ok("§6 (10) the card, the dialog and the list behind them name the same people", card.total === 3 && card.startsToday === 2
      && names(card.people) === names(dialog.people) && names(card.people) === names(list.people), JSON.stringify({ card, dialog }).slice(0, 500));
    ok("§6 (10) it says who is left out and why", ["passed", "unreadable", "do_not_contact"].every(k => card.leftOut.some(l => l.key === k && l.count === 1)), JSON.stringify(card.leftOut));
    ok("§6 (10) the dialog counts who starts today", dialog.dialog.count.startsWith("2 people start today, and 1 more by "), dialog.dialog.count);
    const on = await api("PATCH", `/journeys/${main}`, tok, { enabled: true });
    const started = await q(`SELECT d.name FROM cultivation_plans p JOIN donors d ON d.id=p.donor_id WHERE p.template_id=$1`, [main]);
    ok("§6 (10) and turning it on starts exactly them", on.status === 200 && names(started) === said && said === "Lat Later, Sev Seven", `${names(started)} / ${said}`);
    // (1)
    await sweep(tok); await sweep(tok);
    const seven = await plans(main, "fd_seven");
    ok("§6 (1) 7 days away starts that day, and a second sweep starts nobody", seven.length === 1 && seven[0].steps[0].due === today
      && seven[0].trigger_event === `field_date:${visit.id}:${add(today, 7)}` && (await plans(main)).length === 2, JSON.stringify(seven));
    ok("§6 (1) it is stamped as the journey's own", seven[0].created_by === "system:journey");
    // (2)
    const late = await plans(main, "fd_late");
    ok("§6 (2) a sweep that missed two days still starts them, once, and later steps keep their distance to the date", late.length === 1
      && late[0].steps[0].due === today && late[0].steps[1].due === add(today, 6), JSON.stringify(late));
    // (3)
    const p3 = await put(tok, "fd_typed", V, add(today, 3));
    ok("§6 (3) typed 3 days ahead, it starts there and then", p3.status === 200 && (await live(main, "fd_typed")).length === 1 && await threads("fd_typed") === 1);
    ok("§6 (3) yesterday's never does", (await plans(main, "fd_past")).length === 0);
    // (7)
    ok("§6 (7) \"spring\" on one person stops nobody else", (await plans(main, "fd_word")).length === 0 && (await plans(main)).length === 3);
    const skip = await q(`SELECT reason FROM journey_start_skips WHERE template_id=$1 AND donor_id='fd_dnc'`, [main]);
    ok("§6 do not contact is refused, with the reason written down", skip.length === 1 && skip[0].reason === "do_not_contact" && (await plans(main, "fd_dnc")).length === 0);
  });

  await section("§6 the date changes", async () => {
    const d = "fd_seven", was = add(today, 7);
    await put(tok, d, V, add(today, 30));
    let p = await plans(main, d);
    ok("§6 (6) moved before the call: the plan stops and its step closes", p.length === 1 && p[0].status === "abandoned" && p[0].end_reason === "date_changed"
      && p[0].steps.every(s => s.status === "skipped") && await threads(d) === 0, JSON.stringify(p));
    ok("§6 (6) and the timeline says so once", /Sev Seven's pledge visit moved to .+\. The .+ reminder was taken off the list\. A new one starts .+\./.test(await lines(d)), await lines(d));
    await put(tok, d, V, was);
    ok("§6 (6) moved back again, they are reminded again", (await live(main, d)).length === 1 && await threads(d) === 1, JSON.stringify(await plans(main, d)));
    await put(tok, d, V, "");
    ok("§6 (6) cleared: it stops, and nothing new starts", (await live(main, d)).length === 0 && await threads(d) === 0 && /Sev Seven has no pledge visit now\. Their reminder was taken off the list\. Nothing else changed\./.test(await lines(d)), await lines(d));
    // after the call
    const l = "fd_late";
    const [th] = await q(`SELECT thread_id, id FROM cultivation_plan_steps WHERE plan_id=(SELECT id FROM cultivation_plans WHERE template_id=$1 AND donor_id=$2) AND seq=1`, [main, l]);
    await q(`UPDATE threads SET closed_at=now(), close_kind='dismissed', close_reason='handled_outside' WHERE id=$1`, [th.thread_id]);
    await q(`UPDATE cultivation_plan_steps SET status='done', closed_at=now() WHERE id=$1`, [th.id]);
    await put(tok, l, V, add(today, 40));
    p = await plans(main, l);
    ok("§6 (6) moved after the call: the call stays on record, what was left closes", p.length === 1 && p[0].steps[0].status === "done" && p[0].steps[1].status === "skipped"
      && /The .+ call stays on record\./.test(await lines(l)), JSON.stringify(p) + await lines(l));
    // by hand
    const t = "fd_typed", [run] = await live(main, t);
    const stop = await api("POST", `/plans/${run.id}/stop`, tok, {});
    await sweep(tok);
    ok("§6 (6) taken off by hand, it does not come back while the date is the same", stop.status === 200 && (await plans(main, t)).length === 1, stop.status);
  });

  // FIX-196. A date that moves closes its reminder's steps, and nobody skipped those.
  await section("§6 the numbers", async () => {
    const met = await field(tok, "Lunch date"), K = met.key;
    const j = (await make(tok, "Before a lunch", { fieldId: met.id, daysBefore: 7 }, [...CALL, { type: "follow_up", label: "Say thank you", offsetDays: 20 }], { enabled: true })).body.id;
    const count = async () => { const f = (await api("GET", `/journeys/${j}/stats`, tok)).body.figures; const of = k => f.find(x => x.key === k).value;
      const rows = (await api("GET", `/journeys/${j}/rows?rows=skipped`, tok)).body; return { entered: of("entered"), exited: of("exited"), skipped: of("skipped"), rows: rows.count, who: rows.donors.map(r => r.name).join() }; };
    const is = (c, e, x, s) => c.entered === e && c.exited === x && c.skipped === s && c.rows === s;
    await person(ORG, "fd_mov", "Mo Moved"); await person(ORG, "fd_hnd", "Hope Handed");
    await put(tok, "fd_mov", K, add(today, 3));
    await put(tok, "fd_mov", K, add(today, 40));
    let c = await count();
    ok("§6 a moved date is one entered, one exited and no step skipped, and the rows agree", is(c, 1, 1, 0), JSON.stringify(c));
    await put(tok, "fd_hnd", K, add(today, 3));
    const [first] = await q(`SELECT s.id FROM cultivation_plan_steps s JOIN cultivation_plans p ON p.id=s.plan_id WHERE p.template_id=$1 AND p.donor_id='fd_hnd' AND s.seq=1`, [j]);
    const skip = await api("POST", `/plan-steps/${first.id}/skip`, tok, { reason: "Saw her on Sunday" });
    c = await count();
    ok("§6 a step a person skips counts", skip.status === 200 && is(c, 2, 1, 1), JSON.stringify(c));
    await put(tok, "fd_hnd", K, add(today, 40));
    c = await count();
    ok("§6 and still counts, alone, after that person's date moves too", is(c, 2, 2, 1) && c.who === "Hope Handed", JSON.stringify(c));
  });

  // FIX-196. A screen reads in words; a file reads back in exactly.
  await section("§6 the words on the card", async () => {
    const S = await import("../../shared/customFieldShape.js");
    const cases = [["date", "2027-02-07", "Feb 7, 2027", "2027-02-07"], ["date", "spring", "spring", "spring"], ["money", 123450, "$1,234.50", "1234.50"], ["money", 0, "$0.00", "0.00"],
      ["checkbox", true, "Yes", "true"], ["checkbox", false, "No", "false"], ["multi_select", ["Reading", "Music"], "Reading, Music", "Reading; Music"], ["text", "Addie", "Addie", "Addie"], ["date", null, "", ""]];
    const off = cases.filter(([type, v, screen, file]) => S.showCustomValue({ type }, v) !== screen || S.renderCustomValue({ type }, v) !== file);
    ok("§6 a screen says Feb 7, 2027, $1,234.50, Yes; the export keeps 2027-02-07, 1234.50, true", off.length === 0, JSON.stringify(off));
    const fs = require("fs"), read = f => fs.readFileSync(require("path").join(__dirname, "../..", f), "utf8");
    const screens = ["RailFacts", "GivingTab"].filter(f => /renderCustomValue/.test(read(`client/src/components/profile/${f}.jsx`)));
    const files = ["client/src/components/profile/useProfileFiles.jsx", "server/org/data.js", "server/donors/records.js"].filter(f => /showCustomValue/.test(read(f)) || !/renderCustomValue/.test(read(f)));
    ok("§6 the profile uses the screen's words and every export the file's", screens.length === 0 && files.length === 0, JSON.stringify({ screens, files }));
  });

  await section("§6 every year", async () => {
    const W = wed.key;
    await person(ORG, "fd_jan", "Jan Early", { [W]: "2031-01-03" });
    await person(ORG, "fd_leap", "Lee Leap", { [W]: "2032-02-29" });
    const y = (await make(tok, "Before an anniversary", { fieldId: wed.id, daysBefore: 7, every: "year" }, CALL, { enabled: true })).body.id;
    const at = d => sweep(tok, `${d}T15:00:00Z`);
    const done = async () => { await q(`UPDATE cultivation_plan_steps SET status='done' WHERE plan_id IN (SELECT id FROM cultivation_plans WHERE template_id=$1)`, [y]);
      await q(`UPDATE cultivation_plans SET status='done' WHERE template_id=$1 AND status='active'`, [y]); await q(`DELETE FROM threads WHERE donor_id IN ('fd_jan','fd_leap')`); };
    const n = async id => (await plans(y, id)).length;
    await at("2029-12-27");
    ok("§6 (4) never before the first date itself", await n("fd_jan") === 0);
    await at("2030-12-26"); const early = await n("fd_jan");
    await at("2030-12-27"); const first = await n("fd_jan"); await done();
    await at("2031-01-03"); const again = await n("fd_jan");
    await at("2031-12-27"); const next = await n("fd_jan");
    ok("§6 (4) January 3 starts December 27, not again on January 3, and again the next December", early === 0 && first === 1 && again === 1 && next === 2, JSON.stringify({ early, first, again, next }));
    const keys = (await plans(y, "fd_jan")).map(p => p.trigger_event.split(":").pop()).join();
    ok("§6 (4) the year it is held to is the date's, not the day it started", keys === "2031,2032", keys);
    await done();
    await at("2032-02-22"); await done();
    await at("2033-02-20"); const before = await n("fd_leap");
    await at("2033-02-21"); const leap = await plans(y, "fd_leap");
    ok("§6 (5) February 29 is the 28th in a year without one", before === 1 && leap.length === 2 && leap[1].trigger_event === `field_date:${wed.id}:2033`, JSON.stringify(leap.map(p => p.trigger_event)));
    await api("PATCH", `/journeys/${y}`, tok, { enabled: false });
  });

  await section("§6 refusals and races", async () => {
    const theirs = await field(tokO, "Pledge visit"), gift = await field(tok, "Pickup day", "date", "gift"), text = await field(tok, "Favorite song", "text");
    const no = [];
    for (const f of [theirs, gift, text]) no.push((await make(tok, "No", { fieldId: f.id })).status);
    ok("§6 (8) another organization's date, a gift's, and a field that isn't a date are refused", no.every(s => s === 404), no.join());
    const board = await field(tok, "Board review");
    const two = (await make(tok, "Before a board review", { fieldId: board.id, daysBefore: 7 }, CALL, { enabled: true })).body.id;
    await person(ORG, "fd_two", "Tig Twice", { [board.key]: add(today, 2) });
    await Promise.all([sweep(tok), sweep(tok)]);
    ok("§6 (8) two sweeps at once make one plan", (await plans(two, "fd_two")).length === 1);
    // it can't send by itself
    const auto = (await api("GET", `/journeys/${main}/auto`, tok)).body.steps;
    const sends = "A reminder that starts from your own date can't send by itself. Steward writes it, and you send it.";
    ok("§6 no step of it can be set to send itself", auto.length > 0 && auto.every(s => s.canTurnOn === false && s.reason === sends), JSON.stringify(auto).slice(0, 200));
    const refused = await api("POST", `/journeys/${main}/steps/0/auto`, tok, { on: true });
    ok("§6 and the server refuses it", refused.status >= 400, refused.status);
    const plain = (await api("POST", "/journeys", tok, { name: "Plain", trigger: "by_hand", steps: CALL })).body.id;
    await q(`INSERT INTO journey_auto_steps (id,org_id,template_id,seq,email_template_id,words_hash,turned_on_by,turned_on_by_name,created_by,created_by_name) VALUES ('jas_fd116',$1,$2,0,'none','x','system:test','test','system:test','test')`, [ORG, plain]);
    const change = await api("PATCH", `/journeys/${plain}`, tok, { trigger: "field_date", triggerFilters: { fieldId: visit.id } });
    ok("§6 a journey with a step that sends itself can't be moved onto it", change.status === 409 && change.body.message === sends, JSON.stringify(change.body));
    // archiving
    const ask = await api("POST", `/custom-fields/${board.id}/archive`, tok, {});
    const still = (await q(`SELECT archived_at FROM custom_field_defs WHERE id=$1`, [board.id]))[0].archived_at;
    ok("§6 archiving a date a journey uses is refused until she says yes", ask.status === 409 && ask.body.error === "confirm_first" && !still && /"Before a board review" starts from this date\./.test(ask.body.sentence), JSON.stringify(ask.body));
    await api("POST", `/custom-fields/${board.id}/archive`, tok, { confirm: true });
    const row = async () => (await api("GET", "/journeys", tok)).body.journeys.find(j => j.id === two);
    const off = await row(), turn = await api("PATCH", `/journeys/${two}`, tok, { enabled: true });
    ok("§6 yes archives it, turns the journey off and says why; it can't be turned on", off.enabled === false && off.fieldDate.offWhy === "Off. Its date, Board review, is archived. Restore it, or pick another date."
      && turn.status === 409 && (await live(two, "fd_two")).length === 1, JSON.stringify({ off: off.fieldDate, turn: turn.status }));
    await api("POST", `/custom-fields/${board.id}/restore`, tok, {});
    ok("§6 restoring brings the date back and does not turn it on", (await row()).enabled === false && (await row()).fieldDate.offWhy === null);
  });

  await section("§6 a file", async () => {
    const tour = await field(tok, "Site tour"), K = tour.key;
    const j = (await make(tok, "Before a tour", { fieldId: tour.id, daysBefore: 7 }, CALL, { enabled: true })).body.id;
    await person(ORG, "fd_here", "Hal Here");
    const donors = [...Array(50)].map((_, i) => ({ name: `Old Tour ${i}`, email: `old${i}@fdfile.test`, customFields: { [K]: add(today, -30 - i) } }))
      .concat([1, 2, 3, 4].map(i => ({ name: `New Tour ${i}`, email: `new${i}@fdfile.test`, customFields: { [K]: add(today, i) } })))
      .concat([{ name: "Hal Here", email: "fd_here@dates1.local", customFields: { [K]: add(today, 6) } }]);
    const id = "imp_fd116file";
    const imp = await api("POST", "/donors/import-combined", tok, { donors, gifts: [], identityResolved: true, linkToExisting: true, importId: id });
    await api("POST", "/imports", tok, { id, name: "Tours", sourceFilename: "tours.csv", shape: "workbook", rowsIn: 55, giftsCreated: 0, donorsCreated: 54, summary: { donorsMatched: 1 } });
    ok("§6 (9) the import's own summary says who starts today", imp.status === 200 && (imp.body.remindersToday || []).length === 1 && imp.body.remindersToday[0].n === 5, JSON.stringify(imp.body.remindersToday || imp.body).slice(0, 300));
    let n = 0; for (let i = 0; i < 40 && (n = (await live(j)).length) < 5; i++) await sleep(250);
    ok("§6 (9) 50 past and 5 in the window starts 5", n === 5 && (await plans(j)).length === 5, n);
    ok("§6 (9) and sends nothing", captured.length === mail0, JSON.stringify(captured.slice(mail0)).slice(0, 200));
    // The undo is held half way, after it stopped the reminders and before its people reach the trash, and a sweep runs:
    // PR 973's CI met this by chance (run 52312590602). The row of somebody it changed is locked, so putting their date back waits.
    const hold = await lock(`SELECT 1 FROM donors WHERE org_id=$1 AND id='fd_here' FOR NO KEY UPDATE`, [ORG]);
    // Counted by the four people the file made and by new plans, not by which sweep made them: the server's own sweep can get there
    // before this one (PR 980's CI, run 52365133479: 5 before, 0 left for this one to start).
    const first = new Set((await live(j)).map(p => p.id));
    const undoing = api("POST", `/imports/${id}/reverse`, tok, {});
    const held = await waited(hold);
    const made = async () => (await live(j)).filter(p => p.donor_id !== "fd_here");
    let left = 4; for (let i = 0; i < 80 && (left = (await made()).filter(p => first.has(p.id)).length); i++) await sleep(100);   // the undo has stopped the file's own
    const sw = (await sweep(tok)).body;
    const again = (await made()).filter(p => !first.has(p.id)).length;
    await hold.end();
    const un = await undoing;
    ok("§6 (9) the undo was held half way, and a sweep started 4 of them again", held && first.size === 5 && left === 0 && again === 4, JSON.stringify({ held, first: first.size, left, again, sw }));
    for (let i = 0; i < 40 && (n = (await live(j)).length); i++) await sleep(250);
    const kept = await q(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1 AND created_import_id=$2 AND deleted_at IS NULL`, [ORG, id]);
    ok("§6 (9) undone, those 5 stop, and a reminder doesn't keep a person the file made", un.status === 200 && n === 0 && kept[0].n === 0 && await threads("fd_here") === 0, JSON.stringify({ n, kept, un: un.body }).slice(0, 400));

    // And a start that had read somebody just before they went to the trash.
    // The server's own sweep can start them between being added and being held (PR 1036's CI, run 52418594359): that start was
    // before the trash, so it proves nothing here. Take their date away again and hold somebody nobody has started.
    let gone, bin;
    for (let i = 1; i <= 10 && !bin; i++) {
      gone = `fd_gone${i}`;
      await person(ORG, gone, `Gwen Gone ${i}`, { [K]: add(today, 2) });
      const h = await lock(`UPDATE donors SET deleted_at=NOW() WHERE org_id=$1 AND id=$2`, [ORG, gone]);
      if ((await live(j, gone)).length === 0) bin = h; else { await h.letGo(); await put(tok, gone, K, null); }
    }
    ok("§6 (9) somebody is held who hasn't been started", !!bin, gone);
    const sweeping = sweep(tok), late = await waited(bin);
    await bin.end();
    await sweeping;
    ok("§6 (9) a start already under way doesn't land on somebody moved to the trash", late && (await live(j, gone)).length === 0, JSON.stringify({ late, live: await live(j, gone) }).slice(0, 300));

    // The spreadsheet door took "Site tour" for the gifts' date, and on a list of people the dates went nowhere.
    const grid = [["Name", "Email", "Site tour"], ["Sue Sheet", "sue@fdfile.test", add(today, 3)], ["Stan Sheet", "stan@fdfile.test", add(today, 60)], ["Stella Sheet", "stella@fdfile.test", "after lunch"]];
    const sh = await api("POST", "/sheet-import/commit", tok, { importId: "imp_sheet_fd116", fileName: "tours.csv", sheets: [{ name: "Sheet1", grid }] });
    const got = await q(`SELECT name, custom_fields->>$2 AS v FROM donors WHERE org_id=$1 AND email LIKE 's%@fdfile.test' ORDER BY name`, [ORG, K]);
    for (let i = 0; i < 40 && (n = (await live(j)).length) < 1; i++) await sleep(250);
    ok("§6 (9) the spreadsheet door puts them in the same field, and says who starts today", sh.status === 201 && (sh.body.remindersToday || []).map(r => r.n).join() === "1"
      && got.map(r => r.v || "").join() === `${add(today, 60)},,${add(today, 3)}` && n === 1, JSON.stringify({ s: sh.status, r: sh.body.remindersToday || sh.body.message, got, n }).slice(0, 400));
  });

  await section("§6 midnight", async () => {
    const f = await field(tokW, "Pledge visit");
    const w = (await make(tokW, "On the day", { fieldId: f.id }, CALL, { enabled: true })).body.id;
    await person(WEST, "fw_mid", "Mia Midnight", { [f.key]: "2031-06-10" });
    await sweep(tokW, "2031-06-10T05:00:00Z"); const eve = (await plans(w)).length;   // 10 PM on the 9th in Los Angeles
    await sweep(tokW, "2031-06-10T08:00:00Z"); const day = (await plans(w)).length;   // 1 AM on the 10th
    await sweep(tokW, "2031-06-11T08:00:00Z");
    ok("§6 (11) the day is the organization's own, on either side of midnight", eve === 0 && day === 1 && (await plans(w)).length === 1, `${eve} ${day}`);
  });

  await section("§6 room for the visit", async () => {
    const d = "fd_busy", due = add(today, 7);
    await person(ORG, d, "Bea Busy");
    const other = (await api("POST", "/journeys", tok, { name: "Major donor care", trigger: "by_hand", priority: 90, enabled: true, steps: [{ type: "follow_up", label: "Lunch", offsetDays: 6 }] })).body.id;
    await api("POST", `/journeys/${other}/apply`, tok, { donorIds: [d] });
    await put(tok, d, V, due);
    const [p] = await live(main, d);
    ok("§6 (12) a step in another journey that week doesn't push the call to the visit or past it", p && p.steps[0].due < due, JSON.stringify(p));
    // by hand, ahead of its window: counted from the window, held to the date
    await person(ORG, "fd_hand", "Han Hand", { [V]: add(today, 20) });
    const hand = await api("POST", `/journeys/${main}/apply`, tok, { donorIds: ["fd_hand", "fd_past"] });
    const [h] = await plans(main, "fd_hand");
    ok("§6 by hand counts from the window, and a date gone by is refused", hand.body.started === 1 && h.steps[0].due === add(today, 13) && (await plans(main, "fd_past")).length === 0, JSON.stringify(hand.body).slice(0, 300));
  });
  return [ORG, WEST, OTHER];
};
