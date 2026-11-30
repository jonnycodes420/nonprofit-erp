// lib/atlasScreen.js · ATLAS-14 item 1. EVERY PAGE TELLS ATLAS WHAT IT'S SHOWING.
//
// Two ways, read the moment she asks (never stored, never sent anywhere else):
//   * the page says what it holds: the record open, the list's rows and the ones
//     picked, the report, the import, the duplicates (useAtlasScreen below);
//   * every number drawn is a <Figure>, which already carries its source, its
//     parameters and the cents it shows (data-source-key, data-source-params,
//     data-cents), so the figures on screen are read off the page itself.
// Atlas's dialog sends readScreen() with each question (POST /atlas `screen`);
// the server holds it to its shape (server/atlas/inContext/screen.js) and asks
// every figure again of its own source.
import { useEffect } from "react";

let parts = {};
export function setAtlasScreen(part) { parts = { ...parts, ...(part || {}) }; }
export function clearAtlasScreen(keys) { const next = { ...parts }; for (const k of keys || []) delete next[k]; parts = next; }

// A page says what it shows while it is mounted, and takes it back when it goes.
export function useAtlasScreen(part, deps) {
  useEffect(() => {
    setAtlasScreen(part);
    return () => clearAtlasScreen(Object.keys(part || {}));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

// The page, from the address: /app/<tab>, a person open on Donors, Data health.
function pageOfAddress(loc) {
  const p = String(loc.pathname || ""), s = new URLSearchParams(loc.search || "");
  if (/^\/donors\/[^/]+/.test(p)) return "profile";   // a person's record: /donors/<id>
  const tab = (/^\/app\/([a-z-]+)/.exec(p) || [])[1] || "home";
  if (tab === "donors" && (s.get("view") === "health" || /health/.test(p))) return "health";
  if (tab === "donors" && (/^\/app\/donors\/[^/]+/.test(p) || s.get("donor") || s.get("selectDonorId"))) return "profile";
  return ["home", "donors", "reports", "finance", "fundraising"].includes(tab) ? tab : "other";
}

const MAX_FIGURES = 40;
function figuresOnPage(doc) {
  const out = [];
  for (const el of doc.querySelectorAll("[data-source-key]")) {
    if (el.closest("[data-atlas-dialog]")) continue;   // Atlas's own answer is not the page
    if (!el.getClientRects().length) continue;          // hidden: not on screen
    let params = {};
    try { params = JSON.parse(el.getAttribute("data-source-params") || "{}") || {}; } catch { params = {}; }
    out.push({ key: el.getAttribute("data-source-key"), label: el.getAttribute("data-figure") || "", params,
      cents: el.hasAttribute("data-cents") ? Number(el.getAttribute("data-cents")) : null, shown: el.getAttribute("data-shown") || "", kind: el.getAttribute("data-kind") || "" });
    if (out.length >= MAX_FIGURES) break;
  }
  return out;
}

export function readScreen() {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  const page = parts.page || pageOfAddress(window.location);
  return { ...parts, page: parts.donorId && page === "donors" ? "profile" : page, figures: figuresOnPage(document) };
}
