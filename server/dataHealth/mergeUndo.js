// server/dataHealth/mergeUndo.js · FIX-275. THE ONE UNDO OF A MERGE, IN ANY ORDER.
//
// Data health, the Merge window, an event's list, "Split them back into a household" and the assistant all undo a merge here, inside the
// caller's transaction, with the organization's merge lock held.
//
//   undoOne      one merge undone: each person gets back what was theirs, and what somebody changed since stays (mergeUndoKeeps.js),
//                every row the merge moved points back, every row it set aside returns
//   undoMergeIn  the same when newer merges into the same person still stand. Their copies and their rows were taken while the older
//                merge was there, so they come off first, newest first; the one asked for is undone; and they are made again, oldest
//                first, under the same id, day, author, choices and "Same gift" answers. All of it, or nothing.
//
// A merge that was only made again is not news: its timeline note, its signal and its place on the clock are the ones it had, no gift is
// said to have been deleted or put back, and the press is one line in each person's History.
"use strict";
const DB = require("../../db"), { queryTx, runTx } = DB;
const { sql } = require("../db/sql");
const SIG = require("../core/signals"), MG = require("./mergeGifts"), PARTS = require("../donors/mergeParts"), GIFT_ROWS = require("./mergeGiftRows");
const MARKS = require("./mergeMarks"), TRASH = require("./mergeFromTrash"), KEEPS = require("./mergeUndoKeeps"), { ready, readyUnder } = require("./mergeUndoCopies"), { linesOf } = require("./mergeUndoWords");

const NONE = async () => new Set();   // `hides`: which of these people the one pressing may not see (server/donors/householdSplit.js)
const ANOTHER = "another record";
const PART = name => require("../core/takeBack").part(name);   // a Top 100 place is Programs' (server/majorGifts/takeBack.js)

