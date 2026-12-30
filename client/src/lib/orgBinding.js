// client/src/lib/orgBinding.js · HARDEN-1 item 1. EACH TAB IS BOUND TO THE ORG IT WAS RENDERED FOR.
//
// The session token lives in localStorage, which every Steward tab shares.
// Signing in to another org in one tab used to move every tab with it,
// silently: a page still painted for Steward LLC sent its next write with the
// new org's token (on 27 Oct an import committed into CREO Arts (Demo)).
//
// Three rules, one file:
//   1. The page's org is fixed per tab: what this tab's AuthProvider holds,
//      set at render and at a sign-in IN THIS TAB. Another tab never moves it.
//   2. Every authenticated call to the API carries it (`X-Steward-Org`). The
//      server refuses a write, or a read (FLOWS-20), whose page org is not the
//      session's (409 org_changed, middleware/orgBound.js). The header is added in one place,
//      a wrapper on fetch, so apiFetch and every hand-rolled fetch that sends
//      the bearer token are covered alike.
//   3. Tabs tell each other. A sign-in announces its org on a BroadcastChannel
//      (the `storage` event on npe_org is the fallback); any other tab bound to
//      a different org shows a banner and refuses writes until reloaded.
//   4. FRESH-3 item 4: a tab also names its person (`X-Steward-User`). When the
//      other tab's change was the SAME person switching org, this tab may stay:
//      the server runs its requests in this tab's org while she is a member
//      there (server/auth/tabOrg.js), so nobody is signed out and nothing moves.
//   5. FIX-288: when the person signed in is somebody else, whatever the organization, the tab says who, and only Reload
//      goes on. The server refuses it too. The message goes by itself if the tab's own person signs in again.

import { bindTab, takeShared } from "./tabSelf.js";   // FIX-286

const CHANNEL = "steward-org";
const SEEN_KEY = "steward_orgs_seen";
const ORG_HEADER = "X-Steward-Org";
const USER_HEADER = "X-Steward-User";   // FRESH-3 item 4
const PASS_PATHS = ["/auth/logout", "/auth/login"];
const SWITCH_PATH = "/auth/switch-org";   // FIX-286: choosing an organization answers the message, so the message never stops it
const READ_PASS = /^\/(me|me\/orgs|health|auth\/.*|support-session\/.*)$/;   // FLOWS-20: how a tab learns its org

let pageOrg = null;      // { id, name } — the org this tab's page is for
let pageUser = null;     // FRESH-3: the person this tab's page is for (an id)
let changed = null;      // { message, canStay } once the tab knows it is out of date
let stayed = new Set();  // FRESH-3: orgs another tab moved to that this tab chose to stay out of
const listeners = new Set();
let channel = null;
let installed = false;

const notify = () => { for (const fn of listeners) { try { fn(changed); } catch { /* a listener's own bug */ } } };

export const pageOrgId = () => (pageOrg ? pageOrg.id : null);
export const pageOrgName = () => (pageOrg ? pageOrg.name : null);
export const orgChanged = () => changed;
export function subscribeOrgChanged(fn) { listeners.add(fn); return () => listeners.delete(fn); }

function markChanged(message, canStay = false, person = false) {
  if (changed && changed.message === message) return;
  changed = { message, canStay, person };
  notify();
}
function clearChanged() { if (changed) { changed = null; notify(); } }

// FIX-288: who the browser says is signed in now.
const shared = k => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } };
const somebodyElse = name => markChanged(`${name || "Somebody else"} is now signed in to Steward in this browser. Reload to continue${name ? " as " + name : ""}.`, false, true);
function look(u = shared("npe_user")) {
  if (!pageOrg || !pageUser || !u || !u.id) return;
  if (String(u.id) !== pageUser) return somebodyElse(u.name);
  if (changed && changed.person) { const o = shared("npe_org"); heard(o && o.id, o && o.name, u.id); }
}
// FRESH-3 item 4: "Stay here". The banner goes, writes go out again, and the
// server keeps answering in this tab's org (the person and the org ride on
// every request). If the server can't (she left that org), it says 409 again.
export function stayHere() {
  if (!changed || !changed.canStay) return;
  if (changed.orgId) stayed.add(changed.orgId);
  changed = null;
  notify();
}
export function reportOrgChanged(message, person = false, sent = null) {
  // A refusal that was on its way while the tab's own person signed in again is old news; and who is here outranks where.
  if (person) { if (!sent || sent === "Bearer " + localStorage.getItem("npe_token") || String((shared("npe_user") || {}).id) !== pageUser) markChanged(message, false, true); return; }
  if (changed && changed.person) return;
  markChanged(message || "This page was for another organization. Reload to continue.");
}

function rememberSeen(id) {
  try {
    const seen = JSON.parse(localStorage.getItem(SEEN_KEY) || "[]");
    if (!seen.includes(id)) localStorage.setItem(SEEN_KEY, JSON.stringify([...seen, id].slice(-20)));
  } catch { /* private window */ }
}
// More than one org has been signed in to from this browser: the top bar names
// the org then, so two tabs can be told apart at a glance.
export function orgsSeenCount() {
  try { return JSON.parse(localStorage.getItem(SEEN_KEY) || "[]").length; } catch { return 0; }
}

