// tests/atlas28-ground-truth.test.js · ATLAS-28. THE SAME QUESTION HAS ONE ANSWER, AND IT IS THE APP'S.
//
// Invariant: the questions directors ask most (lifetime, erased, a threshold, a goal, a month, the thank-you queue, who to
// thank first) are answered in code from the function the screens read, the same in Atlas and in Ask, with the agent on or
// off, and a figure that can't be read is refused in one line, never estimated. Guards money (every figure Atlas states).
//
// Three organizations of its own (made-up people): a mid-size one with erased people and someone filed twice, a pantry of 40
// donors giving $25 to $500, and one of 30,000 donors past $3M. In-process, the model a stand-in that would guess.
//   §1  The readers (pure): real phrasings land on their topic; near misses are left alone; the harness's judge.
//   §2  The consistency harness (scripts/ci/atlas-consistency.js) on each organization: every run is the app's figure. A
//       planted wrong figure fails it.
//   §3  The erased line: word for word what Finance and Donors print, the count from the data, a period's share said as such.
//   §4  Failure is a refusal: the read breaks, the answer says so and gives no number, in Atlas and in Ask.
//   §5  The agent: erased money is never spoken of without reading the line, and the printed sentence is in the answer.
//   §6  Help says what year-end statements, receipts and email are doing now.
// On main before this build: §2 fails (the threshold, thank-first and Ask's erased and goal questions), §3 and §5 fail (the
// $233 was put inside Finance's total), §4 and §6 fail. Planted: ATLAS28_PLANT=ask (Ask without the readers) turns §2 red.
"use strict";
const http = require("http");
const PORT = Number(process.env.MATRIX_PORT || 5698), MOCK = Number(process.env.CALENDAR_MOCK_PORT || 5619);
Object.assign(process.env, { PORT: String(PORT), BASE: `http://localhost:${PORT}`, DISABLE_BACKGROUND_TICKS: "1", DISABLE_RATE_LIMIT: "1", SESSION_CACHE_TTL_MS: "0",
  JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: `http://localhost:${Number(process.env.SINK_PORT || 5617)}`, STRIPE_SECRET_KEY: "sk_test_dummy",
  STEWARD_CREDENTIAL_KEY: process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789", ANTHROPIC_API_KEY: "sk-ant-atlas28-standin", ANTHROPIC_BASE_URL: `http://localhost:${MOCK}` });
if (/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL || "")) process.env.DB_SSL = "disable";
const bcrypt = require("bcryptjs");
const { login, api, q, closeDb, civilToday } = require("./helpers");
const { testNow } = require("./clock");
const GT = require("../server/atlas/groundTruth");
const HC = require("../scripts/ci/atlas-consistency");
const C = require("../shared/numbers/compute");
const ALL = require("../shared/numbers/allGifts");
if (process.env.ATLAS28_PLANT === "ask") require("../server/atlas/homeAsk").codeAnswer = async () => null;
let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) { pass++; console.log("  ok  " + m); } else { fail++; console.log("FAIL  " + m + (extra !== undefined ? `\n        ${JSON.stringify(extra).slice(0, 900)}` : "")); } };

const MID = "org_atlas28", TINY = "org_a28_tiny", BIG = "org_a28_big", NEW = "org_a28_new", ORGS = [MID, TINY, BIG, NEW];
const mailOf = org => `${org}@fixture.test`;
const ERASED_Q = "How much has this organization raised, and how much of that is erased money?";

// ── THE STAND-IN MODEL: unscripted, it guesses $20,000 ──────────────────────
let script = [], asked = 0;
const use = (name, input) => ({ name, input });
const reply = o => use("reply", { sentence: "", person_ids: [], figure_refs: [], next_step: { kind: "none", person_ids: [], about: "" }, question: { ask: "", choices: [] }, ...o });
function standIn() {
  let n = 0;
  const srv = http.createServer((req, res) => {
    let body = ""; req.on("data", d => { body += d; });
    req.on("end", () => {
      const x = JSON.parse(body || "{}"), agent = (x.tools || []).some(t => t.name === "find_people");
      if (agent) asked++;
      const step = agent ? script.shift() : null, uses = step ? [].concat(step(x)) : agent ? [reply({ sentence: "It is $20,000." })] : (x.tools || []).length ? [{ name: x.tools[0].name, input: {} }] : [];
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ id: "msg_x", type: "message", role: "assistant", model: x.model, stop_reason: uses.length ? "tool_use" : "end_turn", usage: { input_tokens: 10, output_tokens: 10 },
        content: uses.length ? uses.map(u => ({ type: "tool_use", id: `tu_${++n}`, name: u.name, input: u.input })) : [{ type: "text", text: "Run them from Tax Receipts. [1]" }] }));
    });
  });
  return new Promise(r => srv.listen(MOCK, () => r(srv)));
}
async function ask(tok, text, steps = []) {
  script = steps.slice(); asked = 0;
  const r = await api("POST", "/atlas", tok, { text, source: "typed" });
  const lines = (((r.body || {}).request || {}).lines || []).filter(l => ["answer", "proposal", "refused"].includes(l.kind));
  return { text: lines.map(l => l.line).join(" "), answer: (lines.find(l => l.answer) || {}).answer || null, model: asked };
}

