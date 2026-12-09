// server/atlas/fundTotals.js · ATLAS-20 item 1. "BY FUND" ANSWERS EACH FUND, NET OF EVERY REFUND.
//
// Jarvis (6 Dec, b338c03): "by fund total $180,810.70 vs Posted $180,780.70": the by-fund path took off the $100
// full refund but not the two $15 partial ones. Re-asked on staging (88b65ae): "Show me giving by fund for all time"
// now says $180,780.70 (ATLAS-19 moved Ask's totals onto the screens' functions), but "How much has each fund
// raised?" and "What are our fund totals?" were read as campaign names ("I don't see a fund called 'each fund'"),
// and a by-fund answer named only the fund that leads.
//
// Read in code before any model: each fund, by fund, fund totals, which fund raised the most, with a period read
// the way a total's is (orgTotal.spanOf); no period said is everything on file to today. Each fund's figure is the
// `gifts` figure source with that fund (Reports' gifts, a gift split across funds counted on its own lines, every
// refund row on its own day), and the whole is the same source with no fund, so the funds foot to it to the cent.
"use strict";
const norm = t => String(t || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/[?!.]+\s*$/, "").replace(/\s+/g, " ").trim();
const ASK = /^(?:(?:and|so|ok|okay)[, ]+)?(?:how much|what|show(?: me)?|give me|list|break down|total|which|our|the)\b/;
const FUND = /\b(?:(?:by|per|for each|each|every|in each|to each) funds?|fund (?:totals?|breakdown|by fund)|which funds? (?:raised|brought in|got|has|had) (?:the )?most|funds? raised)\b/;
const NAMED = /\b(?:the|our|my)\s+(?!(?:each|every|general|by|per)\b)[a-z0-9'&.-]+(?:\s+[a-z0-9'&.-]+){0,4}\s+fund\b/;
const EVERY = /\b(?:by|per|for each|each|every|in each|to each|which) funds?\b|\bfund (?:totals?|breakdown)\b|\bfunds\b/;
const STRIP = /\b(?:how much|has|have|had|did|does|do|what(?:'s| is| are| were)?|show(?: me)?|give me|list|break(?:ing)? down|broken down|total(?:s)?|giving|gifts?|money|raised|raise|brought in|bring in|we|our|the|which|by|per|for each|each|every|in each|to each|funds?|breakdown|most|got|amount|amounts|donations?|been)\b/g;

function read(text) {
  const t = norm(text);
  if (!t || t.length > 120 || !ASK.test(t) || !FUND.test(t) || /\bbalances?\b/.test(t)) return null;
  // ATLAS-22 item 2: "How much has the Annual Fund raised?" names one fund (campaignAsk.js reads it by any part of its
  // name); only "each fund", "by fund", "fund totals", "which fund" are every fund. It was refused as the date "annual".
  if (NAMED.test(t) && !EVERY.test(t)) return null;
  const said = t.replace(STRIP, " ").replace(/[,]/g, " ").replace(/\s+/g, " ").trim();
  return { kind: "fund_totals", said: said || null, words: String(text || "").trim() };
}

async function run(st, { query, orgId }) {
  const [o] = await query("SELECT * FROM orgs WHERE id=?", [orgId]);
  const today = require("../../shared/numbers/orgTime").orgToday(o || {});   // ORG_TZ_SEAM_OK: the org's today
  let s;
  if (!st.said || /^(?:ever|all time|all-time|lifetime|to date|in total|in all|so far|for all time|of all time)$/.test(st.said)) s = { from: "1900-01-01", to: today, words: "on file, to today" };
  else {
    s = await require("./orgTotal").spanOf({ kind: "dates", said: st.said }, { org: o, today });
    if (s.cant) return { line: s.cant };
  }
  const F = require("../figures");
  const funds = await query("SELECT id, name FROM fin_funds WHERE org_id = ? ORDER BY name", [orgId]);
  const all = { key: "gifts", params: { from: s.from, to: s.to } };
  const parts = await Promise.all([...funds.map(f => ({ id: f.id, name: f.name })), { id: "none", name: "No fund named" }].map(async f => {
    const source = { key: "gifts", params: { from: s.from, to: s.to, fund: f.id } };
    const v = await F.figureValue(orgId, source, {});
    return { name: f.name, cents: Math.round(v.cents ?? 0), rows: Number(v.totalRows) || 0, source };
  }));
  const whole = await F.figureValue(orgId, all, {});
  const total = Math.round(whole.cents ?? 0);   // figureValue: whole cents already
  const shown = parts.filter(p => p.rows).sort((a, b) => b.cents - a.cents);
  const usd = c => require("../money/money").formatCentsPlain(Math.round(c));
  if (!shown.length) return { line: `No gift is dated ${s.words}, so no fund has raised anything in it.`, link: { tab: "finance" } };
  const each = shown.slice(0, 6).map(p => `${p.name} ${usd(p.cents)}`).join("; ");
  const more = shown.length > 6 ? `; ${shown.length - 6} more funds below` : "";
  const line = `By fund, ${s.words}: ${each}${more}. Together ${usd(total)}, every refund taken off on its day (a full refund and a part of one alike), soft and matching credits left out; a gift split across funds counts on each fund's line. Each figure opens its gifts.`;
  return { line, link: { tab: "finance" },
    answer: { type: "figure", topic: "funds", parts: [{ label: `Raised ${s.words}`, cents: total, source: all }, ...shown.map(p => ({ label: p.name, cents: p.cents, source: p.source }))],
      sources: { raised: all }, period: { from: s.from, to: s.to, words: s.words } } };
}

module.exports = { read, run };
