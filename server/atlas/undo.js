// server/atlas/undo.js · FIX-198. UNDO, FOR ONE LINE OR A WHOLE REQUEST, AND WHAT IT SAYS ABOUT WHAT STAYED.
//
// "Undo all of it" on a gift with a receipt answered "Undone." while the gift was still on file: the refusal was read by
// one line's Undo (ATLAS-21) and dropped by the whole request's. Now both read one answer. Each line comes off or says
// why it stayed; the reason is the refusal's own (the gift route, the pledge route), never guessed. A request is marked
// undone only when nothing stayed, so what stayed keeps its tick and its Undo and she can press again.
// Nothing here voids a receipt or forces a delete: it presses the same routes she would, as her.
"use strict";

const GA = require("./groupAsk");
const { namesOf, notesOnFile } = require("../core/orgRow");
const RECEIPT = "A gift with a receipt can't be removed until the receipt is voided, on the person's profile.";
const LEASE_MINUTES = 5;   // a press that died part way stops blocking the next one after this
const SHOWN = 5;

// Why one of Steward's routes said no, in a sentence, or null when it gave no reason she can use.
function reasonOf(r) {
  const b = (r && r.body) || {};
  if (b.error === "receipt_active") return RECEIPT;
  if (typeof b.sentence === "string" && b.sentence) return b.sentence;
  return b.error === "has_refunds" && b.message ? b.message : null;
}
const andStop = s => (/[.!?]$/.test(s) ? s : `${s}.`);

// The line as a thing on file: a gift says whose it is, a group's line only its first sentence.
function thing(a, names) {
  let s = String(a.line || "").trim();
  if (GA.GROUP_KINDS.has(a.kind)) s = s.replace(/\.\s[\s\S]*$/, "");
  s = s.replace(/\.$/, "");
  const who = (a.kind === "gift" || a.kind === "pledge") && names.get(a.donor_id);
  return who && !s.includes(who) ? `${s} from ${who}` : s;
}
// stays: [{ a, reason }] → what is still on file, and why. Each reason once.
function stayedSentence(stays, names = new Map()) {
  const n = stays.length;
  if (!n) return null;
  const said = [...new Set(stays.map(s => s.reason).filter(Boolean))];
  const bare = stays.filter(s => !s.reason).length;
  const why = [...said.map(andStop), ...(bare ? [`Remove ${n === 1 ? "it" : bare === n ? "them" : bare === 1 ? "the other one" : "the others"} from the person's profile.`] : [])];
  const list = stays.slice(0, SHOWN).map(s => thing(s.a, names)).join("; ") + (n > SHOWN ? `; and ${n - SHOWN} more` : "");
  return `${n === 1 ? "One thing couldn't be undone and is" : `${n} things couldn't be undone and are`} still on file: ${list}. ${why.join(" ")}`;
}
const lineStayed = reason => `That couldn't be undone, so it is still on file. ${reason ? andStop(reason) : "Remove it from the person's profile."}`;

