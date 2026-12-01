// server/insights/reopenMoves.js · NUMBERS-13 item 4. NO CLICK ON HOME COMMITS HER TO SOMETHING SHE CAN'T UNDO.
//
// "Done on This week's five offers no Undo anywhere (Home, profile, moves browser, audit log all checked in Wave 7).
// One misclick costs a director their top move for the week with no recovery." (fleet, 1 Dec)
//
//   POST /home/five/:id/reopen         Done, Not now or Doesn't fit on one of this week's five, taken back: the row is
//                                      open again, the insight_outcomes row the click wrote is removed, and the person
//                                      Not now brought in goes back out while they are still untouched. Home's Undo
//                                      toast and the moves browser's Reopen both call it.
//   GET  /home/moves/handled           this week's moves marked done or set aside, by her: the five's rows and the
//                                      deck's outcomes, each with what Reopen does. A GET writes nothing.
//   POST /insights/outcome/:id/reopen  a deck move's Done, Not now or Doesn't fit from this week, taken back (its
//                                      outcome row removed; routes/insights.js re-reads the deck after any
//                                      /insights/outcome POST).
// Only this week's (the org's Monday on): last week's five is closed. A five row written before this build has no
// outcome_id or replaced_by, so Reopen finds them by the click's own moment (state_at), within ten seconds.
"use strict";
const orgTime = require("../../shared/numbers/orgTime");

const WORDS = { done: "Marked done", not_now: "Not now", not_fit: "Doesn't fit", dismissed: "Doesn't fit", snoozed: "Not now" };

