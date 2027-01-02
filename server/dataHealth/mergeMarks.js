// server/dataHealth/mergeMarks.js · FIX-137. A MERGE NEVER LOSES A NO.
//
// What a merge, and its Undo, do with every true-or-false column on donors. The list used to be typed inside the merge, and
// two marks added to donors later were never put in it: do not call, and "never send automatic email". So every one of those
// columns is named below, and tests/clean1-merge.test.js reads the table and fails on one that isn't.
//
//   the merge   The kept record has every mark either record had. Never wins over Always. A mark about a phone, an email or
//               an address stays with that phone, email or address.
//   the Undo    Both records go back as they were, and a no somebody set in between is kept. She set it while they were one
//               person, so nobody can say which of the two meant it: it goes on both, and a person can take it off.
//               Deceased is the exception. It is a fact about one person, and what it closed is on the kept record
//               (deceased_marks), so it stays there alone: on both it could call a living person dead. The Never a death
//               sets stays there with it, unless somebody living is back at the same email: the send gate reads Never by
//               address (server/mail/sendGate.js), so it would stop theirs too. The deceased gate refuses the one who died.
//               Somebody who unsubscribed while they were one (FIX-146) is the same: both, even when one was marked before.
"use strict";
const { phoneKey } = require("./dataHealth"), { MARK, CLEARED, held, isMove } = require("../donors/addressMark");

// Either record has it, the kept one has it.
const OR_FLAGS = ["deceased", "do_not_contact", "do_not_solicit", "do_not_mail", "do_not_email", "do_not_call", "planned_giving",
  "board_member", "in_pipeline", "imported_sustainer",
  "is_client"];   // CLIENT-SAFE-1: a merge never lets a client be captured again
// A fact about one phone, email or address: the other record's comes across only with that phone, email or address. (The kept
// record's own bounce mark stays even when she picks the other email, as it always has: FIX-136.)
const FOLLOWS = { phone_unreachable: "phone", email_unreachable: "email", address_unmailable: "address" };
// Automatic emails is one choice held in two columns: Never, Always, or neither.
const CHOICE = { auto_email_never: "Never on either record is Never on the kept one", auto_email: "Always is never carried from the other record, and Never clears it" };
const NOT_CARRIED = {
  deceased_remind: "whether the kept record has a yearly reminder; the other's reminder is a task, and moves as one",
  is_sample: "the kept record's own: sample data is not made real, nor a real person sample, by a merge",
};

// The nos, in the words the audit line uses. The client mark is private (FIX-104), so it is carried and never named.
const NOS = { do_not_contact: "do not contact", do_not_solicit: "do not ask for money", do_not_mail: "do not mail", do_not_email: "do not email",
  do_not_call: "do not call", auto_email_never: "never send automatic email", is_client: null };
const never = d => ({ auto_email_never: true, auto_email: false, auto_email_by: d.auto_email_by ?? null, auto_email_by_name: d.auto_email_by_name ?? null, auto_email_at: d.auto_email_at ?? null });
const only = (d, cols) => Object.fromEntries(cols.map(c => [c, d[c] ?? null]));

const samePhone = (a, b) => { const k = p => phoneKey(p) || String(p || "").trim().toLowerCase(); return !!k(a) && k(a) === k(b); };

// What the merge writes on the kept record. `vals` already has the phone it ends up with.
function carry(kept, other, vals) {
  const out = {};
  for (const f of OR_FLAGS) if (other[f] && !kept[f]) out[f] = true;
  if (kept.auto_email_never || other.auto_email_never) Object.assign(out, never(kept.auto_email_never ? kept : other));
  if (vals.phone) {
    const marked = [kept, other].find(d => d.phone_unreachable && samePhone(d.phone, vals.phone));
    out.phone_unreachable = !!marked;
    out.phone_unreachable_reason = marked ? marked.phone_unreachable_reason ?? null : null;
  }
  return out;
}

// FIX-183. The mark that mail came back, for the address the kept record ends up with (`vals` has it): either record's, when
// theirs is that address, however each was typed.
function addressMark(kept, other, vals) {
  const marked = [kept, other].find(d => held(d) && !isMove(d, { ...kept, ...vals }));
  return marked ? only(marked, MARK) : CLEARED;
}
// And in the Undo: put on since the merge, it goes back on whichever copy has that address.
const cameBackSince = (now, m, ...copies) => (held(now) && new Date(now.address_unmailable_at) > new Date(m.created_at)
  ? copies.map(d => (held({ ...d, address_unmailable: true }) && d.address_unmailable !== true && !isMove(d, now) ? only(now, MARK) : null)) : [null, null]);

