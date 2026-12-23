// tests/lib/fresh6Walk.js · FRESH-6 item 5. THE FIRST THING ON SCREEN IS NEVER THE LAST THING THAT WAS THERE.
//
// Jarvis's fleet, 28-29 Nov, on staging with FRESH-5 live: "switching reports shows the previous report's
// table under the new heading on first read" (7 of 9 switches); the Donors list's sort and pinned views
// showed the old rows first; a created task and a saved note were missing from the view they returned to;
// Room to give and the Tasks badge kept old figures. tests/stale2.test.js runs this (§O).
//
// How a frame is checked. Each switch is done inside the page (the click, then a snapshot in the same
// task, then one every animation frame), so every frame the person could see is recorded. The read the
// switch makes is held back (page.route, HOLD_MS) so a frame that shows the old key's rows lasts long
// enough to be seen on a fast laptop, as it did on staging. A frame belongs to the new key once the
// screen says so (the report's heading, the tab, the sort); from then on, its rows must be none (the
// loading state) or exactly the new key's own rows, as they are once the read has landed.
"use strict";

const HOLD_MS = 450;
const SEEN_MS = 1500;

// In the page: run `act` (a function body), then record { mark, rows, busy } each frame for `ms`.
// snapSrc is a function body returning { mark, rows, busy }.
async function framesOf(page, actSrc, snapSrc, ms) {
  return page.evaluate(([a, s, ms]) => new Promise(resolve => {
    const snap = new Function(s);
    const frames = [];
    const take = () => { const f = snap(); const k = JSON.stringify(f); if (!frames.length || frames[frames.length - 1].k !== k) frames.push({ t: Math.round(performance.now()), k, ...f }); };
    new Function(a)();
    take();
    const t0 = performance.now();
    const loop = () => { take(); if (performance.now() - t0 < ms) requestAnimationFrame(loop); else resolve(frames.map(({ k, ...f }) => f)); };
    requestAnimationFrame(loop);
  }), [actSrc, snapSrc, ms]);
}

// The frames that showed the new key's mark with rows that are not its own final rows.
function stale(frames, mark, ordered = false) {
  const last = frames[frames.length - 1] || { rows: [] };
  const fin = last.rows;
  const own = r => ordered ? JSON.stringify(r) === JSON.stringify(fin) : r.every(x => fin.includes(x));
  return { final: fin, finalMark: last.mark, bad: frames.filter(f => f.mark === mark && f.rows.length > 0 && !own(f.rows)) };
}

// Hold back reads that match `re` (a pathname test) by HOLD_MS while `fn` runs.
async function holding(page, re, fn, holdMs = HOLD_MS) {
  const h = async route => { if (route.request().method() === "GET" && re.test(new URL(route.request().url()).pathname)) await new Promise(r => setTimeout(r, holdMs)); await route.continue().catch(() => {}); };
  await page.route("**/*", h);
  try { return await fn(); } finally { await page.unroute("**/*", h); }
}

