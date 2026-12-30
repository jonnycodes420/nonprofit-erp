// tests/reports6-schedule.test.js · REPORTS-6 item 1. A SCHEDULED REPORT GOES ONLY WHERE IT WAS SENT.
// guards: INV-14 (docs/INVARIANTS.md)
//
// The one new test of the build, and it guards donor data and email: a report
// leaves the building as a PDF, to people with no Steward login. So:
//   §1 a scheduled send goes ONLY to the addresses listed on THAT schedule in
//      THAT org: not another schedule's people, not another org's, and never an
//      address on file as a donor (refused when saved, held at send);
//   §2 the email carries no link that opens data without a login: its one link
//      is Unsubscribe, which renders a page naming the report, shows none of
//      the report, and writes nothing on GET or HEAD; the report is the PDF;
//   §3 it stops when the org's Staff mail switch is off (nothing reserved,
//      nothing sent) and goes again when it is on;
//   §8 staff mail goes to people on the team when it is sent (FIX-318);
//   §4 an Unsubscribe stops that schedule for that one address, and a period
//      goes once.
// Planted and seen red (docs/history/REPORTS-6.md): the send mailing every
// schedule's people in the org; a link to the report in the email; the switch
// check taken out.
const bcrypt = require("bcryptjs");
const http = require("http");
const { ok, summary, login, api, q, closeDb, SINK_PORT, BASE } = require("./helpers");

const { dayOffset } = require("./clock");
// helpers.ok takes (name, cond); each check below reads as the claim it makes, condition first.
const check = (cond, name, extra) => ok(name, cond, extra);
const ORG = "org_rp6sched", ORG2 = "org_rp6sched2";
const PW = "loadtest1234";
const TABLES = ["report_schedule_unsubs", "report_schedule_sends", "report_schedules", "saved_report_sends", "saved_reports", "digest_sends", "notification_failures", "notification_sends", "order_signatures", "opportunities", "board_pack_sends", "board_pack_schedules", "campaigns", "org_memberships", "deleted_records", "gifts", "donors", "users"];
async function reset() {
  for (const o of [ORG, ORG2]) {
    for (const t of TABLES) await q(`DELETE FROM ${t} WHERE org_id=$1`, [o]).catch(() => {});
    await q(`DELETE FROM orgs WHERE id=$1`, [o]).catch(() => {});
  }
}

const mails = [];
const sink = http.createServer((req, res) => {
  let b = ""; req.on("data", c => b += c);
  req.on("end", () => {
    try { if (req.url === "/emails") mails.push(JSON.parse(b)); } catch { /* not a send */ }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ id: "mock_" + Math.random().toString(36).slice(2) }));
  });
});
const toOf = m => (Array.isArray(m.to) ? m.to : [m.to]).map(x => String(x).toLowerCase());
const sentTo = () => mails.flatMap(toOf).sort();
const run1 = (tok, body) => api("POST", "/report-schedules/run", tok, { force: true, hour: 9, ...body });
const counts = async () => {
  const [r] = await q(`SELECT (SELECT COUNT(*)::int FROM report_schedule_unsubs WHERE org_id=$1) AS u,
                                (SELECT COUNT(*)::int FROM report_schedule_sends WHERE org_id=$1) AS s,
                                (SELECT COUNT(*)::int FROM report_schedules WHERE org_id=$1) AS sc`, [ORG]);
  return r;
};

