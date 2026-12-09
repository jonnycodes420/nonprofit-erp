// server/atlas/weekChanges.js · ATLAS-17 item 6. "WHAT CHANGED THIS WEEK?" HAS AN ANSWER.
//
// Jarvis (4 to 5 Dec): "What changed this week?" got a placeholder ("Steward has no readout yet"). It is now the
// last seven days of the org's own record, by kind, each count a figure that opens its rows (server/figures):
//   gifts            `gifts`          every gift dated in the seven days, and their dollars
//   people added     `people-added`   every person added in them (weekSources.js)
//   thank-yous sent  `thanks-marked`  every gift marked thanked in them
//   imports          `imports-run`    every import run in them, and every import undone (weekSources.js)
// Only this org's rows: every source is read with her org id. Nothing about any other org.
"use strict";
const ASK = /^(?:(?:and|so|ok(?:ay)?|hey|atlas)[,\s]+)?(?:what(?:'s| has| have)?\s+(?:changed|happened|been happening|is new|'s new|new)|what changes (?:were there|happened)|any changes|show me (?:the )?changes|(?:the |this )?week'?s? changes|changes)\s*(?:in|over|during|for|from)?\s*(?:this week|the (?:last|past) (?:7|seven) days|the (?:last|past) week|this past week|since (?:last )?monday|lately|recently)\??$/i;

function read(text) {
  const t = String(text || "").replace(/[’]/g, "'").replace(/\s+/g, " ").trim();
  return ASK.test(t) ? { kind: "week_changes", words: t } : null;
}

const n = x => Number(x || 0).toLocaleString("en-US");
const plural = (k, one, many) => `${n(k)} ${Number(k) === 1 ? one : many}`;

async function run(st, { query, orgId }) {
  const OT = require("../../shared/numbers/orgTime");
  const [o] = await query("SELECT * FROM orgs WHERE id=?", [orgId]);
  const today = st.today || OT.orgToday(o || {});   // ORG_TZ_SEAM_OK: the org's today, never UTC's (dataChanges.js may name yesterday)
  const days = st.days === 1 ? 1 : 7;   // ATLAS-22 item 6: "what changed today?" is the same read for the org's today (dataChanges.js)
  const from = OT.addDays(today, -(days - 1));
  const when = days === 1 ? "today" : "in the last seven days";
  const F = require("../figures");
  const span = { from, to: today };
  const gifts = { key: "gifts", params: span }, added = { key: "people-added", params: span }, thanked = { key: "thanks-marked", params: span },
    ran = { key: "imports-run", params: span }, undone = { key: "imports-run", params: { ...span, undone: true } };
  const [gv, grows, av, tv, rv, uv] = await Promise.all([F.figureValue(orgId, gifts, {}), F.allRows(orgId, gifts, {}).catch(() => []),
    F.figureValue(orgId, added, {}), F.figureValue(orgId, thanked, {}), F.figureValue(orgId, ran, {}), F.figureValue(orgId, undone, {})]);
  const cents = gv.cents != null ? Math.round(gv.cents) : require("../money/money").storedCentsOr0(gv.value);
  const giftN = (grows || []).filter(r => r.counted === true || r.counted === "t").length;
  const addedN = Number(av.totalRows) || 0, thankedN = Number(tv.totalRows) || 0, ranN = Number(rv.totalRows) || 0, undoneN = Number(uv.totalRows) || 0;
  const usd = c => require("../money/money").formatCentsPlain(Math.round(c || 0));
  const words = days === 1 ? OT.formatCivil(today) : `${OT.formatCivil(from)} to ${OT.formatCivil(today)}`;
  const bits = [
    `${plural(giftN, "gift", "gifts")} recorded, ${usd(cents)}`,
    `${plural(addedN, "person", "people")} added`,
    `${plural(thankedN, "thank-you", "thank-yous")} marked sent`,
    ...(ranN ? [`${plural(ranN, "import", "imports")} run`] : []),
    ...(undoneN ? [`${plural(undoneN, "import", "imports")} undone`] : []),
  ];
  const quiet = !giftN && !cents && !addedN && !thankedN && !ranN && !undoneN;
  const line = quiet
    ? `Nothing changed ${when} (${words}): no gift dated ${days === 1 ? "today" : "in them"}, no one added, no thank-you sent and no import run.`
    : `${days === 1 ? "Today" : "In the last seven days"} (${words}): ${bits.join("; ")}. Gifts count by the day they're dated; each number opens its rows.`;
  return {
    line, link: { tab: "reports" },
    answer: { type: "figure", topic: days === 1 ? "today" : "week", period: { from, to: today, words },
      parts: [
        { label: days === 1 ? "Gifts dated today" : "Gifts dated this week", cents, source: gifts },
        { label: "People added", count: addedN, source: added },
        { label: "Thank-yous marked sent", count: thankedN, source: thanked },
        { label: "Imports run", count: ranN, source: ran },
        { label: "Imports undone", count: undoneN, source: undone },
      ] },
  };
}

module.exports = { read, run };
