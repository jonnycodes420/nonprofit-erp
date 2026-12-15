// server/atlas/giftList.js · ATLAS-20 item 4. A LIST OF GIFTS IS ITS ROWS.
//
// Jarvis (6 Dec): "'List every gift Fenwick gave this year' returns only a donor link card with no rows" and "'Show
// me gifts over $10,000' refuses as nameless (truth: 6 gifts of $24,000)". Reproduced on staging (88b65ae, the
// walker): the first was read as "find Fenwick", the second as a person to look up.
//
// Read in code before any model:
//   person_gifts   "List every gift Fenwick gave this year", "What gifts did Fenwick give in November?",
//                  "Show me Fenwick's gifts": the person resolved as every name is (resolveAll, "Which one?")
//   gift_list      "Show me gifts over $10,000", "gifts of more than $500 this year": each a single gift above it
//   ATLAS-25: a range of amounts or "anonymous" is giftFilter.js's read, run here with its filter
// Both read the `gifts` figure source (Reports' gifts, its rows and their sum), with the period read the way a total's
// is (orgTotal.spanOf), and with no period said: every gift on file to today. The rows are listed, and the figure opens
// them, footing to the cent.
"use strict";
const norm = t => String(t || "").replace(/[’‘`]/g, "'").replace(/[?!.]+\s*$/, "").replace(/\s+/g, " ").trim();
const LIST = "(?:(?:and|so|ok|okay)[, ]+)?(?:(?:can you |could you |please )?(?:list|show(?: me)?|give me|pull up|find|what are|what were|which are|which were|see)\\s+)?";
const ALL = "(?:(?:every|all(?: of)?|each|the|all the)\\s+)?";
const PERSON_FORMS = [
  new RegExp(`^${LIST}${ALL}(?:the\\s+)?gifts?\\s+(?:that\\s+|which\\s+)?(.+?)\\s+(?:gave|made|has given|has made|gave us|sent|sent us|donated)(?:\\s+(.*))?$`, "i"),
  new RegExp(`^${LIST}${ALL}(?:the\\s+)?gifts?\\s+(?:from|by|made by|given by)\\s+(.+?)(?:\\s+((?:in|during|for|this|last|since|between|from|on|so far|year to date|ytd)\\b.*))?$`, "i"),
  new RegExp(`^(?:(?:and|so)[, ]+)?what gifts (?:did|has|have) (.+?) (?:give|gave|given|make|made)(?:\\s+(.*))?$`, "i"),
  new RegExp(`^${LIST}${ALL}(.+?)'s gifts(?:\\s+(.*))?$`, "i"),
];
const OVER = new RegExp(`^${LIST}${ALL}(?:the\\s+)?(?:single\\s+)?gifts?\\s+(?:of\\s+)?(?:over|above|more than|bigger than|larger than|greater than)\\s+(\\$?[\\d,]+(?:\\.\\d{1,2})?\\s*(?:k|thousand)?)(?:\\s+(.*))?$`, "i");
const BARE = new RegExp(`^${LIST}${ALL}(?:the\\s+)?(?:gifts?|donations?)\\s+(?:(?:we|that we) (?:got|received|had)\\s+)?((?:in|during|this|last|since|between|from|on|over|for|today|yesterday)\\b.*)$`, "i");
const NOT_A_NAME = /^(?:we|you|they|them|he|she|our donors|donors|people|everyone|anyone|someone|the org|us|i)$/i;

function read(text) {
  const t = norm(text);
  if (!t || t.length > 140) return null;
  const o = OVER.exec(t);
  if (o) {
    const AM = require("../../shared/numbers/amount");
    const raw = o[1].replace(/\s*(k|thousand)$/i, "");
    const a = AM.readAmount(raw.replace(/^\$/, ""));
    const cents = a && a.cents != null ? a.cents * (/(k|thousand)$/i.test(o[1].trim()) ? 1000 : 1) : null;
    if (cents == null || cents <= 0) return null;
    return { kind: "gift_list", overCents: cents, said: (o[2] || "").trim() || null, words: String(text || "").trim() };
  }
  // ATLAS-21 item 2: "List the gifts in December" is every gift in those days (Jarvis: an Ask list of 33 people's gross
  // amounts that summed past the month's $936). The `gifts` source's rows and net sum, the month's own figure.
  const b = BARE.exec(t);
  // ATLAS-25: an amount among the words ("between $10 and $25 this week") is giftFilter.js's; never read past.
  if (b && !/\$|\bdollars\b/i.test(b[1]) && require("./orgTotal").periodOfWords(b[1])) return { kind: "gift_list", said: b[1].trim(), words: String(text || "").trim() };
  for (const re of PERSON_FORMS) {
    const m = re.exec(t);
    if (!m) continue;
    const who = m[1].replace(/^(?:did|has|have)\s+/i, "").trim();
    if (!who || NOT_A_NAME.test(who) || who.split(/\s+/).length > 6 || /\b(?:over|above|more than|refund)/i.test(who)) continue;
    return { kind: "person_gifts", who, said: (m[2] || "").trim() || null, words: String(text || "").trim() };
  }
  return null;
}

const SHOW = 25;
async function run(st, { query, orgId }) {
  const [o] = await query("SELECT * FROM orgs WHERE id=?", [orgId]);
  const today = require("../../shared/numbers/orgTime").orgToday(o || {});   // ORG_TZ_SEAM_OK: the org's today
  let s;
  if (!st.said || /^(?:ever|all time|all-time|lifetime|to date|in total|in all)$/i.test(st.said)) s = { from: "1900-01-01", to: today, words: "on file, to today" };
  else {
    s = await require("./orgTotal").spanOf({ kind: "dates", said: st.said.toLowerCase() }, { org: o, today });
    if (s.cant) return { line: s.cant };
  }
  const GF = require("./giftFilter");   // ATLAS-25 item 2
  const params = { from: s.from, to: s.to, order: "amount", ...(st.kind === "person_gifts" ? { donor: st.donorId } : st.overCents ? { over: String(st.overCents) } : st.filter ? GF.paramsOf(st.filter) : {}) };
  const source = { key: "gifts", params };
  const F = require("../figures");
  const f = await F.figure(orgId, source, {}, { page: 1, pageSize: SHOW });
  if (!f) return { line: "I couldn't read those gifts just now, so I won't guess." };
  const MO = require("../money/cents");
  const usd = c => MO.formatCentsPlain(Math.round(c));
  const rows = (f.rows || []).filter(r => MO.storedCentsOr0(r.amount) > 0 && r.counted !== false);
  const said = st.filter ? { anon: st.filter.anon ? "anonymous " : "", amount: GF.amountWords(st.filter, usd) } : null;
  const kindOf = k => `${said.anon}${k === 1 ? "gift" : "gifts"}${said.amount ? ` ${said.amount}` : ""}`;   // "anonymous gifts of $10 to $25"
  const n = !st.overCents && st.kind === "gift_list" && f.giftCount != null ? Number(f.giftCount) : rows.length < SHOW ? rows.length : Number(f.totalRows) || rows.length;
  const total = f.cents != null ? Math.round(f.cents) : MO.storedCentsOr0(f.value);   // figure(): whole cents already
  const who = st.kind === "person_gifts" ? (rows[0] && rows[0].name) || st.who : null;
  const bare = st.kind === "gift_list" && !st.overCents && !st.filter;
  const what = st.kind === "person_gifts" ? `${who} gave` : bare || said ? "You received" : `Gifts of more than ${usd(st.overCents)}, each on its own,`;
  if (!rows.length) {
    const when = s.from === "1900-01-01" ? "on file" : `dated ${s.words}`;
    return { line: st.kind === "person_gifts" ? `${st.who} has no gift ${when}.` : said ? `No ${kindOf(1)} is ${when}.` : bare ? `No gift is ${when}.` : `No single gift of more than ${usd(st.overCents)} is ${when}.`,
      link: st.kind === "person_gifts" ? { tab: "donor", donorId: st.donorId, section: "giving" } : { tab: "reports" } };
  }
  const day = d => require("../../shared/numbers/orgTime").formatCivil(String(d).slice(0, 10));
  const each = rows.slice(0, 5).map(r => `${usd(MO.storedCentsOr0(r.amount))} on ${day(r.date)}${st.kind === "gift_list" ? (r.erased ? `: ${require("../../shared/numbers/giftPerson").ANON_GIFT_SAID}` : ` from ${r.name}`) : ""}`);   // SAFE-8
  // ATLAS-20c: "more" counts the gifts, never the page (88 gifts said "and 20 more" when 25 were read), and says
  // nothing is "listed below": the panel draws the figure, and the figure opens every gift.
  const more = n > 5 ? `, and ${(n - 5).toLocaleString("en-US")} more` : "";
  // ATLAS-21 item 2: a list of the org's gifts says its basis (shared/numbers/refunds.js), the same figure as the period's total.
  let counted = said ? ` ${GF.countedWords(st.filter)}` : "";
  if (bare) { const RF = require("../../shared/numbers/refunds"); counted = ` ${RF.basisLine(RF.withBasis(total, await RF.refundsIn(query, orgId, s.from, s.to)), "net", usd)}`; }
  const line = `${what} ${n.toLocaleString("en-US")} ${said ? kindOf(n) : n === 1 ? "gift" : "gifts"} ${s.words}, ${usd(total)} in all${st.kind === "person_gifts" || bare || (said && st.filter.anon && st.filter.minCents == null && st.filter.maxCents == null) ? ", refunds taken off" : ""}: ${`${each.join("; ")}${more}`.replace(/\.$/, "")}. Largest first; the figure opens every gift behind it.${counted}`;
  return {
    line,
    link: st.kind === "person_gifts" ? { tab: "donor", donorId: st.donorId, section: "giving" } : { tab: "reports" },
    answer: { type: "figure", topic: "gifts", parts: [{ label: st.kind === "person_gifts" ? `${who}'s gifts ${s.words}` : bare ? `Gifts ${s.words}` : said ? `${kindOf(2).replace(/^./, c => c.toUpperCase())} ${s.words}` : `Gifts over ${usd(st.overCents)} ${s.words}`, cents: total, source }],
      sources: { gifts: source }, period: { from: s.from, to: s.to, words: s.words }, count: n, unit: "gifts",
      people: rows.filter(r => !r.erased).map(r => ({ donorId: r.donor_id, name: r.name, reason: `${usd(MO.storedCentsOr0(r.amount))} on ${day(r.date)}${r.detail ? ` · ${r.detail}` : ""}` })) },
  };
}

module.exports = { read, run };
