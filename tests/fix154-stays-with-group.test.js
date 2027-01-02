// tests/fix154-stays-with-group.test.js · FIX-154. AN EMAIL STARTED FOR A GROUP GOES TO THAT GROUP,
// HOWEVER SHE LEAVES IT AND WHENEVER SHE COMES BACK.
// touches INV-2; changes no sentence in docs/INVARIANTS.md
//
// In a browser (playwright, client/dist), on this suite's own organization, with a local mail sink. Made-up
// people: five donors, a group of two. Each row reads the saved draft from the database, opens it again, then
// sends it and counts the emails.
//   §1 every way in, with her own template: Email this group (left by Back, and by the menu), Email these,
//      Write to them again, and one of Steward's emails
//   §2 the group lasts for one email: New campaign and Write a thank-you start with all donors
//   §3 a changed audience isn't lost quietly: the menu and closing the tab ask; Back, Save draft and a test don't ask twice
//   §4 a report's mailing draft, a new one and one saved before this build, reaches the report's people
//      (one that was already scheduled: tests/fix135-admin-yes.test.js §15)
//   §5 a group that isn't this organization's, a group kind with no group, and a kind nobody knows: nobody
//   §6 the box before Send and Schedule names who gets it and how many, and the emails that go are that many. A cancelled
//      Schedule changes nothing; if who gets it changes while the box is open, or can't be read, nothing goes
//   §7 FIX-164: an older tab never puts back an old email (tests/lib/fix164Checks.js)
//   §8 FIX-222: a send time is the organization's on a computer in New York, Los Angeles and London (same file)
//   §9 FIX-181: the screens say which email waits for an admin (tests/lib/fix181Checks.js)
//   §10 FIX-134: Review in the bell opens the email with Approve on it (tests/lib/fix134Checks.js)
//   §33 FIX-322: what changes while the box that turns Campaign emails on is open (tests/lib/fix322Checks.js)
//
// HOW IT GOES RED: on main §1 sends a group's email to all five, §2 sends a new email to the group, §3 loses the
// choice with no question, §4 reaches nobody, §6 asks "everyone on the list" and Schedule asks nothing. Planted: the people taken out of the request that creates the draft (§1).
"use strict";
const http = require("http");
const bcrypt = require("bcryptjs");
const orgTime = require("../shared/numbers/orgTime");
const h = require("./helpers");
const { ok, summary, login, api, q, closeDb, mailTypesOn, waitFor, civilPlusDays, SINK_PORT } = h;
const B = require("./polish1/browser-p567");

const run = require("crypto").randomBytes(4).toString("hex");
const ORG = `org_fix154_${run}`, OTHER = `org_fix154b_${run}`, PW = "loadtest1234";
const mail = who => `${who}-${run}@fix154.invalid`;
const D = who => `d_f154_${run}_${who}`;
const PEOPLE = [["ada", "Ada Okafor"], ["bo", "Bo Reed"], ["cy", "Cy Dunn"], ["di", "Di Marsh"], ["eli", "Eli Frost"]];
const EVERYONE = "ada,bo,cy,di,eli";

const MAIL = [];
const sink = http.createServer((req, res) => {
  let b = ""; req.on("data", d => { b += d; });
  req.on("end", () => { let j = {}; try { j = JSON.parse(b); } catch { /* not json */ }
    for (const one of [].concat(j)) MAIL.push([].concat((one && one.to) || []).join(",").toLowerCase());
    res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ id: "re_sink_" + MAIL.length })); });
});

const words = (...t) => ({ type: "richtext", blocks: t.map(text => ({ type: "p", text })) });
const NEWS = [{ type: "header" }, words("Hello {{first_name}},", "The garden opens in April."), { type: "footer" }];

