// tests/lib/atlasFoots.js · ATLAS-25. EVERY BRIEFING AND EVERY COUNTING QUESTION FOOTS TO THE SCREEN IT NAMES.
//
// seedFoots(tok, org, db) fills an empty org a suite owns with the shapes the fleet's questions went wrong on (made-up data):
// gifts either side of a range, one anonymous, one refunded in full and one on a deleted person; campaigns whose stored
// status disagrees with their dates; events upcoming, today, still running, cancelled, past and archived; memberships
// active and cancelled; one person whose first word is a code ("Q407 Permutation Larkspur").
// footProblems(...) asks each question through POST /atlas and holds the answer to the screen's own route AND to the
// number counted by hand from the fixture, so a screen and Atlas wrong together still fails. Returns what is wrong.
"use strict";
const CLOCK = require("../clock");
const cents = v => Math.round(Number(v || 0) * 100);
const usd = c => "$" + (Math.round(c) / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const firstN = l => { const m = /^(?:You (?:have|received) )?([\d,]+)\b/.exec(String(l || "")); return m ? Number(m[1].replace(/,/g, "")) : /^(?:No|None) /.test(String(l || "")) ? 0 : null; };

async function must(api, method, p, tok, body) {
  const r = await api(method, p, tok, body);
  if (r.status >= 300) throw new Error(`${method} ${p}: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
  return r.body;
}

const USERS = { admin: "atlas25-admin@fixture.test", officer: "atlas25-officer@fixture.test" }, PASSWORD = "loadtest1234";
// An empty org of its own with an admin and an officer, signed in.
async function freshFoots(org, { q, login }) {
  const tables = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 4; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [org]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [org]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,vocabulary_json,created_at) VALUES ($1,'Atlas Twenty-five Walk (test)',$2,1,'active','team','America/New_York','{"fiscal_year_start_month":1}', NOW() - INTERVAL '3 years')`, [org, org.replace(/_/g, "-")]);
  const hash = require("bcryptjs").hashSync(PASSWORD, 4);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_a25_admin',$1,$2,$3,'Perrin Walker','admin'),('u_a25_off',$1,$4,$3,'Odalys Officer','staff')`, [org, USERS.admin, hash, USERS.officer]);
  return { tok: await login(USERS.admin, PASSWORD), off: await login(USERS.officer, PASSWORD) };
}

async function seedFoots(tok, org, { api, q }) {
  const today = CLOCK.civilDay(), day = n => CLOCK.dayOffset(n);
  const person = async (name, extra = {}) => { const b = await must(api, "POST", "/donors", tok, { name, email: `${name.toLowerCase().replace(/[^a-z0-9]+/g, ".")}@fixture.invalid`, ...extra }); return b.id || b.donor.id; };
  const give = async (id, amount) => { const r = await require("./typedGift").typedGift(api, tok, id, { type: "one-time", amount, date: today, method: "check" }), b = r.body || {}; if (r.status >= 300) throw new Error(`gift of ${amount}: ${r.status} ${JSON.stringify(b).slice(0, 200)}`); return (b.gift || b).id; };
  const coded = await person("Q407 Permutation Larkspur"), b = await person("Tamsin Ferrywell"), gone = await person("Osbert Vanishford");
  for (const a of [9.99, 10, 17.5, 25, 25.01]) await give(coded, a);
  const anon = await give(b, 15);
  await q(`UPDATE gifts SET anonymous = TRUE WHERE id=$1 AND org_id=$2`, [anon, org]);
  const back = await give(b, 20);
  await must(api, "POST", `/gifts/${back}/refund`, tok, { amount: 20, reason: "fixture", date: today, confirmed: true });
  await give(gone, 12); await must(api, "DELETE", `/donors/${gone}`, tok);
  const before = await person("Cordelia Waneford"); await must(api, "POST", `/donors/${before}/gifts`, tok, { type: "one-time", amount: 75, date: lastYearDay(), method: "check" });
  const major = await person("Philippa Grandholm"); await give(major, 60000);
  // ATLAS-26: one person filed as two records (one name, one email), each with a gift.
  // And one who gave last year too, so this year's givers (5) are not all first-time (4).
  await must(api, "POST", `/donors/${coded}/gifts`, tok, { type: "one-time", amount: 12, date: lastYearDay(), method: "check" });
  for (const a of [300, 200]) await give(await person("Ledger Marshwood"), a);
  // Campaigns made on the page keep the stored status "draft"; the page reads their dates.
  const camp = async (name, goalAmount, s, e) => (await must(api, "POST", "/fundraising/campaigns", tok, { name, goalAmount, startDate: day(s), endDate: day(e) })).id;
  const roof = await camp("Roof Fund Drive", 5000, -5, 20), van = await camp("Community Van", 8000, -8, 12), books = await camp("Library Books", 900, -9, 9);
  await camp("Spring Pantry", 3000, 30, 60);
  const old = await camp("Last Summer Camp", 2000, -200, -150); await q(`UPDATE campaigns SET status='active' WHERE id=$1 AND org_id=$2`, [old, org]);
  await q(`UPDATE gifts SET campaign_id=$1 WHERE org_id=$2 AND donor_id=$3 AND amount IN (10, 25)`, [van, org, coded]);
  await q(`UPDATE gifts SET campaign_id=$1 WHERE org_id=$2 AND donor_id=$3 AND amount = 17.5`, [roof, org, coded]);
  const ev = async (name, s, e) => (await must(api, "POST", "/events", tok, { name, eventType: "gala", date: day(s), endDate: e == null ? null : day(e) })).id;
  await ev("Lantern Supper", 12); await ev("Open House Today", 0); await ev("Two Day Fair", -1, 1); await ev("Harvest Walk", -40); await ev("Old Bazaar", -70);
  const off = await ev("Cancelled Concert", 25); await q(`UPDATE events SET status='cancelled' WHERE id=$1 AND org_id=$2`, [off, org]);
  const arch = await ev("Put Away Picnic", 8); await q(`UPDATE events SET archived_at=NOW() WHERE id=$1 AND org_id=$2`, [arch, org]);
  const lvl = await must(api, "POST", "/membership-levels", tok, { name: "Friend", price: 50, priceCents: 5000, fmv: 0, term: "12_months", scope: "individual", benefits: [] });
  const m = []; for (const d of [coded, b, major]) m.push(await must(api, "POST", `/donors/${d}/memberships`, tok, { levelId: lvl.id, paid: false }));
  const [last] = await q(`SELECT id FROM memberships WHERE org_id=$1 AND donor_id=$2`, [org, major]);
  await must(api, "POST", `/memberships/${last.id}/cancel`, tok, { confirmed: true });
  return { active: 3 };
}

// A day in the fiscal year before this one (the org's year is the calendar year).
const lastYearDay = () => `${Number(CLOCK.civilDay().slice(0, 4)) - 1}-06-15`;

// The gifts of $10 to $25 dated today, by hand: counted gifts of live people, a gift refunded in full left out.
async function rangeRows(q, org) {
  const today = CLOCK.civilDay();
  const rows = await q(`SELECT g.amount FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND LEFT(g.date,10)=$2 AND d.deleted_at IS NULL AND g.amount BETWEEN 10 AND 25
    AND NOT EXISTS (SELECT 1 FROM gifts r WHERE r.refund_of=g.id AND -r.amount >= g.amount)`, [org, today]);
  return { n: rows.length, c: rows.reduce((s, r) => s + cents(r.amount), 0) };
}

// `ask(tok, words, followsId, base)` → { lines, raw }. `exact` holds the hand counts too (the admin, right after seeding).
async function footProblems(ask, { api, q, org, tok, base, F, label }) {
  const bad = [], say = (w, got, want) => bad.push(`${label} "${w}": ${got} — want ${want}`);
  const line = r => r.lines.join(" ");
  const today = CLOCK.civilDay(), todayWords = "today";
  const get = async p => { const r = await api("GET", p, tok); if (r.status !== 200) throw new Error(`GET ${p}: ${r.status}`); return r.body; };

  // A range of amounts: the gifts figure with the same filter, and the rows counted by hand.
  const R = await rangeRows(q, org);
  const rf = await get(`/figures/gifts/rows?from=${today}&to=${today}&min=1000&max=2500`);
  if (R.n !== 4 || R.c !== 6750) say("the fixture's range", `${R.n} ${R.c}`, "4 gifts, $67.50");
  if (rf.totalRows !== R.n || rf.cents !== R.c) say("gifts figure, min and max", `${rf.totalRows} ${rf.cents}`, `${R.n} ${R.c}`);
  for (const w of [`Show me gifts between $10 and $25 ${todayWords}`, `How many gifts from $10 to $25 ${todayWords}?`, `List gifts of $10 to $25 ${todayWords}`]) {
    const l = line(await ask(tok, w, null, base));
    if (firstN(l) !== R.n || !l.includes(usd(R.c)) || !/of \$10 to \$25/.test(l)) say(w, l, `${R.n} gifts, ${usd(R.c)}`);
  }
  // A period of dates: the gifts figure for those days.
  const from = CLOCK.dayOffset(-30), D = d => { const [y, m, x] = d.split("-").map(Number); return `${["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][m - 1]} ${x}, ${y}`; };
  const span = await get(`/figures/gifts/rows?from=${from}&to=${today}`), sw = `How much did we raise from ${D(from)} to ${D(today)}?`, sl = line(await ask(tok, sw, null, base));
  if (!sl.includes(usd(cents(span.value)))) say(sw, sl, usd(cents(span.value)));
  // Anonymous gifts: marked so, this week.
  const an = await get(`/figures/gifts/rows?from=${today}&to=${today}&anon=true`);
  if (an.totalRows !== 1 || cents(an.value) !== 1500) say("gifts figure, anonymous", `${an.totalRows} ${an.value}`, "1 $15");
  for (const w of ["Show me anonymous gifts this week", "How many anonymous gifts do we have this year?", "gifts given anonymously today"]) {
    const l = line(await ask(tok, w, null, base));
    if (firstN(l) !== 1 || !/anonymous gift/.test(l) || !l.includes("$15")) say(w, l, "1 anonymous gift, $15");
  }
  // Campaigns: Fundraising's Active goals, and each card's Raised.
  const g = await get("/fundraising/goals"), active = g.rollup.activeGoalCount, cards = g.goals.filter(x => x.isTopLevel);
  if (active !== F.active) say("the Fundraising page's Active goals", active, F.active);
  for (const w of ["How many active campaigns do we have?", "How many campaigns are running right now?", "active campaigns"]) {
    const l = line(await ask(tok, w, null, base));
    if (firstN(l) !== active || !l.includes(`Active goals, ${active}`)) say(w, l, `${active}, Fundraising's Active goals`);
  }
  const ranked = cards.map(x => ({ name: x.name, c: cents(x.rolledRaised) })).filter(x => x.c > 0).sort((x, y) => y.c - x.c || x.name.localeCompare(y.name)).slice(0, 3);
  for (const w of ["What are our top 3 campaigns by amount raised?", "Rank our campaigns by amount raised, top 3"]) {
    const l = line(await ask(tok, w, null, base)), want = ranked.map((x, i) => `${i + 1}. ${x.name} (${usd(x.c)})`).join(", ");
    if (!ranked.length || !l.includes(want)) say(w, l, want);
  }
  // Events: the All and Upcoming tabs.
  const { eventTab } = await import("../../shared/eventStatus.js");
  const tabs = (await get("/events")).map(e => eventTab(e, today)), up = tabs.filter(t => t === "upcoming").length, all = tabs.filter(t => t !== "archived").length;
  if (up !== 3 || all !== 6 || tabs.length !== 7) say("the Events page's tabs", `${all} all, ${up} upcoming, ${tabs.length} rows`, "6, 3, 7");
  for (const w of ["How many events do we have?", "How many events are there in total?"]) {
    const l = line(await ask(tok, w, null, base));
    if (firstN(l) !== all || !l.includes(`${up} upcoming`)) say(w, l, `${all} events, ${up} upcoming`);
  }
  for (const w of ["What events are coming up?", "How many upcoming events do we have?"]) {
    const l = line(await ask(tok, w, null, base));
    if (firstN(l) !== up || !/Open House Today/.test(l) || /Cancelled Concert|Put Away/.test(l)) say(w, l, `${up} coming up`);
  }
  // Memberships: the page's four counts.
  const ms = (await get("/memberships")).byStatus, four = `Active ${ms.active}, Grace ${ms.grace}, Lapsed ${ms.lapsed}, Cancelled ${ms.cancelled}`;
  if (ms.active !== 2 || ms.cancelled !== 1) say("the Memberships page", four, "Active 2, Cancelled 1");
  { const w = "How many members do we have?", l = line(await ask(tok, w, null, base)); if (firstN(l) !== ms.active || !l.includes(four)) say(w, l, four); }
  // ATLAS-26 item 3: and the same rows the Members list shows, by status.
  const members = (await get("/memberships")).members, rowsOf = s => members.filter(m => m.status === s).length;
  if (rowsOf("active") !== ms.active || rowsOf("cancelled") !== ms.cancelled) say("the Members list", `${rowsOf("active")} active, ${rowsOf("cancelled")} cancelled`, four);

  // ATLAS-26 item 1: first-time donors this year is the Reports tile, asked alone or after another question.
  const tile = (((await get("/your-dashboard")).tiles || []).flatMap(t => t.figures || []).find(f => f.label === "First-time givers this year") || {}).value;
  if (tile !== 4) say("the Reports tile, First-time givers this year", tile, 4);
  for (const w of ["How many first-time donors this year?", "How many new donors do we have this year?"]) {
    const before = await ask(tok, "How many people gave this year?", null, base);
    for (const after of [null, before.id]) { const l = line(await ask(tok, w, after, base)); if (firstN(l) !== tile || !/first time/.test(l)) say(`${w}${after ? " (after another question)" : ""}`, l, `${tile}, the tile`); }
  }
  // ATLAS-26 item 2: a list of people has each person once, with their total and how many gifts; the rows foot to what was raised.
  { const w = "Who gave this year?", r = await ask(tok, w, null, base), people = (((r.raw.lines || []).find(x => x.answer && x.answer.people) || {}).answer || {}).people || [];
    const names = people.map(p => p.name), amountOf = n => String((people.find(p => p.name === n) || {}).amount || "");
    if (names.length !== 4 || new Set(names).size !== names.length) say(w, names.join(", "), "four people, each once");
    if (!amountOf("Ledger Marshwood").startsWith("$500 ") || !/, 2 gifts$/.test(amountOf("Ledger Marshwood"))) say(`${w}, the person filed twice`, amountOf("Ledger Marshwood"), "$500 in 2 gifts");
    if (!amountOf("Q407 Permutation Larkspur").startsWith("$87.50 ") || !/, 5 gifts$/.test(amountOf("Q407 Permutation Larkspur"))) say(`${w}, the person with five gifts`, amountOf("Q407 Permutation Larkspur"), "$87.50 in 5 gifts"); }

  // Home's Ask box gives the same figure, AI off and on.
  const { BASE } = require("../helpers");
  const box = async w => String(((await (await fetch((base || BASE) + "/ask", { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: JSON.stringify({ text: w }) })).json().catch(() => ({})))).sentence || "");
  for (const [w, want] of [["How many active campaigns do we have?", `${active} campaigns are active`], ["How many events do we have?", `You have ${all} events`], ["What events are coming up?", `${up} events are coming up`],
    ["Show me gifts between $10 and $25 today", `You received ${R.n} gifts of $10 to $25`], ["Show me anonymous gifts this week", "You received 1 anonymous gift"], ["What are our top 3 campaigns by amount raised?", "Your top 2 campaigns"], ["How many members do we have?", `${ms.active} memberships are active`]]) {
    const l = await box(w); if (!l.startsWith(want)) say(`the Ask box: ${w}`, l, want);
  }

  // ── The four briefings ──
  const brief = async w => { const r = await ask(tok, w, null, base), l = line(r); if (/couldn't find|Add them first|can't read/i.test(l) || !l) say(w, l || "(nothing)", "a briefing"); return l; };
  const ly = (await get("/reports/lybunt")).rows.length, rolled = await get(`/donors?where=${encodeURIComponent(JSON.stringify({ conditions: [{ field: "level", op: "is", value: "major" }] }))}&limit=1`);
  let l = await brief("Brief me on lapsed donors"); if (ly !== 1 || !new RegExp(`\\b${ly}\\b`).test(l)) say("Brief me on lapsed donors", l, `LYBUNT ${ly}`);
  l = await brief("Brief me on major donors"); if (!/Philippa Grandholm/.test(l) || !new RegExp(`Major donors: ${rolled.total} `).test(l)) say("Brief me on major donors", l, `${rolled.total} at Major, Philippa Grandholm among them`);
  l = await brief("Brief me on memberships"); if (!l.includes(four)) say("Brief me on memberships", l, four);
  l = await brief("Brief me on Q407"); if (!/Q407 Permutation Larkspur/.test(l)) say("Brief me on Q407", l, "Q407 Permutation Larkspur");
  return bad;
}

module.exports = { USERS, PASSWORD, freshFoots, seedFoots, footProblems };
