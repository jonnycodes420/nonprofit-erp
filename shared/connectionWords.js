// shared/connectionWords.js · HONEST-5. ONE TRUE WORD PER CONNECTION, COMPUTED ONCE, READ EVERYWHERE.
//
// The fleet (night of 28 to 29 Nov) found one connection described four ways: Givebutter "hasn't
// sent a gift in 70 days" on its card, "nothing in 69 days" in its check history (a count frozen
// the day the check ran), "none in 12 days" on the public connections page (a mockup's own words)
// and "Last read 6 days ago" on Home (a different fact, the last sync stamp). And example cards
// said "Connected" in their own text while their badge said Example data, and the header counted
// "2 working, 0 need you" over six example connections (it counted the two file tools).
//
// So the words live here, in one pure module the server, the app and the public pages all import:
//   silentDaysOf    "silent for N days": whole days between the last gift's day and the org's today
//   quietWords      the one quiet sentence ("Givebutter hasn't sent a gift in 70 days.")
//   sinceWords      a day said the way a stored line says it ("Sep 20, 2026"), never a count that drifts
//   exampleWords    an example's sentence: "Example data: …", with no "Connected" left in it
//   bucketOf        the header's one bucket per card: working, needs_you, example, file, off
//   ZAPIER          the one true thing about Zapier, said on the help article, the card and the public page
// Pure: no DB, no clock (today is always a parameter), no JSX.

const civil = d => { const s = String(d || "").slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null; };

// Whole days from the last gift's day to the org's own today (both civil dates, YYYY-MM-DD).
// `today` must be the ORG's today (orgTime.orgToday(tz)); a UTC today reads a day ahead every
// evening in New York, which is how a card and its history drifted a day apart.
export function silentDaysOf(lastDate, today) {
  const a = civil(lastDate), b = civil(today);
  if (!a || !b) return null;
  return Math.max(0, Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000));
}

