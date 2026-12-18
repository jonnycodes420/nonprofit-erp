// server/insights/fiveStake.js · HONEST-6 item 5. EACH STAKE ON THIS WEEK'S FIVE OPENS ITS ROWS.
//
// Found by NUMBERS-13's plain-text guard (fix40, marked KNOWN there): a row's stake ("$15,000 a year of giving", or the
// ask) was plain money that opened nothing. Each stake is now a figure source's value: the open ask
// (`donor-open-ask`) when the person has one, else the last 12 months to today, for the household when they are in one
// (`household-span`) or the person (`gifts`). Insights ranks by its own 12 months, which end on the last gift in the
// file, not today; when that figure and the source's differ, the source's is shown and its sentence says so.
"use strict";

const usd = c => "$" + (Number(c) / 100).toLocaleString("en-US", { minimumFractionDigits: Number(c) % 100 ? 2 : 0, maximumFractionDigits: 2 });

// rows: the five's rows ({ donorId, figure: "ask" | "unthanked" | "year" | "lapsed", stakeCents }); each gains stakeSource,
// stakeDefinition, and stakeCents/stakeWords from the source. One read for the people, one figure per row (five at most).
// FIX-67 item 3: which source a row reads is shared/numbers/atStake.js stakeSource. A thank-you move's stake is the gifts
// waiting for thanks; a person with nothing in the last 12 months (to today) is at stake for the 12 months up to their
// own last gift, never "$0 a year of giving".
async function stakeFigures(query, orgId, rows, today) {
  if (!rows.length) return rows;
  const FS = require("../figures");
  const AT = require("../../shared/numbers/atStake");
  const ids = [...new Set(rows.map(r => r.donorId))];
  // The last gift is the profile's own rule (shared/numbers/lastGift.js), read once for the five.
  const [hh, last] = await Promise.all([query(`SELECT id, household_id FROM donors WHERE org_id=? AND id = ANY(?::text[])`, [orgId, ids]),
    require("../../shared/numbers/lastGift").lastGifts(query, orgId, ids)]);
  const people = new Map(hh.map(r => [r.id, { household_id: r.household_id, last_gift: ((last.get(r.id) || {}).date || null) }]));
  const since = rows.some(r => r.figure === "unthanked") ? await require("../../shared/numbers/stewardStart").stewardStartFor(query, orgId) : null;
  const val = src => FS.figureValue(orgId, src).catch(() => null);
  for (const r of rows) {
    const p = people.get(r.donorId) || {};
    const at = { today, since, household: p.household_id || null, lastGift: p.last_gift || null };
    let figure = r.figure, src = AT.stakeSource({ donorId: r.donorId, figure }, at), v = await val(src);
    // The ask is a suggested one when no proposal is open, and a thank-you whose gifts were thanked since has none
    // waiting: the stake is then the giving it was worked out from.
    if ((figure === "ask" || figure === "unthanked") && (!v || !v.cents)) { figure = "year"; src = AT.stakeSource({ donorId: r.donorId, figure }, at); v = await val(src); }
    // Nothing in the last 12 months: they have lapsed, and what is at stake is their year up to their last gift.
    if (figure === "year" && v && !v.cents && at.lastGift) { figure = "lapsed"; src = AT.stakeSource({ donorId: r.donorId, figure }, at); v = await val(src); }
    if (!v || v.cents == null) continue;
    const was = r.stakeCents, picked = r.figure;
    const kind = { "donor-open-ask": "the ask", unthanked: "the gifts waiting to be thanked", "household-span": "the household's 12 months", gifts: "the 12 months" }[src.key] || "the 12 months";
    r.figure = figure;
    r.stakeSource = src;
    r.stakeCents = v.cents;
    r.stakeWords = usd(v.cents);
    r.figureWords = AT.WORDS[figure];
    r.stakeDefinition = `${v.sentence || ""}${was !== v.cents ? ` Insights picked this move at ${usd(was)}${was === 0 ? "" : picked === "ask" ? ", the suggested ask" : picked === "unthanked" ? ", the gifts waiting then" : ", its 12 months to the last gift in your file"}; this is ${kind}${figure === "lapsed" ? " up to their last gift" : figure === "year" ? " to today" : ""}, and the five are in this order.` : ""}`.trim();
  }
  return rows;
}

module.exports = { stakeFigures };
