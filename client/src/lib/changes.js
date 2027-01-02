// STALE-1 · ONE REFRESH, EVERYWHERE.
//
// Muse's Walk B (5 Nov 2026): "totals frequently show the old figure until
// reload". An event's Raised said $0 after a $100 event gift, the volunteer
// hours header, a deleted group's card and the Tasks badge all waited for a
// reload. Each past fix gave one page its own refresh (COUNTS-1's
// profileRefresh, taskBadge and eventRows, WALKB-1's writeRev), and every page
// nobody had patched stayed stale.
//
// Now there is one channel. Every change is ANNOUNCED with the KINDS it touched
// (a gift, a pledge, an event, a task...) and the ids it names, and every
// mounted view that shows a figure SUBSCRIBES to the kinds it shows and
// re-reads only for those. Three doors announce:
//   1. every write through api.js, when it lands (kindsOfWrite reads its path
//      and body: POST /donors/d1/gifts {eventId:"e1"} is a gift, the person
//      d1, the event e1, and the org's totals);
//   2. Atlas, Tell Steward, an import and its undo, through VOICE-4's told(),
//      which may have changed anything, so it is every kind;
//   3. the worker. Its after-change step writes on the server, where no path
//      of the browser's names it. The bell already asks GET /atlas/activity
//      every 60 seconds; its answer now carries the org's latest change mark
//      per table (orgSummary's org_changes), and a table that moved since the
//      last answer is announced as its kinds. No request is added.
//
// A view that is not mounted hears nothing and asks for nothing.
import { useEffect, useRef, useState } from "react";
import { pageOrgId } from "./orgBinding.js";   // FRESH-3: a write is told only to tabs on the same org
import { quietly } from "./chunkReload.js";   // FIX-68: a background chunk never reopens the page

export const KINDS = ["person", "gift", "pledge", "event", "grant", "task", "group", "volunteer", "fund", "totals", "note", "import", "draft", "insights", "org", "sales", "invariant", "report", "health"];   // FIX-66: report = a saved report or dashboard
const ALL = KINDS;

