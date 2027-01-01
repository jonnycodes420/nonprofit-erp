import { errorMessage, isProgrammerError } from "./lib/domainError";
import { tabUser } from "./lib/tabSelf";   // FIX-286
import { setOrgTimezone } from "./lib/orgToday";
import { saveDrafts } from "./lib/idleDraft";
import { clearSignedIn } from "./lib/signOutClear";   // SAFE-8 item 5
import { inSupport, leaveSupport } from "./lib/supportSession";   // FIX-57
import { bundlePath } from "./lib/homeReads";   // PERF-2
import { announce, kindsOfWrite, onAnyChange } from "./lib/changes";   // STALE-1: one refresh, everywhere
import { handOver } from "./lib/justMade.js";   // FRESH-6 item 2
import { portfolioBefore, portfolioAfter } from "./lib/portfolioRoutes.js";   // ACCESS-2B
import { abortIfLeaving, untilBack } from "./lib/leaving.js";   // FLAKE-3
import { bodySentence } from "./lib/errorCodes.js";   // FLOWS-16 item 6
import { tabWasSignedIn, SIGNED_OUT_ELSEWHERE } from "./lib/signedOutTab.js";   // SAFE-3 item 4
import { formSaved, writeStarted } from "./lib/dirtyGuard";   // NUMBERS-11 item 6; HONEST-6 item 6: only the form that sent it

// GRANTS-1: one adapter for a legacy grant row, used by the first load and by
// the Grants screen when it opens a grant created since (a planned renewal).
export function adaptGrant(g) {
  return {
    id:        g.id,
    funder:    g.funder,
    program:   g.program || "",
    // BUILD-100 Part 1 migrated `grants.amount`/`received` INTEGER →
    // NUMERIC(12,2), and pg serialises NUMERIC as a STRING. Four client sums
    // read these (the Kanban column totals, the pipeline totals, and the
    // summary strip's "In the works" / "Received"), and `0 + "5000.00"`
    // CONCATENATES: two grants summed to "05000.003000.00". parseFloat here
    // fixes all four at the boundary rather than patching each reduce —
    // exactly what BUILD-08 Phase B did to `adaptDonor` when the gift columns
    // made the same move.
    amount:    parseFloat(g.amount) || 0,
    received:  parseFloat(g.received) || 0,
    status:    g.status,
    deadline:  g.deadline || "",
    reportDue: g.report_due || null,
    officer:   g.officer || "",
    notes:     g.notes || "",
    campaignId: g.campaign_id || null,   // attribution FIX — awarded amount counts toward this campaign
    history:   Array.isArray(g.history) ? g.history : JSON.parse(g.history || "[]"),
    funderId:  g.funder_donor_id || null,
    awardPledgeId: g.award_pledge_id || null,   // GRANTS-FIX: the award is recorded
    amountAwarded: parseFloat(g.amount_awarded) || 0,   // TRUTH-3: one award state (shared/grantAwardLine.js)
    description: g.description || "",
    requirements: g.requirements || "",
  };
}

import { API } from "./lib/apiBase";   // SPLIT-6: the address alone, so the giving page needs nothing else here
export { API };