const DEATH = ["deceased", "deceased_date", "deceased_note", "deceased_remind", "deceased_marked_at", "deceased_marked_by", "deceased_marked_by_name"];
// What was set since the merge: the kept record has it now and neither copy did.
//   now, keptWas, otherWas   the kept record as it is, and the two copies the merge took
//   neverByDeath             marking them deceased is what set Never, so it goes where deceased goes
//   unsubscribed             one of their addresses unsubscribed since, so do not email is new on whichever hadn't it
//   shared                   somebody living has the kept record's email once both are back, so a Never by death is left off
// Returns what to write over each copy, the words for the audit line, and the facts the sentence on screen is written from.
function setSince(now, keptWas, otherWas, neverByDeath = false, shared = false, unsubscribed = false) {
  const isNew = c => now[c] === true && (c === "do_not_email" && unsubscribed ? !(keptWas[c] && otherWas[c]) : !keptWas[c] && !otherWas[c]);
  const both = {}, kept = {}, words = { both: [], kept: [] };
  for (const [c, w] of Object.entries(NOS)) {
    if (!isNew(c)) continue;
    const alone = c === "auto_email_never" && neverByDeath && isNew("deceased");
    if (alone && shared) continue;   // automatic emails go back to what they were, with the rest of the copy
    Object.assign(alone ? kept : both, c === "auto_email_never" ? never(now) : { [c]: true });
    if (w) words[alone ? "kept" : "both"].push(w);
  }
  if (isNew("deceased")) { Object.assign(kept, only(now, DEATH)); words.kept.unshift("deceased"); }
  const said = [words.both.length && `Kept since the merge, on both: ${words.both.join(", ")}.`, words.kept.length && `Kept since the merge, on this record: ${words.kept.join(", ")}.`].filter(Boolean).join(" ");
  // For the screen (mergeFromTrash.js undoSentence): the client mark counts as a change and is never named, and a Never the death set is part of the death.
  return { kept: { ...both, ...kept }, other: both, said, marks: { both: words.both, deceased: isNew("deceased"), changed: Object.keys(both).length + Object.keys(kept).length > 0 } };
}

// Inside the Undo, before anything is written back: the two copies, with what was set since the merge on them.
async function copiesToRestore(queryTx, client, orgId, m) {
  const [{ j: now }] = await queryTx(client, "SELECT to_jsonb(d.*) AS j FROM donors d WHERE id=? AND org_id=?", [m.kept_id, orgId]);
  const [death] = now.deceased ? await queryTx(client, `SELECT before_auto_email AS b FROM deceased_marks WHERE org_id=? AND donor_id=? AND undone_at IS NULL AND created_at > ? ORDER BY created_at DESC LIMIT 1`,
    [orgId, m.kept_id, m.created_at]) : [];
  // Living, at the address the kept record goes back to: the one coming back, or anybody on file (as server/donors/deceased.js asks).
  const at = d => String((d && d.email) || "").trim().toLowerCase(), home = at(m.kept_before);
  const shared = !!death && !!home && ((at(m.merged_before) === home && m.merged_before.deceased !== true)
    || (await queryTx(client, "SELECT 1 AS n FROM donors WHERE org_id=? AND id<>? AND deleted_at IS NULL AND COALESCE(deceased, false)=false AND LOWER(TRIM(email))=? LIMIT 1", [orgId, m.kept_id, home])).length > 0);
  const q = (s, a) => queryTx(client, s, a), both = [m.kept_id, m.merged_id];
  const unsub = now.do_not_email === true && await require("../core/unsubscribed").pressedSince(q, orgId, both, m.created_at);
  // Theirs on both from here, so undoing a file that had marked either one leaves it.
  if (unsub) await require("../core/importPeople").saidThemselves(q, orgId, both, "do_not_email", "system:unsubscribe");
  const since = setSince(now, m.kept_before, m.merged_before, !!(death && death.b && death.b.auto_email_never === false), shared, unsub);
  // FIX-123: what each said themselves is theirs again, whatever the other asked for while they were one. An ask made since the
  // merge was made on the kept record, so the mark it took off doesn't come back there with the copy.
  const { saidNo } = require("../core/ownNo"), k = await saidNo(q, orgId, m.kept_id, { without: m.id }), o = await saidNo(q, orgId, m.merged_id), said = l => l.some(n => n.stored);
  if (said(o)) since.other = { ...since.other, do_not_email: true };
  if (said(k)) since.kept = { ...since.kept, do_not_email: true };
  else if (now.do_not_email !== true && k.asked > new Date(m.created_at).getTime()) since.kept = { ...since.kept, do_not_email: false };
  const e = require("./mergeUndoKeeps").sinceMerge({ before: m.kept_before, other: m.merged_before, after: m.kept_after, now });   // FIX-275: and what somebody changed since
  const kept = { ...m.kept_before, ...e.kept, ...since.kept }, merged = { ...m.merged_before, ...e.other, ...since.other };
  // A no somebody took off while they were one comes back with the copy of whoever had it. It is said, so they can take it off again.
  const again = Object.entries(NOS).filter(([c, w]) => w && m.kept_after[c] === true && now[c] !== true && (kept[c] || merged[c])).map(([c, w]) => ({ mark: w, who: kept[c] && merged[c] ? "both" : merged[c] ? "other" : "kept" }));
  const [onKept, onOther] = cameBackSince(now, m, kept, merged), mailBack = held(now) && new Date(now.address_unmailable_at) > new Date(m.created_at) && !!(onKept || onOther || kept.address_unmailable || merged.address_unmailable);   // FIX-183: each who has that address
  return { kept: { ...kept, ...onKept }, merged: { ...merged, ...onOther }, said: [since.said, mailBack && "Kept since the merge: mail came back from the address."].filter(Boolean).join(" "),
    marks: { ...since.marks, mailBack, changed: since.marks.changed || mailBack }, notes: e.notes, again };
}

module.exports = { OR_FLAGS, FOLLOWS, CHOICE, NOT_CARRIED, NOS, carry, addressMark, setSince, copiesToRestore };
