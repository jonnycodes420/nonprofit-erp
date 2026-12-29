// tests/lib/fix290Checks.js · FIX-290, run by tests/fix125-no-ask.test.js (§9 and §14). Made-up people only.
//
// Somebody marked do not ask for money, or somebody at home with them, is never "not yet": while a gift waits for its
// thank-you, is on its way, or has an amount nobody confirmed, that step still comes first, and the words say the mark.
// Somebody not marked reads exactly as before.
"use strict";
const MARK = "No ask: they are marked do not ask for money.", HOME = "No ask: someone in their household is marked do not ask for money.";
const FIRST = { thank: "They have a gift that isn't thanked. Thank them.", coming: "A gift of theirs is on its way. Thank them when it arrives.",
  check: "One of their gifts is far larger than usual, and nobody has confirmed the amount. Confirm it on the Giving tab." };
const AS_TODAY = { thank: "No ask yet: they have a gift that isn't thanked. A thank-you comes before any new ask.",
  coming: "No ask yet: a gift of theirs is on its way. Let it arrive, and thank them for it, before asking for more.",
  check: "No ask yet: one of their gifts is far larger than usual, and nobody has confirmed the amount. Confirm it on the Giving tab first." };
// A sentence that puts the ask off instead of ruling it out.
const LATER = [/\basks?\b[^.!?]*\byet\b/i, /\byet\b[^.!?]*\bask/i, /before any (?:new )?ask/i, /asks?\b[^.!?]* until\b/i, /until the thank-you/i, /asking for more/i, /\bhold any ask\b/i, /no ask until/i, /ask waits/i, /\bask can wait\b/i, /\bask\b[^.!?]*\bcomes after\b/i];
const strings = (v, out = []) => { if (typeof v === "string") out.push(v); else if (v && typeof v === "object") for (const x of Object.values(v)) strings(x, out); return out; };
const puts = v => [...new Set(strings(v).flatMap(s => s.split(/(?<=[.!?])\s+/)).filter(s => LATER.some(r => r.test(s))))];

