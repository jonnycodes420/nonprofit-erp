// lib/leaving.js · FLAKE-3. A READ CUT OFF BY LEAVING THE PAGE IS NOT AN ERROR.
//
// When the page is left (a link to another page, a reload, the address bar),
// Chromium rejects every read still in flight with a plain
// "TypeError: Failed to fetch", the same words as a dropped network. It does
// so after `pagehide` (measured on the built client: beforeunload, pagehide,
// unload, then the rejections). The Donors list logged it as an error, and
// lag1's walk, which moves between pages while reads are out, went red on it
// (PRs 412, 415 and 416). Here a rejection after `pagehide` becomes an AbortError,
// which a caller treats as normal: there is nobody left to tell.
// A read is two promises, fetch() and then its body: api.js passes both here. The
// body's was missed until 16 Dec (lag1 §A, PR 768): cut off after its headers, it
// rejects with the same "Failed to fetch", from res.json().
// `pageshow` puts it back for a page restored from the back-forward cache.
let left = false;
const waiting = [];
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => { left = true; }, true);
  window.addEventListener("pageshow", () => { left = false; waiting.splice(0).forEach(go => go()); }, true);
}

export function abortIfLeaving(e) {
  if (!left || !e || e.name === "AbortError") return e;
  return Object.assign(new Error("The page was left before this answer came back."), { name: "AbortError", leftPage: true });
}

// FIX-61: a page she has left asks for nothing more. Leaving a profile cut off its bundles, and the closing page took
// that for "the bundle couldn't answer" and asked for every read in it again, one by one (some thirty). The browser
// let a few of those out as the next page opened, where they used its connections and never ended: the Donors list
// waited on them. Null while she is here; else a promise that resolves if she comes Back to this same page.
export const untilBack = () => (left ? new Promise(go => { waiting.push(go); }) : null);

export const isAbort = e => !!e && e.name === "AbortError";
