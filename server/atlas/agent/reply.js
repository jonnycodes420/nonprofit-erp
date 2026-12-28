// server/atlas/agent/reply.js · AGENT-6. THE REPLY AS ATLAS KEEPS IT: ROWS, FIGURES, CHOICES, AND WHAT SAVE WOULD WRITE.
//
// Code draws everything but the sentence. The list keeps every id that matched, so "Open list" opens them all; who was
// left out and why, and what loosening a filter would add, are said by code from the same look-up, so they are there
// whether or not the model said them.
"use strict";
const { toCents } = require("../../money/cents");
const { spreadDays } = require("../groupAsk");
const { marksByIds } = require("../../donors/peopleByIds");
const { peopleBasis, recordBasis } = require("./basis");
const { wordValue } = require("./ground");

const MAX_DRAFTS = 5;
const WHY = { "do not call": "marked do not call", "do not email": "marked do not email", "do not contact": "marked do not contact",
  own: "marked do not ask for money", home: "someone at their email address is marked do not ask for money" };   // FIX-159: no draft that asks
const people = n => `${Number(n).toLocaleString("en-US")} ${n === 1 ? "person" : "people"}`;
const has = v => v && v !== "none";
// FIX-77 item 3 (Waves 27, 44; staging 20 to 21 Dec): "the top 5 donors this month" sat over "41 people, 36 more in the
// list", and "top 50 donors" over 2,823. When the answer names the head of a ranking, the list says it is that head of
// how many, so its footer never contradicts its headline. Her answer's own words first, then her question's.
const HEAD_WORD = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twenty: 20, fifty: 50 };
const HEAD_RE = [/\btop (\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|twenty|fifty)\b/i, /\b(?:the )?first (\d{1,3}|two|three|four|five|six|seven|eight|nine|ten|twenty|fifty)\b/i];
function headOf(sentence, question) {
  for (const re of HEAD_RE) for (const s of [sentence, question]) {
    const m = re.exec(String(s || ""));
    const n = m ? HEAD_WORD[m[1].toLowerCase()] || Number(m[1]) : 0;
    if (n > 0) return n;
  }
  return null;
}

function personRow(p, scoped) {
  const bits = [p.records > 1 ? `Filed as ${p.records} records, added up` : null, p.lastContact ? (p.lastContact === "never contacted" ? "Never contacted" : `Last contact ${p.lastContact}`) : null, p.phone ? (p.phone === "no phone on file" ? "No phone on file" : p.phone) : null].filter(Boolean);
  return { donorId: p.donorId, name: p.name, records: p.records || 1, recordIds: p.recordIds || [p.donorId],
    ...(has(p.largest) && !(p.inWindow && p.windowSaid) ? { figure: { label: "Largest gift", on: p.largestOn || null, cents: toCents(p.largest.replace(/[$,]/g, "")), source: scoped ? null : { key: "donor-largest-gift", params: { donor: p.donorId } } } } : {}),
    // ATLAS-27 item 2: a list over a period shows each person's amount for that period, labelled with it, never their lifetime.
    ...(p.inWindow && p.windowSaid ? { figure: { label: `Gave ${p.windowSaid}`, on: null, cents: toCents(p.inWindow.replace(/[$,]/g, "")), source: scoped || p.records > 1 || !p.window ? null : { key: "donor-gifts-between", params: { donor: p.donorId, from: p.window.from, to: p.window.to } } } } : {}),
    ...(has(p.lifetime) && !(p.inWindow && p.windowSaid) ? { life: { cents: toCents(p.lifetime.replace(/[$,]/g, "")), source: scoped || p.records > 1 ? null : { key: "donor-lifetime", params: { donor: p.donorId } } } } : {}),
    reason: p.reason || (p.inWindow && !p.windowSaid ? `Gave ${p.inWindow}` : ""), detail: bits.join(" · "), lifetime: p.lifetime ? `${p.lifetime} lifetime` : "", amount: null };
}

