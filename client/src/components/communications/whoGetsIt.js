// communications/whoGetsIt.js · FIX-154 item 4. THE BOX BEFORE AN EMAIL GOES, in words that name who gets it and how many.
// The number is the send's own (GET /campaigns/:id/who, or segment-preview while she writes), never counted here. When it
// can't be read she is told, and nothing goes.
import { apiFetch } from "../../api";
import { orgClock, orgZone, otherClock } from "../../lib/orgClock";
import { clockLong, clockSoon, zoneWords } from "../../../../shared/orgClock.js";
import { stageName } from "../shared";
import { askConfirm } from "../ConfirmDialog";
import { setMailType, reloadMailTypes } from "../../lib/mailTypes";
import { asGroup, segLabel, tierName } from "./SegmentPicker";

export const CANT_READ = "Steward couldn't read who gets this, so nothing was sent. Try again in a moment.";
export const CANT_READ_SCHEDULE = "Steward couldn't read who gets this, so it isn't scheduled. Try again in a moment.";
export const CANT_READ_APPROVE = "Steward couldn't read who gets this, so it isn't approved. Try again in a moment.";

// FIX-287: a refusal is said in Steward's own window, never the browser's box. It returns nothing, as alert did, and it
// doesn't hold the code. `title` says what didn't happen.
export const sayNo = (title, body) => { askConfirm({ title, body, yes: false, no: "Close" }); };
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
  if (q.yes === false) return q;
  if (!turnsOn) return asked.onNow ? { ...q, note: "Campaign emails are on now." } : q;
  return { ...q, note: turnsOnNote(turnsOn, asked), no: "No", yes: `Turn on and ${q.yes.charAt(0).toLowerCase()}${q.yes.slice(1).replace(/ (person|people)$/, "")}` };
}
// What else goes once they are on: only an email somebody already scheduled, at its own time. Each is named before her yes.
function turnsOnNote({ others }, { at, approve, saved }) {
  const start = saved ? "Campaign emails are still off for your organization. " : `Campaign emails are off for your organization. ${approve ? "Approving" : at ? "Scheduling" : "Sending"} this turns them on. `;
  if (!others.length) return start + "Nothing else goes out on its own.";
  const each = others.map(o => { const gone = !o.at || new Date(o.at) <= new Date(); return `“${o.name}”, ${gone ? "within five minutes" : whenWords(o.at)}`; });
  return `${start}${others.length === 1 ? "One email already scheduled goes too" : `${others.length} emails already scheduled go too`}:\n${each.join("\n")}\nNothing else goes out on its own.`.replace(/(\d) ([AP]M)/g, "$1\u00a0$2");
}
// Her yes, made true: the same one switch as in Settings, with who gets campaign emails kept as it was. It goes with the
// emails the box named. When another was scheduled since, nothing is turned on and the refusal carries the list as it is now.
const turnOn = async (t, campaignId) => { if (t) await setMailType("campaign", true, t.audience, "send", { campaignId, others: t.others }); };
// After this email is scheduled or approved (`did`). One more email to name is one more question. No leaves them off, and she is told.
async function turnOnAfter(t, id, did) {
  try { await turnOn(t, id); }
  catch (e) {
    if (e.error === "others_changed" && (await askConfirm({ title: "Another email was scheduled while you had this open", body: `This email is ${did}. Turn on Campaign emails?`,
      note: turnsOnNote(e.turnsOn, { saved: true }), yes: "Turn on", no: "No" })) === true) return turnOnAfter(e.turnsOn, id, did);
    throw new Error(`This email is ${did}, but Campaign emails are still off, so nobody would get it. Turn them on in Settings, Automatic email.`);
  }
}
// When what she pressed fails after that, she is told the switch moved.
const alsoOn = (t, e, what) => { if (t) e.message = `${e.message || "Something went wrong."} Campaign emails are on now, but this email ${what}.`; return e; };

