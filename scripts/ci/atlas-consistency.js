#!/usr/bin/env node
// scripts/ci/atlas-consistency.js · ATLAS-28 item 4. THE SAME QUESTION, FIVE TIMES, IS ONE ANSWER, AND IT IS THE APP'S.
//
// After every staging deploy (ci.yml, staging-walk) this signs in as CI's own walk account, reads seven figures from the
// screens that print them, asks Atlas the seven questions directors ask most, five times each, and Ask (Home's box) twice,
// and fails when an answer's figure is not the screen's, when two runs differ, or when one refuses. The result is the commit
// status `staging/atlas`, which /ops shows.
//
//   STAGING_API_URL=… STAGING_WALK_EMAIL=… STAGING_WALK_PASSWORD=… node scripts/ci/atlas-consistency.js [--out atlas.json]
//   --plant lifetime   one answer's figure is changed by a dollar before it is judged: the run must fail (the guard's own proof)
//
// It costs nothing: code answers all seven before any model is asked (server/atlas/groundTruth.js). The truth is never read
// from Atlas: Finance's summary and its All gifts figure, the Donors list's count, Reports' gifts figure and
// Acknowledgments. It is read before and after the asking, so a gift saved meanwhile by another walk is not called a miss:
// an answer may match either reading.
"use strict";
const fs = require("fs");

const RUNS = 5, ASK_RUNS = 2;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const usd = c => `${c < 0 ? "−" : ""}$${(Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: Math.abs(c) % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const num = n => Number(n).toLocaleString("en-US");
const amounts = s => (String(s || "").match(/[−-]?\$[\d,]+(?:\.\d+)?/g) || []).map(a => a.replace(/,$/, "").replace(/\.00$/, "").replace(/^-/, "−"));
const REFUSED = /\b(?:I couldn't|I can't|can't answer|won't guess|couldn't look|don't know)\b/i;

// Last month and this calendar year, from the day the script runs: the month is whole wherever the organization's midnight is.
function dates(now = new Date()) {
  const d = new Date(now.getTime() - 36 * 3600e3), y = d.getUTCFullYear(), m = d.getUTCMonth();
  const my = m === 0 ? y - 1 : y, mm = m === 0 ? 11 : m - 1, pad = n => String(n).padStart(2, "0");
  return { year: y, month: `${MONTHS[mm]} ${my}`, from: `${my}-${pad(mm + 1)}-01`, to: `${my}-${pad(mm + 1)}-${pad(new Date(Date.UTC(my, mm + 1, 0)).getUTCDate())}` };
}
function questions(d) {
  return [
    ["lifetime", "What is our lifetime total raised?"],
    ["erased", "How much has this organization raised, and how much of that is erased money?"],
    ["threshold", `How many donors gave more than $1,000 in ${d.year}, and how many gave $1,000 or more?`],
    ["goal", "Annual Fund 2026 has raised $250 of its $20,000 goal. How much is left to raise?"],
    ["month", `How much did we raise in ${d.month}?`],
    ["thanks", "How many gifts are waiting to be thanked, and how much are they worth?"],
    ["thank_first", "Who should I thank first?"],
  ];
}

// ── THE APP'S OWN FIGURES, FROM THE SCREENS THAT PRINT THEM ────────────────
// Each: { say: [strings the answer must hold], count?: { records, people } checks }.
async function truth(get, d, now) {
  const ok = async path => { const r = await get(path); if (r.status !== 200) throw new Error(`${path.split("?")[0]} answered ${r.status}`); return r.body; };
  const day = new Date(now).toISOString().slice(0, 10), span = { gaveFrom: `${d.year}-01-01`, gaveTo: `${d.year}-12-31` };
  const ids = over => ok(`/donors/ids?${new URLSearchParams({ gaveOver: over, ...span })}`);
  const [fin, all, strict, incl, month, ack] = await Promise.all([ok("/finance/summary"), ok("/figures/gifts-all/rows?pageSize=1"), ids("1000.00"), ids("999.99"),
    ok(`/figures/gifts/rows?from=${d.from}&to=${d.to}&pageSize=1`), ok("/thank-yous")]);
  const erased = fin.ledgerStatus && fin.ledgerStatus.foot && fin.ledgerStatus.foot.erased;
  // Who waits for the most, added up here from the figure's own rows, four pages at a time.
  const waiting = new Map(), SIZE = 200, pageOf = n => ok(`/figures/unthanked/rows?since=${ack.backlog.since}&to=${day}&pageSize=${SIZE}&page=${n}`);
  const take = rows => { for (const x of rows || []) { const id = x.donorId || x.donor_id, w = waiting.get(id) || { id, name: x.name, cents: 0 }; w.cents += Math.round(Number(x.amount) * 100); waiting.set(id, w); } return (rows || []).length; };
  const one = await pageOf(1), total = Number(one.totalRows) || 0, pages = Math.ceil(total / SIZE);
  let seen = take(one.rows);
  for (let n = 2; n <= pages; n += 4) for (const r of await Promise.all([0, 1, 2, 3].filter(k => n + k <= pages).map(k => pageOf(n + k)))) seen += take(r.rows);
  if (seen < total) throw new Error(`the thank-you queue's rows stopped at ${seen} of ${total}`);
  // Someone marked deceased is not thanked first: the largest whose record says they are living.
  let most = 0;
  for (const w of [...waiting.values()].sort((a, b) => b.cents - a.cents)) {
    if (w.cents < most) break;
    const d = await ok(`/donors/${w.id}`), gone = (d.donor || d).deceased === true;
    if (gone) waiting.delete(w.id); else { most = w.cents; if ([...waiting.values()].filter(x => x.cents === most).length > 20) break; }
  }
  return {
    lifetime: { say: [usd(all.cents)] },
    erased: { say: [usd(all.cents), ...(erased ? [erased.sentence.split(". Their names")[0] + "."] : [])] },
    threshold: { say: ["$1,000 itself is left out", "$1,000 itself counts"], records: [strict.total, incl.total] },
    goal: { say: ["$19,750", "$20,000 − $250"] },
    month: { say: [usd(month.cents)] },
    thanks: { say: [num(ack.backlog.n), usd(ack.backlog.cents)] },
    thank_first: most ? { say: [usd(most)], oneOf: [...waiting.values()].filter(w => w.cents === most).map(w => w.name) } : { say: ["Nobody"] },
  };
}

