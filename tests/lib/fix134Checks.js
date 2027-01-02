// tests/lib/fix134Checks.js · FIX-134. EVERY ADMIN SEES AN EMAIL THAT WAITS FOR APPROVAL, AND A YES COVERS WHAT WAS ON SCREEN.
// Run by tests/fix135-admin-yes.test.js (§26 to §29, the server) and tests/fix154-stays-with-group.test.js (§10, the screens).
//
// HOW IT GOES RED: on main all of §26 and §28, and the 409s of §29. Planted, each seen red: the bell asking users.role who is
// an admin (§26: somebody who is an admin elsewhere), and Approve without its version check (§29).
"use strict";
const { testNow } = require("../clock");

async function server({ ok, api, q, MAIL, mk, post, put, act, row, approved, due, wait, jobs, ORG, HOME, D, T, tpl, run, tokens }) {
  const { admin, staff, member, staffHere, adminHere, homeAdmin } = tokens;
  const bell = async t => (await api("GET", "/atlas/activity", t)).body, all = b => b.items.filter(i => i.kind === "campaign");
  const lineOf = async (t, id) => all(await bell(t)).find(i => i.link.campaignId === id);
  const clear = () => q(`UPDATE campaigns SET status='failed' WHERE org_id=$1 AND status IN ('scheduled','awaiting_approval')`, [ORG]);
  const ask = async (name, x = {}) => { const c = await post(staff, mk(name, { scheduledAt: T, ...x })); await act(staff, c.id, "request-approval"); return c; };
  const why = async id => { const r = await row(id); return [r.status, r.approval_asked_why, r.approval_asked_by, r.approval_asked_by_name, !!r.approval_asked_at].join(); };
  const BY = "nat" + run, version = async (t, id) => (await api("GET", `/campaigns/${id}`, t)).body.version;
  const clean = s => String(s || "").replace(/\u00a0/g, " ");
  await clear();

  console.log("\n§26 FIX-134: an email that waits is in every admin's bell, and nobody else's");
  { const before = { a: await bell(admin), b: await bell(adminHere) }, c = await ask("Spring letter");
    const a = await bell(admin), b = await bell(adminHere), la = all(a), lb = all(b);
    ok("§26 staff ask: both admins have the line first, and a number one higher", [la, lb].every(l => l.length === 1 && l[0].waits === true && l[0].line === "“Spring letter” is waiting for your approval" && l[0].link.campaignId === c.id)
      && a.items[0].id === la[0].id && a.waiting === before.a.waiting + 1 && b.waiting === before.b.waiting + 1, [la, a.waiting, before.a.waiting, b.waiting, before.b.waiting]);
    for (const [who, t] of [["the staff who asked", staff], ["a member", member], ["an admin elsewhere who is staff here", staffHere], ["another organization's admin", homeAdmin]]) {
      const got = await bell(t); ok(`§26 ${who} has neither`, !all(got).length && !JSON.stringify(got).includes("Spring letter"), all(got)); }
    const was = JSON.stringify([await row(c.id), await q(`SELECT id, bell_seen_at FROM users WHERE org_id=$1 ORDER BY id`, [ORG])]);
    await bell(admin); await bell(admin);
    ok("§26 reading the bell changes no row", JSON.stringify([await row(c.id), await q(`SELECT id, bell_seen_at FROM users WHERE org_id=$1 ORDER BY id`, [ORG])]) === was);
    await api("POST", "/me/bell-seen", admin, { at: new Date(testNow()).toISOString() });
    ok("§26 opening the panel doesn't clear it", !!(await lineOf(admin, c.id)) && (await bell(admin)).waiting === a.waiting);
    const [user] = await q(`SELECT id, org_id, role FROM users WHERE id=$1`, ["wren" + run]), db = require("../../db");
    const phone = await require("../../server/core/bell").bellNotices(db.query, { userId: user.id, orgId: ORG, role: "admin" });
    ok("§26 it isn't in the list a phone is sent", Array.isArray(phone.items) && !JSON.stringify(phone).includes("Spring letter"), phone.items);
    const seen = [], spy = (sql, args) => { seen.push(sql); return db.query(sql, args); };
    const none = await require("../../server/core/bellWaiting").waitingLines(spy, { user: { userId: BY, orgId: ORG, role: "staff" } });
    ok("§26 staff cost no read of the emails", none.lines.length === 0 && !none.failed.length && !seen.some(s => /campaigns/.test(s)), seen);
    // Its read fails alone.
    const W = require("../../server/core/bellWaiting"), R = require.resolve("../../server/outreach/bellWaiting");
    W.onWaiting("Campaigns waiting for approval", async () => { throw new Error("planted"); });
    const broke = await api("GET", "/atlas/activity", admin); delete require.cache[R]; require(R);
    ok("§26 when it can't be read the rest of the bell still answers, and says so", broke.status === 200 && JSON.stringify(broke.body.failed || broke.body).includes("Campaigns waiting for approval") && !all(broke.body).length && !!(await lineOf(admin, c.id)), broke.body.failed);
  }

  console.log("\n§27 FIX-134: who asked, when, and why, whichever way it came to wait");
  { const g = (await api("POST", "/groups", admin, { name: `Waits ${run}`, kind: "static" })).body; await api("POST", `/groups/${g.id}/members`, admin, { donorIds: [D("ada")] });
    const SAYS = [{ type: "header" }, { type: "richtext", blocks: [{ type: "p", text: "News of {{campaign}}." }] }, { type: "footer" }];
    const WAYS = { "pressing Ask": ["asked", async () => (await ask("w ask")).id],
      "a save after an admin scheduled it": ["changed", async () => { const c = await post(admin, mk("w save", { scheduledAt: T })); await put(staff, c.id, mk("w save", { subject: "Else", scheduledAt: T, status: "scheduled" })); return c.id; }],
      "a save after an admin approved it": ["changed", async () => { const c = await approved("w save2", { scheduledAt: T }); await put(staff, c.id, mk("w save2", { subject: "Else", scheduledAt: T, status: "draft" })); return c.id; }],
      "one approved with no time": ["changed", async () => { const c = await approved("w none"); await put(staff, c.id, mk("w none", { scheduledAt: T, status: "scheduled" })); return c.id; }],
      "a template's words": ["changed", async () => { const c = await post(admin, mk("w tpl", { scheduledAt: T })); await q(`UPDATE campaigns SET template_id=$2 WHERE id=$1`, [c.id, tpl]); await act(staff, c.id, "take-template"); return c.id; }],
      "a new name from Fundraising": ["changed", async () => { const c = await post(admin, mk("w name", { scheduledAt: T, emailBlocks: SAYS })); await api("PUT", `/fundraising/campaigns/${c.id}`, staff, { name: "w name 2" }); return c.id; }],
      "a draft saved as scheduled": ["asked", async () => { const c = await post(staff, mk("w draft", { status: "draft" })); await put(staff, c.id, mk("w draft", { scheduledAt: T, status: "scheduled" })); return c.id; }],
      "somebody added to its group": ["people", async () => { const c = await approved("w group", { scheduledAt: T, segment: { mode: "audience", audienceId: g.id } }); await api("POST", `/groups/${g.id}/members`, staff, { donorIds: [D("bo")] }); return c.id; }] };
    const WORDS = { asked: /^nat asked at \d+:\d\d [AP]M\. Set to go /, changed: /^nat changed it at \d+:\d\d [AP]M, so it needs approval again\. Set to go /, people: /^nat changed who gets it at \d+:\d\d [AP]M, so it needs approval again\. Set to go / };
    for (const [what, [reason, make]] of Object.entries(WAYS)) { const id = await make(), got = await why(id), l = await lineOf(admin, id);
      ok(`§27 ${what}: ${reason}`, got === ["awaiting_approval", reason, BY, "nat", true].join() && !!l && WORDS[reason].test(clean(l.detail)), [got, l && l.detail]); }
    const c = await post(admin, mk("then asks", { scheduledAt: T })); await put(staff, c.id, mk("then asks", { subject: "One", scheduledAt: T, status: "scheduled" })); const first = await why(c.id);
    await act(staff, c.id, "request-approval"); const at = (await row(c.id)).approval_asked_at;
    ok("§27 staff change it, then ask: it says asked", /changed/.test(first) && /,asked,/.test(await why(c.id)), first);
    await put(member, c.id, mk("then asks", { subject: "Two", scheduledAt: T, status: "scheduled" })); await act(member, c.id, "request-approval");
    ok("§27 saved and asked again while it waits: still who asked first, and when", (await why(c.id)) === ["awaiting_approval", "asked", BY, "nat", true].join() && +(await row(c.id)).approval_asked_at === +at, await why(c.id));
    const line = await lineOf(admin, c.id); await act(adminHere, c.id, "approve"); const off = [await lineOf(admin, c.id), await lineOf(adminHere, c.id)]; await act(admin, c.id, "unapprove");
    ok("§27 an approval taken back brings the same line back", !off[0] && !off[1] && JSON.stringify(await lineOf(admin, c.id)) === JSON.stringify(line), [off, line, await lineOf(admin, c.id)]);
  }

  console.log("\n§28 FIX-134: it leaves every admin's bell when it stops waiting, and says when it goes");
  { const gone = async (what, id) => ok(`§28 ${what}: its line leaves both bells`, !(await lineOf(admin, id)) && !(await lineOf(adminHere, id)));
    const c = await ask("goes 1"); await act(adminHere, c.id, "approve"); await gone("approved", c.id);
    const d = await ask("goes 2"); await act(staff, d.id, "withdraw-approval"); await gone("taken back", d.id);
    const e = await ask("goes 3"); await put(admin, e.id, mk("goes 3", { scheduledAt: T, status: "draft" })); await gone("an admin's Save draft", e.id);
    const f = await ask("goes 4"), was = await lineOf(admin, f.id), del = await api("DELETE", `/campaigns/${f.id}`, admin); await gone("deleted", f.id);
    await api("POST", `/deleted-records/${del.body.undoId}/restore`, admin, {});
    ok("§28 restored, the same line is back", !!was && (await lineOf(admin, f.id) || {}).detail === was.detail, [was, await lineOf(admin, f.id)]);
    await clear();
    // Words and order, on the organization's clock (New York). Times are set in the row, so they hold at any hour.
    const set = async (name, at, asked = {}) => { const x = await ask(name); await q(`UPDATE campaigns SET scheduled_at=$2, approval_asked_at=$3, approval_asked_by=$4, approval_asked_by_name=$5, approval_asked_why=$6 WHERE id=$1`,
      [x.id, at, asked.at === undefined ? "2025-12-26T21:05:00Z" : asked.at, asked.by || BY, asked.name === undefined ? "Sam Ortiz" : asked.name, asked.why === undefined ? "asked" : asked.why]); return x.id; };
    const none = await set("no time", null), far = await set("far", "2031-01-05T14:00:00Z"), past = await set("passed", "2025-12-26T14:00:00Z", { why: "changed" });
    const old = await set("before this", "2031-02-05T14:00:00Z", { at: null, name: null, why: null }), mine = await set("mine", "2031-03-05T14:00:00Z", { by: "wren" + run });
    const got = all(await bell(admin)), said = id => clean((got.find(i => i.link.campaignId === id) || {}).detail);
    ok("§28 soonest first, and the ones with no time last", got.map(i => i.link.campaignId).join() === [past, far, old, mine, none].join(), got.map(i => i.line));
    const A = "Sam Ortiz asked on December 26, 2025 at 4:05 PM.";
    ok("§28 ahead", said(far) === `${A} Set to go January 5, 2031 at 9:00 AM`, said(far));
    ok("§28 no time", said(none) === `${A} It has no send time yet`, said(none));
    ok("§28 passed, after a change", said(past) === "Sam Ortiz changed it on December 26, 2025 at 4:05 PM, so it needs approval again. Its send time, December 26, 2025 at 9:00 AM, has passed, so it goes out within five minutes of your approval", said(past));
    ok("§28 one that waited before this was kept says nothing about who", said(old) === "Set to go February 5, 2031 at 9:00 AM", said(old));
    ok("§28 the admin who asked is You, and only to them", said(mine).startsWith("You asked on December 26, 2025 at 4:05 PM.") && /^Sam Ortiz asked/.test((await lineOf(adminHere, mine)).detail), said(mine));
    ok("§28 9:00 and AM stay on one line", got.find(i => i.link.campaignId === far).detail.includes("9:00\u00a0AM"));
    await clear();
  }

  console.log("\n§29 FIX-134: a yes covers the email she was looking at");
  { const c = await ask("read by an admin"), read = await version(admin, c.id), from = MAIL.length;
    const listed = (await api("GET", "/campaigns", admin)).body.find(x => x.id === c.id);
    ok("§29 the list names the version it shows, as the email does", !!read && listed.version === read, [read, listed.version]);
    await put(staff, c.id, mk("read by an admin", { subject: "Words nobody approved", scheduledAt: T, status: "scheduled" }));
    const no = await act(admin, c.id, "approve", { version: read });
    ok("§29 staff change it after the admin opened it: 409, and who changed what", no.status === 409 && no.body.error === "changed_elsewhere" && no.body.changed.join() === "subject" && no.body.campaign.subject === "Words nobody approved", [no.status, no.body.error, no.body.changed]);
    const d = await due(c.id); ok("§29 …it still waits, and nobody is mailed", d.status === "awaiting_approval" && !d.yes && d.n === 0 && MAIL.length === from, d);
    ok("§29 staff can't approve, with a version or without", (await act(staff, c.id, "approve", { version: read })).status === 403 && (await act(staffHere, c.id, "approve")).status === 403);
    const now = await version(admin, c.id), yes = await act(admin, c.id, "approve", { version: now });
    ok("§29 the version she reads next is approved", yes.status === 200 && yes.body.status === "scheduled", yes.body);
    const e = await due(c.id); ok("§29 …and goes once, though its time had passed", e.n === 1 && e.who === "ada" && e.subject === "Words nobody approved", e);
    // At once: whichever is first, nothing an admin didn't read is scheduled.
    let slipped = 0;
    for (let i = 0; i < 12; i++) { const r = await ask("at once " + i), v = await version(admin, r.id);
      await Promise.all([act(admin, r.id, "approve", { version: v }), put(staff, r.id, mk("at once " + i, { subject: "Slipped in", scheduledAt: T, status: "scheduled" }))]);
      const s = await row(r.id); if (s.status === "scheduled" && s.subject === "Slipped in") slipped++; }
    ok("§29 a change that lands with the yes is never approved", slipped === 0, slipped);
    await clear();
    const o = await ask("older tab"), plain = await act(admin, o.id, "approve"); ok("§29 a tab from before this names no version, and still works", plain.status === 200 && (await row(o.id)).status === "scheduled", plain.body);
    const again = await act(admin, o.id, "approve", { version: await version(admin, o.id) }); ok("§29 one that isn't waiting any more is never answered Approved", again.status === 400 && again.body.error === "not_waiting", again.body);
    const g = await ask("deleted under her"), gv = await version(admin, g.id); await api("DELETE", `/campaigns/${g.id}`, admin); const gd = await act(admin, g.id, "approve", { version: gv });
    ok("§29 one that was deleted says so", gd.status === 409 && gd.body.error === "campaign_deleted" || gd.status === 404, [gd.status, gd.body]);
    const late = await ask("its time passed"); await q(`UPDATE campaigns SET scheduled_at=NOW() - INTERVAL '2 minutes' WHERE id=$1`, [late.id]); const n0 = MAIL.length; await jobs.processScheduledCampaigns(); await wait(100); const before = MAIL.length - n0;
    const ly = await act(admin, late.id, "approve", { version: await version(admin, late.id) }), l = await due(late.id);
    ok("§29 a time that has passed: nothing before the yes, once after it", before === 0 && ly.body.sentence === "Approved. Its send time has passed, so it goes out within five minutes." && l.n === 1, [before, ly.body, l]);
    // Who it goes to, as her screen had changed it: the box's mark comes from the preview, and the save goes on waiting.
    const m = await ask("other people"), seg = { mode: "manual", donorIds: [D("bo")] }, p = (await api("POST", "/campaigns/segment-preview", admin, { segment: seg, mark: true })).body;
    const s = await api("PUT", `/campaigns/${m.id}`, admin, mk("other people", { scheduledAt: T, segment: seg, status: "awaiting_approval", version: await version(admin, m.id) })), y = await act(admin, m.id, "approve", { version: s.body.version, mark: p.mark });
    const w = await due(m.id); ok("§29 an admin changes who gets it and approves: it goes to those", !!p.mark && s.body.status === "awaiting_approval" && y.status === 200 && w.who === "bo", [s.body.status, y.body, w]);
    ok("§29 a preview nobody asked a mark of carries none", (await api("POST", "/campaigns/segment-preview", admin, { segment: seg })).body.mark === undefined);
    await clear();
  }
}

