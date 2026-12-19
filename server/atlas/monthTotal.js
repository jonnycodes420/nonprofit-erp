// server/atlas/monthTotal.js · ATLAS-28 item 2. A MONTH'S TOTAL, HOWEVER SHE ASKS FOR IT.
//
// orgTotal.js reads "How much did we raise in December 2026?" and nothing near it: "What was our December total?", "How much
// did <the organization's own name> raise in December 2026?" and "Total raised last month" went to the model. This turns those
// words into the question orgTotal answers, and orgTotal answers it (the `gifts` figure Reports and the Board read). It never
// computes anything. A question with anything else in it is left alone.
"use strict";
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const WHEN = `(?:(?:in |during |for )?(?:the month of )?(?:${MONTH}(?:,? (?:of )?\\d{4})?|(?:this|last) month))(?: so far)?`;
const RAISE = "(?:raise|raised|bring in|brought in|take in|taken in|receive|received|collect|collected|get)";
const norm = t => String(t || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/[?!.]+\s*$/, "").replace(/\s+/g, " ").trim()
  .replace(/^(?:(?:hey|ok|okay|so|and),? )?(?:atlas,? )?(?:(?:can|could|would) you )?(?:please )?(?:tell me |show me |give me )?/, "");

const SHAPES = [
  new RegExp(`^(?:what(?:'s| is| was| are| were) )?(?:our |the )?(?:total|giving|gift total|total giving|total raised|amount raised)(?: raised)? (${WHEN})$`),
  new RegExp(`^(?:what(?:'s| is| was) )?(?:our |the )?(${MONTH}(?: \\d{4})?|(?:this|last) month)(?:'s)? (?:total|giving|gift total|total giving|fundraising total|total raised)$`),
  new RegExp(`^(?:what|how much) (?:did we|have we|was|has been) ${RAISE} (${WHEN})$`),
  new RegExp(`^how much (?:money )?(?:did we|have we|was|has been|came in|has come in)(?: ${RAISE})? (${WHEN})$`),
];

const ONE_MONTH = new RegExp(`^${WHEN}$`);

// The organization asked about by its own name, where a raise verb follows: "did Harborlight raise" is "did we raise". Its
// whole name, or its first word when that is long enough not to be a donor's.
function asWe(text, orgName) {
  const name = String(orgName || "").trim();
  if (!name) return String(text || "");
  const first = name.split(/\s+/)[0], names = [name, ...(first.length >= 8 ? [first] : [])];
  let t = String(text || "");
  for (const x of names) {
    const safe = x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    t = t.replace(new RegExp(`\\b(did|has|have) ${safe} (?=${RAISE}\\b)`, "i"), (_m, v) => `${/^did/i.test(v) ? "did" : "have"} we `);
  }
  return t;
}

// { kind: "period_total", … } as orgTotal reads it, or null.
function read(text) {
  const t = norm(text);
  if (!t || t.length > 120) return null;
  for (const re of SHAPES) {
    const m = re.exec(t);
    if (!m) continue;
    const when = m[1].replace(/^(?:in|during|for) /, "").replace(/^the month of /, "").replace(/ of (?=\d{4})/, " ");
    const st = require("./orgTotal").read(`how much did we raise ${/^(?:this|last) month/.test(when) ? when : `in ${when}`}`);
    if (st && st.kind === "period_total") return { ...st, words: String(text || "").trim() };
  }
  return null;
}

// The one period a longer question names, as orgTotal reads it, or null ("this year" alone is the fiscal year).
const IN_TEXT = new RegExp(`\\b((?:in|during|for) ${MONTH}(?:,? \\d{4})?|(?:in|during|for) (?:calendar year )?\\d{4}|(?:this|last) (?:month|quarter|fiscal year|year))\\b`, "i");
function periodIn(text) {
  const m = IN_TEXT.exec(String(text || ""));
  if (!m) return null;
  const said = m[1].toLowerCase().replace(/^(this|last) year$/, "$1 fiscal year");
  return require("./orgTotal").periodOfWords(said);
}

module.exports = { ONE_MONTH, read, asWe, periodIn, norm };
