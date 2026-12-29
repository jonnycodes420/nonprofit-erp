// server/finance/emailTags.js · FIX-160. THE TAGS STEWARD PUTS ON SOMEBODY IN THE EMAIL TOOL, AND TAKES OFF AGAIN.
//
// emailMarketing.js works out who should have which tag and hands it here; this file makes the tool agree.
//   · Only a tag Steward put on ever comes off. `email_tool_tags` says which those are. A tag somebody already had when
//     Steward came to put it on is theirs, and is never written there.
//   · Nobody is added or re-subscribed in order to be tagged: every call here is about a contact that is already there.
//   · Mailchimp is asked person by person and answers at once, always with is_syncing, which keeps a tag from starting an
//     automation there. Constant Contact takes up to 500 people at a time as a job that finishes later, so what became of
//     it is read at the start of the next read (settleJobs), and the table changes then and not when it was asked.
//   · A tag that fails is a sentence, never a broken connection.
// FIX-159 item 6 adds its own tag through `want`, `keep` and `went` (emailNoAsk.js); nothing here knows what a tag means.
"use strict";
const crypto = require("crypto");
const { newId } = require("../shared/newId");

const keyOf = t => String(t || "").trim().toLowerCase();
const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const parsed = v => (typeof v === "string" ? JSON.parse(v || "null") : v);
const isNo = e => e.status >= 400 && e.status < 500;   // the tool said no; anything else may have landed
const JOB_PEOPLE = 500, MAX_PAGES = 200, DAY = 86400000;
const NOT_FINISHED = new Set(["failed", "cancelled", "canceled", "timed_out"]);
const memberPath = (audienceId, email) =>
  `/lists/${encodeURIComponent(audienceId)}/members/${crypto.createHash("md5").update(email).digest("hex")}`;

// `marks(addresses)` reads the do-not marks again, right before a call: working out who has what can take minutes.
// `forMark(address, tagKey)`: this tag is for a mark on the person, and no group of theirs carries it.
// ctx: { marks, forMark, query, run, call(path, opts), orgId, provider, connectionId, audienceId, who: { id, name } }
const scopeOf = c => [c.orgId, c.provider, c.provider === "mailchimp" ? c.audienceId : ""];
const SCOPE = "org_id=? AND provider=? AND audience_id=?";

async function note(c, rows, state) {   // rows: [{ email, ref, tag }]
  for (const part of chunks(rows, 1000)) {
    await c.run(
      `INSERT INTO email_tool_tags (id, org_id, provider, audience_id, email, contact_ref, tag, tag_key, for_mark, state, created_by, created_by_name)
       SELECT x.id, ?, ?, ?, x.email, x.ref, x.tag, x.tag_key, x.for_mark, ?, ?, ?
         FROM unnest(?::text[], ?::text[], ?::text[], ?::text[], ?::text[], ?::boolean[]) AS x(id, email, ref, tag, tag_key, for_mark)
       ON CONFLICT (org_id, provider, audience_id, email, tag_key)
       DO UPDATE SET state=EXCLUDED.state, tag=EXCLUDED.tag, for_mark=EXCLUDED.for_mark, contact_ref=COALESCE(EXCLUDED.contact_ref, email_tool_tags.contact_ref),
                     job_id=NULL, updated_at=NOW()`,
      [...scopeOf(c), state, c.who.id, c.who.name, part.map(() => newId("ett")), part.map(r => r.email),
       part.map(r => r.ref || null), part.map(r => r.tag), part.map(r => keyOf(r.tag)), part.map(r => c.forMark(r.email, keyOf(r.tag)))]);
  }
}
const setState = (c, ids, state, jobId = null) => ids.length
  ? c.run(`UPDATE email_tool_tags SET state=?, job_id=?, updated_at=NOW() WHERE org_id=? AND id = ANY(?::text[])`, [state, jobId, c.orgId, ids]) : null;
const forget = (c, ids) => ids.length ? c.run(`DELETE FROM email_tool_tags WHERE org_id=? AND id = ANY(?::text[])`, [c.orgId, ids]) : null;
const kept = c => c.query(`SELECT id, email, contact_ref, tag, tag_key, for_mark, state, job_id FROM email_tool_tags WHERE ${SCOPE}`, scopeOf(c));