module.exports = function build({ Refused, mergeOn, donorCols, UNDO_DAYS }) {
// Refuses, in words, a merge that can't be undone now. The people are locked in id order, as every writer does (donorSummary.js LOCK_PEOPLE).
async function mayUndo(client, orgId, m, hides) {
  if (!m) { const e = new Refused("That merge isn't on file."); e.status = 404; throw e; }
  if (m.undone_at) throw new Refused("That merge was already undone.");
  if (Date.now() - new Date(m.created_at).getTime() > UNDO_DAYS * 86400000) throw new Refused(`A merge can be undone for ${UNDO_DAYS} days. This one is older.`);
  const both = await queryTx(client, "SELECT id, deleted_at, erased_at FROM donors WHERE org_id=? AND id = ANY(?) ORDER BY id FOR UPDATE", [orgId, [m.kept_id, m.merged_id]]);
  const kept = both.find(d => d.id === m.kept_id), gone = both.find(d => d.id === m.merged_id);
  if ((kept && kept.erased_at) || (gone && gone.erased_at)) throw new Refused("This person was erased, so the merge can't be undone.");   // FIX-241
  if (!kept || kept.deleted_at) {
    const [on] = await queryTx(client, "SELECT kept_id, kept_name FROM donor_merges WHERE org_id=? AND merged_id=? AND undone_at IS NULL ORDER BY created_at DESC LIMIT 1", [orgId, m.kept_id]);
    throw new Refused(on ? `${m.kept_name} was later merged into ${(await hides([on.kept_id])).has(on.kept_id) ? ANOTHER : on.kept_name}. Undo that merge first, then this one.`
      : `${m.kept_name} is in the Trash. Restore them first, then undo this merge.`);
  }
  if (!gone || !gone.deleted_at) throw new Refused(`${m.merged_name} is already back on file.`);
}
// Steward's own jobs can write for the record that is away: a giving rhythm and a score, both worked out from the gifts, and an open next
// step. Each gives way to the one coming back (FIX-251, FIX-275); the step is Outreach's to close.
async function lateWork(client, orgId, m) {
  const back = new Set([...(m.moved || []), ...(m.set_aside || [])].map(x => x.table));
  for (const t of ["donor_rhythm", "donor_scores"]) if (back.has(t)) await runTx(client, sql`DELETE FROM ${sql.ident(t)} WHERE org_id=${orgId} AND donor_id=${m.merged_id}`);
  if (back.has("threads")) await PARTS.lateSteps(client, { orgId, m });
}
// A job may be saving one of those at this very moment: it isn't there to give way until it is saved, and then the row coming back is refused
// as a second one. So it gives way then, and the row comes back.
const JOBS_WRITE = new Set(["donor_rhythm", "donor_scores", "threads"]);
async function comesBack(client, orgId, m, table, write) {
  if (!JOBS_WRITE.has(table)) return write();
  await client.query("SAVEPOINT dh_late");
  try { await write(); }
  catch (e) {
    if (e.code !== "23505") throw e;
    await client.query("ROLLBACK TO SAVEPOINT dh_late");
    await lateWork(client, orgId, m);
    await write();
  }
  await client.query("RELEASE SAVEPOINT dh_late");
}
// What had changed since a merge that has been made again: it is in the record by now, so the merge carries the words (no name, no value of theirs).
const sinceBefore = m => (m.kept_after && m.kept_after.__since) || { notes: [], marks: { both: [], deceased: false, changed: false } };

// One merge undone. `later`: others into the same person stand, or stood a moment ago and are about to be made again. `again`: this one is
// taken off only to be made again, so a next step somebody has open stays where it is (Outreach's goesBack).
async function undoOne(client, orgId, mergeId, me, { bothLive = false, later = false, again = false, hides = NONE } = {}) {
      const [m] = await queryTx(client, "SELECT *, created_at::text AS at FROM donor_merges WHERE id=? AND org_id=? FOR UPDATE", [mergeId, orgId]);
      await mayUndo(client, orgId, m, hides);
      await ready(queryTx, client, orgId, m);   // a merge from before kept_after
      const was = await MARKS.copiesToRestore(queryTx, client, orgId, m);   // both exactly as they were, but for a no set since (FIX-137)
      const cols = await donorCols();
      const restore = (snap, id) => runTx(client,
        `UPDATE donors SET (${cols.join(", ")}) = (SELECT ${cols.map(c => "r." + c).join(", ")} FROM jsonb_populate_record(NULL::donors, ?::jsonb) r) WHERE id=? AND org_id=?`,
        [JSON.stringify(snap), id, orgId]);
      await require("../core/importPeople").unmerged((q, a) => queryTx(client, q, a), orgId, m.id, m.kept_id);   // FIX-95
      // The kept record first: it may hold a unique value (an EIN) the merged one has to take back.
      await restore(was.kept, m.kept_id);
      await restore(was.merged, m.merged_id);
      await lateWork(client, orgId, m);
      // Every moved row points back at the person it came from.
      for (const mv of m.moved || []) {
        if (mv.arrays && mv.arrays.length) {
          // An array pointer goes back to the exact array it held, if the row
          // still names the kept person (it was not edited away since).
          for (const a of mv.arrays) {
            await runTx(client, `UPDATE ${mv.table} SET ${mv.column}=?::text[] WHERE org_id=? AND id=? AND ?=ANY(${mv.column})`,
              [a.before, orgId, a.id, m.kept_id]);
          }
        } else if (mv.ids && mv.ids.length) {
          await comesBack(client, orgId, m, mv.table, () => runTx(client, `UPDATE ${mv.table} SET ${mv.column}=? WHERE org_id=? AND ${mv.column}=? AND id = ANY(?)`, [m.merged_id, orgId, m.kept_id, mv.ids]));
        } else if (mv.keys && mv.keys.length) {
          for (const k of mv.keys) {
            const cols2 = Object.keys(k);
            await comesBack(client, orgId, m, mv.table, () => runTx(client, `UPDATE ${mv.table} SET ${mv.column}=? WHERE org_id=? AND ${mv.column}=?${cols2.map(c => ` AND ${c}=?`).join("")}`,
              [m.merged_id, orgId, m.kept_id, ...cols2.map(c => k[c])]));
          }
        }
      }
      const letters = await GIFT_ROWS.follow(client, orgId, m, { again });   // FIX-249: and what was written since about the gifts that went back
      // Every row set aside comes back whole.
      // FIX-48: unless what it hung from has gone since. A soft credit set
      // aside on a gift that was then deleted would have gone with that gift
      // (the delete cascades), so it stays gone; re-inserting it broke the
      // foreign key and the whole Undo answered 500.
      // And a soft credit that comes back is sized to its gift as the gift is
      // NOW: a gift cut from $100.10 to $40 after the merge had its credit put
      // back at $100.10, more than the gift (numbers1-foot, 10-run CI).
      const resized = new Set();
      for (const s of m.set_aside || []) {
        await client.query("SAVEPOINT dh_aside");
        try {
          // REDTEAM-2: the table the merge record names (a MERGE_REFS table, or one an older
          // merge set aside), quoted as a name, so it can only ever be a table.
          const tbl = sql.ident(s.table);
          const row = s.table === "portfolio_members" ? await PART("placeBack")((q, a) => queryTx(client, q, a), (q, a) => runTx(client, q, a), orgId, s.row) : s.row;
          await comesBack(client, orgId, m, s.table, () => runTx(client, sql`INSERT INTO ${tbl} SELECT * FROM jsonb_populate_record(NULL::${tbl}, ${JSON.stringify(row)}::jsonb)`));
          await client.query("RELEASE SAVEPOINT dh_aside");
          if (s.table === "gift_soft_credits" && s.row && s.row.gift_id) resized.add(s.row.gift_id);
        } catch (e) {
          if (e.code !== "23503" && e.code !== "23505") throw e;   // 23505: FIX-275, they were given one since; that one stays
          await client.query("ROLLBACK TO SAVEPOINT dh_aside");
        }
      }
      for (const giftId of resized)
        for (const sql of require("../donors/donorSummary").SOFT_CREDIT_RESIZE) await client.query(sql, [giftId, orgId]);
      if (m.note_id) await runTx(client, "DELETE FROM interactions WHERE id=? AND org_id=?", [m.note_id, orgId]);
      // Gifts given to the kept person since the merge stay with them, and a
      // gift edited, split or refunded since changes what the snapshot says.
      // NUMBERS-1: so both summaries are recomputed by the one statement, which
      // writes only what differs: a person whose gifts did not change comes
      // back exactly as they were (the random test: merge, split, undo; merge,
      // edit a date, undo).
      await MG.putBack(client, orgId, m.gift_undo, me);   // FIX-63 item 4: the copies the merge took off, and each thank-you as it was
      await GIFT_ROWS.stepsOfGone(client, orgId, m);   // FIX-249
      for (const id of [m.kept_id, m.merged_id]) {
        {
          // NUMBERS-1: the whole summary, by the one statement. This set the
          // total, count and date but left the last gift's AMOUNT at the
          // snapshot's, so a refund between the merge and its undo left it wrong.
          await require("../../shared/numbers/donorTotals").recomputeStoredTotals((s, a) => runTx(client, s, a), orgId, [id]);   // NUMBERS-6
        }
      }
      await runTx(client, "UPDATE donor_merges SET undone_at=NOW(), undone_by=?, undone_by_name=?, kept_after=NULL WHERE id=? AND org_id=?", [me.id, me.name, m.id, orgId]);
      await readyUnder(queryTx, client, orgId, m);
      await require("../core/ownRules").ask("donors", "unmerged", (q, a) => queryTx(client, q, a), orgId, m.id, m.kept_id);   // FIX-181
      await SIG.forget(orgId, "people.merged", m.id, { on: client });
      const t = bothLive ? null : await TRASH.putBack(DB, client, orgId, m, me, later);   // FIX-137: the one who came from the Trash goes back there
      const [gifts] = await queryTx(client, "SELECT id FROM gifts WHERE org_id=? AND donor_id=? AND created_at > ?::timestamptz AND refund_of IS NULL LIMIT 1", [orgId, m.kept_id, m.at]);
      return { m, t, letters, was, notes: [...sinceBefore(m).notes, ...was.notes, ...(gifts ? [{ what: "gifts", who: "kept" }] : [])] };
}

const rowOf = async (client, orgId, id) => (await queryTx(client, "SELECT to_jsonb(d.*) AS j FROM donors d WHERE id=? AND org_id=?", [id, orgId]))[0].j;
// A newer merge that can't be taken off, or made again, stops the press, and nothing is saved.
const withThis = async (l, hides, fn) => {
  try { return await fn(); }
  catch (e) {
    if (!(e instanceof Refused) && !/^23/.test(String(e.code || "")) && !/^merge (did not foot|changed Lifetime)/.test(String(e.message))) throw e;
    const who = (await hides([l.merged_id])).has(l.merged_id) ? ANOTHER : l.merged_name;
    throw new Refused(`Something changed since ${who} was merged into this record, so Steward can't take this one out from under it. Nothing was changed. Undo the merge of ${who} first.`);
  }
};

async function undoMergeIn(client, orgId, mergeId, me, { bothLive = false, hides = NONE } = {}) {   // bothLive: FIX-137, the household split needs both on file
  const [m] = await queryTx(client, "SELECT *, created_at::text AS at FROM donor_merges WHERE id=? AND org_id=? FOR UPDATE", [mergeId, orgId]);
  if (m && !m.undone_at) await queryTx(client, `SELECT id FROM donors WHERE org_id=? AND id IN (SELECT UNNEST(ARRAY[kept_id, merged_id]) FROM donor_merges WHERE org_id=? AND kept_id=? AND undone_at IS NULL AND created_at >= ?::timestamptz) ORDER BY id FOR UPDATE`, [orgId, orgId, m.kept_id, m.at]);
  await mayUndo(client, orgId, m, hides);
  const later = await queryTx(client, `SELECT m.*, m.created_at::text AS at, (SELECT to_jsonb(i.*) FROM interactions i WHERE i.id = m.note_id AND i.org_id = m.org_id) AS note, (SELECT to_jsonb(d.deleted_at) FROM donors d WHERE d.id = m.merged_id AND d.org_id = m.org_id) AS gone_at,
      (SELECT to_jsonb(s.*) FROM person_signals s WHERE s.org_id = m.org_id AND s.kind = 'people.merged' AND s.source_id = m.id LIMIT 1) AS told
    FROM donor_merges m WHERE m.org_id=? AND m.kept_id=? AND m.undone_at IS NULL AND m.id<>? AND (m.created_at, m.id) > (?::timestamptz, ?) ORDER BY m.created_at DESC, m.id DESC FOR UPDATE OF m`, [orgId, m.kept_id, m.id, m.at, m.id]);
  const before = later.length ? await photograph(client, orgId, m, later) : null;
  for (const l of later) {
    l.off = await withThis(l, hides, () => undoOne(client, orgId, l.id, me, { bothLive: true, again: true }));
  }
  const { t, letters, was, notes } = await undoOne(client, orgId, mergeId, me, { bothLive, later: later.length > 0, hides });
  for (const l of later.slice().reverse()) await withThis(l, hides, () => makeAgain(client, orgId, l, before, notes, m.merged_id));
  if (later.length) await asOnePress(client, orgId, m, later, before);

  const hidden = later.length ? await hides(later.map(l => l.merged_id)) : new Set();
  const marks = { ...was.marks, changed: was.marks.changed || notes.length > 0 || later.length > 0 };
  const lines = linesOf({ notes, again: was.again, kept: m.kept_name, other: m.merged_name, later: later.map(l => (hidden.has(l.merged_id) ? ANOTHER : l.merged_name)).reverse(), marks: was.marks });
  return { undone: true, keptId: m.kept_id, mergedId: m.merged_id, names: { kept: m.kept_name, merged: m.merged_name }, letters, said: was.said, ...t, lines, plain: !lines.changed.length && !lines.still.length && !(t && t.why),
    sentence: [TRASH.undoSentence(t, marks), lines.said].filter(Boolean).join(" ") };
}

// What the newer merges and the kept person were before the press.
async function photograph(client, orgId, m, later) {
  const took = later.flatMap(l => ((l.gift_undo && l.gift_undo.removed) || []).map(s => s.gift.id));
  const [{ at }] = await queryTx(client, "SELECT clock_timestamp()::text AS at", []);
  return { at, now: await rowOf(client, orgId, m.kept_id), took, words: await PARTS.wordsNow(client, { orgId, keptId: m.kept_id }),
    told: took.length ? (await queryTx(client, "SELECT id FROM person_signals WHERE org_id=? AND source_id = ANY(?::text[])", [orgId, took])).map(r => r.id) : [] };
}

// A newer merge, made again as it was.
async function makeAgain(client, orgId, l, before, undoneNotes, outId) {
  const first = await rowOf(client, orgId, l.kept_id), other = await rowOf(client, orgId, l.merged_id), by = { id: l.created_by, name: l.created_by_name, admin: true };
  // "Same gift": the copies she said were one gift, unless the other copy went back with the person just taken out.
  const took = ((l.gift_undo && l.gift_undo.removed) || []).map(s => s.gift.id);
  const pairs = took.length ? await MG.pairs((s, a) => queryTx(client, s, a), orgId, l.kept_id, l.merged_id, { by, keptId: l.kept_id }) : [];
  const oneGift = took.filter(id => pairs.some(p => p.gifts.some(g => g.id === id)));
  await mergeOn(client, orgId, l.kept_id, l.merged_id, { choices: KEEPS.choicesAgain(l, first, other), me: by, confidence: l.confidence, reasons: l.reasons, bulk: l.bulk, oneGift, unseen: false, fromTrash: false,
    since: await require("../../routes/crm").reportHooks.thanksSince(orgId), againId: l.id });
  const [now] = await queryTx(client, "SELECT note_id, moved, set_aside, kept_after FROM donor_merges WHERE id=? AND org_id=?", [l.id, orgId]);
  const aside = await stillAside(client, orgId, l, now, outId);
  // Its own line on the timeline, its own signal, its own day.
  await runTx(client, "DELETE FROM interactions WHERE id=? AND org_id=?", [now.note_id, orgId]);
  if (l.note) await runTx(client, "INSERT INTO interactions SELECT * FROM jsonb_populate_record(NULL::interactions, ?::jsonb)", [JSON.stringify(l.note)]);
  await SIG.forget(orgId, "people.merged", l.id, { on: client });
  if (l.told) await runTx(client, "INSERT INTO person_signals SELECT * FROM jsonb_populate_record(NULL::person_signals, ?::jsonb)", [JSON.stringify(l.told)]);
  const went = new Set(undoneNotes.filter(n => n.who === "other").map(n => `${n.what} ${n.item || ""}`));   // it left with the person taken out
  const was = sinceBefore(l).marks, off = l.off.was.marks, both = [...new Set([...was.both, ...off.both])];
  const since = { notes: l.off.notes.filter(n => n.what !== "gifts" && !went.has(`${n.what} ${n.item || ""}`)), marks: { both, deceased: was.deceased || off.deceased, changed: was.changed || off.changed } };
  await runTx(client, "UPDATE donor_merges SET created_at=?::timestamptz, from_trash=?::jsonb, note_id=?, moved=?::jsonb, set_aside=?::jsonb, kept_after = kept_after || jsonb_build_object('__since', ?::jsonb) WHERE id=? AND org_id=?",
    [l.at, l.from_trash && JSON.stringify(l.from_trash), l.note ? l.note_id : null, JSON.stringify(aside.moved), JSON.stringify(aside.set_aside), JSON.stringify(since), l.id, orgId]);
  // What somebody had taken off the record since stays off, and nobody is said to have changed it.
  await require("../core/importPeople").putBackIsNobody((s, a) => queryTx(client, s, a));
  const off2 = KEEPS.stillOff({ after: l.off.m.kept_after, now: before.now, first, last: await rowOf(client, orgId, l.kept_id) });
  await runTx(client, "UPDATE donors SET deleted_at=?::timestamptz WHERE id=? AND org_id=?", [l.gone_at, l.merged_id, orgId]);
  const cols = Object.keys(off2);
  if (cols.length) await runTx(client, `UPDATE donors SET (${cols.join(", ")}) = (SELECT ${cols.map(c => "r." + c).join(", ")} FROM jsonb_populate_record(NULL::donors, ?::jsonb) r) WHERE id=? AND org_id=?`, [JSON.stringify(off2), l.kept_id, orgId]);
}

// A row the merge had set aside because the kept person had one like it. If they have let go of theirs since (left the group, closed the
// step), making the merge again would hand them the other person's: it is set aside again. Unless the one like it belonged to the person
// just taken out (`outId`), and left with them. What makes two rows alike, and the column that names the person:
const TWINS = { threads: { by: [], who: "donor_id" }, group_members: { by: ["group_id"], who: "donor_id" }, portfolio_members: { by: ["list_id"], who: "donor_id" }, volunteer_group_members: { by: ["group_id"], who: "person_id" } };
async function stillAside(client, orgId, l, now, outId) {
  const moved = now.moved || [], set_aside = (now.set_aside || []).slice(), closeUp = [];
  for (const s of l.set_aside || []) {
    const tw = TWINS[s.table], tbl = tw && sql.ident(s.table), like = tw && [sql`org_id = ${orgId}`, ...tw.by.map(c => sql`${sql.ident(c)} = ${s.row[c]}`)];
    const mv = tw && moved.find(x => x.table === s.table), mine = mv && (mv.ids ? mv.ids.includes(s.row.id) : (mv.keys || []).some(k => tw.by.every(c => k[c] === s.row[c])));
    if (mine) {
      const still = s.table === "threads" ? sql` AND (closed_at IS NULL OR closed_at > ${l.at}::timestamptz)` : sql``;
      const [theirs] = await queryTx(client, sql`SELECT 1 AS n FROM ${tbl} WHERE ${sql.join([...like, sql`${sql.ident(tw.who)} = ${outId}`], sql` AND `)}${still} LIMIT 1`);
      if (theirs || (s.table === "threads" && s.row.closed_at)) continue;
      await runTx(client, sql`DELETE FROM ${tbl} WHERE ${sql.join([...like, mv.ids ? sql`id = ${s.row.id}` : sql`${sql.ident(tw.who)} = ${l.kept_id}`], sql` AND `)}`);
      if (mv.ids) mv.ids = mv.ids.filter(id => id !== s.row.id); else mv.keys = mv.keys.filter(k => !tw.by.every(c => k[c] === s.row[c]));
      set_aside.push(s);
    }
    if (s.table === "portfolio_members" && set_aside.some(x => x.table === s.table && x.row.id === s.row.id)) closeUp.push(set_aside.find(x => x.table === s.table && x.row.id === s.row.id).row);
  }
  // Taking the merge off had opened a place on a Top 100 list for the other person (placeBack): it closes again.
  for (const r of closeUp) await PART("placeGone")((q, a) => runTx(client, q, a), orgId, r);
  // A gift or pledge on its way in through the other person's old page is on the list before it is saved (joinSaved): it stays on it.
  for (const t of ["gifts", "pledges", "memberships"]) {
    const of = list => list.find(x => x.table === t && x.column === "donor_id"), was = of(l.moved || []), ids = (was && was.ids) || [], mv = of(moved);
    const there = new Set(ids.length ? (await queryTx(client, sql`SELECT id FROM ${sql.ident(t)} WHERE org_id = ${orgId} AND id = ANY(${ids}::text[])`)).map(r => r.id) : []);
    const coming = ids.filter(id => !there.has(id) && !(mv && mv.ids.includes(id)));
    if (coming.length) { if (mv) mv.ids.push(...coming); else moved.push({ table: t, column: "donor_id", ids: coming }); }
  }
  return { moved, set_aside };
}

// Everything above is one press: one line in each person's History, no gift said to be deleted or put back that is where it was, and a
// thank-you somebody has worked on reads as they left it.
async function asOnePress(client, orgId, m, later, before) {
  const again = await queryTx(client, "SELECT gift_undo, moved FROM donor_merges WHERE org_id=? AND id = ANY(?::text[])", [orgId, later.map(l => l.id)]);
  const off = new Set(again.flatMap(a => ((a.gift_undo && a.gift_undo.removed) || []).map(s => s.gift.id)));
  await runTx(client, "DELETE FROM person_signals WHERE org_id=? AND source_id = ANY(?::text[]) AND id <> ALL(?::text[]) AND (source_id = ANY(?::text[]) OR facts ->> 'what' = 'deleted')", [orgId, before.took, before.told, [...off]]);
  await PARTS.wordsBack(client, { orgId, keptId: m.kept_id, was: before.words });
  const others = new Set(again.flatMap(a => (a.moved || []).filter(x => x.table === "person_changes").flatMap(x => x.ids || [])));
  const rows = await queryTx(client, "SELECT id, donor_id, before, after FROM person_changes WHERE org_id=? AND donor_id = ANY(?::text[]) AND created_at >= ?::timestamptz AND created_at > NOW() ORDER BY created_at, id", [orgId, [m.kept_id, m.merged_id], before.at]);
  const drop = [];
  for (const id of [m.kept_id, m.merged_id]) {
    const mine = rows.filter(r => r.donor_id === id && !others.has(r.id)), b = {}, a = {};
    for (const r of mine) for (const c of Object.keys(r.after)) { if (!(c in a)) b[c] = r.before[c] ?? null; a[c] = r.after[c]; }
    for (const c of Object.keys(a)) if (KEEPS.same(b[c], a[c])) { delete a[c]; delete b[c]; }
    const [line, ...rest] = mine;
    drop.push(...rest.map(r => r.id));
    if (line && Object.keys(a).length) await runTx(client, "UPDATE person_changes SET before=?::jsonb, after=?::jsonb WHERE id=? AND org_id=?", [JSON.stringify(b), JSON.stringify(a), line.id, orgId]);
    else if (line) drop.push(line.id);
  }
  drop.push(...rows.filter(r => others.has(r.id)).map(r => r.id));
  if (drop.length) await runTx(client, "DELETE FROM person_changes WHERE org_id=? AND id = ANY(?::text[])", [orgId, drop]);
}

return { undoMergeIn };
};
