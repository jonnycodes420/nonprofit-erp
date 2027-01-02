// server/outreach/campaignPeople.js · FIX-181. A YES COVERS WHAT THE GROUP SAYS, NOT ONLY WHICH GROUP.
//
// A campaign keeps only which group it goes to, and the group is read when the email goes. So with every yes Steward
// keeps what the audience said at that moment (campaign_yes_people, one row an email), and three places ask about it:
//   · a change to a group, a saved audience or a saved report (changing(), through server/core/ownRules.js): an email whose
//     people are no longer the ones approved waits for an admin again, unless an admin here made the change
//   · the scheduled send (atTheSend()): the list it checks and the list it mails are one read
//   · Approve and Send: the mark of what was on screen comes back with the press (markOf())
// A CHANGE is a different rule, or anybody in a hand-kept group, or picked one by one, who wasn't there at the yes. Taking people out is not one,
// unless nobody is left. A new name is not one. A person whose own record comes to fit an unchanged rule is not one.
// An email with nothing kept (scheduled before this) goes as it did; its next yes fills it in. Nobody guesses what was seen.
//
// ANYTHING NEW THAT WRITES group_members, audiences OR A SAVED REPORT goes through ownRules.around(). The send's own
// check is behind it, for the doors that don't.
//
// ORDER OF LOCKS: the organization's one turn (turn()), then the emails, in id order, then the group. Every path that gives a
// yes, takes one away because of who gets it, or changes a group takes the turn before its first lock, so two people never
// wait on each other and nobody gives a yes while who it covers is changing.
"use strict";
const crypto = require("crypto");
const { query, queryTx, withAmbientTransaction } = require("../../db");
const { sql } = require("../db/sql");
const YES = require("./campaignYes");
const READS = require("../groups/groupReads");

const { audienceOf, plain, YES_GONE } = YES;
const json = v => { if (typeof v !== "string") return v; try { return JSON.parse(v); } catch { return undefined; } };
const text = v => JSON.stringify(plain(v));
const presser = req => ({ id: req.user.userId, name: req.user.support ? req.user.support.name : req.user.name || req.user.email || null });   // as actor(req) names them
const isGroup = who => (who.mode === "audience" || who.mode === "group") && who.audienceId;

// ── WHAT AN AUDIENCE SAYS ──────────────────────────────────────────────────
// The groups a rule names: the one inside it, and each one its list filter names. The report it keeps up with, if any.
function insideOf(rules) {
  const where = json(rules.where), report = json(rules.report);
  const named = ((where && where.conditions) || []).filter(c => c && c.field === "group" && c.value).map(c => String(c.value).trim());
  return { groups: [...(rules.groupId ? [String(rules.groupId)] : []), ...named], report: report && report.kind === "saved" && !String(report.id).startsWith("std:") ? report : null };
}
// The rule by its meaning: a report's title on the group is a label.
function ruleOf(rules) {
  const r = { ...rules };
  for (const k of ["where", "report"]) if (r[k] !== undefined) { const v = json(r[k]); r[k] = v && typeof v === "object" ? { ...v } : r[k]; }
  if (r.report && typeof r.report === "object") delete r.report.label;
  return r;
}

// The people picked one by one, in the email itself or in a saved audience, or null.
const pickedIn = choice => (choice.mode !== "manual" ? null : (Array.isArray(choice.donorIds) ? choice.donorIds : []).filter(x => typeof x === "string"));

