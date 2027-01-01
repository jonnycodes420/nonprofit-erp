// server/receipts/statementOutOfDate.js · FIX-202. WHICH STATEMENTS ARE OUT OF DATE, AND WHY.
//
// A paper is right when it says what the gifts say today, line by line: each gift's and refund's day, amount, deductible
// part and (on a household's) giver, and each description of property. Two totals that agree are not enough: a gift moved
// from March to June leaves them alone. Every surface asks here: the count, the list, the review, the send list, "Email it".
//   whyNot(lines, paper)   what the paper says that isn't on file, in sentences, or [] when it is right. Pure.
//   judge(ctx, paper)      { right } or { why, ... }: today's statement for the same people, read once for a whole year
//   outOfDate()            the year's standing papers that are not right: who, why, and whether the donor already has it
// A new name or address is not a reason: making them again picks it up. It reads. Making again is a person's click;
// nothing here voids, makes or sends.
"use strict";
const { toCents } = require("../money/cents");
const { propertyKey, statementLines } = require("./statementTotals");
const YEAR = require("../../shared/numbers/statementYear");
const orgTime = require("../../shared/numbers/orgTime");
const PLAN = require("./statementPlan");
const { peopleById, householdsById } = require("../core/peopleById");
const say = d => orgTime.formatCivil(d);
const MONEY = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });   // one, kept: a new one per amount is slow at 9,000 papers
const usd = c => (c < 0 ? "-$" : "$") + MONEY.format(Math.abs(c) / 100);
// Amounts repeat (every $50 gift), and a year's papers hold tens of thousands, so each is read once.
const READ = new Map();
function cents(v) {
  const k = String(v ?? "0");
  if (!READ.has(k)) { if (READ.size > 5000) READ.clear(); READ.set(k, toCents(k) ?? 0); }
  return READ.get(k);
}
const HOUSE = "household_year_end";
const SAID = 4;   // the most reasons one line spells out

const ofFile = l => ({ date: l.date ? say(l.date) : "", cents: l.amountCents, ded: l.deductibleCents, refund: l.kind === "refund", else: l.elsewhere || "", who: l.who || "", name: l.giver || "" });
const ofPaper = l => ({ date: l.date || "", cents: cents(l.amount), ded: cents(l.deductibleAmount), refund: l.kind === "refund", else: l.elsewhere || "", who: l.who || "", name: l.giver || "" });
const same = l => [l.date, l.cents, l.ded, l.refund, l.else, l.who].join("|");
function minus(a, b) {
  const n = new Map();
  for (const l of b) n.set(same(l), (n.get(same(l)) || 0) + 1);
  return a.filter(l => { const have = n.get(same(l)) || 0; if (have) n.set(same(l), have - 1); return !have; });
}
const thing = l => (l.refund ? `${usd(Math.abs(l.cents))} refund` : `${usd(l.cents)} gift`);

// Nearly every paper lists the same lines in the same order. Walked side by side, without building anything, so a year of
// 9,000 is quick; anything else takes the long way below.
const DAYS = new Map();
function dayOf(d) { if (!d) return ""; const k = String(d); if (!DAYS.has(k)) { if (DAYS.size > 5000) DAYS.clear(); DAYS.set(k, say(k)); } return DAYS.get(k); }
function inOrder(now, paper) {
  const a = now.lines, b = paper.lines || [];
  if (!b.length || a.length !== b.length || now.totalCents !== cents(paper.amount) || now.deductibleCents !== cents(paper.deductible_amount)) return false;
  return a.every((l, i) => { const p = b[i];
    if (l.kind === "property" || p.kind !== l.kind) return false;
    return l.amountCents === cents(p.amount) && l.deductibleCents === cents(p.deductibleAmount) && (l.elsewhere || "") === (p.elsewhere || "") && (l.who || "") === (p.who || "") && dayOf(l.date) === (p.date || ""); });
}

