// server/outreach/fieldDates.js · FIX-116. WHO A REMINDER ON HER OWN DATE STARTS
// FOR, AND WHAT HAPPENS WHEN THE DATE MOVES.
//
//   people()   one read of everybody with a value in the field, sorted into who
//              is coming and who is left out and why. The card under the live
//              preview, the dialog that turns the journey on, the lists behind
//              both, the import's summary and the sweep all call it.
//   follow()   every running reminder compared with the person's value NOW. It
//              lives here, not in the routes that save the field: about ten
//              files write custom_fields (imports and their undo among them).
//   runFieldDates()  follow, then start whoever's window is open. The hourly
//              sweep, a moment after any staff write, and at once after a value
//              is saved on a profile.
//
// The rule itself is shared/fieldDate.js. Values are text and old files left
// words in them, so SQL only ever compares them as text and never casts one.
"use strict";
const crypto = require("crypto");
const TL = require("../donors/timelineLine");
const FDS = require("../shared/fieldDateStart");
const { withPersonLock } = require("../shared/personLock");

const SKIP_KEEP = new Set(["already_in_a_journey", "already_in_this_journey", "do_not_contact", "deceased", "do_not_solicit"]);

function make(ctx) {
  const { GR, JOURNEY_ACTOR, advanceCultivationPlan, audienceClauses, journeyMod, maybeStartJourney, query, run } = ctx;
  const mod = () => import("../../shared/fieldDate.js");

  // t: a journey row, saved or as it stands in the builder. `only`: some people.
  async function people(orgId, t, today, { only = null } = {}) {
    const FD = await mod();
    const J = await journeyMod();
    const s = FD.fieldDateSettings(t.trigger_filters);
    const field = await FDS.fieldOf(query, orgId, s.fieldId);
    const out = { field, settings: s, coming: [], leftOut: Object.fromEntries(FD.LEFT_OUT.map(k => [k, []])) };
    if (!field || field.archived_at || (only && !only.length)) return out;

    const audience = t.audience || {};
    const a = audienceClauses(audience, "d");
    let rows = await query(
      `SELECT d.id, d.name, d.deceased, d.do_not_contact, d.do_not_solicit, d.custom_fields->>(?::text) AS value
         FROM donors d
        WHERE d.org_id=? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND d.is_sample IS NOT TRUE
          AND btrim(COALESCE(d.custom_fields->>(?::text), '')) <> ''${only ? " AND d.id = ANY(?::text[])" : ""}${a.sql}
        ORDER BY d.name, d.id`, [field.key, orgId, field.key, ...(only ? [only] : []), ...a.params]);
    if (audience.groupId && rows.length) {
      const g = await GR.groupById(orgId, audience.groupId);
      const inIt = new Set(g ? await GR.memberIds(orgId, g) : []);
      rows = rows.filter(r => inIt.has(r.id));
    }
    if (!rows.length) return out;

    const plans = await query(
      `SELECT p.donor_id, p.template_id, p.template_name, p.priority, p.status, p.trigger_event, p.field_date, COALESCE(x.exclusive, false) AS exclusive
         FROM cultivation_plans p LEFT JOIN cultivation_templates x ON x.id=p.template_id AND x.org_id=p.org_id
        WHERE p.org_id=? AND (p.template_id=? OR p.status='active')${only ? " AND p.donor_id = ANY(?::text[])" : ""}`,
      [orgId, t.id || "", ...(only ? [only] : [])]);
    const byDonor = new Map();
    for (const p of plans) (byDonor.get(p.donor_id) || byDonor.set(p.donor_id, []).get(p.donor_id)).push(p);
    const asks = J.journeyAsks(t.steps || []);

    for (const r of rows) {
      const w = FD.dateWindow(r.value, s, today);
      const row = { id: r.id, name: r.name, value: r.value, ...(w ? { day: w.day, start: w.start, state: w.state } : {}) };
      const leave = (kind, reason, journey) => out.leftOut[kind].push({ ...row, ...(reason ? { reason: J.skipSentence(reason, journey || "") } : {}) });
      if (!w) { leave("unreadable"); continue; }
      if (w.state === "passed") { leave("passed"); continue; }
      if (r.deceased === true) { leave("deceased", "deceased"); continue; }
      if (r.do_not_contact === true) { leave("do_not_contact", "do_not_contact"); continue; }
      if (asks && r.do_not_solicit === true) { leave("do_not_solicit", "do_not_solicit"); continue; }
      const mine = byDonor.get(r.id) || [];
      const ours = mine.filter(p => t.id && p.template_id === t.id);
      if (ours.some(p => p.trigger_event && !p.trigger_event.includes(":moved:")
          && (p.trigger_event === w.eventKey || (p.field_date && p.field_date.fieldId === s.fieldId && p.field_date.date === w.day)))) { leave("started"); continue; }
      if (w.state === "due") {
        if (ours.some(p => p.status === "active")) { leave("blocked", "already_in_this_journey"); continue; }
        const rival = t.exclusive && mine.find(p => p.status === "active" && p.exclusive && !J.shouldReplace({ priority: p.priority }, { priority: t.priority }));
        if (rival) { leave("blocked", "already_in_a_journey", rival.template_name); continue; }
      }
      out.coming.push({ ...row, line: FD.startLine(field.label, s, w, today) });
    }
    out.coming.sort((x, y) => x.start.localeCompare(y.start) || x.day.localeCompare(y.day) || String(x.name).localeCompare(String(y.name)));
    return out;
  }

  const templateRow = async (orgId, id) => (await query(`SELECT * FROM cultivation_templates WHERE id=? AND org_id=? AND archived_at IS NULL`, [id, orgId]))[0] || null;
  const running = orgId => query(`SELECT * FROM cultivation_templates WHERE org_id=? AND trigger_key='field_date'
                                     AND journey_enabled=true AND archived_at IS NULL ORDER BY priority DESC, id`, [orgId]);

  // Will a new one really start for them? Asked of the same people() the card
  // reads, so the timeline never promises somebody a start they won't get.
  async function next(orgId, plan, now, today) {
    const FD = await mod();
    const t = plan.template_id ? await templateRow(orgId, plan.template_id) : null;
    const on = !!(t && t.journey_enabled && t.trigger_key === "field_date" && FD.fieldDateSettings(t.trigger_filters).fieldId === plan.field_date.fieldId);
    const w = FD.dateWindow(now, t && on ? t.trigger_filters : { ...plan.field_date, daysBefore: 0 }, today);
    const restart = on && w && w.state !== "passed" ? (await people(orgId, t, today, { only: [plan.donor_id] })).coming.length > 0 : false;
    return { window: w, restart, on };
  }

  // One running reminder whose date is no longer the one it was for.
  async function letGo(orgId, p, today) {
    const FD = await mod();
    const [now] = await query("SELECT status, trigger_event FROM cultivation_plans WHERE id=? AND org_id=?", [p.id, orgId]);
    if (!now || now.trigger_event !== p.trigger_event || now.status !== p.status) return false;   // somebody else got here first
    const steps = await query("SELECT id, seq, step_type, label, due_date, status, thread_id FROM cultivation_plan_steps WHERE org_id=? AND plan_id=? ORDER BY seq", [orgId, p.id]);
    const left = steps.filter(s => s.status === "open" || s.status === "pending");
    const done = steps.filter(s => s.status === "done").pop() || null;
    // The date it held is free again: a visit moved to the 26th and back to the
    // 12th still reminds somebody. The plan keeps what it was for in field_date.
    const { changes } = await run(
      `UPDATE cultivation_plans SET trigger_event = COALESCE(trigger_event, 'field_date:by-hand') || ':moved:' || id
              ${p.status === "active" ? ", status='abandoned', closed_at=NOW(), end_reason='date_changed'" : ""}
        WHERE id=? AND org_id=? AND status=? AND trigger_event IS NOT DISTINCT FROM ?::text`, [p.id, orgId, p.status, p.trigger_event]);
    if (!changes) return false;
    // Finished some time ago, for a date already gone by: nothing to say.
    if (p.status !== "active" && !(p.status === "done" && done && String(p.field_date.date) >= today)) return false;

    if (left.length) {
      const threads = left.map(s => s.thread_id).filter(Boolean), ids = left.map(s => s.id);
      if (threads.length) await run("DELETE FROM threads WHERE org_id=? AND id = ANY(?::text[]) AND closed_at IS NULL", [orgId, threads]);
      await run(`UPDATE milestone_drafts SET status='archived', archived_at=NOW(), archived_by=?, archived_by_name=?
                  WHERE org_id=? AND milestone_key = ANY(?::text[]) AND status='pending_review'`,
        [JOURNEY_ACTOR.id, JOURNEY_ACTOR.name, orgId, ids.map(id => `journey-step:${id}`)]);
    }
    const n = await next(orgId, p, p.now_value, today);
    const line = FD.changedLine({ name: p.donor_name, label: p.label, next: n.window, restart: n.restart, journeyOn: n.on, today,
      done: done ? { word: FD.stepWord(done), dueDate: done.due_date } : null, open: left.length ? left[0].due_date : null });
    if (left.length) {
      const why = line.split(". ")[0].replace(/\.?$/, ".");
      await run(`UPDATE cultivation_plan_steps SET status='skipped', closed_at=NOW(), closed_by=?, closed_by_name=?, skip_reason=?, thread_id=NULL
                  WHERE org_id=? AND id = ANY(?::text[])`, [JOURNEY_ACTOR.id, JOURNEY_ACTOR.name, why, orgId, left.map(s => s.id)]);
    }
    if (p.status === "active") await run("UPDATE cultivation_plans SET replaced_reason=? WHERE id=? AND org_id=?", [line, p.id, orgId]);
    await TL.timelineLine({ orgId, donorId: p.donor_id, note: line, date: today, actorId: JOURNEY_ACTOR.id, actorName: JOURNEY_ACTOR.name,
      key: `field-date:${p.id}`, metadata: { via: "field_date_changed", plan_id: p.id } });
    await advanceCultivationPlan(orgId, p.donor_id, { actorId: JOURNEY_ACTOR.id, actorName: JOURNEY_ACTOR.name, today });
    return true;
  }

  async function follow(orgId, today, { donorId = null } = {}) {
    // An archived field is skipped: its dates are kept, and people keep the steps they have.
    const same = col => `CASE WHEN p.field_date->>'every' = 'year' THEN RIGHT(btrim(COALESCE(${col}, '')), 5) ELSE btrim(COALESCE(${col}, '')) END`;
    const moved = await query(
      `SELECT p.id, p.donor_id, p.template_id, p.status, p.trigger_event, p.field_date, f.label,
              d.name AS donor_name, d.custom_fields->>f.key AS now_value
         FROM cultivation_plans p
         JOIN custom_field_defs f ON f.id = p.field_date->>'fieldId' AND f.org_id = p.org_id AND f.archived_at IS NULL
         JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id AND d.deleted_at IS NULL AND d.erased_at IS NULL
        WHERE p.org_id=? AND p.field_date IS NOT NULL
          AND (p.status = 'active' OR p.trigger_event NOT LIKE '%:moved:%')
          AND ${same("d.custom_fields->>f.key")} IS DISTINCT FROM ${same("p.field_date->>'value'")}${donorId ? " AND p.donor_id=?" : ""}
        ORDER BY p.applied_on, p.id`, [orgId, ...(donorId ? [donorId] : [])]);
    let n = 0;
    for (const p of moved) {
      try { if (await withPersonLock("journey", orgId, p.donor_id, () => letGo(orgId, p, today))) n++; }
      catch (e) { console.error(`[journey] date changed ${p.id}:`, e.message); }
    }
    return n;
  }

  async function start(orgId, t, today, { donorId = null } = {}) {
    const FD = await mod();
    const J = await journeyMod();
    const p = await people(orgId, t, today, { only: donorId ? [donorId] : null });
    const due = [...p.coming, ...["deceased", "do_not_contact", "do_not_solicit", "blocked"].flatMap(k => p.leftOut[k])].filter(r => r.state === "due");
    let fired = 0;
    for (const r of due) {
      const eventKey = FD.eventKeyFor(t.trigger_filters, r.day);
      const out = await maybeStartJourney(orgId, r.id, "field_date", { today, journeyId: t.id })
        .catch(e => { console.error("[journey] field_date:", e.message); return null; });
      if (out && out.started) {
        fired++;
        // What kept them out earlier has gone, so its line comes off "Skipped on the date".
        await run("DELETE FROM journey_start_skips WHERE org_id=? AND template_id=? AND donor_id=? AND event_key=?", [orgId, t.id, r.id, eventKey]);
      } else if (out && SKIP_KEEP.has(out.reason)) {
        await run(
          `INSERT INTO journey_start_skips (id, org_id, template_id, donor_id, event_key, reason, sentence, on_day, created_by, created_by_name)
           VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT (org_id, template_id, donor_id, event_key) DO NOTHING`,
          ["jss_" + crypto.randomUUID().replace(/-/g, "").slice(0, 16), orgId, t.id, r.id, eventKey, out.reason,
           J.skipSentence(out.reason, out.currentName || ""), today, JOURNEY_ACTOR.id, JOURNEY_ACTOR.name])
          .catch(e => console.error("[journey] skip record:", e.message));
      }
    }
    return fired;
  }

  async function runFieldDates(orgId, today, opts = {}) {
    await follow(orgId, today, opts);
    let fired = 0;
    for (const t of await running(orgId)) fired += await start(orgId, t, today, opts);
    return fired;
  }

  // An import wrote these people's dates: how many of them start today, for its own summary.
  async function importNotice(orgId, donorIds, today) {
    const out = new Map();
    for (const t of await running(orgId)) {
      const p = await people(orgId, t, today, { only: donorIds });
      const n = p.coming.filter(r => r.state === "due").length;
      if (!n) continue;
      const k = `${p.settings.fieldId}:${p.settings.daysBefore}`;
      if (!out.has(k) || out.get(k).n < n) out.set(k, { key: k, label: p.field.label, daysBefore: p.settings.daysBefore, n });
    }
    return [...out.values()];
  }

  // The journeys that start from a field, for the question Settings asks first.
  const journeysUsing = (db, orgId, fieldId) => db(
    `SELECT id, name, journey_enabled AS on FROM cultivation_templates
      WHERE org_id=? AND archived_at IS NULL AND trigger_key='field_date' AND trigger_filters->>'fieldId'=? ORDER BY name, id`, [orgId, String(fieldId)]);

  return { follow, importNotice, journeysUsing, people, runFieldDates, templateRow };
}

module.exports = { make };
