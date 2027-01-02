// server/outreach/journeys.js — journeys: the list, editing, preview, apply and undo, the lifecycle sweep, and a person's journeys.
//
// SPLIT-1: moved VERBATIM from routes/crm.js. Nothing in it changed.
//
// routes/crm.js mounts it: each router below sits inside crm.js's r0 or r1 at the
// place its routes held in the one file, so Express tries them in the same order.
// mount() runs once at the end of boot with server.js's ctx and what the helper
// modules hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") (scripts/lib/readSource.js).
const express = require("express");
const { orgTzSql, orgTodaySql, orgDateOfSql } = require("../../shared/numbers/orgTime");   // CLOCK-1: the org's day, not the database's
const DTAGS = require("../donors/donorTags");   // FIX-33: internal flags never reach a screen as tags
const { withAmbientTransaction } = require("../db/query");
const { withPersonLock } = require("../shared/personLock");
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex
// EMAIL-1 — a template rendered for one person (the send, the test, drafts).
const emailCompose = require("../mail/emailCompose");
const { withoutInternalNotes } = require("../../shared/giftWords.js");   // FEEL-1: no build's note in her copy
const JA = require("./journeyActive");          // FLOWS-3: only an Active journey starts people

// FIX-206 · an add's SQL on the journeys people are in, kept here beside the rest of it. `mine` is one definition of the people an add
// started: journeyAddPeople.js and journeyBatch.js read it everywhere.
const ADD_SQL = {
  mine: "cultivation_plans p WHERE p.org_id = ? AND p.batch_id = ?",
  mark: "UPDATE cultivation_plans SET batch_id=? WHERE org_id=? AND id = ANY(?::text[]) AND batch_id IS NULL",
  onTheList: "cultivation_plans p ON p.org_id = b.org_id AND p.donor_id = w.donor_id AND p.template_id = b.template_id",
  stepOpened: "EXISTS (SELECT 1 FROM cultivation_plan_steps s WHERE s.plan_id = p.id AND s.status <> 'pending')",
  // This journey (a plan's id) came from an add somebody has pressed Undo on. From that press nothing of the add's is scheduled, drafted
  // or sent, whether or not the Undo has reached this person yet (autoSend.js, server/shared/journeyStart.js).
  beingUndone: planId => `EXISTS (SELECT 1 FROM cultivation_plans bp JOIN journey_batches jb ON jb.id = bp.batch_id AND jb.org_id = bp.org_id WHERE bp.id = ${planId} AND jb.undo_started_at IS NOT NULL)`,
  // Journey r is not from an add that was undone or is being undone, and that add can't be until this save is done.
  notUndone: "(r.batch_id IS NULL OR EXISTS (SELECT 1 FROM journey_batches jb WHERE jb.id = r.batch_id AND jb.org_id = r.org_id AND jb.undo_started_at IS NULL AND jb.undone_at IS NULL FOR SHARE))",
  journey: "SELECT * FROM cultivation_templates WHERE id=? AND org_id=? AND archived_at IS NULL",
};

const routers = {
  r1: express.Router(),
};