(async () => {
  console.log("reports6-schedule");
  await new Promise((r, j) => { sink.on("error", j); sink.listen(SINK_PORT, r); });
  await reset();
  const hash = bcrypt.hashSync(PW, 4);
  for (const [id, name, slug] of [[ORG, "Linden Street Library Friends", "rp6-sched"], [ORG2, "Another Shop", "rp6-sched2"]]) {
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,created_at,emails_enabled,staff_mail_enabled,onboarded_at)
             VALUES ($1,$2,$3,1,'active','growth',NOW() - INTERVAL '900 days',true,true,NOW())`, [id, name, slug]);
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Sched Admin','admin')`, ["u_" + id, id, `admin@${slug}.example.org`, hash]);
  }
  // A donor (never a recipient), a board member on file (may be one), and gifts so the report has rows.
  await q(`INSERT INTO donors (id,org_id,name,email,created_at) VALUES ('d_rp6s_1',$1,'Opal Whitcombe','opal@donor.example.org',NOW() - INTERVAL '800 days')`, [ORG]);
  await q(`INSERT INTO donors (id,org_id,name,email,person_types,created_at) VALUES ('d_rp6s_2',$1,'Board Chair','chair@linden.example.org','["staff_board"]'::jsonb,NOW() - INTERVAL '800 days')`, [ORG]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type) VALUES ('g_rp6s_1',$1,'d_rp6s_1',4321.09,'2025-09-10','cash')`, [ORG]);
  const tok = await login("admin@rp6-sched.example.org");
  const tok2 = await login("admin@rp6-sched2.example.org");

  // §1 — refused when saved: an address on file as a donor.
  const refused = await api("POST", "/report-schedules", tok, { target: "report:std:lybunt", frequency: "weekly", day: 1, hour: 8, recipients: "treasurer@linden.example.org\nopal@donor.example.org" });
  check(refused.status === 400 && /on file as a donor/.test(refused.body.error || ""), "§1 a schedule naming a donor's address is refused when saved", JSON.stringify(refused.body));
  const s1 = await api("POST", "/report-schedules", tok, { target: "report:std:lybunt", frequency: "weekly", day: 1, hour: 8, recipients: "chair@linden.example.org, treasurer@linden.example.org" });
  check(s1.status === 201 && /^Next send: /.test(s1.body.nextSendSentence || ""), "§1 a schedule saves and states its next send", JSON.stringify(s1.body));
  const s2 = await api("POST", "/report-schedules", tok, { target: "report:std:lybunt", frequency: "monthly", day: 3, hour: 8, recipients: "other-committee@linden.example.org" });
  const sB = await api("POST", "/report-schedules", tok2, { target: "report:std:lybunt", frequency: "weekly", day: 1, hour: 8, recipients: "chair@another.example.org" });
  check(s2.status === 201 && sB.status === 201, "§1 a second schedule in the org, and one in another org");
  // A donor's address that reaches the list behind the screen's back is held at send.
  await q(`UPDATE report_schedules SET recipients = recipients || '["opal@donor.example.org"]'::jsonb WHERE id=$1`, [s1.body.id]);

  mails.length = 0;
  const r1 = await run1(tok, { scheduleId: s1.body.id, today: "2026-11-02" });
  check(r1.status === 200 && r1.body.sent === 2, "§1 the run sends to this schedule's two people", JSON.stringify(r1.body));
  check(JSON.stringify(sentTo()) === JSON.stringify(["chair@linden.example.org", "treasurer@linden.example.org"]),
    "§1 ONLY this schedule's people: not the other schedule's, not the other org's, not the donor", JSON.stringify(sentTo()));
  const [led] = await q(`SELECT sent_to, held FROM report_schedule_sends WHERE schedule_id=$1`, [s1.body.id]);
  check(led && led.sent_to.length === 2 && led.held.some(h => h.email === "opal@donor.example.org" && h.reason === "on file as a donor"),
    "§1 the send is logged with who it went to, and the donor held with the reason", JSON.stringify(led));
  const other = await api("GET", `/report-schedules/${s1.body.id}/preview.pdf`, tok2);
  check(other.status === 404, "§1 another org cannot open this schedule's PDF", String(other.status));

  // §2 — no link that opens data without a login; the report is the attachment.
  const m = mails[0] || {};
  const hrefs = [...String(m.html || "").matchAll(/href="([^"]+)"/g)].map(x => x[1]);
  check(hrefs.length >= 1 && hrefs.every(h => /\/unsubscribe\?token=[\w-]+\.[\w-]+$/.test(h)), "§2 the email's only link is its Unsubscribe", JSON.stringify(hrefs));
  check(!/report=|\/dashboard|\/app\/|\/reports|\/figures/.test(String(m.html || "")), "§2 no link or path in the email opens the report or any org data");
  const att = (m.attachments || [])[0];
  const pdf = att ? Buffer.from(att.content, "base64") : Buffer.alloc(0);
  check(pdf.slice(0, 5).toString() === "%PDF-" && /\.pdf$/.test(att.filename), "§2 the report arrives as a PDF attachment", att && att.filename);
  check(!/\/URI\s*\(/.test(pdf.toString("latin1")), "§2 the PDF carries no link out (no URI action)");
  const unsub = new URL(hrefs[0]);
  const before = await counts();
  const page = await fetch(`${BASE}${unsub.pathname}${unsub.search}`);
  const head = await fetch(`${BASE}${unsub.pathname}${unsub.search}`, { method: "HEAD" });
  const pageText = await page.text();
  check(page.status === 200 && head.status === 200 && /Stop getting/.test(pageText), "§2 Unsubscribe opens with no login and names what it stops");
  check(!/Opal|4,321|4321/.test(pageText), "§2 the Unsubscribe page shows none of the report's people or numbers");
  check(JSON.stringify(await counts()) === JSON.stringify(before), "§2 GET and HEAD on the link write nothing", JSON.stringify(await counts()));

  // §4 — a period goes once; an Unsubscribe stops that address on that schedule only.
  mails.length = 0;
  const again = await run1(tok, { scheduleId: s1.body.id, today: "2026-11-02" });
  check(again.body.sent === 0 && mails.length === 0, "§4 the same week does not go twice", JSON.stringify(again.body));
  const firstRun = r1.body.schedules[0];
  check(firstRun && firstRun.sentTo.length === 2, "§4 the first run named both people");
  // The link from the first email of the first run (each email carries its own address's token).
  const posted = await fetch(`${BASE}${unsub.pathname}${unsub.search}`, { method: "POST", headers: { Accept: "text/html" } });
  const who = JSON.parse(Buffer.from(unsub.searchParams.get("token").split(".")[0], "base64url").toString()).email;
  check(posted.status === 200 && (await counts()).u === 1, "§4 pressing Stop records one unsubscribe for that address", who);
  mails.length = 0;
  await run1(tok, { scheduleId: s1.body.id, today: "2026-11-09" });
  check(!sentTo().includes(who) && sentTo().length === 1, "§4 the next week goes to everyone else and not to the address that stopped it", JSON.stringify(sentTo()));

  // §3 — the Staff mail switch.
  await q(`UPDATE orgs SET staff_mail_enabled=false WHERE id=$1`, [ORG]);
  const sendsBefore = (await counts()).s;
  mails.length = 0;
  const off = await run1(tok, { scheduleId: s1.body.id, today: "2026-11-16" });
  check(off.body.sent === 0 && mails.length === 0, "§3 with Staff mail off nothing is sent", JSON.stringify(off.body));
  check((await counts()).s === sendsBefore, "§3 and nothing is reserved, so it goes once mail is on");
  const listOff = await api("GET", "/report-schedules?target=report:std:lybunt", tok);
  check(/Staff mail is off/.test(listOff.body.staffMailOff || ""), "§3 the schedule screen says Staff mail is off");
  await q(`UPDATE orgs SET staff_mail_enabled=true WHERE id=$1`, [ORG]);
  mails.length = 0;
  const on = await run1(tok, { scheduleId: s1.body.id, today: "2026-11-16" });
  check(on.body.sent === 1 && mails.length === 1, "§3 with Staff mail on again, the period goes", JSON.stringify(on.body));

  // §5 — the board deck (a scheduled target) loads in the deployed backend. The backend tarball has no
  // client/ (.railwayignore), so a request-path module that imports from client/ 500s on staging and prod
  // while every local run, which has the whole repo, passes (REPORTS-6 staging re-check, 28 Nov).
  const fs = require("fs"), path = require("path");
  const ROOT = path.join(__dirname, "..");
  const ignored = fs.readFileSync(path.join(ROOT, ".railwayignore"), "utf8").split("\n").map(l => l.trim());
  check(ignored.includes("client/"), "§5 the backend tarball leaves client/ out (.railwayignore), so nothing on a request path may import it");
  // Script-only modules (they run where the repo is whole), each with its reason.
  const SCRIPT_ONLY = new Set(["server/org/navTurnOn.js"]);   // NAV-2: used by scripts/ci/seed-demo.js and scripts/ops/*, never by a route
  const offenders = [];
  const walk = dir => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = path.posix.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== "node_modules") walk(rel); continue; }
      if (!/\.(c?js)$/.test(e.name) || SCRIPT_ONLY.has(rel)) continue;
      const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
      if (/(require|import)\(\s*[^)]*["'`][^"'`]*\bclient\/src\//.test(src) || /(require|import)\([^)]*"client",\s*"src"/.test(src)) offenders.push(rel);
    }
  };
  for (const d of ["server", "routes", "shared"]) walk(d);
  check(offenders.length === 0, "§5 no server, routes or shared module imports from client/src (the deployed backend has none)", offenders);
  const deck = await api("GET", "/board-deck", tok);
  check(deck.status === 200 && Array.isArray(deck.body.pages) && deck.body.pages.some(p => p.key === "ytd"), "§5 the board deck composes", deck.status);

  // §6 SAFE-5 item 3: "Make the board deck" (fleet: "shows 'Making the deck...' then reverts, with no dialog,
  // download, toast or saved report"). The deck's PDF comes back as a PDF, and the board pack makes "This quarter
  // so far" (fleet: "an Oct to Dec deck cannot be produced at all"). Red on main: the period is ignored and the
  // pack is the last full quarter.
  {
    const r = await fetch(BASE + "/board-deck/pdf", { headers: { authorization: "Bearer " + tok } });
    const buf = Buffer.from(await r.arrayBuffer());
    check(r.status === 200 && /application\/pdf/.test(r.headers.get("content-type") || "") && buf.slice(0, 5).toString() === "%PDF-", "§6 the board deck's PDF is a PDF", r.status);
    const pk = await api("GET", "/board-pack?period=quarter_so_far", tok);
    const [{ today, qs }] = await q(`SELECT (NOW() AT TIME ZONE 'America/New_York')::date::text AS today, date_trunc('quarter', (NOW() AT TIME ZONE 'America/New_York'))::date::text AS qs`);
    check(pk.status === 200 && pk.body.period && pk.body.period.from === qs && pk.body.period.to === today && /, so far \(to /.test(pk.body.period.label || ""),
      "§6 the board pack makes This quarter so far: from the quarter's first day to today", pk.body && pk.body.period);
    const pdf = await fetch(BASE + "/board-pack/pdf?period=quarter_so_far", { headers: { authorization: "Bearer " + tok } });
    check(pdf.status === 200, "§6 …and its PDF", pdf.status);
  }

  // §7 SAFE-5 item 5 (fleet: "W13 Dec3 Test Schedule has no delete control anywhere ... after a schedule was added
  // and removed ... the label still reads '· weekly' after full reloads"). The label is the schedules as they stand;
  // the last schedule off takes the Monday email with it (Undo puts both back); Delete goes to the trash with its
  // schedules and Undo brings all of it back. Red on main: the label still reads weekly, and Delete erases the row.
  {
    const made = await api("POST", "/saved-reports", tok, { name: "W13 Dec3 Test Schedule", schedule: "weekly", definition: { entity: "gifts", columns: ["donor", "amount", "date"] } });
    const rid = made.body && made.body.id;
    const label = async () => ((((await api("GET", "/saved-reports", tok)).body || {}).saved || []).find(x => x.id === rid) || {}).schedule;
    const sc = await api("POST", "/report-schedules", tok, { target: `report:${rid}`, frequency: "monthly", day: 3, hour: 8, recipients: "treasurer@linden.example.org" });
    check(made.status === 201 && sc.status === 201 && (await label()) === "monthly", "§7 a saved report's label reads its live schedule", await label());
    const off = await api("DELETE", `/report-schedules/${sc.body.id}`, tok);
    const [legacy] = await q(`SELECT schedule FROM saved_reports WHERE id=$1`, [rid]);
    check(off.status === 200 && (await label()) == null && legacy.schedule == null && /Its Monday email stops too\./.test(off.body.message || ""),
      "§7 removing its last schedule leaves no label, and its Monday email stops too", { label: await label(), legacy, msg: off.body.message });
    const back = await api("POST", off.body.undo.path, tok, off.body.undo.body);
    check(back.status === 200 && (await label()) === "monthly" && (await q(`SELECT schedule FROM saved_reports WHERE id=$1`, [rid]))[0].schedule === "weekly",
      "§7 Undo puts the schedule and the Monday email back", await label());
    const plan = await api("GET", `/removals/saved_report/${rid}`, tok);
    const del = await api("DELETE", `/saved-reports/${rid}`, tok);
    const live = async () => (await q(`SELECT COUNT(*)::int n FROM report_schedules WHERE org_id=$1 AND target=$2 AND deleted_at IS NULL`, [ORG, `report:${rid}`]))[0].n;
    check(plan.status === 200 && /^Delete /.test(plan.body.title || "") && /schedule stops with it/.test(plan.body.body || ""), "§7 Delete asks, saying its schedule stops with it", plan.body);
    check(del.status === 200 && Array.isArray(del.body.undoIds) && (await label()) === undefined && (await live()) === 0,
      "§7 Delete takes the report and its schedule away, with Undo offered", { status: del.status, body: del.body, live: await live() });
    const un = await api("POST", "/removals/undo", tok, { undoIds: del.body.undoIds });
    check(un.status === 200 && (await label()) === "monthly" && (await live()) === 1, "§7 Undo brings the report back with its schedule", { status: un.status, label: await label(), live: await live() });
    const other = await api("DELETE", `/saved-reports/${rid}`, tok2);
    check(other.status === 404, "§7 another org cannot delete it", other.status);
  }

  // §8 FIX-318: whatever Steward mails to staff asks who is on the team at the moment it sends. Every row is asked first
  // with everybody on the team (the control), then after an admin takes three people off it.
  {
    const E = k => `${k}@rp6-team.example.org`, U = k => `u_rp6_${k}`, TREAS = "treasurer@linden.example.org";
    const person = (k, org, role, days) => q(`INSERT INTO users (id,org_id,email,password_hash,name,role,created_at,notify_week_in_review,notify_monthly_report,notify_connection_alerts)
      VALUES ($1,$2,$3,$4,$5,$6,NOW()-($7||' days')::interval,true,true,true)`, [U(k), org, E(k), hash, "Zz " + k, role, String(days)]);
    await q(`UPDATE orgs SET plan='team' WHERE id=$1`, [ORG]);
    await person("first", ORG, "admin", 900); await person("next", ORG, "admin", 800); await person("staff", ORG, "staff", 700); await person("stays", ORG, "staff", 650);
    await person("visits", ORG2, "admin", 600); await person("visitor2", ORG2, "staff", 600); await person("leftother", ORG, "staff", 500); await person("outside", ORG2, "staff", 400);
    for (const [k, org, gone] of [["visits", ORG, false], ["visitor2", ORG, false], ["leftother", ORG2, true]])
      await q(`INSERT INTO org_memberships (id,user_id,org_id,role,created_by,revoked_at) VALUES ($1,$2,$3,'staff','system:test',$4)`, ["mem_rp6_" + k, U(k), org, gone ? dayOffset(-1) : null]);
    await q(`UPDATE orgs SET board_pack_emails=$2 WHERE id=$1`, [ORG, JSON.stringify([E("staff").toUpperCase(), TREAS])]);
    // The Monday of last week, by the run's clock.
    const week = Array.from({ length: 7 }, (_, i) => dayOffset(-7 - i)).find(d => new Date(d + "T12:00:00Z").getUTCDay() === 1);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type) VALUES ('g_rp6s_8',$1,'d_rp6s_1',77.25,$2,'cash')`, [ORG, week]);

    // An ask of each one's own that week, so their own summaries have something in them before and after.
    for (const k of ["first", "staff", "stays"]) await q(`INSERT INTO opportunities (id,org_id,donor_id,officer_id,name,target_amount,status,created_at) VALUES ($1,$2,'d_rp6s_1',$3,'Ask',500,'open',$4)`, ["op_rp6_" + k, ORG, U(k), week + "T16:00:00Z"]);
    await q(`UPDATE donors SET assigned_to=$2 WHERE id='d_rp6s_1' AND org_id=$1`, [ORG, U("stays")]);
    await q(`UPDATE saved_reports SET schedule=NULL WHERE org_id=$1`, [ORG]);   // §7's own weekly report is not this section's

    const boss = await login(E("next")), staffTok = await login(E("staff")), staysTok = await login(E("stays"));
    const def = { entity: "gifts", columns: ["donor", "amount", "date"] };
    const mine = await api("POST", "/saved-reports", staffTok, { name: "Staff weekly", schedule: "weekly", definition: def });
    const kept = await api("POST", "/saved-reports", staysTok, { name: "Stays weekly", schedule: "weekly", definition: def });
    const LIST = ["staff", "visits", "visitor2", "leftother", "outside"].map(E).concat(TREAS);
    const sc = await api("POST", "/report-schedules", boss, { target: "report:std:lybunt", frequency: "weekly", day: 1, hour: 8, recipients: LIST.join(", ") });
    const pack = await api("PUT", "/board-pack/schedule", boss, { frequency: "monthly", dayOfMonth: 1, enabled: true });
    const cp = await api("POST", "/campaigns", boss, { name: "Reply check", subject: "Hello", body: "Hi {{first_name}}" });
    const cid = cp.body.id || (cp.body.campaign && cp.body.campaign.id);
    check(mine.status === 201 && kept.status === 201 && sc.status === 201 && pack.status < 300 && !!cid, "§8 the reports, the schedule, the pack and the email are set up", [mine.status, kept.status, sc.status, sc.body.error, pack.status, pack.body.error, cp.status]);

    const took = async f => { mails.length = 0; const r = await f(); await new Promise(s => setTimeout(s, 150)); return { r, to: sentTo() }; };
    const same = (a, b) => JSON.stringify(a) === JSON.stringify([...b].sort());
    let n = 0;
    const round = async () => {
      n++;
      await q(`DELETE FROM digest_sends WHERE org_id=$1`, [ORG]);
      await q(`DELETE FROM board_pack_sends WHERE org_id=$1`, [ORG]);
      const weekly = await took(() => api("POST", "/saved-reports/run-schedule", boss, { weekKey: `wk:2031-01-0${n}` }));
      const sched = await took(() => run1(boss, { scheduleId: sc.body.id, today: n === 1 ? "2026-11-02" : "2026-11-09" }));
      const digest = await took(() => api("POST", "/digests/run", boss, { type: "weekly", weekStart: week }));
      const month = await took(() => api("POST", "/digests/run", boss, { type: "monthly", monthStart: week.slice(0, 8) + "01" }));
      const board = await took(() => api("POST", "/board-pack/schedule/run", boss, { force: true }));
      const reply = await took(() => api("POST", `/campaigns/${cid}/test`, boss, {}));
      const replyTo = [].concat((mails[0] || {}).reply_to || [])[0];
      return { weekly, sched, digest, month, board, reply, replyTo };
    };

    // Steward's own billing email: the contact on the signed order (blank there means the signer), and in the other
    // organization a bookkeeper who never had an account.
    const BOOKS = "books@ledger.example.org";
    for (const [org, to] of [[ORG, E("first")], [ORG2, BOOKS]])
      await q(`INSERT INTO order_signatures (id,org_id,start_link_id,order_number,order_version,snapshot,snapshot_sha256,terms_version,signer_name,signer_title,signer_email,billing_email,first_charge_at,created_by,created_by_name)
        VALUES ($1,$2,$1,$1,1,'{}'::jsonb,'x','t','Zz signer','ED',$3,$3,NOW(),'system:test','test')`, ["os_" + org, org, to]);
    const { billingRecipient } = require("../server/onboard/billingContact"), dbq = require("../db").query;
    const billing = async () => [await billingRecipient(dbq, ORG), await billingRecipient(dbq, ORG2)];
    const billBefore = await billing();
    check(billBefore[0] === E("first") && billBefore[1] === BOOKS, "§8 control: Steward's billing email goes to the signer, and to an outside contact", billBefore);

    const before = await round();
    check(same(before.weekly.to, [E("staff"), E("stays")]), "§8 control: on the team, each owner gets their weekly report", before.weekly.to);
    check(same(before.sched.to, LIST), "§8 control: everybody on the list gets the scheduled report, an address from another team included", before.sched);
    check(["first", "next", "stays"].every(k => before.digest.to.includes(E(k))), "§8 control: Week in Review goes to those who turned it on", before.digest.to);
    check(["first", "staff", "stays"].every(k => before.month.to.includes(E(k))), "§8 control: the monthly report too", before.month.to);
    check(same(before.board.to, [E("staff"), TREAS]), "§8 control: the board pack goes to its list", before.board);
    const [firstNow] = await q(`SELECT email FROM users WHERE org_id=$1 AND role='admin' AND deactivated_at IS NULL ORDER BY created_at LIMIT 1`, [ORG]);
    check(firstNow.email === E("first") && before.replyTo === E("first"), "§8 control: a donor's reply goes to the first admin", before.replyTo);

    for (const k of ["staff", "first", "visits"]) { const r = await api("DELETE", "/users/" + U(k), boss); check(r.status === 200, `§8 ${k} is taken off the team`, r.body); }
    // Two notices that were waiting to be tried again: one for somebody who left, one for somebody who didn't.
    for (const k of ["staff", "stays"]) await q(`INSERT INTO notification_failures (id,org_id,event_key,recipient_user_id,recipient_email,channel,subject,body_html,attempts,next_retry_at)
      VALUES ($1,$2,$3,$4,$5,'import','Your file is in','<p>x</p>',1,NOW())`, ["nf_rp6_" + k, ORG, "rp6:" + k, U(k), E(k)]);

    const after = await round();
    const gone = ["staff", "first", "visits"].map(E);
    check(same(after.weekly.to, [E("stays")]), "§8 the weekly report goes only to the owner still on the team", after.weekly.to);
    const reps = await q(`SELECT id, schedule FROM saved_reports WHERE id = ANY($1)`, [[mine.body.id, kept.body.id]]);
    check(reps.length === 2 && reps.find(r => r.id === mine.body.id).schedule === null && reps.find(r => r.id === kept.body.id).schedule === "weekly", "§8 the other's weekly email is off and the report is kept", reps);
    check(same(after.sched.to, LIST.filter(e => !gone.includes(e))), "§8 the scheduled report goes to everybody else on its list", after.sched.to);
    const held = ((after.sched.r.body.schedules || [])[0] || {}).held || [];
    check(same(held.filter(h => h.reason === "removed from your team").map(h => h.email).sort(), [E("staff"), E("visits")]), "§8 and says who it was held back from, and why", held);
    check(after.digest.to.includes(E("stays")) && after.digest.to.includes(E("next")) && !gone.some(e => after.digest.to.includes(e)), "§8 Week in Review: the team, and nobody else", after.digest.to);
    check(after.month.to.includes(E("stays")) && !gone.some(e => after.month.to.includes(e)), "§8 the monthly report: the team, and nobody else", after.month.to);
    check(same(after.board.to, [TREAS]), "§8 the board pack goes to the rest of its list", after.board);
    check(after.replyTo === E("next"), "§8 a donor's reply goes to the first admin on the team", after.replyTo);

    const billAfter = await billing(), [order] = await q(`SELECT billing_email FROM order_signatures WHERE org_id=$1`, [ORG]);
    check(billAfter[0] === E("next"), "§8 Steward's billing email goes to the first admin on the team", billAfter);
    check(billAfter[1] === BOOKS && order.billing_email === E("first"), "§8 an outside contact still gets it, and the signed order is as it was signed", [billAfter, order]);

    for (const k of ["staff", "visits"]) {
      const r = await api("POST", "/report-schedules", boss, { target: "report:std:lybunt", frequency: "weekly", day: 2, hour: 8, recipients: `${TREAS}, ${E(k)}` });
      check(r.status === 400 && r.body.error === `${E(k)} was removed from your team, so reports don't go there. Take that address off the list.`, `§8 a new schedule naming ${k} is refused, and says why`, r.body);
    }
    const saved = await api("PUT", `/report-schedules/${sc.body.id}`, boss, { recipients: LIST.filter(e => !gone.includes(e)).join(", ") });
    check(saved.status === 200, "§8 with those addresses off the list it saves", saved.body);

    await q(`UPDATE users SET is_super_admin=true WHERE id=$1`, [U("next")]);
    const retry = await took(async () => api("POST", "/admin/notifications/retry", await login(E("next")), { force: true }));
    check(retry.r.status === 200 && retry.to.includes(E("stays")) && !retry.to.includes(E("staff")), "§8 a waiting notice still goes to somebody on the team, and is dropped for somebody who isn't", { status: retry.r.status, to: retry.to });
    const wait = await q(`SELECT id FROM notification_failures WHERE org_id=$1`, [ORG]);
    check(wait.length === 0, "§8 and neither is left waiting", wait);

    // Back on the team: the membership is live again, so their address is an ordinary one again.
    await q(`UPDATE org_memberships SET revoked_at=NULL WHERE user_id=$1 AND org_id=$2`, [U("visits"), ORG]);
    const again = await api("POST", "/report-schedules", await login(E("next")), { target: "report:std:lybunt", frequency: "weekly", day: 2, hour: 8, recipients: E("visits") });
    check(again.status === 201, "§8 somebody who joins again can be put on a schedule again", again.body);
  }

  await reset();
  await closeDb();
  await new Promise(r => sink.close(r));
  summary();
})().catch(async e => { console.error(e); try { await closeDb(); } catch {} try { sink.close(); } catch {} process.exit(1); });
