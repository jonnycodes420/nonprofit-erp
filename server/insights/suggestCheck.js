// server/insights/suggestCheck.js · FIX-85 items 1 and 2. EVERY RULE, OVER EVERY PERSON IN A FILE.
//
// suggestRules.js is the list; this reads one org and holds each suggestion against it. It computes the answer the
// worker would store (insightsData.computeFor) and stores nothing, puts Drift, the event guests and today's holds on it
// the way Home does, and then asks, for each person: what does Home's deck say, what does the profile's Next move say,
// what does the profile's Next line say, what is the suggested ask, and what do the open steps in Tasks say. This week's
// five and the morning email are Home's deck (weekFive.js, morningToday.js), and Atlas's brief is nextMoveOf's answer.
//
// The facts a rule is held to are read from the rows by shared/numbers/suggestFacts.js, apart from the engine, so the engine can't vouch for itself.
// Read only: scripts/ops/fix85-suggestions-readonly.js runs it in a read-only session.
"use strict";
const R = require("./suggestRules");
const I = require("./insights"), D = require("./insightsData");
const { factsFor, everyoneIn } = require("../../shared/numbers/suggestFacts");

const ASKS_WORDS = /\bask (them|for|about)\b|\bgive again\b|\bcount on you again\b/i;
const asksIn = (ask, kind, say) => !!(ask && (ask.cents != null || ask.askCents != null || ask.range || /^(Ask|History)\b/.test(ask.words || ""))) || kind === "planned" || /\b(give again|count on you again|with us again|have you back)\b/i.test(say || "");
const fromMove = (surface, m) => ({ surface, kind: m.kind, lead: m.lead, ids: m.ids, asks: asksIn(m.ask, m.kind, m.say), askCents: m.kind === "major_slipping" || !m.ask ? null : m.ask.cents ?? null,
  channel: m.channel || null, contacts: true, text: [m.what, m.why, m.say, ...(m.also || []).map(a => a.line)].filter(Boolean).join(" ") });