// ── THE JUDGE (pure) ───────────────────────────────────────────────────────
// What is wrong with one answer against one reading of the truth, or null.
function wrong(topic, a, t) {
  if (!a.text) return "gave no answer";
  if (REFUSED.test(a.text)) return `refused: "${a.text.slice(0, 120)}"`;
  const plain = s => String(s).replace(/(\$[\d,]+)\.00\b/g, "$1"), text = plain(a.text);
  for (const s of t.say) {
    const want = plain(s), bare = /^[−]?\$?[\d,.]+$/.test(want);
    const has = bare ? new RegExp(`(?<![\\d,.$])${want.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}(?![\\d]|[,.]\\d)`).test(text) : text.includes(want);
    if (!has) return `doesn't say "${want}"`;
  }
  if (t.oneOf && !t.oneOf.some(n => text.includes(`Thank ${n} first`))) return "names someone who isn't owed the most";
  if (t.records) {
    const said = [...text.matchAll(/([\d,]+) (?:person|people) gave (?:more than|at least) \$1,000/g)].map(m => Number(m[1].replace(/,/g, "")));
    if (said.length !== 2) return "doesn't give both counts";
    // Someone filed twice is counted once and the answer says how many records the Donors list shows.
    const folded = /The Donors list shows ([\d,]+)(?: and ([\d,]+))? records/.exec(text), shown = folded ? folded.slice(1).filter(Boolean).map(x => Number(x.replace(/,/g, ""))) : [];
    for (const [i, n] of said.entries()) if (n !== t.records[i] && !(n < t.records[i] && shown.includes(t.records[i]))) return `says ${num(n)} where the Donors list has ${t.records[i] == null ? "more than it counts" : num(t.records[i])}`;
  }
  return null;
}
// runs: { topic: [{ door, text }] }; before, after: two readings of the truth. → { ok, line, problems: [{ topic, why }] }
function judge({ runs, before, after }) {
  const problems = [];
  for (const [topic, list] of Object.entries(runs)) {
    const still = JSON.stringify(before[topic]) === JSON.stringify(after[topic]);
    const bad = list.map(a => (wrong(topic, a, before[topic]) === null ? null : wrong(topic, a, after[topic]))).filter(Boolean);
    if (bad.length) problems.push({ topic, why: `${bad.length} of ${list.length} ${bad[0]}` });
    // Where the app's own figure held still, every run states the same amounts.
    const said = new Set(list.map(a => amounts(a.text).join(" ")));
    if (!bad.length && still && said.size > 1) problems.push({ topic, why: `the runs gave ${said.size} different sets of figures` });
  }
  const topics = Object.keys(runs).length, asked = Object.values(runs).reduce((n, l) => n + l.length, 0);
  return { ok: !problems.length, problems, line: problems.length ? `${topics - new Set(problems.map(p => p.topic)).size} of ${topics} agree. ${problems.map(p => `${p.topic}: ${p.why}`).join("; ")}` : `${topics} of ${topics} questions agree with the app, ${asked} asks` };
}