// Bind this tab to `org`. `announce` is true for a sign-in in this tab: the
// other tabs hear it. A render or a refresh of the same org is not news.
export function setPageOrg(org, { announce = false, user = undefined } = {}) {
  const next = org && org.id ? { id: String(org.id), name: org.name || "" } : null;
  const moved = (next && next.id) !== (pageOrg && pageOrg.id);
  const was = pageUser;
  pageOrg = next;
  if (user !== undefined) pageUser = user && user.id ? String(user.id) : null;
  bindTab(next ? org : null, user);
  if (moved) stayed = new Set();
  if (next) rememberSeen(next.id);
  if (moved || was !== pageUser) clearChanged();
  if (announce && next && channel) { try { channel.postMessage({ orgId: next.id, orgName: next.name, userId: pageUser, userName: user && user.name }); } catch { /* closed */ } }
}

// FRESH-3 item 4: the same person moved org in another tab: she may follow it or
// stay. Someone else signed in, there or here: this tab's page is not theirs, so Reload (FIX-288).
function heard(orgId, orgName, userId, userName) {
  if (!pageOrg || !orgId) return;
  const same = !!pageUser && String(userId) === pageUser;
  if (pageUser && userId && !same) return somebodyElse(userName);
  if (String(orgId) === pageOrg.id) {
    // FIX-286: she is back in this tab's organization, so the message is no longer true.
    if (same) { takeShared(); clearChanged(); }
    return;
  }
  if (same && stayed.has(String(orgId))) { if (changed && changed.person) clearChanged(); return; }
  markChanged(`You switched to ${orgName || "another organization"} in another tab. Reload to ${same ? "follow, or stay here" : "see it"}.`, same);
  if (same) changed.orgId = String(orgId);
}

// The org and the person this tab is for, on a request's headers (FRESH-3).
function tabHeaders(h) {
  if (!h.has(ORG_HEADER)) h.set(ORG_HEADER, pageOrg.id);
  if (pageUser && !h.has(USER_HEADER)) h.set(USER_HEADER, pageUser);
  return h;
}
function isApiWrite(url, method, apiBase) {
  if (method === "GET" || method === "HEAD") return false;
  return typeof url === "string" && !!apiBase && url.startsWith(apiBase);
}
function isApiCall(url, apiBase) {
  return typeof url === "string" && !!apiBase && url.startsWith(apiBase) && !url.startsWith(apiBase + "/api/migc");
}
function hasBearer(h) { return /^Bearer\s/i.test(h.get("Authorization") || ""); }

// Installed once, from main.jsx, before anything renders.
export function installOrgBinding(apiBase) {
  if (installed || typeof window === "undefined" || typeof window.fetch !== "function") return;
  installed = true;
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : (input instanceof URL ? input.href : null);
    const method = String((init && init.method) || "GET").toUpperCase();
    // SECURE-3 Release A: every call to the API lets the browser keep and send
    // the httpOnly session cookie the server now sets beside the token. The
    // token (Bearer) still decides who is asking until Release B; the cookie
    // only starts to count once the API is first-party (api.stewardapp.dev).
    if (isApiCall(url, apiBase) && !(init && init.credentials)) init = { ...(init || {}), credentials: "include" };
    // FLOWS-20: a read names the page's org too (the server answers a stale tab 409 org_changed,
    // never another org's "not found"); only a write is refused here before it leaves.
    const write = isApiWrite(url, method, apiBase);
    if (!pageOrg || !(write || isApiCall(url, apiBase))) return realFetch(input, init);
    const headers = new Headers((init && init.headers) || {});
    if (!hasBearer(headers)) return realFetch(input, init);
    const path = url.slice(apiBase.length).split("?")[0];
    if (PASS_PATHS.includes(path)) return realFetch(input, init);
    // FRESH-3: how a tab learns where it is (/me) names the tab too, so a tab that stayed hears
    // its own org back, never the org another tab moved to. The server never refuses these.
    if (!write && READ_PASS.test(path)) return realFetch(input, { ...init, headers: tabHeaders(headers) });
    // This tab already knows the org moved: the write never leaves the browser.
    if (changed && write && !(changed.canStay && path === SWITCH_PATH)) {
      return new Response(JSON.stringify({ error: "org_changed", code: "org_changed", message: changed.message }),
        { status: 409, headers: { "Content-Type": "application/json" } });
    }
    tabHeaders(headers);
    const res = await realFetch(input, { ...init, headers });
    if (res.status === 409) {
      res.clone().json().then(b => { if (b && b.code === "org_changed") reportOrgChanged(b.message, b.error === "person_changed", headers.get("Authorization")); }).catch(() => {});
    }
    return res;
  };
  try {
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = e => heard(e.data && e.data.orgId, e.data && e.data.orgName, e.data && e.data.userId, e.data && e.data.userName);
  } catch { channel = null; }
  // The fallback, and the belt to the channel's braces: a sign-in elsewhere
  // rewrites npe_org, and every other tab hears the storage event.
  window.addEventListener("storage", e => {
    if (!e.newValue) return;
    if (e.key === "npe_user") { try { look(JSON.parse(e.newValue)); } catch { /* not ours */ } }
    if (e.key !== "npe_org") return;
    const u = shared("npe_user");
    try { const o = JSON.parse(e.newValue); heard(o && o.id, o && o.name, u && u.id, u && u.name); } catch { /* not ours */ }
  });
  // FIX-288: and looked at again, a tab asks.
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") look(); });
  window.addEventListener("pageshow", () => look());
}