function mount(ctx) {
const {
  GR, JOURNEY_ACTOR, OU, actor, advanceCultivationPlan, audienceClauses, checkWriteAccess, journeyMod,
  journeyTouchGap, lifecycleRows, maybeStartJourney, orgOwns, orgTime, orgToday, orgTz, planMod, query,
  requireAdmin, requireAuth, run, runJourneySweep, sentenceMoney, wrap, fieldDates,
} = ctx;
const JFD = require("./journeyFieldDate").make({ query, fieldDates, runJourneySweep });   // FIX-116: a date she keeps about them

const adds = require("./journeyBatch").make({ ...ctx, takeOutPlans });   // FIX-206: many people at once, the job behind it, and its Undo

// JOURNEYS-4 · A TRIGGER WITH NOTHING TO READ STAYS OFF. Only the email
// trigger can be in this state: no opens or clicks on file, from Steward or
// Mailchimp. Switching it on is refused with the sentence that says why.
async function journeyCannotRun(orgId, trigger, steps, v = null) {
  const empty = (await journeyMod()).emptyStepWhy(steps);   // HONEST-13 item 4: a step nobody filled in keeps it off
  if (empty) return { error: "empty_step", message: empty };
  if (v && trigger === "field_date") return JFD.cannotRun(orgId, v);
  if (trigger !== "email_engaged_no_gift") return null;
  const a = await emailOpenAvailability(orgId);
  return a.ok ? null : { error: "no_open_data", message: a.sentence };
}

// A journey may name a group, a fund or a campaign. Each must be this org's,
// or the save is refused as not found (the tenant rule: never confirm another
// org's id exists).
async function journeyRefsRefused(orgId, v, cur = null) {
  const tf = v.triggerFilters || {};
  const noField = await JFD.refused(orgId, v, cur);
  if (noField) return noField;
  for (const gid of [tf.groupId, (v.audience || {}).groupId].filter(Boolean)) {
    if (!(await GR.groupById(orgId, gid))) return { error: "group_not_found", message: "That group is not one of yours." };
  }
  if (tf.fundId) tf.fundId = await require("../core/keptFund").keptFund(query, orgId, tf.fundId);   // FIX-170
  if (tf.fundId && !(await orgOwns("fin_funds", tf.fundId, orgId))) return { error: "fund_not_found", message: "That fund is not one of yours." };
  if (tf.campaignId) tf.campaignId = await require("../core/keptFund").keptCampaign(query, orgId, tf.campaignId);
  if (tf.campaignId && !(await orgOwns("campaigns", tf.campaignId, orgId)))
    return { error: "campaign_not_found", message: "That campaign is not one of yours." };
  // EMAIL-1 — a step's draft that names a template names one of THIS org's.
  for (const st of v.steps || []) {
    const tid = String(st.draft || "").startsWith("template:") ? String(st.draft).slice(9) : null;
    if (tid && !(await emailCompose.templateFor(orgId, tid)))
      return { error: "template_not_found", message: "A step names an email template that is not one of yours." };
  }
  return null;
}
// Switching on a "joins a group" journey on a group by rule: today's members
// are the starting line, so it fires on people who join from now on and not
// on everybody already in it.
async function baselineJourneyGroup(orgId, v) {
  if (v.trigger !== "joined_group" || !(v.triggerFilters || {}).groupId) return;
  const g = await GR.groupById(orgId, v.triggerFilters.groupId);
  if (g && g.kind === "dynamic") await GR.baselineGroup(orgId, g).catch(e => console.error("[journey] group baseline:", e.message));
}
// JOURNEYS-4 · DOES THIS ORG HAVE ANY OPENS TO READ?
async function emailOpenAvailability(orgId) {
  const J = await journeyMod();
  const [r] = await query(
    `SELECT (SELECT COUNT(*) FROM campaign_recipients WHERE org_id=? AND opened_at IS NOT NULL)::int AS steward,
            (SELECT COUNT(*) FROM email_marketing_activity WHERE org_id=? AND (opened OR clicked))::int AS mailchimp`,
    [orgId, orgId]).catch(() => [{ steward: 0, mailchimp: 0 }]);
  return J.emailTriggerAvailability({ stewardOpens: r.steward, mailchimpOpens: r.mailchimp });
}
let app = routers.r1;

// PARITY-3 6a — the morning look, run now for the caller's own org only, so
// a birthday or anniversary journey can be checked without waiting an hour.
// It starts only what the hourly sweep would start anyway (every plan holds
// its event key, so running it twice starts nothing twice).
app.post("/journeys/run-sweep", requireAuth, requireAdmin, wrap(async (req, res) => {
  // DATES-1 — TEST_MODE only: `now` (an instant) pins the clock, so a suite can
  // run the morning look on Nov 30 and Dec 1 in the org's own zone.
  const at = process.env.TEST_MODE === "1" && req.body && req.body.now && !isNaN(Date.parse(String(req.body.now)))
    ? new Date(String(req.body.now)) : undefined;
  const fired = await runJourneySweep(req.user.orgId, { at });
  res.json({ fired });
}));

// ── THREAD-2a · THE JOURNEY ROUTES ────────────────────────────────────────
// Journeys live at Settings → Journeys and are reachable from Fundraising.
// They read and write `cultivation_templates`, because a journey IS one.

// The catalogue: the five presets, the triggers, and what this org has armed.
app.get("/journeys", requireAuth, wrap(async (req, res) => {
  const J = await journeyMod();
  const rows = await query(
    `SELECT * FROM cultivation_templates WHERE org_id=? AND archived_at IS NULL ORDER BY priority DESC, name`,
    [req.user.orgId]);
  // How many people are in each one right now, and how the steps are going.
  const counts = await query(
    `SELECT p.template_id,
            COUNT(*) FILTER (WHERE p.status='active')                       AS active,
            COUNT(*) FILTER (WHERE p.status='done')                         AS completed,
            COUNT(*) FILTER (WHERE p.status='abandoned')                    AS exited,
            COUNT(*)                                                        AS ever
       FROM cultivation_plans p WHERE p.org_id=? AND p.template_id IS NOT NULL
      GROUP BY p.template_id`, [req.user.orgId]);
  const byTpl = new Map(counts.map(c => [c.template_id, c]));
  // FLOWS-20: the header's four counts are the editor panel's own (shared/numbers/journeyCounts.js).
  const shown = await require("../../shared/numbers/journeyCounts").journeyCounts(query, req.user.orgId);
  const shownFor = id => shown.get(id) || { entered: 0, inIt: 0, exited: 0, completed: 0 };
  // AUTO-1: what each journey sent on its own, and what waits to.
  const autoCounts = new Map((await query(
    `SELECT template_id, COUNT(*) FILTER (WHERE status='sent')::int AS sent, COUNT(*) FILTER (WHERE status='scheduled')::int AS waiting,
            COUNT(*) FILTER (WHERE status IN ('skipped','held'))::int AS skipped
       FROM journey_sends WHERE org_id=? GROUP BY template_id`, [req.user.orgId]).catch(() => [])).map(r => [r.template_id, r]));
  const autoOnBy = new Map();
  for (const r of await query(`SELECT template_id, seq FROM journey_auto_steps WHERE org_id=? AND turned_off_at IS NULL ORDER BY seq`, [req.user.orgId]).catch(() => [])) {
    if (!autoOnBy.has(r.template_id)) autoOnBy.set(r.template_id, []);
    autoOnBy.get(r.template_id).push(Number(r.seq));
  }
  // "Nothing is sent without you" stops being true the moment a step sends itself.
  // FIX-73 item 3: and it says what happens today (the org's email off, the pause), the one sentence the dialogs say.
  const JSS = require("./journeySendState"), sendState = autoOnBy.size ? await JSS.orgSendState(query, req.user.orgId) : null;
  const autoSentence = seqs => JSS.sendSentence(sendState, seqs);
  // FIX-4 1c — the stages and tags this org actually uses, so the audience
  // controls offer what is on file rather than a list somebody has to type
  // from memory. Read here, once, beside the filters they belong to.
  const stageRows = await query(
    `SELECT DISTINCT stage FROM donors WHERE org_id=? AND deleted_at IS NULL AND erased_at IS NULL AND stage IS NOT NULL AND stage <> '' ORDER BY stage`,
    [req.user.orgId]).catch(() => []);
  const tagRows = await query(
    `SELECT DISTINCT btrim(tg) AS tag FROM donors d,
       LATERAL jsonb_array_elements_text(
         CASE WHEN coalesce(d.tags,'') ~ '^\\s*\\[' THEN d.tags::jsonb ELSE '[]'::jsonb END) AS tg
      WHERE d.org_id=? AND d.deleted_at IS NULL AND btrim(tg) <> '' ORDER BY 1 LIMIT 200`,
    [req.user.orgId]).catch(() => []);
  // FIX-5 — who a step may name as its owner. The same list Settings shows, so
  // "a named person" means somebody who can actually be handed a step.
  const teamRows = await query(
    `SELECT id, name FROM users WHERE org_id=? AND deactivated_at IS NULL ORDER BY name`,
    [req.user.orgId]).catch(() => []);
  // PARITY-1 Part D — what a trigger or an audience may be narrowed to: this
  // org's groups, funds and campaigns, offered rather than typed.
  const groupOpts = (await GR.listGroups(req.user.orgId).catch(() => [])).map(g => ({ id: g.id, name: g.name, kind: g.kind }));
  const fundOpts = await query(`SELECT id, name FROM fin_funds WHERE org_id=? ORDER BY name`, [req.user.orgId]).catch(() => []);
  const campaignOpts = await query(`SELECT id, name FROM campaigns WHERE org_id=? ORDER BY created_at DESC LIMIT 200`, [req.user.orgId]).catch(() => []);
  const own = await JFD.forList(req.user.orgId, rows);   // FIX-116: the dates she keeps, and each journey's own
  res.json({
    triggers: J.TRIGGERS, dateFields: own.dateFields,
    // DATES-1 — the triggers grouped as people think of them, the yearly-date
    // audiences, and the org's today for "First runs Dec 1, 2026".
    triggerGroups: J.TRIGGER_GROUPS,
    yearlyAudiences: J.YEARLY_AUDIENCES,
    today: orgToday(await orgTz(req.user.orgId)),                 // ORG_TZ_SEAM_OK
    states: J.STATES,
    // JOURNEYS-3 — Journey settings: the touch gap, and the milestones.
    touchGapDays: await journeyTouchGap(req.user.orgId),
    touchGap: { min: J.TOUCH_GAP_MIN, max: J.TOUCH_GAP_MAX, default: J.TOUCH_GAP_DEFAULT },
    hourMilestones: J.HOUR_MILESTONES,
    // JOURNEYS-4 — the outcomes a call or meeting can end with, and whether the
    // email trigger has anything to read in this org.
    taskOutcomes: J.TASK_OUTCOMES,
    triggerAvailability: { email_engaged_no_gift: await emailOpenAvailability(req.user.orgId) },
    groups: groupOpts,
    funds: fundOpts.map(f => ({ id: f.id, name: f.name })),
    campaigns: campaignOpts.map(c => ({ id: c.id, name: c.name })),
    audienceFilters: J.AUDIENCE_FILTERS,
    timingUnits: J.TIMING_UNITS,
    timingFrom: J.TIMING_FROM,
    draftKinds: J.DRAFT_KINDS,
    // EMAIL-1 — a step's draft may start from one of the org's email templates.
    emailTemplates: (await query(`SELECT id, name FROM email_templates WHERE org_id=? AND archived_at IS NULL ORDER BY name`,
      [req.user.orgId]).catch(() => [])).map(t => ({ id: t.id, name: t.name })),
    priority: { min: J.PRIORITY_MIN, max: J.PRIORITY_MAX, default: J.PRIORITY_DEFAULT },
    stages: stageRows.map(r => r.stage),
    // POLISH-2: a machine flag (has-refused-rows:N, shares-id:X) is never a
    // tag she can pick; donorTags.js is the one list of them.
    tags: tagRows.map(r => r.tag).filter(t => !DTAGS.isInternalTag(t)),
    presets: J.PRESETS.map(p => ({ ...p, touches: J.touchesSentence(p.steps) })),
    // FIX-5 — the team, so a step can name a person as its owner instead of
    // always falling to the relationship owner.
    team: teamRows.map(u => ({ id: u.id, name: u.name })),
    countsDefinition: require("../../shared/numbers/journeyCounts").DEFINITION,   // FLOWS-20
    journeys: rows.map(t => ({
      id: t.id, name: t.name, description: withoutInternalNotes(t.description || ""), steps: t.steps, trigger: t.trigger_key,
      amountCents: t.trigger_amount_cents, priority: t.priority,
      audience: t.audience || {},
      audienceSentence: J.audienceSentence(t.audience || {}),
      presetKey: t.preset_key, enabled: !!t.journey_enabled,
      olderTemplate: require("./olderTemplate").olderTemplateNote(t, J.PRESETS, J.touchesSentence),   // POLISH-9
      touches: autoOnBy.has(t.id) ? J.touchesSentence(t.steps || []).replace("Nothing is sent without you.", autoSentence(autoOnBy.get(t.id))) : J.touchesSentence(t.steps || []),
      autoSteps: autoOnBy.get(t.id) || [], sendSentence: autoOnBy.has(t.id) ? autoSentence(autoOnBy.get(t.id)) : null,
      // FIX-5 item 2 — arriving on Journeys opens one, and this is how the page
      // knows which: the most recently edited. `updated_at` is set on every
      // PATCH already, so nothing new has to be recorded for it.
      updatedAt: t.updated_at,
      // PARITY-1 Part D — entered, in it, exited and completed, and the state. FLOWS-20: the four
      // counts are entries of people still on file, the panel's; everIn (every run) only decides the state.
      entered: shownFor(t.id).entered,
      inIt: shownFor(t.id).inIt,
      everIn: Number((byTpl.get(t.id) || {}).ever) || 0,
      completed: shownFor(t.id).completed,
      exited: shownFor(t.id).exited,
      sentAutomatically: Number((autoCounts.get(t.id) || {}).sent) || 0,
      autoWaiting: Number((autoCounts.get(t.id) || {}).waiting) || 0,
      autoSkipped: Number((autoCounts.get(t.id) || {}).skipped) || 0,
      triggerFilters: t.trigger_filters || {}, fieldDate: own.of.get(t.id),
      exclusive: !!t.exclusive,
      state: J.journeyState({ enabled: !!t.journey_enabled, everEnabled: !!t.ever_enabled,
        archived: !!t.archived_at, everIn: Number((byTpl.get(t.id) || {}).ever) || 0 }),
    })),
  });
}));

// ── FIX-5 item 6 · WHAT A BIG GIFT IS HERE, FROM THEIR OWN FILE ───────────
// The Major donor journey needs a number and there is no universal one, so the
// old screen refused to save and printed the refusal in terracotta — an error
// for not yet having answered a question nobody had been asked. The question is
// asked up front instead, with a SUGGESTION from this organisation's own gifts:
// the 90th percentile single gift, which is the size the top tenth of their
// gifts start at. Every number opens, so the rows behind it come back with it.
//
// A GET, and it writes nothing.
app.get("/journeys/suggest-big-gift", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [agg] = await query(
    `SELECT COUNT(*)::int n,
            percentile_disc(0.9) WITHIN GROUP (ORDER BY amount)::float p90,
            MAX(amount)::float top
       FROM gifts WHERE org_id=? AND ${require("../../shared/numbers/money").GIFT("gifts")}`, [orgId]);
  const n = Number(agg?.n) || 0;
  // A file with almost nothing in it cannot suggest anything honestly. $1,000
  // is offered as a STARTING POINT and said to be one, rather than dressed up
  // as something read out of their data.
  if (n < 20) {
    return res.json({
      cents: 100000, fromTheirData: false, gifts: 0,
      sentence: "There are not enough gifts on file yet to read a number out of them, so this is a common starting point. Change it to whatever a big gift is for you.",
      rows: [],
    });
  }
  // Rounded to a number a person would say out loud. $2,647 is arithmetic;
  // $2,500 is an answer.
  const p90 = Number(agg.p90) || 0;
  const step = p90 >= 25000 ? 5000 : p90 >= 10000 ? 2500 : p90 >= 2500 ? 500 : p90 >= 500 ? 100 : 25;
  // Rounded on purpose, and it is not a gift: it is a THRESHOLD being offered
  // for her to accept or type over, and it is carried in cents from here on.
  const suggested = Math.max(step, Math.round(p90 / step) * step);
  const DDp = await import("../../shared/displayDate.js");
  const rows = await query(
    `SELECT g.id, g.amount::float amount, g.date, ${require("../../shared/numbers/giftPerson").PERSON_ID("d")} AS donor_id, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name
       FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
      WHERE g.org_id=? AND g.amount >= ? AND ${require("../../shared/numbers/money").GIFT("g")} AND d.deleted_at IS NULL
      ORDER BY g.amount DESC LIMIT 200`, [orgId, suggested]);
  res.json({
    cents: Math.round(suggested * 100), fromTheirData: true, gifts: n,
    sentence: `The top tenth of your ${n.toLocaleString("en-US")} gifts start at about $${suggested.toLocaleString("en-US")}. `
      + `${rows.length} gift${rows.length === 1 ? "" : "s"} on file ${rows.length === 1 ? "is" : "are"} that size or larger.`,
    // sentenceMoney, not Math.round: these are real gifts, and a gift of
    // $4,000.50 shown as $4,001 in the rows behind a number is the whole
    // reason the money seam exists.
    rows: rows.map(r => ({ id: r.donor_id, giftId: r.id, name: r.donor_name,
      reason: `${sentenceMoney(r.amount)} on ${DDp.displayDate(r.date)}` })),
  });
}));

// JOURNEYS-5: what turning a journey on sets going, before the click (a GET).
require("./journeyTurnOn").register(app, { query, requireAuth, wrap, journeyMod, planMod, orgTime, orgToday, orgTz, JFD });
JFD.register(app, { requireAuth, wrap, journeyMod, orgToday, orgTz });

