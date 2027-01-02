// server/imports/semantics.js · A WORKBOOK'S PLEDGES AND FOLDS, AND WHAT AN OLDER SCREEN SENDS WITH THEM (in-kind gifts, links, twins).
//
// Moved out of server/imports/routes.js by FIX-237 item 4, because two writers now ask for it: the browser's second request, as
// before, and the finisher when that request never came (runFinish.js). All of it is one transaction. The import's own row is held
// while it is written and remembers which ones it has had, so the same pledges are never written twice, with an ID of their own or without.
// Undo's lock is held too: an import she has undone gets nothing more.
"use strict";
const DB = require("../../db"), { query, run } = DB;
const PW = require("../pledges/pledgeWrite");   // FIX-60: the one writer of a pledge and its installments
const PEOPLE = require("../core/importPeople");   // FIX-95: what a file changes on people already here
const OUTBOX = require("../shared/outbox");
const RS = require("./runSaved"), WHO = require("../core/rowPeople");
const list = v => (Array.isArray(v) ? v : []);
const PARTS = ["pledges", "inKind", "links", "reviewTwins", "merges"];
const keyOf = b => RS.partKey(PARTS.map(k => list(b[k])));

// BUILD-80 Part 9: the import's own health. Every headline stat carries the caveat while refusals exceed 5% of rows, the goal card stays
// empty, and the thank-you queue reads the largest gifts first. FIX-237: saved with the file, so an older file never puts its own over a newer one's.
async function saveFileStats(q, orgId, f) {
  if (!f || !(Number(f.rows) > 0)) return;
  await q("UPDATE orgs SET last_import_stats=? WHERE id=?", [RS.json({
    rows: Number(f.rows) || 0, refused: Number(f.refused) || 0, refusedDollars: Number(f.refusedDollars) || 0,
    largestGifts: list(f.largestGifts).slice(0, 5).map(g => ({ name: String(g.name || ""), dollars: Number(g.dollars) || 0, line: g.line || null, confirmed: false })),
    at: new Date().toISOString(),
  }), orgId]);
}

// d: { importId, money: { parseMoneyOrThrow }, recalcPledgePayment }. Gives back what POST /donors/import-semantics answers.
// late: the finisher asks, so her file's own figures stay as they were saved. held: it has Undo's lock already.
async function apply(d, orgId, who, body, { late = false, held = false } = {}) {
  const b = JSON.parse(RS.json(body)), id = RS.RUN_ID.test(String(b.importId || "")) ? String(b.importId) : null;
  const events = [];
  const go = () => DB.withAmbientTransaction(async () => {
    const [r] = id ? await query("SELECT * FROM imports WHERE id=? AND org_id=? FOR UPDATE", [id, orgId]) : [];
    if (r && (r.reversed_at || r.undo_state)) throw RS.refuse("import_undone", "This import was undone, so nothing more of it was written.");
    const s = r ? RS.parse(r.summary_json) : {}, key = keyOf(b), had = (s.semanticsWritten || {})[key];
    if (had) return { ok: true, ...had, merges: [] };
    if (!late) await saveFileStats(run, orgId, b.fileStats);
    const [f] = r ? await query("SELECT left_over FROM import_finish WHERE import_id=? AND org_id=?", [id, orgId]) : [], left = f ? RS.parse(f.left_over) : {};
    const settled = left.settled && left.semantics && keyOf(left.semantics) === key ? left.settled : null;
    const out = await write(d, orgId, who, b, id, events, settled);
    if (r) await run("UPDATE imports SET donors_merged=?, summary_json=? WHERE id=?", [out.counts.merges,
      RS.json({ ...s, semantics: out.counts, semanticsWritten: { ...(s.semanticsWritten || {}), [key]: { counts: out.counts, written: out.written } } }), id]);
    return out;
  });
  const out = id && !held ? await DB.withAdvisoryLock(`import-undo:${orgId}:${id}`, go) : await go();
  if (events.length) await OUTBOX.relay(events).catch(e => console.error("[import-semantics] relay (the sweep will):", e.message));
  return out;
}

const giftOwner = (q, orgId) => async externalId => {
  const [g] = externalId ? await q("SELECT donor_id FROM gifts WHERE org_id=? AND external_id=? LIMIT 1", [orgId, externalId]) : [];
  return g ? { id: g.donor_id } : null;
};
// Whose each row is, in the file's own transaction (q): kept with the rows for whoever writes them.
const rulesOf = async () => ({ extKey: (await import("../../shared/importShape.js")).donorIdKey, whoseId: (await import("../../shared/sheetRead/whoseId.js")).whoseId });
const settle = async (q, orgId, body) => WHO.settle(q, orgId, JSON.parse(RS.json(body)), { giftsPerson: giftOwner(q, orgId), ...await rulesOf() });

