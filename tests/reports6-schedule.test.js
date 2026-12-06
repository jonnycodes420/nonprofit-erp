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
//   §4 an Unsubscribe stops that schedule for that one address, and a period
//      goes once.
// Planted and seen red (docs/history/REPORTS-6.md): the send mailing every
// schedule's people in the org; a link to the report in the email; the switch
// check taken out.
const bcrypt = require("bcryptjs");
const http = require("http");
const { ok, summary, login, api, q, closeDb, SINK_PORT, BASE } = require("./helpers");

// helpers.ok takes (name, cond); each check below reads as the claim it makes, condition first.
const check = (cond, name, extra) => ok(name, cond, extra);
const ORG = "org_rp6sched", ORG2 = "org_rp6sched2";
const PW = "loadtest1234";
const TABLES = ["report_schedule_unsubs", "report_schedule_sends", "report_schedules", "saved_report_sends", "saved_reports", "deleted_records", "gifts", "donors", "users"];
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

  await reset();
  await closeDb();
  await new Promise(r => sink.close(r));
  summary();
})().catch(async e => { console.error(e); try { await closeDb(); } catch {} try { sink.close(); } catch {} process.exit(1); });