// Create one, from a preset or from scratch. `presetKey` fills the steps; the
// body may then override any of them, which is what "pick a preset, adjust"
// means in the onboarding step.
app.post("/journeys", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const J = await journeyMod();
  const b = req.body || {};
  const preset = b.presetKey ? J.presetByKey(String(b.presetKey)) : null;
  if (b.presetKey && !preset) return res.status(400).json({ error: "unknown_preset", message: "There is no preset by that name." });

  // ── FIX-10 Part C · RE-RUNNING ONBOARDING NEVER CLONES A JOURNEY ─────────
  // Onboarding's preset picker POSTs here the first time a preset is tapped
  // and caches the new id in memory. Walk the wizard a second time and that
  // cache is gone, so the same tap made a SECOND row from the same preset:
  // two journeys, same trigger, same steps, and whichever got armed would fire
  // beside its twin. The preset key is the identity. If a live journey already
  // came from this preset, that journey IS the answer, and "Use this one"
  // opens it. The ORIGINAL, by created_at, so a deliberate duplicate (which
  // carries the preset key too) never shadows the one onboarding made.
  //
  // Only the preset path is affected: a hand-built journey has no preset key,
  // so POSTing two of those still makes two, which is what the button says.
  if (preset) {
    const [already] = await query(
      `SELECT * FROM cultivation_templates WHERE org_id=? AND preset_key=? AND archived_at IS NULL
        ORDER BY created_at ASC, id ASC LIMIT 1`, [req.user.orgId, preset.key]);
    // POLISH-9: a never-used draft copied from an older version takes the template's steps now.
    if (already && require("./olderTemplate").olderTemplateOf(already, J.PRESETS)) {
      await run("UPDATE cultivation_templates SET steps=?::jsonb, updated_at=NOW() WHERE id=? AND org_id=?", [JSON.stringify(preset.steps), already.id, req.user.orgId]);
      already.steps = preset.steps;
    }
    if (already) {
      return res.json({
        id: already.id, name: already.name, description: withoutInternalNotes(already.description),
        trigger: already.trigger_key, priority: already.priority,
        steps: already.steps, amountCents: already.trigger_amount_cents,
        audience: already.audience || {}, presetKey: already.preset_key,
        enabled: !!already.journey_enabled,
        touches: J.touchesSentence(already.steps || []),
        existing: true,
        sentence: `You already have "${already.name}" from this one. Opening it instead of making a second.`,
      });
    }
  }

  const input = {
    name: b.name || (preset && preset.name),
    description: b.description !== undefined ? b.description : (preset && preset.blurb),
    trigger: b.trigger || (preset && preset.trigger),
    priority: b.priority !== undefined ? b.priority : (preset && preset.priority),
    amountCents: b.amountCents,
    audience: b.audience,
    triggerFilters: b.triggerFilters || (preset && preset.triggerFilters),
    steps: Array.isArray(b.steps) && b.steps.length ? b.steps : (preset && preset.steps),
    exclusive: b.exclusive !== undefined ? b.exclusive === true : !!(preset && preset.exclusive),
  };
  // JOURNEYS-3 — a ready-made step that names an EMAIL-1 starter drafts from
  // the org's own copy of that email, saved from the starter if it has none.
  if (Array.isArray(input.steps)) {
    input.steps = await Promise.all(input.steps.map(async st => {
      if (!st || !st.starter || st.draft) return st;
      const tid = await require("../../routes/emailTemplates").ensureStarterTemplate(req.user.orgId, st.starter, actor(req)).catch(() => null);
      return tid ? { ...st, draft: `template:${tid}` } : st;
    }));
  }
  const v = J.validateJourney(input);
  if (!v.ok) return res.status(400).json({ error: "invalid_journey", errors: v.errors, message: v.errors[0].message });
  // FIX-19: a step owned by a named person names an active user of this org.
  const stepOwners = await OU.orgUsers(req.user.orgId, v.steps.map(st => st.ownerId));
  if (!stepOwners.ok) return OU.refuse(res, "steps.ownerId");

  const refused = await journeyRefsRefused(req.user.orgId, v);
  if (refused) return res.status(404).json(refused);
  const offRefusal = b.enabled === true ? await journeyCannotRun(req.user.orgId, v.trigger, v.steps, v) : null;
  if (offRefusal) return res.status(409).json(offRefusal);

  const id = newId("ct");
  await run(
    `INSERT INTO cultivation_templates (id,org_id,name,description,steps,trigger_key,trigger_amount_cents,priority,audience,preset_key,journey_enabled,created_by,created_by_name,trigger_filters,ever_enabled,exclusive)
     VALUES (?,?,?,?,?::jsonb,?,?,?,?::jsonb,?,?,?,?,?::jsonb,?,?)`,
    [id, req.user.orgId, v.name, v.description, JSON.stringify(v.steps), v.trigger, v.amountCents, v.priority,
     JSON.stringify(v.audience),
     preset ? preset.key : null,
     // ARMED ONLY IF ASKED. Creating a journey and having it start firing at
     // people in the same breath is not a thing anybody wants by surprise.
     b.enabled === true, actor(req).id, actor(req).name, JSON.stringify(v.triggerFilters || {}), b.enabled === true, v.exclusive]);
  if (b.enabled === true) await baselineJourneyGroup(req.user.orgId, v);
  await JFD.startNow(req.user.orgId, v, b.enabled === true);
  const [row] = await query("SELECT * FROM cultivation_templates WHERE id=? AND org_id=?", [id, req.user.orgId]);
  res.status(201).json({ id, name: v.name, description: v.description, trigger: v.trigger, priority: v.priority,
    steps: v.steps, audience: v.audience, enabled: !!row.journey_enabled, exclusive: !!row.exclusive, touches: J.touchesSentence(v.steps) });
}));

// ── FIX-5 item 5 · DUPLICATE A WHOLE JOURNEY ─────────────────────────────
// The way an org gets its second journey: copy the one that works and change
// two things. The copy arrives OFF, whatever the original was — two journeys
// firing on the same trigger the moment you press "duplicate" is the surprise
// this build exists to remove.
app.post("/journeys/:id/duplicate", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const J = await journeyMod();
  const [cur] = await query("SELECT * FROM cultivation_templates WHERE id=? AND org_id=? AND archived_at IS NULL",
    [req.params.id, req.user.orgId]);
  if (!cur) return res.status(404).json({ error: "Not found" });
  // "New donor, first year (copy)", then "(copy 2)" — a name nobody has to
  // think about, and never a silent second row with the identical name.
  const existing = (await query(
    `SELECT name FROM cultivation_templates WHERE org_id=? AND archived_at IS NULL`, [req.user.orgId]))
    .map(r => String(r.name || "").toLowerCase());
  let name = `${cur.name} (copy)`;
  for (let n = 2; existing.includes(name.toLowerCase()); n++) name = `${cur.name} (copy ${n})`;

  const v = J.validateJourney({ name, description: cur.description, trigger: cur.trigger_key,
    priority: cur.priority, amountCents: cur.trigger_amount_cents, audience: cur.audience, steps: cur.steps,
    triggerFilters: cur.trigger_filters || {} });
  if (!v.ok) return res.status(400).json({ error: "invalid_journey", errors: v.errors, message: v.errors[0].message });
  const id = newId("ct");
  await run(
    `INSERT INTO cultivation_templates (id,org_id,name,description,steps,trigger_key,trigger_amount_cents,priority,audience,preset_key,journey_enabled,created_by,created_by_name,trigger_filters,exclusive)
     VALUES (?,?,?,?,?::jsonb,?,?,?,?::jsonb,?,false,?,?,?::jsonb,?)`,
    [id, req.user.orgId, v.name, v.description, JSON.stringify(v.steps), v.trigger, v.amountCents, v.priority,
     JSON.stringify(v.audience), cur.preset_key, actor(req).id, actor(req).name, JSON.stringify(v.triggerFilters || {}), !!cur.exclusive]);
  res.status(201).json({ id, name: v.name, copiedFrom: cur.id, enabled: false,
    sentence: `"${v.name}" is a copy of "${cur.name}" and it is off. Nothing starts until you turn it on.` });
}));

// ── FIX-5 item 5 · DELETE, WITH AN UNDO ──────────────────────────────────
// Archived, never deleted: applied plans point at this id and a plan whose
// origin vanished is a record with a hole in it. Archiving also makes the undo
// trivial and exact — it is the same row, put back.
// TRASH-1 item 3: through the one remove (removal.js, kind "journey"): archived
// and turned off, recorded in the trash, so Recent changes can undo it too.
app.delete("/journeys/:id", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) =>
  require("../../routes/removal").removeThrough(req, res, "journey", req.params.id, { id: req.params.id, deleted: true, undoable: true })));


app.post("/journeys/:id/restore", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const { changes } = await run(
    `UPDATE cultivation_templates SET archived_at=NULL, updated_at=NOW()
      WHERE id=? AND org_id=? AND archived_at IS NOT NULL`, [req.params.id, req.user.orgId]);
  if (!changes) return res.status(404).json({ error: "Not found" });
  // TRASH-1: the removal's trash row closes with it, so it is not offered twice.
  await run(`UPDATE deleted_records SET restored_at=NOW() WHERE org_id=? AND record_id=? AND table_name='removal:archive' AND restored_at IS NULL`,
    [req.user.orgId, req.params.id]);
  const [row] = await query("SELECT * FROM cultivation_templates WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  res.json({ id: row.id, name: row.name, restored: true, enabled: false,
    sentence: `"${row.name}" is back, and it is off.` });
}));

// ── FIX-5 item 5 · WHO A CHANGE REACHES, BEFORE IT IS SAVED ──────────────
// A GET that writes nothing, and it tells the truth rather than the reassuring
// version. Saving a journey does NOT rewrite the people already in it — their
// steps were copied when they entered, on purpose, so somebody three touches
// into seven cannot silently acquire two more. So the honest sentence is "these
// people are in it, and saving leaves them where they are", plus the count that
// WOULD move if she asks for it (`retimeExisting` on the PATCH).
app.get("/journeys/:id/affects", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [t] = await query("SELECT * FROM cultivation_templates WHERE id=? AND org_id=? AND archived_at IS NULL",
    [req.params.id, orgId]);
  if (!t) return res.status(404).json({ error: "Not found" });
  const rows = await query(
    `SELECT d.id, d.name, p.applied_on,
            (SELECT COUNT(*) FROM cultivation_plan_steps s WHERE s.plan_id=p.id AND s.status='pending')::int pending,
            (SELECT MIN(s.due_date) FROM cultivation_plan_steps s WHERE s.plan_id=p.id AND s.status='pending') next_due
       FROM cultivation_plans p JOIN donors d ON d.erased_at IS NULL AND d.id=p.donor_id AND d.org_id=p.org_id
      WHERE p.org_id=? AND p.template_id=? AND p.status='active' AND d.deleted_at IS NULL
      ORDER BY d.name LIMIT 500`, [orgId, t.id]);
  const movable = rows.filter(r => Number(r.pending) > 0);
  res.json({
    journeyId: t.id, name: t.name, inIt: rows.length, movable: movable.length,
    enabled: !!t.journey_enabled,
    sentence: rows.length === 0
      ? "Nobody is in this journey yet, so this change only affects people who enter it from now on."
      : `${rows.length} ${rows.length === 1 ? "person is" : "people are"} in this journey. `
        + `Their steps were copied when they entered, so saving leaves them where they are. `
        + `It changes what happens to everybody who enters from now on.`,
    moveSentence: movable.length
      ? `This moves ${movable.length} ${movable.length === 1 ? "person's" : "people's"} next step.`
      : "There is no step still to come on anybody in it, so there is nothing to move.",
    donors: movable.map(r => ({ id: r.id, name: r.name,
      reason: `${r.pending} step${Number(r.pending) === 1 ? "" : "s"} still to come${r.next_due ? `, next on ${r.next_due}` : ""}` })),
  });
}));

