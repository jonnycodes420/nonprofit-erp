// theme/theme.js · APPEAR-1. THE SIGNED-IN PERSON'S LOOK, ON THE PAGE.
//
// Hers alone: saved to her account as she changes it (PUT /me/appearance), kept in this browser as npe_look so
// the next page opens in it (theme/sheet.js BOOT_JS), and put on <html> only while a staff page is open.
import { useLayoutEffect, useSyncExternalStore } from "react";
import { apiFetch } from "../api";
import { lookOf } from "../../../shared/appearance.js";
import { tabUser } from "../lib/tabSelf.js";   // FIX-286
import { SHEET_ID, STAFF_PATHS, THEME_CSS } from "./sheet";

const KEY = "npe_look", STAFF = new RegExp(STAFF_PATHS);
const read = k => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } };
const userId = () => tabUser().id || null;
const kept = () => { const u = tabUser(), l = read(KEY); return lookOf(l && l.u === u.id ? l : u.appearance); };

let now = kept(), open = 0;
const heard = new Set();
const mq = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
export const isDark = (l = now) => l.theme === "dark" || (l.theme === "match" && !!(mq && mq.matches));

function paint() {
  const d = document.documentElement, on = open > 0;
  if (on && !document.getElementById(SHEET_ID)) {
    const s = document.createElement("style"); s.id = SHEET_ID; s.textContent = THEME_CSS; document.head.appendChild(s);
  }
  const put = (k, v) => (v ? d.setAttribute(k, v) : d.removeAttribute(k));
  put("data-staff", on ? "yes" : null);
  put("data-theme", on && isDark() ? "dark" : null);
  put("data-text", on && now.textSize !== "standard" ? now.textSize : null);
  put("data-motion", on && now.reduceMotion ? "reduce" : null);
}
function take(next) {
  now = lookOf(next);
  try { const u = userId(); if (u) localStorage.setItem(KEY, JSON.stringify({ u, ...now })); } catch { /* private window: this page still has it */ }
  paint(); heard.forEach(f => f());
}

// What the server holds, read with the sidebar. `asked` is lookMark() from when the read was sent: an answer that
// left before a choice was made is older than the choice, however late it lands, and is dropped.
let choices = 0;
export const lookMark = () => choices;
export function lookFromServer(l, asked = choices) { if (l && asked === choices && JSON.stringify(lookOf(l)) !== JSON.stringify(now)) take(l); }

// One choice, on the page at once and then saved. A save that fails puts the old choice back and says so (throws).
export async function saveLook(patch) {
  const before = now;
  take({ ...now, ...patch }); choices++;
  try { await apiFetch("/me/appearance", { method: "PUT", body: JSON.stringify(patch) }); choices++; }
  catch (e) { take({ ...now, ...Object.fromEntries(Object.keys(patch).map(k => [k, before[k]])) }); throw e; }
}

const subscribe = f => { heard.add(f); return () => heard.delete(f); };
export const useLook = () => useSyncExternalStore(subscribe, () => now);

// Every staff page's root calls this once. Leaving for a donor's page or sign-in takes the look off.
export function useStaffLook(on = true) {
  useLayoutEffect(() => {
    if (!on) return undefined;
    open++; now = kept(); paint();
    return () => { open--; if (!open && !STAFF.test(location.pathname)) paint(); };
  }, [on]);
}

if (mq) mq.addEventListener("change", () => { if (now.theme === "match") { paint(); heard.forEach(f => f()); } });
if (typeof window !== "undefined") window.addEventListener("storage", e => { if (e.key === KEY) { now = kept(); paint(); heard.forEach(f => f()); } });