/**
 * Make the tool agree.
 * @param want     Map address -> the tags it should have: everybody in the chosen groups who may be emailed, whoever this run adds
 * @param went     Map address -> { ref, answer } for the people the tool accepted in this run (ref: Constant Contact's id; answer: Mailchimp's)
 *                 `already`: they didn't go in this run, they are there and may need a tag `mayStart` allows
 * @param mayTouch (address, tagKey) -> false for somebody who unsubscribed, or is marked do not contact, or is recorded as deceased
 * @param mayStart (address, tagKey) -> true when a press asked for this tag on this address. The night starts none itself; a tag
 *                 already asked for or refused (its row says so) is asked for again whatever this says
 * @param keep     (address, tagKey, row) -> true for a tag that stays whatever `want` says (its group is in the Trash)
 * @param budget   how many people may have a tag taken off one by one (Mailchimp) in this run
 * @returns { asked, later (true: the tool does it in its own time), missing: [{ tag, people }], still: [{ tag, people }], again: [{ kind, tag, people }] }
 */
async function applyTags(c, args) {
  return c.provider === "mailchimp" ? mailchimp(c, args) : constantContact(c, args);
}

const askedBefore = r => !!r && (r.state === "asked" || r.state === "refused");
// A tag to take off that wasn't: remembered as leaving, so the night takes it off too, whatever the groups say by then.
const willLeave = (c, rows) => setState(c, rows.filter(r => r.state === "on").map(r => r.id), "leaving");
const tally = () => {
  const m = new Map();
  return { add: (tag, n = 1) => { const k = keyOf(tag), t = m.get(k) || { tag, people: 0 }; t.people += n; m.set(k, t); },
           list: () => [...m.values()] };
};
const touchable = (rows, may) => new Map([...(rows || [])].filter(([k]) => may(k)));
const byEmail = rows => { const m = new Map(); for (const r of rows) { if (!m.has(r.email)) m.set(r.email, new Map()); m.get(r.email).set(r.tag_key, r); } return m; };

// ── MAILCHIMP ──────────────────────────────────────────────────────────────
// The add-or-update answer lists the person's tags, 50 at most. Fewer than that is all of them; otherwise ask.
async function tagsThere(c, email, answer) {
  if (answer && Array.isArray(answer.tags) && answer.tags.length < 50 && !(Number(answer.tags_count) > answer.tags.length))
    return new Set(answer.tags.map(t => keyOf(t.name)));
  const out = new Set();
  for (let offset = 0; ; offset += 1000) {
    const b = await c.call(`${memberPath(c.audienceId, email)}/tags?count=1000&offset=${offset}`);
    for (const t of b.tags || []) out.add(keyOf(t.name));
    if ((b.tags || []).length < 1000) return out;
  }
}

