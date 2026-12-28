// FIX-13 Part 6 — REAL LINKS. Every tab and record has a URL, so a donor, a
// list or a report can be opened in its own browser tab (Cmd/Ctrl-click,
// middle-click, "Open in new tab") and come back exactly as it was.
//
// Home is /dashboard, Donors is /donors and a donor is /donors/:id (the D-1
// path, unchanged). Every other tab is /app/:tab, because several tab ids
// (agent, connections) are also marketing pages at the root. The intent a
// tab opens with (a report, a grant, a settings section) rides the query.
// This module is the one place a path is built AND read, so the two cannot
// drift. JSX-free, so the sidebar, App and any list can import it.

import { FR_PART_TABS, ADDRESS_ALIASES, knownTabId } from "./tabRegistry.js";
import { fromPublicPages } from "./fromPublicPages.js";   // COMMS-4

// opts key  <->  query key, for the tabs whose intent is a single value. One word is both.
const QUERY_KEYS = [
  ["frSection", "fr"], "report", ["savedReport", "saved"],
  "section", "focus", ["grantId", "grant"],
  ["grantsSection", "gsection"], ["journeyId", "journey"],
  ["agentView", "view"], "scope", "subtab",
  ["highlightDraftId", "draft"], "preset", "from",
  "to", ["yearMode", "year"],
  // FIX-14 Part 5: the records that open inside a tab: an event, a
  // campaign, a fund, a volunteer. The tab reads its own key on mount
  // (urlParam below), so a fresh tab opens on that record.
  ["eventId", "event"], ["campaignId", "campaign"], ["fundId", "fund"],
  ["volunteerId", "volunteer"],
  // FIX-15 Part 5: a volunteer shift's "Who is coming" and a volunteer group.
  ["slotId", "slot"], ["groupId", "group"],
  // REPORTS-3: a saved dashboard's filters live in the URL, so a dashboard
  // opens, reloads and shares as the same numbers. from/to/fund/campaign are
  // already here; `owner` is the officer a donor is assigned to.
  "owner",
  // WIRE-1: a Group's "Email this group" opens a new Communication with that
  // group as its audience (/app/communications?audience=<id>).
  ["audienceId", "audience"],
  // SEARCH-2: ⌘K opens the calendar on a meeting's day, and Settings on one import.
  "day", ["importId", "import"], ["surveyId", "survey"],   // SIGNALS-1: a survey's answers
  // FIX-39: "Edit in editor" opens one email template, and `back` is the
  // screen it came from, so the editor's Back returns there.
  ["templateId", "template"], "back",
  // COMMS-4: a starter to open in the email editor, the giving page a look is for, and the chip on Everything.
  ["startKey", "start"], "page", "kind",
  "deposit",   // FIX-108: Finance's Post to the books, open at one deposit
].map(k => (Array.isArray(k) ? k : [k, k]));

export function donorHref(id) {
  return "/donors/" + encodeURIComponent(id);
}

// The donor list's own state: search, filters and the selected view. The
// same names are read back by Donors.jsx on mount (donorsListState below).
export const DONOR_LIST_KEYS = [
  ["view", "view"], ["search", "q"], ["stage", "stage"], ["owner", "owner"],
  ["designation", "designation"], ["noMeeting", "nomeeting"],
  ["nmOwner", "nm_owner"], ["nmMin", "nm_min"],
  // FIX-14 Part 5: the order the list is in (name, last_gift_date,
  // total_giving; the server's DONOR_SORTS), and a household: the list of
  // its members is the household's page.
  ["sort", "sort"], ["household", "household"],
  // ENGAGE-1: the "Warm but not asked this year" panel is open.
  ["warmUnasked", "warm"],
  // IMPORT-6: Everyone, Donors or Contacts, and the people one import brought in.
  ["people", "people"], ["fromImport", "import"],
  // SENDS-3 item 4: the people one Atlas answer found (its Open list).
  ["fromAtlas", "atlas"],
  // LIST-2: every filter she set is in the address, so a reload and Back keep
  // it: the tag or closeness choice, the sort's direction, and the chips (the
  // `where` JSON the server runs).
  ["status", "tag"], ["dir", "dir"], ["where", "where"],
  // LIST-6: the saved view the list was opened on; coming back with it in the address applies it.
  ["savedView", "sv"],
];

export function donorsListHref(state) {
  const qs = new URLSearchParams();
  for (const [k, q] of DONOR_LIST_KEYS) {
    const v = state && state[k];
    if (v === true) qs.set(q, "1");
    else if (v != null && v !== "" && v !== false && !(k === "view" && v === "directory")) qs.set(q, String(v));
  }
  const s = qs.toString();
  return "/donors" + (s ? "?" + s : "");
}

