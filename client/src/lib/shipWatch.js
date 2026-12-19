// lib/shipWatch.js · FIX-68 item 4. A TAB LEFT OPEN ACROSS A SHIP, AND THE PRESS A REOPENING TOOK.
//
// lib/chunkReload.js loads this five seconds after the page, so none of it is in the first download.
import { isReopening } from "./chunkReload.js";

// The build being served now, by its entry file's name: the names of every chunk go into it, so it changes
// exactly when the client does. Its name, only when the host answered and names another one than this page's.
const ENTRY = /\/assets\/main-[\w-]+\.js/, TAKEN = "steward_build_taken";
async function newerBuild() {
  try {
    const mine = document.querySelector('script[src*="/assets/main-"]')?.getAttribute("src");
    if (!mine) return "";
    const r = await fetch("/app.html", { cache: "no-store", signal: AbortSignal.timeout(2500) });
    const live = r.ok && (await r.text()).match(ENTRY);
    return live && !mine.endsWith(live[0]) ? live[0] : "";
  } catch { return ""; }
}
// Once per build and tab: a host still handing out the old page can never make this a loop.
function once(build) {
  try { if (sessionStorage.getItem(TAKEN) === build) return false; sessionStorage.setItem(TAKEN, build); return true; } catch { return false; }
}
// An address this build has no screen for, opened on the newest one. False when this is the newest.
export async function openOnNewBuild(href) {
  const build = await newerBuild();
  if (!build || !once(build)) return false;
  location.assign(href);
  return true;
}

const CHECK_MS = 5 * 60000, IDLE_MS = 2 * 60000;
export function watchForShip(staff) {
  let typed = false, touched = Date.now(), checked = Date.now();
  addEventListener("input", () => { typed = true; }, true);
  for (const t of ["pointerdown", "keydown", "wheel"]) addEventListener(t, () => { touched = Date.now(); }, { capture: true, passive: true });
  const look = async (idle, every) => {
    if (document.visibilityState !== "visible" || Date.now() - checked < every || !staff.test(location.pathname)) return;
    checked = Date.now();
    const since = touched;
    const build = await newerBuild();
    if (!build) return;
    // Nothing typed, no dialog, and she has not pressed anything while this was asked.
    if (typed || touched !== since || Date.now() - touched < idle || isReopening() || document.querySelector('[role="dialog"],[aria-modal="true"]')) return;
    if (once(build)) location.reload();
  };
  addEventListener("visibilitychange", () => look(0, 10000));
  setInterval(() => look(IDLE_MS, CHECK_MS), 60000);
}

export function askForThePressAgain(was) {
  if (!was || was.href !== location.href || Date.now() - was.at > 60000) return;
  const d = document.createElement("div");
  d.setAttribute("role", "status"); d.dataset.testid = "steward-press-again";
  d.textContent = `Steward was just updated. Press ${was.label ? `“${was.label}”` : "that"} once more to open it.`;
  d.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483000;max-width:min(92vw,520px);background:#0F1A12;color:#FFFFFF;font:600 14px/1.45 system-ui;padding:12px 18px;border-radius:12px;box-sizing:border-box";
  document.body.appendChild(d);
  const off = () => { d.remove(); removeEventListener("pointerdown", off, true); };
  addEventListener("pointerdown", off, true);
  setTimeout(off, 12000);
}
