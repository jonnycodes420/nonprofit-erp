// server/atlas/todayAsk.js · ATLAS-15 item 4. "WHAT SHOULD I DO TODAY?" HAS AN ANSWER.
//
// Jarvis (2 Dec): "'What should I do today?' refused as a category (task/action advice), twice." It is the question
// a director asks first. The answer is what Home already says, in Home's order: This week's five (GET /home/five,
// the open ones), then the Thread's Today (GET /threads, her own: the overdue and today bands, in the Thread's
// rank). Each is a name, one reason and one step, and opens the person. Atlas proposes; it never acts: nothing
// here writes. Read in code, before any model, so AI on and AI off say the same.
"use strict";

// ATLAS-20 item 6: "Which donor should I call first today?" is the same question (Jarvis: it "named Brackenridge instead
// of Home's number 1 Fenwick and said 'tomorrow' when asked for today"): it read Ask's tomorrow-morning call list.
const ASK = /^(?:so |ok(?:ay)? |hey |atlas,? )?(?:what|who|which (?:donor|person|supporter|giver|one|of (?:them|my donors|our donors)))\s+(?:should|do|can|could|must|shall)\s+i\s+(?:do|work on|focus on|start with|call|tackle|get done|look at)\s*(?:first\s*)?(?:today|this morning|now|right now|first)?\b(?:\s+today)?\s*\??$|^(?:what(?:'s| is)\s+)?(?:on\s+)?my\s+(?:plan|list|day)\s+(?:for\s+)?today\??$|^where\s+(?:should|do)\s+i\s+start(?:\s+today)?\??$/i;
const MAX_THREAD = 5;

function read(text) {
  const t = String(text || "").replace(/[’]/g, "'").replace(/\s+/g, " ").trim();
  return ASK.test(t) ? { kind: "today_plan", words: text } : null;
}

const clip = s => String(s || "").replace(/\s+/g, " ").trim().replace(/[.\s]+$/, "");

async function run(st, { get, query = null, orgId = null }) {
  const [five, threads] = await Promise.all([get("/home/five"), get("/threads?scope=mine")]);
  const items = [], seen = new Set();
  const fiveOpen = five.status < 300 && five.body && Array.isArray(five.body.open) ? five.body.open : [];
  for (const f of fiveOpen) {
    if (!f.donorId || seen.has(f.donorId)) continue;
    seen.add(f.donorId);
    items.push({ from: "five", donorId: f.donorId, name: f.name, reason: clip(f.what || f.pill), step: clip(f.ask && f.ask.words ? f.ask.words : f.pill ? `${f.pill}: reach out` : "Reach out") });
  }
  const list = threads.status < 300 && threads.body && Array.isArray(threads.body.list) ? threads.body.list : [];
  let fromThread = 0;
  for (const t of list) {
    if (fromThread >= MAX_THREAD) break;
    if (!["overdue", "today"].includes(t.band) || !t.donorId || seen.has(t.donorId)) continue;
    seen.add(t.donorId); fromThread++;
    items.push({ from: "thread", donorId: t.donorId, name: t.donorName, reason: clip((t.rank && t.rank.why) || (t.overdue ? "Overdue" : "Due today")),
      step: clip(t.nextStep && t.nextStep.label ? t.nextStep.label : "Take the next step") });
  }
  // FIX-84 item 2 (fleet: Atlas suggested an ask once, beside a gift not yet thanked). The Thread's open step is said as the
  // step only when it may lead (shared/numbers/nextMove.js stepLeads, the profile's and Home's rule): for someone whose gift
  // waits for a thank-you, or whose gift's amount nobody confirmed, that comes first.
  if (query && orgId && items.length) {
    const NM = require("../../shared/numbers/nextMove");
    const held = await require("../../shared/numbers/mayAsk").holdsFor(query, orgId, items.map(i => i.donorId)).catch(e => { console.error("[atlas] today holds:", e.message); return new Map(); });
    for (const i of items) {
      const h = held.get(i.donorId) || null;
      if (h && !NM.stepLeads(h, i.step)) i.step = clip(h === "check" ? NM.CHECK_LINE : NM.THANK_LINE);
      else if (h === "wait" && /\bask\b/i.test(i.step)) i.step = clip(NM.WAIT_LINE);
    }
  }
  if (!items.length) {
    return { line: "Nothing is waiting on you today: This week's five is done and the Thread has nothing due or overdue. Home shows what's coming up.", link: { tab: "fundraising" } };
  }
  const nFive = items.filter(i => i.from === "five").length, nThread = items.length - nFive;
  const parts = [nFive ? `${nFive} from This week's five` : "", nThread ? `${nThread} from the Thread's Today` : ""].filter(Boolean).join(", then ");
  // ATLAS-20 item 6: a call question names Home's number 1 for the day asked (today), and the sentence names the first
  // three only, whole: the full list is drawn below it (a list cut at 1,200 characters left "7. 8. 9. 10.").
  const lead = /\bcall\b/i.test(String(st.words || "")) ? `Call ${items[0].name} first today, Home's number 1. ` : "";
  const shown = items.slice(0, 3);
  const line = `${lead}Start here, ${parts}. Each is a suggestion; nothing is done until you do it. `
    + shown.map((i, k) => `${k + 1}. ${i.name}: ${i.reason}. ${i.step}.`).join(" ")
    + (items.length > shown.length ? ` The other ${items.length - shown.length} are listed below.` : "");
  return {
    line,
    link: { tab: "donor", donorId: items[0].donorId },
    // The why answer's shape: each person with their reason (and the step), each opening the person.
    answer: { type: "why", count: items.length, more: 0, definition: "This week's five first, then the Thread's Today (overdue and due today), as Home shows them.",
      people: items.map(i => ({ donorId: i.donorId, name: i.name, reason: `${i.reason}. ${i.step}. (${i.from === "five" ? "This week's five" : "The Thread's Today"})`, atStake: null, cents: null })) },
  };
}

module.exports = { read, run, ASK };
