// server/shared/draftAsks.js · FIX-159. A DRAFT STEWARD WROTE THAT ASKS, FOR SOMEBODY MARKED DO NOT ASK FOR MONEY.
//
// Steward doesn't write one, doesn't save one, and doesn't send one that was waiting. News and a thank-you still go. An
// email a person wrote themselves is theirs, and is never stopped here. The AI is never told who is marked: what it wrote
// is read afterwards (shared/asksForGift.js through ./askRule.js), so nothing it says can leak the mark or talk past it.
"use strict";
const { emailAsks } = require("./askRule");

// Map(donor id -> "own" | "home") for the ones an ask can't go to: they are marked, or somebody at their address is.
async function markedAmong(query, orgId, ids) {
  const list = [...new Set((ids || []).filter(Boolean).map(String))];
  const rows = list.length ? await query(`SELECT d.id, COALESCE(d.do_not_solicit, false) AS own FROM donors d WHERE d.org_id = ? AND d.id = ANY(?::text[])
      AND (d.do_not_solicit OR (COALESCE(d.email, '') <> '' AND EXISTS (SELECT 1 FROM donors m WHERE m.org_id = d.org_id AND LOWER(m.email) = LOWER(d.email)
           AND m.do_not_solicit AND m.deleted_at IS NULL)))`, [orgId, list]) : [];
  return new Map(rows.map(r => [r.id, r.own ? "own" : "home"]));
}
const whoIs = (name, whose) => (whose === "home" ? `Someone at ${name}'s email address` : name);
const count = n => n.toLocaleString("en-US");

// ── Waiting in the review queue (milestone_drafts) ──
// A task's email and a video thank-you are a person's own words. A shift reminder and a winner's pay link are service mail.
const HERS = new Set(["task", "video_thanks", "volunteer_reminder"]);
const stewardWrote = d => !HERS.has(d.source || "") && !String(d.milestone_key || "").startsWith("auction-winner:");
// Map(draft id -> { sentence, why }). `render(drafts)` gives them as they would go out.
async function queueRefusals(query, orgId, drafts, render = null) {
  const out = new Map(), mine = drafts.filter(stewardWrote);
  const marked = await markedAmong(query, orgId, mine.map(d => d.donor_id));
  const at = mine.filter(d => marked.has(d.donor_id));
  for (const d of at.length && render ? await render(at) : at) {
    if (!await emailAsks({ subject: d.subject, body: d.body })) continue;
    const whose = marked.get(d.donor_id);
    out.set(d.id, { sentence: `${whoIs(d.donor_name || "This person", whose)} is marked do not ask for money, and this email asks. Take the ask out, or write to them yourself.`,
      why: `${whose === "home" ? "Someone at this address is marked" : "Marked"} do not ask for money, and this email asks.` });
  }
  return out;
}

// ── What Steward has just written ──
// "own" | "home" when what was written asks and can't go to them, else null. `ids`: every record filed for this one person.
async function asksMarked(query, orgId, ids, { subject, body }) {
  const marked = [...(await markedAmong(query, orgId, ids)).values()];
  if (!marked.length || !await emailAsks({ subject, body })) return null;
  return marked.includes("own") ? "own" : "home";
}
// One person: the sentence that goes where the draft would have been, or null.
async function draftRefusal(query, orgId, { id, name }, words) {
  const whose = await asksMarked(query, orgId, [id], words);
  if (!whose) return null;
  return `${whoIs(name, whose)} is marked do not ask for money, so Steward didn't draft an email that asks for a gift. It can draft a thank-you or some news instead.`;
}

// A plan for several: { steps, leftOut } with the drafts that can't be written taken out, and a sentence for each kind of
// no. Somebody unsubscribed is left out of a group; asked for by name, the draft is still made, as before.
async function planWithout(query, orgId, steps, people) {
  const drafts = steps.filter(s => s.tool === "draft_note" && s.donorId), by = new Map(people.map(p => [p.id, p]));
  const ids = [...new Set(drafts.map(s => s.donorId))];
  if (!ids.length) return { steps, leftOut: null };
  const marked = await markedAmong(query, orgId, ids), noAsk = new Map(), noMail = new Set();
  if (ids.length > 1) {
    const rows = await query(`SELECT id, email FROM donors WHERE org_id = ? AND id = ANY(?::text[]) AND COALESCE(email, '') <> ''`, [orgId, ids]);
    const said = await require("../boot/share").ctx.donorMailDecisions("campaign", rows, orgId, { personOnly: true });
    for (const [id, d] of said) if (!d.send && (d.reason === "unsubscribed" || d.reason === "unsubscribe")) noMail.add(id);
  }
  const out = new Set();
  for (const s of drafts) {
    if (noMail.has(s.donorId)) out.add(s);
    else if (marked.has(s.donorId) && await emailAsks({ subject: s.subject, body: s.body })) { out.add(s); noAsk.set(s.donorId, marked.get(s.donorId)); }
  }
  const name = id => (by.get(id) || {}).name || "This person", said = [];
  if (noAsk.size === 1) { const [[id, whose]] = noAsk; said.push(`${whoIs(name(id), whose)} is marked do not ask for money, so Steward didn't draft an email that asks for a gift.${ids.length === 1 ? " It can draft a thank-you or some news instead." : ""}`); }
  else if (noAsk.size) said.push(`${count(noAsk.size)} people are marked do not ask for money, so Steward didn't draft an email that asks them for a gift.`);
  const one = noMail.size === 1;
  if (noMail.size) said.push(`${one ? name([...noMail][0]) : `${count(noMail.size)} people`} ${one ? "is" : "are"} unsubscribed or marked do not email, so Steward didn't draft an email to them.`);
  return { steps: steps.filter(s => !out.has(s)), leftOut: said.join(" ") || null };
}

module.exports = { markedAmong, queueRefusals, asksMarked, draftRefusal, planWithout };
