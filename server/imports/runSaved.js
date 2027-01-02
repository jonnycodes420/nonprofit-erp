// server/imports/runSaved.js · FIX-237 items 3 and 5. A WORKBOOK, A NOTES FILE AND AN OLDER GIFT FILE ARE ON THE IMPORTS LIST THE
// MOMENT THEY ARE SAVED.
//
// Their run used to be written after the file: by the browser's third request, or once the notes' scores were done. A server that
// stopped in between left a file that was in, on no list, with no Undo, and importing it again doubled it. So:
//
//   ITS ROW     saveRun() writes the `imports` row in the file's own transaction, marked `unfinished`. The browser's POST /imports
//               completes that row with its own figures (completeRun); if it never comes, the finisher does (runFinish.js).
//               A file sent in parts has one id: each part adds to the row, and one that comes twice is answered, not written.
//   WHAT IS LEFT `import_finish`, in the same transaction, with the workbook's pledges and folds.
//   IS IT GOING? a row in import_in_flight, touched while the request runs, however long (door()). It outlives a browser that left.
//   A LOST COMMIT is asked about before the import lock is let go (sure()), so the next file never starts beside one still landing.
"use strict";
const crypto = require("crypto");
const DB = require("../../db");
const FIN = require("./sheetFinish");
const { newId } = require("../shared/newId");

const BEAT_MS = 5000, LIVE = "interval '30 seconds'";
const RUN_ID = /^imp_[A-Za-z0-9_-]{4,40}$/;
// Is a mark's request still at it? Its server touched it just now, or its save hasn't ended: a COMMIT can lose its answer, or its server, and land later.
const GOING = `(beat_at > NOW() - ${LIVE} OR CASE WHEN xid IS NOT NULL AND started_at > NOW() - interval '1 day' THEN txid_status(xid) = 'in progress' ELSE false END)`;
const outside = (sql, args) => DB.queryOutside(sql, args);
const parse = v => (typeof v === "string" ? JSON.parse(v) : v) || {};
// What Postgres can keep: a cell can hold a NUL or half a character, and neither may fail a file that is otherwise fine.
const clean = s => (typeof s === "string" ? s.replace(/\u0000/g, "").toWellFormed() : s);
const json = v => JSON.stringify(v, (k, x) => clean(x));

// An answer that is known before anything is written, thrown out of the locks the caller is in.
class Answered extends Error { constructor(status, body) { super("answered"); this.status = status; this.body = body; } }
const refuse = (error, message) => new Answered(409, { error, message, sentence: message });

// A request that writes one of these files. It is marked as going from before its first look to its very end.
function door(fn) {
  return async (req, res) => {
    const b = req.body || {}, id = RUN_ID.test(String(b.importId || "")) ? String(b.importId) : null;
    if (b.dryRun === true) return fn(req, res);
    const mark = newId("iif");
    await DB.runOutside("INSERT INTO import_in_flight (id, org_id, import_id, beat_at) VALUES (?,?,?,NOW())", [mark, req.user.orgId, id]).catch(e => console.error("[import] mark:", e.message));
    const beat = setInterval(() => { DB.runOutside("UPDATE import_in_flight SET beat_at=NOW() WHERE id=?", [mark]).catch(() => {}); }, BEAT_MS);
    if (beat.unref) beat.unref();
    req.importMark = mark;
    try { return await fn(req, res); }
    catch (e) {
      if (res.headersSent) throw e;
      if (e instanceof Answered) {
        if (req.audit && req.audit.skip) req.audit.skip("nothing was written: this import was answered from what is saved");
        return res.status(e.status).json(e.body);
      }
      if (!req.importSaved) throw e;
      console.error("[import] saved, then:", id, e && (e.stack || e.message));   // the file is in, so nothing here may say it isn't
      return res.status(500).json({ error: "import_saved", importId: id, message: "Everything in your file was saved, so don't import it again. Steward is finishing the totals now. To see what came in, or undo it, open Settings, Imports." });
    } finally {
      clearInterval(beat);
      if (!req.importUnknown) DB.runOutside("DELETE FROM import_in_flight WHERE id=?", [mark]).catch(() => {});
    }
  };
}

