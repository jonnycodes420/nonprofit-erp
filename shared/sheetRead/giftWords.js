// shared/sheetRead/giftWords.js · a gift's method and how often it comes.
//
// SPLIT-5: moved VERBATIM from shared/sheetRead.js, which stays as the index. Nothing in it changed.
import { METHOD_MAP, RECURRING_RE, ONCE_RE, MULTIYEAR_RE, ANNUAL_RE, QUARTERLY_RE } from "./words.js";
import { s } from "./cells.js";

function methodOf(raw) {
  const t = s(raw);
  if (!t) return { method: "Other", original: "", known: false };
  for (const [re, m, channel] of METHOD_MAP) if (re.test(t)) return { method: m, original: t, known: true, channel };
  return { method: "Other", original: t, known: false };
}
export function frequencyOf(raw) {
  const t = s(raw);
  if (!t) return { kind: "unknown", original: "" };
  if (ONCE_RE.test(t)) return { kind: "once", original: t };
  if (RECURRING_RE.test(t)) return { kind: "monthly", original: t };
  if (ANNUAL_RE.test(t)) return { kind: "annual", original: t };
  if (QUARTERLY_RE.test(t)) return { kind: "quarterly", original: t };
  const m = t.match(MULTIYEAR_RE);
  if (m) return { kind: "multiYear", years: +(m[1] || m[3] || m[5]), original: t };
  return { kind: "unknown", original: t };
}

// read by the other parts; not one of sheetRead.js's exports
export { methodOf };
