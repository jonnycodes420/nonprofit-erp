// server/majorGifts/top100Atlas.js · TOP100-1. ATLAS AND THE TOP 100.
//
//   "Who on my Top 100 hasn't been touched in 60 days?"
//       The people on the list whose last logged contact is 60 or more days
//       ago, or who have none, by rank. The same Last contact the list shows.
//   "Make a plan of care for #4"
//       A proposal: Quarterly touches from today, said in one line. Nothing is
//       written. The line opens the person's plan of care, where she confirms
//       it with one press (the panel's "Add these touches").
//
// Only for admins and staff with the major gifts permission, like the list.
"use strict";
const P = require("../wealth/prospect");

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// "Feb 8", with the year when it is not this year ("Nov 8, 2027").
const dayWords = (day, today) => { const [y, m, d] = String(day).split("-").map(Number); return `${MON[m - 1]} ${d}${String(y) === String(today).slice(0, 4) ? "" : `, ${y}`}`; };

let _shape = null;
const shapeMod = async () => _shape || (_shape = await import("../../shared/careShape.js"));

async function answer({ req, query, step, top100Rows, today }) {
  const orgId = req.user.orgId;
  if (!(await P.canSee(req.user.userId, orgId)))
    return { kind: "refused", state: "refused", line: "The Top 100 is for admins and staff with the major gifts permission." };
  require("../auth/roleRules").took(req, "majorGifts");
  // POLISH-12: an org that has not turned the Top 100 on gets no Top 100 answer.
  const SW = require("./top100Switch");
  if (!(await SW.top100On(query, orgId))) return { kind: "refused", state: "refused", line: SW.OFF_LINE, link: SW.OFF_LINK };
  if (step.how === "off") return { kind: "answer", state: "done", link: { tab: "top100" }, line: "Your Top 100 is on. Open it to see who is on it." };   // turned on since the question was read
  const S = await shapeMod();
  const rows = await top100Rows(orgId);
  if (!rows.length) return { kind: "answer", state: "done", line: "Your Top 100 is empty. Add people from a profile, from Donors, or on the Top 100 page.", link: { tab: "top100" } };
  if (step.how === "quiet") {
    const days = Math.max(1, Math.min(3650, parseInt(step.amountWords, 10) || 60));
    const quiet = rows.filter(r => !r.lastContact || r.lastContact.days == null || r.lastContact.days >= days);
    if (!quiet.length) return { kind: "answer", state: "done", link: { tab: "top100" },
      line: `Everyone on your Top 100 has been touched in the last ${days} days.` };
    const shown = quiet.slice(0, 10).map(r => `#${r.rank} ${r.name} (${r.lastContact && r.lastContact.days != null ? `${r.lastContact.days} days` : "never"})`);
    return { kind: "answer", state: "done", link: { tab: "top100" },
      line: `${quiet.length} of ${rows.length} on your Top 100 ${quiet.length === 1 ? "hasn't" : "haven't"} been touched in ${days} days: ${shown.join(", ")}${quiet.length > 10 ? `, and ${quiet.length - 10} more` : ""}.` };
  }
  // A plan of care for "#4", "number 4" or a name on the list.
  const said = String(step.target || "");
  const n = (said.match(/\d+/) || [])[0];
  const who = n ? rows.find(r => r.rank === Number(n))
    : rows.find(r => String(r.name || "").toLowerCase() === said.toLowerCase()) || rows.find(r => String(r.name || "").toLowerCase().startsWith(said.toLowerCase()));
  if (!who) return { kind: "not_found", state: "refused", link: { tab: "top100" },
    line: n ? `Nobody is #${n} on your Top 100; it has ${rows.length}.` : `I couldn't find ${said} on your Top 100.` };
  const touches = S.touchesFromTemplate(S.QUARTERLY, today);
  const parts = touches.map(t => `${t.label.toLowerCase()} ${t.due === today ? "today" : dayWords(t.due, today)}`);
  return { kind: "answer", state: "done", donorId: who.donorId,
    link: { tab: "careplan", donorId: who.donorId, templateId: S.QUARTERLY.id },
    line: `Here's a plan of care for #${who.rank} ${who.name} from ${S.QUARTERLY.name}: ${parts.join(", ")}. Open it to add them; nothing is added until you do.`
      + (who.touchCount ? ` ${who.name} already has ${who.touchCount} planned ${who.touchCount === 1 ? "touch" : "touches"}.` : "") };
}

