// server/donors/emailNo.js · FIX-123. WHO SAID NOT TO EMAIL THIS PERSON, AND WHEN.
//
// The Contact tab says it, and the two saves ask it: a mark a person on staff put there is theirs to take off, and somebody who
// unsubscribed is emailed again only once they have asked (emailAgain.js). It reads what is kept and never guesses:
//   · what they said themselves (server/core/ownNo.js): kept on them, and for what is older, the lines about their addresses, their
//     own history and the couple's record they came from
//   · what an import left: its line about the address, or its note on the timeline
//   · a couple's record split in two (name_fixes): the second person's mark came with them, so the first one's history is asked
//   · somebody added while a record at their address was in the Trash (FIX-104): that record's history is asked
// Whatever came before their own last ask is over.
//
// kinds   staff         a person marked them: `Marked by Dana on Dec 12, 2026`
//         import        a file did
//         unsubscribed  they said so: a link, the email tool or a file. Only an ask takes it off
//         spamBefore    they marked an email as spam, at an address they no longer have. Only an ask takes it off
//         spam          the address they have now marked an email as spam. Nothing here takes it off
//         everywhere    the address was stopped for every organization. The same
//         unknown       marked, and nothing says by whom
"use strict";
const { whose, everyAddress } = require("../core/whoseAddress");
const unsubscribed = require("../core/unsubscribed");
const { saidNo, told } = require("../core/ownNo");
const orgTime = require("../../shared/numbers/orgTime");
const { shortName } = require("./personLinks");

const HISTORY_BEGAN = Date.parse("2026-12-22T00:00:00Z");           // person_changes was live everywhere by then
const MINUTE = 60000;
const low = v => String(v == null ? "" : v).trim().toLowerCase();
const ms = v => (v == null ? 0 : new Date(v).getTime());

// The evidence. `upto`: only what was so by then (a couple's record, the day it was split).
async function find(q, orgId, id, { upto = null, depth = 0 } = {}) {
  const [d] = await q(`SELECT id, name, kind, email, do_not_email, created_at, created_by, created_by_name, created_import_id, marks_kept, marks_kept_at, list_marks, list_marks_at FROM donors WHERE id = ? AND org_id = ?`, [id, orgId]);
  if (!d) return null;
  const by = upto == null ? Infinity : ms(upto), main = low(d.email), marked = d.do_not_email === true || upto != null;
  const all = await everyAddress(q, orgId, [id]), about = await whose(q, orgId, all);
  const mine = all.filter(e => (about.get(e) || []).includes(id));
  const lines = (await unsubscribed.rows(q, orgId, [...new Set([...mine, main].filter(Boolean))])).filter(r => ms(r.at) <= by);
  const now = lines.filter(r => r.e === main), bounced = now.some(r => r.reason === "bounced");
  const say = (kind, x = {}) => ({ kind, at: null, by: null, from: null, tool: null, mine, bounced, person: d, ...x });
  if (upto == null) {
    const spam = now.find(r => r.reason === "complained");
    if (spam) return say("spam", { at: spam.at });
    const all = now.find(r => !r.ours && r.reason === "unsubscribed");
    if (all) return say("everywhere", { at: all.at });
  }
  const own = (marked ? lines : now).filter(r => r.ours && r.reason === "unsubscribed" && (r.e === main || r.source === "erasure"));   // an address they had, and what was said at it, is ownNo.js's
  if (!marked && !own.length) return say(null);

  const said = await saidNo(q, orgId, id, { upto }), since = said.asked;
  const changes = (await q(`SELECT created_at AS at, created_by, created_by_name AS name FROM person_changes
      WHERE org_id = ? AND donor_id = ? AND after ->> 'do_not_email' = 'true' ORDER BY created_at DESC, id`, [orgId, id])).filter(c => ms(c.at) > since && ms(c.at) <= by);

  // ── They said it themselves ──  `seen` is the newest no of theirs: a box that shows it can't take off a newer one (emailAgain.js).
  const seen = said.length ? said[0].at : null, press = said.find(n => n.kind === "unsubscribed" && !n.file), theirs = said.find(n => n.file);
  if (press) {
    const how = await told(q, orgId, press, said.ids);
    return say("unsubscribed", { seen, at: how.from === "repair" ? null : press.at, day: how.day, tool: how.tool, from: ["link", "tool"].includes(how.from) ? how.from : null });
  }

  // ── A file did, or said they had ──
  const [note] = await q(`SELECT i.created_at AS at, i.metadata ->> 'preference' AS said FROM interactions i
      WHERE i.org_id = ? AND i.donor_id = ? AND i.metadata ->> 'kind' = 'preference' AND i.metadata ->> 'preference' IN ('optOut', 'doNotEmail')
      ORDER BY (i.metadata ->> 'preference' = 'optOut') DESC, i.created_at DESC LIMIT 1`, [orgId, id]);
  const noted = note && ms(note.at) > since && ms(note.at) <= by ? note : null;
  if (theirs || (noted && noted.said === "optOut")) return say("unsubscribed", { seen, at: theirs ? theirs.at : noted.at, from: "file" });

  const spam = said.find(n => n.kind === "spam");
  if (spam) return say("spamBefore", { seen, at: spam.at });

  // ── It came with them, from another record ──
  if (depth < 4) {
    const [split] = await q("SELECT donor_id, created_at FROM name_fixes WHERE org_id = ? AND created_donor_id = ? ORDER BY created_at DESC LIMIT 1", [orgId, id]);
    if (split && ms(split.created_at) > since) {
      const first = await find(q, orgId, split.donor_id, { upto: split.created_at, depth: depth + 1 });
      if (first && ["unsubscribed", "spamBefore"].includes(first.kind)) return { ...first, mine, bounced, person: d };
      if (!changes.length && first && first.kind && first.kind !== "unknown") return { ...first, mine, bounced, person: d };
    }
    if (d.marks_kept_at && ms(d.marks_kept_at) > since && String(d.marks_kept || "").split(", ").includes("do not email")) {
      for (const t of main ? await q("SELECT id FROM donors WHERE org_id = ? AND LOWER(TRIM(email)) = ? AND deleted_at IS NOT NULL AND do_not_email AND id <> ? ORDER BY deleted_at DESC LIMIT 5", [orgId, main, id]) : []) {
        const was = await find(q, orgId, t.id, { upto: d.marks_kept_at, depth: depth + 1 });
        if (was && ["unsubscribed", "spamBefore"].includes(was.kind)) return { ...was, mine, bounced, person: d };
      }
      if (!changes.length) return say("staff", { at: d.marks_kept_at, from: "trash" });
    }
  }
  if (own.length) return say("unsubscribed", { at: own[0].at, from: "kept" });   // an address kept on the list when its record was erased

  // ── Somebody on staff ──  A merge writes the mark the other record had, under the name of whoever merged: that isn't who said it.
  const merges = changes.length ? await q("SELECT created_at AS at FROM donor_merges WHERE org_id = ? AND kept_id = ? AND merged_before ->> 'do_not_email' = 'true'", [orgId, id]) : [];
  for (const c of changes) {
    if (merges.some(m => Math.abs(ms(m.at) - ms(c.at)) < MINUTE)) continue;
    const [imp] = await q(`SELECT 1 AS y FROM import_person_changes WHERE org_id = ? AND donor_id = ? AND after ->> 'do_not_email' = 'true' AND before ->> 'do_not_email' IS DISTINCT FROM 'true'
        AND ?::timestamptz BETWEEN created_at - INTERVAL '1 minute' AND saved_at + INTERVAL '1 minute' LIMIT 1`, [orgId, id, c.at]);
    if (imp || (noted && Math.abs(ms(noted.at) - ms(c.at)) < 15 * MINUTE)) return say("import", { at: c.at });
    const known = c.name && c.name !== "Steward" && !/^(system|portal):/.test(c.created_by);
    return say("staff", { at: c.at, by: known ? c.name.replace(/^An /, "an ") : null });
  }
  if (noted) return say("import", { at: noted.at });
  if (ms(d.list_marks_at) > since && String(d.list_marks || "").split(", ").includes("do not email")) return say("import", { at: d.list_marks_at });   // FIX-189: a list had their email before they were added
  if (d.created_import_id) return say("import", { at: d.created_at });
  // On file since history began, and nothing in it: they were marked as they were added.
  if (!merges.length && ms(d.created_at) > HISTORY_BEGAN && !/^system:/.test(d.created_by || "system:")) return say("staff", { at: d.created_at, by: d.created_by_name || null });
  return say("unknown");
}

