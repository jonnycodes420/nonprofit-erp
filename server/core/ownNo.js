// server/core/ownNo.js · FIX-123. WHAT A PERSON SAID ABOUT THEIR OWN EMAIL, KEPT WITH THEM UNTIL THEY SAY OTHERWISE.
//
// The line about an address can go (somebody who shares it asked for email again), an address changes hands, and a mark that was
// there already leaves no change behind. So each no is kept on the person too (email_said_no), marked already or not:
//   write()   the unsubscribe link, the email tool or a spam complaint reaches them
//   keep()    whatever says it only somewhere else is about to go: another person's ask, a couple's split, an erase, an emptied Trash
// It belongs to the record that said it. While two records are one, a no said then is written on both, and the one kept answers for
// both. Undo a merge and each has their own again.
//
// Only an ask ends it: their own, or one made on the record they were part of at the time. What a merge moved is read as its first
// owner's (donor_merges.moved), so one record's ask never ends what the other said before they were joined.
//
// saidNo() is the one answer to "have they said no, and not asked since", from the kept rows and, for everything from before
// they were kept, from the lines about any address that was theirs that day, their history, and the couple's record they came from.
// `q(sql, params)` as in whoseAddress.js.
"use strict";
const { newId } = require("../shared/newId");
const { whose } = require("./whoseAddress");
const unsubscribed = () => require("./unsubscribed");   // it asks here too

const THEIRS = new Set(["system:unsubscribe", "system:fix146"]);   // markUnsubscribed.js, scripts/ops/fix146-unsubscribed-then-moved.js
const SPAM = "system:resend-webhook", MOVED = ["person_changes", "email_asked_again", "email_said_no"], MINUTE = 60000;
const low = v => String(v == null ? "" : v).trim().toLowerCase();
const ms = v => (v == null ? 0 : new Date(v).getTime());
const isFile = s => s === "import" || String(s || "").startsWith("import:");

// Every record joined with this one, either way, and who each moved row belonged to first.
async function joined(q, orgId, id) {
  const merges = await q(`WITH RECURSIVE t AS (SELECT ?::text AS id UNION SELECT x.id FROM t JOIN donor_merges m ON m.org_id = ? AND m.undone_at IS NULL AND t.id IN (m.kept_id, m.merged_id)
        CROSS JOIN LATERAL (VALUES (m.kept_id), (m.merged_id)) AS x(id))
      SELECT m.id, m.kept_id AS kept, m.merged_id AS merged, m.created_at AS at, (SELECT jsonb_object_agg(v ->> 'table', v -> 'ids') FROM jsonb_array_elements(m.moved) AS v WHERE v ->> 'table' = ANY(?::text[]) AND v -> 'ids' IS NOT NULL) AS moved
        FROM donor_merges m WHERE m.org_id = ? AND m.undone_at IS NULL AND m.kept_id IN (SELECT id FROM t)`, [id, orgId, MOVED, orgId]);
  const took = merges.map(m => ({ ...m, has: Object.fromEntries(MOVED.map(t => [t, new Set((m.moved || {})[t] || [])])) }));
  const owner = (table, r) => { let at = r.donor_id; for (let m; (m = took.find(x => x.kept === at && x.has[table].has(r.id)));) at = m.merged; return at; };
  return { merges, ids: [...new Set([id, ...merges.flatMap(m => [m.kept, m.merged])])], owner };
}

/**
 * Every no this person has said and not taken back, newest first: { owner, at, kind: "unsubscribed" | "spam", file, stored, weak, from,
 * tool, day }. `.asked` is when they last asked for email again themselves, in milliseconds (0: never).
 * @param upto     as it was then (a couple's record, the day it was split)
 * @param without  a merge being undone: as if it weren't there
 * @param only     this record by itself, not the ones merged into it
 */