async function neverYet({ ok, api, q, org, tok, id, day }) {
  console.log("\n§14 somebody marked is never \"not yet\" (FIX-290)");
  const { query } = require("../../db"), MA = require("../../shared/numbers/mayAsk"), NM = require("../../shared/numbers/nextMove"), sys = "'system:test','Test'";
  await q(`UPDATE orgs SET created_at = NOW() - INTERVAL '400 days' WHERE id=$1`, [org]);
  const P = {};
  const add = async (key, name, marked, home) => { P[key] = id(`y_${key}`);
    await q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,do_not_solicit,household_id,total_giving,gift_count,created_at,created_by,created_by_name) VALUES ($1,$2,$3,$4,'active','["donor"]',$5,$6,40,1,NOW() - INTERVAL '300 days',${sys})`, [P[key], org, name, `${P[key]}@fix290.invalid`, marked, home || null]); };
  const WHO = { own: "Mara", home: "Hugh", free: "Fay" };
  for (const hold of ["thank", "coming", "check"]) for (const who of ["own", "home", "free"]) {
    const key = `${who}_${hold}`, hh = who === "home" ? id(`yh_${hold}`) : null;
    if (hh) await q(`INSERT INTO households (id,org_id,name) VALUES ($1,$2,'A household')`, [hh, org]);
    await add(key, `${WHO[who]} ${hold}`, who === "own", hh);
    if (hh) { await add(`mate_${hold}`, `Holly ${hold}`, true, hh); await q(`UPDATE donors SET total_giving=0, gift_count=0 WHERE id=$1`, [P[`mate_${hold}`]]); }
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,amount_asked_at,thanked_at,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'one-time','check',${hold === "check" ? "NOW()" : "NULL"},NULL,${sys})`,
      [id(`yg_${key}`), org, P[key], hold === "check" ? 90000 : 40, hold === "coming" ? day(-9) : day(0)]);
    if (hold === "coming") await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,thanked_at,created_by,created_by_name) VALUES ($1,$2,$3,40,$4,'one-time','check',NOW(),${sys})`, [id(`yo_${key}`), org, P[key], day(200)]);   // an older gift, thanked
    await q(`UPDATE donors SET last_gift_date=$2, last_gift_amount=40 WHERE id=$1`, [P[key], day(0)]);
  }
  const get = async p => (await api("GET", p, tok)).body || {};
  const settled = async p => { let b; for (let i = 0; i < 60; i++) { b = await get(p); if (!b.preparing && !b.stale) return b; await new Promise(r => setTimeout(r, 400)); } return b; };
  const deckOf = async key => ((((await settled("/insights?view=deck&moves=all")).deck || {}).tabs) || []).flatMap(t => t.moves).filter(m => (m.ids || [m.lead]).includes(P[key]));
  const screens = async key => {
    const d = P[key], name = `${WHO[key.split("_")[0]]} ${key.split("_")[1]}`;
    const none = { status: 200, body: {} };
    const thread = { status: 200, body: { list: [{ band: "today", donorId: d, donorName: name, nextStep: { label: "Ask for a gift" } }] } };
    const reads = (await NM.readsFor(query, org, [d])).get(d);
    return {
      status: (await get(`/donors/${d}/status`)).next || {}, scores: (await get(`/donors/${d}/scores`)).suggestedAsk || {}, giving: (await get(`/donors/${d}/fund-affinity`)).ask || {},
      page: await get(`/donors/${d}/profile`), move: (await settled(`/insights/donor/${d}`)).after || {}, home: await deckOf(key),
      brief: (await require("../../server/atlas/briefOpen").openItems(query, org, d, { first: name })).filter(l => l.kind === "thank_first"),
      today: await require("../../server/atlas/todayAsk").run({ words: "what should I do today" }, { get: async p => (/threads/.test(p) ? thread : { status: 200, body: { open: [] } }), query, orgId: org }),
      risk: await require("../../server/atlas/riskAsk").run({}, { get: async p => (/drift/.test(p) ? { status: 200, body: { atRiskAmount: 40, list: [{ donorId: d, donorName: name, usualGift: 40 }] } } : none), query, orgId: org }),
      proposal: NM.nextMove({ ...reads, proposalCents: 50000 }), script: ((await api("POST", `/donors/${d}/call-script`, tok, {})).body || {}).script || {},
      why: await require("../../server/ai/why").answer(org, "person", { donor: d, intent: "ask" }, { computeDriftForDonors: async () => new Map() }) || {},
    };
  };
  const S = {}; for (const key of Object.keys(P).filter(k => !/^mate/.test(k))) S[key] = await screens(key);
  for (const hold of ["thank", "coming", "check"]) {
    for (const [who, mark] of [["own", MARK], ["home", HOME]]) {
      const s = S[`${who}_${hold}`], bad = Object.fromEntries(Object.entries(s).map(([k, v]) => [k, puts(v)]).filter(([, v]) => v.length));
      ok(`§14 ${hold}, ${who === "own" ? "marked" : "somebody at home marked"}: no screen puts the ask off to later`, Object.keys(bad).length === 0, bad);
      ok(`§14 ${hold}, ${who}: the Giving tab, the scores and the profile's line say the step, then the mark`, s.giving.sentence === `${FIRST[hold]} ${mark}` && s.scores.sentence === s.giving.sentence && String(s.status.text).endsWith(s.giving.sentence) && s.scores.noAsk === true && s.giving.may === false, [s.giving, s.scores.sentence, s.status.text]);
      const says = { move: s.move.why, brief: s.brief.map(l => l.line).join(" "), today: s.today.line, proposal: s.proposal.proposalLine }, silent = Object.entries(says).filter(([, w]) => !/marked do not ask for money/.test(w || ""));
      ok(`§14 ${hold}, ${who}: the Next move, the briefing, today's plan and a proposal say the mark too`, silent.length === 0 && (who === "own" || !Object.values(says).some(w => /they are marked/i.test(w || ""))), says);
    }
    const f = S[`free_${hold}`];
    ok(`§14 ${hold}, not marked: reads as it did`, f.giving.sentence === AS_TODAY[hold] && f.scores.sentence === AS_TODAY[hold] && String(f.status.text).endsWith(AS_TODAY[hold]) && !JSON.stringify(f).includes("marked do not ask for money"), [f.giving, f.status.text]);
  }
  for (const who of ["own", "home"]) { const s = S[`${who}_thank`];
    ok(`§14 ${who}: the thank-you is still the step, on the profile, Home and Ask why`, s.status.step === "thank them for their $40 gift" && s.move.thank === true && s.home.length === 1 && s.home[0].kind === "thank" && s.home[0].ask === null && /marked do not ask for money/.test(s.home[0].why) && /marked do not ask for money/.test(s.home[0].action.why) && (s.why.step || {}).label === "Thank them first", { status: s.status, move: s.move, home: s.home, why: s.why.step }); }
  ok("§14 not marked: Home's thank-you reads as it did", S.free_thank.home.length === 1 && S.free_thank.home[0].why === "A gift of theirs isn't thanked yet. A thank-you comes before any new ask, so Steward suggests no ask until it is sent." && S.free_thank.move.why === "It isn't thanked yet. A thank-you comes before any new ask." && NM.THANK_LINE === "Thank them first: a gift of theirs isn't thanked yet. No ask until the thank-you is sent.", [S.free_thank.home, S.free_thank.move]);
  ok("§14 the check can fail: today's words for somebody not marked are caught", ["giving", "status", "move", "home", "brief", "today", "risk", "proposal"].every(k => puts(S.free_thank[k]).length > 0), Object.fromEntries(Object.entries(S.free_thank).map(([k, v]) => [k, puts(v)])));
  const five = ((await settled("/home/five")).open || []).filter(r => ["own_thank", "home_thank", "free_thank"].some(k => r.donorId === P[k])), whatOf = k => (five.find(r => r.donorId === P[k]) || {}).what || "";
  ok("§14 This week's five says it on the row", / isn't thanked\. No ask: they are marked do not ask for money\.$/.test(whatOf("own_thank")) && / isn't thanked\. No ask: someone in their household is marked do not ask for money\.$/.test(whatOf("home_thank")) && / isn't thanked yet\.$/.test(whatOf("free_thank")), five.map(r => r.what));
  const card = async () => (((await settled("/insights")).cards || []).find(c => c.kind === "thank") || {}).words || {}, words = await card();
  ok("§14 the Insights page's thank-you card says how many on it are marked, and that no ask comes after for them", /^2 of them are marked do not ask for money, or live with someone who is: no ask comes after it for those\.$/.test(String(words.why).split(/(?<=\.) /).pop()), words);
  // A mark put on or taken off shows at the next read, in the stored answer too.
  const flip = async on => { await q(`UPDATE donors SET do_not_solicit=$2 WHERE id=$1`, [P.free_thank, on]); const [m] = (((await get("/insights?view=deck&moves=all")).deck || {}).tabs || []).flatMap(t => t.moves).filter(x => (x.ids || []).includes(P.free_thank)); return { deck: m && m.why, action: m && m.action.why, giving: (await get(`/donors/${P.free_thank}/fund-affinity`)).ask.sentence }; };
  const on = await flip(true), off = await flip(false);
  ok("§14 marked a moment ago, it shows at once; taken off, it goes at once", [on.deck, on.action, on.giving].every(w => /marked do not ask for money/.test(w || "")) && ![off.deck, off.action, off.giving].some(w => /marked/.test(w || "")) && off.giving === AS_TODAY.thank, { on, off });
  await q(`UPDATE gifts SET thanked_at=NOW() WHERE id=$1`, [id("yg_own_thank")]);
  ok("§14 once thanked, only the mark is left", (await get(`/donors/${P.own_thank}/fund-affinity`)).ask.sentence === MARK, "");
  // PR 1099's rule: staff who may not see everybody at home read their person alone, and nothing says why anybody else holds the ask.
  const E = require("../../server/insights/engagement"), alone = await E.suggestedAsk(query, org, P.home_thank, { apart: new Set([P.home_thank]) });
  ok("§14 staff who can't see the marked housemate aren't told of the mark", alone.sentence === AS_TODAY.thank && !/marked|household/i.test(JSON.stringify(alone)), alone);
}