// ── THE FIXTURES ────────────────────────────────────────────────────────────
const addDays = (d, n) => { const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
// 30,000 people are cleared with this one session's foreign-key checks off (as clean1-merge.test.js): a check per row against
// every table that names a person took two minutes. Every table with an org_id is emptied of these organizations, so none is left pointing.
async function clear() {
  const c = new (require("pg").Client)({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    await c.query("SET session_replication_role = replica");
    const tables = (await c.query(`SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name) WHERE c.column_name='org_id' AND c.table_schema='public' AND t.table_type='BASE TABLE'`)).rows.map(r => r.table_name);
    for (const t of tables) await c.query(`DELETE FROM "${t}" WHERE org_id = ANY($1::text[])`, [ORGS]);
    await c.query(`DELETE FROM orgs WHERE id = ANY($1::text[])`, [ORGS]);
  } finally { await c.end(); }
}
const STAMP = "'system:test','test'";
async function makeOrg(id, name) {
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,onboarded_at,ai_enabled,atlas_agent,vocabulary_json,created_at)
           VALUES ($1,$2,$3,1,'active','team','America/New_York',NOW(),NOW() - INTERVAL '4 years',true,true,$4,NOW() - INTERVAL '4 years')`, [id, name, id.replace(/_/g, "-"), JSON.stringify({ fiscal_year_start_month: 7 })]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Odile Marsh','admin')`, [`u_${id}`, id, mailOf(id), bcrypt.hashSync("loadtest1234", 4)]);
}
// ATLAS-29: the books. General Operating: what posted this year and before, a cost, and gifts that wait, the oldest on `oldest`.
// The balance, the received figure and the waiting figure are three different numbers, so reading the wrong one shows.
async function money(id, { posted, before, out, waiting }) {
  const key = id.slice(-4);
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,'General Operating',false), ($3,$2,'Lantern Repair Fund',true)`, [`f29_${key}`, id, `f29b_${key}`]);
  await q(`INSERT INTO giving_pages (id,org_id,slug,title,status,created_by,created_by_name) VALUES ($1,$2,'winter-drive','Winter Drive','active',${STAMP})`, [`gp29_${key}`, id]);
  await q(`INSERT INTO fin_transactions (id,org_id,date,description,amount,type,fund_id,source) VALUES ($1,$2,'2024-09-09','Opening gifts',$3,'income',$4,'manual'), ($5,$2,$6,'Gifts',$7,'income',$4,'manual'), ($8,$2,$6,'Printing',$9,'expense',$4,'manual'), ($10,$2,$6,'Lantern',127.5,'income',$11,'manual')`,
    [`t29a_${key}`, id, before / 100, `f29_${key}`, `t29b_${key}`, civilToday(), posted / 100, `t29c_${key}`, out / 100, `t29d_${key}`, `f29b_${key}`]);
  for (const [i, gid] of waiting.entries()) await q("UPDATE gifts SET fund_id=$2 WHERE id=$1", [gid, i % 2 ? `f29b_${key}` : `f29_${key}`]);
}
async function person(org, id, name, gifts, { erased = false, email = `${id}@fixture.test` } = {}) {
  const money = gifts.reduce((n, g) => n + g[0], 0);
  await q(`INSERT INTO donors (id,org_id,name,email,kind,stage,person_types,total_giving,gift_count,last_gift_date,erased_at,created_at,created_by,created_by_name)
           VALUES ($1,$2,$3,$4,'person','active','["donor"]'::jsonb,$5,$6,$7,$8,NOW() - INTERVAL '4 years',${STAMP})`, [id, org, name, erased ? "" : email, money / 100, gifts.length, gifts.map(g => g[1]).sort().pop() || null, erased ? "2026-12-01T12:00:00Z" : null]);
  for (const [i, [cents, date, thanked]] of gifts.entries())
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,acknowledgement_sent,thanked_at,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'One-time',$6,$7,${STAMP})`, [`g_${id}_${i}`, org, id, cents / 100, date, thanked, thanked ? `${date}T15:00:00Z` : null]);
}
async function build() {
  await clear();
  const today = civilToday(), d = HC.dates(new Date(testNow())), month = k => addDays(d.from, k);
  await makeOrg(MID, "Willowmere Youth Project");
  await person(MID, "a28_ida", "Ida Fernleigh", [[100000, month(3), true], [2500, month(9), false]]);
  await person(MID, "a28_bo", "Bo Castellan", [[100000, month(4), true]]);                       // exactly $1,000 this year
  await person(MID, "a28_noor1", "Noor Vantongeren", [[60000, month(5), false]], { email: "noor@fixture.test" });
  await person(MID, "a28_noor2", "Noor Vantongeren", [[70000, month(6), false]], { email: "noor@fixture.test" });   // filed twice
  await person(MID, "a28_gus", "Gus Wetherall", [[90000, month(7), false], [250000, "2024-03-02", true]]);
  await person(MID, "a28_lyb", "Lyb Osterhaus", [[41250, addDays(require("../shared/numbers/fiscalYear").fiscalYearToDate({ vocabulary_json: JSON.stringify({ fiscal_year_start_month: 7 }) }).from, -100), true]]);   // last fiscal year, not this one
  for (let i = 0; i < 14; i++) await person(MID, `a28_er${i}`, "Erased Person", [[i < 13 ? 1331 : 5997, i < 13 ? month(2) : "2025-02-02", true]], { erased: true });   // 14 people, $233 in all, 13 of them last month
  await makeOrg(TINY, "Cedar Creek Food Pantry");
  for (let i = 0; i < 40; i++) await person(TINY, `a28_t${i}`, `Pantry Friend ${i}`, [[2500 + (i % 20) * 2500, month(i % 27), i % 3 !== 0]]);
  // FIX-86: started today, so every gift is from before Steward. Two of them were never thanked.
  await makeOrg(NEW, "Alder Ford Shelter");
  await person(NEW, "a28_n1", "Wren Hollis", [[4000, addDays(today, -90), false], [6000, addDays(today, -60), false], [5000, addDays(today, -30), true]]);
  await q("UPDATE donors SET created_at = NOW() WHERE org_id=$1", [NEW]);   // the start is the first person's day (stewardStart.js)
  for (const i of [0, 1]) await q(`INSERT INTO thank_you_drafts (id,org_id,donor_id,gift_id,body) VALUES ($1,$2,'a28_n1',$3,'Thank you, Wren.')`, [`td_a28_n${i}`, NEW, `g_a28_n1_${i}`]);   // an older gift waits while its draft is open
  // 30,000 people, 60,000 gifts, set-based: a few thousand over $1,000. The first 2,000 go in and are counted (ANALYZE) before
  // the rest: the look for kept marks that runs on every new person keeps the plan it is first given, and on a table counted
  // as nearly empty that plan reads every row, 30,000 times over (FIX-113's CI, 28 Dec: the setup alone took most of 300s).
  await makeOrg(BIG, "Willow Run");
  for (const [first, last] of [[1, 2000], [2001, 30000]]) {
    await q(`INSERT INTO donors (id,org_id,name,email,kind,stage,person_types,total_giving,gift_count,last_gift_date,created_at,created_by,created_by_name)
           SELECT 'a28_b'||i, $1, 'Run Friend '||i, 'a28_b'||i||'@fixture.test', 'person', 'active', '["donor"]'::jsonb, 45 + (i % 300) * 5, 2, $2, NOW() - INTERVAL '4 years', ${STAMP} FROM generate_series($3::int,$4::int) i`, [BIG, month(12), first, last]);
    await q("ANALYZE donors");
  }
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,acknowledgement_sent,thanked_at,created_by,created_by_name)
           SELECT 'g_a28_b'||i||'_'||k, $1, 'a28_b'||i, CASE k WHEN 0 THEN 20 + (i % 300) * 5 ELSE 25 END, CASE k WHEN 0 THEN $2 ELSE '2025-03-03' END, 'One-time', i % 50 <> 0, CASE WHEN i % 50 <> 0 THEN NOW() END, ${STAMP}
             FROM generate_series(1,30000) i, generate_series(0,1) k`, [BIG, month(12)]);
  await money(MID, { posted: 255857506, before: 12500000, out: 104400, waiting: ["g_a28_ida_0", "g_a28_ida_1", "g_a28_gus_0"] });
  await money(TINY, { posted: 1250, before: 8000, out: 300, waiting: ["g_a28_t1_0"] });
  await money(BIG, { posted: 91234567, before: 5000, out: 120099, waiting: ["g_a28_b1_0", "g_a28_b2_0"] });
  await q("ANALYZE donors"); await q("ANALYZE gifts");
  return { today, d };
}

(async () => {
  console.log("atlas28-ground-truth (ATLAS-28)");
  console.log("§1 the readers and the judge");
  {
    const on = (t, o) => (GT.read(t, { orgName: "Harborlight Youth Collective", ...o }) || {}).truth || null;
    for (const [t, topic] of [[ERASED_Q, "erased"], ["Is that $233 of erased gifts counted in our totals or not?", "erased"], ["What is our lifetime total raised?", "lifetime"], ["How much have we raised in total, lifetime?", "lifetime"],
      ["How much did we raise in December 2026?", "month"], ["How much did Harborlight raise in December 2026?", "month"], ["What was our December total?", "month"], ["How much did Harborlight Youth Collective raise last month?", "month"],
      ["How many donors gave more than $1,000 in December 2026, and how many gave $1,000 or more?", "over"], ["How many donors gave at least $500 this year?", "over"], ["How many people have given over $5,000 in their lifetime?", "over"],
      ["Annual Fund 2026 has raised $250 of its $20,000 goal. How much is left to raise?", "goal"], ["A donor gave $10,000 toward a $29,750 goal. The campaign already had $5,000 from others. How much is left to raise?", "goal"],
      ["How many gifts are waiting to be thanked?", "thanks"], ["How many dollars of gifts haven't been thanked yet?", "thanks"], ["How many gifts are waiting to be thanked, and how much are they worth?", "thanks"], ["Who should I thank first?", "thank_first"], ["Who needs a thank-you first?", "thank_first"]])
      ok(on(t) === topic, `"${t.slice(0, 70)}" is ${topic}`, GT.read(t));
    for (const t of ["How many donors in Lexington gave more than $1,000 in 2026?", "How many donors gave a single gift of more than $1,000 in 2026?", "How many donors gave more than $1,000?", "How much did we raise in December 2026 for the Scholarship Fund?",
      "Why is our lifetime total lower than last week?", "How much did Margaret raise in December?", "Which gifts are waiting to be thanked?", "Erase Jane Doe", "Draft a thank-you to the first donor", "How much did we raise in December compared to November?"])
      ok(on(t) === null, `"${t.slice(0, 70)}" is left to the others`, GT.read(t));
    const three = require("../server/atlas/typedSums").run(GT.read("A donor gave $10,000 toward a $29,750 goal. The campaign already had $5,000 from others. How much is left to raise?"), { query: async () => [], orgId: MID });
    ok(/^\$14,750 is left to raise: \$29,750 − \$10,000 − \$5,000\./.test((await three.catch(() => ({ line: "" }))).line), "two amounts toward one goal: both come off it, in cents");
    const t = { lifetime: { say: ["$1,200.50"] } }, right = { door: "atlas", text: "Your lifetime total is $1,200.50 in 3 gifts." };
    const J = texts => HC.judge({ runs: { lifetime: texts.map(text => ({ door: "atlas", text })) }, before: t, after: t });
    ok(J([right.text, right.text]).ok, "the judge passes runs that are the app's figure");
    ok(!J([right.text, "Your lifetime total is $1,201.50 in 3 gifts."]).ok && !J([right.text, "I couldn't read that."]).ok && !J([right.text, ""]).ok, "and fails one that is a dollar out, refuses or says nothing");
    ok(!J([right.text, `${right.text} That's $5 more.`]).ok, "and fails two runs that each hold it but give different figures");
    // ATLAS-29: two merges in an hour both get their questions asked (a person may ask 60 in Ask and 120 in Atlas), and running
    // out is said as that. On 20 Dec a second run came back "10 of 16 agree" when nothing had been answered wrongly.
    ok(HC.asksOf("ask") * 2 <= 60 && HC.asksOf("atlas") * 2 <= 120, "two staging runs fit inside one hour's questions", [HC.asksOf("ask"), HC.asksOf("atlas")]);
    const out429 = await HC.askOnce(async () => ({ status: 429, body: { retryAfter: 3300 } }), "ask", "x").then(a => JSON.stringify(a), e => e.message);
    ok(/used its questions for this hour; run this again in 55 minutes/.test(out429), "out of questions is said as that, never judged as an answer", out429);
    // On 29 Dec three walks in 22 minutes used the hour's questions, and dd368d8b was red with no answer judged. Red when: an
    // unjudged run is green or called wrong, it doesn't ask again after the hour, or it judges another commit's answers as this one's.
    const play = async ({ asks, on = ["aaa"], sha = "aaa", max }) => {
      let t = Date.parse("2026-12-29T16:06:32Z"), n = 0, k = 0; const waits = [], from = t;
      const v = await HC.untilJudged({ sha, max, now: () => t, sleep: async ms => { t += ms; }, onWait: l => waits.push(l), served: async () => on[Math.min(k++, on.length - 1)],
        ask: async () => { const x = asks[Math.min(n++, asks.length - 1)]; if (typeof x === "number") return HC.askOnce(async () => ({ status: 429, body: { retryAfter: x } }), "atlas", "x"); return x; } });
      return { v, state: HC.stateOf(v), waits, asked: n, minutes: (t - from) / 60e3 };
    };
    const good = J([right.text]), bad = J(["Your lifetime total is $9 in 3 gifts."]);
    const p1 = await play({ asks: [2578, good] }), p2 = await play({ asks: [2578, bad] }), p3 = await play({ asks: [3300, 3300, good] });
    ok(p1.state === "success" && p1.asked === 2 && p1.minutes >= 43 && p1.minutes < 45 && p1.waits.join() === "Not judged yet: this hour's questions are used up. They are asked again at 11:50 AM ET", "out of questions, it waits for the hour to turn, then asks and judges", p1);
    ok(p2.state === "failure" && p3.state === "error" && /^Not judged: /.test(p3.v.line) && p3.minutes < 90, "a wrong answer after the wait is a failure; no turn in time is not judged, and neither is green", [p2, p3]);
    const m1 = await play({ asks: [good], on: ["bbb"] }), m2 = await play({ asks: [good], on: ["aaa", "bbb"] }), m3 = await play({ asks: [2578, good], on: ["aaa", "aaa", "bbb"] });
    ok(m1.asked === 0 && m3.asked === 1 && m3.minutes < 15 && [m1, m2, m3].every(m => m.state === "error" && m.v.moved && /staging had moved on to bbb/.test(m.v.line)), "once staging serves another commit, nothing is judged as this one's, and it stops waiting", [m1, m2, m3]);
    ok(HC.stateOf(HC.judge({ runs: {}, before: {}, after: {} })) === "error" && HC.stateOf({ ok: true }) === "error" && HC.stateOf(good) === "success" && HC.stateOf(bad) === "failure", "no question asked is not judged, never green");
    const jobs = require("fs").readFileSync(`${__dirname}/../.github/workflows/ci.yml`, "utf8").split(/\n(?=  [\w-]+:\n)/), runsIt = jobs.filter(j => /run: node scripts\/ci\/atlas-consistency\.js/.test(j)).map(j => j.split(":")[0].trim());
    ok(runsIt.join() === "staging-atlas", "it waits in a job of its own: Ship is off while staging-walk runs on the version staging serves", runsIt);
    ok(!J(["It is $31,200.50."]).ok && !J(["It is $1,200.505."]).ok, "and is not fooled by the figure inside a longer one");
  }

  const mock = await standIn();
  require("../server.js");
  for (let i = 0; i < 120; i++) { const h = await fetch(`http://localhost:${PORT}/health`).then(r => r.json()).catch(() => null); if (h && h.status === "ok") break; await new Promise(r => setTimeout(r, 500)); }
  const w = await build(), tok = {};
  for (const o of ORGS) tok[o] = await login(mailOf(o));

  console.log("§2 the harness, on three shapes");
  for (const [org, name, runs] of [[MID, "mid", 3], [TINY, "pantry, 40 donors", 3], [BIG, "30,000 donors", 2]]) {
    const t0 = testNow(), v = await HC.run({ base: process.env.BASE, token: tok[org], runs, askRuns: runs - 1, allDoors: true, now: new Date(testNow()) });
    ok(v.ok, `${name}: the seven questions, and where the money sits in every wording, each run the app's figure (${testNow() - t0} ms)`, v.problems.map(p => [p, (v.runs[p.topic] || []).map(a => `${a.door}: ${a.text}`)]));
    if (process.env.SHOW) for (const [k, l] of Object.entries(v.runs)) console.log(`      ${k}: ${l[0].text}`);
  }
  // In the Ask box each amount opens its rows, and what opens is the amount said.
  const M = await import("../client/src/lib/money.js");
  for (const [text, key] of [["What is our lifetime total raised?", "gifts-all"], [ERASED_Q, "gifts-erased"], [`How much did we raise in ${w.d.month}?`, "gifts"], ["How many gifts are waiting to be thanked?", "unthanked"]]) {
    const r = (await api("POST", "/ask", tok[MID], { text })).body, f = (r.figures || {}).value || {}, s = f.source || {};
    const opened = (await api("GET", `/figures/${s.key}/rows?${new URLSearchParams({ ...(s.params || {}), pageSize: "1" })}`, tok[MID])).body;
    ok(s.key === key && opened.value === f.value && r.sentenceParts.some(x => x && x.fig === "value"), `Ask, "${text.slice(0, 40)}": the amount opens its rows`, { f, opened: opened.value, parts: r.sentenceParts });
    const drawn = r.sentenceParts.map(x => (typeof x === "string" ? x : (r.figures[x.fig].cents ? M.fmtCents : M.fmtFull)(r.figures[x.fig].value))).join("");
    ok(r.sentence.startsWith(drawn), `Ask, "${text.slice(0, 40)}": what is drawn is the sentence, to the cent`, { drawn, sentence: r.sentence });
  }
  // FIX-86: none waiting since it started, two from before. The check wants the number Acknowledgments has, and refuses "Nobody".
  {
    const go = () => HC.run({ base: process.env.BASE, token: tok[NEW], runs: 1, askRuns: 1, now: new Date(testNow()) });
    const v = await go(), first = r => r.problems.filter(p => p.topic === "thank_first");
    ok(!first(v).length && v.runs.thank_first.every(a => a.text.includes("2 gifts from before Steward")), "started today: who to thank first says the 2 older gifts still waiting", [v.problems, v.runs.thank_first]);
    const TF = require("../server/atlas/thankFirst"), real = TF.run;
    TF.run = async (...a) => ({ ...(await real(...a)), line: "Nobody: every gift has its thank-you." });
    const said = await go();
    TF.run = async (...a) => { const o = await real(...a); return { ...o, line: o.line.replace("2 gifts", "3 gifts") }; };
    const off = await go();
    TF.run = real;
    ok(first(said).length === 1 && first(off).length === 1, "and the check fails an answer of Nobody, or one gift out", [said.line, off.line]);
    await q("UPDATE gifts SET acknowledgement_sent=true, thanked_at=NOW() WHERE org_id=$1", [NEW]);
    const done = await go();
    ok(!first(done).length && done.runs.thank_first.every(a => a.text.includes("Nobody")), "all thanked: Nobody is the answer again", done.runs.thank_first);
  }
  asked = 0;
  const planted = await HC.run({ base: process.env.BASE, token: tok[TINY], runs: 2, askRuns: 1, plant: "month", now: new Date(testNow()) });
  ok(!planted.ok && planted.problems.every(p => p.topic === "month") && /month/.test(planted.line), "a planted wrong figure fails it, and the line says where", planted.line);
  ok(asked === 0, "and no model was asked for any of them", asked);

  console.log("§2b where the money sits (ATLAS-29)");
  {
    const usd = C.usd, GO = "f29_" + MID.slice(-4), both = async text => [(await ask(tok[MID], text)).text, String((await api("POST", "/ask", tok[MID], { text })).body.sentence || "")];
    const card = (await api("GET", "/finance/funds-detail", tok[MID])).body, go = card.funds.find(f => f.id === GO);
    ok(go.balanceCents === 255857506 + 12500000 - 104400 && go.received.cents !== go.balanceCents && card.total.balanceCents === go.balanceCents + 12750, "the fixture's balance, received and combined figures are three different numbers", card.total);
    // The planted defect (the fleet's first wrong answer): the fund answered with what it received this fiscal year.
    const FB = require("../server/atlas/fundBalance"), real = FB.run;
    FB.run = async (st, deps) => { const o = await real(st, deps); return o && { ...o, line: o.line.replace(usd(go.balanceCents), usd(go.received.cents)) }; };
    const wrong = await HC.run({ base: process.env.BASE, token: tok[MID], runs: 1, askRuns: 0, now: new Date(testNow()) });
    FB.run = real;
    ok(!wrong.ok && wrong.problems.length === 1 && wrong.problems[0].topic === "fund_balance", "a fund answered with Received this fiscal year fails the check", wrong.line);
    for (const [text, re] of [["How much is in the General Operating fund?", /balance of General Operating is/], ["What is the Lantern Repair fund balance?", /balance of Lantern Repair Fund is \$127\.50/], ["What are our fund balances?", /All 2 funds together hold/],
      ["How much has the General Operating fund spent?", /\$1,044 of money out on the books, in every year/], ["How many gifts are waiting to post to the Lantern Repair fund?", /^1 gift is waiting to post to Lantern Repair Fund/]])
      for (const s of await both(text)) ok(re.test(s.replace(/\.00\b/g, "")) && !/in the bank/i.test(s), `"${text}"`, s);
    // Narrower than the card, or another balance: not answered with the every-year figure.
    for (const text of ["What was the General Operating fund balance in March 2024?", "What is the balance on Ida Fernleigh's pledge?", "What is our Stripe balance?", "How much did the General Operating fund raise this year?", "How does the General Operating balance compare with last year?"])
      ok(await FB.read(text, { query: async (s, p) => (await require("../db").query(s, p)), orgId: MID }) === null, `"${text}" is left to the others`);
    for (const text of ["Give me the LYBUNT list.", "Who is LYBUNT?", "How many LYBUNT donors are in Lexington?", "How many donors are LYBUNT by calendar year?"]) ok(require("../server/atlas/lybuntAsk").read(text) === null, `"${text}" is left to the others`);
    // Two funds of one name: both figures, never one picked for her.
    await q("INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ('f29_twin',$1,'General Operating',false)", [MID]);
    await q("INSERT INTO fin_transactions (id,org_id,date,description,amount,type,fund_id,source) VALUES ('t29_twin',$1,'2025-01-05','Twin',61,'income','f29_twin','manual')", [MID]);
    for (const s of await both("What is the General Operating fund balance?")) ok(/^2 funds are called General Operating/.test(s) && s.includes(usd(go.balanceCents)) && s.includes("$61"), "two funds of one name: each one's balance", s);
    await q("DELETE FROM fin_transactions WHERE id='t29_twin'"); await q("DELETE FROM fin_funds WHERE id='f29_twin'");
    // The agent: a compound question reads the tool, and a denial is sent back.
    const brief = "Give me a board briefing on our money: the year so far, and where the funds stand.";
    const gt = (topic, name = "") => use("ground_truth", { topic, from: "", to: "", amount: "", at_least: false, name });
    const a = await ask(tok[MID], brief, [() => reply({ sentence: "Steward doesn't track a fund balance, since it doesn't record spending." }), () => gt("fund_balance", "General Operating"), () => reply({ sentence: "Here is where the funds stand." })]);
    ok(a.model >= 3 && a.text.includes(usd(go.balanceCents)) && /on the books, every year/.test(a.text) && !/doesn't (?:track|record)/.test(a.text), "the agent's denial is sent back, and the card's line is in the answer", a);
    const no = await ask(tok[MID], brief, [() => gt("fund_balance", "Zephyr"), x => reply({ sentence: /The funds are General Operating, Lantern Repair Fund/.test(JSON.stringify(x.messages)) ? "That fund isn't on file." : "broken" })]);
    ok(/That fund isn't on file/.test(no.text), "a fund that isn't there: the tool names the ones that are", no.text);
    const b = await ask(tok[MID], "Give me a briefing on the LYBUNT donors and what changed.", [() => reply({ sentence: "Here is what changed." })]);
    ok(b.text.includes(require("../server/atlas/lybuntAsk").definition()), "an answer about LYBUNT says the period in Reports' sentence", b.text);
    // In a campaign's own words, and a page that has a goal.
    await q("INSERT INTO campaigns (id,org_id,name,status,created_by,created_by_name) VALUES ('c29_mid',$1,'Spring Roof',$2,'system:test','test')", [MID, "active"]);
    for (const s of await both("How much is left on Spring Roof?")) ok(/It has no goal set/.test(s) && /You can set one/.test(s), "a campaign with no goal says so, and where to set one", s);
    await q("UPDATE giving_pages SET goal_amount=5000 WHERE org_id=$1", [MID]);
    for (const s of await both("How much is left on Winter Drive?")) ok(/\$5,000(?:\.00)? left/.test(s), "a page with a goal says what is left", s);
    await q("UPDATE giving_pages SET goal_amount=NULL WHERE org_id=$1", [MID]);
    // An archived page is still on Fundraising with its gifts, so it is never "I can't find": staging's nightly walk archived this one.
    await q("UPDATE giving_pages SET status='archived' WHERE org_id=$1", [MID]);
    const shut = await HC.run({ base: process.env.BASE, token: tok[MID], runs: 1, askRuns: 0, now: new Date(testNow()) });
    ok(shut.ok && shut.runs.no_goal.length === 3, "the check agrees on a page that has been archived", shut.line);
    for (const s of await both("How much is left on Winter Drive?")) ok(/^Winter Drive is an archived giving page with no goal set/.test(s) && /It has raised \$0/.test(s) && !/You can set a goal/.test(s), "an archived page is said to be archived, with what it raised", s);
    for (const s of await both("How much is left on the winter goal?")) ok(!/Winter Drive is/.test(s), "only its whole name brings an archived page back", s);
    await q(`INSERT INTO giving_pages (id,org_id,slug,title,goal_amount,status,created_by,created_by_name) VALUES ('gp29_live',$1,'winter-drive-2','Winter Drive',700,'active',${STAMP})`, [MID]);
    for (const s of await both("How much is left on Winter Drive?")) ok(/\$700(?:\.00)? left/.test(s) && !/archived/.test(s), "a live page of the same name is the one answered", s);
    await q("DELETE FROM giving_pages WHERE id='gp29_live'");
    await q("UPDATE giving_pages SET status='active' WHERE org_id=$1", [MID]);
  }

  console.log("§3 the erased line is the app's, word for word");
  {
    const fin = (await api("GET", "/finance/summary", tok[MID])).body.ledgerStatus.foot.erased.sentence;
    const all = (await api("GET", "/figures/gifts-all/rows?pageSize=1", tok[MID])).body;
    const said = "$233.00 is on file outside every total: the gifts of 14 erased people.";
    ok(fin.startsWith(said), "Finance prints it", fin);
    for (const on of [true, false]) {
      await q("UPDATE orgs SET atlas_agent=$2 WHERE id=$1", [MID, on]);
      const e = await ask(tok[MID], ERASED_Q);
      ok(e.text.includes(fin) && e.text.includes(C.usd(all.cents)) && e.model === 0, `agent ${on ? "on" : "off"}: Finance's sentence and the one lifetime total`, e.text);
      ok(!/inside|sits in|not in the Donors/i.test(e.text) && !e.text.includes(C.usd(all.cents - 23300)) && !e.text.includes(C.usd(all.cents + 23300)), "and the erased money is taken off no total and put in none", e.text);
      ok(!/Erased Person/.test(JSON.stringify(e.answer)) && e.answer.parts.some(p => p.source.key === "gifts-erased"), "no name, and the figure opens", e.answer);
    }
    await q("UPDATE orgs SET atlas_agent=true WHERE id=$1", [MID]);
    const m = await ask(tok[MID], `How much did we raise in ${w.d.month}, and how much was erased?`);
    ok(m.text.includes(fin) && /\$173\.03 from 13 people/.test(m.text) && /dated in those days/.test(m.text), "a month's share is said as the month's, beside the whole", m.text);
    const none = await ask(tok[TINY], ERASED_Q);
    ok(/^None of it is erased money/.test(none.text) && !/\$0 is on file/.test(none.text), "nobody erased: said plainly", none.text);
  }

  console.log("§4 a read that fails is a refusal");
  {
    const real = ALL.allGifts, TB = require("../shared/numbers/thankBacklog"), rb = TB.backlog;
    ALL.allGifts = async () => { throw new Error("planted"); }; TB.backlog = async () => { throw new Error("planted"); };
    for (const text of [ERASED_Q, "What is our lifetime total raised?", "How many gifts are waiting to be thanked?"]) {
      const a = await ask(tok[MID], text), r = await api("POST", "/ask", tok[MID], { text });
      for (const [door, s] of [["Atlas", a.text], ["Ask", String((r.body || {}).sentence || "")]])
        ok(/^I couldn't read .+ just now, so I won't guess\./.test(s) && !/\$\d/.test(s), `${door}, "${text.slice(0, 40)}": one plain line, no number`, s);
      ok(a.model === 0, "and the model is not asked instead");
    }
    ALL.allGifts = real; TB.backlog = rb;
  }

  console.log("§5 the agent quotes the line");
  {
    const brief = "Give me a full board briefing: the year so far, what changed, and what happened to the erased money.";
    const a = await ask(tok[MID], brief, [() => reply({ sentence: "The erased money sits inside your total." }), () => use("ground_truth", { topic: "erased", from: "", to: "", amount: "", at_least: false, name: "" }), () => reply({ sentence: "Some gifts came from people since erased." })]);
    const said = "$233.00 is on file outside every total: the gifts of 14 erased people.";
    ok(a.model >= 3 && a.text.includes(said) && !/sits inside/.test(a.text), "sent back for speaking of it unread; the printed sentence is in the answer", a);
    const b = await ask(tok[MID], brief, [() => reply({ sentence: "Here is the year." })]);
    ok(b.text.includes(said), "and code adds it when the model never mentions it", b.text);
    // Someone who sees only the people assigned to them: no organization figure by any of these doors.
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,sees) VALUES ('u_a28_staff',$1,'a28-staff@fixture.test',$2,'Perrin Vale','staff','assigned')`, [MID, bcrypt.hashSync("loadtest1234", 4)]);
    const staff = await login("a28-staff@fixture.test");
    for (const text of [ERASED_Q, "What is our lifetime total raised?", "Who should I thank first?", "How many gifts are waiting to be thanked?", "What is the General Operating fund balance?", "what's waiting to post?", "How many donors are LYBUNT, and for what period?"]) {
      const s = await ask(staff, text), r = await api("POST", "/ask", staff, { text });
      ok(!/\$\d/.test(s.text) && !/Gus Wetherall/.test(s.text) && !/\$\d|Gus Wetherall/.test(JSON.stringify(r.body || {})), `sees only their own people: "${text.slice(0, 40)}" gives no organization figure`, { atlas: s.text, ask: r.status });
    }
    const over = await ask(staff, `How many donors gave more than $500 in ${w.d.year}?`);
    ok(/^0 people gave more than \$500/.test(over.text), "and a threshold counts only their people", over.text);
    const sc = await ask(staff, brief, [() => use("ground_truth", { topic: "erased", from: "", to: "", amount: "", at_least: false, name: "" }), () => reply({ sentence: "Here is the year." })]);
    ok(!/\$\d|erased people/.test(sc.text), "nor does the agent's tool, nor the sentence code adds", sc.text);
  }

  console.log("§6 Help says what the feature is doing now");
  {
    const E = require("../support/engine");
    const help = async text => (await api("POST", "/support/chat", tok[MID], { messages: [{ role: "user", text }] })).body;
    const Q = "How do I get my year-end statements?", year = require("../server/receipts/statementPlan").defaultYear(w.today);
    const row = (id, status, done) => q(`INSERT INTO statement_runs (id,org_id,tax_year,status,total,done,created_by,created_by_name) VALUES ($1,$2,$3,$4,40,$5,${STAMP})`, [id, MID, year, status, done]);
    const facts = async () => ((await help(Q)).facts || []).join(" ");
    ok(/Nobody has made your \d{4} year-end statements yet\./.test(await facts()) && /Tax receipts are off/.test(await facts()), "not made, and what stands in the way", await facts());
    await row("sr_a28_1", "running", 12);
    await q(`INSERT INTO job_queue (id,name,org_id,key,payload,status,created_by,created_by_name) VALUES ('jq_a28','yearEndRun',$1,'yearEndRun:sr_a28_1','{}','running',${STAMP})`, [MID]);
    const f = await facts();
    ok(/being made right now: 12 of 40 done/.test(f) && /aren't ready/.test(f), "while they build: it says they're building", f);
    await q("DELETE FROM job_queue WHERE id='jq_a28'");
    ok(/stopped before it finished/.test(await facts()), "a run whose job died is stopped, not building", await facts());
    ok(/Nothing is being emailed to your donors|Email to your donors is on/.test(((await help("Why didn't my appeal email send?")).facts || []).join(" ")), "an email question reads the mail switch");
    await q("UPDATE orgs SET emails_enabled=false WHERE id=$1", [MID]);
    ok(/Nothing is being emailed to your donors right now\. Email is switched off/.test(((await help("How do I send an appeal email?")).facts || []).join(" ")), "mail off: it says so");
    ok(E.contextFacts("How do I add a donor?", { features: [{ key: "statements", text: "x" }, { key: "mail", text: "y" }, { key: "ai", text: "z" }] }).facts.length === 0, "a question about something else is told none of it");
  }

  if (!process.env.KEEP) await clear();
  console.log(`\n${pass} passed, ${fail} failed`);
  mock.close(); await closeDb();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
