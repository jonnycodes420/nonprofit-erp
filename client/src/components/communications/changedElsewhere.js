// communications/changedElsewhere.js · FIX-164. SOMEBODY SAVED A NEWER VERSION OF THIS EMAIL WHILE SHE HAD IT OPEN.
// Nothing of hers was written. The box says who saved it, what is different now, and her ways on. None of them writes over
// the newer one, on purpose. What changed and who did it are the server's (server/outreach/campaignVersion.js).
import { askConfirm } from "../ConfirmDialog";
import { asGroup } from "./SegmentPicker";
import { whoWords, whenWords } from "./whoGetsIt";

const REFUSALS = ["changed_elsewhere", "campaign_deleted", "campaign_gone"];
export const isElsewhere = e => !!e && REFUSALS.includes(e.error);

const and = xs => (xs.length < 2 ? xs.join("") : xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1]);
const PARTS = [["name", "name"], ["subject", "subject"], ["preheader", "preview line"], ["words", "words"]];

function goesTo({ goesTo: segment, by }) {
  const seg = asGroup(segment), picked = new Set(seg.donorIds || []).size;
  // whoGetsIt says "you picked", and somebody else did.
  if (seg.mode === "manual" && !(by && by.me)) return picked === 1 ? "1 person picked by name" : `${picked.toLocaleString("en-US")} people picked by name`;
  return whoWords(seg);
}

export function whatChanged(e) {
  const now = e.campaign, was = e.wasStatus, did = k => (e.changed || []).includes(k), out = [];
  if (did("who")) out.push(`It now goes to ${goesTo(e)}.`);
  if (now.status === "awaiting_approval" && did("status")) out.push("It is waiting for approval.");
  else if (now.status === "scheduled" && (did("status") || did("time"))) out.push(`It is scheduled for ${whenWords(now.scheduled_at)}.`);
  else if (was === "scheduled" && did("status")) out.push("It is a draft again, not scheduled.");
  else if (did("approved") && now.approved_at) out.push("It is approved.");
  else if (did("time")) out.push("Its send time changed.");
  const parts = PARTS.filter(([k]) => did(k)).map(([, word]) => word);
  if (parts.length) out.push(`The ${and(parts)} changed.`);
  if (did("asks") && !parts.length) out.push("The answer about asking for money changed.");
  return out.join(" ");
}

// "Sam saved it at 11:37 AM." or, on another day, "Sam saved it on December 27 at 4:12 PM."
function savedWords(by, today = new Date()) {
  if (!by || !by.at) return "";
  const d = new Date(by.at), year = d.getFullYear() === today.getFullYear() ? {} : { year: "numeric" };
  const day = d.toDateString() === today.toDateString() ? "" : `on ${d.toLocaleDateString("en-US", { month: "long", day: "numeric", ...year })} `;
  return `${by.me ? "You" : by.name ? by.name.trim().split(/\s+/)[0] : "Somebody"} saved it ${day}at ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}.`;
}

// `name`: she has gone on from that email, so the box says which one it is about, and offers only to keep her words.
export function elsewhereQuestion(e, name = null) {
  if (name) {
    const by = e.by || {}, on = { yes: "Save a copy", no: "Close" }, keep = "You can keep it as a new draft.";
    if (e.error === "campaign_deleted") return { title: `${name} was deleted while you had it open`, body: `Your version isn't saved. ${keep}`, ...on };
    if (e.error === "campaign_gone") return { title: `${name} has already gone out`, body: `People were sent the saved version, not yours. You can keep yours as a new draft.`, ...on };
    return { title: by.me ? `You saved a newer version of ${name}` : `${by.name || "Somebody"} changed ${name} while you had it open`, body: `${[savedWords(by), whatChanged(e)].filter(Boolean).join(" ")}\n\nYour version isn't saved. ${keep}`.trim(), ...on };
  }
  const draft = { yes: "Save as a draft", no: "Keep editing" };
  if (e.error === "campaign_deleted") return { title: "This email was deleted while you had it open", body: "Your version isn't saved. You can keep it as a new draft.", ...draft };
  if (e.error === "campaign_gone") return { title: "This email has already gone out", body: "People were sent the saved version, not the one on your screen. You can keep yours as a new draft.", ...draft };
  const by = e.by || {}, said = [savedWords(by), whatChanged(e)].filter(Boolean).join(" ");
  return {
    title: by.me ? "You saved a newer version of this email" : `${by.name || "Somebody"} changed this email while you had it open`,
    body: `${said ? said + "\n\n" : ""}Your version isn't saved. Keep it as a separate draft, or open the newer one without your changes.`,
    yes: "Save a copy", alt: "Open the newer one", no: "Keep editing",
  };
}

// FIX-134: Approve pressed in the list, on an email somebody has saved again since the list was read.
export function notApproved(e) {
  if (e.error === "campaign_deleted") return "This email was deleted, so there is nothing to approve.";
  if (e.error === "campaign_gone") return "This email has already gone out.";
  const by = e.by || {}, who = by.me ? "You" : by.name || "Somebody";
  return e.campaign.status === "awaiting_approval" ? `${who} changed this while you had it open, so it isn't approved yet. Open it again to read the new version.`
    : `${who} changed this while you had it open. It isn't waiting for approval any more.`;
}

// "copy", "newer", or null: she keeps editing.
export async function askElsewhere(e, name) {
  const a = await askConfirm(elsewhereQuestion(e, name));
  return a === true ? "copy" : a === "alt" ? "newer" : null;
}
