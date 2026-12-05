// tests/atlas16-every-path.test.js · ATLAS-16. EVERY ATLAS ANSWER READS THE APP'S OWN QUEUES, IN EVERY PHRASING AND
// EVERY MODE.
//
// Invariant: for any question about a count, a queue, a goal or a year, Atlas returns the figure the matching screen
// shows, whether AI is on or off and however the question is worded.
//
// Reproduced on staging (a353a9b, the walk org, as the walker) before the fix: "How many tasks are overdue?" 75 (the
// Tasks page), "How many tasks are overdue for me?" 109; "How many thank-yous are waiting?" 279 against
// Acknowledgments' 210; "How many people gave in 2025 but not in 2026?" 2 (calendar years, unsaid) against
// LYBUNT's 11; "What percent of the goal have we raised?" can't answer; "Tell me about Fenwick Holdings" not found;
// "How many gifts was that?" after November, this fiscal year's 241. The wordings that slipped past screenCount.js
// went to POST /ask, whose plan counted its own way: the query plan with AI on, the catalog with AI off.
//
// Here, on an org of its own shaped like the walk org (made-up people, fiscal year from July):
//   §1  AI off: each family in three wordings, fresh and as a follow-up, as the admin and as the officer, equals
//       the screen's own route.
//   §2  AI on (a loopback stand-in model that plans the way the 109 was planned): the same, through the plan;
//       a count no screen holds is refused in one sentence; LYBUNT asked by calendar years answers the fiscal
//       list first and says so.
//   §3  Recurring: offline plans count in Atlas and in Your Data's recurring.csv, and "Change this month" moves
//       when one starts.
//   §4  Names and follow-ups: the short form of an organisation's name; "how many gifts was that?" keeps the
//       answer's period.
//   §5  ATLAS-17 items 3, 4 and 6: drafts ready are the drafts listed (one draft can thank two gifts), recurring revenue
//       each month is the Recurring page's, a fiscal year's gifts listed foot to its total (a refund listed) and never
//       pass the lifetime, a follow-up after one person's total is about that person (Atlas and Ask find the same
//       record), and "What changed this week?" is each kind's figure.
// Planted defects (each turns a section red): the plan bridge off (routes/atlas.js PB.stepOf returning null) is
// §2's 109; a calendar-year LYBUNT (populationAsk TWO_YEARS removed) is §1's LYBUNT; recurring.csv from the card
// table alone is §3's 0 rows. Sends nothing; the stand-in listens on loopback.
"use strict";
const http = require("http");
const net = require("net");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { spawn, execFileSync } = require("child_process");
const bcrypt = require("bcryptjs");
const { BASE, ok, summary, q, closeDb, api, login } = require("./helpers");
const CLOCK = require("./clock");

