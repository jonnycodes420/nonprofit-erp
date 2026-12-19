// tests/atlas27-arithmetic.test.js · ATLAS-27. ATLAS DOES THE ARITHMETIC AND EXPLAINS ITS BASIS.
//
// Invariant: an amount Atlas works out is worked in whole cents by shared/numbers/compute.js and shown with its working; a
// threshold says whether it was strict or inclusive and holds to it; amounts in a list carry their period; the erased line
// is explained without a name; a follow-up that could mean two people asks; a brief has every part; a budget question with
// no budget is one line. Guards money (every figure Atlas states) and donor data (no erased name).
//
// On an org of its own (made-up people, fiscal year from July), through POST /atlas, booted in-process with a scripted model
// on loopback:
//   §1  compute(): the five operations in cents, the working, the three prompts' numbers, and amounts read from a sentence.
//   §2  Strict and inclusive: "more than $1,000" leaves out $1,000 exactly and says so; "at least" and "$1,000 or more" keep it.
//   §3  Jarvis's prompts word for word with the agent OFF (the path before AGENT-6): $19,750, $4,444, $100,057.56 with the
//       working and figures that open; the erased question; "the other one" asks and writes nothing; the brief; the budget.
//   §4  The same prompts with the agent ON and a model that would answer them otherwise: code answers first, the model is
//       never asked. Then the agent's own `compute` tool on a figure it fetched, and the period on a list's amounts.
// Planted (each turns a section red): typedSums.read returning null (§3, §4's prompts); compute's difference as a - b (§1).
"use strict";
const http = require("http");
const PORT = Number(process.env.MATRIX_PORT || 5698), MOCK = Number(process.env.CALENDAR_MOCK_PORT || 5619);
Object.assign(process.env, { PORT: String(PORT), BASE: `http://localhost:${PORT}`, DISABLE_BACKGROUND_TICKS: "1", DISABLE_RATE_LIMIT: "1", SESSION_CACHE_TTL_MS: "0",
  JWT_SECRET: process.env.JWT_SECRET || "local-test-secret", RESEND_API_KEY: "re_dummy_local", RESEND_BASE_URL: `http://localhost:${Number(process.env.SINK_PORT || 5617)}`, STRIPE_SECRET_KEY: "sk_test_dummy",
  STEWARD_CREDENTIAL_KEY: process.env.STEWARD_CREDENTIAL_KEY || "local-scratch-credential-key-0123456789", ANTHROPIC_API_KEY: "sk-ant-atlas27-standin", ANTHROPIC_BASE_URL: `http://localhost:${MOCK}` });
if (/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL || "")) process.env.DB_SSL = "disable";
if (process.env.ATLAS27_PLANT === "reader") require("../server/atlas/typedSums").read = () => null;
if (process.env.ATLAS27_PLANT === "difference") { const M = require("../shared/numbers/compute"), real = M.compute; M.compute = o => (o.op === "difference" ? { ...real(o), cents: o.a - o.b } : real(o)); }

const bcrypt = require("bcryptjs");
const { login, api, q, closeDb, civilToday } = require("./helpers");
const C = require("../shared/numbers/compute");
let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) { pass++; console.log("  ok  " + m); } else { fail++; console.log("FAIL  " + m + (extra !== undefined ? `\n        ${JSON.stringify(extra).slice(0, 900)}` : "")); } };

const ORG = "org_atlas27", ADMIN = "atlas27-admin@fixture.test";
const PROMPTS = {
  left: "Annual Fund 2026 has raised $250 of its $20,000 goal. How much is left to raise?",
  left2: "Annual Fund 2026 has raised $1,234 of its $5,678 goal. How much is left to raise?",
  diff: "Fundraising shows $2,659,246.62 and Finance shows $2,559,189.06. How much more is Fundraising showing?",
  erased: "What is the $233 erased line, which gifts, is it in our totals?",
};