app.patch("/journeys/:id", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const J = await journeyMod();
  const [cur] = await query("SELECT * FROM cultivation_templates WHERE id=? AND org_id=? AND archived_at IS NULL",
    [req.params.id, req.user.orgId]);
  if (!cur) return res.status(404).json({ error: "Not found" });
  const b = req.body || {};
  const v = J.validateJourney({
    name: b.name !== undefined ? b.name : cur.name,
    description: withoutInternalNotes(b.description !== undefined ? b.description : cur.description),
    trigger: b.trigger !== undefined ? b.trigger : cur.trigger_key,
    priority: b.priority !== undefined ? b.priority : cur.priority,
    amountCents: b.amountCents !== undefined ? b.amountCents : cur.trigger_amount_cents,
    audience: b.audience !== undefined ? b.audience : cur.audience,
    triggerFilters: b.triggerFilters !== undefined ? b.triggerFilters : cur.trigger_filters,
    steps: b.steps !== undefined ? b.steps : cur.steps,
  });
  if (!v.ok) return res.status(400).json({ error: "invalid_journey", errors: v.errors, message: v.errors[0].message });
  // FIX-19: a step owned by a named person names an active user of this org.
  const stepOwners = await OU.orgUsers(req.user.orgId, v.steps.map(st => st.ownerId));
  if (!stepOwners.ok) return OU.refuse(res, "steps.ownerId");
  const refused = await journeyRefsRefused(req.user.orgId, v, cur);
  if (refused) return res.status(404).json(refused);
  const sendsItself = await JFD.sendsItself(req.user.orgId, v, cur.id);
  if (sendsItself) return res.status(409).json(sendsItself);
  const enabledNow = b.enabled !== undefined ? b.enabled === true : !!cur.journey_enabled;
  const exclusiveNow = b.exclusive !== undefined ? b.exclusive === true : !!cur.exclusive;
  const offRefusal = enabledNow ? await journeyCannotRun(req.user.orgId, v.trigger, v.steps, v) : null;
  if (offRefusal) return res.status(409).json(offRefusal);
  await run(
    `UPDATE cultivation_templates SET name=?, description=?, steps=?::jsonb, trigger_key=?, trigger_amount_cents=?,
       priority=?, audience=?::jsonb, journey_enabled=?, trigger_filters=?::jsonb,
       ever_enabled = (ever_enabled OR ?), exclusive=?, updated_at=NOW() WHERE id=? AND org_id=?`,
    [v.name, v.description, JSON.stringify(v.steps), v.trigger, v.amountCents, v.priority,
     JSON.stringify(v.audience),
     enabledNow, JSON.stringify(v.triggerFilters || {}), enabledNow, exclusiveNow,
     req.params.id, req.user.orgId]);
  if (enabledNow) await baselineJourneyGroup(req.user.orgId, v);
  // FLOWS-19 item 3: turned back on, the people who waited while it was paused are picked up.
  const resumed = enabledNow && !cur.journey_enabled ? await require("../shared/journeyPaused").resume({ query, advanceCultivationPlan }, req.user.orgId, req.params.id, actor(req)) : 0;

  // CHANGING A JOURNEY DOES NOT REWRITE THE PEOPLE ALREADY IN IT. Their steps
  // were copied when they entered, exactly as a plan's are — somebody who has
  // already had three of seven touches must not silently acquire two more.
  //
  // FIX-5 — UNLESS SHE ASKS. `retimeExisting` is the opt-in the confirm dialog
  // offers after showing her exactly who it reaches, and it moves PENDING steps
  // only: a step that is open, done or skipped has already happened to somebody
  // and is not ours to rewrite. The dates are recomputed from each plan's own
  // `applied_on`, so two people who entered in different weeks stay in their own
  // weeks rather than being dragged onto a shared date.
  let moved = 0, movedPeople = 0;
  if (b.retimeExisting === true) {
    const FD = await import("../../shared/fieldDate.js");
    const plans = await query(
      `SELECT id, applied_on, field_date FROM cultivation_plans
        WHERE org_id=? AND template_id=? AND status='active'`, [req.user.orgId, req.params.id]);
    for (const p of plans) {
      let any = false;
      for (let i = 0; i < v.steps.length; i++) {
        // FIX-116: from a date she keeps, the steps count from that date's window, never before the day they started.
        const due = p.field_date ? FD.stepDay(FD.addDays(p.field_date.date, -FD.fieldDateSettings(v.triggerFilters).daysBefore), v.steps[i].offsetDays, String(p.applied_on).slice(0, 10))
          : orgTime.addDays(String(p.applied_on).slice(0, 10), Number(v.steps[i].offsetDays) || 0);
        const { changes } = await run(
          `UPDATE cultivation_plan_steps SET due_date=?, label=?, step_type=?
            WHERE plan_id=? AND org_id=? AND seq=? AND status='pending'`,
          [due, v.steps[i].label, v.steps[i].type, p.id, req.user.orgId, i + 1]);
        if (changes) { moved += changes; any = true; }
      }
      if (any) movedPeople++;
    }
  }

  await JFD.startNow(req.user.orgId, v, enabledNow);
  res.json({ id: req.params.id, name: v.name, description: v.description, trigger: v.trigger, priority: v.priority,
    steps: v.steps, audience: v.audience, exclusive: exclusiveNow, touches: J.touchesSentence(v.steps),
    movedPeople, movedSteps: moved, resumedPeople: resumed,
    note: b.retimeExisting === true
      ? `${movedPeople} ${movedPeople === 1 ? "person's" : "people's"} steps still to come were moved to the new timing. Steps already done were left alone.`
      : "People already in this journey keep the steps they entered with." });
}));

// Who would qualify right now — the count the "apply to people who already
// qualify" offer opens. A GET, and it writes nothing.
//
// JOURNEYS-3 · COUNTED HONESTLY BEFORE THE CLICK. One read of who qualifies,
// one read of the journeys they are already in, and the split is done here:
// who will join, who is already in this one, who is in a journey marked "only
// one of these at a time" that ranks the same or higher (they stay), and who
// is in other journeys (they join too, spaced a week apart, unless she says
// leave them where they are). The apply route uses the same split, so the
// button's number and the result cannot disagree.
async function applySplit(orgId, t, days, audience, joinOthers = true) {
  const found = await qualifyingDonors(orgId, t, days, audience), ids = (found || []).map(r => r.id);
  const out = { qualify: ids.length, willJoin: [], alreadyIn: [], beenThrough: [], blocked: [], inOthers: [], noContact: [], noAsk: [], noLookBack: !found };
  if (!ids.length) return out;
  const J = await journeyMod();
  const asks = J.journeyAsks(t.steps);
  const [people, held] = await Promise.all([
    query(`SELECT id, name, deceased, do_not_contact, do_not_solicit FROM donors WHERE org_id=? AND id = ANY(?::text[]) AND deleted_at IS NULL AND erased_at IS NULL`, [orgId, ids]),
    // FIX-265: a group has no window, so its journey also reads who has been in it before (never by an add that was undone).
    // Without that, a later press would put everybody who finished through it again.
    query(`SELECT p.donor_id, p.template_id, p.template_name, p.priority, p.status, COALESCE(ct.exclusive, false) AS exclusive
             FROM cultivation_plans p LEFT JOIN cultivation_templates ct ON ct.id = p.template_id AND ct.org_id = p.org_id
            WHERE p.org_id=? AND p.donor_id = ANY(?::text[]) AND (p.status='active' OR (p.status <> 'active' AND p.template_id=? AND NOT EXISTS (
                    SELECT 1 FROM journey_batches jb WHERE jb.id = p.batch_id AND jb.org_id = p.org_id AND (jb.undo_started_at IS NOT NULL OR jb.undone_at IS NOT NULL))))`,
      [orgId, ids, t.trigger_key === "joined_group" ? t.id : null]),
  ]);
  const plans = held.filter(p => p.status === "active"), been = new Set(held.filter(p => p.status !== "active").map(p => p.donor_id));
  const nameOf = new Map(people.map(d => [d.id, d.name]));
  const flagsOf = new Map(people.map(d => [d.id, d]));
  const byDonor = new Map();
  for (const p of plans) (byDonor.get(p.donor_id) || byDonor.set(p.donor_id, []).get(p.donor_id)).push(p);
  for (const id of ids) {
    if (!nameOf.has(id)) continue;
    const mine = byDonor.get(id) || [];
    const row = { id, name: nameOf.get(id), journeys: mine.map(p => p.template_name) };
    // JOURNEYS-4 — the engine's own entry rules, so the preview counts the
    // people the apply would actually put in.
    const f = flagsOf.get(id) || {};
    if (f.deceased === true || f.do_not_contact === true) { out.noContact.push(row); continue; }
    if (asks && f.do_not_solicit === true) { out.noAsk.push(row); continue; }
    if (mine.some(p => p.template_id === t.id)) { out.alreadyIn.push(row); continue; }
    if (been.has(id)) { out.beenThrough.push(row); continue; }
    const higher = t.exclusive && mine.find(p => p.exclusive && Number(p.priority) >= Number(t.priority));
    if (higher) { out.blocked.push({ ...row, journeys: [higher.template_name] }); continue; }
    if (mine.length) { out.inOthers.push(row); if (joinOthers) out.willJoin.push(row); continue; }
    out.willJoin.push(row);
  }
  return out;
}
// A start that is a moment, not something still on file ("Their stage changes"): there is nobody to count, and "0 qualify" would read as a finding.
function noLookBackSentence(J, t) {
  if (t.trigger_key === "by_hand") return "You choose who goes in this journey, so there is nobody for Steward to find. Pick people on the Donors list and add them there.";
  return `Steward can't look back for the start "${(J.triggerByKey(t.trigger_key) || {}).label || "this one"}", so it can't say who already qualifies. The journey starts for people from now on. To put somebody in today, pick them on the Donors list and add them there.`;
}
function applySentence(split, joinOthers) {
  const n = k => `${k} ${k === 1 ? "person" : "people"}`;
  const parts = [`${split.qualify} qualify.`, `${split.willJoin.length} will join.`];
  if (split.noContact && split.noContact.length) parts.push(`${n(split.noContact.length)} ${split.noContact.length === 1 ? "is" : "are"} deceased or asked not to be contacted, and will not join.`);
  if (split.noAsk && split.noAsk.length) parts.push(`${n(split.noAsk.length)} ${split.noAsk.length === 1 ? "is" : "are"} marked do not solicit, and this journey asks for money, so they will not join.`);
  if (split.alreadyIn.length) parts.push(`${n(split.alreadyIn.length)} ${split.alreadyIn.length === 1 ? "is" : "are"} already in it.`);
  if (split.beenThrough.length) parts.push(`${n(split.beenThrough.length)} ${split.beenThrough.length === 1 ? "has" : "have"} been in it before, and will not join again.`);
  if (split.blocked.length) parts.push(`${split.blocked.length} ${split.blocked.length === 1 ? "is" : "are"} already in a journey that ranks higher.`);
  if (split.inOthers.length) parts.push(joinOthers
    ? `${split.inOthers.length} ${split.inOthers.length === 1 ? "is" : "are"} in another journey and will join too, with touches spaced out.`
    : `${split.inOthers.length} ${split.inOthers.length === 1 ? "is" : "are"} in another journey and will be left where they are.`);
  return parts.join(" ");
}
app.get("/journeys/:id/qualifying", requireAuth, wrap(async (req, res) => {
  const J = await journeyMod();
  const [t] = await query("SELECT * FROM cultivation_templates WHERE id=? AND org_id=? AND archived_at IS NULL",
    [req.params.id, req.user.orgId]);
  if (!t) return res.status(404).json({ error: "Not found" });
  const days = Math.min(365, Math.max(1, Number(req.query.days) || 90));
  // FIX-4 1c — the audience arrives as a JSON query parameter so this stays a
  // GET that writes nothing. A parameter that will not parse is treated as no
  // filter at all, which is the wider set and therefore the honest failure:
  // the count says more people than it should rather than fewer.
  let audience = {};
  try { audience = J.validateAudience(req.query.audience ? JSON.parse(String(req.query.audience)) : {}); }
  catch { audience = {}; }
  const joinOthers = String(req.query.joinOthers || "true") !== "false";
  const split = await applySplit(req.user.orgId, t, days, audience, joinOthers);
  const no = await JA.notActiveSentence(query, J, req.user.orgId, t);   // FIX-324: said with the count, before the press is offered
  res.json({ journeyId: t.id, name: t.name, days, audience, joinOthers, notActive: no ? no.sentence : null,
    count: split.qualify, willJoin: split.willJoin.length,
    donorIds: split.willJoin.map(r => r.id).slice(0, 2000),
    alreadyIn: split.alreadyIn.slice(0, 200), blocked: split.blocked.slice(0, 200), inOthers: split.inOthers.slice(0, 200),
    audienceSentence: J.audienceSentence(audience),
    filters: J.AUDIENCE_FILTERS,
    noLookBack: split.noLookBack,
    sentence: split.noLookBack ? noLookBackSentence(J, t) : applySentence(split, joinOthers),
    window: split.noLookBack ? "" : t.trigger_key === "joined_group" ? "They are in the group today." : t.trigger_key === "field_date" ? "Their date is inside its window today." : `Their trigger happened in the last ${days} days.` });
}));

