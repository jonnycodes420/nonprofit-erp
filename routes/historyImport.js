// routes/historyImport.js: IMPORT-2. BRING THEIR WHOLE HISTORY.
//
//   POST /history-import/preview   reads the file and says what would happen. Writes nothing.
//   POST /history-import/commit    writes it, every row tagged with the run, so
//                                  POST /imports/:id/reverse undoes it in one step.
//
// The judgement (what a row is, its date, its kind, who it belongs to, what
// preference its words state) is shared/historyImport.js, so the preview a
// person reads and the write that follows walk one plan. Nothing here guesses:
// a row that matches nobody or more than one person waits for a person's pick;
// a preference found in a note is set only when a person confirmed it.
//
// History is history: no thread is opened, nothing is sent, no workflow fires.
// Open tasks become real tasks (on the Thread and the Calendar by their due
// date); everything else is a dated line on the person's timeline.
"use strict";
const express = require("express");
const { newId } = require("../server/shared/newId");   // IDS-1: every new row id is prefix + 20 hex
const RS = require("../server/imports/runSaved"), RF = require("../server/imports/runFinish");   // FIX-237: its run is saved with it
const { newPeople } = require("../server/core/newPerson");   // FIX-98: the one place that adds a person

const routers = { r0: express.Router() };
const ROW_CAP = 50000;
const RUN_ID_RE = /^imp_[A-Za-z0-9_-]{4,40}$/;
const CHUNK = 400;

