// shared/timelineEcho.js · FIX-87 item 1. A LINE THAT TELLS ABOUT A RECORD IS NOT THE RECORD.
//
// The fleet, twice: a planned gift deleted from the menu beside it said "Deleted the planned gift."
// and was there after a reload. The menu sat on the timeline line Steward wrote when the gift was
// added; it took that line and named it by its type, so the toast claimed the record itself.
//
// Some lines are the thing itself (a call, a visit, a note): Delete deletes it. The kinds below are
// lines ABOUT something kept elsewhere. A planned gift's line now takes its planned gift with it
// (server/donors/ownLine.js). Every other one offers "Remove this line", and the answer says
// what is unchanged, so no sentence claims a delete that did not happen.
const UNCHANGED = {
  gift: "The gift is unchanged.",
  proposal: "The ask is unchanged.",
  material: "The file is unchanged.",
  stage_change: "Their stage is unchanged.",
};
const VIA = {
  pledge: "The pledge is unchanged.",
  offline_plan: "The recurring plan is unchanged.",
  event_registration: "The guest list is unchanged.",
  event_attendance: "The guest list is unchanged.",
  membership: "The membership is unchanged.",
};
const metaOf = row => { try { return typeof row.metadata === "string" ? JSON.parse(row.metadata || "{}") || {} : row.metadata || {}; } catch { return {}; } };

// Null for a line that is the thing itself; otherwise the sentence that says what stays.
export function unchangedWords(row) {
  if (!row) return null;
  const via = metaOf(row).via;
  if (UNCHANGED[row.type]) return UNCHANGED[row.type];
  if (via && VIA[via]) return VIA[via];
  return row.type === "activity" ? "Nothing else is changed." : null;
}
export const removedLineWords = row => { const w = unchangedWords(row); return w ? `Removed that line from the timeline. ${w}` : null; };