export function donorsListState(search) {
  const qs = new URLSearchParams(search || "");
  const out = {};
  for (const [k, q] of DONOR_LIST_KEYS) {
    if (!qs.has(q)) continue;
    out[k] = k === "noMeeting" || k === "warmUnasked" ? qs.get(q) === "1" : qs.get(q);
  }
  return out;
}

// A gift has no page of its own: it lives on the donor who gave it. The
// anchor names the gift, so the link is that gift's and not just the donor's.
export function giftHref(donorId, giftId) {
  return donorHref(donorId) + (giftId ? "#gift-" + encodeURIComponent(giftId) : "");
}

// The household's page: the Donors list, narrowed to its members.
export function householdHref(id) {
  return donorsListHref({ household: id });
}

// A query value, but only while the address bar is on that tab (/app/:tab),
// so a record id meant for one tab is never read by another.
export function urlParam(tab, key) {
  if (typeof window === "undefined") return null;
  if (window.location.pathname.replace(/\/+$/, "") !== "/app/" + tab) return null;
  return new URLSearchParams(window.location.search).get(key);
}

// …and out of the address once it has been used, so a reload doesn't bring it back (FIX-154: a campaign's group).
export function dropUrlParam(tab, key) {
  if (urlParam(tab, key) == null) return;
  const u = new URL(window.location.href);
  u.searchParams.delete(key);
  window.history.replaceState(window.history.state, "", u.pathname + u.search + u.hash);
}

export function tabHref(tab, opts) {
  const o = opts || {};
  if (tab === "dashboard") return "/dashboard";
  // FIX-25: Auctions, Peer-to-peer and Memberships are rail entries for a
  // part of Fundraising, so their link is that part's own URL.
  if (FR_PART_TABS[tab]) return tabHref("fundraising", { ...o, frSection: FR_PART_TABS[tab] });
  if (tab === "donors") {
    // SEARCH-2: `anchor` names one row on the profile (gift-, pledge-, plan-,
    // item-<id>, or "gifts" for the Gifts tab), the way giftHref always has.
    if (o.selectDonorId) return donorHref(o.selectDonorId)
      + (o.openConversation ? "?conversation=1" : o.openCompose ? "?compose=1" : o.openBrief ? "?brief=1" : "")
      + (o.anchor ? "#" + encodeURIComponent(o.anchor) : "");
    return donorsListHref({ ...o, stage: o.stageFilter });   // DONOR_LIST_KEYS says which of them an address carries
  }
  const qs = new URLSearchParams();
  for (const [k, q] of QUERY_KEYS) if (o[k] != null && o[k] !== "") qs.set(q, String(o[k]));
  const s = qs.toString();
  return "/app/" + encodeURIComponent(tab) + (s ? "?" + s : "");
}