async function mailchimp(c, { want, went, mayTouch, mayStart, keep, budget }) {
  const have = byEmail(await kept(c)), missing = tally(), still = tally();
  let asked = 0, stopped = false, bad = 0, alone = 0;
  for (const email of new Set([...went.keys(), ...have.keys()])) {
    const mine = touchable(have.get(email), k => mayTouch(email, k)), here = went.get(email), all = (want.get(email) || []).filter(t => mayTouch(email, keyOf(t))), keys = new Set(all.map(keyOf));
    const wanted = all.filter(t => mayStart(email, keyOf(t)) || askedBefore(mine.get(keyOf(t))));
    let offs = [...mine.values()].filter(r => !keys.has(r.tag_key) && (r.state === "leaving" || !keep(email, r.tag_key, r)));
    // Refused: Steward never got it on. If it is there now somebody put it on by hand, and it is theirs.
    await forget(c, offs.filter(r => r.state === "refused").map(r => r.id));
    offs = offs.filter(r => r.state !== "refused");
    const again = wanted.filter(t => askedBefore(mine.get(keyOf(t))));
    if (!here && !offs.length && !again.length) continue;
    const lost = tags => { for (const t of tags) missing.add(t); };
    if (stopped || ((!here || here.already) && ++alone > budget)) {
      const known = new Set(((here && here.answer && here.answer.tags) || []).map(t => keyOf(t.name)));
      const not = here ? wanted.filter(t => !known.has(keyOf(t))) : again;
      await note(c, not.filter(t => !mine.has(keyOf(t))).map(tag => ({ email, tag })), "refused");   // so the next read asks
      lost(not); await willLeave(c, offs); for (const r of offs) still.add(r.tag);
      continue;
    }
    let adds = here ? wanted : again, noted = false;
    try {
      // Is it already there? Then it is theirs, unless it is one Steward asked for and never heard back about.
      if (adds.length) {
        const there = await tagsThere(c, email, here && here.answer);
        const rowsThere = adds.map(t => mine.get(keyOf(t))).filter(r => r && there.has(r.tag_key));
        await setState(c, rowsThere.filter(r => r.state !== "on" && r.state !== "refused").map(r => r.id), "on");
        await forget(c, rowsThere.filter(r => r.state === "refused").map(r => r.id));
        adds = adds.filter(t => !there.has(keyOf(t)));
      }
      if (!adds.length && !offs.length) continue;
      const now = await c.marks([email]);
      adds = adds.filter(t => now.add(email, keyOf(t)));
      offs = offs.filter(r => now.off(email, r.tag_key));
      if (!adds.length && !offs.length) continue;
      await note(c, adds.map(tag => ({ email, tag })), "asked"); noted = true;
      await c.call(`${memberPath(c.audienceId, email)}/tags`, { method: "POST", body: {
        tags: [...adds.map(name => ({ name, status: "active" })), ...offs.map(r => ({ name: r.tag, status: "inactive" }))],
        is_syncing: true,   // never without it: a tag must not start an automation, which is an email nobody pressed Send on
      } });
      await note(c, adds.map(tag => ({ email, tag })), "on");
      await forget(c, offs.map(r => r.id));
      asked += adds.length; bad = 0;
    } catch (e) {
      if (e.status === undefined && !e.fromTool) throw e;   // Steward's own database, not the tool
      if (e.status === 404 && (!here || here.already)) { await forget(c, [...mine.values()].map(r => r.id)); continue; }   // no such contact there any more
      if (isNo(e) || !noted) await note(c, adds.filter(t => noted || !mine.has(keyOf(t))).map(tag => ({ email, tag })), "refused");
      lost(adds); await willLeave(c, offs); for (const r of offs) still.add(r.tag);
      if (e.status === 429 || ++bad >= 3) stopped = true;
    }
  }
  return { asked, later: false, missing: missing.list(), still: still.list(), again: [] };
}

// ── CONSTANT CONTACT ───────────────────────────────────────────────────────
// Every page of a listing. Only the cursor is taken from the next link: the one their guide shows for tags starts
// "/contacts-service/v3/accounts/…", which is not an address Steward can ask.
async function pages(c, path, take) {
  let next = "";
  for (let i = 0; i < MAX_PAGES; i++) {
    const b = await c.call(path + next);
    take(b);
    const href = b._links && b._links.next && b._links.next.href;
    const cursor = href && new URL(String(href), "https://x").searchParams.get("cursor");
    if (!cursor) return;
    next = `&cursor=${encodeURIComponent(cursor)}`;
  }
  // Cut short, "who already has it" would be wrong, and Steward could take a tag off that it never put on.
  const e = new Error("Constant Contact's listing did not end."); e.status = 508; throw e;
}
async function tagIds(c) {
  const ids = new Map();
  await pages(c, "/contact_tags?limit=500", b => { for (const t of b.tags || []) ids.set(keyOf(t.name), t.tag_id); });
  return ids;
}
async function makeTag(c, ids, name) {
  try { const t = await c.call("/contact_tags", { method: "POST", body: { name } }); if (t.tag_id) ids.set(keyOf(name), t.tag_id); }
  catch (e) {
    if (e.status !== 409) throw e;   // 409: somebody just made it
    for (const [k, v] of await tagIds(c)) ids.set(k, v);
  }
  return ids.get(keyOf(name));
}
// `taggings` is asked for and checked, so an answer that ignored the filter never reads as "everybody has it".
async function whoHas(c, tagId) {
  const out = new Set();
  await pages(c, `/contacts?tag_id=${encodeURIComponent(tagId)}&include=taggings&limit=500`, b => {
    for (const p of b.contacts || []) if ((p.taggings || []).includes(tagId)) out.add(p.contact_id); });
  return out;
}