function mount(ctx) {
const { query, runTx, queryTx, withAdvisoryLock, withTransaction, requireAuth, checkWriteAccess, wrap, uuid, recomputeScoresForOrg, orgToday, orgTz } = ctx;
const app = routers.r0;
const H = () => import("../shared/historyImport.js");

// The people this org has, once, for matching.
async function orgIndex(orgId, Hm) {
  const donors = await query(
    `SELECT id, name, email, address, external_donor_id, external_donor_ids, city, last_gift_date, last_gift_amount,
            do_not_solicit, do_not_contact, do_not_mail, do_not_email, do_not_call
       FROM donors WHERE org_id=? AND deleted_at IS NULL`, [orgId]);
  return { donors, byId: new Map(donors.map(d => [d.id, d])), index: Hm.buildIndex(donors) };
}

function readBody(body) {
  const b = body || {};
  const rows = Array.isArray(b.rows) ? b.rows.slice(0, ROW_CAP) : [];
  const headers = Array.isArray(b.headers) ? b.headers.map(String) : Object.keys(rows[0] || {});
  return { rows, headers, mapping: b.mapping && typeof b.mapping === "object" ? b.mapping : null,
           fileName: String(b.fileName || "").slice(0, 200) || null, picks: b.picks && typeof b.picks === "object" ? b.picks : {} };
}

// The preferences a plan proposes, one per person per flag, with every line
// that said it. `already` is true when the record already carries the flag.
function proposals(items, byId, Hm) {
  const out = new Map();
  for (const it of items) {
    if (it.refused || it.match.status !== "matched") continue;
    const d = byId.get(it.match.donorId);
    if (!d) continue;
    for (const p of it.prefs) {
      const k = `${d.id}|${p.flag}`;
      if (!out.has(k)) out.set(k, { donorId: d.id, name: d.name, flag: p.flag, label: Hm.PREFS[p.flag].label,
                                    phrase: p.phrase, lines: [], already: d[p.flag] === true });
      out.get(k).lines.push(it.line);
    }
  }
  return [...out.values()];
}

const identityLabel = id => [id.name, id.email, id.externalId ? `old id ${id.externalId}` : null].filter(Boolean).join(" · ") || "No name, email or id";

app.post("/history-import/preview", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const Hm = await H();
  const orgId = req.user.orgId;
  const { rows, headers, mapping: given, fileName, picks } = readBody(req.body);
  if (!rows.length) return res.status(400).json({ error: "empty", sentence: "That file has no rows to read." });
  const preset = Hm.detectPreset(headers);
  const mapping = given || Hm.guessMapping(headers);
  const unmappedHeaders = headers.filter(h => !Object.values(mapping).includes(h));
  if (!mapping.note && !mapping.subject && !mapping.kind)
    return res.json({ preset, mapping, unmappedHeaders, fields: Object.keys(Hm.FIELDS), needsMapping: true,
      sentence: "Steward could not find a note, subject or type column. Choose which column holds what people wrote." });
  if (!mapping.date && !mapping.due)
    return res.json({ preset, mapping, unmappedHeaders, fields: Object.keys(Hm.FIELDS), needsMapping: true,
      sentence: "Steward could not find a date column. Every line of history needs its original date." });
  const { byId, index } = await orgIndex(orgId, Hm);
  const { items, counts } = Hm.planHistory(rows, mapping, index, { picks });
  const tz = await orgTz(orgId);
  const today = orgToday(tz);
  counts.openTasksOverdue = items.filter(it => !it.refused && it.kind === "task" && it.taskOpen && it.due && it.due < today).length;

  const sample = items.filter(it => !it.refused && it.match.status === "matched").slice(0, 10).map(it => ({
    line: it.line, donorId: it.match.donorId, donorName: byId.get(it.match.donorId)?.name || "",
    kind: it.kind, kindLabel: Hm.KINDS[it.kind].label, date: it.date, author: it.author,
    text: Hm.timelineNote(it).slice(0, 400), due: it.due, taskOpen: it.taskOpen, matchedBy: it.match.method,
  }));
  const cand = id => { const d = byId.get(id); return d ? { id, name: d.name, email: d.email || null, city: d.city || null, last_gift_date: d.last_gift_date || null, last_gift_amount: d.last_gift_amount == null ? null : Number(d.last_gift_amount) } : { id }; };   // POLISH-7: last gift too
  const ambiguous = items.filter(it => !it.refused && it.match.status === "ambiguous").map(it => ({
    line: it.line, index: it.index, who: identityLabel(it.identity), method: it.match.method, candidates: it.match.candidates.map(cand) }));
  // Unmatched rows, grouped by who they name, so "create this person" is one
  // decision per person rather than one per line.
  const groups = new Map();
  for (const it of items) {
    if (it.refused || it.match.status !== "unmatched") continue;
    const key = (it.identity.email || Hm.nameKey(it.identity.name) || it.identity.externalId || `line${it.line}`).toLowerCase();
    if (!groups.has(key)) groups.set(key, { key, who: identityLabel(it.identity), canCreate: !!(it.identity.name || it.identity.email), lines: [], indexes: [] });
    groups.get(key).lines.push(it.line); groups.get(key).indexes.push(it.index);
  }
  // FIX-237: the same notes brought in again would all come in a second time, so she is asked first
  const importedBefore = await require("../server/imports/importedBefore").sameFileAgain({ query, orgId, shapes: ["history"], fileKey: RS.partKey([headers, rows]), fileName, timeZone: tz.timezone });
  res.json({
    importedBefore,
    fileName, preset, mapping, unmappedHeaders, fields: Object.keys(Hm.FIELDS),
    counts, sample,
    ambiguous, unmatched: [...groups.values()],
    refused: items.filter(it => it.refused).map(it => ({ line: it.line, reason: it.refused })),
    dayFirst: items.filter(it => it.dayFirst).map(it => ({ line: it.line, raw: String(rows[it.index][mapping.date] ?? rows[it.index][mapping.due] ?? ""), read: it.date })),
    prefs: proposals(items, byId, Hm),
    definition: "Every row of the file: matched to a person by the old system's id, then email, then name. Rows that match nobody or more than one person wait for you. Nothing is saved until you press Bring it in.",
    dateRule: "Dates are read month first. A date that cannot be month first, like 20/10/2023, is read day first, and those rows are listed here.",
  });
}));