// §9 · the read that says no as soon as somebody is picked. `D` their id, `mail` the sink, `rows` a count of everything it must not write.
async function saidWhenPicked({ ok, api, q, org, tok, D, run, mails }) {
  const ask = async (k, o) => { const r = await api("GET", `/recurring/proposals/check?${new URLSearchParams({ donorId: D(k), subId: `rs_${k}_${run}`, ...o })}`, tok); return r.status === 200 ? r.body.refused : r; };
  const NEW = { kind: "create" }, count = async () => JSON.stringify([mails(), ...(await q(`SELECT (SELECT COUNT(*) FROM recurring_proposals WHERE org_id=$1) AS p, (SELECT COUNT(*) FROM interactions WHERE org_id=$1) AS i, (SELECT COUNT(*) FROM fin_audit_log WHERE org_id=$1) AS a`, [org]))]);
  const before = await count(), said = {};
  for (const k of ["nora", "otis", "cleo", "dru"]) said[k] = await ask(k, NEW);
  ok("§9 picked for a new recurring gift: somebody marked is said at once, in the refusal's own rule", said.nora && said.nora.reason === "do_not_ask" && said.nora.lead === "Nora Vale is marked do not ask for money." && said.nora.rest === "A new recurring gift is an ask, so Steward won't send this. You can still call them.", said.nora);
  ok("§9 …so are do not contact and unsubscribed, and only somebody who may be called is said to be", said.cleo && said.cleo.lead === "Cleo Marsh is marked do not contact." && said.cleo.rest === "Steward won't send this." && said.dru && said.dru.lead === "Dru Hale unsubscribed from email." && said.dru.rest === "Steward won't send this. You can still call them.", [said.cleo, said.dru]);
  ok("§9 …and somebody not marked is not", said.otis === null, said.otis);
  const up = await ask("nora", { kind: "amount", amount: "$40" }), down = await ask("nora", { kind: "amount", amount: "10.00" }), yearly = await ask("nora", { kind: "frequency", interval: "year" }), card = await ask("nora", { kind: "card_update" }), half = await ask("nora", { kind: "amount" });
  ok("§9 a change that takes more in a year is said; lowering it, a new card and a box still empty are not", up && up.rest === "This change takes more in a year, which is an ask, so Steward won't send this. You can still call them." && [down, yearly, card, half].every(x => x === null), { up, down, yearly, card, half });
  await q(`UPDATE donors SET do_not_call=true WHERE id=$1`, [D("nora")]);
  ok("§9 marked do not call as well: it never says to call", ((await ask("nora", NEW)) || {}).rest === "A new recurring gift is an ask, so Steward won't send this.", "");
  await q(`UPDATE donors SET do_not_call=false WHERE id=$1`, [D("nora")]);
  const [own] = await q(`SELECT email FROM donors WHERE id=$1`, [D("otis")]);
  await q(`UPDATE donors SET email=(SELECT email FROM donors WHERE id=$2) WHERE id=$1`, [D("otis"), D("nora")]);
  const shared = await ask("otis", NEW); await q(`UPDATE donors SET email=$2 WHERE id=$1`, [D("otis"), own.email]);
  ok("§9 a mark held by somebody who shares the address counts, and isn't pinned on them", shared && shared.lead === "Someone at Otis Penn's email address is marked do not ask for money.", shared);
  const gone = await api("GET", `/recurring/proposals/check?donorId=nobody&kind=create`, tok);
  ok("§9 it is a read: nothing sent, saved or logged, and nobody else's person is answered for", (await count()) === before && gone.status === 404, [before, await count(), gone.status]);
}