// The file's transaction. When its COMMIT loses its answer, Postgres is asked how it ended, still inside the caller's import lock.
async function sure(req, withTransaction, fn) {
  let xid = null, out;
  try {
    await withTransaction(async txc => { out = await fn(txc); xid = (await DB.queryTx(txc, "SELECT txid_current()::text AS x"))[0].x;
      if (req.importMark) await DB.runOutside("UPDATE import_in_flight SET xid=?::bigint WHERE id=?", [xid, req.importMark]).catch(e => console.error("[import] mark:", e.message)); });
  } catch (e) {
    if (!xid) throw e;
    const how = await FIN.howItEnded(xid);
    if (how === "aborted") throw e;
    if (!how) {
      console.error("[import] nobody knows yet how it ended:", e.message);
      req.importUnknown = true;   // its mark stays, so nobody is told it isn't in while it may still land
      throw new Answered(503, { error: "import_unknown", message: "Steward lost its connection while saving. Before you import this again, look in Settings, Imports." });
    }
  }
  req.importSaved = true;
  return out;
}

// Inside the import lock, before anything is written: is this import, or this very part of it, in already? Gives back its row, if any.
const partKey = v => crypto.createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 32);
async function before(orgId, importId, { whole, part }) {
  if (!importId) return null;
  const [r] = await DB.query("SELECT * FROM imports WHERE id=?", [importId]);
  if (!r) return null;
  if (r.org_id !== orgId) throw refuse("import_id_used", "That import has already been recorded.");
  if (r.reversed_at || r.undo_state) throw refuse("import_undone", "This import was undone. Open the file again to bring it in.");
  const s = parse(r.summary_json);
  if (whole || [...(s.parts || []), ...(s.partsDone || [])].includes(part)) throw new Answered(200, savedAnswer(r, s));
  return r;
}
function savedAnswer(r, s) {
  const base = { ok: true, alreadyIn: true, importId: r.id };
  if (r.shape === "history") return { ...base, ...(s.written || {}), counts: s.counts || null, engagement: s.engagement || null, attachments: [], sentence: s.sentence || null };
  return { ...base, created: Number(r.donors_created) || 0, donorsMatched: Number(s.donorsMatched) || 0, giftsInserted: Number(r.gifts_created) || 0, inserted: Number(r.gifts_created) || 0,
    duplicates: Number(s.duplicates) || 0, reconciliation: s.reconciliation || null, written: s.written || null };
}

const fileStem = f => String(f || "").split(/[\\/]/).pop().trim().replace(/\.[A-Za-z0-9]{1,8}$/, "").trim() || "Import";
async function nameFor(q, orgId, id, wanted) {
  const { uniqueImportName } = deps, taken = (await q("SELECT name FROM imports WHERE org_id=? AND id<>?", [orgId, id])).map(r => r.name);
  return uniqueImportName(clean(String(wanted || "")), taken);
}
async function sourceOf(v) {   // TRANS-1: a word that isn't one of the systems we name would print as one
  const s = String(v || "").trim();
  return s && (await import("../../shared/movePlan.js")).moveTile(s) ? s : null;
}
async function actorNameOf(q, orgId, who) {
  return (who.id && await deps.userName(q, orgId, who.id)) || who.name || null;
}