// "Sep 20, 2026": a day, for a line that is stored and read later.
export function sinceWords(d) {
  const c = civil(d);
  if (!c) return "";
  return new Date(c + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

// The day a source went quiet, from a silence counted on `onDay` (used to read a stored count back).
export function lastDayFrom(days, onDay) {
  const c = civil(onDay);
  if (!c || days == null || !Number.isFinite(Number(days))) return null;
  return new Date(Date.parse(c + "T00:00:00Z") - Number(days) * 86400000).toISOString().slice(0, 10);
}

// The one quiet sentence. Live: "Givebutter hasn't sent a gift in 70 days." Stored: "… since Sep 20, 2026."
export function quietWords({ label, days, noun = "gift", lastDate = null, stored = false }) {
  if (stored && lastDate) return `${label} hasn't sent a ${noun} since ${sinceWords(lastDate)}.`;
  return `${label} hasn't sent a ${noun} in ${days} ${days === 1 ? "day" : "days"}.`;
}
// The short form for a reason beside a badge or in a check's history: "nothing in 70 days".
export const quietReason = days => `nothing in ${days} ${days === 1 ? "day" : "days"}`;

// An example connection never says Connected. Its story is told after "Example data:", with the
// sentence's own "Connected" opening taken out ("Connected, but giving pages are off" → "Giving
// pages are off"; "Connected. Nothing has been sent" → "Nothing has been sent").
export const EXAMPLE_LABEL = "Example data";
// FIX-254: what a demo answers when somebody presses Connect, for any company. The server's refusal and the screens say this one.
export const demoConnectWords = label => `In the demo, connecting is turned off. In your own account this connects ${label}.`;
export function scrubConnected(sentence) {
  let s = String(sentence || "").trim();
  s = s.replace(/^Example data:\s*/i, "").replace(/^Example: /i, "");
  s = s.replace(/^connecting is off in the demo\.\s*/i, "");
  s = s.replace(/^Connected\.\s*/i, "");
  s = s.replace(/^Connected,\s*(but|and)\s+/i, "");
  s = s.replace(/\bConnected and synced\b/gi, "Synced");
  s = s.replace(/\bis connected\b/gi, "is an example");
  s = s.replace(/\bConnected\b/g, "Set up");
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "";
}
// Idempotent: an example's sentence passed through twice reads the same. A demo's says connecting is off.
export function exampleWords(sentence, { demo = /connecting is off in the demo/i.test(String(sentence || "")) } = {}) {
  const rest = scrubConnected(sentence);
  const lead = demo ? `${EXAMPLE_LABEL}: connecting is off in the demo.` : `${EXAMPLE_LABEL}:`;
  return rest ? `${lead} ${rest}` : demo ? lead : `${EXAMPLE_LABEL}: nothing real has come through it.`;
}

// ── THE HEADER ─────────────────────────────────────────────────────────────
// Every card is in exactly one bucket, from its one status (the badge the card shows):
//   working    the badge says Connected
//   needs_you  anything stopped, silent past its rhythm, or connected and waiting on something
//   example    made-up rows (the demo's, or sample data): not a connection, never Connected
//   file       a file somebody brings in (statement imports, the bookkeeper file): nothing to check
//   off        not connected
export const BUCKETS = ["working", "needs_you", "example", "file", "off"];
export const BUCKET_WORDS = {
  working: { one: "moving", many: "moving", definition: "Something came through it, nothing stops the next one, and Steward's check today passed." },
  needs_you: { one: "needs you", many: "need you", definition: "Set up, and stopped, silent past its usual rhythm or waiting on a step from you." },
  example: { one: "example", many: "examples", definition: "Made-up rows (the demo's, or sample data). Not a connection, and never counted as working." },
  file: { one: "file tool", many: "file tools", definition: "A file somebody brings in, or the bookkeeper's file Steward writes. There is nothing to connect or check." },
  off: { one: "not set up", many: "not set up", definition: "Steward is not reading it." },
};
/**
 * @param c  { badgeState?, flowState?, status?, file? } — the card's own status, as the screen shows it
 */
export function bucketOf({ badgeState = null, flowState = null, status = null, file = false } = {}) {
  if (badgeState === "example" || status === "example") return "example";
  if (file || badgeState === "file" || status === "ready") return "file";
  if (badgeState === "not_connected" || badgeState === "unavailable" || status === "not_connected" || status === "unavailable") return "off";
  if (badgeState === "attention" || status === "attention" || status === "needs_you") return "needs_you";
  if (flowState === "needs_you" || flowState === "waiting" || status === "waiting") return "needs_you";
  if (badgeState === "connected" || status === "connected" || status === "working" || flowState === "working") return "working";
  return "off";
}
export function headerWords(counts) {
  const parts = BUCKETS.filter(b => b === "working" || b === "needs_you" || counts[b])
    .map(b => `${counts[b] || 0} ${(counts[b] || 0) === 1 ? BUCKET_WORDS[b].one : BUCKET_WORDS[b].many}`);
  return parts.join(", ") + ".";
}

// FIX-93 item 6: QuickBooks refused the sign-in. Finance's morning card, Connections and Home say this one sentence.
export const SIGN_IN_AGAIN = "Steward couldn't read QuickBooks: it needs signing in again.";

// ── ZAPIER ─────────────────────────────────────────────────────────────────
// The truth (docs/needs-jonathan/ZAPIER.md): Steward's Zapier app is built and pushed, invite-only.
// Zapier's app directory lists it only after three people outside Steward run live Zaps on it, so a
// person searching Zapier for Steward finds nothing today. An API key works with Zapier now, through
// Zapier's own "Webhooks by Zapier" step. One sentence, read by the help article, the in-app card
// and the public connections page.
export const ZAPIER = {
  status: "not listed in Zapier's app directory yet",
  line: "Not listed in Zapier's app directory yet. Until it is, an API key connects Steward to Zapier through Webhooks by Zapier.",
  sentence: "Steward's Zapier app is built but not yet listed in Zapier's app directory, so searching Zapier for Steward finds nothing today. Until it is listed, an API key connects Steward to Zapier through Zapier's own Webhooks by Zapier step, or to any tool of your own.",
  steps: [
    "Make an API key on the API keys card, named for the Zap.",
    "In Zapier, add a Webhooks by Zapier step and send the key as the Authorization header: Bearer, then the key.",
    "That step can read your people and gifts, or record a person, a gift or a note, as far as the key's ticks allow.",
  ],
};

export default { silentDaysOf, sinceWords, lastDayFrom, quietWords, quietReason, scrubConnected, exampleWords,
  SIGN_IN_AGAIN, EXAMPLE_LABEL, demoConnectWords, BUCKETS, BUCKET_WORDS, bucketOf, headerWords, ZAPIER };