// ── THE SCREENS ─────────────────────────────────────────────────────────────
// `sam` (an admin) and `kit` (staff) come from fix164Checks.js. The group `gid` is Board circle: Ada and Bo.
async function screens({ h, b, ORG, NEWS, gid, tok, admin, D, run }) {
  const { ok, api, q, login, waitFor } = h;
  console.log("\n§10 FIX-134: Review in the bell opens the email with Approve on it, and a yes covers what was on screen");
  await q(`UPDATE campaigns SET status='failed' WHERE org_id=$1`, [ORG]);
  await q(`DELETE FROM group_members WHERE group_id=$1 AND donor_id <> ALL($2)`, [gid, [D("ada"), D("bo")]]);
  const mail = who => `${who}-${run}@fix154.invalid`, PW = "loadtest1234", kit = await login(mail("kit"), PW), AT = "2031-01-05T09:00", NINE = "2031-01-05T14:00:00.000Z";
  const GROUP = { mode: "audience", audienceId: gid, audienceName: "Board circle" };
  const email = (name, x = {}) => ({ name, subject: "First subject", body: "", segment: GROUP, status: "draft", emailBlocks: NEWS, scheduledAt: AT, ...x });
  const put = (c, x = {}, t = kit) => api("PUT", `/campaigns/${c.id}`, t, email(c.name, x));
  const ask = async (name, x) => { const c = (await api("POST", "/campaigns", kit, email(name, x))).body; await api("POST", `/campaigns/${c.id}/request-approval`, kit, {}); return c; };
  const row = async c => (await q(`SELECT status, subject, approved_at, scheduled_at, segment FROM campaigns WHERE id=$1`, [c.id]))[0];
  const T = (p, id) => p.locator(`[data-testid="${id}"]`), clean = s => String(s).replace(/\s+/g, " ").trim();
  const NY = "America/New_York", wren = (await b.signedIn(admin, undefined, NY)).ctx, sam = (await b.signedIn(mail("sam"), undefined, NY)).ctx, staff = (await b.signedIn(mail("kit"), undefined, NY)).ctx, la = (await b.signedIn(mail("sam"), undefined, "America/Los_Angeles")).ctx;
  const page = async (ctx, path) => { const p = await ctx.newPage(); p.alerts = []; p.on("dialog", d => { p.alerts.push(d.message()); d.accept(); }); await require("./saidNo").hear(p);
    await p.goto(b.APP + path, { waitUntil: "domcontentloaded", timeout: 45000 }); await p.locator('[data-testid="atlas-bell"]:visible').waitFor({ timeout: 30000 }); return p; };
  const bell = async p => { await p.locator('[data-testid="atlas-bell"]:visible').click(); await T(p, "atlas-bell-list").waitFor({ timeout: 15000 }); await p.waitForTimeout(700); };
  const count = async p => Number(await p.locator('[data-testid="atlas-bell-count"]:visible').innerText({ timeout: 1500 }).catch(() => "0"));
  const lineOf = (p, c) => T(p, "atlas-bell-item").filter({ hasText: c.name });
  const review = async (p, c, how = "atlas-bell-review") => { await bell(p); await lineOf(p, c).locator(`[data-testid="${how}"]`).click({ timeout: 15000 }); };
  const inEditor = async p => { await T(p, "campaign-builder").waitFor({ timeout: 30000 }); await T(p, "campaign-editor-approve").first().waitFor({ timeout: 20000 }); await p.waitForFunction(() => { const x = document.querySelector('[data-testid="campaign-editor-approve"]'); return x && !x.disabled; }, null, { timeout: 25000 }).catch(() => {}); return p; };
  const note = async p => clean(await T(p, "campaign-approve-note").innerText({ timeout: 10000 }).catch(() => "none"));
  const box = async (p, title = /Approve this for|Nobody can get this yet/) => { const m = p.locator(".modal-sheet-inner", { hasText: title }).last(); await m.waitFor({ timeout: 20000 }); return clean(await m.innerText()).replace("✕ ", ""); };
  const press = (p, id) => T(p, id).first().click({ timeout: 20000 }), closed = p => T(p, "campaign-builder").waitFor({ state: "detached", timeout: 20000 }).then(() => true, () => false);
  const said = (p, words) => p.getByText(words, { exact: false }).first().waitFor({ timeout: 15000 }).then(() => true, () => false);
  const rowOf = (p, c) => p.locator(".fx39-row", { has: p.getByText(c.name, { exact: true }) });
  const WAIT = "awaiting_approval", ROWS = [
    ["the bell, Review, Approve", async L => {
      const c = await ask("Board letter"), s = await page(staff, "/app"); await bell(s); ok(`§10 ${L}: staff's bell doesn't have it`, await lineOf(s, c).count() === 0);
      const p = await page(sam, "/app"), n = await waitFor(async () => count(p), { timeout: 15000 }).catch(() => 0); await bell(p); const l = lineOf(p, c), words = clean(await l.innerText());
      ok(`§10 ${L}: the line says who asked and when it goes, with Review and no Dismiss`, /^“Board letter” is waiting for your approval Kit Rowan asked at \d+:\d\d [AP]M\. Set to go January 5, 2031 at 9:00 AM Review$/.test(words) && await l.locator('[data-testid="atlas-note-letgo"]').count() === 0, words);
      await l.locator('[data-testid="atlas-bell-review"]').click(); await inEditor(p);
      ok(`§10 ${L}: the green button is Approve, and the line under the toolbar says the bell's time`, await note(p) === "Kit Rowan asked you to approve this. If you approve it, it goes out January 5, 2031 at 9:00 AM." && await T(p, "campaign-schedule").count() === 0 && await T(p, "campaign-send").count() === 0, await note(p));
      await press(p, "campaign-editor-approve"); const words2 = await box(p);
      ok(`§10 ${L}: it asks first, with the people and the time`, words2.startsWith("Approve this for 2 people? It goes to the group Board circle, on January 5, 2031 at 9:00 AM Eastern Time. You can change it until then.") && words2.endsWith("Approve for 2 people"), words2);
      await press(p, "confirm-no"); await p.waitForTimeout(500); const no = await row(c);
      ok(`§10 ${L}: Cancel approves nothing, and she is still in it`, no.status === WAIT && !no.approved_at && await T(p, "campaign-builder").isVisible(), no);
      await press(p, "campaign-editor-approve"); await box(p); await press(p, "confirm-yes"); const went = await closed(p), yes = await row(c), told = await said(p, "Approved. It goes out at its scheduled time.");
      const after = await waitFor(async () => (await count(p)) === n - 1 && "dropped", { timeout: 6000 }).catch(() => null);
      ok(`§10 ${L}: yes approves it, she is on the list, and the bell drops at once`, went && told && yes.status === "scheduled" && yes.scheduled_at.toISOString() === NINE && after === "dropped", { went, told, yes, n, now: await count(p) });
      await p.getByRole("button", { name: "Undo", exact: true }).first().click(); await waitFor(async () => (await row(c)).status === WAIT, { timeout: 10000 }).catch(() => {}); ok(`§10 ${L}: Undo has it wait again`, (await row(c)).status === WAIT); }],
    ["already on Sending, the whole line, then another", async L => {
      const c = await ask("On the page"), d = await ask("The next one"), p = await page(wren, "/app/communications?subtab=sending"); await rowOf(p, c).first().waitFor({ timeout: 30000 });
      await review(p, c, "atlas-bell-open"); await inEditor(p); const one = await p.getByLabel("Campaign name").inputValue(); await review(p, d); await waitFor(async () => (await p.getByLabel("Campaign name").inputValue().catch(() => "")) === d.name, { timeout: 15000 }).catch(() => {});
      ok(`§10 ${L}: each opens`, one === c.name && await p.getByLabel("Campaign name").inputValue() === d.name, [one, await p.getByLabel("Campaign name").inputValue()]); }],
    ["she changes it, from Los Angeles", async L => {
      const c = await ask("Changed first"), p = await page(la, "/app"); await review(p, c); await inEditor(p); const first = await note(p);
      await T(p, "email-subject").fill("An admin's subject"); await p.waitForTimeout(300); const n2 = await note(p); await press(p, "campaign-editor-approve"); await box(p); await press(p, "confirm-no"); await p.waitForTimeout(400);
      ok(`§10 ${L}: Cancel saves nothing`, (await row(c)).subject === "First subject" && (await row(c)).status === WAIT);
      await press(p, "campaign-editor-approve"); await box(p); await press(p, "confirm-yes"); await closed(p); const r = await row(c);
      ok(`§10 ${L}: her words are saved and approved, and the time doesn't move`, r.subject === "An admin's subject" && r.status === "scheduled" && !!r.approved_at && r.scheduled_at.toISOString() === NINE && !p.alerts.length, { r, alerts: p.alerts });
      ok(`§10 ${L}: the line says so, on the organization's clock`, first.endsWith("it goes out January 5, 2031 at 9:00 AM Eastern Time.") && n2 === "Kit Rowan asked you to approve this. Your changes are saved when you approve it, and it goes out January 5, 2031 at 9:00 AM Eastern Time.", [first, n2]); }],
    ["staff change it while she has it open", async L => {
      const c = await ask("Under her"), p = await page(sam, "/app"); await review(p, c); await inEditor(p); await put(c, { subject: "Not read", status: "scheduled" });
      await press(p, "campaign-editor-approve"); await box(p); await press(p, "confirm-yes"); const m = p.locator(".modal-sheet-inner", { hasText: "isn't saved" }).last(); await m.waitFor({ timeout: 15000 }).catch(() => {}); const w = clean(await m.innerText().catch(() => "no box"));
      ok(`§10 ${L}: she is told, and it isn't approved`, /changed this email while you had it open/.test(w) && /The subject changed\./.test(w) && (await row(c)).status === WAIT && !(await row(c)).approved_at, { w, r: await row(c) }); }],
    ["the list's own Approve", async L => {
      const c = await ask("From the list"), p = await page(wren, "/app/communications?subtab=sending"); await rowOf(p, c).first().waitFor({ timeout: 30000 }); await p.waitForTimeout(900);
      await put(c, { subject: "Not read either", status: "scheduled" }); await rowOf(p, c).locator(".fx39-pic").first().click(); await press(p, "campaign-approve"); const w = await box(p); await press(p, "confirm-yes"); await waitFor(async () => p.alerts.length, { timeout: 10000 }).catch(() => {});
      ok(`§10 ${L}: it asks the same box`, w.startsWith("Approve this for 2 people? It goes to the group Board circle, on January 5, 2031 at 9:00 AM"), w);
      ok(`§10 ${L}: a change since the list was read isn't approved, and it says whose`, p.alerts.join() === "Kit Rowan changed this while you had it open, so it isn't approved yet. Open it again to read the new version." && (await row(c)).status === WAIT, p.alerts);
      await p.waitForTimeout(1500); await rowOf(p, c).locator(".fx39-pic").first().click(); await press(p, "campaign-approve"); await box(p); await press(p, "confirm-yes"); await waitFor(async () => (await row(c)).status === "scheduled", { timeout: 10000 }).catch(() => {}); ok(`§10 ${L}: read again, it is`, (await row(c)).status === "scheduled"); }],
    ["the list reads itself again under an open row", async L => {
      const c = await ask("Read under her"), p = await page(wren, "/app/communications?subtab=sending"), pics = []; p.on("request", r => { if (r.url().includes(`/picture/campaign/${c.id}`)) pics.push(r.url()); });
      await rowOf(p, c).first().waitFor({ timeout: 30000 }); await rowOf(p, c).locator(".fx39-pic").first().click(); await T(p, "campaign-approve").waitFor({ timeout: 15000 }); const first = pics.length;
      await put(c, { subject: "Words she never saw", status: "scheduled" }); const again = p.waitForResponse(r => /\/campaigns$/.test(new URL(r.url()).pathname) && r.request().method() === "GET", { timeout: 40000 }).then(() => true, () => false);
      await p.evaluate(org => new BroadcastChannel("steward-changes").postMessage({ org, kinds: ["fund"], path: "/campaigns", method: "PUT" }), ORG);   // as a save in her other tab says it (lib/changes.js); else it is a minute's wait
      const reread = await again; await p.waitForTimeout(1200);
      ok(`§10 ${L}: the list was read again and the picture is drawn again`, reread && first > 0 && pics.length > first, { reread, first, pics });
      await press(p, "campaign-approve"); await box(p); await press(p, "confirm-yes"); await waitFor(async () => p.alerts.length, { timeout: 10000 }).catch(() => {}); const r = await row(c);
      ok(`§10 ${L}: her yes is to the email she opened, so the newer words aren't approved`, r.status === WAIT && !r.approved_at && /^Kit Rowan changed this while you had it open/.test(p.alerts.join()), [r, p.alerts]); }],
    ["the box is open past the send time", async L => {
      for (const where of ["list", "editor"]) {
        const c = await ask(`Nearly time, ${where}`), p = await page(wren, where === "list" ? "/app/communications?subtab=sending" : "/app"), at = Number(testNow()) + 30000;
        await q(`UPDATE campaigns SET scheduled_at=$2 WHERE id=$1`, [c.id, new Date(at)]);
        if (where === "list") { await p.reload({ waitUntil: "domcontentloaded" }); await rowOf(p, c).first().waitFor({ timeout: 30000 }); await rowOf(p, c).locator(".fx39-pic").first().click(); await press(p, "campaign-approve"); }
        else { await review(p, c); await inEditor(p); await press(p, "campaign-editor-approve"); }
        const w1 = await box(p); await p.waitForTimeout(Math.max(0, at + 700 - Number(testNow()))); await press(p, "confirm-yes");
        const w2 = await waitFor(async () => { const w = await box(p); return /within five minutes/.test(w) && w; }, { timeout: 15000 }).catch(() => ""), held = await row(c);
        ok(`§10 ${L}, ${where}: she is asked again, and nothing is approved yet`, /You can change it until then\.$|You can change it until then\. /.test(w1) && /within five minutes\. Once it goes, it can't be taken back\./.test(w2) && held.status === WAIT, [w1, w2, held]);
        await press(p, "confirm-no"); await p.waitForTimeout(400); ok(`§10 ${L}, ${where}: No leaves it waiting`, (await row(c)).status === WAIT); await q(`UPDATE campaigns SET status='failed' WHERE id=$1`, [c.id]);
      } }],
    ["its time has passed", async L => {
      const c = await ask("Late one"); await q(`UPDATE campaigns SET scheduled_at='2026-01-05T14:00:00Z' WHERE id=$1`, [c.id]); const p = await page(sam, "/app"); await review(p, c); await inEditor(p); const n1 = await note(p), under = clean(await T(p, "campaign-schedule-note").innerText());
      await press(p, "campaign-editor-approve"); const w = await box(p); await press(p, "confirm-yes"); await closed(p); const r = await row(c);
      ok(`§10 ${L}: it says it goes within five minutes, on the line, under the box and in the question`, n1 === "Kit Rowan asked you to approve this. Its send time has passed. If you approve it, it goes out within five minutes." && under === "That time has passed. Once you approve it, it goes out within five minutes."
        && w.startsWith("Approve this for 2 people? It goes to the group Board circle, within five minutes. Once it goes, it can't be taken back."), [n1, under, w]);
      ok(`§10 ${L}: approved, for the time staff asked for`, r.status === "scheduled" && r.scheduled_at.toISOString() === "2026-01-05T14:00:00.000Z", r); await q(`UPDATE campaigns SET status='failed' WHERE id=$1`, [c.id]); }],
    ["no send time", async L => {
      const c = await ask("Whenever", { scheduledAt: undefined }), p = await page(sam, "/app"); await review(p, c); await inEditor(p); const n1 = await note(p);
      ok(`§10 ${L}: Approve, never Send`, n1 === "Kit Rowan asked you to approve this. It has no send time. Once you approve it, you can send it or pick a time." && await T(p, "campaign-send").count() === 0, n1);
      await T(p, "campaign-builder").getByRole("button", { name: "Back", exact: true }).first().click(); await closed(p); ok(`§10 ${L}: leaving it changes nothing`, (await row(c)).status === WAIT);
      await review(p, c); await inEditor(p); await press(p, "campaign-editor-approve"); const went = await closed(p), r = await row(c);
      ok(`§10 ${L}: no question, and it is an approved draft`, went && r.status === "draft" && !!r.approved_at && await said(p, "Approved. It has no send time"), r); }],
    ["something holds it", async L => {
      const c = await ask("Held"); await q(`UPDATE campaigns SET email_blocks=$2::jsonb WHERE id=$1`, [c.id, JSON.stringify([NEWS[0], { type: "richtext", blocks: [{ type: "p", text: "[your news here]" }] }, NEWS[2]])]);
      const p = await page(sam, "/app"); await review(p, c); await T(p, "campaign-editor-approve").first().waitFor({ timeout: 30000 }); await waitFor(async () => /Fix what/.test(await note(p)), { timeout: 15000 }).catch(() => {});
      ok(`§10 ${L}: Approve is held, and the line gives the reason, once, not a time`, await note(p) === "Kit Rowan asked you to approve this. Fix what the checks list before this can go." && await T(p, "campaign-editor-approve").first().isDisabled() && await T(p, "editor-primary-reason").count() === 0, await note(p)); }],
    ["deleted before she gets there", async L => {
      const c = await ask("Gone by then"), p = await page(sam, "/app"); await bell(p); await lineOf(p, c).waitFor({ timeout: 10000 }); await api("DELETE", `/campaigns/${c.id}`, tok); await lineOf(p, c).locator('[data-testid="atlas-bell-review"]').click(); await waitFor(async () => p.alerts.length, { timeout: 20000 }).catch(() => {});
      ok(`§10 ${L}: Sending opens and says so`, p.alerts.join() === "That campaign isn't here any more." && /communications/.test(p.url()) && await T(p, "campaign-builder").count() === 0, [p.alerts, p.url()]); }],
    ["with work she hasn't saved", async L => {
      const c = await ask("Asked over"), mine = (await api("POST", "/campaigns", tok, email("Her own"))).body, p = await page(wren, "/app/communications?subtab=sending"); await rowOf(p, mine).first().waitFor({ timeout: 30000 }); await rowOf(p, mine).locator('[data-testid="edit-in-editor"]').first().evaluate(e => e.click()); await T(p, "audience-count").waitFor({ timeout: 30000 });
      await T(p, "email-subject").fill("Half a thought"); await review(p, c); const asks = await p.locator('[data-testid="confirm-no"]').first().waitFor({ timeout: 10000 }).then(() => true, () => false); if (asks) await press(p, "confirm-no"); await p.waitForTimeout(500);
      const kept = await T(p, "email-subject").inputValue().catch(() => "gone"); ok(`§10 ${L}: she is asked, and staying keeps it`, asks && kept === "Half a thought", { asks, kept });
      await T(p, "campaign-builder").getByRole("button", { name: "Back", exact: true }).first().click(); await press(p, "confirm-yes"); await closed(p); await p.locator('nav >> text=Donors').first().click().catch(() => {}); await p.waitForTimeout(800); await p.goBack(); await p.waitForTimeout(2500);
      ok(`§10 ${L}: and the other doesn't open by itself later`, await T(p, "campaign-builder").count() === 0); }],
  ];
  try { for (const [label, go] of ROWS) { await go(label).catch(e => ok(`§10 ${label}`, false, e.message.slice(0, 400))); for (const c of [wren, sam, staff, la]) for (const p of c.pages()) await p.close(); await q(`UPDATE campaigns SET status='failed' WHERE org_id=$1 AND status IN ('scheduled','awaiting_approval')`, [ORG]); } }
  finally { for (const c of [wren, sam, staff, la]) await c.close(); }
}

module.exports = { server, screens };
