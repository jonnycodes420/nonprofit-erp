// server/atlas/followPeriod.js · ATLAS-15 item 5. A FOLLOW-UP KEEPS ITS CONTEXT.
//
// "And how many in October?" after "How many gifts did we get in November?" was "I can't read that one while AI is
// off", and with AI on the model read it alone, with no idea what "how many" counted. A follow-up that only names a
// new period is the question before it with the period changed: the previous question's words, its period swapped
// for the new one, read again by the very same path (so the same reader, the same figure, the same screen link).
// One previous turn is enough. When there is no previous question to carry, Atlas asks one short question.
"use strict";

const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
// A period, as words: a month (with a year), a year, this/last month, quarter or (fiscal, calendar) year, a quarter.
const PERIOD = `(?:(?:this|last|next) ${MONTH}|${MONTH}(?:,? \\d{4})?|(?:calendar year |fiscal year |fy ?)?'?\\d{4}|(?:this|last|the last|previous|prior) (?:fiscal |calendar )?(?:year|month|quarter|fy)|q[1-4](?:,? \\d{4})?|(?:the )?(?:first|second|third|fourth) quarter(?: (?:of )?\\d{4})?|year to date|ytd)`;
const PREP = "(?:in|during|for|over|from|of)";
const ONLY_PERIOD = new RegExp(`^(?:(?:${PREP}) )?(${PERIOD})(?: so far)?$`, "i");
const PERIOD_IN = new RegExp(`(?:\\b${PREP} )?\\b${PERIOD}\\b(?: so far)?`, "gi");
// The words a period-only follow-up may open with; what is left must be a period and nothing else.
const LEAD = /^(?:(?:and|ok(?:ay)?|so|now|then)[, ]+)*(?:(?:what|how) about|how many|how much|what|same(?: thing)? for|and for|and in)?\s*/i;
const norm = t => String(t || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/[?!.]+\s*$/, "").replace(/\s+/g, " ").trim();

// The new period her words name, when they name a period and nothing else; else null.
function periodOnly(text) {
  const t = norm(text);
  if (!t || t.length > 60) return null;
  const rest = t.replace(LEAD, "").trim();
  if (rest === t && !/^(?:in|during|for|over)\b/.test(t)) return null;   // a bare "2025" is not a follow-up; "in 2025" and "and 2025?" are
  const m = rest.match(ONLY_PERIOD);
  return m ? m[1] : null;
}

// The previous question with its period swapped for `period`, or with it added when it had none.
function swapPeriod(prevText, period) {
  const prev = String(prevText || "").replace(/\s+/g, " ").trim().replace(/[?!.]+$/, "");
  const hits = [...prev.matchAll(PERIOD_IN)];
  const said = /^(?:in|during|for|over|from|of|this|last|next|the|previous|prior|year to date|ytd)\b/.test(period) ? period : `in ${period}`;
  if (!hits.length) return `${prev} ${said}?`;
  const last = hits[hits.length - 1];
  return `${prev.slice(0, last.index)}${said}${prev.slice(last.index + last[0].length)}?`.replace(/\s+/g, " ");
}

// { text } (the question to read instead), { ask } (one short question back), or null (not a period follow-up).
async function rewrite(text, prior, { query, orgId }) {
  const period = periodOnly(text);
  if (!period) return null;
  const [m] = prior && prior.id ? await query("SELECT text FROM voice_memos WHERE id=? AND org_id=?", [prior.id, orgId]) : [];
  const prev = m && m.text ? String(m.text) : "";
  // A previous ask that itself only named a period was already rewritten: its kept words are the full question.
  if (!prev || periodOnly(prev)) return { ask: `What should I count for ${period}? Ask it whole, like "How much did we raise in ${period}?"` };
  return { text: swapPeriod(prev, period), period };
}

module.exports = { periodOnly, swapPeriod, rewrite };
