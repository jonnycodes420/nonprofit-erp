// server/core/draftText.js · TRUTH-3. EVERY OPEN, PREVIEW AND SEND FILLS A DRAFT.
//
// A stored draft holds figure keys (shared/numbers/draftRender.js). This reads
// the person's figures today (shared/numbers/draftFigures.js, the same rules
// the profile reads) and fills them, for the draft queue (GET
// /milestone-drafts), Atlas's drafts (GET /agent/drafts and the waiting
// list), the note reminders' talking points, and the Send itself
// (server/shared/milestoneDrafts.js).
// FIX-279: ONE FUNCTION SAYS WHAT A DRAFT READS (wordsOf): the list, the send plan, Send and the volunteers' list all ask it,
// signature included, so what she reads is what goes out. A draft marked words_rule is filled and never guessed at. One with
// no mark was saved by an older version: an amount it lost is a blank, and only STEWARD'S OWN (a milestone, a check-in, a
// recipe) that nobody has saved or reviewed has a total it states read again as the true one. An email typed in a task is sent
// at once, exactly as typed.
"use strict";
const { query } = require("../../db");
const N = require("../../shared/numbers");
const R = require("../../shared/numbers/draftRender");
const { storedCents } = require("../money/cents"), PW = require("./propertyWords");

// figures(orgId, donorId) with one read per person per call site. read.gifts(ids) reads the gifts drafts name, together.
function figureReader(orgId) {
  const cache = new Map(), gifts = new Map(), years = new Map();
  let fy = null, org = null;
  const read = async donorId => {
    if (!donorId) return null;
    if (!cache.has(donorId)) {
      if (!fy) {
        [org] = await query("SELECT * FROM orgs WHERE id = ?", [orgId]);
        fy = N.fiscalYear.fiscalYearToDate(org || {});
        read.orgName = (org && org.name) || null;   // a name can look like a figure or a fund (draftRender.js named)
      }
      const F = await N.draftFigures.draftFigures(query, orgId, donorId, fy);
      cache.set(donorId, F && { ...F, giftAmount: id => { const g = gifts.get(id); return g && g.donor_id === donorId ? storedCents(g.net) / 100 : null; }, giftGiven: id => { const g = gifts.get(id); return g && g.donor_id === donorId ? g.given : null; }, yearTotal: y => (years.get(donorId) || {})[y] ?? null });
    }
    return cache.get(donorId);
  };
  read.gifts = async ids => {
    const ask = [...new Set(ids)].filter(id => !gifts.has(id));
    const property = await PW.ofGifts(query, orgId, ask);   // FIX-301: stock and goods are named, never valued
    for (const g of ask.length ? await query(`SELECT g.id, g.donor_id, ${require("../../shared/numbers/refunds").NET_AMOUNT("g")} AS net FROM gifts g
        WHERE g.org_id = ? AND g.id = ANY(?::text[]) AND ${N.giftCount.COUNTED("g")}`, [orgId, ask]) : []) gifts.set(g.id, { ...g, given: property.has(g.id) ? property.get(g.id).given : null });
  };
  // What the person gave in each calendar year, as the year-end template says it (routes/templates.js).
  read.years = async donorId => {
    if (await read(donorId) && !years.has(donorId)) years.set(donorId, Object.fromEntries((await N.donorTotals.donorTotals(query, org, [donorId], { byYear: true })).byYear.map(y => [y.year, y.total])));
  };
  return read;
}

// Steward's own words, until she has saved or reviewed them: then every figure is one she stands behind, and only the check at
// Send (figureCheck.js) judges it.
const stewardsOwn = row => !row.reviewed_at && (!row.source || String(row.source).startsWith("workflow:")) && !row.template_id;
// A row read without its mark would be guessed at, so it isn't read at all.
const guessed = row => { if (!("words_rule" in row)) throw new Error("core/draftText.js: this read left out words_rule"); return !row.words_rule; };
const both = (row, f) => ({ subject: f(row.subject), body: f(row.body) });
// The draft's words with their keys still in them, as today's rule reads them.
const withKeys = (row, orgName) => (!guessed(row) ? both(row, w => w)
  : both(row, w => { const known = R.blankLost(w, { yearEnd: R.isYearEnd(row), orgName }); return stewardsOwn(row) ? R.keyTotal(known, orgName) : known; }));
// FIX-75 item 3: and signed by the Brand kit's signer, for the org's name today (server/core/signedBy.js), read once per call.
const SB = require("./signedBy");
const signedAs = (row, signer) => ({ ...row, ...both(row, w => SB.restate(w, signer)) });

