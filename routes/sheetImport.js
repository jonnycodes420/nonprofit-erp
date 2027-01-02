// routes/sheetImport.js · IMPORT-3. ANY SPREADSHEET, READ THE WAY A PERSON WOULD.
//
//   POST /sheet-import/understand   what Steward understood: the tables, each
//                                   column, every row's fate, the people new
//                                   and matched, the questions. Writes nothing.
//   POST /sheet-import/commit       writes exactly that plan, every row tagged
//                                   with the run, so POST /imports/:id/reverse
//                                   (shape "sheet") undoes the whole file.
//
// The judgement is shared/sheetRead.js, so what she reads and what is written
// are one plan. Money goes through recordGift and nowhere else; the amounts
// come from the cells. With the AI switch on, a model may PROPOSE what an
// unplaced column is; its proposal is checked against every row like any
// other mapping, and it never sees more than the headers and eight rows.
// A second import of the same file adds nothing: every gift and pledge carries
// a key made from its own row.
"use strict";
const { giftTypeOf } = require("../server/insights/insights");   // INSIGHTS-1: a gift type from the file's words
const express = require("express");
const { newId } = require("../server/shared/newId");   // IDS-1: every new row id is prefix + 20 hex

const routers = { r0: express.Router() };
const INTERNAL = {};   // ONBOARD-4: the concierge Load's door into the same job (filled by mount)
const RUN_ID_RE = /^imp_[A-Za-z0-9_-]{4,40}$/;
// IMPORT-7: a sheet is read whole. MAX_ROWS kept the first 20,000 rows of each
// sheet and said nothing, so a 25,000-person CSV lost 5,000 people. A file past
// MAX_FILE_ROWS (all its sheets together) is refused with its count before
// anything is read or written; nothing is ever cut.
const MAX_FILE_ROWS = 200000, MAX_SHEETS = 40, MAX_COLS = 120;
const tooManyRows = n => `This file has ${n.toLocaleString("en-US")} rows. Steward reads up to ${MAX_FILE_ROWS.toLocaleString("en-US")} in one file; split it and import each part.`;
const MAPPING_MODEL = "claude-haiku-4-5-20251001";

