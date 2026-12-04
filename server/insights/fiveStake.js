// server/insights/fiveStake.js · HONEST-6 item 5. EACH STAKE ON THIS WEEK'S FIVE OPENS ITS ROWS.
//
// Found by NUMBERS-13's plain-text guard (fix40, marked KNOWN there): a row's stake ("$15,000 a year of giving", or the
// ask) was plain money that opened nothing. Each stake is now a figure source's value: the open ask
// (`donor-open-ask`) when the person has one, else the last 12 months to today, for the household when they are in one
// (`household-span`) or the person (`gifts`). Insights ranks by its own 12 months, which end on the last gift in the
// file, not today; when that figure and the source's differ, the source's is shown and its sentence says so.
"use strict";

const addDays = (day, n) => new Date(Date.parse(day + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const usd = c => "$" + (Number(c) / 100).toLocaleString("en-US", { minimumFractionDigits: Number(c) % 100 ? 2 : 0, maximumFractionDigits: 2 });

// rows: the five's rows ({ donorId, figure: "ask" | "year", stakeCents }); each gains stakeSource, stakeDefinition, and
// stakeCents/stakeWords from the source. One read for the households, one figure per row (five at most).
async function stakeFigures(query, orgId, rows, today) {
  if (!rows.length) return rows;
  const FS = require("../figures");
  const ids = [...new Set(rows.map(r => r.donorId))];
  const hh = new Map((await query(`SELECT id, household_id FROM donors WHERE org_id=? AND id = ANY(?::text[])`, [orgId, ids])).map(r => [r.id, r.household_id]));
  const from = addDays(today, -364);
  for (const r of rows) {
    const yearSrc = hh.get(r.donorId) ? { key: "household-span", params: { household: hh.get(r.donorId), from, to: today } }
      : { key: "gifts", params: { donor: r.donorId, from, to: today } };
    let src = r.figure === "ask" ? { key: "donor-open-ask", params: { donor: r.donorId } } : yearSrc;
    let v = await FS.figureValue(orgId, src).catch(() => null);
    // The ask is a suggested one when no proposal is open: its stake is then the giving it was worked out from.
    if (r.figure === "ask" && (!v || !v.cents)) { src = yearSrc; v = await FS.figureValue(orgId, src).catch(() => null); }
    if (!v || v.cents == null) continue;
    const was = r.stakeCents;
    const kind = src.key === "donor-open-ask" ? "the ask" : src.key === "household-span" ? "the household's last 12 months" : "the last 12 months";
    r.stakeSource = src;
    r.stakeCents = v.cents;
    r.stakeWords = usd(v.cents);
    r.figureWords = src.key === "donor-open-ask" ? "the ask" : "a year of giving";
    r.stakeDefinition = `${v.sentence || ""}${was !== v.cents ? ` Insights ranked this move by ${usd(was)}${r.figure === "ask" ? ", the suggested ask" : ", its 12 months to the last gift in your file"}; this is ${kind} to today.` : ""}`.trim();
  }
  return rows;
}

module.exports = { stakeFigures };
