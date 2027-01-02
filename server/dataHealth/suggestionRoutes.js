// server/dataHealth/suggestionRoutes.js · DATA-1 items 1 and 2. THE SUGGESTION QUEUE'S ROUTES.
//
//   GET  /data-health/suggestions          every suggestion, one row each (?kind=, ?importId=, ?limit=, ?offset=)
//   POST /data-health/suggestions/accept   { items: [{ kind, key, edit? }] } or { kind, all: true, importId? }
//   POST /data-health/suggestions/dismiss  { items: [{ kind, key }] }
//   POST /data-health/suggestions/undo     { batchId }: the names an accept rewrote, back as they were
//
// Mounted from routes/dataHealth.js, which hands in its own readers and writers:
// an accept writes through the existing paths. A duplicate is mergePeople (its
// Undo is the merges list, 30 days); a name is a name_fixes row (Undo below);
// an address is a donor_address_history row ("edit") and the person record; an
// email is the person record, the old address moved into Notes. Every accept
// re-decides from what is on file now, never from the screen, and the person
// record's one after-change step runs on everyone it touched (LIVE-1).
//
// The audit row is the middleware's (middleware/auditTrail.js): this file only
// says which people changed and how (req.audit.perRecord), so each person's
// field history (DATA-1 item 4) names "Data health" as where a change came from.
"use strict";
const BACK = require("../donors/addressMark");

const S = require("./suggestions");
const { pairKey } = require("./dataHealth");
const { newId } = require("../shared/newId");