// The run's figures, from the write's own ledger: the same ones the screen sends with POST /imports.
const cents = v => Math.round((Number(v) || 0) * 100);
function addLedger(a, b) {
  if (!a) return b;
  const out = { ...b, rows: { ...b.rows }, dollars: { ...b.dollars }, balanced: a.balanced !== false && b.balanced !== false };
  for (const k of ["inFile", "created", "skipped", "errored"]) {
    out.rows[k] = (Number(a.rows[k]) || 0) + (Number(b.rows[k]) || 0);
    out.dollars[k] = (cents(a.dollars[k]) + cents(b.dollars[k])) / 100;
  }
  for (const bag of ["skippedReasons", "erroredReasons"]) {
    out[bag] = JSON.parse(JSON.stringify(a[bag] || {}));
    for (const [why, v] of Object.entries(b[bag] || {})) { const e = out[bag][why] || (out[bag][why] = { rows: 0, dollars: 0 }); e.rows += v.rows; e.dollars = (cents(e.dollars) + cents(v.dollars)) / 100; }
  }
  return out;
}
async function figures(ledger, x) {
  const { plainTotalsSentence } = await import("../../shared/importSentence.js"), r = ledger.rows, d = ledger.dollars, n = v => Number(v) || 0;
  return {
    reconciliation: ledger, rowsIn: n(r.inFile), giftsCreated: n(r.created), donorsCreated: x.created, rowsSetAside: n(r.skipped), rowsErrored: n(r.errored),
    dollarsIn: n(d.inFile), dollarsCreated: n(d.created), dollarsSetAside: n(d.skipped), dollarsErrored: n(d.errored), duplicates: x.duplicates, donorsMatched: x.matched,
    externalIdDupes: x.externalIdDupes,
    leadSentence: plainTotalsSentence({ donors: x.people ? x.created + x.matched : null, donorsHere: x.matched, gifts: n(r.created), cents: cents(d.created) }),
  };
}

// In the file's transaction, last. `q` is that transaction's own query. x: { orgId, importId, who, prior, part, ledger, created, matched,
// duplicates, externalIdDupes, people, shape, sourceName, run, thanks, left }. `run` is what the screen says about the file; an older tab sends none.
async function saveRun(q, x) {
  const { orgId, importId, prior } = x, R = x.run || {};
  if (!importId) return;
  const old = prior ? parse(prior.summary_json) : null;
  // A run written some other way isn't this door's. One the screen has completed keeps its figures; what is left of this part is still finished.
  if (prior && !old.parts) return old.partsDone ? saveLeft(q, orgId, importId, x.kind || "file", x.left) : null;
  const add = k => x[k] + (old ? Number(old[k === "created" ? "donorsCreated" : k === "matched" ? "donorsMatched" : k]) || 0 : 0);
  const f = await figures(addLedger(old && old.reconciliation, x.ledger), { people: x.people, created: add("created"), matched: add("matched"), duplicates: add("duplicates"), externalIdDupes: add("externalIdDupes") });
  const summary = { ...(old || {}), ...f, unfinished: true, parts: [...((old && old.parts) || []), x.part] };
  if (x.spouses) summary.spouses = x.spouses;   // FIX-316
  if (x.twins && x.twins.length && !x.run) summary.twins = x.twins;   // IMPORT-15: the saved gifts these parts are, for the next part (earlierTwins.js)
  if (!old) Object.assign(summary, { written: null, semantics: null, moveFile: R.moveFile || null, fileKey: keyOr(R.fileKey) });
  const cols = [f.rowsIn, f.giftsCreated, f.donorsCreated, f.rowsSetAside, f.rowsErrored, f.dollarsIn, f.dollarsCreated, json(summary)];
  if (prior) await q(`UPDATE imports SET rows_in=?, gifts_created=?, donors_created=?, rows_set_aside=?, rows_errored=?, dollars_in=?, dollars_created=?, summary_json=? WHERE id=? AND org_id=?`, [...cols, importId, orgId]);
  else {
    const file = clean(String(R.sourceFilename || x.sourceName || "")).slice(0, 300) || null;
    const started = R.startedAt && !isNaN(Date.parse(R.startedAt)) ? new Date(R.startedAt).toISOString() : null;
    await q(`INSERT INTO imports (id, org_id, name, source_filename, shape, started_at, committed_at, rows_in, gifts_created, donors_created, rows_set_aside, rows_errored,
               dollars_in, dollars_created, summary_json, donors_merged, actor_user_id, actor_user_name, migration_source, thanks_answer)
             VALUES (?,?,?,?,?,?,clock_timestamp(),?,?,?,?,?,?,?,?,0,?,?,?,?::jsonb)`,
      [importId, orgId, await nameFor(q, orgId, importId, String(R.name || "").trim() || fileStem(file)), file, SHAPES.has(R.shape) ? R.shape : x.shape, started, ...cols,
       x.who.id, await actorNameOf(q, orgId, x.who), await sourceOf(R.migrationSource), x.thanks ? JSON.stringify(x.thanks) : null]);
  }
  await saveLeft(q, orgId, importId, x.kind || "file", x.left);
}
const SHAPES = new Set(["workbook", "gifts", "gift_file_with_donors", "donors"]);
const keyOr = k => (/^[a-f0-9]{32,64}$/.test(String(k || "")) ? String(k) : null);

