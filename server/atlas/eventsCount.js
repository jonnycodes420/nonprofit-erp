// server/atlas/eventsCount.js · ATLAS-25 item 2. HOW MANY EVENTS, AND WHAT IS COMING UP, ARE THE EVENTS PAGE'S TABS.
//
// Fleet (14 to 15 Dec), reproduced on staging (eec44b01, the walker): "How many events do we have?" said 13 while the
// Events page's All tab lists 12: the query layer counted every row, the archived one too. "What events are coming up?"
// counted by date alone, so a cancelled event was coming up and an event in its second day was not.
//
// The count is GET /events, the page's own read, each event put on the tab the page puts it on (shared/eventStatus.js
// eventTab, which Events.jsx reads too). "This year" is the page's own figure, "Events this year" (events-year-events:
// the calendar year, archived ones not counted), and so are any days a plan names.
"use strict";
const norm = t => String(t || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/[?!.]+\s*$/, "").replace(/\s+/g, " ").trim();
const LEAD = "(?:(?:and|so|ok|okay)[, ]+)?";
const Q = "(?:how many|number of|count|count of|what|which|list|show(?: me)?|what are|give me)";
const HAVE = "(?: (?:do we have|are there|have we got|have we had|have we held|did we have|did we hold))?";
const TAIL = "(?: (?:on file|in total|total|right now|now|on the calendar|in steward|altogether))?";
const COMING = "(?:upcoming|coming up|coming|ahead|still to come|scheduled|planned|next)";
const SHAPES = [
  { which: "upcoming", re: new RegExp(`^${LEAD}${Q}?\\s*(?:our |the |all )?upcoming events${HAVE}${TAIL}$`) },
  { which: "upcoming", re: new RegExp(`^${LEAD}${Q}\\s+(?:our |the |of our )?events (?:(?:are|is|do we have|have we got) )?${COMING}(?: up| soon)?$`) },
  { which: "upcoming", re: new RegExp(`^${LEAD}(?:what's|what is) coming up (?:in|for) events$`) },
  { which: "past", re: new RegExp(`^${LEAD}${Q}?\\s*(?:our |the |all )?past events${HAVE}${TAIL}$`) },
  { which: "archived", re: new RegExp(`^${LEAD}${Q}?\\s*(?:our |the |all )?archived events${HAVE}${TAIL}$`) },
  { which: "year", re: new RegExp(`^${LEAD}(?:how many|number of) (?:of our |our |the )?events${HAVE} (?:this|this calendar) year(?: so far)?$`) },
  { which: "all", re: new RegExp(`^${LEAD}(?:how many|number of|count|count of) (?:of our |our |the )?events${HAVE}${TAIL}$`) },
];

function read(text) {
  const t = norm(text);
  if (!t || t.length > 90) return null;
  const hit = SHAPES.find(s => s.re.test(t));
  return hit ? { kind: "events_count", which: hit.which, words: String(text || "").trim() } : null;
}

const LINK = { tab: "events" };
const many = (n, one, two) => `${n.toLocaleString("en-US")} ${n === 1 ? one : two}`;

async function run(st, { get, query, orgId }) {
  const OT = require("../../shared/numbers/orgTime");
  const [o] = await query("SELECT timezone FROM orgs WHERE id = ?", [orgId]);
  const today = OT.orgToday(o || {});   // ORG_TZ_SEAM_OK: the org's today, as the page reads it
  const day = d => OT.formatCivil(String(d).slice(0, 10));
  if (st.which === "year" || st.which === "days") {
    const y = today.slice(0, 4);
    const source = { key: "events-year-events", params: st.which === "days" ? { from: st.from, to: st.to } : { from: `${y}-01-01`, to: `${y}-12-31` } };
    const f = await require("../figures").figureValue(orgId, source, {}).catch(() => null);
    if (!f) return { line: "I couldn't read the Events page just now, so I won't guess.", link: LINK };
    const n = Number(f.value) || 0, when = st.which === "year" ? `in ${y}` : st.from === st.to ? `on ${day(st.from)}` : `from ${day(st.from)} to ${day(st.to)}`;
    return { line: `${many(n, "event is", "events are")} dated ${when}${st.which === "year" ? `, upcoming and past. Same as the Events page: Events this year ${n}` : ""}. Counted: the calendar dates; an archived event isn't counted.`, link: LINK,
      answer: { type: "figure", topic: "events", parts: [{ label: st.which === "year" ? "Events this year" : "Events", count: n, source }] } };
  }
  const r = await get("/events");
  const rows = r && r.status < 300 && Array.isArray(r.body) ? r.body : null;
  if (!rows) return { line: "I couldn't read the Events page just now, so I won't guess. Events has every one of them.", link: LINK };
  const { eventTab } = await import("../../shared/eventStatus.js");
  const on = { upcoming: [], past: [], archived: [] };
  for (const e of rows) on[eventTab(e, today)].push(e);
  const all = on.upcoming.length + on.past.length, up = on.upcoming.length, past = on.past.length, arch = on.archived.length;
  const archived = arch ? ` ${many(arch, "archived event is", "archived events are")} on the Archived tab and not counted.` : "";
  const soon = on.upcoming.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.id).localeCompare(String(b.id)));
  const list = (xs, n = 5) => xs.slice(0, n).map(e => `${e.name} on ${day(e.date)}`).join("; ") + (xs.length > n ? `; and ${xs.length - n} more` : "");
  const said = {
    all: all ? `You have ${many(all, "event", "events")}: ${up} upcoming and ${past} past. Same as the Events page's All tab.${archived}` : `You have no events yet.${archived}`,
    upcoming: up ? `${many(up, "event is", "events are")} coming up: ${list(soon)}. Same as the Events page's Upcoming tab (an event today, or still running, is on it; a cancelled one isn't).` : `No event is coming up, the Events page's Upcoming tab.${past ? ` ${many(past, "event is", "events are")} on Past.` : ""}`,
    past: past ? `${many(past, "event has", "events have")} happened or been closed, the latest ${list(on.past, 3)}. Same as the Events page's Past tab, where a cancelled event sits too.${archived}` : `No event is past yet.${archived}`,
    archived: arch ? `${many(arch, "event is", "events are")} archived: ${list(on.archived)}. Same as the Events page's Archived tab.` : "No event is archived.",
  }[st.which];
  const n = { all, upcoming: up, past, archived: arch }[st.which];
  const label = { all: "Events", upcoming: "Upcoming events", past: "Past events", archived: "Archived events" }[st.which];
  return { line: said, link: LINK, answer: { type: "figure", topic: "events", parts: [{ label, count: n }] } };
}

module.exports = { read, run };
