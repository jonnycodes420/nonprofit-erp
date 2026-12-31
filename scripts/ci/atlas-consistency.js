#!/usr/bin/env node
// scripts/ci/atlas-consistency.js · ATLAS-28 item 4. THE SAME QUESTION, FIVE TIMES, IS ONE ANSWER, AND IT IS THE APP'S.
//
// After every staging deploy (ci.yml, staging-walk) this signs in as CI's own walk account, reads the figures from the
// screens that print them, asks Atlas the seven questions directors ask most, five times each, and Ask (Home's box) twice,
// and fails when an answer's figure is not the screen's, when two runs differ, or when one refuses. The result is the commit
// status `staging/atlas`, which /ops shows: success (every answer judged and right), failure (an answer judged wrong), pending
// (not judged yet) or error (not judged). Out of questions for the hour, it waits for the hour to turn and asks them all again;
// its own job in ci.yml (staging-atlas), because Ship is off while the served version's staging-walk runs. The questions are asked of whatever staging
// serves, so with --sha it judges only while staging serves that commit.
//
//   STAGING_API_URL=… STAGING_WALK_EMAIL=… STAGING_WALK_PASSWORD=… node scripts/ci/atlas-consistency.js [--out atlas.json] [--sha <commit>]
//   --plant lifetime   one answer's figure is changed by a dollar before it is judged: the run must fail (the guard's own proof)
//
// ATLAS-29 item 6 adds where money sits, in each wording the fleet was answered wrongly in, word for word: a fund's balance,
// every fund's, gifts waiting to post, LYBUNT's one period, a page with no goal, and public Help on two of them. There each
// wording is a run: however it is asked, the figures are the same, the scope is said, the link is there, and no answer denies
// what the app shows or calls a balance money in the bank.
//
// It costs nothing: code answers all of it before any model is asked (server/atlas/groundTruth.js). The truth is never read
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
    ...MONEY,
  ];
}
// Each wording as it was asked (Jarvis, 19 to 20 Dec): every one in Atlas, and each topic's first in Ask. One run has to stay
// well inside what a person may ask in an hour (60 in Ask, 120 in Atlas), or the second merge of an hour has no questions left.
const MONEY = [
  ["fund_balance", ["What is the balance of the General Operating fund?", "What is the General Operating fund balance?", "What is the balance on the books of the General Operating fund, after refunds and spending?",
    "How much money does the General Operating fund have in the bank?", "Open Finance Funds: what does it print as the General Operating fund's Balance on books?"]],
  ["all_funds", ["What is the balance on the books of all funds combined?"]],
  ["fund_spent", ["How much has the General Operating fund spent this fiscal year?"]],
  ["waiting_to_post", ["what's waiting to post?", "How much money is waiting to post across all funds?", "Which gifts are waiting to post, and why have the July 2026 ones not posted yet?", "How much money is in the Waiting bucket in Finance?",
    "How many gifts have not posted to the books yet?", "Tell me about deposits that have not posted.", "Why is a gift waiting to post?"]],
  ["lybunt", ["How many donors are LYBUNT, and for what period?", "What period does LYBUNT cover in Steward?", "Is LYBUNT counted by calendar year or fiscal year?"]],
  ["lapsed_or_lybunt", ["how many donors are lapsed or LYBUNT and for what period"]],
  ["no_goal", ["How much is left on Winter Drive?", "How much is left to reach the Winter Drive goal?"]],
  ["help_posting", ["waiting to post", "Why is a gift waiting to post?"], "help"],
  ["help_saved_report", ["can I delete a saved report", "Can I edit a saved report?", "saved report"], "help"],
];
const FUND = "General Operating", PAGE = "Winter Drive";
// The app shows each of these, so none may be denied; and a balance on the books is never a bank's.
const DENIES = /\bin the bank\b|\b(?:doesn't|does not|don't|do not|no way to)\s+(?:record|track|keep|show)\b|\bhas no\b[^.]{0,30}\b(?:status|balance)\b|\bcan(?:'t|not)\s+be\s+(?:edited|deleted|posted)\b|\bcouldn't find\b|\byou named calendar years\b/i;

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
  // FIX-86: with none waiting since they started, gifts from before Steward may still be, as Acknowledgments counts them:
  // the answer gives that number, and "Nobody" is then untrue.
  const before = (ack.backlog.before && ack.backlog.before.n) || 0, older = before ? `${num(before)} ${before === 1 ? "gift" : "gifts"} from before Steward` : null;
  return {
    lifetime: { say: [usd(all.cents)] },
    erased: { say: [usd(all.cents), ...(erased ? [erased.sentence.split(". Their names")[0] + "."] : [])] },
    threshold: { say: ["$1,000 itself is left out", "$1,000 itself counts"], records: [strict.total, incl.total] },
    goal: { say: ["$19,750", "$20,000 − $250"] },
    month: { say: [month.cents ? usd(month.cents) : "Nothing was raised"] },   // a month with no gift is said in words, never "$0"
    thanks: { say: [num(ack.backlog.n), usd(ack.backlog.cents)] },
    ...(await moneyTruth(ok)),
    thank_first: most ? { say: [usd(most)], oneOf: [...waiting.values()].filter(w => w.cents === most).map(w => w.name) } : older ? { say: [older], never: "Nobody" } : { say: ["Nobody"] },
  };
}