const ORG = "org_atlas16";
const PASSWORD = "loadtest1234";
const ADMIN = "atlas16-admin@fixture.test", OFFICER = "atlas16-officer@fixture.test";
const usd = c => "$" + (Math.round(c) / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const centsIn = s => { const m = /\$([\d,]+(?:\.\d{2})?)/.exec(String(s || "")); return m ? Math.round(Number(m[1].replace(/,/g, "")) * 100) : null; };   // ATLAS-17
const nIn = (line, re) => { const m = re.exec(String(line || "")); return m ? Number(m[1].replace(/,/g, "")) : null; };
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function ask(tok, text, followsId, base = BASE) {
  const r = await fetch(base + "/atlas", { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: JSON.stringify({ text, ...(followsId ? { followsId } : {}) }) });
  const b = await r.json().catch(() => ({}));
  const req = b.request || {};
  return { id: req.id, ai: req.ai, lines: (req.lines || []).map(l => String(l.line || "")), raw: req };
}

// ── THE FIXTURE ────────────────────────────────────────────────────────────
async function seed() {
  const today = CLOCK.civilDay();
  const tables = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 4; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,vocabulary_json,created_at)
           VALUES ($1,'Atlas Sixteen Walk (test)','atlas16-walk',1,'active','team','America/New_York',$2, NOW() - INTERVAL '3 years')`,
    [ORG, JSON.stringify({ fiscal_year_start_month: 7 })]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_a16_admin',$1,$2,$3,'Wren Walker','admin'),('u_a16_off',$1,$4,$3,'Odile Officer','staff')`,
    [ORG, ADMIN, bcrypt.hashSync(PASSWORD, 4), OFFICER]);
  const tok = await login(ADMIN, PASSWORD), off = await login(OFFICER, PASSWORD);
  const person = async (name, extra = {}) => {
    const r = await api("POST", "/donors", tok, { name, email: `${name.toLowerCase().replace(/[^a-z]+/g, ".").replace(/^\.+|\.+$/g, "")}@fixture.invalid`, ...extra });
    const id = r.body && (r.body.id || (r.body.donor && r.body.donor.id));
    if (!id) throw new Error("person not made: " + JSON.stringify(r.body).slice(0, 200));
    return id;
  };
  const give = async (donorId, amount, date) => {
    const r = await api("POST", `/donors/${donorId}/gifts`, tok, { type: "one-time", amount, date, method: "check" });
    const g = r.body && (r.body.gift || r.body);
    if (!g || !g.id) throw new Error("gift not recorded: " + JSON.stringify(r.body).slice(0, 200));
    return g.id;
  };
  // The fiscal years (July to June): this one and the last, by the org's own rule.
  const FY = require("../shared/numbers/fiscalYear");
  const cur0 = FY.fiscalYear({ timezone: "America/New_York", vocabulary_json: JSON.stringify({ fiscal_year_start_month: 7 }) }, 0), cur = { from: cur0.start };
  const inLastFy = d => d >= `${Number(cur.from.slice(0, 4)) - 1}${cur.from.slice(4)}` && d < cur.from;
  // People: LYBUNT is Ansel and Bettina (gave last fiscal year, not this one); Cosima gave both years.
  const P = {};
  for (const nm of ["Ansel Quillfeather", "Bettina Marrowby", "Cosima Thistlewood", "Dorian Hapsworth", "Euphemia Brackwater", "Ferdinand Gloam"]) P[nm.split(" ")[0]] = await person(nm);
  P.Fenwick = await person("Fenwick Holdings, Inc.", { kind: "organization" });
  // The org started with Steward long before these gifts (the walk org's shape), so this year's wait for thanks.
  await q(`UPDATE donors SET created_at = NOW() - INTERVAL '3 years' WHERE org_id=$1`, [ORG]);
  const lastFyDay = (() => { for (let k = 200; k < 560; k += 7) { const d = CLOCK.dayOffset(-k); if (inLastFy(d)) return d; } throw new Error("no day in last FY"); })();
  await give(P.Ansel, 150, lastFyDay);
  await give(P.Bettina, 90, lastFyDay);
  await give(P.Cosima, 60, lastFyDay);
  // This fiscal year: the unthanked queue (some thanked, one on a person then deleted), and a month to total.
  const nov = `${today.slice(0, 4)}-11-${today.slice(5, 7) === "11" ? "02" : "12"}`;
  const novDay = nov <= today && nov >= cur.from ? nov : CLOCK.dayOffset(-3);
  const giftsNov = [];
  giftsNov.push(await give(P.Cosima, 40, novDay));
  giftsNov.push(await give(P.Dorian, 25.5, novDay));
  giftsNov.push(await give(P.Euphemia, 120, novDay));
  const recent = CLOCK.dayOffset(-1);
  const gF = await give(P.Ferdinand, 35, recent);
  await give(P.Fenwick, 500, recent);
  // One gift thanked (it leaves the queue); one person deleted (their gift waits for no thanks, the query counted it).
  await q(`UPDATE gifts SET thanked_at=NOW() WHERE id=$1 AND org_id=$2`, [gF, ORG]);
  const gone = await person("Gideon Vanishwell");
  await give(gone, 80, recent);
  await api("DELETE", `/donors/${gone}`, tok);
  // Tasks: four overdue (two mine, one nobody's, one the officer's), one on the deleted person, one due later.
  const task = async (title, due, extra = {}) => { const r = await api("POST", "/tasks", tok, { title, due, type: "call", ...extra }); if (!(r.body && (r.body.id || (r.body.task && r.body.task.id)))) throw new Error("task: " + JSON.stringify(r.body).slice(0, 200)); return r.body.id || r.body.task.id; };
  await task("Call Ansel", CLOCK.dayOffset(-5), { donorId: P.Ansel });
  await task("Call Bettina", CLOCK.dayOffset(-3), { donorId: P.Bettina });
  const tNobody = await task("Write the board note", CLOCK.dayOffset(-2));
  await q(`UPDATE tasks SET assigned_to=NULL, assigned_to_name=NULL WHERE id=$1 AND org_id=$2`, [tNobody, ORG]);
  await task("Visit Cosima", CLOCK.dayOffset(-4), { donorId: P.Cosima, assignedTo: "u_a16_off" });
  const tGone = await task("Call Gideon", CLOCK.dayOffset(-6));
  await q(`UPDATE tasks SET donor_id=$1 WHERE id=$2 AND org_id=$3`, [gone, tGone, ORG]);
  await task("Plan spring", CLOCK.dayOffset(9));
  // Goals: Year-end with a goal, and a year-end email with none (the two names the fleet's org has).
  await q(`INSERT INTO campaigns (id,org_id,name,type,status,goal_amount,start_date,end_date) VALUES
             ('cmp_a16_ye',$1,'Year-end ${today.slice(0, 4)}','appeal','active',6000,$2::date,$3::date),
             ('cmp_a16_yemail',$1,'Year-end appeal','appeal','draft',NULL,NULL,NULL)`, [ORG, CLOCK.dayOffset(-25), CLOCK.dayOffset(27)]);
  await q(`UPDATE gifts SET campaign_id='cmp_a16_ye' WHERE org_id=$1 AND id = ANY($2::text[])`, [ORG, giftsNov.slice(1)]);
  // Recurring: offline plans only (the walk org's shape): one running $20 a month, one cancelled.
  const pl = await api("POST", `/donors/${P.Dorian}/offline-plans`, tok, { amount: 20, frequency: "monthly", startDate: CLOCK.dayOffset(-60), method: "check" });
  const pl2 = await api("POST", `/donors/${P.Euphemia}/offline-plans`, tok, { amount: 15, frequency: "monthly", startDate: CLOCK.dayOffset(-90), method: "cash" });
  await api("POST", `/offline-plans/${pl2.body && pl2.body.id}/cancel`, tok, { confirmed: true });
  // Created a month and more ago, so this month's change starts at none (a new plan below moves it).
  await q(`UPDATE offline_recurring_plans SET created_at = NOW() - INTERVAL '70 days', canceled_at = CASE WHEN canceled_at IS NULL THEN NULL ELSE NOW() - INTERVAL '40 days' END WHERE org_id=$1`, [ORG]);
  if (!(pl.body && pl.body.id)) throw new Error("offline plan: " + JSON.stringify(pl.body).slice(0, 200));
  return { tok, off, P, novDay, today };
}

