// shared/numbers/oneDraft.js · FIX-70 item 3. A DRAFT NEVER THANKS FOR NOTHING, AND A PERSON HAS ONE OF EACH.
//
// Fleet (Bug 6): "your gifts of $25 and $0", "Thank you for the 0 hours", and two milestone drafts for one volunteer at 27
// and 25 hours. One check-in wrote two letters (the 25-hour milestone, and the shift's thank-you stating the year's hours),
// every later check-in another at a new number, and a check-in before the shift's day counted no hours at all.
//
// The writers now write one (routes/volunteerScheduling.js, server/boot/helpers-5.js). This is the rule every reader and
// send of a WAITING draft asks, so a draft stored before that is held to it too:
//   LISTED(md)    SQL: milestone_drafts row `md` may be shown. It names something, and it is the newest of its kind for
//                 that person. A person's hours letters are one kind whatever wrote them; a milestone is its own key.
//   emptyWords    the same test on the words as they will be read (after the figure keys are filled, core/draftText.js)
//   refusalOf     why a draft asked for by id does not go, in one sentence, or null (`listed` is LISTED, read with the row)
// Zero and "newer" are asked only of Steward's own drafts: words a person typed (a task's email, a message) are theirs. The table is milestone_drafts,
// which the reader names (`table`): this file is the rule alone.
"use strict";
const { blankIn } = require("./draftRender");

// "0 hours", "0.0 volunteer hours", "$0", "$0.00"; never "10 hours", "1.0 hours", "$0.50" or "$10"
const EMPTY = "(^|[^0-9.,])0(\\.0+){0,1} (volunteer ){0,1}hours{0,1}([^a-z]|$)|\\$0(\\.0{1,2}){0,1}($|[^0-9.,]|[.,]($|[^0-9]))";
const EMPTY_RE = new RegExp(EMPTY, "i");
const emptyWords = d => EMPTY_RE.test(`${(d && d.subject) || ""}\n${(d && d.body) || ""}`);

const OURS = (md = "md") => `(${md}.source IS NULL OR ${md}.source = 'volunteer_thanks' OR ${md}.source LIKE 'workflow:%')`;
const isOurs = d => !d.source || d.source === "volunteer_thanks" || String(d.source).startsWith("workflow:");
const NAMES_NOTHING = (md = "md") => `(${OURS(md)} AND (COALESCE(${md}.subject, '') || E'\\n' || COALESCE(${md}.body, '')) ~* '${EMPTY}')`;
const IS_HOURS = (md = "md") => `(${md}.source = 'volunteer_thanks' OR (${md}.source IS NULL AND ${md}.milestone_key LIKE 'volunteer\\_hours\\_%'))`;
// What kind of letter it is to its person: null for one that is only ever itself.
const KIND = (md = "md") => `(CASE WHEN ${IS_HOURS(md)} THEN 'hours'
    WHEN ${md}.source IS NULL THEN ${md}.milestone_key END)`;
const LISTED = (md, table) => `(NOT ${NAMES_NOTHING(md)} AND NOT EXISTS (
    SELECT 1 FROM ${table} nw WHERE nw.org_id = ${md}.org_id AND nw.donor_id = ${md}.donor_id AND nw.id <> ${md}.id
       AND (nw.status = 'pending_review' OR (${KIND(md)} = 'hours' AND nw.status IN ('sent', 'dismissed')))
       AND ${KIND("nw")} = ${KIND(md)} AND (nw.created_at, nw.id) > (${md}.created_at, ${md}.id) AND NOT ${NAMES_NOTHING("nw")}))`;

// FIX-279: whoever wrote it, a draft with an amount Steward can't be sure of waits for her to type it.
function refusalOf(draft, listed) {
  const blank = draft && blankIn(draft);
  if (blank) return `Steward can't be sure of an amount in this email. Choose Edit, type it where it says ${blank}, then save. Nothing was sent.`;
  if (!draft || !isOurs(draft)) return null;
  if (emptyWords(draft)) return "This draft thanks for nothing: the amount or the hours it names are zero. Nothing was sent.";
  return listed === false ? "A newer thank-you for this person took this one's place, so this one is not sent." : null;
}

module.exports = { LISTED, IS_HOURS, NAMES_NOTHING, emptyWords, refusalOf, isOurs };
