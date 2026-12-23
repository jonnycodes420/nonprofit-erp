// tests/lib/trust3Checks.js · TRUST-3 item 2. A COUNT IS THE COUNT OF THE LIST IT OPENS.
//
// Each pair the fleet found apart, asked at once (assertSurfacesAgree), each against a hand count from the rows:
//   · thanksTab: Home's Thank-yous tab (GET /home/cards thankYous.ready) = the drafts its list shows (GET /thank-yous);
//     its "no draft yet" line = the rows its figure opens = gifts waiting with no open draft, counted by hand.
//     Fleet: "Thank-yous tab says 175 while the draft list is exactly 164".
//   · recentGiftsTab: Home's Recent gifts tab = the rows its "All gifts" dialog foots (GET /figures/gifts/rows), never a
//     page size. Fleet: "Recent gifts tab says 50 but the dialog total is 166". Every row it lists names its person.
//   · askVolunteers: "Ask the N volunteers" = the rows it opens = Active volunteers with no gift and no ask, by hand.
//     Fleet: "'Ask the 11 volunteers' opens a Volunteers page showing 9 volunteers."
//   · owners: the people with an owner in the list the Team tab reads (GET /donors/summaries) = the Directory's rows with
//     an owner = by hand. Fleet: "Team tab says 'Nobody owns a donor yet' while the Directory shows Walk as owner on 69 rows."
//   · gaveThisYear: with Gave this year on and households shown together, "N people match" (the people the rows hold)
//     = Everyone = the rows' people in all. Fleet: "Gave this year 69 people match, with a 53 vs 54 count mismatch".
"use strict";