// { subject, body } as she reads them and as they go out, and `keyed`, the same words before they are filled.
async function wordsOf(row, read, signer) {
  if (row.source === "task") return both(row, w => w);
  const signed = signedAs(row, signer);
  if (!R.hasKeys(`${row.subject}\n${row.body}`) && !(guessed(row) && stewardsOwn(row))) return { ...both(signed, w => w), keyed: both(signed, w => w) };
  await read.gifts(R.giftIdsIn(row.subject, row.body));
  if (R.asksYear(`${row.subject}\n${row.body}`)) await read.years(row.donor_id);
  const F = await read(row.donor_id);
  if (!F) return both(signed, w => w);
  const keyed = withKeys(signed, read.orgName);
  return { ...both(keyed, w => R.fill(w, F)), keyed, F };
}
const signerOf = (orgId, signerP) => (signerP || SB.signerFor(query, orgId)).catch(() => null);

// One draft row ({ donor_id, subject, body }) with its figures filled, plus
// the header line. `read` is a figureReader for the org.
async function renderDraft(orgId, row, read = figureReader(orgId), signerP = null) {
  if (!row) return row;
  const signer = await signerOf(orgId, signerP);
  const { subject, body } = await wordsOf(row, read, signer);
  const out = { ...row, subject, body,
    signer: { name: signer ? signer.name : "", title: signer ? signer.title : "", missing: !signer || signer.missing, sentence: signer ? signer.sentence : SB.NO_SIGNER } };
  const F = await read(row.donor_id);
  return F ? { ...out, donor_total_giving: F.lifetime, donor_before_steward: F.beforeStewardCents / 100, lifetime_header: R.lifetimeHeader(F) } : out;
}

// f(row, read, signer promise) over a list, every gift the list names read at once.
async function each(orgId, rows, f) {
  if (!rows || !rows.length) return [];
  const read = figureReader(orgId), signerP = SB.signerFor(query, orgId), out = [];
  await read.gifts(rows.flatMap(r => R.giftIdsIn(r.subject, r.body)));
  for (const r of rows) out.push(await f(r, read, signerP));
  return out;
}
const renderDrafts = (orgId, rows) => each(orgId, rows, (r, read, signerP) => renderDraft(orgId, r, read, signerP));
// The same words with no header: for a list, a plan or a send that shows none.
const readDrafts = (orgId, rows) => each(orgId, rows, async (r, read, signerP) => { const { subject, body } = await wordsOf(r, read, await signerOf(orgId, signerP)); return { ...r, subject, body }; });

// ── WHAT IS SAVED ──
// The AI's words for a person, as they are saved.
async function wordsToSave(orgId, donorId, words) {
  const read = figureReader(orgId), F = R.claimsTotal(`${words.subject}\n${words.body}`) ? await read(donorId) : null;
  return both(words, w => R.keysAtWrite(w, F, read.orgName));
}
// Her edit of `row`: her words, with the keys of the sentences she left alone. `opened`: the words her editor opened with.
async function editToSave(orgId, row, typed, opened = null) {
  const { keyed, F } = await wordsOf(row, figureReader(orgId), await signerOf(orgId));
  return keyed && F ? { subject: R.keepKeys(keyed.subject, F, typed.subject, opened && opened.subject), body: R.keepKeys(keyed.body, F, typed.body, opened && opened.body) } : both(typed, w => w);
}
// A draft with no mark that she has read and says is right: the words she read, so nothing about it is guessed at again.
async function readToSave(orgId, row) {
  const read = figureReader(orgId);
  await read(row.donor_id);
  return withKeys(row, read.orgName);
}

// Talking points (note reminders) are words too: each point is rendered. A quote from the file is a quote.
async function renderPoints(orgId, donorId, points, mark, read = figureReader(orgId)) {
  const F = await read(donorId);
  if (!Array.isArray(points) || !F) return points;
  return points.map(p => (/^From their file:/.test(p) ? (mark ? p : R.blankAll(p)) : mark ? R.fill(p, F) : R.render(R.blankLost(p, { orgName: read.orgName }), F, read.orgName)));
}

// The kind the mail rules are asked about. One answer for the press and for the list she confirms (FIX-311, outreach/draftPlans.js; shared/milestoneDrafts.js).
const kindOf = draft => (draft.source === "volunteer_reminder" ? "volunteer_reminder"
  : String(draft.milestone_key || "").startsWith("auction-winner:") ? "auction_winner" : "milestone");

module.exports = { kindOf, figureReader, renderDraft, renderDrafts, readDrafts, renderPoints, wordsToSave, editToSave, readToSave };