// The screens' own figures, read as the person asking.
async function screens(tok) {
  const [tm, ta, ack, ppl, rec, ly, goal] = await Promise.all([
    api("GET", "/tasks/counts?scope=mine", tok), api("GET", "/tasks/counts?scope=all", tok), api("GET", "/acknowledgments/backlog", tok),
    api("GET", "/donors?roleCounts=1&limit=1", tok), api("GET", "/recurring/movement", tok), api("GET", "/reports/lybunt", tok), api("GET", "/home/annual-goal", tok)]);
  return { mine: tm.body, all: ta.body, waiting: ack.body && ack.body.waiting, roles: ppl.body && ppl.body.roleCounts,
    recurring: rec.body && rec.body.headline, movement: rec.body, lybunt: ly.body && ly.body.rows ? ly.body.rows.length : null, goal: goal.body };
}

// The families, each in three wordings, with the figure its screen shows and how to read Atlas's.
function families(S) {
  return [
    { name: "tasks overdue", want: S.mine.overdue, re: /^([\d,]+) tasks? (?:is|are) overdue/, words: ["How many tasks are overdue?", "How many tasks are overdue for me?", "how many of my tasks are overdue"] },
    { name: "thank-yous waiting", want: S.waiting.n, re: /^([\d,]+) gifts? \(/, words: ["How many gifts are unthanked?", "How many thank-yous are waiting?", "How many gifts haven't been acknowledged?"] },
    { name: "donors", want: S.roles.donors, re: /^([\d,]+) (?:person is|people are) on the Donors tab/, words: ["How many donors do we have?", "How many donors?", "Number of donors"] },
    { name: "recurring plans", want: S.recurring.plans, re: /^([\d,]+) plans? running/, words: ["How many recurring gifts do we have?", "How many recurring plans are there?", "How much do recurring gifts bring in a month?"] },
    { name: "lapsed is LYBUNT", want: S.lybunt, re: /^Lapsed, the way the Fundraising page and Reports count it, is LYBUNT\. ([\d,]+) (?:person is|people are) LYBUNT/, words: ["How many lapsed donors do we have?", "How many donors have lapsed this year?", "Who stopped giving?"] },
    { name: "LYBUNT", want: S.lybunt, re: /^([\d,]+) (?:person is|people are) LYBUNT/, words: ["How many LYBUNT donors do we have?", "Who gave last year but not this year?", "How many donors gave last year but haven't given this year?"] },
  ];
}

(async () => {
  console.log("ATLAS-16: every Atlas answer reads the app's own queues, in every phrasing and every mode\n");
  const F = await seed();
  const S = await screens(F.tok);
  ok("the fixture has a deleted person's overdue task and gift, so a count of its own differs from the screen", S.all.overdue === 4 && S.mine.overdue === 3 && S.waiting.n >= 1, { mine: S.mine, all: S.all, waiting: S.waiting });

  // ── §1 AI off: three wordings, fresh and as a follow-up ─────────────────
  // A follow-up here comes after an answer with no period of its own (a period answer's "how many donors?" is that
  // period's givers: §4).
  const opener = await ask(F.tok, "How many contacts do we have?");
  ok("§1 the stack reads with AI off (no model here)", opener.ai === "off", opener.ai);
  const fam = families(S);
  const bad = [];
  for (const f of fam) for (const w of f.words) for (const fu of [null, opener.id]) {
    const r = await ask(F.tok, w, fu);
    const got = nIn(r.lines[0], f.re);
    if (got !== f.want) bad.push(`${f.name} "${w}"${fu ? " (follow-up)" : ""}: said ${got} want ${f.want} — ${r.lines[0]}`);
  }
  ok(`§1 ${fam.length} families × 3 wordings × fresh and follow-up, AI off: every figure is its screen's`, bad.length === 0, bad.slice(0, 5));
  // The officer's tasks are her own Mine, and the line says so.
  const om = (await api("GET", "/tasks/counts?scope=mine", F.off)).body;
  const ob = [];
  for (const w of ["How many tasks are overdue?", "How many tasks are overdue for me?", "Overdue tasks?"]) {
    const r = await ask(F.off, w);
    if (nIn(r.lines[0], /^([\d,]+) tasks? (?:is|are) overdue/) !== om.overdue || !/your own, the Mine count on the Tasks page/.test(r.lines[0])) ob.push(`${w}: ${r.lines[0]}`);
  }
  ok(`§1 as the officer, three wordings: her own Mine count (${om.overdue}), said as hers`, om.overdue === 1 && ob.length === 0, ob);
  // Drafts are their own figure.
  const dr = await ask(F.tok, "How many thank-you drafts are waiting?");
  ok("§1 thank-you drafts asked for are their own figure, beside the queue's", nIn(dr.lines[0], /^([\d,]+) thank-you drafts? (?:is|are) ready/) === (S.waiting.ready || 0) && dr.lines[0].includes(usd(S.waiting.cents)), dr.lines);   // ATLAS-17: the drafts listed, not the gifts in them
  // Every LYBUNT and lapsed answer says its period in words.
  const lyl = (await ask(F.tok, "How many lapsed donors do we have?")).lines[0] || "";
  ok("§1 lapsed says its fiscal year in words (July to June), and names the rolling list apart", /fiscal year \d{4}–\d{2}, July to June/.test(lyl) && /The Donors list's Lapsed filter is a different list/.test(lyl), lyl);
  // LYBUNT asked by calendar years: the fiscal list first, said so, then the calendar years, said so.
  const cy = Number(F.today.slice(0, 4));
  const two = await ask(F.tok, `How many people gave in ${cy - 1} but not in ${cy}?`);
  ok("§1 \"gave in <last year> but not in <this year>\": the screen's fiscal LYBUNT first, saying it is not a calendar year",
    nIn(two.lines[0], /^You named calendar years\.[^.]*\. ([\d,]+) (?:person is|people are) LYBUNT/) === S.lybunt && /calendar year/.test(two.lines[1] || ""), two.lines);
  // Goals: left, how close, percent, on the Year-end goal; each from Home's goal card.
  const ye = ((S.goal && S.goal.running) || []).find(g => /^Year-end \d{4}$/.test(g.name));
  const gbad = [];
  for (const w of ["How much is left on the year-end goal?", "How close are we to the year-end goal?", "What percent of the year-end goal have we raised?"]) {
    const t0 = performance.now(), r = await ask(F.tok, w), line = r.lines[0] || "";
    if (!ye || !line.includes(usd(ye.raisedCents)) || !line.includes(usd(ye.goalCents)) || !line.includes(usd(ye.goalCents - ye.raisedCents) + " left") || !/\(\d+(?:\.\d+)?%\)/.test(line) || performance.now() - t0 > 10000) gbad.push(`${w}: ${line}`);
  }
  ok("§1 the year-end goal in three wordings: raised, the goal, what is left and the percent, Home's card", !!ye && gbad.length === 0, { ye, gbad });

  // ── §3 Recurring: offline plans, the export, Change this month ─────────
  ok("§3 the Recurring page counts the offline plan: 1 plan, $20 a month", S.recurring.plans === 1 && S.recurring.monthlyCents === 2000, S.recurring);
  const exp = await fetch(BASE + "/org/export/csv", { headers: { authorization: `Bearer ${F.tok}` } });
  const zip = path.join(os.tmpdir(), `atlas16-${process.pid}.zip`);
  fs.writeFileSync(zip, Buffer.from(await exp.arrayBuffer()));
  let csv = "";
  try { csv = execFileSync("unzip", ["-p", zip, "recurring.csv"]).toString("utf8"); } catch (e) { csv = ""; } finally { fs.rmSync(zip, { force: true }); }
  const csvRows = csv.replace(/^﻿/, "").trim().split(/\r?\n/).slice(1).filter(Boolean);
  ok("§3 Your Data's recurring.csv lists both offline plans (running and cancelled), each saying it is offline", exp.status === 200 && csvRows.length === 2 && csvRows.every(l => /Offline, recorded by staff/.test(l)), { status: exp.status, csv: csv.slice(0, 400) });
  const before = S.movement.waterfall;
  const np = await api("POST", `/donors/${F.P.Ferdinand}/offline-plans`, F.tok, { amount: 25, frequency: "monthly", startDate: F.today, method: "check" });
  const after = (await api("GET", "/recurring/movement", F.tok)).body;
  ok("§3 a $25/mo offline plan moves MRR $20 to $45 and Change this month: New +1, Net +$25",
    np.status === 201 && after.mrr === 45 && after.waterfall.new.count === before.new.count + 1 && Math.round((after.waterfall.net - before.net) * 100) === 2500, { before, after: after.waterfall, mrr: after.mrr });
  const rr = await ask(F.tok, "How many recurring gifts do we have?");
  ok("§3 and Atlas says 2 plans, $45 a month, the page's figure", /^2 plans running, \$45 a month/.test(rr.lines[0] || ""), rr.lines);

  // ── §4 Names and follow-ups ────────────────────────────────────────────
  const fh = await ask(F.tok, "Tell me about Fenwick Holdings");
  ok("§4 \"Tell me about Fenwick Holdings\" briefs Fenwick Holdings, Inc.", fh.raw.lines && fh.raw.lines.some(l => l.kind !== "not_found") && /Fenwick Holdings, Inc\./.test(fh.lines.join(" ")), fh.lines);
  await api("POST", "/donors", F.tok, { name: "Fenwick Holdings LLC", kind: "organization", email: "fenwick.llc@fixture.invalid" });
  const fh2 = await ask(F.tok, "Tell me about Fenwick Holdings");
  ok("§4 with two that read the same, both are offered, never one picked", (fh2.raw.questions || []).length === 1 || /Fenwick Holdings LLC/.test(JSON.stringify(fh2.raw)), fh2.raw);
  const novWant = (await q(`SELECT COUNT(*)::int n FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id WHERE g.org_id=$1 AND LEFT(g.date,10) >= $2 AND LEFT(g.date,10) <= $3 AND d.deleted_at IS NULL AND g.amount > 0`,
    [ORG, `${F.novDay.slice(0, 7)}-01`, `${F.novDay.slice(0, 7)}-31`]))[0].n;
  const t1 = await ask(F.tok, `How much did we raise in ${["January","February","March","April","May","June","July","August","September","October","November","December"][Number(F.novDay.slice(5, 7)) - 1]} ${F.novDay.slice(0, 4)}?`);
  const t2 = await ask(F.tok, "How many gifts was that?", t1.id);
  ok("§4 \"How many gifts was that?\" after a month's total counts that month's gifts and says the period", nIn(t2.lines[0], /^([\d,]+) gifts? made up/) === novWant && /the same period/.test(t2.lines[0] || ""), { want: novWant, t1: t1.lines, t2: t2.lines });
  const t3 = await ask(F.tok, "List them", t1.id);
  ok("§4 \"List them\" after it lists that period's givers and says the period", /^Behind that \$/.test(t3.lines[0] || "") && /The period is my last answer's/.test(t3.lines[0] || ""), t3.lines);

  // ── §5 ATLAS-17 items 3, 4 and 6 ───────────────────────────────────────
  {
    // Item 3: two gifts on one day from one person are one draft; drafts ready are the drafts listed on Acknowledgments.
    const Hx = await api("POST", "/donors", F.tok, { name: "Hesper Coldharbour", email: "hesper.coldharbour@fixture.invalid" });
    const hid = Hx.body.id || Hx.body.donor.id;
    for (const amt of [30, 45]) await api("POST", `/donors/${hid}/gifts`, F.tok, { type: "one-time", amount: amt, date: CLOCK.dayOffset(-2), method: "check" });
    const listed = (await api("GET", "/thank-yous", F.tok)).body.count;
    const w5 = (await api("GET", "/acknowledgments/backlog", F.tok)).body.waiting;
    const d5 = await ask(F.tok, "How many thank-you drafts are ready?");
    ok("§5 item 3: drafts ready are the drafts listed, said apart from the gifts in them (one draft thanks two gifts)",
      w5.drafted > listed && nIn(d5.lines[0], /^([\d,]+) thank-you drafts? (?:is|are) ready/) === listed && d5.lines[0].includes(`${w5.n.toLocaleString("en-US")} gifts`), { listed, w5, line: d5.lines[0] });
    const mv = (await api("GET", "/recurring/movement", F.tok)).body.headline;
    const m5 = await ask(F.tok, "How much recurring revenue do we have each month?");
    ok("§5 item 3: \"recurring revenue each month\" is the Recurring page's month, offline plans in", mv.monthlyCents > 0 && (m5.lines[0] || "").includes(`${usd(mv.monthlyCents)} a month`) && !/\$0 in 0 gifts/.test(m5.lines.join(" ")), { mv, lines: m5.lines });
    // Item 3: a refund in the fiscal year (the walk org's Cornelius: $1,000 + $25, $15 back, then $100).
    const Cx = await api("POST", "/donors", F.tok, { name: "Corvin Ambersley", email: "corvin.ambersley@fixture.invalid" });
    const cid = Cx.body.id || Cx.body.donor.id;
    const g1 = (await api("POST", `/donors/${cid}/gifts`, F.tok, { type: "one-time", amount: 1000, date: CLOCK.dayOffset(-8), method: "check" })).body;
    await api("POST", `/donors/${cid}/gifts`, F.tok, { type: "one-time", amount: 25, date: CLOCK.dayOffset(-8), method: "check" });
    const rf = await api("POST", `/gifts/${(g1.gift || g1).id}/refund`, F.tok, { amount: 15, reason: "Charged twice", date: CLOCK.dayOffset(-8) });
    await api("POST", `/donors/${cid}/gifts`, F.tok, { type: "one-time", amount: 100, date: CLOCK.dayOffset(-7), method: "cash" });
    const cfy = await ask(F.tok, "How much has Corvin Ambersley given this fiscal year?");
    const clife = await ask(F.tok, "How much has Corvin Ambersley given in total?");
    const line = cfy.lines[0] || "";
    const total = centsIn(line), life = centsIn(clife.lines[0]);
    const listedC = [...line.replace(/^[^:]*:/, "").replace(/\. Lifetime:.*$/, "").matchAll(/(less a )?\$([\d,]+(?:\.\d{2})?)/g)].reduce((x, m) => x + (m[1] ? -1 : 1) * Math.round(Number(m[2].replace(/,/g, "")) * 100), 0);
    ok("§5 item 3: the fiscal year's gifts listed foot to its total, the refund listed, and it never passes the lifetime",
      rf.status === 201 && total === 111000 && listedC === total && life === 111000 && total <= life && /less a \$15 refund/.test(line), { line, life: clife.lines[0], listedC });
    // Item 4: one person's total, then "how many gifts was that?" and "list them" are about that person.
    const Bx = await api("POST", "/donors", F.tok, { name: "Brackenmoor Shipping, Inc.", email: "brackenmoor@fixture.invalid" });
    const bid = Bx.body.id || Bx.body.donor.id;
    for (const k of [1, 2, 3]) await api("POST", `/donors/${bid}/gifts`, F.tok, { type: "one-time", amount: 300 * k, date: CLOCK.dayOffset(-30 * k), method: "check" });
    const same = [];
    for (let k = 0; k < 3; k++) same.push((await ask(F.tok, "How much has Brackenmoor Shipping given in total?")).lines[0] || "");
    const askAsk = (await api("POST", "/ask", F.tok, { text: "How much has Brackenmoor Shipping given in total?" })).body || {};
    ok("§4 item 4: the short form finds the same record every time, in Atlas and in Ask", same.every(l => l === same[0] && /^Brackenmoor Shipping, Inc\. has given \$1,800 across 3 gifts/.test(l)) && /Brackenmoor Shipping, Inc\./.test(askAsk.sentence || "") && !/no one named/.test(askAsk.sentence || ""), { same, ask: askAsk.sentence });
    const b1 = await ask(F.tok, "How much has Brackenmoor Shipping given in total?");
    const b2 = await ask(F.tok, "How many gifts was that?", b1.id);
    const b3 = await ask(F.tok, "List them", b2.id);
    ok("§5 item 4: \"how many gifts was that?\" after one person's total is that person's count, never the fiscal year's", /^3 gifts from Brackenmoor Shipping, Inc\./.test(b2.lines[0] || ""), b2.lines);
    ok("§5 item 4: \"list them\" after it lists that person's gifts, never an earlier list", /^Brackenmoor Shipping, Inc\.'s gifts, newest first: \$300 on .*\$600 on .*\$900 on /.test(b3.lines[0] || ""), b3.lines);
    // Item 6: what changed this week, each kind its figure's.
    const wk = await ask(F.tok, "What changed this week?");
    const from = CLOCK.dayOffset(-6), to = F.today;
    const fig = async (src, extra = "") => (await api("GET", `/figures/${src}/rows?from=${from}&to=${to}${extra}`, F.tok)).body || {};
    const [gw, aw, tw] = await Promise.all([fig("gifts"), fig("people-added"), fig("thanks-marked")]);
    const wl = wk.lines[0] || "";
    const parts = ((wk.raw.lines || []).find(l => l.answer && l.answer.type === "figure" && (l.answer.parts || []).some(p => p.source && p.source.key === "people-added")) || {}).answer;
    ok("§5 item 6: \"What changed this week?\" says each kind with its figure's count, gifts with their dollars, each a figure that opens its rows",
      /^In the last seven days/.test(wl) && wl.includes(usd(Math.round(Number(gw.value) * 100))) && new RegExp(`\\b${aw.totalRows} (?:person|people) added`).test(wl)
      && new RegExp(`\\b${tw.totalRows} thank-yous? marked sent`).test(wl) && !!parts && parts.parts.every(p => p.source && p.source.key), { wl, gifts: gw.value, added: aw.totalRows, thanked: tw.totalRows });
  }

  // ── §2 AI on: through the plan, the way the 109 was counted ────────────
  const TODAY = F.today;
  const PLANS = [
    [/title/i, { answerable: true, entity: "tasks", where: [{ field: "done", op: "is", value: false }, { field: "title", op: "contains", value: "call" }], measure: { fn: "count" } }],
    [/past their due|deadline|overdue/i, { answerable: true, entity: "tasks", where: [{ field: "done", op: "is", value: false }, { field: "due", op: "lt", value: TODAY }], measure: { fn: "count" } }],
    [/thank you note|acknowledgment letter/i, { answerable: true, entity: "gifts", where: [{ field: "thanked", op: "is", value: false }], measure: { fn: "count" } }],
    [/standing orders/i, { answerable: true, entity: "recurring", where: [], measure: { fn: "count" } }],
    [/calendar year/i, { answerable: true, entity: "people", where: [], related: [{ entity: "gifts", where: [{ field: "date", op: "between", value: [`${Number(TODAY.slice(0, 4)) - 1}-01-01`, `${Number(TODAY.slice(0, 4)) - 1}-12-31`] }] }, { entity: "gifts", none: true, where: [{ field: "date", op: "between", value: [`${TODAY.slice(0, 4)}-01-01`, `${TODAY.slice(0, 4)}-12-31`] }] }], measure: { fn: "count" } }],
  ];
  const model = http.createServer((req, res) => {
    let b = ""; req.on("data", c => { b += c; }); req.on("end", () => {
      let body = {}; try { body = JSON.parse(b); } catch { /* not JSON */ }
      const tool = ((body.tools || [])[0] || {}).name;
      const last = (body.messages || []).slice(-1)[0] || {};
      const text = typeof last.content === "string" ? last.content : (last.content || []).map(x => x.text || "").join(" ");
      const qn = (/Question: (.*)$/m.exec(text) || [])[1] || text;
      const reply = input => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ id: "msg_a16", type: "message", role: "assistant", model: "stand-in", stop_reason: "tool_use", stop_sequence: null, content: [{ type: "tool_use", id: "tu_a16", name: tool, input }], usage: { input_tokens: 1, output_tokens: 1 } })); };
      if (tool === "query_plan") { const hit = PLANS.find(([re]) => re.test(qn)); return reply(hit ? hit[1] : { answerable: false, unsupported: "that" }); }
      if (tool === "atlas_read") return reply({ steps: [{ kind: "question", who: "", target: qn.slice(-200), amount_words: "", when_words: "", how: "", words: qn.slice(-200) }] });
      res.writeHead(500, { "content-type": "application/json" }); res.end('{"type":"error","error":{"type":"api_error","message":"stand-in"}}');
    });
  });
  const mport = await freePort(); await new Promise(r => model.listen(mport, "127.0.0.1", r));
  const port = await freePort(), B2 = `http://localhost:${port}`;
  const child = spawn(process.execPath, ["server.js"], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, PORT: String(port), TEST_MODE: "1", STEWARD_PROCESS: "web", DISABLE_BACKGROUND_TICKS: "1",
      ANTHROPIC_API_KEY: "sk-ant-standin", ANTHROPIC_BASE_URL: `http://127.0.0.1:${mport}`, OPENAI_API_KEY: "",
      JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: "http://localhost:9", DB_SSL: process.env.DB_SSL || "disable" } });
  let err = ""; child.stderr.on("data", d => { err = (err + d).slice(-1500); });
  try {
    let up = false;
    for (let i = 0; i < 360 && !up; i++) { up = (await fetch(`${B2}/ready`).catch(() => null))?.status === 200; if (!up) await sleep(500); }
    ok("§2 the stand-in's server is up", up, err.slice(-300));
    const S2 = await screens(F.tok);
    const on = [
      { w: "how many to-dos are past their due date?", want: S2.mine.overdue, re: /^([\d,]+) tasks? (?:is|are) overdue/ },
      { w: "how many tasks did we let slip past the deadline?", want: S2.mine.overdue, re: /^([\d,]+) tasks? (?:is|are) overdue/ },
      { w: "how many gifts are still without a thank you note?", want: S2.waiting.n, re: /^([\d,]+) gifts? \(/ },
      { w: "how many gifts never got an acknowledgment letter?", want: S2.waiting.n, re: /^([\d,]+) gifts? \(/ },
      { w: "how many standing orders come in every month?", want: S2.recurring.plans, re: /^([\d,]+) plans? running/ },
    ];
    const obad = [];
    let sawOn = false;
    for (const x of on) for (const fu of [null, opener.id]) {
      const r = await ask(F.tok, x.w, fu, B2);
      if (r.ai === "on") sawOn = true;
      const got = nIn(r.lines[0], x.re);
      if (got !== x.want) obad.push(`"${x.w}"${fu ? " (follow-up)" : ""}: said ${got} want ${x.want} — ${r.lines.join(" | ")}`);
    }
    ok("§2 the requests ran with AI on", sawOn, null);
    ok(`§2 AI on, ${on.length} wordings that no reader in code knows × fresh and follow-up: the model's plan is answered by the screen (the 109 was the plan's own count)`, obad.length === 0, obad.slice(0, 4));
    const offOn = await ask(F.off, "how many to-dos are past their due date?", null, B2);
    ok("§2 AI on, as the officer: her own Mine count", nIn(offOn.lines[0], /^([\d,]+) tasks? (?:is|are) overdue/) === om.overdue && /your own/.test(offOn.lines[0]), offOn.lines);
    const ref = await ask(F.tok, "how many tasks with call in the title are still open?", null, B2);
    ok("§2 a count of tasks no screen holds (titled \"call\") is refused in one sentence, never counted another way", ref.lines.length === 1 && ref.lines[0] === "I can't count that the way your screens do yet.", ref.lines);
    const cal = await ask(F.tok, "how many people gave in the previous calendar year and nothing in this calendar year?", null, B2);
    ok("§2 LYBUNT planned by calendar years: the screen's fiscal list first, then the calendar years, each said",
      nIn(cal.lines[0], /^You named calendar years\.[^.]*\. ([\d,]+) (?:person is|people are) LYBUNT/) === S2.lybunt && /calendar year/.test(cal.lines[1] || ""), cal.lines);
  } finally { child.kill(); model.close(); }

  await closeDb();
  summary();
})().catch(async e => { ok("the suite ran to the end (threw: " + String(e && e.stack || e).slice(0, 400) + ")", false); await closeDb().catch(() => {}); summary(); });