// { who, groups, reports, people, gone }. `people`: the ids in each hand-kept group, and the ones `picked` in the email. `gone`: what could not be read, which
// is never everybody and never "no change". `kept`: what this pass has read already, so each group is read once.
// `hold`: a yes holds what it read until it is saved, so a change to it waits and then sees the yes.
async function says(q, orgId, segment, { kept = new Map(), hold = false, people = true } = {}) {
  const who = audienceOf(segment), out = { who, groups: {}, reports: {}, people: {}, gone: [] };
  const once = async (key, read) => { if (!kept.has(key)) kept.set(key, await read()); return kept.get(key); };
  const share = hold ? " FOR SHARE" : "";
  if (who.unreadable !== undefined) out.gone.push("segment");
  if (who.mode === "audience" && !who.audienceId) out.gone.push("group");
  const chosen = people && pickedIn(who);
  if (chosen) out.people.picked = await READS.stillHere(q, orgId, chosen);
  const left = isGroup(who) ? [String(who.audienceId)] : [];
  while (left.length) {
    const id = left.shift();
    if (out.groups[id] || out.gone.includes(id)) continue;
    const row = await once("g" + id, async () => (await q(`SELECT id, kind, segment, rules FROM audiences WHERE id=? AND org_id=?${share}`, [id, orgId]))[0] || null);
    const rules = row && row.kind === "dynamic" ? json(row.rules) : null;
    if (!row || (row.kind && row.kind !== "static" && !(rules && typeof rules === "object"))) { out.gone.push(id); continue; }
    if (!row.kind) { out.groups[id] = { choices: audienceOf(row.segment) }; if (out.groups[id].choices.unreadable !== undefined) out.gone.push(id);
      const inIt = people && pickedIn(out.groups[id].choices);
      if (inIt) out.people[id] = await once("p" + id, () => READS.stillHere(q, orgId, inIt));
      continue; }
    if (row.kind === "static") {
      out.groups[id] = { byHand: true };
      if (people) out.people[id] = await once("p" + id, () => READS.byHand(q, orgId, id));
      continue;
    }
    out.groups[id] = { rules: ruleOf(rules) };
    const inside = insideOf(rules);
    left.push(...inside.groups);
    if (inside.report) {
      const rid = String(inside.report.id);
      const rep = await once("r" + rid, () => READS.reportNow(q, orgId, rid, hold));
      // The group reads it as the person who made the group: one no longer shared with them is gone to it.
      if (!rep || !(rep.shared === true || rep.owner_id === inside.report.by)) out.gone.push("r" + rid);
      else out.reports[rid] = json(rep.definition);
    }
  }
  return out;
}

const ruleText = s => text([s.who, s.groups, s.reports]);
const markOf = s => crypto.createHash("sha256").update(text([s.who, s.groups, s.reports, s.people, s.gone])).digest("hex").slice(0, 24);

// Would the email go to somebody the yes didn't cover, or to nobody at all?
function differs(yes, now) {
  if (now.gone.length || ruleText(yes) !== ruleText(now)) return true;
  for (const [id, ids] of Object.entries(now.people)) {
    const were = (yes.people || {})[id] || [], ok = new Set(were);
    if (ids.some(x => !ok.has(x)) || (were.length && !ids.length)) return true;
  }
  return false;
}

// One at a time in an organization, until the transaction ends. Before any other lock this file's callers take.
const turn = (q, orgId) => q("SELECT pg_advisory_xact_lock(hashtext(?))", ["campaign-people:" + orgId]);

// ── KEEPING IT ─────────────────────────────────────────────────────────────
const HOLDS_A_YES = "(status='scheduled' OR (status='draft' AND approved_at IS NOT NULL))";
const holdsAYes = c => c.status === "scheduled" || (c.status === "draft" && !!c.approved_at);

const keep = (q, orgId, id, said) => q(`INSERT INTO campaign_yes_people (campaign_id, org_id, said) VALUES (?,?,?::jsonb)
  ON CONFLICT (campaign_id) DO UPDATE SET said = EXCLUDED.said, kept_at = NOW()`, [id, orgId, JSON.stringify(said)]);
const keptFor = async (q, orgId, ids) => new Map((ids.length ? await q("SELECT campaign_id, said FROM campaign_yes_people WHERE org_id=? AND campaign_id = ANY(?::text[])", [orgId, ids]) : [])
  .map(r => [r.campaign_id, json(r.said)]));

