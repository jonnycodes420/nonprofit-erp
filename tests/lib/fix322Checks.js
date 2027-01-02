// tests/lib/fix322Checks.js · FIX-322. WHO MAY SAY YES IS A SETTING, AND SEND CAN TURN CAMPAIGN EMAILS ON.
// Run by tests/fix135-admin-yes.test.js (§33 by tests/fix154-stays-with-group.test.js), whose own organization has the setting on for every check before these.
//   §30 off (how every organization starts): staff send and schedule, once each; the people who never may, still may not
//   §31 the setting: an admin's alone, sends nothing either way, and one that waited goes when somebody presses Send
//   §32 Campaign emails off: an admin reads who would get it and what else would go, reading changes nothing, and the
//       press sends that email only, and only what the box named
//   §33 in a browser: an email scheduled, people changed, or the words changed while that box is open
//
// HOW IT GOES RED: on main §30 (staff are refused) and §32 (the count is 0). Planted, each seen red: mayYes without its
// portfolio line, or without NEVER (§30), and `turnsOn` for staff (§32).
"use strict";
const jwt = require("jsonwebtoken");

module.exports.server = async ({ ok, api, q, wait, MAIL, mk, post, put, act, row, due, goes, jobs, user, ORG, D, T, T2, ONE, run, tokens }) => {
  const { admin, staff, support, staffHere } = tokens;
  const setting = (tok, on) => api("POST", "/mail-types/campaign/approval", tok, { on });
  const first = async () => (await q("SELECT campaign_approval_first f FROM orgs WHERE id=$1", [ORG]))[0].f;
  const ends = async id => { for (let i = 0; i < 80 && !["sent", "failed"].includes((await row(id)).status); i++) await wait(50); await wait(60); };
  const gone = from => MAIL.slice(from).map(m => `${m.to.split("-")[0]}:${m.subject}`).sort().join();
  await q("UPDATE campaigns SET status='failed' WHERE org_id=$1 AND status IN ('scheduled','awaiting_approval')", [ORG]);

  console.log("\n§31 FIX-322: the setting");
  // The change itself, run on four made-up organizations in a schema of their own, which is thrown away with the transaction.
  const db = require("../../db"), A = require("../../server/core/campaignApproval"), change = require("../../server/db/changes/2026-12-31-fix322.js"), got = {};
  await db.withTransaction(async c => {
    const x = (s, a) => db.queryTx(c, s, a), s = `f322_${run}`;
    await c.query(`CREATE SCHEMA ${s}; CREATE TABLE ${s}.orgs AS SELECT * FROM public.orgs LIMIT 0; ALTER TABLE ${s}.orgs DROP COLUMN campaign_approval_first;
      CREATE TABLE ${s}.campaigns AS SELECT * FROM public.campaigns LIMIT 0; SET LOCAL search_path = ${s}`);
    for (const o of ["waits", "asked", "older", "own", "nothing"]) await x("INSERT INTO orgs (id) VALUES (?)", [o]);
    const row = (org, status, by, asked, ok) => x("INSERT INTO campaigns (id, org_id, status, created_by, approval_asked_by, approved_by, approved_at) VALUES (?,?,?,?,?,?, CASE WHEN ?::text IS NULL THEN NULL ELSE NOW() END)", [org, org, status, by, asked, ok, ok]);
    await row("waits", "awaiting_approval", "sam", "sam", null); await row("asked", "sent", "wren", "sam", "wren"); await row("older", "sent", "sam", null, "wren");
    await row("own", "scheduled", "wren", null, null); await row("own", "sent", "wren", "wren", "wren");
    const all = async () => { const r = {}; for (const o of ["waits", "asked", "older", "own", "nothing"]) r[o] = await A.approvalFirst(x, o); return r; };
    await change.run(c); got.start = await all();
    got.moved = [await A.setApprovalFirst(x, "asked", false), await A.setApprovalFirst(x, "nothing", true), await A.setApprovalFirst(x, "waits", true)];
    await change.run(c); got.after = await all();
    throw new Error("thrown away");
  }).catch(e => { if (e.message !== "thrown away") got.error = e.message; });
  const says = (on, r) => r && Object.keys(r).filter(k => r[k]).sort().join() === on;
  ok("§31 it starts on only where staff asked and an admin approved, or an email waits", says("asked,older,waits", got.start), got);
  ok("§31 an admin's own choice wins over that, and a second start doesn't bring it back", says("nothing,older,waits", got.after) && got.moved.join() === "true,true,false", got);
  await q("INSERT INTO orgs (id,name) VALUES ($1,'born')", [`org_f322_${run}`]);
  ok("§31 a new organization starts with approval off", (await A.approvalFirst(db.query, `org_f322_${run}`)) === false);
  await q("DELETE FROM orgs WHERE id=$1", [`org_f322_${run}`]);
  const waiting = await post(staff, mk("waited", { segment: ONE })); await act(staff, waiting.id, "request-approval");
  const held = await act(staff, waiting.id, "send");
  ok("§31 on: staff can't send one that waits", held.status === 403 && (await row(waiting.id)).status === "awaiting_approval", held.body);
  for (const [who, tok] of [["staff", staff], ["an admin elsewhere who is staff here", staffHere], ["Steward support", support]]) {
    const r = await setting(tok, false); ok(`§31 ${who} can't change it`, r.status === 403 && (await first()) === true, r.body); }
  const from31 = MAIL.length, turned = await setting(admin, false);
  await jobs.processScheduledCampaigns(); await wait(60);
  ok("§31 an admin turns it off: nothing is sent, and what waited waits", turned.status === 200 && turned.body.campaignApprovalFirst === false && (await first()) === false
    && MAIL.length === from31 && (await row(waiting.id)).status === "awaiting_approval", turned.body && turned.body.error);
  const now = await act(staff, waiting.id, "send"); await ends(waiting.id);
  ok("§31 then staff press Send on it, and it goes, once", now.status === 200 && gone(from31) === "ada:waited", [now.body, gone(from31)]);

  console.log("\n§30 FIX-322: approval off");
  const viewer = await user("vera", "viewer"), coordinator = await user("cole", "volunteer_coordinator"), limited = await user("lim", "staff");
  await q("UPDATE users SET sees='assigned' WHERE id=$1", ["lim" + run]);
  { const from = MAIL.length, c = await post(staff, mk("by staff", { segment: ONE })), who = (await api("GET", `/campaigns/${c.id}/who`, staff)).body;
    const two = await Promise.all([act(staff, c.id, "send", { expect: who }), act(staff, c.id, "send", { expect: who })]); await ends(c.id);
    ok("§30 staff press Send twice: it goes once", two.map(r => r.status).sort().join() === "200,409" && gone(from) === "ada:by staff", [two.map(r => r.body), gone(from)]);
    let h; for (let i = 0; i < 30; i++) { h = (await api("GET", `/campaigns/${c.id}/history`, admin)).body.versions; if (h.some(v => v.what === "Sent")) break; await wait(100); }
    ok("§30 History says who sent it, by name", h.some(v => v.what === "Sent" && v.byName === "nat"), h); }
  const s = await post(staff, mk("staff schedule", { segment: ONE, scheduledAt: T, status: "scheduled" }));
  await put(staff, s.id, mk("staff schedule", { segment: ONE, scheduledAt: T2, status: "scheduled" }));
  await goes("§30 staff schedule one, then change its time", s.id, "ada");
  const a = await post(admin, mk("an admin's", { segment: ONE, scheduledAt: T, status: "scheduled" }));
  const taken = await api("PUT", `/campaigns/${a.id}`, staff, mk("an admin's", { segment: ONE, status: "draft" })), again = await put(staff, a.id, mk("an admin's", { segment: ONE, scheduledAt: T, status: "scheduled" }));
  ok("§30 staff take one off the schedule and put it back", taken.status === 200 && again.status === "scheduled", [taken.body, again.status]);
  for (const [who, tok] of [["view-only", viewer], ["a volunteer coordinator", coordinator], ["staff who see only their own people", limited]]) {
    const d = await post(admin, mk(`for ${who}`, { segment: ONE })), from = MAIL.length, said = [];
    for (const [id, what] of [[d.id, "send"], [d.id, "approve"], [a.id, "unapprove"], [a.id, "send"]]) said.push((await act(tok, id, what)).status);
    said.push((await api("PUT", `/campaigns/${d.id}`, tok, mk(`for ${who}`, { segment: ONE, scheduledAt: T, status: "scheduled" }))).status);
    said.push((await api("DELETE", `/campaigns/${a.id}`, tok)).status);
    const made = await api("POST", "/campaigns", tok, mk(`by ${who}`, { segment: ONE, scheduledAt: T, status: "scheduled" }));
    await wait(100);
    ok(`§30 ${who} can't send, approve, schedule, unschedule or delete`, said.every(x => [403, 404].includes(x)) && [403, 404].includes(made.status) && MAIL.length === from
      && (await row(d.id)).status === "draft" && (await row(a.id)).status === "scheduled", [said, made.status]);
    // The one question behind all of them, asked alone: a door left open somewhere still gets a no.
    const { userId, orgId, role } = jwt.decode(tok);
    ok(`§30 and ${who} may never say yes`, (await require("../../server/outreach/campaignYes").mayYes({ user: { userId, orgId, role } })) === false);
  }

  console.log("\n§32 FIX-322: Send turns Campaign emails on");
  const type = () => q("SELECT is_on, audience FROM org_mail_types WHERE org_id=$1 AND type_key='campaign'", [ORG]);
  await api("POST", "/mail-types/campaign", admin, { on: false });
  await q("UPDATE org_mail_types SET audience='chosen' WHERE org_id=$1 AND type_key='campaign'", [ORG]);
  await q("UPDATE donors SET auto_email=true WHERE id=$1", [D("ada")]);
  const p = await post(admin, mk("pressed", { segment: { mode: "manual", donorIds: [D("ada"), D("bo")] } })), was = JSON.stringify([await type(), await row(p.id)]);
  const seg = { segment: { mode: "manual", donorIds: [D("ada"), D("bo")] }, campaignId: p.id };
  const w = (await api("GET", `/campaigns/${p.id}/who`, admin)).body, ws = (await api("GET", `/campaigns/${p.id}/who`, staff)).body, wu = (await api("GET", `/campaigns/${p.id}/who`, support)).body;
  const pre = (await api("POST", "/campaigns/segment-preview", admin, seg)).body, preS = (await api("POST", "/campaigns/segment-preview", staff, seg)).body;
  ok("§32 an admin reads who would get it, by the choice that was kept", w.count === 1 && w.turnsOn && w.turnsOn.audience === "chosen" && pre.audience.sendable === 0 && pre.ifOn.audience.sendable === 1, [w, pre.ifOn && pre.ifOn.audience.line]);
  ok("§32 and the other email that would then go, with its time", [w.turnsOn, pre.ifOn.turnsOn].every(x => x.others.length === 1 && x.others[0].name === "an admin's" && !!x.others[0].at), w.turnsOn);
  ok("§32 staff and Steward support are told nobody gets it yet", [ws, wu].every(x => x.count === 0 && !x.turnsOn) && !preS.ifOn && /ask an admin/i.test(JSON.stringify(preS.audience.turnOn)), [ws, wu, preS.audience.turnOn]);
  ok("§32 reading it changes nothing", JSON.stringify([await type(), await row(p.id)]) === was);
  const no = await api("POST", "/mail-types/campaign", staff, { on: true, audience: "everyone", confirm: true });
  ok("§32 staff can't turn them on", no.status === 403 && (await type())[0].is_on === false, no.body);
  const from = MAIL.length;
  // The switch holds her to the list the box showed, and a send can be asked first whether it would go.
  const flip = box => api("POST", "/mail-types/campaign", admin, { on: true, audience: w.turnsOn.audience, confirm: true, from: "send", box });
  const [o] = w.turnsOn.others, off = async () => (await type())[0].is_on === false;
  for (const [what, others] of [["the box named nothing", []], ["the box named it at another time", [{ ...o, at: new Date(new Date(o.at).getTime() - 3600e3).toISOString() }]]]) {
    const r = await flip({ campaignId: p.id, others });
    ok(`§32 ${what}: nothing is turned on, and the answer names it`, r.status === 409 && r.body.error === "others_changed" && r.body.turnsOn.others.length === 1 && r.body.turnsOn.others[0].id === o.id && await off(), r.body); }
  const asks = await act(admin, p.id, "send", { expect: w, check: true }), stale = await act(admin, p.id, "send", { expect: { ...w, count: 2 }, check: true });
  ok("§32 asking whether it would go: yes, and nothing went or changed", asks.status === 200 && asks.body.ready === true && MAIL.length === from && JSON.stringify([await type(), await row(p.id)]) === was, asks.body);
  ok("§32 …and when who gets it changed: no, with the answer as it is now, still to be turned on", stale.status === 409 && stale.body.error === "audience_changed" && stale.body.count === 1 && !!stale.body.turnsOn && await off(), stale.body);
  await flip({ campaignId: p.id, others: w.turnsOn.others });
  const sent = await act(admin, p.id, "send", { expect: w }); await ends(p.id);
  await jobs.processScheduledCampaigns(); await wait(60);
  ok("§32 the press sends that email, to who the box said, and nothing else", sent.status === 200 && gone(from) === "ada:pressed" && (await row(a.id)).status === "scheduled", [sent.body, gone(from)]);
  await setting(admin, true);
};