// What is left. The next part of a file adds to what the part before it left.
async function saveLeft(q, orgId, importId, kind, left) {
  const [f] = await q("SELECT left_over FROM import_finish WHERE import_id=? AND org_id=? FOR UPDATE", [importId, orgId]);
  const was = f ? JSON.parse(f.left_over) : null;
  const all = was ? { ...was, ...left, semantics: left.semantics || was.semantics || null, settled: left.semantics ? left.settled : was.settled || null, big: was.big || left.big,
    ...Object.fromEntries(["affected", "explicit", "dated", "fields"].map(k => [k, [...new Set([...(was[k] || []), ...(left[k] || [])])]])) } : left;
  await q(`INSERT INTO import_finish (import_id, org_id, kind, left_over, touched_at) VALUES (?,?,?,?,NOW())
           ON CONFLICT (import_id) DO UPDATE SET left_over=EXCLUDED.left_over, created_at=clock_timestamp(), touched_at=NOW(),
             steps_done = ARRAY(SELECT s FROM unnest(import_finish.steps_done) s WHERE s = 'semantics')`, [importId, orgId, kind, JSON.stringify(all)]);
}

// The steps a request has taken itself, so the finisher needn't.
const did = (importId, steps) => (importId && steps.length ? DB.runOutside(
  "UPDATE import_finish SET steps_done = ARRAY(SELECT DISTINCT s FROM unnest(steps_done || ?::text[]) s), touched_at=NOW() WHERE import_id=?", [steps, importId]).catch(e => console.error("[import] steps:", e.message)) : null);

// The run is complete: with the browser's figures, or (none given) with the ones saved with the file. Once: null when it was already, or
// when it has been undone. The file's own "it landed" signals go with it.
async function completeRun(orgId, importId, who, b = null) {
  return DB.withAmbientTransaction(async () => {
    const [r] = await DB.query("SELECT * FROM imports WHERE id=? AND org_id=? FOR UPDATE", [importId, orgId]);
    const s = r ? parse(r.summary_json) : {};
    if (!r || !s.unfinished || r.reversed_at || r.undo_state) return null;
    const { unfinished, twins, ...kept } = s;
    if (!b) await DB.run("UPDATE imports SET summary_json=? WHERE id=?", [json(kept), importId]);
    else {
      // `parts` goes: from here the screen's figures stand. The parts themselves are remembered, so one that comes again is still known.
      const { semanticsWritten, fileKey } = kept;
      const sem = b.summary.semantics || kept.semantics || null;   // the pledges can be in though the screen never heard
      const summary = { ...b.summary, semantics: sem, ...(fileKey ? { fileKey } : {}), ...(semanticsWritten ? { semanticsWritten } : {}), ...(kept.spouses ? { spouses: kept.spouses } : {}), ...(b.summary.moveFile || !kept.moveFile ? {} : { moveFile: kept.moveFile }), partsDone: kept.parts };
      await DB.run(`UPDATE imports SET name=?, source_filename=COALESCE(?, source_filename), shape=?, started_at=COALESCE(?, started_at), committed_at=NOW(), rows_in=?, gifts_created=?, donors_created=?,
                      donors_merged=GREATEST(?::int, donors_merged), rows_set_aside=?, rows_errored=?, dollars_in=?, dollars_created=?, actor_user_id=?, actor_user_name=?, summary_json=?, migration_source=COALESCE(?, migration_source),
                      thanks_answer=COALESCE(?::jsonb, thanks_answer) WHERE id=?`, [...b.cols(json(summary)), importId]);
    }
    if (r.shape !== "history") await require("../core/importSignals").landed(orgId, importId, who);
    return DB.query("SELECT * FROM imports WHERE id=? AND org_id=?", [importId, orgId]).then(x => x[0]);
  });
}