function mount(app, { query, run, wrap, requireAuth, checkWriteAccess, weekStartOf, asOfFor }) {
  // The week the five is on: the org's day (asOfFor, the five's own: a test's pinned ?asOf= in TEST_MODE), its Monday.
  async function weekOf(req) {
    const [o] = await query("SELECT timezone FROM orgs WHERE id=?", [req.user.orgId]);
    const tz = (o && o.timezone) || "America/New_York";
    const day = asOfFor ? await asOfFor(req) : orgTime.orgToday({ timezone: tz });   // ORG_TZ_SEAM_OK (the org's civil today)
    return { week: weekStartOf(day), tz };
  }

  app.post("/home/five/:id/reopen", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const { orgId, userId } = req.user;
    const [r] = await query(`SELECT f.id, f.donor_id, f.week_of::text AS week_of, f.move, f.state, f.state_at, f.outcome, f.outcome_id, f.replaced_by, d.name
                               FROM home_week_five f LEFT JOIN donors d ON d.id = f.donor_id AND d.org_id = f.org_id
                              WHERE f.id=? AND f.org_id=? AND f.user_id=?`, [req.params.id, orgId, userId]);
    if (!r) return res.status(404).json({ error: "not_found", sentence: "That person is not in your five." });
    if (r.state === "open") return res.status(409).json({ error: "already_open", sentence: `${r.name || "They"} ${r.name ? "is" : "are"} already open in your five.` });
    const { week } = await weekOf(req);
    if (r.week_of !== week) return res.status(409).json({ error: "last_week", sentence: "Only this week's five can be reopened." });
    const move = r.move || {};
    if (r.outcome_id) await run("DELETE FROM insight_outcomes WHERE id=? AND org_id=?", [r.outcome_id, orgId]);
    else if (r.state_at && move.kind && move.itemKey)
      await run(`DELETE FROM insight_outcomes WHERE org_id=? AND kind=? AND item_key=? AND state IN ('done','dismissed')
                   AND created_at BETWEEN ?::timestamptz - INTERVAL '10 seconds' AND ?::timestamptz + INTERVAL '10 seconds'`,
        [orgId, String(move.kind).slice(0, 40), String(move.itemKey).slice(0, 300), r.state_at, r.state_at]);
    let removed = 0;
    if (r.replaced_by) removed = (await run("DELETE FROM home_week_five WHERE id=? AND org_id=? AND state='open'", [r.replaced_by, orgId])).changes || 0;
    // A row from before this build (replaced_by NULL; '' means nobody came in): the replacement is the row Not now
    // inserted at its click, ranked after the week's first five, still untouched.
    else if (r.replaced_by == null && r.state !== "done" && r.state_at)
      removed = (await run(`DELETE FROM home_week_five WHERE id = (
          SELECT n.id FROM home_week_five n WHERE n.org_id=? AND n.user_id=? AND n.week_of=?::date AND n.id <> ? AND n.state='open' AND n.rank > 5
             AND n.created_at BETWEEN ?::timestamptz - INTERVAL '2 seconds' AND ?::timestamptz + INTERVAL '10 seconds'
           ORDER BY n.rank DESC LIMIT 1)`, [orgId, userId, week, r.id, r.state_at, r.state_at])).changes || 0;
    await run(`UPDATE home_week_five SET state='open', state_at=NULL, outcome=CASE WHEN outcome='marked done' THEN NULL ELSE outcome END,
                 outcome_id=NULL, replaced_by=NULL WHERE id=? AND org_id=?`, [r.id, orgId]);
    const sentence = `${r.name || "They"} ${r.name ? "is" : "are"} back in your five.${removed ? " The person who came in for them went back out." : ""}`;
    if (req.audit) { req.audit.entity("home_week_five", r.id); req.audit.summary(`Reopened a move on this week's five. ${sentence}`); }
    res.json({ ok: true, id: r.id, sentence });
  }));

  app.get("/home/moves/handled", requireAuth, wrap(async (req, res) => {
    const { orgId, userId } = req.user;
    const { week, tz } = await weekOf(req);
    const five = await query(`SELECT f.id, f.donor_id, f.state, f.state_at, f.outcome_id, d.name FROM home_week_five f
                                LEFT JOIN donors d ON d.id = f.donor_id AND d.org_id = f.org_id
                               WHERE f.org_id=? AND f.user_id=? AND f.week_of=?::date AND f.state IN ('done','not_now','not_fit')
                               ORDER BY f.state_at DESC NULLS LAST`, [orgId, userId, week]);
    const taken = new Set(five.map(f => f.outcome_id).filter(Boolean));
    const outs = await query(`SELECT o.id, o.kind, o.state, o.donor_ids, o.created_at, d.name FROM insight_outcomes o
                                LEFT JOIN donors d ON d.org_id = o.org_id AND d.id = o.donor_ids[1]
                               WHERE o.org_id=? AND o.created_by=? AND o.state IN ('done','dismissed','snoozed')
                                 AND (o.created_at AT TIME ZONE ?)::date >= ?::date
                               ORDER BY o.created_at DESC LIMIT 100`, [orgId, userId, tz, week]);
    const rows = [
      ...five.map(f => ({ kind: "five", id: f.id, donorId: f.donor_id, name: f.name, state: f.state, words: WORDS[f.state], at: f.state_at,
        reopen: `/home/five/${encodeURIComponent(f.id)}/reopen` })),
      ...outs.filter(o => !taken.has(o.id)).map(o => ({ kind: "move", id: o.id, donorId: (o.donor_ids || [])[0] || null, name: o.name, state: o.state,
        words: WORDS[o.state], at: o.created_at, reopen: `/insights/outcome/${encodeURIComponent(o.id)}/reopen` })),
    ];
    res.json({ week, rows, sentence: rows.length
      ? `${rows.length} ${rows.length === 1 ? "move" : "moves"} you marked done or set aside since Monday. Reopen puts one back.`
      : "Nothing marked done or set aside since Monday." });
  }));

  app.post("/insights/outcome/:id/reopen", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const { orgId } = req.user;
    const { week, tz } = await weekOf(req);
    const [o] = await query(`SELECT o.id, o.state, (o.created_at AT TIME ZONE ?)::date::text AS day, d.name FROM insight_outcomes o
                               LEFT JOIN donors d ON d.org_id = o.org_id AND d.id = o.donor_ids[1] WHERE o.id=? AND o.org_id=?`, [tz, req.params.id, orgId]);
    if (!o) return res.status(404).json({ error: "not_found", sentence: "That move is not on file." });
    if (o.day < week) return res.status(409).json({ error: "last_week", sentence: "Only this week's moves can be reopened." });
    await run("DELETE FROM insight_outcomes WHERE id=? AND org_id=?", [o.id, orgId]);
    await run("UPDATE home_week_five SET outcome_id=NULL WHERE org_id=? AND outcome_id=?", [orgId, o.id]);
    const sentence = `${o.name ? o.name + "'s" : "The"} move is back on your list.`;
    if (req.audit) { req.audit.entity("insight_outcome", o.id); req.audit.summary(`Reopened a move. ${sentence}`); }
    res.json({ ok: true, id: o.id, sentence });
  }));
}

module.exports = { mount, WORDS };
