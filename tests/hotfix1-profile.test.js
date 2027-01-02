// HOTFIX-1 — THE PROFILE KEEPS ITS RAIL, AND THE SUGGESTION PANEL STOPS
// TALKING ABOUT ITSELF. Run: node tests/hotfix1-profile.test.js
//
// Four things Jonathan found after FIX-3 shipped:
//
//   §1  THE RAIL. The profile is a main column and a rail beside it, on a
//       contrasting ground. FIX-3 D replaced the whole screen with stacked
//       sections and the rail went with it. The rule is now in CLAUDE.md's
//       never-crossed list and in docs/decisions/design-system.md, and this
//       suite fails at 1440 if the rail is gone or sits on the same ground as
//       the column it is meant to contrast with.
//   §2  SILENCE. "3 lines were left out because they said something that is
//       not on this record" is Steward talking about its own plumbing. She
//       cannot see the lines, judge them or act on the count. Refusals go to
//       the console; the panel shows what survived, and when nothing survives
//       it shows nothing.
//   §3  TIMING IS AHEAD. On the 27th of September the panel said "mid-August".
//       Every word was on the record — a month is always an allowed word — so
//       nothing refused it. A suggestion is an instruction about what to do
//       NEXT: a date it names has to still be ahead of today.
//   §4  NOTHING IS OPEN IS A CLAIM. "What do I do next" answered with nothing
//       while a proposal and a follow-up sat open on the same screen. The
//       record knows the next real step, so the record says it.
//
//   §5  ANGELA WU. The walk asked whether she is really on Sunrise's record.
//       She is: the boot seed's Sunrise note names her as the program officer
//       and a logged site visit names her again. So the checker did NOT fail
//       on her, and both halves are pinned here — grounded where the record
//       carries her, refused where it does not.
//   §6  proof each guard can fail.
//   §7  FIX-24 · ADA'S RECORD SAYS ONE THING. On Creo the header said "last
//       conversation today" (an Agent note), the figures "Last met 23 days",
//       Engagement "the latest 16 days ago" (stale, baked in on the day the
//       scores ran), a stage change read "Meeting: Moved null → steward", and
//       the next step said "Send the proposal" with no proposal open. One rule
//       for last conversation (meetings.js conversationsWith) and one helper
//       for the step (shared/nextStepAgree.js). WHAT WOULD MAKE IT FAIL
//       (planted before it was trusted): put 'note' back in meetings.js
//       CONVERSATION_TYPES → "the Agent note does not count" goes red; write
//       `${fromStage}` again in PATCH /donors/:id/stage → "never null" goes red.
//
// §1 is a browser leg and SKIPs cleanly without Playwright or a localhost-API
// dist (BUILD-44 Part 6). Everything else is pure and runs in CI.

const path = require("path");
const fs = require("fs");
const http = require("http");
const bcrypt = require("bcryptjs");
const { ok, summary, api, q, closeDb, civilToday, civilPlusDays, login, browserLegOrSkip } = require("./helpers");

const ROOT = path.join(__dirname, "..");
const { DIST } = require("./lib/dist");   // CI-2: this shard's dist
const M = require("./lib/donorsMenus");   // FIX-102: the menus above the Donors list
const APP = process.env.APP_URL || "http://localhost:4173";
const PORT = Number(new URL(APP).port || 80);
const ORG = "org_hf1prof";
const { readSource } = require("../scripts/lib/readSource");

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".webp": "image/webp", ".svg": "image/svg+xml", ".png": "image/png" };

function browserReady() {
  if (!fs.existsSync(path.join(DIST, "index.html"))) return "client/dist not built";
  const API_ORIGIN = (process.env.BASE || "http://localhost:5601").replace(/^https?:\/\//, "");
  const dir = path.join(DIST, "assets");
  const js = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith(".js")) : [];
  if (!js.some(f => fs.readFileSync(path.join(dir, f), "utf8").includes(API_ORIGIN)))
    return "client/dist not built against the local API";
  try { require(path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright")); }
  catch { return "Playwright not found (set PLAYWRIGHT_DIR)"; }
  return null;
}

async function frontendBase() {
  try { const r = await fetch(APP + "/", { signal: AbortSignal.timeout(1500) }); if (r.ok) return null; } catch { }
  // The fallback static server, confined to DIST. The request path is
  // resolved and then CHECKED to still be inside the build directory before
  // anything is read — a request path is user input even in a test rig
  // (CodeQL js/path-injection), and an index.html fallback for anything that
  // escapes is also the right SPA behaviour.
  // CONTENT-1: index.html is the prerendered homepage now; app.html is the shell.
  const INDEX = fs.existsSync(path.join(DIST, "app.html")) ? path.join(DIST, "app.html") : path.join(DIST, "index.html");
  const resolveInDist = url => {
    const full = path.resolve(DIST, "." + path.posix.normalize("/" + url));
    const inside = full === DIST || full.startsWith(DIST + path.sep);
    if (!inside || !fs.existsSync(full) || fs.statSync(full).isDirectory()) return INDEX;
    return full;
  };
  const srv = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split("?")[0]);
    if (url.startsWith("/_vercel/")) { res.statusCode = 404; return res.end(); }
    const file = resolveInDist(url);
    res.setHeader("Content-Type", MIME[path.extname(file)] || "application/octet-stream");
    res.end(fs.readFileSync(file));
  });
  await new Promise(r => srv.listen(PORT, r));
  return srv;
}

async function seed() {
  const CHILD = ["threads", "donor_designations", "workflow_runs", "workflows", "moves", "opportunities",
    "tasks", "receipts", "pledges", "fin_audit_log", "fin_transactions", "gifts", "interactions",
    "notification_sends", "metric_snapshots", "donor_relationships"];
  for (const t of CHILD) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  for (const t of ["donors", "campaigns", "fin_funds", "accounts", "budgets", "users"])
    await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).catch(() => {});
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan)
           VALUES ($1,'Hotfix One Trust','hf1prof',1,'active','team')`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role)
           VALUES ($1,$2,'hf1prof@t.local',$3,'Admin User','admin')`,
    [`u_${ORG}`, ORG, bcrypt.hashSync("loadtest1234", 10)]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_hf1v',$1,'hf1view@t.local',$2,'Vi Viewer','viewer')`, [ORG, bcrypt.hashSync("loadtest1234", 10)]);
  await q(`INSERT INTO accounts (id,org_id,code,name,type) VALUES ($1,$2,'4010','Contributions','revenue')`, [`acct_${ORG}`, ORG]);
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,'General Operating',false)`, [`ff_${ORG}`, ORG]);
  await q(`INSERT INTO donors (id,org_id,name,email,stage,total_giving,gift_count,last_gift_date,assigned_to,assigned_to_name,created_by,created_by_name)
           VALUES ('d_hf1',$1,'Verity Yarrowdale','verity@hf1.test','steward',5000,1,$2,$3,'Admin User',$3,'Admin User')`,
    [ORG, civilToday(), `u_${ORG}`]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,fund_id,payment_method,created_by,created_by_name)
           VALUES ('g_hf1',$1,'d_hf1',5000,$2,'cash',$3,'Check',$4,'Admin User')`,
    [ORG, civilToday(), `ff_${ORG}`, `u_${ORG}`]);
}