/** What became of the jobs asked for before. Returns the ones that didn't finish: [{ kind, tag, emails }]. */
async function settleJobs(c, saved, now = Date.now()) {
  const jobs = parsed(saved) || [], going = [], failed = [];
  for (const j of jobs) {
    let state = "", errors = [];
    try { const a = await c.call(`/activities/${encodeURIComponent(j.id)}`); state = String(a.state || "").toLowerCase(); errors = a.activity_errors || []; }
    catch (e) { state = e.status === 404 ? "gone" : ""; }   // gone: they keep a job ten days. The tags themselves are read below.
    const over = now - new Date(j.at).getTime() > DAY;
    if (state === "completed" && !errors.length) {
      await c.run(`UPDATE email_tool_tags SET state='on', job_id=NULL, updated_at=NOW() WHERE org_id=? AND job_id=? AND state='asked'`, [c.orgId, j.id]);
      await c.run(`DELETE FROM email_tool_tags WHERE org_id=? AND job_id=? AND state='leaving'`, [c.orgId, j.id]);
    } else if (state === "gone" || state === "completed" || NOT_FINISHED.has(state) || errors.length || over) {
      const people = await c.query(`UPDATE email_tool_tags SET job_id=NULL, updated_at=NOW() WHERE org_id=? AND job_id=? RETURNING email`, [c.orgId, j.id]);
      if (state !== "gone") failed.push({ kind: j.kind, tag: j.tag, emails: people.map(p => p.email) });
    } else going.push(j);   // initialized, processing, or a word Steward doesn't know
  }
  if (jobs.length) await saveJobs(c, going);
  return { going, failed };
}
const saveJobs = (c, jobs) => c.run(`UPDATE email_marketing_connections SET tag_jobs=?::jsonb WHERE id=? AND org_id=?`, [JSON.stringify(jobs), c.connectionId, c.orgId]);