// An admin has just said yes to this row as it now stands. In the transaction that wrote it, which took its turn first.
// `said`: what the admin's mark was checked against, kept as it was read. A second read could hold somebody new.
async function keepYes(q, orgId, row, said = null) {
  if (row && holdsAYes(row)) await keep(q, orgId, row.id, said ? { ...said, who: audienceOf(row.segment) } : await says(q, orgId, row.segment, { hold: true }));
}

// `by`: whose change it was, when that is known (FIX-134: the admins are told).
const waitAgain = (q, orgId, id, from, by = null) => { const ask = YES.asked({ was: { status: from }, status: "awaiting_approval", by, people: true });
  return q(sql`UPDATE campaigns SET status='awaiting_approval', updated_at=NOW()${YES_GONE}${ask} WHERE id=${id} AND org_id=${orgId} AND status=${from} RETURNING id, name`); };

// ── SOMEBODY CHANGES A GROUP, A SAVED AUDIENCE OR A SAVED REPORT ───────────
// Only an email that goes to a group can change this way, so an organization with none pays one small read.
const named = c => c.name || "The email";
const waitsWords = list => (!list.length ? null : list.length === 1 ? `${named(list[0])} needs an admin's approval again, because you changed who gets it.`
  : `${list.length} emails need an admin's approval again, because you changed who gets them.`);

const lockThem = (q, orgId) => q(`SELECT id, name, status, segment FROM campaigns
   WHERE org_id=? AND ${HOLDS_A_YES} AND segment LIKE '%"audienceId"%' ORDER BY id FOR UPDATE`, [orgId]);
async function readThem(q, orgId) {
  const rows = await lockThem(q, orgId), yes = await keptFor(q, orgId, rows.map(r => r.id)), kept = new Map(), out = new Map();
  for (const c of rows) {
    if (!yes.has(c.id)) continue;   // scheduled before this was kept: it goes as it did
    const now = await says(q, orgId, c.segment, { kept });
    out.set(c.id, { c, now, mark: markOf(now), off: differs(yes.get(c.id), now) });
  }
  return out;
}

// Before the change, in its transaction. Answers what to run after it, which says which emails now wait (or null).
const changing = (table, held) => async (q, req, id) => {
  const orgId = req.user.orgId;
  await turn(q, orgId);
  const before = await readThem(q, orgId);
  await q(`SELECT id FROM ${table} WHERE id=? AND org_id=? ${held}`, [String(id), orgId]);
  return async () => {
    const after = await readThem(q, orgId);
    if (!after.size) return null;
    const admin = await YES.mayYes(req), told = [];
    for (const [cid, a] of after) {
      const was = before.get(cid), moved = !was || was.mark !== a.mark;
      if (admin && moved && !a.off) { await keep(q, orgId, cid, a.now); continue; }   // their own change needs nobody's yes
      if (!a.off) continue;
      if (admin && a.now.gone.length) continue;   // nothing left to say yes to: what was approved stays kept, for an Undo, and the send stops it
      // An admin's change says yes to what they changed, never to a change somebody else made before it.
      if (admin && moved && was && !was.off) { await keep(q, orgId, cid, a.now); continue; }
      const [c] = await waitAgain(q, orgId, cid, a.c.status, moved && !admin ? presser(req) : null);
      if (c && moved) told.push(c);
    }
    return admin ? null : waitsWords(told);
  };
};