// ── THREAD-2b 1 · THE LIVE PREVIEW, ON A REAL DONOR ─────────────────────
// The builder shows what this journey would do to somebody who actually
// exists, with the dates it would actually produce. Invented dates on an
// invented person would let a retiming mistake look fine right up until it
// reached a real record.
//
// WHICH DONOR: the most recent one whose trigger genuinely applies — the
// newest first-time giver for a first_gift journey, the newest big gift for
// gift_over. Falling back to "any donor" would be a preview of something
// that would never happen to them.
//
// A GET, and it writes NOTHING. No plan, no steps, no thread. It is
// arithmetic on a date.
app.get("/journeys/:id/preview", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [t] = await query("SELECT * FROM cultivation_templates WHERE id=? AND org_id=? AND archived_at IS NULL",
    [req.params.id, orgId]);
  if (!t) return res.status(404).json({ error: "Not found" });
  const J = await journeyMod();
  const PL = await planMod();
  const DD = await import("../../shared/displayDate.js");

  // The donor, and the DATE THE TRIGGER WOULD HAVE FIRED ON — which is what
  // the offsets count from, not today. A first gift in October means month 3
  // is January, and a preview that said "three months from today" would be
  // showing a different journey from the one that runs.
  let donor = null, basis = null, from = null;
  const newestGift = async (minCents) => (await query(
    `SELECT d.id, d.name, g.date, g.amount FROM donors d
       JOIN gifts g ON g.donor_id=d.id AND g.org_id=d.org_id
      WHERE d.org_id=? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND g.date IS NOT NULL AND g.date <> '' AND ${require("../../shared/numbers/money").GIFT("g")}
        ${minCents ? "AND ROUND(g.amount*100) >= " + Number(minCents) : ""}
      ORDER BY g.date DESC NULLS LAST LIMIT 1`, [orgId]))[0] || null;

  if (t.trigger_key === "first_gift") {
    const [r] = await query(
      `SELECT d.id, d.name, MIN(g.date) AS date, MAX(g.amount) AS amount
         FROM donors d JOIN gifts g ON g.donor_id=d.id AND g.org_id=d.org_id
        WHERE d.org_id=? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND g.date IS NOT NULL AND g.date <> '' AND ${require("../../shared/numbers/money").GIFT("g")}
        GROUP BY d.id, d.name HAVING COUNT(g.id)=1
        ORDER BY MIN(g.date) DESC LIMIT 1`, [orgId]);
    if (r) { donor = r; from = String(r.date).slice(0, 10);
             basis = `First gift $${Number(r.amount).toLocaleString("en-US")} · ${DD.displayDate(from)}`; }
  } else if (t.trigger_key === "gift_over") {
    const r = await newestGift(Number(t.trigger_amount_cents) || 0);
    if (r) { donor = r; from = String(r.date).slice(0, 10);
             basis = `Gift $${Number(r.amount).toLocaleString("en-US")} · ${DD.displayDate(from)}`; }
  }
  if (!donor) {
    const r = await newestGift(0);
    if (r) { donor = r; from = String(r.date).slice(0, 10); basis = `Most recent gift · ${DD.displayDate(from)}`; }
  }
  // DATES-1 — a date every year counts from the next time that date comes
  // round, in the org's own calendar, not from anybody's gift.
  if (t.trigger_key === "yearly_date") {
    const tf = t.trigger_filters || {};
    const TS = await import("../../shared/taskShape.js");
    const today0 = orgToday(await orgTz(orgId));                 // ORG_TZ_SEAM_OK
    if (J.validMonthDay(Number(tf.month), Number(tf.day))) {
      from = TS.nextYearlyOn(Number(tf.month), Number(tf.day), today0);
      if (!donor) { const [any] = await query(`SELECT id, name FROM donors WHERE org_id=? AND deleted_at IS NULL AND erased_at IS NULL ORDER BY created_at DESC LIMIT 1`, [orgId]); donor = any || null; }
      basis = `${J.firstRunSentence(Number(tf.month), Number(tf.day), today0).replace(/\.$/, "")}`;
    }
  }
  // SENDS-1 (W-1107-Fundraising-27X): a birthday journey counts from the day the
  // sweep would start it (shared/birthday.js birthdayJourneyStart, the run's own
  // rule), for the person whose birthday comes round first. Never a gift or join date.
  if (t.trigger_key === "birthday") {
    const B = await import("../../shared/birthday.js");
    const today0 = orgToday(await orgTz(orgId));                 // ORG_TZ_SEAM_OK
    const lead = Number((t.trigger_filters || {}).daysBefore) || 0;
    const born = await query(`SELECT id, name, birth_month, birth_day FROM donors WHERE org_id=? AND deleted_at IS NULL
                                AND birth_month IS NOT NULL AND birth_day IS NOT NULL LIMIT 5000`, [orgId]);
    let best = null;
    for (const r of born) {
      const s = B.birthdayJourneyStart(Number(r.birth_month), Number(r.birth_day), today0, lead);
      if (s && (!best || s < best.start)) best = { r, start: s };
    }
    if (best) {
      donor = { id: best.r.id, name: best.r.name }; from = best.start;
      basis = `Birthday ${B.birthdayLabel(Number(best.r.birth_month), Number(best.r.birth_day))} · starts ${DD.displayDate(from)}${lead ? `, ${lead} ${lead === 1 ? "day" : "days"} before` : ""}`;
    } else { donor = null; from = null; }
    if (!donor) return res.json({ donor: null, steps: [], why: "Nobody on file has a birthday yet, so there is no one to preview this on." });
  }
  // FIX-116: a date she keeps, on the first person whose start is still ahead.
  let own = null;
  if (t.trigger_key === "field_date") {
    own = await JFD.preview(orgId, t, orgToday(await orgTz(orgId)), t.steps || []);                 // ORG_TZ_SEAM_OK
    donor = own.donor || null; from = own.from; basis = own.basis;
  }
  if (!donor && !(own && own.why)) return res.json({ donor: null, steps: [], why: "Nobody on file yet to preview this on." });

  // ── FIX-5 · THE CHAIN'S STATES COME FROM A REAL PLAN WHEN THERE IS ONE ──
  // The chain shows done, today and still-to-come at a glance, and those words
  // have to MEAN something. So the preview prefers somebody who is ACTUALLY in
  // this journey: their real steps, with the real statuses the Thread engine
  // set. Only when nobody is in it does it fall back to the arithmetic above,
  // and then a step is "past", "today" or "upcoming" by its date, never "done"
  // — because nothing has been done, and the caption says which it is showing.
  const today = orgToday(await orgTz(orgId));                           // ORG_TZ_SEAM_OK
  const [live] = await query(
    `SELECT p.id, p.applied_on, d.id AS donor_id, d.name
       FROM cultivation_plans p JOIN donors d ON d.erased_at IS NULL AND d.id=p.donor_id AND d.org_id=p.org_id
      WHERE p.org_id=? AND p.template_id=? AND p.status='active' AND d.deleted_at IS NULL
      ORDER BY p.applied_on DESC LIMIT 1`, [orgId, t.id]);
  if (live) {
    const real = await query(
      `SELECT seq, label, due_date, status FROM cultivation_plan_steps
        WHERE org_id=? AND plan_id=? ORDER BY seq`, [orgId, live.id]);
    if (real.length) {
      return res.json({
        donor: { id: live.donor_id, name: live.name,
                 basis: `In this journey since ${DD.displayDate(String(live.applied_on).slice(0, 10))}` },
        from: String(live.applied_on).slice(0, 10),
        live: true,
        steps: real.map(s => ({
          seq: s.seq, label: s.label, dueDate: s.due_date,
          // done and skipped both read as behind them; open is what they are on
          // now, and it is the step the emerald ring belongs to.
          state: s.status === "done" || s.status === "skipped" ? "done"
               : s.status === "open" || s.due_date === today ? "today"
               : s.due_date < today ? "past" : "upcoming",
        })),
        legend: "This is somebody really in it. Filled steps are behind them, the ring is where they are now.",
        touches: J.touchesSentence(t.steps || []),
      });
    }
  }

  if (!donor) return res.json({ donor: null, steps: [], why: own.why });
  const v = J.validateJourney({ name: t.name, trigger: t.trigger_key, priority: t.priority,
                                amountCents: t.trigger_amount_cents, steps: t.steps, triggerFilters: t.trigger_filters || {} });
  const steps = own ? own.steps : PL.planFromTemplate({ steps: v.steps, today: from }, orgTime.addDays);
  // JOURNEYS-5: a step for another size of gift is marked, not dated, for this person.
  const giftCents = donor.amount != null ? Math.round(Number(donor.amount) * 100) : null;
  res.json({
    donor: { id: donor.id, name: donor.name, basis },
    from,
    live: false,
    steps: steps.map((s, i) => ({ seq: s.seq, label: s.label, dueDate: s.dueDate,
      ...((v.steps[i] || {}).giftBand && !J.inGiftBand(v.steps[i].giftBand, giftCents) ? { otherGift: J.giftBandWords(v.steps[i].giftBand) } : {}),
      draft: (v.steps[i] || {}).draft || null,
      state: s.dueDate === today ? "today" : s.dueDate < today ? "past" : "upcoming" })),
    legend: "Nobody is in this journey yet, so these are the dates it would have produced for this person. Change a step and they move.",
    touches: J.touchesSentence(v.steps),
  });
}));

// ── THREAD-2b 6 · HOW A JOURNEY IS GOING, AND WHAT IT DOES NOT CLAIM ─────
//
// Four numbers per journey: how many people are in it, how its steps are
// going (on time / late / skipped), and how many donors gave a SECOND gift
// within twelve months of entering.
//
// THE LAST ONE IS NOT A CLAIM THAT THE JOURNEY CAUSED IT, and the route says
// so in the payload rather than leaving it to a caption somebody might
// delete. Nothing here is a comparison against donors who were not in it,
// because Steward is not running an experiment and a number that looks like
// a lift, without a control, is a lie with a decimal point on it.
//
// ── FIX-4 2 · WHAT THIS JOURNEY WOULD DO TO THIS PERSON ──────────────────
// The rail's "Add to a journey" shows the FIRST STEP AND ITS DATE before
// anybody presses anything, so the confirm is a confirm to something real
// rather than to a name. The dates are the organisation's civil dates, the
// same arithmetic the apply itself will do — computed by planShape from the
// org's own today, never from a UTC instant.
//
// A GET, and it writes nothing: no plan, no step, no thread.
app.get("/donors/:id/journey-preview", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const DDj = await import("../../shared/displayDate.js");
  const PL = await planMod();
  const J = await journeyMod();
  const [donor] = await query("SELECT id, name FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL",
    [req.params.id, orgId]);
  if (!donor) return res.status(404).json({ error: "Donor not found" });
  const [t] = await query("SELECT * FROM cultivation_templates WHERE id=? AND org_id=? AND archived_at IS NULL",
    [String(req.query.journeyId || ""), orgId]);
  if (!t) return res.status(404).json({ error: "Not found", message: "That journey no longer exists." });

  const v = PL.validateTemplate({ name: t.name, steps: t.steps });
  if (!v.ok) return res.status(400).json({ error: "invalid_journey", message: v.errors[0].message });
  const today = orgToday(await orgTz(orgId));                 // ORG_TZ_SEAM_OK
  // FLOWS-3: the same day the start counts from (a dated journey's own date).
  const JR = await import("../../shared/journeyStartRule.js");
  const [born] = await query("SELECT id, birth_month, birth_day, custom_fields FROM donors WHERE id=? AND org_id=?", [donor.id, orgId]);
  const noDate = await require("../shared/fieldDateStart").putValues(query, orgId, [t], born ? [born] : [], today);   // FIX-116
  const { anchor, steps } = await require("../shared/journeySchedule").scheduleFor({ template: t, steps: v.steps, person: born || {}, today });
  const first = steps[0] || null;
  const state = await JA.journeyStateOf(query, J, orgId, t);

  // Somebody already in a plan is the one case where this cannot just say
  // yes, so it says so here rather than at the confirm.
  const inNow = await query(
    "SELECT template_id, template_name FROM cultivation_plans WHERE org_id=? AND donor_id=? AND status='active' ORDER BY priority DESC", [orgId, donor.id]);
  const open = inNow.find(p => p.template_id === t.id) || null;
  const sends = await require("./journeySendState").journeySends(query, orgId, t.id);

  res.json({
    journeyId: t.id, name: t.name, donorId: donor.id, donorName: donor.name,
    touches: J.touchesWords(t.steps || []), sends: sends.sends, sendSentence: sends.sentence,   // FIX-73 item 3
    firstStep: first ? { label: first.label, dueDate: first.dueDate, type: first.type } : null,
    steps: steps.map(s => ({ seq: s.seq, label: s.label, dueDate: s.dueDate })),
    alreadyIn: open ? open.template_name : null,
    state, canStart: JR.canStartState(state) && !noDate(t, born), notActive: !JR.canStartState(state) ? JR.notActiveWhy(state) : noDate(t, born) ? `${donor.name} ${J.SKIP_REASONS[noDate(t, born)].one}` : null,
    firstStepLine: first ? `First step ${DDj.displayDate(first.dueDate).replace(/, \d{4}$/, "")}` : null,
    anchorNote: anchor > today && first ? `It counts from ${DDj.displayDate(anchor)}, the journey's own date, not from today.` : null,
    // JOURNEYS-3 — the other journeys they are in; they can be in this one too.
    alsoIn: inNow.filter(p => p.template_id !== t.id).map(p => p.template_name),
    sentence: first
      ? `${donor.name} would start with "${first.label}", due ${DDj.displayDate(first.dueDate)}. ${sends.sentence}`
      : "That journey has no steps yet.",
  });
}));

