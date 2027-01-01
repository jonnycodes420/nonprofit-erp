// communications/whoGetsIt.js · FIX-154 item 4. THE BOX BEFORE AN EMAIL GOES, in words that name who gets it and how many.
// The number is the send's own (GET /campaigns/:id/who, or segment-preview while she writes), never counted here. When it
// can't be read she is told, and nothing goes.
import { apiFetch } from "../../api";
import { orgClock, orgZone, otherClock } from "../../lib/orgClock";
import { clockLong, clockSoon, zoneWords } from "../../../../shared/orgClock.js";
import { stageName } from "../shared";
import { askConfirm } from "../ConfirmDialog";
import { setMailType } from "../../lib/mailTypes";
import { asGroup, segLabel, tierName } from "./SegmentPicker";

export const CANT_READ = "Steward couldn't read who gets this, so nothing was sent. Try again in a moment.";
export const CANT_READ_SCHEDULE = "Steward couldn't read who gets this, so it isn't scheduled. Try again in a moment.";
export const CANT_READ_APPROVE = "Steward couldn't read who gets this, so it isn't approved. Try again in a moment.";

const people = n => `${n.toLocaleString("en-US")} ${n === 1 ? "person" : "people"}`;
const lower = s => s.charAt(0).toLowerCase() + s.slice(1);
const list = (xs, name) => xs.map(name).join(", ");
// A segment from before the kinds had names narrows by stage or status, so it isn't "all donors" (filterBySegment).
const oldNarrow = s => !s.mode && ((s.stages || []).length > 0 || (s.statuses || []).length > 0);

// "all donors", "everyone with an email address", or null when it is some of the people.
function wide(seg) {
  if (oldNarrow(seg)) return null;
  const mode = seg.mode || "all";
  return mode === "all" || mode === "donors" ? "all donors" : mode === "everyone" ? "everyone with an email address" : null;
}

// Everybody a segment goes to, in the box's own words, for a sentence that isn't about a number (changedElsewhere.js).
export const whoWords = seg => wide(seg) || some(seg);

// The people of a narrower email: "It goes to ...".
// `theirs`: she is approving it, and somebody else may have picked them.
function some(seg, count, theirs = false) {
  const picked = new Set(seg.donorIds || []).size;
  if (theirs && seg.mode === "manual") return `${count < picked ? `${count.toLocaleString("en-US")} of the ` : ""}${people(picked)} picked by name`;
  if (seg.mode === "manual") return count == null || count >= picked ? (picked === 1 ? "the person you picked" : `the ${picked.toLocaleString("en-US")} people you picked`)
    : `${count.toLocaleString("en-US")} of the ${picked.toLocaleString("en-US")} people you picked`;
  if (seg.mode === "audience") return seg.audienceName ? `the group ${seg.audienceName}` : "a group";
  if (seg.mode === "byStage") return `donors at these stages: ${list(seg.stages || [], stageName) || "none"}`;
  if (seg.mode === "byTier") return `donors at these giving levels: ${list(seg.tiers || [], tierName) || "none"}`;
  if (oldNarrow(seg)) return "donors at these " + [(seg.stages || []).length && `stages: ${list(seg.stages, stageName)}`, (seg.statuses || []).length && `statuses: ${list(seg.statuses, String)}`].filter(Boolean).join(", and these ");
  return lower(segLabel(seg));   // volunteers with an email, staff and board with an email, major donors, lapsing or lapsed donors
}

// "January 5, 2027 at 9:00 AM Eastern Time": the time box's own text on the clock it is showing, or a saved moment on the
// organization's (FIX-222).
export const whenWords = (at, zone = orgZone()) => `${clockLong(/T\d\d:\d\d$/.test(at) ? at : orgClock(at, zone))} ${zoneWords(zone)}`;