// POOL-2 item 2: one id for this tab, so the bundles one page sends at once share one set of
// connections on the server (requestLimits.sharePlaces), and two people, or two tabs, never do.
const TAB_ID = (globalThis.crypto && crypto.randomUUID) ? crypto.randomUUID() : `t${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;

export const getToken = () => localStorage.getItem("npe_token");

// NUMBERS-8 item 3 (W-1125-Fundraising-02): a request sent with no token (this tab was signed out
// by another tab, or its stored session was cleared) is answered 401 "No token provided". That
// line is the server's, not hers: she reads this one, with the way back. A read never goes out
// without the header when there is a token (tests census every figure-source request).
export const SIGNED_OUT_SENTENCE = "You're signed out in this tab, so Steward can't read this. Sign in again to see it.";
export const authHeaders = () => { const t = getToken(); return t ? { Authorization: `Bearer ${t}` } : {}; };

// ── A 401 ON A REQUEST THAT CARRIED A TOKEN IS AN UNUSABLE TOKEN ──────────
//
// This used to be an ALLOWLIST of three codes, and requireAuth returns SIX:
// `session_revoked`, `user_not_found` and `account_deactivated` were never on
// it. The token was therefore never cleared for any of them, so the app sat on
// a "Failed to connect / Retry" screen where Retry could not possibly work —
// the exact dead end handleAuthFailure exists to prevent. Found live on
// 2026-09-28, showing requireAuth's own `session_revoked` words.
//
// So the rule is inverted, and it cannot rot: if WE sent a token and the
// server answered 401, that token cannot be used, whatever it chose to call
// the reason. A seventh code tomorrow is handled the day it ships.
//
// The codes below no longer decide WHETHER it is an auth failure. They decide
// only the WORDING, and an unknown one falls through to the general sentence.
const AUTH_MESSAGES = {
  token_expired:       "Your session expired, please log in again.",
  no_token:            "Please log in again.",
  account_deactivated: "This account has been removed from the organization. Ask an admin to add you back.",
  user_not_found:      "That account no longer exists. Please log in again.",
  session_idle:        "You were signed out after a while with no activity. Sign in again; anything you were typing is kept.",
  signed_out_elsewhere: "You signed out in another tab. Sign in again to carry on here.",   // SAFE-3 item 4
};
const AUTH_FALLBACK_MESSAGE = "Your session is no longer valid, please log in again.";

// Human, admin-facing copy for a failed billing call (create-checkout /
// create-portal). The server returns TYPED billing-config errors
// (plan_mode_mismatch / plan_not_configured / portal_not_configured) with clean
// messages already — prefer those verbatim; for anything else (incl. a raw
// "Internal server error") show a safe fallback so we never surface a 500 or
// Stripe internals to the user. `err` is what apiFetch throws (has .error/.message/.status).
const BILLING_CONFIG_CODES = ["plan_mode_mismatch", "plan_not_configured", "portal_not_configured"];
export function billingErrorMessage(err, fallback = "Something went wrong with billing. Please try again, or reach out if it keeps happening.") {
  // FIX (2026-09-10) — this is a TYPED mapper over billing's own error codes,
  // which is why it is exempt from the blanket `errorMessage` rewrite: it
  // deliberately never surfaces a raw message it does not recognise. But a
  // ReferenceError in the caller has no billing code and no useful message, and
  // "Something went wrong with billing" would be a claim about Stripe for a bug
  // in us. The one rule holds here too. (client/src/lib/domainError.js)
  if (isProgrammerError(err)) return errorMessage(err, fallback);
  const code = err?.error || "";
  const raw = err?.message || "";
  if (BILLING_CONFIG_CODES.includes(code)) return raw || fallback;
  if (code === "founding_forbidden") return "That plan is assigned privately.";
  if (err?.status === 403 || /admin/i.test(raw)) return "Only an admin can change billing. Ask your workspace admin.";
  if (!raw || /internal server error/i.test(raw)) return fallback;
  return raw;
}

// A present-but-unusable token can never succeed on retry. Clear the stale
// session and send the user to /login with an explanation, instead of leaving
// them on a dead-end "Failed to connect / Retry" screen.
// True from the moment we START sending somebody to /login until the browser
// gets there. A render that happens in between must not paint an outage over
// a navigation that is already on its way — that is what put the dead-end
// screen in front of somebody whose session had simply been revoked.
let _leavingForLogin = false;
export const leavingForLogin = () => _leavingForLogin;

export function handleAuthFailure(code) {
  // SECURE-2 item 7: an idle sign-out keeps what was being typed.
  if (code === "session_idle") saveDrafts();
  // FIX-57: a support session that ended (closed, two hours, or the org
  // turned support access off) goes back to the super-admin's own console.
  if (inSupport() && leaveSupport()) return;
  clearSignedIn({ keepDrafts: code === "session_idle", forgetReads });   // SAFE-8 item 5: nothing of the session stays behind
  const msg = AUTH_MESSAGES[code] || AUTH_FALLBACK_MESSAGE;
  try { sessionStorage.setItem("steward_auth_message", msg); } catch {}
  if (!window.location.pathname.startsWith("/login")) {
    // The flag is set only when a navigation is actually starting. On /login
    // there is nowhere to go, and a flag set there would strand the screen.
    _leavingForLogin = true;
    // FIX-13 Part 6 — come back to this exact page after signing in.
    const here = window.location.pathname + window.location.search + window.location.hash;
    window.location.replace(here && here !== "/" ? "/login?next=" + encodeURIComponent(here) : "/login");
  }
}

// ── FIX-22: THE SAME READ, ASKED TWICE, IS ASKED ONCE ──────────────────────
// A walk of Home, one profile and Reports made ~30 requests a screen, and most
// of the repeats were the same reference reads fired by several components
// (sample-data status 10 times, the officer list 6, custom fields 6). A demo
// at a brisk pace reached the 1,000-request limit in 15 minutes with no
// polling at all. Two rules, both safe:
//   1. Identical GETs IN FLIGHT share one request.
//   2. A short list of reference reads (below) is kept for 60 seconds.
// Any write (a non-GET) empties the cache, so nothing stale survives a change
// made on this screen. Each caller gets its own copy of the answer.
const SHARED_READS = [
  /^\/org\/sample-data-status$/, /^\/portfolio\/officers$/, /^\/custom-fields(\?|$)/, /^\/org\/team$/,
  /^\/me\/nav-layout$/, /^\/billing\/donor-band$/, /^\/status\/summary$/, /^\/changelog\/hidden$/,
  /^\/org\/welcome$/, /^\/billing\/status$/,
  // COUNTS-1: the Tasks badge and Home's rail read one answer; a write forgets it.
  /^\/tasks\/counts\?scope=mine$/,
];
const SHARED_TTL_MS = 60000;
const inFlight = new Map();
const kept = new Map();
// FRESH-2: a read that left before a write and lands after it is never kept: it answers as things
// stood before the write (the officer counts kept that for 60 seconds after + Add).
let writeGen = 0;
const copy = v => (v && typeof v === "object" ? structuredClone(v) : v);
// HARDEN-2: answers asked for before the screen that reads them has mounted
// (prefetch with keep, from lib/bootReads.js). Each is handed over ONCE, if
// asked for within PARKED_TTL_MS: a second reader, or a re-read to refresh,
// gets a fresh answer. A write forgets them like `kept`.
const parked = new Map();
const PARKED_TTL_MS = 30000;
// PERF-4: an answer just handed over from `parked` is shared, for a moment,
// with a second reader of the same path, as an answer still in flight is: a
// profile reads its record, its rail and its journeys from two panels each,
// and the second asked the network again a few milliseconds after the first
// was handed the bundle's answer (a second wave of seven reads before the
// profile was ready). A write forgets it with the rest.
const handed = new Map();
const HANDED_SHARE_MS = 1500;
// HARDEN-2: writes that only record that something was looked at, and change
// no answer any read here is holding, so they forget nothing. Home's cards
// marked seen the moment they drew, and that threw away Home's own reads
// still parked for it, which then went out again. A seen-write whose own read
// is kept or re-read (/org/welcome/seen) is NOT here.
// LOAD-1: a conversation's suggested next steps are a POST only because they
// carry a body; the route reads the note and writes nothing. Opening a profile
// asks for them, and that threw away the profile's own reads still parked.
// COMMS-3: opening a thank-you draft notes that she read it, and nothing on any screen
// changes for it; it threw away and re-read Drafts to review under her click.
const SEEN_ONLY = [/^\/insights\/seen$/, /^\/atlas\/notes\/seen$/, /^\/interactions\/[^/]+\/suggest$/, /^\/thank-yous\/[^/]+\/opened$/];

// ── SCALE-2: A SCREEN'S FIRST READS IN ONE REQUEST ─────────────────────────
// Home opened with 25 requests. prefetch(paths) asks for them in ONE
// (GET /home/bundle) and parks a promise for each path where rule 1 above
// looks, so the component's own apiFetch(path) is handed the bundle's answer
// instead of making its own trip. Nothing in the component changes. A path
// the bundle could not answer (any status but 200) is fetched on its own, so
// an error reaches the caller exactly as it did before.
//
// HARDEN-2: `keep` parks each answer for the screen that has not mounted yet
// (see `parked` above), and the bundle's own answer is returned so the caller
// can read one of them (Home's scope) without taking it from the screen.
const EARLY_TTL_MS = 30000;
function takeEarly(url) {
  const e = typeof window !== "undefined" ? window.__stewardEarly : null;
  if (!e || !e.reads || !e.reads[url] || Date.now() - e.at > EARLY_TTL_MS) return null;
  const p = e.reads[url];
  delete e.reads[url];
  return p;
}
// LOAD-1: `bundle` names the request that answers them (a profile's is
// /donors/:id/bundle, lib/profileReads.js), and `after` holds it back until
// that promise settles, so a profile's second request starts once its first
// has answered and the two never queue against each other.
export function prefetch(paths, { keep = false, bundle: bundleUrl = bundlePath, after = null } = {}) {
  const token = getToken();
  if (!token) return Promise.resolve(null);
  const have = p => {
    const key = token + " " + p;
    const hit = kept.get(key), held = parked.get(key);
    return inFlight.has(key) || (hit && Date.now() - hit.at < SHARED_TTL_MS) || (held && Date.now() - held.at < PARKED_TTL_MS);
  };
  // PERF-2: a {scope} read is had when it is in flight, or its answer is parked under either scope.
  const want = [...new Set(paths)].filter(p => !have(p) && !(p.includes("{scope}") && ["mine", "all"].some(s => have(p.split("{scope}").join(s)))));
  if (!want.length) return Promise.resolve(null);
  const url = bundleUrl(want);
  // PERF-2: app.html's preloader asks for the boot's bundles the moment the
  // page arrives (scripts/prerender.mjs), before this code has downloaded. Its
  // answer is taken once, for the same address; when it did not answer, the
  // bundle is asked for here as it always was.
  const early = takeEarly(url);
  const ask = () => (early ? early.then(b => b || apiFetchNow(url)) : apiFetchNow(url));
  const bundle = (after ? Promise.resolve(after).catch(() => null).then(ask) : ask()).catch(() => null);
  // PERF-2: a read written with {scope} comes back under the path the server
  // resolved it to (routes/homeBundle.js), so it is parked under that path for
  // Home, and only when it answered; otherwise Home asks for it as it always did.
  const scoped = want.filter(p => p.includes("{scope}"));
  if (scoped.length) {
    const landed = bundle.then(b => {
      for (const [p, r] of Object.entries(b || {})) if (!want.includes(p) && r && r.status === 200 && "body" in r) parked.set(token + " " + p, { at: Date.now(), value: r.body });
    }).catch(() => {});
    for (const p of scoped) { const key = token + " " + p; inFlight.set(key, landed.finally(() => inFlight.delete(key))); }
  }
  const gen = writeGen;   // FRESH-2: an answer that lands after a write is handed over, never kept
  for (const p of want) {
    if (scoped.includes(p)) continue;
    const key = token + " " + p;
    inFlight.set(key, bundle
      .then(b => (b && b[p] && b[p].status === 200 && "body" in b[p]) ? b[p].body : apiFetchNow(p))
      .then(v => {
        if (gen !== writeGen) return v;
        if (SHARED_READS.some(r => r.test(p))) kept.set(key, { at: Date.now(), value: v });
        else if (keep) parked.set(key, { at: Date.now(), value: v });
        return v;
      })
      .finally(() => inFlight.delete(key)));
    inFlight.get(key).catch(() => {});   // the screen reads the error when it asks
  }
  return bundle;
}

// FIX-68 item 5: reads a screen is sure to ask for, sent while its code is still
// downloading and parked for it (the page editor, which has no bundle of its own).
export function headStart(paths) {
  const token = getToken(), gen = writeGen;
  if (token) for (const p of paths) {
    const key = token + " " + p;
    if (inFlight.has(key)) continue;
    inFlight.set(key, apiFetchNow(p).then(v => { if (gen === writeGen) parked.set(key, { at: Date.now(), value: v }); return v; }).finally(() => inFlight.delete(key)));
    inFlight.get(key).catch(() => {});   // the screen reads the error when it asks
  }
}

// FIX-46 · A WRITE FORGETS EVERY LIST HELD FOR THE SESSION. lib/people.js
// keeps the whole-org list (Team, Re-engage, the map) once per session, and
// only a write inside Donors cleared it, so a check confirmed in Fundraising
// left Re-engage saying "$0, no gift on file" while the profile, which reads
// the server, said $1,500. Anything that holds a list registers here.
const writeHooks = new Set();
export function onWrite(fn) { writeHooks.add(fn); return () => writeHooks.delete(fn); }
// COUNTS-1: each hook is told which write ({ path, method, phase: "before" | "after" }),
// so a screen can re-read only for the writes that touch what it shows.
const forgetLists = (w) => { for (const fn of writeHooks) { try { fn(w || {}); } catch { /* one list's hook never stops a write */ } } };

// STALE-1: a change this screen did not make (Atlas or Tell Steward's told(),
// the worker's marks on the bell's read) forgets what is held exactly as a
// write does, so the views that re-read for it are not handed the old answer
// (the Tasks badge's kept count did that for 60 seconds after Atlas added one).
// SAFE-8 item 5: sign-out forgets every read this page kept.
export function forgetReads() { writeGen++; kept.clear(); parked.clear(); handed.clear(); inFlight.clear(); }
onAnyChange(c => { if (c.source !== "write") { writeGen++; kept.clear(); parked.clear(); handed.clear(); inFlight.clear(); forgetLists({ path: null, method: "TOLD", phase: "after" }); } });   // STALE-2: and the answer just handed over (a re-read inside 1.5 s was given it back); FIX-90: nor the answer to a read that left before the change

// HOME-7: a write that changes nothing any screen shows (its answer says X-Steward-Changed: none),
// sent without forgetting the answers the boot parked: keeping this week's five on Home's first
// open made Home ask for every one of its bundled reads again (page-budget, perf-app).
export function apiWriteQuiet(path, body = {}) {
  return apiFetchNow(path, { method: "POST", body: JSON.stringify(body) });
}

export async function apiFetch(path, options = {}) {
  const method = String(options.method || "GET").toUpperCase();
  // ACCESS-1: a viewer's write never leaves the browser; it is answered here
  // with the server's own sentence (the server refuses it too).
  // Loaded only for a viewer's write, so Home's first download doesn't carry it.
  if (method !== "GET" && tabUser().role === "viewer") {
    const viewOnly = (await import("./lib/viewOnly.js")).viewOnlyRefusal(method, path);
    if (viewOnly) throw viewOnly;
  }
  // FIX-25: a write also forgets the reads in flight. A read asked for after a
  // write must not be handed the answer to a read that left before it, or a
  // list re-read after "Approve all" comes back as it was before the approval.
  // FIX-46: and the lists held for the session, before and after the write.
  if (method !== "GET" && SEEN_ONLY.some(r => r.test(path))) return apiFetchNow(path, options);
  // STALE-1: and once it has landed, it says what it touched (lib/changes.js),
  // so every view on screen that shows one of those kinds re-reads it.
  if (method !== "GET") {
    writeGen++; kept.clear(); parked.clear(); handed.clear(); inFlight.clear(); forgetLists({ path, method, phase: "before" });
    // STALE-2 (W-1107-Finance-04X): and again when it lands. A read that left
    // while the write was on its way (the profile re-reading on a told(), the
    // bell's poll) was answered as things stood before it, and a reader that
    // asked after the write was handed that answer: the profile's Lifetime
    // kept the old figure until a reload.
    const after = () => { writeGen++; kept.clear(); parked.clear(); handed.clear(); inFlight.clear(); forgetLists({ path, method, phase: "after" }); };
    const meta = {};   // LIVE-2: the server's X-Steward-Changed, read by apiFetchNow
    if (options.answer === "response") meta.raw = true;   // FRESH-5: apiWriteFile, a write whose answer is a file
    const sentFrom = writeStarted();   // HONEST-6 item 6: the form whose press sent this write, if any
    return apiFetchNow(path, options, 0, meta).then(v => {
      after();
      formSaved(sentFrom);   // NUMBERS-11 item 6: a write that landed is its form's save; HONEST-6: only its own form's
      const w = kindsOfWrite(path, method, options.body, meta.changed);
      handOver(path, method, v);   // FRESH-6 item 2: a created row reaches the lists that show it at once
      announce(w);
      // LAG-1: what the worker does next reaches the screen as it lands. Loaded on
      // the first write, so Home's first download does not carry it (perf-app's budget).
      import("./lib/catchUp.js").then(m => m.followWorker(apiFetchNow, w.kinds)).catch(() => {});
      return v;
    }, e => { after(); throw e; });
  }
  if (options.body || options.signal || options.quiet) return apiFetchNow(path, options);
  const key = getToken() + " " + path;
  const hit = kept.get(key);
  if (hit && Date.now() - hit.at < SHARED_TTL_MS) return copy(hit.value);
  const held = parked.get(key);
  if (held) { parked.delete(key); if (Date.now() - held.at < PARKED_TTL_MS) { handed.set(key, { at: Date.now(), value: held.value }); return copy(held.value); } }
  const just = handed.get(key);
  if (just) { if (Date.now() - just.at < HANDED_SHARE_MS) return copy(just.value); handed.delete(key); }
  if (!inFlight.has(key)) {
    const gen = writeGen;
    inFlight.set(key, apiFetchNow(path, options)
      .then(v => { if (gen === writeGen && SHARED_READS.some(r => r.test(path))) kept.set(key, { at: Date.now(), value: v }); return v; })
      .finally(() => inFlight.delete(key)));
  }
  return copy(await inFlight.get(key));
}

// FIX-90: a suite makes a change exactly as a screen does (the header, the announcement and the follow of the worker),
// then reads the screen and what a reload would show (tests/lib/screenAsReloaded.js). Only where a test turned it on.
if (typeof window !== "undefined") {
  try { if (window.localStorage.getItem("steward_test_hooks") === "1") window.__stewardFetch = apiFetch; } catch { /* storage blocked */ }
}

// PERF-3: the answer to a GET the boot has already parked, handed over now
// instead of a turn later, so a screen whose read is in draws its first frame
// with it (Home's deck drew "Reading your donors…" for a frame, then pushed
// the Thread down). Taken once, as apiFetch takes it; undefined when not in.
export function takeParked(path) {
  const key = getToken() + " " + path;
  const held = parked.get(key);
  if (!held) return undefined;
  parked.delete(key);
  if (Date.now() - held.at >= PARKED_TTL_MS) return undefined;
  handed.set(key, { at: Date.now(), value: held.value });
  return copy(held.value);
}

// PERF-3: settles when a read already asked for is in (taking nothing), or at
// once when none is in flight.
export function landed(path) {
  const p = inFlight.get(getToken() + " " + path);
  return p ? p.then(() => {}, () => {}) : Promise.resolve();
}

const retriesOnRead = (method) => { const m = String(method || "GET").toUpperCase(); return m === "GET" || m === "HEAD"; };
async function apiFetchNow(path, options = {}, busyTries = 0, meta = null, tokenRetried = false) {
  const away = retriesOnRead(options.method) && untilBack();   // FIX-61: a page she has left asks for nothing more
  if (away) await away;
  const token = getToken();
  // ACCESS-2B: someone who sees only their own people asks only their open
  // routes; a closed one is answered here and never sent (lib/portfolioRoutes.js).
  const pf = await portfolioBefore(String(options.method || "GET").toUpperCase(), path, API, token);
  if (pf && pf.refuse) throw pf.refuse;
  if (pf && pf.empty) return {};
  if (pf && pf.path) path = pf.path;
  const res = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "X-Steward-Tab": TAB_ID,
      ...(token && { Authorization: `Bearer ${token}` }),
      ...options.headers,
    },
  }).catch(e => {
    const out = abortIfLeaving(e);   // FLAKE-3: cut off by leaving the page is an AbortError
    // POOL-2 item 4: a read that never reached Steward (not one the page or its caller let go) says so on the page.
    if (out && out.name !== "AbortError" && !options.quiet && !(options.signal && options.signal.aborted) && retriesOnRead(options.method)) import("./lib/busyPage.js").then(m => m.noteBusy(path, "unreachable")).catch(() => {});
    throw out;
  });
  portfolioAfter(res);   // ACCESS-2B
  if (meta) meta.changed = res.headers.get("X-Steward-Changed");   // LIVE-2: what the write changed, by topic
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    // A switch in another tab signs the old session out before that tab has its answer: the new token can be a moment away.
    if (res.status === 401 && token && !tokenRetried && err.error === "session_revoked") for (let i = 0; i < 20 && getToken() === token; i++) await new Promise(r => setTimeout(r, 100));
    // WE SENT A TOKEN AND GOT A 401. Whatever the server called it, this token
    // cannot be used, and no amount of retrying will change that.
    if (res.status === 401 && token) {
      // FRESH-3 item 4: another tab replaced the session while this request was out (a sign-in or
      // an org switch signs the old one out). The old token is dead, not her: ask once more with
      // the one the browser holds now, and never clear the other tab's fresh session.
      const held = getToken();
      if (held && held !== token && !tokenRetried) return apiFetchNow(path, options, busyTries, meta, true);
      handleAuthFailure(err.error);
      // `authHandled` tells a caller's catch that somebody is already being
      // sent to /login, so it must not render this as an outage.
      const said = bodySentence(err);
      throw Object.assign(new Error(said), { status: 401, authHandled: true, ...err, message: said });
    }
    // SAFE-3 item 4: a signed-in tab whose token another tab took away goes to the login page, its
    // address kept as `next`, never to an empty list (lib/signedOutTab.js).
    if (res.status === 401 && !token && tabWasSignedIn()) {
      handleAuthFailure(SIGNED_OUT_ELSEWHERE);
      throw Object.assign(new Error(SIGNED_OUT_SENTENCE), { status: 401, authHandled: true, signedOut: true });
    }
    if (res.status === 401 && !token) throw Object.assign(new Error(SIGNED_OUT_SENTENCE), { status: 401, signedOut: true, error: err.error, message: SIGNED_OUT_SENTENCE });
    // SCALE-6 item 2: "Steward is busy, try again." A read asks once more, a second later (lib/busyRetry.js).
    // Loaded only when a busy answer comes, so Home's first download doesn't carry it (perf-app's budget).
    if (busyTries === 0 && res.status === 503 && err && err.code === "busy") {
      const B = await import("./lib/busyRetry.js");
      if (B.isBusyAnswer(res.status, err) && B.retriesOnBusy(options.method)) { await B.waitBeforeRetry(); return apiFetchNow(path, options, 1, meta, tokenRetried); }
    }
    // FIX-242: `quiet` is a read a form asks for itself: its own line says what happened, and the page stays.
    // POOL-2 item 4: busy again after its one retry: the page says "Steward is busy", never an empty list (lib/busyPage.js).
    if (busyTries === 1 && res.status === 503 && err && err.code === "busy" && !options.quiet && retriesOnRead(options.method)) import("./lib/busyPage.js").then(m => m.noteBusy(path, "busy")).catch(() => {});
    // FLOWS-16 item 6: the route's sentence, never a bare code ("nothing_to_publish"). The code stays on e.error.
    const said = bodySentence(err);
    throw Object.assign(new Error(said), { status: res.status, ...err, message: said });
  }
  if (meta && meta.raw) return res;   // FRESH-5: apiWriteFile reads the bytes itself
  return res.json().catch(e => { throw abortIfLeaving(e); });   // FLAKE-3, and the body: cut off after its headers is the same leaving (lag1 §A)
}

// FRESH-5 item 2 · A WRITE WHOSE ANSWER IS A FILE GOES THROUGH HERE TOO. Printed letters, the
// letters' PDFs and the screening file were POSTed with a bare fetch(), so the write announced
// nothing and every screen showing what it stamped (the gifts marked printed, their thank-yous)
// waited for a reload. This is apiFetch's write path, answered with the Response (status checked,
// errors thrown with the route's sentence) so the caller reads .blob() and its headers.
// scripts/ci/raw-write-scan.js fails on a fetch() with a non-GET method anywhere else.
export function apiWriteFile(path, options = {}) {
  return apiFetch(path, { method: "POST", ...options, answer: "response" });
}

export async function streamAI(systemPrompt, userMessage, onChunk) {
  const token = getToken();
  const res = await fetch(`${API}/ai/stream`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify({ systemPrompt, userMessage }),
  });
  if (!res.ok) {
    // Same rule as apiFetch: a token we sent, refused with a 401, is a token
    // that cannot be used.
    if (res.status === 401 && token) {
      const err = await res.json().catch(() => ({}));
      handleAuthFailure(err.error);
    }
    // FIX-10 D — THE STATUS CODE NEVER REACHES A CUSTOMER. This threw
    // "Stream failed: 503", and every caller's catch quotes e.message, so the
    // donor profile's Suggested panel printed an HTTP code at her. The code is
    // in the console for a developer, and `aiUnavailable` lets a caller show
    // its own sentence with a retry rather than parse this one.
    // `warn`, not `error`: drafting being off on a deployment is an expected
    // condition (the ANTHROPIC_API_KEY gate), and the browser walk's
    // console-error gate must stay a guard against real bugs. The status is
    // still here for a developer.
    console.warn(`[ai] /ai/stream answered ${res.status}`);
    // FIX-12 Part 3: the org's own AI switch says so in its own words.
    // FIX-319: every `ai_off` answer (the switch, the daily budget) carries the server's own sentence; say that one.
    const body = await res.json().catch(() => ({}));
    const why = body.code === "ai_off" && String(body.message || body.error || "").trim().replace(/([^.!?])$/, "$1.");
    throw Object.assign(new Error(why || "Steward couldn't reach drafting just now."),
      { status: res.status, aiUnavailable: true, aiOff: !!why });
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let full = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    for (const line of dec.decode(value).split("\n")) {
      if (!line.startsWith("data: ")) continue;
      const payload = line.slice(6);
      if (payload === "[DONE]") return full;
      try {
        const j = JSON.parse(payload);
        if (j.text) { full += j.text; onChunk(full); }
        if (j.error) throw new Error(j.error);
      } catch {}
    }
  }
  return full;
}

// ── Data adapter: API shapes → component shapes ────────────────────────────
// Single-donor mapping, exported so any call site that receives a raw donor
// row back from an API response (e.g. Donors.jsx's EditDonorModal save
// handler) can re-adapt it the same way adaptData() below does, rather than
// hand-duplicating a second, shorter field list that silently drifts out of
// sync — that drift previously dropped assignedTo/assignedToName (among
// other fields) from local state after every donor edit, even though the
// database itself was never affected.
export function adaptDonor(d) {
  return {
    id:             d.id,
    // ENGAGE-1 — the stored scores, when the list read carried them.
    engagement:     d.engagement_score == null ? null : Number(d.engagement_score),
    engagementBand: d.engagement_band || null,
    // PARITY-1 — the closeness word (Close, Warm, On track, Cooling, New), the band in words.
    closeness: d.closeness || null,
    generosity:     d.generosity_score == null ? null : Number(d.generosity_score),
    generosityParts: Array.isArray(d.generosity_parts) ? d.generosity_parts : null,   // LIST-6: the stored parts, for the hover
    name:           d.name,
    email:          d.email || "",
    phone:          d.phone || "",
    // parseFloat: these are NUMERIC since the cover-fees migration, and pg
    // serializes numerics as strings — "51.81" would concatenate in sums.
    total:          parseFloat(d.total_giving) || 0,
    // BUILD-79 Part 4 — a donor with no gift on file has lastGift null,
    // rendered "no gift on file". The old || today here told the whole client
    // that 1,111 giftless imports gave TODAY (the "Sep 2026" column, the
    // 35-score, un-drifting every surface). Read paths default to nothing.
    lastGift:       d.last_gift_date || null,
    // FIX-60 — a pledge keeps them off Lapsed (lapseRule.js pledgeHold).
    pledgeHold:     !!d.pledge_hold,
    // POLISH-4 — on Re-engage, by the one rule (shared/numbers/lapse.js reengageSql).
    reengage:       !!d.reengage,
    lastYearGiving: Number(d.last_year_giving) || 0,   // TRUTH-4: at risk, shared/numbers/atRisk.js
    lost:           !!d.lost,   // COUNTS-1: on Re-engage's Lost & Found (lapse.js lostSql)
    matchWhy:       d.match_why || null,   // WALKB-1: why a search found them ("email: marlowe@…")
    archived:       !!d.archived,
    lastAmount:     parseFloat(d.last_gift_amount) || 0,
    lastRefunded:   parseFloat(d.last_gift_refunded) || 0,   // NUMBERS-9 item 3: refunded on the last gift (lastAmount is net of it)
    gifts:          d.gift_count || 0,
    status:         d.status,
    stage:          d.stage || "cultivate",
    tags:           Array.isArray(d.tags) ? d.tags : JSON.parse(d.tags || "[]"),
    notes:          d.notes || "",
    // FLOWS-4: when the note was written (donors.notes_at); a note from before that column dates by the record's start.
    notesAt:        d.notes_at || (d.notes ? d.created_at : null) || null,
    lastTouchpoint: d.last_touchpoint || null,
    interactions:   [],
    honored_by:     [...(Array.isArray(d.honored_by) ? d.honored_by : []), ...(Array.isArray(d.credited_to) ? d.credited_to : [])],   // FIX-87: and gifts soft-credited to them (credit: true)   // SAFE-2b: gifts given in their honor or memory, for the timeline (MeetingPanels honored)
    wealthScore:           d.wealth_score ?? null,
    capacityTier:          d.capacity_tier ?? null,
    scoreConfidence:       d.score_confidence ?? null,
    scoreRationale:        d.score_rationale ?? null,
    stripeSubscriptionId:  d.stripe_subscription_id ?? null,
    stripeSubscriptionStatus: d.stripe_subscription_status ?? null,
    assignedTo:    d.assigned_to ?? null,
    assignedToName: d.assigned_to_name ?? null,
    pendingAssigneeInviteId: d.pending_assignee_invite_id ?? null,
    pendingAssigneeName: d.pending_assignee_name ?? null,
    city:          d.city ?? null,
    state:         d.state ?? null,
    zip:           d.zip ?? null,
    plannedGiving: d.planned_giving ?? false,
    employer:      d.employer ?? null,
    // PARITY-3 6a — month and day, year optional (shared/birthday.js).
    birthday:      d.birth_month && d.birth_day ? { month: Number(d.birth_month), day: Number(d.birth_day), year: d.birth_year == null ? null : Number(d.birth_year) } : null,
    inFile:        d.in_file ?? null,   // FIX-294: "In your file: Mrs. Sam Reed"
    spouseName:    d.spouse_name ?? "",   // FIX-316: the name letters greet beside theirs, and the saved greeting that wins over both
    salutation:    d.salutation ?? "",
    aboutThem:     d.about_them ?? "",   // DATES-1 · the note read first
    matchingGift:  d.matching_gift ?? null,
    householdId:   d.household_id ?? null,
    deceased:      d.deceased === true,          // BUILD-58 Part 2 — safety flags
    doNotContact:  d.do_not_contact === true,
    doNotSolicit:  d.do_not_solicit === true,    // BUILD-77 Part 1 — the flag family
    doNotMail:     d.do_not_mail === true,
    doNotEmail:    d.do_not_email === true,
    deceasedDate:  d.deceased_date ?? null,
    erasedAt:      d.erased_at ?? null,   // HONEST-11 item 5: the profile says an erased record is one
    address:       d.address ?? null,
    address2:      d.address2 ?? null,   // ADDRESS-1: the Edit form's apartment line
    // CONTACT-1: the second email and the mobile a workbook import fills; the
    // rail's Contact section shows them (the adaptDonor trap: dropped here, never drawn).
    email2:        d.email2 ?? null,
    mobile:        d.mobile ?? null,
    addressUnmailable: d.address_unmailable === true,
    // SENDS-3 item 8 (CONTACT-1 found it): a number marked wrong. The rail reads these two by
    // their column names ("Marked wrong. Never dialed or texted from Steward." under the phone).
    phone_unreachable: d.phone_unreachable === true,
    phone_unreachable_reason: d.phone_unreachable_reason ?? null,
    importedSustainer: d.imported_sustainer === true,   // BUILD-77 Part 5 — the third recurring state
    importedSustainerAmount: d.imported_sustainer_amount != null ? parseFloat(d.imported_sustainer_amount) : null,
    importedSustainerLastGift: d.imported_sustainer_last_gift ?? null,
    // FIX-33: Room to give, server-set on list rows from prospect.roomToGive
    // (the adaptDonor trap: a field this adapter drops renders as nothing).
    room:          d.room ?? null,
    ownerLabel:    d.owner_label ?? null,   // FIX-33: "No owner" for nobody assigned
    cells:         d.cells ?? null,              // LIST-1: the columns she chose, by key (GET /donors?cols=)
    drift:         d.drift ?? null,              // BUILD-76 — the badge field, server-computed (one truth)
    // BUILD-89S 89f — the sentence for a donor giving monthly through a
    // connected source, built server-side from the ONE phrase builder so the
    // record and the recurring dashboard cannot say different things. (The
    // BUILD-89 adaptDonor trap: a field the server sets and this adapter does
    // not carry reaches the profile as undefined and renders as nothing.)
    sourceRecurring: d.source_recurring ?? null,
    // PROFILE-1 — the four figures the profile draws, each with the SOURCE
    // that opens the rows behind it. Built by the server (routes/crm.js
    // donorProfileFigures) so the value and the rows are one computation.
    // This line is the BUILD-89 adaptDonor trap again: without it the server
    // sets `figures`, the profile reads undefined, and the whole row of
    // numbers silently does not render. It cost twenty minutes here too.
    figures:       d.figures ?? null,
    // BUILD-84 P0-2 — the donor type and the contact person on an
    // organization's record. `kind` null on a legacy row reads as a person.
    kind:          d.kind ?? null,
    contactName:   d.contact_name ?? null,
    // BUILD-84 P0-4 — the coordinates the write-time geocoding job stored. The
    // map draws from THESE and makes no geocoder request of its own.
    country:       d.country ?? null,
    latitude:      d.latitude  != null ? Number(d.latitude)  : null,
    longitude:     d.longitude != null ? Number(d.longitude) : null,
    geocodeStatus: d.geocode_status ?? null,
    // BUILD-94 Part 1 — the signed, expiring URL for this person's photo, or
    // null for the initials mark. (The BUILD-89 adaptDonor trap again: a field
    // the server sets and this adapter drops reaches the profile as undefined.)
    photoUrl:      d.photo_url ?? null,
    // BUILD-94 Part 2 — Donor / Volunteer / Staff and board / Other, and a
    // person can be more than one. A row with nothing stored is a legacy row,
    // and every legacy row is a donor — the same rule the server's predicate
    // and the segment count both hold, so the three cannot disagree.
    // LIST-6: an empty list is a never-giver with no other role (isDonor.js typesOnRead), a Contact; only a missing one is a legacy donor row.
    personTypes:   Array.isArray(d.person_types) ? d.person_types : ["donor"],
    // SECURE-2: "Check this email" / "Check this phone", from GET /donors/:id.
    contact_flags: Array.isArray(d.contact_flags) ? d.contact_flags : [],
  };
}

// STALE-1: one slice of the app's first load, re-read on its own after a
// change of its kind (lib/bootSlices.js), shaped exactly as adaptData shapes it.
export const adaptVolunteer = v => ({
  id:              v.id,
  name:            v.name,
  email:           v.email || "",
  hours:           v.hours || 0,
  skills:          Array.isArray(v.skills) ? v.skills : JSON.parse(v.skills || "[]"),
  lastActive:      v.last_active || "",
  donorId:         v.donor_id || null,
  convertPotential: v.convert_potential || "medium",
  employer:        v.employer || "",
  notes:           v.notes || "",
});
export const adaptTask = t => ({
  id:       t.id,
  title:    t.title,
  due:      t.due || "",
  priority: t.priority,
  type:     t.type,
  done:     !!t.done,
  donorId:  t.donor_id || null,
});
export const adaptFinancials = financials => ({
    revenue: financials.months.map(m => ({
      month:      m.month,
      individual: m.individual || 0,
      grants:     m.grants || 0,
      events:     m.events || 0,
      other:      m.other_revenue || 0,
    })),
    expenses: financials.months.map(m => ({
      month:       m.month,
      programs:    m.programs || 0,
      admin:       m.admin || 0,
      fundraising: m.fundraising || 0,
    })),
    funds: financials.funds.map(f => ({
      name:       f.name,
      balance:    f.balance || 0,
      restricted: !!f.restricted,
    })),
});

// FRESH-4 item 4 (Area 5): the org as the shell holds it, one adapter for the first read and the
// re-read after a rename (lib/bootSlices.js), so Home's greeting follows the header's pill.
export function adaptOrg(org) {
  setOrgTimezone(org.timezone);   // FIX-14 Part 1: for every client "today" (lib/orgToday.js). FIX-222: on a re-read too
  return {
    id:         org.id,
    name:       org.name,
    org_slug:   org.org_slug || "",
    mission:    org.mission || "",
    focus_area: org.focus_area || "",
    annual_budget: org.annual_budget || "",
    founded_year: org.founded_year || "",
    website:    org.website || "",
    programs:   [],
    ein:        org.ein || "",
    plan:       org.plan || "",           // BUILD-58 W-2 — the shell branches on the portal tier
    fiscalYear: "Jan-Dec",
    logo:        org.logo_data || "",       // BUILD-13 branding
    brandAccent: org.brand_accent || "",
    brandAccentFg: org.brand_accent_fg || "",
    // BUILD-84 — the zone every date in the product is read in, and whether
    // a HUMAN chose it. The timed step reminder is unavailable until they do.
    // BUILD-86 Part B — her words. The RAW stored value rides through; the
    // pure module normalises it, so there is one place defaults are decided.
    vocabulary:  org.vocabulary_json || null,
    vocabularySetAt: org.vocabulary_set_at || null,
    timezone:    org.timezone || "",
    timezone_confirmed_at: org.timezone_confirmed_at || null,
    // ── INCIDENT 2026-09-22 / BUILD-97 Part 0 — THE TWO FLAGS THAT DECIDE
    // WHETHER MAIL LEAVES THIS ORGANISATION, ON THE SCREEN RATHER THAN ONLY
    // IN THE DATABASE. `orgMaySendEmail()` has read them since the incident;
    // nothing rendered them, so an org whose mail was off looked exactly like
    // an org whose mail was on, and the only way to tell was a production
    // query. A person cannot be held to a state they cannot see.
    //
    // THIS WHITELIST IS THE TRAP. `GET /org` returns `SELECT *`, so both
    // columns were already crossing the wire and being thrown away HERE —
    // the same shape as BUILD-89's adaptDonor defect, where assignedTo was
    // dropped on every refresh because the adapter did not name it.
    isDemoOrg:     org.demo === true,   // FIX-50: the server's one rule (orgKind.isDemoOrg)
    emailsEnabled: org.emails_enabled !== false,
    // FIX-55 item 6: what the server has connected, booleans only.
    capabilities: {
      geocoding: !!(org.capabilities && org.capabilities.geocoding),
      ai:        !!(org.capabilities && org.capabilities.ai),
      stripe:    !!(org.capabilities && org.capabilities.stripe),
  },
    };
}

export function adaptData({ org, donors, grants, volunteers, tasks, board, financials }) {
  return {
    org: adaptOrg(org),
    donors: donors.map(adaptDonor),
    grants: grants.map(adaptGrant),
    volunteers: volunteers.map(adaptVolunteer),
    tasks: tasks.map(adaptTask),
    board: board.map(b => ({
      id:          b.id,
      name:        b.name,
      role:        b.role,
      employer:    b.employer || "",
      term:        b.term || "",
      givingLevel: b.giving_level || "$0",
      committees:  Array.isArray(b.committees) ? b.committees : JSON.parse(b.committees || "[]"),
      attendance:  b.attendance ?? 100,
    })),
    financials: adaptFinancials(financials),
  };
}

