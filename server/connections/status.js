// server/connections/status.js · HONEST-1 item 1. ONE STATUS PER CONNECTION, COMPUTED ONCE.
//
// The sweep of 25 Nov found Connections saying "Connected" about doors nothing was coming
// through: Stripe "Connected" and "Healthy" while the giving pages were off and no donor could
// pay; QuickBooks "Connected" and "Healthy" with nothing ever sent and 273 gifts waiting behind
// two unmapped funds. "Connected" answered whether a key was on file. A person reading it asks
// a different question: is anything flowing?
//
// So every connection card carries one `flow`, from THIS function, and the card's badge, the
// Settings detail, the summary line over the page and the line on Home all read it. Four states:
//
//   working        something flowed, and the line says what and when
//   waiting        connected, but nothing has flowed yet, and the line says what is missing
//   needs_you      a person has to do one thing, and the step says which
//   not_connected  Steward is not reading it (or, `unavailable`, it cannot be connected yet)
//
// Pure: the card (routes/give.js → server/connections/cards.js built it) and a few facts in,
// one object out. No DB, no clock, no JSX. The client shows `flow`; it never recomputes it.
"use strict";
const W = require("../../shared/connectionWords.js");   // HONEST-5: the one set of connection words

const { STATE_WORDS: SW } = require("../../shared/connectionCard.js");   // CONNECT-5: the one card shape's words
const STATES = {
  working: { label: SW.moving.label, definition: "Something came through it recently. The line says what and when." },
  waiting: { label: SW.set_up.label, definition: "It is connected, but nothing has come through it yet. The line says what is missing." },
  needs_you: { label: SW.stopped.label, definition: "Something has stopped or is stuck, and one step from a person starts it again." },
  not_connected: { label: SW.not_set_up.label, definition: "Steward is not reading this one." },
  unavailable: { label: "Not available yet", definition: "Steward cannot connect to this one yet." },
};
// HONEST-2 item 1 (W-1126-Integrations-01): in the demo, a connection is a made-up example and
// connecting is off, so its badge says that, never "Connected" or "Working". Its line still tells the
// example's story (the demo shows what a real account would see), after the word Example.
const EXAMPLE = { label: "Example", sentence: "Example: connecting is off in the demo.",
  definition: "A made-up connection in the demo. Connecting is off in the demo, so nothing real comes through it." };