// GET /imports/:id/standing. Is this import in, still being written, or neither? One statement, so the two are read at one moment.
async function standing(orgId, importId) {
  const [r] = await DB.query(`SELECT (SELECT reversed_at IS NOT NULL OR undo_state IS NOT NULL FROM imports WHERE id=? AND org_id=?) AS undone,
      (SELECT name FROM imports WHERE id=? AND org_id=?) AS name,
      EXISTS (SELECT 1 FROM import_in_flight WHERE org_id=? AND import_id=? AND ${GOING}) AS going`, [importId, orgId, importId, orgId, orgId, importId]);
  return { id: importId, in: r.undone !== null, undone: r.undone === true, running: r.going, name: r.name };
}
const going = async importId => (await outside(`SELECT 1 FROM import_in_flight WHERE import_id=? AND ${GOING} LIMIT 1`, [importId])).length > 0;

// The letters a notes file named, which its browser sends one by one after the notes are in. For each run: what the list
// says about the ones that aren't here. One Steward couldn't take says why at once; the rest are only missed once they have had time to come.
async function missingLetters(orgId, rows) {
  const out = new Map();
  const asked = rows.filter(r => r.shape === "history" && !r.reversed_at).map(r => { const s = parse(r.summary_json); return [r, s.letters, s.lettersRefused || {}]; }).filter(([, l]) => Array.isArray(l) && l.length);
  if (!asked.length) return out;
  const at = await require("../core/importRun").filesArrived(orgId, asked.flatMap(([, l]) => l)), [{ now }] = await DB.query("SELECT clock_timestamp() AS now");
  for (const [r, l, no] of asked) {
    const here = l.filter(id => at.has(id)), last = Math.max(new Date(r.committed_at).getTime(), ...here.map(id => at.get(id)));
    const refused = l.filter(id => no[id] && !at.has(id)).map(id => no[id]), gone = l.length - here.length - refused.length, more = refused.length - 3;
    const lines = refused.slice(0, 3).map(f => `Steward couldn't attach ${f.name}. ${f.why}`);
    if (more > 0) lines.push(`${more.toLocaleString("en-US")} more attached ${more === 1 ? "letter" : "letters"} couldn't be taken either.`);
    if (gone > 0 && new Date(now).getTime() - last > 3 * 60 * 1000) lines.push(lettersSentence(gone));
    if (lines.length) out.set(r.id, lines);
  }
  return out;
}
// Only a line whose import named a file for it. The bytes are gone, so why is kept here or nowhere.
require("../core/importRun").onLetterRefused((orgId, importId, interactionId, name, why) => DB.run(
  `UPDATE imports SET summary_json = jsonb_set(summary_json, '{lettersRefused}', COALESCE(summary_json->'lettersRefused', '{}'::jsonb) || jsonb_build_object(?::text, jsonb_build_object('name', ?::text, 'why', ?::text)))
    WHERE id=? AND org_id=? AND shape='history' AND summary_json->'letters' @> to_jsonb(?::text)`, [interactionId, clean(name), why, importId, orgId, interactionId]));
const lettersSentence = n => `${n.toLocaleString("en-US")} attached ${n === 1 ? "letter" : "letters"} didn't come in. Undo this import and bring the file in again.`;

let deps = null;   // { uniqueImportName, userName }, from server/imports/routes.js
const mount = d => { deps = d; };

module.exports = { mount, door, sure, before, partKey, saveRun, saveLeft, did, completeRun, standing, going, missingLetters, nameFor, sourceOf, actorNameOf, fileStem, keyOr, json, clean, parse, Answered, refuse, RUN_ID };