// Everything one org is told to do next, person by person: donorId -> [suggestion].
async function suggestionsFor(query, orgId, today, { driftFor }) {
  const answer = await D.computeFor(orgId, today, { deckCap: Infinity });
  const outs = await query(`SELECT DISTINCT ON (kind, item_key) kind, item_key, state, until::text AS until FROM insight_outcomes WHERE org_id = ? AND kind IN ('drift','came_no_gift') ORDER BY kind, item_key, created_at DESC`, [orgId]);
  const gone = k => new Set(outs.filter(o => o.kind === k && (o.state !== "snoozed" || (o.until && o.until > today))).map(o => o.item_key));
  const drift = (await driftFor(orgId, { store: false })).map;
  const drifting = await require("./requestMoves").withAsks(query, orgId, [...drift.values()].filter(a => a.state === "drifting" && !a.handled), today);
  const events = await require("../../shared/numbers/events").eventFigures(query, orgId, { asOf: today });
  const opts = k => ({ asOf: today, gone: gone(k), cap: Infinity });
  let deck = I.withEventGuests(answer.deck, events, opts("came_no_gift"));
  deck = I.withDrift(deck, drifting, opts("drift"));
  deck = await require("./askHolds").heldDeck(query, orgId, deck, today);
  const out = new Map(), add = (id, s) => (out.get(id) || out.set(id, []).get(id)).push(s);
  for (const t of deck.tabs) for (const m of t.moves) add(m.lead, fromMove("home", m));

  const people = await everyoneIn(query, orgId);
  const DS = require("../donors/donorStatus"), last = await require("../../shared/numbers/lastGift").lastGifts(query, orgId, people.map(p => p.id));
  const steps = await require("../tasks/nextStep").nextStepsFor(query, orgId, people.map(p => p.id), today);
  const one = async p => {
    const nm = await require("./nextMoveOf").nextMoveOf(query, orgId, p.id, today, { result: answer, drift, events });
    if (nm.missing) return;
    const m = nm.move, how = m && m.item.how || {};
    if (m) add(p.id, fromMove("profile", { kind: m.kind, lead: p.id, ids: m.item.ids, ask: how.ask, say: how.say, channel: how.channel, what: m.item.what, why: m.why }));
    else if (nm.after) add(p.id, { surface: "profile", kind: nm.after.thank ? "thank" : null, lead: p.id, ids: [p.id], asks: false, askCents: null, channel: null, contacts: !!nm.after.thank, text: nm.after.why || "" });
    const lg = last.get(p.id);
    const status = await DS.statusFor(orgId, p.id, { today });
    const line = await require("./statusStep").nextAction(query, orgId, p, today, status, lg ? lg.cents / 100 : null, { drift, events, result: answer });
    if (!line) return;
    const step = steps.get(p.id), typed = !!step && !!line.typed;
    add(p.id, { surface: "line", kind: line.kind || null, lead: p.id, ids: (m && m.item.ids) || [p.id], typed, asks: !typed && ASKS_WORDS.test(line.step), askCents: !typed && line.ask && line.ask.fromMove ? line.ask.cents : null, channel: null, contacts: !typed, text: typed ? "" : `${line.text} ${line.why}` });
    if (line.ask && line.ask.cents != null && !line.ask.monthly) add(p.id, { surface: "ask", kind: (line.ask.fromMove && line.ask.kind) || "ask", lead: p.id, ids: (line.ask.fromMove && m && m.item.ids) || [p.id], asks: true, askCents: line.ask.cents, channel: null, contacts: true, text: "" });
  };
  // the open steps Steward opened in words of its own (a starter journey's); one a person opened or worded is theirs
  require("../outreach/ownSteps");
  const CH = require("./channel"), live = new Set(people.map(p => p.id));
  for (const t of await query(`SELECT t.donor_id AS id, t.next_step_label AS label FROM threads t WHERE t.org_id = ? AND t.closed_at IS NULL AND t.created_by LIKE 'system:%'`, [orgId]))
    if (live.has(t.id) && await CH.isOurs(t.label)) add(t.id, { surface: "step", kind: null, lead: t.id, ids: [t.id], asks: false, askCents: null, channel: /^Call\b/.test(t.label) ? "Call" : null, contacts: true, text: "" });
  const queue = people.slice();
  await Promise.all(Array.from({ length: 6 }, async () => { while (queue.length) await one(queue.shift()); }));
  return { byPerson: out, people, answer };
}

// { people, suggestions, rules: [{ key, sentence, broken, ids, whys }] }. Ids only, never a name.
async function checkOrg(query, orgId, today, { driftFor }) {
  const [{ byPerson, people }, facts] = [await suggestionsFor(query, orgId, today, { driftFor }), await factsFor(query, orgId, today, R.ASK_DAYS)];
  return { people: people.length, ...judge(byPerson, facts) };
}
// Every suggestion held to every rule: { suggestions, rules }.
function judge(byPerson, facts) {
  const of = id => facts.get(id);
  const found = new Map(R.ALL.map(r => [r.key, new Map()]));
  const put = (key, id, why) => { const m = found.get(key); (m.get(id) || m.set(id, new Set()).get(id)).add(why); };
  let n = 0;
  for (const [id, list] of byPerson) {
    for (const s of list) { n++; for (const b of R.check(s, of)) put(b.rule, id, `${s.surface}${s.kind ? ` ${s.kind}` : ""}: ${b.why}`); }
    const steps = list.filter(s => s.surface !== "ask" && s.surface !== "step");
    const why = R.disagree(steps);
    if (why) put(R.ONE_STEP.key, id, why);
  }
  return { suggestions: n, rules: R.ALL.map(r => {
    const m = found.get(r.key), whys = {};
    for (const w of m.values()) for (const x of w) whys[x.replace(/:\d+/g, "")] = (whys[x.replace(/:\d+/g, "")] || 0) + 1;
    return { key: r.key, sentence: r.sentence, broken: m.size, ids: [...m.keys()].sort(), whys };
  }) };
}

module.exports = { checkOrg, judge, suggestionsFor };