// §14, the rest · guests who gave nothing, an answer stored before the mark, a household where only one is marked, and a
// person's proposals as each kind of staff reads them. An organization of its own, so what is stored here is stored here.
async function whoeverItNames({ ok, api, q, run, day }) {
  const { login } = require("../helpers"), bcrypt = require("bcryptjs"), TF = require("../../server/insights/thankFirst"), sys = "'system:test','Test'";
  const org = `org_f290_${run}`, id = k => `${k}_f290_${run}`, P = k => id(k);
  await q(`INSERT INTO orgs (id,name,created_at) VALUES ($1,'Made-up Org',NOW() - INTERVAL '900 days')`, [org]);
  for (const [k, role, sees] of [["adm", "admin", "everyone"], ["own", "staff", "assigned"]]) await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,sees) VALUES ($1,$2,$3,$4,$1,$5,$6)`, [id(k), org, `${id(k)}@fix290.invalid`, bcrypt.hashSync("loadtest1234", 4), role, sees]);
  const tokOf = async k => { const l = await login(`${id(k)}@fix290.invalid`); return l.token || l; }, tok = await tokOf("adm"), staff = await tokOf("own");
  const add = (k, name, { marked = false, home = null, to = null, gifts = 0 } = {}) => q(`INSERT INTO donors (id,org_id,name,email,stage,person_types,do_not_solicit,household_id,assigned_to,total_giving,gift_count,created_at,created_by,created_by_name) VALUES ($1,$2,$3,$4,'active','["donor"]',$5,$6,$7,$8,$9,NOW() - INTERVAL '800 days',${sys})`, [P(k), org, name, `${P(k)}@fix290.invalid`, marked, home, to && id(to), gifts * 40, gifts]);
  const home = async k => { await q(`INSERT INTO households (id,org_id,name) VALUES ($1,$2,'A household')`, [id(k), org]); return id(k); };
  const gift = (k, amount, ago, thanked, asked = false) => q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,amount_asked_at,thanked_at,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'one-time','check',${asked ? "NOW()" : "NULL"},${thanked ? "NOW()" : "NULL"},${sys})`, [`${P(k)}_${ago + 100}`, org, P(k), amount, day(ago)]);
  // guests
  await add("gm", "Mara Guest", { marked: true }); await add("gf", "Fay Guest"); const gh = await home("hh_g"); await add("gh", "Hugh Guest", { home: gh }); await add("ghm", "Holly Home", { marked: true, home: gh });
  await q(`INSERT INTO events (id,org_id,name,event_type,date) VALUES ($1,$2,'Spring Supper','gala',$3)`, [id("ev"), org, day(5)]);
  for (const k of ["gm", "gf", "gh"]) await q(`INSERT INTO event_attendees (id,event_id,org_id,donor_id,name,status) VALUES ($1,$2,$3,$4,'Guest','attended')`, [id(`ea_${k}`), id("ev"), org, P(k)]);
  // a first gift, thanked: the note on what it did
  await add("note", "Nell Note", { gifts: 1 }); await gift("note", 40, 20, true); await add("note2", "Ned Note", { gifts: 1 }); await gift("note2", 40, 20, true);
  // one marked, and their housemate gave
  const hm = await home("hh_m"); await add("mm", "Mark Marked", { marked: true, home: hm, gifts: 1 }); await gift("mm", 500, 300, true); await add("mg", "Gina Giver", { home: hm, gifts: 1 }); await gift("mg", 60, 0, false);
  // the staff member's own person, at home with somebody else's
  for (const h of ["thank", "coming", "check", "done"]) { const hh = await home(`hh_${h}`);
    await add(`a_${h}`, `Ann ${h}`, { home: hh, to: "own", gifts: 1 }); await add(`b_${h}`, `Bo ${h}`, { marked: true, home: hh, to: "adm" });
    await gift(`a_${h}`, h === "check" ? 90000 : 40, h === "coming" ? -9 : h === "done" ? 200 : 0, h === "done", h === "check");
    await q(`INSERT INTO opportunities (id,org_id,donor_id,name,target_amount,proposal_stage,created_by,created_by_name) VALUES ($1,$2,$3,'Roof',5000,'cultivating',${sys})`, [id(`o_${h}`), org, P(`a_${h}`)]); }

  const get = async (p, t = tok) => (await api("GET", p, t)).body || {}, settled = async p => { let b; for (let i = 0; i < 80; i++) { b = await get(p); if (!b.preparing && !b.stale) return b; await new Promise(r => setTimeout(r, 400)); } return b; };
  const deck = async () => ((((await settled("/insights?view=deck&moves=all")).deck || {}).tabs) || []).flatMap(t => t.moves), of = (ms, k) => ms.find(m => (m.ids || []).includes(P(k))) || {};
  const profile = k => settled(`/insights/donor/${P(k)}`), line = async k => (await get(`/donors/${P(k)}/status`)).next || {};
  const moves = await deck();
  for (const [k, mark] of [["gm", MARK], ["gh", HOME]]) {
    const s = { home: of(moves, k), profile: (await profile(k)).move || {}, line: await line(k) };
    ok(`§14 a guest who gave nothing, ${k === "gm" ? "marked" : "somebody at home marked"}: Home, the profile and the line thank them and never put an ask off`, s.home.kind === "came_no_gift" && s.profile.kind === "came_no_gift" && puts(s).length === 0 && [s.home.why, s.profile.why, s.line.why].every(w => String(w).endsWith(mark)), { puts: puts(s), why: [s.home.why, s.home.action, s.profile.why, s.line] });
  }
  const free = of(moves, "gf"); ok("§14 …and one not marked reads as they did", /the ask can wait\.$/.test(free.why) && /a thank-you comes before any ask\.$/.test((free.action || {}).why) && !/marked/.test(JSON.stringify(free)), free);

  const was = of(moves, "note"); await profile("note");
  await q(`UPDATE donors SET do_not_solicit=true WHERE id=$1`, [P("note")]);
  const stored = async () => ((((await get("/insights?view=deck&moves=all")).deck || {}).tabs) || []).flatMap(t => t.moves), now = await stored(), page = (await get("/insights")).cards || [], n = { home: of(now, "note"), profile: (await get(`/insights/donor/${P("note")}`)).move || {}, line: await line("note"), card: ((page.find(c => c.kind === "impact_note") || {}).words || {}).why };
  ok("§14 a note stored before the mark promises no second ask", was.kind === "impact_note" && puts(was).length > 0 && n.home.kind === "impact_note" && puts([n.home, n.profile, n.line]).length === 0 && String(n.home.why).endsWith(MARK) && String(n.profile.why).endsWith(MARK) && !/marked/.test(JSON.stringify(of(now, "note2"))), n);
  ok("§14 …and the Insights page's card says how many on it are marked (Nell, and Ann whose first gift is on its way)", / 2 of them are marked do not ask for money, or live with someone who is: no ask comes after it for those\.$/.test(n.card || ""), n.card);

  const own = { p: (await profile("mm")).after || {}, l: await line("mm") }, hers = { p: (await profile("mg")).after || {}, l: await line("mg") };
  ok("§14 one is marked and their housemate gave: the thank-you names the housemate and never says they are marked", own.p.giver === "Gina Giver" && [own.p.why, own.l.text, own.l.why, hers.p.why, hers.l.text].every(w => /someone in their household is marked do not ask for money/.test(w || "") && !/they are marked/i.test(w)), { own, hers });
  const owed = await require("../../shared/numbers/mayAsk").owedFor(require("../../db").query, org, [P("mm"), P("mg")], day(0));
  const swapped = TF.applyHolds({ open: "grow", tabs: [{ key: "keep", moves: [], count: 0, cents: 0 }, { key: "grow", count: 1, cents: 100, moves: [{ kind: "upgraded", lead: P("mm"), ids: [P("mm"), P("mg")], name: "Mark & Gina", cents: 100, label: "x" }] }, { key: "planned", moves: [], count: 0 }] }, owed, { asOf: day(0) }).tabs.flatMap(t => t.moves)[0] || {};
  ok("§14 an ask that gives way to a thank-you says the mark, about whoever the thank-you names, and This week's five can say it", /^Gina Giver's/.test(swapped.what) && String(swapped.why).endsWith(HOME) && swapped.noAsk === HOME && puts(swapped).length === 0, swapped);

  const says = {}; for (const h of ["thank", "coming", "check", "done"]) says[h] = { staff: (((await get(`/donors/${P(`a_${h}`)}/proposals`, staff)).proposals || [])[0] || {}), admin: (((await get(`/donors/${P(`a_${h}`)}/proposals`)).proposals || [])[0] || {}) };
  const told = v => /marked|household/i.test(JSON.stringify(v.move || null));
  ok("§14 a person's proposals are read as whoever is asking reads the person", Object.values(says).every(v => v.staff.id && v.staff.move && v.staff.move.askHeld === true && !told(v.staff) && v.admin.move && v.admin.move.mark === "marked_home" && String(v.admin.move.line).includes(HOME)), Object.fromEntries(Object.entries(says).map(([k, v]) => [k, [v.staff.move, v.admin.move]])));
}
module.exports = { neverYet, saidWhenPicked, whoeverItNames };