async function main() {
  console.log("fix154-stays-with-group (FIX-154)");
  await new Promise((yes, no) => { sink.on("error", no); sink.listen(SINK_PORT, yes); });

  for (const [id, name] of [[ORG, "Saltmarsh Fix 154 Arts"], [OTHER, "Quayside Fix 154 Arts"]]) {
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,emails_enabled,onboarded_at,receipt_address,legal_name,ein,org_kind)
             VALUES ($1,$2,$1,1,'active','team','America/New_York',NOW(),true,NOW(),'12 Quay Street, Saltmarsh, ME 04101',$2,'12-3456781','fixture')`, [id, name]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Wren Halloway','admin')`, ["u_" + id, id, mail(id), bcrypt.hashSync(PW, 4)]);
  }
  for (const [k, name] of PEOPLE)
    await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,total_giving,gift_count,created_by,created_by_name)
             VALUES ($1,$2,$3,$4,'active','["donor"]'::jsonb,100,1,'system:test','test')`, [D(k), ORG, name, mail(k)]);
  await mailTypesOn(ORG, "everyone");
  const tok = await login(mail(ORG), PW), otherTok = await login(mail(OTHER), PW);
  const group = async (t, org, name, members) => {
    const r = await api("POST", "/groups", t, { name, kind: "static" });
    for (const m of members) await q(`INSERT INTO group_members (org_id,group_id,donor_id,added_by,added_by_name) VALUES ($1,$2,$3,'system:test','test')`, [org, r.body.id, D(m)]);
    return r.body.id;
  };
  const gid = await group(tok, ORG, "Board circle", ["ada", "bo"]);
  const theirs = await group(otherTok, OTHER, "Quayside circle", []);
  const tpl = (await api("POST", "/email-templates", tok, { starterKey: "thank_you" })).body.template;
  if (tpl) await q(`UPDATE email_templates SET name='Spring news', subject='Spring news', starter_key=NULL, blocks=$2::jsonb WHERE id=$1`, [tpl.id, JSON.stringify(NEWS)]);
  ok("setup: a group of two and a template of her own", !!gid && !!theirs && !!(tpl && tpl.id), { gid, tpl });

  const seg = c => (typeof c.segment === "string" ? JSON.parse(c.segment) : c.segment) || {};
  const drafts = () => q(`SELECT * FROM campaigns WHERE org_id=$1 AND status='draft' ORDER BY created_at DESC, id`, [ORG]);
  const newest = async () => (await drafts())[0] || null;
  const clear = () => q(`DELETE FROM campaigns WHERE org_id=$1 AND status='draft'`, [ORG]);
  // Send it, and these are the people who were mailed.
  const send = async id => {
    const from = MAIL.length;
    const r = await api("POST", `/campaigns/${id}/send`, tok, {});
    if (r.status !== 200) return `refused ${r.status} ${JSON.stringify(r.body).slice(0, 160)}`;
    await waitFor(async () => ["sent", "failed"].includes((await q(`SELECT status FROM campaigns WHERE id=$1`, [id]))[0].status), { timeout: 20000 });
    return MAIL.slice(from).map(t => t.split("-")[0]).sort().join(",");
  };
  const isGroup = c => !!c && seg(c).mode === "audience" && seg(c).audienceId === gid;

  // ── §4 and §5, the server's half ───────────────────────────────────────────
  console.log("\n§4 a report's mailing draft");
  // last fiscal year (it starts in July when an org never says), whatever today is
  const LAST_FY = orgTime.addDays(orgTime.orgFiscalYearStart({ timezone: "America/New_York" }), -90);
  for (const k of ["cy", "di"]) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,50,$4,'cash','system:test','test')`,
    [`g_f154_${run}_${k}`, ORG, D(k), LAST_FY]);
  const made = await api("POST", "/report-people/mailing", tok, { spec: { kind: "tab", key: "lybunt", label: "LYBUNT" } });
  ok("§4 (LYBUNT is the two who gave last year)", made.status === 201 && made.body.count === 2, made.body);
  const mailing = (await q(`SELECT * FROM campaigns WHERE id=$1`, [made.body.campaignId]))[0];
  const gname = (await q(`SELECT name FROM audiences WHERE id=$1`, [made.body.groupId]))[0].name;
  ok("§4 it is saved as any email for a group is, with the group's name", seg(mailing).mode === "audience" && seg(mailing).audienceId === made.body.groupId && seg(mailing).audienceName === gname, seg(mailing));
  const row = async (name, segment) => { const id = `cmp_f154_${run}_${name}`; await q(`INSERT INTO campaigns (id,org_id,name,type,subject,body,status,segment,email_blocks,created_by,created_by_name)
      VALUES ($1,$2,$3,'email','Spring news','','draft',$4::jsonb,$5::jsonb,'system:test','test')`, [id, ORG, name, JSON.stringify(segment), JSON.stringify(NEWS)]); return id; };
  const old = await row("old", { mode: "group", audienceId: made.body.groupId });
  await q(`UPDATE campaigns SET subject='Spring news', email_blocks=$2::jsonb WHERE id=$1`, [mailing.id, JSON.stringify(NEWS)]);

  // FIX-192 item 4: a group made from a report is named in words, however long the report's name and however many that day.
  // GOES RED: on main the second mailing with this name answers 500. Planted: the finished name cut at 60.
  console.log("\n§4b a report's group is named in words (FIX-192)");
  {
    const LONG = "Everybody who gave to the spring appeal and hasn't given again since then";
    const spec = label => ({ kind: "builder", label, def: { entity: "people", columns: ["name"] } });
    const make = async (door, label, body = {}) => { const r = await api("POST", `/report-people/${door}`, tok, { spec: spec(label), ...body }); return { ...r, g: r.body && r.body.groupId ? (await q(`SELECT name, description FROM audiences WHERE id=$1`, [r.body.groupId]))[0] : null }; };
    const say = (await import("../shared/displayDate.js")).displayDate, days = [0, 1, -1].map(n => say(civilPlusDays(n)));   // the organization's day may be the one beside the machine's
    const named = (got, lead, tail = "") => got.g && days.some(d => got.g.name === `${lead}, ${d}${tail}`);
    ok("§4b (the report's name is over 70 letters)", LONG.length > 70, LONG.length);
    const m1 = await make("mailing", LONG), m2 = await make("mailing", LONG);
    ok("§4b a mailing: the report's name cut at a whole word, and the whole day", m1.status === 201 && named(m1, "Mailing: Everybody who gave to the spring"), m1);
    ok("§4b a second one the same day ends (2)", m2.status === 201 && named(m2, "Mailing: Everybody who gave to the spring", " (2)"), m2);
    ok("§4b the description says the day in words", days.some(d => m1.g.description === `The 5 people on ${LONG} on ${d}, for a mailing draft.`), m1.g);
    ok("§4b the draft carries the group's name", seg((await q(`SELECT segment FROM campaigns WHERE id=$1`, [m2.body.campaignId]))[0]).audienceName === m2.g.name);
    const g1 = await make("group", LONG, { keep: "fixed" }), g2 = await make("group", LONG, { keep: "in_step" });
    ok("§4b a group, fixed or kept in step: the same", g1.status === 201 && named(g1, "Everybody who gave to the spring appeal") && named(g2, "Everybody who gave to the spring appeal", " (2)") && days.some(d => g1.g.description === `The 5 people on ${LONG} on ${d}.`), { g1, g2 });
    const none = await make("mailing", "  "), old = await make("group", undefined, { keep: "fixed" });
    ok("§4b a report with no name is an Unnamed report", named(none, "Mailing: Unnamed report") && named(old, "Unnamed report"), { none, old });
    const w1 = await make("group", "Z".repeat(80), { keep: "fixed" });
    ok("§4b one very long word is cut, never the day", days.some(d => new RegExp(`^Z{30,}, ${d}$`).test(w1.g && w1.g.name)) && w1.g.name.length <= 60, w1);
    const own = [await make("group", LONG, { keep: "fixed", name: "Board calls" }), await make("group", LONG, { keep: "fixed", name: "board calls" })];
    ok("§4b a name she typed is kept, and used twice ends (2)", own[0].g.name === "Board calls" && own[1].g.name === "board calls (2)", own.map(o => o.g || o));
    const four = await Promise.all([1, 2, 3, 4].map(() => make("mailing", "At once")));
    ok("§4b four at the same moment: four groups, numbered, none refused", four.every(r => r.status === 201) && [...new Set(four.map(r => (/\((\d)\)$/.exec(r.g.name) || [0, "1"])[1]))].sort().join("") === "1234", four.map(r => r.g || r));
    ok("§4b no group's name is over 60 letters", (await q(`SELECT name FROM audiences WHERE org_id=$1 AND LENGTH(name) > 60`, [ORG])).length === 0);
    const mine = [m1, m2, g1, g2, none, old, w1, ...own, ...four].map(r => r.body.groupId);
    await q(`DELETE FROM campaigns WHERE org_id=$1 AND segment::jsonb->>'audienceId' = ANY($2::text[])`, [ORG, mine]); await q(`DELETE FROM group_members WHERE group_id = ANY($1::text[])`, [mine]); await q(`DELETE FROM audiences WHERE id = ANY($1::text[])`, [mine]);
  }

  const count = async segment => (await api("POST", "/campaigns/segment-preview", tok, { segment })).body.count;
  console.log("\n§5 who is nobody");
  ok("§5 a group kind with no group", await count({ mode: "group" }) === 0);
  ok("§5 another organization's group, either way it is saved", await count({ mode: "audience", audienceId: theirs }) === 0 && await count({ mode: "group", audienceId: theirs }) === 0);
  ok("§5 a kind nobody knows, as the label says", await count({ mode: "somebody_new" }) === 0);
  ok("§5 the word legacy, which is no kind either", await count({ mode: "legacy" }) === 0);
  ok("§5 (a missing kind is still all donors)", await count({}) === 5);
  const foreign = (await api("POST", "/campaigns/from-template", tok, { templateId: tpl.id, name: "Foreign", segment: { mode: "audience", audienceId: theirs, audienceName: "Quayside circle" } })).body;
  ok("§5 another organization's group shows no name", seg(foreign).audienceName === undefined, seg(foreign));
  { const got = await send(foreign.id); ok("§5 and nobody is mailed", got === "" || /^refused/.test(got), got); }
  await q(`DELETE FROM campaigns WHERE id=$1`, [foreign.id]);

  // ── the browser ────────────────────────────────────────────────────────────
  const b = await B.open(h, "§browser");
  if (!b) return;
  try {
    const { ctx, page: first } = await b.signedIn(mail(ORG));
    let p = first; const { hear } = require("./lib/saidNo");
    const T = id => p.locator(`[data-testid="${id}"]`);
    // A fresh tab each time. A tab with something unsaved is closed without asking (closing the tab is its own check, §3).
    const open = async path => { const n = await ctx.newPage(); await p.close(); p = n; await hear(p); await p.goto(b.APP + path, { waitUntil: "domcontentloaded", timeout: 45000 }); };
    const reach = async n => { const t = p.locator(`[data-testid="audience-line"][data-total="${n}"]`); return t.waitFor({ timeout: 15000 }).then(() => n, async () => T("audience-count").innerText().catch(() => "no count")); };
    const own = () => T("my-template-" + tpl.id).click({ timeout: 20000 });
    const starter = () => p.locator('[data-testid^="template-"]').first().click({ timeout: 20000 });
    const back = () => T("campaign-builder").getByRole("button", { name: "Back", exact: true }).first().click();
    const asked = async () => { await p.waitForTimeout(700); return T("confirm-yes").isVisible(); };
    const dialog = async () => (await p.locator(".modal-sheet-inner").last().innerText()).replace(/\s+/g, " ");
    const onList = () => T("campaigns-table").waitFor({ timeout: 20000 });
    const menu = () => p.locator('[data-nav-id="donors"]:visible').first().click();
    const newCampaign = () => p.getByRole("button", { name: "New campaign", exact: true }).first().click();
    const GROUP = `/app/communications?audience=${gid}`, SENDING = "/app/communications?subtab=sending";
    // The draft as it is saved, the same draft opened again, and who gets it.
    const holds = async (label, { is, n, who, says }) => {
      const c = await newest();
      ok(`${label}: the saved draft is for them`, !!c && is(seg(c)), c && seg(c));
      await open(SENDING); await onList();
      const listed = (await T("campaigns-table").innerText()).replace(/\s+/g, " ");
      ok(`${label}: the list names them`, listed.includes(says), listed.slice(0, 300));
      await T("edit-in-editor").first().click();
      const again = await reach(n);
      ok(`${label}: opened again, the same number`, again === n, again);
      const got = c ? await send(c.id) : "no draft";
      ok(`${label}: sent, exactly they are mailed`, got === who, got);
    };
    const theGroup = { is: s => s.mode === "audience" && s.audienceId === gid && s.audienceName === "Board circle", n: 2, who: "ada,bo", says: "The group Board circle" };
    const allDonors = { is: s => s.mode === "all", n: 5, who: EVERYONE, says: "All donors with email" };

    console.log("\n§4 …and in the editor");
    for (const [what, id] of [["a new one", mailing.id], ["one saved before", old]]) {
      await clearBut(id); await open(SENDING); await onList();
      const listed = (await T("campaigns-table").innerText()).replace(/\s+/g, " ");
      ok(`§4 ${what}: the list doesn't say all donors`, !/All donors with email/.test(listed) && /group/i.test(listed), listed.slice(0, 300));
      await T("edit-in-editor").first().click();
      const n = await reach(2);
      ok(`§4 ${what}: the editor counts the report's two`, n === 2, n);
      ok(`§4 ${what}: A group is chosen, and it is this one`, await T("segment-mode-audience").getAttribute("aria-pressed") === "true" && await T("segment-group").inputValue() === made.body.groupId);
      await back(); ok(`§4 ${what}: Back has nothing to ask`, !(await asked()));
    }
    async function clearBut(id) { await q(`UPDATE campaigns SET status = CASE WHEN id=$2 THEN 'draft' ELSE 'failed' END WHERE org_id=$1 AND id = ANY($3)`, [ORG, id, [mailing.id, old]]); }
    await q(`UPDATE campaigns SET status='draft' WHERE id = ANY($1)`, [[mailing.id, old]]);
    ok("§4 a new one is sent to the report's people and nobody else", await send(mailing.id) === "cy,di");
    ok("§4 one saved before is too", await send(old) === "cy,di");

    console.log("\n§1 every way in");
    await clear(); await open(GROUP); await own();
    ok("§1 Email this group, her template: the editor says two", await reach(2) === 2);
    await back(); ok("§1 Back has nothing to ask", !(await asked())); await onList();
    await holds("§1 Email this group, then Back", theGroup);

    await clear(); await open(GROUP); await own(); await reach(2);
    await menu(); ok("§1 the menu has nothing to ask", !(await asked()));
    await holds("§1 Email this group, then the menu", theGroup);

    await clear(); await open(GROUP); await starter(); await reach(2); await T("campaign-save-draft").click(); await onList();
    ok("§1 one of Steward's emails, saved: for the group", isGroup(await newest()), await newest());

    // Write to them again, about the last one that went (to the group).
    await clear(); await open(SENDING); await T("sending-banner").getByRole("button", { name: "Write to them again" }).click({ timeout: 20000 });
    await own(); await reach(2); await back(); await onList();
    await holds("§1 Write to them again", theGroup);

    await clear(); await open("/app/communications?subtab=audience"); await T("audience-table").waitFor({ timeout: 20000 });
    for (const name of ["Cy Dunn", "Di Marsh", "Eli Frost"]) await T("audience-table").locator("tr", { hasText: name }).locator('input[type="checkbox"]').check();
    await T("audience-email-these").click(); await own(); await reach(3); await back(); await onList();
    await holds("§1 Email these", { is: s => s.mode === "manual" && s.donorIds.length === 3, n: 3, who: "cy,di,eli", says: "3 manually selected" });

    console.log("\n§2 a group lasts for one email");
    const leaveGallery = async () => { await T("my-template-" + tpl.id).waitFor({ timeout: 20000 }); await p.getByRole("button", { name: "← Back" }).first().click(); await T("comms-write").waitFor({ timeout: 20000 }); };
    await clear(); await open(GROUP); await leaveGallery(); await newCampaign(); await own();
    ok("§2 Back without picking, then New campaign: all donors on the screen", await reach(5) === 5);
    await back(); await onList(); await holds("§2 New campaign", allDonors);
    for (const [what, make] of [["her template and Back", async () => { await own(); await reach(2); await back(); }], ["one of Steward's emails and Save draft", async () => { await starter(); await reach(2); await T("campaign-save-draft").click(); }]]) {
      await clear(); await open(GROUP); await make(); await onList(); await p.reload({ waitUntil: "domcontentloaded" });
      // With the group still in the address, a reload opens a new campaign for it. Without, the page opens as it always does.
      const mine = T("my-template-" + tpl.id), all = p.getByText("Everything you've made", { exact: true }).first();
      await mine.or(all).first().waitFor({ timeout: 20000 }); await p.waitForTimeout(800);
      if (!(await mine.isVisible())) { await p.getByText("Sending", { exact: true }).first().click(); await newCampaign(); }
      await own(); const n = await reach(5); ok(`§2 ${what}, a reload, New campaign: all donors`, n === 5, n);
    }
    await clear(); await open(GROUP); await leaveGallery(); await T("comms-write").click();
    ok("§2 Write a thank-you: all donors", await reach(5) === 5);
    await clear(); await open(GROUP); await leaveGallery(); await newCampaign(); await T("my-template-" + tpl.id).waitFor();
    p.once("dialog", d => d.accept()); await p.reload({ waitUntil: "domcontentloaded" });
    await T("campaign-gallery").waitFor({ timeout: 4000 }).then(async () => { await own(); ok("§2 and a reload doesn't bring the group back", await reach(5) === 5); }, () => ok("§2 and a reload doesn't bring the group back", true));

    console.log("\n§3 a changed one isn't lost quietly");
    await clear(); const all = (await api("POST", "/campaigns/from-template", tok, { templateId: tpl.id, name: "For all" })).body;
    const choose = async () => { await open(SENDING); await onList(); await T("edit-in-editor").first().click(); await reach(5); await T("segment-mode-audience").click(); await T("segment-group").locator(`option[value="${gid}"]`).waitFor({ state: "attached" }); await T("segment-group").selectOption(gid); return reach(2); };
    ok("§3 (a draft for all donors, the group chosen)", await choose() === 2);
    await menu(); const q1 = await asked(), said = q1 ? await dialog() : "";
    ok("§3 the menu asks, and says the changes are gone", q1 && /Leave without saving\?/.test(said) && /gone/.test(said) && !/draft/.test(said), said);
    if (q1) await T("confirm-no").click();
    ok("§3 Keep editing: the group is still chosen", await T("segment-group").inputValue().catch(() => "left") === gid);
    { let stopped = false; p.once("dialog", d => { stopped = d.type() === "beforeunload"; d.dismiss(); });
      await p.close({ runBeforeUnload: true }).catch(() => {}); await new Promise(r => setTimeout(r, 1200)); ok("§3 closing the tab asks", stopped); if (p.isClosed()) p = await ctx.newPage(); }
    await choose(); await back(); ok("§3 Back asks", await asked());
    await T("confirm-yes").click(); await onList(); await menu(); ok("§3 …once: the menu doesn't ask after it", !(await asked()));
    ok("§3 (left without saving, the draft is as it was)", seg((await q(`SELECT segment FROM campaigns WHERE id=$1`, [all.id]))[0]).mode === "all");
    await choose(); await T("send-me-a-test").click(); await T("test-result").waitFor({ timeout: 20000 });
    ok("§3 a test saves it", isGroup((await q(`SELECT segment FROM campaigns WHERE id=$1`, [all.id]))[0]));
    await menu(); ok("§3 …so the menu has nothing to ask", !(await asked()));
    await api("PUT", `/campaigns/${all.id}`, tok, { name: "For all", subject: "Spring news", emailBlocks: NEWS, segment: { mode: "all" }, status: "draft" });
    await choose(); await T("campaign-save-draft").click(); await onList(); ok("§3 Save draft doesn't ask", !(await asked()));
    await menu(); ok("§3 …nor does the menu after it", !(await asked()));
    ok("§3 and it is saved for the group", isGroup((await q(`SELECT segment FROM campaigns WHERE id=$1`, [all.id]))[0]));

    console.log("\n§6 before it goes, Steward says who gets it");
    await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,total_giving,gift_count,created_by,created_by_name) VALUES
      ($1,$3,'Fay Lund',$4,'active','["volunteer"]'::jsonb,0,0,'system:test','test'), ($2,$3,'Gus Hale',NULL,'active','["donor"]'::jsonb,100,1,'system:test','test')`, [D("fay"), D("gus"), ORG, mail("fay")]);
    await q(`UPDATE donors SET stage='cultivate' WHERE id = ANY($1)`, [[D("ada"), D("cy"), D("eli")]]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,60,$4,'cash','system:test','test')`, [`g_f154_${run}_bo`, ORG, D("bo"), civilPlusDays(-1500)]);
    await q(`UPDATE donors SET last_gift_date=$2, stage='lapsed' WHERE id=$1`, [D("bo"), civilPlusDays(-1500)]);
    const N = (await api("POST", "/campaigns/segment-preview", tok, { segment: { mode: "lapsed" } })).body.audience.sendable, ppl = n => `${n} ${n === 1 ? "person" : "people"}`;
    const GONE = "Once it goes, it can't be taken back.";
    const status = async id => (await q(`SELECT status, segment, scheduled_at, updated_at FROM campaigns WHERE id=$1`, [id]))[0];
    const box = async () => { await p.locator(".modal-sheet-inner").last().waitFor({ timeout: 20000 }); const words = await dialog(); return { words, yes: await T("confirm-yes").isVisible() ? (await T("confirm-yes").innerText()).trim() : null }; };
    const pressIt = async () => { await T("camp-row").locator(".fx39-pic").first().click(); await T("campaigns-table").getByRole("button", { name: "Send Now" }).click(); };
    const pressSend = async () => { await pressIt(); return box(); };
    const says = (got, title, body, yes) => got.words.includes(title) && got.words.includes(body) && got.yes === yes;
    const listOf = async id => { await q(`DELETE FROM campaigns WHERE org_id=$1 AND status='draft' AND id<>$2`, [ORG, id]); await open(SENDING); await onList(); };
    const sentTo = async (id, from) => { await waitFor(async () => (await status(id)).status === "sent", { timeout: 20000 }); return MAIL.slice(from).map(t => t.split("-")[0]).sort().join(","); };
    await clear();
    for (const [name, segment, title, body, yes, who] of [
      ["all", { mode: "all" }, "Send this to all donors?", `5 people get it. It isn't limited to a group. ${GONE}`, "Send to 5 people", EVERYONE],
      ["everyone", { mode: "everyone" }, "Send this to everyone with an email address?", `6 people get it. It isn't limited to a group. ${GONE}`, "Send to 6 people", EVERYONE + ",fay"],
      ["a group", { mode: "audience", audienceId: gid, audienceName: "An older name" }, "Send this to 2 people?", `It goes to the group Board circle. ${GONE}`, "Send to 2 people", "ada,bo"],
      ["an old mailing draft", { mode: "group", audienceId: gid }, "Send this to 2 people?", `It goes to the group Board circle. ${GONE}`, "Send to 2 people", null],
      ["picked by hand", { mode: "manual", donorIds: ["cy", "di", "eli", "gus"].map(D) }, "Send this to 3 people?", `It goes to 3 of the 4 people you picked. ${GONE}`, "Send to 3 people", "cy,di,eli"],
      ["picked, all of them", { mode: "manual", donorIds: ["cy", "di", "eli"].map(D) }, "Send this to 3 people?", `It goes to the 3 people you picked. ${GONE}`, "Send to 3 people", null],
      ["one kind, one person", { mode: "volunteers" }, "Send this to 1 person?", `It goes to volunteers with an email. ${GONE}`, "Send to 1 person", "fay"],
      ["lapsed", { mode: "lapsed" }, `Send this to ${ppl(N)}?`, `It goes to lapsing or lapsed donors. ${GONE}`, `Send to ${ppl(N)}`, null],
      ["by stage", { mode: "byStage", stages: ["cultivate"] }, "Send this to 3 people?", `It goes to donors at these stages: Cultivate. ${GONE}`, "Send to 3 people", null],
      ["by stage, saved before the kinds had names", { stages: ["cultivate"] }, "Send this to 3 people?", `It goes to donors at these stages: Cultivate. ${GONE}`, "Send to 3 people", null],
      ["nobody", { mode: "somebody_new" }, "Nobody can get this yet", "Open it to choose who it goes to.", null, null],
    ]) {
      const id = await row("box " + name, segment); await listOf(id);
      const from = MAIL.length, got = await pressSend();
      ok(`§6 ${name}: the box says who and how many`, says(got, title, body, yes), got);
      if (who) { await T("confirm-yes").click(); const went = await sentTo(id, from); ok(`§6 ${name}: and exactly that many go`, went === who, went); }
      else { await T("confirm-no").click(); await p.waitForTimeout(400); ok(`§6 ${name}: closed, nothing goes`, (await status(id)).status === "draft" && MAIL.length === from); }
    }

    // While the box is open somebody else makes it the group's, and then takes one person out of the group.
    { const id = await row("changed", { mode: "all" }); await listOf(id);
      const from = MAIL.length; let got = await pressSend();
      await api("PUT", `/campaigns/${id}`, tok, { name: "changed", subject: "Spring news", emailBlocks: NEWS, segment: { mode: "audience", audienceId: gid, audienceName: "Board circle" }, status: "draft" });
      const again = async was => { await T("confirm-yes").click(); await waitFor(async () => !(await dialog().catch(() => was)).includes(was), { timeout: 15000 }).catch(() => {}); return box().catch(() => ({ words: "no box", yes: null })); };
      got = await again("all donors");
      ok("§6 who it goes to changed while the box was open: asked again, about the group", says(got, "Send this to 2 people?", `It goes to the group Board circle. ${GONE}`, "Send to 2 people"), got);
      ok("§6 …and nothing had gone", (await status(id)).status === "draft" && MAIL.length === from);
      await q(`DELETE FROM group_members WHERE group_id=$1 AND donor_id=$2`, [gid, D("bo")]);
      got = await again("2 people");
      ok("§6 how many changed: asked again", says(got, "Send this to 1 person?", `It goes to the group Board circle. ${GONE}`, "Send to 1 person") && MAIL.length === from, got);
      await T("confirm-yes").click(); ok("§6 …and yes sends to that one", await sentTo(id, from) === "ada");
      await q(`INSERT INTO group_members (org_id,group_id,donor_id,added_by,added_by_name) VALUES ($1,$2,$3,'system:test','test')`, [ORG, gid, D("bo")]); }

    // The number can't be read: nothing goes, and she is told.
    { const id = await row("unread", { mode: "all" }); await listOf(id); const from = MAIL.length; let told = "";
      await hear(p); p.alerts.length = 0;
      await p.route("**/campaigns/*/who", r => r.fulfill({ status: 500, contentType: "application/json", body: '{"error":"no"}' }));
      await pressIt();
      await waitFor(async () => p.alerts.length, { timeout: 15000 }).catch(() => {}); told = p.alerts.join();
      ok("§6 the number can't be read: she is told, there is no box, and nothing goes", /couldn't read who gets this, so nothing was sent/.test(told) && !(await asked()) && (await status(id)).status === "draft" && MAIL.length === from, told);
      ok("§6 another organization can't ask who gets it", (await api("GET", `/campaigns/${id}/who`, tok)).body.count === 5 && (await api("GET", `/campaigns/${id}/who`, otherTok)).status === 404); }

    // Schedule, in the editor.
    { const id = await row("later", { mode: "all" }), before = await status(id), at = "2031-01-05T09:00";
      const set = async () => { await listOf(id); await T("edit-in-editor").first().click(); await T("campaign-schedule-at").waitFor(); await T("campaign-schedule-at").fill(at); await T("campaign-schedule").click(); return box(); };
      let got = await set();
      ok("§6 Schedule asks, with the people and the time", says(got, "Schedule this for all donors?", "5 people get it, on January 5, 2031 at 9:00 AM Eastern Time. It isn't limited to a group. You can change it until then.", "Schedule for 5 people"), got);
      await T("confirm-no").click(); await p.waitForTimeout(600);
      ok("§6 Cancel leaves the campaign as it was", JSON.stringify(await status(id)) === JSON.stringify(before), await status(id));
      await T("segment-mode-audience").click(); await T("segment-group").locator(`option[value="${gid}"]`).waitFor({ state: "attached" }); await T("segment-group").selectOption(gid); await reach(2);
      await T("campaign-schedule").click(); got = await box();
      ok("§6 for a group, it names the group", says(got, "Schedule this for 2 people?", "It goes to the group Board circle, on January 5, 2031 at 9:00 AM Eastern Time. You can change it until then.", "Schedule for 2 people"), got);
      await T("confirm-no").click();
      await back(); await p.waitForTimeout(500);
      ok("§6 Back says who the saved draft still goes to", /Your changes aren't saved\. The saved draft still goes to all donors with email\./.test(await dialog()), await dialog());
      await T("confirm-no").click(); await T("campaign-schedule").click(); await box(); await T("confirm-yes").click(); await onList();
      const c = await status(id); ok("§6 yes schedules it, for the group", c.status === "scheduled" && seg(c).audienceId === gid, c);
      await q(`UPDATE campaigns SET status='draft', scheduled_at=NULL WHERE id=$1`, [id]); await listOf(id); await T("edit-in-editor").first().click(); await reach(2);
      await p.getByLabel("Campaign name").fill("Another name"); await back(); await p.waitForTimeout(500);
      ok("§6 any other change keeps today's words", /Your changes are not saved as a draft yet\./.test(await dialog().catch(() => "no box")), await dialog().catch(() => "no box"));
      // An old report draft carries no name: the editor reads it, and Back says it.
      await listOf(await row("oldback", { mode: "group", audienceId: gid })); await T("edit-in-editor").first().click(); await reach(2);
      await T("segment-group").locator(`option[value="${gid}"]`).waitFor({ state: "attached" }); await T("segment-mode-all").click(); await reach(5); await back(); await p.waitForTimeout(500);
      const left = await dialog().catch(() => "no box"); ok("§6 Back names the group of an old report draft too", /The saved draft still goes to the group Board circle\./.test(left), left); }
    // FIX-164. Fay and Gus came with §6. Without an address they get nothing, and all donors are the first five again.
    await q(`UPDATE donors SET email=NULL WHERE id = ANY($1)`, [[D("fay"), D("gus")]]);
    await ctx.close();
    await require("./lib/fix164Checks")({ h, b, ORG, MAIL, NEWS, gid, tpl, tok, otherTok, admin: mail(ORG), D });
    await require("./lib/fix181Checks").screens({ h, b, ORG, NEWS, tok, admin: mail(ORG), D, run });
    await require("./lib/fix134Checks").screens({ h, b, ORG, NEWS, gid, tok, admin: mail(ORG), D, run });
    await require("./lib/fix322Checks").screens({ h, b, ORG, NEWS, tok, admin: mail(ORG), D, run });
  } finally { await b.browser.close(); }
}

main().catch(e => ok("the suite ran to its end", false, e.stack || String(e)))
  .finally(async () => { sink.close(); await closeDb(); summary(); });
