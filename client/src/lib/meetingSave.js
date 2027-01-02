// client/src/lib/meetingSave.js · FIX-242. WHAT SHE IS TOLD WHEN A MEETING'S SAVE STOPS PARTWAY.
//
// One press of "Save" after a meeting is up to three saves: the pledge, the gift, then the note. Every sentence here says
// only what is known: what is in, what is not, and what nobody can say because no answer came back.
import { apiFetch } from "../api";
import { isNetworkFailure, errorMessage } from "./domainError";
import AMOUNT_READER from "../../../shared/numbers/amount.js";   // MONEY-1: the one amount reader

// One pledge and one gift for one meeting and person. Pressed again, reloaded, or saved in a second tab, it is the same one.
export const meetingKey = (meetingId, personId, kind) => `meeting:${meetingId}:${personId}:${kind}`;

const centsOf = v => AMOUNT_READER.centsOf(v) || 0;
const usd = v => { const c = centsOf(v); return "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 }); };
const list = a => a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`;
const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
const dayWords = d => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
export const samePledgeWords = ask => `The ${usd(ask.amount)} pledge was already on file.`;   // FIX-246: she said it's the same one
// She closed Steward's question without an answer: nothing of it is saved, and what she typed stays.
export const NOT_ANSWERED = Object.freeze({ code: "not_answered", sentence: "Steward's question is still waiting for your answer." });
export const moneyWords = m => `the ${usd(m.amount)} ${m.kind}`;

// The answer never came, or came as "that took too long": the save may have landed after all.
export const noAnswer = e => isNetworkFailure(e) || e?.code === "request_timeout";

// What the server holds for this ask, read back from its answer or its list.
export function heldAs(kind, row) {
  return { kind, amount: centsOf(row.amount) / 100, payments: +row.installment_count || 1, fundId: row.fund_id || null, due: String(row.due_date || "").slice(0, 10) || null };
}

// Is this meeting's pledge or gift on the record? Asked at the press, and nothing of it is kept or shown as a list. Throws
// when nobody can say.
export async function findSaved(meetingId, personId, kind) {
  const r = await apiFetch(`/donors/${personId}${kind === "pledge" ? "/pledges" : ""}`, { quiet: true });
  const row = ((kind === "pledge" ? r : r.gifts) || []).find(x => x.idempotency_key === meetingKey(meetingId, personId, kind));
  return row ? heldAs(kind, row) : null;
}

// What she confirmed now against what is already in. A second is never written, so the difference is said.
export function alreadySaved(ask, held) {
  if (centsOf(held.amount) !== centsOf(ask.amount))
    return `The ${usd(held.amount)} ${ask.kind} was already saved, so ${usd(ask.amount)} was not. Change it on the profile.`;
  if (ask.kind === "pledge" && held.payments !== (ask.payments || 1))
    return `The ${usd(held.amount)} pledge was already saved in ${held.payments === 1 ? "1 payment" : `${held.payments} payments`}, not ${ask.payments || 1}. Change it on the profile.`;
  if (ask.kind === "pledge" && ask.due && held.due && held.due !== ask.due)   // FIX-246: saved by an earlier press, with the day it carried
    return `The ${usd(held.amount)} pledge was already saved, due ${dayWords(held.due)}, not ${dayWords(ask.due)}. Change it on the profile.`;
  if (ask.kind === "gift" && ask.fundId && held.fundId !== ask.fundId)
    return `The ${usd(held.amount)} gift was already saved, but not to ${ask.fund}. Change it on the profile.`;
  return "";
}

// It all went in. held: what is saved; left: the gift she chose not to record.
export function savedWords({ held, nextStep, giftLeft, kept }) {
  const did = [...held.map(moneyWords), "your note", ...(nextStep ? ["the next step"] : [])];
  return [`Saved ${list(did)}.`, giftLeft ? "The gift was not recorded." : "", ...kept].filter(Boolean).join(" ");
}

// It stopped. waiting: the money not in yet, the one it stopped at first (empty: it stopped at the note).
// unsure: nobody can say whether the thing it stopped at is in. noteUnsure: an earlier press lost the note's answer.
export function stoppedWords(e, { held, waiting, kept, unsure, noteUnsure }) {
  const have = held.length ? `${cap(list(held.map(moneyWords)))} ${held.length > 1 ? "are" : "is"} saved.` : "";
  const NOTE = "your note may or may not be in", money = waiting.map(moneyWords);
  // What is not in: the money, and the note with it, unless nobody can say so of the note.
  const notYet = `${cap(list(noteUnsure ? money : [...money, "your note"]))} ${waiting.length > (noteUnsure ? 1 : 0) ? "are" : "is"} not saved yet${noteUnsure ? `, and ${NOTE}` : ""}.`;
  let rest;
  if (!waiting.length && (e?.error === "already_logged" || e?.code === "already_logged"))
    rest = "This meeting already has a note, so yours was not added. Your words are still here to copy.";
  else if (e?.code === "meeting_has_note" && noteUnsure)   // it may well be hers
    rest = `This meeting already has a note, so ${list(money)} ${waiting.length > 1 ? "were" : "was"} not saved. Check Giving before you add ${waiting.length > 1 ? "them" : "it"} there. Your words are still here to copy.`;
  else if (e?.code === "meeting_has_note")
    rest = `This meeting already has a note, so ${held.length ? `${list([...waiting.map(moneyWords), "your note"])} were not` : "nothing was"} saved. Check Giving before you add ${waiting.length > 1 ? "them" : moneyWords(waiting[0])} there. Your words are still here to copy.`;
  else if (e?.code === "meeting_money_elsewhere")
    rest = `A ${waiting[0].kind} from this meeting is already on another person's record. ${notYet} Turn off the ${waiting[0].kind} to save the rest.`;
  else if (unsure) {
    const why = e?.code === "request_timeout" ? "Steward took too long to answer" : e?.status >= 500 ? "Steward is busy"
      : e?.status ? "Steward could not check" : "Steward lost the connection before it heard back";
    rest = `${why}, so ${waiting.length ? moneyWords(waiting[0]) : "your note"} may or may not be in. Press Save again. Nothing is recorded twice.`;
  } else {
    const why = isNetworkFailure(e) ? "Steward lost the connection."
      : e?.status >= 500 && !e.sentence && !e.code ? "Something went wrong in Steward." : String(e?.sentence || errorMessage(e, "That did not save.")).trim().replace(/, try again\.?$/i, ".").replace(/([^.?!])$/, "$1.");
    const off = waiting.length > 1 ? "what you confirmed" : waiting.length ? `the ${waiting[0].kind}` : "";
    rest = !waiting.length && noteUnsure ? `${why} ${cap(NOTE)}. Press Save again. Nothing is recorded twice.` : `${why} ${notYet} Press Save again${off ? `, or turn off ${off} to save your note alone` : ""}.`;
  }
  return [have, ...kept, rest].filter(Boolean).join(" ");
}