async function trust3Checks({ orgId, get, q, agree, diffs, skip, today }) {
  const cards = await get("/home/cards").catch(() => null);
  const n = v => (v == null ? undefined : Number(v));

  if (!skip.has("thanksTab") && cards && cards.thankYous) {
    const ty = cards.thankYous, list = await get("/thank-yous").catch(() => null);
    agree("trust3 Thank-yous tab: the tab's count and the drafts it lists",
      [["Home's Thank-yous tab", n(ty.ready)], ["the draft list's count", list ? n(list.count) : undefined], ["the drafts listed", list && Array.isArray(list.drafts) ? list.drafts.length : undefined]]);
    if (ty.undraftedSource) {
      const rows = await get(`/figures/unthanked/rows?since=${encodeURIComponent(ty.since)}&undrafted=true`).catch(() => null);
      const [h] = await q(`SELECT COUNT(*)::int AS n FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
                            WHERE g.org_id = $1 AND g.thanked_at IS NULL AND g.amount > 0 AND NOT (g.amount_asked_at IS NOT NULL AND g.amount_confirmed_at IS NULL)   -- FIX-70
                              AND NOT (COALESCE(g.acknowledgement_sent, false) AND NOT EXISTS (SELECT 1 FROM receipts rc WHERE rc.org_id = g.org_id AND rc.gift_id = g.id AND rc.type = 'gift')) AND g.is_sample IS NOT TRUE AND d.is_sample IS NOT TRUE
                              AND d.deleted_at IS NULL AND d.erased_at IS NULL AND d.do_not_contact IS NOT TRUE AND g.date IS NOT NULL AND g.date::text >= $2 AND g.date::text <= $3
                              AND (g.scheduled_on IS NULL OR g.scheduled_on::text <= $3)
                              AND NOT EXISTS (SELECT 1 FROM gifts r WHERE r.org_id = g.org_id AND r.refund_of = g.id AND -r.amount >= g.amount)
                              AND NOT EXISTS (SELECT 1 FROM thank_you_drafts td WHERE td.org_id = g.org_id AND (td.gift_id = g.id OR g.id = ANY(td.also_gift_ids))
                                                AND td.sent_at IS NULL AND td.skipped_at IS NULL)`, [orgId, ty.since, today]).catch(() => [{ n: undefined }]);
      agree("trust3 Thank-yous tab: gifts waiting with no draft yet",
        [["the line under the list", n(ty.undrafted)], ["the rows its figure opens", rows ? n(rows.totalRows != null ? rows.totalRows : (rows.rows || []).length) : undefined], ["by hand", n(h && h.n)]]);
      // FIX-84 item 8: the tab says the no-draft count once. Beside that line the drafts' sentence leaves it out
      // ("112 gifts wait with no draft ready yet" and, two lines below, "112 have no draft yet").
      const beside = list && list.backlog ? list.backlog.besideUndrafted : undefined;
      if (n(ty.undrafted) > 0 && list && list.backlog && list.backlog.sentence && (beside === undefined || /no draft|has a draft/.test(beside || "")))
        diffs.push(`FIX-84 Thank-yous tab: the no-draft count is said twice: "${ty.undrafted} gifts wait with no draft ready yet" and "${beside === undefined ? list.backlog.sentence : beside}"`);
    }
  }

  // FIX-84 item 9: Home's Connections lists the files brought in as one row, named for them and last, never a
  // "Statement imports" row that reads as a heading over QuickBooks Online and Mailchimp.
  if (!skip.has("connectionsCard") && cards && Array.isArray(cards.connections)) {
    const cn = cards.connections, at = cn.findIndex(c => c.id === "statements");
    if (cn.some(c => /^Statement imports$/i.test(c.label || "")) || (at >= 0 && at !== cn.length - 1))
      diffs.push(`FIX-84 Home's Connections: the files row reads as a heading (${cn.map(c => c.label).join(" / ")})`);
  }

  if (!skip.has("recentGiftsTab") && cards && cards.recentGifts) {
    const rg = cards.recentGifts, p = rg.source && rg.source.params;
    const rows = p ? await get(`/figures/gifts/rows?from=${p.from}&to=${p.to}`).catch(() => null) : null;
    agree("trust3 Recent gifts tab: the tab's count and the dialog's total",
      [["the dialog's total", rows ? n(rows.totalRows) : undefined], ["Home's Recent gifts tab", n(rg.gifts)], ["the card's own total", n(rg.n)]]);
    const nobody = (rg.rows || []).filter(r => !r.donorId && r.name !== "Anonymous gift").length;   // ERASE-2: an erased person's gift is plain words, with nothing to click
    if (nobody) diffs.push(`trust3 Recent gifts tab: ${nobody} of its rows link to no person, so a click opens the whole Donors list`);
  }

  if (!skip.has("askVolunteers")) {
    const x = await get("/volunteer-hub/crossover").catch(() => null);
    if (x && x.neverAskedCount != null) {
      const rows = await get("/volunteer-hub/crossover/rows?which=volunteer_never_asked").catch(() => null);
      const [h] = await q(`SELECT COUNT(*)::int AS n FROM donors d WHERE d.org_id = $1 AND d.deleted_at IS NULL AND d.erased_at IS NULL
                             AND d.person_types @> '["volunteer"]'::jsonb
                             AND NOT EXISTS (SELECT 1 FROM volunteer_records vr WHERE vr.org_id = d.org_id AND vr.person_id = d.id AND vr.status <> 'active')
                             AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = d.org_id AND g.donor_id = d.id)
                             AND NOT EXISTS (SELECT 1 FROM interactions i WHERE i.org_id = d.org_id AND i.donor_id = d.id
                                               AND (i.type IN ('ask','solicitation') OR lower(coalesce(i.note,'')) LIKE '%asked%'))`, [orgId]).catch(() => [{ n: undefined }]);
      const label = x.nextStep && /Ask the ([\d,]+)/.exec(x.nextStep.label);
      agree("trust3 Ask the volunteers: the button, its rows and the roster",
        [["by hand", n(h && h.n)], ["the count", n(x.neverAskedCount)], ["the button's words", label ? Number(label[1].replace(/,/g, "")) : (x.neverAskedCount ? undefined : 0)], ["the rows it opens", rows ? n(rows.count) : undefined]]);
    }
  }

  if (!skip.has("owners")) {
    const sums = await get("/donors/summaries").catch(() => null);
    const list = Array.isArray(sums) ? sums : (sums && (sums.donors || sums.rows)) || null;
    const [h] = await q(`SELECT COUNT(*)::int AS n FROM donors d WHERE d.org_id = $1 AND d.deleted_at IS NULL AND d.erased_at IS NULL
                           AND d.is_sample IS NOT TRUE AND d.assigned_to IS NOT NULL AND d.archived_at IS NULL`, [orgId]).catch(() => [{ n: undefined }]);
    if (list) agree("trust3 owners: the people with an owner, as the Team tab reads them",
      [["by hand", n(h && h.n)], ["/donors/summaries (the Team tab's list)", list.filter(d => d.assigned_to || d.assignedTo).length]]);
  }

  if (!skip.has("gaveThisYear")) {
    const where = encodeURIComponent(JSON.stringify({ join: "and", conditions: [{ field: "this_year", op: "gte", value: "0.01" }] }));
    const r = await get(`/donors?where=${where}&role=&roleCounts=1&households=1&limit=25&offset=0`).catch(() => null);
    if (r && r.unitCounts) agree("trust3 Gave this year: people who match, Everyone and the rows' people in all",
      [["the rows' people in all", n(r.unitCounts.people)], ["Everyone", r.roleCounts ? n(r.roleCounts.everyone) : undefined]]);
  }
}

module.exports = { trust3Checks };
