// tests/erase2-nowhere.test.js · ERASE-2. ONCE A PERSON IS ERASED NO SCREEN, ANSWER, EXPORT OR TASK NAMES OR LINKS THEM,
// AND EVERY SURFACE COUNTS PEOPLE AND GIFTS THE SAME WAY.
//
// Guards donor data (an erasure) and money (their gifts stay in every total). Fleet, 14 to 15 Dec: "Erased people still
// surface as linked Erased person rows in Atlas exact $5, Atlas volunteer answer, Calendar, Thread, Reports comparison,
// Finance gift-detail export" and "Atlas counts include five erased gift records: December 39 vs 34".
//
//   §1  every surface, as the admin and as a staff member: no stored name, no old name, no link
//   §2  the gifts stay as anonymous gifts: in the file, the ledger and the month's money
//   §3  people counts leave them out, the same on Atlas, Home, Reports and Donors; then the truth check
//   §4  work that starts after the erasure is stored closed, by system:erase-2
//   §4b work that lands while the erasure is being saved (ERASE-2b)
//   §4c several people to the trash while their totals are recomputed (ERASE-2b)
//   §5  scripts/ops/erase2-open-work.js: the dry run counts and writes nothing; --apply closes; twice finds nothing
//   §1b FIX-65: her name typed into somebody else's task, note and the audit log reads "an erased person"
//   §5b scripts/ops/fix65-erased-names.js: the same for rows from before FIX-65
//   §6  in the browser: Home, Tasks, Calendar, Reports comparison, Donors
//
// PLANTED (before this suite was trusted): shared/numbers/giftPerson.js PERSON_NAME returning the person's name turns
// §1 red on the comparison, the gift-detail screen and file and Finance transactions (both roles), and §2 and §6; its
// MEETING_STANDS always true turns §1's Calendar line red. Against main as it was: 19 red.
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { plant } = require("./lib/rowsFromBefore");
const { Client } = require("pg");
const { api, ok, q, browserLegOrSkip } = require("./helpers");
const { freshOrg, run, person, give, PASSWORD, wait } = require("./fleet/lib/org");
const { erase2Org, surfaces, leak, NAMED } = require("./lib/erase2Fixture");
const { assertSurfacesAgree } = require("./lib/surfacesAgree");
const { DIST } = require("./lib/dist");
const { trashPeople } = require("../server/donors/personTrash");
const APP = process.env.APP_URL || "http://localhost:4173";
const ORG = "org_fleet_erase2";

