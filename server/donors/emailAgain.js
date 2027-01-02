// server/donors/emailAgain.js · FIX-123. SOMEBODY WHO UNSUBSCRIBED ASKED FOR EMAIL AGAIN.
//
// The one way back, and it is their word, not the staff's: how they asked and the day, or nothing changes. In one step:
//   · this organization's unsubscribes for their addresses go. Never another organization's, one with no organization, a bounce or
//     a spam complaint (server/outreach/unsubscribeRows.js askedAgain)
//   · "do not email" comes off them, and off nobody else. Whoever shares the address and hasn't asked is unsubscribed still: one
//     who wasn't marked is marked now, because the line about the address that stopped their email has gone
//   · the ask is kept (email_asked_again), so the email tool's older word doesn't undo it (server/core/emailToolOptOuts.js)
//   · one line on their timeline, with who saved it
// Nothing is sent. A new unsubscribe, or a later file that says they opted out, wins at once.
"use strict";
const { queryTx, runTx, withTransaction } = require("../../db");
const { newId } = require("../shared/newId");
const orgTime = require("../../shared/numbers/orgTime");
const { whose, everyAddress, follow } = require("../core/whoseAddress");
const unsubscribed = require("../core/unsubscribed");
const OWN = require("../core/ownNo");
const { emailNo } = require("./emailNo");
const MARKS = require("./contactMarks");

const HOW = { in_person: "in person", phone: "by phone", writing: "in writing", form: "on a form" };
const NOTE_MAX = 500;

async function allow(orgId, id, { how, day, note, seen } = {}, who, org) {
  const no = (error, sentence, status = 400) => ({ status, error, sentence });
  if (!Object.prototype.hasOwnProperty.call(HOW, String(how || ""))) return no("how_required", "Say how they asked.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || "")) || !orgTime.parseCivil(day)) return no("day_required", "Say which day they asked.");
  if (day > orgTime.orgToday(org)) return no("day_ahead", "That day hasn't come yet.");
  const words = String(note == null ? "" : note).replace(/\s+/g, " ").trim();
  if (words.length > NOTE_MAX) return no("note_long", `Keep it to ${NOTE_MAX} characters.`);
  const { displayDate } = await import("../../shared/displayDate.js");

  const save = () => withTransaction(async client => {
    const q = (s, a) => queryTx(client, s, a);
    // Everybody at one of their addresses is held, as the unsubscribe link holds them, then asked again.
    const at = async () => {
      const all = await everyAddress(q, orgId, [id]), about = await whose(q, orgId, all);
      return [...new Set([id, ...all.filter(e => (about.get(e) || []).includes(id)).flatMap(e => about.get(e))])];
    };
    const [d] = await q("SELECT id FROM donors WHERE id = ? AND org_id = ? AND deleted_at IS NULL AND erased_at IS NULL", [id, orgId]);
    if (!d) return no("not_found", "That person is not on file.", 404);
    await q("SELECT id FROM donors WHERE org_id = ? AND id = ANY(?::text[]) ORDER BY id FOR UPDATE", [orgId, await at()]);
    const was = await emailNo(q, orgId, id, org);
    if (!was || !was.canAsk) return no("not_unsubscribed", was && was.line ? `${was.line}.` : "They haven't unsubscribed, so there is nothing to change.", 409);
    // They said it again after this box was opened: a new unsubscribe always wins, so whoever has the box open reads it first.
    if (seen !== undefined && was.seen && new Date(was.seen).getTime() > (Date.parse(seen || "") || 0)) return no("said_since", `${was.line}. That came in after you opened this, so nothing was changed.`, 409);
    if (was.day && day < was.day) return no("day_before", `They unsubscribed on ${displayDate(was.day)}. The day they asked can't be before that.`);

    const together = await follow(q, orgId, await at()), others = [...together].filter(([x, way]) => x !== id && way[way.length - 1] !== id).map(([x]) => x);
    // What each of them said is kept on them first, because the line that says it is about to go. Also whoever had one of these
    // addresses before, a record merged into theirs, and the other half of a couple's record. Somebody who has asked since stays as they are.
    const before = was.mine.length ? (await q(`SELECT DISTINCT p.donor_id AS id FROM person_changes p WHERE p.org_id = ? AND jsonb_exists(p.before, 'email') AND LOWER(TRIM(p.before ->> 'email')) = ANY(?::text[])`, [orgId, was.mine])).map(r => r.id) : [];
    const away = (await q(`WITH RECURSIVE t AS (SELECT UNNEST(?::text[]) AS id UNION SELECT m.merged_id FROM t JOIN donor_merges m ON m.org_id = ? AND m.kept_id = t.id AND m.undone_at IS NULL) SELECT id FROM t`, [[id, ...others, ...before], orgId])).map(r => r.id);
    await OWN.keep(q, orgId, away);
    await OWN.keepSplit(q, orgId, away);
    const still = [];
    for (const x of others) if ((await OWN.saidNo(q, orgId, x)).some(n => n.kind === "unsubscribed")) still.push(x);
    await unsubscribed.askedAgain(client, orgId, was.mine);
    if (was.mine.length) await require("../core/keptAddresses").askedAgain(q, orgId, was.mine);   // FIX-189: a list that said "do not" about the address is over too
    await q("UPDATE donors SET do_not_email = false, updated_at = NOW() WHERE id = ? AND org_id = ? AND do_not_email IS TRUE RETURNING id", [id, orgId]);
    const kept = still.length ? await q(`/*steward who=system:unsubscribe row= */ UPDATE donors SET do_not_email = true, updated_at = NOW()
        WHERE org_id = ? AND id = ANY(?::text[]) AND COALESCE(do_not_email, false) = false AND erased_at IS NULL RETURNING id`, [orgId, still]) : [];
    await runTx(client, `INSERT INTO email_asked_again (id, org_id, donor_id, emails, how, day, note, unsubscribed_at, created_by, created_by_name) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [newId("eaa"), orgId, id, was.mine, how, day, words || null, was.at, who.id, who.name]);
    await runTx(client, "INSERT INTO interactions (id, org_id, donor_id, type, note, date, created_by, logged_by_name) VALUES (?,?,?,?,?,?,?,?)",
      [newId("int"), orgId, id, "note", `Asked for email again, ${HOW[how]}, on ${displayDate(day)}.${words ? ` ${/[.!?]$/.test(words) ? words : words + "."}` : ""}`, orgTime.orgToday(org), who.id, who.name]);
    return { touched: [id, ...kept.map(r => r.id)] };
  });
  let out;
  for (let go = 1; !out; go++) {
    try { out = await save(); }
    catch (e) { if (e.code !== "40P01" || go >= 3) throw e; }   // a merge, or the link, held the same people the other way round
  }
  if (out.error) return out;
  await MARKS.tell(orgId, out.touched);
  return { ok: true, sentence: await MARKS.afterEmailOn(orgId, id) };
}

module.exports = { allow, HOW };