// `now` is what the statement would list ({ lines, totalCents, deductibleCents }), `paper` { amount, deductible_amount, lines }.
function whyNot(now, paper, year) {
  if (inOrder(now, paper)) return [];
  // Whose property it was goes by the same `who` as the money: a giver's new name isn't a change.
  const owned = lines => (lines || []).map(l => ({ ...l, giver: l.who || "" }));
  const property = propertyKey(owned(now.lines), say) !== propertyKey(owned(paper.lines)), PROPERTY = "What it says about a gift of property isn't what is on file now.";
  const total = now.totalCents !== cents(paper.amount), part = now.deductibleCents !== cents(paper.deductible_amount);
  const was = (paper.lines || []).filter(l => l.kind !== "property"), file = now.lines.filter(l => l.kind !== "property");
  // A paper from before lines said what they are (YEAREND-1) can only be asked for its totals, and whether it says why an
  // IRA's or a fund's gift isn't counted (FIX-180), which it couldn't then.
  if (was.some(l => !l.kind) || !(paper.lines || []).length) {
    if (total) return ["The total on it isn't the total on file now."];
    if (part) return ["The tax-deductible total on it isn't what is on file now."];
    return [...(was.length ? file.filter(l => l.elsewhere).map(l => `What it says about how the ${thing(ofFile(l))} on ${say(l.date)} was given isn't right now.`) : []), ...(property ? [PROPERTY] : [])];
  }
  let added = minus(file.map(ofFile), was.map(ofPaper)), gone = minus(was.map(ofPaper), file.map(ofFile));
  const out = [], tell = (c, text) => out.push({ c: Math.abs(c), text });
  const drop = (a, g) => { added = added.filter(x => x !== a); gone = gone.filter(x => x !== g); };
  const partOf = (a, g) => tell(g.cents, `The tax-deductible part of the ${thing(a)} on ${a.date} is ${usd(a.refund ? Math.abs(a.ded) : a.ded)} now. The statement says ${usd(g.refund ? Math.abs(g.ded) : g.ded)}.`);
  const howOf = (a, g) => tell(g.cents, `What it says about how the ${thing(g)} on ${g.date} was given isn't right now.`);
  // The same gift with something else said of it: the same day and amount on both sides.
  for (const g of [...gone]) {
    if (!gone.includes(g)) continue;
    const like = x => x.refund === g.refund && x.date === g.date && x.cents === g.cents, A = added.filter(like), G = gone.filter(like);
    if (!A.length) continue;
    if (A.length === 1 && G.length === 1) {
      const a = A[0];
      drop(a, g);
      if (a.ded !== g.ded) partOf(a, g);
      if (a.who !== g.who) tell(g.cents, `It lists the ${thing(g)} on ${g.date} as ${g.name}'s. On file, it is ${a.name}'s.`);
      if (a.else !== g.else && a.ded === g.ded) howOf(a, g);
      continue;
    }
    // More than one could be the same gift, so none is paired with another: one sentence for all of them.
    const n = Math.min(A.length, G.length);
    for (let i = 0; i < n; i++) drop(A[i], G[i]);
    tell(g.cents * n, `What it says about the ${thing(g)}s on ${g.date} isn't what is on file now.`);
  }
  // One thing changed: its day, or its amount. Only when each could be nothing else.
  const near = (a, g) => a.refund === g.refund && a.who === g.who && (a.cents === g.cents || a.date === g.date);
  const pairs = gone.map(g => { const A = added.filter(a => near(a, g)); return A.length === 1 && gone.filter(x => near(A[0], x)).length === 1 ? [A[0], g] : null; }).filter(Boolean);
  for (const [a, g] of pairs) {
    drop(a, g);
    if (a.cents === g.cents) tell(g.cents, `It lists a ${thing(g)} on ${g.date}. On file, the ${thing(g)} is dated ${a.date}.`);
    else tell(a.cents - g.cents, `It lists a ${thing(g)} on ${g.date}. On file, it is ${usd(Math.abs(a.cents))}.`);
    if (!a.else && !g.else && a.cents - a.ded !== g.cents - g.ded) partOf(a, g);
    if (a.else !== g.else) howOf(a, g);
  }
  for (const a of added) tell(a.cents, a.refund ? `${usd(-a.cents)} was refunded on ${a.date}, and it isn't on it.` : `A ${usd(a.cents)} gift dated ${a.date} isn't on it.`);
  for (const g of gone) tell(g.cents, `It lists a ${thing(g)} on ${g.date} that isn't on file for ${year} now.`);
  if (property) tell(0, PROPERTY);
  if (!out.length && (total || part)) tell(0, total ? "The total on it isn't the total on file now." : "The tax-deductible total on it isn't what is on file now.");
  out.sort((a, b) => b.c - a.c);   // the largest first
  return out.map(x => x.text);
}

