// tests/lib/numbers10ThanksChecks.js · NUMBERS-10 items 2 and 4. THE TRUTH CHECK'S PAIRS FOR THEM.
//
//   · one thank-you backlog (W-1125-Finance-T7): Home's "Gifts not yet thanked", the thank-you card's
//     backlog and Reports' Acknowledgment backlog (opened on its default range) are one count and one
//     total over one window, and that window is the same day on all three; the report's "Older than the
//     window" figure is the waiting gifts dated before it, and window + older = every waiting gift.
//   · a draft and a header say what the rows say (W-1127-Finance-01): an open thank-you draft for
//     several gifts names each gift's amount and never their sum as one; the Gift History header's
//     count (rows flagged in the count) is the profile's glance count, its total is the money rows
//     listed, and every listed row is either counted or carries the reason it is not.
"use strict";

const { IS_PROPERTY } = require("../../server/money/creditTypes");
async function numbers10ThanksChecks({ orgId, get, q, agree, skip }) {
  if (skip && skip.has("numbers10thanks")) return;
  const money = c => `$${(Number(c) / 100).toFixed(2)}`;
  const cents = v => Math.round(Number(v || 0) * 100);
  const TB = require("../../shared/numbers/thankBacklog");

  // ── item 2 ──
  const dash = await get("/dashboards/people").catch(() => null);
  const m = ((dash && dash.metrics) || []).find(x => x.key === "giftsNotYetThanked");
  const rep = await get("/saved-reports/std:ack-backlog/run").catch(() => null);
  const ty = await get("/thank-yous").catch(() => null);
  if (m && rep && rep.figures && ty && ty.backlog) {
    const since = m.source && m.source.params && m.source.params.since;
    agree("numbers10 thank-you backlog: the window's first day", [["Home", since], ["the Acknowledgment backlog", rep.paging && rep.paging.from],
      ["the thank-you card", ty.backlog.since]], String);
    agree("numbers10 thank-you backlog: gifts waiting", [["Home", Number(m.value)], ["the Acknowledgment backlog", Number(rep.figures.count.value)],
      ["the thank-you card", ty.backlog.n]], String);
    agree("numbers10 thank-you backlog: their total", [["the thank-you card", ty.backlog.cents], ["the Acknowledgment backlog", cents(rep.figures.total.value)]], money);
    const P = s => s.replace(/\?/g, ((i) => () => "$" + (++i))(0));
    const [all] = await q(P(`SELECT COUNT(*)::int AS n FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
                               WHERE g.org_id = ? AND ${TB.WAITING("g", "d")}`), [orgId, TB.EVER]);
    const [old] = await q(P(`SELECT COUNT(*)::int AS n FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
                               WHERE g.org_id = ? AND ${TB.WAITING("g", "d")} AND g.date < ?`), [orgId, TB.EVER, since]);
    const older = rep.figures.older;
    agree("numbers10 thank-you backlog: older than the window", [["the rows (any date, before the window)", old.n],
      ["the report's Older than the window", older ? Number(older.value) : "missing"]], String);
    agree("numbers10 thank-you backlog: the window and older foot to every waiting gift", [["every waiting gift", all.n],
      ["window + older", Number(rep.figures.count.value) + (older ? Number(older.value) : 0)]], String);
  }

  // ── item 4: drafts ──
  const drafts = await q(`SELECT t.id, t.body, t.gift_id, t.also_gift_ids FROM thank_you_drafts t
                           WHERE t.org_id = $1 AND t.sent_at IS NULL AND t.skipped_at IS NULL AND (cardinality(t.also_gift_ids) > 0 OR t.body LIKE '%Thank you for finishing your pledge%') LIMIT 25`, [orgId]).catch(() => []);
  const words = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
  // FIX-270: a gift is on one waiting letter, never two, or its donor is thanked for it twice.
  const twice = await q(`SELECT x.gift, COUNT(*)::int AS n FROM thank_you_drafts t, unnest(t.gift_id || t.also_gift_ids) AS x(gift)
                          WHERE t.org_id = $1 AND t.sent_at IS NULL AND t.skipped_at IS NULL GROUP BY 1 HAVING COUNT(*) > 1 LIMIT 5`, [orgId]);
  agree("numbers10 drafts: a gift on two waiting letters", [["the letters", twice.map(t => t.gift).join(", ") || "none"], ["as it should be", "none"]], String);
  for (const d of drafts) {
    // FIX-270: the letter for a pledge two checks finished is about the pledge, so it says the pledge's own amount and every gift it covers is on that pledge.
    const text = String(d.body || ""), finished = /Thank you for finishing your pledge (of \$|with your gift)/.test(text), promised = (text.match(/Thank you for finishing your pledge of (\$[\d,.]*\d)/) || [])[1];
    if (finished) {
      const on = await q(`SELECT g.id, g.pledge_id, ROUND(p.amount * 100)::bigint AS c, p.status, EXISTS (SELECT 1 FROM gifts s WHERE s.org_id = g.org_id AND s.pledge_id = g.pledge_id AND ${IS_PROPERTY("s")}) AS property
                            FROM gifts g LEFT JOIN pledges p ON p.id = g.pledge_id WHERE g.org_id = $1 AND g.id = ANY($2::text[])`, [orgId, [d.gift_id, ...d.also_gift_ids]]);
      const one = new Set(on.map(g => g.pledge_id)).size === 1 && on[0].c != null;
      // FIX-301: one paid partly in stock or goods names its last payments, never its figure.
      if (promised) agree(`numbers10 draft ${d.id}: the pledge it thanks for`, [["the pledge its gifts are on", one ? words(Number(on[0].c)) : "not one pledge"], ["the draft", promised]], String);
      else agree(`numbers10 draft ${d.id}: the pledge it thanks for without its figure`, [["the pledge its gifts are on", one && on[0].property ? "paid partly in property" : "not one pledge paid partly in property"], ["the draft", "paid partly in property"]], String);
      agree(`numbers10 draft ${d.id}: the pledge it says is finished`, [["the pledge", on.every(g => g.status === "fulfilled") ? "finished" : "still open"], ["the draft", "finished"]], String);
      if (promised || !d.also_gift_ids.length) continue;
    }
    const gs = await q(`SELECT ROUND(amount * 100)::bigint AS c, ROUND((amount + COALESCE((SELECT SUM(r.amount) FROM gifts r WHERE r.org_id = gifts.org_id AND r.refund_of = gifts.id), 0)) * 100)::bigint AS left_c, ${IS_PROPERTY("gifts")} AS property FROM gifts WHERE org_id = $1 AND id = ANY($2::text[])`, [orgId, [d.gift_id, ...d.also_gift_ids]]);
    // FIX-270: a gift refunded in full isn't thanked for. When that leaves one, the letter is about that one, at what is left of it, and says no other amount.
    const here = gs.filter(g => Number(g.left_c) > 0);
    if (here.length === 1 && gs.length > 1) {
      const says = [...new Set((String(d.body || "").match(/\$[\d,]*\d(?:\.\d{2})?/g) || []))];
      agree(`numbers10 draft ${d.id}: the one gift of ${gs.length} that wasn't refunded`, [["its gift, after refunds", here[0].property ? "no amount" : words(Number(here[0].left_c))], ["the draft", says.join(" and ") || "no amount"]], String);
      continue;
    }
    const each = gs.map(g => Number(g.c)), sum = each.reduce((n, c) => n + c, 0);
    // A gift whose donor covered the card fee is grossed up after its draft is written, so the draft may
    // name it before the fee; the defect here is the day's gifts said as ONE gift of their sum.
    const named = /\bgifts of\b/.test(String(d.body || ""));
    const merged = !each.includes(sum) && String(d.body || "").includes(`gift of ${words(sum)}`);
    agree(`numbers10 draft ${d.id}: names each of its ${each.length} gifts`, [["its gifts", "each named"], ["the draft", named && !merged ? "each named" : `${merged ? "one gift of " + words(sum) : "not named as gifts"} (${each.map(words).join(" + ")}: "${String(d.body || "").replace(/\s+/g, " ").slice(0, 220)}")`]], String);
  }

  // ── item 4: the Gift History header ──
  const people = await q(`SELECT DISTINCT g.donor_id FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
                           WHERE g.org_id = $1 AND d.deleted_at IS NULL ORDER BY g.donor_id LIMIT 12`, [orgId]).catch(() => []);
  for (const { donor_id } of people) {
    const p = await get(`/donors/${encodeURIComponent(donor_id)}`).catch(() => null);
    if (!p || !Array.isArray(p.gifts)) continue;
    const counted = p.gifts.filter(g => g.in_count === true).length;
    const unexplained = p.gifts.filter(g => g.in_count !== true && !g.not_counted).length;
    agree(`numbers10 Gift History header ${donor_id}: its count`, [["the profile's glance", p.gift_count], ["the header (rows listed, counted)", counted]], String);
    agree(`numbers10 Gift History header ${donor_id}: every listed row counted or named`, [["rows listed", p.gifts.length], ["counted + named", p.gifts.length - unexplained]], String);
    const head = p.gift_history_head;
    agree(`numbers10 Gift History header ${donor_id}: its total`, [["the rows listed (money)", p.gifts.filter(g => g.in_total === true).reduce((n, g) => n + cents(g.amount), 0)],
      ["the header", head ? head.totalCents : "missing"]], money);
  }
}

module.exports = { numbers10ThanksChecks };