let showing = null;
const words = () => showing || (showing = import("../../shared/displayDate.js"));

/**
 * What a screen is told: { kind, pill, line, locked, canAsk, day, tool, bounced, first, seen, mine }. `line` has no full stop.
 * `pill` is null when nothing stops their email.
 */
async function emailNo(q, orgId, id, org) {
  const e = await find(q, orgId, id);
  if (!e) return null;
  const { displayDate } = await words();
  const first = shortName(e.person) || "This person", day = e.day || (e.at ? orgTime.orgDayOf(e.at, org) : null);
  const on = day ? ` on ${displayDate(day)}` : "";
  const line = {
    spam: () => "This address marked an email as spam, so Steward won't send to it",
    everywhere: () => `${first} unsubscribed from every organization${on}, so Steward won't send to this address`,
    spamBefore: () => `${first} marked an email as spam${on}`,
    unsubscribed: () => e.from === "file" ? `Unsubscribed in a file you imported${on}`
      : e.from === "kept" ? `This address was kept on your do not email list${on}`
      : `${first} unsubscribed${on}${e.from === "tool" ? `, in ${e.tool}` : e.from === "link" ? ", from a link in your email" : ""}`,
    import: () => `From a file you imported${on}`,
    staff: () => (e.from === "trash" ? `Kept from a record in the Trash${on}` : `Marked${e.by ? ` by ${e.by}` : ""}${on}`),
    unknown: () => "Marked before Steward kept who did it",
  }[e.kind];
  const theirs = ["unsubscribed", "spamBefore"].includes(e.kind), shut = ["spam", "everywhere"].includes(e.kind);
  return { kind: e.kind, pill: !e.kind ? null : ["unsubscribed", "everywhere"].includes(e.kind) ? "Unsubscribed" : "Do not email", line: line ? line() : null,
    locked: theirs || shut, canAsk: theirs, day, tool: e.tool, bounced: e.bounced, first, mine: e.mine, seen: e.seen || e.at || null };
}

module.exports = { emailNo };