// Has this run had these ones already?
const has = (summary, body) => !!(summary.semanticsWritten || {})[keyOf(JSON.parse(RS.json(body)))];

async function write({ importId, parseMoneyOrThrow, recalcPledgePayment }, orgId, who, b, semRunId, events, settled) {
  const pledges = list(b.pledges), inKind = list(b.inKind), links = list(b.links), reviewTwins = list(b.reviewTwins), merges = list(b.merges);
  const counts = { pledges: 0, inKind: 0, links: 0, personsCreated: 0, twinsFlagged: 0, merges: 0, unresolved: [] };
  const mergeRows = [], pledgers = new Set();
  const wrotePledges = [], pledgesNotNew = [], wroteMerges = [], mergesHere = new Set();   // FIX-138: what this request wrote, and what it found already here

  // FIX-237: whose each row is was settled as the file was saved (server/core/rowPeople.js). A screen from before this build settled nothing.
  const giftsPerson = giftOwner(query, orgId), F = await WHO.finders(query, orgId, await rulesOf()), at = settled ? await WHO.now(query, orgId, settled) : null;
  const donorOf = async (kind, i, r) => (at ? at(settled[kind][i]) : F.findDonor(r.donorEmail, r.donorName, r.donorExternalId));
  // FIX-60: the run this history file is (the client mints it before the
  // gifts are written), so Undo import takes these pledges with its gifts.
  // FIX-95: and the people, links and in-kind lines this step writes, which carried no run at all.
  const createPerson = async (name, email) => {
    const id = importId("d_");
    await run(
      `INSERT INTO donors (id,org_id,name,email,stage,status,tags,notes,created_by,created_by_name,created_import_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [id, orgId, name, (email || null), "prospect", "active", JSON.stringify([]), null, who.id, who.name, semRunId]);
    counts.personsCreated++;
    return { id, name };
  };
  const linkExists = async (a, b, type) => {
    const r = await query(
      "SELECT id FROM donor_relationships WHERE org_id=? AND donor_id_a=? AND donor_id_b=? AND relationship_type=?",
      [orgId, a, b, type]);
    return r.length > 0;
  };

  for (const [i, p] of pledges.entries()) {
    const donor = await donorOf("pledges", i, p);
    if (!donor || donor.gone) { counts.unresolved.push(donor ? { kind: "pledge", reason: "gone" } : { kind: "pledge", name: p.donorName }); continue; }
    if (semRunId) await PEOPLE.snapshot(query, orgId, semRunId, [donor.id]);   // FIX-95: a pledge can move their stage
    const idem = `import:pledge:${p.externalId || `${p.donorName}:${p.amount}:${p.date || ""}`}`.slice(0, 200);
    // FIX-91: the due date the file gave. A sheet that gives only the day it was promised (dueStated, no dueDate) gave none,
    // and neither did one with no date at all: the pledge has no due date, never the day of the import.
    const due = p.dueDate || (p.dueStated ? null : p.date) || null;
    const promised = /^\d{4}-\d{2}-\d{2}$/.test(String(p.pledgedOn || "")) ? `Promised ${(await import("../../shared/displayDate.js")).displayDate(p.pledgedOn)}` : null;
    let amountCents;
    try { amountCents = parseMoneyOrThrow(p.amount, "amount"); } catch { amountCents = 0; }
    if (!(amountCents > 0)) { counts.unresolved.push({ kind: "pledge", name: p.donorName, reason: "no_amount" }); continue; }
    // FIX-60 · THE ONE PLEDGE WRITER, with its installments. The payments that
    // name this pledge are linked once it is written, and each becomes a paid
    // installment of exactly its amount, oldest first; what is left is one
    // installment due on the pledge's date. A SHELL states no schedule anybody
    // wrote down, so what is left of it has no date (never late, never chased).
    const link = async pledgeId => {
      if (p.externalId) {
        // link the payments that name this pledge in their notes
        return (await query(
          `UPDATE gifts SET pledge_id=? WHERE org_id=? AND pledge_id IS NULL AND notes ILIKE ? RETURNING id`,
          [pledgeId, orgId, `%on pledge ${p.externalId}%`])).map(r => r.id);
      }
      if (p.shell) {
        // BUILD-88a A.7 — a SHELL pledge: the export carried the payments and
        // no commitment row. Its payments are this donor's gifts whose notes
        // are in the pledge-payment family (the same BUILD-80 vocabulary that
        // made the shell); they are linked to it so the record shows twelve
        // promised and seven arrived instead of seven unrelated gifts.
        const linked = await query(
          `UPDATE gifts SET pledge_id=? WHERE org_id=? AND donor_id=? AND pledge_id IS NULL
             AND notes ~* 'pledge[[:space:]]+(payment|installment)' RETURNING id`,
          [pledgeId, orgId, donor.id]);
        counts.pledgePaymentsLinked = (counts.pledgePaymentsLinked || 0) + linked.length;
        return linked.map(r => r.id);
      }
      return [];
    };
    const wrote = await PW.writePledge({ orgId, donorId: donor.id, amountCents, dueDate: due,
      status: p.status === "fulfilled" ? "fulfilled" : "open", notes: [p.notes, promised].filter(Boolean).join(". ").slice(0, 500) || null,
      idempotencyKey: idem, createdBy: who.id, createdByName: who.name,
      importId: semRunId || "semantics:" + idem.slice(0, 120),   // SEND-GATE-1: an imported pledge is never reminded
      plan: p.shell ? { firstDue: null, undatedOk: true } : { firstDue: due, undatedOk: !due }, link },
      { afterChange: false });   // FIX-237: written with them, below
    if (!wrote.created) pledgesNotNew.push({ idem, donorId: donor.id, cents: amountCents, named: !!p.externalId });
    if (wrote.created) {
      wrotePledges.push(wrote.id);
      if (!donor.trashed) pledgers.add(donor.id);   // on somebody in the Trash it waits with them, like the pledges they had
      counts.pledges++;
      // NUMBERS-2: the linked payments decide the pledge's status (fulfilled,
      // surplus), the same as a payment recorded by hand.
      // A pledge the file called fulfilled stays so (its payments may be in no file).
      if (p.status !== "fulfilled") await recalcPledgePayment(wrote.id, orgId);
    }
  }

  for (const [i, k] of inKind.entries()) {
    const donor = await donorOf("inKind", i, { ...k, donorExternalId: null });
    if (!donor || donor.gone) { counts.unresolved.push(donor ? { kind: "in_kind", reason: "gone" } : { kind: "in_kind", name: k.donorName }); continue; }
    const note = `In-kind gift${k.description ? `: ${k.description}` : ""}${k.fmv ? ` (fair market value $${Number(k.fmv).toLocaleString()})` : " (no value stated)"}`;
    const dupe = await query(
      "SELECT id FROM interactions WHERE org_id=? AND donor_id=? AND type='in_kind' AND note=? AND date IS NOT DISTINCT FROM ?",
      [orgId, donor.id, note, k.date || null]);
    if (dupe.length) continue;
    await run(
      `INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,import_id) VALUES (?,?,?,?,?,?,?,?)`,
      [importId("int_"), orgId, donor.id, "in_kind", note, k.date || null, who.id, semRunId]);
    counts.inKind++;
  }

  for (const [i, l] of links.entries()) {
    // A gift that was still on its way when the file was saved is found by its own ID, never by a name.
    const baseDonor = at ? at(settled.links[i].base) || (l.type === "soft_credit" ? await giftsPerson(l.baseGiftExternalId) : null) : await WHO.baseOf(F, l, giftsPerson);
    if (!baseDonor) { counts.unresolved.push({ kind: l.type, name: l.personName }); continue; }
    let person = (at && at(settled.links[i].person)) || await F.findPersonByName(l.personName);
    // The Trash took this person's links with them, so a new one can't hang on them.
    const away = [baseDonor, person].find(p => p && (p.gone || p.trashed));
    if (away) { counts.unresolved.push({ kind: l.type, reason: away.gone ? "gone" : "trash" }); continue; }
    if (!person && l.personName) person = await createPerson(l.personName, "");
    if (!person) continue;
    if (person.id === baseDonor.id) {
      // The credited person grouped into the base record (a spouse on the
      // couple's shared email): a household fold, not a link — counted so
      // the summary can say where the 46 spouses went.
      counts.householdFolds = (counts.householdFolds || 0) + 1;
      continue;
    }
    if (await linkExists(person.id, baseDonor.id, l.type)) continue;
    const when = l.date ? String(l.date).slice(0, 4) : "";
    const note = l.type === "soft_credit"
      ? `Soft credit on gift ${l.baseGiftExternalId || ""} ($${Number(l.dollars || 0).toLocaleString()}${l.date ? `, ${l.date}` : ""})`
      : l.type === "matching_gift"
        ? `Corporate match by ${l.corpName} ($${Number(l.dollars || 0).toLocaleString()}${l.date ? `, ${l.date}` : ""})`
        : `$${Number(l.dollars || 0).toLocaleString()} via ${l.corpName}${when ? `, ${when}` : ""}`;
    await run(
      `INSERT INTO donor_relationships (id,org_id,donor_id_a,donor_id_b,relationship_type,notes,import_id) VALUES (?,?,?,?,?,?,?)`,
      [importId("rel_"), orgId, person.id, baseDonor.id, l.type, note, semRunId]);
    counts.links++;
  }

  for (const [i, t] of reviewTwins.entries()) {
    const donor = await donorOf("reviewTwins", i, { donorName: t.name });
    if (!donor || donor.gone) continue;
    const r = await query("SELECT tags FROM donors WHERE id=?", [donor.id]);
    let tags = [];
    try { tags = Array.isArray(r[0]?.tags) ? r[0].tags : JSON.parse(r[0]?.tags || "[]"); } catch { tags = []; }
    if (!tags.includes("possible-duplicate")) {
      tags.push("possible-duplicate");
      if (semRunId) await PEOPLE.mark(run, semRunId);   // FIX-95: kept, so Undo takes the tag off
      await run("UPDATE donors SET tags=? WHERE id=?", [JSON.stringify(tags), donor.id]);
      counts.twinsFlagged++;
    }
  }

  // BUILD-80 Part 6.2 — the merge review list, persisted: surviving donor,
  // folded identity variants (with their gift ids), reviewable and undoable.
  // BUILD-83 FIX — a merge this route cannot store is REPORTED, never skipped
  // in silence. The BUILD-82 workbook sent `folded` as a string and every one
  // of 266 folds hit a bare `continue`: the donors were merged, no undo record
  // was written, and the completion screen said "0 merges logged" while 25,300
  // rows became 25,034 donors. A shape this route does not understand is a
  // defect that must be visible on the screen that reports the import.
  //
  // It is also written in ONE round trip per import, not three per merge: 266
  // folds × (lookup + existence check + insert) is ~800 trips to the database,
  // which is minutes on a hosted one. Everything below is set-based.
  const usableMerges = [], unstorable = [];
  for (const m of merges) {
    if (!m || !m.surviving || !Array.isArray(m.folded) || !m.folded.length) unstorable.push(m);
    else usableMerges.push(m);
  }
  if (unstorable.length) {
    counts.mergesUnstorable = unstorable.length;
    counts.mergeShapeSamples = unstorable.slice(0, 3).map(m => JSON.stringify(m).slice(0, 160));
    console.error(`[import-semantics] ${unstorable.length} merge(s) could not be stored (unrecognised shape):`,
                  counts.mergeShapeSamples.join(" | "));
  }
  if (usableMerges.length) {
    // one read for what is already stored…
    // FIX-138: compared as data, not as text (the database writes JSON with its own spaces and order, so the two spellings never
    // matched and every re-import logged the fold again). One that was undone, or is on a person who has gone, is not here.
    function sorted(v) { return Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.keys(v).sort().map(key => [key, sorted(v[key])]) : v; }
    const foldKey = (donorId, surviving, folded) => JSON.stringify([donorId, surviving, sorted(folded)]);
    const already = new Map((await query(
      "SELECT id, donor_id, surviving, folded FROM import_merges WHERE org_id=? AND undone_at IS NULL", [orgId]))
      .map(r => [foldKey(r.donor_id, r.surviving, typeof r.folded === "string" ? JSON.parse(r.folded) : r.folded), r.id]));
    // …one read to resolve every surviving donor by name or email at once (or who it was settled to be)…
    const survivors = at ? m => { const p = at(settled.merges[merges.indexOf(m)]); return (p && p.id) || null; } : await WHO.whoSurvived(query, orgId, usableMerges);
    // …and one INSERT for all of them.
    const rows = [], params = [], tuples = [];
    for (const m of usableMerges) {
      const foldedJson = JSON.stringify(m.folded);
      const donorId = survivors(m);
      const prior = already.get(foldKey(donorId, m.surviving, JSON.parse(foldedJson)));
      if (prior && !mergesHere.has(prior)) { mergesHere.add(prior); mergeRows.push({ surviving: m.surviving, folded: m.folded, existing: true }); continue; }
      const id = importId("mrg_");
      params.push(id, orgId, donorId, m.surviving, foldedJson, who.id, who.name);
      tuples.push("(?,?,?,?,?,?,?)");
      rows.push({ id, surviving: m.surviving, folded: m.folded });
    }
    for (let i = 0; i < tuples.length; i += 500) {
      const slice = tuples.slice(i, i + 500);
      await run(`INSERT INTO import_merges (id,org_id,donor_id,surviving,folded,created_by,created_by_name) VALUES ${slice.join(",")}`,
                params.slice(i * 7, (i + slice.length) * 7));
    }
    wroteMerges.push(...rows.map(r => r.id));
    counts.merges = rows.length;
    mergeRows.push(...rows);
  }

  // BUILD-83 FIX (item 2) — this route reads ITS OWN writes back, so the
  // completion screen can compare every promised figure against the database
  // rather than against what the request believed it did.
  let written = null;
  {
    // FIX-138: by the ids it wrote. These two counted the whole organization's.
    const [mg] = await query("SELECT COUNT(*)::int AS c FROM import_merges WHERE org_id=? AND id = ANY(?)", [orgId, wroteMerges]);
    // A pledge that wasn't written is "already here" only when the one with its key was here before this file, and is this
    // person's. The same pledge on two rows of one file is a difference, and so is a pledge ID that is somebody else's.
    const onFile = wrotePledges.length || pledgesNotNew.length ? await query("SELECT id, idempotency_key, donor_id, amount FROM pledges WHERE org_id=? AND (id = ANY(?) OR idempotency_key = ANY(?))",
      [orgId, wrotePledges, pledgesNotNew.map(p => p.idem)]) : [];
    const mine = new Set(wrotePledges), keys = new Map(onFile.filter(r => !mine.has(r.id)).map(r => [r.idempotency_key, r]));
    const pledgesHere = new Set(pledgesNotNew.filter(p => { const h = keys.get(p.idem); return h && h.donor_id === p.donorId && (!p.named || require("../money/cents").storedCents(h.amount) === p.cents); }).map(p => p.idem)).size;
    written = { merges: mg.c, mergesHere: mergesHere.size, pledges: onFile.filter(r => mine.has(r.id)).length, pledgesHere };
  }
  // LIVE-1: the after-change step for everybody with a new pledge (a pledge isn't money, so their totals stand). Saved with the pledges, so a stop can't lose it.
  if (pledgers.size) events.push(await OUTBOX.write(orgId, "donor.changed", { door: "history_import", history: true, runTag: null, startsJourneys: false }, { donorIds: [...pledgers] }));
  return { ok: true, counts, written, merges: mergeRows };
}

// What the Imports list says about the rows that found no person to go on, by name where nobody has a record of that name. A soft
// credit's link whose gift isn't in yet is left out: the credit itself is written with its gift.
const WORDS = { pledge: ["pledge", "pledges"], in_kind: ["in-kind gift", "in-kind gifts"] };
const WHY = { no_amount: () => "Steward couldn't read the amount", gone: one => (one ? "its person was deleted for good" : "their people were deleted for good"),
  trash: one => (one ? "somebody on it is in the Trash" : "somebody on each is in the Trash"), nobody: one => `Steward couldn't tell whose ${one ? "it is" : "they are"}` };
function notPlaced(summary) {
  const groups = new Map();
  for (const u of list((summary.semantics || {}).unresolved)) {
    const kind = WORDS[u.kind] ? u.kind : "link", why = WHY[u.reason] ? u.reason : "nobody";
    if (u.kind === "soft_credit" && why === "nobody") continue;
    const k = `${kind} ${why}`; groups.set(k, [...(groups.get(k) || []), u]);
  }
  return [...groups].map(([k, us]) => {
    const [kind, why] = k.split(" "), n = us.length, one = n === 1, [a, b] = WORDS[kind] || ["link between two people", "links between two people"];
    const names = us.map(u => String(u.name || "").trim()).filter(Boolean), more = n - Math.min(3, names.length);
    const said = names.length ? `: ${[...names.slice(0, 3), ...(more ? [`${more.toLocaleString("en-US")} more`] : [])].join(", ").replace(/, ([^,]*)$/, " and $1")}` : "";
    return `${n.toLocaleString("en-US")} ${one ? a : b} in this file ${one ? "wasn't" : "weren't"} added, because ${WHY[why](one)}${said}.`;
  });
}

module.exports = { apply, saveFileStats, settle, has, notPlaced };