// The box, for askConfirm. `at` is the time box when she is scheduling. FIX-134: `approve` is her yes to an email that waits
// for one, at `at`, or within five minutes when that has `passed`.
// FIX-322: `turnsOn` is there when Campaign emails are off and her yes turns them on.
export function question({ turnsOn, ...asked }) {
  const q = plainQuestion(asked);
  if (!turnsOn || q.yes === false) return q;
  return { ...q, note: turnsOnNote(turnsOn, asked), no: "No", yes: `Turn on and ${q.yes.charAt(0).toLowerCase()}${q.yes.slice(1).replace(/ (person|people)$/, "")}` };
}
// What else goes once they are on: only an email somebody already scheduled, at its own time. Each is named before her yes.
function turnsOnNote({ others }, { at, approve }) {
  const start = `Campaign emails are off for your organization. ${approve ? "Approving" : at ? "Scheduling" : "Sending"} this turns them on. `;
  if (!others.length) return start + "Nothing else goes out on its own.";
  const each = others.map(o => { const gone = !o.at || new Date(o.at) <= new Date(); return `“${o.name}”, ${gone ? "within five minutes" : whenWords(o.at)}`; });
  return `${start}${others.length === 1 ? "One email already scheduled goes too" : `${others.length} emails already scheduled go too`}:\n${each.join("\n")}\nNothing else goes out on its own.`.replace(/(\d) ([AP]M)/g, "$1\u00a0$2");
}
// Her yes, made true: the same one switch as in Settings, with who gets campaign emails kept as it was.
const turnOn = async t => { if (t) await setMailType("campaign", true, t.audience, "send"); };
// When what she pressed fails after that, she is told the switch moved.
const alsoOn = (t, e, what) => { if (t) e.message = `${e.message || "Something went wrong."} Campaign emails are on now, but this email ${what}.`; return e; };

function plainQuestion({ segment, count, at = null, zone, approve = false, passed = false }) {
  const seg = asGroup(segment);
  if (!(count > 0)) return { title: "Nobody can get this yet", body: "Open it to choose who it goes to.", yes: false, no: "Close" };
  const all = wide(seg), n = people(count), when = passed ? ", within five minutes" : at ? `, on ${whenWords(at, zone)}` : "", last = at && !passed ? "You can change it until then." : "Once it goes, it can't be taken back.";
  if (approve) return { title: `Approve this for ${all || n}?`, yes: `Approve for ${n}`,
    body: (all ? `${n} ${count === 1 ? "gets" : "get"} it${when}. It isn't limited to a group. ${last}` : `It goes to ${some(seg, count, true)}${when}. ${last}`).replace(/(\d) ([AP]M)/g, "$1\u00a0$2") };
  return {
    title: all ? (at ? `Schedule this for ${all}?` : `Send this to ${all}?`) : at ? `Schedule this for ${n}?` : `Send this to ${n}?`,
    body: all ? `${n} ${count === 1 ? "gets" : "get"} it${when}. It isn't limited to a group. ${last}` : `It goes to ${some(seg, count)}${when}. ${last}`,
    yes: at ? `Schedule for ${n}` : `Send to ${n}`,
  };
}

// The number the send would answer with for the email as it stands on her screen, asked now: the one on the button can be
// a moment behind what she just chose. Throws when it can't be read.
async function countNow(body) {
  const r = await apiFetch("/campaigns/segment-preview", { method: "POST", body: JSON.stringify(body) });
  if (!r || !r.audience || ["unreadable", "org_gate_unreadable"].includes(r.orgReason)) throw new Error("who_unreadable");
  const on = r.ifOn;   // FIX-322
  return { count: (on || r).audience.sendable, mark: r.mark, segment: body.segment, ...(on ? { turnsOn: on.turnsOn } : {}) };
}

// Before anything is saved: does she want it to go to these people at this time? Null for no. For yes, `finish()` is what the
// box promised beside it: Campaign emails on, asked for once the email is scheduled (FIX-322). Never call it `then`: an async function that returns one waits on it.
export async function askSchedule({ segment, donorOnlyCopy, asksForGift, at, zone, id }) {
  let now;
  try { now = await countNow({ segment, donorOnlyCopy, asksForGift, campaignId: id || undefined }); } catch { window.alert(CANT_READ_SCHEDULE); return null; }
  if ((await askConfirm(question({ ...now, at, zone }))) !== true) return null;
  return { finish: async () => { try { await turnOn(now.turnsOn); } catch { throw new Error("This email is scheduled, but Campaign emails are still off, so nobody would get it. Turn them on in Settings, Automatic email."); } } };
}