run(async () => {
  const tok = await freshOrg(ORG, "Erase Two (test)");
  const f = await erase2Org(ORG, tok);

  // §1
  for (const [who, t] of [["admin", tok], ["staff", f.staff]]) {
    for (const [label, m, p, b] of surfaces(f)) {
      const r = await api(m, p, t, b);
      const bad = r.status < 300 ? leak(f, r) : null;
      ok(`§1 ${who} · ${label}: no name, no link`, r.status < 300 ? !bad : who === "staff" && r.status === 403, bad || r.status);
    }
  }

  // FIX-65 item 1: her name typed into somebody else's work reads "an erased person": in Tasks, on Home, on Maud's page
  // and in the audit log (which keeps its rows as written, and is read through their redacted copies). PLANTED: the
  // erasure without server/erasure/eraseWords.js takeOut, and resolveAuditNames without its overlay, turn these red.
  const tasks = (await q(`SELECT id, title, notes, done FROM tasks WHERE org_id=$1 AND id = ANY($2)`, [ORG, f.planted]));
  ok("§1b the two tasks that named her stay open and read \"an erased person\"", tasks.length === 2 && tasks.every(t => t.done === 0 && !NAMED.test(t.title + (t.notes || "")))
    && tasks.some(t => t.title === "Ask Orrin to introduce an erased person" && t.notes === "Orrin knows an erased person from the board")
    && tasks.some(t => t.title === "Call an erased person about the Lantern Walk"), tasks);
  const [maudNote] = await q(`SELECT note FROM interactions WHERE org_id=$1 AND donor_id=$2 AND note LIKE 'Maud came with%'`, [ORG, f.maud]);
  ok("§1b the note on Maud's page reads \"an erased person\"", maudNote && maudNote.note === "Maud came with an erased person.", maudNote);
  for (const [label, p] of [["Tasks", "/tasks"], ["Home", "/home/bundle"], ["Maud's page", `/donors/${f.maud}`], ["the audit log", "/audit/log?limit=500"],
                            ["the audit log, searched for her old name", "/audit/log?q=Quillfeather"], ["the audit log as a file", "/audit/log.csv"]]) {
    const r = await api("GET", p, tok), t = typeof r.body === "string" ? r.body : JSON.stringify(r.body || {});
    const m = t.match(/Wrenna|Quillfeather/);
    ok(`§1b ${label}: her name is nowhere`, r.status < 300 && !m, m ? t.slice(Math.max(0, m.index - 120), m.index + 60) : r.status);
  }
  const readAs = await api("GET", "/audit/log?q=an%20erased%20person", tok);
  ok("§1b …and the audit log's task rows read \"an erased person\"", JSON.stringify(readAs.body).includes("Ask Orrin to introduce an erased person"), JSON.stringify(readAs.body).slice(0, 300));
  const [raw] = await q(`SELECT COUNT(*)::int n FROM fin_audit_log WHERE org_id=$1 AND entity_label ~ 'Wrenna Quillfeather'`, [ORG]);
  ok("§1b the log itself keeps its rows as written (append-only), each with a redacted copy", raw.n >= 2
    && (await q(`SELECT COUNT(*)::int n FROM fin_audit_redactions r JOIN fin_audit_log a ON a.id = r.audit_id WHERE a.org_id=$1 AND a.entity_label ~ 'Wrenna Quillfeather'`, [ORG]))[0].n === raw.n, raw);

  const cal = JSON.stringify((await api("GET", `/calendar/items?from=${f.today.slice(0, 7)}-01&to=${f.today.slice(0, 7)}-31`, tok)).body);
  ok("§1 the Calendar keeps the meeting someone on file is in, and drops the one with nobody left", cal.includes("Coffee") && !cal.includes("Walk the site"), cal.slice(0, 600));

  // §2
  const month = f.today.slice(0, 7);
  const file = await api("GET", `/reports/bookkeeper?from=${month}-01&to=${f.today}`, tok);
  const anon = (JSON.stringify(file.body).match(/"Anonymous gift"/g) || []).length;
  // FIX-66 reverses ERASE-2's "the money stays": an erased person's gifts are in no total, only on Finance's named erased line.
  const fileCents = file.body && file.body.figures && file.body.figures.total && file.body.figures.total.cents;
  ok("§2 the gift detail counts the $40 of the person on file, and no erased person's gift", fileCents === 4000 && anon === 0, JSON.stringify(file.body).slice(0, 500));
  const [money] = await q(`SELECT SUM(amount)::float AS m FROM gifts WHERE org_id=$1 AND date=$2`, [ORG, f.today]);
  ok("§2 the books still hold $115 today", money.m === 115, money);
  const top = await api("POST", "/atlas", tok, { text: "What was our largest gift this month?" });
  ok("§2 Atlas's largest gift is the $40 of the person on file, never the erased person's $70", /largest gift in [A-Z][a-z]+ \d{4} was \$40\b/.test(JSON.stringify(top.body)) && !/\$70\b/.test(JSON.stringify(top.body)), JSON.stringify(top.body).slice(0, 500));

  // §3
  const asked = async text => { const r = await api("POST", "/ask", tok, { text }); return (r.body.figures && r.body.figures.value || {}).value; };
  ok("§3 Atlas: 1 person gave this month (3 with the erased)", await asked("How many people gave this month?") === 1);
  ok("§3 Atlas: 1 person gave this year", await asked("How many donors gave this year?") === 1);
  ok("§3 Atlas: nobody erased is a first-time donor (1 before: Tobias)", await asked("How many first-time donors this year?") === 0);
  const listed = await api("GET", "/donors?limit=100", tok);
  const rows = Array.isArray(listed.body) ? listed.body : listed.body.donors || listed.body.rows || [];
  ok("§3 Donors lists the two people on file", rows.length === 2, rows.length);
  const three = await api("GET", "/reports/three-year", tok);
  const props = (await api("GET", "/proposals", tok)).body, mg = (await api("GET", "/major-gifts/dashboard", tok)).body;
  const asks = (props.proposals || props.rows || props).length, jr = ((await api("GET", "/journeys", tok)).body.journeys || []).find(j => j.entered);
  ok("§3 one ask, one journey entry: the totals count the rows their lists show", asks === 1 && mg.proposalCount === 1 && mg.tiles.pipeline.count === 1 && jr && jr.entered === 1, { asks, counted: mg.proposalCount, pipeline: mg.tiles && mg.tiles.pipeline, jr: jr && jr.entered });
  ok("§3 the comparison lists one giver and counts their $40, no erased person's dollar", (three.body.rows || []).filter(r => r.id).length === 1 && /\b40\b/.test(JSON.stringify(three.body)) && !/\b115\b/.test(JSON.stringify(three.body)), JSON.stringify(three.body).slice(0, 600));
  const sa = await assertSurfacesAgree(ORG, { token: tok, soft: true, label: "after two erasures" });
  ok("§3 the truth check: every surface agrees with the key", sa.ok, sa.diffs);

  // §4
  await q(`INSERT INTO tasks (id,org_id,donor_id,title,due,done,created_by,created_by_name) VALUES ('t_e2_late',$1,$2,'Thank Wrenna Quillfeather',$3,0,'system:test','test')`, [ORG, f.erased[0], f.today]);
  await q(`INSERT INTO threads (id,org_id,donor_id,next_step_type,next_step_label,due_date,opened_on,owner_id,owner_name,created_by) VALUES ('th_e2_late',$1,$2,'call','Thank Wrenna',$3,$3,$4,'x','system:test')`, [ORG, f.erased[0], f.today, `u_${ORG}`]);
  const [late] = await q(`SELECT t.done, t.title, (h.closed_at IS NOT NULL) AS closed, h.next_step_label AS step FROM tasks t, threads h WHERE t.id='t_e2_late' AND h.id='th_e2_late'`);
  ok("§4 a task and a Thread step that land after the erasure are stored closed, with no name", late.done === 1 && late.closed && !NAMED.test(late.title + late.step), late);

  // ERASE-2b: work that lands WHILE the erasure is being saved. On staging a thank-you landed 66 ms after the erasure
  // began and before it was saved, so it was kept open, "Dear ..." and all. Here the erasure is held open on purpose.
  const live = await person(tok, "Tobias Fennimore"), giftLive = await give(tok, live, { amount: 1, date: f.lastYear });
  await wait(900);
  for (const t of ["thank_you_drafts", "tasks", "threads"]) await q(`DELETE FROM ${t} WHERE org_id=$1 AND donor_id=$2`, [ORG, live]);
  const held = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  await held.connect();
  let saved = false, landedFirst = 0;
  try {
    await held.query("BEGIN"); await held.query(`SELECT id FROM donors WHERE id=$1 FOR UPDATE`, [live]);
    const after = p => p.then(() => { if (!saved) landedFirst++; });
    const during = [
      after(q(`INSERT INTO thank_you_drafts (id,org_id,donor_id,gift_id,body) VALUES ('ty_e2b',$1,$2,$3,'Dear Tobias, thank you.')`, [ORG, live, giftLive])),
      after(q(`INSERT INTO tasks (id,org_id,donor_id,title,due,done,created_by,created_by_name) VALUES ('t_e2b',$1,$2,'Thank Tobias Fennimore',$3,0,'system:test','test')`, [ORG, live, f.today])),
      after(q(`INSERT INTO threads (id,org_id,donor_id,next_step_type,next_step_label,due_date,opened_on,owner_id,owner_name,created_by) VALUES ('th_e2b',$1,$2,'call','Thank Tobias',$3,$3,$4,'x','system:test')`, [ORG, live, f.today, `u_${ORG}`])),
    ];
    await wait(600);
    await held.query(`UPDATE donors SET name='Erased person', erased_at=NOW() WHERE id=$1`, [live]);
    saved = true; await held.query("COMMIT"); await Promise.all(during);
  } finally { await held.end(); }
  const [race] = await q(`SELECT y.skipped_at IS NOT NULL AS ty, y.body, t.done, t.title, h.closed_at IS NOT NULL AS th, h.next_step_label AS step FROM thank_you_drafts y, tasks t, threads h WHERE y.id='ty_e2b' AND t.id='t_e2b' AND h.id='th_e2b'`);
  ok("§4b a thank-you, a task and a Thread step that land while the erasure is being saved wait for it, then are stored closed with no name",
    landedFirst === 0 && race.ty && race.done === 1 && race.th && !NAMED.test(race.body + race.title + race.step), { landedFirst, race });

  // §4c: moving several people to the trash takes their rows in id order, as the totals recompute does. In file order it
  // deadlocked with one (numbers1-foot on #757: "delete answered 500"). Here the recompute's part is played by hand.
  const made = []; for (let i = 0; i < 8; i++) made.push(await person(tok, `Corvin Saltmarsh ${i}`));
  await wait(900);
  const low = [...made].sort()[0], two = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  await two.connect();
  let stuck = null, trashed;
  try {
    await two.query("BEGIN"); await two.query(`SELECT id FROM donors WHERE id=$1 FOR UPDATE`, [low]);
    const going = trashPeople(ORG, made, { id: `u_${ORG}`, name: "Fenna Fleetwood" }, { why: { kind: "bulk_delete" } }).catch(e => ({ error: e.message }));
    await wait(500);
    await two.query(`SELECT id FROM donors WHERE id = ANY($1) ORDER BY id FOR UPDATE`, [made]).catch(e => { stuck = e.message; });
    await two.query(stuck ? "ROLLBACK" : "COMMIT"); trashed = await going;
  } finally { await two.end(); }
  ok("§4c eight people go to the trash while their totals are being recomputed, with no deadlock", !stuck && trashed.length === 8, { stuck, trashed });

  // §5
  const script = (...a) => execFileSync(process.execPath, [path.join(__dirname, "..", "scripts/ops/erase2-open-work.js"), `--org=${ORG}`, ...a], { encoding: "utf8", env: process.env });
  const open = async () => (await q(`SELECT (SELECT COUNT(*)::int FROM tasks WHERE org_id=$1 AND donor_id=ANY($2) AND COALESCE(done,0)=0 AND voided_at IS NULL) AS tasks,
      (SELECT COUNT(*)::int FROM threads WHERE org_id=$1 AND donor_id=ANY($2) AND closed_at IS NULL) AS threads,
      (SELECT COUNT(*)::int FROM thank_you_drafts WHERE org_id=$1 AND donor_id=ANY($2) AND skipped_at IS NULL AND sent_at IS NULL) AS thanks`, [ORG, f.erased]))[0];
  const was = await open(), dry = script();
  ok("§5 the dry run counts the open work, names nobody and writes nothing", was.tasks > 0 && was.threads > 0 && was.thanks === 1 && new RegExp(`dry run: tasks ${was.tasks}, threads ${was.threads}, thank_yous 1`).test(dry)
    && !NAMED.test(dry) && JSON.stringify(await open()) === JSON.stringify(was), { was, dry });
  const did = script("--apply"), now = await open();
  ok("§5 --apply closes all of it and leaves the money", now.tasks + now.threads + now.thanks === 0 && /^applied: /m.test(did), { now, did });
  const [words] = await q(`SELECT (SELECT string_agg(title||COALESCE(notes,''),' ') FROM tasks WHERE org_id=$1 AND donor_id=ANY($2)) || (SELECT string_agg(next_step_label||COALESCE(draft_note,''),' ') FROM threads WHERE org_id=$1 AND donor_id=ANY($2))
      || (SELECT string_agg(body,' ') FROM thank_you_drafts WHERE org_id=$1 AND donor_id=ANY($2)) AS w`, [ORG, f.erased]);
  ok("§5 and takes the old name out of what it closes", !NAMED.test(words.w), words);
  const [al] = await q(`SELECT COUNT(*)::int AS n FROM fin_audit_log WHERE org_id=$1 AND user_id='system:erase-2' AND action='closed'`, [ORG]);
  ok("§5 each close is in the audit log, by system:erase-2", al.n >= was.tasks + 2, al);
  ok("§5 run again, it finds nothing", /dry run: tasks 0, threads 0, thank_yous 0, drafts 0, journeys 0, grant_tasks 0\./.test(script()));

  // §5b scripts/ops/fix65-erased-names.js: rows from before FIX-65, as the tables held them. An audit row from before
  // FIX-12 still holds Tobias's name (his own row's label); a task on Orrin and an audit row about Maud's task name him;
  // and an audit row about a task of his own names him only by id.
  const putRow = (id, type, entity, label, after) => plant("fin_audit_log", `INSERT INTO fin_audit_log (id,org_id,user_id,actor_kind,action,entity_type,entity_id,entity_label,changes,after_fields,request_path)
      VALUES ($1,$2,'system:test','system','created',$3,$4,$5,'{}'::jsonb,$6::jsonb,'/test')`, [id, ORG, type, entity, label, JSON.stringify(after)]);
  await putRow("al_f65_person", "donor", f.erased[1], "Tobias Fennimore", null);
  await putRow("al_f65_named", "task", "t_f65_named", "Call Tobias Fennimore", { donor_id: f.maud, title: "Call Tobias Fennimore" });
  await putRow("al_f65_linked", "task", "t_f65_linked", "Send personal thank-you to T. F.", { donor_id: f.erased[1], title: "Send personal thank-you to T. F.", notes: "Mention the walk" });
  await q(`INSERT INTO tasks (id,org_id,donor_id,title,notes,due,done,created_by,created_by_name) VALUES ('t_f65_orrin',$1,$2,'Thank Tobias Fennimore for the lift','tobias fennimore drove',$3,0,'system:test','test')`, [ORG, f.keep, f.today]);
  const fix65 = (...a) => execFileSync(process.execPath, [path.join(__dirname, "..", "scripts/ops/fix65-erased-names.js"), `--org=${ORG}`, ...a], { encoding: "utf8", env: process.env });
  const leftNamed = async () => (await q(`SELECT (SELECT COUNT(*)::int FROM tasks WHERE org_id=$1 AND (title ~* 'Fennimore' OR notes ~* 'Fennimore'))
      + (SELECT COUNT(*)::int FROM fin_audit_log a LEFT JOIN fin_audit_redactions r ON r.audit_id = a.id WHERE a.org_id=$1 AND COALESCE(r.entity_label, a.entity_label) ~* 'Fennimore') AS n`, [ORG]))[0].n;
  const had = await leftNamed(), dry65 = fix65();
  ok("§5b the dry run finds the task and the audit rows that name him, and the one about his own task; names nobody and writes nothing",
    // (§4b's Tobias was erased by hand, as erasures were before FIX-65, so the rows his API writes made are found too.)
    had >= 3 && ["named tasks t_f65_orrin", "named fin_audit_log al_f65_named", "named fin_audit_log al_f65_person", "linked fin_audit_log al_f65_linked"].every(x => dry65.includes(x))
    && /dry run: named \d+, linked \d+\./.test(dry65) && !NAMED.test(dry65) && await leftNamed() === had, { had, dry65 });
  const did65 = fix65("--apply");
  const [orrinTask] = await q(`SELECT title, notes FROM tasks WHERE id='t_f65_orrin'`);
  ok("§5b --apply: Orrin's task reads \"an erased person\", and no row or audit row names him", /^applied: /m.test(did65) && await leftNamed() === 0
    && orrinTask.title === "Thank an erased person for the lift" && orrinTask.notes === "an erased person drove", { did65, orrinTask });
  const log65 = JSON.stringify((await api("GET", "/audit/log?limit=500", tok)).body);
  ok("§5b the audit log reads the task about him as \"A task about an erased person\", and names him nowhere",
    log65.includes("A task about an erased person") && !/Tobias|Fennimore|T\. F\./.test(log65), (log65.match(/.{0,100}(Tobias|Fennimore|T\. F\.).{0,40}/) || [""])[0]);
  ok("§5b run again, it finds nothing", /dry run: named 0, linked 0\./.test(fix65()));

  // §6
  const PW = path.join(process.env.PLAYWRIGHT_DIR || path.join(process.env.HOME || "", "steward-qa"), "node_modules", "playwright");
  const why = !fs.existsSync(path.join(DIST, "index.html")) ? "(no client dist)" : !fs.existsSync(PW) ? "(playwright is not installed)" : null;
  if (browserLegOrSkip(why, "(browser leg)")) return;
  const lg = await api("POST", "/auth/login", null, { email: `${ORG}@fleet.test`, password: PASSWORD });
  const browser = await require(PW).chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
      [lg.body.token, JSON.stringify(lg.body.user), JSON.stringify(lg.body.org)]);
    for (const [label, at] of [["Home", "/app"], ["Tasks", "/app/tasks"], ["Calendar", "/app/calendar"], ["Reports comparison", "/app/reports?report=three-year"], ["Donors", "/app/donors"]]) {
      await page.goto(`${APP}${at}`, { waitUntil: "networkidle", timeout: 60000 }).catch(() => {});
      await wait(1200);
      const seen = await page.evaluate(() => ({ text: document.body.innerText, hrefs: [...document.querySelectorAll("a[href], [data-person-id], [data-donor-id]")].map(a => [a.getAttribute("href"), a.dataset.personId, a.dataset.donorId].join(" ")).join("\n") }));
      ok(`§6 ${label}: the screen loaded, names nobody erased and links to nobody erased`, seen.text.length > 300 && !NAMED.test(seen.text) && !f.erased.some(id => seen.hrefs.includes(id)), (seen.text.match(NAMED) || [seen.text.slice(0, 200)])[0]);
    }
    // §7 ATLAS-28: an amount in the Ask box opens its rows OVER the box. They opened under it: cut in half at 1440, not seen at all on a phone.
    // REPORTS-9: Reports' ask box is the report builder now, so the same question is asked in the Calendar's box, which is the same panel.
    for (const [w, h] of [[1440, 900], [390, 844]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.goto(`${APP}/app/calendar`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await page.locator('[data-testid="ask-input"]').first().fill("How much has this organization raised, and how much of that is erased money?");
      await page.keyboard.press("Enter");
      await page.locator('[data-testid="ask-sentence"] [data-source-key="gifts-erased"]').first().click({ timeout: 30000 }).catch(() => {});
      await page.waitForSelector('[data-testid="figure-rows"]:not([data-total="undefined"])', { timeout: 20000 }).catch(() => {});
      await wait(800);
      const top = await page.evaluate(() => {
        const el = document.querySelector('[data-testid="figure-rows"]'); if (!el) return null;
        const box = el.closest('[role="dialog"]') || el, r = box.getBoundingClientRect(), on = (x, y) => box.contains(document.elementFromPoint(x, y));
        return { left: on(r.left + 12, r.top + r.height / 2), right: on(r.right - 12, r.top + r.height / 2), text: box.innerText.slice(0, 400) };
      });
      ok(`§7 at ${w}, an Ask amount's rows open over the Ask panel, and say no build's name`, top && top.left && top.right && !/\b[A-Z]+-\d+\b/.test(top.text), top);
    }
    // REPORTS-9: the box on Reports now builds a report of people. Everyone, all shown: nobody erased, by name or by link.
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`${APP}/app/reports`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.locator('[data-testid="r9-build-with-filters"]').click({ timeout: 30000 });
    await page.waitForSelector('[data-testid="r7-answer"][data-state="done"]', { timeout: 30000 });
    if (await page.locator('[data-testid="r7-show-all"]').count()) await page.locator('[data-testid="r7-show-all"]').click();
    const built = await page.evaluate(() => ({ n: Number(document.querySelector('[data-testid="r7-answer"]').dataset.count), rows: document.querySelectorAll('[data-testid="report-row"]').length,
      text: document.querySelector('[data-testid="rb-builder"]').innerText, ids: [...document.querySelectorAll('[data-person-id]')].map(a => a.dataset.personId) }));
    ok("§7 the report builder lists everyone but nobody erased, and its count is its rows", built.n > 0 && built.n === built.rows && !NAMED.test(built.text) && !f.erased.some(id => built.ids.includes(id)), { n: built.n, rows: built.rows, named: (built.text.match(NAMED) || [])[0] });
  } finally { await browser.close(); }
});