// ── one paper, beside what the same people's statement would say today ──

// The stored lines of these papers, and who gave each (a household's), without opening the logo on every one.
async function linesOf(query, orgId, ids) {
  if (!ids.length) return new Map();
  const rows = await query(`SELECT id, s -> 'lineItems' AS lines, s -> 'members' AS members, s -> 'memberIds' AS ids
      FROM (SELECT id, snapshot::jsonb - 'orgLogo' AS s FROM receipts WHERE org_id = ? AND id = ANY(?::text[]) OFFSET 0) x`, [orgId, ids]);
  return new Map(rows.map(r => [r.id, r]));
}
// The same for a whole year, asked for before the plan is worked out so the two don't wait for each other: on 9,000 papers
// with a logo each this is the slow part. One made in between isn't in it and is read on its own.
function yearLines(query, orgId, year) {
  const p = query(`SELECT id FROM receipts WHERE org_id = ? AND tax_year = ? AND type IN ('year_end','household_year_end') AND voided_at IS NULL`, [orgId, year]).then(rows => linesOf(query, orgId, rows.map(r => r.id)));
  p.catch(() => {});   // whoever awaits it gets the error; a request that failed first doesn't leave it unhandled
  return p;
}
const idsOn = r => (r.type === HOUSE && Array.isArray(r.memberIds) && r.memberIds.length ? r.memberIds : [r.donor_id]).filter(Boolean);

// Everything judge() reads, for all of `papers` at once, and `papers` given their lines. `plan` is the year's (planYear);
// without one (one paper, one click) only the people on the papers, and their households, are read.
async function contextFor(query, orgId, year, papers, { plan = null, today, lines: early = null }) {
  const lines = new Map(await early || []), rest = papers.map(r => r.id).filter(id => !lines.has(id));
  for (const [id, x] of await linesOf(query, orgId, rest)) lines.set(id, x);
  for (const r of papers) { const x = lines.get(r.id) || {}; r.lines = Array.isArray(x.lines) ? x.lines : []; r.members = x.members; r.memberIds = x.ids; }
  const people = new Map((plan ? plan.people : []).map(d => [d.id, d])), hh = [...new Set(papers.map(r => r.household_id).filter(Boolean))];
  const missing = [...new Set(papers.flatMap(r => [...idsOn(r), r.donor_id]).filter(Boolean))].filter(id => !people.has(id));
  for (const d of await peopleById(query, orgId, PLAN.PERSON_COLS, missing, plan ? [] : hh)) people.set(d.id, d);
  const gifts = plan ? plan.gifts : await YEAR.yearGifts(query, orgId, year, [...people.keys()]);
  const households = new Map((await householdsById(query, orgId, hh)).map(h => [h.id, h]));
  // Whose gifts are whose is only needed for a paper that doesn't match today's list, so it is worked out when first asked.
  let gm = null, hm = null;
  const giftsOf = id => { if (!gm) { gm = new Map(); for (const g of gifts) (gm.get(g.donor_id) || gm.set(g.donor_id, []).get(g.donor_id)).push(g); } return gm.get(id) || []; };
  const membersOf = id => { if (!hm) { hm = new Map(); for (const d of people.values()) if (d.household_id && giftsOf(d.id).length) (hm.get(d.household_id) || hm.set(d.household_id, []).get(d.household_id)).push(d); } return hm.get(id) || []; };
  return { year, today, plan, households, giftsOf, membersOf, ...asOf(plan || { all: [], leftOutAll: [] }, people), refunded: plan ? plan.refunded : await YEAR.refundParents(query, orgId, year, gifts) };
}