// FIX-237: under the organization's import lock, as the other file doors are, so one id sent twice is written once.
app.post("/history-import/commit", requireAuth, checkWriteAccess, wrap(RS.door(async (req, res) => { const after = await withAdvisoryLock(`import:${req.user.orgId}`, async () => {
  const Hm = await H();
  const orgId = req.user.orgId;
  const actorId = req.user.userId;
  const [me] = await query("SELECT id, name FROM users WHERE id=? AND org_id=?", [actorId, orgId]);
  const actorName = me?.name || req.user.name || "Import";
  const runId = String(req.body?.importId || "");
  if (!RUN_ID_RE.test(runId)) return res.status(400).json({ error: "bad_import_id" });
  await RS.before(orgId, runId, { whole: true });   // in already: answered from what is saved
  const { rows, headers, mapping: given, fileName, picks } = readBody(req.body);
  if (!rows.length) return res.status(400).json({ error: "empty", sentence: "That file has no rows to read." });
  const mapping = given || Hm.guessMapping(headers);
  const create = new Set((Array.isArray(req.body?.create) ? req.body.create : []).map(Number).filter(Number.isInteger));
  const confirm = Array.isArray(req.body?.confirmFlags) ? req.body.confirmFlags : [];

  const { donors, byId, index } = await orgIndex(orgId, Hm);
  // Picks must be this org's people. An id off a request body is never trusted.
  const cleanPicks = {};
  for (const [k, v] of Object.entries(picks)) if (byId.has(String(v))) cleanPicks[Number(k)] = String(v);

  // People a person asked to create, one per identity they named.
  let { items } = Hm.planHistory(rows, mapping, index, { picks: cleanPicks });
  const created = new Map();
  for (const it of items) {
    if (it.refused || it.match.status !== "unmatched" || !create.has(it.index)) continue;
    const name = it.identity.name || it.identity.email;
    if (!name) continue;
    const key = (it.identity.email || Hm.nameKey(it.identity.name) || name).toLowerCase();
    if (!created.has(key)) created.set(key, { id: newId("d"), name: name.replace(/^([^,]+),\s*(.+)$/, "$2 $1"),
      email: it.identity.email || "", externalId: it.identity.externalId || null });
    cleanPicks[it.index] = created.get(key).id;
  }
  if (created.size) {
    for (const c of created.values()) byId.set(c.id, { id: c.id, name: c.name, email: c.email });
    ({ items } = Hm.planHistory(rows, mapping, index, { picks: cleanPicks }));
  }

  // Confirmed preferences: only ones this plan actually proposed, on a record
  // that does not already carry them.
  const says = proposals(items, byId, Hm), alreadySaid = says.filter(p => p.already).map(p => ({ id: p.donorId, flags: [p.flag] }));
  const proposed = new Set(says.filter(p => !p.already).map(p => `${p.donorId}|${p.flag}`));
  const flagsSet = [];
  for (const c of confirm) {
    const k = `${c?.donorId}|${c?.flag}`;
    if (proposed.has(k) && Hm.PREFS[c.flag]) { flagsSet.push({ donorId: String(c.donorId), flag: c.flag }); proposed.delete(k); }
  }

  // Task owners: a name in the file that is a person on this team, else the
  // person importing (the same default a task made by hand has).
  const users = await query("SELECT id, name FROM users WHERE org_id=? AND deactivated_at IS NULL", [orgId]).catch(() => []);
  const userByName = new Map(users.map(u => [String(u.name || "").trim().toLowerCase(), u]));
  const ownerFor = it => userByName.get(String(it.owner || it.author || "").trim().toLowerCase()) || { id: actorId, name: actorName };

  const tz = await orgTz(orgId);
  const today = orgToday(tz);
  const write = items.filter(it => !it.refused && it.match.status === "matched");
  const touched = [...new Set(write.map(it => it.match.donorId))];

  // Engagement before, for the before-and-after spread the report gives.
  const before = await RF.spread(orgId, touched);

  const attachments = [];
  let linesWritten = 0, tasksCreated = 0, completedAsHistory = 0, relationships = 0;
  const counts = Hm.countPlan(items);
  counts.openTasksOverdue = items.filter(it => !it.refused && it.kind === "task" && it.taskOpen && it.due && it.due < today).length;
  const asideRows = items.length - write.length;   // each row once: one that can't be read and matches nobody is one row
  let summary = null, sentence = "";
  await RS.sure(req, withTransaction, async txc => {
    await require("../server/core/importPeople").mark((s, p) => runTx(txc, s, p), runId);   // FIX-95: what it changes on people already here is kept for its Undo
    for (const c of created.values()) {
      await newPeople((s, p) => runTx(txc, s, p), { orgId, who: { id: actorId, name: actorName }, door: "history_import", people: [{
        id: c.id, name: c.name, email: c.email, status: "new", tags: "[]", notes: "", external_donor_id: c.externalId, created_import_id: runId }] });
    }
    const ixRows = [], taskRows = [];
    for (const it of write) {
      if (it.kind === "task" && it.taskOpen) {
        const owner = ownerFor(it);
        taskRows.push([newId("t"), orgId, (it.subject || it.note || "Task from your old system").split("\n")[0].slice(0, 200),
          it.due || it.date, "medium", "other", it.match.donorId, owner.id, owner.name, actorId, actorName, runId,
          [it.note && it.note !== it.subject ? it.note : null, it.attachment ? `${it.attachment} was attached in your old system.` : null].filter(Boolean).join("\n") || null]);
        continue;
      }
      const isVisit = it.kind === "visit";
      const type = it.kind === "task" ? "note" : isVisit ? "meeting" : it.kind;
      let note = Hm.timelineNote(it);
      if (it.kind === "task") { note = `Task completed in your old system: ${note}`; completedAsHistory++; }
      const id = newId("int");
      ixRows.push([id, orgId, it.match.donorId, type, note, it.date, actorId, it.author, runId,
        JSON.stringify({ source: "history-import", kind: isVisit ? "visit" : it.kind, originalType: it.typeWord, author: it.author,
                         attachment: it.attachment, dayFirst: it.dayFirst || undefined, wasHtml: it.wasHtml || undefined, line: it.line })]);
      if (it.attachment) attachments.push({ line: it.line, interactionId: id, fileName: it.attachment, donorId: it.match.donorId });
    }
    // FIX-138: what this run saved is what the database says it wrote, never the number it meant to write
    for (let i = 0; i < ixRows.length; i += CHUNK) {
      const batch = ixRows.slice(i, i + CHUNK);
      linesWritten += (await runTx(txc, `INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,logged_by_name,import_id,metadata)
                        VALUES ${batch.map(() => "(?,?,?,?,?,?,?,?,?,?::jsonb)").join(",")}`, batch.flat())).changes;
    }
    for (let i = 0; i < taskRows.length; i += CHUNK) {
      const batch = taskRows.slice(i, i + CHUNK);
      tasksCreated += (await runTx(txc, `INSERT INTO tasks (id,org_id,title,due,priority,type,done,donor_id,assigned_to,assigned_to_name,created_by,created_by_name,import_id,notes,updated_at)
                        VALUES ${batch.map(() => "(?,?,?,?,?,?,0,?,?,?,?,?,?,?,NOW())").join(",")}`, batch.flat())).changes;
    }
    // Relationships the file names, where the other person is one Steward can
    // find by name without guessing.
    for (const it of write) {
      if (!it.relatedTo) continue;
      const m = Hm.matchRow({ name: it.relatedTo }, index);
      if (m.status !== "matched" || m.donorId === it.match.donorId) continue;
      const t = String(it.relationship || "knows").toLowerCase().replace(/[^a-z_ ]/g, "").trim().replace(/\s+/g, "_") || "knows";
      await runTx(txc, `INSERT INTO donor_relationships (id,org_id,donor_id_a,donor_id_b,relationship_type,notes,created_by,created_by_name,import_id)
                        VALUES (?,?,?,?,?,?,?,?,?)`,
        [newId("rel"), orgId, it.match.donorId, m.donorId, t, "From your old system", actorId, actorName, runId]);
      relationships++;
    }
    // Tags, appended; the undo takes back only these (importPeople.js).
    const tagMap = new Map();
    for (const it of write) for (const t of it.tags) {
      if (!tagMap.has(it.match.donorId)) tagMap.set(it.match.donorId, new Set());
      tagMap.get(it.match.donorId).add(t);
    }
    for (const [donorId, set] of tagMap) {
      const r = await txc.query("SELECT tags FROM donors WHERE org_id=$1 AND id=$2", [orgId, donorId]);
      let tags = []; try { tags = JSON.parse(r.rows[0]?.tags || "[]"); } catch { tags = []; }
      const have = new Set(tags.map(x => String(x).toLowerCase()));
      const add = [...set].filter(t => !have.has(t.toLowerCase()));
      if (!add.length) continue;
      await runTx(txc, "UPDATE donors SET tags=? WHERE org_id=? AND id=?", [JSON.stringify([...tags, ...add]), orgId, donorId]);
    }
    for (const f of flagsSet)
      await runTx(txc, `UPDATE donors SET ${f.flag}=true WHERE org_id=? AND id=?`, [orgId, f.donorId]);
    await require("../server/core/importPeople").said((s, p) => runTx(txc, s, p), orgId, runId, alreadySaid);   // FIX-95: one more reason those marks stay
    // FIX-237: the run, saved with its notes. Engagement after is filled in once the scores are done. `letters` are the attached files this
    // browser said it has, by the line each belongs to: it sends them last, so the list can say when some never came.
    sentence = `Brought in ${linesWritten.toLocaleString()} history ${linesWritten === 1 ? "line" : "lines"} and ${tasksCreated} open ${tasksCreated === 1 ? "task" : "tasks"} for ${touched.length.toLocaleString()} ${touched.length === 1 ? "person" : "people"}.`
      + (flagsSet.length ? ` ${flagsSet.length} ${flagsSet.length === 1 ? "preference" : "preferences"} set, as you confirmed.` : "")
      + " Undo takes all of it back in one step.";
    const inZip = new Set((Array.isArray(req.body?.letters) ? req.body.letters : []).slice(0, ROW_CAP).map(x => String(x).toLowerCase()));
    summary = { asideRows, preset: Hm.detectPreset(headers).key, counts, written: { interactions: linesWritten, tasks: tasksCreated,
      completedAsHistory, relationships, peopleCreated: created.size, flagsSet: flagsSet.length },
      flagsSet, engagement: { before, after: null }, sentence, unfinished: true, fileKey: RS.partKey([headers, rows]),
      letters: attachments.filter(a => inZip.has(String(a.fileName).toLowerCase())).map(a => a.interactionId) };
    const q = (sql, p) => queryTx(txc, sql, p);
    await q(
      `INSERT INTO imports (id,org_id,name,source_filename,shape,started_at,committed_at,rows_in,donors_created,rows_set_aside,
                            actor_user_id,actor_user_name,summary_json)
       VALUES (?,?,?,?,'history',NOW(),clock_timestamp(),?,?,?,?,?,?::jsonb)`,
      [runId, orgId, "Notes and history", RS.clean(fileName), rows.length, created.size, asideRows, actorId, actorName, RS.json(summary)]);
    await RS.saveLeft(q, orgId, runId, "history", { touched, before });
    await require("../server/db/query").lockKept();
  });

  // LIVE-1 — the one after-change step for everybody the file touched. The
  // org's scores are still recomputed right here (not scheduled) because the
  // receipt below shows engagement before and after. FIX-237: what a stop leaves of this, the finisher does (server/imports/runFinish.js).
  // Not under the import lock: scoring a big organization takes a while, and the next file needn't wait for it.
  return async () => {
  const steps = [];
  try {
    await require("../server/effects/afterChange").afterChange(orgId, touched, { door: "history_import", history: true, recalc: false }); steps.push("people");
    await recomputeScoresForOrg(orgId); steps.push("scores");
  } catch (e) { console.error("[history-import] after it was saved:", e.message); }
  summary.engagement.after = await RF.spread(orgId, touched);
  await RF.saveEngagement(orgId, runId, summary.engagement);
  await RS.completeRun(orgId, runId, { id: actorId, name: actorName });
  await RS.did(runId, steps);
  await require("../server/imports/importAudit").importCommitted(req, orgId, runId);   // FIX-77 item 6
  res.json({ ok: true, importId: runId, ...summary.written, attachments, engagement: summary.engagement, counts, sentence });
  RF.behind(orgId, runId, "history");
  };
});
if (typeof after === "function") await after();
})));
}

module.exports = { routers, mount };