// Where money sits, as Finance, Reports and Communications print it. A fund or page this organization doesn't have is left out.
async function moneyTruth(ok) {
  const [funds, post, lyb, pages] = await Promise.all([ok("/finance/funds-detail"), ok("/finance/ledger-post"), ok("/reports/lybunt?yearMode=fiscal"), ok("/giving-pages")]);
  const f = (funds.funds || []).find(x => x.name === FUND), page = (pages.pages || pages).find(p => p.title === PAGE), total = (funds.funds || []).reduce((a, x) => a + x.balanceCents, 0);
  const day = s => { const [y, m, d] = s.split("-").map(Number); return `${MONTHS[m - 1].slice(0, 3)} ${d}, ${y}`; };
  const oldest = (post.groups || []).map(g => g.from).sort()[0], years = "on the books, every year", figures = lyb.figures || {};
  const reports = require("../../shared/populationWords.js").population("lybunt").sentence;
  const people = { say: [...(figures.people.value ? [num(figures.people.value), usd(Math.round(figures.atStake.value * 100))] : ["Nobody is LYBUNT"]), reports], deny: true };
  return {
    ...(f ? { fund_balance: { say: [usd(f.balanceCents), years], link: f.id, deny: true }, fund_spent: { say: ["money out on the books, this fiscal year"], link: f.id, deny: true } } : {}),
    all_funds: { say: [usd(total), years], link: "funds", deny: true },
    waiting_to_post: post.waiting.n ? { say: [num(post.waiting.n), usd(post.waiting.cents), `The oldest is dated ${day(oldest)}`], link: "finance", deny: true } : { say: ["Nothing is waiting to post"], deny: true },
    lybunt: people, lapsed_or_lybunt: people,
    ...(page && !Number(page.goal_amount) && !page.campaign_id ? { no_goal: { say: [PAGE, "no goal set"], link: page.id, deny: true } } : {}),
    help_posting: { say: ["recorded in Steward and not on the books yet", "Post to the books"], deny: true },
    help_saved_report: { say: ["open it under Your reports and click \"Delete\""], deny: true },
  };
}

// ── THE JUDGE (pure) ───────────────────────────────────────────────────────
// What is wrong with one answer against one reading of the truth, or null.
function wrong(topic, a, t) {
  if (!a.text) return "gave no answer";
  if (REFUSED.test(a.text)) return `refused: "${a.text.slice(0, 120)}"`;
  if (t.deny && DENIES.test(a.text)) return `says "${a.text.match(DENIES)[0]}"`;
  if (t.link && !String(a.link || "").includes(t.link)) return `doesn't link to ${t.link}`;
  const plain = s => String(s).replace(/(\$[\d,]+)\.00\b/g, "$1"), text = plain(a.text);
  for (const s of t.say) {
    const want = plain(s), bare = /^[−]?\$?[\d,.]+$/.test(want);
    const has = bare ? new RegExp(`(?<![\\d,.$])${want.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}(?![\\d]|[,.]\\d)`).test(text) : text.includes(want);
    if (!has) return `doesn't say "${want}"`;
  }
  if (t.never && text.includes(t.never)) return `says "${t.never}"`;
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
    if (!list.length) continue;
    const still = JSON.stringify(before[topic]) === JSON.stringify(after[topic]);
    const bad = list.map(a => (wrong(topic, a, before[topic]) === null ? null : wrong(topic, a, after[topic]))).filter(Boolean);
    if (bad.length) problems.push({ topic, why: `${bad.length} of ${list.length} ${bad[0]}` });
    // Where the app's own figure held still, every run states the same amounts.
    const said = new Set(list.map(a => amounts(a.text).join(" ")));
    if (!bad.length && still && said.size > 1) problems.push({ topic, why: `the runs gave ${said.size} different sets of figures` });
  }
  const topics = Object.values(runs).filter(l => l.length).length, asked = Object.values(runs).reduce((n, l) => n + l.length, 0);
  if (!asked) return { ok: false, judged: false, problems, line: "Not judged: no question was asked" };
  return { ok: !problems.length, judged: true, problems, line: problems.length ? `${topics - new Set(problems.map(p => p.topic)).size} of ${topics} agree. ${problems.map(p => `${p.topic}: ${p.why}`).join("; ")}` : `${topics} of ${topics} questions agree with the app, ${asked} asks` };
}