async function saidNo(q, orgId, id, { upto = null, without = null, only = false, depth = 0 } = {}) {
  const by = upto == null ? Infinity : ms(upto), fam = await joined(q, orgId, id), then = r => ms(r.at) <= by;
  // Each record in this one, with the way up from it: whose ask speaks for it, and since when.
  const ways = new Map([[id, [{ id, since: 0 }]]]), under = only ? [] : fam.merges.filter(m => m.id !== without && then(m));
  for (const [at, way] of ways) for (const m of under) if (m.kept === at && !ways.has(m.merged)) ways.set(m.merged, [{ id: m.merged, since: 0 }, ...way.map(w => ({ id: w.id, since: Math.max(w.since, ms(m.at)) }))]);
  const read = async (table, sql) => (await q(sql, [orgId, fam.ids])).filter(then).map(r => ({ ...r, owner: fam.owner(table, r) }));
  const asks = await read("email_asked_again", "SELECT id, donor_id, created_at AS at FROM email_asked_again WHERE org_id = ? AND donor_id = ANY(?::text[])");
  const rows = await read("email_said_no", "SELECT id, donor_id, kind, at, source, said_from, tool, day::text AS day FROM email_said_no WHERE org_id = ? AND donor_id = ANY(?::text[])");
  const changes = await read("person_changes", `SELECT id, donor_id, created_at AS at, created_by, jsonb_exists(before, 'email') AS moved, before ->> 'email' AS was, after ->> 'do_not_email' = 'true' AS marked FROM person_changes
      WHERE org_id = ? AND donor_id = ANY(?::text[]) AND (jsonb_exists(before, 'email') OR after ->> 'do_not_email' = 'true') ORDER BY created_at, id`);
  const live = (n, way) => !asks.some(a => way.some(w => w.id === a.owner && ms(a.at) > n.ms && ms(a.at) > w.since));
  const out = [];
  for (const [r, way] of ways) {
    const mine = rows.filter(n => n.owner === r).map(n => ({ owner: r, at: n.at, ms: ms(n.at), kind: n.kind, file: isFile(n.source), source: n.source, stored: true, from: n.said_from, tool: n.tool, day: n.day }));
    mine.push(...await fromLines(q, orgId, r, changes.filter(c => c.owner === r), by));
    const own = changes.filter(c => c.owner === r && c.marked && (THEIRS.has(c.created_by) || c.created_by === SPAM));
    if (!mine.some(n => !n.file)) for (const c of own) mine.push({ owner: r, at: c.at, ms: ms(c.at), kind: c.created_by === SPAM ? "spam" : "unsubscribed", source: "history", weak: true, from: c.created_by === "system:fix146" ? "repair" : null });
    for (const n of mine) n.marked = own.some(c => Math.abs(ms(c.at) - n.ms) < MINUTE);
    if (depth < 4) for (const s of await q("SELECT donor_id, created_at AS at FROM name_fixes WHERE org_id = ? AND created_donor_id = ? AND undone_at IS NULL", [orgId, r])) {
      if (then(s)) mine.push(...(await saidNo(q, orgId, s.donor_id, { upto: s.at, depth: depth + 1 })).map(n => ({ ...n, owner: r, of: n.of || s.donor_id, stored: false })));
    }
    out.push(...mine.filter(n => live(n, way)));
  }
  out.sort((a, b) => b.ms - a.ms || Number(!!b.stored) - Number(!!a.stored));
  out.asked = Math.max(0, ...asks.filter(a => a.owner === id).map(a => ms(a.at)));
  out.ids = fam.ids;
  return out;
}

// The lines about an address that is theirs, or was their main one the day the line was written, whoever has it now.
async function fromLines(q, orgId, id, changes, by) {
  const [d] = await q(`SELECT email, email2, (SELECT COALESCE(jsonb_agg(jsonb_build_object('on', m.undone_at IS NULL, 'k1', m.kept_before ->> 'email', 'k2', m.kept_before ->> 'email2', 'm1', m.merged_before ->> 'email', 'm2', m.merged_before ->> 'email2')), '[]'::jsonb)
        FROM donor_merges m WHERE m.org_id = d.org_id AND m.kept_id = d.id) AS merges FROM donors d WHERE d.id = ? AND d.org_id = ? AND d.erased_at IS NULL`, [id, orgId]);
  if (!d) return [];
  // An address a merge gave them is the other record's.
  const lent = on => new Set(d.merges.filter(m => !on || m.on).flatMap(m => [m.m1, m.m2].map(low).filter(e => e && e !== low(m.k1) && e !== low(m.k2))));
  const nowNot = lent(true), everNot = lent(false), had = changes.filter(c => c.moved);
  const all = [...new Set([...[d.email, d.email2].map(low).filter(e => !nowNot.has(e)), ...[...had.map(c => c.was), ...d.merges.filter(m => m.on).flatMap(m => [m.k1, m.k2])].map(low).filter(e => !everNot.has(e))])].filter(Boolean);
  if (!all.length) return [];
  const about = await whose(q, orgId, all);
  const then = t => { const next = had.find(c => ms(c.at) > t); return low(next ? next.was : d.email); };
  const lines = (await unsubscribed().rows(q, orgId, all)).filter(l => ms(l.at) <= by && l.reason !== "bounced" && l.source !== "erasure"), out = [];
  for (const l of lines) {
    if (then(ms(l.at)) === l.e) { out.push(l); continue; }
    // Nobody has it now, or it is a second address: theirs, unless it was somebody else's main one that day.
    if ((about.get(l.e) || []).includes(id) && !(await q(`SELECT 1 AS y FROM person_changes p WHERE p.org_id = ? AND p.donor_id <> ? AND jsonb_exists(p.before, 'email') AND LOWER(TRIM(p.before ->> 'email')) = ? AND p.created_at > ? LIMIT 1`, [orgId, id, l.e, l.at])).length) out.push(l);
  }
  return out
    .map(l => ({ owner: id, at: l.at, ms: ms(l.at), kind: l.reason === "complained" ? "spam" : "unsubscribed", file: isFile(l.source), source: l.source, e: l.e, ours: l.ours }));
}