// ── THE SEND ───────────────────────────────────────────────────────────────
// What the audience says and who is in it, as one moment of the database. `audience` is the send's own campaignAudience.
const oneMoment = fn => withAmbientTransaction(async () => { await query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ"); return fn(); });
const whoNow = async (campaign, orgId, audience, opts = {}) => ({ said: await says(query, orgId, campaign.segment), yes: (await keptFor(query, orgId, [campaign.id])).get(campaign.id), aud: await audience(campaign, orgId, opts) });
const together = (campaign, orgId, audience, opts = {}) => oneMoment(() => whoNow(campaign, orgId, audience, opts));
// A scheduled email's turn: { aud } is who to mail, never to be read again; { off: true } is nobody. Called inside oneMoment(),
// which takes the email and saves who gets it too (FIX-201).
async function atTheSend(campaign, audience) {
  const { said, yes, aud } = await whoNow(campaign, campaign.org_id, audience);
  if (aud.orgGate.reason === "org_gate_unreadable") throw new Error("who gets it could not be read");
  return yes && differs(yes, said) ? { off: true } : { off: false, aud };
}
// It didn't go. One line in the audit trail, in no donor's name.
async function heldBack(campaign) {
  const [c] = await waitAgain(query, campaign.org_id, campaign.id, "sending");
  if (!c) return;
  const a = require("../jobs/jobAudit").jobActor("processScheduledCampaigns");
  await require("../../middleware/auditTrail").insertAuditRow({ orgId: campaign.org_id, actorId: a.id, actorName: a.name, actorKind: a.kind,
    action: "updated", entityType: "campaign", entityId: c.id, entityLabel: c.name || null, changes: {}, before: null, after: null,
    summary: `${named(c)} didn't go, because who gets it changed after it was approved.`, recordCount: null, method: null, path: null, status: null, ip: null });
}

// ── A GROUP THAT AN EMAIL USES ─────────────────────────────────────────────
// The emails set to go to this group, here or through another group. One that went quiet partway (the server stopped) is
// not going out any more, as Send itself reads it.
async function using(q, orgId, audienceId, { hold = false } = {}) {
  const rows = await q(`SELECT id, name, status, segment FROM campaigns
     WHERE org_id=? AND segment LIKE '%"audienceId"%' AND (status='awaiting_approval' OR ${HOLDS_A_YES} OR (status='sending' AND updated_at > NOW() - INTERVAL '15 minutes'))
     ORDER BY id${hold ? " FOR UPDATE" : ""}`, [orgId]);   // every one readThem() locks too, so the order is kept
  const kept = new Map(), out = [];
  for (const c of rows) {
    if (c.status === "draft") continue;   // approved with no time: nothing sets it going
    const s = await says(q, orgId, c.segment, { kept, people: false });
    if (s.groups[audienceId] || s.gone.includes(audienceId)) out.push({ id: c.id, name: c.name || "", status: c.status });
  }
  return out;
}
// Null, why not for this person, or { refuse } when nobody can now.
function mayNotRemove(goes, admin) {
  const now = goes.find(c => c.status === "sending");
  if (admin) return now ? { refuse: `${named(now)} is going out to this group now. Try again when it has finished.` } : null;
  return goes.length ? `Only an admin can remove this group while ${goes.length === 1 ? `${named(goes[0])} is` : `${goes.length} emails are`} set to go to it.` : null;
}
const goesWords = (goes, many) => (goes.length === 1 ? `${named(goes[0])} is set to go to ${many ? "one of them" : "it"}. That email becomes a draft, and nobody gets it until you choose who it goes to.`
  : `${goes.length} emails are set to go to ${many ? "them" : "it"}. They become drafts, and nobody gets them until you choose who they go to.`);

// Back to a draft, with the words, the people and the time kept. Answers the ones that were scheduled.
async function toDrafts(q, orgId, ids) {
  if (!ids.length) return [];
  const rows = await q("SELECT id, name, status FROM campaigns WHERE org_id=? AND id = ANY(?::text[]) AND status IN ('scheduled','awaiting_approval') ORDER BY id FOR UPDATE", [orgId, ids]);
  if (rows.length) await q(`UPDATE campaigns SET status='draft', updated_at=NOW()${YES_GONE} WHERE org_id=? AND id = ANY(?::text[])`, [orgId, rows.map(r => r.id)]);
  return rows.filter(r => r.status === "scheduled");
}

// ── TWO RECORDS OF ONE PERSON BECOME ONE ───────────────────────────────────
// The merge moves the place in the group to the person kept, who was approved under the other id. Undoing it takes that out.
const yesRows = (q, orgId, which, id) => q(`SELECT y.campaign_id, y.said FROM campaign_yes_people y JOIN campaigns c ON c.id = y.campaign_id AND ${HOLDS_A_YES}
   WHERE y.org_id=? AND ${which} ORDER BY y.campaign_id FOR UPDATE OF y`, [orgId, id]);
async function merged(q, orgId, mergeId, keptId, mergedId) {
  for (const r of await yesRows(q, orgId, "y.said->>'people' LIKE '%' || ? || '%'", mergedId)) {
    const said = json(r.said), joined = [];
    for (const [g, ids] of Object.entries(said.people || {})) if (ids.includes(mergedId) && !ids.includes(keptId)) { ids.push(keptId); joined.push(g); }
    if (!joined.length) continue;
    said.joined = { ...said.joined, [mergeId]: joined };
    await keep(q, orgId, r.campaign_id, said);
  }
}
async function unmerged(q, orgId, mergeId, keptId) {
  for (const r of await yesRows(q, orgId, "y.said->'joined'->>? IS NOT NULL", mergeId)) {
    const said = json(r.said);
    for (const g of said.joined[mergeId]) if (said.people[g]) said.people[g] = said.people[g].filter(x => x !== keptId);
    delete said.joined[mergeId];
    await keep(q, orgId, r.campaign_id, said);
  }
}

const register = require("../core/ownRules").register;
register("campaigns", {
  // Put back with a yes on it, by the admin who may (mayMove): that is a yes to who it goes to now.
  back: async (runTx, client, id, orgId) => {
    const q = (s, a) => queryTx(client, s, a);
    await turn(q, orgId);
    const said = await YES.restoredLate(runTx, client, id, orgId);
    const [row] = await q("SELECT id, status, segment, approved_at FROM campaigns WHERE id=? AND org_id=?", [id, orgId]);
    if (row && row.status === "scheduled") await keepYes(q, orgId, row);
    return said;
  },
  // Retired, it doesn't go out.
  leaving: async (q, { orgId, row, mode }) => {
    await turn(q, orgId);
    return mode === "retire" && (await toDrafts(q, orgId, [row.id])).length ? { said: "It was scheduled, so it won't go out." } : null;
  },
  leftMany: n => (n === 1 ? "One of them was scheduled, so it won't go out." : `${n} of them were scheduled, so they won't go out.`),
});
register("audiences", {
  mayYes: YES.mayYes,   // FIX-322: `admin` below is whoever may say yes to an email
  changing: changing("audiences", "FOR NO KEY UPDATE"),
  mayMove: async (row, admin, { back = false } = {}) => (back || !row ? null : mayNotRemove(await using(query, row.org_id, row.id), admin)),
  // Asked again under the emails' locks: one may have been scheduled since the box was read.
  leaving: async (q, { orgId, row, admin }) => {
    await turn(q, orgId);
    const goes = await using(q, orgId, row.id, { hold: true }), no = mayNotRemove(goes, admin);
    if (no) return { refuse: no.refuse || no };
    await toDrafts(q, orgId, goes.map(c => c.id));
    return null;
  },
  usedBy: async (q, orgId, id) => (await using(q, orgId, id)).map(({ id: cid, name }) => ({ id: cid, name })),
  usedWords: goesWords,
  // The lists Steward made that another group's rule names, for the daily tidy (server/groups/atlasExpiry.js).
  insideOthers: async q => (await q("SELECT a.id FROM audiences a WHERE a.made_by='atlas' AND EXISTS (SELECT 1 FROM audiences o WHERE o.org_id = a.org_id AND o.id <> a.id AND COALESCE(o.rules::text, '') LIKE '%' || a.id || '%')")).map(r => r.id),
});
register("saved_reports", { changing: changing("saved_reports", "FOR NO KEY UPDATE") });
register("donors", { merged, unmerged });

module.exports = { says, differs, markOf, turn, keepYes, together, oneMoment, atTheSend, heldBack, toDrafts, using };
