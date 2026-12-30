// server/donors/contactMarks.js · FIX-123. THE FIVE DO-NOT MARKS, CHANGED IN ONE PLACE.
//
// The profile's Contact tab (GET and PUT /donors/:id/contact-marks) and Tell Steward's flag card (routes/voice.js) both save here.
// Only what changed is written, on the person's row held, so a press of the unsubscribe link at the same moment is either seen
// here or comes after. "Do not email" isn't taken off somebody who unsubscribed: emailAgain.js is the one way, and it asks how
// they asked. Changing a mark sends nothing, and puts back no journey or sequence the mark ended.
"use strict";
const { query, queryTx, runTx, withTransaction } = require("../../db");
const { emailNo } = require("./emailNo");
const { emailKey } = require("../../shared/numbers/onePerson");

const MARKS = { doNotContact: "do_not_contact", doNotSolicit: "do_not_solicit", doNotEmail: "do_not_email", doNotMail: "do_not_mail", doNotCall: "do_not_call" };
const COLS = Object.values(MARKS);
const read = (q, orgId, id, lock = "") => q(`SELECT id, name, kind, email, email_unreachable, ${COLS.join(", ")} FROM donors WHERE id = ? AND org_id = ? AND deleted_at IS NULL AND erased_at IS NULL ${lock}`, [id, orgId]).then(r => r[0] || null);
const marksOf = d => Object.fromEntries(Object.entries(MARKS).map(([k, c]) => [k, d[c] === true]));

// What the box opens with.
async function look(orgId, id, org) {
  const d = await read(query, orgId, id);
  if (!d) return null;
  const { mine, at, ...email } = await emailNo(query, orgId, id, org);
  return { id: d.id, first: email.first, marks: { ...marksOf(d), doNotEmail: d.do_not_email === true || email.locked }, email: { ...email, bounced: email.bounced || d.email_unreachable === true } };
}

// Somebody else on file with their address is marked, so it still gets nothing. Never says who.
async function sharedNo(orgId, id) {
  const [d] = await query("SELECT email FROM donors WHERE id = ? AND org_id = ?", [id, orgId]), key = emailKey(d && d.email);
  if (!key) return false;
  const { marksAt } = require("../core/atAddress");
  return (await marksAt(orgId, [key], [])).some(p => p.id !== id && p.email === key && p.saysNo);
}
const SHARED = "Saved. Email to this address is still off, because someone else who uses it is marked.";
const afterEmailOn = async (orgId, id) => ((await sharedNo(orgId, id)) ? SHARED : "Saved.");
const tell = (orgId, ids) => require("../effects/afterChange").afterChange(orgId, ids, { door: "person_flag", recalc: false }).catch(e => console.error("[contact marks] after change:", e.message));

/**
 * @param want { doNotEmail: true, ... }: any of the five; one that is absent, or the same already, is left alone
 * @returns { changed: [keys], before: { do_not_email, ... }, sentence } or { status, error, sentence }
 */
async function save(orgId, id, want, who, org) {
  const asked = Object.entries(want || {}).filter(([k]) => MARKS[k]);
  if (asked.some(([, v]) => typeof v !== "boolean")) return { status: 400, error: "bad_mark", sentence: "Each mark is on or off." };
  const out = await withTransaction(async client => {
    const q = (s, a) => queryTx(client, s, a), d = await read(q, orgId, id, "FOR UPDATE");
    if (!d) return { status: 404, error: "not_found", sentence: "That person is not on file." };
    const diff = asked.filter(([k, v]) => (d[MARKS[k]] === true) !== v);
    // Off already on the record, and still stopped by the address: that is no change here either.
    if (asked.some(([k, v]) => k === "doNotEmail" && v === false)) {
      const no = await emailNo(q, orgId, id, org);
      if (no.locked) return { status: 409, error: no.canAsk ? "unsubscribed" : "address_stopped",
        sentence: no.canAsk ? `${no.line}. ${no.first} gets email again only if they asked: press Change on their Contact tab.` : `${no.line}.` };
    }
    const before = Object.fromEntries(COLS.map(c => [c, d[c] === true]));
    if (!diff.length) return { changed: [], before };
    await q(`UPDATE donors SET ${diff.map(([k]) => `${MARKS[k]} = ?`).join(", ")}, updated_at = NOW() WHERE id = ? AND org_id = ? RETURNING id`, [...diff.map(([, v]) => v), id, orgId]);
    const contact = diff.find(([k]) => k === "doNotContact");
    if (contact) await require("./doNotContact").onMark({ run: (s, a) => runTx(client, s, a) }, { orgId, donorId: id, on: contact[1], who });
    return { changed: diff.map(([k]) => k), before, emailOn: diff.some(([k, v]) => k === "doNotEmail" && !v) };
  });
  if (out.error) return out;
  if (out.changed.length) await tell(orgId, [id]);
  return { changed: out.changed, before: out.before, sentence: out.emailOn ? await afterEmailOn(orgId, id) : "Saved." };
}

module.exports = { MARKS, look, save, afterEmailOn, tell };
