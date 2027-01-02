// server/atlas/agent/whyPerson.js · AGENT-6. WHY ONE PERSON GIVES LESS, OR WHY ONE GIFT, SAID BY CODE.
//
// Any "why" about a person or a gift is worded here, never by the model: what they gave in this stretch and the one before
// it, each gift with its amount and day, and that Steward can't see the reason. Who is meant is read from her own words
// against the Donors list, asked as her. The model's look-ups settle it only when she named nobody ("why did she stop?").
"use strict";
const { runTool } = require("./tools");
const L = require("./look");
const { usd, day, addDays, qs } = require("./words");
const { toCents } = require("../../money/cents");
const { isMoney, isGift, sumCents } = require("../../../shared/numbers/money");

const CANNOT = "Steward can't see why; here's what changed.";
const WHY = /\b(?:why|how come|(?:what|which|for what|the|any) reasons?|what(?:'s| is| was) behind|what (?:made|caused|explains|led))\b/i;
const MAX = 3, CHOICES = 4;   // people answered at once, so the line fits whole (logAction keeps 1,200 characters); more, and she is asked which

// Words that are never a name on their own. A person called Grant or June still counts when another of their names is said.
const PLAIN_WORDS = new Set(("why how come what which reason reasons for the any behind made caused explains led did does do is are was were has have had been be isn't isnt hasnt didnt doesnt "
  + "not no never and but or so then than that this these those there with without from into over under about after before since until when while her his him she he they them their our we us you your its "
  + "giving give gives given gave gift gifts donation donations donate donates donated donating donor donors money amount check pledge pledges paid pay total monthly month months week weeks year years fiscal quarter today now lately recently anymore "
  + "stop stops stopped stopping quit leave left lapse lapsed drop dropped dropping down less lower fewer smaller small fall fell change changed more higher bigger larger large increase increased decrease decreased "
  + "much many last late early first second again still only just all some one two three family household person people call email refund refunded refunding cancel cancelled canceled skip skipped miss missed tell show explain know "
  + "grant will may mark bill hope art rose faith grace june april august summer church foundation fund club group company inc llc trust school center society association community bank "
  + "january february march july september october november december sunday monday tuesday wednesday thursday friday saturday steward atlas long young love rich good great new old big best").split(" "));
PLAIN_WORDS.add("cheque");   // typed by some, never shown
const flat = s => String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[‘’]/g, "'");
const nameWords = s => flat(s).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

// The words of the question that could name someone: { word, forms, capital, family }.
function nameTokens(text) {
  const t = flat(text), out = [], re = /[A-Za-z][A-Za-z'-]*/g;
  for (let m; (m = re.exec(t));) {
    const owns = /'s$|s'$/i.test(m[0]), raw = m[0].replace(/'s$/i, "").replace(/'+$/, "");
    const before = t.slice(0, m.index), after = t.slice(m.index + m[0].length);
    // A place, or the name of a fund, a campaign or a set of people, is not a person.
    if (/\b(?:in|at|near|around|(?:donors|people|givers|supporters) (?:from|of))\s+(?:the\s+)?$/i.test(before) || /^\s+(?:[A-Z][a-z]+\s+)?(?:donors|people|givers|supporters|members|volunteers|[Cc]ounty|[Ff]und|[Cc]ampaign|[Aa]ppeal|[Ee]vent|[Gg]ala|[Pp]age)\b/.test(after)) continue;
    for (const part of raw.split(/-/)) {
      const w = part.toLowerCase().replace(/[^a-z]/g, "");
      if (w.length < 2) continue;
      const forms = [w, ...(w.endsWith("s") ? [w.slice(0, -1)] : []), ...(/(?:s|x|z|ch|sh)es$/.test(w) ? [w.slice(0, -2)] : [])].filter(x => x.length > 1);
      out.push({ word: w, forms, weak: PLAIN_WORDS.has(w), capital: /^[A-Z]/.test(part) && before.trim() !== "", family: !owns && forms.length > 1 });
    }
  }
  return out;
}
// Of these people, the ones the words name: [{ person, key (which words), plural }]. Someone matched by fewer of the same
// words than another is not who was meant ("Marguerite Whitlock" is not Desmond Whitlock).
function namedIn(people, tokens) {
  const all = people.map(p => {
    const words = new Set(nameWords(p.name)), hit = tokens.filter(t => t.forms.some(f => words.has(f)));
    return { person: p, strong: hit.filter(t => !t.weak), words: new Set(hit.map(t => t.word)), plural: hit.some(t => t.family && !words.has(t.word)) };
  }).filter(x => x.strong.length);
  const capital = all.filter(x => x.strong.some(t => t.capital)), from = capital.length ? capital : all;
  const inside = (a, b) => a.size < b.size && [...a].every(w => b.has(w));
  return from.filter(x => !from.some(y => inside(x.words, y.words))).map(x => ({ person: x.person, key: [...x.words].sort().join(" "), plural: x.plural }));
}

const amountsIn = text => [...new Set((String(text).match(/\$\s?[\d,]+(?:\.\d{1,2})?/g) || []).map(a => toCents(a.replace(/[$,\s]/g, ""))).filter(c => c > 0))];
const find = (value, ctx) => runTool("find_people", { filters: [{ field: "name", op: "contains", value }], purpose: "look", only_last_list: false, sort: "lifetime", direction: "desc", limit: 50 }, ctx);

// Who the question is about: { people } (cards), { which: [cards] } when a name fits several, { lost: true } for a gift
// nobody can be told from, or null when it is about no one person.
async function subjects(text, { ctx, reply, trace, onPage }) {
  const tokens = nameTokens(text), words = [...new Set(tokens.filter(t => !t.weak).flatMap(t => t.forms).filter(w => w.length > 2))].slice(0, 10);
  const found = new Map();
  for (const r of await Promise.all(words.map(w => find(w, ctx)))) for (const p of r.people || []) found.set(p.donorId, p);
  const named = namedIn([...found.values()], tokens);
  if (named.length) {
    const family = /\b(?:family|household)\b/i.test(text);
    // One set of words that fits people of different names, and not a family: she is asked, never guessed for.
    const unsure = named.filter(x => !x.plural && !family && named.some(y => y.key === x.key && flat(y.person.name).toLowerCase() !== flat(x.person.name).toLowerCase()));
    if (unsure.length) return { which: unsure.map(x => x.person) };
    return named.length > MAX ? { which: named.map(x => x.person) } : { people: named.map(x => x.person) };
  }
  const oneGift = /\b(?:gift|donation|check|cheque)\b/i.test(text), cents = oneGift ? amountsIn(text) : [];
  if (cents.length && !L.closed(ctx)) {
    const r = await ctx.get(`/figures/gifts/rows?${qs({ from: "1900-01-01", to: ctx.today, min: String(cents[0]), max: String(cents[0]), pageSize: 50 })}`);
    const ids = r.status < 300 ? [...new Set(r.body.rows.map(x => x.donorId).filter(Boolean))] : [];
    if (ids.length) { const cards = (await Promise.all(ids.slice(0, CHOICES).map(id => cardOf(id, ctx)))).filter(Boolean); if (cards.length) return ids.length > 1 ? { which: cards } : { people: cards }; }
  }
  const pointed = /\b(?:she|he|her|him|his|hers|they|them|their|it|(?:this|that) (?:donor|person|family|household|gift|donation|check|cheque))\b/i.test(text) || /^\W*(?:and |but |so |ok(?:ay)? )?(?:why|how come)(?: not| is that| was that| so)?\W*$/i.test(text) || cents.length > 0;
  if (!pointed) return null;
  const looked = (trace || []).filter(t => t.tool).map(t => (t.tool === "person" ? t.input.id : t.tool === "gifts" ? t.input.person_id : null)).filter(Boolean);
  const shown = (reply && reply.person_ids) || [];
  const ids = [...new Set(looked.length ? looked : shown.length && shown.length <= MAX ? shown : onPage ? [onPage.id] : [])];
  const cards = ids.length <= MAX ? (await Promise.all(ids.map(id => cardOf(id, ctx)))).filter(Boolean) : [];
  if (cards.length) return { people: cards };
  return oneGift ? { lost: true } : null;
}
const cardOf = async (id, ctx) => { const r = await runTool("person", { id }, ctx); return (r.people || [])[0] || null; };

// The stretch she means and the same days a year before: this fiscal year so far, unless she says another year.
async function spans(text, ctx) {
  const E = require("../../ai/askEngine"), C = await import("../../../shared/askCatalog.js");
  const actx = ctx.ask || (ctx.ask = await E.askContext(ctx.orgId));
  const said = flat(text).replace(/\b(?:than|from|over|on|since|after|compared (?:to|with)|vs\.?|versus)\s+(?:in\s+|during\s+)?(?:last (?:fiscal )?year|20\d\d)\b/gi, " ");
  const y = (said.match(/\b(20\d\d)\b/) || [])[1], now = C.resolvePeriod({ kind: "this_year" }, actx);
  const asked = y && `${y}-01-01` <= ctx.today && !/\$[\d,]*20\d\d/.test(said) ? { kind: "year", year: Number(y) } : /\blast (?:fiscal )?year\b/i.test(said) && !/\bthis (?:fiscal )?year\b/i.test(said) ? { kind: "last_year" } : null;
  const cur = asked ? C.resolvePeriod(asked, actx) : now, prev = C.resolveCompare("last_year", cur);
  return { from: cur.from, to: cur.to, prevFrom: prev.from, prevTo: prev.to };
}

// Every gift and refund of theirs to today, the newest first: from the figure's own rows, or from their record for someone
// who sees only the people assigned to them.
async function rowsOf(id, ctx) {
  if (!L.closed(ctx)) {
    const out = [], row = (x, more) => ({ id: x.id, cents: toCents(x.amount), on: String(x.date).slice(0, 10), counted: true, ...more });
    for (let page = 1, of = 1; page <= of; page++) {
      const r = await ctx.get(`/figures/gifts/rows?${qs({ from: "1900-01-01", to: ctx.today, donor: id, pageSize: 200, page })}`);
      if (r.status >= 300) return null;
      of = Math.ceil((r.body.totalRows || 0) / 200);
      // A gift, each refund under it, and (once) the rows that count as no gift: one refunded in full, with its refund.
      for (const g of r.body.rows) out.push(row(g), ...(g.refunds || []).map(x => row(x, { counted: false, refundOf: g.id })));
      if (page === 1) out.push(...((r.body.notCounted || {}).rows || []).map(x => row(x, { counted: false })));
    }
    return out;
  }
  const r = await ctx.get(`/donors/${encodeURIComponent(id)}`);
  if (r.status >= 300 || !r.body || !Array.isArray(r.body.gifts)) return null;
  return r.body.gifts.filter(g => isMoney(g) && g.date && String(g.date).slice(0, 10) <= ctx.today).map(g => ({ id: g.id, cents: toCents(g.amount), on: String(g.date).slice(0, 10), refundOf: g.refund_of || null, lost: g.dispute_loss === true, counted: isGift(g) }));
}
const within = (rows, from, to) => rows.filter(r => r.on >= from && r.on <= to);
const saidGift = r => `${usd(Math.abs(r.cents))} ${r.cents < 0 ? (r.lost ? "taken back by the bank " : "refunded ") : ""}on ${day(r.on)}`;
const listed = (rows, n) => `${rows.slice(0, n).map(saidGift).join("; ")}${rows.length > n ? `; and ${rows.length - n} more` : ""}`;

// One person's part of the answer: { text, refs }, or null when their gifts couldn't be read.
async function changeOf(p, s, text, ctx, n) {
  const list = r => listed(r, n);
  const ids = p.recordIds && p.recordIds.length ? p.recordIds : [p.donorId];
  const each = await Promise.all(ids.map(id => rowsOf(id, ctx)));
  if (each.some(r => !r)) return null;
  const rows = each.flat().sort((a, b) => (a.on < b.on ? 1 : -1)), now = within(rows, s.from, s.to), then = within(rows, s.prevFrom, s.prevTo);
  const a = sumCents(now), b = sumCents(then), refs = [];
  if (!L.closed(ctx)) {
    for (const [i, id] of ids.entries()) {
      const who = ids.length > 1 ? `${p.name}, record ${i + 1}` : p.name;
      const f = await Promise.all([L.sourceFigure(ctx, "gifts", { donor: id, from: s.from, to: s.to }, "money", `${who} gave`), L.sourceFigure(ctx, "gifts", { donor: id, from: s.prevFrom, to: s.prevTo }, "money", `${who} gave`),
        L.sourceFigure(ctx, "giving-difference", { ...s, donor: id }, "money", `${who}, the difference`)]);
      // The rows said and the figures drawn are one read. If they ever differ, neither is said.
      if (f.some(x => !x) || f[0].raw.cents !== sumCents(within(each[i], s.from, s.to)) || f[1].raw.cents !== sumCents(within(each[i], s.prevFrom, s.prevTo))) return null;
      refs.push(...f.map(x => x.fig.ref));
    }
  }
  const w1 = `from ${day(s.from)} to ${day(s.to)}`, w0 = `from ${day(s.prevFrom)} to ${day(s.prevTo)}`, gave = (c, r) => (r.length ? usd(c) : "nothing");
  const out = [!now.length && !then.length ? `${p.name} gave nothing ${w1}, and nothing ${w0}.`
    : `${p.name} gave ${gave(a, now)} ${w1}, against ${gave(b, then)} ${w0}: ${a === b ? "the same amount" : `${usd(Math.abs(a - b))} ${a < b ? "less" : "more"}`}.`];
  if (now.length) out.push(`Gifts this time: ${list(now)}.`);
  if (then.length) out.push(`Gifts the year before: ${list(then)}.`);
  const rest = s.to === ctx.today ? within(rows, addDays(s.prevTo, 1), addDays(s.from, -1)) : [];
  if (rest.length) out.push(`Between the two: ${list(rest)}.`);
  const said = new Set([...now.slice(0, n), ...then.slice(0, n), ...rest.slice(0, n)].map(r => r.id)), newest = rows.find(r => r.counted);
  if (!now.length) out.push(!newest ? "There is no gift on file." : said.has(newest.id) ? "" : `The latest gift on file: ${saidGift(newest)}.`);
  // The gift she named by its amount, and any refund of it, wherever it falls.
  const cents = amountsIn(text), gift = cents.length ? rows.filter(r => cents.includes(r.cents)) : [], back = rows.filter(r => r.cents < 0 && gift.some(g => (r.refundOf ? g.id === r.refundOf : g.cents === -r.cents)));
  const extra = [...gift, ...back].filter(r => !said.has(r.id));
  if (extra.length) out.push(`The gift you named: ${list(extra)}.`);
  if ((p.marks || []).length) out.push(`${p.name} is marked ${p.marks.join(" and ")}.`);
  return { text: out.filter(Boolean).join(" "), refs };
}

// Someone she names as giving, stopping or leaving, whom the Donors list, asked as her, does not have. Whether there is no
// such person or they are not hers to see, the words are the same. A fund, campaign or event by that name is not a person.
const GIVES = "stop|stopped|quit|leave|left|lapse|lapsed|give|gives|giving|given|gave|been|donate|donates|donating|donated|pledge|pledged|drop|dropped|decrease|decreased|reduce|reduced|increase|increased|cancel|canceled|cancelled|skip|skipped|not|no";
const NAMED = new RegExp(`\\b(?:[Ww]hy|[Hh]ow come)\\s+(?:(?:did|didn't|has|hasn't|have|haven't|had|is|isn't|are|aren't|was|wasn't|does|doesn't|do|don't)\\s+)?((?:[A-Z][\\w.&-]*\\s+){1,5})(?:${GIVES})\\b`);
async function nobody(text, ctx) {
  const m = NAMED.exec(flat(text)), name = m && m[1].trim();
  if (!name || !nameTokens(`about ${name}`).some(t => !t.weak)) return null;
  const actx = ctx.ask || (ctx.ask = await require("../../ai/askEngine").askContext(ctx.orgId)), low = name.toLowerCase();
  return [...(actx.funds || []), ...(actx.campaigns || []), ...(actx.events || [])].some(x => flat(x.name).toLowerCase().includes(low)) ? null : name;
}

// The reply to show for a why about a person or a gift, or null when the question is not one.
async function whyPerson(text, o) {
  if (!WHY.test(flat(text))) return null;
  const { ctx, reply } = o, who = await subjects(text, o);
  const blank = { sentence: "", question: null, person_ids: [], figure_refs: [], next_step: null };
  if (!who) {
    const name = reply && await nobody(text, ctx);
    if (name) return { ...blank, sentence: `Steward can't see why, and finds nobody named ${name} among the people you can open.` };
    // A why answered with nothing looked up is the model's own guess. A question back to her is not an answer.
    const asks = reply && reply.question && String(reply.question.ask || "").trim();
    return reply && !asks && !(o.trace || []).some(t => t.tool) ? { ...blank, sentence: `Steward can't see why. Ask about a person, a gift or a year, and Atlas can show what changed.` } : null;
  }
  if (who.which) {
    const names = [...new Map(who.which.map(p => [flat(p.name).toLowerCase(), p.name])).values()];
    if (names.length > 1) return { ...blank, question: { ask: names.length > CHOICES ? `${names.length} people on file fit that. Which one do you mean? These have given the most.` : "More than one person on file fits that. Which one do you mean?",
      choices: names.slice(0, CHOICES).map(n => ({ label: n, ask: `Why did ${n}'s giving change?` })) } };
    who.people = who.which.slice(0, MAX);
  }
  if (who.lost) return { ...blank, sentence: "Steward can't see why, and can't tell which gift is meant. Name the person, and Atlas can show what changed in their giving." };
  const s = await spans(text, ctx), parts = await Promise.all(who.people.map(p => changeOf(p, s, text, ctx, [5, 5, 3, 2][who.people.length])));
  if (parts.some(p => !p)) return { ...blank, sentence: "Steward can't see why, and their gifts couldn't be read just now.", person_ids: putIn(ctx, who.people) };
  const ids = putIn(ctx, who.people), step = reply && reply.next_step;
  return { ...blank, sentence: `${CANNOT} ${parts.map(p => p.text).join(" ")}`, person_ids: ids, figure_refs: parts.flatMap(p => p.refs),
    next_step: step ? { ...step, about: "", person_ids: (step.person_ids || []).filter(id => ids.includes(id)) } : null };   // `about` is the model's words: a cause could be in it
}
const putIn = (ctx, people) => people.map(p => { if (!ctx.people.has(p.donorId)) ctx.people.set(p.donorId, p); return p.donorId; });

module.exports = { whyPerson, nameTokens, namedIn, asksAnyWhy: t => WHY.test(flat(t)), CANNOT };
