// server/atlas/includes.js · ATLAS-27 item 3. EVERY TOTAL ATLAS GIVES ENDS WITH WHAT IT INCLUDES.
//
// Jarvis (17 to 18 Dec): a total read differently on two screens, and nothing Atlas said told her why. A gift total holds
// the gifts of people since erased (allGifts.js ERASED: their names are gone, their money stays). Since FIX-66 those are
// in no total, so a total of gifts says, in one short clause, what it leaves out: "Leaves out 2 erased people's gifts
// ($233): …" or "No erased person's gifts are in it." Read over the total's own days.
"use strict";
const { erasedIn } = require("../../shared/numbers/allGifts");
const C = require("../../shared/numbers/compute");

// FIX-66: an erased person's gifts are in no total, Finance's included; the clause says what the total leaves out.
// ATLAS-28 item 1: over a span it says "dated in those days". Without that, a year's 13 people and $173 read as the erased line
// itself, and Atlas told a director two different definitions of it in one night.
const clause = (e, dated = false) => (e.people ? `Leaves out ${e.people.toLocaleString("en-US")} erased ${e.people === 1 ? "person's" : "people's"} gifts${dated ? " dated in those days" : ""} (${C.usd(e.cents)}): they are on Finance's erased line, in no total.` : "No erased person's gifts are in it.");
// A read that fails says nothing: it used to say "No erased person's gifts are in it", which nobody had checked.
const includes = async (query, orgId, span) => { const e = await erasedIn(query, orgId, span).catch(() => null); return e ? clause(e, !!(span && span.from)) : ""; };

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