// EVERY NUMBER OPENS. Each figure carries the `rows` key that
// GET /journeys/:id/rows re-fetches, so the number on the screen and the
// donors behind it are one query and cannot drift.
app.get("/journeys/:id/stats", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [t] = await query("SELECT * FROM cultivation_templates WHERE id=? AND org_id=? AND archived_at IS NULL",
    [req.params.id, orgId]);
  if (!t) return res.status(404).json({ error: "Not found" });
  const stats = await journeyStats(orgId, t);
  res.json(stats);
}));

// The rows behind one of those numbers. A GET, and it writes nothing.
app.get("/journeys/:id/rows", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [t] = await query("SELECT * FROM cultivation_templates WHERE id=? AND org_id=? AND archived_at IS NULL",
    [req.params.id, orgId]);
  if (!t) return res.status(404).json({ error: "Not found" });
  const key = String(req.query.rows || "");
  const sql = JOURNEY_ROW_SQL[key];
  if (!sql) return res.status(400).json({ error: "unknown_rows",
    message: `There is no set of rows called "${key}". Ask for one of: ${Object.keys(JOURNEY_ROW_SQL).join(", ")}.` });
  const rows = await query(sql, [orgId, t.id]);
  const shown = key === "skipped" ? require("./skipRows").shape(rows, { thisYear: orgToday(await orgTz(orgId)).slice(0, 4), steps: t.steps }) : rows;   // FLOWS-16 item 5   // ORG_TZ_SEAM_OK
  res.json({ journeyId: t.id, rows: key, count: rows.length, donors: shown.slice(0, 1000) });
}));

// ONE definition per number, written once, used by the figure AND by the
// drill-through. A second copy is how a count stops matching its own rows.
const JOURNEY_ROW_SQL = {
  entered: `SELECT d.id, d.name, p.applied_on AS entered
              FROM cultivation_plans p JOIN donors d ON d.id=p.donor_id AND d.org_id=p.org_id
             WHERE p.org_id=? AND p.template_id=? AND d.deleted_at IS NULL AND d.erased_at IS NULL
             ORDER BY p.applied_on DESC`,
  exited: `SELECT d.id, d.name, p.applied_on AS entered, p.replaced_reason AS reason
             FROM cultivation_plans p JOIN donors d ON d.id=p.donor_id AND d.org_id=p.org_id
            WHERE p.org_id=? AND p.template_id=? AND p.status='abandoned' AND d.deleted_at IS NULL AND d.erased_at IS NULL
            ORDER BY p.closed_at DESC NULLS LAST`,
  completed: `SELECT d.id, d.name, p.applied_on AS entered
                FROM cultivation_plans p JOIN donors d ON d.id=p.donor_id AND d.org_id=p.org_id
               WHERE p.org_id=? AND p.template_id=? AND p.status='done' AND d.deleted_at IS NULL AND d.erased_at IS NULL
               ORDER BY p.closed_at DESC NULLS LAST`,
  inIt: `SELECT d.id, d.name, p.applied_on AS entered
           FROM cultivation_plans p JOIN donors d ON d.id=p.donor_id AND d.org_id=p.org_id
          WHERE p.org_id=? AND p.template_id=? AND p.status='active' AND d.deleted_at IS NULL AND d.erased_at IS NULL
          ORDER BY p.applied_on DESC`,
  onTime: `SELECT DISTINCT d.id, d.name
             FROM cultivation_plan_steps st
             JOIN cultivation_plans p ON p.id=st.plan_id
             JOIN donors d ON d.erased_at IS NULL AND d.id=p.donor_id AND d.org_id=p.org_id
            WHERE p.org_id=? AND p.template_id=? AND st.status='done'
              AND st.closed_at IS NOT NULL AND ${orgDateOfSql("st.closed_at", orgTzSql("p.org_id"))} <= st.due_date::date
            ORDER BY d.name`,
  late: `SELECT DISTINCT d.id, d.name
           FROM cultivation_plan_steps st
           JOIN cultivation_plans p ON p.id=st.plan_id
           JOIN donors d ON d.erased_at IS NULL AND d.id=p.donor_id AND d.org_id=p.org_id
          WHERE p.org_id=? AND p.template_id=?
            AND ((st.status='done' AND ${orgDateOfSql("st.closed_at", orgTzSql("p.org_id"))} > st.due_date::date)
                 OR (st.status IN ('open','pending') AND st.due_date::date < ${orgTodaySql(orgTzSql("p.org_id"))}))
          ORDER BY d.name`,
  // FLOWS-16 item 5: one row per skipped step, with who skipped it, when and why, and the entry it
  // belongs to; server/outreach/skipRows.js says each as a sentence.
  // FIX-196: a step that closed because its date moved was skipped by nobody. It closes with or after
  // its plan (dateReminders.js letGo, then skipSteps); one skipped by hand closed before, and counts.
  skipped: `SELECT d.id, d.name, st.id AS step_id, p.id AS plan_id, st.seq, st.label AS step_label, p.applied_on AS entered,
                   st.skip_reason AS raw_reason, st.closed_by, st.closed_by_name,
                   ${orgDateOfSql("st.closed_at", orgTzSql("p.org_id"))}::text AS skipped_on
              FROM cultivation_plan_steps st
              JOIN cultivation_plans p ON p.id=st.plan_id
              JOIN donors d ON d.erased_at IS NULL AND d.id=p.donor_id AND d.org_id=p.org_id
             WHERE p.org_id=? AND p.template_id=? AND st.status='skipped'
               AND NOT COALESCE(p.end_reason='date_changed' AND st.closed_at >= p.closed_at, false)
             ORDER BY d.name, p.applied_on, st.seq`,
  // DATES-1 · somebody in a yearly-date journey's audience who did not start
  // on its day, with the reason on the row.
  skippedOnDate: `SELECT d.id, d.name, s.sentence AS reason, s.on_day AS entered
                    FROM journey_start_skips s JOIN donors d ON d.id=s.donor_id AND d.org_id=s.org_id
                   WHERE s.org_id=? AND s.template_id=? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND d.erased_at IS NULL
                   ORDER BY s.on_day DESC, d.name`,
  // A SECOND GIFT WITHIN TWELVE MONTHS OF ENTERING. Not "because of" — after.
  secondGift: `SELECT DISTINCT d.id, d.name, p.applied_on AS entered
                 FROM cultivation_plans p
                 JOIN donors d ON d.erased_at IS NULL AND d.id=p.donor_id AND d.org_id=p.org_id
                WHERE p.org_id=? AND p.template_id=? AND d.deleted_at IS NULL
                  AND EXISTS (SELECT 1 FROM gifts g
                               WHERE g.donor_id=d.id AND g.org_id=d.org_id AND ${require("../../shared/numbers/money").GIFT("g")}
                                 AND g.date IS NOT NULL AND g.date <> ''
                                 AND g.date::date >  p.applied_on::date
                                 AND g.date::date <= (p.applied_on::date + INTERVAL '12 months'))
                ORDER BY d.name`,
};

// The four figures, each with the sentence that defines it (the "every number
// has a sentence" rule) and the `rows` key that opens it.
async function journeyStats(orgId, t) {
  const one = async key => (await query(JOURNEY_ROW_SQL[key], [orgId, t.id])).length;
  const [onTime, late, skipped, secondGift] = await Promise.all(
    ["onTime", "late", "skipped", "secondGift"].map(one));
  const [everRow] = await query(
    `SELECT COUNT(*)::int AS c FROM cultivation_plans WHERE org_id=? AND template_id=?`, [orgId, t.id]);
  // FLOWS-20: the four counts the Journeys list header shows too, from one function.
  const JC = require("../../shared/numbers/journeyCounts");
  const { entered, exited, completed, inIt } = await JC.oneJourneyCounts(query, orgId, t.id);
  return {
    journeyId: t.id, name: t.name,
    figures: [
      // PARITY-1 Part D — the four counts every journey shows.
      { key: "entered", label: "Entered", value: entered, rows: "entered",
        sentence: "Everyone who has ever gone into this journey, however it ended." },
      { key: "exited", label: "Exited", value: exited, rows: "exited",
        sentence: `People who left before the end: stopped by a person, ${t.trigger_key === "field_date" ? "stopped because their date changed, " : ""}or moved to a journey that outranks it.` },
      { key: "completed", label: "Completed", value: completed, rows: "completed",
        sentence: "People who reached the end, every step done or skipped." },
      { key: "inIt", label: "In it now", value: inIt, rows: "inIt",
        sentence: "People whose journey is still running. Someone who finished, or was moved to another journey, is not counted here." },
      { key: "onTime", label: "Steps on time", value: onTime, rows: "onTime",
        sentence: "People who have completed at least one step on or before the day it was due." },
      { key: "late", label: "Steps late", value: late, rows: "late",
        sentence: "People with a step completed after its due date, or still waiting past it. Late is okay. It isn't failure." },
      { key: "skipped", label: "Steps skipped", value: skipped, rows: "skipped",
        sentence: "Steps that were not done because somebody, or Steward, decided to skip them. Each row says why, when, and which entry it was." },
      { key: "secondGift", label: "Gave again within a year", value: secondGift, rows: "secondGift",
        sentence: "People who gave another gift within twelve months of entering this journey." },
    ].concat(["yearly_date", "field_date"].includes(t.trigger_key) ? [(await yearlySkipFigure(orgId, t)).skippedOnDate] : []),
    everIn: Number(everRow && everRow.c) || 0,
    countsDefinition: JC.DEFINITION,
    // SAID BY THE ROUTE, not by a caption a redesign could drop.
    caveat: "These are counts of what happened, not a measure of what the journey caused. "
          + "Steward is not running an experiment: there is no comparison group, so none of "
          + "these numbers can tell you what would have happened without the journey.",
  };
}