// A run for everyone voids a standing paper when nobody on it has anything left to state. One it leaves out for another
// reason keeps theirs. THE ONE ANSWER: the page's count, the words under both buttons, the year's list (statementLedger.js)
// and the run itself (statementRuns.js withdraw()) all ask nobodyLeft(), with what asOf() gives it, so none can say another thing.
const KEEP = new Set(["deceased", "erased", "no_name", "no_description", "no_letters", "no_letters_address", "no_letters_property", "on_household"]);
const UNSPELLED = new Set(["no_letters", "no_letters_address", "on_household"]);   // FIX-312: a run leaves them out for their letters
// `people` is Map id -> { erased_at, deleted_at }, everyone on the papers and everyone they are filed under.
const asOf = (plan, people) => ({ people, want: new Map(plan.all.map(e => [e.key, e])), on: new Map(plan.all.flatMap(e => e.people.map(p => [p.id, e]))), reason: new Map(plan.leftOutAll.map(x => [x.donorId, x.reason])) });
// FIX-262: a paper whose people are all in the Trash is left alone. Their gifts count for nothing while they are there, which
// isn't the same as nothing left to state: it is right again when they come back. Somebody the plan read in the Trash counts
// as there still, since their gifts are in none of its sums. "erased" (somebody on it is, or nobody is on file), "trash", or null.
function aside(r, { people, reason }) {
  const known = ids => ids.map(id => people.get(id)).filter(Boolean), on = known(idsOn(r)), all = [...on, ...known([r.donor_id])];
  return !on.length || all.some(d => d.erased_at) ? "erased" : all.every(d => d.deleted_at || reason.get(d.id) === "trash") ? "trash" : null;
}
// A household's filed under somebody who is on another statement today is replaced by that one (statementIssue.js standing()).
const ownNow = (r, now) => (r.type === HOUSE && now.on.get(r.donor_id)) || null;
const nobodyLeft = (r, now) => !(r.type === HOUSE && now.want.has(`h:${r.household_id}`)) && !ownNow(r, now) && !aside(r, now)
  && idsOn(r).every(id => !KEEP.has(now.reason.get(id)) && !now.on.has(id));
// Does a run for everyone put this paper right: make it again, take its place with the statement today's list has for the
// same people (statementIssue.js standing()), or withdraw it?
function runDoes(r, ctx) {
  if (ctx.want.has(r.type === HOUSE ? `h:${r.household_id}` : `d:${r.donor_id}`)) return true;
  const ids = idsOn(r);
  if ((ids.some(id => ctx.on.has(id)) || ownNow(r, ctx)) && !(r.type === HOUSE && ids.some(id => (ctx.people.get(id) || {}).deceased === true))) return true;
  return nobodyLeft(r, ctx);
}

