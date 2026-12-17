// server/atlas/whatsNew.js · SIGNALS-1. "WHAT'S NEW WITH MARLOWE?"
//
// Every product tells Core what it noticed about a person (server/core/signals.js): a call logged, a check-in at an event,
// hours given, a card declined, a gift, a thank-you. This reads those signals, newest first, and says each in the sentence
// their timeline uses (shared/signalLines.js), each opening its own row. Nothing is worked out and no model is asked, so
// the answer can only hold what happened. The same lines go to the model's own look-up of a person (agent/look.js).
"use strict";
const DAYS = 90, SHOWN = 12;
const KINDS = ["gift.recorded", "pledge.made", "recurring.failed", "shift.worked", "event.registered", "event.attended", "membership.lapsed", "grant.awarded", "touch.logged", "mail.synced",
  "email.opened", "thanks.sent", "survey.answered", "import.landed", "people.merged", "person.deceased"];

const LEAD = /^(?:(?:hey|ok|okay|so|and)[,\s]+)?(?:atlas[,]?\s+)?(?:what(?:'s| is|s| has been)?\s+(?:new|happening|going on|been happening|happened(?: lately| recently)?)\s+(?:with|for|on)|any(?:thing| news)?\s+(?:new\s+)?(?:with|on|about)|what has happened with|catch me up on|any updates? on)\s+(.+?)[\s?.!]*$/i;
const TAIL = /\s+(?:lately|recently|these days|this (?:week|month)|today|please)$/i;
const THEM = /^(?:them|her|him|this (?:donor|person|one))$/i;

// The "about" step with `news` set, so the one person resolver (which of two by a name, a private client, someone else's
// portfolio) decides who it is; null when the words are not this question or name nobody on file.
function read(text, all, onPage = null) {
  const m = String(text || "").replace(/[’]/g, "'").replace(/\s+/g, " ").trim().match(LEAD);
  if (!m) return null;
  const said = m[1].replace(TAIL, "").trim();
  if (THEM.test(said)) return onPage ? { kind: "about", who: onPage.name, exactId: onPage.id, target: "", amountWords: "", whenWords: "", how: "", words: text, news: true } : null;
  const st = require("./briefAsk").read(`Tell me about ${said}`, all) || require("./bareName").read(said, all);
  if (!st || !st[0]) return null;
  return st[0].kind === "about" ? { ...st[0], words: text, news: true } : st[0];
}

const dayBack = (today, n) => require("../../shared/numbers/orgTime").addDays(today, -n);

// [{ line, date, ref }], newest first: what the products noticed, as sentences with their day.
async function lines(orgId, donorId, today, { days = DAYS } = {}) {
  const { displayDateShort } = await import("../../shared/displayDate.js");
  const got = await require("../donors/signalLines").signalLines(orgId, donorId, today, { kinds: KINDS, since: dayBack(today, days) });
  return got.map(s => ({ kind: s.kind, date: s.date, ref: s.ref,
    line: `${s.kind === "recurring.failed" || !s.date ? "" : `${displayDateShort(s.date, today)}: `}${s.sentence}.` }));
}

// The same shape personAnswer gives, so the answer is saved, followed up and drawn as a person's answer is.
async function answer({ query, orgId, donorId, today }) {
  const [d] = await query("SELECT id, name FROM donors WHERE id = ? AND org_id = ? AND deleted_at IS NULL", [donorId, orgId]);
  if (!d) return null;
  const all = await lines(orgId, donorId, today), shown = all.slice(0, SHOWN), left = all.length - shown.length;
  const spoke = all.length
    ? `${all.length === 1 ? "One thing" : `${all.length} things`} new with ${d.name} in the last ${DAYS} days${left ? `; here are the newest ${SHOWN}` : ""}.`
    : `Nothing new with ${d.name} in the last ${DAYS} days.`;
  return { donorId, name: d.name, spoke, today, more: false, news: true,
    facts: shown.map(l => ({ kind: "news", line: l.line, link: { tab: "donor", donorId, section: "timeline" }, ...(l.ref ? { ref: l.ref } : {}) })) };
}

module.exports = { read, answer, lines, DAYS };