// ── ASKING ─────────────────────────────────────────────────────────────────
const callerOf = (base, token) => async (method, path, body) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(90000) });
  let b = null; try { b = await r.json(); } catch { b = null; }
  return { status: r.status, body: b };
};
async function askOnce(call, door, text) {
  const r = door === "atlas" ? await call("POST", "/atlas", { text, source: "typed" }) : await call("POST", "/ask", { q: text, question: text, text });
  if (r.status >= 300) return { door, text: "", status: r.status };
  return { door, text: door === "atlas" ? ((r.body.request || {}).lines || []).filter(l => ["answer", "refused"].includes(l.kind)).map(l => l.line).join(" ") : String(r.body.sentence || "") };
}
async function run({ base, token, runs = RUNS, askRuns = ASK_RUNS, plant = null, now = new Date(), log = () => {} }) {
  const call = callerOf(base, token), get = p => call("GET", p), d = dates(now), qs = questions(d);
  const before = await truth(get, d, now), out = {};
  // Three questions at a time, each question's runs one after another.
  for (const [topic] of qs) out[topic] = [];
  const queue = qs.slice(), lane = async () => {
    for (let x = queue.shift(); x; x = queue.shift()) {
      for (let i = 0; i < runs; i++) out[x[0]].push(await askOnce(call, "atlas", x[1]));
      for (let i = 0; i < askRuns; i++) out[x[0]].push(await askOnce(call, "ask", x[1]));
    }
  };
  await Promise.all([lane(), lane(), lane()]);
  if (plant && out[plant]) { const a = out[plant][runs - 1]; a.text = a.text.replace(/\$([\d,]+)/, (_m, n) => `$${num(Number(n.replace(/,/g, "")) + 1)}`); }
  const after = await truth(get, d, now), v = judge({ runs: out, before, after });
  for (const [topic, text] of qs) log(`${v.problems.some(p => p.topic === topic) ? "FAIL" : "  ok"}  ${topic}: ${text}\n        ${(out[topic][0] || {}).text || "(nothing)"}`);
  return { ...v, runs: out };
}

async function main() {
  const arg = n => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
  const base = String(process.env.STAGING_API_URL || "").replace(/\/+$/, ""), out = arg("--out");
  let v;
  try {
    if (!base || !process.env.STAGING_WALK_PASSWORD) throw new Error("STAGING_API_URL and STAGING_WALK_PASSWORD are needed");
    // Atlas keeps each question, so this writes: staging only, by the server's own word (as staging-walk.js).
    const h = await callerOf(base)("GET", "/health");
    if (!h.body || h.body.env !== "staging") throw new Error(`/health says env ${JSON.stringify(h.body && h.body.env)}; this asks staging only`);
    const s = await callerOf(base)("POST", "/auth/login", { email: process.env.STAGING_WALK_EMAIL, password: process.env.STAGING_WALK_PASSWORD });
    if (s.status !== 200 || !s.body || !s.body.token) throw new Error(`the walk account could not sign in (${s.status})`);
    if (!s.body.org || s.body.org.id !== "org_stagewalk") throw new Error("that account is not the staging walk organization's");
    v = await run({ base, token: s.body.token, plant: arg("--plant"), log: console.log });
  } catch (e) { v = { ok: false, line: `Atlas consistency could not run: ${e.message}`, problems: [] }; }
  console.log(`\natlas consistency: ${v.ok ? "ok" : "FAILED"} · ${v.line}`);
  // Figures only, no answer text: names stay in the run.
  if (out) fs.writeFileSync(out, JSON.stringify({ ok: v.ok, line: v.line }));
  process.exit(v.ok ? 0 : 1);
}

module.exports = { run, judge, wrong, truth, questions, dates, amounts };
if (require.main === module) main();
