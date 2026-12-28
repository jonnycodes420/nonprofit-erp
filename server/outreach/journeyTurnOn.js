// server/outreach/journeyTurnOn.js · JOURNEYS-5. BEFORE A JOURNEY IS TURNED ON.
//
// "Turn it on" used to be one click with no word about what it set going.
// GET /journeys/:id/turn-on says it, written nowhere: who is in it now (each
// person, their next step, its day and whose Thread it is on), what starts
// somebody in it from now on, and for someone who starts today, each step's
// day, whether it is a draft (written into Drafts to review, sent only when a
// person presses Send) or a task (a step on the Thread), and whose queue it
// lands in. A step for one size of gift says which size. Nothing in a journey
// sends on its own unless an owner turned that on for one step (AUTO-1), and
// the sentence says which steps when one has.
"use strict";

const OWNER_WORDS = "the person's relationship owner (someone with no owner is listed under Unassigned on the Thread)";

function register(app, { query, requireAuth, wrap, journeyMod, planMod, orgTime, orgToday, orgTz, JFD }) {
  app.get("/journeys/:id/turn-on", requireAuth, wrap(async (req, res) => {
    const orgId = req.user.orgId;
    const [t] = await query(`SELECT * FROM cultivation_templates WHERE id=? AND org_id=? AND archived_at IS NULL`, [req.params.id, orgId]);
    if (!t) return res.status(404).json({ error: "Not found" });
    const J = await journeyMod();
    const PL = await planMod();
    const DD = await import("../../shared/displayDate.js");
    const today = orgToday(await orgTz(orgId));                 // ORG_TZ_SEAM_OK
    const v = J.validateJourney({ name: t.name, trigger: t.trigger_key, priority: t.priority, amountCents: t.trigger_amount_cents,
                                  steps: t.steps, triggerFilters: t.trigger_filters || {} });
    const trig = J.triggerByKey(t.trigger_key);
    const auto = new Set((await query(`SELECT seq FROM journey_auto_steps WHERE org_id=? AND template_id=? AND turned_off_at IS NULL`,
      [orgId, t.id]).catch(() => [])).map(r => Number(r.seq)));

    // Who is in it now, and the next thing each of them has waiting.
    const inIt = await query(
      `SELECT p.id, d.id AS donor_id, d.name, s.label, s.due_date, s.status,
              COALESCE(s.owner_name, p.owner_name) AS owner_name
         FROM cultivation_plans p JOIN donors d ON d.erased_at IS NULL AND d.id = p.donor_id AND d.org_id = p.org_id
         LEFT JOIN LATERAL (SELECT label, due_date, status, owner_name FROM cultivation_plan_steps x
                             WHERE x.plan_id = p.id AND x.org_id = p.org_id AND x.status IN ('open','pending')
                             ORDER BY x.seq LIMIT 1) s ON true
        WHERE p.org_id=? AND p.template_id=? AND p.status='active' AND d.deleted_at IS NULL
        ORDER BY s.due_date NULLS LAST, d.name LIMIT 200`, [orgId, t.id]);

    const dates = PL.planFromTemplate({ steps: v.steps, today }, orgTime.addDays);
    const steps = v.steps.map((s, i) => {
      const draft = !!s.draft, sendsItself = auto.has(i);
      const whose = s.ownerMode === "specific" && s.ownerName ? s.ownerName : OWNER_WORDS;
      const band = s.giftBand ? J.giftBandWords(s.giftBand) : "";
      const what = sendsItself
        ? "an email that sends itself on a weekday morning, because an owner turned that on for this step"
        : draft ? `a draft email written into Drafts to review, and a step on the Thread for ${whose}. It is sent only when somebody reads it and presses Send`
        : `a step on the Thread for ${whose}`;
      return { seq: i + 1, label: s.label, dueDate: dates[i].dueDate, kind: sendsItself ? "auto" : draft ? "draft" : "task", band,
               sentence: `${DD.displayDate(dates[i].dueDate)}: ${s.label}${band ? ` (${band})` : ""}. This lands as ${what}.` };
    });
    const own = t.trigger_key === "field_date" ? await JFD.card(orgId, t, today) : null;
    const banded = v.steps.some(s => s.giftBand);
    res.json({
      journey: { id: t.id, name: t.name, enabled: !!t.journey_enabled },
      // FIX-116: from a date she keeps, turning it on does start people: who, and when, from the card's own answer.
      fieldDate: own,
      starts: own ? own.dialog && own.dialog.sentence : `From the moment you turn it on, it starts for each person when this happens: ${trig ? trig.label.charAt(0).toLowerCase() + trig.label.slice(1) : t.trigger_key}. Turning it on puts nobody in it by itself; "Apply to people who already qualify" is how people from before join.`,
      inIt: {
        count: inIt.length,
        sentence: inIt.length ? `${inIt.length === 1 ? "One person is" : `${inIt.length} people are`} in it now, and keep their steps as they are.` : "Nobody is in it yet.",
        people: inIt.slice(0, 25).map(r => ({ id: r.donor_id, name: r.name,
          next: r.label ? `${r.label}, ${DD.displayDate(r.due_date)}${r.owner_name ? `, on ${r.owner_name}'s Thread` : ", Unassigned on the Thread"}` : "No step waiting" })),
      },
      exampleSentence: `For someone who starts it today, ${DD.displayDate(today)}:${banded ? " each person gets the one step for the size of their gift." : ""}`,
      steps,
      nothingSends: auto.size ? null : "Nothing in it is sent without a person pressing Send.",
    });
  }));
}

module.exports = { register };