// The look-up these people came from: the newest that holds them all. People from two look-ups are their own list.
const shownOf = (reply, ctx) => [...new Set(reply.person_ids || [])].filter(id => ctx.people.has(id));
const listOf = (reply, ctx, shown = shownOf(reply, ctx)) => [...ctx.lists].reverse().find(l => shown.length ? shown.every(id => l.shown.includes(id)) : !(reply.figure_refs || []).length) || null;
const asks = reply => !!(reply.question && String(reply.question.ask || "").trim() && (reply.question.choices || []).length);
const offersOf = list => ((list && list.loosen) || []).slice().sort((x, y) => y.would_match - x.would_match).slice(0, 2);

// Too few matched: what letting go of one filter would give, said from the look-up's own counts. Anything the model wrote
// about a looser search goes: the number check can't tell which filter a count belongs to.
const LOOSER = /\b(?:dropping|loosening|widening|relaxing|removing|broadening|filters?|conditions?|criteria|(?:can|could|would|if|to|by|i'll|let me) (?:(?:you|we|i) )?(?:drop|loosen|widen|relax|remove|broaden))\b/i;
const namesNumber = (text, n) => String(text || "").toLowerCase().split(/[^a-z0-9]+/).some(w => (/^\d+$/.test(w) ? Number(w) : wordValue(w)) === n);
function sentenceOf(reply, ctx, text) {
  const said = String(reply.sentence || "").trim(), list = listOf(reply, ctx);
  if (!list || !list.short || !said) return said;
  const kept = said.split(/(?<=[^.\s][.!?]["')]?)\s+(?=["'(]?[A-Z0-9$])/).filter(x => !LOOSER.test(x));
  if (!kept.length) kept.push(list.total ? `${people(list.total)} ${list.total === 1 ? "matches" : "match"} all of that.` : "Nobody on file matches all of that.");
  // In the sentence when she named a number of people or nobody matched; the buttons under it are always there.
  const offers = asks(reply) || (list.total && !namesNumber(text, list.limit)) ? [] : offersOf(list).map((l, i) => `${i ? "without" : "Without"} "${l.without}", ${people(l.would_match)} ${l.would_match === 1 ? "matches" : "match"}`);
  return [...kept, ...(offers.length ? [`${offers.join("; ")}.`] : [])].join(" ");
}

// { answer, ids } the request keeps, or null when the reply has neither rows, figures nor choices.
function answerOf(reply, ctx, { question, scoped }) {
  const shown = shownOf(reply, ctx), list = listOf(reply, ctx, shown);
  const rows = shown.map(id => personRow(ctx.people.get(id), scoped));
  const count = list ? Math.max(list.total, rows.length) : rows.length;
  // An amount she is told has its figure under it, whether or not the model pointed at it.
  const sentence = String(reply.sentence || ""), amounts = new Set(sentence.match(/\$[\d,]+(?:\.\d+)?/g) || []);
  const refs = new Set(reply.figure_refs || []);
  const cited = new Set([...refs].map(r => (ctx.figures.by.get(r) || {}).shown));
  for (const [r, f] of ctx.figures.by) if (f.kind === "money" && amounts.has(f.shown) && !cited.has(f.shown)) { refs.add(r); cited.add(f.shown); }
  for (const r of [...refs]) for (const u of (ctx.figures.by.get(r) || {}).uses || []) refs.add(u);   // ATLAS-27: a sum draws the figures it used
  const figures = [...refs].map(r => ctx.figures.by.get(r)).filter(Boolean).map(({ ref, shown: _s, uses: _u, ...f }) => f);   // `span` stays until index.js has said what the total includes
  const ask = reply.question && String(reply.question.ask || "").trim() ? (reply.question.choices || []).slice(0, 4).map(c => ({ label: String(c.label).slice(0, 80), ask: String(c.ask).slice(0, 400) })) : [];
  const loosen = ask.length ? [] : offersOf(list)
    .map(l => ({ label: `Without "${l.without}": ${people(l.would_match)}`, ask: `The same question, leaving out "${l.without}"` }));
  const out = list ? (list.left || []) : [];
  const leftOut = out.length ? `Left out ${people(out.reduce((n, x) => n + x.count, 0))}: ${out.map(x => `${x.count} ${x.why}`).join(", ")}.` : null;
  const who = shown.map(id => ctx.people.get(id));
  const TH = require("../../../shared/numbers/threshold"), th = list && list.threshold ? TH.said(list.threshold) : null;   // ATLAS-27 item 2
  // FIX-89 item 6: one gift or all of them, said, with the other reading one press away. With dates named it is their total in them.
  const windowed = !!list && (list.filters || []).some(f => f.field === "gave");
  const meant = list && list.threshold && !windowed && !ask.length ? TH.meant(list.threshold, list.threshold.measure, { more: (list.filters || []).length > 1 }) : null;
  const basis0 = peopleBasis({ today: ctx.today, lifetime: rows.some(r => r.life), windows: [...new Set(who.filter(p => p.inWindow && p.windowSaid).map(p => p.windowSaid))], several: rows.some(r => r.records > 1) })
    || (amounts.size && !figures.length ? recordBasis(ctx.today) : null);
  const basis = [meant && meant.said, th, basis0].filter(Boolean).join(" ") || null;
  if (!rows.length && !figures.length && !ask.length && !loosen.length && !leftOut && !basis) return null;
  const ids = list && list.ids.length ? [...new Set([...shown, ...list.ids])] : shown;
  const h = rows.length ? headOf(sentence, question) : null, head = h && h < count ? h : null;
  if (head && rows.length > head) rows.length = head;
  return { type: "agent", question, count, ...(head ? { head } : {}), more: Math.max(0, count - rows.length), people: rows, ids, figures, choices: ask.length ? ask : loosen.length || !meant ? loosen : [meant.other], leftOut, basis,
    reason: list ? (list.said || []).join("; ") : "", asked: list ? { filters: list.filters || null, purpose: list.purpose || null } : null };
}

// The next step as Save would write it (server/atlas/proposal.js), and who was left out of it. Nothing is written here.
// Who may be called or written to is read again from every record of theirs, never from the look-up that named them.
async function proposalOf(reply, ctx, { today, newId, draft }) {
  const step = reply.next_step;
  if (!step || !["call_list", "task_each", "draft"].includes(step.kind)) return { items: [], left: null };
  const barred = step.kind === "call_list" ? ["do not call", "do not contact", "deceased"] : step.kind === "draft" ? ["do not email", "do not contact", "deceased"] : ["do not contact", "deceased"];
  const named = [...new Set(step.person_ids || [])].map(id => ctx.people.get(id)).filter(Boolean);
  const recordsOf = p => [...new Set([p.donorId, ...(p.recordIds || [])])];
  const marks = await marksByIds(ctx.query, ctx.orgId, named.flatMap(recordsOf), ctx.req);
  const whyNot = p => (marks.has(p.donorId) ? barred.find(b => recordsOf(p).some(id => (marks.get(id) || []).includes(b))) : "no longer on file");
  const who = named.filter(p => !whyNot(p)), not = named.filter(whyNot);
  const sayLeft = out => (out.length ? `Left off the ${step.kind === "call_list" ? "call list" : step.kind === "draft" ? "drafts" : "tasks"}: ${out.map(([p, why]) => `${p.name} (${WHY[why] || why})`).join(", ")}.` : null);
  const barredOnes = not.map(p => [p, whyNot(p)]);
  if (step.kind === "draft") {
    const to = who.slice(0, MAX_DRAFTS), wrote = await Promise.all(to.map(p => draft(p, String(step.about || ""))));
    return { items: wrote.filter(x => x && !x.noAsk), left: sayLeft([...barredOnes, ...to.flatMap((p, i) => (wrote[i] && wrote[i].noAsk ? [[p, wrote[i].noAsk]] : []))]) };
  }
  const left = sayLeft(barredOnes);
  const days = spreadDays(who.length, today);
  return { left, items: who.map((p, i) => ({ pid: newId("pi"), kind: "follow_up", donorId: p.donorId, name: p.name, title: step.kind === "call_list" ? `Call ${p.name}` : `Follow up with ${p.name}`, due: days[i] })) };
}

module.exports = { headOf, answerOf, sentenceOf, proposalOf, MAX_DRAFTS };
