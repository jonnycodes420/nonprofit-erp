// server/outreach/campaignVersion.js · FIX-164. WHICH VERSION OF AN EMAIL A SAVE STARTED FROM.
//
// Every answer that can open the editor carries `version`; a save sends back the one it started from, and is asked under
// the row's own lock whether that is still what is saved. If not, nothing is written and she is told what is different.
//
// A version is one short mark for each thing a person can change in an email, joined by dots, so two of them also say
// WHICH things differ. Not `updated_at`: a campaign's goal and dates move that, and nothing in the email.
// Never made for the rows of a list (read one, save one), but for the ones that wait: Approve is in the list (FIX-134). To use this for another record, give marksOf-like parts to
// `join` and `differing`. Reading only.
"use strict";
const crypto = require("crypto");
const { audienceOf, plain } = require("./campaignYes");
const { lastChange } = require("../core/lastChange");
const { lastTrashed } = require("../core/lastTrashed");

const parsed = v => { if (typeof v !== "string") return v; try { return JSON.parse(v); } catch { return v; } };
const mark = v => crypto.createHash("sha256").update(JSON.stringify(plain(v === undefined ? null : v))).digest("hex").slice(0, 12);
const minute = at => { const t = at ? new Date(at).getTime() : NaN; return Number.isFinite(t) ? String(Math.floor(t / 60000)) : "none"; };

const PARTS = ["name", "subject", "preheader", "words", "who", "asks", "time", "status", "approved"];
const join = marks => PARTS.map(p => marks[p]).join(".");
function differing(version, marks) {
  const from = String(version || "").split(".");
  return from.length === PARTS.length ? PARTS.filter((p, i) => from[i] !== marks[p]) : PARTS.slice();
}

// A campaign started from a template holds the template's own shape until its first save, and tidying isn't a change.
async function tidied(blocks) {
  const B = await import("../../shared/emailBlocks.js"), PW = await import("../../shared/pageWidgets.js");
  const v = B.validateEmailBlocks(blocks, PW.typesForSurface("email"));
  return v.ok ? v.blocks : blocks;
}

async function marksOf(c) {
  const b = parsed(c.email_blocks), { asks, ...who } = audienceOf(c.segment);
  return {
    name: mark(c.name || ""), subject: mark(c.subject || ""), preheader: mark(c.preheader || ""),
    // Where there are blocks they are the words, and `body` is only their plain copy.
    words: mark(Array.isArray(b) && b.length ? await tidied(b) : { body: c.body || "" }),
    who: mark(who), asks: mark(asks), time: minute(c.scheduled_at), status: String(c.status || ""), approved: c.approved_at ? "yes" : "no",
  };
}
const versionOf = async c => join(await marksOf(c));
const part = (version, name) => String(version).split(".")[PARTS.indexOf(name)];
// An admin said yes to it after `version`: it is scheduled or approved now, and wasn't then.
const yesSince = (version, now) => (part(now, "status") === "scheduled" && part(version, "status") !== "scheduled") || (part(now, "approved") === "yes" && part(version, "approved") !== "yes");
// The email she is asking about: the same version, or the same ask already made (its answer was lost).
const sameAsk = (version, now, c) => version === now || (c.status === "awaiting_approval" && PARTS.every(p => ["status", "approved"].includes(p) || part(version, p) === part(now, p)));
const withVersion = async c => ({ ...c, version: await versionOf(c) });

// ── WHO SAVED THE ONE SHE HASN'T SEEN ───────────────────────────────────────
const IN_THE_EMAIL = ["name", "subject", "preheader", "body", "email_blocks", "segment", "scheduled_at", "status", "approved_at"];
// An edit's row says which fields moved: a goal, or a save that changed nothing, isn't what she is told about.
function touchedTheEmail(r) {
  if (/\/test$/.test(r.request_path || "")) return false;
  const moved = { ...(parsed(r.before_fields) || {}), ...(parsed(r.after_fields) || {}) };
  return r.request_method === "POST" || IN_THE_EMAIL.some(k => k in moved);
}
const whoChanged = (query, c, userId) => lastChange(query, { orgId: c.org_id, id: c.id, updatedAt: c.updated_at, userId, touches: touchedTheEmail });

// The blocks of a campaign of this organization, as they are saved or as they were when it was deleted.
async function blocksOf(query, orgId, id) {
  const [c] = await query("SELECT email_blocks FROM campaigns WHERE id=? AND org_id=?", [id, orgId]);
  const b = parsed((c || await lastTrashed(query, { orgId, table: "campaigns", id }) || {}).email_blocks);
  return Array.isArray(b) ? b : null;
}

// ── THE THREE REFUSALS ──────────────────────────────────────────────────────
// Each writes nothing, and says nothing in History. Answers the request.
const quiet = req => { if (req.audit && req.audit.skip) req.audit.skip("a save from an older version changes nothing"); };

function refuseDeleted(req, res) {
  quiet(req);
  return res.status(404).json({ error: "campaign_deleted", message: "This email was deleted, so nothing was saved." });
}
// Sent, or going now. One that failed, or only holds gifts, has not "gone out", and answers as it always has.
const hasGone = c => ["sent", "sending"].includes(c.status);
function refuseGone(req, res) {
  quiet(req);
  return res.status(409).json({ error: "campaign_gone", message: "This email has already gone out, so nothing was changed." });
}
// `now` is the campaign as it is saved, read under the lock the save took.
async function refuseOlder(req, res, { query, now, version }) {
  quiet(req);
  const marks = await marksOf(now), from = String(version).split(".");
  const goesTo = await require("./whoGetsIt").namedSegment(now, now.org_id);
  return res.status(409).json({
    error: "changed_elsewhere", message: "A newer version of this email was saved, so nothing was changed.",
    campaign: { ...now, version: join(marks) }, goesTo, changed: differing(version, marks),
    wasStatus: from.length === PARTS.length ? from[PARTS.indexOf("status")] : null,
    by: await whoChanged(query, now, req.user.userId),
  });
}

const sentVersion = v => (typeof v === "string" && v ? v : null);   // none: a page opened before this shipped, as before

module.exports = { versionOf, withVersion, sentVersion, yesSince, sameAsk, blocksOf, hasGone, refuseDeleted, refuseGone, refuseOlder };