// ── FIX-134 · APPROVE ───────────────────────────────────────────────────────
// The one box both Approve buttons ask, and the mark of who it showed, for the yes to give back (campaignPeople.js). Answers
// { mark }, or null when she said no or nobody can be read. An email with no time goes nowhere from a yes, so it isn't asked.
// `changed`: what is on her screen when she has changed it; `readWho` asks about the saved email otherwise, as for a send.
// `passed()` is asked again after her yes: a box left open past the send time said she could still change it, so she is asked again.
export async function askApprove({ readWho, at, passed, zone, changed }) {
  let now; const late = passed();
  try { now = changed ? await countNow({ ...changed, mark: true }) : await readWho(); if (!Number.isInteger(now.count) || !now.mark) throw new Error("who_unreadable"); }
  catch { window.alert(CANT_READ_APPROVE); return null; }
  if (at && (await askConfirm(question({ ...now, at, zone, passed: late, approve: true }))) !== true) return null;
  // An email with no time isn't asked about, and a yes to it turns nothing on.
  return passed() === late ? { mark: now.mark, turnOn: () => (at ? turnOn(now.turnsOn) : undefined) } : askApprove({ readWho, at, passed, zone, changed });
}

// The line under the editor's toolbar, for an admin on an email that waits. `held` is why Approve can't be pressed.
export function approveLine({ row, me, at, zone, passed, held, edited }) {
  const who = row.approval_asked_by && row.approval_asked_by === me ? "You" : row.approval_asked_by_name, why = row.approval_asked_why;
  const first = why === "people" ? (who ? `${who} changed who gets this after an admin said yes.` : "Who gets this changed after an admin said yes.")
    : !who ? "" : why === "changed" ? `${who} changed this after an admin said yes.` : who === "You" ? "You asked for this to be approved." : `${who} asked you to approve this.`;
  const when = at && !passed ? `${clockSoon(at, orgClock(Date.now(), zone))}${otherClock(Date.now(), zone) ? ` ${zoneWords(zone)}` : ""}` : "";
  const then = held || (!at ? `It has no send time. ${edited ? "Your changes are saved when you approve it. Then" : "Once you approve it,"} you can send it or pick a time.`
    : passed ? `Its send time has passed. ${edited ? "Your changes are saved when you approve it, and" : "If you approve it,"} it goes out within five minutes.`
    : `${edited ? "Your changes are saved when you approve it, and" : "If you approve it,"} it goes out ${when}.`);
  return [first, then].filter(Boolean).join(" ");
}

// Ask, then send what the box said. `readWho` is the screen's own read of GET /campaigns/:id/who, made at the press. Resolves the send's answer, or null when she said no or nobody can be read.
// From the editor, `version` is the email on her screen (FIX-164): one that was saved again since isn't sent.
export async function askAndSend(id, readWho, onSending, version) {
  let now;
  try { now = await readWho(); if (!Number.isInteger(now.count) || !now.who) throw new Error("who_unreadable"); } catch { window.alert(CANT_READ); return null; }
  return sendIfYes(id, now, onSending, version);
}

// One question, one press, one send. When who gets it changed while the box was open, nothing has gone, and she is asked
// again with the new answer: every send has its own yes.
async function sendIfYes(id, now, onSending, version) {
  if ((await askConfirm(question(now))) !== true) return null;
  onSending(true);
  let changed;
  try { await turnOn(now.turnsOn); } catch (e) { onSending(false); throw e; }   // nothing was sent
  try { return await apiFetch(`/campaigns/${id}/send`, { method: "POST", body: JSON.stringify({ expect: { who: now.who, count: now.count, mark: now.mark, version } }) }); }
  catch (e) { if (e.error !== "audience_changed") throw alsoOn(now.turnsOn, e, "wasn't sent"); changed = { who: e.who, count: e.count, mark: e.mark, segment: e.segment }; }
  finally { onSending(false); }
  return sendIfYes(id, changed, onSending, version);
}

// Who a segment chooses, leaving out what isn't about people (a group's name, her answer about asking).
const chosen = raw => { const s = asGroup(raw), mode = s.mode || (oldNarrow(s) ? "" : "all"), set = k => [...new Set(s[k] || [])].sort();
  return JSON.stringify([mode, mode === "audience" ? s.audienceId || "" : "", mode === "byStage" || !mode ? set("stages") : [], mode === "byTier" ? set("tiers") : [], mode === "manual" ? set("donorIds") : [], !mode ? set("statuses") : []]); };

// What Back says. When she changed who a saved email goes to, it names who the saved one still goes to.
export function leaveWords({ saved, segment, isSaved, draft }) {
  if (!isSaved || chosen(saved) === chosen(segment)) return "Your changes are not saved as a draft yet.";
  const seg = asGroup(saved);
  return `Your changes aren't saved. The saved ${draft ? "draft" : "campaign"} still goes to ${wide(seg) ? lower(segLabel(seg)) : some(seg)}.`;
}
