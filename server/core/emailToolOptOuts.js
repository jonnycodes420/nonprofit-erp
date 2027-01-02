// server/core/emailToolOptOuts.js · FIX-208. SOMEBODY STOPPED IN THE EMAIL TOOL: WHO THAT IS HERE, AND THE ONE WAY IT IS SAVED.
//
// The nightly read (a page at a time) and Mailchimp's own message (one address) both come here, so they can't differ.
//   · Unsubscribed is about the person. Who the address is, is asked of whoseAddress.js, as the unsubscribe link does: in the Trash,
//     at a new address since, or with it as a second address, they are marked too. It is saved when anybody it is about isn't
//     marked, not only when the address is new to Steward.
//   · Stopped working is about the address. It is marked on whoever has it now, and never follows somebody to a new one.
//   · An address that is nobody's here is written nowhere.
//   · Everybody newly marked gets one line on their timeline, dated the day it happened there.
//   · Somebody unsubscribed there who has asked for email again since (FIX-123, server/donors/emailAgain.js) is left alone: the
//     tool goes on saying it until a person changes it there. One dated after they asked counts, and so does one with no date.
"use strict";
const { query, queryTx, runTx, withTransaction } = require("../../db");
const { newId } = require("../shared/newId");
const orgTime = require("../../shared/numbers/orgTime");
const { whose } = require("./whoseAddress");
const unsubscribed = require("./unsubscribed");

const DEAD_AT_ONCE = 50;   // people one transaction holds
const lc = e => String(e || "").trim().toLowerCase();

// The organization's day it happened. A bare day, or exactly midnight UTC, is the tool giving a day and no time.
function dayOf(at, org) {
  const s = String(at || ""), today = orgTime.orgToday(org);
  if (!s || Number.isNaN(Date.parse(s))) return today;
  const day = /^\d{4}-\d{2}-\d{2}(T00:00:00(\.0+)?(Z|\+00:00))?$/.test(s) ? s.slice(0, 10) : orgTime.orgDayOf(s, org);
  return /^\d{4}-\d{2}-\d{2}$/.test(String(day)) && day <= today ? day : today;
}

// Which of these addresses' unsubscribes are from before the person asked for email again. `stops`: [{ email, at }], when it
// happened in the tool. The day decides. On the day they asked, only one from before the last unsubscribe Steward knew of is old:
// that is the one they were asking about. An address somebody else has now is theirs, not the one's who asked.
async function askedSince(orgId, org, stops) {
  const dated = stops.map(s => ({ email: lc(s.email), at: Date.parse(s.at || "") })).filter(s => s.email && !Number.isNaN(s.at)), old = new Set();
  if (!dated.length) return old;
  const asks = await query("SELECT donor_id, emails, day::text AS day, unsubscribed_at FROM email_asked_again WHERE org_id=? AND emails && ?::text[]", [orgId, [...new Set(dated.map(s => s.email))]]);
  if (!asks.length) return old;
  const about = await whose(query, orgId, [...new Set(asks.flatMap(a => a.emails))]), raw = new Map(stops.map(s => [lc(s.email), s.at]));
  for (const s of dated) {
    const day = dayOf(raw.get(s.email), org);
    if (asks.some(a => a.emails.includes(s.email) && (about.get(s.email) || []).includes(a.donor_id)
      && (day < a.day || (day === a.day && a.unsubscribed_at && s.at <= new Date(a.unsubscribed_at).getTime())))) old.add(s.email);
  }
  return old;
}

/**
 * @param org    { timezone }
 * @param tool   { key, label }: "mailchimp", "Mailchimp"
 * @param rows   [{ email, kind: "unsubscribed" | "unreachable", status, at }], the address already checked
 * @param record the unsubscribe link's own write (server/webhooks/unsubscribe.js)
 * @returns { saved: addresses that changed something, people: Set of ids newly marked, failed: addresses that couldn't be saved }
 */
