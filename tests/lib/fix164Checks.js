// tests/lib/fix164Checks.js · FIX-164. SAVING AN EMAIL NEVER REPLACES A NEWER VERSION OF IT WITHOUT ASKING.
// Section 7 of tests/fix154-stays-with-group.test.js (its organization, group of two, mail sink and browser).
//
// "Older" is a tab opened before the other save. Each row reads the saved email from the database.
// HOW IT GOES RED: on main every browser row puts the older tab's email back and nobody is told. Planted: the version
// compared before the lock instead of under it ("three at once"), and left out of the from-template answer ("its first save").
"use strict";
const { testNow } = require("../clock");
const bcrypt = require("bcryptjs");

module.exports = async function fix164({ h, b, ORG, MAIL, NEWS, gid, tpl, tok, otherTok, admin, D }) {
  const { ok, api, q, waitFor, login } = h;
  const run = ORG.split("_").pop(), PW = "loadtest1234", mail = who => `${who}-${run}@fix154.invalid`;
  for (const [k, name, role] of [["sam", "Sam Ortiz", "admin"], ["kit", "Kit Rowan", "staff"]])
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,$5,$6)`, [`u_${k}_${run}`, ORG, mail(k), bcrypt.hashSync(PW, 4), name, role]);
  await q(`UPDATE orgs SET campaign_approval_first=true WHERE id=$1`, [ORG]);   // FIX-322: an admin approves first
  const sam = await login(mail("sam"), PW), kit = await login(mail("kit"), PW);
  const GROUP = { mode: "audience", audienceId: gid, audienceName: "Board circle" }, AT = "2031-01-05T09:00";
  const may = JSON.parse(JSON.stringify(NEWS).replace("in April", "in May"));
  const email = (name, x = {}) => ({ name, subject: "First subject", body: "", segment: { mode: "all" }, status: "draft", emailBlocks: NEWS, ...x });
  const make = async (name, x) => (await api("POST", "/campaigns", tok, email(name, x))).body;
  const put = (c, x = {}, t = sam) => api("PUT", `/campaigns/${c.id}`, t, email(c.name, x));
  const read = async (c, t = tok) => (await api("GET", `/campaigns/${c.id}`, t)).body;
  const row = async c => { const [r] = await q(`SELECT * FROM campaigns WHERE id=$1`, [c.id]); const s = JSON.parse(r.segment || "{}");
    return { name: r.name, subject: r.subject, to: s.audienceId === gid ? "group" : s.mode, status: r.status, time: !!r.scheduled_at, may: JSON.stringify(r.email_blocks).includes("in May") }; };
  const same = (a, x) => Object.keys(x).every(k => a[k] === x[k]);

  // ── the server ─────────────────────────────────────────────────────────────
  console.log("\n§7 an older version never replaces a newer one");
  { const c = await make("Answers"), v = (await read(c)).version, saved = (await put(c, { subject: "Two" }, tok)).body;
    ok("§7 create, read and save each carry the version", !!v && c.version === v && !!saved.version && saved.version !== v && saved.version === (await read(c)).version, { v, c: c.version, s: saved.version });
    const from = x => api("POST", "/campaigns/from-template", tok, { templateId: tpl.id, name: "From mine", ...x });
    const first = (await from({ reuse: true })).body, again = (await from({ reuse: true })).body;
    ok("§7 so does a draft from a template, and the same one opened again", !!first.version && again.reused === true && again.version === first.version, { first: first.version, again: again.version });
    const took = (await api("POST", `/campaigns/${first.id}/take-template`, tok, {})).body;
    ok("§7 and taking the template's words again", !!took.campaign && took.campaign.version === first.version, took);
    const tidy = await api("PUT", `/campaigns/${first.id}`, tok, { name: first.name, subject: first.subject, body: "", preheader: first.preheader || "", segment: { mode: "all" }, status: "draft", emailBlocks: first.email_blocks });
    ok("§7 a first save that changed nothing is the same version", tidy.status === 200 && tidy.body.version === first.version, tidy.body);
    ok("§7 the list doesn't make one", (await api("GET", "/campaigns", tok)).body.every(x => x.version === undefined)); }

  { const c = await make("At once"), tries = await Promise.all(["x", "y", "z"].map(subject => put(c, { subject, version: c.version }, tok)));
    ok("§7 three at once from one version: one is saved, two are refused", tries.map(r => r.status).sort().join() === "200,409,409", tries.map(r => r.status));
    const won = tries.find(r => r.status === 200), lines = async () => (await api("GET", `/campaigns/${c.id}/history`, tok)).body.versions.length;
    ok("§7 …and the one that answered is the one that is saved", !!won && (await row(c)).subject === won.body.subject);
    ok("§7 the same save sent again is a success", (await put(c, { subject: won.body.subject, version: c.version }, tok)).status === 200);
    await new Promise(r => setTimeout(r, 400)); const before = await lines();
    const no = await put(c, { subject: "late", version: c.version }, kit); await new Promise(r => setTimeout(r, 400));
    ok("§7 a refused save leaves no line in History", no.status === 409 && no.body.error === "changed_elsewhere" && await lines() === before, { no: no.status, before, after: await lines() });
    ok("§7 a page opened before this shipped names no version, and saves as before", (await put(c, { subject: "old page" }, tok)).status === 200);
    const away = await put(c, { version: c.version }, otherTok);
    ok("§7 another organization's email: 404, and nothing about it", away.status === 404 && !/Wren|Sam|At once|old page/.test(JSON.stringify(away.body)) && !away.body.by, away.body); }

  { const c = await make("Whose"), tell = async () => (await put(c, { subject: "mine", version: c.version }, tok)).body;
    await put(c, { subject: "Sam's" }); await api("PUT", `/campaigns/${c.id}/briefing`, kit, { briefing: "b", goal_amount: 500 });
    await waitFor(async () => (await q(`SELECT 1 FROM fin_audit_log WHERE entity_id=$1 AND request_path LIKE '%/briefing'`, [c.id])).length, { timeout: 15000 });
    let e = await tell();
    ok("§7 a goal set after it isn't who changed the email", e.by && e.by.name === "Sam Ortiz" && !e.by.me && e.changed.join() === "subject", e);
    await q(`UPDATE campaigns SET subject='support', updated_at=NOW() WHERE id=$1`, [c.id]); e = await tell();
    ok("§7 a change the trail can't account for is Somebody, never the last person in it", e.error === "changed_elsewhere" && e.by.name === null && !e.by.me && !e.by.at, e.by);
    await q(`INSERT INTO fin_audit_log (id,org_id,user_id,user_name,actor_kind,action,entity_type,entity_id,changes,after_fields,request_method,request_path,status_code)
             VALUES ($1,$2,'support:u_x','Pat at Steward','support','updated','campaign',$3,'{}','{"subject":"support"}','PUT','/campaigns/x',200)`, [`al_f164_${run}`, ORG, c.id]); e = await tell();
    ok("§7 a support session is Somebody too, with the time", e.by && e.by.name === null && !!e.by.at, e.by); }

  { const c = await make("Goal"), v = c.version;
    await api("PUT", `/campaigns/${c.id}/briefing`, sam, { briefing: "b", goal_amount: 500, start_date: "2031-01-01" });
    ok("§7 a goal or a date in Fundraising isn't a new version", (await put(c, { subject: "after the goal", version: v }, tok)).status === 200);
    const v2 = (await read(c)).version; await api("POST", `/campaigns/${c.id}/rename`, sam, { name: "Renamed" });
    ok("§7 a rename from the list is", (await put(c, { version: v2 }, tok)).status === 409);
    const w = await make("Approve", { scheduledAt: AT }); await api("POST", `/campaigns/${w.id}/request-approval`, kit, {});
    const asked = (await read(w)).version, yes = await api("POST", `/campaigns/${w.id}/approve`, sam, {}), given = (await read(w)).version, late = await put(w, { scheduledAt: AT, subject: "late", version: asked }, kit);
    ok("§7 so is an approval given", yes.status === 200 && late.status === 409 && (await row(w)).status === "scheduled", { yes: yes.status, late: late.status });
    await api("POST", `/campaigns/${w.id}/unapprove`, sam, {});
    ok("§7 …and one taken back", (await put(w, { scheduledAt: AT, subject: "late", version: given }, kit)).status === 409 && (await row(w)).status === "awaiting_approval"); }

  { // Found by the review. Kit's older email says the same as the one Sam scheduled, so its save is a repeat; asking isn't.
    const c = await make("Same words", { scheduledAt: AT }), yes = { scheduledAt: AT, status: "scheduled" }, ask = (x, t = kit) => api("POST", `/campaigns/${c.id}/request-approval`, t, x);
    const won = await put(c, { ...yes, version: c.version }), again = await put(c, { ...yes, version: c.version });
    const no = await put(c, { scheduledAt: AT, asking: true, version: c.version }, kit);
    ok("§7 asking for approval from before it was scheduled is refused, and a Schedule sent again is a success", won.status === 200 && again.status === 200 && no.status === 409 && no.body.wasStatus === "draft" && no.body.changed.join() === "status" && (await row(c)).status === "scheduled", { again: again.status, no: no.status });
    const between = await ask({ version: c.version });
    ok("§7 …and so is one asked with a yes given after its save", between.status === 409 && between.body.error === "changed_elsewhere" && (await row(c)).status === "scheduled", between.status);
    const v = (await read(c)).version, on = await ask({ version: v }), twice = await ask({ version: v });
    ok("§7 …and the version that is saved is asked about, once or twice", on.status === 200 && twice.status === 200 && (await row(c)).status === "awaiting_approval", { on: on.status, twice: twice.status }); }

  { const code = html => [NEWS[0], NEWS[1], { type: "code", html }, NEWS[2]], c = await make("Code", { emailBlocks: code("<p>Hers</p>") });
    const copy = (html, copyOf, t = kit) => api("POST", "/campaigns", t, email("Copy of Code", { emailBlocks: code(html), copyOf }));
    const kitOther = `u_kit2_${run}`, theirOrg = (await q(`SELECT org_id FROM users WHERE id LIKE 'u_org_fix154b_%' AND id LIKE $1`, [`%${run}`]))[0].org_id;
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Lou Penn','staff')`, [kitOther, theirOrg, mail("lou"), bcrypt.hashSync(PW, 4)]);
    const lou = await login(mail("lou"), PW), got = { kept: (await copy("<p>Hers</p>", c.id)).status, none: (await copy("<p>Hers</p>")).status, fresh: (await copy("<p>New</p>", c.id)).status, theirs: (await copy("<p>Hers</p>", c.id, lou)).status };
    await api("DELETE", `/campaigns/${c.id}`, sam); got.deleted = (await copy("<p>Hers</p>", c.id)).status; got.freshDeleted = (await copy("<p>New</p>", c.id)).status;
    ok("§7 staff keep a copy of an email with an admin's code in it, deleted or not, and bring in no other code", JSON.stringify(got) === JSON.stringify({ kept: 201, none: 403, fresh: 403, theirs: 403, deleted: 201, freshDeleted: 403 }), got);
    await q(`DELETE FROM campaigns WHERE name='Copy of Code' AND org_id=$1`, [ORG]); }

  // ── the browser ────────────────────────────────────────────────────────────
  if (!b) return;
  const wren = (await b.signedIn(admin)).ctx, sams = (await b.signedIn(mail("sam"))).ctx, kits = (await b.signedIn(mail("kit"))).ctx;
  const list = async (ctx, c) => { const p = await ctx.newPage(); p.alerts = []; p.on("dialog", d => { p.alerts.push(d.message()); d.accept(); }); await require("./saidNo").hear(p);
    await p.goto(b.APP + "/app/communications?subtab=sending", { waitUntil: "domcontentloaded", timeout: 45000 }); await p.locator(".fx39-row", { hasText: c.name }).first().waitFor({ timeout: 30000 }); return p; };
  const T = (p, id) => p.locator(`[data-testid="${id}"]`);
  const away = [];   // FIX-222: the same people on computers in other time zones
  // Pressed in the page, not at a point on the screen: the list moves down as the other rows here start emails.
  const rowOf = (p, c) => p.locator(".fx39-row", { has: p.getByText(c.name, { exact: true }) });
  const pressEdit = (p, c) => rowOf(p, c).locator('[data-testid="edit-in-editor"]').first().evaluate(e => e.click());
  const edit = async (p, c) => { await pressEdit(p, c); await T(p, "audience-count").waitFor({ timeout: 30000 });
    const opened = await p.getByLabel("Campaign name").inputValue(); if (opened !== c.name) throw new Error(`pressed ${c.name}, and ${opened} opened`); return p; };
  const open = async (ctx, c) => edit(await list(ctx, c), c);
  const subject = (p, v) => T(p, "email-subject").fill(v), press = (p, id) => T(p, id).click({ timeout: 20000 });
  const NEWER = /isn't saved|already gone out/;
  // The box, or "" when the press went through without one.
  const box = async p => { const m = p.locator(".modal-sheet-inner", { hasText: NEWER }).last(); return m.waitFor({ timeout: 30000 }).then(async () => (await m.innerText()).replace(/\s+/g, " "), () => ""); };
  const closed = p => T(p, "campaign-builder").waitFor({ state: "detached", timeout: 15000 }).then(() => true, () => false);
  const pickGroup = async p => { await press(p, "segment-mode-audience"); await T(p, "segment-group").locator(`option[value="${gid}"]`).waitFor({ state: "attached" }); await T(p, "segment-group").selectOption(gid); await p.locator('[data-testid="audience-line"][data-total="2"]').waitFor({ timeout: 15000 }); };
  const donors = from => MAIL.slice(from).map(t => t.split("-")[0]).filter(t => /^(ada|bo|cy|di|eli|fay)$/.test(t)).sort().join(",");
  const settled = c => waitFor(async () => (await q(`SELECT 1 FROM fin_audit_log WHERE entity_id=$1 AND created_at >= (SELECT updated_at FROM campaigns WHERE id=$1)`, [c.id])).length, { timeout: 15000 });
  // Rows that don't touch each other's email run four at a time. A row that throws is a failure with its name. Their tabs
  // are closed after them: a tab left open reads its lists again at every save here, and one browser has six connections.
  const rows = async all => { for (let i = 0; i < all.length; i += 4) {
    await Promise.all(all.slice(i, i + 4).map(([label, go]) => go(label).catch(e => ok(`§7 ${label}`, false, e.message.slice(0, 300)))));
    for (const c of [wren, sams, kits, ...away]) for (const p of c.pages()) await p.close();
  } };

  let mailed = null;
  const sentFrom = MAIL.length;
  await rows([
    ["one person, two tabs", async L => {
      const c = await make("Tabs"), [o, n] = await Promise.all([open(wren, c), open(wren, c)]);
      await pickGroup(n); await press(n, "campaign-save-draft"); await closed(n); await settled(c);
      await subject(o, "Second subject"); await press(o, "campaign-save-draft"); const said = await box(o);
      ok(`§7 ${L}: she is told she saved a newer one, when, and what changed`, /^You saved a newer version of this email .*You saved it at \d+:\d\d [AP]M\. It now goes to the group Board circle\. Your version isn't saved\. Keep it as a separate draft, or open the newer one without your changes\. Keep editing Open the newer one Save a copy$/.test(said.replace("✕ ", "")), said);
      ok(`§7 ${L}: it is still for the group`, same(await row(c), { to: "group", subject: "First subject" }), await row(c));
      if (said) await press(o, "confirm-no");
      ok(`§7 ${L}: Keep editing leaves her words, and leaving still asks`, await T(o, "email-subject").inputValue().catch(() => "gone") === "Second subject"
        && await T(o, "campaign-builder").getByRole("button", { name: "Back", exact: true }).first().click().then(() => o.locator(".modal-sheet-inner", { hasText: "Leave this campaign?" }).waitFor({ timeout: 8000 })).then(() => true, () => false));
      mailed = c; }],
    ["only who changed in the older tab", async L => {
      const c = await make("Who only"), o = await open(wren, c); await put(c, { subject: "Newer subject", preheader: "Newer line" }); await settled(c);
      await pickGroup(o); await press(o, "campaign-save-draft"); const said = await box(o);
      ok(`§7 ${L}: the newer subject stays, and she is told whose it is`, same(await row(c), { subject: "Newer subject", to: "all" }) && /^Sam Ortiz changed this email while you had it open .*Sam saved it at .* The subject and preview line changed\. Your/.test(said), said); }],
    ["the words changed, the older tab renames", async L => {
      const c = await make("Words"), o = await open(wren, c); await put(c, { emailBlocks: may });
      await o.getByLabel("Campaign name").fill("Words again"); await press(o, "campaign-save-draft"); const said = await box(o);
      ok(`§7 ${L}: the newer words stay`, same(await row(c), { may: true, name: "Words" }) && /M\. The words changed\. Your|open ✕ The words changed\. Your/.test(said), said); }],
    ["scheduled, and the older tab presses Save draft", async L => {
      const c = await make("Later"), o = await open(wren, c); await put(c, { status: "scheduled", scheduledAt: AT });
      await subject(o, "Second subject"); await press(o, "campaign-save-draft"); const said = await box(o);
      ok(`§7 ${L}: still scheduled`, same(await row(c), { status: "scheduled", time: true }) && /It is scheduled for January 5, 2031 at 9:00 AM Eastern Time\. Your/.test(said), { said, row: await row(c) }); }],
    ["two people, both press Schedule", async L => {
      const c = await make("Both"), o = await open(wren, c); await put(c, { segment: GROUP, status: "scheduled", scheduledAt: AT });
      await T(o, "campaign-schedule-at").fill(AT); await press(o, "campaign-schedule"); await press(o, "confirm-yes"); const said = await box(o);
      ok(`§7 ${L}: still for the group`, same(await row(c), { to: "group", status: "scheduled" }) && /It now goes to the group Board circle\. It is scheduled for January 5, 2031 at 9:00 AM Eastern Time\./.test(said), said); }],
    ["staff ask for approval over an admin's schedule", async L => {
      const c = await make("Staff"), o = await open(kits, c); await put(c, { segment: GROUP, status: "scheduled", scheduledAt: AT });
      await subject(o, "Staff subject"); await press(o, "campaign-request-approval"); const said = await box(o);
      ok(`§7 ${L}: still scheduled, for the group, and nothing is asked`, same(await row(c), { to: "group", status: "scheduled", time: true, subject: "First subject" }) && !!said, { said, row: await row(c) }); }],
    ["Send me a test", async L => {
      const c = await make("Test"), o = await open(sams, c), from = MAIL.length; await put(c, { segment: GROUP }, tok);
      await press(o, "send-me-a-test"); const said = await box(o); await o.waitForTimeout(800);
      ok(`§7 ${L}: no test goes, and it is still for the group`, (await row(c)).to === "group" && !!said && !MAIL.slice(from).some(t => t.startsWith("sam-")) && !(await T(o, "test-result").isVisible()), said); }],
    ["Send", async L => {
      const c = await make("Press"), o = await open(wren, c); await put(c, { segment: GROUP });
      await press(o, "campaign-send"); const said = await box(o);
      ok(`§7 ${L}: it asks about the newer one, never "Send this to"`, same(await row(c), { to: "group", status: "draft" }) && !!said && !/Send this to/.test(said), { said, row: await row(c) }); }],
    ["only the list was open", async L => {
      const c = await make("List"), o = await list(wren, c); await put(c, { subject: "Sam's subject", segment: GROUP }); await edit(o, c);
      const shows = await T(o, "email-subject").inputValue(); await o.getByLabel("Campaign name").fill("List again"); await press(o, "campaign-save-draft"); await closed(o);
      ok(`§7 ${L}: it opens as it is saved now, and her save keeps it`, shows === "Sam's subject" && same(await row(c), { subject: "Sam's subject", to: "group", name: "List again" }), { shows, row: await row(c) }); }],
    ["it can't be read", async L => {
      const c = await make("Unread"), o = await list(wren, c); await o.route(`**/campaigns/${c.id}`, r => r.fulfill({ status: 500, contentType: "application/json", body: '{"error":"no"}' }));
      await pressEdit(o, c); await waitFor(async () => o.alerts.length, { timeout: 8000 }).catch(() => {});
      ok(`§7 ${L}: she is told, and the old one doesn't open`, /couldn't read this email/.test(o.alerts.join()) && !(await T(o, "campaign-builder").isVisible()), o.alerts); }],
    ["deleted", async L => {
      const c = await make("Deleted"), o = await open(wren, c); await api("DELETE", `/campaigns/${c.id}`, sam); await subject(o, "Kept"); await press(o, "campaign-save-draft"); const said = await box(o);
      ok(`§7 ${L}: she is told`, /^This email was deleted while you had it open .*Your version isn't saved\. You can keep it as a new draft\. Keep editing Save as a draft$/.test(said), said);
      if (said) await press(o, "confirm-yes"); await closed(o); const [k] = await q(`SELECT id FROM campaigns WHERE org_id=$1 AND name='Copy of Deleted'`, [ORG]);
      ok(`§7 ${L}: her words are kept as a draft`, !!k && same(await row(k), { subject: "Kept", status: "draft" })); }],
    ["gone out", async L => {
      // It was scheduled, and its time came: the time on her screen has gone too.
      const c = await make("Gone", { status: "scheduled", scheduledAt: AT }), o = await open(wren, c); await q(`UPDATE campaigns SET status='sent', sent_at=NOW() WHERE id=$1`, [c.id]);
      await T(o, "campaign-schedule-at").evaluate(e => { e.removeAttribute("min"); }); await T(o, "campaign-schedule-at").fill("2020-01-05T09:00"); await subject(o, "Kept"); await press(o, "campaign-save-draft"); const said = await box(o);
      ok(`§7 ${L}: she is told`, /^This email has already gone out .*People were sent the saved version, not the one on your screen\. You can keep yours as a new draft\. Keep editing Save as a draft$/.test(said), said);
      if (said) await press(o, "confirm-yes"); await closed(o); const [k] = await q(`SELECT id FROM campaigns WHERE org_id=$1 AND name='Copy of Gone'`, [ORG]);
      ok(`§7 ${L}: kept as a draft, without the time that has gone`, !!k && same(await row(k), { subject: "Kept", status: "draft", time: false }), o.alerts); }],
    ["Save a copy, after pressing Schedule", async L => {
      const c = await make("Copy"), o = await open(wren, c); await put(c, { segment: GROUP });
      await subject(o, "Mine"); await T(o, "campaign-schedule-at").fill(AT); await press(o, "campaign-schedule"); await press(o, "confirm-yes"); const said = await box(o);
      await o.route("**/campaigns", r => (r.request().method() === "POST" ? r.fulfill({ status: 500, contentType: "application/json", body: '{"error":"no","message":"It could not be saved just now."}' }) : r.continue()));
      if (said) await press(o, "confirm-yes"); await waitFor(async () => o.alerts.length, { timeout: 8000 }).catch(() => {});
      ok(`§7 ${L}: if the copy can't be saved she is told why, and the editor is as it was`, o.alerts.length === 1 && await T(o, "email-subject").inputValue().catch(() => "") === "Mine", o.alerts);
      await o.unroute("**/campaigns"); await press(o, "campaign-save-draft"); if (await box(o)) await press(o, "confirm-yes");
      const toast = await o.getByText("Saved yours as Copy of Copy. It is a draft.").waitFor({ timeout: 10000 }).then(() => true, () => false); await closed(o);
      const [k] = await q(`SELECT id FROM campaigns WHERE org_id=$1 AND name='Copy of Copy'`, [ORG]);
      ok(`§7 ${L}: the copy is hers, whole, and a draft`, toast && !!k && same(await row(k), { subject: "Mine", to: "all", status: "draft", time: true }), k && await row(k));
      ok(`§7 ${L}: the newer one is as it was`, same(await row(c), { subject: "First subject", to: "group" }));
      await o.getByRole("button", { name: "Undo" }).first().click(); await waitFor(async () => !(await q(`SELECT 1 FROM campaigns WHERE org_id=$1 AND name='Copy of Copy'`, [ORG])).length, { timeout: 8000 }).catch(() => {});
      ok(`§7 ${L}: Undo takes the copy away`, !(await q(`SELECT 1 FROM campaigns WHERE org_id=$1 AND name='Copy of Copy'`, [ORG])).length); }],
    ["Open the newer one", async L => {
      const c = await make("Open"), o = await open(wren, c); await put(c, { segment: GROUP, subject: "Newer" });
      await subject(o, "Mine"); await press(o, "campaign-save-draft"); if (await box(o)) await press(o, "confirm-alt");
      await o.locator('[data-testid="audience-line"][data-total="2"]').waitFor({ timeout: 15000 }).catch(() => {}); const shows = await T(o, "email-subject").inputValue().catch(() => "");
      await subject(o, "Agreed"); await press(o, "campaign-save-draft"); const went = await closed(o);
      ok(`§7 ${L}: it shows the newer one, and her next save works`, shows === "Newer" && went && same(await row(c), { subject: "Agreed", to: "group" }), { shows, went }); }],
    ["a draft from her template", async L => {
      const p = await wren.newPage(); await p.goto(`${b.APP}/app/communications?audience=${gid}`, { waitUntil: "domcontentloaded" });
      const made = p.waitForResponse(r => /from-template/.test(r.url())); await press(p, "my-template-" + tpl.id); const c = await (await made).json(); await T(p, "audience-count").waitFor({ timeout: 30000 });
      await api("PUT", `/campaigns/${c.id}`, sam, email(c.name, { subject: "Sam's", segment: GROUP })); await subject(p, "Mine"); await press(p, "campaign-save-draft"); const said = await box(p);
      ok(`§7 ${L}: its first save is asked about too`, !!said && (await row(c)).subject === "Sam's", said); }],
    ["the words changed while the Send box is open", async L => {
      const c = await make("Under", { segment: { mode: "manual", donorIds: [D("eli")] } }), o = await open(wren, c); await press(o, "campaign-send"); await o.locator(".modal-sheet-inner", { hasText: "Send this to" }).waitFor({ timeout: 20000 });
      await put(c, { subject: "Changed", segment: { mode: "manual", donorIds: [D("eli")] } }); await press(o, "confirm-yes"); const said = await box(o); await o.waitForTimeout(800);
      ok(`§7 ${L}: nothing goes, and she is told`, /The subject changed\./.test(said) && (await row(c)).status === "draft" && !MAIL.slice(sentFrom).some(t => t.startsWith("eli-")), said); }],
    ["the box refused under Send, then Back", async L => {
      const c = await make("Leaving", { segment: GROUP }), o = await open(wren, c); await subject(o, "Mine"); await press(o, "campaign-send"); await o.locator(".modal-sheet-inner", { hasText: "Send this to" }).waitFor({ timeout: 20000 });
      await put(c, { subject: "Sam's", segment: GROUP }); await press(o, "confirm-yes"); if (await box(o)) await press(o, "confirm-no");
      await T(o, "campaign-builder").getByRole("button", { name: "Back", exact: true }).first().click();
      ok(`§7 ${L}: she is asked before her words go`, await o.locator(".modal-sheet-inner", { hasText: "Leave this campaign?" }).waitFor({ timeout: 8000 }).then(() => true, () => false)); }],
    ...["confirm-no", "confirm-yes"].map((pick, i) => [`a slow save refused once she is in another email, ${i ? "Save a copy" : "Close"}`, async L => {
      const c = await make("Slow " + i), d = await make("Next " + i), o = await open(wren, c); await put(c, { subject: "Sam's" });
      let go; const held = new Promise(r => { go = r; }); await o.route(`**/campaigns/${c.id}`, async r => { if (r.request().method() === "PUT") await held; await r.continue(); });
      await subject(o, "Mine"); await press(o, "campaign-save-draft"); await T(o, "campaign-builder").getByRole("button", { name: "Back", exact: true }).first().click(); await press(o, "confirm-yes"); await closed(o);
      await edit(o, d); await subject(o, "Typed next"); go(); const said = await box(o); if (said) await press(o, pick);
      if (i) await waitFor(async () => (await q(`SELECT 1 FROM campaigns WHERE org_id=$1 AND name='Copy of Slow 1'`, [ORG])).length, { timeout: 10000 }).catch(() => {});
      await o.waitForTimeout(600); const kept = await T(o, "email-subject").inputValue({ timeout: 3000 }).catch(() => "gone");
      ok(`§7 ${L}: it names the first one, and the second is as she left it`, said.includes(`Sam Ortiz changed Slow ${i} while you had it open`) && !/Open the newer one/.test(said) && kept === "Typed next", { said, kept }); }]),
    ["a slow save that lands once she is in another email", async L => {
      const c = await make("Slowly"), d = await make("After"), o = await open(wren, c);
      let go; const held = new Promise(r => { go = r; }); await o.route(`**/campaigns/${c.id}`, async r => { if (r.request().method() === "PUT") await held; await r.continue(); });
      await subject(o, "Mine"); await press(o, "campaign-save-draft"); await T(o, "campaign-builder").getByRole("button", { name: "Back", exact: true }).first().click(); await press(o, "confirm-yes"); await closed(o);
      await edit(o, d); await subject(o, "Typed next"); go(); await waitFor(async () => (await row(c)).subject === "Mine", { timeout: 10000 }).catch(() => {}); await o.waitForTimeout(800);
      const kept = await T(o, "email-subject").inputValue({ timeout: 3000 }).catch(() => "gone"); ok(`§7 ${L}: the second is as she left it`, kept === "Typed next" && (await row(c)).subject === "Mine", kept); }],
    ["staff ask over an admin's yes to the same email", async L => {
      const c = await make("Same again"), o = await open(kits, c); await api("POST", `/campaigns/${c.id}/request-approval`, tok, {}); await api("POST", `/campaigns/${c.id}/approve`, sam, {});
      await press(o, "campaign-request-approval"); const said = await box(o); const [n] = await q(`SELECT status, approved_at FROM campaigns WHERE id=$1`, [c.id]);
      ok(`§7 ${L}: the yes stays, and she is told`, n.status === "draft" && !!n.approved_at && /It is approved\./.test(said), { said, n }); }],
    ["staff's save whose answer was lost, then an admin's schedule", async L => {
      const c = await make("Lost", { scheduledAt: AT }), o = await open(kits, c), left = () => q(`SELECT subject, status, scheduled_at FROM campaigns WHERE id=$1`, [c.id]).then(r => r[0]); let n = 0;
      await o.route(`**/campaigns/${c.id}`, async r => { if (r.request().method() === "PUT" && !n++) { await r.fetch(); return r.abort(); } return r.continue(); });
      await subject(o, "First"); await press(o, "campaign-save-draft"); await waitFor(async () => o.alerts.length, { timeout: 9000 }).catch(() => {});
      // Sam's yes to the email exactly as Kit's save left it.
      await q(`UPDATE campaigns SET status='scheduled' WHERE id=$1`, [c.id]); await subject(o, "First and more"); await press(o, "campaign-save-draft"); const said = await box(o), now = await left();
      ok(`§7 ${L}: it stays scheduled with the words the admin saw, and she is told`, !!said && now.status === "scheduled" && now.subject === "First" && !!now.scheduled_at, { said, now }); }],
    // FIX-134: an admin on one that waits for approval has Approve where Schedule was (the server's own Schedule: fix135 §16).
    ["an admin approves one that waits", async L => {
      const c = await make("Waits", { segment: GROUP, scheduledAt: AT }); await api("POST", `/campaigns/${c.id}/request-approval`, kit, {}); const o = await open(sams, c), word = await T(o, "campaign-builder").getByText("Waiting for approval").count();
      const old = await T(o, "campaign-schedule").count() + await T(o, "campaign-send").count(); await press(o, "campaign-editor-approve"); await press(o, "confirm-yes"); const went = await closed(o), says = await rowOf(o, c).getByText("It goes then. You can change it until it does.").waitFor({ timeout: 15000 }).then(() => true, () => false);
      ok(`§7 ${L}: no Schedule or Send there, it is scheduled, and the list says so`, word > 0 && old === 0 && went && says && same(await row(c), { to: "group", status: "scheduled", time: true }) && !o.alerts.length, { word, old, went, says, row: await row(c), alerts: o.alerts }); }],
    ["staff ask while an admin has it open", async L => {
      const c = await make("Asked", { segment: GROUP, scheduledAt: AT }), o = await open(sams, c); await put(c, { segment: GROUP, scheduledAt: AT, asking: true }, kit); await api("POST", `/campaigns/${c.id}/request-approval`, kit, {}); await settled(c);
      await T(o, "campaign-schedule-at").fill(AT); await press(o, "campaign-schedule"); await press(o, "confirm-yes"); const said = await box(o);
      ok(`§7 ${L}: the admin's Schedule asks about it, and it still waits`, /^Kit Rowan changed this email while you had it open .*It is waiting for approval\. Your/.test(said) && (await row(c)).status === "awaiting_approval", { said, row: await row(c) }); }],
    ["a test of one that waits", async L => {
      const c = await make("Asked, tested", { segment: GROUP, scheduledAt: AT }); await api("POST", `/campaigns/${c.id}/request-approval`, kit, {}); const o = await open(wren, c), from = MAIL.length, at = async () => +(await q(`SELECT scheduled_at FROM campaigns WHERE id=$1`, [c.id]))[0].scheduled_at, was = await at();
      await subject(o, "Better words"); await press(o, "send-me-a-test"); const told = await T(o, "test-result").waitFor({ timeout: 20000 }).then(() => true, () => false);
      ok(`§7 ${L}: the test arrives, and it still waits with her words, for the time that was asked`, told && await at() === was && MAIL.slice(from).includes(admin.toLowerCase()) && same(await row(c), { status: "awaiting_approval", subject: "Better words", time: true }) && await T(o, "campaign-builder").getByText("Waiting for approval").count() > 0, { told, row: await row(c) }); }],
    ...[["awaiting_approval", "It is still waiting for approval."], ["draft", "It was saved as a draft."]].map(([status, then]) => [`Schedule answered with ${status}`, async L => {
      const c = await make("Unscheduled " + status), o = await open(sams, c);
      await o.route(`**/campaigns/${c.id}`, async r => { if (r.request().method() !== "PUT") return r.continue(); const a = await r.fetch(); return r.fulfill({ response: a, json: { ...await a.json(), status } }); });
      await T(o, "campaign-schedule-at").fill(AT); await press(o, "campaign-schedule"); await press(o, "confirm-yes"); await waitFor(async () => o.alerts.length, { timeout: 9000 }).catch(() => {});
      ok(`§7 ${L}: the editor stays open and says it isn't scheduled`, o.alerts.join("|") === `This email isn't scheduled. ${then}` && await T(o, "campaign-builder").isVisible(), o.alerts); }]),
    ["her own test, then her own saves", async L => {
      const c = await make("Own"), o = await open(wren, c); await subject(o, "One"); await press(o, "send-me-a-test"); await subject(o, "Two"); await press(o, "campaign-save-draft"); const went = await closed(o);
      await edit(o, c); await subject(o, "Three"); await press(o, "campaign-save-draft");
      ok(`§7 ${L}: nothing asks, even with the test still going`, went && await closed(o) && (await row(c)).subject === "Three", await row(c)); }],
  ]);
  { const from = MAIL.length; await api("POST", `/campaigns/${mailed.id}/send`, tok, {});
    await waitFor(async () => (await row(mailed)).status === "sent", { timeout: 20000 }).catch(() => {});
    ok("§7 one person, two tabs: sent, 2 people are emailed and not 5", donors(from) === "ada,bo", donors(from)); }

  // ── FIX-222 · the time box is the organization's clock (New York here), on every computer ──────────────────────────
  // HOW IT GOES RED: on main every row but New York's. A suite that runs in one time zone can't see this. Planted: the
  // browser's clock back in the box (Los Angeles and London red, New York green), and no `scheduledZone` (the changed zone).
  console.log("\n§8 a send time is the organization's, on every computer (FIX-222)");
  const NINE = "2031-01-05T14:00:00.000Z", at = async c => { const [r] = await q(`SELECT scheduled_at FROM campaigns WHERE id=$1`, [c.id]); return r.scheduled_at && r.scheduled_at.toISOString(); };
  const note = p => T(p, "campaign-schedule-note").innerText(), type = (p, v) => T(p, "campaign-schedule-at").fill(v), shows = p => T(p, "campaign-schedule-at").inputValue();
  const asks = async p => { const m = p.locator(".modal-sheet-inner", { hasText: "Schedule this for" }).last(); await m.waitFor({ timeout: 20000 }); return (await m.innerText()).replace(/\s+/g, " "); };
  const alerted = p => waitFor(async () => p.alerts.length, { timeout: 9000 }).catch(() => {});
  const on = async (who, zone) => { const { ctx, page } = await b.signedIn(mail(who), undefined, zone); await page.close(); away.push(ctx); return ctx; };
  const ZONES = [["Los Angeles", "America/Los_Angeles", "6:00 AM"], ["London", "Europe/London", "2:00 PM"], ["New York", "America/New_York", null]];
  const their = {}; for (const [city, zone] of ZONES) their[city] = { sam: await on("sam", zone), kit: await on("kit", zone) };
  await rows(ZONES.flatMap(([city, , there]) => {
    const { sam: admins, kit: staff } = their[city], says = tail => `Goes out at 9:00 AM Eastern Time${there ? ", your organization's time zone" : ""}${tail}.${there ? ` That's ${there} where you are.` : ""}`;
    return [
      [`${city}, touching nothing: Save draft three times, and staff over an admin's schedule`, async L => {
        const c = await make("Kept " + city, { scheduledAt: AT }), p = await list(admins, c), cell = await rowOf(p, c).locator('[data-testid="camp-row-date"]').innerText(), got = [];
        for (let i = 0; i < 3; i++) { await edit(p, c); got.push(await shows(p), await note(p)); await press(p, "campaign-save-draft"); await closed(p); got.push(await at(c)); }
        ok(`§8 ${L}: the box, the line under it and the saved time never move`, JSON.stringify(got) === JSON.stringify([1, 2, 3].flatMap(() => [AT, says(""), NINE])), got);
        ok(`§8 ${L}: the list says the same time${there ? ", and whose it is" : ""}`, cell.trim() === `Jan 5, 2031, 9:00 AM${there ? " Eastern Time" : ""}`, cell);
        const d = await make("Staff kept " + city, { scheduledAt: AT, status: "scheduled" }), o = await open(staff, d), said = await note(o); await press(o, "campaign-save-draft"); await closed(o);
        ok(`§8 ${L}: staff who change nothing leave it scheduled, for the same time`, said === says(", once an admin approves it") && (await row(d)).status === "scheduled" && await at(d) === NINE, { said, row: await row(d), at: await at(d) }); }],
      [`${city}, touching nothing: Schedule, Send me a test, Ask an admin`, async L => {
        const c = await make("Press " + city, { scheduledAt: AT, segment: GROUP }), p = await open(admins, c); await press(p, "campaign-schedule"); const said = await asks(p); await press(p, "confirm-yes"); await closed(p);
        ok(`§8 ${L}: the question says the time that is saved`, said.includes("on January 5, 2031 at 9:00 AM Eastern Time.") && (await row(c)).status === "scheduled" && await at(c) === NINE, { said, at: await at(c) });
        const t = await make("Tested " + city, { scheduledAt: AT }), o = await open(admins, t); await press(o, "send-me-a-test"); const told = await T(o, "test-result").waitFor({ timeout: 20000 }).then(() => true, () => false);
        const k = await make("Asked " + city, { scheduledAt: AT }), s = await open(staff, k); await press(s, "campaign-request-approval"); await closed(s);
        ok(`§8 ${L}: a test and a request leave it too`, told && await at(t) === NINE && (await row(k)).status === "awaiting_approval" && await at(k) === NINE, { told, t: await at(t), k: await at(k), row: await row(k) }); }],
      [`${city}, a new time`, async L => {
        const c = await make("New " + city, { scheduledAt: AT, segment: GROUP }), p = await open(admins, c), soon = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "short" }).format(new Date(testNow() + 2 * 36e5)).replace(" ", "T");
        await type(p, soon); const near = await note(p), can = await T(p, "campaign-schedule").first().isEnabled();
        ok(`§8 ${L}: two hours from now is still ahead`, near.startsWith("Goes out at ") && can, { soon, near, can });
        await type(p, "2031-02-03T15:30"); await press(p, "campaign-schedule"); const said = await asks(p); await press(p, "confirm-yes"); await closed(p);
        ok(`§8 ${L}: what is saved is what the question said`, said.includes("on February 3, 2031 at 3:30 PM Eastern Time.") && await at(c) === "2031-02-03T20:30:00.000Z", { said, at: await at(c) }); }],
    ];
  }).concat([
    ["Los Angeles, another day there, and an hour the clocks skip", async L => {
      const c = await make("Skipped", { scheduledAt: AT }), p = await open(their["Los Angeles"].sam, c), none = "There is no 2:30 AM on March 9, 2031, because the clocks change that night. Pick another time.";
      await type(p, "2031-01-05T01:00"); const night = await note(p);
      ok(`§8 ${L}: it names the day where she is`, night === "Goes out at 1:00 AM Eastern Time, your organization's time zone. That's 10:00 PM on January 4 where you are.", night);
      await type(p, ""); const empty = await note(p);
      ok(`§8 ${L}: an empty box says whose times these are`, empty === "Not scheduled. Leave it empty and send it yourself. Times here are Eastern Time, your organization's time zone.", empty);
      await type(p, "2031-03-09T02:30"); const said = await note(p), off = await T(p, "campaign-schedule").first().isDisabled(); await press(p, "campaign-save-draft"); await alerted(p);
      ok(`§8 ${L}: a time that doesn't exist is refused, and nothing is saved`, said === none && off && p.alerts.join() === none && await at(c) === NINE && await T(p, "campaign-builder").isVisible(), { said, off, alerts: p.alerts, at: await at(c) }); }],
    ["Los Angeles, Save a copy", async L => {
      const c = await make("Mine", { scheduledAt: AT }), p = await open(their["Los Angeles"].sam, c); await put(c, { scheduledAt: AT, subject: "Newer" }, tok);
      await subject(p, "My words"); await press(p, "campaign-save-draft"); const said = await box(p); if (said) await press(p, "confirm-yes"); await closed(p); const [k] = await q(`SELECT id FROM campaigns WHERE org_id=$1 AND name='Copy of Mine'`, [ORG]);
      ok(`§8 ${L}: the copy keeps the time`, !!said && !!k && await at(k) === NINE, k && await at(k)); }],
  ]));
  { // An admin changes the organization's time zone while two emails are open. Alone: the whole organization is on it.
    const c = await make("Zone typed", { scheduledAt: AT }), d = await make("Zone kept", { scheduledAt: AT }), la = their["Los Angeles"].sam, p = await open(la, c), o = await open(la, d);
    try { await q(`UPDATE orgs SET timezone='America/Denver' WHERE id=$1`, [ORG]);
      await type(p, "2031-01-05T10:00"); await waitFor(async () => !(await note(p)).includes("organization's"), { timeout: 6000 }).catch(() => {}); const said = await note(p); await press(p, "campaign-save-draft"); await closed(p); await press(o, "campaign-save-draft"); await closed(o);
      ok("§8 the organization's zone changed while she wrote: it goes at the time she read, and Eastern Time isn't called the organization's", said === "Goes out at 10:00 AM Eastern Time. That's 7:00 AM where you are." && await at(c) === "2031-01-05T15:00:00.000Z" && await at(d) === NINE, { said, c: await at(c), d: await at(d) });
    } finally { await q(`UPDATE orgs SET timezone='America/New_York' WHERE id=$1`, [ORG]); } }
  { // The zone changed before she opened it, in a tab that was already open: by her in Settings, and by another admin. Then one her browser doesn't know.
    const la = their["Los Angeles"].sam, zone = tz => q(`UPDATE orgs SET timezone=$2 WHERE id=$1`, [ORG, tz]), nine = "2031-01-05T09:00", PACIFIC = "2031-01-05T17:00:00.000Z", none = "Not scheduled. Leave it empty and send it yourself.";
    const typed = async (p, c) => { await edit(p, c); const first = await note(p); await type(p, nine); const said = await note(p); await press(p, "campaign-save-draft"); await closed(p); return { first, said, at: await at(c) }; };
    const right = x => x.first === none && x.said === "Goes out at 9:00 AM Pacific Time." && x.at === PACIFIC;
    try {
      const a = await make("After Settings"), p = await la.newPage(); await p.goto(b.APP + "/app/settings?section=org", { waitUntil: "domcontentloaded" });
      await p.waitForFunction(() => { const s = document.querySelector('[data-testid="tz-select"]'); return s && !s.disabled; }, null, { timeout: 30000 });
      await T(p, "tz-select").selectOption("America/Los_Angeles"); await T(p, "tz-save").click(); await p.getByText("Saved", { exact: true }).first().waitFor({ timeout: 15000 });
      await p.locator('[data-nav-id="communications"]').first().evaluate(e => e.click()); await p.getByText("Sending", { exact: true }).first().click();
      const mine = await typed(p, a); ok("§8 she changed the zone in Settings, then opened an email in the same tab: 9:00 AM is 9:00 AM there", right(mine), mine);
      await zone("America/New_York");
      const c = await make("After another admin", { scheduledAt: AT }), d = await make("Typed after another admin"), o = await list(la, d), before = await rowOf(o, c).locator('[data-testid="camp-row-date"]').innerText();
      await zone("America/Los_Angeles"); const theirs = await typed(o, d), after = await rowOf(o, c).locator('[data-testid="camp-row-date"]').innerText();
      ok("§8 another admin changed it while her tab was on the list, then she opened an email: the same, and the list follows", right(theirs) && before.trim() === "Jan 5, 2031, 9:00 AM Eastern Time" && after.trim() === "Jan 5, 2031, 6:00 AM", { theirs, before, after });
      // A new email from one of Steward's own: nothing is read from the server for it but the zone.
      await zone("America/New_York"); const n = await list(la, c); await zone("America/Los_Angeles"); await n.getByRole("button", { name: "New campaign", exact: true }).first().click(); await n.locator('[data-testid^="template-"]').first().click({ timeout: 20000 }); await T(n, "campaign-schedule-at").waitFor({ timeout: 20000 });
      await type(n, nine); const fresh = await note(n); ok("§8 and a new email starts on it too", fresh === "Goes out at 9:00 AM Pacific Time.", fresh); await n.close();
      const old = await on("sam", "America/Los_Angeles"); await old.addInitScript(() => { const R = Intl.DateTimeFormat; Intl.DateTimeFormat = new Proxy(R, { construct(t, [l, x]) { if (x && x.timeZone === "America/Phoenix") throw new RangeError("Invalid time zone"); return new t(l, x); } }); });
      await zone("America/Phoenix"); const e = await make("Unknown zone"), u = await list(old, c), cell = await rowOf(u, c).locator('[data-testid="camp-row-date"]').innerText({ timeout: 15000 }).catch(() => "no list"), got = await typed(u, e).catch(x => ({ threw: x.message.slice(0, 200) }));
      ok("§8 a zone her browser doesn't know: the list still shows, and what the box says is what is saved", cell.trim() === "Jan 5, 2031, 9:00 AM Eastern Time" && got.said === "Goes out at 9:00 AM Eastern Time. That's 6:00 AM where you are." && got.at === NINE, { cell, got });
    } finally { await zone("America/New_York"); } }
  for (const c of [wren, sams, kits, ...away]) await c.close();
};
