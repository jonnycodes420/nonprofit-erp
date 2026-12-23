// server/atlas/thanksCount.js · ATLAS-21 item 5. A THANK-YOU COUNT SAYS ITS PERIOD.
//
// Jarvis (7 to 8 Dec): "'How many thank-yous have we sent?' and '...since November 23?' both 'I can't count that the
// way your screens do yet'; a bare 'How many thank-yous?' gives a number with no period". Reproduced on staging
// (16700305, the walker): all three refused. No reader in code counted thank-yous sent, and a bare count had no
// reading of its own.
//
// Read in code before any model:
//   sent    "How many thank-yous have we sent (so far | since <date> | in <period>)?": the `thanks-marked` figure
//           source (every gift thanked, by the day it was marked; a receipt is not a thank-you). No period said is
//           all time, said so; when the org started with Steward later than its first thank-you, the count since that
//           day (Home's window) is said beside it.
//   owed    "How many thank-yous (do we owe)?", "What's our thank-you count?": the gifts waiting to be thanked
//           (shared/numbers/thankBacklog.js), since the day the org started with Steward (Home and Acknowledgments'
//           window, reportHooks.thanksSince), and the same rule all time beside it when the two differ.
"use strict";
const MO = require("../money/cents");
const usd = c => MO.formatCentsPlain(Math.round(c || 0));
const n = x => Number(x || 0).toLocaleString("en-US");
const norm = t => String(t || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/[?!.]+\s*$/, "").replace(/\bthank[- ]?you\b/g, "thank-you").replace(/\s+/g, " ").trim();

const TY = "(?:thank-yous?|thank-you (?:notes|letters|emails|cards)|thanks|acknowledg(?:e)?ments)";
const SENT = new RegExp(`^(?:(?:and|so|ok(?:ay)?)[, ]+)?(?:how many|what number of|(?:what(?:'s| is) )?(?:the )?(?:number|count) of) (?:${TY}|gifts) (?:have|did|has) (?:we|you|i|the team|our team) (?:sent|send|written|write|mailed|mail|done|do|thanked|marked(?: as)? sent)(?: out)?(?:\\s+(.*))?$`);
const OWED = new RegExp(`^(?:(?:and|so|ok(?:ay)?)[, ]+)?(?:how many ${TY}(?: (?:do we (?:owe|have(?: to (?:do|write|send))?|need to (?:do|write|send))|are (?:there|owed|due|outstanding|left)|have we got))?|what(?:'s| is) (?:our|the) thank-you (?:count|number|total)|(?:our |the )?thank-you count)$`);
const BARE = new RegExp(`^(?:(?:and|so|ok(?:ay)?)[, ]+)?how many ${TY}(?: (?:are|have been)? ?(?:waiting|owed|due|outstanding))?\\s+(since .{3,40})$`);
const ALL = /^(?:so far|ever|all time|in total|to date|altogether|overall)?$/;

function read(text) {
  const t = norm(text);
  if (!t || t.length > 120) return null;
  if (OWED.test(t)) return { kind: "thanks_sent", owed: true, words: String(text || "").trim() };
  // ATLAS-22 item 5 (Jarvis: "'How many thank-yous since November 23?' answers '2 conversations match' (stewardship
  // conversations) instead of 224 waiting"): a thank-you count with a "since" and no verb is the waiting queue from that
  // day (thankBacklog.js, the unthanked figure), with the thank-yous sent since then beside it, each said as which.
  const b = BARE.exec(t);
  if (b) { const period = require("./orgTotal").periodOfWords(b[1]); if (period && period.kind === "since") return { kind: "thanks_sent", owed: true, period, words: String(text || "").trim() }; }
  const m = SENT.exec(t);
  if (!m) return null;
  const rest = (m[1] || "").trim();
  if (ALL.test(rest)) return { kind: "thanks_sent", words: String(text || "").trim() };
  const period = require("./orgTotal").periodOfWords(rest);
  return period ? { kind: "thanks_sent", period, words: String(text || "").trim() } : null;
}

