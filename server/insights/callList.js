// server/insights/callList.js · FIX-89 item 1. THE CALL LIST: STEWARD PICKS THE PEOPLE, THE ORDER AND EVERY FACT.
//
// Fleet, 24 Dec: "Last gift $325, 1d ago" beside "First gift $325, 296d ago", names in ** marks, 10 of 12 people. The page
// sent the model everybody's notes with "1d since contact, $325 last gift" and printed what came back. Now:
//
//   who       the moves on the deck, one per person, as Home's five (weekFive.js rankMoves), so nobody who has died, asked
//             not to be contacted, or is still waiting for a thank-you is asked. Do not call is left off, and said.
//   order     FIX-91 item 1: Home's five first, as Home shows them (weekFive.js pick), then the deck in the order Home draws
//             the next person from. When the two differ, the sentence says who and why.
//   facts     last gift (lastGift.js), last contact (meetings.js lastContactsFor, the profile's Contact tile), phone.
//   words     the move's own reason. A model may add one sentence a row, and only words: it is given the row's facts, never a
//             note, a phone number or anybody who is not on the list, and a sentence that holds a figure, a date, a mark or
//             a name that is not theirs is dropped for the template's (sentenceOk). The facts are drawn beside it.
//
//   GET  /insights/call-list         the list; reads, never writes, and asks no model
//   POST /insights/call-list/words   the model's sentences for the same list, checked; {} when AI is off or fails
"use strict";
const FA = require("./fiveAccount");

const SHOWN = 25;
const n0 = n => Number(n || 0).toLocaleString("en-US");
const TEMPLATE = {
  thank: "Say thank you first, and ask for nothing on this call.", impact_note: "Tell them what their gift did.", pledges: "Ask how their pledge is coming along.",
  second_gift: "Welcome them, and ask what made them give.", gave_before: "Say they are missed, and ask how they are.", lapsing: "Say they are missed, and ask how they are.",
  drift: "Ask how they are, and what they would like to hear about.", major_slipping: "Pick up the conversation about their gift.", planned: "Ask what the work means to them.",
  upgraded: "Thank them for giving more, and ask what moved them to.", came_no_gift: "Thank them for coming, and ask what they thought.", sponsors: "Ask about sponsoring again.",
};
const templateFor = kind => TEMPLATE[kind] || "Ask how they are, and tell them what is new.";

// May this sentence from a model be shown on this person's row? Pure. Figures, dates and how long ago are drawn beside it
// from the record, so a sentence that holds any of them is not checked for being right: it is not shown.
const MONTH = /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|mon|tues|wednes|thurs|fri|satur|sun)(?:day)?\b/i;
const MAY = /\bMay\b/;
const COUNTED = /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozens?|hundreds?|thousands?|millions?|first|second|third|twice|once|yesterday|today|ago|days?|weeks?|months?|years?|recent(?:ly)?|last|largest|biggest)\b/i;
const MARKS = /[*_#`<>[\]{}|\u2014\u2013]/;
async function sentenceOk(text, row) {
  const s = String(text || "").trim();
  if (!s || s.length > 200 || /\n/.test(s) || MARKS.test(s) || /[\d$%]/.test(s) || MONTH.test(s) || MAY.test(s) || COUNTED.test(s)) return null;
  const G = await import("../../shared/suggestionGuard.js");
  const f = G.factsIn(s), theirs = new Set(`${row.name} ${row.reason}`.toLowerCase().split(/[^a-z0-9]+/));
  const known = w => String(w).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).every(t => theirs.has(t));
  return f.numbers.length || f.capacity.length || !f.names.every(known) || !f.acronyms.every(known) || !f.claims.every(known) ? null : s;
}

const LINES_TOOL = { name: "call_lines", description: "One sentence for each row.", strict: true,
  input_schema: { type: "object", additionalProperties: false, required: ["lines"], properties: { lines: { type: "array",
    items: { type: "object", additionalProperties: false, required: ["row", "sentence"], properties: { row: { type: "integer" }, sentence: { type: "string" } } } } } } };

