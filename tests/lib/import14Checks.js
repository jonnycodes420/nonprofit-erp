// tests/lib/import14Checks.js · IMPORT-14 item 5. ONE PERSON, ONE LIFETIME; ONE BACKLOG, ONE COUNT.
//
//   · thankHeadline: Home's thank-you card says "N thank-yous ready" (GET /thank-yous). N is the card's
//     count and the drafts it lists, and every listed draft is for a gift that has come in: none for a
//     gift dated after the org's today or scheduled past it (TRUTH-6), none refunded in full, none for a
//     thank-you already logged. Checked by hand against the gift rows, never through thankBacklog.js.
//     Round 2: Home said "139 thank-yous ready" while its own detail line and Reports said 132 gifts: the
//     seven over were drafts for scheduled December gifts.
//   · mergeLifetime (ctx.merge = { keptId, lifetime } from POST /data-health/merge's answer, read right
//     after the merge): the dialog's "Lifetime giving is now $X" is the kept person's profile Lifetime,
//     and it is the two records' figures it names added. The fleet read $1,055.25 with each donor's two
//     scheduled December gifts counted in it.
"use strict";

async function import14Checks({ orgId, get, q, agree, diffs, skip, merge, today }) {
  const money = c => `$${(Number(c) / 100).toFixed(2)}`;
  const cents = v => Math.round(Number(v || 0) * 100);
  const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
  const headN = h => {
    const m = String(h || "").match(/^([A-Za-z]+|[\d,]+) thank-yous? ready/);
    if (!m) return h == null ? 0 : undefined;
    const w = WORDS.indexOf(m[1].toLowerCase());
    return w >= 0 ? w : Number(m[1].replace(/,/g, ""));
  };
  if (!skip.has("thankHeadline")) {
    const ty = await get("/thank-yous").catch(() => null);
    if (ty && Array.isArray(ty.drafts)) {
      agree("import14 thank-yous ready: the headline, the card's count and the drafts it lists",
        [["the headline", headN(ty.headline)], ["the card's count", ty.count], ["the drafts listed", ty.drafts.length]], String);
      const ids = ty.drafts.map(d => d.giftId).filter(Boolean);
      if (ids.length) {
        // by hand: the gift has come in (dated, on or before today, not scheduled past it), it is above $0,
        // not refunded in full, and no thank-you is logged for it
        const bad = await q(`SELECT g.id, g.date, g.scheduled_on, g.amount FROM gifts g
                              WHERE g.org_id = $1 AND g.id = ANY($2::text[])
                                AND (g.date IS NULL OR g.date::text > $3 OR (g.scheduled_on IS NOT NULL AND g.scheduled_on::text > $3)
                                     OR g.amount <= 0 OR g.thanked_at IS NOT NULL)`, [orgId, ids, today]).catch(e => [{ id: `(query failed: ${e.message})` }]);
        for (const b of bad) diffs.push(`import14 thank-yous ready: a draft is listed for gift ${b.id} (${b.date || "no date"}${b.scheduled_on ? `, scheduled ${String(b.scheduled_on).slice(0, 10)}` : ""}), which has not come in or waits for no thanks`);
      }
    }
  }
  if (merge && merge.keptId && merge.lifetime && !skip.has("mergeLifetime")) {
    const prof = await get(`/donors/${encodeURIComponent(merge.keptId)}`).catch(() => null);
    const L = merge.lifetime;
    agree("import14 merge: the dialog's Lifetime is the profile's", [["the merge dialog (Lifetime giving is now)", L.keptAfterCents],
      ["the kept person's profile Lifetime", prof && prof.total_giving !== undefined ? cents(prof.total_giving) : undefined],
      ["the two records' figures it names, added", Number(L.keptBeforeCents) + Number(L.mergedBeforeCents)]], money);
  }
}

module.exports = { import14Checks };
