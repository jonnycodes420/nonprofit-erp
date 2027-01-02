// server/insights/weekFive.js · HOME-7 item 1. THIS WEEK'S FIVE.
//
// Home leads with five people a week, not four tiles of hundreds. On the org's Monday (its civil
// day) the five are the top of the deck (insights.js buildDeck, with Drift and the event guests
// added, routes/insights.js deckWithDrift) across Keep, Grow, Major and Planned, one move per
// person, ranked by what is at stake:
//
//   at stake   a major gift's ask (the top of its range), else the person's last 12 months of
//              giving (the unit's l12Cents, insights.js). Planned never outranks money (HOME-3):
//              every Planned move comes after every other move. The people she owns come first
//              (the Owners card says "your five start with them"), each group by dollars.
//
// The week's five are stored per user (home_week_five), so the list is the same all week; a new
// org or a new user gets its five on first open. A GET writes nothing: Home's first read answers
// with the five it would store (`preview`) and the page asks POST /home/five/start to keep them.
//
//   GET  /home/five              the week's five (or the preview), the done strip, how many more
//   POST /home/five/start        keep this week's five (once; a second call changes nothing)
//   POST /home/five/:id/skip     Not now (this week only) or Doesn't fit (out of the deck too);
//                                the next in rank comes in, so five show until the deck runs out
//   POST /home/five/:id/done     the move's Done: the person moves to the done strip
//   POST /home/five/:id/called   Add to calls made its task; the row says so
//
// Done is also found at read, never written by a GET: the move's Done in the deck, a call or
// meeting logged with them since Monday, or a gift in since Monday (givingBetween's money rule).
// HONEST-7 item 5 (fleet: "Done moves the person to the strip ... but no replacement enters even though the page says
// 51 more people have a next move"): Done brings in the next person, as Not now does (bringNext), so five show until
// the deck runs out; its Reopen takes them back out while they are untouched (reopenMoves.js, replaced_by). A Done
// found at read (a gift came in) is a GET and writes nothing. Nothing here sends anything.
"use strict";
const GB = require("../../shared/numbers/givingBetween");
const { newId } = require("../shared/newId");
const TF = require("./thankFirst");
const { putStakes } = require("./fiveStake");
const { stakesFor, stakeKey } = require("../../shared/numbers/stakes");
const AT = require("../../shared/numbers/atStake");   // FIX-67 item 3: what is at stake, and the order of the five

const FIVE = 5;
// The deck's own rule for a Planned sign (insights.js computeInsights' plannedWhy), said as Home says it.
const PLANNED_SENTENCE = "A sign is something in their own record: a gift of stock, an IRA or investment distribution, a donor-advised fund or family foundation gift, a memorial or honor gift, or 5 or more years in a row of giving. " + require("./legacy").SENTENCE + " Steward never guesses wealth or age.";
const SENTENCE = "Largest first by what is at stake: the ask for a major gift, the gifts waiting to be thanked, else each person's last 12 months of giving (for someone who has lapsed, the 12 months up to their last gift).";
const DRIFT_PREPARING = "Drift is being worked out again. It shows here in a moment.";   // FIX-80
const PILL = { thank: "Thank first", impact_note: "What it did", year_end: "Year-end", pledges: "Pledge", sponsors: "Sponsor", lapsing: "Lapsing", second_gift: "Second gift", gave_before: "Gave before",
  upgraded: "Moving up", major_slipping: "Major gift", planned: "Planned", came_no_gift: "Came, didn't give" };
const pillOf = m => (m.kind === "drift" ? (/Early/.test(m.label || "") ? "Early sign" : "Drifting") : PILL[m.kind] || String(m.label || "").replace(/^.*· /, ""));

// The Monday of the week `day` (YYYY-MM-DD) is in, as a civil day.
function weekStartOf(day) {
  const [y, m, d] = String(day).slice(0, 10).split("-").map(Number);
  const t = Date.UTC(y, m - 1, d);
  const dow = new Date(t).getUTCDay();   // 0 Sunday
  return new Date(t - ((dow + 6) % 7) * 86400000).toISOString().slice(0, 10);
}