// FIX-201: the box for an email that stopped partway. The words and the list of its own press, and only who hasn't had it.
function restQuestion(count, { had, kept, notNow }) {
  const out = notNow.reduce((n, r) => n + r.n, 0), num = n => n.toLocaleString("en-US"), word = s => (s === "In the Trash" ? "in the Trash" : lower(s)), said = [];
  if (had) said.push(`${had === 1 ? "The 1 person who already got it won't" : `The ${num(had)} people who already got it won't`} get it again. The words are the ones you sent.`);
  else said.push("The words are the ones you sent.");
  if (out) said.push(`${people(out)} from your list ${out === 1 ? "isn't" : "aren't"} included now: ${notNow.map(r => `${num(r.n)} ${word(r.reason)}`).join(", ")}.`);
  if (!kept) said.push("Steward didn't keep this one's list, so it goes to everyone this email goes to today who hasn't had it.");
  if (!(count > 0)) return { title: "There's nobody left to send this to", body: said.slice(1).join("\n\n"), yes: false, no: "Close" };
  return { title: `Send the rest to ${people(count)}?`, body: said.join("\n\n"), yes: `Send to ${people(count)}` };
}
export const endQuestion = ({ left }) => ({ title: "Don't send the rest?", yes: "Don't send the rest", no: "Go back",
  body: `${left == null ? "Whoever hasn't had this email" : left === 1 ? "The 1 person who hasn't had this email" : `The ${people(left)} who haven't had this email`} won't get it. To write to them later, start a new email.` });

function plainQuestion({ segment, count, at = null, zone, approve = false, passed = false, rest = null }) {
  if (rest) return restQuestion(count, rest);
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

// Before anything is saved: does she want it to go to these people at this time? Null for no. For yes, `finish(id)` is what the
// box promised beside it: Campaign emails on, asked for once the email is scheduled (FIX-322). Never call it `then`: an async function that returns one waits on it.
export async function askSchedule({ segment, donorOnlyCopy, asksForGift, at, zone, id }) {
  let now;
  try { now = await countNow({ segment, donorOnlyCopy, asksForGift, campaignId: id || undefined }); } catch { sayNo("Not scheduled", CANT_READ_SCHEDULE); return null; }
  if ((await askConfirm(question({ ...now, at, zone }))) !== true) return null;
  return { finish: savedId => turnOnAfter(now.turnsOn, savedId, "scheduled") };
}

// ── FIX-134 · APPROVE ───────────────────────────────────────────────────────
// The one box both Approve buttons ask, and the mark of who it showed, for the yes to give back (campaignPeople.js). Answers
// { mark }, or null when she said no or nobody can be read. An email with no time goes nowhere from a yes, so it isn't asked.
// `changed`: what is on her screen when she has changed it; `readWho` asks about the saved email otherwise, as for a send.
// `passed()` is asked again after her yes: a box left open past the send time said she could still change it, so she is asked again.
// `finish(id)`, once it is approved: Campaign emails on, as the box said (FIX-322). A yes that is refused turns nothing on.
export async function askApprove({ readWho, at, passed, zone, changed }) {
  let now; const late = passed();
  try { now = changed ? await countNow({ ...changed, mark: true }) : await readWho(); if (!Number.isInteger(now.count) || !now.mark) throw new Error("who_unreadable"); }
  catch { sayNo("Not approved", CANT_READ_APPROVE); return null; }
  if (at && (await askConfirm(question({ ...now, at, zone, passed: late, approve: true }))) !== true) return null;
  // An email with no time isn't asked about, and a yes to it turns nothing on.
  return passed() === late ? { mark: now.mark, finish: async id => { if (at) await turnOnAfter(now.turnsOn, id, "approved"); } } : askApprove({ readWho, at, passed, zone, changed });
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
  try { now = await readWho(); if (!Number.isInteger(now.count) || !now.who) throw new Error("who_unreadable"); } catch { sayNo("Not sent", CANT_READ); return null; }
  return sendIfYes(id, now, onSending, version);
}

// One question, one press, one send. When who gets it changed while the box was open, nothing has gone, and she is asked
// again with the new answer: every send has its own yes.
// FIX-322: a press that turns Campaign emails on first asks the send whether it would go (`check`), so a press that is refused,
// or answered No the second time, leaves them off. `onNow`: they came on for this press and the send was refused after all.
async function sendIfYes(id, now, onSending, version) {
  const t = now.turnsOn, on = !!t || now.onNow;
  if ((await askConfirm(question(now))) !== true) { if (now.onNow) sayNo("Not sent", "This email wasn't sent. Campaign emails are on now."); return null; }
  const press = more => apiFetch(`/campaigns/${id}/send`, { method: "POST", body: JSON.stringify({ expect: { who: now.who, count: now.count, mark: now.mark, version }, ...more }) });
  let turned = !t, next;
  onSending(true);
  try {
    if (t) { await press({ check: true }); await turnOn(t, id); turned = true; }
    return await press();
  } catch (e) {
    if (e.error === "admin_only") reloadMailTypes();   // an admin approves first now: the button becomes the one that asks
    if (e.error === "others_changed") next = { ...now, turnsOn: e.turnsOn };
    else if (e.error === "audience_changed") next = { who: e.who, count: e.count, mark: e.mark, segment: e.segment, rest: e.rest, turnsOn: e.turnsOn, onNow: on && turned };
    else throw alsoOn(on && turned, e, "wasn't sent");
  } finally { onSending(false); }
  return sendIfYes(id, next, onSending, version);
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