function mount(ctx) {
const { query, run, requireAuth, checkWriteAccess, wrap, uuid, actor, recordGift, recordGifts, recalcPledgePayment,
        withAdvisoryLock, aiGate, anthropicFor, recordAiFallback, getOrgAccessState, ensureOrgLedger } = ctx;
const app = routers.r0;
// IMPORT-6 · A READ-ONLY ORG CAN'T START AN IMPORT. The preview and the write
// both say so plainly (1 Nov: a beta org's trial had ended and the dialog
// still opened, read the whole file, and only the Import button failed).
const READ_ONLY_IMPORT = "Your account is read-only, so nothing can be imported. Reactivate to continue.";
const importOpen = wrap(async (req, res, next) => {
  const [o] = await query("SELECT subscription_status, grace_until, trial_ends_at FROM orgs WHERE id=?", [req.user.orgId]);
  if (o && getOrgAccessState && getOrgAccessState(o) === "read_only") return res.status(402).json({ error: "read_only", sentence: READ_ONLY_IMPORT, message: READ_ONLY_IMPORT });
  next();
});
const R = () => import("../shared/sheetRead.js");
const PW = require("../server/pledges/pledgeWrite");   // FIX-60: the one writer of a pledge and its installments
// CHECK-2's one matcher (email; names against the same last name, with
// initials and nicknames; household; street or ZIP). A person is made new only
// when it says "none".
const DM = require("../server/donors/donorMatch");
const PM = require("../server/shared/personMatch");
const OWN = require("../server/imports/ownFields"), FIELD_USE = require("../server/donors/customFieldUse"), ME = require("../server/imports/matchEvidence"), SE = require("../server/imports/sameEmail"), AW = require("../server/core/asWritten"), PEOPLE = require("../server/core/importPeople");   // FIX-95: what a file changes on people already here

// FIX-55 · THE FILE IS SENT ONCE. The first preview keeps the cells it read
// under their fingerprint (`fileKey`), for this org, for half an hour; a re-read
// after an answer sends the key and the answers, not the whole workbook again.
// A key this server does not hold (a restart, another instance) answers 409
// file_needed and the screen sends the cells once more.
const PREVIEW_TTL_MS = 30 * 60 * 1000;
const PREVIEW_FILES = new Map();   // org|fileKey → { at, sheets, fileName }
function trimCache(m, max = 200) {
  const now = Date.now();
  for (const [k, v] of m) if (now - v.at > PREVIEW_TTL_MS) m.delete(k);
  while (m.size > max) m.delete(m.keys().next().value);
}

const LL = require("../server/imports/lostLines");   // SAFE-3 item 2
const FIN = require("../server/imports/sheetFinish"), { RUNNING, RESTARTED, readJob } = FIN;   // FIX-237: what a job really is, and what is left once its file is saved
function readBody(b) {
  b = b || {};
  const sent = (Array.isArray(b.sheets) ? b.sheets : []).slice(0, MAX_SHEETS);
  const rows = sent.reduce((n, sh) => n + (Array.isArray(sh && sh.grid) ? sh.grid.length : 0), 0);
  if (rows > MAX_FILE_ROWS) return { tooBig: { rows, limit: MAX_FILE_ROWS }, sheets: [] };
  const sheets = sent.map(sh => ({
    name: String((sh && sh.name) || "Sheet").slice(0, 80),
    grid: (Array.isArray(sh && sh.grid) ? sh.grid : []).map(r => (Array.isArray(r) ? r.slice(0, MAX_COLS) : [])
      .map(c => (c == null ? null : typeof c === "number" || typeof c === "boolean" ? c : String(c).slice(0, 500)))),
    ...(LL.cleanCheck(sh && sh.lineCheck) ? { lineCheck: LL.cleanCheck(sh.lineCheck) } : {}),   // SAFE-3 item 2: the lines the parser swallowed
  }));
  const obj = v => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  return { sheets, fileName: String(b.fileName || "").slice(0, 200), overrides: obj(b.overrides), answers: obj(b.answers),
           useModel: b.useModel !== false };
}

// A model's proposal for the columns the rules could not place. Only those
// columns, only a role each; applyOverrides refuses a role the cells refute.
// FIX-55: the model is asked once per file and set of unplaced columns, not on
// every answer she gives on the preview (each re-read used to ask again).
async function modelOverrides(orgId, sheets, u, Rm) {
  const unplaced = (u.help || []).filter(h => h.kind === "column");
  if (!unplaced.length) return { overrides: {}, used: false };
  // FIX-305: kept in the database, so whichever server she reaches says the same.
  return require("../server/imports/columnAnswers").answerFor({ query, run }, orgId,
    { file: fileFingerprint({ sheets }), columns: unplaced.map(h => h.key), roles: new Set(Rm.MAPPING_TOOL.input_schema.properties.columns.items.properties.role.enum) },
    () => askModel(orgId, sheets, unplaced, Rm));
}
async function askModel(orgId, sheets, unplaced, Rm) {
  const gate = await aiGate(orgId).catch(() => ({ ok: false }));
  if (!gate.ok) return { overrides: {}, used: false, off: true };
  const out = {};
  try {
    for (const { key, table } of Rm.tablesForModel(sheets)) {
      const mine = unplaced.filter(h => h.key.startsWith(key + "|"));
      if (!mine.length) continue;
      const msg = await anthropicFor(orgId).messages.create({
        model: MAPPING_MODEL, max_tokens: 600,
        system: "You read the column headers and first rows of a nonprofit's spreadsheet and say what each listed column is. Never invent amounts.",
        tools: [{ name: Rm.MAPPING_TOOL.name, description: Rm.MAPPING_TOOL.description, strict: true, input_schema: Rm.MAPPING_TOOL.input_schema }],
        tool_choice: { type: "tool", name: Rm.MAPPING_TOOL.name },
        messages: [{ role: "user", content: Rm.modelPrompt(table) + `\n\nOnly these column indexes: ${mine.map(h => h.key.split("|")[1]).join(", ")}.` }],
      });
      const use = (msg.content || []).find(c => c.type === "tool_use");
      for (const c of (use && use.input && use.input.columns) || []) {
        if (mine.some(h => h.key === `${key}|${c.index}`)) out[`${key}|${c.index}`] = c.role;
      }
    }
  } catch (e) {
    console.error("[sheet-import] model mapping:", e && e.status ? e.status : (e && e.message));
    await recordAiFallback?.(orgId, "sheet_import_mapping", e)?.catch?.(() => {});
    return { overrides: {}, used: false };
  }
  return { overrides: out, used: Object.keys(out).length > 0 };
}

// FIX-52 · THE ORG'S PEOPLE, READ ONCE. CHECK-2's matcher is still the one
// matcher, but it can only say "matched" or "choices" for a name when some
// record here shares its email, its ID, or one of its words (its last-name
// search is a LIKE on the name, the spouse and the household). A file of 450
// new people asked it 450 times, twice (preview and commit), several queries
// each; against a remote database that was most of the two minutes. A name
// with nothing to find goes straight to "new".
async function orgPeopleIndex(orgId) {
  const rows = await query(
    `SELECT d.id, LOWER(COALESCE(d.name,'')) AS name, LOWER(TRIM(COALESCE(d.email,''))) AS email, LOWER(COALESCE(d.spouse_name,'')) AS spouse,
            LOWER(COALESCE(h.name,'')) AS hh, LOWER(COALESCE(d.external_donor_id,'')) AS ext, d.external_donor_ids AS exts
       FROM donors d LEFT JOIN households h ON h.id = d.household_id AND h.org_id = d.org_id
      WHERE d.org_id=? AND d.deleted_at IS NULL`, [orgId]);
  const emails = new Set(), ids = new Map(), text = [];
  for (const r of rows) {
    if (r.email) emails.add(r.email);
    if (r.ext && !ids.has(r.ext)) ids.set(r.ext, r.id);
    let more = r.exts;
    if (typeof more === "string") { try { more = JSON.parse(more); } catch { more = []; } }
    for (const x of Array.isArray(more) ? more : []) { const k = String(x).toLowerCase(); if (k && !ids.has(k)) ids.set(k, r.id); }
    text.push(`${r.name}|${r.spouse}|${r.hh}`);
  }
  const blob = text.join("\n");
  return {
    idFor: x => (x ? ids.get(String(x).toLowerCase()) || null : null),
    mightMatch(email, name) {
      if (email && emails.has(String(email).trim().toLowerCase())) return true;
      const words = String(name || "").toLowerCase().split(/[^a-z0-9'’-]+/).filter(w => w.length >= 2);
      return words.some(w => blob.includes(w));
    },
  };
}

// Who each record in the file is in this org: matched, new, or a question.
async function matchPeople(orgId, u, answers, privacy, opts = {}) {
  const out = new Map();
  const undone = await require("../server/imports/trashedByUndo").undoneIndex(query, orgId);   // IMPORT-14
  const comeBack = [];
  const picks = (answers && answers.people) || {};
  const deletedPicks = (answers && answers.deletedPeople) || {};
  const idx = await orgPeopleIndex(orgId);
  const gone = await require("../server/core/deletedPeople").deletedPeopleIndex(query, orgId, await require("../server/imports/fileIds").fits());   // FIX-54
  // FIX-55: the matcher's reads come from the org read once (DM.orgSnapshot);
  // the preview of a 650-name file was 38 seconds of one-at-a-time questions
  const snap = await DM.orgSnapshot(orgId);
  const sq = DM.snapshotQuery(snap);
  require("../server/imports/namelessRows").keepLent(u.people, idx.idFor, snap);
  const ids = await require("../server/imports/fileIds").read({ query }, { orgId, u, snap });   // IMPORT-15: an ID is theirs only when the name agrees
  const shared = await SE.place({ query }, { orgId, u, snap, answers, idOf: ids.theirs });   // FIX-152: at one email, the names decide
  const living = id => { const d = id && snap.byId(id); return d ? { id: d.id, name: d.name, isClient: d.is_client === true } : null; };
  for (const p of u.people) {
    const names = p.people.length ? p.people.map(x => x.name) : [p.name];
    const members = [], at = shared.of(p), left = at ? DM.snapshotQuery(at.snap) : sq;   // `left`: without the records at the email whose names don't fit
    for (const [i, nm] of names.entries()) {
      const pick = picks[`${p.key}|${nm}`];
      if (pick && pick !== "new") {
        const d = living(pick);
        if (d) { members.push({ name: nm, status: "matched", id: d.id, by: "you", isClient: d.isClient }); continue; }
      }
      if (pick === "new") { members.push({ name: nm, status: "new", id: null, by: "you" }); continue; }
      // TRANS-1: the old system's own id matches first, for the record it names
      const own = ids.of(p);
      if (own && own.is === "same" && own.at === i) { members.push({ name: nm, status: "matched", id: own.rec.id, by: "the ID in your file", isClient: own.rec.is_client === true }); continue; }
      if (!idx.mightMatch(p.email, nm)) { members.push({ name: nm, status: "new", id: null }); continue; }
      const here = at && at.member(nm);
      if (here) { members.push(here); continue; }
      const m = await DM.matchDonor(orgId, { email: p.email, name: nm, line1: p.address, postal: p.zip }, left);
      // IMPORT-14: a name match needs evidence when the emails disagree; a question carries its group
      const v = ME.judge(m, p, nm, snap);
      const vg = v && (v.status === "ambiguous" || v.optional) ? ME.groupPick(v, answers) : null;
      if (v && (vg || v.status !== "ambiguous")) {
        const w = vg || v;
        const d = w.id ? living(w.id) : null;
        members.push({ name: nm, status: w.status, id: w.id || null, by: w.by || null, isClient: !!(d && d.isClient),
          ...(v.optional ? { askGroup: v.group, candidates: v.candidates, suggested: v.suggested } : {}) });
      } else if (v) members.push({ name: nm, status: "ambiguous", id: null, candidates: v.candidates, group: v.group, suggested: v.suggested });
      else {
        // A one-word name ("Arnold") is weak to CHECK-2 by design; the record
        // with exactly that name, when there is only one, is still that record.
        const exact = await PM.findPersonId(orgId, { email: p.email, name: nm }, left);
        if (exact) {
          const d = living(exact);
          members.push({ name: nm, status: "matched", id: exact, by: "the same name", isClient: !!(d && d.isClient) });
        } else members.push({ name: nm, status: "new", id: null });
      }
    }
    ids.settle(p, members, answers);
    // FIX-54: a name the matcher calls new may be someone she deleted
    for (const [i, x] of members.entries()) {
      if ((x.status !== "new" && x.status !== "ambiguous") || x.by === "you") continue;
      const hit = gone.find({ externalId: i === 0 ? p.externalId : null, email: i === 0 ? p.email : null, name: x.name });
      if (!hit) continue;
      // HARDEN-1: a name the living share stays their question, unless the ID or
      // the email says it is the person she deleted.
      if (x.status === "ambiguous" && hit.by === "the same name") continue;
      // HARDEN-1: a match by the name alone is a question, Same person by
      // default; "Different person" imports them as new. An ID or an email stays blocked.
      const nameOnly = hit.by === "the same name";
      if (nameOnly && deletedPicks[`${p.key}|${x.name}`] === "different") { members[i] = { ...x, deletedAsked: hit.id }; continue; }
      members[i] = { name: x.name, status: "deleted", id: null, deletedId: hit.id, deletedName: hit.name, by: hit.by, nameOnly };
    }
    out.set(p.key, { members, nobody: !!(at && at.nobody) });
  }
  // IMPORT-14: someone an undo of their own file put in the trash comes back, by the ID, or the email and a name that fits it;
  // after FIX-54, so a person she deleted by hand stays her decision
  for (const [p, hit] of await undone.place(u.people.filter(p => { const [x] = out.get(p.key).members; return x.status === "new" && x.by !== "you"; }))) {
    const { members } = out.get(p.key);
    members[0] = { name: members[0].name, status: "matched", id: hit.id, by: `${hit.by}, back from the trash`, fromTrash: true };
    comeBack.push(hit.id);
  }
  // CLIENT-SAFE-1: a person marked as a client is never made a donor here.
  for (const p of u.people) {
    const o = out.get(p.key);
    o.client = privacy.on && (o.members.some(x => x.isClient || (x.id && privacy.clientIds.has(x.id))) || (p.email && privacy.clientEmails.has(p.email)));
  }
  out.snap = snap;   // IMPORT-14: the matched list names the record each match went to
  out.fromTrash = comeBack;
  // IMPORT-14: the write brings them back inside its transaction, stamped for this file, so its Undo puts them back
  if (opts.restoreFor && comeBack.length) await require("../server/imports/trashedByUndo").bringBackForImport(orgId, comeBack, opts.restoreFor.who, opts.restoreFor.fileKey);
  return out;
}

// IMPORT-4 · layers 4 and 5 on the people the import just placed: who was
// invited and who came, communication choices with where they came from, and
// every kept column as a custom field under its own header. Everything carries
// the run (event_attendees.import_id, interactions.import_id, the summary), so
// Undo takes it all back.
const ATT_CHUNK = 500;
// IMPORT-5 (7d): why a phone or address is marked bad, in the note's own words
const badWhy = (src, fileName) => `From your import of ${fileName || "a spreadsheet"}: "${String(src.value || "").slice(0, 120)}" (${src.header || "Notes"}, row ${src.line})`;
const ADDR = require("../server/imports/addressMarks");   // FIX-189: a row with only an email
const { FLAG_COLUMNS, COMM_WORDS, ...MARKS } = require("../server/imports/personMarks");   // HONOR-1, FIX-144: what a file says about a person
async function writeEngagement({ orgId, u, importId, eventId, personIds, who, summary, fileName, eventName, flagsHeld = new Set() }) {
  const today = ctx.orgToday(await ctx.orgTz(orgId).catch(() => null));
  // attendance, one row per person on the event
  if (eventId) {
    const have = new Set((await query("SELECT donor_id FROM event_attendees WHERE org_id=? AND event_id=? AND donor_id IS NOT NULL", [orgId, eventId])).map(r => r.donor_id));
    const rows = [];
    for (const p of u.people) {
      const at = p.attendance;
      // FIX-59: a guest-list row with no reply is on the list (invited); a name
      // only on the seating chart was seated, so expected (registered)
      if (!at || !(at.invited || at.rsvp != null || at.attended || at.table)) continue;
      const status = at.attended ? "attended" : at.rsvp === true ? "registered" : at.rsvp === false ? "declined" : at.invited ? "invited" : "registered";
      const ids = personIds.get(p.key) || [];
      ids.forEach((id, i) => {
        if (have.has(id)) return;
        have.add(id);
        const memberName = (p.people[i] && p.people[i].name) || p.name;
        rows.push([newId("ea"), eventId, orgId, id, memberName, i === 0 ? p.email : null, status, at.table || null,
                   i === 0 && at.party ? at.party : 1, "import", at.logistics.length ? at.logistics.join(". ") : null, importId]);
      });
    }
    for (let k = 0; k < rows.length; k += ATT_CHUNK) {
      const batch = rows.slice(k, k + ATT_CHUNK);
      await run(`INSERT INTO event_attendees (id,event_id,org_id,donor_id,name,email,status,table_label,quantity,source,notes,import_id)
                 VALUES ${batch.map(() => "(?,?,?,?,?,?,?,?,?,?,?,?)").join(",")}`, batch.flat());
    }
    summary.attendees = rows.length;
    // FIX-59 · AN IMPORTED ATTENDANCE MARK IS A CHECK-IN, at noon on the
    // event's day in the org's zone, or at the moment of the import when the
    // file gave no date (the event is "Date not known").
    const tzName = ((await ctx.orgTz(orgId).catch(() => null)) || {}).timezone || "UTC";
    await run(`UPDATE event_attendees a SET checked_in_at = CASE WHEN e.date_unknown OR e.date IS NULL THEN NOW()
                                                              ELSE (e.date::date + time '12:00') AT TIME ZONE ? END
                 FROM events e WHERE e.id = a.event_id AND e.org_id = a.org_id
                  AND a.org_id=? AND a.event_id=? AND a.import_id=? AND a.status='attended' AND a.checked_in_at IS NULL`, [tzName, orgId, eventId, importId]);
    for (const kind of ["event.registered", "event.attended"]) await require("../server/core/signals").tell(orgId, kind, rows.map(r => r[0]), who);   // SIGNALS-1
    // FIX-59 · THE CHART'S TABLES ARE TABLES. Each label the file seats people
    // at becomes one of the event's tables, sized to the people the file seats
    // there (Table 2 with 13 is a 13-seat table, never "13 of 10"), and each
    // guest is linked to it. A table the event already has keeps its size.
    const seated = new Map();
    for (const r of rows) if (r[7]) seated.set(r[7], (seated.get(r[7]) || 0) + 1);
    if (seated.size) {
      const existing = await query("SELECT id, label, sort FROM event_tables WHERE org_id=? AND event_id=?", [orgId, eventId]);
      const idOf = new Map(existing.map(t => [String(t.label).toLowerCase(), t.id]));
      let sort = existing.reduce((m, t) => Math.max(m, Number(t.sort) || 0), 0);
      const labels = [...seated.keys()].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
      for (const label of labels) {
        if (idOf.has(label.toLowerCase())) continue;
        const id = newId("etb");
        await run(`INSERT INTO event_tables (id, org_id, event_id, label, seats, sort, created_by, created_by_name) VALUES (?,?,?,?,?,?,?,?)`,
          [id, orgId, eventId, label.slice(0, 80), Math.max(1, Math.min(60, seated.get(label))), ++sort, who.id, who.name]);
        idOf.set(label.toLowerCase(), id);
        summary.tablesCreated.push(id);
      }
      await run(`UPDATE event_attendees a SET table_id = t.id FROM event_tables t
                  WHERE t.event_id = a.event_id AND t.org_id = a.org_id AND LOWER(t.label) = LOWER(a.table_label)
                    AND a.org_id=? AND a.event_id=? AND a.import_id=? AND a.table_id IS NULL`, [orgId, eventId, importId]);
    }
  }
  // communication choices: on the person, in the suppression list, and a line
  // on the timeline saying where each came from
  const ix = [];
  for (const p of u.people) {
    const ids = personIds.get(p.key) || [];
    // FIX-59: a note typed as a row under them, or written into their name, is a note on them
    for (const n of (p.personNotes || [])) if (ids[0]) {
      ix.push([newId("int"), orgId, ids[0], "note", `From your import of ${fileName} (${n.sheet}, row ${n.line}): ${String(n.text).slice(0, 500)}`, today, who.id, who.name, importId,
        JSON.stringify({ source: "sheet-import", kind: n.asRow ? "note-row" : "name-note", text: n.text, sheet: n.sheet, line: n.line })]);
    }
    for (const [k, words] of Object.entries(COMM_WORDS)) {
      const src = p.comms && p.comms[k];
      if (!src) continue;
      const where = `${src.file}, ${src.sheet ? src.sheet + " sheet, " : ""}"${src.header}": ${String(src.value).slice(0, 120)}`
        + (eventName && /event|rsvp|guest|mailing|sign/i.test(`${src.sheet} ${src.header}`) ? ` (${eventName})` : "");
      for (const id of ids.filter(d => !flagsHeld.has(`${d}|${k}`))) ix.push([newId("int"), orgId, id, "note", `${words}. From your import: ${where}.`, today, who.id, who.name, importId,
        JSON.stringify({ source: "sheet-import", kind: "preference", preference: k, header: src.header, value: src.value, file: src.file })]);
    }
    for (const l of MARKS.heldLines(p, { ids, fileName, already: flagsHeld })) ix.push([newId("int"), orgId, l.id, "note", l.note, today, who.id, who.name, importId, l.metadata]);   // FIX-144: a row that died, but not surely this person
    // IMPORT-5 (7a): an address Steward could not split for sure is kept whole, and the timeline says to check it
    if (p.addressCheck && ids[0]) ix.push([newId("int"), orgId, ids[0], "note", `Check this address. From your import of ${fileName}: "${String(p.addressCheck).slice(0, 200)}" could not be split into street, city, state and ZIP for sure, so it is kept whole.`, today, who.id, who.name, importId,
      JSON.stringify({ source: "sheet-import", kind: "check-address", value: p.addressCheck })]);
    if (p.comms && p.comms.optOut && p.email) {
      const em = p.email.toLowerCase();
      const [x] = await query("SELECT id FROM email_suppressions WHERE org_id=? AND LOWER(email)=? AND source NOT LIKE 'import:%'", [orgId, em]);
      if (!x) {
        const sid = newId("sup");
        await run("INSERT INTO email_suppressions (id, org_id, email, reason, source) VALUES (?,?,?,?,?)", [sid, orgId, em, "unsubscribed", `import:${importId}`]);
        summary.suppressions.push(sid);
      }
    }
  }
  // kept columns: one custom field per header (an existing field of that
  // name is reused), filled where the person has nothing yet. Past the
  // org's field limit a value is kept as a note on the person instead.
  const kept = u.keptHeaders || [], filled = [];   // filled: whose fields this file wrote
  if (kept.length) {
    const { CF_LIMITS, generateFieldKey } = await import("../shared/customFieldShape.js");
    const CF = require("../server/donors/customFields");
    const keyFor = new Map();
    for (const kh of kept) {
      const label = String(kh.header).trim().slice(0, CF_LIMITS.LABEL_MAX);
      const [def] = await query("SELECT id, key, type FROM custom_field_defs WHERE org_id=? AND entity='donor' AND archived_at IS NULL AND LOWER(label)=LOWER(?) LIMIT 1", [orgId, label]);
      if (def) { if (OWN.canFill(def)) keyFor.set(kh.header, def.key); continue; }
      const [{ n }] = await query("SELECT COUNT(*)::int AS n FROM custom_field_defs WHERE org_id=? AND entity='donor' AND archived_at IS NULL", [orgId]);
      if (n >= CF_LIMITS.FIELDS_PER_ENTITY) continue;
      const keys = (await query("SELECT key FROM custom_field_defs WHERE org_id=? AND entity='donor'", [orgId])).map(r => r.key);
      const key = generateFieldKey(label, keys);
      const [{ mp }] = await query("SELECT COALESCE(MAX(position),0) AS mp FROM custom_field_defs WHERE org_id=? AND entity='donor'", [orgId]);
      const id = newId("cfd");
      await run(`INSERT INTO custom_field_defs (id,org_id,entity,key,label,type,options,position,created_by,created_by_name,created_source)
                 VALUES (?,?,'donor',?,?,'text','[]',?,?,?,?)`, [id, orgId, key, label, (mp || 0) + 1, who.id, who.name, `import:${fileName}`.slice(0, 200)]);
      summary.customFieldsCreated.push(id);
      keyFor.set(kh.header, key);
    }
    const defs = await CF.loadDefs("donor", orgId);
    // FIX-52: what each person already holds, read once; written in batches below
    const holderIds = u.people.filter(p => Object.keys(p.kept || {}).length).map(p => (personIds.get(p.key) || [])[0]).filter(Boolean);
    const held = new Map((holderIds.length ? await query("SELECT id, custom_fields FROM donors WHERE org_id=? AND id = ANY(?)", [orgId, holderIds]) : []).map(r => [r.id, r]));
    const cfWrites = [];
    for (const p of u.people) {
      const entries = Object.entries(p.kept || {});
      if (!entries.length) continue;
      const id = (personIds.get(p.key) || [])[0];
      if (!id) continue;
      const vals = {}, notes = [];
      for (const [h, v] of entries) { const k = keyFor.get(h); if (k) vals[k] = String(v).slice(0, 2000); else notes.push(`${h}: ${v}`); }
      if (Object.keys(vals).length) {
        const r = await CF.validateCustomFields("donor", orgId, vals, { defs });
        const ok = Object.fromEntries(Object.entries(r.values).filter(([, v]) => v != null));
        for (const e of r.errors) notes.push(`${e.key}: ${e.raw}`);
        if (Object.keys(ok).length) {
          const cur = held.get(id);
          const have = (cur && cur.custom_fields) || {};
          const fresh = Object.fromEntries(Object.entries(ok).filter(([k]) => have[k] == null || have[k] === ""));
          if (Object.keys(fresh).length) { cfWrites.push([id, JSON.stringify(fresh)]); filled.push(id); }
        }
      }
      if (notes.length) {
        ix.push([newId("int"), orgId, id, "note", `From your import (${fileName}): ${notes.join("; ")}`.slice(0, 4000), today, who.id, who.name, importId,
          JSON.stringify({ source: "sheet-import", kind: "kept" })]);
        summary.keptAsNotes++;
      }
    }
    for (let k = 0; k < cfWrites.length; k += ATT_CHUNK) {
      const b = cfWrites.slice(k, k + ATT_CHUNK);
      await run(`UPDATE donors d SET custom_fields = v.cf::jsonb || COALESCE(d.custom_fields, '{}'::jsonb) FROM (VALUES ${b.map(() => "(?,?)").join(",")}) AS v(id, cf)
                  WHERE d.id = v.id AND d.org_id = ?`, [...b.flat(), orgId]);
    }
  }
  for (let k = 0; k < ix.length; k += ATT_CHUNK) {
    const batch = ix.slice(k, k + ATT_CHUNK);
    await run(`INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,logged_by_name,import_id,metadata)
               VALUES ${batch.map(() => "(?,?,?,?,?,?,?,?,?,?::jsonb)").join(",")}`, batch.flat());
  }
  return filled;
}

// IMPORT-5 · SAVED MAPPINGS. The org's saved answers for this header set
// (order-insensitive), unless she pressed Change on this preview
// (answers.savedMapping === "off").
async function savedMappingFor(orgId, body, Rm) {
  if (body.answers && body.answers.savedMapping === "off") return null;
  const key = Rm.headerSetKey(body.sheets);
  if (!key) return null;
  const [row] = await query("SELECT id, mapping, created_at, last_used_at FROM import_shape_mappings WHERE org_id=? AND kind='sheet' AND shape_key=?", [orgId, key]);
  if (!row) return null;
  const mapping = typeof row.mapping === "string" ? JSON.parse(row.mapping) : (row.mapping || {});
  const overrides = Rm.overridesFromMapping(body.sheets, mapping);
  if (!Object.keys(overrides).length) return null;
  return { id: row.id, savedAt: row.last_used_at || row.created_at, mapping, overrides };
}
// After an import commits: her column answers (and the assistant's proposals
// she imported with) are saved against the file's headers, merged into what
// was saved before.
// FIX-237: saved in the file's own transaction, so an older file's answers never land after a newer one's, or after her own edit.
// Answers that can't be saved never fail the file: the next one asks again.
async function mappingOf(body) {
  const Rm = await R(), key = Rm.headerSetKey(body.sheets);
  return key ? { key, headers: Rm.fileHeaders(body.sheets), fresh: Rm.mappingFromOverrides(body.sheets, body.overrides), off: !!(body.answers && body.answers.savedMapping === "off") } : null;
}
async function saveAnswers(orgId, m, who) {
  if (!m) return;
  await run("SAVEPOINT sheet_answers");
  try { await saveMapping(orgId, m, who); await run("RELEASE SAVEPOINT sheet_answers"); }
  catch (e) { console.error("[sheet-import] saved mapping:", e.message); await run("ROLLBACK TO SAVEPOINT sheet_answers"); }
}
async function saveMapping(orgId, m, who) {
  const [prior] = m.off ? [] : await query("SELECT id, mapping FROM import_shape_mappings WHERE org_id=? AND kind='sheet' AND shape_key=?", [orgId, m.key]);
  const mapping = { ...((prior && (typeof prior.mapping === "string" ? JSON.parse(prior.mapping) : prior.mapping)) || {}), ...m.fresh };
  await require("../server/shared/raceHold").at(`import-mapping:${orgId}`);
  if (!Object.keys(m.fresh).length) {
    if (prior) await run("UPDATE import_shape_mappings SET times_used = times_used + 1, last_used_at = NOW() WHERE id=? AND org_id=?", [prior.id, orgId]);
    return;
  }
  await run(`INSERT INTO import_shape_mappings (id, org_id, shape_key, headers, mapping, kind, created_by, created_by_name)
             VALUES (?,?,?,?::jsonb,?::jsonb,'sheet',?,?)
             ON CONFLICT (org_id, shape_key) DO UPDATE SET mapping = EXCLUDED.mapping, times_used = import_shape_mappings.times_used + 1, last_used_at = NOW()`,
    [newId("ism"), orgId, m.key, JSON.stringify(m.headers), JSON.stringify(mapping), who.id, who.name]);
}
FIN.mount({ undoOf, finishJob: (id, status, payload, opts) => finishJob(id, status, payload, null, opts) });

const LATE = require("../server/imports/lateDays");
const READ = require("../server/imports/readFile");   // FIX-71: a big file never holds the server
async function buildUnderstanding(req, body, opts = {}) {
  const orgId = req.user.orgId;
  const Rm = await R();
  const tz = await ctx.orgTz(orgId).catch(() => null);
  const today = ctx.orgToday(tz);
  // IMPORT-5: her saved answers for a file with these headers come first; the
  // model is asked only about what they leave unplaced; her answers here win
  const saved = await savedMappingFor(orgId, body, Rm);
  const savedOv = saved ? saved.overrides : {};
  // IMPORT-8: the organization's own phone (its people's signature phones) is never copied onto a person
  const own = await OWN.forReading(query, orgId);   // FIX-116: and the dates it keeps itself are places a column can go
  const peopleHere = await SE.namesHere({ query }, { orgId, sheets: body.sheets });   // FIX-152: two rows naming two records are two people
  let u = await READ.readFile({ sheets: body.sheets, fileName: body.fileName, today, overrides: { ...savedOv, ...body.overrides }, answers: body.answers, timezone: (tz || {}).timezone, ...own, peopleHere, holdNameless: true });
  let model = { used: false };
  if (body.useModel) {
    model = await modelOverrides(orgId, body.sheets, u, Rm);
    if (model.used) u = await READ.readFile({ sheets: body.sheets, fileName: body.fileName, today, overrides: { ...savedOv, ...model.overrides, ...body.overrides }, answers: body.answers, timezone: (tz || {}).timezone, ...own, peopleHere, holdNameless: true });
  }
  u.savedMapping = saved ? { id: saved.id, savedAt: saved.savedAt, columns: Object.keys(savedOv).length } : null;
  const privacy = await require("../server/shared/clientSafe").privacyFor(orgId).catch(() => ({ on: false, clientIds: new Set(), clientEmails: new Set() }));
  const matches = await matchPeople(orgId, u, body.answers, privacy, opts);
  const NAMELESS = require("../server/imports/namelessRows");   // FIX-212: whose a gift is with an email and no name
  await NAMELESS.place(query, { orgId, u, matches, answers: body.answers || {}, privacy });
  // who-questions: two people of one name in this org
  for (const p of u.people) {
    const m = matches.get(p.key);
    for (const x of m.members) if (x.status === "ambiguous" || x.askGroup) {
      const row = String(p.lines[0]).split(":")[1] || p.lines[0];
      const g = x.askGroup || x.group || "sameName";
      u.questions.push({ id: `person:${p.key}|${x.name}`, kind: "person", key: `${p.key}|${x.name}`, group: g, suggested: x.suggested || null,
        ...(x.askGroup ? { optional: true, default: x.suggested } : {}),
        text: g === "otherEmail"
          ? `${x.name} on row ${row}${p.email ? ` (${p.email})` : ""} has the same name as ${x.candidates[0].name}${x.candidates[0].email ? ` (${x.candidates[0].email})` : ""} in Steward. The same person?`
          : g === "sameId" ? `${x.name} on row ${row} has the same ID as ${x.candidates[0].name}${x.candidates[0].email ? ` (${x.candidates[0].email})` : ""} in Steward. The same person?`
          : g === "sameEmail" ? `Is ${x.asked} on row ${row} the same person as ${x.candidates[0].name}, already in Steward? They have the same email.`
          : `Your records have more than one ${x.name}. Which one is on row ${row}?`,
        options: [...x.candidates.map(c => ({ key: c.id, label: `${c.name}${c.email ? ", " + c.email : ""}` })), { key: "new", label: "Someone new" }] });
    }
  }
  // clients: their rows come out of the plan, said plainly
  const clientKeys = new Set([...matches].filter(([, m]) => m.client).map(([k]) => k));
  if (clientKeys.size) {
    for (const g of [...u.gifts, ...u.pledges]) if (clientKeys.has(g.personKey))
      u.aside.push({ sheet: g.sheet, line: g.line, who: g.who, reason: "marked as a client, so Steward keeps nothing about them", cents: g.cents });
    u.gifts = u.gifts.filter(g => !clientKeys.has(g.personKey));
    u.pledges = u.pledges.filter(g => !clientKeys.has(g.personKey));
    u.people = u.people.filter(p => !clientKeys.has(p.key));
  }
  // FIX-54: a record naming someone she deleted comes out of the plan the same
  // way, and the preview names them, with Bring them back for her to press
  const deletedMatches = [];
  for (const p of u.people) {
    const m = matches.get(p.key);
    if (clientKeys.has(p.key) || !m.members.some(x => x.status === "deleted")) continue;
    for (const x of m.members.filter(y => y.status === "deleted"))
      deletedMatches.push({ key: p.key, name: x.name, id: x.deletedId, deletedName: x.deletedName, by: x.by, line: p.lines[0], nameOnly: !!x.nameOnly });
  }
  // HARDEN-1: each name-only match asks; the answer rides the commit (answers.deletedPeople)
  const asked = new Set();
  for (const p of u.people) for (const x of matches.get(p.key).members) {
    const k = `${p.key}|${x.name}`;
    if (!(x.nameOnly || x.deletedAsked) || asked.has(k)) continue;
    asked.add(k);
    const dn = x.deletedName || x.name;
    u.questions.push({ id: `deleted:${k}`, kind: "deletedPerson", key: k, optional: true, default: "same", deletedId: x.deletedId || x.deletedAsked,
      text: `Is this the same ${dn} you deleted? Row ${String(p.lines[0]).split(":")[1] || p.lines[0]} matches them by name only.`,
      options: [{ key: "same", label: "Same person (stays out)" }, { key: "different", label: "Different person (import as new)" }] });
  }
  const deletedKeys = new Set(deletedMatches.map(x => x.key));
  if (deletedKeys.size) {
    // the counts the button and the receipt read leave them out too
    const c = u.counts || (u.counts = {});
    const sub = (k, n) => { if (typeof c[k] === "number") c[k] = Math.max(0, c[k] - n); };
    for (const p of u.people.filter(x => deletedKeys.has(x.key))) {
      sub("records", 1); sub("people", 1); sub("persons", Math.max(1, (p.people || []).length));
      for (const [role, k] of [["donor", "donors"], ["pledger", "pledgers"], ["volunteer", "volunteers"]]) if ((p.roles || []).includes(role)) sub(k, 1);
    }
    const heldGifts = u.gifts.filter(g => deletedKeys.has(g.personKey) && g.kind !== "installment");
    const heldPledges = u.pledges.filter(g => deletedKeys.has(g.personKey));
    sub("gifts", heldGifts.length); sub("giftCents", heldGifts.reduce((n, g) => n + (g.cents || 0), 0));
    sub("undatedGifts", heldGifts.filter(g => !g.date).length);
    sub("pledges", heldPledges.length); sub("pledgeCents", heldPledges.reduce((n, g) => n + (g.pledgeCents || 0), 0));
    sub("pledgeOpenCents", heldPledges.reduce((n, g) => n + (g.openCents || 0), 0));
    c.aside = (c.aside || 0) + heldGifts.length + heldPledges.length;
    // a paid first year rides on its pledge's row, so it is set aside once, as the pledge
    for (const g of [...u.gifts.filter(x => x.kind !== "installment"), ...u.pledges]) if (deletedKeys.has(g.personKey))
      u.aside.push({ sheet: g.sheet, line: g.line, ...(g.part ? { part: g.part } : {}), who: g.who, reason: "matches someone you deleted, so it was not imported", cents: g.pledgeCents != null ? g.pledgeCents : (g.cents || 0) });
    u.gifts = u.gifts.filter(g => !deletedKeys.has(g.personKey));
    u.pledges = u.pledges.filter(g => !deletedKeys.has(g.personKey));
    u.people = u.people.filter(p => !deletedKeys.has(p.key));
  }
  // IMPORT-8: the set-aside list and the deposit question read the plan that
  // will be written, so the counts on one screen agree (or say why)
  if (deletedKeys.size) {
    const L = u.rowLedger || (u.rowLedger = { setAside: [] });
    const { lineKey } = require("../shared/importRowKind.js"), listed = new Set((L.setAside || []).map(lineKey));
    for (const a of u.aside) if (/matches someone you deleted/.test(a.reason) && !listed.has(lineKey(a))) { L.setAside.push(a); listed.add(lineKey(a)); }
  }
  // IMPORT-13: what the org already holds (a gift ID resent, twins, a refund's gift) decides what this file adds
  await ADDR.placeAddresses({ query }, { orgId, u, matches, privacy });   // FIX-189
  await MARKS.placeDeaths({ query }, { orgId, u, matches, answers: body.answers || {}, fileName: body.fileName });   // FIX-144: once it is known who is already here
  const idOf = key => { const m = matches.get(key); const x = m && m.members.find(y => y.status === "matched"); return x ? x.id : null; };
  const setAsideFor = await SE.heldElsewhere({ query }, { orgId, u, idOf, matches });   // FIX-152: a gift an earlier import put on somebody else at the email
  await require("../server/imports/knownGifts").applyKnownGifts({ query }, { orgId, u, idOf, matches, answers: body.answers || {}, timeZone: (tz || {}).timezone });
  await NAMELESS.sayWhere(query, { orgId, u, matches });
  await LATE.ask({ query }, { orgId, u, answers: body.answers || {}, privacy });   // FIX-212: gifts already here, a day late
  await require("../server/connections/sameGiftFile").askInPlan({ query, moveAside: require("../server/imports/knownGifts").moveAside }, { orgId, u, idOf, day: today });   // CONNECT-5: a gift already here from a source, Stripe or a hand is asked about
  await require("../server/core/pledgePaid").rule().preview(query, { orgId, u, idOf, today, answers: body.answers || {} });   // FIX-269
  await require("../server/imports/softCreditsHeld").placeHeldSoftCredits({ query }, { orgId, u, idOf });   // HONOR-1: a soft credit finds its gift in Steward
  SE.nobodyEmpty(u, setAsideFor, matches);   // FIX-152
  const softOnly = require("../server/imports/softCreditLines").softCreditLines({ u, matches });   // FIX-66 item 3: a line under its gift, not a new person
  // TRUST-3 item 5: the deposit question asks about the gifts that will be written, read after every step that
  // holds gifts back (someone deleted, a gift Steward already has), and is not asked when none are left.
  require("../shared/importDepositQuestion.js").syncDepositQuestion(u);
  u.waiting = (await import("../shared/importEnd.js")).waitingOf(u);   // FIX-260
  u.countLines = Rm.countLines(u);
  u.undoSentence = await undoPreviewOf(orgId);   // IMPORT-13: the preview's undo date, in the org's zone
  const nDel = new Set(deletedMatches.map(x => x.id)).size;
  u.deletedMatches = deletedMatches;
  u.deletedSentence = nDel ? `${nDel.toLocaleString("en-US")} ${nDel === 1 ? "person matches someone" : "people match someone"} you deleted. Not imported.` : null;
  const [{ n: orgDonors }] = await query("SELECT COUNT(*)::int AS n FROM donors WHERE org_id=? AND deleted_at IS NULL", [orgId]);
  // IMPORT-5 (7b): one count of people, read by the button and the People line
  // alike. A person whose question is unanswered is waiting, never a match.
  let newPeople = 0, matchedPeople = 0, waitingPeople = 0;
  for (const p of u.people) for (const x of softOnly.has(p.key) ? [] : matches.get(p.key).members) {
    if (x.status === "matched") matchedPeople++; else if (x.status === "new") newPeople++; else if (x.status === "ambiguous") waitingPeople++;
  }
  const personsNow = (u.counts && u.counts.persons) || 0;
  u.peopleLine = { persons: personsNow, new: newPeople, matched: matchedPeople, waiting: waitingPeople, balanced: newPeople + matchedPeople + waitingPeople === personsNow,
    sentence: `${personsNow.toLocaleString("en-US")} ${personsNow === 1 ? "person" : "people"}: ${newPeople.toLocaleString("en-US")} new, ${matchedPeople.toLocaleString("en-US")} already in Steward`
      + (waitingPeople ? `, ${waitingPeople.toLocaleString("en-US")} waiting on your answer` : "") };
  // IMPORT-14: no row is matched without being shown; the questions come in groups, each with one answer for all
  u.sharedEmails = await SE.sharedLine(u, matches);   // FIX-152
  u.matchedList = ME.matchedList(u, matches, matches.snap);
  u.questionGroups = ME.questionGroups(u.questions);
  const nBack = (matches.fromTrash || []).length;
  u.fromTrash = nBack ? { count: nBack, sentence: `${nBack.toLocaleString("en-US")} ${nBack === 1 ? "person comes" : "people come"} back from the trash instead of being made again: an import you undid had made them, and they match by the ID in your file or the email.` } : null;
  // an event already on the calendar with the suggested name. IMPORT-10 (shared/eventMatch.js):
  // case, spacing and punctuation never make a second event; a close name asks "Did you mean …?"
  // the name the commit gives the event: hers, the file's (its title rows), or the date question's guess
  const nm = String((body.answers && body.answers.eventName) || (u.event && u.event.name) || (u.questions.find(q => q.id === "date") || {}).suggestedEventName || "").trim();
  const EM = await import("../shared/eventMatch.js");
  const orgEvents = await query("SELECT id, name, date::text AS date FROM events WHERE org_id=? ORDER BY date DESC NULLS LAST, id LIMIT 500", [orgId]);
  u.orgEvents = orgEvents;
  const eventPick = require("../server/imports/eventAsk").eventAsk({ u, answers: body.answers || {}, name: nm, orgEvents, EM });
  const events = eventPick.events;
  // IMPORT-10 item 6: the same file within 30 days is asked, never one click from a second import
  u.importedBefore = await require("../server/imports/importedBefore").importedBefore({ query, orgId, fileKey: fileFingerprint(body), fileName: body.fileName, u, answers: body.answers, timeZone: (tz || {}).timezone });
  // IMPORT-11 item 3: gifts far outside the pattern, under their own heading (import them, or set them aside)
  if (u.rowChecks) u.rowChecks.outliers = await require("../server/imports/outliers").importOutliers(query, orgId, u, matches).catch(() => null);
  // IMPORT-14 item 6: a fund the org doesn't have is asked, never created unasked
  await require("../server/imports/fundsAsked").askNewFunds({ query }, { orgId, u, answers: body.answers || {} });
  await LL.askLostLines(u, body.sheets, body.answers || {}, body.fileName);   // SAFE-3 item 2: a swallowed row holds the commit until she chooses
  u.noAmount = LL.noAmountLine(u);   // SAFE-3 item 2
  u.ready = u.questions.filter(q => !q.optional).length === 0;
  const button = Rm.importButtonSentence(u, { matched: matchedPeople, waiting: waitingPeople });
  for (const k of ["text", "importText"]) if (button[k]) button[k] += LATE.buttonWords(u);
  // FIX-260: every row is set aside, and there is no day to move and no address to mark: nothing to press Import for. An open question comes first.
  if (!u.gifts.length && !u.pledges.length && !u.people.length && !u.moveCount && !(u.addressMarks || []).length && !u.refused && u.ready) {
    u.ready = false; u.nothingToImport = u.aside.length ? (await import("../shared/importEnd.js")).NOTHING : "Nothing in this file is a person or a gift."; Object.assign(button, { review: 0, importText: null, text: "Nothing to import" });
  } else if (u.refused) { u.ready = false; button.text = u.refused.sentence; }   // HONOR-1: not people or gifts, said in one sentence
  else if (!u.ready) button.text = `Answer ${u.questions.filter(q => !q.optional).length === 1 ? "1 question" : u.questions.filter(q => !q.optional).length + " questions"} first`;
  return { u, matches, model, orgDonors, newPeople, matchedPeople, events, today, button };
}

// The one person shown as they will look after import: the record that
// touches the most layers (IMPORT-4 Part 8, item 24).
function samplePerson(u) {
  let best = null, score = -1;
  for (const p of u.people) {
    const sc = (p.roles.includes("donor") ? 2 : 0) + (p.roles.includes("pledger") ? 2 : 0) + (p.attendance && p.attendance.attended ? 2 : 0)
      + (p.roles.includes("volunteer") ? 2 : 0) + Object.keys(p.comms || {}).length + Object.keys(p.kept || {}).length + (p.email ? 1 : 0);
    if (sc > score) { score = sc; best = p; }
  }
  if (!best) return null;
  const gifts = u.gifts.filter(g => g.personKey === best.key).map(g => ({ cents: g.cents, date: g.date, method: g.method, methodOriginal: g.methodOriginal, fund: g.fund, flags: g.flags, kind: g.kind }));
  const pledges = u.pledges.filter(p => p.personKey === best.key).map(p => ({ pledgeCents: p.pledgeCents, paidCents: p.paidCents, openCents: p.openCents, years: p.years, why: p.why,
    nextDue: (p.installments.find(i => !i.paid) || {}).dueDate || null }));
  return { name: best.name, email: best.email, phone: best.phone, roles: best.roles, attendance: best.attendance, comms: best.comms, kept: best.kept, flags: best.flags,
           household: best.household, gifts, pledges };
}

function publicView({ u, matches, model, orgDonors, newPeople, matchedPeople, events, button }) {
  return {
    ...u,
    button, sample: samplePerson(u),
    people: u.people.map(p => ({ key: p.key, name: p.name, kind: p.kind, household: p.household, email: p.email, lines: p.lines, roles: p.roles, flags: p.flags,
      address: p.address, address2: p.address2, city: p.city, state: p.state, zip: p.zip, country: p.country || null, addressFrom: p.addressFrom || null, addressCheck: p.addressCheck || null,
      phoneBad: !!p.phoneBad, addressBad: !!p.addressBad,
      members: matches.get(p.key).members.map(x => ({ name: x.name, status: x.status, id: x.id, by: x.by || null })) })),
    newPeople, matchedPeople, orgDonors, events, modelUsed: !!model.used, modelOff: !!model.off,
    // FIX-52: what the assistant proposed, so Import writes exactly this plan without asking it again
    modelOverrides: model.used ? model.overrides : {},
  };
}

app.post("/sheet-import/understand", requireAuth, importOpen, wrap(async (req, res) => {
  let body = readBody(req.body);
  if (body.tooBig) return res.status(413).json({ error: "too_many_rows", ...body.tooBig, message: tooManyRows(body.tooBig.rows), sentence: tooManyRows(body.tooBig.rows) });
  const fileKey = typeof (req.body && req.body.fileKey) === "string" ? req.body.fileKey.slice(0, 64) : "";
  if (!body.sheets.length && fileKey) {
    const kept = PREVIEW_FILES.get(`${req.user.orgId}|${fileKey}`);
    if (!kept || Date.now() - kept.at > PREVIEW_TTL_MS) return res.status(409).json({ error: "file_needed", message: "Send the file again." });
    kept.at = Date.now();
    body = { ...body, sheets: kept.sheets, fileName: body.fileName || kept.fileName };
  }
  if (!body.sheets.some(sh => sh.grid.length)) return res.status(400).json({ error: "empty", message: "The file has no cells in it." });
  // IMPORT-14: cells whose characters didn't read (a UTF-16 file read as UTF-8) are refused in one sentence, never read as people
  { const L = await import("../shared/localeCells.js"); const bad = L.unreadableText(body.sheets.map(sh => sh.grid.slice(0, 200).map(r => (r || []).join(" ")).join("\n")).join("\n")); if (bad) return res.status(422).json({ error: "unreadable", message: bad, sentence: bad }); }
  const key = fileFingerprint(body);
  PREVIEW_FILES.set(`${req.user.orgId}|${key}`, { at: Date.now(), sheets: body.sheets, fileName: body.fileName });
  trimCache(PREVIEW_FILES);
  // FIX-55: under TEST_MODE the answer says how many statements it took
  // (X-Steward-Round-Trips), which the preview budgets charge at prod's round trip
  const { result: out, trips } = await require("../db").countRoundTrips(() => buildUnderstanding(req, body));
  if (trips != null) res.set("X-Steward-Round-Trips", String(trips));
  // HARDEN-1: the file's fingerprint (its cells, not its name or org) on this
  // preview's audit row, so a file previewed in one org and imported into
  // another can be found (scripts/ops/cross-org-import-readonly.sql).
  if (req.audit) req.audit.after({ file: fileFingerprint(body) });
  // HARDEN-1: the preview names the org it was read for; commit sends it back
  const [org] = await query("SELECT id, name FROM orgs WHERE id=?", [req.user.orgId]);
  res.json({ ...publicView(out), fileKey: key, org: org ? { id: org.id, name: org.name } : null });
}));

// FIX-54 · BRING THEM BACK. The one way a person she deleted returns from an
// import: she presses it, for the people the preview named. Only someone
// deleted by hand comes back (never one merged into another), and their trash
// rows are closed so Undo and Recent changes do not offer them twice.
app.post("/sheet-import/bring-back", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const ids = [...new Set((Array.isArray(req.body && req.body.ids) ? req.body.ids : []).map(String))].slice(0, 5000);
  if (!ids.length) return res.status(400).json({ error: "ids_required", sentence: "Nobody was named to bring back." });
  // HARDEN-2: the one door back (personTrash.js): deleted_at and every open
  // deletion record of theirs, in one transaction.
  const backIds = await require("../server/donors/personTrash").bringPeopleBack(orgId, ids, { exceptMerged: true, touch: true });
  // IMPORT-9: each trash row it closed says so, so the import that follows can list them and its Undo put them back
  await require("../server/imports/restoredPeople").markBroughtBack(require("../db"), orgId, backIds, actor(req), req.body && req.body.fileKey);
  if (backIds.length) {
    await require("../server/effects/afterChange").afterChange(orgId, backIds, { door: "sheet_import_bring_back" }).catch(e => console.error("[sheet-import] bring back:", e.message));
  }
  if (req.audit) req.audit.after({ broughtBack: backIds });
  const n = backIds.length;
  res.json({ restored: n, ids: backIds, sentence: n ? `${n.toLocaleString("en-US")} ${n === 1 ? "person is" : "people are"} back. Their rows will be imported with the file; if you undo the import, ${n === 1 ? "they go" : "they all go"} back to the trash.` : "Nobody was brought back." });
}));

// FIX-52 · IMPORT IS A JOB, AND THE SCREEN TELLS THE TRUTH. On 27 Oct a real
// workbook's commit ran about two minutes inside one request (every row its
// own statement, about 6,800 round trips, plus the matcher asked once per
// person), the request was dropped, the modal went back to the start, and one
// of the three clicks had committed. Now:
//   · Import writes a sheet_import_jobs row and the write runs behind it, in
//     ONE transaction (db.withAmbientTransaction: recordGift and every helper
//     write through it unchanged), batched by table. A failure rolls the whole
//     file back and the job says why; there is no half-import.
//   · The same file and preview is the same job while it runs: a second
//     click, a retry or a refresh never writes twice. Once it is done, the
//     same file again is a new run that adds nothing (every row has its key).
//   · The modal and the Imports list read the job from the server
//     (GET /sheet-import/jobs/:id), never a guess from a dropped request.
//   · A caller that does not ask for `background` waits for the same job and gets the same 201 as before.
const crypto = require("crypto");
const DB = require("../db");
const BJ = require("../server/imports/bigJobs");
const bigTell = () => ({ query: DB.query, notifyUserOnce: ctx.notifyUserOnce, appUrl: require("../server/shared/publicUrl").publicAppUrl() });
const JOB_BATCH = 500;
const GIFT_BATCH = 100;             // IMPORT-7: gifts a statement, and the progress written once a batch

// The same cells are the same file, whatever it is called and wherever it was opened.
function fileFingerprint(body) {
  return crypto.createHash("sha256").update(JSON.stringify(body.sheets || [])).digest("hex").slice(0, 32);
}
function requestKeyOf(orgId, body) {
  return crypto.createHash("sha256").update(JSON.stringify([orgId, body.fileName, body.sheets, body.answers, body.overrides])).digest("hex");
}
function jobView(j) {
  if (!j) return null;
  const result = typeof j.result === "string" ? JSON.parse(j.result) : j.result;
  return { id: j.id, importId: j.id, status: j.status, phase: j.phase || null, done: Number(j.done) || 0, total: Number(j.total) || 0,
           fileName: j.file_name || null, error: j.error || null, startedAt: j.started_at, finishedAt: j.finished_at || null,
           result: result ? result.body : null, httpStatus: result ? result.status : null, roundTrips: result ? result.roundTrips ?? null : null,
           sentence: j.status === "running" ? `${j.phase || "Starting"}…`
             : j.status === "failed" ? `Not imported. ${j.error || "The import stopped."} Nothing was written.` : null };
}
// `quiet`: nobody is told. FIX-237: a file that was saved ended when it was saved, however much later its last steps were done.
async function finishJob(id, status, payload, error, { quiet = false } = {}) {
  const [j] = await DB.queryOutside(`UPDATE sheet_import_jobs j SET status=?, result=?::jsonb, error=?, updated_at=NOW(), phase=NULL,
      finished_at=COALESCE((SELECT i.committed_at FROM imports i WHERE ?::boolean AND i.id=j.id AND i.org_id=j.org_id), NOW()) WHERE id=? RETURNING org_id, created_by, rows`,
    [status, JSON.stringify(payload), error || null, !!payload.stopped, id]);
  // FIX-71: the person who started a big one is told it ended, once (server/imports/bigJobs.js)
  if (j && !quiet && Number(j.rows) > BJ.BIG_ROWS) BJ.tellStarter(bigTell(), j.org_id, `import:${id}`, j.created_by).catch(e => console.error("[sheet-import] telling the starter:", e.message));
}
function progress(id) {
  let last = 0;
  return async (phase, done, total, force) => {
    if (!force && Date.now() - last < 250) return;
    last = Date.now();
    await DB.runOutside("UPDATE sheet_import_jobs SET phase=?, done=?, total=?, updated_at=NOW() WHERE id=?", [phase, done, total, id]).catch(() => {});
  };
}
const insertRows = async (sql, cols, rows, cast = {}) => {
  for (let k = 0; k < rows.length; k += JOB_BATCH) {
    const batch = rows.slice(k, k + JOB_BATCH);
    await run(`${sql} VALUES ${batch.map(() => "(" + cols.map(c => "?" + (cast[c] || "")).join(",") + ")").join(",")}`, batch.flat());
  }
};

// The stage a person the file creates starts at, from what the file says they
// are. The stage list has no "Donor" or "Pledger": a person who has given is
// in Ongoing care (steward), a person who has promised and not yet paid is at
// Solicit (the list's own reading of "pledge pending"), anyone else a Prospect.
function stageForRoles(roles) {
  if (roles.includes("donor")) return "steward";
  if (roles.includes("pledger")) return "solicit";
  return "prospect";
}

async function writePlan({ req, body, importId, who, report }) {
  const orgId = req.user.orgId;
  await report("Reading the file", 0, 0, true);
  const out = await buildUnderstanding(req, { ...body, useModel: false }, { restoreFor: { who, fileKey: fileFingerprint(body) } });   // IMPORT-14
  const { u, matches } = out;
  const Rm = await R();
  if (u.refused) return { status: 422, body: { error: "not_people_or_gifts", message: u.refused.sentence, sentence: u.refused.sentence } };   // HONOR-1
  if (u.nothingToImport) return { status: 400, body: { error: "nothing", message: u.nothingToImport } };   // FIX-260: only when no question is open
  if (!u.ready) return { status: 409, body: { error: "questions_open", message: `${u.questions.length} ${u.questions.length === 1 ? "question needs" : "questions need"} an answer first.`, questions: u.questions } };
  const byAddress = u.addressMarks || [];   // FIX-189
  if (!u.gifts.length && !u.pledges.length && !u.people.length && !byAddress.length) return { status: 400, body: { error: "nothing", message: "Nothing in this file is a person or a gift." } };
  // TYPES-1: every row is typed once before any writer sees it (shared/importRowKind.js); a row read as two types,
  // or as none, is a plan this door does not write
  let typed = [];
  { const tr = (await import("../shared/importRowKind.js")).typedRows(u); typed = tr.rows;
    if (tr.conflicts.length || tr.missing.length) return { status: 409, body: { error: "rows_not_typed", message: `${tr.conflicts.length + tr.missing.length} ${tr.conflicts.length + tr.missing.length === 1 ? "row was" : "rows were"} not read as exactly one thing (a gift, a pledge, a soft credit, a refund, a person or set aside), so nothing was imported.`, rows: [...tr.conflicts, ...tr.missing].slice(0, 20) } }; }
  // IMPORT-12: a refund is a gift row of its own, negative, written with the gifts and pointed at its gift after
  u.gifts = [...u.gifts, ...require("../server/imports/giftExtrasWrite").refundsToWrite(u)];
  const [already] = await query("SELECT id FROM imports WHERE id=? AND org_id=?", [importId, orgId]);
  if (already) return { status: 409, body: { error: "run_exists", message: "That import has already been recorded." } };
  const a = body.answers || {};
  const summary = { eventCreated: null, householdsCreated: [], pledges: [], fundsCreated: [],
                    suppressions: [], attendees: 0, customFieldsCreated: [], keptAsNotes: 0, tablesCreated: [] };
  const memberCount = u.people.reduce((n, p) => n + Math.max(1, matches.get(p.key).members.length), 0);
  const total = memberCount + u.pledges.length + u.gifts.length;
  let done = 0;

  // the event: one she named (IMPORT-3), or one the file shows (IMPORT-4)
  let eventId = null;
  const evName = String(a.eventName || (u.event && u.event.name) || "").trim().slice(0, 200);
  const evDate = /^\d{4}-\d{2}-\d{2}$/.test(String(a.eventDate || "")) ? a.eventDate : (a.linkEvent && /^\d{4}-\d{2}-\d{2}$/.test(String(a.date || "")) ? a.date : null);
  if (evName && ((a.linkEvent && a.eventName) || (u.event && (u.event.fromEngagement || u.event.named)))) {
    // IMPORT-10: the event she picked, or the same event however it was typed (server/imports/eventAsk.js)
    const [ev] = a.eventId ? await query("SELECT id FROM events WHERE id=? AND org_id=?", [a.eventId, orgId]) : (out.events || []).slice(0, 1);
    if (ev) eventId = ev.id;
    else {
      eventId = newId("evt");
      const day = evDate || out.today;
      await run(`INSERT INTO events (id, org_id, name, event_type, date, date_unknown, status, notes, created_by, created_by_name, import_id)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        [eventId, orgId, evName, "fundraiser", day, !evDate, day <= out.today ? "completed" : "upcoming",
         `Created by the import of ${body.fileName || "a spreadsheet"}.` + (evDate ? "" : " The file did not give its date."), who.id, who.name, importId]);
      summary.eventCreated = eventId;
    }
  }

  // people: matched, or created in batches; joint names become one household
  const personId = new Map(), personIds = new Map(), touched = new Set(), matchedIds = new Set(), flagsHeld = new Set();   // HONOR-1: "id|flag" already on before this file
  const newRows = [];
  for (const p of u.people) {
    const m = matches.get(p.key);
    const ids = [];
    const c = p.comms || {};
    for (const [i, x] of m.members.entries()) {
      if (x.id) { ids.push(x.id); matchedIds.add(x.id); continue; }
      const id = newId("d");
      const spouse = p.people[i] && p.people[i].spouse ? p.people[i].spouse : (i === 0 && p.spouseName ? p.spouseName : null);
      newRows.push([id, orgId, x.name || p.name, i === 0 ? p.email : null, i === 0 ? p.phone : null, p.address, p.address2, p.city, p.state, p.zip, p.country || null,
        i === 0 ? p.externalId : null, p.kind === "organization" ? "organisation" : (p.kind === "anonymous" ? "anonymous" : "person"), spouse,
        stageForRoles(p.roles), "active", JSON.stringify(p.tags || []), JSON.stringify(p.personTypes || ["other"]), !!(c.optOut || c.doNotEmail), !!c.doNotContact, !!c.doNotSolicit, !!c.doNotMail,
        !!c.doNotCall, !!c.deceased, who.id, who.name, importId,
        // IMPORT-5 (7d): a note on the row said the phone is wrong, or the mail came back
        !!(p.phoneBad && (i === 0 ? p.phone : null)), p.phoneBad && i === 0 && p.phone ? badWhy(p.phoneBad, body.fileName) : null,
        !!(p.addressBad && p.address), p.addressBad && p.address ? badWhy(p.addressBad, body.fileName) : null, p.addressBad && p.address ? new Date().toISOString() : null,
        p.aboutThem || null,
        // IMPORT-12: a person exported twice under two IDs answers to both (TRANS-1 reads every id)
        i === 0 && p.otherIds && p.otherIds.length ? JSON.stringify([p.externalId, ...p.otherIds].filter(Boolean)) : null, AW.forNew(p, x)]);
      ids.push(id);
    }
    personId.set(p.key, ids[0]);
    personIds.set(p.key, ids);
    ids.forEach(id => touched.add(id));
  }
  for (const a of byAddress) { personIds.set(a.key, a.ids); a.ids.forEach(id => { matchedIds.add(id); touched.add(id); }); }   // FIX-189
  summary.keptAddresses = await require("../server/core/keptAddresses").keepAddresses({ run }, { orgId, importId, list: byAddress, fileName: body.fileName || "a spreadsheet", who });
  const DCOLS = ["id", "org_id", "name", "email", "phone", "address", "address2", "city", "state", "zip", "country", "external_donor_id", "kind", "spouse_name",
    "stage", "status", "tags", "person_types", "do_not_email", "do_not_contact", "do_not_solicit", "do_not_mail", "do_not_call", "deceased", "created_by", "created_by_name", "created_import_id",
    "phone_unreachable", "phone_unreachable_reason", "address_unmailable", "address_unmailable_reason", "address_unmailable_at", "about_them", "external_donor_ids", "file_name_as_written"];
  for (let k = 0; k < newRows.length; k += JOB_BATCH) {
    await insertRows(`INSERT INTO donors (${DCOLS.join(",")})`, DCOLS, newRows.slice(k, k + JOB_BATCH), { person_types: "::jsonb", external_donor_ids: "::jsonb", file_name_as_written: "::jsonb" });
    done = Math.min(k + JOB_BATCH, newRows.length);
    await report(`Writing people ${done.toLocaleString("en-US")} of ${memberCount.toLocaleString("en-US")}`, done, total, true);
  }
  const donorsCreated = newRows.length;
  // households: one query for who already has one, one insert, one update
  // IMPORT-8: a Household column or a linked partner names the household its people share
  const groupName = new Map((u.householdGroups || []).map(g => [g.key, g.name]));
  for (const p of u.people) if (p.householdGroup && groupName.has(p.householdGroup)) p.household = groupName.get(p.householdGroup);
  // the group's members in one run, so the first one makes it and the rest join
  const hhPeople = u.people.filter(p => p.household && (personIds.get(p.key) || []).length);
  if (hhPeople.length) {
    const allIds = hhPeople.flatMap(p => personIds.get(p.key));
    const cur = new Map((await query("SELECT id, household_id FROM donors WHERE org_id=? AND id = ANY(?)", [orgId, allIds])).map(r => [r.id, r.household_id]));
    const newHh = [], assign = [];
    const byGroup = new Map();   // IMPORT-8: one household per Household name, or per linked pair
    for (const p of hhPeople) {
      const ids = personIds.get(p.key);
      let hh = ids.map(id => cur.get(id)).find(Boolean) || (p.householdGroup && byGroup.get(p.householdGroup)) || null;
      if (!hh) { hh = newId("hh"); newHh.push([hh, orgId, p.household.slice(0, 200), ids[0], importId]); summary.householdsCreated.push(hh); }
      if (p.householdGroup && !byGroup.has(p.householdGroup)) byGroup.set(p.householdGroup, hh);
      for (const id of ids) if (!cur.get(id)) { assign.push([id, hh]); cur.set(id, hh); }
    }
    await insertRows("INSERT INTO households (id, org_id, name, primary_donor_id, import_id)", ["id", "org_id", "name", "primary_donor_id", "import_id"], newHh);
    // PEOPLE-1: a linked pair is also a Spouse or Partner link (as the column's header says), which Undo removes with the import.
    const pk = new Map(u.people.map(p => [p.key, p]));
    const links = (u.householdGroups || []).filter(g => String(g.key).startsWith("sp:") && g.keys.length === 2)
      .map(g => [(personIds.get(g.keys[0]) || [])[0], (personIds.get(g.keys[1]) || [])[0], (pk.get(g.keys[0]) || {}).spouseWord === "partner" || (pk.get(g.keys[1]) || {}).spouseWord === "partner" ? "partner" : "spouse"])
      .filter(([a, b]) => a && b && a !== b);
    const had = links.length ? new Set((await query(`SELECT donor_id_a, donor_id_b FROM donor_relationships WHERE org_id=? AND (donor_id_a = ANY(?) OR donor_id_b = ANY(?))`,
      [orgId, links.flatMap(l => l.slice(0, 2)), links.flatMap(l => l.slice(0, 2))])).flatMap(r => [`${r.donor_id_a}|${r.donor_id_b}`, `${r.donor_id_b}|${r.donor_id_a}`])) : new Set();
    await insertRows("INSERT INTO donor_relationships (id, org_id, donor_id_a, donor_id_b, relationship_type, created_by, created_by_name, import_id)",
      ["id", "org_id", "donor_id_a", "donor_id_b", "relationship_type", "created_by", "created_by_name", "import_id"],
      links.filter(([a, b]) => !had.has(`${a}|${b}`)).map(([a, b, t]) => [newId("drel"), orgId, a, b, t, who.id, who.name, importId]));
    for (let k = 0; k < assign.length; k += JOB_BATCH) {
      const b = assign.slice(k, k + JOB_BATCH);
      await run(`UPDATE donors d SET household_id = v.hh FROM (VALUES ${b.map(() => "(?,?)").join(",")}) AS v(id, hh)
                  WHERE d.id = v.id AND d.org_id = ? AND d.household_id IS NULL`, [...b.flat(), orgId]);
    }
  }
  // A person who was already here: the file fills what is missing, adds their roles and their communication choices; the
  // database keeps what it changed, for Undo (FIX-95). FIX-71: everyone is read at once (a second file over 30,000 people
  // read each of them twice); only a person the file changes is written.
  const beforeOf = new Map(), matchedList = [...matchedIds];
  for (let k = 0; k < matchedList.length; k += JOB_BATCH) for (const r of await query(`SELECT id, name, kind, spouse_name, tags, email, phone, address, address2, city, state, zip, external_donor_id, person_types, about_them,
        do_not_email, do_not_contact, do_not_solicit, do_not_mail, do_not_call, deceased, phone_unreachable, phone_unreachable_reason, address_unmailable, address_unmailable_reason, address_unmailable_at
        FROM donors WHERE org_id=? AND id = ANY(?)`, [orgId, matchedList.slice(k, k + JOB_BATCH)])) beforeOf.set(r.id, r);
  await PEOPLE.snapshot(run, orgId, importId, matchedList);
  const SP = require("../server/core/spouseFill"), linkedPartner = await SP.linkedOnes(query, orgId, matchedList), spouses = SP.counter();   // FIX-316
  const saidAgain = [], namesFilled = summary.namesFilled = [];
  for (const p of [...u.people, ...byAddress.map(a => ({ ...a, email: null }))]) {
    const ids = personIds.get(p.key) || [];
    const c = p.comms || {};
    for (const id of ids.filter(d => matchedIds.has(d))) {
      // IMPORT-8: the file's tags are added (Undo takes back only these)
      if (id === ids[0] && (p.tags || []).length && !p.emailNamed) {
        const tg = beforeOf.get(id);
        let have = []; try { have = JSON.parse((tg && tg.tags) || "[]"); } catch { have = []; }
        const add = p.tags.filter(x => !have.some(y => String(y).toLowerCase() === x.toLowerCase()));
        if (add.length) await run("UPDATE donors SET tags=? WHERE id=? AND org_id=?", [JSON.stringify([...have, ...add]), id, orgId]);
      }
      const before = beforeOf.get(id);
      if (!before) continue;
      for (const [k, col] of FLAG_COLUMNS) if (before[col]) flagsHeld.add(`${id}|${k}`);   // HONOR-1: a flag already on gets no second timeline line
      const first = id === ids[0], mine = first && !p.emailNamed;   // FIX-212: a row with an email and no name changes nothing on anybody's record
      const types = Array.isArray(before.person_types) ? before.person_types : [];
      const addTypes = (p.personTypes || []).filter(t => t !== "other" && !types.includes(t));
      const nextTypes = addTypes.length ? [...types.filter(t => t !== "other"), ...addTypes] : types;
      // IMPORT-5: the address is one block. A person with no address takes the
      // file's whole; a person with one keeps theirs (no city from another address).
      const takeAddr = !p.emailNamed && !String(before.address || "").trim();
      const after = {
        email: before.email || (mine ? p.email : null) || null, phone: before.phone || (mine ? p.phone : null) || null,
        address: takeAddr ? p.address || null : before.address, address2: takeAddr ? p.address2 || null : before.address2 || null,
        city: takeAddr ? p.city || null : before.city || null, state: takeAddr ? p.state || null : before.state || null, zip: takeAddr ? p.zip || null : before.zip || null,
        external_donor_id: before.external_donor_id || (mine && !p.idElsewhere ? p.externalId : null) || null,
        about_them: before.about_them || (mine ? p.aboutThem : null) || null,
        spouse_name: spouses.take(mine && !p.spouseKey ? p.spouseName : null, before, linkedPartner.has(id)),   // FIX-316: a blank is filled, never replaced
        person_types: nextTypes, do_not_email: before.do_not_email || !!(c.optOut || c.doNotEmail), do_not_contact: before.do_not_contact || !!c.doNotContact,
        do_not_solicit: before.do_not_solicit || !!c.doNotSolicit, do_not_mail: before.do_not_mail || !!c.doNotMail, do_not_call: before.do_not_call || !!c.doNotCall, deceased: before.deceased || !!c.deceased,
        phone_unreachable: before.phone_unreachable ?? null, phone_unreachable_reason: before.phone_unreachable_reason ?? null,
        address_unmailable: before.address_unmailable ?? null, address_unmailable_reason: before.address_unmailable_reason ?? null, address_unmailable_at: before.address_unmailable_at ?? null,
      };
      // IMPORT-5 (7d): the note flags the number or address on record only when it is the one the note was written beside
      const digits = v => String(v || "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
      if (p.phoneBad && first && after.phone && digits(after.phone) === digits(p.phone) && !after.phone_unreachable) {
        after.phone_unreachable = true; after.phone_unreachable_reason = badWhy(p.phoneBad, body.fileName);
      }
      if (p.addressBad && after.address && require("../server/donors/addressMark").isTheirs(p, after) && !after.address_unmailable) {
        after.address_unmailable = true; after.address_unmailable_reason = badWhy(p.addressBad, body.fileName); after.address_unmailable_at = new Date().toISOString();
      }
      saidAgain.push({ id, flags: PEOPLE.flagsHeld(c) });
      await require("../server/imports/namelessRows").fillName({ query, run }, orgId, p, before, first, namesFilled);   // FIX-212
      const changed = Object.keys(after).filter(k => JSON.stringify(after[k] ?? null) !== JSON.stringify(before[k] ?? null));
      if (!changed.length) continue;
      await run(`UPDATE donors SET email=?, phone=?, address=?, address2=?, city=?, state=?, zip=?, external_donor_id=?, about_them=?, spouse_name=?, person_types=?::jsonb,
                                   do_not_email=COALESCE(do_not_email,false) OR ?, do_not_contact=COALESCE(do_not_contact,false) OR ?, do_not_solicit=COALESCE(do_not_solicit,false) OR ?,
                                   do_not_mail=COALESCE(do_not_mail,false) OR ?, do_not_call=COALESCE(do_not_call,false) OR ?, deceased=?, phone_unreachable=?, phone_unreachable_reason=?, address_unmailable=?, address_unmailable_reason=?, address_unmailable_at=?, updated_at=NOW()
                  WHERE id=? AND org_id=?`,
        [after.email, after.phone, after.address, after.address2, after.city, after.state, after.zip, after.external_donor_id, after.about_them, after.spouse_name, JSON.stringify(after.person_types),
         after.do_not_email, after.do_not_contact, after.do_not_solicit, after.do_not_mail, after.do_not_call, after.deceased,
         after.phone_unreachable, after.phone_unreachable_reason, after.address_unmailable, after.address_unmailable_reason, after.address_unmailable_at, id, orgId]);
      beforeOf.set(id, { ...before, ...after });
    }
  }
  await PEOPLE.said(run, orgId, importId, saidAgain);
  summary.spouses = spouses.said();
  // IMPORT-9: who this run matched because she brought them back from the trash, for its Undo
  summary.restoredFromTrash = await require("../server/imports/restoredPeople").claimForImport(DB, orgId, [...matchedIds], importId, fileFingerprint(body), who.id);
  done = memberCount;
  await report("Writing attendance and notes", done, total, true);
  const filled = await writeEngagement({ orgId, u: { ...u, people: [...u.people, ...byAddress] }, importId, eventId, personIds, who, summary, fileName: body.fileName || "your file", eventName: evName, flagsHeld });
  // CONNECT-1: Introduced by and Guest of, matched to people already here, never a new person.
  summary.connections = await require("../server/imports/connectionsImport").linkFromFile({ query, orgId, people: u.people, personIds, importId, who, eventId });

  // funds named in the file: the org's own, or created / placed as she answered (IMPORT-14 item 6)
  const fundIdFor = await require("../server/imports/fundsAsked").fundResolver({ query, run, newId }, { orgId, answers: body.answers || {}, summary, known: !!u.knownShape });

  // pledges first, so a paid first year lands on its own instalment. Each
  // pledge is its own row's amount, never a total column (FIX-52).
  let giftsCreated = 0, giftCents = 0, pledgesCreated = 0, pledgeCents = 0, duplicates = 0, duplicateCents = 0, installmentGifts = 0, installmentCents = 0;
  const dupLines = new Set(), { lineKey } = require("../shared/importRowKind.js");   // IMPORT-7: the rows already here, by sheet and line, for the receipt
  // FIX-55: the receipt says this year's installments, then the open total over the years
  let pledgeOpenMade = 0, pledgeDueMade = 0, pledgeYearsMade = 0, pledgeUndatedMade = 0;
  const yearEndToday = `${String(ctx.orgToday(await ctx.orgTz(orgId).catch(() => null))).slice(0, 4)}-12-31`;
  const pledgeIdByRow = new Map();
  for (let k = 0; k < u.pledges.length; k += JOB_BATCH) {
    const batch = u.pledges.slice(k, k + JOB_BATCH);
    // FIX-60 · THE ONE PLEDGE WRITER, in batches, inside this run's
    // transaction: each pledge with the installments the file states (they
    // sum to it, or nothing is written), the after-change step left to the
    // end of the run as before.
    const wrote = await PW.writePledges(batch.map(p => ({
      orgId, donorId: personId.get(p.personKey), amountCents: p.pledgeCents, status: "open",
      dueDate: p.installments[p.installments.length - 1].dueDate || p.dueDate || null,
      // HARDEN-1: a pledge has no payment-method column, so how it will be paid ("Stock", "Foundation") rides its note
      notes: [p.why, p.note, p.methodOriginal && !/Method in your file/.test(p.note || "") ? `Method in your file: ${p.methodOriginal}` : null,
        eventId && evName ? `Pledged at ${evName}` : null].filter(Boolean).join(". ").slice(0, 1000),
      idempotencyKey: "sheet:" + p.rowId + ":pledge", frequency: p.years > 1 ? "annual" : null,
      createdBy: who.id, createdByName: who.name, importId, eventId,
      // INSIGHTS-1: "Stock", "Retirement Dist", "Foundation"… is the pledge's gift type
      giftType: giftTypeOf([p.methodOriginal, p.note].filter(Boolean).join(" ")),
      plan: { schedule: p.installments.map(i => ({ dueDate: i.dueDate, amountCents: i.cents })), undatedOk: true },
    })), { afterChange: false });
    batch.forEach((p, n) => {
      const pid = wrote[n].id;
      if (!wrote[n].created) { duplicates++; duplicateCents += p.pledgeCents; dupLines.add(`${p.sheet}:${p.line}`); return; }
      pledgeIdByRow.set(p.rowId, pid);
      pledgesCreated++; pledgeCents += p.pledgeCents;
      pledgeOpenMade += p.openCents; pledgeYearsMade = Math.max(pledgeYearsMade, p.years || 1);
      pledgeDueMade += p.installments.filter(i => !i.paid && i.dueDate && i.dueDate <= yearEndToday).reduce((a, i) => a + i.cents, 0);
      pledgeUndatedMade += p.installments.filter(i => !i.paid && !i.dueDate).reduce((a, i) => a + i.cents, 0);
      summary.pledges.push(pid);
    });
    done = memberCount + Math.min(k + JOB_BATCH, u.pledges.length);
    await report(`Writing pledges ${Math.min(k + JOB_BATCH, u.pledges.length)} of ${u.pledges.length}`, done, total, true);
  }
  // gifts: through the one gift path, inside the same transaction. IMPORT-7:
  // a batch at a time (recordGifts, recordGift's batch form), with the gift
  // type in the same insert and the progress written once a batch. One gift
  // at a time was about fifteen round trips each, and a 5,010-gift file took
  // over an hour on prod.
  const instPids = [...new Set(u.gifts.filter(g => g.kind === "installment").map(g => pledgeIdByRow.get(g.installmentOf)).filter(Boolean))];
  const firstInst = new Map(instPids.length
    ? (await query("SELECT id, pledge_id FROM pledge_installments WHERE org_id=? AND pledge_id = ANY(?) AND seq=1", [orgId, instPids])).map(r => [r.pledge_id, r.id]) : []);
  const giftArgs = [], giftOf = [];
  const eventIdOf = eventId ? () => null : await require("../server/events/eventGifts").eventIdsByName(query, orgId);
  const OP = require("../server/core/pledgePaid").rule(), paysOf = await OP.forWrite(query, { orgId, u, idOf: k => personId.get(k), today: ctx.orgToday(await ctx.orgTz(orgId).catch(() => null)), exceptImport: importId, answers: a });   // FIX-269: asked once, for the whole file
  summary.countsPledges = OP.counts(a);   // her two boxes, for a row put right later (setAsideFix.js)
  const argsOf = async g => ({
      undated: !g.date, alreadyThanked: !g.date || undefined,
      orgId, donorId: personId.get(g.personKey), amount: g.cents / 100, date: g.date || null,
      paymentMethod: g.method || undefined, notes: g.note || "", campaign: g.campaign || "",
      // GIFTS-1: with no event for the whole file, a gift whose Event or
      // Campaign column names an existing event exactly is that event's.
      fundId: await fundIdFor(g.fund), importId, eventId: eventId || eventIdOf(g.campaign), history: true, post: false,
      idempotencyKey: "sheet:" + g.rowId, conflict: "idempotency", source: "sheet_import", externalId: g.kind === "gift" ? g.externalId || null : null,
      actorId: who.id, actorName: who.name, applyInstallment: OP.modeOf(g, a),
      // the after-change step runs once for everyone, after the commit
      afterChange: false,
      // INSIGHTS-1: the gift type the file's method or memo names
      giftType: giftTypeOf([g.methodOriginal, g.note].filter(Boolean).join(" ")) || null,
      // ASKS-1: an auction purchase: type "auction", the item and what it was worth
      ...(g.auction && g.auction.fmvCents != null ? { type: "auction", quidProQuoValue: g.auction.fmvCents / 100, quidProQuoDesc: g.auction.item } : {}),
    });
  for (const g of u.gifts) {
    const args = await argsOf(g);
    if (g.alreadyHere) { duplicates++; duplicateCents += g.cents; dupLines.add(lineKey(g)); continue; }   // IMPORT-13: knownGifts.js
    if (g.kind === "refund") Object.assign(args, { type: "refund", giftType: null, alreadyThanked: true });   // IMPORT-12
    if (g.kind === "installment") {
      const pid = pledgeIdByRow.get(g.installmentOf);
      if (!pid) { duplicates++; continue; }   // its pledge was already here, and so is this payment
      Object.assign(args, { pledgeId: pid, installmentId: firstInst.get(pid) || null, type: "pledge payment" });
    }
    giftArgs.push({ ...args, ...paysOf(g.rowId) }); giftOf.push(g);
  }
  summary.sameGiftAsked = await require("../server/connections/sameGiftFile").writePlan({ run }, { orgId, u, importId, who, argsOf, personId, pledgeIdByRow, deposited: (a.giftsDeposited || "yes") !== "no" });   // CONNECT-5
  const auctionWritten = [];   // ASKS-1
  let refundsMade = 0, refundCentsMade = 0;   // IMPORT-13: refunds are written with the gifts and said apart from them
  const giftIdByRow = new Map();   // IMPORT-12: the plan's row → the gift written for it
  for (let k = 0; k < giftArgs.length; k += GIFT_BATCH) {
    const out = await recordGifts(giftArgs.slice(k, k + GIFT_BATCH));
    const paid = [];
    out.forEach((r, n) => {
      const g = giftOf[k + n], args = giftArgs[k + n];
      if (r.duplicate) { duplicates++; if (g.kind !== "installment") { duplicateCents += g.cents; dupLines.add(lineKey(g)); } return; }
      giftIdByRow.set(g.rowId, r.giftId);
      if (args.installmentId) {
        paid.push([r.giftId, args.installmentId, args.pledgeId]);
        installmentGifts++; installmentCents += g.cents;
      } else { giftsCreated++; giftCents += g.cents; if (g.kind === "refund") { refundsMade++; refundCentsMade += g.cents; } }
      if (g.auction && g.auction.fmvCents != null) auctionWritten.push({ giftId: r.giftId, item: g.auction.item, fmvCents: g.auction.fmvCents, cents: g.cents });
    });
    if (paid.length) {
      await run(`UPDATE pledge_installments i SET paid_gift_id = v.gift, paid_at = NOW() FROM unnest(?::text[], ?::text[]) AS v(gift, inst)
                  WHERE i.id = v.inst AND i.org_id = ? AND i.paid_gift_id IS NULL`, [paid.map(p => p[0]), paid.map(p => p[1]), orgId]);
      for (const pid of new Set(paid.map(p => p[2]))) await recalcPledgePayment(pid, orgId);
    }
    const n = Math.min(k + GIFT_BATCH, giftArgs.length);
    await report(`Writing gifts ${n.toLocaleString("en-US")} of ${giftArgs.length.toLocaleString("en-US")}`, memberCount + u.pledges.length + n, total, true);
  }
  summary.giftIdsKept = await require("../server/imports/giftIdLedger").recordWritten(query, orgId, importId, who, u.knownShape ? u.knownShape.name || u.knownShape.system || "sheet" : "sheet");   // HONOR-1: every gift ID, kept past an undo
  // IMPORT-13: her "Update to the file's amount", the one gift edited, its before kept for Undo
  const moved = await require("../server/donors/moveGift").moveGifts(orgId, u.giftUpdates || [], { who, importId });   // FIX-212
  summary.giftUpdates = moved.done; summary.movedDays = LATE.done(u, moved); summary.emailRows = u.emailRows;
  for (const x of moved.done) touched.add(x.donorId);
  // IMPORT-12: refunds onto their gifts, soft credits, tributes, anonymous, pledge payments (server/imports/giftExtrasWrite.js)
  summary.giftExtras = await require("../server/imports/giftExtrasWrite").writeGiftExtras({ query, run, recalcPledgePayment },
    { orgId, who, u, giftIdByRow, pledgeIdByRow, personId });
  // ASKS-1: the items the auction gifts bought, placed in the event's auction
  if (auctionWritten.length) summary.auction = await require("../server/events/auctionImport").placeAuctionItems(
    { query, run, newId, randomHex: require("../server/shared/newId").randomHex }, orgId, { eventId, importId, who, written: auctionWritten });
  // FIX-59 · ALREADY DEPOSITED. Yes (the default) marks the run's received gifts deposited on their own dates (server/core/importedGift.js).
  summary.giftsDeposited = (a.giftsDeposited || "yes") !== "no" ? await require("../server/core/importedGift").deposited(query, orgId, { importId }) : 0;
  // "Reccuring": a monthly giver for her to confirm, never a subscription
  summary.monthly = await require("../server/imports/monthlyMarks").saveMonthly(query, orgId, { u, personId, names: await import("../shared/importShape.js") });   // FIX-292
  await report("Writing the receipt", total, total, true);
  // FIX-52 · THE RECEIPT COUNTS PLEDGES. Rows in the file = gifts + pledges +
  // set aside + errored, and dollars the same. A paid first year of a
  // multi-year pledge is that pledge's row, so it counts once, as the pledge.
  // A row already here (a second import of the same file) is set aside as such.
  const giftRows = u.gifts.filter(g => g.kind !== "installment");
  const asideCents = u.aside.reduce((n, x) => n + (x.cents || 0), 0);
  // TYPES-1: one receipt (shared/importReceipt.js): the rows in the file are every row the reader read (never the
  // header), each one typed once: gifts, pledge payments, refunds, pledges, soft credits, people only, already here, set aside
  const HL = await import("../shared/importHeadline.js");
  const receipt = (await import("../shared/importReceipt.js")).receiptOf(u, { already: dupLines });
  const rowsIn = receipt.file;
  const dollarsInCents = giftRows.reduce((n, g) => n + g.cents, 0) + u.pledges.reduce((n, p) => n + p.pledgeCents, 0) + asideCents;
  summary.counts = { ...u.counts, giftsCreated, giftCents, pledgesCreated, pledgeCents, duplicates, donorsCreated, attendees: summary.attendees, installmentGifts, installmentCents };
  // FIX-58 · ONE ACCOUNTING. The preview said "106 gifts $124,290" and the
  // receipt "100 gifts ($111,790)": six were a pledge's paid first year,
  // counted apart and never said. The receipt now says every part and the
  // whole: "106 rows · 100 gifts $111,790 · 6 first payments on pledges
  // $12,500 · $124,290 in all", each part opening its rows (import-gifts).
  summary.giftLine = giftLineOf({ giftsCreated, giftCents, installmentGifts, installmentCents, refunds: refundsMade, refundCents: refundCentsMade, two: u.gifts.filter(g => g.part && giftIdByRow.has(g.rowId)).length });
  // what came in as money, and what is still promised: never one sum
  summary.givenCents = giftCents + installmentCents;
  summary.pledgedOpenCents = Math.max(0, pledgeCents - installmentCents);
  summary.pledgesCreated = pledgesCreated;
  summary.pledgeDollarsCreated = pledgeCents / 100;
  summary.dollarsSetAside = (asideCents + duplicateCents) / 100;
  // MONEY-4: the set-aside dollars by reason, every row (the receipt's footing names them).
  summary.asideByReason = (() => { const RK = require("../server/imports/footing").reasonKey, by = {};
    for (const a of u.aside) { const k = RK(a.reason); by[k] = (by[k] || 0) + (a.cents || 0); }
    if (duplicateCents) by.here = (by.here || 0) + duplicateCents;
    return by; })();
  summary.dollarsErrored = 0;
  summary.peopleRows = u.people.length;
  // HARDEN-1: what the receipt of a file of people says (crm.js peopleLine)
  summary.personRowsInFile = new Set(u.people.flatMap(p => p.lines || [])).size;
  summary.peopleMatched = u.people.reduce((n, p) => n + (matches.get(p.key) ? matches.get(p.key).members.filter(x => x.status === "matched").length : 0), 0);
  summary.columnAccount = u.columnAccount;
  summary.sheetRows = sheetAccount(u, matches, dupLines, typed);
  summary.button = Rm.importButtonSentence(u).text;
  summary.undatedGiftIds = (await query("SELECT id FROM gifts WHERE org_id=? AND import_id=? AND date IS NULL", [orgId, importId])).map(r => r.id);
  // NUMBERS-10 item 6: the headline foots the file, rows and dollars, and names the scheduled gifts (shared/importHeadline.js).
  const sch = await require("../shared/numbers/scheduled").scheduledOfImport(query, orgId, importId);
  summary.headline = HL.importHeadline(HL.headlineArgs(u, { already: dupLines, scheduled: sch, done: true }));   // TYPES-1: the receipt's parts
  summary.receipt = { file: receipt.file, written: receipt.written, parts: receipt.parts, cents: receipt.cents, balanced: receipt.balanced, ...(receipt.two ? { two: receipt.two } : {}), sentence: receipt.sentence };
  summary.personFlags = Object.fromEntries(u.questions.filter(x => x.kind === "personFlag").map(x => [x.flag, x.answer]));   // HONOR-1: her answers, kept (the repair script never overrides a "no")
  summary.fileTotal = require("../server/imports/fileTotal").fileTotalOf(u, dollarsInCents);   // HONOR-1: from the file's own column total, every part named
  summary.totals = u.totals;
  summary.fileKey = fileFingerprint(body);   // IMPORT-10: the same file is known again (server/imports/importedBefore.js)
  summary.aside = u.aside.slice(0, 500);
  // SAFE-3 item 2: lines the parser swallowed (an unclosed quote), imported without on her word: not read, so errored.
  const lostN = (u.lostLines && u.lostLines.count) || 0;
  summary.lostLines = u.lostLines || null;
  summary.pledgesPaid = await require("../server/core/pledgePaid").rule().paidByImport(query, orgId, importId);   // FIX-269
  summary.eventId = eventId;
  summary.notesSheets = u.notesSheets;
  summary.figureChecks = u.figureChecks;
  summary.rowChecks = u.rowChecks || null;   // IMPORT-11: copies, over the cap, far outside, future-dated, counted either way
  const hereBefore = await require("../server/onboard/alreadyHeld").alreadyHeld(query, { orgId, importId, u, personId, dupLines });   // FIX-61
  summary.verifyFile = require("../server/onboard/sheetVerify").fileFacts({ u, personId, dupLines, duplicateCents, pledgeCents, installmentCents, already: hereBefore });   // ONBOARD-1
  summary.files = require("../server/imports/migrations/keepRows").cleanFiles(req.body && req.body.files);   // MIGRATE-1: each file's SHA-256, worked out where the file was opened
  summary.giftDays = require("../server/imports/savedDays").ORG_DAYS;   // FIX-210: this import saved the organization's day
  summary.fromSystem = (u.knownShape && u.knownShape.system) || null;
  await require("../server/imports/migrations/keepRows").keepFileRows({ query, run }, { orgId, importId, u, personId, giftIdByRow, dupLines });
  await run(`INSERT INTO imports (id, org_id, name, source_filename, shape, started_at, rows_in, gifts_created, donors_created,
                                  rows_set_aside, rows_errored, dollars_in, dollars_created, actor_user_id, actor_user_name, summary_json)
             VALUES (?,?,?,?,'sheet',NOW(),?,?,?,?,?,?,?,?,?,?)`,
    [importId, orgId, (body.fileName || "Spreadsheet").slice(0, 200), body.fileName || null,
     rowsIn + lostN, giftsCreated, donorsCreated, receipt.parts.aside + receipt.parts.already, lostN, dollarsInCents / 100, giftCents / 100, who.id, who.name, JSON.stringify(summary)]);
  await require("../server/core/importSignals").landed(orgId, importId, who);   // SIGNALS-1: in this same transaction
  // ONBOARD-1: "Preview first" hides the batch in this same transaction; if it cannot be held back whole, nothing is written.
  const staged = req.body && req.body.preview === true ? await require("../server/onboard/staging").stageImport({ query, run }, orgId, importId, { rollback: true }) : null;
  if (staged && !staged.staged) return { status: 409, body: { error: "preview_not_possible", message: staged.sentence, sentence: staged.sentence } };
  const IE = await import("../shared/importEnd.js"), waiting = u.waiting || null;   // FIX-260
  const WHO = require("../server/core/importPeople"), updatedPeople = giftsCreated || pledgesCreated || donorsCreated ? 0 : (await WHO.look(query, orgId, await WHO.source(query, orgId, { id: importId, keeps_people: true }))).changed;
  const parts = [];
  if (giftsCreated - refundsMade) parts.push(`${(giftsCreated - refundsMade).toLocaleString("en-US")} ${giftsCreated - refundsMade === 1 ? "gift" : "gifts"} (${money(giftCents - refundCentsMade)})`);
  if (refundsMade) parts.push(`${refundsMade.toLocaleString("en-US")} ${refundsMade === 1 ? "refund" : "refunds"} against ${refundsMade === 1 ? "its gift" : "their gifts"} (${money(refundCentsMade)})`);
  if (installmentGifts) parts.push(`${installmentGifts.toLocaleString("en-US")} ${installmentGifts === 1 ? "first payment" : "first payments"} on pledges (${money(installmentCents)})`);
  if (pledgesCreated) parts.push(`${pledgesCreated.toLocaleString("en-US")} ${pledgesCreated === 1 ? "pledge" : "pledges"} (${Rm.pledgeMoneyWords({ dueThisYearCents: pledgeDueMade, openCents: pledgeOpenMade, years: pledgeYearsMade, undatedCents: pledgeUndatedMade }, money)})`);
  if (donorsCreated) parts.push(`${donorsCreated.toLocaleString("en-US")} new ${donorsCreated === 1 ? "person" : "people"}`);
  if (summary.monthly && summary.monthly.words) parts.push(summary.monthly.words);
  const sentence = parts.length ? `Imported ${parts.join(", ")}.` + (duplicates ? ` ${duplicates} ${receipt.two ? "gifts were" : duplicates === 1 ? "row was" : "rows were"} already here.` : "")
    : summary.movedDays && summary.movedDays.count ? summary.movedDays.sentence : summary.monthly && summary.monthly.charged + summary.monthly.notMarked ? "Nothing new was added. What happened to each monthly giver is below." : byAddress.length ? ""
    : summary.spouses && summary.spouses.added && !receipt.parts.aside ? "No new people or gifts."
    : IE.nothingAdded({ already: receipt.parts.already + u.aside.filter(a => a.here).length + Math.max(0, receipt.parts.person - updatedPeople), waiting: waiting ? waiting.count : 0, aside: receipt.parts.aside - u.aside.filter(a => a.here).length, updated: updatedPeople });
  // IMPORT-13: the undo date, once, from the run's own commit time in the org's zone (the Imports list's one function)
  const undo = await undoOf(orgId, importId);
  return { status: 201, touched: [...touched], filled, moved: moved.done.map(x => x.giftId), days: moved.days, body: { importId, movedDays: summary.movedDays, emailRows: summary.emailRows, eventId, staged, undo, giftsCreated, giftCents, pledgesCreated, pledgeCents, donorsCreated, duplicates,
    aside: u.aside.length, receipt: summary.receipt, fileTotal: summary.fileTotal, sentence: [sentence, summary.spouses && summary.spouses.sentence, ADDR.doneSentence(byAddress)].filter(Boolean).join(" "), waiting, headline: summary.headline, totals: u.totals, totalsSentence: u.totalsSentence,
    undatedGifts: summary.undatedGiftIds.length, pledgesPaidSentence: require("../server/core/pledgePaid").rule().paidWords(summary.pledgesPaid), pledgesPaidRows: (summary.pledgesPaid || {}).rows, attendees: summary.attendees, eventName: evName || null,
    eventDateKnown: !!evDate, optOuts: u.counts.optOuts, doNotContact: u.counts.doNotContact,
    columnAccount: u.columnAccount, button: summary.button, reconciled: true, giftLine: summary.giftLine,
    givenCents: summary.givenCents, pledgedOpenCents: summary.pledgedOpenCents, sheetRows: summary.sheetRows, connections: summary.connections, rowChecks: summary.rowChecks, lostLines: summary.lostLines, monthly: summary.monthly } };
}

// IMPORT-13 · ONE UNDO WINDOW, ONE DATE: shared/importUndo.js's window, from committed_at, in the org's zone.
async function undoOf(orgId, importId) {
  const IU = require("../shared/importUndo.js");
  const [r] = await query("SELECT committed_at FROM imports WHERE id=? AND org_id=?", [importId, orgId]);
  const tz = ((await ctx.orgTz(orgId).catch(() => null)) || {}).timezone || undefined;
  const until = r ? IU.undoUntil("sheet", r.committed_at) : null;
  return until ? { until: until.toISOString(), window: IU.windowWords("sheet"), sentence: IU.undoWords(until, { timeZone: tz, shape: "sheet" }), timeZone: tz || null } : null;
}
async function undoPreviewOf(orgId) {
  const IU = require("../shared/importUndo.js");
  const tz = ((await ctx.orgTz(orgId).catch(() => null)) || {}).timezone || undefined;
  return IU.undoWords(IU.undoUntil("sheet", new Date()), { timeZone: tz, shape: "sheet" });
}

// IMPORT-7 · EACH SHEET'S ROWS, EACH COUNT NAMED. Every row the reader read
// has one fate, in the ledger's order (set aside first, then a gift or pledge
// row, a note, a person): its sheet's line is "rows in the People sheet =
// people created + already in Steward + read into a person above + gift rows
// written + already here + notes + set aside + errored", and the file's line
// is the sheets added up. Nothing is called "rows in the file" twice.
function sheetAccount(u, matches, dupLines, typed = []) {
  const L = u.rowLedger || { readBySheet: {}, setAside: [] };
  const fate = new Map();
  for (const x of L.setAside) fate.set(`${x.sheet}:${x.line}`, "setAside");
  const giftRow = g => { const k = `${g.sheet}:${g.line}`; if (!fate.has(k)) fate.set(k, dupLines.has(k) ? "giftRowsAlreadyHere" : "giftRowsWritten"); };
  u.gifts.filter(g => g.kind !== "installment").forEach(giftRow); u.pledges.forEach(giftRow);
  for (const n of u.noteRows || []) { const k = `${n.sheet}:${n.line}`; if (!fate.has(k)) fate.set(k, "notes"); }
  for (const p of u.people) {
    const m = matches.get(p.key), isNew = !m || m.members.some(x => !x.id);
    (p.lines || []).forEach((l, i) => { if (!fate.has(l)) fate.set(l, i ? "merged" : isNew ? "peopleCreated" : "peopleMatched"); });
  }
  for (const x of u.aside || []) if (x.marked && x.cents == null) fate.set(`${x.sheet}:${x.line}`, "marked");   // FIX-189
  const PARTS = ["peopleCreated", "peopleMatched", "merged", "marked", "giftRowsWritten", "giftRowsAlreadyHere", "notes", "setAside", "errored"];
  const blank = sheet => Object.assign({ sheet, rows: 0 }, ...PARTS.map(k => ({ [k]: 0 })));
  const by = new Map(Object.keys(L.readBySheet || {}).map(sh => [sh, { ...blank(sh), rows: L.readBySheet[sh] }]));
  for (const [k, f] of fate) {
    const sh = k.slice(0, k.lastIndexOf(":"));
    if (!by.has(sh)) by.set(sh, blank(sh));
    by.get(sh)[f]++;
  }
  // SAFE-3 item 2: a line the parser swallowed is a row of the file, not imported: counted, never "0 errored"
  for (const x of (u.lostLines && u.lostLines.rows) || []) {
    if (!by.has(x.sheet)) by.set(x.sheet, blank(x.sheet));
    by.get(x.sheet).rows++; by.get(x.sheet).errored++;
  }
  const n = (k, one, many) => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;
  // FIX-71 item 4: a pledge is not a gift. The headline said "1 gift and 2 pledges" and this line said "3 gift rows written"
  // of the same workbook, so a written row is said by its type (shared/importRowKind.js typedRows, the headline's own).
  const KIND = { gift: ["gift", "gifts"], pledge_payment: ["pledge payment", "pledge payments"], refund: ["refund", "refunds"], pledge: ["pledge", "pledges"], soft_credit: ["soft credit", "soft credits"] };
  const written = new Map();
  for (const r of typed) { const k = `${r.sheet}:${r.line}`; if (fate.get(k) !== "giftRowsWritten") continue; const w = written.get(r.sheet) || written.set(r.sheet, {}).get(r.sheet); w[r.kind] = (w[r.kind] || 0) + 1; }
  const writtenWords = x => { const of = x.sheet ? [written.get(x.sheet) || {}] : [...written.values()], by = Object.keys(KIND).map(k => [k, of.reduce((t, w) => t + (w[k] || 0), 0)]).filter(([, c]) => c);
    return by.reduce((t, [, c]) => t + c, 0) === x.giftRowsWritten ? by.map(([k, c]) => n(c, ...KIND[k])).join(" + ") : n(x.giftRowsWritten, "gift or pledge row", "gift and pledge rows"); };
  const WORDS = { peopleCreated: ["person created", "people created"], peopleMatched: ["already in Steward", "already in Steward"],
    merged: ["read into a person above", "read into a person above"],
    marked: ["marked by email only", "marked by email only"], giftRowsAlreadyHere: ["already here", "already here"], notes: ["note on a person", "notes on a person"],
    setAside: ["set aside", "set aside"], errored: ["errored", "errored"] };
  const say = (x, where) => `${n(x.rows, "row", "rows")} ${where} = `
    + PARTS.filter(k => x[k] || k === "setAside" || k === "errored").map(k => (k === "giftRowsWritten" ? writtenWords(x) : n(x[k], ...WORDS[k]))).join(" + ") + (x.balanced ? " ✓" : " ✗");
  const lone = by.size === 1 && /^sheet ?1$/i.test([...by.keys()][0] || "");   // a CSV has no "Sheet1"
  const sheets = [...by.values()].filter(x => x.rows).map(x => {
    const y = { ...x, balanced: x.rows === PARTS.reduce((t, k) => t + x[k], 0) };
    return { ...y, sentence: say(y, lone ? "in this file" : `in the ${x.sheet} sheet`) };
  });
  const sum = Object.assign(blank(null), ...["rows", ...PARTS].map(k => ({ [k]: sheets.reduce((t, x) => t + x[k], 0) })));
  const file = { ...sum, balanced: sheets.every(x => x.balanced) && sum.rows === PARTS.reduce((t, k) => t + sum[k], 0) };
  // IMPORT-8: the rows read into a person above, each named with why
  return { sheets, file: { ...file, sentence: sheets.length > 1 ? say(file, `in all ${sheets.length} sheets`) : null }, mergedLines: u.mergedLines || [] };
}

// FIX-58: the gift rows of an import, said once: its gifts, the paid first
// years of its pledges, and the two together. Each part names the rows it opens.
function giftLineOf({ giftsCreated = 0, giftCents = 0, installmentGifts = 0, installmentCents = 0, refunds = 0, refundCents = 0, two = 0 }) {
  const rows = giftsCreated + installmentGifts, totalCents = giftCents + installmentCents;
  if (!rows) return null;
  const n = (k, one, many) => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;
  // IMPORT-13: a refund is its gift's negative row, said as a refund ("37 gifts $5,620 · 1 refund -$45"), never counted as a gift
  const words = [n(rows - two, "row", "rows"), `${n(giftsCreated - refunds, "gift", "gifts")} ${money(giftCents - refundCents)}`];
  if (refunds) words.push(`${n(refunds, "refund", "refunds")} ${money(refundCents)}`);
  if (installmentGifts) words.push(`${n(installmentGifts, "first payment", "first payments")} on pledges ${money(installmentCents)}`);
  if (installmentGifts || refunds) words.push(`${money(totalCents)} in all`);
  return { rows, ...(two ? { two } : {}), gifts: giftsCreated - refunds, giftCents: giftCents - refundCents, refunds, refundCents, firstPayments: installmentGifts, firstPaymentCents: installmentCents, totalCents, sentence: words.join(" · ") };
}

// One job: under the org's import lock, in one transaction. Anything that throws before the commit rolls the file back whole, and
// the job says so. FIX-237: once it has committed, nothing here may say so; whether it did is read, never guessed.
async function runJob(req, body, importId, who) {
  const orgId = req.user.orgId, report = progress(importId), rest = FIN.keepTouched(importId);
  let left = null, xid = null;
  try {
    // FIX-226: a missing chart of accounts is written before the transaction. Inside, nobody could see it until the whole file was in, and a
    // gift typed meanwhile would wait for it. The chart only: the file may name the funds. If it can't be had now, the first gift inside asks again.
    await ensureOrgLedger(orgId, { heal: true, chartOnly: true }).catch(e => console.error("[sheet-import] chart of accounts:", e.message));
    const mapping = await mappingOf(body);
    await withAdvisoryLock("import:" + orgId, () => DB.withAmbientTransaction(async () => {
      // TYPES-1: this door types every row before it writes, so its transaction is held to the type rules at the database
      await run("SELECT set_config('steward.typed_import', 'on', true)"); await PEOPLE.mark(run, importId);
      const r = await writePlan({ req, body, importId, who, report });
      // a plan refused before writing leaves nothing to commit; throwing keeps that true
      if (r.status !== 201) { const e = new Error("refused"); e.refused = r; throw e; }
      left = { status: r.status, body: r.body, touched: r.touched, filled: r.filled, moved: r.moved };
      await saveAnswers(orgId, mapping, who);
      xid = await FIN.save(query, orgId, importId, left);
      await require("../server/donors/moveGift").tellImports(orgId, r.days || []);   // FIX-212: last, because it holds the earlier files' rows
      await require("../server/db/query").lockKept();   // FIX-197: its lock dropped, so nothing is kept
    }).catch(async e => { if (e && !e.refused) e.ended = await FIN.howItEnded(xid); throw e; }));   // FIX-237: asked inside the lock, so the next file in line sees these people
    await FIN.finishNow(req, orgId, importId, left);
  } catch (e) {
    if (e && e.refused) { await finishJob(importId, "failed", e.refused, e.refused.body.message); return; }
    console.error("[sheet-import] job failed:", importId, e && (e.stack || e.message));
    // the commit itself can lose its answer and land later, so Postgres is asked how the transaction ended. While it hasn't said, the job stays as it is, and the queue looks again
    const how = e && e.ended !== undefined ? e.ended : await FIN.howItEnded(xid);
    if (!how) return;
    if (how === "committed") { await FIN.finishNow(req, orgId, importId, left); return; }
    const why = "Something went wrong while writing it" + (e && e.code ? ` (${e.code})` : "") + ", so all of it was rolled back.";
    await finishJob(importId, "failed", { status: 500, body: { error: "import_failed", message: `Not imported. ${why} Nothing was written.` } }, why);
  } finally { rest(); }
}

app.post("/sheet-import/commit", requireAuth, importOpen, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  // HARDEN-1: an import is bound to its preview. A preview read in one org
  // never commits into another, header or no header.
  const moved = await require("../middleware/orgBound").orgChangedRefusal(req.body && req.body.previewOrgId, orgId);
  if (moved) return res.status(moved.status).json(moved.body);
  const body = readBody(req.body);
  if (body.tooBig) return res.status(413).json({ error: "too_many_rows", ...body.tooBig, message: tooManyRows(body.tooBig.rows), sentence: tooManyRows(body.tooBig.rows) });
  const background = req.body && req.body.background === true;
  const who = actor(req);
  // HARDEN-2: a commit that carries no file starts nothing. On CI a tab
  // closed while its commit was held, the browser sent the request again as
  // the tab went, and the connection was gone before the body was read
  // (body-parser leaves req.body unset for a request whose socket has
  // closed). The server made a job of that empty request, which failed with
  // "1 question needs an answer first": the second job nobody explained.
  if (!body.sheets.some(sh => sh.grid.length)) {
    return res.status(400).json({ error: "no_file", message: "Steward did not receive the file." });
  }
  const key = requestKeyOf(orgId, body);
  const asked = RUN_ID_RE.test(String(req.body && req.body.importId || "")) ? String(req.body.importId) : null;
  // HARDEN-2: one preview is one job, however many times it arrives (a second
  // click, a retry, a refresh, a reconnect), even while the first is still
  // writing. Finding the job and starting one happen in one transaction under
  // the org's commit lock, so no request reads "nothing here" while another
  // is starting it, and a failed run is retried at most once at a time. The
  // primary key (the preview's run id) and uq_sheet_import_jobs_running (the
  // same file and answers while one runs) are the keys underneath. Every
  // query in here uses the lock's own client: a waiter holds a pool
  // connection, so the holder must not need another one.
  const claim = await DB.withTransaction(async c => {
    await DB.queryTx(c, "SELECT pg_advisory_xact_lock(hashtext(?))", ["sheet-import-commit:" + orgId]);
    // A job by its id is the answer while it runs, and once its file is in, whatever its row was left saying (FIX-237): its saved
    // receipt, and nothing written. A job whose run is gone (an org reset, a purge) or that failed with nothing in is history,
    // and a new attempt under that id starts afresh.
    const on = (sql, args) => DB.queryTx(c, sql, args);
    if (asked) {
      const j = await FIN.jobRow(on, orgId, asked);
      if (j && (j.is_in || (j.status === "running" && !FIN.stopped(j)))) return { job: j, read: true };
      if (j) await DB.runTx(c, "DELETE FROM sheet_import_jobs WHERE id=? AND org_id=?", [j.id, orgId]);
    }
    // the same file and answers, still running, or in with its server stopped just after: that job. One she has undone since is not in her way
    const same = await FIN.sameFile(on, orgId, key);
    if (same && (!FIN.stopped(same) || (same.is_in && !same.undone))) return { job: same, read: true };
    if (same) await DB.runTx(c, "UPDATE sheet_import_jobs SET status=?, error=?, finished_at=NOW(), updated_at=NOW() WHERE id=? AND status='running'", same.is_in ? ["done", null, same.id] : ["failed", RESTARTED, same.id]);
    const id = asked || "imp_" + uuid().replace(/-/g, "").slice(0, 16);
    const ins = await DB.queryTx(c, `INSERT INTO sheet_import_jobs (id, org_id, request_key, status, phase, file_name, created_by, created_by_name, rows)
                                     VALUES (?,?,?,'running','Starting',?,?,?,?) ON CONFLICT DO NOTHING RETURNING *`,
      [id, orgId, key, (body.fileName || "Spreadsheet").slice(0, 200), who.id, who.name, body.sheets.reduce((n, sh) => n + Math.max(0, sh.grid.length - 1), 0)]);   // FIX-71: a big job is known from its first second
    return { job: ins[0] || null, start: !!ins.length };
  });
  let job = claim.read ? await readJob(orgId, claim.job.id) : claim.job;
  // started only once the row is committed, so its progress writes land
  if (claim.start) {
    // IMPORT-7: under TEST_MODE the job says how many statements it sent, which
    // the import budget charges at prod's round trip (tests/import7.test.js §5)
    const p = DB.countRoundTrips(() => runJob(req, body, job.id, who))
      .then(({ trips }) => trips != null && DB.runOutside(`UPDATE sheet_import_jobs SET result = COALESCE(result, '{}'::jsonb) || jsonb_build_object('roundTrips', ?::int) WHERE id=?`, [trips, job.id]))
      .catch(() => {}).finally(() => RUNNING.delete(job.id));
    RUNNING.set(job.id, p);
  }
  if (!job) return res.status(409).json({ error: "busy", message: "Another import of this file is starting. Open Import again in a moment." });
  // HARDEN-1: scripts/ops/cross-org-import-readonly.sql reads this row: the run, the file's
  // fingerprint, and the org the page said its preview was read in.
  if (req.audit) req.audit.after({ importId: job.id, file: fileFingerprint(body),
    previewOrgId: (req.body && req.body.previewOrgId) ? String(req.body.previewOrgId).slice(0, 80) : null });
  if (background) return res.status(202).json(jobView(job));
  // a caller that waits: the same job, then the same answer as before
  if (RUNNING.has(job.id)) { await RUNNING.get(job.id); job = await readJob(orgId, job.id, { over: true }); }
  for (let i = 0; job && job.status === "running" && i < 1200; i++) { await new Promise(r => setTimeout(r, 250)); job = await readJob(orgId, job.id); }
  const v = jobView(job);
  if (v.status === "running") return res.status(202).json(v);
  res.status(v.httpStatus || (v.status === "done" ? 201 : 500)).json(v.result || { error: "import_failed", message: v.sentence });
}));

// IMPORT-5 · Settings, Imports: the saved mappings, each editable and deletable.
const mappingView = (Rm, r) => {
  const mapping = typeof r.mapping === "string" ? JSON.parse(r.mapping) : (r.mapping || {});
  const headers = typeof r.headers === "string" ? JSON.parse(r.headers) : (r.headers || []);
  const norm = h => String(h || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const columns = Object.entries(mapping).map(([h, role]) => ({ header: headers.find(x => norm(x) === h) || h, key: h, role, label: Rm.roleLabel(role) || role }));
  return { id: r.id, headers, columns, savedAt: r.last_used_at || r.created_at, createdAt: r.created_at, timesUsed: r.times_used, by: r.created_by_name || null,
    sentence: `A file with these ${headers.length} columns (${headers.slice(0, 4).join(", ")}${headers.length > 4 ? ", …" : ""}) reads with your ${columns.length === 1 ? "answer" : columns.length + " answers"}.` };
};
app.get("/import-mappings", requireAuth, wrap(async (req, res) => {
  const Rm = await R();
  const rows = await query("SELECT * FROM import_shape_mappings WHERE org_id=? AND kind='sheet' ORDER BY last_used_at DESC LIMIT 100", [req.user.orgId]);
  res.json({ mappings: rows.map(r => mappingView(Rm, r)), roles: Rm.SHEET_ROLES });
}));
app.patch("/import-mappings/:id", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const Rm = await R();
  const [r] = await query("SELECT * FROM import_shape_mappings WHERE id=? AND org_id=? AND kind='sheet'", [req.params.id, req.user.orgId]);
  if (!r) return res.status(404).json({ error: "not_found" });
  const mapping = typeof r.mapping === "string" ? JSON.parse(r.mapping) : (r.mapping || {});
  const patch = req.body && typeof req.body.columns === "object" && !Array.isArray(req.body.columns) ? req.body.columns : {};
  for (const [k, role] of Object.entries(patch)) {
    if (!(k in mapping)) continue;
    if (role === null || role === "") delete mapping[k];
    else if (Rm.roleLabel(role)) mapping[k] = role;
    else return res.status(400).json({ error: "bad_role", message: `"${role}" is not a column Steward knows.` });
  }
  await run("UPDATE import_shape_mappings SET mapping=?::jsonb WHERE id=? AND org_id=?", [JSON.stringify(mapping), r.id, req.user.orgId]);
  const [r2] = await query("SELECT * FROM import_shape_mappings WHERE id=? AND org_id=?", [r.id, req.user.orgId]);
  res.json({ mapping: mappingView(Rm, r2) });
}));
app.delete("/import-mappings/:id", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const out = await query("DELETE FROM import_shape_mappings WHERE id=? AND org_id=? AND kind='sheet' RETURNING id", [req.params.id, req.user.orgId]);
  if (!out.length) return res.status(404).json({ error: "not_found" });
  res.json({ ok: true });
}));

// What the modal and the Imports list read: the job's real state.
app.get("/sheet-import/jobs/:id", requireAuth, wrap(async (req, res) => {
  const j = await readJob(req.user.orgId, req.params.id);
  if (!j) return res.status(404).json({ error: "not_found", message: "No import by that id." });
  res.json(jobView(j));
}));
app.get("/sheet-import/jobs", requireAuth, wrap(async (req, res) => {
  const rows = await DB.queryOutside(`SELECT * FROM sheet_import_jobs WHERE org_id=? AND (status='running' OR started_at > NOW() - interval '1 day')
                                       ORDER BY started_at DESC LIMIT 20`, [req.user.orgId]);
  const jobs = [];
  for (const r of rows) { const j = await readJob(req.user.orgId, r.id); if (j && (req.query.running !== "1" || j.status === "running")) jobs.push(jobView(j)); }
  res.json({ jobs });
}));

require("../server/imports/setAsideFix").mount({ app, query, run, wrap, requireAuth, checkWriteAccess, actor, recordGift, orgToday: ctx.orgToday, orgTz: ctx.orgTz, recalcPledgePayment: ctx.recalcPledgePayment });   // ATLAS-14: set-aside rows fixed
// IMPORT-4 · "Use the event date for these 106 gifts": one click dates every
// gift this run brought in with no date, and the event too when the file never
// gave its day. Optional, never required; once dated they count in This year,
// goals and retention like any other gift.
app.post("/imports/:id/date-undated", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const date = String((req.body && req.body.date) || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(Date.parse(date + "T00:00:00Z"))) return res.status(400).json({ error: "bad_date", message: "Pick a day for these gifts." });
  const today = ctx.orgToday(await ctx.orgTz(orgId));
  if (date > today) return res.status(400).json({ error: "future", message: "A gift that was given cannot be dated after today." });
  const [imp] = await query("SELECT id, reversed_at, summary_json FROM imports WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!imp) return res.status(404).json({ error: "not_found" });
  if (imp.reversed_at) return res.status(409).json({ error: "undone", message: "That import was undone." });
  const rows = await query("UPDATE gifts SET date=? WHERE org_id=? AND import_id=? AND date IS NULL RETURNING id, donor_id", [date, orgId, req.params.id]);
  const sj = typeof imp.summary_json === "string" ? JSON.parse(imp.summary_json || "{}") : (imp.summary_json || {});
  let eventDated = false;
  if (sj.eventCreated) {
    const upd = await query("UPDATE events SET date=?::date, date_unknown=false WHERE org_id=? AND id=? AND date_unknown=true RETURNING id", [date, orgId, sj.eventCreated]);
    eventDated = upd.length > 0;
  }
  const donors = [...new Set(rows.map(r => r.donor_id))];
  for (const d of donors) await ctx.recalcDonorSummary(d, orgId);
  await require("../server/effects/afterChange").afterChange(orgId, donors, { door: "sheet_import", history: true }).catch(e => console.error("[sheet-import] after change:", e.message));
  res.json({ dated: rows.length, date, eventDated,
    sentence: rows.length ? `${rows.length.toLocaleString("en-US")} ${rows.length === 1 ? "gift is" : "gifts are"} now dated ${date}, and count in This year.` : "Every gift from this import already has a date." });
}));
// ONBOARD-4 · "Send it to us": a person on /ops presses Load and the reviewed cells
// run through this same job (server/onboard/concierge.js), so it is the normal import, with its Undo.
INTERNAL.commit = async (orgId, user, sent, who) => {
  const b = readBody(sent), key = requestKeyOf(orgId, b), before = await FIN.cutOff(orgId, key);
  if (before) return jobView(await readJob(orgId, before));   // FIX-237: Load pressed again after a stop, and the file is in
  const same = await FIN.sameFile(DB.queryOutside, orgId, key);
  if (same && !FIN.stopped(same)) return jobView(same);   // still being written, or nobody knows yet
  if (same) await FIN.finishLater(orgId, same.id);
  const id = "imp_" + uuid().replace(/-/g, "").slice(0, 16);
  await DB.runOutside(`INSERT INTO sheet_import_jobs (id, org_id, request_key, status, phase, file_name, created_by, created_by_name)
                       VALUES (?,?,?,'running','Starting',?,?,?)`, [id, orgId, key, (b.fileName || "Spreadsheet").slice(0, 200), who.id, who.name]);
  await runJob({ user: { ...user, orgId }, body: {} }, b, id, who);
  return jobView(await readJob(orgId, id, { over: true }));
};
}

function money(c) { return (c < 0 ? "-$" : "$") + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 }); }   // IMPORT-13: "-$45", never "$-45"

module.exports = { routers, mount, INTERNAL };