async function saveOptOuts({ orgId, org, tool, rows, record }) {
  const who = `system:email-marketing/${tool.key}`, people = new Set(), alive = new Set();
  let saved = 0, failed = 0;
  const line = (client, id, words, at) => runTx(client,
    "INSERT INTO interactions (id, org_id, donor_id, type, note, date, created_by) VALUES (?,?,?,?,?,?,?)",
    [newId("int"), orgId, id, "email", `${words} in ${tool.label}.`, dayOf(at, org), who]);

  const stops = new Map(rows.filter(r => r.kind === "unsubscribed").map(r => [lc(r.email), r]));
  for (const email of await askedSince(orgId, org, [...stops.values()])) stops.delete(email);   // FIX-123
  if (stops.size) {
    const about = await whose(query, orgId, [...stops.keys()]), already = await unsubscribed.stopped(orgId, [...about.keys()]);
    const ids = [...new Set([...about.values()].flat())];
    const unmarked = new Set((await query("SELECT id FROM donors WHERE org_id=? AND id = ANY(?::text[]) AND COALESCE(do_not_email, false)=false AND erased_at IS NULL", [orgId, ids])).map(d => d.id));
    for (const [email, theirs] of about) {
      if (already.has(email) && !theirs.some(id => unmarked.has(id))) continue;
      try {
        const out = await record(email, orgId, "campaign", { after: false, also: async (client, { newly, said }) => {
          await queryTx(client, "UPDATE email_said_no SET said_from='tool', tool=?, day=? WHERE org_id=? AND id = ANY(?::text[]) RETURNING id", [tool.label, dayOf(stops.get(email).at, org), orgId, said || []]);   // FIX-123
          // A record merged into another is not a second person: the one that was kept has the line.
          const merged = new Set((await queryTx(client, "SELECT merged_id FROM donor_merges WHERE org_id=? AND merged_id = ANY(?::text[]) AND undone_at IS NULL", [orgId, newly])).map(m => m.merged_id));
          for (const id of newly) if (!merged.has(id)) await line(client, id, "Unsubscribed", stops.get(email).at);
        } });
        for (const id of out.newly) { people.add(id); unmarked.delete(id); }
        for (const id of out.marked) alive.add(id);
        saved++;
      } catch (e) { failed++; console.error(`[email-marketing] ${tool.key} unsubscribe not saved:`, e.message); }   // the next read tries again
    }
  }

  const dead = new Map(rows.filter(r => r.kind === "unreachable").map(r => [lc(r.email), r]));
  // A few at a time, their lines in one statement: a gift or an erase for one of these people waits for the whole group.
  const deadOnes = [...dead.keys()];
  for (let i = 0; i < deadOnes.length; i += DEAD_AT_ONCE) {
    const group = deadOnes.slice(i, i + DEAD_AT_ONCE);
    const save = () => withTransaction(async client => {
      const hit = await queryTx(client, `/*steward who=${who} row= */ UPDATE donors SET email_unreachable=true, email_unreachable_at=NOW(), email_unreachable_reason=?, updated_at=NOW()
          WHERE org_id=? AND LOWER(email) = ANY(?::text[]) AND deleted_at IS NULL AND COALESCE(email_unreachable, false)=false RETURNING id, LOWER(email) AS email`,
      [`${tool.label} reported this address as cleaned`, orgId, group]);
      if (hit.length) await runTx(client, `INSERT INTO interactions (id, org_id, donor_id, type, note, date, created_by)
          SELECT t.id, ?, t.donor_id, 'email', ?, t.day, ? FROM UNNEST(?::text[], ?::text[], ?::text[]) AS t(id, donor_id, day)`,
      [orgId, `Email stopped working in ${tool.label}.`, who, hit.map(() => newId("int")), hit.map(d => d.id), hit.map(d => dayOf(dead.get(d.email).at, org))]);
      return hit;
    });
    try {
      let hit;
      for (let go = 1; !hit; go++) {
        try { hit = await save(); }
        catch (e) { if (e.code !== "40P01" || go >= 3) throw e; }   // somebody else held two of them the other way round
      }
      for (const d of hit) { people.add(d.id); alive.add(d.id); }
      saved += new Set(hit.map(d => d.email)).size;
    } catch (e) { failed += group.length; console.error(`[email-marketing] ${tool.key} dead addresses not saved:`, e.message); }
  }

  // Once for all of them: it works on a set, and once a person made a long list take minutes.
  if (alive.size) await require("../effects/afterChange").afterChange(orgId, [...alive], { door: "person_flag", recalc: false }).catch(e => console.error("[email-marketing] after change:", e.message));
  return { saved, people, failed };
}

module.exports = { saveOptOuts, askedSince };
