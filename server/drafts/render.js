// server/drafts/render.js · TRUTH-3. EVERY OPEN, PREVIEW AND SEND RE-RENDERS A DRAFT.
//
// A stored draft holds figure keys (shared/numbers/draftRender.js). This reads
// the person's figures today (shared/numbers/draftFigures.js, the same rules
// the profile reads) and fills them, for the draft queue (GET
// /milestone-drafts), Atlas's drafts (GET /agent/drafts and the waiting
// list), the note reminders' talking points, and the Send itself
// (server/shared/milestoneDrafts.js). FIX-279: only STEWARD'S OWN draft (a milestone, a check-in, a recipe) that nobody has saved or reviewed has a total it
// states read again as the true one. A template's, a journey's, a sequence's or a person's words are filled and never guessed at.
"use strict";
const { query } = require("../../db");
const N = require("../../shared/numbers");
const R = require("../../shared/numbers/draftRender");

// figures(orgId, donorId) with one read per person per call site.
function figureReader(orgId) {
  const cache = new Map();
  let fy = null;
  const read = async donorId => {
    if (!donorId) return null;
    if (!cache.has(donorId)) {
      if (!fy) {
        const [org] = await query("SELECT * FROM orgs WHERE id = ?", [orgId]);
        fy = N.fiscalYear.fiscalYearToDate(org || {});
        read.orgName = (org && org.name) || null;   // a name can look like a figure or a fund (draftRender.js named)
      }
      cache.set(donorId, await N.draftFigures.draftFigures(query, orgId, donorId, fy));
    }
    return cache.get(donorId);
  };
  return read;
}

// Steward's own words, until she has saved or reviewed them: then every figure is one she stands behind, and only the check at
// Send (figureCheck.js) judges it.
const stewardsOwn = row => !row.reviewed_at && (!row.source || String(row.source).startsWith("workflow:")) && !row.template_id;
// The words as they are read today: an amount an older version lost is a blank, then the figures.
function wordsNow(row, F, own, orgName) {
  const say = w => (own ? R.render : R.fill)(R.blankLost(w, { yearEnd: R.isYearEnd(row), orgName }), F, orgName);
  return { subject: say(row.subject), body: say(row.body) };
}
// The helper's lists (agent_drafts) don't read which of theirs began as a template, so it is asked here, once per list.
async function withTemplate(orgId, rows) {
  const ask = rows.filter(r => !("source" in r) && !("template_id" in r)).map(r => r.id).filter(Boolean);
  if (!ask.length) return rows;
  const from = await require("../core/startedFromTemplate").startedFromTemplate({ query }, orgId, ask);
  return rows.map(r => (from.has(r.id) ? { ...r, template_id: true } : r));
}

// One draft row ({ donor_id, subject, body }) with its figures filled, plus
// the header line. `read` is a figureReader for the org.
// FIX-75 item 3: and signed by the Brand kit's signer, for the org's name today (server/core/signedBy.js), read once per call.
const SB = require("../core/signedBy");
async function renderDraft(orgId, row, read = figureReader(orgId), signerP = null) {
  if (!row) return row;
  const signer = await (signerP || SB.signerFor(query, orgId)).catch(() => null);
  const signed = { ...row, body: SB.restate(row.body, signer), subject: SB.restate(row.subject, signer),
    signer: { name: signer ? signer.name : "", title: signer ? signer.title : "", missing: !signer || signer.missing, sentence: signer ? signer.sentence : SB.NO_SIGNER } };
  const F = await read(row.donor_id);
  if (!F) return signed;
  return { ...signed, ...wordsNow(signed, F, stewardsOwn(row), read.orgName),
    donor_total_giving: F.lifetime, donor_before_steward: F.beforeStewardCents / 100,
    lifetime_header: R.lifetimeHeader(F) };
}

async function renderDrafts(orgId, rows) {
  const read = figureReader(orgId);
  const out = [];
  const signerP = (rows || []).length ? SB.signerFor(query, orgId) : null;
  for (const r of await withTemplate(orgId, rows || [])) out.push(await renderDraft(orgId, r, read, signerP));
  return out;
}

// Talking points (note reminders) are words too: each point is rendered. A quote from the file is a quote.
async function renderPoints(orgId, donorId, points, read = figureReader(orgId)) {
  const F = await read(donorId);
  return Array.isArray(points) && F ? points.map(p => (/^From their file:/.test(p) ? R.blankAll(p) : R.render(R.blankLost(p, { orgName: read.orgName }), F, read.orgName))) : points;
}

// Any other draft at Send, the same words the list shows: filled, nothing re-read as a total.
async function fillOnly(orgId, row, read = figureReader(orgId)) {
  const F = await read(row && row.donor_id);
  return F ? wordsNow(row, F, false, read.orgName) : { subject: row.subject, body: row.body };
}

module.exports = { figureReader, renderDraft, renderDrafts, renderPoints, fillOnly };
