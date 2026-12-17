// shared/signalLines.js · SIGNALS-1. A SIGNAL, IN A PLAIN SENTENCE.
//
// What a product noticed about a person, said once for every surface: their timeline and Atlas. The words are only what
// the signal and its own row hold: an event's name, an amount, a day, the colleague who did it. Nothing is guessed.
// Pure: no clock (the org's today is passed), no DOM, no fetch. The server loads it with import().
import { displayDateShort } from "./displayDate.js";

const money = c => "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const hours = h => `${h / 100} ${h === 100 ? "hour" : "hours"}`;
const gifts = n => `${n.toLocaleString("en-US")} ${n === 1 ? "gift" : "gifts"}`;
const TOUCH = { call: "Call", meeting: "Meeting", visit: "Visit", email: "Email", ask: "Ask", note: "Conversation", stewardship: "Thank-you", letter: "Letter", text: "Text", gift_sent: "Gift sent", event_invite: "Event invite" };

const SAY = {
  "gift.recorded": (f) => (f.cents < 0 ? `Refund of ${money(f.cents)}` : `Gave ${money(f.cents)}`),
  "pledge.made": f => (f.cents == null ? "Made a pledge" : `Pledged ${money(f.cents)}`),
  "recurring.failed": (f, s, today) => `Card declined${s.date ? `, ${displayDateShort(s.date, today)}` : ""}${f.cents ? ` (${money(f.cents)}${f.monthly ? ", a monthly gift" : ""})` : ""}`,
  "shift.worked": (f, s) => `Volunteered ${hours(f.hundredths)}${s.label ? `, ${s.label}` : ""}`,
  "event.registered": (f, s) => (f.state === "missed" ? `Signed up for ${s.label || "an event"} and did not come` : `Signed up for ${s.label || "an event"}`),
  "event.attended": (f, s) => `Came to ${s.label || "an event"}`,
  "membership.lapsed": (f, s) => `${s.label ? `${s.label} membership` : "Membership"} lapsed`,
  "grant.awarded": (f, s) => `Awarded ${s.label || "a grant"}${f.cents ? `, ${money(f.cents)}` : ""}`,
  "touch.logged": (f, s) => `${TOUCH[f.type] || "Conversation"} logged${s.by ? ` by ${s.by}` : ""}`,
  "mail.synced": (f, s) => (f.type === "meeting" ? `Meeting: ${s.label || "on the calendar"}` : f.inbound ? "Wrote to you" : "Emailed"),
  "email.opened": (f, s) => `${f.clicked ? "Clicked a link in" : "Opened"} ${s.label ? `"${s.label}"` : "an email"}`,
  "thanks.sent": (f, s) => `Thanked${s.by ? ` by ${s.by}` : ""}${s.count > 1 ? ` for ${gifts(s.count)}` : ""}`,
  "survey.answered": (f, s) => `Answered ${s.label ? `the survey "${s.label}"` : "a survey"}`,
  "import.landed": f => (f.gifts ? `In an imported file: ${gifts(f.gifts)}, ${money(f.cents || 0)}` : "In an imported file"),
  "people.merged": () => "Merged with a duplicate record",
  "person.deceased": f => (f.deceased === false ? "No longer marked as deceased" : "Marked as deceased"),
};

// The sentence, without a full stop, or null for a kind no person reads (a corrected amount is the gift's own history).
export function signalSentence(s, today) {
  const say = s && SAY[s.kind];
  return say ? say(s.facts || {}, s, today) : null;
}