// The inverse: a location -> { tab, opts }, or null when the path is not an
// app path. Old links (/dashboard?report=, ?fr=, ?tab=settings&sub=) keep
// working and are reported as `legacy` so App can replace them.
export function parseAppUrl(pathname, search, hash) {
  const qs = new URLSearchParams(search || "");
  // FIX-13 Part 5: a #anchor (?sub=integrations#api) rides along as the
  // Settings focus, so the one Connections page opens on that card.
  const anchor = decodeURIComponent((hash || "").replace(/^#/, "")) || null;
  const path = (pathname || "").replace(/\/+$/, "") || "/";
  const donor = path.match(/^\/donors\/([^/]+)$/);
  if (donor) {
    const opts = { selectDonorId: decodeURIComponent(donor[1]) };
    if (qs.get("conversation") === "1") opts.openConversation = true;
    if (qs.get("compose") === "1") opts.openCompose = true;   // FIX-60: Home's Draft
    if (qs.get("brief") === "1") opts.openBrief = true;
    return { tab: "donors", opts };
  }
  if (path === "/donors") {
    const st = donorsListState(search);
    // ONBOARD-5: the setup page's "Upload a file" opens the guided import here.
    return { tab: "donors", opts: { view: st.view, stageFilter: st.stage, ...(qs.get("import") === "1" ? { openImport: true } : {}) } };
  }
  // EVENTS-4 item 5: /app/events/<id>, the address people type and paste, is
  // the event (it fell through to Home). It canonicalises to /app/events?event=<id>.
  const eventPath = path.match(/^\/app\/events\/([^/]+)$/);
  if (eventPath) return { tab: "events", opts: { eventId: decodeURIComponent(eventPath[1]) }, legacy: true };
  // TRUST-3 item 1: /app/billing (and /app/plan) are the addresses people type for Billing, which is a
  // Settings section, not a tab. As a tab they drew the rail and nothing else, for every role.
  // NUMBERS-13 item 6: /app/connections, /app/data-health and /app/datahealth are the same kind of
  // address (tabRegistry ADDRESS_ALIASES), and a word that names no screen lands on Home, never blank.
  const tabMatch = path.match(/^\/app\/([^/]+)$/);
  if (tabMatch) {
    const word = decodeURIComponent(tabMatch[1]);
    // COMMS-4: Public pages is part of Communications; its old addresses keep the view and the page they named.
    if (word === "publicpages") return { tab: "communications", opts: fromPublicPages(Object.fromEntries(qs)), legacy: true };
    const alias = Object.prototype.hasOwnProperty.call(ADDRESS_ALIASES, word) ? ADDRESS_ALIASES[word] : null;
    if (alias) return { tab: alias.tab, opts: { ...alias.opts, ...(anchor ? { focus: anchor } : {}) }, legacy: true };
    if (!knownTabId(word)) return { tab: "dashboard", opts: {}, legacy: true, unknown: word };
    const opts = {};
    for (const [k, q] of QUERY_KEYS) if (qs.get(q) != null) opts[k] = qs.get(q);
    if (anchor && opts.focus == null) opts.focus = anchor;
    // FIX-74 item 1 (HUB-1-F3): Communications' tabs carried over the Public pages word for them,
    // so /app/communications?view=templates (or brand) is that tab, and the address is replaced by its own.
    if (word === "communications" && !opts.subtab && /^(made|templates|sending|brand)$/.test(qs.get("view") || "")) {
      const { agentView, ...rest } = opts;
      return { tab: word, opts: { ...rest, subtab: agentView }, legacy: true };
    }
    // FIX-79: Fundraising's parts were once ?subtab= (…/fundraising?subtab=majorgifts); it is ?fr= now.
    if (word === "fundraising" && opts.subtab && !opts.frSection) {
      const { subtab, ...rest } = opts;
      return { tab: word, opts: { ...rest, frSection: subtab }, legacy: true };
    }
    return { tab: word, opts };
  }
  if (path === "/dashboard") {
    if (qs.get("report")) return { tab: "reports", opts: { savedReport: qs.get("report") }, legacy: true };
    if (qs.get("fr")) return qs.get("fr") === "pipeline"
      ? { tab: "pipeline", opts: {}, legacy: true }
      : { tab: "fundraising", opts: { frSection: qs.get("fr") }, legacy: true };
    // FIX-79: the oldest Fundraising addresses, /dashboard?tab=fundraising&subtab=majorgifts.
    if (qs.get("tab") === "fundraising") return { tab: "fundraising", opts: qs.get("subtab") ? { frSection: qs.get("subtab") } : {}, legacy: true };
    if (qs.get("tab") === "settings") return { tab: "settings", opts: { section: qs.get("sub") || "connections", focus: anchor || qs.get("focus") || null }, legacy: true };
    return { tab: "dashboard", opts: {} };
  }
  return null;
}

// Only a plain left click with no modifier is the app's to handle. Anything
// else (Cmd, Ctrl, Shift, Alt, the middle button) belongs to the browser.
export function isPlainLeftClick(e) {
  return !!e && (e.button === 0 || e.button == null) && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

// A whole-row click handler for rows whose name carries the real link: a
// plain click opens in place, Cmd/Ctrl/Shift-click opens the same URL in a
// new tab or window, so the row and its link never disagree.
export function rowClick(href, open) {
  return (e) => {
    if (!isPlainLeftClick(e)) {
      if (e && (e.metaKey || e.ctrlKey || e.shiftKey)) { e.preventDefault(); window.open(href, "_blank", "noopener"); }
      return;
    }
    open(e);
  };
}

// safeNext lives in its own file so the entry chunk (main.jsx) needs nothing else from here.
export { safeNext } from "./safeNext.js";

// FIX-39 · EDIT IN EDITOR. A `back` is only ever a path inside this app: it
// starts with one "/" (never "//", which is another host) and carries no
// scheme. Anything else is ignored and the editor's Back does what it did.
export function safeBack(v) {
  const s = String(v || "");
  return /^\/(?!\/)[^\s\\]*$/.test(s) && !/^\/[a-z]+:/i.test(s) ? s : null;
}
export function hereForBack() {
  return typeof window === "undefined" ? "/dashboard" : window.location.pathname + window.location.search;
}
// The email editor on one template, with a Back to where you are now.
export function editTemplateHref(templateId, back = hereForBack()) {
  return tabHref("communications", { subtab: "templates", templateId, back });
}
// The shared page editor (VOL-PAGE-1, GIVE-EDIT-1) on one page or the org form.
export function editPageHref(query, back = hereForBack()) {
  return `/portal-editor?${query}&back=${encodeURIComponent(back)}`;
}