// Who gave each line of a household's, said the same way on both sides. A person's new name is not a change, so it goes by
// their id. Two of one name can't be told apart on the paper, so either answers for both. When somebody on the paper is no
// longer on file by that id (merged into another record), who gave what can't be compared, and isn't.
function withGivers(file, r, ctx) {
  const members = Array.isArray(r.members) ? r.members : [], ids = Array.isArray(r.memberIds) ? r.memberIds : [];
  const known = members.length > 0 && members.length === ids.length && ids.every(id => ctx.people.has(id));
  const byName = new Map(), one = new Map();
  if (known) members.forEach((m, i) => byName.set(m.name, [...(byName.get(m.name) || []), ids[i]]));
  for (const all of byName.values()) for (const id of all) one.set(id, all[0]);
  const paper = r.lines.map(l => ({ ...l, who: known && l.giver ? (byName.get(l.giver) || [""])[0] : "" }));
  return known && paper.every(l => !l.giver || l.who) ? { file: file.map(l => ({ ...l, who: one.get(l.giverId) || l.giverId || "" })), paper }
    : { file, paper: r.lines };
}

// { skip } someone erased or in the Trash (statementLedger.js counts those), { right }, or why not:
//   nothingLeft   nobody on it has anything to state     hand   a run leaves it alone, and `why` says what to do
//   whole         `why` already ends in what to do                                moved  they are on another statement, and no gift changed
function judge(r, ctx) {
  const { year, today, refunded } = ctx, house = r.type === HOUSE, ids = idsOn(r), ppl = ids.map(id => ctx.people.get(id)).filter(Boolean);
  if (aside(r, ctx)) return { skip: true };
  const giftsOf = list => list.flatMap(d => ctx.giftsOf(d.id));
  const today1 = ctx.want.get(house ? `h:${r.household_id}` : `d:${r.donor_id}`);
  const check = now => { const w = house ? withGivers(now.lines, r, ctx) : { file: now.lines, paper: r.lines }; return whyNot({ ...now, lines: w.file }, { ...r, lines: w.paper }, year); };
  const dead = ppl.some(d => d.deceased === true), hand = !!ctx.plan && !runDoes(r, ctx);
  const unspelled = hand && !dead && ids.some(id => UNSPELLED.has(ctx.reason.get(id)));
  // Right when it says what either way of making it would: by a run, or by hand for the person or the whole household.
  if (today1 && !check(today1).length) return { right: true, entry: today1, now: today1, hand, unspelled };
  let own;
  if (!house) own = [PLAN.personEntry(ppl[0], { gifts: giftsOf(ppl), refunded, today })];
  else {
    const hh = ctx.households.get(r.household_id), found = hh ? ctx.membersOf(hh.id) : ppl;   // a household since taken apart: the people on the paper
    own = [true, false].map(asked => PLAN.householdEntry(hh || { id: r.household_id, name: r.name, primary_donor_id: r.donor_id }, { found, gifts: giftsOf(found), refunded, today, asked, year }));
  }
  // FIX-262: whether a run withdraws it is asked of the run's own rule first, so the page's count and the run can't differ.
  const empty = !!ctx.plan && nobodyLeft(r, ctx);
  const elsewhere = house && !empty && (ownNow(r, ctx) || ids.some(id => ctx.on.has(id)));   // somebody on the paper is on a statement a run makes today
  // Their household was deleted and a run puts them on other statements: this one is replaced, so it is named, however right its gifts are.
  const apart = elsewhere && !hand && !ctx.households.has(r.household_id);
  const could = empty || apart ? [] : [today1, ...own.map(o => o.entry)].filter(Boolean), right = could.find(e => e !== today1 && !check(e).length);
  if (right) return { right: true, entry: right, now: today1 || null, hand, unspelled };
  // Nobody in the household has one to make, and somebody on the paper is on another statement now: what changed is asked of
  // the paper's own people's gifts, never of whoever else is on that other one.
  const moved = elsewhere && !could.length;
  const e = could[0] || null;
  let why, now = e, only = false;   // `only`: they are on another statement, and no gift of theirs changed
  if (moved) {
    const lines = ppl.filter(d => !d.deleted_at).flatMap(d => statementLines(ctx.giftsOf(d.id), { year: true, refunded }).lines.map(l => ({ ...l, giver: d.name, giverId: d.id })));
    now = { lines, totalCents: YEAR.add(lines, l => l.amountCents), deductibleCents: YEAR.add(lines, l => l.deductibleCents) };
    const at = ppl.filter(d => ctx.on.has(d.id)).map(d => { const to = ctx.on.get(d.id); return to.household ? `${d.name} is on the statement for ${to.name} now.` : `${d.name} gets a statement of their own now.`; });
    const said = check(now);
    only = !said.length;
    why = [...said, ...(at.length ? at : ["Somebody on it is on another statement now."])];
  } else if (!e) {
    const no = (own.find(o => /^no_(description|letters_property)$/.test(o.reason) || o.reason === "no_name") || {});
    if (no.reason && !empty) return { why: [no.sentence], entry: null, hand: true, whole: true };
    return { why: [`Nothing is left to state for ${year}.`, hand ? `A run leaves it on file${dead ? ", since it is for someone who has died" : ""}.` : "Making the statements again withdraws this one, and no new one is made."], entry: null, nothingLeft: true, hand, whole: true };
  }
  else why = check(e);
  if (house && !moved) {
    // Somebody on the paper who isn't on today's statement: their own gifts are still what is said of them, so a refund is a
    // refund and not a gift that isn't on file; and if they have something to state, that they aren't on it.
    const off = ppl.filter(d => !d.deleted_at && !e.people.some(p => p.id === d.id)).map(d => ({ d, ST: statementLines(ctx.giftsOf(d.id), { year: true, refunded }) }));
    if (off.length) {
      const lines = [...e.lines, ...off.flatMap(x => x.ST.lines.map(l => ({ ...l, giver: x.d.name, giverId: x.d.id })))];
      const all = { lines, totalCents: YEAR.add(lines, l => l.amountCents), deductibleCents: YEAR.add(lines, l => l.deductibleCents) };
      why = [...check(all), ...off.filter(x => x.ST.totalCents > 0 || x.ST.lines.some(l => l.kind === "property")).map(x => `It has ${x.d.name}'s gifts on it, and they aren't on this statement now.`)];
      if (!why.length) why = check(e);
    }
  }
  if (why.length > SAID) why = [...why.slice(0, SAID - 1), `And ${(why.length - SAID + 1).toLocaleString("en-US")} more changes.`];
  if (hand && (dead || unspelled)) why.push(house ? "Make the household's statement again from a member's profile." : "Make it again from their profile.");
  return { why, entry: now, moved: only, hand, whole: hand && (dead || unspelled) };
}

