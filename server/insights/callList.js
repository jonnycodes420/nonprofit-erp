// server/insights/callList.js · FIX-89 item 1. THE CALL LIST: STEWARD PICKS THE PEOPLE, THE ORDER AND EVERY FACT.
//
// Fleet, 24 Dec: "Last gift $325, 1d ago" beside "First gift $325, 296d ago", names in ** marks, 10 of 12 people. The page
// sent the model everybody's notes with "1d since contact, $325 last gift" and printed what came back. Now:
//
//   who       the moves on the deck, one per person, as Home's five (weekFive.js rankMoves), so nobody who has died, asked
//             not to be contacted, or is still waiting for a thank-you is asked. Do not call is left off, and said.
//   order     atStake.byStake, the order Home shows the five in.
//   facts     last gift (lastGift.js), last contact (meetings.js lastContactsFor, the profile's Contact tile), phone.
//   words     the move's own reason. A model may add one sentence a row, and only words: it is given the row's facts, never a
//             note, a phone number or anybody who is not on the list, and a sentence that holds a figure, a date, a mark or
//             a name that is not theirs is dropped for the template's (sentenceOk). The facts are drawn beside it.
//
//   GET  /insights/call-list         the list; reads, never writes, and asks no model
//   POST /insights/call-list/words   the model's sentences for the same list, checked; {} when AI is off or fails
"use strict";
const AT = require("../../shared/numbers/atStake");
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

function mount(app, { query, wrap, requireAuth, context, evidence, doneBy, anthropicFor, recordAiFallback, aiGate, AGENT_MODEL }) {
  async function listOf(req) {
    const orgId = req.user.orgId, ctx = await context(req);
    if (ctx.preparing) return { preparing: true, sentence: "Insights are being prepared. The list shows once they are in.", rows: [] };
    const idsOf = c => c.m.ids && c.m.ids.length ? c.m.ids : [c.lead];
    const all = [...new Set(ctx.ranked.flatMap(idsOf))];
    const [ev, people] = await Promise.all([evidence(orgId, ctx, all),
      require("../../shared/numbers/everyone").mayCall(query, orgId, all)]);
    const by = new Map(people.map(p => [p.id, p]));
    // Who has been reached this week, as Home's five reads it, except that a gift in is not a thank-you said.
    const reached = c => !!doneBy({ state: "open", donor_id: c.lead, move: { ids: idsOf(c), kind: c.m.kind, itemKey: c.m.itemKey } }, c.m.kind === "thank" ? { ...ev, gifts: new Map() } : ev);
    const ranked = ctx.ranked.filter(c => by.has(c.lead)).slice().sort(AT.byStake);
    const done = [], noCall = [], on = [];
    for (const c of ranked) (reached(c) ? done : by.get(c.lead).do_not_call ? noCall : on).push(c);
    // The deck's stake is a guess good enough to pick by; the order shown is by the figure Home reads for each (fiveStake.js).
    const picked = on.slice(0, SHOWN).map((c, i) => ({ ...c, donorId: c.lead, kind: c.m.kind, itemKey: c.m.itemKey, ids: idsOf(c), ask: c.m.ask || null, rank: i }));
    await require("./fiveStake").stakeFigures(query, orgId, picked, ctx.asOf);
    const shown = picked.sort(AT.byStake), leads = shown.map(c => c.lead);
    const [gifts, talks, DD, account] = await Promise.all([
      require("../../shared/numbers/lastGift").lastGifts(query, orgId, leads), require("../donors/meetings").lastContactsFor(orgId, leads), import("../../shared/displayDate.js"),
      FA.accountFor(query, orgId, { deck: ctx.deck, asOf: ctx.asOf, five: shown.flatMap(idsOf), done: done.flatMap(idsOf), aside: noCall.flatMap(idsOf) })]);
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
    const sentence = [
      rows.length ? `${word(P.five)} on this list, out of ${n0(P.total)}. Largest first by what is at stake.` : `Nobody to call this week, out of ${word(P.total)}.`,
      P.more ? `${word(P.more)} more ${P.more === 1 ? "has" : "have"} a next move, with less at stake.` : "",
      P.done ? `${word(P.done)} ${P.done === 1 ? "was" : "were"} already reached this week.` : "",
      P.aside ? `${word(P.aside)} ${is(P.aside)} marked do not call.` : "",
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