// DATES-1 · how many in a yearly-date journey's audience it skipped, and why,
// counted from the same rows the figure opens.
async function yearlySkipFigure(orgId, t) {
  if (!["yearly_date", "field_date"].includes(t.trigger_key)) return {};
  const J = await journeyMod();
  const rows = await query(`SELECT s.reason FROM journey_start_skips s JOIN donors d ON d.id=s.donor_id AND d.org_id=s.org_id
                             WHERE s.org_id=? AND s.template_id=? AND d.deleted_at IS NULL AND d.erased_at IS NULL`, [orgId, t.id]);
  const by = {};
  for (const r of rows) by[r.reason] = (by[r.reason] || 0) + 1;
  const why = Object.entries(by).sort((a, b) => b[1] - a[1]).map(([reason, n]) => ({ reason, count: n, sentence: J.skipLine(reason, n) + "." }));
  return { skippedOnDate: { key: "skippedOnDate", label: "Skipped on the date", value: rows.length, rows: "skippedOnDate",
    sentence: "People in this journey's audience who did not start on its date, each with the reason: a journey that comes first, do not contact, and the like.",
    why } };
}

// Who qualifies for a journey's trigger inside a window, narrowed by the
// audience. One place, so the COUNT the offer shows and the rows the apply
// writes cannot disagree.
// PARITY-1 Part D · a Group in the audience narrows the same set: only the
// people in it now.
async function qualifyingDonors(orgId, t, days, audience = {}) {
  const rows = await qualifyingDonorsByTrigger(orgId, t, days, audience);
  if (!rows || !audience.groupId || !rows.length) return rows;   // null: this start can't be looked back at
  const g = await GR.groupById(orgId, audience.groupId);
  const inGroup = new Set(g ? await GR.memberIds(orgId, g) : []);
  return rows.filter(r => inGroup.has(r.id));
}
async function qualifyingDonorsByTrigger(orgId, t, days, audience = {}) {
  const trigger = t.trigger_key;
  if (trigger === "by_hand") return null;
  if (trigger === "joined_group") {   // FIX-265: who is in the group now, however long ago they joined
    const g = await GR.groupById(orgId, (t.trigger_filters || {}).groupId || ""), au = audienceClauses(audience, "d");
    return g ? await GR.membersWhere(orgId, g, au.sql, au.params) : [];
  }
  if (trigger === "field_date") return (await fieldDates.people(orgId, { ...t, audience }, orgToday(await orgTz(orgId)))).coming.filter(r => r.state === "due");   // FIX-116   // ORG_TZ_SEAM_OK
  const cut = `(${orgTodaySql(orgTzSql("d.org_id"))} - ${Number(days)})`;
  const a = audienceClauses(audience, "d");
  if (trigger === "first_gift") {
    return await query(
      `SELECT d.id FROM donors d
        WHERE d.org_id=? AND d.deleted_at IS NULL AND d.erased_at IS NULL
          AND (SELECT COUNT(*) FROM gifts g WHERE g.donor_id=d.id AND g.org_id=d.org_id AND ${require("../../shared/numbers/money").GIFT("g")}) = 1
          AND EXISTS (SELECT 1 FROM gifts g WHERE g.donor_id=d.id AND g.org_id=d.org_id AND ${require("../../shared/numbers/money").GIFT("g")}
                        AND g.date IS NOT NULL AND g.date <> '' AND g.date::date >= ${cut})${a.sql}`,
      [orgId, ...a.params]);
  }
  if (trigger === "gift_over") {
    const need = Number(t.trigger_amount_cents) || 0;
    if (!need) return [];
    return await query(
      `SELECT DISTINCT d.id FROM donors d JOIN gifts g ON g.donor_id=d.id AND g.org_id=d.org_id
        WHERE d.org_id=? AND d.deleted_at IS NULL AND d.erased_at IS NULL
          AND g.date IS NOT NULL AND g.date <> '' AND g.date::date >= ${cut}
          AND ROUND(g.amount*100) >= ? AND ${require("../../shared/numbers/money").GIFT("g")}${a.sql}`, [orgId, need, ...a.params]);
  }
  if (trigger === "new_volunteer") {
    return await query(
      `SELECT d.id FROM donors d
        WHERE d.org_id=? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND ${require("../core/volunteerSince").volunteerSinceSql("d")} >= NOW() - (? || ' days')::interval${a.sql}`,
      [orgId, String(days), ...a.params]);
  }
  // FIX-4 1c — the two new triggers. Both are states with a DATE on them, so
  // unlike stage_change and lapsed_return they can honestly be looked back at.
  if (trigger === "attended_event") {
    return await query(
      `SELECT DISTINCT d.id FROM donors d
         JOIN event_attendees ea ON ea.donor_id=d.id AND ea.org_id=d.org_id
         JOIN events e ON e.id=ea.event_id
        WHERE d.org_id=? AND d.deleted_at IS NULL AND d.erased_at IS NULL
          AND lower(coalesce(ea.status,'')) = 'attended'
          AND COALESCE(e.date::date, ${orgDateOfSql("ea.created_at", orgTzSql("d.org_id"))}) >= ${cut}${a.sql}`,
      [orgId, ...a.params]).catch(() => []);
  }
  if (trigger === "became_member") {
    return await query(
      `SELECT DISTINCT d.id FROM donors d
         JOIN memberships m ON m.donor_id=d.id AND m.org_id=d.org_id
        WHERE d.org_id=? AND d.deleted_at IS NULL AND d.erased_at IS NULL
          AND m.status IN ('active','grace')
          AND m.joined_on IS NOT NULL AND m.joined_on <> '' AND m.joined_on::date >= ${cut}${a.sql}`,
      [orgId, ...a.params]).catch(() => []);
  }
  // JOURNEYS-3 — the new triggers look back with the sweep's own definition.
  const J = await journeyMod();
  if (J.SWEEP_TRIGGER_KEYS.includes(trigger) || trigger === "first_event") {
    const today = orgToday(await orgTz(orgId));                 // ORG_TZ_SEAM_OK
    const tf = t.trigger_filters || {};
    let ids = [...new Set((await lifecycleRows(orgId, trigger, today, days))
      .filter(r => trigger !== "volunteer_hours" || !tf.hours || (r.crossed || []).includes(Number(tf.hours)))
      .filter(r => trigger !== "task_outcome" || String(r.outcome || "") === String(tf.outcome || ""))
      .map(r => r.donor_id))];
    if (ids.length && a.sql) {
      const keep = new Set((await query(`SELECT d.id FROM donors d WHERE d.org_id=? AND d.id = ANY(?::text[])${a.sql}`,
        [orgId, ids, ...a.params])).map(r => r.id));
      ids = ids.filter(id => keep.has(id));
    }
    return ids.map(id => ({ id }));
  }
  // stage_change and lapsed_return are events rather than states: there is no
  // honest way to look backwards for them, so the offer says so rather than
  // guessing. They still fire forwards, which is what they are for.
  return null;
}

// Put somebody in a journey by hand. This is the `by_hand` trigger and the
// "apply to everyone who qualifies" button, and it goes through the SAME
// engine as every automatic trigger — one path in.
app.post("/journeys/:id/apply", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const J = await journeyMod();
  const [t] = await query("SELECT * FROM cultivation_templates WHERE id=? AND org_id=? AND archived_at IS NULL",
    [req.params.id, req.user.orgId]);
  if (!t) return res.status(404).json({ error: "Not found" });
  if (await JA.refuseNotActive(res, query, J, req.user.orgId, t)) return;   // FLOWS-3

  const joinOthers = !(req.body && req.body.joinOthers === false);
  let ids = Array.isArray(req.body && req.body.donorIds) ? req.body.donorIds.map(String) : null;
  if (!ids && req.body && req.body.allQualifying === true) {
    const days = Math.min(365, Math.max(1, Number(req.body.days) || 90));
    // THE SAME AUDIENCE AND THE SAME SPLIT THE COUNT WAS TAKEN WITH. The
    // confirm said a number; this puts in exactly the people behind it.
    const audience = J.validateAudience(req.body.audience || {});
    const split = await applySplit(req.user.orgId, t, days, audience, joinOthers);
    if (split.noLookBack) return res.status(400).json({ error: "no_look_back", message: noLookBackSentence(J, t) });
    ids = split.willJoin.map(r => r.id);
  }
  if (!ids || !ids.length) return res.status(400).json({ error: "no_donors", message: "Name who should go in, or ask for everyone who qualifies." });
  if (ids.length > 2000) return res.status(400).json({ error: "too_many", message: "That is more than 2,000 people at once. Narrow it first." });

  // FIX-206: more than one person is an add, as from the Donors list: a job behind it, and an Undo that is still there tomorrow.
  ids = [...new Set(ids)];
  if (ids.length > 1) return adds.apply(req, res, t, ids, { joinOthers, from: Array.isArray(req.body.donorIds) ? "why" : "page" });

  const out = { started: [], skipped: [] };
  for (const id of ids) {
    // The engine is told the journey's OWN trigger, so a by-hand apply of a
    // gift_over journey still records the trigger it belongs to. `forceId`
    // pins the journey: this is a person choosing one, not a rule picking.
    const r = await maybeStartJourney(req.user.orgId, id, "by_hand", { forceJourneyId: t.id, joinOthers });
    (r.started ? out.started : out.skipped).push({ donorId: id, ...r });
  }
  const n = out.started.length;
  res.json({ journeyId: t.id, name: t.name, started: n,
    skipped: out.skipped.length, detail: out,
    planIds: out.started.map(r => r.planId),
    sentence: `${n} ${n === 1 ? "person" : "people"} joined ${t.name}.` });
}));