// Does this one paper say what `entry` says? For the run behind the list's button, which leaves a right one alone
// (statementIssue.js). `r` carries its whole snapshot.
async function saysNow(query, orgId, r, entry, year) {
  const s = (typeof r.snapshot === "string" ? JSON.parse(r.snapshot || "{}") : r.snapshot) || {};
  const paper = { type: r.type, amount: s.totalAmount, deductible_amount: s.totalDeductible, lines: Array.isArray(s.lineItems) ? s.lineItems : [], members: s.members, memberIds: s.memberIds };
  if (r.type !== HOUSE) return !whyNot(entry, paper, year).length;
  const people = new Map((await peopleById(query, orgId, "d.id", Array.isArray(s.memberIds) ? s.memberIds : [])).map(d => [d.id, d]));
  const w = withGivers(entry.lines, paper, { people });
  return !whyNot({ ...entry, lines: w.file }, { ...paper, lines: w.paper }, year).length;
}

// Of these statements that never went out, those whose donor has an earlier one that did: the one a run made this one in
// place of, or one further back. Map id -> { how, on } (`on` null when that one can't be read any more).
async function earlierGone(query, orgId, ids) {
  if (!ids.length) return new Map();
  const rows = await query(`WITH RECURSIVE back AS (
        SELECT r.id AS of, r.id, r.replaces_id, NULL::timestamptz AS sent_at, NULL::timestamptz AS mailed_at, 0 AS n FROM receipts r WHERE r.org_id = ? AND r.id = ANY(?::text[])
        UNION ALL SELECT b.of, p.id, p.replaces_id, p.sent_at, p.mailed_at, b.n + 1 FROM back b JOIN receipts p ON p.id = b.replaces_id AND p.org_id = ? WHERE b.sent_at IS NULL AND b.mailed_at IS NULL AND b.n < 50)
      SELECT r.id, x.sent_at, x.mailed_at, COALESCE((r.facts ->> 'replacesSent') = 'true', false) AS told FROM receipts r
        LEFT JOIN LATERAL (SELECT sent_at, mailed_at FROM back b WHERE b.of = r.id AND (b.sent_at IS NOT NULL OR b.mailed_at IS NOT NULL) LIMIT 1) x ON true
       WHERE r.org_id = ? AND r.id = ANY(?::text[])`, [orgId, ids, orgId, orgId, ids]);
  return new Map(rows.filter(x => x.sent_at || x.mailed_at || x.told).map(x => [x.id, { how: x.sent_at ? "emailed" : "marked as mailed", on: x.sent_at || x.mailed_at || null }]));
}
const stillHave = (g, day) => `They still have an earlier one${g.on ? `, ${g.how} on ${say(day(g.on))}` : ""}: tell them not to use it.`;