function mount(c) {
  const { app, query, run, runTx, withTransaction, requireAuth, checkWriteAccess, wrap, markDonorsForGeocoding,
    who, livePeople, duplicatePairs, bounceMap, dismissedKeys, mergePeople, afterMerge, undoNameFixes, MergeRefused } = c;
  const { GIFT } = require("../../shared/numbers/money");

  // The one reader: the page, the receipt's count and an accept all read this.
  async function suggestionsFor(orgId, { importId = null } = {}) {
    const people = await livePeople(orgId);
    const onlyIds = importId ? new Set(people.filter(d => d.created_import_id === importId).map(d => d.id)) : null;
    const [pairs, bounced, giverRows, ...dis] = await Promise.all([
      duplicatePairs(orgId, people), bounceMap(orgId, people),
      query(`SELECT g.donor_id FROM gifts g WHERE g.org_id = ? AND g.donor_id IS NOT NULL AND ${GIFT("g")} GROUP BY g.donor_id`, [orgId]),
      ...["name_case", "email_bounced", "address_no_zip", "gifts_no_address"].map(k => dismissedKeys(orgId, k)),
    ]);
    const dismissed = { name_case: dis[0], email_bounced: dis[1], address_no_zip: dis[2], gifts_no_address: dis[3] };
    const rows = S.buildSuggestions({ people, pairs, bounced, givers: new Set(giverRows.map(r => r.donor_id)), dismissed, onlyIds });
    return { rows, people };
  }
  c.suggestionsFor = suggestionsFor;

  const pageOf = req => {
    const n = Number.parseInt(req.query.limit, 10), o = Number.parseInt(req.query.offset, 10);
    return { limit: Number.isFinite(n) && n > 0 ? Math.min(n, 500) : 100, offset: Number.isFinite(o) && o > 0 ? o : 0 };
  };
  const importOf = async (orgId, importId) => {
    if (!importId) return null;
    const [imp] = await query("SELECT id, name, created_at FROM imports WHERE id = ? AND org_id = ?", [String(importId), orgId]);
    return imp || false;
  };

  app.get("/data-health/suggestions", requireAuth, wrap(async (req, res) => {
    const orgId = req.user.orgId;
    const imp = await importOf(orgId, req.query.importId);
    if (imp === false) return res.status(404).json({ error: "not_found", sentence: "That import isn't one of this organization's." });
    const { rows } = await suggestionsFor(orgId, { importId: imp ? imp.id : null });
    const kind = S.isKind(String(req.query.kind || "")) ? String(req.query.kind) : null;
    const list = kind ? rows.filter(r => r.kind === kind) : rows;
    const { limit, offset } = pageOf(req);
    res.json({
      // the count at the top is the length of this list (every kind, before a filter)
      ...S.countsOf(rows), sentence: S.sentenceOf(rows, { forImport: !!imp }), measure: S.MEASURE,   // SCOPE-1 item 6
      import: imp ? { id: imp.id, name: imp.name } : null, kind, shown: list.length, offset,
      // what "Accept all" of a kind would do, said before it is pressed
      acceptAll: Object.fromEntries(S.KINDS.map(k => [k, acceptAllOf(rows, k).length])),
      rows: list.slice(offset, offset + limit),
    });
  }));

  const mergedOf = r => r.mergedIds || [r.mergedId];   // HONEST-16: a group of three merges two records in, one merge each
  // Accept all of a kind takes only the rows with a fix to make. For duplicates,
  // only high-confidence pairs from one household, each person in one pair: the
  // bulk merge's own rule. The rest stay in the queue for her to do one by one.
  function acceptAllOf(rows, kind) {
    const of = rows.filter(r => r.kind === kind && r.canAccept);
    if (kind !== "duplicate") return of;
    const used = new Set(), out = [];
    for (const r of of) {
      const ids = [r.keptId, ...mergedOf(r)];
      if (r.confidence !== "high" || r.crossHousehold || ids.some(id => used.has(id))) continue;
      ids.forEach(id => used.add(id)); out.push(r);
    }
    return out;
  }

  const appendNote = (notes, line) => (String(notes || "").trim() ? `${String(notes).trim()}\n${line}` : line);

  app.post("/data-health/suggestions/accept", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const orgId = req.user.orgId, me = await who(req), b = req.body || {};
    const imp = await importOf(orgId, b.importId);
    if (imp === false) return res.status(404).json({ error: "not_found", sentence: "That import isn't one of this organization's." });
    const { rows } = await suggestionsFor(orgId, { importId: imp ? imp.id : null });
    const byKey = new Map(rows.map(r => [`${r.kind}|${r.key}`, r]));
    let asked;
    if (b.all === true) {
      if (!S.isKind(String(b.kind || ""))) return res.status(400).json({ error: "bad_kind", sentence: "Choose which kind of suggestion to accept." });
      asked = acceptAllOf(rows, b.kind).map(r => ({ kind: r.kind, key: r.key }));
    } else {
      asked = (Array.isArray(b.items) ? b.items : []).slice(0, 2000).map(i => ({ kind: String(i && i.kind || ""), key: String(i && i.key || ""), edit: i && i.edit }));
      if (!asked.length) return res.status(400).json({ error: "nothing_chosen", sentence: "Choose at least one suggestion." });
    }
    const accepted = [], skipped = [], audit = [], touched = new Set();
    const nameBatch = newId("nfb");
    let names = 0;

    // Duplicates first, one merge each (each in its own transaction, with its own Undo).
    for (const a of asked.filter(x => x.kind === "duplicate")) {
      const r = byKey.get(`duplicate|${a.key}`);
      if (!r) { skipped.push({ kind: a.kind, key: a.key, why: "This pair isn't a suggestion any more." }); continue; }
      try {
        const into = mergedOf(r);
        for (const [i, mergedId] of into.entries()) {
          const out = await mergePeople(orgId, r.keptId, mergedId, { me, confidence: r.confidence, reasons: null, bulk: asked.length > 1 || into.length > 1, unseen: true });
          await afterMerge(orgId, r.keptId);
          if (i === 0) accepted.push({ kind: "duplicate", key: a.key, mergeId: out.mergeId, keptId: r.keptId });
          audit.push(require("./mergeGifts").auditOf(out));   // FIX-63 item 4: the row names both records
        }
      } catch (e) {
        if (!(MergeRefused && e instanceof MergeRefused)) throw e;
        skipped.push({ kind: a.kind, key: a.key, why: e.sentence });
      }
    }

    // The person record, in one transaction: names, emails, addresses.
    const rest = asked.filter(x => x.kind !== "duplicate");
    const ids = [...new Set(rest.map(a => (byKey.get(`${a.kind}|${a.key}`) || {}).donorId).filter(Boolean))];
    const live = ids.length ? await query(`SELECT id, name, email, email2, notes, address, address2, city, state, zip, email_unreachable, ${BACK.MARK.join(", ")} FROM donors WHERE org_id = ? AND id = ANY(?) AND deleted_at IS NULL`, [orgId, ids]) : [];
    const cur = new Map(live.map(d => [d.id, d]));
    const plan = [];
    for (const a of rest) {
      const r = byKey.get(`${a.kind}|${a.key}`);
      const d = r && cur.get(r.donorId);
      if (!r || !d) { skipped.push({ kind: a.kind, key: a.key, why: "This isn't a suggestion any more." }); continue; }
      let fix = r.proposal;
      if (a.edit !== undefined) {
        const e = S.cleanEdit(a.kind, a.edit);
        if (e.error) return res.status(400).json({ error: "bad_edit", sentence: e.error, key: a.key });
        fix = e.value;
      }
      if (!fix) { skipped.push({ kind: a.kind, key: a.key, why: "This one needs you to type the fix." }); continue; }
      if (a.kind === "email_bounced" && fix.email) {
        const sup = await bounceMap(orgId, [{ email: fix.email }]);
        if (sup.has(fix.email.toLowerCase())) return res.status(400).json({ error: "bad_edit", key: a.key, sentence: `${fix.email} has bounced or complained before. Type another address.` });
      }
      plan.push({ a, r, d, fix });
    }
    await withTransaction(async (client) => {
      for (const { a, r, d, fix } of plan) {
        if (a.kind === "name_case") {
          await runTx(client, "UPDATE donors SET name = ?, updated_at = NOW() WHERE id = ? AND org_id = ?", [fix.name, d.id, orgId]);
          await runTx(client, `INSERT INTO name_fixes (id, org_id, batch_id, kind, donor_id, before_name, after_name, created_by, created_by_name)
                               VALUES (?,?,?,'name_case',?,?,?,?,?)`, [newId("nf"), orgId, nameBatch, d.id, d.name, fix.name, me.id, me.name]);
          audit.push({ entityType: "donor", entityId: d.id, action: "updated", summary: "Data health suggestion: name written with capitals", before: { name: d.name }, after: { name: fix.name } });
          names++;
        } else if (a.kind === "email_bounced") {
          const next = { email: fix.email || null, email2: "email2" in fix ? fix.email2 : d.email2 };
          const note = `Email ${d.email} bounced; taken off the record from Data health${fix.email ? `, replaced by ${fix.email}` : ""}.`;
          // the bounce mark described the address that has gone, so it goes with it
          await runTx(client, `UPDATE donors SET email = ?, email2 = ?, notes = ?, email_unreachable = false, email_unreachable_at = NULL, email_unreachable_reason = NULL, updated_at = NOW()
                                WHERE id = ? AND org_id = ?`, [next.email, next.email2, appendNote(d.notes, note), d.id, orgId]);
          audit.push({ entityType: "donor", entityId: d.id, action: "updated", summary: "Data health suggestion: a bounced email taken off", before: { email: d.email, email2: d.email2 }, after: next });
        } else {
          const before = { address: d.address, address2: d.address2, city: d.city, state: d.state, zip: d.zip };
          const after = a.kind === "address_no_zip" ? { ...before, zip: fix.zip } : { ...before, ...fix };
          await runTx(client, `INSERT INTO donor_address_history (id, org_id, donor_id, source, before, after, created_by, created_by_name) VALUES (?,?,?,'edit',?::jsonb,?::jsonb,?,?)`,
            [newId("dah"), orgId, d.id, JSON.stringify(before), JSON.stringify(after), me.id, me.name]);
          await runTx(client, "UPDATE donors SET address = ?, address2 = ?, city = ?, state = ?, zip = ?, updated_at = NOW() WHERE id = ? AND org_id = ?",
            [after.address, after.address2 || null, after.city || null, after.state || null, after.zip || null, d.id, orgId]);
          if (BACK.isMove(before, after)) {   // FIX-183: "mail came back" was the old address's
            await BACK.clear((q, a) => runTx(client, q, a), orgId, d.id);
            if (d.address_unmailable) { for (const k of BACK.MARK) before[k] = d[k]; Object.assign(after, BACK.CLEARED); }
          }
          audit.push({ entityType: "donor", entityId: d.id, action: "updated", summary: a.kind === "address_no_zip" ? "Data health suggestion: a ZIP added" : "Data health suggestion: an address added", before, after });
        }
        // the record as it now stands, for the next suggestion on the same person
        cur.set(d.id, { ...d, ...(a.kind === "name_case" ? { name: fix.name } : {}) });
        touched.add(d.id);
        accepted.push({ kind: a.kind, key: a.key, donorId: d.id });
      }
    });
    if (touched.size) {
      await require("../effects/afterChange").afterChange(orgId, [...touched], { door: "data_health_suggestions" }).catch(e => console.error("[data-1] after change:", e.message));
      try { await markDonorsForGeocoding(orgId, { donorIds: [...touched] }); } catch (e) { console.error("[data-1] geocode mark:", e.message); }
    }
    if (audit.length && req.audit) req.audit.perRecord(audit);
    const n = accepted.length;
    res.status(201).json({ accepted, skipped, nameBatchId: names ? nameBatch : null,
      sentence: `${n.toLocaleString("en-US")} ${n === 1 ? "suggestion" : "suggestions"} accepted${skipped.length ? `; ${skipped.length.toLocaleString("en-US")} left in the queue` : ""}.` });
  }));

  app.post("/data-health/suggestions/dismiss", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const orgId = req.user.orgId, me = await who(req);
    const items = (Array.isArray(req.body && req.body.items) ? req.body.items : []).slice(0, 2000)
      .map(i => ({ kind: String(i && i.kind || ""), key: String(i && i.key || "") })).filter(i => S.isKind(i.kind) && i.key);
    if (!items.length) return res.status(400).json({ error: "nothing_chosen", sentence: "Choose at least one suggestion." });
    // only a suggestion that is on the list now, so a key can't name another org's person
    const { rows } = await suggestionsFor(orgId);
    const known = new Set(rows.map(r => `${r.kind}|${r.key}`));
    let n = 0;
    for (const i of items) {
      if (!known.has(`${i.kind}|${i.key}`)) continue;
      const ids = i.kind === "duplicate" ? i.key.split("|") : [];   // HONEST-16: a group's dismissal is each of its pairs'
      const keys = ids.length > 2 ? ids.flatMap((x, k) => ids.slice(k + 1).map(y => pairKey(x, y))) : [i.key];
      for (const key of keys) await run(`INSERT INTO data_health_dismissals (id, org_id, kind, key, created_by, created_by_name) VALUES (?,?,?,?,?,?) ON CONFLICT (org_id, kind, key) DO NOTHING`,
        [newId("dhd"), orgId, S.DISMISS_KIND[i.kind], key, me.id, me.name]);
      n++;
    }
    if (!n) return res.status(404).json({ error: "not_found", sentence: "Those aren't suggestions any more." });
    res.status(201).json({ dismissed: n, sentence: `${n.toLocaleString("en-US")} ${n === 1 ? "suggestion" : "suggestions"} dismissed. ${n === 1 ? "It won't" : "They won't"} come back for the same reason.` });
  }));

  app.post("/data-health/suggestions/undo", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const batchId = String((req.body && req.body.batchId) || "");
    // each person the Undo puts back, for the audit row the middleware writes (a field's History reads it)
    const fixes = await query("SELECT donor_id, before_name, after_name FROM name_fixes WHERE org_id = ? AND batch_id = ? AND kind = 'name_case' AND undone_at IS NULL", [req.user.orgId, batchId]);
    const out = await undoNameFixes(req.user.orgId, batchId, ["name_case"], "data_health_suggestions_undo");
    if (!out) return res.status(404).json({ error: "Nothing to undo." });
    if (req.audit) req.audit.perRecord(fixes.filter(f => out.donorIds.includes(f.donor_id)).map(f => ({ entityType: "donor", entityId: f.donor_id, action: "updated",
      summary: "Data health suggestion undone: the name put back", before: { name: f.after_name }, after: { name: f.before_name } })));
    res.json(out);
  }));
}

module.exports = { mount };