// FIX-206 · TAKING PEOPLE BACK OUT, ONE WAY FOR BOTH UNDOS: this page's, just after Apply, and an add's, for 30 days (journeyBatch.js).
// Steps of other journeys that moved to make room go back to their dates, and what the start wrote comes off the timeline.
//   keepDone  the reason to close with: a journey somebody has done a step of is closed, and that step stays done. Without it, all of it goes.
//   between   [from, to]: SENDS-1 (W-1107-Fundraising-29), the backstop for a journey Thread opened for them while the add ran that
//             no step points to any more. A journey's own: Steward opened it, or it says what a step going now says, for that day
//             (a step opened by somebody's own press carries their name). A call somebody planned meanwhile is theirs, and stays.
async function takeOutPlans(orgId, plans, { keepDone = null, between = null } = {}) {
  const planIds = plans.map(p => p.id), me = JOURNEY_ACTOR.id, donorOf = new Map(plans.map(p => [p.id, p.donor_id]));
  const steps = await query(`SELECT id, plan_id, thread_id, status, label, due_date, closed_by, skip_reason FROM cultivation_plan_steps WHERE org_id=? AND plan_id = ANY(?::text[])`, [orgId, planIds]);
  // FIX-240: one that another journey replaced. The step it was on was closed by that, not by anybody, so it goes like an open one.
  const replacedBy = new Map(plans.filter(p => p.replaced).map(p => [p.id, p.replaced_reason])), putAway = s => replacedBy.has(s.plan_id) && s.status === "skipped" && s.closed_by === me && s.skip_reason === replacedBy.get(s.plan_id);
  const isDone = s => !!keepDone && !putAway(s) && (s.status === "done" || s.status === "skipped");
  const going = steps.filter(s => !isDone(s)), goingIds = going.map(s => s.id);
  const movedIds = (await query(`SELECT id FROM cultivation_plan_steps WHERE org_id=? AND moved_by_plan_id = ANY(?::text[])`, [orgId, planIds])).map(r => r.id);
  if (movedIds.length) await run(`DELETE FROM interactions WHERE org_id=? AND created_by=? AND metadata->>'via'='journey_spacing'
                                    AND metadata->>'step_id' = ANY(?::text[])`, [orgId, me, movedIds]);
  await run(`UPDATE cultivation_plan_steps SET due_date=moved_from, moved_from=NULL, moved_reason=NULL, moved_by_plan_id=NULL
              WHERE org_id=? AND moved_by_plan_id = ANY(?::text[]) AND status='pending' AND moved_from IS NOT NULL`, [orgId, planIds]);
  const threadIds = going.filter(s => s.status === "open" && s.thread_id).map(s => s.thread_id);
  if (threadIds.length) await run(`DELETE FROM threads WHERE org_id=? AND id = ANY(?::text[]) AND closed_at IS NULL`, [orgId, threadIds]);
  const awayIds = going.filter(s => putAway(s) && s.thread_id).map(s => s.thread_id);
  if (awayIds.length) await run(`DELETE FROM threads WHERE org_id=? AND id = ANY(?::text[]) AND close_kind='dismissed' AND close_reason='handled_outside'`, [orgId, awayIds]);
  // And it never runs again: undoing the one that replaced it wakes the one before it instead.
  for (const p of plans) if (p.replaced) {
    await require("../core/takeBack").part("replacedInstead")(run, orgId, p.id, p.replaced_plan_id);
    for (const x of plans) if (x.replaced_plan_id === p.id) x.replaced_plan_id = p.replaced_plan_id;
  }
  if (goingIds.length) {
    await run(`DELETE FROM milestone_drafts WHERE org_id=? AND milestone_key = ANY(?::text[]) AND status='pending_review'`, [orgId, goingIds.map(id => `journey-step:${id}`)]);
    await run(`DELETE FROM interactions WHERE org_id=? AND created_by=? AND metadata->>'step_id' = ANY(?::text[])`, [orgId, me, goingIds]);
    await run(`DELETE FROM cultivation_plan_steps WHERE org_id=? AND id = ANY(?::text[])`, [orgId, goingIds]);
  }
  const worked = new Set(steps.filter(isDone).map(s => s.plan_id)), out = plans.filter(p => !worked.has(p.id));
  const lineIds = out.map(p => p.start_interaction_id).filter(Boolean);
  if (lineIds.length) await run(`DELETE FROM interactions WHERE org_id=? AND id = ANY(?::text[]) AND created_by=?`, [orgId, lineIds, me]);
  if (out.length) await run(`DELETE FROM cultivation_plans WHERE org_id=? AND id = ANY(?::text[])`, [orgId, out.map(p => p.id)]);
  if (worked.size) await run(`UPDATE cultivation_plans SET status='abandoned', closed_at=COALESCE(closed_at, NOW()), replaced_reason=?
                               WHERE org_id=? AND id = ANY(?::text[]) AND (status='active' OR id = ANY(?::text[]))`, [keepDone, orgId, [...worked], [...replacedBy.keys()]]);
  // An exclusive journey these replaced runs again, unless they have started that same one afresh since. One whose own add was
  // undone meanwhile stays out, and the one it had replaced in turn is asked the same.
  for (const p of plans.filter(x => !x.replaced)) for (let id = p.replaced_plan_id, seen = new Set(); id && !seen.has(id);) {
    seen.add(id);
    const { changes } = await run(`UPDATE cultivation_plans r SET status='active', closed_at=NULL, replaced_reason=NULL
                WHERE r.id=? AND r.org_id=? AND r.status='abandoned' AND ${ADD_SQL.notUndone}
                  AND NOT EXISTS (SELECT 1 FROM cultivation_plans x WHERE x.org_id=r.org_id AND x.donor_id=r.donor_id
                                    AND COALESCE(x.template_id,'')=COALESCE(r.template_id,'') AND x.status='active')`, [id, orgId]);
    if (changes) {
      // Its task closed when it was replaced goes: the step opens a fresh one, and the old would stay behind, finished by nobody.
      await run(`DELETE FROM threads WHERE org_id=? AND close_kind='dismissed' AND close_reason='handled_outside'
                   AND id IN (SELECT s.thread_id FROM cultivation_plan_steps s WHERE s.plan_id=? AND s.org_id=? AND s.status='skipped' AND s.closed_by=?)`, [orgId, id, orgId, me]);
      await run(`UPDATE cultivation_plan_steps SET status='pending', closed_at=NULL, closed_by=NULL, closed_by_name=NULL, skip_reason=NULL, thread_id=NULL
                WHERE plan_id=? AND org_id=? AND status='skipped' AND closed_by=?`, [id, orgId, me]);
      break;
    }
    const [next] = await query(`UPDATE cultivation_plans r SET replaced_reason='Stopped when the batch that started it was undone.'
                WHERE r.id=? AND r.org_id=? AND r.status='abandoned' AND NOT ${ADD_SQL.notUndone} RETURNING r.replaced_plan_id`, [id, orgId]);
    id = next && next.replaced_plan_id;
  }
  if (between) await run(`DELETE FROM threads t WHERE t.org_id=? AND t.donor_id = ANY(?::text[]) AND t.closed_at IS NULL
               AND t.opening_interaction_id IS NULL AND t.opening_gift_id IS NULL
               AND t.created_at >= ? AND t.created_at <= ?::timestamptz + INTERVAL '10 seconds'
               AND (starts_with(t.created_by, 'system:journey') OR EXISTS (SELECT 1 FROM jsonb_to_recordset(?::jsonb) AS g(donor text, label text, due text)
                      WHERE g.donor = t.donor_id AND g.label = t.next_step_label AND g.due = t.due_date::text))
               AND NOT EXISTS (SELECT 1 FROM cultivation_plan_steps s WHERE s.org_id = t.org_id AND s.thread_id = t.id)`,
    [orgId, [...new Set(plans.map(p => p.donor_id))], ...between, JSON.stringify(going.map(s => ({ donor: donorOf.get(s.plan_id), label: s.label, due: s.due_date })))]);
}

require("./giftStarts").wire({ takeOutPlans, advance: advanceCultivationPlan, sender: ctx.AUTO_ACTOR });   // FIX-270: a gift that goes takes what it started

// JOURNEYS-3 · UNDO AN APPLY. Takes the plans that apply made back out: their
// steps, the threads and review drafts their steps opened, their timeline
// lines, and puts back any step another journey moved to make room and any
// exclusive journey they replaced. Then each person's soonest remaining step
// takes their thread again. Only plans of this journey, in this org, still
// running.
app.post("/journeys/:id/apply/undo", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [t] = await query("SELECT id, name FROM cultivation_templates WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!t) return res.status(404).json({ error: "Not found" });
  const want = Array.isArray(req.body && req.body.planIds) ? req.body.planIds.map(String).slice(0, 2000) : [];
  const inIt = p => p.template_id === t.id && (p.status === "active" || p.replaced), byId = require("../core/takeBack").part("plansById");
  const plans = (await byId(orgId, want)).filter(inIt);
  if (!plans.length) return res.status(404).json({ error: "nothing_to_undo", sentence: "Those people are no longer in it, so there is nothing to undo." });
  // FIX-240: a person at a time, each whole, so one cut off partway is finished by the next press. A step somebody did stays done.
  for (const donorId of [...new Set(plans.map(p => p.donor_id))]) await withAmbientTransaction(() => withPersonLock("journey", orgId, donorId, async () => {
    const theirs = plans.filter(p => p.donor_id === donorId).map(p => p.id), live = (await byId(orgId, theirs)).filter(inIt);
    if (!live.length) return;
    await takeOutPlans(orgId, live, { keepDone: `Stopped by Undo by ${actor(req).name || "a person"}. Steps already done stay done.` });
    await run(`UPDATE journey_sends SET status='skipped', reason='batch_undone', updated_at=NOW() WHERE org_id=? AND plan_id = ANY(?::text[]) AND ${require("./sendStates").WAITS()}`, [orgId, theirs]);
    await advanceCultivationPlan(orgId, donorId, { actorId: actor(req).id, actorName: actor(req).name });
  }));
  await adds.closeIfEmptied(req, [...new Set(plans.map(p => p.batch_id).filter(Boolean))]);   // FIX-206
  if (req.audit) req.audit.entity("journey", t.id, t.name);
  res.json({ journeyId: t.id, undone: plans.length,
    sentence: `${plans.length} ${plans.length === 1 ? "person was" : "people were"} taken back out of ${t.name}.` });
}));

// DATES-1, FIX-206 · many people into one journey at once, and its Undo: server/outreach/journeyBatch.js.
adds.register(app);

// JOURNEYS-3 · JOURNEY SETTINGS: the touch gap. No two steps from different
// journeys land within this many days for one person. 7 by default.
app.put("/journeys/settings", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const J = await journeyMod();
  const n = Number(req.body && req.body.touchGapDays);
  if (!Number.isInteger(n) || n < J.TOUCH_GAP_MIN || n > J.TOUCH_GAP_MAX) {
    return res.status(400).json({ error: "invalid_gap", sentence: `Pick a whole number of days from ${J.TOUCH_GAP_MIN} to ${J.TOUCH_GAP_MAX}.` });
  }
  await run(`UPDATE orgs SET journey_touch_gap_days=? WHERE id=?`, [n, req.user.orgId]);
  res.json({ touchGapDays: n, sentence: `No more than one touch every ${n} ${n === 1 ? "day" : "days"} for anyone, across all their journeys.` });
}));

// JOURNEYS-3 · EVERY JOURNEY A PERSON IS IN, with the next step from each.
// A GET, and it writes nothing.
app.get("/donors/:id/journeys", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  if (!(await orgOwns("donors", req.params.id, orgId))) return res.status(404).json({ error: "Donor not found" });
  const plans = await require("../core/personHas").read("programs.journeys", orgId, req.params.id, () => query(
    `SELECT p.id, p.template_id, p.template_name, p.priority, p.applied_on, COALESCE(ct.exclusive, false) AS exclusive
       FROM cultivation_plans p LEFT JOIN cultivation_templates ct ON ct.id = p.template_id AND ct.org_id = p.org_id
      WHERE p.org_id=? AND p.donor_id=? AND p.status='active' ORDER BY p.priority DESC, p.applied_on`, [orgId, req.params.id]));
  const steps = plans.length ? await query(
    `SELECT id, plan_id, seq, label, due_date, status, moved_reason FROM cultivation_plan_steps
      WHERE org_id=? AND plan_id = ANY(?::text[]) ORDER BY seq`, [orgId, plans.map(p => p.id)]) : [];
  res.json({
    touchGapDays: await journeyTouchGap(orgId),
    journeys: plans.map(p => {
      const mine = steps.filter(s => s.plan_id === p.id);
      const next = mine.find(s => s.status === "open") || mine.find(s => s.status === "pending") || null;
      return { planId: p.id, journeyId: p.template_id, name: p.template_name, priority: p.priority, exclusive: !!p.exclusive,
        enteredOn: p.applied_on, total: mine.length, done: mine.filter(s => s.status === "done" || s.status === "skipped").length,
        next: next ? { id: next.id, seq: next.seq, label: next.label, dueDate: next.due_date,
                       open: next.status === "open", movedReason: next.moved_reason || null } : null };
    }),
  });
}));
}

module.exports = { routers, mount, ADD_SQL };