// ── WHAT A WRITE TOUCHED ─────────────────────────────────────────────────────
// LIVE-2: the server says. Every write's answer carries X-Steward-Changed, the
// topics of the tables its statements and their triggers wrote
// (server/shared/changedTables.js), and those are its kinds. The rules below
// are only the fallback for an answer without the header (an older server).
// First matching rule wins; a write no rule names is "other", which only the
// kept lists hear (api.js onWrite), so an unnamed write never re-reads a page.
const GIFT = ["gift", "person", "totals", "fund"];
const RULES = [
  // GATE-1: Approve or Decline on /ops → Invariant changes (the server says the same from the table it wrote).
  [/^\/ops\/invariants\/decide$/, ["invariant"]],
  // ONBOARD-5: How you talk moves the Major cut (every level, count and tag) and the org's words;
  // owners move who owns each person (Home's portfolio, the Donors list's owner).
  [/^\/onboarding\/setup\/voice$/, ["org", "person", "totals", "insights"]],
  [/^\/onboarding\/setup\/owners$/, ["person", "totals"]],
  // FIX-77 item 4: which money notices ring her own bell. No list or figure moves; the page tells the bell itself (told()).
  [/^\/me\/bell-(prefs|seen)$/, []],
  // FIX-119: her own phone's alerts, the same.
  [/^\/me\/phone-alerts\b/, []],
  // COMMS-3: opening a thank-you draft is not a change: nothing re-reads for it (the server says "none").
  [/^\/thank-yous\/[^/]+\/opened$/, []],
  // COMMS-1: a draft dismissed, restored, sent, approved or skipped moves every count of drafts waiting.
  [/^\/(drafts|milestone-drafts|thank-yous)\b|^\/agent\/(waiting|drafts?)\b/, ["draft", "task"]],
  // SENDS-2: a committed send plan sends drafts (Communications, volunteers, auction winners) or
  // reconnect links (Recurring giving), so every list of them re-reads.
  [/^\/send-plans\/[^/]+\/commit\b/, ["draft", "task", "volunteer", "person", "gift"]],
  // SCALE-6 item 3 (W-1112-Volunteers-01X): writes that announced nothing ("other"), so the
  // screens showing what they changed waited for a reload. A drift row or a plan step marked
  // done ticks a task (the sidebar badge); restoring a deleted record brings back a person
  // with their gifts, pledges and tasks; owners assigned from Home move the portfolio totals;
  // a relationship is a household's and a giving unit's; an attribution moves a gift's credit;
  // a journey applied lays out tasks; a campaign on Fundraising moves its totals.
  [/^\/drift\/[^/]+\/done\b|^\/plan-steps\/[^/]+\/(done|reopen)\b|^\/journeys\/[^/]+\/apply\b|^\/journeys\/[^/]+\/batch\b|^\/journeys\/batches\//, ["task", "person"]],
  [/^\/deleted-records\b/, ["person", "gift", "pledge", "group", "totals", "task", "note", "event", "volunteer"]],
  [/^\/home\/owners\b/, ["person", "totals", "task"]],
  // HOME-7: keeping this week's five changes nothing on screen; Not now, Doesn't fit, Done and Add to calls move the deck and tasks.
  [/^\/home\/five\/start$/, []],
  [/^\/home\/five\b/, ["insights", "task"]],
  // REPORTS-6: "Do something with these people" makes a group, a mailing draft (with its list) or call steps, and
  // their Undos take them back; a report's schedule and Your dashboard's tiles move no figure (their screens re-read).
  [/^\/report-people\/(group|mailing|calls|batches)\b/, ["group", "person", "draft", "task"]],
  [/^\/report-schedules\b|^\/your-dashboard\b/, []],
  // FIX-66 item 6: a saved report or dashboard (the server says "report" from the table it wrote).
  [/^\/saved-(reports|dashboards)\b/, ["report"]],
  [/^\/reports\/annual-names\/(answer|undo)$/, ["report"]], [/^\/reports\/annual-names\/levels$/, ["org", "report"]],   // FIX-200
  [/^\/donor-relationships?\b/, ["person", "totals", "pledge"]],
  [/^\/gift-attribution\b/, ["gift", "person", "totals"]],
  // LETTERS-1: "Mark these as sent" stamps each printed gift's acknowledgment (and its thank-you when she says so).
  [/^\/letters\/giving\/mark\b/, ["gift", "person", "task", "draft"]],
  // BOOKS-1: "Record this gift" on Finance's QuickBooks card.
  [/^\/qbo\/morning\/record$/, GIFT],
  [/^\/fundraising\/(campaigns?|appeals?|goals?)\b/, ["totals", "gift", "pledge"]],
  // SAFE-4 item 3: Turn off peer-to-peer (and its Undo) unpublishes supporter pages, whose raised figures are totals.
  [/^\/(giving-pages\/[^/]+\/p2p\/off|p2p-off\/[^/]+\/undo)\b/, ["org", "totals"]],
  // FIX-76 item 5: Publish from peer-to-peer admin makes a Draft page live, which the page lists and Fundraising show.
  [/^\/giving-pages\/[^/]+\/page\/publish$/, ["org", "totals"]],
  // COMMS-3: "Set stages for your top 40" gives people a stage and puts them on her board.
  [/^\/pipeline\/stage-top\b/, ["person", "totals"]],
  [/^\/(atlas|tell|voice|memos?|requests)\b/, ALL],
  [/^\/(imports?|spreadsheet-import|csv|history-import|old-reports)\b|\/undo\b.*import|import.*\/undo\b/, ALL],
  [/^\/donors\/[^/]+\/gifts\b|^\/gifts\b|^\/donations\b|^\/checks?\b|^\/deposits?\b|^\/batches?\b|^\/recurring\b|^\/refunds?\b|^\/soft-credits?\b|^\/ledger\b|^\/finance\b|^\/offline-plans?\b|^\/auction-items\/[^/]+\/(?:paid|unmatch)$/, GIFT],   // FLOWS-13: a staff-recorded plan's payment or cancel
  [/^\/pledges?\b|\/pledges?\b/, ["pledge", "gift", "person", "totals"]],
  // STALE-2: a grant's deadlines are tasks too (trg_milestone_task_sync).
  [/^\/grants?\b|^\/funders?\b/, ["grant", "pledge", "gift", "person", "totals", "task"]],
  [/^\/events?\b/, ["event", "person"]],
  [/^\/tasks\/owner-sees$/, []],   // FIX-253: asks who will see a task and writes nothing
  [/^\/tasks?\b|^\/next-steps?\b|^\/follow-?ups?\b/, ["task", "person"]],
  [/^\/groups?\b|^\/removals\/group\b|^\/segments?\b/, ["group", "person"]],
  [/volunteer|^\/shifts?\b|\/kiosk\b|\/check-?in\b|^\/removals\/(shift|volunteer)\b|^\/hours\b/i, ["volunteer", "person"]],
  [/^\/funds?\b|^\/financials?\b|^\/budget/, ["fund", "totals"]],
  // STALE-2 (W-1107-Volunteers-15): a Thread's next step IS a task (the
  // database's trg_thread_task_sync writes it), so snoozing it to revisit,
  // dismissing it or setting a new one moves the Tasks views and the badge.
  [/^\/threads\b/, ["note", "person", "task"]],
  // LAG-1 (W-1107-Volunteers-18X): a meeting moved, booked or cancelled moves its
  // next step, its prep and follow-up tasks and the record's line (meetingEffects.js).
  [/^\/calendar\b|\/book-visit\b/, ["task", "note", "person"]],
  // LAG-1 (W-1108-Donors-02X): Done, Not now or a Review on the deck rebuilds the org's Insights.
  [/^\/insights\/(outcome|review|link)\b/, ["insights", "task", "person"]],
  [/^\/(interactions|attachments|notes|conversations|files)\b/, ["note", "person"]],
  [/^\/removals\b|^\/trash\b|^\/merge|\/merge\b|^\/households?\b|^\/donors\b|^\/people\b|^\/relationships?\b/, ["person", "gift", "pledge", "group", "totals", "task", "note"]],
  // YEAREND-1: statements made or marked as mailed show on each person's profile.
  [/^\/receipts\/year-end/, ["person"]],
  [/^\/(campaigns?|appeals?|goals?|moves?|portfolio|major-gifts|memberships?)\b/, ["person", "totals", "pledge"]],
  // FIX-111: a company people connected. Turning it on, answering a line and resuming bring in gifts and people, and the
  // Connections page, which hears gifts, shows the new card in another tab.
  [/^\/giving-sources\/custom(\/|$)/, GIFT],
  // SQUARE-1: an import and a "Same gift?" answer add gifts and people; looking at what would come in changes nothing.
  [/^\/giving-sources\/[^/]+\/preview$/, []],
  // DONOR-3: three shorter headlines are suggestions; nothing is saved until she picks one.
  [/^\/email-headlines$/, []],
  [/^\/settings\/(inbound-email\/switch|gift-check)$/, ["org"]], [/^\/mail-types\/campaign\/approval$/, ["org"]],   // FIX-322
  // FIX-238: a printed letter added, deleted or made the usual one: every open letter box reads its list again (letters.choice).
  [/^\/acknowledgments\/templates\b/, ["org"]],
  [/^\/giving-sources\/([^/]+\/(import|match-all)|duplicates\/[^/]+\/(same-gift|keep-both))$/, GIFT],
  // FLOWS-13 item 1 (Area 5): the org's name, logo, brand kit and team. The Brand Identity
  // preview ran one save behind a rename, and the Team list held a revoked invite.
  [/^\/orgs?\b|^\/brand-kit\b|^\/auth\/invite\b|^\/users\/[^/]+$/, ["org"]],
];
// QUICKADD-1: the writes that ADD people, which every list of people re-reads
// for: + Add, a gift with "+ New person", and a deposit sheet's new donors.
export const ADDS_PEOPLE = /^\/donors\/?$|^\/gifts\/new-person\b|^\/deposits\/commit\b/;
const ID_KEYS = { person: ["donorId", "donor_id", "personId", "funderId", "funder_donor_id"], event: ["eventId", "event_id"],
  pledge: ["pledgeId", "pledge_id"], grant: ["grantId", "grant_id"], group: ["groupId", "group_id"], task: ["taskId", "task_id"] };
const PATH_IDS = [[/\/donors\/([^/?]+)/, "person"], [/\/events\/([^/?]+)/, "event"], [/\/pledges\/([^/?]+)/, "pledge"],
  [/\/grants\/([^/?]+)/, "grant"], [/\/groups\/([^/?]+)/, "group"], [/\/tasks\/([^/?]+)/, "task"]];
// ONE-MOVE-1 item 5: "bulk-delete" and "bulk-restore" are actions, never a person's id
const NOT_IDS = new Set(["bulk", "bulk-delete", "bulk-restore", "bulk-trash", "counts", "new", "undo", "import", "export", "merge", "bundle", "summaries", "search", "money", "seen"]);

function parseBody(body) {
  if (!body || typeof body !== "string") return body && typeof body === "object" && !(body instanceof FormData) ? body : null;
  try { return JSON.parse(body); } catch { return null; }
}

// LIVE-2: the header's topics as kinds ("none" is none; an import is every kind).
export function kindsOfHeader(value) {
  const topics = String(value).split(",").map(t => t.trim()).filter(t => t && t !== "none");
  return new Set(topics.includes("import") ? ALL : topics);
}

// { kinds: Set, ids: { person: Set, event: Set, ... } } for one write.
// `changed` is the answer's X-Steward-Changed (null when it had none).
export function kindsOfWrite(path, method, body, changed = null) {
  const p = String(path || "").split("?")[0];
  const fromServer = changed != null;
  const rule = fromServer ? null : RULES.find(([re]) => re.test(p));
  const kinds = fromServer ? kindsOfHeader(changed) : new Set(rule ? rule[1] : ["other"]);
  const ids = {};
  const add = (k, v) => { if (v == null || v === "") return; (ids[k] || (ids[k] = new Set())).add(String(v)); };
  for (const [re, k] of PATH_IDS) { const m = p.match(re); if (m && !NOT_IDS.has(m[1])) add(k, m[1]); }
  const b = parseBody(body);
  if (b) for (const [k, keys] of Object.entries(ID_KEYS)) for (const key of keys) if (b[key] != null) { add(k, b[key]); }
  // A gift that names an event or a pledge moves that event's or pledge's figures.
  if (kinds.has("gift")) { if (ids.event) kinds.add("event"); if (ids.pledge) kinds.add("pledge"); }
  if (ids.person && (!fromServer || kinds.size)) kinds.add("person");
  return { kinds, ids, method: String(method || "").toUpperCase(), path: p, server: fromServer };
}

// ── THE CHANNEL ──────────────────────────────────────────────────────────────
// FRESH-3 item 1 (staging re-check): Pledges and Recurring giving, open in another tab, waited for the
// bell. A browser only (Node has BroadcastChannel too, and a suite importing this must not hang on it).
let tabs = null;
if (typeof window !== "undefined") {
  try {
    tabs = new BroadcastChannel("steward-changes");
    tabs.onmessage = e => { const d = e.data || {}; if (d.org && d.org === pageOrgId()) announce({ kinds: d.kinds, ids: Object.fromEntries(Object.entries(d.ids || {}).map(([k, v]) => [k, new Set(v)])), source: d.worker ? "worker" : "tab", path: d.path, method: d.method }); };
  } catch { tabs = null; }
}
const subs = new Set();
const log = [];   // the last few announcements, for tests (window.__stewardChanges)
// The first hearer: api.js, which forgets the answers it holds for a change it
// did not make itself (told(), the worker), before any view asks again.
const first = new Set();
export function onAnyChange(fn) { first.add(fn); return () => first.delete(fn); }
// FRESH-4: the last write this tab (or another on the org) announced, so the bell's read that the
// write's own re-read round sets off does not announce the write's tables a second time (it doubled
// Home's figures: 20 requests a gift). The worker's later rows move the marks again and are heard then.
let lastWrite = { at: 0, kinds: new Set() };
const RECENT_WRITE_MS = 1500;
const REREAD_MS = 120;   // a view the write names re-reads this long after it (useChanged)
export function announce(change) {
  const c = { kinds: change.kinds instanceof Set ? change.kinds : new Set(change.kinds || []), ids: change.ids || {}, source: change.source || "write", path: change.path || null, method: change.method || null, own: isOwn({ own: change.own, source: change.source || "write" }) };
  log.push({ kinds: [...c.kinds], source: c.source, path: c.path, at: Date.now() }); if (log.length > 50) log.shift();
  if (c.source === "write" && c.kinds.has("gift")) giftAt = Date.now();
  if (c.source === "write" || c.source === "tab") lastWrite = { at: Date.now(), kinds: new Set([...(Date.now() - lastWrite.at < RECENT_WRITE_MS ? lastWrite.kinds : []), ...c.kinds]) };
  for (const f of first) { try { f(c); } catch { /* never stops the announcement */ } }
  for (const s of subs) { try { s(c); } catch { /* one view's re-read never stops another */ } }
  // FRESH-3: the browser's other tabs on this org hear this tab's write at once, not at the bell's next minute.
  // FIX-90: and what the worker did because of it, which only the tab that wrote follows.
  if ((c.source === "write" || (c.source === "worker" && change.own)) && tabs) { try { tabs.postMessage({ org: pageOrgId(), worker: c.source === "worker", kinds: [...c.kinds], ids: Object.fromEntries(Object.entries(c.ids).map(([k, v]) => [k, [...v]])), path: c.path, method: c.method }); } catch { /* closed */ } }
}
if (typeof window !== "undefined") { try { Object.defineProperty(window, "__stewardChanges", { value: log, configurable: true }); } catch { /* read-only window */ } }

// Does this change reach a view showing `kinds`, scoped to `ids` (an object of
// kind → id; a view of event e1 does not hear a gift to event e2)? A change
// that names no id of a kind reaches every view of that kind.
export function reaches(change, kinds, ids) {
  const hit = kinds.filter(k => change.kinds.has(k));
  if (!hit.length) return false;
  if (!ids) return true;
  return hit.some(k => {
    const want = ids[k];
    const named = change.ids && change.ids[k];
    return want == null || !named || !named.size || named.has(String(want));
  });
}

// fn(change) shortly after a change that reaches this view (several writes in
// a burst, a write's own told() after it, re-read once).
// Two changes heard inside one wait are one change: every kind and id of both
// (a told() and the worker's marks on the bell read it set off arrive 10ms
// apart, and keeping only the last lost the told's kinds). told() wins the
// source, since it is every kind; then a write, whose path a view may read.
const RANK = { told: 3, write: 2 };
export function mergeChanges(a, b) {
  if (!a) return b;
  const kinds = new Set([...a.kinds, ...b.kinds]);
  const ids = {};
  // A kind one of them names without ids reaches every view of that kind, so
  // the merge does too.
  const open = (c, k) => c.kinds.has(k) && !((c.ids || {})[k] && (c.ids || {})[k].size);
  for (const k of new Set([...Object.keys(a.ids || {}), ...Object.keys(b.ids || {})])) {
    if (open(a, k) || open(b, k)) continue;
    ids[k] = new Set([...((a.ids || {})[k] || []), ...((b.ids || {})[k] || [])]);
  }
  const lead = (RANK[b.source] || 1) >= (RANK[a.source] || 1) ? b : a;
  const w = b.source === "write" ? b : a.source === "write" ? a : lead;
  return { kinds, ids, source: lead.source, path: w.path, method: w.method };
}

// FRESH-4 item 2 · ANY WRITE RE-READS EVERY SURFACE ON SCREEN. Kinds narrow it, they don't gate it.
// Eight builds wired one surface at a time to the kinds its write announced, and a new route, a
// renamed one or a missed kind left a screen stale (W-1112-Volunteers-01X, every night since 12 Nov).
// Now a write from this tab or another tab on this org (api.js, the BroadcastChannel) reaches EVERY
// mounted view: the ones its kinds name re-read first (delayMs), every other one in the same round,
// by WIDE_MS. Every such change carries `wide: true`, named or not, so a view's own test (writeRev,
// the boot slices, the Donors list's "only adds and deletes", the profile's money) never vetoes it. An answer that says it wrote
// nothing ("none": no kinds) reaches nobody, and neither does the worker's marks or a told() beyond
// their kinds (told() is every kind already). The cost is capped by visibility, never by skipping:
// a page in a background tab re-reads when it is shown again.
//
// FIX-87 item 2: that cap held back this tab's OWN writes too. A tab can read "hidden" while it is
// being worked in (its window covered by another, a driven tab, a shared screen): a person moved to the
// trash left the list at once, because the screen drops the row itself, and the header over it kept
// yesterday's count until a reload. The same for every count beside a removal; an add looked right only
// because a created row is handed to its lists. So a change this tab made, or was told of (and what the
// worker does next because of it, lib/catchUp.js), re-reads now. Only somebody else's change waits.
export const isOwn = c => !!c && (c.own === true || (c.source !== "tab" && c.source !== "worker"));
export const WIDE_MS = 250;
export function isWide(change) {
  return !!change && (change.source === "write" || change.source === "tab") && change.kinds && change.kinds.size > 0;
}
// A GIFT'S BACKGROUND WORK IS READ ONCE. Its thank-you draft is written a moment after the gift, on its own. When it landed
// just after Home's round for the gift, the Thread, the thank-yous, the daily line and the Tasks count were read twice, 0.2 s
// apart (stale1 §8: 20 requests where 17 is the cap, by chance). So for GIFT_WAIT_MS after a gift this tab wrote, a view the
// gift doesn't name, and any view the worker's rows name, waits until then and reads once for all of it. What the gift names
// still reads at once. It is a clock, not a signal: work that fails or never reports back holds nothing longer. A view that is
// already waiting keeps its time, so gifts one after another never put it off.
export const GIFT_WAIT_MS = 700;
let giftAt = 0;
const giftWait = (c, named) => (c.source === "worker" || (c.source === "write" && !named && c.kinds.has("gift"))) ? giftAt + GIFT_WAIT_MS : 0;
const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";
// `early`: the bell, whose read is how the page learns what the worker wrote, never waits for it.
export function useChanged(kinds, fn, ids = null, delayMs = REREAD_MS, { early = false } = {}) {
  const ref = useRef({ fn, kinds, ids });
  ref.current = { fn, kinds, ids };
  useEffect(() => {
    let t = null, last = null, due = 0, waiting = false;
    const fire = () => {
      t = null;
      if (hidden() && !(last && last.own)) { waiting = true; return; }
      const m = last; last = null; due = 0;
      if (ref.current.fn) ref.current.fn(m);
    };
    const on = c => {
      const r = ref.current;
      const named = reaches(c, r.kinds, r.ids);
      if (!named && !isWide(c)) return;
      const heard = { ...c, wide: isWide(c), own: isOwn(c), worker: c.source === "worker" };
      last = last ? { ...mergeChanges(last, heard), wide: last.wide || heard.wide, own: last.own || heard.own, worker: last.worker || heard.worker } : heard;
      const at = Math.max(Date.now() + (named ? delayMs : Math.max(delayMs, WIDE_MS)), early ? 0 : giftWait(c, named));
      if (t && due <= at) return;   // one round: the earlier of the two stands
      if (t) clearTimeout(t);
      due = at; t = setTimeout(fire, at - Date.now());
    };
    const shown = () => { if (waiting && !hidden()) { waiting = false; fire(); } };
    subs.add(on);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", shown);
    return () => { subs.delete(on); if (t) clearTimeout(t); if (typeof document !== "undefined") document.removeEventListener("visibilitychange", shown); };
  }, [delayMs]);
}

// A number that moves after each change that reaches this view; put it in a
// read's dependencies.
export function useChangeRev(kinds, ids = null) {
  const [rev, setRev] = useState(0);
  useChanged(kinds, () => setRev(r => r + 1), ids);
  return rev;
}

// ── TOLD: ATLAS, TELL STEWARD, IMPORT, UNDO ──────────────────────────────────
// told() names what it did when it knows ({ gift }, { task }, { import });
// anything else (a memo, a plan, Atlas's yes) may have changed anything.
export function kindsOfTold(d) {
  const ids = {};
  if (d && d.donorId) ids.person = new Set([String(d.donorId)]);
  if (d && d.import) return { kinds: new Set(ALL), ids: {} };
  if (d && d.gift) return { kinds: new Set(["gift", "person", "totals", "fund", "pledge", "event"]), ids };
  if (d && d.task) return { kinds: new Set(["task", "person"]), ids };
  return { kinds: new Set(ALL), ids: {} };
}
if (typeof window !== "undefined") {
  try { window.addEventListener("steward:told", e => announce({ ...kindsOfTold((e && e.detail) || {}), source: "told" })); } catch { /* no window */ }
}

// ── THE WORKER ───────────────────────────────────────────────────────────────
// GET /atlas/activity carries { changes: { mark, tables: { gifts: 812, ... } } }:
// the org's latest change id per table. The first answer is the baseline; a
// table whose id moved after it is announced. What the browser wrote itself
// moves a table too, and is announced again, once, on the next poll: the
// worker's after-change step lands on those same rows a moment after it.
// LIVE-2: by the same table → topic map the server's header uses (shared/changeTopics.cjs).
// Loaded on the bell's first answer (the baseline), so Home's first download does not
// carry it (perf-app's budget); by the next answer it is in.
let topics = null;
const loadTopics = () => quietly(() => import("../../../shared/changeTopics.cjs")).then(m => (topics = m.default || m));
const kindsOfTable = t => { const k = topics.topicsOfTable(t); return k.includes("import") ? ALL : k; };
let seen = null;
// LAG-1: `covered` is the kinds a write just announced itself (lib/catchUp.js):
// its own rows moved those tables, so they are not announced a second time.
// FIX-90 item 1: only the follow's first read, made before the screens re-read, may say so. The bell's answer inside a
// second and a half of a write was read as covered too, and swallowed what the worker wrote after the screens had read;
// while that first read is out, the bell's answer is left for the follow to hear.
let follows = 0, followedAt = 0;
export const beginFollow = () => { follows++; followedAt = Date.now(); };
export const endFollow = () => { follows = Math.max(0, follows - 1); };
// The whole follow, first read to last (lib/catchUp.js). What the bell hears meanwhile is this tab's own change too: held as
// somebody else's, a window behind another kept the old figure, and the follow found the table already marked as heard.
let following = false;
export const setFollowing = v => { following = v; };
export const rereadLeavesAt = () => lastWrite.at + REREAD_MS;
export function noteServerChanges(changes, covered = null, own = false) {
  if (!own && Date.now() - lastWrite.at < RECENT_WRITE_MS) {
    if (follows) return;
    if (followedAt < lastWrite.at) covered = lastWrite.kinds;   // nobody follows it here: another tab's write (that tab passes on what the worker did), or one just landed
  }
  const tables = changes && changes.tables;
  if (!tables || typeof tables !== "object") return;
  if (!seen) { seen = { ...tables }; loadTopics().catch(() => {}); return; }
  if (!topics) { loadTopics().then(() => noteServerChanges(changes, covered, own), () => {}); return; }
  const kinds = new Set();
  for (const [t, id] of Object.entries(tables)) {
    if (seen[t] != null && Number(id) <= Number(seen[t])) continue;
    // LAG-1: a table seen for the first time is new since the baseline (the bell's
    // ten-minute window had no row for it), so it moved too.
    seen[t] = id;
    for (const k of kindsOfTable(t)) if (k !== "other" && !(covered && covered.has(k))) kinds.add(k);
  }
  if (kinds.size) announce({ kinds, ids: {}, source: "worker", ...(own || following ? { own: true } : {}) });
}
export function forgetServerMark() { seen = null; }

// tests/stale1.test.js §8 counts what one gift costs on Home, which has no
// gift form of its own: the page posts the gift and hands the write to this
// channel exactly as api.js does. Only where a test turned it on.
if (typeof window !== "undefined") {
  try { if (window.localStorage.getItem("steward_test_hooks") === "1") window.__stewardWrote = (p, m, b) => announce(kindsOfWrite(p, m, b)); } catch { /* storage blocked */ }
}