const plural = (n, one, many = one + "s") => `${Number(n).toLocaleString("en-US")} ${n === 1 ? one : many}`;
const money = cents => "$" + (Math.round(Number(cents) || 0) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const list = xs => xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
// HONEST-15 item 5: the one relative day (shared/numbers/orgTime.js). An instant (a send, a read) is put on the org's
// calendar first; slicing its UTC date read "yesterday" or a day ahead every evening.
const OT = require("../../shared/numbers/orgTime");
const { agoWords } = OT;
const daysSince = (at, today, tz) => {
  const d = OT.orgDayOf(at, { timezone: tz }), n = d && today ? OT.daysBetween(d, String(today).slice(0, 10)) : null;
  return n == null ? null : Math.max(0, n);
};

// The usual rhythm, said the way a person would: "Usually about 5.6 a week." for a busy door,
// "Usually one every 9 days." for a slow one. From shared/connections.js rhythmOf.
function usualWords(rhythm, noun = "gift") {
  if (!rhythm || rhythm.meanGapDays == null) return "";
  const per = rhythm.perWeek == null ? null : Math.round(rhythm.perWeek * 10) / 10;
  if (per != null && per >= 1) return `Usually about ${per} a week.`;
  return `Usually one every ${Math.max(1, Math.round(rhythm.meanGapDays))} days.`;
}

// FIX-76 item 2: the usual rhythm is said only when the gap since the last gift is longer than usual. "Usually about
// 5.6 a week" under a gift taken this morning answered a question nobody asked.
function gapIsReal(days, rhythm) {
  if (!rhythm || rhythm.meanGapDays == null || days == null) return false;
  return days > Math.max(1, Math.round(rhythm.meanGapDays));
}

// The quiet sentence, ONE wording for the card, Home and the task (item 2).
// HONEST-4 item 6: a sentence that is STORED (a task's title) names the day it went quiet, never a
// count of days, which would be wrong tomorrow: Givebutter read 69 days on Settings, 68 on Home and 67
// on the task written two days before. Live surfaces count from the org's own today; stored ones say since.
// HONEST-5 item 2: the words are shared/connectionWords.js quietWords, the one quiet sentence the card,
// Home, the task and the public page all say; the count is its silentDaysOf, in the org's own today.
function quietSentence({ label, silentDays, rhythm, noun = "gift", lastDate = null, stored = false }) {
  return `${W.quietWords({ label, days: silentDays, noun, lastDate, stored })} ${usualWords(rhythm, noun)}`.trim();
}

const step = (label, to) => ({ label, to });
const SIGN_IN_AGAIN = W.SIGN_IN_AGAIN;

// FIX-151: a flow's `parts` are its headline in pieces, `{ text }`, where a piece that is a number carries its `figure`. The
// pieces joined are always `head`; the screen draws them and never reads a number back off the words.
const lead = (parts, words) => parts && [{ text: `${words} ` }, ...parts];
const exampleOf = (f, words) => {
  const at = f.parts ? words.length - f.parts.map(p => p.text).join("").length : -1;
  return at >= 0 && words.slice(at) === f.parts.map(p => p.text).join("") ? [{ text: words.slice(0, at) }, ...f.parts] : null;
};
// The lines of an accounting card, connected or not (FIX-76 item 2): the waiting count and dollars, then each reason
// as its own sentence and a link to the control that fixes it. A card not yet connected has no auto-sync to be off.
function booksLines(card, q) {
  const xero = card.provider === "xero";
  const at = xero ? { auto: "xero-auto", map: "xero-map" } : { auto: "qbo-auto", map: "qbo-map-open" };
  const fixes = [];
  const fix = (words, anchor) => fixes.push({ words, anchor });
  if (q.paused) fix(`Needs attention: ${q.paused.words}.`, "qbo-try-again");
  if (card.connected && q.autoSync === false && (q.pendingCount || q.unsent || !q.sentEver)) fix("Auto-sync is off.", at.auto);
  if (q.noMatch) fix("The mapping was made for another Xero organization.", at.map);
  if (q.gapFunds && q.gapFunds.length) fix(xero ? `Choose a Xero account for ${list(q.gapFunds)}.`
    : `${plural(q.gapFunds.length, "fund")} ${q.gapFunds.length === 1 ? "isn't" : "aren't"} mapped (${list(q.gapFunds)}).`, at.map);
  if (q.askBank) fix("Choose how card money reaches your bank.", "qbo-bank-choice");   // FIX-296 item 7
  if (q.noFees) fix("The account the processing fees go to isn't chosen.", at.map);
  if (q.noDeposit) fix(xero ? "The bank account the money lands in isn't chosen." : "The account the money lands in isn't chosen.", at.map);
  // FIX-92 item 2 (fleet: "Nothing is waiting" over 13 gifts never sent, auto-sync off): gifts from before the day sending
  // starts wait for nobody, so they are counted by name, with the control that moves that day.
  // FIX-151: said beside what waits, never instead of it, and each count opens its own gifts: no gift is in both.
  const n = q.unsent || 0, both = q.pendingCount && n, day = W.sinceWords(q.since);
  if (n) fix(`Sending starts with gifts from ${day}. Change the day to send ${both ? "the older ones" : "these"}.`, at.map);
  const waiting = q.pendingCount ? { value: q.pendingCents / 100, kind: "money", source: q.figureSource, count: q.pendingCount, label: `Waiting to go to ${card.label}`,
    definition: q.waitingMeans || "Every gift dated on or after the start date that has not been sent to the books or skipped. Real money only." } : null;
  const older = n ? { value: n, kind: "count", source: { ...(q.olderSource || q.figureSource), params: { since: q.unsentSince, before: q.since, measure: "count" } }, count: n, unit: `${both ? "older " : ""}${n === 1 ? "gift" : "gifts"}`, label: `${both ? "Older gifts not" : "Not"} sent to ${card.label}`,
    definition: `Every gift dated before ${day}, the day sending starts, that has not been sent to the books or skipped. Real money only.` } : null;
  const parts = !waiting && !older ? [{ text: "Nothing is waiting." }] : [
    ...(waiting ? [{ text: `${plural(q.pendingCount, "gift")} (` }, { text: money(q.pendingCents), figure: waiting }, { text: `) waiting.${older ? " " : ""}` }] : []),
    ...(older ? [{ text: `${n.toLocaleString("en-US")} ${older.unit}`, figure: older }, { text: ` ${n === 1 ? "hasn't" : "haven't"} been sent.` }] : [])];
  // FIX-296 item 6: what a person has to do something about, beside what goes by itself (server/qbo/standing.js).
  const need = q.needs && q.needs.count ? q.needs : null;
  if (need) parts.push({ text: ` ${plural(need.count, "gift")} (` }, { text: money(need.cents), figure: { value: need.cents / 100, kind: "money", source: need.source, count: need.count, label: "Needs you", definition: need.definition } }, { text: `) ${need.count === 1 ? "needs" : "need"} you.` });
  if (q.needs && q.needs.othersWords) parts.push({ text: ` ${q.needs.othersWords}` });
  const head = parts.map(p => p.text).join("");
  return { head, parts, fixes, figure: waiting || older, sentence: [head, ...fixes.map(f => f.words)].join(" ") };
}
const BEFORE = "It is connected, and something came through it before. The line says what is missing now.";
const out = (state, sentence, extra = {}) => ({ state, label: STATES[state].label, definition: STATES[state].definition, sentence, ...extra });

/**
 * The one status of one connection card.
 * @param card  a card from buildConnectionCards (kind, provider, connected, status, …)
 * @param facts { today, oauthReady?: boolean|null, books?: { pendingCount, pendingCents, gapFunds, noDeposit, sentEver, lastSentAt, figureSource } }
 */
function flowOf(card, facts = {}) {
  const f = withWaiting(card, card.kind === "own_stripe" ? withMoney(card, flowOfReal(card, facts)) : flowOfReal(card, facts));
  // FIX-89 item 2: whatever it waits for, a card that something once came through never says nothing has.
  if (f.state === "waiting" && card.movedBefore) Object.assign(f, { label: SW.stopped.label, definition: BEFORE });
  if (!facts.demo || !card.connected || card.kind === "statements") return f;
  // HONEST-5 item 1: the example's story, after "Example data:", with no "Connected" left in it.
  const head = f.head ? W.exampleWords(f.head, { demo: true }) : f.head;
  return { ...f, example: true, label: W.EXAMPLE_LABEL, definition: EXAMPLE.definition,
    sentence: W.exampleWords(f.sentence, { demo: true }), head, ...(f.parts ? { parts: exampleOf(f, head) } : {}) };
}
// FIX-113: what waits is said after whatever the card says already, and changes nothing else about it: a bank payment on
// its way is a card that works.
function withWaiting(card, f) {
  const w = card.waiting;
  if (!w || f.state === "not_connected" || f.state === "unavailable") return f;
  const words = [w.needsYou || card.status === "broken" ? "" : w.unreadWords, w.pendingWords].filter(Boolean).join(" ");
  return words ? { ...f, waits: words, sentence: `${f.sentence} ${words}`, ...(f.head ? { head: `${f.head} ${words}` } : {}), ...(f.parts ? { parts: [...f.parts, { text: ` ${words}` }] } : {}) } : f;
}
// FIX-92 item 2: Stripe's own answer about money (server/connections/stripeMoney.js) beside what the gifts say. While a
// payout or a charge is moving, no line says nothing is; and a charge that is no gift here stays on the card, as on
// Finance, until somebody records it or says it isn't one.
function withMoney(card, f) {
  const m = card.money, open = card.openCharges;
  if (f.state === "not_connected" || f.state === "unavailable") return f;
  if (m && f.state === "waiting" && card.takesGifts === false) f.sentence = `${m.sentence} ${f.sentence.replace(/^Connected, but giving/, "Giving")}`;
  else if (m && !card.lastGiftDate && (f.state === "waiting" || f.state === "working"))
    Object.assign(f, { state: "working", label: STATES.working.label, definition: STATES.working.definition, sentence: require("./stripeMoney").noGiftSentence(m, m.removed) });
  else if (m && f.state === "working") f.sentence = `${f.sentence} ${m.sentence}`;
  if (!open) return f;
  const words = open.n === 1 ? `1 charge of ${money(open.cents)}, from ${W.sinceWords(open.first)}, isn't a gift in Steward yet.`
    : `${open.n.toLocaleString("en-US")} charges, ${money(open.cents)} in all, aren't gifts in Steward yet. The oldest is from ${W.sinceWords(open.first)}.`;
  return { ...f, head: f.sentence, fixes: [{ words, anchor: "fin-unrecorded" }], sentence: `${f.sentence} ${words}` };
}
function flowOfReal(card, facts = {}) {
  const { tz, today = null } = facts;
  const focus = card.kind === "own_stripe" ? "stripe" : card.kind === "statements" ? "statements" : card.provider;
  const check = label => step(label, { section: "connections", focus });

  // SAFE-3 item 1: Stripe refused a gift, or says the account can't take one yet: the card names
  // Stripe's reason (server/give/stripeRefusal.js), whether or not the pages half reads as on.
  if (card.kind === "own_stripe" && card.stripeRefusal)
    return out("needs_you", card.stripeRefusal, { step: step("Fix it in Stripe", { section: "connections", focus: "stripe" }), lastFlow: lastGift(card, today) });
  if (!card.connected) {
    if (card.heldForOrg || (card.oauthProvider && facts.oauthReady === false))
      return out("unavailable", card.unavailableWhy || `${card.label} isn't available in Steward yet.`, { step: { label: "Tell us you need it", ask: card.provider } });
    // FIX-76 item 2: an accounting card not set up says what waits and what is missing, by the same lines a connected one
    // does (booksLines), and its step is Connect.
    if (card.kind === "bookkeeping" && facts.books && card.sends !== false) {
      const L = booksLines(card, facts.books);
      return out("not_connected", L.sentence, { figure: L.figure, head: L.head, parts: L.parts, fixes: L.fixes, step: step(`Connect ${card.label}`, { section: "connections", focus: card.provider }) });
    }
    return out("not_connected", card.sentence || STATES.not_connected.definition);
  }
  // FIX-296 item 6: a count an older build left on the QuickBooks row isn't a failed check. standing.js counts those now.
  const oldCount = facts.books && facts.books.needs && /waiting in Pending with a problem to fix\.$/.test(String(card.sentence || ""));
  if (card.status === "broken" && !oldCount)
    return out("needs_you", String(card.sentence || "The last check failed."), { step: check("Fix it") });

  // FIX-111: one people set up, that isn't on yet, is paused, or stopped taking messages.
  const own = card.custom && require("./custom/card").flowOf(card, out, step);
  if (own) return own;
  // SQUARE-1: a source's history comes in when somebody has seen it and pressed Import, and a payment that
  // looks like a gift already here waits for an answer. Each is one step only a person can take.
  const named = card.firstReadLabel || card.label;
  // FIX-113: a provider that changed what it sends is said before anything else a person could do here.
  if (card.waiting && card.waiting.needsYou)
    return out("needs_you", card.waiting.unreadWords, { waits: card.waiting.unreadWords, step: check("See the payments"), unreadable: true, lastFlow: lastGift(card, today) });
  if (card.firstRead === "waiting")
    return out("needs_you", `See what ${named} will bring in before it does. Nothing in it is added until you press Import.`,
      { step: check("See what will come in"), lastFlow: lastGift(card, today) });
  if (card.waiting && card.waiting.found && card.firstRead !== "importing")
    return out("needs_you", card.waiting.foundWords, { step: check("See what will come in"), lastFlow: lastGift(card, today) });
  if (card.questions)
    return out("needs_you", `${plural(card.questions, "payment")} from ${named} ${card.questions === 1 ? "looks like a gift" : "look like gifts"} you already have. ${card.questions === 1 ? "It isn't" : "They aren't"} added until you say.`,
      { step: check("Same gift?"), lastFlow: lastGift(card, today) });
  if (card.firstRead === "importing")
    return out("waiting", `Steward is bringing in what ${named} holds. It carries on by itself.`, { lastFlow: lastGift(card, today) });

  // ── STRIPE: two halves. The pages take gifts only when Stripe is set up for them. ────────
  if (card.kind === "own_stripe") {
    if (card.takesGifts === false)
      return out("waiting", "Connected, but giving pages are off, so no one can give yet.",
        { step: step("Turn on giving pages", { section: "connections", focus: "stripe" }), lastFlow: lastGift(card, today) });
  }

  // ── QUICKBOOKS: what is waiting to go, and what is stopping it. ──────────────────────────
  // HONEST-4 item 2: the headline is the waiting count and dollars; each reason after it is its own
  // sentence and a link to the control that fixes it (`fixes`, the panel's anchors). A pause leads.
  // CONNECT-5: and for Xero, whose card knew nothing of its mapping or its queue.
  if (card.kind === "bookkeeping" && facts.books && card.sends !== false) {
    const q = facts.books, xero = card.provider === "xero", focus = card.provider;
    const { figure, head, parts, fixes, sentence } = booksLines(card, q);
    const extra = { figure, head, parts, fixes };
    // FIX-93 item 6: a sign-in QuickBooks refused stops everything after it, so it is said first, with the one step that fixes it.
    if (q.signIn) return out("needs_you", `${SIGN_IN_AGAIN} ${head}`, { figure, head: `${SIGN_IN_AGAIN} ${head}`, parts: lead(parts, SIGN_IN_AGAIN), step: { ...step("Reconnect", { section: "connections", focus }), reconnect: true } });
    // FIX-296 item 3: a day without QuickBooks. Before that the panel says it, and nothing is anybody's to fix.
    if (q.stopped && q.stopped.long) return out("needs_you", q.stopped.sentence, { figure, head: q.stopped.sentence, parts: q.stopped.parts, step: step("Try now", { section: "connections", focus }) });
    if (q.paused) return out("needs_you", sentence, { ...extra, step: step("Try again", { section: "connections", focus }) });
    const blocked = (q.gapFunds && q.gapFunds.length) || q.noDeposit || q.noMatch || q.askBank || q.noFees;
    if (blocked) return out(q.sentEver ? "needs_you" : "waiting", sentence, { ...extra, step: step(xero ? "Choose the accounts" : q.askBank && !(q.gapFunds && q.gapFunds.length) && !q.noDeposit ? "Choose" : "Map them", { section: "connections", focus }) });
    if (q.needs && (q.needs.count || q.needs.others)) return out("needs_you", sentence, { ...extra, step: step("See what needs you", { section: "connections", focus }) });
    if (q.unsent && !q.pendingCount)
      return out(q.sentEver ? "needs_you" : "waiting", sentence, { ...extra, step: step("Choose the day", { section: "connections", focus }) });
    if (!q.sentEver)
      return out("waiting", `${sentence} Everything is mapped; nothing has been sent yet.`,
        { ...extra, step: step(xero ? "Send to Xero" : "Send to QuickBooks", { section: "connections", focus }) });
    // CONNECT-5: gifts waiting with auto-sync off go nowhere until somebody sends them, so that is the step.
    if (q.pendingCount && q.autoSync === false)
      return out("needs_you", sentence, { ...extra, step: step(xero ? "Send to Xero" : "Send to QuickBooks", { section: "connections", focus }) });
    const when = `Last sent to ${xero ? "Xero" : "QuickBooks"} ${agoWords(daysSince(q.lastSentAt, today, tz))}.`;
    return out("working", `${when} ${sentence}`, { ...extra, head: `${when} ${head}`, parts: lead(parts, when), lastFlow: { what: `sent to ${xero ? "Xero" : "QuickBooks"}`, at: q.lastSentAt } });
  }
  if (card.kind === "bookkeeping") {
    if (card.sends === false) return out("waiting", card.sentence || "Connected. Sending is not available yet.");
    if (card.lastSentAt) return out("working", `Last sent ${agoWords(daysSince(card.lastSentAt, today, tz))}.`, { lastFlow: { what: "sent", at: card.lastSentAt } });
    return out("waiting", "Connected. Nothing has been sent yet.");
  }

  // ── THE EMAIL TOOL: an audience to read, and campaigns read back. ────────────────────────
  if (card.kind === "email_marketing") {
    if (!card.mapped)
      return out("waiting", card.sentence,   // FIX-64 item 6: the card's one sentence (emailMoved.js)
        { step: check(`Choose the ${card.audienceNoun || "audience"}`) });
    if (card.status === "quiet")
      return out("needs_you", card.sentence, { step: check("Check it") });
    return card.lastCampaignDate
      ? out("working", card.sentence, { lastFlow: { what: "campaign read back", at: card.lastCampaignDate } })
      : out("waiting", card.sentence);
  }

  // ── A DOOR MONEY COMES IN THROUGH (sources, registers, files, Stripe) ────────────────────
  // CONNECT-4: Square imports nothing until its donation locations are chosen, so that is the one step.
  if (card.needsLocations)
    return out("waiting", "Choose which locations take donations. Until then Steward reads nothing from Square.",
      { step: check("Choose which locations take donations") });
  if (card.status === "quiet") {
    const noun = card.kind === "pos" ? "sale" : "gift";
    return out("needs_you", quietSentence({ label: card.label, silentDays: card.silentDays, rhythm: card.rhythm, noun }),
      { step: check("Check it"), silentDays: card.silentDays, lastFlow: lastGift(card, today) });
  }
  if (card.kind === "statements")
    return card.lastGiftDate
      ? out("working", `The last file was brought in ${agoWords(daysSince(card.lastGiftDate, today))}.`, { lastFlow: { what: "file brought in", at: card.lastGiftDate } })
      : out("not_connected", card.sentence);
  if (card.kind === "pos" && card.sales30)
    return out("working", card.sentence, { lastFlow: { what: "sale", at: card.lastGiftDate } });
  const last = lastGift(card, today);
  if (last)
    return out("working", `The last gift came through ${agoWords(last.days)}.${gapIsReal(last.days, card.rhythm) ? " " + usualWords(card.rhythm) : ""}`.trim(), { lastFlow: last });
  // FIX-86 item 3: gifts of people deleted since are not "nothing yet", and are not on file either
  return card.removedWords || card.movedBefore
    ? out("waiting", "Connected. No gift on file came through it.")
    : out("waiting", "Connected. Nothing has come through it yet.");
}

function lastGift(card, today) {
  if (!card.lastGiftDate) return null;
  // FIX-76 item 2: one fact, so `at` is the day it came through, the same day `days` counts from.
  const at = card.cameDay || card.lastGiftDate;
  return { what: "gift", at, days: daysSince(at, today) };
}

// The summary over the page, from the flows alone, so it can never disagree with a card.
// HONEST-4 item 3: an example connection is not a connection, so no count includes it.
function summarize(cards) {
  const n = s => cards.filter(c => c.flow && c.flow.state === s && !c.example && !c.flow.example).length;
  const counts = { working: n("working"), waiting: n("waiting"), needs_you: n("needs_you") };
  const needs = cards.filter(c => c.flow && c.flow.state === "needs_you" && !c.example && !c.flow.example);
  return { counts,
    sentence: needs.length ? `${needs.length} ${needs.length === 1 ? "connection needs" : "connections need"} you: ${needs.map(c => c.label).join(", ")}.` : null };
}

module.exports = { STATES, EXAMPLE, exampleOf, flowOf, summarize, quietSentence, usualWords };