// §33, the screens, run by tests/fix154-stays-with-group.test.js after FIX-134's: what happens while the box is open. Each was seen
// red on the first version, which turned the emails on before it asked anything else.
module.exports.screens = async ({ h, b, ORG, NEWS, tok, admin, D, run }) => {
  const { ok, api, q, login, waitFor } = h, kit = await login(`kit-${run}@fix154.invalid`, "loadtest1234"), AT = "2031-01-05T09:00";
  console.log("\n§33 FIX-322: somebody changes something while the box that turns Campaign emails on is open");
  const clear = () => q(`UPDATE campaigns SET status='failed' WHERE org_id=$1`, [ORG]);
  const isOn = async () => (await q(`SELECT is_on FROM org_mail_types WHERE org_id=$1 AND type_key='campaign'`, [ORG]))[0].is_on;
  const first = on => api("POST", "/mail-types/campaign/approval", tok, { on });
  const make = async (t, name, x = {}) => (await api("POST", "/campaigns", t, { name, subject: name, body: "", emailBlocks: NEWS, segment: { mode: "manual", donorIds: [D("ada"), D("bo")] }, status: "draft", ...x })).body;
  const status = async c => (await q(`SELECT status FROM campaigns WHERE id=$1`, [c.id]))[0].status;
  const wren = (await b.signedIn(admin, undefined, "America/New_York")).ctx, staff = (await b.signedIn(`kit-${run}@fix154.invalid`, undefined, "America/New_York")).ctx;
  const edit = async (ctx, c) => { const p = await ctx.newPage(); p.alerts = []; p.on("dialog", d => { p.alerts.push(d.message()); d.accept(); }); await require("./saidNo").hear(p);
    await p.goto(`${b.APP}/app/communications?subtab=sending`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await p.locator(".fx39-row", { has: p.getByText(c.name, { exact: true }) }).locator('[data-testid="edit-in-editor"]').click({ timeout: 30000 }); return p; };
  const T = (p, id) => p.locator(`[data-testid="${id}"]`);
  const box = async (p, has) => { const m = p.locator(".modal-sheet-inner", { hasText: has }).last(); return m.waitFor({ timeout: 15000 }).then(async () => (await m.innerText()).replace(/\s+/g, " "), () => ""); };
  const press = async (p, id) => { await p.waitForFunction(x => { const e = document.querySelector(`[data-testid="${x}"]`); return e && !e.disabled; }, id, { timeout: 25000 }); await T(p, id).first().click(); };
  const settle = p => p.waitForTimeout(1500);

  for (const [what, open, over] of [["Send", "campaign-send", "sending"], ["Schedule", "campaign-schedule", "scheduled"]]) {
    await clear(); await first(false); await api("POST", "/mail-types/campaign", tok, { on: false });
    const c = await make(tok, `${what} mine`), p = await edit(wren, c);
    if (what === "Schedule") await T(p, "campaign-schedule-at").fill(AT);
    await press(p, open); const was = await box(p, "turns them on");
    const other = await make(kit, `Kit's ${what}`, { scheduledAt: AT, status: "scheduled" });
    await T(p, "confirm-yes").click(); const again = await box(p, `Kit's ${what}`);
    ok(`§33 ${what}: another email scheduled meanwhile is named before anything is turned on`, /Nothing else goes/.test(was) && !was.includes("Kit's") && await status(other) === "scheduled" && !!again && !(await isOn()), [was, again, await isOn()]);
    await T(p, "confirm-no").click(); await settle(p);
    ok(`§33 ${what}: No leaves them off${what === "Send" ? ", and nothing went" : ", and she is told"}`, !(await isOn()) && await status(c) === (what === "Send" ? "draft" : over) && (what === "Send" || /is scheduled, but Campaign emails are still off/.test(p.alerts.join())), [await isOn(), await status(c), p.alerts]);
    if (what === "Send") { await press(p, open); await box(p, "Kit's Send"); await T(p, "confirm-yes").click();
      await waitFor(async () => (await status(c)) === "sent", { timeout: 20000 }).catch(() => {});
      ok("§33 Send: asked again, with both named, yes turns them on and sends", await isOn() && await status(c) === "sent", [await isOn(), await status(c), p.alerts]); }
    await p.close();
  }

  await clear(); await api("POST", "/mail-types/campaign", tok, { on: false });
  { const c = await make(tok, "Fewer people"), p = await edit(wren, c); await press(p, "campaign-send"); await box(p, "turns them on");
    await q(`UPDATE donors SET do_not_contact=true WHERE id=$1`, [D("bo")]); await T(p, "confirm-yes").click(); const again = await box(p, "Send this to 1 person?");
    ok("§33 who gets it changed: asked again, and the box still says it turns them on", /turns them on/.test(again) && !(await isOn()), again);
    await T(p, "confirm-no").click(); await settle(p);
    ok("§33 …No changes nothing", !(await isOn()) && await status(c) === "draft", [await isOn(), await status(c)]);
    await q(`UPDATE donors SET do_not_contact=false WHERE id=$1`, [D("bo")]); await p.close(); }

  await clear(); await first(true);
  for (const changed of [true, false]) {
    const c = await make(kit, changed ? "Kit rewrites it" : "Kit waits", { scheduledAt: AT }); await api("POST", `/campaigns/${c.id}/request-approval`, kit, {});
    const p = await edit(wren, c); await press(p, "campaign-editor-approve"); await box(p, "turns them on");
    if (changed) await api("PUT", `/campaigns/${c.id}`, kit, { name: c.name, subject: "Other words", body: "", emailBlocks: NEWS, segment: { mode: "manual", donorIds: [D("ada"), D("bo")] }, scheduledAt: AT, status: "awaiting_approval" });
    await T(p, "confirm-yes").click(); await settle(p);
    ok(changed ? "§33 Approve refused, because the email changed: they stay off" : "§33 Approve that goes through: approved, and they are on", await isOn() === !changed && await status(c) === (changed ? "awaiting_approval" : "scheduled"), [await isOn(), await status(c), p.alerts]);
    await p.close(); }

  await clear(); await first(false);
  { const c = await make(kit, "Kit is writing"), p = await edit(staff, c); await T(p, "campaign-send").waitFor({ timeout: 25000 }); await p.waitForTimeout(800);
    await first(true); await press(p, "campaign-send"); await box(p, "Send this to"); await T(p, "confirm-yes").click();
    const ask = await T(p, "campaign-request-approval").waitFor({ timeout: 10000 }).then(() => true, () => false);
    ok("§33 approval turned on while staff write: refused, and the button becomes the one that asks", ask && await status(c) === "draft" && /An admin approves campaign emails first/.test(p.alerts.join()), [ask, await status(c), p.alerts]);
    await p.close(); }
  await wren.close(); await staff.close();
};