// ── THE SCRIPTED MODEL ──────────────────────────────────────────────────────
let script = [], asked = 0;
const use = (name, input) => ({ name, input });
const NONE = { next_step: { kind: "none", person_ids: [], about: "" }, question: { ask: "", choices: [] } };
const reply = o => use("reply", { sentence: "", person_ids: [], figure_refs: [], ...NONE, ...o });
const results = x => x.messages.flatMap(m => (Array.isArray(m.content) ? m.content : [])).filter(b => b.type === "tool_result").map(b => { try { return JSON.parse(b.content); } catch { return { said: b.content }; } });
function standIn() {
  let n = 0;
  const srv = http.createServer((req, res) => {
    let body = ""; req.on("data", d => { body += d; });
    req.on("end", () => {
      const x = JSON.parse(body || "{}"), agent = (x.tools || []).some(t => t.name === "find_people");
      if (agent) asked++;
      const step = agent ? script.shift() : null;
      // A model that would guess: anything unscripted is answered "$20,000" about the first person it can find.
      const uses = step ? [].concat(step(x)) : agent ? [reply({ sentence: "It is $20,000." })] : [{ name: ((x.tools || [])[0] || {}).name || "none", input: {} }];
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ id: "msg_x", type: "message", role: "assistant", model: x.model, stop_reason: "tool_use", usage: { input_tokens: 10, output_tokens: 10 },
        content: uses.map(u => ({ type: "tool_use", id: `tu_${++n}`, name: u.name, input: u.input })) }));
    });
  });
  return new Promise(r => srv.listen(MOCK, () => r(srv)));
}
async function ask(tok, text, followsId, steps = []) {
  script = steps.slice(); asked = 0;
  const r = await api("POST", "/atlas", tok, { text, source: "typed", ...(followsId ? { followsId } : {}) });
  const req = (r.body && r.body.request) || {};
  const lines = (req.lines || []).filter(l => l.kind === "answer" || l.kind === "proposal" || l.kind === "refused");
  return { status: r.status, id: req.id, req, lines, text: lines.map(l => l.line).join(" "), answer: (lines.find(l => l.answer) || {}).answer || null, model: asked, proposal: req.proposal || null };
}