// Every move on the deck, one per person, ranked (pure). `units` are the stored answer's units
// (for l12Cents); `owned` the ids she owns.
// TRUST-3 item 3 (fleet: "Ledger Recheck One occupied ranks 1, 2 and 3 at $2,686 each"): the five picks PEOPLE.
// `personOf` maps a record id to the person it is (records sharing an email are one person: an import that made four
// copies of one donor is one slot, not four). A person with several moves gets one slot, the first in deck order,
// and the other moves' reasons ride inside it (`also`).
// SCOPE-1 item 5 (waves 143 to 162: "The five are the walker's own portfolio, and the heading 'Ranked by the dollars at
// stake' never states that scope"). The heading says whose people the five are: hers (the Mine tab in Donors), hers
// and then the organization's, or the organization's. `mine` a Set of the Mine tab's ids.
function whose(five, mine) {
  const ids = r => [r.donorId, r.donor_id, ...(r.ids || [])].filter(Boolean);
  const own = (five || []).filter(r => mine && ids(r).some(id => mine.has(id))).length;
  const all = (five || []).length;
  for (const r of five || []) r.yours = !!(mine && ids(r).some(id => mine.has(id)));
  const heading = !all ? "" : own === all ? "Your people, ranked by the dollars at stake"
    : own ? "Your people first, then the organization's, ranked by the dollars at stake"
      : "The organization's people, ranked by the dollars at stake";
  return { heading, yours: own, headingSentence: `Your people are the ${MINE_WORDS}. ${own === all ? `All ${all}` : `${own} of these ${all}`} ${own === 1 ? "is" : "are"} yours.` };
}
const MINE_WORDS = "people on your Mine tab in Donors, everyone there assigned to you";

// FIX-91 item 1: `stakes` is what each move's own figure says today (fiveStake.js stakesFor), read for the whole deck before
// this ranks it, so nobody is passed over on a guess. Without it (a test of the ranking alone) the deck's own guess stands.
function rankMoves(deck, units = [], owned = new Set(), personOf = new Map(), stakes = null) {
  const byId = new Map();
  for (const u of units || []) for (const id of u.ids || []) byId.set(id, u);
  const seen = new Map(), out = [];
  const who = id => personOf.get(id) || id;
  let n = 0;
  for (const t of (deck && deck.tabs) || []) {
    for (const m of t.moves || []) {
      const lead = m.lead || (m.ids || [])[0];
      if (!lead) continue;
      const key = who(lead);
      if (seen.has(key)) {
        const slot = seen.get(key);
        if (m.what && m.what !== slot.m.what && !slot.also.includes(m.what)) slot.also.push(m.what);
        continue;
      }
      // FIX-67 item 3: the move's own money (shared/numbers/atStake.js): the ask, the gifts waiting for thanks, the year, or
      // for someone who lapsed the year up to their last gift.
      const guess = AT.stakeOf(m, byId.get(lead)), st = (stakes && stakes.get(stakeKey({ donorId: lead, figure: guess.figure }))) || guess;
      const slot = { lead, m, stakeCents: st.cents, figure: st.figure, planned: t.key === "planned" || m.kind === "planned",
        owned: (m.ids || [lead]).some(id => owned.has(id)), n: n++, also: [] };
      seen.set(key, slot);
      out.push(slot);
    }
  }
  // Who is drawn into the five: the people she owns first (the Owners card: "your five start with them"), each group by
  // dollars. The order the five are SHOWN in is atStake.byStake alone (view below), so her own $1,000 never sits above
  // somebody else's $26,175.
  out.sort((a, b) => (a.planned - b.planned) || (b.owned - a.owned) || (b.stakeCents - a.stakeCents) || (a.n - b.n));
  return out;
}

// FIX-91 item 1 · WHO HAS MORE AT STAKE THAN SOMEBODY IN THE FIVE AND IS NOT IN IT, WITH WHY. Pure. Two reasons, both kept on
// purpose: her own people come first, and the week's five do not change midweek. `rows`: everyone in this week's list, in any
// state; `mine`: the ids she owns; `five`: the rows shown ({ donorId, ids, stakeCents, planned }).
function outranked(ranked, rows, five, mine = new Set()) {
  const inWeek = new Set(rows.map(r => r.donor_id)), hers = r => (r.ids || [r.donorId]).some(id => mine.has(id));
  if (five.length < FIVE) return [];   // a place is open, and the next in comes on the page's own POST
  return ranked.filter(c => !c.planned && !inWeek.has(c.lead)).map(c => ({ c, less: five.filter(r => !r.planned && r.stakeCents < c.stakeCents) }))
    .filter(x => x.less.length).sort((a, b) => AT.byStake(a.c, b.c))
    .map(({ c, less }) => ({ donorId: c.lead, ids: c.m.ids || [c.lead], kind: c.m.kind, itemKey: c.m.itemKey, name: c.m.name, why: !c.owned && less.every(hers) ? "yours" : "week" }));
}
function outrankedWords(list) {
  const said = (why, but) => {
    const l = list.filter(x => x.why === why), names = l.slice(0, 2).map(x => x.name);
    if (!l.length) return "";
    if (l.length > 2) names.push(`${(l.length - 2).toLocaleString("en-US")} more`);
    return `${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]} ${l.length === 1 ? "has" : "have"} more at stake than somebody in the five, but ${but}`;
  };
  return [said("yours", "your own people come first."), said("week", "the five were chosen earlier this week and stay until Monday.")].filter(Boolean).join(" ");
}

