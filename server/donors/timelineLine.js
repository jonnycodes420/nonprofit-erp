// WIRE-1 rule 2 · EVERY ACTION LANDS ON THE TIMELINE.
//
// The person's timeline is read from `interactions` (plus gifts, tasks,
// attachments and hours). An act that is not a gift (a free registration, a
// comp membership, a pledge, a plan started, a fundraising page, a grant
// moving) lands there as ONE interactions row written here.
//
// ONE LINE PER ACT. Each caller names the act with a `key` (for example
// `registered:<attendeeId>`); a second call with the same key finds the line
// already there and writes nothing, so a retried webhook or a page submitted
// twice still reads once.
//
// The type: 'event' for an event line (the attendance list already writes
// those), 'activity' for everything else. 'activity' is deliberately NOT a
// conversation type: it never counts as last contact, an active donor or a
// staff touch, because nobody spoke to anybody.
const { query, run, uuid } = require("../../db");
const orgTime = require("../../shared/numbers/orgTime");
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex

// The line already written for this key, or undefined. A caller asks it before doing the act twice (FIX-289: a decline told again).
const lineFor = async (orgId, donorId, key) => (await query(
  "SELECT id FROM interactions WHERE org_id=? AND donor_id=? AND metadata->>'line_key' = ? LIMIT 1", [orgId, donorId, String(key)]))[0];

// FIX-150: a line with what it says about itself, rewritten when the same act is finished by a second request. No note
// means there is nothing left to say, and the line goes.
async function lineWith(orgId, donorId, key) {
  const [l] = await query("SELECT id, metadata FROM interactions WHERE org_id=? AND donor_id=? AND metadata->>'line_key' = ? LIMIT 1", [orgId, donorId, String(key)]);
  return l && { id: l.id, metadata: typeof l.metadata === "string" ? JSON.parse(l.metadata) : l.metadata || {} };
}
const rewriteLine = (orgId, id, note, metadata) => (note
  ? run("UPDATE interactions SET note=?, metadata=? WHERE id=? AND org_id=?", [note, JSON.stringify(metadata), id, orgId])
  : run("DELETE FROM interactions WHERE id=? AND org_id=?", [id, orgId]));

// `inTurn` (FIX-258): lines saved together share one time, so one that follows another in the same save takes its own.
async function writeTimelineLine({ orgId, donorId, note, type = "activity", date = null, actorId, actorName = null, key = null, metadata = {}, inTurn = false, on = null } = {}) {
  if (!orgId || !donorId || !note) return { written: false, reason: "missing" };
  if (key) {
    const had = await lineFor(orgId, donorId, key);
    if (had) return { written: false, id: had.id, reason: "already" };
  }
  // FEEL-1: the stored day is always YYYY-MM-DD. A pg Date sliced as text was
  // "Fri Nov 06": the timeline read it as 2001 under an "Invalid Date" group.
  let day = date ? (orgTime.civilOf(date) || "") : "";
  if (!day) {
    const [o] = await query("SELECT timezone FROM orgs WHERE id=?", [orgId]).catch(() => []);
    day = orgTime.orgToday({ timezone: o && o.timezone });   // ORG_TZ_SEAM_OK (the org's civil today)
  }
  // A person names the line by their name, not their sign-in address.
  if (actorId && !String(actorId).startsWith("system:") && (!actorName || String(actorName).includes("@"))) {
    const [u] = await query("SELECT name FROM users WHERE id=? AND org_id=?", [actorId, orgId]).catch(() => []);
    if (u && u.name) actorName = u.name;
  }
  // CHECK-2: a date in a line Steward writes reads "Fri, Oct 23", never
  // "2026-10-23", whoever the caller is.
  const { humanDates } = await import("../../shared/displayDate.js");
  const id = newId("i");
  await (on ? on.run : run)(   // FIX-272: `on`, the { query, run } of a transaction the line is saved with

    `INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,logged_by_name,metadata${inTurn ? ",created_at" : ""})
     VALUES (?,?,?,?,?,?,?,?,?${inTurn ? ",clock_timestamp()" : ""})`,
    [id, orgId, donorId, type, humanDates(String(note), day), day, actorId || "system:timeline", actorName,
     JSON.stringify({ ...metadata, ...(key ? { line_key: String(key) } : {}) })]);
  return { written: true, id };
}

// The same, never throwing: a timeline line must not fail the act it records.
async function timelineLine(opts) {
  try { return await writeTimelineLine(opts); }
  catch (e) { console.error("[timeline] line not written:", e.message); return { written: false, reason: "error" }; }
}

// Money in words on a line: "$50" or "$50.25".
function lineMoney(n) {
  const v = Number(n) || 0;
  return "$" + (Number.isInteger(v) ? v.toLocaleString("en-US") : v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
}

// "a month", "a week", "a quarter", "a year" for a plan's interval.
function intervalWords(interval, count = 1) {
  const i = String(interval || "month").toLowerCase().replace(/ly$/, "");
  const word = i === "annual" || i === "year" ? "year" : i === "week" ? "week" : i === "quarter" ? "quarter" : i === "day" ? "day" : "month";
  const c = Number(count) || 1;
  if (word === "month" && c === 3) return "a quarter";
  if (word === "month" && c === 12) return "a year";
  return c > 1 ? `every ${c} ${word}s` : `a ${word}`;
}

module.exports = { writeTimelineLine, timelineLine, lineFor, lineWith, rewriteLine, lineMoney, intervalWords };