// ctx: { query, run, parse, actor, asHer(req, method, path, body), engine(), syncFromCards(orgId, requestId) }
function make({ query, run, parse, actor, asHer, engine, syncFromCards }) {
  // One press at a time for a request, across tabs and servers: the second is told so, and takes nothing back twice.
  // A mark with an age, not a held lock, so a press never keeps a database connection while its routes need theirs.
  async function oneAtATime(orgId, requestId, fn) {
    if (!requestId) return { value: await fn() };
    const took = await run(`UPDATE voice_memos SET read = jsonb_set(COALESCE(read, '{}'::jsonb), '{undoing}', to_jsonb(NOW()))
                             WHERE id=? AND org_id=? AND COALESCE((read->>'undoing')::timestamptz < NOW() - make_interval(mins => ?::int), true)`, [requestId, orgId, LEASE_MINUTES]);
    if (!took || !took.changes) {
      const [there] = await query("SELECT 1 FROM voice_memos WHERE id=? AND org_id=?", [requestId, orgId]);
      return there ? { busy: true } : { value: await fn() };   // a line whose request is gone has nobody to wait for
    }
    try { return { value: await fn() }; }
    finally { await run("UPDATE voice_memos SET read = read - 'undoing' WHERE id=? AND org_id=?", [requestId, orgId]); }
  }

  // Takes one line back. { undone: how many changes came off, stayed: null | { reason } }.
  async function undoAction(req, a) {
    const orgId = req.user.orgId, who = actor(req);
    let undone = 0, stayed = null;
    if (GA.GROUP_KINDS.has(a.kind)) {   // ATLAS-7: a group plan's own actions
      ({ undone, stayed } = await GA.undoLine({ query, orgId, asHer: (method, path, body) => asHer(req, method, path, body) }, a));
    } else if (a.run_id) {
      const writes = await query("SELECT * FROM agent_writes WHERE org_id=? AND run_id=? AND undone_at IS NULL ORDER BY created_at DESC, id DESC", [orgId, a.run_id]);
      for (const w of writes) {
        const r = await engine().agentUndoWrite(w, orgId).catch(e => { console.error("[atlas] undo: a change stayed:", w.entity_table, e.message); return { ok: false }; });
        if (r.ok) { undone++; await run("UPDATE agent_writes SET undone_at=NOW(), undone_by=?, undone_by_name=? WHERE id=? AND org_id=?", [who.id, who.name, w.id, orgId]); }
        else stayed = { reason: null };
      }
      if (stayed && undone) stayed = { reason: "Part of it came off. Remove the rest from the person's profile." };
    } else if (a.card_id && (a.kind === "gift" || a.kind === "pledge")) {   // ATLAS-21: a pledge's Undo removes the pledge it wrote
      const [m] = await query("SELECT cards FROM voice_memos WHERE id=? AND org_id=?", [a.request_id, orgId]);
      const c = (parse(m && m.cards) || []).find(x => x.id === a.card_id) || {};
      const [table, id] = a.kind === "gift" ? ["gifts", c.giftId] : ["pledges", c.pledgeId];
      if (!id) stayed = { reason: null };
      else {
        const d = await asHer(req, "DELETE", `/${table}/${encodeURIComponent(id)}`);
        if (d.status < 300) undone++;
        // Refused is still on file only while it is: one already gone (the profile, another tab) has nothing left to take back.
        else if ((await query(`SELECT 1 FROM ${table} WHERE id=? AND org_id=?`, [id, orgId])).length) stayed = { reason: reasonOf(d) };
      }
    }
    if (!stayed) await run("UPDATE atlas_actions SET state='undone', undoable=false, undone_at=NOW(), updated_at=NOW() WHERE id=? AND org_id=?", [a.id, orgId]);
    return { undone, stayed };
  }

  // A detail she kept as a note was filed by its card, so its line has no Undo of its own. While the note is there, it stayed.
  async function notesKept(orgId, requestId) {
    const lines = await query("SELECT * FROM atlas_actions WHERE org_id=? AND request_id=? AND kind='held_back' AND state='done' AND undoable=false", [orgId, requestId]);
    if (!lines.length) return [];
    const wrote = await query(`SELECT w.entity_id AS id FROM voice_memos m JOIN agent_writes w ON w.org_id=m.org_id AND m.run_ids @> to_jsonb(w.run_id) AND w.tool='log_note' AND w.undone_at IS NULL
                                WHERE m.org_id=? AND m.id=? AND NOT EXISTS (SELECT 1 FROM atlas_actions a WHERE a.org_id=m.org_id AND a.request_id=m.id AND a.run_id=w.run_id)`, [orgId, requestId]);
    const there = wrote.length ? await notesOnFile(query, orgId, wrote.map(w => w.id)) : [];
    return lines.slice(0, there.length).map(a => ({ a, reason: null }));
  }

  // The whole request: what waits is let go first (each card its own No, so no other tab can still record it), then
  // everything that can come off does, newest first. { undone, stays, sentence }.
  async function undoRequest(req, requestId) {
    const orgId = req.user.orgId;
    for (const a of await query("SELECT card_id FROM atlas_actions WHERE org_id=? AND request_id=? AND state='waiting' AND card_id IS NOT NULL", [orgId, requestId]))
      await asHer(req, "POST", `/voice/memos/${requestId}/cards/${a.card_id}/no`, {});
    await syncFromCards(orgId, requestId);
    await require("./waiting").discardProposal({ query, run }, orgId, requestId);
    await run("UPDATE atlas_actions SET state='discarded', waits=false WHERE org_id=? AND request_id=? AND state='waiting'", [orgId, requestId]);
    let undone = 0, stays = [];
    const seen = new Set();
    for (let pass = 0; pass < 3; pass++) {   // a Record already on its way when she pressed lands as one more line
      const rows = (await query("SELECT * FROM atlas_actions WHERE org_id=? AND request_id=? AND state='done' AND undoable=true ORDER BY created_at DESC, id DESC", [orgId, requestId])).filter(a => !seen.has(a.id));
      if (!rows.length) break;
      for (const a of rows) {
        seen.add(a.id);
        const r = await undoAction(req, a);
        if (r.undone > 0) undone++;
        if (r.stayed) stays.push({ a, reason: r.stayed.reason });
      }
    }
    stays.push(...await notesKept(orgId, requestId));
    const erased = await require("./erasedQuestions").erasedLineIds(query, orgId, stays.map(s => s.a));   // no line about an erased person
    stays = stays.filter(s => !erased.has(s.a.id));
    if (!stays.length) await run("UPDATE voice_memos SET undone_at=NOW(), undone_by=?, undone_by_name=?, status='undone' WHERE id=? AND org_id=?", [actor(req).id, actor(req).name, requestId, orgId]);
    const ids = [...new Set(stays.map(s => s.a.donor_id).filter(Boolean))];
    return { undone, stays, sentence: stayedSentence(stays, await namesOf(query, orgId, ids)) };
  }
  // Marked undone, and it is: a request the old Undo marked while a line stayed on file can be pressed again.
  const isUndone = async (orgId, m) => !!m.undone_at && !(await query("SELECT 1 FROM atlas_actions WHERE org_id=? AND request_id=? AND state='done' AND undoable=true LIMIT 1", [orgId, m.id])).length;
  return { oneAtATime, undoAction, undoRequest, isUndone };
}
const BUSY = { error: "undoing", sentence: "This is already being undone. Give it a moment, then look again." };

module.exports = { make, reasonOf, stayedSentence, lineStayed, BUSY };