// How it was said, and the day: { from: "link" | "tool" | "file" | "repair" | null, tool, day }.
async function told(q, orgId, n, ids) {
  if (n.from || n.kind === "spam") return { from: n.from || null, tool: n.tool || null, day: n.day || null };
  if (n.file) return { from: "file", tool: null, day: null };
  // The email tool's word has its own line on the timeline, written with it and dated the day it happened there.
  const [near] = await q(`SELECT date::text AS date, created_by FROM interactions WHERE org_id = ? AND donor_id = ANY(?::text[]) AND created_by LIKE 'system:email-marketing/%' AND note LIKE 'Unsubscribed %'
      AND created_at BETWEEN ?::timestamptz - INTERVAL '2 minutes' AND ?::timestamptz + INTERVAL '2 minutes' ORDER BY created_at DESC LIMIT 1`, [orgId, [...ids, ...(n.of ? [n.of] : [])], n.at, n.at]);
  if (near) return { from: "tool", tool: near.created_by.endsWith("/mailchimp") ? "Mailchimp" : "Constant Contact", day: near.date };
  // No such line: it was the link when the press is what marked them, or when no email tool was ever connected.
  return { from: n.weak || n.marked || !(await unsubscribed().hadTool(q, orgId)) ? "link" : null, tool: null, day: null };
}

const add = (q, orgId, r) => q(`INSERT INTO email_said_no (id, org_id, donor_id, kind, at, source, said_from, tool, day) VALUES (?,?,?,?,?,?,?,?,?) RETURNING id`,
  [newId("esn"), orgId, r.donorId, r.kind, r.at, r.source || null, r.from || null, r.tool || null, r.day || null]);

// They have just said it: on each of these records and everything merged into them. A double click is one. Returns the new rows' ids.
async function write(q, orgId, ids, kind = "unsubscribed", from = "link") {
  if (!ids.length) return [];
  const all = (await q(`WITH RECURSIVE t AS (SELECT UNNEST(?::text[]) AS id UNION SELECT m.merged_id FROM t JOIN donor_merges m ON m.org_id = ? AND m.kept_id = t.id AND m.undone_at IS NULL)
      SELECT t.id FROM t JOIN donors d ON d.id = t.id AND d.org_id = ? AND d.erased_at IS NULL
       WHERE NOT EXISTS (SELECT 1 FROM email_said_no n WHERE n.org_id = d.org_id AND n.donor_id = d.id AND n.kind = ? AND n.said_from = ? AND n.at > clock_timestamp() - INTERVAL '5 seconds'
         AND NOT EXISTS (SELECT 1 FROM email_asked_again a WHERE a.org_id = d.org_id AND a.donor_id = d.id AND a.created_at > n.at)) ORDER BY t.id`, [ids, orgId, orgId, kind, from])).map(r => r.id);
  if (!all.length) return [];
  return (await q(`INSERT INTO email_said_no (id, org_id, donor_id, kind, at, source, said_from) SELECT 'esn_' || LEFT(REPLACE(gen_random_uuid()::text, '-', ''), 20), ?, v.id, ?, clock_timestamp(), ?, ? FROM UNNEST(?::text[]) AS v(id) RETURNING id`,
    [orgId, kind, kind === "spam" ? "webhook" : "campaign", from, all])).map(r => r.id);
}

// What these people have said, kept on them before something that says it goes. In the caller's transaction.
async function keep(q, orgId, ids) {
  for (const id of new Set(ids)) {
    const said = await saidNo(q, orgId, id, { only: true }), has = said.filter(n => n.stored), theirs = [];
    for (const n of said.filter(x => !x.stored)) {
      if (has.some(h => h.kind === n.kind && !!h.file === !!n.file && Math.abs(h.ms - n.ms) < 1000)) continue;
      await add(q, orgId, { donorId: id, kind: n.kind, at: n.at, source: n.source, ...await told(q, orgId, n, said.ids) });
      has.push(n); if (!n.file) theirs.push(n);
    }
    if (theirs.length) await require("./importPeople").saidThemselves(q, orgId, [id], "do_not_email", "system:unsubscribe");   // so undoing a file that had marked them leaves it
  }
}
// The second person of a couple's record split in two (coupleSplit.js) has only the first one's word for it, so it is kept before that goes.
const keepSplit = async (q, orgId, ids) => keep(q, orgId, (await q("SELECT created_donor_id AS id FROM name_fixes WHERE org_id = ? AND donor_id = ANY(?::text[]) AND created_donor_id IS NOT NULL AND undone_at IS NULL", [orgId, ids])).map(r => r.id));

// Is a no of theirs kept, whatever happens to the lines and the marks? What an Undo asks before it takes a mark off.
const kept = async (q, orgId, id, opts) => (await saidNo(q, orgId, id, opts)).some(n => n.stored);

module.exports = { saidNo, told, write, keep, keepSplit, kept };