function mount(app, { query, wrap, requireAuth, context, evidence, pick, doneBy, anthropicFor, recordAiFallback, aiGate, AGENT_MODEL }) {
  async function listOf(req) {
    const orgId = req.user.orgId, ctx = await context(req);
    if (ctx.preparing) return { preparing: true, sentence: "Insights are being prepared. The list shows once they are in.", rows: [] };
    const idsOf = c => c.m.ids && c.m.ids.length ? c.m.ids : [c.lead];
    const all = [...new Set(ctx.ranked.flatMap(idsOf))];
    // FIX-91 item 1: Home's five are this list's first five, in Home's order, then whoever Home would bring in next.
    const home = await pick(req, ctx, ctx.rows);
    const homeIds = home.five.map(r => r.donorId), leadOf = r => r.donor_id || r.donorId;
    const [ev, people] = await Promise.all([evidence(orgId, ctx, all),
      require("../../shared/numbers/everyone").mayCall(query, orgId, [...new Set([...all, ...homeIds])])]);
    const by = new Map(people.map(p => [p.id, p]));
    // Who has been reached this week, as Home's five reads it (weekFive.js doneBy).
    const reached = c => !!doneBy({ state: "open", donor_id: c.lead, move: { ids: idsOf(c), kind: c.m.kind, itemKey: c.m.itemKey } }, ev);
    // Home's five first, as Home shows them; then the deck in the order Home draws from (weekFive.js rankMoves), less whoever
    // she has already reached or set aside this week.
    const inWeek = new Set(home.rows.map(leadOf)), out = r => r.state !== "open" && r.state !== "done";
    const five = home.five.map(r => ({ lead: r.donorId, home: true, m: { ids: r.ids, kind: r.kind, itemKey: r.itemKey, label: r.pill, what: r.what } }));
    const setAside = home.rows.filter(out).map(r => (r.move && r.move.ids) || [leadOf(r)]).flat();
    const done = home.done.flatMap(r => r.ids || [r.donorId]), noCall = [], on = [];
    for (const c of [...five, ...ctx.ranked.filter(x => !inWeek.has(x.lead))]) {
      if (!by.has(c.lead)) continue;
      if (!c.home && reached(c)) done.push(...idsOf(c)); else (by.get(c.lead).do_not_call ? noCall : on).push(c);
    }
    const shown = on.slice(0, SHOWN), leads = shown.map(c => c.lead);
    const [gifts, talks, DD, account] = await Promise.all([
      require("../../shared/numbers/lastGift").lastGifts(query, orgId, leads), require("../donors/meetings").lastContactsFor(orgId, leads), import("../../shared/displayDate.js"),
      FA.accountFor(query, orgId, { deck: ctx.deck, asOf: ctx.asOf, five: shown.flatMap(idsOf), done, aside: setAside, noCall: noCall.flatMap(idsOf) })]);
    const rows = shown.map((c, i) => {
      const p = by.get(c.lead), g = gifts.get(c.lead) || null, t = talks.get(c.lead) || null, phone = p.phone || p.mobile || null;
      const usd = require("../../shared/numbers/lastGift").lastGiftWords;
      return {
        rank: i + 1, donorId: c.lead, name: p.name, pill: String(c.m.label || "").replace(/^.*· /, ""), kind: c.m.kind, reason: c.m.what || "", words: templateFor(c.m.kind),
        lastGift: g ? { cents: g.cents, date: g.date, words: `Last gift ${usd(g)} on ${DD.displayDate(g.date)}` } : { cents: null, date: null, words: "No gift on file" },
        lastContact: t ? { date: t.date, type: t.type, words: `Last contact ${DD.displayDate(t.date)}` } : { date: null, type: null, words: "No contact logged" },
        phone, phoneWords: phone ? (p.phone_unreachable ? "This number didn't work" : null) : "No phone number on file",
      };
    });
    const P = account.parts, word = n => `${n0(n)} ${n === 1 ? "person" : "people"}`, is = n => (n === 1 ? "is" : "are");
    // The order in words, and who is in Home's five and not here, by name (FIX-91 item 1: when the two differ, the screen says which).
    const inHome = shown.some(c => c.home), later = shown.some(c => !c.home), mine = c => idsOf(c).some(id => ctx.mine.has(id)), own = shown.some(c => !c.home && mine(c));
    const order = !inHome ? "Largest first by what is at stake." : !later ? "They are in Home's order: this week's five, largest first by what is at stake."
      : `They are in Home's order: this week's five first, then ${own ? "your own people, then " : ""}everyone else, largest first by what is at stake.`;
    const missing = home.five.filter(r => !shown.some(c => c.lead === r.donorId)), setAsideN = P.aside - P.noCall;
    const sentence = [
      rows.length ? `${word(P.five)} on this list, out of ${n0(P.total)}. ${order}` : `Nobody to call this week, out of ${word(P.total)}.`,
      home.higher,
      ...missing.map(r => `${r.name} is in Home's five and not here: ${by.has(r.donorId) ? "marked do not call" : "not to be contacted"}.`),
      P.more ? `${word(P.more)} more ${P.more === 1 ? "has" : "have"} a next move and ${P.more === 1 ? "comes" : "come"} after these.` : "",
      P.done ? `${word(P.done)} ${P.done === 1 ? "was" : "were"} already reached this week.` : "",
      setAsideN ? `${word(setAsideN)} ${is(setAsideN)} set aside for this week.` : "",
      P.noCall ? `${word(P.noCall)} ${is(P.noCall)} marked do not call.` : "",
      FA.restWords({ ...P, aside: 0 }, account.notCounted.length ? account.notCounted : null, "Not on the list"),
    ].filter(Boolean).join(" ");
    return { asOf: ctx.asOf, rows, sentence, account: P };
  }

  app.get("/insights/call-list", requireAuth, wrap(async (req, res) => { res.json(await listOf(req)); }));

  app.post("/insights/call-list/words", requireAuth, wrap(async (req, res) => {
    res.setHeader("X-Steward-Changed", "none");
    const orgId = req.user.orgId, gate = await aiGate(orgId);
    if (!gate.ok) return res.json({ ai: "off", words: {} });
    const { rows } = await listOf(req);
    if (!rows.length) return res.json({ ai: "on", words: {} });
    const words = {};
    try {
      const out = await anthropicFor(orgId).messages.create({
        model: AGENT_MODEL, max_tokens: 1800, tool_choice: { type: "tool", name: "call_lines" },
        tools: [LINES_TOOL],
        system: "You help a small nonprofit's director make phone calls. For each row write one plain sentence, under 20 words, on how to open the call, from that row's facts only. Never write an amount, a number, a date, a month or how long ago anything was: they are printed beside your sentence. No markdown and no dashes. If the reason is a thank-you, the sentence only thanks and never asks for a gift.",
        messages: [{ role: "user", content: rows.map(r => `Row ${r.rank}: ${r.name}. Why: ${r.reason} ${r.lastGift.words}. ${r.lastContact.words}.`).join("\n") }],
      });
      const use = (out.content || []).find(b => b.type === "tool_use" && b.name === "call_lines");
      for (const l of (use && use.input && Array.isArray(use.input.lines) ? use.input.lines : [])) {
        const r = rows.find(x => x.rank === Number(l.row));
        const s = r && await sentenceOk(l.sentence, r);
        // A person waiting for a thank-you is thanked, never asked, whoever words it.
        if (s && !(r.kind === "thank" && /\b(?:ask|asking|invite|consider|again|renew|increase|donat\w+|pledge|give|another)\b/i.test(s))) words[r.donorId] = s;
      }
    } catch (e) { recordAiFallback(orgId, "call_list.words", e); }   // the template's sentences stand
    res.json({ ai: "on", words });
  }));
}

module.exports = { mount, LINES_TOOL, sentenceOk, templateFor };
