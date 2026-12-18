// server/atlas/includes.js · ATLAS-27 item 3. EVERY TOTAL ATLAS GIVES ENDS WITH WHAT IT INCLUDES.
//
// Jarvis (17 to 18 Dec): a total read differently on two screens, and nothing Atlas said told her why. A gift total holds
// the gifts of people since erased (allGifts.js ERASED: their names are gone, their money stays), which the Donors tab
// does not. So a total of gifts says, in one short clause, whether that is in it: "Includes 2 erased people's gifts
// ($233)." or "No erased person's gifts are in it." Read by the same rule as the total (allGifts.ALL), over its days.
"use strict";
const { erasedIn } = require("../../shared/numbers/allGifts");
const C = require("../../shared/numbers/compute");

const clause = e => (e.people ? `Includes ${e.people.toLocaleString("en-US")} erased ${e.people === 1 ? "person's" : "people's"} gifts (${C.usd(e.cents)}), in Finance and not on the Donors tab.` : "No erased person's gifts are in it.");
const includes = async (query, orgId, span) => clause(await erasedIn(query, orgId, span).catch(() => ({ people: 0, cents: 0 })));

// A figure whose rows are gifts, by its source: the days it covers, or null when it is not a gift total.
function spanOf(source) {
  const { key = "", params: p = {} } = source || {};
  if (key === "gifts-all") return { all: true };
  if (key === "gifts" && p.from && !p.donor && !p.fund && !p.campaign) return { from: p.from, to: p.to };
  if (key === "ask") { try { const plan = JSON.parse(p.plan); if (plan.metric === "raised" && plan.kind !== "who" && !Object.keys(plan.filters || {}).length) return { plan: true }; } catch { /* not a plan */ } }
  return null;
}

// The agent's figures (reply.js answerOf): a gift total's basis ends with the clause; `span` is dropped either way.
async function onFigures(query, orgId, figures) {
  for (const f of figures || []) {
    const s = f.kind === "money" ? spanOf(f.source) : null, span = f.span;
    delete f.span;
    if (!s) continue;
    const days = s.all ? null : s.from ? s : span && span.from ? span : undefined;
    if (days === undefined) continue;
    f.basis = `${String(f.basis || "").trim()} ${await includes(query, orgId, days)}`.trim();
  }
}

module.exports = { clause, includes, spanOf, onFigures };