async function run(st, { query, orgId }) {
  const [o] = await query("SELECT * FROM orgs WHERE id=?", [orgId]);
  const OT = require("../../shared/numbers/orgTime");
  const today = OT.orgToday(o || {});   // ORG_TZ_SEAM_OK: the org's today
  const since = await require("../../routes/crm").reportHooks.thanksSince(orgId);
  const sinceWords = OT.formatCivil(since);
  const link = { tab: "fundraising", section: "acknowledgments" };
  if (st.owed && st.period) {
    const s = await require("./orgTotal").spanOf(st.period, { org: o, today });
    if (s.cant) return { line: s.cant.replace("nothing has been raised since then", "nothing can be waiting since then") };
    const TB = require("../../shared/numbers/thankBacklog");
    const w = await TB.backlog(query, orgId, s.from);
    const k = Number((await require("../figures").figureValue(orgId, { key: "thanks-marked", params: { from: s.from, to: s.to } }, {})).totalRows) || 0;
    return { line: `${n(w.n)} ${w.n === 1 ? "gift" : "gifts"} (${usd(w.cents)}) dated ${s.words} ${w.n === 1 ? "is" : "are"} waiting to be thanked. ${TB.SENTENCE} Sent in the same days: ${n(k)} ${k === 1 ? "gift" : "gifts"} marked thanked, counted on the day each was marked.`, link,
      answer: { type: "figure", topic: "thanks", parts: [{ label: `Waiting to be thanked, dated ${s.words.replace(/\s*\([^)]*\)$/, "")}`, cents: w.cents, count: w.n, source: { key: "unthanked", params: { since: s.from, to: today } } },
        { label: `Thanked ${s.words.replace(/\s*\([^)]*\)$/, "")}`, count: k, source: { key: "thanks-marked", params: { from: s.from, to: s.to } } }] } };
  }
  if (st.owed) {
    const TB = require("../../shared/numbers/thankBacklog");
    const [w, all] = await Promise.all([TB.backlog(query, orgId, since), TB.backlog(query, orgId, "0001-01-01")]);
    const both = all.n !== w.n
      ? ` Counted: since ${sinceWords}, the day you started with Steward, the window Home and Acknowledgments show; all time, ${n(all.n)} ${all.n === 1 ? "gift" : "gifts"} (${usd(all.cents)}) have no thank-you logged, the older ones history an import brought in.`
      : ` Counted: all time, the same ${n(all.n)}: no gift from before ${sinceWords} is waiting.`;
    const older = w.before.n ? ` ${TB.beforeWords(w)}` : "";   // FIX-86 item 1
    return { line: `${n(w.n)} ${w.n === 1 ? "gift" : "gifts"} (${usd(w.cents)}) ${w.n === 1 ? "is" : "are"} waiting to be thanked since ${sinceWords}.${older} ${TB.SENTENCE}${both} Same as Acknowledgments.`, link,
      answer: { type: "figure", topic: "thanks", parts: [{ label: `Waiting to be thanked since ${sinceWords}`, cents: w.cents, count: w.n, source: { key: "unthanked", params: { since, to: today } } },
        ...(all.n !== w.n ? [{ label: "Waiting to be thanked, all time", cents: all.cents, count: all.n, source: { key: "unthanked", params: { since: "0001-01-01", to: today } } }] : [])] } };
  }
  const F = require("../figures");
  const thankedIn = async (from, to) => Number((await F.figureValue(orgId, { key: "thanks-marked", params: { from, to } }, {})).totalRows) || 0;
  const DEF = "each gift with a thank-you marked sent, counted on the day it was marked; a receipt is not a thank-you.";
  if (st.period) {
    const s = await require("./orgTotal").spanOf(st.period, { org: o, today });
    if (s.cant) return { line: s.cant.replace("nothing has been raised in it", "no thank-you has been sent in it") };
    const k = await thankedIn(s.from, s.to);
    return { line: `${n(k)} ${k === 1 ? "gift has" : "gifts have"} been thanked ${s.words}. Counted: ${DEF}`, link,
      answer: { type: "figure", topic: "thanks", parts: [{ label: `Thanked ${s.words}`, count: k, source: { key: "thanks-marked", params: { from: s.from, to: s.to } } }] } };
  }
  const [k, kSince] = await Promise.all([thankedIn("1900-01-01", today), thankedIn(since, today)]);
  const window = kSince !== k ? ` Since ${sinceWords}, the day you started with Steward, ${n(kSince)}.` : "";
  return { line: `${n(k)} ${k === 1 ? "gift has" : "gifts have"} been thanked, all time.${window} Counted: ${DEF}`, link,
    answer: { type: "figure", topic: "thanks", parts: [{ label: "Thanked, all time", count: k, source: { key: "thanks-marked", params: { from: "1900-01-01", to: today } } },
      ...(kSince !== k ? [{ label: `Thanked since ${sinceWords}`, count: kSince, source: { key: "thanks-marked", params: { from: since, to: today } } }] : [])] } };
}

module.exports = { read, run };