async function constantContact(c, { want, went, mayTouch, mayStart, keep, jobs: { going, failed } }) {
  const missing = tally(), still = tally(), jobs = [...going];
  // A contact made again there is somebody new: what was on the old one says nothing about this one.
  const old = (await kept(c)).filter(r => { const w = went.get(r.email); return w && w.ref && r.contact_ref && r.contact_ref !== w.ref; });
  await forget(c, old.map(r => r.id));
  const have = byEmail(await kept(c));
  const adds = new Map(), offs = new Map();   // tagKey -> { tag, people: [{ email, ref, row }] }
  const put = (m, tag, p) => { const k = keyOf(tag); if (!m.has(k)) m.set(k, { tag, people: [] }); m.get(k).people.push(p); };
  for (const email of new Set([...went.keys(), ...have.keys()])) {
    const mine = touchable(have.get(email), k => mayTouch(email, k)), here = went.get(email), wanted = (want.get(email) || []).filter(t => mayTouch(email, keyOf(t))), keys = new Set(wanted.map(keyOf));
    for (const tag of wanted) {
      const row = mine.get(keyOf(tag));
      if (row && row.job_id) continue;   // still going there; asked again only once it has ended
      if (!mayStart(email, keyOf(tag)) && !askedBefore(row)) continue;
      if (!here && !(row && row.state !== "on")) continue;
      const ref = (here && here.ref) || (row && row.contact_ref);
      if (ref) put(adds, tag, { email, ref, row }); else missing.add(tag);
    }
    for (const row of mine.values()) if (!keys.has(row.tag_key) && !row.job_id && (row.state === "leaving" || !keep(email, row.tag_key, row))) put(offs, row.tag, { email, ref: row.contact_ref, row });
  }
  const again = [], redone = (kind, tag, people) => {
    const before = new Set(failed.filter(f => f.kind === kind && keyOf(f.tag) === keyOf(tag)).flatMap(f => f.emails));
    const n = people.filter(p => before.has(p.email)).length;
    if (n) { const a = again.find(x => x.kind === kind && x.tag === tag); if (a) a.people += n; else again.push({ kind, tag, people: n }); }
  };
  const fromTool = e => { if (e.status === undefined && !e.fromTool) throw e; };
  let asked = 0, stopped = false, ids = null;
  if (adds.size || offs.size) try { ids = await tagIds(c); } catch (e) { fromTool(e); stopped = true; }

  const ask = async (kind, tagId, tag, people) => {
    for (const part of chunks(people, JOB_PEOPLE)) {
      const a = await c.call(`/activities/contacts_taggings_${kind}`, { method: "POST", body: { source: { contact_ids: [...new Set(part.map(p => p.ref))] }, tag_ids: [tagId] } });
      const id = String(a.activity_id || "");
      if (!id) { const e = new Error("Constant Contact gave the job no name."); e.status = 502; throw e; }
      await c.run(`UPDATE email_tool_tags SET state=?, job_id=?, updated_at=NOW() WHERE ${SCOPE} AND tag_key=? AND email = ANY(?::text[])`,
        [kind === "add" ? "asked" : "leaving", id, ...scopeOf(c), keyOf(tag), part.map(p => p.email)]);
      jobs.push({ id, tag, kind, people: part.length, at: new Date().toISOString() });
      await saveJobs(c, jobs);
      redone(kind, tag, part);
      if (kind === "add") asked += part.length;
      part.forEach(p => { p.done = true; });
    }
  };
  for (const { tag, people } of adds.values()) {
    let left = people, noted = false;
    try {
      if (stopped) throw Object.assign(new Error("stopped"), { status: 429 });
      if (/[<>]/.test(tag)) throw Object.assign(new Error("not a tag there"), { status: 400 });
      let tagId = ids.get(keyOf(tag));
      if (tagId) {
        const there = await whoHas(c, tagId), rows = people.filter(p => there.has(p.ref) && p.row).map(p => p.row);
        // Theirs already, unless it is one Steward asked for and hadn't heard back about.
        await setState(c, rows.filter(r => r.state !== "on" && r.state !== "refused").map(r => r.id), "on");
        await forget(c, rows.filter(r => r.state === "refused").map(r => r.id));
        left = people.filter(p => !there.has(p.ref));
      } else tagId = await makeTag(c, ids, tag);
      if (!left.length) continue;
      const now = await c.marks([...new Set(left.map(p => p.email))]);
      left = left.filter(p => now.add(p.email, keyOf(tag)));
      if (!left.length) continue;
      if (!tagId) throw Object.assign(new Error("no tag"), { status: 502 });
      await note(c, left.map(p => ({ email: p.email, ref: p.ref, tag })), "asked"); noted = true;
      await ask("add", tagId, tag, left);
    } catch (e) {
      fromTool(e);
      const rest = left.filter(p => !p.done);
      if (isNo(e) || !noted) await note(c, rest.filter(p => !p.row || p.row.state === "refused").map(p => ({ email: p.email, ref: p.ref, tag })), "refused");
      missing.add(tag, rest.length);
      if (e.status === 429) stopped = true;
    }
  }
  for (const { tag, people } of offs.values()) {
    try {
      // Refused, or the tag is gone from the account: it isn't on them.
      const tagId = ids && ids.get(keyOf(tag)), not = people.filter(p => p.row.state === "refused" || !p.ref || (ids && !tagId));
      await forget(c, not.map(p => p.row.id));
      not.forEach(p => { p.done = true; });
      if (stopped) throw Object.assign(new Error("stopped"), { status: 429 });
      const now = await c.marks([...new Set(people.map(p => p.email))]);
      people.filter(p => !now.off(p.email, keyOf(tag))).forEach(p => { p.done = true; });
      await ask("remove", tagId, tag, people.filter(p => !p.done));
    } catch (e) {
      fromTool(e);
      const n = people.filter(p => !p.done).length;
      await willLeave(c, people.filter(p => !p.done).map(p => p.row));
      if (n) still.add(tag, n);
      if (e.status === 429) stopped = true;
    }
  }
  return { asked, later: asked > 0, missing: missing.list(), still: still.list(), again };
}

// ERASE: an erased person's address goes from here too (server/erasure/alsoErase.js).
require("../erasure/alsoErase").on("email-tool-tags", async ({ step, orgId, emails }) => {
  if ((emails || []).length) await step(`DELETE FROM email_tool_tags WHERE org_id=$1 AND email = ANY($2::text[])`, [orgId, emails]);
});

module.exports = { applyTags, settleJobs, keyOf, pages };