// Every standing paper of the year that isn't right, the ones a donor already has first, then by name. One for somebody
// today's list covers another way (their own, made by hand, beside a household's) is compared with their own gifts, so it
// isn't called wrong for being separate. `day` writes an instant as the org's own civil day.
async function outOfDate(query, orgId, year, plan, { today, day, lines }) {
  const { FACTS } = require("./statementFacts");
  const rows = await query(`SELECT r.id, r.type, r.donor_id, r.household_id, r.receipt_number, r.amount, r.deductible_amount, r.sent_at, r.sent_to, r.mailed_at, ${FACTS("r")} ->> 'donorName' AS name
      FROM receipts r WHERE r.org_id = ? AND r.tax_year = ? AND r.type IN ('year_end','household_year_end') AND r.voided_at IS NULL ORDER BY r.created_at DESC, r.id`, [orgId, year]);
  if (!rows.length) return [];
  const ctx = await contextFor(query, orgId, year, rows, { plan, today, lines }), out = [];
  const wrong = rows.map(r => ({ r, j: judge(r, ctx) })).filter(x => !x.j.skip && !x.j.right);
  const before = await earlierGone(query, orgId, wrong.filter(x => x.j.nothingLeft && !x.r.sent_at && !x.r.mailed_at).map(x => x.r.id));
  for (const { r, j } of wrong) {
    const had = r.sent_at ? "emailed" : r.mailed_at ? "mailed" : null, key = r.type === HOUSE ? `h:${r.household_id}` : `d:${r.donor_id}`;
    out.push({ receiptId: r.id, donorId: r.donor_id, name: r.name || "A person on file", household: r.type === HOUSE, number: r.receipt_number,
      why: j.nothingLeft && had ? [...j.why, "Tell them not to use it."] : before.has(r.id) ? [...j.why, stillHave(before.get(r.id), day)] : j.why, nothingLeft: !!j.nothingLeft, hand: !!j.hand, key: ctx.want.has(key) ? key : null,
      saysCents: cents(r.amount), nowCents: j.entry ? j.entry.totalCents : j.nothingLeft ? 0 : null, had, hadOn: had ? say(day(r.sent_at || r.mailed_at)) : null });
  }
  return out.sort((a, b) => !!b.had - !!a.had || a.name.localeCompare(b.name) || a.receiptId.localeCompare(b.receiptId));
}

module.exports = { UNSPELLED, idsOn, asOf, aside, whyNot, contextFor, judge, nobodyLeft, outOfDate, yearLines, saysNow, earlierGone, stillHave };