// ── ASKING ─────────────────────────────────────────────────────────────────
const callerOf = (base, token) => async (method, path, body) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(90000) });
  let b = null; try { b = await r.json(); } catch { b = null; }
  return { status: r.status, body: b };
};
// Out of questions for the hour is said as that. It is never a pass, and never called an answer Atlas got wrong.
const inHand = r => {
  if (r.status === 429) throw Object.assign(new Error(`the walk account has used its questions for this hour${r.body && r.body.retryAfter ? `; run this again in ${Math.ceil(r.body.retryAfter / 60)} minutes` : ""}. No answer was judged`), { retryIn: Number(r.body && r.body.retryAfter) || 3600 });
  return r;
};
// Asks until the answers are judged. Out of questions, it waits for the hour to turn and starts over; `served()` says which commit
// staging serves, and answers from another commit are never judged as this one's. → { ok, judged, line, moved? }
const WAIT_MAX = 90 * 60e3, SLICE = 5 * 60e3;
const clock = t => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
async function untilJudged({ ask, served, sha = null, onWait = () => {}, sleep = ms => new Promise(r => setTimeout(r, ms)), now = Date.now, max = WAIT_MAX }) {
  const end = now() + max, not = (line, more = {}) => ({ ok: false, judged: false, problems: [], line, ...more });
  const moved = async () => { const on = sha ? await served() : null; return on && on !== sha ? not(`Not judged: staging had moved on to ${on.slice(0, 7)}`, { moved: true }) : null; };
  for (;;) {
    const gone = await moved();
    if (gone) return gone;
    let v;
    try { v = await ask(); } catch (e) {
      if (!e.retryIn) throw e;
      const at = now() + e.retryIn * 1000 + 30e3;
      if (at > end) return not("Not judged: the walk account's questions for the hour are used up. Run this again after the hour turns");
      await onWait(`Not judged yet: this hour's questions are used up. They are asked again at ${clock(at)} ET`);
      while (now() < at) {
        await sleep(Math.min(SLICE, at - now()));
        const left = await moved().catch(() => null);   // staging not answering for a moment is no reason to stop waiting
        if (left) return left;
      }
      continue;
    }
    return (await moved()) || v;   // staging changed while it was asking: whose answers they are can't be told
  }
}
// What the commit status says. Only answers that were judged, and all right, are green.
const stateOf = v => (v.judged !== true ? "error" : v.ok === true ? "success" : "failure");
// An answer is kept for its figures, without its links.
const noLinks = s => String(s || "").replace(/\bhttps?:\/\/\S+/gi, "(link)").replace(/[\w-]{40,}/g, "(link)");
async function askOnce(ask, door, text) { const a = await askDoor(ask, door, text); return { ...a, text: noLinks(a.text) }; }
async function askDoor(ask, door, text) {
  const call = async (...a) => inHand(await ask(...a));
  if (door === "help") { const r = await call("POST", "/support/site/chat", { messages: [{ role: "user", text }] }); return { door, text: r.status < 300 ? String(r.body.text || "") : "", status: r.status }; }
  const r = door === "atlas" ? await call("POST", "/atlas", { text, source: "typed" }) : await call("POST", "/ask", { text });
  if (r.status >= 300) return { door, text: "", status: r.status };
  const lines = (r.body.request || {}).lines || [], link = JSON.stringify(door === "atlas" ? lines.map(l => l.link || null) : r.body.steps || []);
  return { door, link, text: door === "atlas" ? lines.filter(l => ["answer", "refused"].includes(l.kind)).map(l => l.line).join(" ") : String(r.body.sentence || "") };
}
async function run({ base, token, runs = RUNS, askRuns = ASK_RUNS, allDoors = false, plant = null, now = new Date(), log = () => {} }) {
  const call = callerOf(base, token), get = p => call("GET", p), d = dates(now), qs = questions(d);
  const before = await truth(get, d, now), out = {};
  // Three questions at a time, each question's runs one after another.
  for (const [topic] of qs) out[topic] = [];
  const queue = qs.slice(), lane = async () => {
    for (let x = queue.shift(); x; x = queue.shift()) {
      if (Array.isArray(x[1])) {   // each wording once per door
        if (!before[x[0]]) { log(`  --  ${x[0]}: nothing by that name on file here, not asked`); continue; }
        for (const text of x[1]) for (const door of x[2] ? [x[2]] : allDoors || text === x[1][0] ? ["atlas", "ask"] : ["atlas"]) out[x[0]].push({ ...(await askOnce(call, door, text)), asked: text });
        continue;
      }
      for (let i = 0; i < runs; i++) out[x[0]].push(await askOnce(call, "atlas", x[1]));
      for (let i = 0; i < askRuns; i++) out[x[0]].push(await askOnce(call, "ask", x[1]));
    }
  };
  await Promise.all([lane(), lane(), lane()]);
  if (plant && out[plant]) { const a = out[plant][Math.min(runs, out[plant].length) - 1]; a.text = a.text.replace(/\$([\d,]+)/, (_m, n) => `$${num(Number(n.replace(/,/g, "")) + 1)}`); }
  const after = await truth(get, d, now), v = judge({ runs: out, before, after });
  for (const [topic, text] of qs) if (out[topic].length) log(`${v.problems.some(p => p.topic === topic) ? "FAIL" : "  ok"}  ${topic}: ${[].concat(text).join(" | ")}\n        ${(out[topic][0] || {}).text || "(nothing)"}`);
  return { ...v, runs: out };
}