// What a row keeps of the move (the snapshot it reads all week).
const snapshot = (c, tabKey) => ({
  id: c.m.id, kind: c.m.kind, itemKey: c.m.itemKey, tab: tabKey || c.m.tab, ids: c.m.ids || [c.lead], name: c.m.name, pill: pillOf(c.m),
  stakeCents: c.stakeCents, figure: c.figure, what: c.m.what || "", say: c.m.say || null, ask: c.m.ask || null,
  when: c.m.when || null, whenFrom: c.m.whenFrom || null, why: c.m.why || null,
  also: (c.also || []).slice(0, 4),   // TRUST-3: this person's other reasons, inside their one slot
});

const money = cents => "$" + Math.round((Number(cents) || 0) / 100).toLocaleString("en-US");
const figureWords = f => AT.WORDS[f] || AT.WORDS.year;

// What made an open row done this week, found at read: { words } or null.
function doneBy(row, { gifts, talks, outcomes }) {
  if (row.state === "done") return { words: row.outcome || "marked done" };
  const ids = (row.move && row.move.ids) || [row.donor_id];
  // FIX-91 item 1: a gift in is not a thank-you said. Somebody waiting for one stays until they are thanked, here and on the Call List.
  const g = row.move && row.move.kind === "thank" ? [] : ids.map(id => gifts.get(id)).filter(Boolean);
  if (g.length) return { words: `gave ${money(g.reduce((n, x) => n + x.cents, 0))}` };
  const t = talks.find(x => ids.includes(x.donor_id));
  if (t) return { words: t.type === "meeting" ? "met with them" : "called" };
  if (row.move && outcomes.has(`${row.move.kind}|${row.move.itemKey}`)) return { words: "marked done" };
  return null;
}

// HONEST-15 · WHAT A ROW SAYS TODAY. The five are stored on Monday; whether a person may be asked is not. A row's done
// first (doneBy, or its gift thanked since); then its move as today's deck has it; and when Monday's move has left the
// deck, the one that took its place. `drop`: Monday's move would ask somebody who may not be asked now, or raise a legacy
// conversation that is not due, and nothing took its place: the row goes, and the next person comes in.
const CONDITIONAL = new Set(["thank", "impact_note", "second_gift", "gave_before", "planned"]);
const { GIFT } = require("../../shared/numbers/money");
// FIX-313: a thank-you row's key ends in its gift id. A gift refunded in full or deleted left the list with nobody thanking them.
const giftOf = m => (m && m.kind === "thank" && String(m.itemKey || "").split(":").pop()) || null;
function rowToday(r, ev, { exact, byLead, held, deck, gone = new Set() }) {
  const kept = r.move || {}, hold = held.get(r.donor_id) || (kept.ids || []).map(id => held.get(id)).find(Boolean) || null;
  const by = ev ? doneBy(r, ev) : null;
  if (by) return { move: kept, by };
  if (kept.kind === "thank" && hold !== "thank" && !gone.has(giftOf(kept))) return { move: kept, by: { words: "thanked" } };
  const c = exact.get(`${r.donor_id}|${kept.kind}|${kept.itemKey}`);
  if (c) return { move: kept, c, by: null };
  if (TF.allowed(kept.kind, hold) && !CONDITIONAL.has(kept.kind)) return { move: kept, by: null };   // LEDGER-1: it keeps the words it was stored with
  const next = byLead.get(r.donor_id) || (kept.ids || []).map(id => byLead.get(id)).find(Boolean);
  return next ? { move: snapshot(next, tabOfMove(deck, next.m)), c: next, by: null } : { move: kept, by: null, drop: true };
}
const tabOfMove = (deck, m) => ((deck.tabs || []).find(t => (t.moves || []).includes(m)) || {}).key;