// fx: { app, reports: [{ id, name }] x3, people: { a, aName, aLine, b, bName }, tag }
async function walk(page, fx) {
  const results = [];
  const push = r => results.push(r);
  page.on("dialog", d => d.accept().catch(() => {}));
  const open = async url => { await page.goto(fx.app + url, { waitUntil: "networkidle", timeout: 60000 }); };

  // ── 1 · REPORTS: three switches, twice round. Nothing of the last report under the new heading. ──
  await open("/app/reports?report=" + encodeURIComponent(fx.reports[0].id));
  await page.waitForSelector('[data-testid="rb-view-name"]', { timeout: 20000 }).catch(() => {});
  const repSnap = `const v=document.querySelector('[data-testid="rb-view"]');const h=v&&v.querySelector('[data-testid="rb-view-name"]');
    return {mark:h?h.innerText.trim():null,rows:v?[...v.querySelectorAll('[data-testid="report-row"]')].map(r=>r.innerText.replace(/\\s+/g," ").trim().slice(0,80)):[],busy:!!v&&/Running…/.test(v.innerText)};`;
  const seenRows = {};
  for (let round = 0; round < 2; round++) for (const rep of [fx.reports[1], fx.reports[2], fx.reports[0]]) {
    // REPORTS-7: no picker any more. A person switches the way the page offers: ‹ Reports, find the report
    // by name, open its row. Each step waits only for the element it needs (React commits between them),
    // and every frame from the first click on is recorded, so the old report's rows under the new heading
    // would still be seen.
    const act = `(async () => {
      const until = async sel => { for (let i = 0; i < 200; i++) { const el = document.querySelector(sel); if (el) return el; await new Promise(r => setTimeout(r, 5)); } throw new Error("no " + sel); };
      (await until('[data-testid="reports-back"]')).click();
      const q = await until('[data-testid="reports-search"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(q, ${JSON.stringify(rep.name)});
      q.dispatchEvent(new Event("input", { bubbles: true }));
      (await until('[data-testid="reports-found"] [data-testid="reports-row"][data-report-id="${rep.id}"]')).click();
    })();`;
    const frames = await holding(page, /\/saved-reports\/[^/]+\/run$/, () => framesOf(page, act, repSnap, HOLD_MS + 1200));
    const st = stale(frames, rep.name);
    seenRows[rep.id] = st.final.length;
    push({ label: `report switch → ${rep.name} (round ${round + 1}): no frame shows another report's rows under its heading`, ok: st.bad.length === 0 && st.finalMark === rep.name,
      frames: frames.length, finalRows: st.final.length, bad: st.bad.slice(0, 2) });
  }
  push({ label: "…the walk's reports have rows to tell apart (two of the three are not empty)", ok: Object.values(seenRows).filter(n => n > 0).length >= 2, seenRows });

  // ── 2 · THE DONORS LIST: three pinned views and two sorts. Never the last view's rows, never the old order. ──
  await open("/donors");
  await page.waitForSelector(".dir-donor-row", { timeout: 20000 }).catch(() => {});
  const listSnap = `const sel=document.querySelector('[data-testid="donor-pinned"] [role=tab][aria-selected=true]');const h=document.querySelector('[data-testid="dir-col-head-name"]');
    return {mark:(sel?sel.dataset.tab:"")+"|"+(h?h.getAttribute("aria-sort")||"":"")+"|"+location.search,rows:[...document.querySelectorAll(".dir-donor-row")].map(r=>r.innerText.replace(/\\s+/g," ").trim().slice(0,40))};`;
  const listStep = async (label, actSrc) => {
    const frames = await holding(page, /^\/donors$/, () => framesOf(page, actSrc, listSnap, HOLD_MS + 1100));
    const target = frames[frames.length - 1].mark;
    const st = stale(frames, target, true);
    push({ label, ok: st.bad.length === 0 && frames.length > 1, finalRows: st.final.length, frames: frames.length, bad: st.bad.slice(0, 2) });
  };
  const tabClick = k => `document.querySelector('[data-testid="donor-pinned"] [role=tab][data-tab="${k}"]').click();`;
  for (const k of ["no_owner", "mine", "all"]) {
    if (!(await page.locator(`[data-testid="donor-pinned"] [role=tab][data-tab="${k}"]`).count())) { push({ label: `list view ${k}: its tab is there`, ok: false }); continue; }
    await listStep(`list view → ${k}: no frame shows the last view's rows`, tabClick(k));
  }
  for (const n of [1, 2]) await listStep(`list sort by name (click ${n}): no frame shows the old order`, `document.querySelector('[data-testid="dir-col-head-name"] button, [data-testid="dir-col-head-name"]').click();`);

  // ── 3 · TWO PROFILES, OPENED FROM THE LIST: B never shows A's line; Activity is never a blank pane ──
  const profSnap = `const h=document.querySelector('[data-testid="dp-name"]');const a=document.querySelector('[data-testid="dp-tab-activity"]');
    return {mark:h?h.innerText.trim().slice(0,60):"",rows:a?[a.innerText.includes(${JSON.stringify(fx.people.aLine)})?"A":"", a.innerText.trim()===""?"BLANK":""].filter(Boolean):[]};`;
  for (const [to, name] of [[fx.people.b, fx.people.bName], [fx.people.a, fx.people.aName], [fx.people.b, fx.people.bName]]) {
    await open(`/donors/${to === fx.people.b ? fx.people.a : fx.people.b}`);
    await page.waitForSelector('[data-testid="dp-name"]', { timeout: 20000 }).catch(() => {});
    await page.click("text=← Donors").catch(() => {});
    await page.waitForSelector(".dir-donor-row", { timeout: 20000 }).catch(() => {});
    const act = `[...document.querySelectorAll(".dir-donor-row")].find(r=>r.innerText.includes(${JSON.stringify(name)})).click();`;
    const frames = await holding(page, /^\/donors\/[^/]+(\/profile)?$/, () => framesOf(page, act, profSnap, HOLD_MS + 1500));
    const on = frames.filter(f => f.mark.includes(name));
    const wrong = to === fx.people.b ? on.filter(f => f.rows.includes("A")) : [];
    const blank = on.filter(f => f.rows.includes("BLANK"));
    push({ label: `profile → ${name} from the list: no frame shows the other person's line, and Activity is never a blank pane`, ok: on.length > 0 && !wrong.length && !blank.length,
      frames: frames.length, on: on.length, wrong: wrong.slice(0, 1), blank: blank.slice(0, 1) });
  }

  // ── 4 · A TASK AND A NOTE, ON SCREEN WITHIN 1.5 S OF THE CLICK, WHILE THE PROFILE'S RE-READS ARE SLOW ──
  await open(`/donors/${fx.people.b}`);
  const made = async (label, clicks, text, postRe) => {
    const t0 = performance.now();
    const r = await holding(page, /^\/donors\/[^/]+(\/tasks|\/conversations|)$/, async () => {
      const answered = page.waitForResponse(x => x.request().method() === "POST" && postRe.test(new URL(x.url()).pathname), { timeout: 15000 }).then(x => x.status()).catch(() => null);
      await clicks();
      const at = await page.waitForFunction(s => document.body.innerText.includes(s), text, { timeout: SEEN_MS + 2500, polling: 30 }).then(() => performance.now() - t0).catch(() => null);
      return { at, status: await answered };
    }, 2000);
    push({ label, ok: r.status && r.status < 300 && r.at != null && r.at <= SEEN_MS, ms: r.at, status: r.status });
  };
  await made("task: profile → Add a task → Create Task → in Coming up within 1.5 s (the profile's re-read held 2 s)", async () => {
    await page.click('[data-testid="dp-task"]');
    await page.fill('input[placeholder^="What happens next"], textarea[placeholder^="What happens next"]', `Six task ${fx.tag}`);
    await page.click('button:has-text("Create Task")');
  }, `Six task ${fx.tag}`, /^\/tasks$/);
  await made("note: profile → Add a note → Save the note → on the record within 1.5 s (re-read held 2 s)", async () => {
    await page.click('[data-testid="dp-note"]');
    await page.fill('[data-testid="conv-line"]', `Six note ${fx.tag}`);
    await page.click('[data-testid="touch-save"]');
  }, `Six note ${fx.tag}`, /\/conversations$/);

  // ── 5 · THE TASKS BADGE: a task due today made on a record with real clicks, then deleted on Tasks (reached
  // from the sidebar, no reload) while the create's re-read is slow. A read that left before the delete and
  // lands after it never wins: the badge ends where it began.
  {
    await open(`/donors/${fx.people.b}`);
    const badge = () => page.evaluate(() => { const b = document.querySelector('[data-testid="tasks-rail-badge"]'); return b ? b.innerText.trim() : "0"; });
    const before = await badge();
    let n = 0;
    const slowFirst = async route => {
      if (/\/tasks\/counts$/.test(new URL(route.request().url()).pathname) && ++n === 1) await new Promise(r => setTimeout(r, 1800));
      await route.continue().catch(() => {});
    };
    await page.route("**/tasks/counts*", slowFirst);
    const title = "Badge " + fx.tag;
    let mk = 0, deleted = false;
    try {
      const answered = page.waitForResponse(x => x.request().method() === "POST" && /^\/tasks$/.test(new URL(x.url()).pathname), { timeout: 15000 }).then(x => x.status()).catch(() => 0);
      await page.click('[data-testid="dp-task"]');
      await page.fill('input[placeholder^="What happens next"], textarea[placeholder^="What happens next"]', title);
      const boxes = await page.$$eval("input", is => is.map((x, k) => [k, x.value]).filter(([, v]) => /^\d{2}\/\d{2}\/\d{4}$|^\d{4}-\d{2}-\d{2}$/.test(v)));
      if (boxes.length) { const [k, v] = boxes[boxes.length - 1]; await page.locator("input").nth(k).fill(/^\d{4}/.test(v) ? fx.today : fx.todayUs); await page.keyboard.press("Tab"); }
      await page.click('button:has-text("Create Task")');
      mk = await answered;
      await page.locator('a[href$="/tasks"]').first().click({ timeout: 4000 });
      await page.locator(`text=${title}`).first().click({ timeout: 6000 });
      await page.locator('[data-testid="sheet-delete"], [data-testid="task-delete"]').first().click({ timeout: 4000 });
      deleted = true;
    } catch (e) { push({ label: "badge: the task was made on the record and deleted on Tasks", ok: false, why: e.message.split("\n")[0] }); }
    await page.waitForTimeout(3200);
    const after = await badge();
    await page.unroute("**/tasks/counts*", slowFirst);
    push({ label: "badge: a task due today made, then deleted on Tasks while the made read is slow: the badge ends where it began", ok: mk === 201 && deleted && n >= 2 && after === before, before, after, reads: n });
  }

  // ── 6 · ROOM TO GIVE RE-READS ON A GIFT DELETE (the write that changes it) ──
  {
    await open(`/donors/${fx.people.a}`);
    const shown = await page.waitForSelector('[data-testid="dp-room-to-give"]', { timeout: 15000 }).then(() => true).catch(() => false);
    let at = null; const t0 = performance.now();
    const seen = r => { if (r.request().method() === "GET" && new RegExp(`/donors/${fx.people.a}/room-to-give$`).test(new URL(r.url()).pathname) && at == null) at = performance.now() - t0; };
    page.on("response", seen);
    const del = await page.evaluate(async ([api, gid]) => {
      const tk = localStorage.getItem("npe_token");
      const r = await fetch(api + "/gifts/" + gid, { method: "DELETE", headers: { Authorization: "Bearer " + tk } });
      window.__stewardWrote && window.__stewardWrote("/gifts/" + gid, "DELETE", null);
      return r.status;
    }, [fx.api, fx.people.aGift]);
    await page.waitForTimeout(SEEN_MS + 500);
    page.off("response", seen);
    push({ label: "Room to give: a gift deleted in this tab re-reads it within 1.5 s, no reload", ok: shown && del === 200 && at != null && at <= SEEN_MS, shown, del, ms: at });
  }
  return results;
}

module.exports = { walk, framesOf, stale, HOLD_MS, SEEN_MS };
