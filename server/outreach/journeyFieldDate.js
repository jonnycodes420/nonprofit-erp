// server/outreach/journeyFieldDate.js · FIX-116. WHAT THE JOURNEYS PAGE SAYS
// AND CHECKS FOR A JOURNEY THAT STARTS FROM A DATE SHE KEEPS HERSELF.
//
// The card under the live preview, the dialog that turns it on and the lists
// behind their counts are one answer (`card`), made from fieldDates.people(),
// the same read the sweep starts people from. The words are shared/fieldDate.js.
"use strict";
const FDS = require("../shared/fieldDateStart");
const SHOW = 6;          // names on the card; "See all 41" opens the rest
const SWEEP_WAIT_MS = 6000;

function make({ query, fieldDates, runJourneySweep }) {
  const mod = () => import("../../shared/fieldDate.js");
  const isIt = t => (t && (t.trigger_key || t.trigger)) === "field_date";

  // A journey may name only a live date this organization keeps on its people.
  // One already naming a date that has since been archived may still be saved
  // while it is off; turning it on is refused (cannotRun).
  async function refused(orgId, v, cur = null) {
    if (!isIt(v)) return null;
    const FD = await mod();
    const id = (v.triggerFilters || {}).fieldId;
    const f = await FDS.fieldOf(query, orgId, id);
    if (!f) return { error: "field_not_found", message: "That is not a date you keep about your people." };
    const same = isIt(cur) && (cur.trigger_filters || {}).fieldId === id;
    return f.archived_at && !same ? { error: "field_archived", message: FD.archivedRefusal(f.label) } : null;
  }
  async function cannotRun(orgId, v) {
    if (!isIt(v)) return null;
    const FD = await mod();
    const f = await FDS.fieldOf(query, orgId, (v.triggerFilters || {}).fieldId);
    return f && !f.archived_at ? null : { error: "field_archived", message: f ? FD.archivedRefusal(f.label) : "Pick the date it starts from." };
  }
  // A journey whose step sends itself can't be moved onto this trigger.
  async function sendsItself(orgId, v, templateId) {
    if (!isIt(v)) return null;
    const [on] = await query("SELECT 1 FROM journey_auto_steps WHERE org_id=? AND template_id=? AND turned_off_at IS NULL LIMIT 1", [orgId, templateId]);
    return on ? { error: "sends_itself", message: (await mod()).NO_AUTO } : null;
  }

  // For the builder: the dates she keeps, and each journey's own date in words.
  async function forList(orgId, templates) {
    const FD = await mod();
    const defs = await query(`SELECT id, label, archived_at FROM custom_field_defs WHERE org_id=? AND entity='donor' AND type='date' ORDER BY position, label`, [orgId]);
    const byId = new Map(defs.map(d => [d.id, d]));
    const of = t => {
      if (!isIt(t)) return null;
      const f = byId.get((t.trigger_filters || {}).fieldId);
      return { label: f ? f.label : "", archived: !!(f && f.archived_at),
               offWhy: f && f.archived_at && !t.journey_enabled ? FD.archivedWhy(f.label) : null };
    };
    return { dateFields: defs.filter(d => !d.archived_at).map(d => ({ id: d.id, label: d.label })), of: new Map(templates.map(t => [t.id, of(t)])) };
  }

  const shape = (r, FD, today) => ({ id: r.id, name: r.name, date: r.day ? FD.shortDay(r.day, today) : String(r.value || "").slice(0, 60),
    startsToday: r.state === "due", line: r.line || r.reason || "" });

  async function card(orgId, t, today) {
    const FD = await mod();
    const p = await fieldDates.people(orgId, t, today);
    if (!p.field) return { label: "", needsField: true };
    const { label } = p.field;
    if (p.field.archived_at) return { label, archived: true, sentence: FD.archivedWhy(label) };
    const now = p.coming.filter(r => r.state === "due").length, later = p.coming.length - now;
    const last = p.coming.length ? p.coming[p.coming.length - 1].start : null;
    const lines = FD.LEFT_OUT.filter(k => p.leftOut[k].length).map(k => ({ key: k, count: p.leftOut[k].length,
      sentence: FD.leftOutLine(k, p.leftOut[k].length), note: FD.leftOutNote(k, p.leftOut[k]), action: k === "unreadable" ? "Fix them" : "See who" }));
    const anybody = FD.LEFT_OUT.reduce((n, k) => n + p.leftOut[k].length, 0);
    return {
      label, total: p.coming.length, startsToday: now,
      title: p.coming.length || !anybody ? FD.comingTitle(label, p.coming.length) : `Nobody has ${FD.oneOf(label)} coming up.`,
      nobody: p.coming.length ? "" : FD.nobodyLine(anybody),
      people: p.coming.slice(0, SHOW).map(r => shape(r, FD, today)),
      more: p.coming.length > SHOW ? `See all ${p.coming.length.toLocaleString("en-US")}` : "",
      leftOut: lines,
      dialog: { sentence: FD.dialogSentence(label, t.trigger_filters), count: FD.dialogCount(now, later, last, today),
                note: [FD.passedInDialog(label, p.leftOut.passed, today), "Nothing is sent to anyone."].filter(Boolean).join(" ") },
    };
  }
  async function list(orgId, t, today, key) {
    const FD = await mod();
    const p = await fieldDates.people(orgId, t, today);
    const rows = key === "coming" ? p.coming : p.leftOut[key];
    if (!rows || !p.field) return null;
    const title = key === "coming" ? FD.comingTitle(p.field.label, rows.length) : FD.leftOutLine(key, rows.length);
    return { key, title, label: p.field.label, count: rows.length, people: rows.slice(0, 1000).map(r => shape(r, FD, today)) };
  }

  // Who the live preview is drawn on: the first person whose start is still
  // ahead, else one starting today. Their steps are dated by the start's own
  // schedule (server/shared/journeySchedule.js).
  async function preview(orgId, t, today, steps) {
    const FD = await mod();
    const p = await fieldDates.people(orgId, t, today);
    if (!p.field) return { why: "Pick the date it starts from to preview it." };
    const r = p.coming.find(x => x.state === "ahead") || p.coming[0];
    if (!r) return { why: `Nobody has ${FD.oneOf(p.field.label)} coming up, so there is no one to preview this on.` };
    const from = r.start < today ? today : r.start;
    const sch = await require("../shared/journeySchedule").scheduleFor({ template: t, steps, today: from, person: { field_date_value: r.value } });
    return { donor: { id: r.id, name: r.name }, from, basis: FD.basisSentence(p.field.label, t.trigger_filters, r), steps: sch.steps };
  }

  // Just turned on, or its settings changed while on: the sweep now, so "starts
  // today" is true when she looks. A very large one carries on behind the answer.
  async function startNow(orgId, v, on) {
    if (!on || !isIt(v)) return;
    let timer;
    await Promise.race([
      runJourneySweep(orgId).catch(e => console.error("[journey] sweep after turning on:", e.message)),
      new Promise(r => { timer = setTimeout(r, SWEEP_WAIT_MS); }),
    ]);
    clearTimeout(timer);
  }

  function register(app, { requireAuth, wrap, journeyMod, orgToday, orgTz }) {
    // A GET that writes nothing. ?filters= and ?audience= are the settings as
    // they stand in the builder, so the card answers before she saves.
    app.get("/journeys/:id/field-date", requireAuth, wrap(async (req, res) => {
      const orgId = req.user.orgId;
      const t = await fieldDates.templateRow(orgId, req.params.id);
      if (!t) return res.status(404).json({ error: "Not found" });
      const J = await journeyMod();
      const read = s => { try { return s ? JSON.parse(String(s)) : null; } catch { return null; } };
      const filters = read(req.query.filters), audience = read(req.query.audience);
      const as = { ...t, trigger_key: "field_date", ...(filters ? { trigger_filters: filters } : {}), ...(audience ? { audience: J.validateAudience(audience) } : {}) };
      const today = orgToday(await orgTz(orgId));                 // ORG_TZ_SEAM_OK
      if (req.query.rows) {
        const l = await list(orgId, as, today, String(req.query.rows));
        return l ? res.json(l) : res.status(400).json({ error: "unknown_rows", message: "There is no list by that name." });
      }
      res.json(await card(orgId, as, today));
    }));
  }
  return { card, cannotRun, forList, preview, refused, register, sendsItself, startNow };
}

module.exports = { make };