function mount(app, { query, run, wrap, requireAuth, checkWriteAccess, actor, deckFor, asOfFor }) {
  // NUMBERS-13 item 4: Reopen on the five and on the moves browser (server/insights/reopenMoves.js).
  require("./reopenMoves").mount(app, { query, run, wrap, requireAuth, checkWriteAccess, weekStartOf, asOfFor });
  // SCOPE-1 item 5: "yours" is the Mine tab in Donors, person for person (listPins.js mineIds, FIX-72's one definition).
  const own = async req => (await require("../donors/listPins").mineIds(req).catch(() => null))
    || new Set((await query(`SELECT id FROM donors WHERE org_id=? AND assigned_to=? AND deleted_at IS NULL AND erased_at IS NULL`, [req.user.orgId, req.user.userId])).map(r => r.id));
  const stored = (orgId, userId, weekOf) => query(`SELECT id, donor_id, rank, move, state, outcome, called_on::text AS called_on, replaced_by FROM home_week_five
      WHERE org_id=? AND user_id=? AND week_of=?
        AND NOT EXISTS (SELECT 1 FROM donors e WHERE e.id = home_week_five.donor_id AND e.org_id = home_week_five.org_id AND e.erased_at IS NOT NULL)   -- SAFE-7 item 5
      ORDER BY rank, created_at`, [orgId, userId, weekOf]);

  // TRUST-3 item 3: record id → the person it is. Records that share an email are one person; one read for the deck.
  async function personOf(orgId, deck) {
    const ids = [...new Set(((deck && deck.tabs) || []).flatMap(t => (t.moves || []).map(m => m.lead || (m.ids || [])[0])).filter(Boolean))];
    if (!ids.length) return new Map();
    // FIX-67 item 3: the rule is shared/numbers/onePerson.js, which the Thread reads too.
    const rows = await query(`SELECT id, email FROM donors WHERE org_id=? AND id = ANY(?) AND COALESCE(trim(email),'') <> ''`, [orgId, ids]);
    return new Map(rows.map(r => [r.id, require("../../shared/numbers/onePerson").personKey(r.id, r.email)]));
  }
  async function context(req) {
    const d = await deckFor(req);
    if (d.preparing) return { ...d, ranked: [] };
    const orgId = req.user.orgId, weekOf = weekStartOf(d.asOf);
    const unitOf = new Map((d.units || []).flatMap(u => (u.ids || []).map(id => [id, u])));
    const moves = ((d.deck && d.deck.tabs) || []).flatMap(t => (t.moves || []).map(m => ({ donorId: m.lead || (m.ids || [])[0], m }))).filter(x => x.donorId)
      .map(x => ({ donorId: x.donorId, figure: AT.stakeOf(x.m, unitOf.get(x.donorId)).figure }));
    // FIX-91 item 1: what is at stake first, then the pick. This week's rows are in the same read: their move may have left the deck.
    const [mine, persons, rows] = await Promise.all([own(req), personOf(orgId, d.deck), stored(orgId, req.user.userId, weekOf)]);
    const stakes = await stakesFor(query, orgId, [...moves, ...rows.map(r => ({ donorId: r.donor_id, figure: (r.move || {}).figure }))], d.asOf);
    return { ...d, ranked: rankMoves(d.deck, d.units, mine, persons, stakes), mine, weekOf, rows, stakes };
  }

  // What makes a person done this week, read once for a set of people (never a statement per person).
  async function evidence(orgId, ctx, ids) {
    const [gifts, talks, outs] = ids.length ? await Promise.all([
      GB.givingBetweenOf(query, orgId, { from: ctx.weekOf, to: ctx.asOf, today: ctx.asOf, donorIds: ids }),
      query(`SELECT donor_id, type FROM interactions WHERE org_id=? AND donor_id = ANY(?) AND type IN ('call','meeting') AND is_sample IS NOT TRUE
              AND LEFT(date,10) >= ? AND LEFT(date,10) <= ?`, [orgId, ids, ctx.weekOf, ctx.asOf]),
      query(`SELECT kind, item_key FROM insight_outcomes WHERE org_id=? AND state='done' AND created_at >= ?::date AND donor_ids && ?::text[]`, [orgId, ctx.weekOf, ids]),
    ]) : [new Map(), [], []];
    return { gifts, talks, outcomes: new Set(outs.map(o => `${o.kind}|${o.item_key}`)) };
  }
  // HONEST-15: today's deck and today's holds, for rowToday.
  async function lookOf(orgId, ctx, ids) {
    const asked = [...new Set((ctx.rows || []).map(r => giftOf(r.move)).filter(Boolean))];   // one read for the week's rows
    const counts = asked.length ? await query(`SELECT g.id FROM gifts g WHERE g.org_id=? AND g.id = ANY(?) AND ${GIFT("g")}`, [orgId, asked]) : [];
    const gone = new Set(asked);
    for (const g of counts) gone.delete(g.id);
    return { gone, deck: ctx.deck, exact: new Map(ctx.ranked.map(c => [`${c.lead}|${c.m.kind}|${c.m.itemKey}`, c])), byLead: new Map(ctx.ranked.map(c => [c.lead, c])),
      held: await require("../../shared/numbers/mayAsk").holdsFor(query, orgId, ids, ctx.asOf) };
  }
  // HOME-7 staging walk: the next in rank who is not already done this week (a gift in, a call logged, the
  // deck's Done). Bringing in someone already called sent them straight to the done strip, and Not now
  // left four people showing instead of five.
  const reachedIn = (c, ev) => !!doneBy({ state: "open", donor_id: c.lead, move: { ids: c.m.ids || [c.lead], kind: c.m.kind, itemKey: c.m.itemKey } }, ev);
  async function fresh(orgId, ctx, cands, n) {
    const look = cands.slice(0, Math.max(n * 6, 30));
    const ev = await evidence(orgId, ctx, [...new Set(look.flatMap(c => c.m.ids || [c.lead]))]);
    return Object.assign(look.filter(c => !reachedIn(c, ev)).slice(0, n), { ev });
  }

  // FIX-91 item 1 · THE ONE PICK. This week's rows (the ones kept on Monday, or the ones a first open would keep) as they
  // stand today: Home draws them, and the Call List starts with them (callList.js). Atlas's "who should I call" reads GET /home/five.
  async function pick(req, ctx, kept) {
    const orgId = req.user.orgId, preview = !kept.length;
    const start = preview ? await fresh(orgId, ctx, ctx.ranked, FIVE) : null;
    const rows = preview ? start.map((c, i) => asRow(ctx, c, i + 1)) : kept;
    const live = rows.filter(r => r.state === "open" || r.state === "done");
    const ids = [...new Set(live.flatMap(r => (r.move && r.move.ids) || [r.donor_id]))];
    // Whoever may outrank the five is in the same read, so nobody already reached this week is named as waiting.
    const over = ctx.ranked.filter(c => !c.planned && !rows.some(r => r.donor_id === c.lead)).sort(AT.byStake).slice(0, 30);
    const [read, look] = await Promise.all([preview ? start.ev : evidence(orgId, ctx, [...new Set([...ids, ...over.flatMap(c => c.m.ids || [c.lead])])]), lookOf(orgId, ctx, ids)]);
    const ev = preview ? null : read;
    const open = [], done = [];
    // LEDGER-1 item 4: the row keeps its place all week, but its words (what, say, ask, when) are read from
    // today's deck when the same move is still in it, so a gift's amount, fund or date is never a copy
    // stored on Monday. A move that has left the deck keeps the words it was stored with.
    // TRUST-3 item 3: rows stored before the five picked people (one person on several records, a row each) are
    // read as one slot: the first in rank keeps it, and the others' reasons are listed inside it.
    const pOf = await personOf(orgId, { tabs: [{ moves: live.map(r => ({ lead: r.donor_id })) }] });
    const slotOf = new Map();
    let unreplaced = 0;
    for (const r of live) {
      const { move: kept, c, by, drop } = rowToday(r, ev, look), now = c && c.m;
      if (drop) { if (r.replaced_by == null && r.id) unreplaced++; continue; }
      const m = now ? { ...kept, what: [now.what, now.noAsk].filter(Boolean).join(" "), say: now.say || null, ask: now.ask || null, when: now.when || null, whenFrom: now.whenFrom || null, why: now.why || null } : kept;
      const pk = pOf.get(r.donor_id) || r.donor_id, first = slotOf.get(pk);
      if (first) { if (m.what && m.what !== first.what && !first.also.includes(m.what)) first.also.push(m.what); continue; }
      const out = { id: r.id || null, donorId: r.donor_id, name: m.name, pill: m.pill, tab: m.tab, kind: m.kind, itemKey: m.itemKey, ids: m.ids,
        stakeCents: m.stakeCents, stakeWords: money(m.stakeCents), figure: m.figure, figureWords: figureWords(m.figure), rank: r.rank || 0,
        planned: m.tab === "planned" || m.kind === "planned",   // FIX-67 item 3: a sign, never money, so after every stake
        what: m.what, say: m.say, ask: m.ask, when: m.when, whenFrom: m.whenFrom, calledOn: r.called_on || null, state: r.state || "open",   // NUMBERS-13: a stored Done can be reopened
        also: [...((c && c.also) || kept.also || [])] };
      slotOf.set(pk, out);
      if (by) done.push({ ...out, outcome: by.words }); else open.push(out);
      if (by && r.state === "open" && r.replaced_by == null && r.id) unreplaced++;   // HONEST-8 item 6: a Done found at read, slot not yet taken
    }
    // HONEST-6 item 5: each stake is a figure source's value, so it opens its rows (server/insights/fiveStake.js).
    // FIX-67 item 3: the preview's too (it only reads), so the first look and the kept five show the same numbers in the
    // same order; then the five are shown largest stake first (atStake.byStake), whatever order they were stored in.
    const five = open.slice(0, FIVE);
    await putStakes([...five, ...done], ctx.stakes);
    five.sort(AT.byStake);
    return { preview, rows, live, open, done, five, unreplaced, higher: outrankedWords(outranked(over.filter(c => !reachedIn(c, read)), rows, five, ctx.mine)) };
  }

  // The rows Home draws: the open five (or fewer, when the deck ran out), the done strip, and how many more.
  async function view(req, ctx, kept) {
    const orgId = req.user.orgId, { preview, rows, live, open, done, five, unreplaced, higher } = await pick(req, ctx, kept);
    const total = ((ctx.deck && ctx.deck.tabs) || []).reduce((n, t) => n + (Number(t.count) || 0), 0);
    const inWeek = new Set(rows.map(r => r.donor_id));
    // FIX-89 item 5: the five, this week's done and set aside, the rest of the deck and whoever has no move add up to everybody.
    const idsIn = rs => rs.flatMap(r => (r.move && r.move.ids) || r.ids || [r.donor_id || r.donorId]);
    const account = await require("./fiveAccount").accountFor(query, orgId, { deck: ctx.deck, asOf: ctx.asOf, five: idsIn(five), done: idsIn(done), aside: idsIn(rows.filter(r => r.state !== "open" && r.state !== "done")) });
    const more = Math.max(0, total - live.length - rows.filter(r => r.state !== "open" && r.state !== "done" && ctx.ranked.some(c => c.lead === r.donor_id)).length);
    return {
      // HONEST-8 item 6: the five are the open five; a Done is replaced and listed under Done this week, counted on its own.
      asOf: ctx.asOf, weekOf: ctx.weekOf, preview, sentence: [SENTENCE, higher].filter(Boolean).join(" "), open: five, done, shown: Math.min(FIVE, open.length),
      ...whose(five, ctx.mine),   // SCOPE-1 item 5: whose people the five are, said in the heading
      counter: `${Math.min(FIVE, open.length)} to reach · ${done.length} done this week`,
      topUp: !preview && open.length < FIVE && unreplaced > 0 && ctx.ranked.some(c => !inWeek.has(c.lead)),
      allDone: open.length === 0 && done.length > 0,
      more, moreSentence: `${more.toLocaleString("en-US")} more ${more === 1 ? "person has" : "people have"} a next move in Keep, Grow, Major and Planned.`,
      restSentence: account.sentence, notCounted: account.notCounted, account: account.parts,
      left: ctx.ranked.filter(c => !inWeek.has(c.lead)).length,
      drift: ctx.deck && ctx.deck.drift ? { ...ctx.deck.drift, people: (ctx.deck.drift.people || []).slice(0, 10) } : { count: 0, people: [] },
      planned: await plannedOf(orgId, ctx),
    };
  }

  // HOME-7 item 3: Planned giving, the deck's own Planned tab (its count is the tab's), the top three
  // with their sign, and the people whose record holds a bequest (profile, Giving, Planned giving).
  async function plannedOf(orgId, ctx) {
    // MONEY-5 item 3: the card shows whenever a planned gift is on file (plannedOnFile.js, the rule the
    // profile's About and its Planned Giving card read), not only when the Planned tab has signs.
    const t = ((ctx.deck && ctx.deck.tabs) || []).find(x => x.key === "planned") || { count: 0, moves: [] };
    const po = await require("../majorGifts/plannedOnFile").plannedForOrg(query, orgId);
    if (!t.count && !po.people) return null;
    return { count: t.count || 0, definition: PLANNED_SENTENCE, bequests: po.bequests, bequestSource: po.bequestSource,
      onFile: po.people, onFileSource: po.source, onFileSentence: po.sentence,
      top: (t.moves || []).slice(0, 3).map(m => ({ donorId: m.lead, name: m.name, sign: String(m.what || "").replace(/^Signals: /, "").replace(/\.\s*\$[\d,]+ given in all\.$/, "") })) };
  }

  const tabOf = (deck, m) => ((deck.tabs || []).find(t => (t.moves || []).includes(m)) || {}).key;
  const asRow = (ctx, c, rank) => ({ id: null, donor_id: c.lead, rank, move: snapshot(c, tabOf(ctx.deck, c.m)), state: "open", outcome: null, called_on: null });
  async function insert(req, ctx, cands, from) {
    const a = actor(req);
    let rank = from;
    for (const c of cands) {
      await run(`INSERT INTO home_week_five (id, org_id, user_id, week_of, donor_id, rank, move, state, created_by, created_by_name)
                 VALUES (?,?,?,?,?,?,?::jsonb,'open',?,?) ON CONFLICT (org_id, user_id, week_of, donor_id) DO NOTHING`,
        [newId("wf"), req.user.orgId, req.user.userId, ctx.weekOf, c.lead, rank++, JSON.stringify(snapshot(c, tabOf(ctx.deck, c.m))), a.id, a.name]);
    }
  }

  app.get("/home/five", requireAuth, wrap(async (req, res) => {
    const ctx = await context(req);
    // FIX-80 item 4: while Insights are rebuilt (an erasure deletes them) Drift is not known, so it has no
    // number, never 0: "Drift 0" and "Nobody is past their own giving rhythm" were said all morning on staging.
    if (ctx.preparing) return res.json({ preparing: true, sentence: SENTENCE, open: [], done: [], more: 0, drift: { preparing: true, count: null, people: [], sentence: DRIFT_PREPARING } });
    res.json(await view(req, ctx, ctx.rows));
  }));

  app.post("/home/five/start", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const ctx = await context(req);
    if (ctx.preparing) return res.json({ preparing: true, open: [], done: [] });
    const have = ctx.rows;
    if (!have.length) await insert(req, ctx, await fresh(req.user.orgId, ctx, ctx.ranked, FIVE), 1);
    else {
      // HONEST-8 item 6 (fleet: "This week's five holds 6 names after a Done while the counter reads '2 of 5 done'"): Done
      // replaces the person, and so does a Done found at read (a gift in, a call logged), whose slot nobody had taken: the
      // five stays five. A GET writes nothing, so the page's POST on open brings them in, once (replaced_by).
      const openRows = have.filter(r => r.state === "open" && r.replaced_by == null);
      const ids = [...new Set(openRows.flatMap(r => (r.move && r.move.ids) || [r.donor_id]))];
      const [ev, look] = openRows.length ? await Promise.all([evidence(req.user.orgId, ctx, ids), lookOf(req.user.orgId, ctx, ids)]) : [];
      for (const r of openRows) { const t = rowToday(r, ev, look); if (t.by || t.drop) await bringNext(req, ctx, r); }
    }
    res.setHeader("X-Steward-Changed", "none");   // keeping the week's five changes nothing any screen shows (FRESH-4 re-reads nothing)
    res.json(await view(req, ctx, await stored(req.user.orgId, req.user.userId, ctx.weekOf)));
  }));

  // HONEST-15: the move she saw on the row (a row whose Monday move gave way says today's), so Done and Doesn't fit are about it.
  const shown = (req, r) => (req.body && PILL[req.body.kind] && req.body.itemKey ? { ...r.move, kind: req.body.kind, itemKey: String(req.body.itemKey) } : r.move);
  async function rowOf(req) {
    const [r] = await query(`SELECT id, donor_id, week_of::text AS week_of, move, state FROM home_week_five WHERE id=? AND org_id=? AND user_id=?`,
      [req.params.id, req.user.orgId, req.user.userId]);
    return r ? { ...r, move: shown(req, r) } : null;
  }

  // One out, one in: the next in rank not yet in this week's list (in any state) and not already done this week.
  // Not now, Doesn't fit and Done each call it once for the row they took out.
  async function bringNext(req, ctx, r) {
    const rows = await stored(req.user.orgId, req.user.userId, ctx.weekOf);
    const inWeek = new Set(rows.map(x => x.donor_id));
    const [next] = await fresh(req.user.orgId, ctx, ctx.ranked.filter(c => !inWeek.has(c.lead)), 1);
    if (next) await insert(req, ctx, [next], Math.max(0, ...rows.map(x => x.rank)) + 1);
    // NUMBERS-13 item 4: who came in for her ('' when nobody did), so Reopen takes exactly them back out.
    await run(`UPDATE home_week_five SET replaced_by=COALESCE((SELECT n.id FROM home_week_five n WHERE n.org_id=? AND n.user_id=? AND n.week_of=?::date AND n.donor_id=?), '')
                WHERE id=? AND org_id=?`, [req.user.orgId, req.user.userId, ctx.weekOf, next ? next.lead : "", r.id, req.user.orgId]);
  }

  app.post("/home/five/:id/skip", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const why = req.body && req.body.why === "not_fit" ? "not_fit" : "not_now";
    const r = await rowOf(req);
    if (!r) return res.status(404).json({ error: "not_found", sentence: "That person is not in your five this week." });
    const ctx = await context(req);
    await run(`UPDATE home_week_five SET state=?, state_at=NOW() WHERE id=? AND org_id=? AND state='open'`, [why, r.id, req.user.orgId]);
    if (why === "not_fit" && r.move && r.move.kind && r.move.itemKey) {
      // Doesn't fit is the deck's Doesn't fit: the move leaves the deck too (insight_outcomes, as POST /insights/outcome writes it).
      const a = actor(req), oid = newId("io");
      await run(`INSERT INTO insight_outcomes (id, org_id, kind, item_key, donor_ids, state, until, reason, created_by, created_by_name) VALUES (?,?,?,?,?,'dismissed',NULL,?,?,?)`,
        [oid, req.user.orgId, String(r.move.kind).slice(0, 40), String(r.move.itemKey).slice(0, 300), r.move.ids || [r.donor_id],
         req.body && req.body.reason ? String(req.body.reason).slice(0, 500) : "Doesn't fit (this week's five)", a.id, a.name]);
      await run(`UPDATE home_week_five SET outcome_id=? WHERE id=? AND org_id=?`, [oid, r.id, req.user.orgId]);   // NUMBERS-13 item 4: Reopen removes this row
    }
    await bringNext(req, ctx, r);
    res.json({ ...(await view(req, ctx, await stored(req.user.orgId, req.user.userId, ctx.weekOf))), undo: { id: r.id, sentence: why === "not_fit" ? "Set aside: doesn't fit." : "Set aside for this week." } });
  }));

  app.post("/home/five/:id/done", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const r = await rowOf(req);
    if (!r) return res.status(404).json({ error: "not_found", sentence: "That person is not in your five this week." });
    if (r.state !== "open") return res.status(409).json({ error: "not_open", sentence: "That move is already handled this week. Reopen puts it back." });   // a second Done brings nobody in
    await run(`UPDATE home_week_five SET state='done', state_at=NOW(), outcome=COALESCE(outcome, 'marked done') WHERE id=? AND org_id=?`, [r.id, req.user.orgId]);
    if (r.move && r.move.kind && r.move.itemKey) {
      const a = actor(req), oid = newId("io");
      await run(`INSERT INTO insight_outcomes (id, org_id, kind, item_key, donor_ids, state, until, reason, created_by, created_by_name) VALUES (?,?,?,?,?,'done',NULL,NULL,?,?)`,
        [oid, req.user.orgId, String(r.move.kind).slice(0, 40), String(r.move.itemKey).slice(0, 300), r.move.ids || [r.donor_id], a.id, a.name]);
      await run(`UPDATE home_week_five SET outcome_id=? WHERE id=? AND org_id=?`, [oid, r.id, req.user.orgId]);   // NUMBERS-13 item 4
    }
    const ctx = await context(req);
    await bringNext(req, ctx, r);   // HONEST-7 item 5
    res.json({ ...(await view(req, ctx, await stored(req.user.orgId, req.user.userId, ctx.weekOf))), undo: { id: r.id, sentence: "Marked done." } });
  }));

  app.post("/home/five/:id/called", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const r = await rowOf(req);
    if (!r) return res.status(404).json({ error: "not_found", sentence: "That person is not in your five this week." });
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body && req.body.due || "")) ? req.body.due : null;
    await run(`UPDATE home_week_five SET called_on=COALESCE(?::date, CURRENT_DATE) WHERE id=? AND org_id=?`, [day, r.id, req.user.orgId]);
    res.json({ ok: true });
  }));
  return { context, evidence, pick };   // FIX-89 item 1, FIX-91 item 1: the Call List reads the same deck, ranking, "already reached" and pick
}

module.exports = { mount, rankMoves, outranked, outrankedWords, rowToday, weekStartOf, doneBy, SENTENCE, PLANNED_SENTENCE, FIVE };
