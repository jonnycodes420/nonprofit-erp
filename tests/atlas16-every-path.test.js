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
//   §7  ATLAS-19: a person filed as three records is ranked and counted once and said so; year-end is the Year-end
//       card's figure; "so far" with "how many gifts" answers both; three fresh phrasings per shape. §2 adds the model
//       path: a plan that adds up gifts is a screen's figure or the closest one, said so (closestFigure.js).
//   §12 ATLAS-24: one person counts once, in Atlas, Ask and every count Steward shows: emailable is Communications →
//       Audience's Email, the Ask box's overdue is the Tasks page's, a ranking and a "this year" threshold list each
//       person once at the period's amounts (a dismissed identical pair too), grace is the Memberships page's, the
//       duplicate finder never pairs a record with itself and the merge compare names the identical gift, and "how much
//       of that was this year?" keeps the person. §2 adds the model path for emailable, grace and the Ask box's overdue.
//   §13 ATLAS-25: the briefings (lapsed, major, memberships, a person by the first word of their name) and the counting
//       questions (a range of amounts, dates, anonymous, campaigns active and ranked, events, members) in both modes
//       and both roles, and a sign-in that starts an empty conversation (tests/lib/atlasFoots.js). Planted: active
//       campaigns counted by campaigns.status. ATLAS-26: first-time donors this year (the Reports tile), alone and after
//       another question; "Who gave this year?" with each person once; the Members list's rows. Planted: new_donor_count
//       answered by the all-donors count (server/ai/askEngine.js).
//   §14 FIX-88: a full briefing answers every part she listed, "What is our biggest risk?" is the largest late money, and
//       "Who should I call today?" says who is still owed a thank-you. Red on 62d68818 ("Whose monthly gift?").
// Planted defects (each turns a section red): the plan bridge off (routes/atlas.js PB.stepOf returning null) is
// §2's 109; a calendar-year LYBUNT (populationAsk TWO_YEARS removed) is §1's LYBUNT; recurring.csv from the card
// table alone is §3's 0 rows; CF.guard returning null (routes/atlas.js) is §2's ATLAS-19 lines; sameName.collapse
// passing rows through is §7's item 2. Sends nothing; the stand-in listens on loopback.
"use strict";
// NEWYEAR-1: its people gave and talked on dates earlier "this year", and on Jan 1 none of those has come. A day of its own, with a year behind it.
const PIN = require("./lib/pinnedStack");
if (!PIN.runPinnedOrContinue(__filename, { at: () => PIN.nextCalendarNoon("11-17") })) return;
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
    const r = await require("./lib/typedGift").typedGift(api, tok, donorId, { type: "one-time", amount, date, method: "check" });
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
  P.Fenwick = await person("Fenwick Holdings, Inc.", { kind: "organization", phone: "555-0100" });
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
    { name: "LYBUNT", want: S.lybunt, re: /^([\d,]+) (?:person is|people are) LYBUNT/, words: ["How many LYBUNT donors do we have?", "Who gave last year but not this year?", "How many donors gave last year but haven't given this year?",
      // FIX-84 item 3: the wordings that left the list (the other order, "last FY", "from last year", "and how much").
      "Who hasn't given yet this year but gave last year?", "Who gave last FY but not this FY?", "Donors from last year who haven't given this year",
      "Which of last year's donors are missing this year?", "Who gave last year but not yet this year, and how much did they give?"] },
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
  ok(`§1 ${fam.length} families × their wordings × fresh and follow-up, AI off: every figure is its screen's`, bad.length === 0, bad.slice(0, 5));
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
  // FIX-76 item 6: the drafts question is answered in code before the agent, AI on or off. Red on main: firstReaders let it
  // through, and staging's agent (AI on) answered with the 269 gifts in the queue, "so I can't give a separate count of drafts".
  const fr = require("../server/atlas/firstReaders").read("how many thank-you drafts are waiting");
  ok("§1 FIX-76 the thank-you drafts question is read in code before any model, as the drafts count", !!fr && fr.kind === "screen_count" && fr.which === "drafts", fr);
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
  const exportRows = async () => {
    const res = await fetch(BASE + "/org/export/csv", { headers: { authorization: `Bearer ${F.tok}` } });
    const zip = path.join(os.tmpdir(), `atlas16-${process.pid}.zip`);
    fs.writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
    let text = "";
    try { text = execFileSync("unzip", ["-p", zip, "recurring.csv"]).toString("utf8"); } catch (e) { text = ""; } finally { fs.rmSync(zip, { force: true }); }
    return { status: res.status, csv: text, rows: text.replace(/^\uFEFF/, "").trim().split(/\r?\n/).slice(1).filter(Boolean) };
  };
  const exp = await exportRows(), csv = exp.csv, csvRows = exp.rows;
  ok("§3 Your Data's recurring.csv lists both offline plans (running and cancelled), each saying it is offline", exp.status === 200 && csvRows.length === 2 && csvRows.every(l => /Offline, recorded by staff/.test(l)), { status: exp.status, csv: csv.slice(0, 400) });
  const before = S.movement.waterfall;
  const np = await api("POST", `/donors/${F.P.Ferdinand}/offline-plans`, F.tok, { amount: 25, frequency: "monthly", startDate: F.today, method: "check" });
  const after = (await api("GET", "/recurring/movement", F.tok)).body;
  ok("§3 a $25/mo offline plan moves MRR $20 to $45 and Change this month: New +1, Net +$25",
    np.status === 201 && after.mrr === 45 && after.waterfall.new.count === before.new.count + 1 && Math.round((after.waterfall.net - before.net) * 100) === 2500, { before, after: after.waterfall, mrr: after.mrr });
  const rr = await ask(F.tok, "How many recurring gifts do we have?");
  ok("§3 and Atlas says 2 plans, $45 a month, the page's figure", /^2 plans running, \$45 a month/.test(rr.lines[0] || ""), rr.lines);

  // FIX-89 items 3 and 6 (tests/lib/fix89Checks.js): a canceled plan in the Trash, and one day on every screen
  const F89 = require("./lib/fix89Checks"), f89 = (await api("POST", "/donors", F.tok, { name: "Isolde Trashworth", email: "isolde.trashworth@fixture.invalid" })).body.id;
  await F89.plans({ ok, api, q, tok: F.tok, orgId: ORG, donorId: f89, today: F.today, csvRows: async () => (await exportRows()).rows, askAtlas: t => ask(F.tok, t) });
  await F89.oneDay({ ok, api, q, tok: F.tok, orgId: ORG, donorId: f89, askAtlas: t => ask(F.tok, t) });
  for (const g of await q(`SELECT id FROM gifts WHERE donor_id=$1`, [f89])) await api("DELETE", `/gifts/${g.id}`, F.tok);
  await q(`DELETE FROM offline_recurring_plans WHERE donor_id=$1`, [f89]); await api("DELETE", `/donors/${f89}`, F.tok);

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

  // ── §6 ATLAS-18: the fleet's quoted prompts, AI off ────────────────────
  const A18 = {};
  {
    const fig = async (src, from, to) => (await api("GET", `/figures/${src}/rows?from=${from}&to=${to}`, F.tok)).body || {};
    const figCents = b => Math.round(Number(b.value || 0) * 100);
    // The org's lifetime total is Finance's All gifts on file and Reports' All time, recomputed after an edit and a refund.
    const truth = async () => { const fs = (await api("GET", "/finance/summary", F.tok)).body || {}; const rp = (await api("GET", "/reports/top-donors?scope=lifetime&limit=5", F.tok)).body || {};
      return { fin: fs.ledgerStatus && fs.ledgerStatus.all, rep: rp.figures && rp.figures.allTime }; };
    const lifeAsk = async () => ask(F.tok, "What is our lifetime total giving, all time?");
    const Lx = await api("POST", "/donors", F.tok, { name: "Lysander Oakhollow", email: "lysander.oakhollow@fixture.invalid" });
    const lid = Lx.body.id || Lx.body.donor.id;
    const lg = (await api("POST", `/donors/${lid}/gifts`, F.tok, { type: "one-time", amount: 200, date: CLOCK.dayOffset(-3), method: "check" })).body;
    const lgid = (lg.gift || lg).id;
    const steps = [];
    for (const [what, act] of [["before", null], ["after a +$30 edit", () => api("PUT", `/gifts/${lgid}`, F.tok, { amount: 230 })], ["after a $30 refund", () => api("POST", `/gifts/${lgid}/refund`, F.tok, { amount: 30, reason: "Charged twice", date: CLOCK.dayOffset(-3) })]]) {
      if (act) { const r = await act(); if (r.status >= 300) steps.push(`${what}: the write failed ${r.status}`); }
      const T = await truth(), a = await lifeAsk(), line = a.lines[0] || "";
      const n = nIn(line, /in ([\d,]+) gifts?/);
      if (!T.fin || centsIn(line) !== T.fin.cents || T.rep.cents !== T.fin.cents || n !== T.fin.count) steps.push(`${what}: said ${line} · Finance ${JSON.stringify(T.fin)} · Reports ${T.rep && T.rep.cents}`);
      A18.life = a;
    }
    ok("§6 item 1: \"What is our lifetime total giving, all time?\" is Finance's All gifts on file and Reports' All time, before and after a +$30 edit and a $30 refund (never a snapshot or Ask's gross)", steps.length === 0, steps);
    const more = await ask(F.tok, "Tell me more", A18.life.id);
    const shown = (more.raw.lines || []).find(l => l.answer) || {};
    ok("§6 item 1: Tell me more after it opens the gift rows behind it, footing to the figure", /^Behind that \$/.test(more.lines[0] || "") && centsIn(more.lines[0]) === centsIn(A18.life.lines[0]) && !/no rows/.test(more.lines.join(" ")), { more: more.lines, life: A18.life.lines[0], shown: !!shown.answer });

    // Item 2: a date in the question is the answer's period. Only one record reads "Fenwick Holdings" here.
    await api("POST", `/donors/${F.P.Fenwick}/gifts`, F.tok, { type: "one-time", amount: 100, date: CLOCK.dayOffset(-20), method: "check" });   // a day that is not December 5
    const llc = (await q(`SELECT id FROM donors WHERE org_id=$1 AND name='Fenwick Holdings LLC'`, [ORG]))[0];
    if (llc) await api("DELETE", `/donors/${llc.id}`, F.tok);
    const today = CLOCK.civilDay(), dec5 = `${Number(today.slice(0, 4)) - (today.slice(5) >= "12-05" ? 0 : 1)}-12-05`;
    for (let k = 0; k < 6; k++) await api("POST", `/donors/${F.P.Fenwick}/gifts`, F.tok, { type: "one-time", amount: 25, date: dec5, method: "check", secondGift: true });   // FIX-75: six real gifts
    // The fixture's $500 may fall on that day too (it is dated yesterday): the day's truth is read, not assumed.
    const [day5] = await q(`SELECT COALESCE(SUM(ROUND(amount*100)),0)::bigint c, COUNT(*)::int n FROM gifts WHERE org_id=$1 AND donor_id=$2 AND LEFT(date,10)=$3 AND amount > 0`, [ORG, F.P.Fenwick, dec5]);
    const fd = await ask(F.tok, "How much did Fenwick Holdings give on December 5?");
    const life5 = (await q(`SELECT ROUND(${require("../shared/numbers/lifetime").LIFETIME("d")} * 100)::bigint c FROM donors d WHERE d.id=$1`, [F.P.Fenwick]))[0].c;
    ok("§6 item 2: \"How much did Fenwick Holdings give on December 5?\" is that day's $150 (six $25 gifts), never the lifetime", centsIn(fd.lines[0]) === Number(day5.c) && new RegExp(`\\b${day5.n} gifts`).test(fd.lines[0] || "") && Number(day5.c) >= 15000 && Number(life5) > Number(day5.c), { line: fd.lines[0], life5, day5 });
    const fy = await ask(F.tok, "How much did we raise this fiscal year?");
    const td = await ask(F.tok, "How much did we raise today?"), tdc = figCents(await fig("gifts", today, today));
    ok("§6 item 2: \"How much did we raise today?\" is today's gifts and says today, never the fiscal year's", /today/.test(td.lines[0] || "") && (tdc ? centsIn(td.lines[0]) === tdc : /^Nothing was raised today/.test(td.lines[0] || "")) && td.lines[0] !== fy.lines[0], { line: td.lines[0], tdc, fy: fy.lines[0] });
    const yd = CLOCK.dayOffset(-1), ydc = figCents(await fig("gifts", yd, yd));
    const ya = await ask(F.tok, "How much did we raise yesterday?");
    ok("§6 item 2: \"yesterday\" is yesterday's gifts", /yesterday/.test(ya.lines[0] || "") && (ydc ? centsIn(ya.lines[0]) === ydc : /^Nothing was raised/.test(ya.lines[0] || "")), { line: ya.lines[0], ydc });
    const un = await ask(F.tok, "How much did we raise on the twelfth of never?");
    ok("§6 item 2: a period Atlas can't read is said so, never a bigger one in silence", /couldn't read/.test(un.lines[0] || "") && !/\$/.test(un.lines[0] || ""), un.lines);

    // Item 3: thresholds count people by lifetime giving and say the filter; rankings are lifetime unless a period is named.
    const H = (await api("POST", "/donors", F.tok, { name: "Hollis Brackenbury", email: "hollis.brackenbury@fixture.invalid" })).body;
    const hid = H.id || H.donor.id;
    await api("POST", `/donors/${hid}/gifts`, F.tok, { type: "one-time", amount: 1825, date: CLOCK.dayOffset(-40), method: "check" });
    await api("POST", `/donors/${hid}/gifts`, F.tok, { type: "one-time", amount: 1000, date: CLOCK.dayOffset(-12), method: "check" });
    const LIFE = require("../shared/numbers/lifetime").LIFETIME("d");
    const over = async (cents, inc) => (await q(`SELECT d.id FROM donors d WHERE d.org_id=$1 AND d.deleted_at IS NULL AND ROUND(${LIFE} * 100) ${inc ? ">=" : ">"} $2`, [ORG, cents])).map(r => r.id);
    const tbad = [];
    for (const [w, cents, inc, re] of [["Which donors gave more than $1,000 in their lifetime?", 100000, false, /lifetime giving over \$1,000/], ["Which donors gave more than $100 in their lifetime?", 10000, false, /lifetime giving over \$100\b/],
      ["Which donors gave at least $1,000?", 100000, true, /lifetime giving of \$1,000 or more/], ["Which donors gave over $2,000?", 200000, false, /lifetime giving over \$2,000/]]) {
      const want = await over(cents, inc), r = await ask(F.tok, w), line = r.lines[0] || "";
      const ans = ((r.raw.lines || []).find(l => l.answer) || {}).answer || {};
      const ids = (ans.people || []).map(x => x.donorId);   // the people shown (ten at most), each once and each one who passes
      if (nIn(line, /^([\d,]+) (?:person has|people have)/) !== want.length || ans.count !== want.length || !re.test(line) || ids.length !== new Set(ids).size || ids.length !== Math.min(10, want.length) || ids.some(id => !want.includes(id))) tbad.push(`${w}: said ${line} want ${want.length} shown ${ids.length}`);
    }
    ok("§6 item 3: more than / at least / over, with and without \"lifetime\": the people whose lifetime passes it, each once, the filter said in words", tbad.length === 0, tbad);
    const o2 = await ask(F.tok, "Which donors gave over $2,000?");
    ok("§6 item 3: \"over $2,000\" keeps someone at $2,825 lifetime whose largest gift is $1,825", ((((o2.raw.lines || []).find(l => l.answer) || {}).answer || {}).people || []).some(x => x.donorId === hid), o2.lines);
    const top = (await q(`SELECT ROUND(${LIFE} * 100)::bigint c FROM donors d WHERE d.org_id=$1 AND d.deleted_at IS NULL AND ${LIFE} > 0 ORDER BY 1 DESC LIMIT 5`, [ORG])).map(r => Number(r.c));
    const rbad = [];
    for (const w of ["List our top 5 donors by lifetime giving.", "Rank our donors by lifetime giving, top 5.", "Who are our top 5 donors?"]) {
      const r = await ask(F.tok, w), line = r.lines[0] || "";
      const amts = [...line.matchAll(/\d\. [^(]+\(\$([\d,]+(?:\.\d{2})?)\)/g)].map(m => Math.round(Number(m[1].replace(/,/g, "")) * 100));
      if (!/by lifetime giving/.test(line) || JSON.stringify(amts) !== JSON.stringify(top) || /Everyone|Donors tab/.test(line)) rbad.push(`${w}: ${line}`);
    }
    ok("§6 item 3: three wordings of a top-5 ranking are the five largest lifetimes, said as lifetime (never the Everyone count, never this fiscal year)", rbad.length === 0, { top, rbad });

    // Item 4: a family no one carries is said so, never the record on the page (AI off; AI on is §2).
    const sm = await ask(F.tok, "Show me the Smiths.", null);
    const smOn = await (async () => { const r = await fetch(BASE + "/atlas", { method: "POST", headers: { authorization: `Bearer ${F.tok}`, "content-type": "application/json" }, body: JSON.stringify({ text: "Show me the Smiths.", screen: { donorId: F.P.Fenwick } }) }); const b = await r.json(); return (b.request.lines || []).map(l => String(l.line || "")); })();
    ok("§6 item 4: \"Show me the Smiths.\" on Fenwick's record answers \"No one named Smith\", never Fenwick", /^No one named Smith\b/.test(sm.lines[0] || "") && /^No one named Smith\b/.test(smOn[0] || "") && !/Fenwick/.test(smOn.join(" ")), { sm: sm.lines, smOn });

    // Item 5: a briefing with a topic briefs; several facets answer together; two figures compare.
    const S6 = await screens(F.tok);
    const bf = await ask(F.tok, "Brief me on our fundraising"), bd = await ask(F.tok, "Give me a briefing on our donors");
    ok("§6 item 5: \"Brief me on our fundraising\" and \"Give me a briefing on our donors\" brief, each on its topic's facets", bf.lines.length >= 3 && bf.lines.some(l => /^Money this fiscal year: \$/.test(l)) && !bf.lines.some(l => /couldn't find/.test(l))
      && bd.lines.some(l => new RegExp(`^Donors: ${S6.roles.donors} on the Donors tab`).test(l)) && !bd.lines.some(l => /couldn't find|^Money/.test(l)), { bf: bf.lines, bd: bd.lines });
    const decTo = dec5.slice(0, 4) === today.slice(0, 4) ? (today < `${dec5.slice(0, 4)}-12-31` ? today : `${dec5.slice(0, 4)}-12-31`) : `${dec5.slice(0, 4)}-12-31`;
    const decC = figCents(await fig("gifts", `${dec5.slice(0, 4)}-12-01`, decTo));
    const mp = await ask(F.tok, "Donor count, December total, overdue count in one answer");
    const L = mp.lines;
    ok("§6 item 5: \"Donor count, December total, overdue count in one answer\" is three lines, each its screen's", L.some(l => l.startsWith(`Donors: ${S6.roles.donors} `)) && L.some(l => /^Money in Dec \d{4}/.test(l) && centsIn(l) === decC) && L.some(l => l.startsWith(`Overdue tasks: ${S6.mine.overdue} `)), { L, decC, donors: S6.roles.donors, overdue: S6.mine.overdue });
    const MN = ["January","February","March","April","May","June","July","August","September","October","November","December"];
    const m1 = CLOCK.dayOffset(-40).slice(0, 7), m2 = CLOCK.dayOffset(-10).slice(0, 7) === m1 ? CLOCK.dayOffset(-5).slice(0, 7) : CLOCK.dayOffset(-10).slice(0, 7);
    const c1 = await ask(F.tok, `How much did we raise in ${MN[Number(m1.slice(5)) - 1]} ${m1.slice(0, 4)}?`);
    const c2 = await ask(F.tok, `And in ${MN[Number(m2.slice(5)) - 1]} ${m2.slice(0, 4)}?`, c1.id);
    const c3 = await ask(F.tok, "Which was better and by how much?", c2.id);
    const a1 = centsIn(c1.lines[0]), a2 = centsIn(c2.lines[0]);
    const amts = [...String(c3.lines[0] || "").matchAll(/\$([\d,]+(?:\.\d{2})?)/g)].map(m => Math.round(Number(m[1].replace(/,/g, "")) * 100));
    ok("§6 item 5: \"Which was better and by how much?\" after two figures states both and the difference", a1 != null && a2 != null && amts.length >= 3 && amts[0] === Math.max(a1, a2) && amts[1] === Math.min(a1, a2) && amts[2] === Math.abs(a1 - a2), { c1: c1.lines[0], c2: c2.lines[0], c3: c3.lines });

    // Item 6: recurring trouble is the Recurring page's own Past due.
    const roster = ((await api("GET", "/recurring/roster", F.tok)).body || {}).subs || [];
    const due = roster.filter(x => x.displayStatus === "past_due");
    const rt = await ask(F.tok, "Is anything wrong with our recurring giving?");
    ok("§6 item 6: \"Is anything wrong with our recurring giving?\" lists the plans past due on Recurring giving (Dorian's offline plan, no payment in 60 days)",
      due.length >= 1 && nIn(rt.lines[0], /^([\d,]+) recurring plans? (?:is|are) past due/) === due.length && due.every(x => (rt.lines[0] || "").includes(x.donorName)), { due: due.map(x => x.donorName), line: rt.lines });
  }

  // ── §7 ATLAS-19: the fleet's quoted prompts, and three fresh phrasings per shape, AI off ─────
  {
    const MN = ["January","February","March","April","May","June","July","August","September","October","November","December"];
    const fig = async (src, from, to) => (await api("GET", `/figures/${src}/rows?from=${from}&to=${to}`, F.tok)).body || {};
    const figCents = b => Math.round(Number(b.value || 0) * 100);
    // Item 2: one person filed as three records (one name, one email), the walk org's Ledger Recheck One.
    for (let k = 0; k < 3; k++) {
      const r = await api("POST", "/donors", F.tok, { name: "Quentin Ledgerwood", email: "quentin.ledgerwood@fixture.invalid" });
      const id = r.body && (r.body.id || (r.body.donor && r.body.donor.id));
      // FIX-75 item 2: the same check on a record of the same name asks first; this fixture answers "It's a second gift".
      await api("POST", `/donors/${id}/gifts`, F.tok, { type: "one-time", amount: 2686.20, date: CLOCK.dayOffset(-8), method: "check", secondGift: true });
    }
    const LIFE = require("../shared/numbers/lifetime").LIFETIME("d");
    const over1k = (await q(`SELECT d.id FROM donors d WHERE d.org_id=$1 AND d.deleted_at IS NULL AND ROUND(${LIFE} * 100) > 100000`, [ORG])).length;
    const rank = async w => { const r = await ask(F.tok, w); const ans = ((r.raw.lines || []).find(l => l.answer) || {}).answer || {}; return { line: r.lines[0] || "", names: (ans.people || []).map(x => x.name) }; };
    const t5 = await rank("Who are our top 5 donors?");
    ok("§7 item 2: \"Who are our top 5 donors?\" is five distinct people, the one filed three times said once and said so",
      t5.names.length === 5 && new Set(t5.names).size === 5 && (t5.line.match(/Quentin Ledgerwood/g) || []).length === 1 && /Quentin Ledgerwood \(\$2,686\.20, filed as 3 records, possible duplicate, merge\? \(Data Health\)\)/.test(t5.line), t5);
    const th = await rank("Which donors gave more than $1,000 in their lifetime?");
    ok("§7 item 2: a threshold with a person filed three times never says \"counted once each\"; the records are the Donors filter's, the people are said",
      !/counted once each/.test(th.line) && nIn(th.line, /^([\d,]+) records have lifetime giving over \$1,000/) === over1k && nIn(th.line, /They are ([\d,]+) people/) === over1k - 2 && new Set(th.names).size === th.names.length, { th, over1k });
    // Item 3: year-end is the Year-end card's figure.
    const card = ((await api("GET", "/home/cards", F.tok)).body || {}).yearEnd || {};
    const yebad = [];
    for (const w of ["Brief me on year-end", "How's year-end going?"]) { const r = await ask(F.tok, w), all = r.lines.join(" "); if (/couldn't find|don't see a campaign/.test(all) || centsIn(all) !== card.cents) yebad.push(`${w}: ${all}`); }
    ok("§7 item 3: \"Brief me on year-end\" and \"How's year-end going?\" answer with the Year-end card's figure", card.cents != null && yebad.length === 0, { card: card.cents, yebad });
    // Item 4: "so far" and "how many gifts" in one question, both from the gifts figure source.
    const today = F.today, first = `${today.slice(0, 8)}01`, month = `${MN[Number(today.slice(5, 7)) - 1]} ${today.slice(0, 4)}`;
    const mf = await fig("gifts", first, today);
    const sfbad = [];
    for (const w of [`How much have we raised in ${month} so far, and how many gifts have we received?`, "How much have we raised this month so far, and how many gifts?", `How much have we raised since ${MN[Number(today.slice(5, 7)) - 1].slice(0, 3)} 1, and how many gifts did we get?`]) {
      const l = (await ask(F.tok, w)).lines[0] || "";
      if (centsIn(l) !== figCents(mf) || nIn(l, / in ([\d,]+) gifts?\b/) !== Number(mf.totalRows)) sfbad.push(`${w}: ${l}`);
    }
    ok("§7 item 4: \"so far\" and \"how many gifts\" in the same question answer both facets from Reports' gifts source", sfbad.length === 0, { want: [figCents(mf), mf.totalRows], sfbad });
    // Item 5: three fresh phrasings per shape, each right (AI off: no closest-figure line is needed in code).
    const finAll = ((await api("GET", "/finance/summary", F.tok)).body.ledgerStatus || {}).all || {};
    const fresh = [];
    for (const w of ["How much have we ever raised?", "What have we raised all time?", "What's our all-time total raised?"]) { const l = (await ask(F.tok, w)).lines[0] || ""; if (centsIn(l) !== finAll.cents) fresh.push(`lifetime "${w}": ${l}`); }
    for (const w of ["Donors over a grand", "Supporters who have given more than $1,000", "people who gave over 1k"]) { const l = (await ask(F.tok, w)).lines[0] || ""; if (l !== th.line) fresh.push(`threshold "${w}": ${l}`); }
    for (const w of ["Our five biggest supporters", "Who are our 5 largest donors?", "top five givers"]) { const r = await rank(w); if (r.line !== t5.line) fresh.push(`top "${w}": ${r.line}`); }
    for (const w of ["Tell me about Fenwick", "Brief me on Fenwick", "What do we know about Fenwick?"]) { const all = (await ask(F.tok, w)).lines.join(" "); if (!/Fenwick Holdings, Inc\./.test(all) || /couldn't find/.test(all)) fresh.push(`short name "${w}": ${all}`); }
    const yday = CLOCK.dayOffset(-1), wk = await fig("gifts", today, today), yd = await fig("gifts", yday, yday);
    for (const [w, want] of [["How much came in today?", figCents(wk)], ["How much did we raise yesterday?", figCents(yd)], [`How much did we raise in ${MN[Number(yday.slice(5, 7)) - 1]} ${yday.slice(0, 4)}?`, figCents(await fig("gifts", `${yday.slice(0, 8)}01`, yday.slice(0, 7) === today.slice(0, 7) ? today : `${yday.slice(0, 8)}${new Date(Date.UTC(Number(yday.slice(0, 4)), Number(yday.slice(5, 7)), 0)).getUTCDate()}`))]]) {
      const l = (await ask(F.tok, w)).lines[0] || ""; if (!(centsIn(l) === want || (want === 0 && /^Nothing was raised/.test(l)))) fresh.push(`period "${w}": ${l} want ${want}`);
    }
    const m1 = CLOCK.dayOffset(-40).slice(0, 7), m2 = CLOCK.dayOffset(-5).slice(0, 7);
    const c1 = await ask(F.tok, `How much did we raise in ${MN[Number(m1.slice(5)) - 1]} ${m1.slice(0, 4)}?`), c2 = await ask(F.tok, `And in ${MN[Number(m2.slice(5)) - 1]} ${m2.slice(0, 4)}?`, c1.id);
    const a1 = centsIn(c1.lines[0]), a2 = centsIn(c2.lines[0]);
    for (const w of ["Which one was bigger?", "What's the difference?", "How do they compare?"]) {
      const amts = [...String((await ask(F.tok, w, c2.id)).lines[0] || "").matchAll(/\$([\d,]+(?:\.\d{2})?)/g)].map(m => Math.round(Number(m[1].replace(/,/g, "")) * 100));
      if (!(amts.length >= 3 && amts[0] === Math.max(a1, a2) && amts[1] === Math.min(a1, a2) && amts[2] === Math.abs(a1 - a2))) fresh.push(`compare "${w}": ${amts}`);
    }
    ok("§7 item 5: three fresh phrasings per shape (lifetime, threshold, top N, short name, period, comparison) each answer right", fresh.length === 0, fresh);
  }

  // ── §8 ATLAS-20: Jarvis's quoted prompts (6 to 7 Dec), each against the screen's own figure, AI off ─────
  // Planted defect for item 1: two $15 partial refunds (and a $100 full one) dated today. A path that sums gifts and
  // only drops a gift refunded in full nets the $100 and not the $30 (Jarvis: "$59,225.70 vs Finance $59,195.70").
  {
    const MN = ["January","February","March","April","May","June","July","August","September","October","November","December"];
    const today = F.today, ty = Number(today.slice(0, 4)), tm = Number(today.slice(5, 7));
    const fig = async (src, params) => (await api("GET", `/figures/${src}/rows?${new URLSearchParams(params)}`, F.tok)).body || {};
    const figCents = b => Math.round(Number(b.value || 0) * 100);
    const give = async (id, amount, date) => { const r = await api("POST", `/donors/${id}/gifts`, F.tok, { type: "one-time", amount, date, method: "check" }); return (r.body.gift || r.body).id; };
    const g40 = await give(F.P.Dorian, 40, today), g100 = await give(F.P.Euphemia, 100, today);
    for (const [g, a] of [[g40, 15], [g40, 15], [g100, 100]]) await api("POST", `/gifts/${g}/refund`, F.tok, { amount: a, date: today, reason: "ATLAS-20 fixture" });
    // Item 2's month: last month, two people over $500 there (one in two gifts, summed), one only in all.
    const lm = tm === 1 ? { y: ty - 1, m: 12 } : { y: ty, m: tm - 1 };
    const lmDay = d => `${lm.y}-${String(lm.m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const mk = async nm => { const r = (await api("POST", "/donors", F.tok, { name: nm, email: `${nm.toLowerCase().replace(/ /g, ".")}@fixture.invalid` })).body; return r.id || (r.donor && r.donor.id); };
    const Thaddeus = await mk("Thaddeus Wrenmoor"), Imogen = await mk("Imogen Saltcombe");
    await give(Thaddeus, 600, lmDay(10)); await give(Imogen, 300, lmDay(11)); await give(Imogen, 300, lmDay(12));
    // Item 3: this month a year back, one $25 gift (Jarvis: "truth is December 2025, $25, 1 gift").
    await give(await mk("Leopold Ashgrove"), 25, `${ty - 1}-${String(tm).padStart(2, "0")}-02`);
    // Item 4: a gift over $10,000, and a name on file that the question gives only the start of.
    await give(F.P.Fenwick, 24000, CLOCK.dayOffset(-2));
    const w1 = (await api("POST", "/donors", F.tok, { name: "W1 Giving Test Dec6", email: "w1.giving.dec6@fixture.invalid" })).body;
    // Item 5: a giver with no email (Communications' No email), and a record typed donor who never gave (not a donor).
    const ne = (await api("POST", "/donors", F.tok, { name: "Odalys Penwarden" })).body, neId = ne.id || (ne.donor && ne.donor.id);
    await give(neId, 45, CLOCK.dayOffset(-3));
    await api("POST", "/donors", F.tok, { name: "Barnaby Quillon", personTypes: ["donor"] });
    const bad = [];
    const line = async (w, fu) => (await ask(F.tok, w, fu)).lines.join(" ");

    // Item 1: every total nets full and partial refunds as Finance does; refunds are counted.
    const tdy = await fig("gifts", { from: today, to: today }), cy = await fig("gifts", { from: `${ty}-01-01`, to: today });
    const [net] = await q(`SELECT COALESCE(SUM(ROUND(g.amount*100)),0)::bigint AS c FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
                            WHERE g.org_id=$1 AND d.deleted_at IS NULL AND LEFT(g.date,10)=$2 AND COALESCE(g.type,'') NOT IN ('soft_credit','matching')`, [ORG, today]);
    ok("§8 item 1: the planted partial refunds are today's, and Reports' figure nets them (the money rows' own sum)", figCents(tdy) === Number(net.c), { fig: figCents(tdy), net: net.c });
    for (const [w, want] of [["How much did we raise today?", figCents(tdy)], [`How much have we raised in calendar year ${ty}?`, figCents(cy)], [`How much did we raise in ${MN[tm - 1]}?`, figCents(await fig("gifts", { from: `${today.slice(0, 8)}01`, to: today }))]]) {
      const l = await line(w); if (centsIn(l) !== want) bad.push(`item 1 "${w}": ${l} want ${want}`);
    }
    const byFund = await line("What is our total by fund?"), all = await fig("gifts", { from: "1900-01-01", to: today });
    const fundCents = [...byFund.matchAll(/(?:: |; )[^:;$]+ \$([\d,]+(?:\.\d{2})?)/g)].map(m => Math.round(Number(m[1].replace(/,/g, "")) * 100));
    if (!/^By fund/.test(byFund) || nIn(byFund, /Together \$([\d,]+(?:\.\d{2})?)/) * 100 !== figCents(all) || fundCents.reduce((a, b) => a + b, 0) !== figCents(all)) bad.push(`item 1 by fund: ${byFund} want ${figCents(all)}`);
    const [rf] = await q(`SELECT COUNT(*)::int AS n, COALESCE(-SUM(ROUND(g.amount*100)),0)::bigint AS c FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
                           WHERE g.org_id=$1 AND d.deleted_at IS NULL AND g.amount < 0 AND LEFT(g.date,10) BETWEEN $2 AND $3`, [ORG, `${ty}-01-01`, `${ty}-12-31`]);
    for (const w of ["How many gifts were refunds this year?", "How many refunds have we had this year?", "How much have we refunded this year?"]) {
      const l = await line(w); if (nIn(l, /^([\d,]+) refund rows?/) !== rf.n || centsIn(l.replace(/^[^$]*?\(/, "")) == null || !l.includes(usd(Number(rf.c)) + " returned") || /never charge, refund/.test(l)) bad.push(`item 1 "${w}": ${l} want ${rf.n} rows ${rf.c}`);
    }
    if (!/never charge, refund/.test(await line("Refund Dorian's gift"))) bad.push("item 1: a request to refund is no longer refused");

    // Item 2: "gave more than" with a period is the amount summed in it, said "in total in <month>".
    const [{ n: over500 }] = await q(`SELECT COUNT(*)::int AS n FROM (SELECT g.donor_id FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
        WHERE g.org_id=$1 AND d.deleted_at IS NULL AND LEFT(g.date,7)=$2 AND COALESCE(g.type,'') NOT IN ('soft_credit','matching') GROUP BY g.donor_id HAVING SUM(g.amount) > 500) x`, [ORG, lmDay(1).slice(0, 7)]);
    const a2 = await ask(F.tok, `Who gave more than $500 in ${MN[lm.m - 1]}?`), l2 = a2.lines.join(" ");
    const p2 = ((((a2.raw.lines || []).find(l => l.answer) || {}).answer || {}).people || []).map(x => x.name);
    if (!new RegExp(`in total in ${MN[lm.m - 1]} ${lm.y}`).test(l2) || !p2.includes("Imogen Saltcombe") || !p2.includes("Thaddeus Wrenmoor") || nIn(l2.replace(/^(\w+)/, m => String(["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"].indexOf(m)).replace(/^-1$/, m)), /^([\d,]+) people match/) !== over500 || /Nobody/.test(l2)) bad.push(`item 2: ${l2} want ${over500}`);
    if (/Nobody|Their Lifetime/i.test(await line("Which donors gave more than $1,000 in their lifetime?"))) bad.push("item 2: lifetime threshold");

    // Item 3: relative dates read relative, in the org's day.
    const ly = await fig("gifts", { from: `${ty - 1}-${String(tm).padStart(2, "0")}-01`, to: `${ty - 1}-${String(tm).padStart(2, "0")}-${new Date(Date.UTC(ty - 1, tm, 0)).getUTCDate()}` });
    for (const w of ["How much did we raise this month last year?", "How much did we raise the same month last year?"]) {
      const l = await line(w); if (centsIn(l) !== figCents(ly) || !l.includes(`${MN[tm - 1]} ${ty - 1}`)) bad.push(`item 3 "${w}": ${l} want ${figCents(ly)}`);
    }
    const lq = Math.floor((tm - 1) / 3) === 0 ? { y: ty - 1, q: 4 } : { y: ty, q: Math.floor((tm - 1) / 3) };
    const lqf = await fig("gifts", { from: `${lq.y}-${String(3 * lq.q - 2).padStart(2, "0")}-01`, to: `${lq.y}-${String(3 * lq.q).padStart(2, "0")}-${new Date(Date.UTC(lq.y, 3 * lq.q, 0)).getUTCDate()}` });
    { const l = await line("How much did we raise last quarter?"); if (!(centsIn(l) === figCents(lqf) || (figCents(lqf) === 0 && /^Nothing was raised/.test(l)))) bad.push(`item 3 last quarter: ${l}`); }

    // Item 4: a follow-up keeps its subject; a list of gifts is its rows; a near-exact name is found.
    const top = await ask(F.tok, "Who are our top 5 donors?");
    const second = ((((top.raw.lines || []).find(l => l.answer) || {}).answer || {}).people || [])[1] || {};
    const more = await ask(F.tok, "Tell me more about the second one", top.id);
    if (!second.name || !(more.lines[0] || "").startsWith(second.name) || /couldn't find/.test(more.lines.join(" "))) bad.push(`item 4 second one: ${more.lines.join(" ")} want ${second.name}`);
    const they = await ask(F.tok, `And how much did they give in ${MN[tm - 1]}?`, more.id);
    const theyWant = figCents(await fig("gifts", { from: `${today.slice(0, 8)}01`, to: today, donor: second.donorId }));
    if (!(they.lines[0] || "").startsWith(second.name) || /no one named/.test(they.lines.join(" ")) || !((centsIn(they.lines[0]) === theyWant) || (theyWant === 0 && /gave nothing/.test(they.lines[0])))) bad.push(`item 4 they: ${they.lines.join(" ")} want ${theyWant}`);
    const fw = await fig("gifts", { from: `${ty}-01-01`, to: today, donor: F.P.Fenwick });
    const fl = await line("List every gift Fenwick gave this year");
    if (!/^Fenwick Holdings, Inc\. gave/.test(fl) || nIn(fl, /gave ([\d,]+) gifts?/) !== fw.rows.filter(r => Number(r.amount) > 0).length || !fl.includes(usd(figCents(fw)) + " in all")) bad.push(`item 4 Fenwick's gifts: ${fl}`);
    const gl = await line("Show me gifts over $10,000");
    if (nIn(gl, /each on its own, ([\d,]+) gifts?/) !== 1 || !/\$24,000 on .* from Fenwick Holdings, Inc\./.test(gl)) bad.push(`item 4 gifts over: ${gl}`);
    const wl = await line("Tell me about W1 Giving Test");
    if (!/^W1 Giving Test Dec6\b/.test(wl)) bad.push(`item 4 W1: ${wl}`);

    // Item 5: counts say what they counted, and read the screen's function.
    const tl = await line("How many tasks are overdue?");
    if (!/Counted: Tasks lists every task that is not done/.test(tl)) bad.push(`item 5 tasks: ${tl}`);
    const R = require("../shared/numbers/reach");
    const noMail = (await Promise.all(["mail", "none"].map(p => { const x = R.reachRowsSql(ORG, p); return q(x.sql.replace(/\?/g, (() => { let i = 0; return () => `$${++i}`; })()), x.args); }))).flat();
    const el = await line("List donors with no email");
    if (nIn(el, /^([\d,]+) donors have no email/) !== noMail.length && !(noMail.length === 1 && /^One donor has no email/.test(el)) || !/Odalys Penwarden/.test(el) || /Barnaby Quillon/.test(el) || !/Counted:/.test(el)) bad.push(`item 5 no email: ${el} want ${noMail.length}`);

    // Item 6: the call-first answer is Home's number 1, for today, and ends whole.
    const five = ((await api("GET", "/home/five", F.tok)).body || {}).open || [];
    const cl = await line("Which donor should I call first today?");
    if (!five.length || !cl.startsWith(`Call ${five[0].name} first today`) || /tomorrow/i.test(cl) || /(?:^|\s)\d{1,2}\.\s+(?=\d{1,2}\.\s|$)/.test(cl)) bad.push(`item 6: ${cl} want ${five[0] && five[0].name}`);
    // The officer: the org's figures are the admin's, word for word; her tasks are her own Mine, and say what they counted.
    for (const w of ["How many refunds have we had this year?", "What is our total by fund?", `Who gave more than $500 in ${MN[lm.m - 1]}?`, "How much did we raise this month last year?",
      "List every gift Fenwick gave this year", "Show me gifts over $10,000", "Tell me about W1 Giving Test", "List donors with no email"]) {
      const [a, o] = [await line(w), (await ask(F.off, w)).lines.join(" ")];
      if (a !== o) bad.push(`officer "${w}": ${o} — admin: ${a}`);
    }
    { const o = (await ask(F.off, "How many tasks are overdue?")).lines.join(" "); if (!/your own, the Mine count/.test(o) || !/Counted: Tasks lists/.test(o)) bad.push(`officer tasks: ${o}`); }
    if (/\.\./.test(gl) || /\.\./.test(fl)) bad.push(`item 4 double stop: ${gl} | ${fl}`);
    ok("§8 ATLAS-20: every quoted prompt answers the screen's own figure (refunds netted and counted, a threshold in a month, relative dates, follow-ups, gift lists, counts that say what they counted, call first)", bad.length === 0, bad);
    void w1;
  }

  // ── §9 ATLAS-21 items 2 to 6: Jarvis's quoted prompts (7 to 8 Dec), AI off ─────
  // §8 left refunds dated today ($30 partial, $100 full), so this month and the past month have a gross and a net.
  {
    const MN = ["January","February","March","April","May","June","July","August","September","October","November","December"];
    const today = F.today, tm = Number(today.slice(5, 7)), ty = Number(today.slice(0, 4));
    const lm = tm === 1 ? { y: ty - 1, m: 12 } : { y: ty, m: tm - 1 };
    const first = `${today.slice(0, 8)}01`;
    const fig = async (src, params) => (await api("GET", `/figures/${src}/rows?${new URLSearchParams(params)}`, F.tok)).body || {};
    const figCents = b => Math.round(Number(b.value || 0) * 100);
    const line = async (w, fu, tok = F.tok) => (await ask(tok, w, fu)).lines.join(" ");
    const give = async (id, amount, date) => { const r = await api("POST", `/donors/${id}/gifts`, F.tok, { type: "one-time", amount, date, method: "check" }); return (r.body.gift || r.body).id; };
    const mk = async nm => { const r = (await api("POST", "/donors", F.tok, { name: nm, email: `${nm.toLowerCase().replace(/ /g, ".")}@fixture.invalid` })).body; return r.id || (r.donor && r.donor.id); };
    // The test's own sums: the money rows in a span, all of them (net) and those above zero (gross, before refunds).
    const basis = async (from, to) => {
      const [r] = await q(`SELECT COALESCE(SUM(ROUND(g.amount*100)),0)::bigint AS net, COALESCE(SUM(ROUND(g.amount*100)) FILTER (WHERE g.amount > 0),0)::bigint AS gross
          FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
         WHERE g.org_id=$1 AND d.deleted_at IS NULL AND COALESCE(g.type,'') NOT IN ('soft_credit','matching')
           AND (($2::text IS NULL AND (g.date IS NULL OR LEFT(g.date,10) <= $3)) OR LEFT(g.date,10) BETWEEN $2 AND $3)`, [ORG, from, to]);
      return { net: Number(r.net), gross: Number(r.gross) };
    };
    // Item 3: a person named for a month.
    const april = await mk("April Thornquist");
    await give(april, 70, CLOCK.dayOffset(-1));
    // Item 5: a gift from before the org began with Steward waits for thanks in no screen's window, but is on file.
    await give(await mk("Ottoline Ferrars"), 55, `${ty - 4}-03-03`);
    const bad = [];

    // Item 2: every phrasing of "total amount" reads the one figure, "after refunds" and "gross" are honoured, and
    // the Counted line says which.
    const life = await basis(null, today), finAll = ((await api("GET", "/finance/summary", F.tok)).body.ledgerStatus || {}).all || {};
    if (life.net === life.gross) bad.push("item 2 fixture: the lifetime has no refund in it");
    for (const w of ["What is the total amount of all our gifts?", "What is the total amount given, after refunds?", "What's our total amount donated, net of refunds?"]) {
      const l = await line(w); if (centsIn(l) !== finAll.cents || centsIn(l) !== life.net || !/Counted:[^.]*refunds taken off/.test(l)) bad.push(`item 2 "${w}": ${l} want net ${life.net}`);
    }
    for (const w of ["What is the total amount given, before refunds?", "What is our gross total giving?"]) {
      const l = await line(w); if (centsIn(l) !== life.gross || !/Counted:[^.]*gross, before refunds/.test(l)) bad.push(`item 2 "${w}": ${l} want gross ${life.gross}`);
    }
    const pm = { from: CLOCK.dayOffset(-29), to: today }, pmB = await basis(pm.from, pm.to);
    const sinceB = await basis(`${lm.y}-${String(lm.m).padStart(2, "0")}-01`, today);
    for (const [w, want, gross] of [
      ["What is the total amount given in the past month?", figCents(await fig("gifts", pm)), false],
      ["What was the total amount given in the past month, after refunds?", pmB.net, false],
      ["What was the gross amount given in the past month?", pmB.gross, true],
      [`What is the total amount given since ${MN[lm.m - 1]} 1?`, sinceB.net, false],
      [`What is the total amount given between ${MN[lm.m - 1]} 1 and ${MN[tm - 1]} ${Number(today.slice(8, 10))}?`, sinceB.net, false],
      ["What is the total amount given this month before refunds?", (await basis(first, today)).gross, true],
    ]) {
      const l = await line(w);
      if (centsIn(l) !== want || !(gross ? /Counted:[^.]*gross, before refunds/ : /Counted:[^.]*refunds taken off/).test(l)) bad.push(`item 2 "${w}": ${l} want ${want}`);
    }
    if (pmB.net === pmB.gross) bad.push("item 2 fixture: the past month has no refund in it");
    const monthNet = figCents(await fig("gifts", { from: first, to: today }));
    { const l = await line(`List the gifts in ${MN[tm - 1]}`); if (!l.includes(`${usd(monthNet)} in all`) || !/refunds taken off/.test(l) || !/Counted:/.test(l)) bad.push(`item 2 list: ${l} want ${monthNet} in all`); }

    // Item 3: a superlative and a period is a ranking (Reports > Top donors over those days); a month is never a person.
    const top1 = async (from, to) => ((await api("GET", `/reports/top-donors?scope=period&limit=1&from=${from}&to=${to}`, F.tok)).body.rows || [])[0] || {};
    const tm1 = await top1(first, today), lm1 = await top1(`${lm.y}-${String(lm.m).padStart(2, "0")}-01`, `${lm.y}-${String(lm.m).padStart(2, "0")}-${new Date(Date.UTC(lm.y, lm.m, 0)).getUTCDate()}`);
    const b1 = await ask(F.tok, "Who is our biggest donor this month?"), b1l = b1.lines.join(" ");
    if (!tm1.name || !b1l.includes(`is ${tm1.name}: ${usd(Math.round(Number(tm1.total) * 100))}`)) bad.push(`item 3 this month: ${b1l} want ${tm1.name}`);
    const b2l = await line(`Who was our biggest donor in ${MN[lm.m - 1]}?`);
    const lmWant = lm1.name ? `is ${lm1.name}: ${usd(Math.round(Number(lm1.total) * 100))}` : "(no giver last month)";
    if (!b2l.includes(lmWant) || lm1.name === tm1.name) bad.push(`item 3 last month: ${b2l} want ${lmWant} (this month's is ${tm1.name})`);
    const b3l = await line(`What about ${MN[lm.m - 1]}?`, b1.id);
    if (!b3l.includes(lmWant)) bad.push(`item 3 "What about ${MN[lm.m - 1]}?" after it: ${b3l} want ${lmWant}`);
    for (const w of [`${MN[lm.m - 1]}?`, `What about ${MN[lm.m - 1]}?`]) { const l = await line(w); if (/couldn't find|No one named|add them first/i.test(l)) bad.push(`item 3 "${w}" read as a person: ${l}`); }
    { const l = await line("Tell me about April"); if (!/April Thornquist/.test(l)) bad.push(`item 3 a person named April: ${l}`); }

    // Item 4: waiting to post is Finance's Post to the books (shared/numbers/waitingToPost.js), "none" included, counted.
    const lp = (await api("GET", "/finance/ledger-post", F.tok)).body || {};
    for (const w of ["What is waiting to post?", "Which gifts are waiting to post to QuickBooks?", "How many gifts are waiting to post?", "Anything waiting to post?"]) {
      const l = await line(w);
      const okN = lp.waiting && (lp.waiting.n ? new RegExp(`\\b${lp.waiting.n} gifts? (?:is|are) waiting to post`).test(l) && l.includes(usd(lp.waiting.cents)) : /^Nothing is waiting to post/.test(l));
      if (!okN || !/Counted:/.test(l)) bad.push(`item 4 "${w}": ${l} want ${JSON.stringify(lp.waiting)}`);
    }

    // ATLAS-29: where the money sits, in each wording the fleet was answered wrongly in, against Finance's own card and list. Planted:
    // fundBalance.js answering with the card's `received` (this fiscal year) instead of its balance turns every fund line red.
    const [had] = await q("SELECT id FROM fin_funds WHERE org_id=$1 AND name='General Operating'", [ORG]), GO = had ? had.id : "f_a16_go";   // a new org has one of its own
    if (!had) await q("INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($2,$1,'General Operating',false)", [ORG, GO]);
    const before = (((await api("GET", "/finance/funds-detail", F.tok)).body || {}).funds || []).find(f => f.id === GO) || { balanceCents: 0, outCents: 0 };
    await q("INSERT INTO fin_transactions (id,org_id,date,description,amount,type,fund_id,source) VALUES ('t_a16_1',$1,'2024-09-09','Opening',4000,'income',$3,'manual'), ('t_a16_2',$1,$2,'Printing',250.25,'expense',$3,'manual')", [ORG, today, GO]);
    await q("INSERT INTO giving_pages (id,org_id,slug,title,status,created_by,created_by_name) VALUES ('gp_a16_wd',$1,'winter-drive','Winter Drive','active','system:test','test')", [ORG]);
    const card = ((await api("GET", "/finance/funds-detail", F.tok)).body || {}), go = (card.funds || []).find(f => f.id === GO) || {};
    if (go.balanceCents !== before.balanceCents + 374975 || (go.received || {}).cents === go.balanceCents) bad.push(`ATLAS-29 fixture: ${JSON.stringify(go)}`);
    const LYB = require("../shared/populationWords.js").population("lybunt").sentence;
    for (const [topic, wordings, door] of require("../scripts/ci/atlas-consistency").MONEY) for (const w of door ? [] : wordings) {
      const l = await line(w);
      const want = { fund_balance: [usd(go.balanceCents), "on the books, every year"], all_funds: [usd(card.total.balanceCents), "on the books, every year"], fund_spent: [usd(25025), "this fiscal year"],
        waiting_to_post: ["waiting to post", "Counted:"], lybunt: [LYB], lapsed_or_lybunt: [LYB], no_goal: ["Winter Drive", "no goal set"] }[topic];
      const miss = want.filter(x => !l.includes(x)); if (miss.length || /in the bank|doesn't (?:track|record)|couldn't find/i.test(l)) bad.push(`ATLAS-29 "${w}": ${l} want ${miss.join(" and ")}`);
    }

    // Item 5: a bare thank-you count says its period; with Home's shorter window it says both.
    const ack = ((await api("GET", "/acknowledgments/backlog", F.tok)).body || {});
    const sent = Number((await fig("thanks-marked", { from: "1900-01-01", to: today })).totalRows || 0);
    for (const w of ["How many thank-yous have we sent?", "How many thank-you notes have we sent so far?"]) {
      const l = await line(w); if (nIn(l, /^([\d,]+) (?:gifts? (?:has|have) been thanked|thank-yous?)/) !== sent || !/all time/.test(l) || !/Counted:/.test(l)) bad.push(`item 5 "${w}": ${l} want ${sent}`);
    }
    const sinceW = CLOCK.dayOffset(-10), sentSince = Number((await fig("thanks-marked", { from: sinceW, to: today })).totalRows || 0);
    { const l = await line(`How many thank-yous have we sent since ${MN[Number(sinceW.slice(5, 7)) - 1]} ${Number(sinceW.slice(8, 10))}?`); if (nIn(l, /^([\d,]+) (?:gifts? (?:has|have) been thanked|thank-yous?)/) !== sentSince) bad.push(`item 5 since: ${l} want ${sentSince}`); }
    const allWait = Number((await fig("unthanked", { since: "1900-01-01", to: today })).totalRows || 0);
    if (!(allWait > (ack.waiting || {}).n)) bad.push(`item 5 fixture: nothing waits from before ${ack.since} (${allWait} vs ${(ack.waiting || {}).n})`);
    for (const w of ["How many thank-yous?", "What's our thank-you count?", "How many thank-yous do we owe?"]) {
      const l = await line(w);
      if (nIn(l, /^([\d,]+) gifts? \(/) !== ack.waiting.n || !/since /.test(l) || !l.includes(`all time, ${allWait} gifts`)) bad.push(`item 5 "${w}": ${l} want ${ack.waiting.n} since, ${allWait} all time`);
    }

    // Item 6: a goal's "left to raise" in any wording is Home's goal card, the same line every time.
    const goal = ((await api("GET", "/home/annual-goal", F.tok)).body || {}).running || [];
    const ye = goal.find(g => /^Year-end \d{4}$/.test(g.name));
    const same = [];
    for (const w of ["What is left to raise for the year-end goal?", `${ye ? ye.name : "Year-end"} remaining`, "How much do we still need to raise for the year-end goal?", "What's left on the year-end goal?"]) {
      const ls = []; for (let i = 0; i < 3; i++) ls.push(await line(w));
      if (!ye || !ls[0].includes(usd(ye.goalCents - ye.raisedCents) + " left") || !ls[0].includes(usd(ye.goalCents))) bad.push(`item 6 "${w}": ${ls[0]}`);
      if (ls.some(x => x !== ls[0])) same.push(`${w}: ${ls.join(" ≠ ")}`);
    }
    if (same.length) bad.push(`item 6: the same words answered differently: ${same.join(" | ")}`);
    // The officer reads the same org figures.
    for (const w of ["What is the total amount given in the past month?", "Who is our biggest donor this month?", "What is waiting to post?", "What is left to raise for the year-end goal?"]) {
      const [a, o] = [await line(w), await line(w, null, F.off)]; if (a !== o) bad.push(`officer "${w}": ${o} — admin: ${a}`);
    }
    for (const b of bad) console.log("    §9 · " + b);
    ok("§9 ATLAS-21: totals net refunds and say their basis, rankings by period, waiting to post, thank-you counts with their period, goal left in any words", bad.length === 0, bad);
  }

  // ── §10 ATLAS-22: Jarvis's quoted prompts (8 to 9 Dec), AI off ─────────────
  // §8 left partial refunds dated today on a $40 gift ($15 twice), so this month's list has a person whose gross ≠ net.
  {
    const MN = ["January","February","March","April","May","June","July","August","September","October","November","December"];
    const today = F.today, tm = Number(today.slice(5, 7)), ty = Number(today.slice(0, 4)), first = `${today.slice(0, 8)}01`;
    const fig = async (src, params) => (await api("GET", `/figures/${src}/rows?${new URLSearchParams(params)}`, F.tok)).body || {};
    const figCents = b => Math.round(Number(b.value || 0) * 100);
    const say = d => `${MN[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
    const line = async (w, fu, tok = F.tok) => (await ask(tok, w, fu)).lines.join(" ");
    const answerOf = r => ((r.raw.lines || []).find(l => l.answer && l.answer.people) || {}).answer || {};
    const askBox = async (w, tok = F.tok) => ((await api("POST", "/ask", tok, { text: w })).body || {}).sentence || "";
    const basis = async (from, to) => {
      const [r] = await q(`SELECT COALESCE(SUM(ROUND(g.amount*100)),0)::bigint AS net FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
         WHERE g.org_id=$1 AND d.deleted_at IS NULL AND COALESCE(g.type,'') NOT IN ('soft_credit','matching')
           AND (($2::text IS NULL AND (g.date IS NULL OR LEFT(g.date,10) <= $3)) OR LEFT(g.date,10) BETWEEN $2 AND $3)`, [ORG, from, to]);
      return Number(r.net);
    };
    const bad = [];

    // Item 1: a list's per-person figure is the person's net for the period, the same source as the Donors list
    // (donor-gifts-between). Planted defect: a row that reads the gross ($40 where $10 is left after two $15 refunds).
    const mon = await ask(F.tok, `Who gave in ${MN[tm - 1]}?`);
    const ppl = answerOf(mon).people || [];
    let refunded = 0;
    for (const p of ppl) {
      // ATLAS-26: a person filed as several records (one name, one email) is one row with what all of them gave.
      const recs = (await q(`SELECT b.id FROM donors a JOIN donors b ON b.org_id=a.org_id AND b.deleted_at IS NULL AND (b.id=a.id OR (b.name=a.name AND NULLIF(b.email,'')=a.email)) WHERE a.id=$1`, [p.donorId])).map(r => r.id);
      let want = 0; for (const donor of recs) want += figCents(await fig("donor-gifts-between", { donor, from: first, to: today }));
      const [g] = await q(`SELECT COALESCE(SUM(ROUND(amount*100)) FILTER (WHERE amount > 0),0)::bigint AS gross FROM gifts WHERE org_id=$1 AND donor_id=ANY($2::text[]) AND LEFT(date,10) BETWEEN $3 AND $4 AND COALESCE(type,'') NOT IN ('soft_credit','matching')`, [ORG, recs, first, today]);
      if (Number(g.gross) !== want) refunded++;
      if (centsIn(p.amount) !== want) bad.push(`item 1 ${p.name}: the list says ${p.amount}, the Donors list's figure is ${usd(want)}`);
    }
    if (!ppl.length || !refunded) bad.push(`item 1 fixture: no one in ${MN[tm - 1]}'s list has a refund (${ppl.length} listed)`);

    // Item 2: date words. "in total" is the lifetime, "in calendar YYYY" the calendar year, "after <date>" the days after it,
    // "after refunds this year" the fiscal year's net, stated as raised.
    const finAll = ((await api("GET", "/finance/summary", F.tok)).body.ledgerStatus || {}).all || {};
    const fyStart = tm >= 7 ? `${ty}-07-01` : `${ty - 1}-07-01`;
    const after = CLOCK.dayOffset(-20), dayAfter = CLOCK.dayOffset(-19);
    for (const [w, want] of [["How much have we raised in total?", finAll.cents], [`How much did we raise in calendar ${ty}?`, await basis(`${ty}-01-01`, today)],
      [`How much did we raise after ${say(after)}?`, await basis(dayAfter, today)], ["How much did we raise after refunds this year?", await basis(fyStart, today)]]) {
      const l = await line(w); if (centsIn(l) !== want || !/^(?:You raised|Your lifetime total is)/.test(l)) bad.push(`item 2 "${w}": ${l} want ${usd(want)}`);
    }
    { const l = await line("How much has the Annual Fund raised?"); if (/can't read "?annual|read "annual"|annual.*(?:a date|as a date)/i.test(l)) bad.push(`item 2 Annual Fund read as a date: ${l}`); }

    // Item 3: limits in digits or words, up to the cap; over it, the cap is said.
    for (const w of ["List our top 5 donors this year", "Show me the donors who gave the most this year, five of them"]) {
      const r = await ask(F.tok, w); const n = (answerOf(r).people || []).length;
      if (n !== 5 || !/top 5/.test(r.lines.join(" "))) bad.push(`item 3 "${w}": ${n} people — ${r.lines.join(" ")}`);
    }
    { const top = await ask(F.tok, "Who are our top donors this year?"); const all = answerOf(top).people || [];
      const r = await ask(F.tok, "Show me five of them", top.id); const got = answerOf(r).people || [];
      if (got.length !== Math.min(5, all.length) || got.some((p, i) => p.donorId !== all[i].donorId)) bad.push(`item 3 "five of them": ${r.lines.join(" ")}`); }
    // FIX-75 item 6: a list of 50 or more with the Top 100 off says it is off (this org never turned it on); on, it caps at 50.
    { const on = ((await q(`SELECT top100_enabled FROM orgs WHERE id=$1`, [ORG]))[0] || {}).top100_enabled === true;
      const l = await line("Who are our top 60 donors this year?");
      if (on ? !/up to 50/.test(l) : l !== require("../server/majorGifts/top100Switch").OFF_LINE) bad.push(`item 3 over the cap: ${l}`); }

    // Item 4: a follow-up keeps its subject and days; each part of a question in parts answers; ordinals resolve on the last list.
    { const t = await ask(F.tok, `How much did we raise in ${MN[tm - 1]}?`);
      const l = await line("And how much of that was refunded?", t.id);
      const [rf] = await q(`SELECT COUNT(*)::int AS n FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id WHERE g.org_id=$1 AND g.amount < 0 AND d.deleted_at IS NULL AND LEFT(g.date,10) BETWEEN $2 AND $3`, [ORG, first, today]);
      if (nIn(l, /^([\d,]+) refund rows?/) !== rf.n || !/The rows: /.test(l)) bad.push(`item 4 refunded follow-up: ${l} want ${rf.n} rows`); }
    { const r = await ask(F.tok, `How much did we raise in ${MN[tm - 1]}, and who gave the most?`);
      if (r.lines.length < 2 || !/^You raised/.test(r.lines[0]) || !/biggest donor/.test(r.lines[1] || "")) bad.push(`item 4 two parts: ${r.lines.join(" | ")}`); }
    { const r = await ask(F.tok, "How much did we raise last month? Also, who are our top 3 donors this year?");
      if (r.lines.length < 2 || !/top 3 donors/.test(r.lines.join(" "))) bad.push(`item 4 "Also,": ${r.lines.join(" | ")}`); }
    { const second = ppl[1]; const l = await line("Tell me about the second one", mon.id);
      if (!second || !l.startsWith(second.name)) bad.push(`item 4 ordinal: ${l} want ${second && second.name}`); }

    // Item 5: counts count the right thing.
    const D = await import("../shared/atlasDates.js"); const wk = D.periodOf("this week", today);
    const wkRows = await require("../server/figures").allRows(ORG, { key: "gifts", params: { from: wk.from, to: wk.to } }, {});
    const wkN = wkRows.filter(r => r.counted === true).length;
    { const l = await line("How many gifts did we get this week?"); if (nIn(l, /^You received ([\d,]+) gifts?/) !== wkN) bad.push(`item 5 week: ${l} want ${wkN}`); }
    const since = CLOCK.dayOffset(-10), waitN = Number((await fig("unthanked", { since, to: today })).totalRows || 0);
    { const l = await line(`How many thank-yous since ${say(since)}?`); if (nIn(l, /^([\d,]+) gifts? \(/) !== waitN || !/waiting to be thanked/.test(l)) bad.push(`item 5 thank-yous since: ${l} want ${waitN} waiting`); }
    { const l = await line("How many gifts were refunded this year?"); if (!/The rows: /.test(l)) bad.push(`item 5 refund rows not listed: ${l}`); }

    // Item 6: today's changes, and the Ask box says what Atlas says for the same words.
    { const l = await line("What changed in our data today?"); if (!/^(?:Today|Nothing changed today) \(/.test(l)) bad.push(`item 6 today: ${l}`); }
    for (const w of ["What is waiting to post?", "How much have we raised in total?", "How many gifts did we get this week?"]) {
      const [a, b] = [(await ask(F.tok, w)).lines[0], await askBox(w)]; if (a !== b) bad.push(`item 6 Ask box "${w}": ${b} — Atlas: ${a}`);
    }
    // The officer reads the same org figures.
    for (const w of ["How much have we raised in total?", "How many gifts did we get this week?", `How many thank-yous since ${say(since)}?`, "List our top 5 donors this year"]) {
      const [a, o] = [await line(w), await line(w, null, F.off)]; if (a !== o) bad.push(`officer "${w}": ${o} — admin: ${a}`);
    }
    for (const b of bad) console.log("    §10 · " + b);
    ok("§10 ATLAS-22: list rows net, date words, limits, follow-ups and parts, counts, today's changes, the Ask box the same", bad.length === 0, bad);
  }

  // ── §11 ATLAS-23: Jarvis's quoted prompts (9 to 10 Dec), AI off ───────────
  // Planted defects (each turns §11 red): homeAsk.askShape without sentenceParts/counted (item 1, today's empty
  // "Answer ready"); campaignAsk.readBrief returning null (item 2, "I couldn't find the Annual Fund"); showMe's
  // yearSpans returning null (item 3, calendar 2026 beside the fiscal top 5); bareName.read returning null (item 4,
  // "Start with Fenwick Holdings, Inc. Last gave $25").
  {
    const today = F.today, ty = Number(today.slice(0, 4));
    const AD = await import("../shared/askDrawable.js");
    const box = async (w, tok = F.tok) => (await api("POST", "/ask", tok, { text: w })).body || {};
    const drawn = a => (Array.isArray(a.sentenceParts) ? a.sentenceParts.map(p => (typeof p === "string" ? p : p.words || "#")).join("").trim() : "");
    const LIFE = require("../shared/numbers/lifetime").LIFETIME("d");
    const bad = [];
    // Two Annual Funds, last year's and this one (dates hold today), the walk org's shape; this one raised $250 from two people.
    await q(`INSERT INTO campaigns (id,org_id,name,type,status,goal_amount,start_date,end_date) VALUES
               ('cmp_a23_af0',$1,$2,'appeal','draft',15000,$3::date,$4::date), ('cmp_a23_af1',$1,$5,'appeal','draft',20000,$6::date,$7::date)`,
      [ORG, `Annual Fund ${ty - 1}`, `${ty - 1}-01-01`, `${ty - 1}-12-31`, `Annual Fund ${ty}`, `${ty}-01-01`, `${ty}-12-31`]);
    const g1 = await api("POST", `/donors/${F.P.Cosima}/gifts`, F.tok, { type: "one-time", amount: 150, date: CLOCK.dayOffset(-2), method: "check" });
    const g2 = await api("POST", `/donors/${F.P.Dorian}/gifts`, F.tok, { type: "one-time", amount: 100, date: CLOCK.dayOffset(-2), method: "check" });
    await q(`UPDATE gifts SET campaign_id='cmp_a23_af1' WHERE org_id=$1 AND id = ANY($2::text[])`, [ORG, [(g1.body.gift || g1.body).id, (g2.body.gift || g2.body).id]]);
    // Two people share a surname (a bare name with several matches).
    const h2 = await api("POST", "/donors", F.tok, { name: "Hollis Brackwater", email: "hollis.brackwater@fixture.invalid" });
    const hid2 = h2.body && (h2.body.id || (h2.body.donor && h2.body.donor.id));
    await api("POST", `/donors/${hid2}/gifts`, F.tok, { type: "one-time", amount: 45, date: CLOCK.dayOffset(-30), method: "check" });

    // Item 1: Reports' Ask box draws a sentence and a Counted line for the lifetime question, Atlas's words.
    for (const w of ["What is our lifetime total giving, all time?", "Brief me on the Annual Fund", "Fenwick"]) {
      const [a, at] = [await box(w), await ask(F.tok, w)];
      if (!(a.answered && AD.drawable(a) && drawn(a).length && String(a.counted || "").trim() && a.sentence === at.lines[0] && at.lines[0].startsWith(drawn(a))))
        bad.push(`item 1 Ask box "${w}": drew "${drawn(a)}" counted "${a.counted || ""}" — Atlas: ${at.lines[0]}`);
    }
    // Item 2: a briefing's topic is the org's campaign: raised, goal and donors, never a person not found.
    for (const w of ["Brief me on the Annual Fund", "Tell me about the Annual Fund", "Give me a briefing on our Annual Fund"]) {
      const l = (await ask(F.tok, w)).lines.join(" ");
      if (!new RegExp(`^Annual Fund ${ty}\\b`).test(l) || !/\$250\b/.test(l) || !/\$20,000\b/.test(l) || !/\b2 donors have given to it\b/.test(l) || /couldn't find|Add them first/.test(l)) bad.push(`item 2 "${w}": ${l}`);
    }
    // Item 3: one conversation, one "this year": the threshold and the top 5 say the same span, the org's year.
    const T = await import("../shared/askCatalog.js");
    const yr = T.resolvePeriod({ kind: "this_year" }, { today, fyStartMonth: 7 });
    // ATLAS-24 item 3: people, not records: one name and one email is one person (Quentin, filed three times in §7).
    const [cnt] = await q(`SELECT COUNT(DISTINCT LOWER(x.name) || '|' || LOWER(COALESCE(x.email, x.donor_id)))::int AS n FROM (SELECT g.donor_id, MIN(d.name) AS name, MIN(d.email) AS email FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
        WHERE g.org_id=$1 AND d.deleted_at IS NULL AND COALESCE(g.type,'') NOT IN ('soft_credit','matching') AND LEFT(g.date,10) BETWEEN $2 AND $3
        GROUP BY g.donor_id HAVING SUM(g.amount) > 100) x`, [ORG, yr.from, yr.to]);
    { const th = await ask(F.tok, "Which donors gave more than $100 this year?");
      const top = await ask(F.tok, "List our top 5 donors this year", th.id);
      const tl = th.lines.join(" "), pl = top.lines.join(" ");
      const yspan = yr.label.replace(/^this year \((.+)\)$/, "$1");   // "Jul 2026 – Jun 2027", said by both
      if (!/this year/.test(tl) || !tl.includes(yspan) || new RegExp(`in ${ty}\\b`).test(tl) || !pl.includes(yr.label)) bad.push(`item 3 one "this year": threshold "${tl}" — top 5 "${pl}" — want ${yr.label}`);
      if (nIn(tl, /^([\d,]+|One|Two|Three|Four|Five|Six|Seven|Eight|Nine) (?:people|person) match/) !== cnt.n && !(cnt.n < 10 && new RegExp(`^${["No","One","Two","Three","Four","Five","Six","Seven","Eight","Nine"][cnt.n]} (?:people|person) match`).test(tl))) bad.push(`item 3 threshold count: ${tl} want ${cnt.n}`);
      const bx = await box("Which donors gave more than $100 this year?");
      if (!String(bx.sentence || "").includes(yspan)) bad.push(`item 3 Ask box threshold: ${bx.sentence}`); }
    // Item 4: a bare name is "Tell me about": lifetime, this year, last gift, next step; several matches each with a lifetime.
    { const t0 = performance.now(); const r = await ask(F.tok, "Fenwick"); const ms = performance.now() - t0;
      const [lf] = await q(`SELECT ROUND(${LIFE} * 100)::bigint c FROM donors d WHERE d.id=$1`, [F.P.Fenwick]);
      const l = r.lines[0] || "";
      if (!/^Fenwick Holdings, Inc\. is /.test(l) || centsIn(l) !== Number(lf.c) || !l.includes(String(yr.label).replace(/^this year\b/, "this fiscal year")) || !/most recently \$/.test(l) || !/(?:Next|There is no next step)/.test(r.lines.join(" "))) bad.push(`item 4 bare "Fenwick": ${r.lines.join(" | ")} want lifetime ${usd(Number(lf.c))}`);
      if (ms > 5000) bad.push(`item 4 bare "Fenwick" took ${Math.round(ms)}ms`);
      const about = await ask(F.tok, "Tell me about Fenwick Holdings, Inc.");
      if (about.lines[0] !== l) bad.push(`item 4 bare name is not "Tell me about": ${l} — ${about.lines[0]}`); }
    { const l = (await ask(F.tok, "Brackwater")).lines.join(" ");
      if (!/^2 people on file match "Brackwater": /.test(l) || !/Euphemia Brackwater \(lifetime \$[\d,]+\)/.test(l) || !/Hollis Brackwater \(lifetime \$45\)/.test(l)) bad.push(`item 4 several: ${l}`); }
    // The officer reads the same answers.
    for (const w of ["Brief me on the Annual Fund", "Which donors gave more than $100 this year?", "Fenwick"]) {
      const [a, o] = [(await ask(F.tok, w)).lines[0], (await ask(F.off, w)).lines[0]]; if (a !== o) bad.push(`officer "${w}": ${o} — admin: ${a}`);
    }
    for (const b of bad) console.log("    §11 · " + b);
    ok("§11 ATLAS-23: the Ask box draws Atlas's answer, a campaign brief, one \"this year\", a bare name's totals", bad.length === 0, bad);
  }

  // ── §12 ATLAS-24: one person counts once, in Atlas, Ask and every count Steward shows (Jarvis, 13 to 14 Dec), AI off ─────
  // Planted defects (each turns §12 red): reachAsk.read returning null and planBridge's emailShape returning null (item 1,
  // the query's own count); askBridge.answer returning null (item 2, the Ask box's plan count); sameName.identical
  // returning [] (item 3, the dismissed pair listed twice); showMePeople's period off (item 3, lifetime under "this
  // year"); membersAsk.read returning null (item 4); pickFollow.ofThat returning null (item 6, the org's year total);
  // findPairs without its one-record guard (item 5, a record paired with itself).
  {
    const bad = [];
    const box = async (body, tok = F.tok) => (await api("POST", "/ask", tok, typeof body === "string" ? { text: body } : body)).body || {};
    const made = async (name, extra = {}) => { const r = await api("POST", "/donors", F.tok, { name, ...extra }); const id = r.body && (r.body.id || (r.body.donor && r.body.donor.id)); if (!id) throw new Error("§12 person: " + JSON.stringify(r.body).slice(0, 200)); return id; };
    const gift = async (id, amount, date) => api("POST", `/donors/${id}/gifts`, F.tok, { type: "one-time", amount, date, method: "check", secondGift: true });   // FIX-75: she said it is a second gift
    // The walk org's Ledger pair: one name, one email, one $2,686.20 gift each on one day, and the pair dismissed in
    // Data Health ("Not a duplicate"), the way the walk account dismissed its pairs each day.
    const day = CLOCK.dayOffset(-6);
    const m1 = await made("Marisol Ledgerly", { email: "marisol.ledgerly@fixture.invalid" });
    const m2 = await made("Marisol Ledgerly", { email: "marisol.ledgerly@fixture.invalid" });
    for (const id of [m1, m2]) await gift(id, 2686.20, day);
    const dis = await api("POST", "/data-health/pairs/dismiss", F.tok, { a: m1, b: m2 });
    // A record whose second email and mobile repeat its first (a merge keeps the other record's email as the second).
    const te = await made("Tamsin Echoway", { email: "tamsin.echoway@fixture.invalid", phone: "251-555-0142" });
    await q(`UPDATE donors SET email2='Tamsin.Echoway@fixture.invalid', mobile='(251) 555-0142' WHERE id=$1 AND org_id=$2`, [te, ORG]);   // the shape a merge leaves
    // People with an email who never gave (a volunteer, a contact): Ask's query counted them as emailable.
    await made("Vela Nonsuch", { email: "vela.nonsuch@fixture.invalid" });
    // A grace membership on a person then deleted: the Memberships page counts 0, Ask's query counted 1.
    const gm = await made("Wystan Gracewell", { email: "wystan.gracewell@fixture.invalid" });
    await q(`INSERT INTO membership_levels (id,org_id,name,price,fmv,term) VALUES ('lvl_a24',$1,'Friend',50,0,'12_months')`, [ORG]);
    await q(`INSERT INTO memberships (id,org_id,donor_id,level_id,joined_on,starts_on,expires_on,status) VALUES ('mem_a24',$1,$2,'lvl_a24',$3,$3,$4,'grace')`, [ORG, gm, CLOCK.dayOffset(-380), CLOCK.dayOffset(-15)]);
    await api("DELETE", `/donors/${gm}`, F.tok);
    // Fenwick gave last fiscal year too, so "this year" and lifetime differ (the walk org's $26,175 against $146,425).
    const FY = require("../shared/numbers/fiscalYear");
    const fy = FY.fiscalYear({ timezone: "America/New_York", vocabulary_json: JSON.stringify({ fiscal_year_start_month: 7 }) }, 0);
    const lastFy = `${Number(fy.start.slice(0, 4)) - 1}${fy.start.slice(4, 8)}15`;
    await gift(F.P.Fenwick, 1000, lastFy);
    ok("§12 the fixture: the Ledger pair is dismissed in Data Health and Fenwick gave last year", dis.status < 300, dis.body);

    // Item 1: "How many people can I email?" is Communications → Audience's Email part, Atlas and the Ask box alike.
    const au = (await api("GET", "/communications/audience", F.tok)).body || {};
    const em = ((au.reach || {}).parts || []).find(p => p.id === "email") || {};
    for (const w of ["How many people can I email?", "How many donors have an email address?", "How many emailable people do we have?"]) {
      const a = await ask(F.tok, w), b = await box(w);
      const na = nIn(a.lines[0], /^([\d,]+) of your [\d,]+ donors|^All ([\d,]+) donors/), nb = nIn(b.sentence, /^([\d,]+) of your [\d,]+ donors|^All ([\d,]+) donors/);
      if (na !== em.count || nb !== em.count || !(a.lines[0] || "").includes(`Email ${em.count}`) || na > au.donorTotal) bad.push(`item 1 "${w}": Atlas ${a.lines[0]} — Ask ${b.sentence} — Audience Email ${em.count} of ${au.donorTotal}`);
    }
    // Item 2: the Ask box's plan for overdue tasks is the Tasks page's Overdue, and its Counted line says what it counted.
    const tc = (await api("GET", "/tasks/counts?scope=mine", F.tok)).body || {};
    const odPlan = { entity: "tasks", where: [{ field: "done", op: "is", value: false }, { field: "due", op: "lt", value: F.today }], related: [], measure: { fn: "count", field: null }, groupBy: null, list: false, sort: null, limit: 10 };
    const od = await box({ text: "How many overdue tasks are there?", qplan: odPlan });
    if (nIn(od.sentence, /^([\d,]+) tasks? (?:is|are) overdue/) !== tc.overdue || !/deleted person's tasks are left out/.test(od.counted || "")) bad.push(`item 2 Ask box overdue: ${od.sentence} | counted ${od.counted} — Tasks Overdue ${tc.overdue}`);
    for (const w of ["How many overdue tasks are there?", "How many tasks are overdue?"]) { const b = await box(w); if (nIn(b.sentence, /^([\d,]+) tasks? (?:is|are) overdue/) !== tc.overdue) bad.push(`item 2 Ask box "${w}": ${b.sentence} — Tasks Overdue ${tc.overdue}`); }
    // Item 3: a ranking lists each person once (the dismissed pair too), saying "possible duplicate, merge?".
    const rk = await ask(F.tok, "Who are our top 5 donors?");
    const ppl = (((rk.raw.lines || []).find(l => l.answer) || {}).answer || {}).people || [];
    const nm = ppl.map(p => p.name);
    if (nm.length !== 5 || new Set(nm).size !== 5 || (rk.lines[0].match(/Marisol Ledgerly/g) || []).length !== 1 || !/Marisol Ledgerly \(\$2,686\.20, filed as 2 records, possible duplicate, merge\?/.test(rk.lines[0]) || /\$5,372\.40/.test(rk.lines[0])) bad.push(`item 3 top 5: ${rk.lines[0]}`);
    // Item 3: a "this year" threshold lists this year's amounts, each person once.
    const [fw] = await q(`SELECT ROUND(SUM(g.amount) * 100)::bigint c FROM gifts g WHERE g.org_id=$1 AND g.donor_id=$2 AND LEFT(g.date,10) >= $3 AND LEFT(g.date,10) <= $4 AND g.amount > 0`, [ORG, F.P.Fenwick, fy.start, F.today]);
    for (const w of ["Who gave over 1000 this year?", "Which donors gave more than $1,000 this year?"]) {
      const th = await ask(F.tok, w), tl = th.lines.join(" ");
      const tp = (((th.raw.lines || []).find(l => l.answer) || {}).answer || {}).people || [];
      const fen = tp.find(p => /^Fenwick Holdings, Inc\./.test(p.name)) || {};
      const said = centsIn(fen.amount || fen.reason || "");
      if (said !== Number(fw.c) || (tl.match(/Marisol Ledgerly/g) || []).length > 1 || tp.filter(p => p.name === "Marisol Ledgerly").length !== 1 || tp.filter(p => p.name === "Quentin Ledgerwood").length !== 1) bad.push(`item 3 "${w}": Fenwick shows ${fen.amount || fen.reason} want ${usd(Number(fw.c))} this year — ${tl} — ${tp.map(p => p.name).join(", ")}`);
    }
    // Item 4: memberships in grace are the Memberships page's Grace (a deleted person's membership is not counted).
    const ms = (await api("GET", "/memberships", F.tok)).body || {};
    for (const w of ["How many memberships are in grace?", "How many members are in their grace period?"]) {
      const a = await ask(F.tok, w), b = await box(w);
      const want = (ms.byStatus || {}).grace;
      const na = /^No membership is/.test(a.lines[0] || "") ? 0 : nIn(a.lines[0], /^([\d,]+) memberships? (?:is|are)/);
      if (na !== want || !(a.lines[0] || "").includes(`Grace ${want}`) || !String(b.sentence || "").includes(`Grace ${want}`)) bad.push(`item 4 "${w}": Atlas ${a.lines[0]} — Ask ${b.sentence} — page Grace ${want}`);
    }
    // Item 5: the duplicate finder never pairs a record with itself; the merge dialog names the identical gift and
    // never promises the doubled total as certain.
    const du = (await api("GET", "/data-health/duplicates", F.tok)).body || {};
    const self = (du.pairs || []).filter(p => (p.a || (p.left || {}).id) === (p.b || (p.right || {}).id));
    if (self.length) bad.push(`item 5 a record paired with itself: ${JSON.stringify(self).slice(0, 200)}`);
    const pb = (await api("GET", `/data-health/pair?a=${m1}&b=${m2}`, F.tok)).body || {};
    if (!(pb.sameGifts || []).length || pb.sameGifts[0].cents !== 268620 || pb.ifOneCents !== pb.lifetimeCents[m1] + pb.lifetimeCents[m2] - 268620 || pb.undoDays !== 30) bad.push(`item 5 merge compare: ${JSON.stringify({ same: pb.sameGifts, ifOne: pb.ifOneCents, life: pb.lifetimeCents, undo: pb.undoDays })}`);
    const selfPair = await api("GET", `/data-health/pair?a=${m1}&b=${m1}`, F.tok);
    if (selfPair.status !== 400) bad.push(`item 5 a record compared with itself: ${selfPair.status}`);
    // Item 6: "How much of that was this year?" after one person's total is that person's this year, never the org's.
    const f1 = await ask(F.tok, "How much has Fenwick Holdings, Inc. given?");
    const f2 = await ask(F.tok, "How much of that was this year?", f1.id);
    if (centsIn(f2.lines[0]) !== Number(fw.c) || !/^Fenwick Holdings, Inc\./.test(f2.lines[0] || "") || /couldn't find Inc/.test(f1.lines.join(" "))) bad.push(`item 6: ${f1.lines[0]} → ${f2.lines[0]} want Fenwick's ${usd(Number(fw.c))}`);
    // The officer reads the same figures.
    for (const w of ["How many people can I email?", "How many memberships are in grace?", "Who are our top 5 donors?"]) { const [a, o] = [(await ask(F.tok, w)).lines[0], (await ask(F.off, w)).lines[0]]; if (a !== o) bad.push(`officer "${w}": ${o} — admin: ${a}`); }
    for (const b of bad) console.log("    §12 · " + b);
    ok("§12 ATLAS-24: emailable is Audience's, overdue is Tasks', a ranking and a threshold count each person once at the headline's period, grace is Memberships', no self-pair, \"that\" keeps the person", bad.length === 0, bad);
  }

  // ── §2 AI on: through the plan, the way the 109 was counted ────────────
  const TODAY = F.today;
  const PLANS = [
    [/title/i, { answerable: true, entity: "tasks", where: [{ field: "done", op: "is", value: false }, { field: "title", op: "contains", value: "call" }], measure: { fn: "count" } }],
    [/past their due|deadline|overdue/i, { answerable: true, entity: "tasks", where: [{ field: "done", op: "is", value: false }, { field: "due", op: "lt", value: TODAY }], measure: { fn: "count" } }],
    [/thank you note|acknowledgment letter/i, { answerable: true, entity: "gifts", where: [{ field: "thanked", op: "is", value: false }], measure: { fn: "count" } }],
    [/standing orders/i, { answerable: true, entity: "recurring", where: [], measure: { fn: "count" } }],
    // ATLAS-24 items 1 and 4: the plans Ask made for the 119 emailable and the 1 in grace.
    [/reach by email/i, { answerable: true, entity: "people", where: [{ field: "email", op: "not_empty", value: null }, { field: "do_not_email", op: "is", value: false }, { field: "do_not_contact", op: "is", value: false }, { field: "deceased", op: "is", value: false }], related: [], measure: { fn: "count_people", field: null }, groupBy: null }],
    [/sitting in grace/i, { answerable: true, entity: "memberships", where: [{ field: "status", op: "contains", value: "grace" }], related: [], measure: { fn: "count", field: null }, groupBy: null }],
    // ATLAS-19 item 1: the plan adds up gift rows itself; Atlas says a screen's figure instead (closestFigure.js).
    [/checks? from the general pot/i, { answerable: true, entity: "gifts", where: [{ field: "payment_method", op: "eq", value: "check" }, { field: "date", op: "last_days", value: 30 }], measure: { fn: "sum", field: "amount" } }],
    [/everything we have ever pulled in/i, { answerable: true, entity: "gifts", where: [], measure: { fn: "sum", field: "amount" } }],
    [/pulled in over the past fortnight/i, { answerable: true, entity: "gifts", where: [{ field: "date", op: "between", value: [CLOCK.dayOffset(-13), TODAY] }], measure: { fn: "sum", field: "amount" } }],
    // ATLAS-25 item 2: the plans that said 3 active campaigns (the stored status) and 13 events (every row).
    [/fundraising drives/i, { answerable: true, entity: "campaigns", where: [{ field: "status", op: "eq", value: "active" }], related: [], measure: { fn: "count", field: null }, groupBy: null }],
    [/get-togethers/i, { answerable: true, entity: "events", where: [], related: [], measure: { fn: "count", field: null }, groupBy: null }],
    [/calendar year/i, { answerable: true, entity: "people", where: [], related: [{ entity: "gifts", where: [{ field: "date", op: "between", value: [`${Number(TODAY.slice(0, 4)) - 1}-01-01`, `${Number(TODAY.slice(0, 4)) - 1}-12-31`] }] }, { entity: "gifts", none: true, where: [{ field: "date", op: "between", value: [`${TODAY.slice(0, 4)}-01-01`, `${TODAY.slice(0, 4)}-12-31`] }] }], measure: { fn: "count" } }],
  ];
  let modelAsked = 0;   // §14: how many times the model was asked anything
  const model = http.createServer((req, res) => {
    modelAsked++; let b = ""; req.on("data", c => { b += c; }); req.on("end", () => {
      let body = {}; try { body = JSON.parse(b); } catch { /* not JSON */ }
      const tool = ((body.tools || [])[0] || {}).name;
      const last = (body.messages || []).slice(-1)[0] || {};
      const text = typeof last.content === "string" ? last.content : (last.content || []).map(x => x.text || "").join(" ");
      const qn = (/Question: (.*)$/m.exec(text) || [])[1] || text;
      const reply = input => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ id: "msg_a16", type: "message", role: "assistant", model: "stand-in", stop_reason: "tool_use", stop_sequence: null, content: [{ type: "tool_use", id: "tu_a16", name: tool, input }], usage: { input_tokens: 1, output_tokens: 1 } })); };
      if (tool === "query_plan") { const hit = PLANS.find(([re]) => re.test(qn)); return reply(hit ? hit[1] : { answerable: false, unsupported: "that" }); }
      if (tool === "atlas_read" && /What she said: Thank Fenwick\b/i.test(text)) return reply({ steps: [{ kind: "draft_email", who: "Fenwick", target: "", amount_words: "", when_words: "", how: "thank", words: qn.slice(-200) }] });   // ATLAS-18 item 4: the read the fleet's model made
      if (tool === "atlas_read" && /What she said: .*\bslowly\b/i.test(text)) return setTimeout(() => reply({ steps: [] }), 4000);   // ATLAS-21 item 6: a read past its time
      if (tool === "atlas_read") return reply({ steps: [{ kind: "question", who: "", target: qn.slice(-200), amount_words: "", when_words: "", how: "", words: qn.slice(-200) }] });
      res.writeHead(500, { "content-type": "application/json" }); res.end('{"type":"error","error":{"type":"api_error","message":"stand-in"}}');
    });
  });
  const mport = await freePort(); await new Promise(r => model.listen(mport, "127.0.0.1", r));
  const port = await freePort(), B2 = `http://localhost:${port}`;
  const child = spawn(process.execPath, ["server.js"], { cwd: path.join(__dirname, ".."), stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, PORT: String(port), TEST_MODE: "1", STEWARD_PROCESS: "web", DISABLE_BACKGROUND_TICKS: "1",
      ATLAS_READ_MS: "2500", ANTHROPIC_API_KEY: "sk-ant-standin", ANTHROPIC_BASE_URL: `http://127.0.0.1:${mport}`, OPENAI_API_KEY: "",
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
    // ATLAS-18 item 4: the model reads "Thank Fenwick for me." as a thank-you to "Fenwick"; the short form finds the record.
    const th = await ask(F.tok, "Thank Fenwick for me.", null, B2);
    const thAll = JSON.stringify(th.raw);
    ok("§2 ATLAS-18 item 4: \"Thank Fenwick for me.\" (AI on) finds Fenwick Holdings, Inc., never \"couldn't find Fenwick\"", th.ai === "on" && th.lines.length > 0 && !/couldn't find Fenwick|can't read/.test(thAll) && /Fenwick Holdings, Inc\./.test(thAll), { lines: th.lines, questions: th.raw.questions });
    const lifeOn = await ask(F.tok, "What is our lifetime total giving, all time?", null, B2);
    const finAll = ((await api("GET", "/finance/summary", F.tok)).body.ledgerStatus || {}).all || {};
    ok("§2 ATLAS-18 item 1: AI on, the lifetime total is the one in code (Finance's), never the plan's", centsIn(lifeOn.lines[0]) === finAll.cents, { on: lifeOn.lines, finAll });
    // ATLAS-19 item 1: the model never sums. A plan that adds up gifts is the screen's figure, or the closest one, said so.
    const CF = require("../server/atlas/closestFigure");
    const life19 = await ask(F.tok, "what's everything we have ever pulled in?", null, B2);
    const fort = await ask(F.tok, "how much have we pulled in over the past fortnight?", null, B2);
    const fortWant = Math.round(Number(((await api("GET", `/figures/gifts/rows?from=${CLOCK.dayOffset(-13)}&to=${TODAY}`, F.tok)).body || {}).value || 0) * 100);
    const pot = await ask(F.tok, "how much came in by checks from the general pot lately?", null, B2);
    const potWant = Math.round(Number(((await api("GET", `/figures/gifts/rows?from=${CLOCK.dayOffset(-29)}&to=${TODAY}`, F.tok)).body || {}).value || 0) * 100);
    ok("§2 ATLAS-19 item 1: AI on, a plan that sums every gift is the lifetime total in code (Finance's)", life19.ai === "on" && centsIn(life19.lines[0]) === finAll.cents && /^Your lifetime total is/.test(life19.lines[0] || ""), life19.lines);
    ok("§2 ATLAS-19 item 1: AI on, a plan that sums a span of days is Reports' gifts figure for those days", centsIn(fort.lines[0]) === fortWant && /^You raised/.test(fort.lines[0] || ""), { lines: fort.lines, fortWant });
    ok("§2 ATLAS-19 item 1: AI on, a plan that sums gifts with a filter no screen holds gives the closest figure, said so, never the plan's sum",
      (pot.lines[0] || "").startsWith(CF.LEAD) && centsIn(pot.lines[0]) === potWant && pot.lines.length === 1, { lines: pot.lines, potWant });
    // ATLAS-21 item 6: a model read that runs out of time says so plainly, the same each time; never "AI is off", never nothing.
    const slow = []; for (let i = 0; i < 2; i++) slow.push((await ask(F.tok, "Wibble the flanges slowly for the trustees", null, B2)).lines.join(" "));
    ok("§9 ATLAS-21 item 6: AI on, a read past its time says it ran out of time, the same line both times", /ran out of time/.test(slow[0]) && slow[0] === slow[1] && !/AI is off/.test(slow[0]), slow);
    // ATLAS-24 items 1, 2, 4, AI on: the model's plan, in Atlas and in Home's Ask box, is the screen's figure.
    { const a24 = [];
      const au2 = (await api("GET", "/communications/audience", F.tok)).body || {}, em2 = ((au2.reach || {}).parts || []).find(p => p.id === "email") || {};
      const ms2 = ((await api("GET", "/memberships", F.tok)).body || {}).byStatus || {};
      const bx = async w => (await (await fetch(B2 + "/ask", { method: "POST", headers: { authorization: `Bearer ${F.tok}`, "content-type": "application/json" }, body: JSON.stringify({ text: w }) })).json().catch(() => ({})));
      for (const w of ["how many folks could I reach by email?"]) { const a = await ask(F.tok, w, null, B2), b = await bx(w);
        if (!(a.lines[0] || "").includes(`Email ${em2.count}`) || !String(b.sentence || "").includes(`Email ${em2.count}`)) a24.push(`emailable "${w}": Atlas ${a.lines[0]} — Ask ${b.sentence} — Audience ${em2.count}`); }
      for (const w of ["how many memberships are sitting in grace right now?"]) { const a = await ask(F.tok, w, null, B2), b = await bx(w);
        if (!(a.lines[0] || "").includes(`Grace ${ms2.grace}`) || !String(b.sentence || "").includes(`Grace ${ms2.grace}`)) a24.push(`grace "${w}": Atlas ${a.lines[0]} — Ask ${b.sentence} — page ${ms2.grace}`); }
      for (const w of ["how many to-dos are past their due date?"]) { const b = await bx(w);
        if (nIn(b.sentence, /^([\d,]+) tasks? (?:is|are) overdue/) !== S2.mine.overdue) a24.push(`overdue Ask box "${w}": ${b.sentence} — Tasks ${S2.mine.overdue}`); }
      ok("§2 ATLAS-24: AI on, emailable, grace and overdue are the screens' figures in Atlas and in the Ask box", a24.length === 0, a24); }
    const cal = await ask(F.tok, "how many people gave in the previous calendar year and nothing in this calendar year?", null, B2);
    ok("§2 LYBUNT planned by calendar years: the screen's fiscal list first, then the calendar years, each said",
      nIn(cal.lines[0], /^You named calendar years\.[^.]*\. ([\d,]+) (?:person is|people are) LYBUNT/) === S2.lybunt && /calendar year/.test(cal.lines[1] || ""), cal.lines);
    // ── §13 ATLAS-25: briefings and counting questions, AI off and on, as the admin and as the officer ──
    { const FT = require("./lib/atlasFoots"), O25 = "org_atlas25", G = await FT.freshFoots(O25, { q, login }), F25 = await FT.seedFoots(G.tok, O25, { api, q }), a25 = [];
      for (const [label, tok, base] of [["AI off, admin", G.tok, BASE], ["AI off, officer", G.off, BASE], ["AI on, admin", G.tok, B2], ["AI on, officer", G.off, B2]])
        a25.push(...await FT.footProblems(ask, { api, q, org: O25, tok, base, F: F25, label }));
      for (const w of ["how many fundraising drives have we got on the go?", "how many get-togethers are on the books?"]) {
        const want = /drives/.test(w) ? `${(await api("GET", "/fundraising/goals", G.tok)).body.rollup.activeGoalCount} campaigns are active` : "You have 6 events";
        const l = (await ask(G.tok, w, null, B2)).lines.join(" "); if (!l.startsWith(want)) a25.push(`AI on, the model's plan "${w}": ${l} — want ${want}`); }
      for (const b of a25) console.log("    §13 · " + b);
      ok("§13 ATLAS-25: four briefings and the range, anonymous, campaign, event and membership counts are their screens' figures, AI off and on, admin and officer", a25.length === 0, a25.slice(0, 6));
      // Item 3: a sign-in starts an empty conversation; the same sign-in keeps its own; another person's is never shown.
      const conv = async t => (((await api("GET", "/atlas/conversation", t)).body || {}).requests || []).length;
      const t1 = await login(FT.USERS.admin, FT.PASSWORD), at0 = await conv(t1);
      await ask(t1, "How many events do we have?"); const kept = await conv(t1);
      await api("POST", "/auth/logout", t1, {}); const t2 = await login(FT.USERS.admin, FT.PASSWORD), after = await conv(t2), t3 = await login(FT.USERS.officer, FT.PASSWORD), other = await conv(t3);
      ok("§13 ATLAS-25 item 3: a new sign-in opens an empty conversation, the same sign-in keeps its own", at0 === 0 && kept === 1 && after === 0 && other === 0, { at0, kept, after, other }); }
    // ── §14 FIX-88 item 5: every part of a briefing, the biggest risk, and a thank-you still owed ──
    // Fleet's words (22 to 23 Dec). Fenwick's $500 waits for thanks and now owes $800 on a pledge: the largest late money, and thanked first.
    { const b88 = [];
      await q(`INSERT INTO pledges (id,org_id,donor_id,amount,due_date,status,created_by,created_by_name) VALUES ('pl_a16_late',$1,$2,800,$3,'open','system:test','test')`, [ORG, F.P.Fenwick, CLOCK.dayOffset(-20)]);
      const BRIEF = "Give me a full briefing: our lifetime total, our top 5 donors, everyone who lapsed this year, our recurring health, our year-end progress, and one risk you see";
      const PARTS = ["Lifetime total", "Top donors", "Lapsed (LYBUNT)", "Recurring", "Year-end so far", "Biggest risk", "Who to call first"];
      const box = async (tok, w, base) => (await (await fetch(base + "/ask", { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: JSON.stringify({ text: w }) })).json().catch(() => ({}))) || {};
      const said88 = r => r.lines.join(" | ");
      for (const [label, tok, base] of [["AI off, admin", F.tok, BASE], ["AI off, officer", F.off, BASE], ["AI on, admin", F.tok, B2], ["AI on, officer", F.off, B2]]) {
        // Staging (62d68818, AI on): the model named three people whose gifts waited for thanks and said no gift did. It is not asked now.
        const before = modelAsked, call = await ask(tok, "Who should I call today?", null, base), ppl = ((call.raw.lines || []).find(l => l.answer) || { answer: {} }).answer.people || [];
        const held = await require("../shared/numbers/mayAsk").holdsFor(require("../db").query, ORG, ppl.map(p => p.donorId)), owed = ppl.filter(p => held.get(p.donorId) === "thank");
        if (modelAsked !== before) b88.push(`${label} "Who should I call today?" went to the model`);
        if (!owed.length || !owed.every(p => /thank/i.test(p.reason))) b88.push(`${label} "Who should I call today?": owed a thank-you and not said — ${JSON.stringify(owed.filter(p => !/thank/i.test(p.reason)).slice(0, 3))} of ${ppl.length}; ${said88(call).slice(0, 200)}`);
        const g = async p => (await api("GET", p, tok)).body || {};
        const fin = ((await api("GET", "/finance/summary", F.tok)).body.ledgerStatus || {}).all || {}, ly = (await g("/reports/lybunt")).rows || [], rec = (await g("/recurring/roster")).subs || [], top5 = ((await ask(tok, "Who are our top 5 donors?", null, base)).raw.lines || []).find(l => l.answer);
        const names5 = ((top5 || {}).answer || {}).people || [], due = rec.filter(x => x.displayStatus === "past_due");
        const cents = { drift: Math.round(Number((await g("/drift?all=1")).atRiskAmount || 0) * 100), pledges: ((await g("/fundraising/pledges")).pledges || []).reduce((n, p) => n + Math.round(p.overdue * 100), 0), recurring: due.reduce((n, x) => n + Math.round(x.amount * 100), 0) };
        for (const w of [BRIEF, BRIEF.replace("our recurring health, ", ""), "Brief me on our lifetime total, our top 5 donors, our recurring health and our biggest risk"]) {
          const r = await ask(tok, w, null, base), at = k => r.lines.find(l => l.startsWith(k)) || "";
          const want = PARTS.filter(k => !(k === "Recurring" && !/recurring/.test(w)) && !(/^(?:Lapsed|Year-end|Who to call)/.test(k) && /^Brief me/.test(w)));
          const miss = want.filter(k => !at(k) || /can't read|couldn't/.test(at(k)));
          if (miss.length || /Whose monthly gift/.test(said88(r))) { b88.push(`${label} "${w.slice(0, 60)}": missing ${miss.join(", ")} — ${said88(r).slice(0, 300)}`); continue; }
          if (centsIn(at("Lifetime total")) !== fin.cents) b88.push(`${label}: lifetime ${at("Lifetime total")} — Finance ${fin.cents}`);
          if (names5.length !== 5 || !names5.every((p, i) => at("Top donors").includes(`${i + 1}. ${p.name}`))) b88.push(`${label}: top five ${at("Top donors")}`);
          if (want.includes("Lapsed (LYBUNT)") && nIn(at("Lapsed"), /: ([\d,]+) /) !== ly.length) b88.push(`${label}: lapsed ${at("Lapsed")} — LYBUNT ${ly.length}`);
          if (want.includes("Recurring") && (!due.length || !at("Recurring").includes(`${due.length} plan${due.length === 1 ? " is" : "s are"} past due`))) b88.push(`${label}: recurring ${at("Recurring")}`);
          if (!at("Biggest risk").includes(usd(cents.pledges))) b88.push(`${label}: risk ${at("Biggest risk")}`);
        }
        const bb = await box(tok, BRIEF, base); if (!PARTS.every(k => String(bb.sentence || "").includes(k))) b88.push(`${label} Ask box: ${bb.sentence}`);
        // A part no reader knows is named, never dropped (AI off; with AI on the model answers it).
        if (/off/.test(label)) { const r = await ask(tok, "Give me a briefing: our lifetime total, the weather, our recurring health", null, base); if (!/Not in this briefing: the weather/.test(said88(r))) b88.push(`${label}: an unknown part was dropped — ${said88(r)}`); }
        for (const w of ["What is our biggest risk right now?", "What's our biggest risk?", "What should I worry about?"]) for (const l of [(await ask(tok, w, null, base)).lines.join(" "), String((await box(tok, w, base)).sentence || "")]) {
          if (!(cents.pledges > cents.recurring && cents.pledges > cents.drift && cents.recurring > 0)) b88.push(`${label}: the fixture no longer ranks a pledge first ${JSON.stringify(cents)}`);
          if (!l.startsWith("Your biggest risk is") || centsIn(l) !== cents.pledges || !l.includes(`After that, `) || !l.includes(usd(cents.recurring)) || !/Start with Fenwick Holdings, Inc\. \(\$800 past due on a pledge\)\. Thank them first/.test(l) || !/can't see/.test(l)) b88.push(`${label} "${w}": ${l}`);
        }
      }
      const first88 = require("../server/atlas/firstReaders").read, kinds = [["Who should I call today?", "today_plan"], ["What is our biggest risk right now?", "risk"], [BRIEF, "briefing"]].filter(([w, k]) => (first88(w) || {}).kind !== k);
      if (kinds.length) b88.push(`read by the model before code: ${kinds.map(x => x[0].slice(0, 40)).join("; ")}`);
      const one = await ask(F.tok, "The monthly gift stopped"); if (!/^Whose monthly gift\?/.test(one.lines[0] || "")) b88.push(`one person's missed gift still asks whose: ${one.lines[0]}`);
      for (const b of b88) console.log("    §14 · " + b);
      ok("§14 FIX-88: every part of a briefing is answered, the biggest risk is named by its dollars with a person and a step, and a thank-you still owed is said, AI off and on, admin and officer, in Atlas and the Ask box", b88.length === 0, b88.slice(0, 5)); }
  } finally { child.kill(); model.close(); }

  await closeDb();
  summary();
})().catch(async e => { ok("the suite ran to the end (threw: " + String(e && e.stack || e).slice(0, 400) + ")", false); await closeDb().catch(() => {}); summary(); });
