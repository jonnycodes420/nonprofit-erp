// server/give/pageDraft.js · FIX-165. A CHANGE MADE IN SETTINGS IS IN THE PAGE'S WAITING DRAFT TOO.
//
// A page's waiting draft (giving_pages.draft_settings) holds every setting, not only the one she changed in the page
// editor. So with a headline waiting there, a fund and a goal set in Settings were live until the headline was
// published, and then the draft's old fund went back over them and gifts went to no fund. Now a change made to the live
// page outside the editor is written into the waiting draft in the same transaction: what that save changed, and nothing
// else, so anything else she has waiting stays as she left it.
//
// A page's fund is kept in two places: fund_id, which the page shows, and the form's designation, which checkout follows
// first when it is "fixed" (the page editor's Fund box writes both). A fund changed in Settings moves a fixed designation
// with it, live and waiting, or the page would name one fund and its gifts go to another. "choice" is the donor's to make.
//
// The row is locked first (lockedPage). The editor's autosave, a starter and Publish each read the whole draft and write
// it back, so they take the same lock, or one that read before a Settings save and wrote after it would undo it.
// Ask Stripe, and store a photo, before taking the lock.
"use strict";
const GPE = require("./givingPageEdit");

// FIX-170: with a fund that was merged away read as the one it is now.
const lockedPage = async (query, id, orgId) => require("../core/keptFund").rowOnKept(query, orgId, (await query(
  `SELECT *, to_char(ends_on,'YYYY-MM-DD') AS ends_on_text FROM giving_pages WHERE id = ? AND org_id = ? FOR UPDATE`, [id, orgId]))[0] || null);

const waiting = pg => (pg && pg.draft_settings && typeof pg.draft_settings === "object" ? pg.draft_settings : null);
const num = v => (v == null ? null : Number(v));

// The settings whose live value differs between two reads of the row, in the draft's own names.
function changedSettings(was, now) {
  const out = {};
  if ((now.title || "") !== (was.title || "")) out.title = now.title || "";
  if ((now.story || "") !== (was.story || "")) out.story = now.story || "";
  // A photo goes with its own words and focal point, never the ones the draft kept for another photo.
  if ((now.image_url || "") !== (was.image_url || "")) { out.imageUrl = now.image_url || ""; out.imageMeta = GPE.readImageMeta(now.image_meta); }
  if (num(now.goal_amount) !== num(was.goal_amount)) out.goalAmount = num(now.goal_amount);
  if ((now.fund_id || null) !== (was.fund_id || null)) out.fundId = now.fund_id || null;
  if ((now.campaign_id || null) !== (was.campaign_id || null)) out.campaignId = now.campaign_id || null;
  return out;
}

// The form's designation once the page's fund is `fundId`, or null when it doesn't name one fund itself.
const fixedFollows = (form, fundId) => (form && form.designation && form.designation.mode === "fixed"
  ? (fundId ? { mode: "fixed", fundId: String(fundId), fundIds: [] } : { mode: "none", fundId: null, fundIds: [] }) : null);

// Call inside the save's transaction, with the row as it was under the lock. `steward`: fields this save changed that
// nobody chose (the campaign a peer-to-peer page is given); one she has already chosen in the draft is kept.
async function carryLiveChange({ query, run }, was, { steward = [] } = {}) {
  const [now] = await query("SELECT * FROM giving_pages WHERE id = ? AND org_id = ?", [was.id, was.org_id]);
  const moved = changedSettings(was, now), draft = waiting(was);
  const liveDes = "fundId" in moved ? fixedFollows(now.form_config, moved.fundId) : null;
  if (liveDes) await run("UPDATE giving_pages SET form_config = form_config || jsonb_build_object('designation', ?::jsonb) WHERE id = ? AND org_id = ?", [JSON.stringify(liveDes), was.id, was.org_id]);
  if (!draft) return;
  for (const k of steward) if (draft[k]) delete moved[k];
  const draftDes = "fundId" in moved ? fixedFollows(draft.form, moved.fundId) : null;
  if (draftDes) moved.form = { ...draft.form, designation: draftDes };
  if (Object.keys(moved).length) await run("UPDATE giving_pages SET draft_settings = draft_settings || ?::jsonb WHERE id = ? AND org_id = ?", [JSON.stringify(moved), was.id, was.org_id]);
}

// The same for the form's choices, one choice at a time: `had` is the live form before the save, `next` the one saved.
async function carryFormChange(run, was, had, next) {
  const draft = waiting(was);
  if (!draft || !draft.form) return;   // a draft with no form of its own reads the live one
  const form = { ...draft.form };
  for (const k of Object.keys(next)) if (!GPE.sameJson(had[k], next[k])) form[k] = next[k];
  await run("UPDATE giving_pages SET draft_settings = draft_settings || jsonb_build_object('form', ?::jsonb) WHERE id = ? AND org_id = ?", [JSON.stringify(form), was.id, was.org_id]);
}

module.exports = { lockedPage, carryLiveChange, carryFormChange };