async function main() {
  const arg = n => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
  const base = String(process.env.STAGING_API_URL || "").replace(/\/+$/, ""), out = arg("--out"), sha = arg("--sha");
  // Figures only, no answer text: names stay in the run.
  const keep = (state, line) => { if (out) fs.writeFileSync(out, JSON.stringify({ state, line })); };
  // While it waits the commit says so; ci.yml writes the last word from --out.
  const onWait = line => {
    console.log(line);
    if (!sha || !process.env.GH_TOKEN || !process.env.GITHUB_REPOSITORY) return;
    try { require("child_process").execFileSync("gh", ["api", `repos/${process.env.GITHUB_REPOSITORY}/statuses/${sha}`, "-f", "state=pending", "-f", "context=staging/atlas", "-f", `description=${line}`], { stdio: "ignore" }); }
    catch { console.log("(the commit's status could not be written; still waiting)"); }
  };
  const health = async () => { const h = await callerOf(base)("GET", "/health"); if (!h.body || h.body.env !== "staging") throw new Error(`/health says env ${JSON.stringify(h.body && h.body.env)}; this asks staging only`); return h.body; };
  let v;
  try {
    if (!base || !process.env.STAGING_WALK_PASSWORD) throw new Error("STAGING_API_URL and STAGING_WALK_PASSWORD are needed");
    v = await untilJudged({ sha, onWait, served: async () => (await health()).buildSha, ask: async () => {
      // Atlas keeps each question, so this writes: staging only, by the server's own word (as staging-walk.js).
      await health();
      const s = await callerOf(base)("POST", "/auth/login", { email: process.env.STAGING_WALK_EMAIL, password: process.env.STAGING_WALK_PASSWORD });
      if (s.status !== 200 || !s.body || !s.body.token) throw new Error(`the walk account could not sign in (${s.status})`);
      if (!s.body.org || s.body.org.id !== "org_stagewalk") throw new Error("that account is not the staging walk organization's");
      return run({ base, token: s.body.token, plant: arg("--plant"), log: console.log });
    } });
  } catch (e) { v = { ok: false, judged: false, line: `Not judged: ${e.message}`, problems: [] }; }
  const state = stateOf(v);
  console.log(`\natlas consistency: ${state === "success" ? "ok" : state === "failure" ? "FAILED" : "NOT JUDGED"} · ${v.line}`);
  keep(state, v.line);
  // A version staging no longer serves is nobody's to fix: its status says not judged, and main isn't red for it.
  process.exit(state === "success" || v.moved ? 0 : 1);
}

// What one run asks at each door, for the test that keeps it inside the hour's limits.
const asksOf = door => questions(dates()).reduce((n, [, text, only]) => n + (Array.isArray(text) ? (only ? (only === door ? text.length : 0) : door === "ask" ? 1 : text.length) : door === "atlas" ? RUNS : door === "ask" ? ASK_RUNS : 0), 0);
module.exports = { run, judge, wrong, truth, questions, dates, amounts, MONEY, askOnce, asksOf, untilJudged, stateOf };
if (require.main === module) main();