(async () => {
  console.log("hotfix1-profile");
  const G = await import("../shared/suggestionGuard.js");
  const N = await import("../shared/nextMove.js");

  // ── §2 · a refusal is ours, not hers ────────────────────────────────────
  console.log("\n— §2 · a refused line is silent on the screen and loud in the log —");
  const record = {
    donor: { id: "d_hf1_sun", name: "Sunrise Foundation", total_giving: 25000, gift_count: 1,
             last_gift_amount: 25000, last_gift_date: "2026-03-02" },
    orgName: "Harbor Arts Weekly art classes for the neighbourhood.",
    rows: [{ id: "g1", amount: 25000, date: "2026-03-02", fund: "Arts Program" }],
  };
  ok("§2 shared/suggestionGuard.js no longer exports the on-screen dropped line",
     typeof G.droppedLine === "undefined" && typeof G.dropLog === "function", Object.keys(G));
  const mixed = G.guardSuggestion("Call Marisol Vega before the renewal. Thank them for the $25,000 gift to the Arts Program.", record);
  ok("§2 the refused sentence is gone and the true one survives",
     mixed.dropped === 1 && mixed.kept.length === 1 && /\$25,000/.test(mixed.kept[0].text), mixed);
  ok("§2 the log line names the count and the reason",
     /^\[suggestion\] 1 line left out: .*Marisol/.test(G.dropLog(mixed.dropped, mixed.reasons)), G.dropLog(mixed.dropped, mixed.reasons));
  const allBad = N.composeNextMove(JSON.stringify({
    when: "Reach out before the March 3rd board meeting.",
    say: "Tell them the 91% retention rate is holding.",
    for: "It is for the youth apprenticeship programme.",
  }), record);
  ok("§2 when every line is refused and nothing is open, the panel text is EMPTY",
     allBad.sentences.length === 0 && allBad.text === "" && allBad.dropped === 3, allBad);
  ok("§2 …and the count went to the log instead", /^\[suggestion\] 3 lines left out: /.test(allBad.log), allBad.log);

  const donors = readSource("client/src/components/Donors.jsx");
  ok("§2 the profile logs the refusals rather than rendering them",
     /console\.info\(/.test(donors) && /dropLog\(/.test(donors) && !/droppedLine/.test(donors), "");
  ok("§2 no source anywhere still composes the on-screen dropped line",
     !/lines? (?:was|were) left out because/.test(donors + readSource("shared/nextMove.js") + readSource("shared/suggestionGuard.js")));
  // PROFILE-1 moved the panels out of the rail and into Suggested on the
  // Overview; the property is unchanged and so is what it is worth — a panel
  // is drawn ONLY when there is text for it, so "nothing survived the
  // checker" renders nothing rather than an empty brass box.
  const dpSrc = readSource("client/src/components/DonorProfile.jsx");
  ok("§2 the panel renders only when there is text",
     /SUGGEST_KINDS\.map\(t=>aiMap\[`\$\{donor\.id\}_\$\{t\}`\]\?\(/.test(dpSrc)
     && /<AIPanel text=\{aiMap\[`\$\{donor\.id\}_\$\{t\}`\]\}/.test(dpSrc)
     && /\):null\)\}/.test(dpSrc), "");

  // ── §3 · timing is ahead, never behind ──────────────────────────────────
  console.log("\n— §3 · timing in a suggestion is in the future —");
  // Pinned, so the case Jonathan saw is checked the same way for ever: the
  // walk's own day, and the walk's own sentence.
  const WALK_DAY = "2026-09-27";
  ok("§3 \"mid-August\" on 27 September is in the past",
     /in the past/.test(G.pastTiming("Reach out mid-August, before the board meets.", WALK_DAY) || ""),
     G.pastTiming("Reach out mid-August, before the board meets.", WALK_DAY));
  ok("§3 …and the whole sentence is refused by the validator",
     G.guardSuggestion("Reach out mid-August, before the board meets.", { ...record, today: WALK_DAY }).kept.length === 0);
  ok("§3 a month that has not finished is still ahead (\"in September\" on the 27th)",
     G.pastTiming("Call them in September.", WALK_DAY) === null);
  ok("§3 a month still to come is ahead", G.pastTiming("Call them in November.", WALK_DAY) === null);
  ok("§3 \"next March\" is ahead, not last March", G.pastTiming("Ask again next March.", WALK_DAY) === null);
  ok("§3 an explicit past year is behind", /in the past/.test(G.pastTiming("Send it by October 1, 2025.", WALK_DAY) || ""));
  ok("§3 \"last week\" is behind", /in the past/.test(G.pastTiming("Call her about the renewal last week.", WALK_DAY) || ""));
  ok("§3 …but \"last week\" reporting history is left alone",
     G.pastTiming("Their last gift was last week.", WALK_DAY) === null);
  ok("§3 history is not timing: a past-voice sentence is left alone",
     G.pastTiming("Their last gift was in March.", WALK_DAY) === null);
  ok("§3 …so the record's own history still survives the validator",
     G.guardSuggestion("Thank them for the $25,000 gift to the Arts Program.", { ...record, today: WALK_DAY }).kept.length === 1);
  // And on the real clock, synchronised — so the rule is live, not only pinned.
  const today = civilToday();
  const lastYear = String(Number(today.slice(0, 4)) - 1);
  ok("§3 on today's real date, a date a year behind is refused",
     /in the past/.test(G.pastTiming(`Send it by March 4, ${lastYear}.`, today) || ""), today);
  ok("§3 with no today given there is no rule (the module keeps no clock)",
     G.pastTiming("Reach out mid-August.", null) === null);

  // ── §4 · what do I do next names the open step ──────────────────────────
  console.log("\n— §4 · \"what do I do next\" never says nothing is open —");
  const withOpen = { ...record, today: WALK_DAY, openItems: [
    { kind: "thread", label: "Send the renewal ask", dueLabel: "Oct 3", overdue: false },
    { kind: "proposal", label: "Arts Program renewal", dueLabel: "Nov 1", overdue: false },
  ] };
  const openOnly = N.composeNextMove("", withOpen);
  ok("§4 an empty model reply still names the open step",
     openOnly.sentences.length === 1 && /^Send the renewal ask, due Oct 3\.$/.test(openOnly.sentences[0]), openOnly);
  const openPlus = N.composeNextMove(JSON.stringify({ say: "Thank them for the $25,000 gift to the Arts Program." }), withOpen);
  ok("§4 the open step leads, and the surviving sentence follows",
     openPlus.sentences.length === 2 && /^Send the renewal ask/.test(openPlus.sentences[0]) && /\$25,000/.test(openPlus.sentences[1]), openPlus);
  const claimed = N.composeNextMove(JSON.stringify({ when: "Nothing is open, so wait for their next gift." }), withOpen);
  ok("§4 a sentence claiming nothing is open is refused when something is",
     !/nothing is open/i.test(claimed.text) && claimed.dropped >= 1, claimed);
  ok("§4 …and the reason says so", /open work/.test((claimed.reasons || []).join(" ")), claimed.reasons);
  const proposalOnly = N.composeNextMove("", { ...record, openItems: [{ kind: "proposal", label: "Arts Program renewal", dueLabel: "Nov 1" }] });
  ok("§4 an open PROPOSAL alone is named too",
     /^The open proposal: Arts Program renewal, due Nov 1\.$/.test(proposalOnly.sentences[0] || ""), proposalOnly);
  ok("§4 an overdue step says overdue, not due",
     /overdue since Sep 3/.test(N.openStepSentence({ openItems: [{ kind: "thread", label: "Call her back", dueLabel: "Sep 3", overdue: true }] })));
  ok("§4 nothing open and nothing kept is still nothing",
     N.composeNextMove("", { ...record, openItems: [] }).text === "");
  const profile = readSource("client/src/components/DonorProfile.jsx");
  ok("§4 the profile waits for its open work before it asks for the next move",
     /dpItemsLoaded/.test(profile) && /getAI\(donor,"nextmove",openForNextMove\)/.test(profile));
  ok("§4 …and the open work it passes is the threads, tasks and proposals it already loaded",
     // PROFILE-1 (header): the proposals are read once (useDonorProposals) and
     // fed to setOpenProposals, whichever tab is showing.
     /openForNextMove=useMemo/.test(profile) && /useDonorProposals\(donor\.id\)/.test(profile) && /setOpenProposals\(propData\.proposals\.filter/.test(profile));

  // ── §5 · Angela Wu is on Sunrise's record ───────────────────────────────
  console.log("\n— §5 · is Angela Wu really on Sunrise's record? —");
  const dbSrc = readSource("db.js");
  const sunriseRow = (dbSrc.match(/\["d4",[^\n]*\n?/) || [""])[0];
  ok("§5 the boot seed's Sunrise note names her as the program officer",
     /Sunrise Foundation/.test(sunriseRow) && /Program officer is Angela Wu/.test(sunriseRow), sunriseRow.slice(0, 240));
  ok("§5 …and a logged site visit names her again",
     /"i6"[^\n]*Site visit with Angela Wu/.test(dbSrc));
  // So on the real record the checker is RIGHT to keep her — and on a record
  // that does not carry her, it is still right to refuse her.
  const SENTENCE = "Reach out to Angela Wu, their program officer, before the renewal.";
  const sunriseReal = {
    donor: { id: "d4", name: "Sunrise Foundation", email: "grants@sunrisefdn.org",
             notes: "Program officer is Angela Wu. Next grant cycle opens September.",
             total_giving: 75000, gift_count: 3, last_gift_amount: 25000, last_gift_date: "2025-03-01" },
    orgName: "CREO Arts",
    rows: [{ id: "i6", date: "2025-02-15", type: "meeting", label: "Site visit with Angela Wu" }],
  };
  const real = G.guardSuggestion(SENTENCE, sunriseReal);
  ok(`§5 on Sunrise's real record the checker keeps "${SENTENCE}"`,
     real.kept.length === 1 && real.dropped === 0, real);
  const noNote = { ...sunriseReal, donor: { ...sunriseReal.donor, notes: null }, rows: [] };
  ok("§5 …and refuses the same sentence on a record that does not carry her",
     G.guardSuggestion(SENTENCE, noNote).kept.length === 0);

  // ── §6 · proof each guard can fail ──────────────────────────────────────
  console.log("\n— §6 · each guard is proven able to fail —");
  ok("§6 the timing guard would pass a behind date if the month were not read",
     G.pastTiming("Reach out mid-August.", WALK_DAY) !== null && G.pastTiming("Reach out mid-August.", "2026-08-01") === null);
  ok("§6 the open-step rule would say nothing if openItems were dropped",
     N.composeNextMove("", withOpen).text !== "" && N.composeNextMove("", { ...record, today: WALK_DAY }).text === "");
  ok("§6 the silence rule would show a count if dropLog reached the screen",
     G.dropLog(3, ["x is not on the record"]) !== "" && allBad.text === "");

  // ── §7 · FIX-24 · one person, described once ────────────────────────────
  console.log("\n§7 · last conversation, last met, the stage and the next step agree");
  await seed();
  const tok7 = await login("hf1prof@t.local");
  const T7 = civilToday();
  await q(`UPDATE donors SET stage=NULL WHERE id='d_hf1' AND org_id=$1`, [ORG]);
  await q(`INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,logged_by_name) VALUES
           ('i_hf1_met',$1,'d_hf1','meeting','Coffee about the spring.',$2,$3,'Admin User'),
           ('i_hf1_agent',$1,'d_hf1','note','Steward noted she wants to volunteer.',$4,'system:agent','Steward (agent)')`,
    [ORG, civilPlusDays(-23), `u_${ORG}`, T7]);
  const fig7 = async key => (await api("GET", `/figures/${key}/rows?donor=d_hf1&today=${T7}&pageSize=5`, tok7)).body;
  const gap = await fig7("donor-contact-gap"), met = await fig7("donor-last-met");
  ok("§7 the Agent note does not count as a conversation: last conversation is the meeting, 23 days", Number(gap.value) === 23, { value: gap.value, rows: (gap.rows || []).map(r => r.id) });
  ok("§7 …and Last met says the same 23 days", Number(met.value) === 23, met.value);
  const st7 = (await api("GET", "/donors/d_hf1/status", tok7)).body;
  const fact = ((st7.closeness || {}).facts || []).find(f => /last contact/.test(f.text));   // COUNTS-1: one word, the header's
  ok("§7 the header's closeness line reads the same conversation, not today", fact && /3 weeks ago/.test(fact.text) && fact.source.key === "donor-contact-gap", fact);
  const mv = await api("PATCH", "/donors/d_hf1/stage", tok7, { stage: "steward" });
  const [sc] = await q(`SELECT type, note FROM interactions WHERE org_id=$1 AND donor_id='d_hf1' AND type='stage_change' ORDER BY created_at DESC LIMIT 1`, [ORG]);
  ok("§7 a stage change from no stage is its own type and never says null", mv.status === 200 && sc && sc.type === "stage_change" && !/null/i.test(sc.note) && /Not set/.test(sc.note), sc);
  await q(`INSERT INTO threads (id,org_id,donor_id,next_step_type,next_step_label,due_date,opened_on,created_by,created_by_name)
           VALUES ('th_hf1',$1,'d_hf1','task','Send the proposal',$2,$2,$3,'Admin User')`, [ORG, civilPlusDays(-16), `u_${ORG}`]);
  // FIX-81: their gifts aren't thanked, so the thank-you leads, and the step said as what comes after obeys the same rule.
  const st7a = (await api("GET", "/donors/d_hf1/status", tok7)).body;
  ok("§7 over a gift not thanked the thank-you leads, and what comes after is not \"Send the proposal\" either", st7a.next && /^thank them/.test(st7a.next.step)
    && /After that: Write the proposal, then send it, was due /.test(st7a.next.why) && !/Send the proposal/.test(st7a.next.why), st7a.next);
  await q(`UPDATE gifts SET thanked_at=NOW() WHERE org_id=$1 AND donor_id='d_hf1'`, [ORG]);
  const st7b = (await api("GET", "/donors/d_hf1/status", tok7)).body;
  ok("§7 with no proposal open, the next step is not \"Send the proposal\"", st7b.next && st7b.next.step === "Write the proposal, then send it" && /no proposal is open/.test(st7b.next.why), st7b.next);
  const NA = await import("../shared/nextStepAgree.js");
  ok("§7 …and with one open, the step is left as she wrote it", NA.stepAgainstProposals("Send the proposal", 1).label === "Send the proposal");

  // ── §12 · FIX-316 · the spouse or partner on file ───────────────────────
  // Letters greeted a name no screen showed and nobody could correct. WHAT WOULD MAKE IT FAIL (planted): save a cleared
  // name as NULL → "kept as empty text" goes red; drop partnerIn from the route → the refusals go red.
  console.log("\n— §12 · the spouse or partner on file —");
  const GR = await import("../shared/greeting.js"), SR = await import("../shared/partnerName.js");
  const spouse = (v, id = "d_hf1", t = tok7) => api("PATCH", `/donors/${id}/spouse`, t, { spouseName: v });
  const onFile = async (id = "d_hf1") => (await q(`SELECT spouse_name FROM donors WHERE id=$1`, [id]))[0].spouse_name;
  const nobody = ["", " ", "None", "none.", "N/A", "n.a.", "-", "2", "Single", "Widowed", "Unknown", "Verity  Yarrowdale"].filter(v => SR.partnerIn(v, "Verity Yarrowdale") !== null);
  const people = ["Ruth Vale", "Nona Vale", "Noah", "Latesha Vale", "Ñ Vale", "Юлия", "Yes Vale", "Singleton Vale"].filter(v => (SR.partnerIn(v, "Verity Yarrowdale") || {}).name !== v);
  const died = ["Bea Late (deceased)", "late husband Tom", "the late Tom Vale", "Tom Vale †", "Tom, passed away 2024"].filter(v => !(SR.partnerIn(v, "Verity Yarrowdale") || {}).note);
  ok("§12 one rule says who is nobody, who is a name and who has died", !nobody.length && !people.length && !died.length, { nobody, people, died });
  const sp0 = await spouse("");
  ok("§12 leaving it empty where nobody ever said saves nothing", sp0.status === 200 && (await onFile()) === null, sp0.body);
  const sp1 = await spouse("  Ruth   Vale ");
  ok("§12 a name saves, tidied, and the record hands it back", sp1.status === 200 && sp1.body.spouseName === "Ruth Vale" && (await onFile()) === "Ruth Vale"
    && (await api("GET", "/donors/d_hf1", tok7)).body.spouse_name === "Ruth Vale", sp1.body);
  // The sentence on the profile has to be true of the paper: the printed thank-you left the name out (found on the walk).
  await q(`UPDATE donors SET address='1 Quay Street', city='Saltmarsh', state='ME', zip='04101' WHERE id='d_hf1' AND org_id=$1`, [ORG]);
  const opens = async () => String((((await api("POST", "/acknowledgments/letters/preview", tok7, { giftIds: ["g_hf1"] })).body.letters || [])[0] || {}).text || "").split("\n")[0];
  const couple = await opens();
  await q(`UPDATE donors SET spouse_name='None' WHERE id='d_hf1'`);
  const none = await opens();
  await q(`UPDATE donors SET spouse_name='Ruth Vale' WHERE id='d_hf1'`);
  await q(`INSERT INTO donors (id,org_id,name,email,deceased,created_by,created_by_name) VALUES ('d_hf1r',$1,'Ruth Vale','verity@hf1.test',true,'system:test','Test')`, [ORG]);
  const died1 = await opens();
  await q(`DELETE FROM donors WHERE id='d_hf1r' AND org_id=$1`, [ORG]);
  ok("§12 the printed letter greets them both, as the profile says", couple === "Dear Verity and Ruth,", couple);
  ok("§12 …and never \"None\", nor a spouse whose own record says they have died", none === "Dear Verity," && died1 === "Dear Verity,", { none, died1 });
  const no = await spouse("None"), gone = await spouse("Ruth Vale (deceased)"), notText = await spouse({ a: 1 }), long = await spouse("R".repeat(201));
  ok("§12 a word that is no name is refused in words", no.status === 400 && no.body.sentence === "That isn't a name to greet. Leave it empty if there is nobody.", no.body);
  ok("§12 …and so is somebody who has died", gone.status === 400 && /^Letters would greet somebody who has died\./.test(gone.body.sentence), gone.body);
  ok("§12 …and none of them, nor something that is no text or too long, changes the name", notText.status === 400 && long.status === 400 && (await onFile()) === "Ruth Vale", [notText.status, long.status]);
  const sp2 = await spouse("");
  ok("§12 a cleared name is kept as empty text, so an older file can't bring it back", sp2.status === 200 && (await onFile()) === "", await onFile());
  const fh = (await api("GET", "/donors/d_hf1/field-history?field=spouse_name", tok7)).body;
  ok("§12 History shows both changes with their values", fh.label === "Spouse or partner" && (fh.rows || []).filter(r => r.what === "Changed" && r.fromKind === "typed").map(r => `${r.old || ""}>${r.new || ""}`).join("|") === "Ruth Vale>|>Ruth Vale", fh);
  const trail = JSON.stringify(await q(`SELECT summary, changes, before_fields, after_fields FROM fin_audit_log WHERE org_id=$1`, [ORG]));
  ok("§12 …and the audit trail, which can't be erased, never holds the name", !/Ruth Vale/.test(trail), "");
  await q(`INSERT INTO donors (id,org_id,name,kind,created_by,created_by_name) VALUES ('d_hf1o',$1,'Oak Fund','organisation','system:test','Test')`, [ORG]);
  const orgSp = await spouse("Jo Oak", "d_hf1o");
  ok("§12 an organization has none", orgSp.status === 400 && (await onFile("d_hf1o")) === null, orgSp.body);
  const viewTok = await login("hf1view@t.local");
  const vw = await spouse("Someone Else", "d_hf1", viewTok);
  ok("§12 somebody who can only look can't change it", vw.status === 403 && (await onFile()) === "", vw.status);
  ok("§12 a cleared name greets one person", GR.greetingName({ name: "Verity Yarrowdale", spouse_name: "" }) === "Verity");

  // ── §1 · the rail ───────────────────────────────────────────────────────
  console.log("\n— §1 · the donor profile always has its right rail at 1440 —");
  ok("§1 CLAUDE.md carries the rule in its never-crossed list",
     /The donor profile always has the right rail, on a contrasting ground to the main column\. No build removes it\./
       .test(readSource("CLAUDE.md")));
  ok("§1 …and docs/decisions/design-system.md carries it too",
     /The donor profile always has the right rail, on a contrasting ground to the main column\. No build removes it\./
       .test(readSource("docs/decisions/design-system.md")));

  // GTM-1a A — REQUIRE_BROWSER=1 (CI) makes the same absence a failure.
  const why = browserReady();
  if (browserLegOrSkip(why, "(browser leg)")) { /* skipped */ }
  else {
    await seed();
    const login = await api("POST", "/auth/login", null, { email: "hf1prof@t.local", password: "loadtest1234" });
    ok("§1 login ok", login.status === 200, login.status);
    const { chromium } = require(path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright"));
    const srv = await frontendBase();
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.addInitScript(([t, u, o]) => {
      localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o);
    }, [login.body.token, JSON.stringify(login.body.user), JSON.stringify(login.body.org)]);
    await page.goto(`${APP}/donors/d_hf1`, { waitUntil: "domcontentloaded", timeout: 60000 });
    // FIX-48: wait for what is measured, not a fixed 2.8s. On the browser
    // shard (every browser suite at once) 2.8s was sometimes not enough, and
    // on a quick machine it was 2.8s wasted.
    await page.waitForSelector('[data-testid="dp-right-rail"]', { timeout: 30000 }).catch(() => {});
    await page.waitForSelector('[data-testid="dp-main-column"]', { timeout: 30000 }).catch(() => {});
    await page.waitForSelector('.dph-actions button', { timeout: 30000 }).catch(() => {});

    const geom = await page.evaluate(() => {
      const rail = document.querySelector('[data-testid="dp-right-rail"]');
      const main = document.querySelector('[data-testid="dp-main-column"]');
      if (!rail || !main) return { rail: !!rail, main: !!main };
      const rb = rail.getBoundingClientRect(), mb = main.getBoundingClientRect();
      return { rail: true, main: true,
        railBox: { x: rb.x, w: rb.width, h: rb.height },
        mainBox: { x: mb.x, w: mb.width, h: mb.height },
        railBg: getComputedStyle(rail).backgroundColor,
        railText: getComputedStyle(rail).color,
        mainBg: getComputedStyle(main).backgroundColor };
    });
    ok("§1 the rail is on the page", geom.rail === true, geom);
    ok("§1 the main column is on the page", geom.main === true, geom);
    if (geom.rail && geom.main) {
      ok("§1 the rail sits to the RIGHT of the main column",
         geom.railBox.x > geom.mainBox.x + geom.mainBox.w - 2, geom);
      ok("§1 …and it is a real column, not a sliver", geom.railBox.w >= 240 && geom.railBox.h >= 300, geom.railBox);
      const opaque = c => /^rgba?\((\d+),\s*(\d+),\s*(\d+)(,\s*1)?\)$/.test(c.replace(/\s*,\s*1\)$/, ", 1)"));
      ok("§1 both grounds are actually painted (neither is transparent)",
         opaque(geom.railBg) && opaque(geom.mainBg) && !/rgba\([^)]*,\s*0\)/.test(geom.railBg + geom.mainBg), geom);
      ok("§1 the rail's ground CONTRASTS with the main column's",
         geom.railBg !== geom.mainBg, { railBg: geom.railBg, mainBg: geom.mainBg });
      // PROFILE-1 — and the contrast is the approved one: the rail is INK and
      // the column is light. "Different" was true of the white-on-cream rail
      // too, and a build could satisfy it by nudging a shade; this says which
      // way round they go. The numbers come from the tokens, not from taste:
      // T.ink is #0F1A12 and the column is T.bg.
      const lum = c => { const m = c.match(/\d+/g) || [0,0,0];
        const f = v => { const x = Number(v)/255; return x <= 0.04045 ? x/12.92 : Math.pow((x+0.055)/1.055, 2.4); };
        return 0.2126*f(m[0]) + 0.7152*f(m[1]) + 0.0722*f(m[2]); };
      ok("§1 the rail is the DARK side of that contrast (ink), the column the light one",
         lum(geom.railBg) < 0.05 && lum(geom.mainBg) > 0.5, { railBg: geom.railBg, mainBg: geom.mainBg });
      ok("§1 …and the rail's own text is light enough to read on it (AA at body size)",
         geom.railText && (lum(geom.railText) + 0.05) / (lum(geom.railBg) + 0.05) >= 4.5,
         { railText: geom.railText, ratio: geom.railText ? ((lum(geom.railText)+0.05)/(lum(geom.railBg)+0.05)).toFixed(2) : null });
    }
    // The label is the button's first text node; the count badge beside it is
            // a separate element and is not part of the name.
    const tabs = await page.$$eval('.dp-tabs button', bs => bs.map(b => (b.childNodes[0] || {}).textContent.trim()));
    // PROFILE-1 (header): one row of ten tabs replaced the six and the chips.
    // PROFILE-2: seven tabs; Giving holds gifts, pledges, asks and funds, and Related is the rail's.
    // CONTACT-1: Contact after Conversations.
    ok("§1 the tabs are Activity · Giving · Conversations · Contact · Emails · Tasks · Notes · Files",
       JSON.stringify(tabs) === JSON.stringify(["Activity", "Giving", "Conversations", "Contact", "Emails", "Tasks", "Notes", "Files"]), tabs);
    // PROFILE-3: Note, Task and Atlas show their icon (and say their name to a screen reader) when the header is narrow.
    const acts = await page.$$eval('.dph-actions button', bs => bs.map(b => b.innerText.trim() || b.getAttribute("aria-label") || "").filter(Boolean));
    ok("§1 the header still carries its own buttons", acts.length >= 3, acts);

    // PROFILE-4 · A SHORT HEADER THAT SCROLLS AWAY, AND TABS THAT STAY WITH YOU.
    // Jonathan, 24 Nov: "the center white box with the name needs to be smaller
    // ... cut that white window in half ... make it so it scrolls with the rest".
    // At 1440 the header (top of the white to the tabs) is under 200px, the rail
    // is still there on its own RAIL.bg ground, and after the middle column
    // scrolls 600px the tab bar is at its top with the person's name.
    // HOW IT GOES RED ON MAIN: the header is 277px (two-row header, four tall
    // tiles), and PROFILE-3 pinned the band, the numbers and the tabs together,
    // so after 600px the tabs are still 277px down and no name sits beside them.
    const railHex = ((readSource("client/src/theme/tokens.js").match(/railGreen:\s*"(#[0-9a-fA-F]{6})"/) || [])[1] || "").toLowerCase();
    const hexRgb = h => h ? `rgb(${parseInt(h.slice(1, 3), 16)}, ${parseInt(h.slice(3, 5), 16)}, ${parseInt(h.slice(5, 7), 16)})` : null;
    ok("§P4 the rail is still RAIL.bg (T.railGreen)", /bg:\s*T\.railGreen/.test(readSource("client/src/components/ProfileRail.jsx")) && !!railHex
       && geom.rail && geom.railBg === hexRgb(railHex), { railBg: geom.railBg, want: hexRgb(railHex) });
    await page.waitForSelector('[data-testid="dp-header-figures"]', { timeout: 20000 }).catch(() => {});
    const head = await page.evaluate(() => {
      const band = document.querySelector('[data-testid="dp-band"]'), tabs = document.querySelector('[data-testid="dp-tabs"]');
      return band && tabs ? Math.round(tabs.getBoundingClientRect().top - band.getBoundingClientRect().top) : null;
    });
    ok("§P4 at 1440 the header, top of the white to the tabs, is under 200px", head !== null && head < 200, { headerPx: head });
    const mb = await page.locator('[data-testid="dp-main-column"]').boundingBox();
    await page.mouse.move(mb.x + mb.width / 2, mb.y + mb.height * 0.7);
    await page.mouse.wheel(0, 600);
    await page.waitForFunction(() => { const m = document.querySelector('[data-testid="dp-main-column"]'); return m && m.scrollTop > 0; }, null, { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(400);
    const stuck = await page.evaluate(() => {
      const m = document.querySelector('[data-testid="dp-main-column"]'), t = document.querySelector('[data-testid="dp-tabs"]');
      const nm = document.querySelector('[data-testid="dp-stuck-name"]');
      return { scrollTop: Math.round(m.scrollTop), tabsTop: Math.round(t.getBoundingClientRect().top - m.getBoundingClientRect().top),
        name: nm ? nm.innerText.replace(/\s+/g, " ").trim() : null, winY: window.scrollY,
        // PROFILE-4b: staging, Margaret Chen at 1440: the stuck name pushed Notes and Files past the row's edge.
        hidden: [...t.querySelectorAll('[role="tab"]')].filter(b => b.getBoundingClientRect().right > t.getBoundingClientRect().right + 1).map(b => b.dataset.tab) };
    });
    ok("§P4 after scrolling the middle column, the tab bar is at its top", stuck.scrollTop > 0 && Math.abs(stuck.tabsTop) <= 1 && stuck.winY === 0, stuck);
    ok("§P4 …with the person's name beside the tabs", !!stuck.name && /Verity Yarrowdale/.test(stuck.name), stuck);
    ok("§P4 …and every tab still in view beside it", Array.isArray(stuck.hidden) && stuck.hidden.length === 0, stuck);
    await page.evaluate(() => { document.querySelector('[data-testid="dp-main-column"]').scrollTop = 0; });
    await page.waitForTimeout(300);

    // FIX-45 1.5 · THE RECORD'S READ FAILS ONCE, SLOWLY. Margaret Chen's
    // profile opened on "Gifts & pledges 0" with no header figures, and only a
    // reload fixed it: a failed GET /donors/:id ended "loading" with nothing in
    // it. The first attempt here is held for 1.5s and then fails. The tab may
    // not claim 0 meanwhile, and the record recovers on its own.
    // serviceWorkers: "block", or the worker's requests never reach page.route (FIX-21).
    const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
    const p2 = await ctx2.newPage();
    await p2.addInitScript(([t, u, o]) => {
      localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o);
    }, [login.body.token, JSON.stringify(login.body.user), JSON.stringify(login.body.org)]);
    let held = 0;
    const apiBase = process.env.BASE || "http://localhost:5601";
    // PERF-4: the record is asked for inside the profile's first bundle
    // (/donors/:id/bundle?p=/donors/d_hf1…), and a second reader of it is now
    // handed that answer, so the first attempt that fails is whichever asks first.
    // PROFILE-SPEED-1: and now inside the first screen's one request
    // (/donors/:id/profile?p=/donors/d_hf1…, lib/profileReads.js).
    const isRecordRead = u => u.href.startsWith(apiBase) && (/\/donors\/d_hf1$/.test(u.pathname)
      || (/\/donors\/d_hf1\/(bundle|profile)$/.test(u.pathname) && u.searchParams.getAll("p").includes("/donors/d_hf1")));
    await p2.route(isRecordRead, async route => {
      if (route.request().method() === "GET" && held++ === 0) { await new Promise(r => setTimeout(r, 1500)); return route.abort("connectionreset"); }
      return route.continue();
    });
    await p2.goto(`${APP}/donors/d_hf1`, { waitUntil: "domcontentloaded", timeout: 60000 });
    const early = [];
    for (let i = 0; i < 8; i++) {
      early.push(await p2.locator('[data-tab-count="giving"]').first().textContent({ timeout: 150 }).catch(() => null));
      await p2.waitForTimeout(150);
    }
    ok("§1b while the record's read is out, the gifts tab shows no count rather than 0", !early.includes("0"), early);
    const settled = await p2.locator('[data-tab-count="giving"]').first().textContent({ timeout: 20000 }).catch(() => null);
    ok("§1b after a failed first read, the record recovers by itself: Giving 1", settled === "1" && held >= 2, { settled, held });
    await ctx2.close();
    // §12 FIX-316 — the name, how letters greet them, Change, and who isn't offered it.
    {
      const seen = async (t, u, id, width = 1440) => {
        const cx = await browser.newContext({ viewport: { width, height: 1000 }, serviceWorkers: "block" });
        await cx.addInitScript(([a, b, c]) => { localStorage.setItem("npe_token", a); localStorage.setItem("npe_user", b); localStorage.setItem("npe_org", c); },
          [t, JSON.stringify(u), JSON.stringify(login.body.org)]);
        const p = await cx.newPage();
        await p.goto(`${APP}/donors/${id}`, { waitUntil: "domcontentloaded", timeout: 60000 });
        await p.locator('[data-testid="dp-rail-about"]').first().waitFor({ timeout: 30000 });
        return p;
      };
      const words = async (p, id) => (await p.locator(`[data-testid="${id}"]`).first().textContent({ timeout: 10000 }).catch(() => null) || "").replace(/\s+/g, " ").trim();
      const p10 = await seen(login.body.token, login.body.user, "d_hf1");
      await p10.locator('[data-testid="dp-spouse-add"]').first().click({ timeout: 15000 }).catch(() => {});
      const box = p10.locator('[data-testid="dp-spouse-input"]').first();
      await box.fill("Ruth Vale", { timeout: 10000 }).catch(() => {});
      ok("§12 while she types, it says how letters will greet them", await words(p10, "dp-spouse-says") === "Letters will greet them as Verity and Ruth. Leave it empty to greet Verity alone.", await words(p10, "dp-spouse-says"));
      // The page reads her again after the save. That answer is held until the next name is half typed.
      let letGo; const held = new Promise(z => { letGo = z; }), hers = u => u.pathname === "/donors/d_hf1" && u.origin !== new URL(p10.url()).origin;
      await p10.route(hers, async r => { if (r.request().method() === "GET") await held; await r.continue(); });
      await box.press("Enter", { timeout: 5000 }).catch(() => {});
      ok("§12 Enter saves, and the profile shows the name and the greeting", /^Spouse or partner Ruth Vale/.test(await words(p10, "dp-spouse")) && await words(p10, "dp-spouse-greets") === "Letters greet them as Verity and Ruth."
        && (await q(`SELECT spouse_name FROM donors WHERE id='d_hf1'`))[0].spouse_name === "Ruth Vale", await words(p10, "dp-spouse"));
      await p10.locator('[data-testid="dp-spouse-change"]').first().click({ timeout: 10000 }).catch(() => {});
      await box.fill("None", { timeout: 10000 }).catch(() => {});
      const reread = p10.waitForResponse(r => hers(new URL(r.url())) && r.request().method() === "GET", { timeout: 10000 }).then(() => true, () => false);
      letGo(); const came = await reread; await p10.waitForTimeout(500);
      ok("§12 the page reading her again while a name is being typed leaves the box and the words in it", came && await box.inputValue({ timeout: 2000 }).catch(() => null) === "None", { came, box: await box.inputValue({ timeout: 500 }).catch(() => null) });
      await box.press("Enter", { timeout: 5000 }).catch(() => {});
      await p10.locator('[data-testid="dp-spouse-says"][role="alert"]').first().waitFor({ timeout: 10000 }).catch(() => {});
      ok("§12 None is refused, on the screen", await words(p10, "dp-spouse-says") === "That isn't a name to greet. Leave it empty if there is nobody.", await words(p10, "dp-spouse-says"));
      await box.press("Escape", { timeout: 5000 }).catch(() => {});
      ok("§12 Esc leaves the name as it was", /Ruth Vale/.test(await words(p10, "dp-spouse")), await words(p10, "dp-spouse"));
      await p10.context().close();
      await q(`UPDATE donors SET salutation='Dr. Yarrowdale' WHERE id='d_hf1' AND org_id=$1`, [ORG]);
      const vs = await api("POST", "/auth/login", null, { email: "hf1view@t.local", password: "loadtest1234" });
      const p11 = await seen(vs.body.token, vs.body.user, "d_hf1");
      ok("§12 somebody who can only look sees the name, no Change, and the saved greeting when there is one", /Ruth Vale/.test(await words(p11, "dp-spouse"))
        && await words(p11, "dp-spouse-greets") === "Letters greet them as Dr. Yarrowdale." && await p11.locator('[data-testid="dp-spouse-change"]').count() === 0, await words(p11, "dp-spouse"));
      await p11.context().close();
      await q(`UPDATE donors SET spouse_name='' WHERE id='d_hf1' AND org_id=$1`, [ORG]);
      await q(`INSERT INTO donors (id,org_id,name,created_by,created_by_name) VALUES ('d_hf1s',$1,'Sam Yarrowdale','system:test','Test')`, [ORG]);
      await q(`INSERT INTO donor_relationships (id,org_id,donor_id_a,donor_id_b,relationship_type,created_by,created_by_name) VALUES ('dr_hf1',$1,'d_hf1','d_hf1s','spouse','system:test','Test')`, [ORG]);
      const p12 = await seen(login.body.token, login.body.user, "d_hf1", 390);
      await p12.waitForTimeout(1500);
      ok("§12 with a spouse already linked, nothing asks for one", await p12.locator('[data-testid="dp-rail-about"]').count() > 0 && await p12.locator('[data-testid="dp-spouse-add"]').count() === 0);
      await p12.context().close();
    }
    // §8 FIX-45 — donor search filters as you type. The server's answer is
    // held back three seconds here (a slow day on prod), and the list must
    // still narrow within a second of typing: before, nothing moved until the
    // server answered, which read as "it only filters on Enter".
    await q(`INSERT INTO donors (id,org_id,name,email,stage,total_giving,gift_count,created_by,created_by_name)
             VALUES ('d_hf1b',$1,'Quillon Ashgrove','quillon@hf1.test','cultivate',250,1,'system:test','Test')
             ON CONFLICT (id) DO NOTHING`, [ORG]);
    // Its own context with the service worker blocked: the worker answers
    // fetches itself, and a route on the page never sees them (FIX-21).
    const ctx8 = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
    await ctx8.addInitScript(([t, u, o]) => {
      localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o);
    }, [login.body.token, JSON.stringify(login.body.user), JSON.stringify(login.body.org)]);
    const page8 = await ctx8.newPage();
    let held8 = 0;
    await page8.route(/\/donors\?.*search=/, async route => { held8++; await new Promise(r => setTimeout(r, 3000)); await route.continue().catch(() => {}); });
    await page8.goto(`${APP}/donors`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page8.waitForFunction(() => document.body.innerText.includes("Quillon Ashgrove") && document.body.innerText.includes("Verity Yarrowdale"), null, { timeout: 15000 }).catch(() => {});
    const before = await page8.evaluate(() => ({ ash: document.body.innerText.includes("Quillon Ashgrove"), yar: document.body.innerText.includes("Verity Yarrowdale") }));
    ok("§8 both donors are listed before she types", before.ash && before.yar, before);
    await page8.locator("input.donors-search").first().pressSequentially("Yarrow", { delay: 0 });
    // Within 1.5s of typing, while the server's answer is held for 3s.
    await page8.waitForFunction(() => !document.body.innerText.includes("Quillon Ashgrove") && document.body.innerText.includes("Verity Yarrowdale"), null, { timeout: 1500 }).catch(() => {});
    const shown = await page8.evaluate(() => ({ ash: document.body.innerText.includes("Quillon Ashgrove"), yar: document.body.innerText.includes("Verity Yarrowdale") }));
    ok("§8 the list narrows as she types, before the server answers", shown.yar && !shown.ash, shown);
    await page8.waitForResponse(r => /\/donors\?.*search=/.test(r.url()), { timeout: 20000 }).catch(() => {});
    await page8.waitForTimeout(300);
    const settled8 = await page8.evaluate(() => ({ ash: document.body.innerText.includes("Quillon Ashgrove"), yar: document.body.innerText.includes("Verity Yarrowdale") }));
    ok("§8 …and the server's answer agrees when it lands", settled8.yar && !settled8.ash, settled8);
    ok("§8 the search request really was held back (the test can see it)", held8 > 0, held8);
    await ctx8.close();
    // §9 FIX-46 — A LIST'S TOTALS ARE TODAY'S. Re-engage (with Team and the
    // map) drew from a whole-org list held for the browser session, so a gift
    // logged anywhere else left it saying "$0, no gift on file" beside a
    // profile that said $1,500. Here the gift lands while Re-engage is open
    // (a check confirmed in another tab, a Stripe gift); she leaves Donors and
    // comes back, and the row must carry the gift.
    // POLISH-4: Re-engage is the lapse rule only (shared/numbers/lapse.js), so
    // she is on it because she gave once, long ago, not because of a stored stage.
    await q(`INSERT INTO donors (id,org_id,name,email,stage,total_giving,gift_count,last_gift_date,last_gift_amount,created_by,created_by_name)
             VALUES ('d_hf1c',$1,'Odalys Fenwright','odalys@hf1.test','lapsed',200,1,$2,200,'system:test','Test')
             ON CONFLICT (id) DO NOTHING`, [ORG, civilPlusDays(-800)]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,fund_id,created_by,created_by_name) VALUES ('g_hf1c0',$1,'d_hf1c',200,$2,$3,'system:test','Test')
             ON CONFLICT (id) DO NOTHING`, [ORG, civilPlusDays(-800), `ff_${ORG}`]);
    const ctx9 = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
    await ctx9.addInitScript(([t, u, o]) => {
      localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o);
    }, [login.body.token, JSON.stringify(login.body.user), JSON.stringify(login.body.org)]);
    const page9 = await ctx9.newPage();
    const odalys = () => page9.evaluate(() => {
      const el = [...document.querySelectorAll("*")].find(e => e.children.length === 0 && e.textContent.trim() === "Odalys Fenwright");
      let r = el; for (let i = 0; i < 8 && r; i++) { r = r.parentElement; if (r && r.classList.contains("reEngage-row")) break; }
      return r ? r.innerText.replace(/\s+/g, " ") : null;
    });
    const reengage = async () => {
      await M.openList(page9, "reengage");
      await page9.waitForFunction(() => document.body.innerText.includes("Odalys Fenwright"), null, { timeout: 15000 }).catch(() => {});
    };
    await page9.goto(`${APP}/donors`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page9.waitForSelector("input.donors-search", { timeout: 20000 }).catch(() => {});
    await reengage();
    const row0 = await odalys();
    ok("§9 before the gift, Re-engage says her one old gift ($200)", !!row0 && /\$200\b/.test(row0), row0);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,fund_id,created_by,created_by_name) VALUES ('g_hf1c',$1,'d_hf1c',1500,$2,$3,'system:test','Test')`,
      [ORG, civilPlusDays(-400), `ff_${ORG}`]);
    await q(`UPDATE donors SET total_giving=1700, gift_count=2, last_gift_date=$2, last_gift_amount=1500 WHERE id='d_hf1c' AND org_id=$1`, [ORG, civilPlusDays(-400)]);
    await page9.locator('[data-nav-id="dashboard"]:visible').first().click();
    await page9.waitForFunction(() => !document.querySelector("input.donors-search"), null, { timeout: 15000 }).catch(() => {});
    await page9.locator('[data-nav-id="donors"]:visible').first().click();
    await page9.waitForSelector("input.donors-search", { timeout: 20000 }).catch(() => {});
    await reengage();
    await page9.waitForFunction(() => {
      const el = [...document.querySelectorAll(".reEngage-row")].find(r => r.innerText.includes("Odalys Fenwright"));
      return el && /\$1,700/.test(el.innerText);
    }, null, { timeout: 15000 }).catch(() => {});
    const row1 = await odalys();
    ok("§9 back on Re-engage, the row carries the gift the profile shows ($1,700), not the $200 it held", !!row1 && /\$1,700/.test(row1) && !/\$200\b/.test(row1), row1);
    await ctx9.close();
    // §10 CONTACT-1 item 1 — THE CONTACT SECTION IS THERE FOR EVERYONE WITH A
    // WAY TO REACH THEM. A pilot customer: "about halfway down, it has contact...
    // I'm not even seeing it on some of these." It was drawn only from email,
    // phone, a contact person or the rail read's address, so (a) a person with
    // just an address lost it whenever the rail read had not answered or had
    // failed, (b) a person whose import filled only mobile / the second email
    // never had it, and (c) a person with nothing showed nothing.
    // HOW IT GOES RED ON MAIN: (a) and (b) find no dp-rail-contact; (c) finds
    // no "No contact details yet". Planted: main's RailAbout.jsx in a rebuilt
    // dist, all three red.
    await q(`INSERT INTO donors (id,org_id,name,address,city,state,zip,created_by,created_by_name) VALUES
               ('d_hf1_addr',$1,'Brannoch Tidewell','14 Tern Lane','Bath','ME','04530','system:test','Test'),
               ('d_hf1_mob',$1,'Ysolde Carraway',NULL,NULL,NULL,NULL,'system:test','Test'),
               ('d_hf1_none',$1,'Orrin Pellbrook',NULL,NULL,NULL,NULL,'system:test','Test')
             ON CONFLICT (id) DO NOTHING`, [ORG]);
    await q(`UPDATE donors SET mobile='(207) 555-0142', email2='ysolde@hf1.test' WHERE id='d_hf1_mob' AND org_id=$1`, [ORG]);
    // §10d SENDS-3 item 8: a phone marked wrong. adaptDonor dropped phone_unreachable, so the rail's
    // "Marked wrong. Never dialed or texted from Steward." line under the number never drew.
    // HOW IT GOES RED ON MAIN: main's api.js adaptDonor (no phone_unreachable) in a rebuilt dist.
    await q(`INSERT INTO donors (id,org_id,name,phone,phone_unreachable,phone_unreachable_reason,created_by,created_by_name)
             VALUES ('d_hf1_badph',$1,'Wendeline Strake','(207) 555-0177',true,'Marked wrong in the donor file','system:test','Test') ON CONFLICT (id) DO NOTHING`, [ORG]);
    const ctx10 = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
    await ctx10.addInitScript(([t, u, o]) => {
      localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o);
    }, [login.body.token, JSON.stringify(login.body.user), JSON.stringify(login.body.org)]);
    const p10 = await ctx10.newPage();
    // (a) the rail read fails: it is taken out of the first-screen bundle and
    // its own request is refused, so only the person's own record is there.
    let railRefused = 0;
    await p10.route(u => u.href.startsWith(apiBase) && /\/donors\/d_hf1_addr\/(bundle|profile)$/.test(u.pathname), route => {
      const u = new URL(route.request().url());
      const keep = u.searchParams.getAll("p").filter(p => !/\/rail$/.test(p));
      u.searchParams.delete("p"); keep.forEach(p => u.searchParams.append("p", p));
      return route.continue({ url: u.href });
    });
    await p10.route(u => u.href.startsWith(apiBase) && /\/donors\/d_hf1_addr\/rail$/.test(u.pathname), route => { railRefused++; return route.abort("connectionreset"); });
    const contactOf = async id => {
      await p10.goto(`${APP}/donors/${id}`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await p10.waitForSelector('[data-testid="dp-rail-about"]', { timeout: 30000 }).catch(() => {});
      await p10.waitForSelector('[data-testid="dp-rail-contact"]', { timeout: 8000 }).catch(() => {});
      return p10.evaluate(() => { const c = document.querySelector('[data-testid="dp-rail-contact"]'); return c ? c.innerText.replace(/\s+/g, " ") : null; });
    };
    const addr = await contactOf("d_hf1_addr");
    ok("§10a an address and nothing else, with the rail read failed: Contact shows the address", !!addr && /14 Tern Lane, Bath, ME 04530/.test(addr) && railRefused > 0, { addr, railRefused });
    const mob = await contactOf("d_hf1_mob");
    ok("§10b only a mobile and a second email from an import: Contact shows both", !!mob && /\(207\) 555-0142/.test(mob) && /ysolde@hf1\.test/.test(mob), mob);
    const badPh = await contactOf("d_hf1_badph");
    ok("§10d a phone marked wrong says so under the number on the rail", !!badPh && /\(207\) 555-0177/.test(badPh) && /Marked wrong\. Never dialed or texted from Steward\./.test(badPh), badPh);
    const none = await contactOf("d_hf1_none");
    ok("§10c nothing to reach them by: Contact says \"No contact details yet\" with Add", !!none && /No contact details yet/.test(none) && await p10.locator('[data-testid="dp-contact-add"]:visible').count() >= 1, none);
    const dlg = p10.getByRole("dialog", { name: "Edit donor profile" });
    const shutBefore = await dlg.count() === 0;
    await p10.locator('[data-testid="dp-contact-add"]:visible').first().click().catch(() => {});
    const edit = await dlg.waitFor({ state: "visible", timeout: 8000 }).then(() => true).catch(() => false);
    ok("§10c …and Add opens the Edit record dialog", shutBefore && edit, { shutBefore, edit });
    // §11 CONTACT-1 item 3 — THE CONTACT TAB. The address an invoice needs,
    // without Edit: the envelope's block, and Copy address puts exactly that on
    // the clipboard. With nothing on file it says so, and Edit opens the dialog.
    // HOW IT GOES RED ON MAIN: there is no Contact tab to press.
    await ctx10.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(APP).origin }).catch(() => {});
    const contactTab = async id => {
      await p10.goto(`${APP}/donors/${id}`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await p10.waitForSelector('[data-testid="dp-tabs"] [data-tab="contact"]', { timeout: 30000 }).catch(() => {});
      await p10.locator('[data-testid="dp-tabs"] [data-tab="contact"]').first().click().catch(() => {});
      await p10.waitForSelector('[data-testid="dp-tab-contact"]', { timeout: 8000 }).catch(() => {});
      return p10.evaluate(() => { const c = document.querySelector('[data-testid="dp-tab-contact"]'); return c ? c.innerText : null; });
    };
    const want = "Brannoch Tidewell\n14 Tern Lane\nBath, ME 04530";
    await contactTab("d_hf1_addr");
    const block11 = await p10.locator('[data-testid="dp-contact-tab-block"]').innerText({ timeout: 3000 }).catch(() => null);
    await p10.locator('[data-testid="dp-contact-copy-address"]').click({ timeout: 3000 }).catch(() => {});
    await p10.waitForTimeout(300);
    const clip = await p10.evaluate(() => navigator.clipboard.readText()).catch(e => "unreadable: " + e.message);
    ok("§11a the Contact tab shows the mailing block, and Copy address copies exactly it", block11 === want && clip === want, { block11, clip });
    const nothing = await contactTab("d_hf1_none");
    ok("§11b nothing on file: the tab says No address on file and None on file", !!nothing && /No address on file/.test(nothing) && /None on file/.test(nothing), nothing);
    const shut11 = await dlg.count() === 0;
    await p10.locator('[data-testid="dp-contact-tab-edit"]').click({ timeout: 3000 }).catch(() => {});
    const edit11 = await dlg.waitFor({ state: "visible", timeout: 8000 }).then(() => true).catch(() => false);
    ok("§11b …and Edit opens the Edit record dialog", shut11 && edit11, { shut11, edit11 });
    await ctx10.close();
    await browser.close();
    if (srv) srv.close();
  }

  await closeDb();
  summary("hotfix1-profile");
})().catch(e => { console.error(e); process.exit(1); });