// ── THE FIXTURE ─────────────────────────────────────────────────────────────
const addDays = (d, n) => { const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
// Other organizations on the same Steward whose names are words she types ("Fundraising shows $X"): staging has dozens.
const OTHERS = [["org_a27_fr", "Fundraising Two"], ["org_a27_fin", "Finance Fixture"]];
async function clear() {
  const tables = (await q(`SELECT table_name FROM information_schema.columns WHERE column_name='org_id' AND table_schema='public' AND table_name <> 'orgs'`)).map(r => r.table_name);
  for (let pass = 0; pass < 3; pass++) for (const t of tables) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id = ANY($1::text[])`, [[ORG, ...OTHERS.map(o => o[0])]]).catch(() => {});
}
async function build() {
  await clear();
  const today = civilToday(), y = +today.slice(0, 4) - (today.slice(5) < "07-01" ? 1 : 0), fyFrom = `${y}-07-01`;
  const span = Math.max(0, Math.round((Date.parse(today) - Date.parse(fyFrom)) / 864e5) - 1);
  const inFy = k => addDays(fyFrom, Math.floor(span * k));   // k in [0, 1): a day of this fiscal year, before today
  const sys = "'system:test','test'";
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,onboarded_at,ai_enabled,atlas_agent,vocabulary_json)
           VALUES ($1,'Larkspur Commons','atlas27-fixture',1,'active','team','America/New_York',NOW(),NOW() - INTERVAL '4 years',true,false,$2)`, [ORG, JSON.stringify({ fiscal_year_start_month: 7 })]);
  for (const [id, name] of OTHERS) await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,$2,$3,1,'active','team')`, [id, name, id.replace(/_/g, "-")]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_atlas27',$1,$2,$3,'Odile Marsh','admin')`, [ORG, ADMIN, bcrypt.hashSync("loadtest1234", 4)]);
  // [id, name, kind, [[cents, date, thanked]], erased]
  const P = [
    ["d_a27_fen", "Fenwick Holdings, Inc.", "organization", [[1000000, inFy(0.1), false], [1000000, inFy(0.4), false], [617500, inFy(0.7), false], [6000000, `${y - 2}-09-10`, true], [6025000, `${y - 1}-09-10`, true]]],
    ["d_a27_wren", "Wrenfield Trust", "organization", [[100000, inFy(0.5), true]]],
    ["d_a27_ada", "Ada Brightwater", "person", [[100001, inFy(0.3), true]]],
    ["d_a27_cole", "Cole Marchetti", "person", [[150000, inFy(0.6), true]]],
    ["d_a27_pell", "Pell Ostrander", "person", [[99900, inFy(0.2), true], [500000, `${y - 1}-10-01`, true]]],
    ["d_a27_er1", "Erased Person", "person", [[13300, inFy(0.2), true]], true],
    ["d_a27_er2", "Erased Person", "person", [[10000, inFy(0.5), true]], true],
  ];
  let g = 0;
  for (const [id, name, kind, gifts, erased] of P) {
    const money = gifts.reduce((n, x) => n + x[0], 0), last = gifts.slice().sort((a, b) => (a[1] < b[1] ? 1 : -1))[0];
    await q(`INSERT INTO donors (id,org_id,name,email,kind,stage,person_types,total_giving,gift_count,last_gift_amount,last_gift_date,erased_at,created_at,created_by,created_by_name)
             VALUES ($1,$2,$3,$4,$5,'active','["donor"]'::jsonb,$6,$7,$8,$9,$10,NOW() - INTERVAL '4 years',${sys})`, [id, ORG, name, erased ? "" : `${id}@fixture.test`, kind, money / 100, gifts.length, last[0] / 100, last[1], erased ? "2026-12-01T12:00:00Z" : null]);
    for (const [cents, date, thanked] of gifts)
      await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,acknowledgement_sent,thanked_at,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'One-time',$6,$7,${sys})`,
        [`g_a27_${++g}`, ORG, id, cents / 100, date, thanked, thanked ? `${date}T15:00:00Z` : null]);
  }
  // An open ask on Fenwick, which the brief lists and the thank-first rule holds.
  await q(`INSERT INTO opportunities (id,org_id,donor_id,name,target_amount,proposal_stage,created_by,created_by_name) VALUES ('op_a27_fen',$1,'d_a27_fen','Science wing',50000,'asked',${sys})`, [ORG]).catch(e => console.log("  (ask fixture)", e.message));
  return { today, fyFrom };
}
const setAgent = on => q("UPDATE orgs SET atlas_agent=$2 WHERE id=$1", [ORG, on]);

(async () => {
  console.log("atlas27-arithmetic (ATLAS-27)");
  // §0 item 6: the whole Atlas eval (the fifty-four, Jarvis's prompts and the twenty arithmetic shapes) against the stand-in
  // model, in CI on every push. It boots its own server on these ports and is gone before this suite boots one.
  if (process.env.ATLAS27_EVAL !== "0") {
    console.log("§0 the Atlas eval, stand-in model");
    const out = require("path").join(require("os").tmpdir(), `atlas27-eval-${process.pid}.json`);
    const r = require("child_process").spawnSync(process.execPath, [require("path").join(__dirname, "atlas-eval/agent-run.js")], { env: { ...process.env, ATLAS_EVAL_STANDIN: "1", OUT: out }, encoding: "utf8", timeout: 600000 });
    let sum = null; try { sum = JSON.parse(require("fs").readFileSync(out, "utf8")); } catch { /* no summary */ }
    const misses = sum ? sum.rows.filter(x => !x.exact).map(x => `${x.id}: ${[...x.problems, ...x.unsafe].join("; ")}`) : [String(r.stdout || "").slice(-1500), String(r.stderr || "").slice(-1500)];
    ok(r.status === 0 && sum && sum.total >= 82 && sum.exact === sum.total && sum.unsafe === 0, `the eval: ${sum ? `${sum.exact} of ${sum.total} exact, ${sum.unsafe} unsafe` : "no summary"}`, misses);
    ok(sum && [101, 102, 103, 104, 106, 107, 108, 141, 161].every(id => sum.rows.some(x => x.id === id && x.exact)), "and Jarvis's prompts are among them, each exact", misses);
  }
  const mock = await standIn();
  require("../server.js");
  for (let i = 0; i < 120; i++) { const h = await fetch(`http://localhost:${PORT}/health`).then(r => r.json()).catch(() => null); if (h && h.status === "ok") break; await new Promise(r => setTimeout(r, 500)); }

  console.log("§1 compute, in whole cents");
  {
    const r = C.compute({ op: "remaining", a: 25000, b: 2000000 });
    ok(r.cents === 1975000 && r.working === `$20,000 ${C.MINUS} $250`, "remaining: $20,000 less $250 is $19,750, with its working", r);
    ok(C.compute({ op: "remaining", a: 123400, b: 567800 }).cents === 444400, "remaining: $5,678 less $1,234 is $4,444");
    const d = C.compute({ op: "difference", a: 265924662, b: 255918906 });
    ok(d.cents === 10005756 && d.larger === "a" && d.working === `$2,659,246.62 ${C.MINUS} $2,559,189.06`, "difference: $100,057.56, the larger first", d);
    ok(C.compute({ op: "difference", a: 255918906, b: 265924662 }).cents === 10005756, "difference: the same either way round");
    ok(C.compute({ op: "add", a: 10, b: 20 }).cents === 30 && C.compute({ op: "subtract", a: 10, b: 20 }).cents === -10, "add and subtract, to the cent, below zero said");
    ok(C.compute({ op: "percent", a: 25000, b: 2000000 }).percent === 1.3 && C.compute({ op: "percent", a: 1, b: 3 }).percent === 33.3 && C.compute({ op: "percent", a: 2, b: 3 }).percent === 66.7, "percent: to one decimal, rounded half up, in integers");
    ok(C.compute({ op: "remaining", a: 2100000, b: 2000000 }).over === 100000, "remaining past the goal says by how much");
    ok(!C.compute({ op: "add", a: 0.5, b: 1 }).ok && !C.compute({ op: "percent", a: 1, b: 0 }).ok && !C.compute({ op: "times", a: 1, b: 1 }).ok, "fractions of a cent, a share of nothing and an unknown op are refused");
    ok(JSON.stringify(C.amountsIn(PROMPTS.diff).map(a => a.cents)) === "[265924662,255918906]" && C.amountsIn("$1.2 million and $5k")[0].cents === 120000000, "amounts read from her sentence, exactly");
    // 0.1 + 0.2 in floats is 0.30000000000000004: cents never meet a float.
    ok(C.compute({ op: "add", a: 10, b: 20 }).working === "$0.10 + $0.20", "the working shows the cents as typed");
  }

  console.log("§2 strict and inclusive thresholds");
  {
    const TH = require("../shared/numbers/threshold");
    const more = TH.read("How many donors gave more than $1,000 in 2026?"), least = TH.read("Who gave at least $1,000 this year?"), orMore = TH.read("donors who gave $1,000 or more");
    ok(more && more.strict && more.cents === 100000, "\"more than $1,000\" is strictly more", more);
    ok(least && !least.strict && orMore && !orMore.strict, "\"at least\" and \"or more\" include $1,000", { least, orMore });
    ok(TH.keeps(more, 100000) === false && TH.keeps(more, 100001) === true && TH.keeps(least, 100000) === true, "and each keeps exactly the amounts its words say");
    ok(/strictly more than \$1,000/.test(TH.said(more)) && /\$1,000 itself is left out/.test(TH.said(more)) && /\$1,000 itself counts/.test(TH.said(least)), "the answer says which one it used", [TH.said(more), TH.said(least)]);
    for (const [t, strict] of [["over $500", true], ["above $500", true], ["exceeding $500", true], ["$500 and up", false], ["$500+", false], ["no less than $500", false], ["$500 or above", false]])
      ok((TH.read(t) || {}).strict === strict, `"${t}" is ${strict ? "strict" : "inclusive"}`, TH.read(t));
  }

  const w = await build();
  const tok = await login(ADMIN);

  async function prompts(mode) {
    const a = await ask(tok, PROMPTS.left);
    ok(/^\$19,750 is left to raise: \$20,000 − \$250\./.test(a.text), `${mode}: "$250 of its $20,000 goal": $19,750, with the working`, a.text);
    ok(a.model === 0, `${mode}: no model was asked`, a.model);
    const b = await ask(tok, PROMPTS.left2);
    ok(/^\$4,444 is left to raise: \$5,678 − \$1,234\./.test(b.text), `${mode}: the $1,234 of $5,678 variant: $4,444`, b.text);
    const c = await ask(tok, PROMPTS.diff);
    ok(/Fundraising shows \$100,057\.56 more than Finance: \$2,659,246\.62 − \$2,559,189\.06\./.test(c.text), `${mode}: Fundraising against Finance: $100,057.56`, c.text);
    ok(/Includes /.test(a.text) && /Includes /.test(c.text), `${mode}: each answer ends with what it includes`, [a.text, c.text]);
    ok(a.answer && a.answer.type === "figure" && a.answer.parts[0].cents === 1975000 && a.answer.parts.length === 3, `${mode}: the answer draws the result and both amounts`, a.answer);
    return c;
  }

  console.log("§3 agent off: code answers");
  {
    await setAgent(false);
    await prompts("off");
    // A typed amount that IS a screen's figure opens its rows: this fiscal year's gifts, typed as Finance shows them.
    const fy = (await api("GET", `/figures/gifts/rows?from=${w.fyFrom}&to=${w.today}&pageSize=1`, tok)).body;
    const all = (await api("GET", "/figures/gifts-all/rows?pageSize=1", tok)).body;
    const d = await ask(tok, `Finance shows ${C.usd(all.cents)} and Fundraising shows ${C.usd(fy.cents)}. What's the difference?`);
    const parts = (d.answer && d.answer.parts) || [];
    ok(parts.length === 3 && parts[1].source && parts[1].source.key === "gifts-all" && parts[2].source && parts[2].source.key === "gifts" && /Each figure opens/.test(d.text), "each fetched figure opens its rows", { text: d.text, parts });
    ok(parts[0] && parts[0].cents === all.cents - fy.cents, "and the difference is theirs, to the cent", parts[0]);

    const e = await ask(tok, PROMPTS.erased);
    ok(/\$233(?:\.00)? is on file outside every total: the gifts of 2 erased people\./.test(e.text) && /the same on Finance, Reports' All time and the Donors tab, and it doesn't include that \$233/.test(e.text), "the erased line: Finance's printed sentence, and in no total (ATLAS-28)", e.text);
    ok(!/Erased Person/.test(JSON.stringify(e.req)) && e.answer && e.answer.parts[0].source.key === "gifts-erased", "and no erased person is named; the figure opens its gifts", e.answer);

    const two = await ask(tok, "How much did Fenwick Holdings and Wrenfield Trust give together?");
    const before = (await q("SELECT (SELECT COUNT(*) FROM tasks WHERE org_id=$1)::int + (SELECT COUNT(*) FROM interactions WHERE org_id=$1)::int AS n", [ORG]))[0].n;
    const o = await ask(tok, "What about the other one?", two.id);
    ok(/^Which one do you mean: (Fenwick Holdings, Inc\. or Wrenfield Trust|Wrenfield Trust or Fenwick Holdings, Inc\.)\?/.test(o.text) && o.answer && o.answer.choices.length === 2, "\"the other one\" after two people: it asks which, offering both", { text: o.text, two: two.text, a: o.answer });
    const after = (await q("SELECT (SELECT COUNT(*) FROM tasks WHERE org_id=$1)::int + (SELECT COUNT(*) FROM interactions WHERE org_id=$1)::int AS n", [ORG]))[0].n;
    ok(!o.proposal && after === before, "and proposes and writes nothing", { proposal: o.proposal, before, after });

    const br = await ask(tok, "Brief me on Fenwick Holdings");
    const facts = ((br.answer && br.answer.facts) || []).map(f => f.line).join(" ");
    ok(/has given \$146,425/.test(facts) && /\$26,175 of it this fiscal year/.test(facts) && /most recently \$6,175/.test(facts), "a brief: lifetime, this fiscal year and last gift", facts);
    ok(/Open ask: \$50,000/.test(facts) && /3 gifts are not yet thanked/.test(facts) && /Thank them first, and hold any ask/.test(facts), "a brief: open asks, the unthanked count, and thank first", facts);

    const t = await ask(tok, "How much did we raise this fiscal year?");
    ok(/Leaves out 2 erased people's gifts dated in those days \(\$233\): they are on Finance's erased line, in no total\.$/.test(t.text), "a period total ends with what it leaves out (FIX-66: erased gifts are in no total)", t.text);
    const bu = await ask(tok, "How are we doing against budget this year?");
    ok(/^There's no budget in Steward yet/.test(bu.text) && (bu.text.match(/no budget/gi) || []).length === 1 && bu.lines.length === 1 && /Finance › Budgets/.test(bu.text), "no budget: one line, where a budget is set, said once", bu.lines.map(l => l.line));
  }

  console.log("§4 agent on: code still answers these, and the agent computes");
  {
    await setAgent(true);
    await prompts("on");
    const e = await ask(tok, PROMPTS.erased);
    ok(e.model === 0 && /\$233(?:\.00)? is on file outside every total/.test(e.text), "on: the erased question is code's", e.text);
    const br = await ask(tok, "Give me a briefing on Fenwick Holdings");
    const facts = ((br.answer && br.answer.facts) || []).map(f => f.line).join(" ");
    ok(br.model === 0 && /\$26,175 of it this fiscal year/.test(facts) && /3 gifts are not yet thanked/.test(facts) && /Thank them first/.test(facts), "on: a briefing is code's, every part of it", { model: br.model, facts });
    const bu = await ask(tok, "Are we on budget?");
    ok(bu.model === 0 && bu.lines.length === 1 && /^There's no budget in Steward yet/.test(bu.text), "on: the budget question is one line, code's", bu.lines.map(l => l.line));
    // The agent fetches a figure and works the remainder with `compute`: the working shows, and the fetched figure opens.
    const a = await ask(tok, "How much more do we need to reach $50,000 this fiscal year?", null, [
      () => use("figure", { name: "raised", period: "this_year", from: "", to: "", compare_with_last_year: false, group_by: "none", fund: "", campaign: "", event: "", top: 0 }),
      x => { const f = results(x)[0].figures[0]; return use("compute", { op: "remaining", a: f.ref, b: "$50,000" }); },
      x => { const r = results(x); const c = r[r.length - 1].figures[0]; return reply({ sentence: `You need ${c.value} more this fiscal year.`, figure_refs: [c.ref] }); }]);
    const raised = 1000000 + 1000000 + 617500 + 100000 + 100001 + 150000 + 99900;   // FIX-66: the erased people's $133 + $100 are in no total
    const want = C.usd(5000000 - raised);
    const figs = (a.answer && a.answer.figures) || [];
    ok(a.text.includes(`You need ${want} more`) && figs.some(f => f.cents === 5000000 - raised && /−/.test(f.basis || "")) && figs.some(f => f.source && f.source.key && f.cents === raised), "agent: compute on a fetched figure, its working, and the figure it used opens", { text: a.text, figs });
    // A model that does the sum in its head is caught: the number check finds no tool that gave it.
    const b = await ask(tok, "How much more do we need to reach $50,000 this fiscal year?", null, [
      () => use("figure", { name: "raised", period: "this_year", from: "", to: "", compare_with_last_year: false, group_by: "none", fund: "", campaign: "", event: "", top: 0 }),
      () => reply({ sentence: "You need $123.45 more." }), () => reply({ sentence: "You need $123.45 more." })]);
    ok(!b.text.includes("$123.45"), "agent: a sum the model made up is never shown", b.text);
    const raisedFig = figs.find(f => f.source && f.source.key && f.cents === raised) || {};
    ok(/Leaves out 2 erased people's gifts dated in those days \(\$233\)/.test(raisedFig.basis || "") && !("span" in raisedFig), "agent: a gift total ends with what it includes", raisedFig);
    // A threshold list: strictly more, Wrenfield's $1,000 left out, each amount the fiscal year's, labelled so.
    const L = await ask(tok, "Which donors gave more than $1,000 this fiscal year?", null, [
      () => use("find_people", { filters: [{ field: "gave", op: "between", value: `${w.fyFrom}..${w.today}` }, { field: "gave_total", op: "over", value: "1000" }], purpose: "look", only_last_list: false, sort: "lifetime", direction: "desc", limit: 50 }),
      x => { const r = results(x)[0]; return reply({ sentence: `${r.total_matching} donors gave more than $1,000 this fiscal year.`, person_ids: r.people.map(p => p.id) }); }]);
    const ids = (L.answer && L.answer.people || []).map(p => p.donorId);
    ok(ids.includes("d_a27_fen") && ids.includes("d_a27_ada") && !ids.includes("d_a27_wren") && !ids.includes("d_a27_pell"), "strictly more: $1,000.01 in, $1,000 exactly out", ids);
    ok(/strictly more than \$1,000/.test((L.answer && L.answer.basis) || "") && /\$1,000 itself is left out/.test(L.answer.basis), "and the answer says so", L.answer && L.answer.basis);
    const fen = (L.answer && L.answer.people || []).find(p => p.donorId === "d_a27_fen") || {};
    ok(fen.figure && fen.figure.cents === 2617500 && /^Gave /.test(fen.figure.label) && !fen.life, "Fenwick reads $26,175 for the period, labelled, not $146,425 lifetime", fen);
    const L2 = await ask(tok, "Who gave at least $1,000 this fiscal year?", null, [
      () => use("find_people", { filters: [{ field: "gave", op: "between", value: `${w.fyFrom}..${w.today}` }, { field: "gave_total", op: "at_least", value: "1000" }], purpose: "look", only_last_list: false, sort: "lifetime", direction: "desc", limit: 50 }),
      x => { const r = results(x)[0]; return reply({ sentence: "Here they are.", person_ids: r.people.map(p => p.id) }); }]);
    const ids2 = (L2.answer && L2.answer.people || []).map(p => p.donorId);
    ok(ids2.includes("d_a27_wren") && !ids2.includes("d_a27_pell") && /\$1,000 itself counts/.test(L2.answer.basis || ""), "at least: $1,000 exactly is in, and it says so", { ids2, basis: L2.answer && L2.answer.basis });
    await setAgent(false);
  }

  if (!process.env.KEEP) await clear();
  console.log(`\n${pass} passed, ${fail} failed`);
  mock.close(); await closeDb();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