// The two asks, read in code: "Who on my Top 100 hasn't been touched in 60
// days" (any number of days; 60 when none is said) and "Make a plan of care
// for #4" (or "number 4", or a name). Anything else is not one of these.
function readInCode(text) {
  const t = String(text || "").trim().replace(/[.!?]+$/, "");
  const words = t;
  if (/\btop\s*100\b/i.test(t) && /\b(touched|contacted|heard from|spoken to|talked to|reached|seen|visited)\b/i.test(t)) {
    const d = t.match(/(\d+)\s*days?\b/i);
    return { kind: "top100", how: "quiet", amountWords: d ? d[1] : "60", target: t, who: "", whenWords: "", words };
  }
  const m = t.match(/^(?:please\s+)?(?:make|build|create|draft|start|write)\s+(?:a\s+|the\s+)?(?:plan of care|care plan)\s+for\s+(#\s*\d+|number\s+\d+|[A-Za-z][A-Za-z'’ -]{1,60})$/i);
  if (m) return { kind: "top100", how: "plan", target: m[1].trim(), amountWords: "", who: "", whenWords: "", words };
  return null;
}

// POLISH-15 (W-1127-Settings-03): "Who is on my Top 100?" with the Top 100
// off was read as a person called "on my Top" ("I couldn't find on my Top in
// Steward"). Any question naming the Top 100 is now answered by answer(),
// which says it is off and where an admin turns it on (top100Switch.OFF_LINE).
const namesTop100 = text => /\btop\s*(100|hundred|one hundred)\b/i.test(String(text || ""));
// FIX-75 item 6 (fleet: "Give me the top 100 donors by lifetime giving" answered a top 50 with the Top 100 off). Settings
// says off means no Top 100 list is built, shown or used by Atlas, so a ranked list of donors big enough to stand in for it
// (50 or more: "top 50 donors", "our 75 biggest givers") is the Top 100's question too. A short ranking ("top 5 donors",
// "our biggest donor") is an ordinary answer and keeps its names (Jonathan, 21 Dec: big lists only; W-1205/W-1206 pin them).
const BIG_LIST = 50;
const NUM_WORDS = { five: 5, ten: 10, twenty: 20, "twenty five": 25, "twenty-five": 25, fifty: 50, "seventy five": 75, "seventy-five": 75, hundred: 100, "one hundred": 100, "a hundred": 100 };
const SIZE = "(\\d{1,4}|five|ten|twenty|twenty[- ]five|fifty|seventy[- ]five|a hundred|one hundred|hundred)";
const RANKED_SIZED = [
  new RegExp(`\\b(?:top|biggest|largest|best|leading|highest|most generous|greatest)\\s+${SIZE}\\s+(?:\\w+\\s+)?(?:donors?|givers?|supporters?|funders?|contributors?|people)\\b`, "i"),
  new RegExp(`\\b${SIZE}\\s+(?:top|biggest|largest|best|leading|highest|most generous|greatest)\\s+(?:\\w+\\s+)?(?:donors?|givers?|supporters?|funders?|contributors?)\\b`, "i"),
  new RegExp(`\\b(?:rank|ranked|ranking)\\b[^.?!]{0,60}\\btop\\s+${SIZE}\\b`, "i"),
];
const sizeOf = w => { const k = String(w || "").toLowerCase(); return /^\d+$/.test(k) ? Number(k) : NUM_WORDS[k] || 0; };
// The size of the ranked donor list asked for, or 0 when none is asked.
function rankedListSize(text) {
  for (const re of RANKED_SIZED) { const m = re.exec(String(text || "")); if (m) return sizeOf(m[1]); }
  return 0;
}
const asksBigRankedList = text => rankedListSize(text) >= BIG_LIST;
// The off step for a question the Top 100 owns while it is off, or null (on, or not its question). One read for the panel
// (routes/atlas.js, before any model or reader answers) and the Ask box (routes/why.js).
async function offFor(text, { query, orgId }) {
  if (!namesTop100(text) && !asksBigRankedList(text)) return null;
  return (await require("./top100Switch").top100On(query, orgId)) ? null : offStep(text);
}
const offStep = text => ({ kind: "top100", how: "off", target: "", amountWords: "", who: "", whenWords: "", words: String(text || "").trim() });

// The switch, read through this module so a caller imports the Top 100 once.
const top100On = (...a) => require("./top100Switch").top100On(...a);

module.exports = { answer, readInCode, namesTop100, asksBigRankedList, rankedListSize, BIG_LIST, offFor, offStep, top100On };
