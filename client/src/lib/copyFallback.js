// lib/copyFallback.js · GUARD-1. A COPY ALWAYS COPIES, OR SAYS IT DIDN'T.
//
// Forty places in Steward copy a link, an email or a code with navigator.clipboard.writeText and say
// "Copied" when its promise resolves. When the browser refuses (no permission, a page that is not
// secure, an embedded frame), the promise rejects and most of them said nothing at all: the button
// was dead. Installed once at boot, writeText falls back to the older copy command over a hidden
// text box, so the copy happens and each place says "Copied" as it always meant to. If that fails
// too, the promise still rejects, and the place's own "Couldn't copy" (where it has one) shows.
function legacyCopy(text) {
  const box = document.createElement("textarea");
  box.value = String(text == null ? "" : text);
  box.setAttribute("readonly", "");
  box.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none";
  const was = document.activeElement;
  document.body.appendChild(box);
  box.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  box.remove();
  if (was && was.focus) try { was.focus({ preventScroll: true }); } catch { /* gone */ }
  return ok ? Promise.resolve() : Promise.reject(new Error("The browser didn't allow copying."));
}

export function installCopyFallback() {
  if (typeof navigator === "undefined" || typeof document === "undefined") return;
  const clip = navigator.clipboard;
  const native = clip && typeof clip.writeText === "function" ? clip.writeText.bind(clip) : null;
  const writeText = text => (native ? native(text) : Promise.reject(new Error("no clipboard"))).catch(() => legacyCopy(text));
  try {
    if (clip) Object.defineProperty(clip, "writeText", { value: writeText, configurable: true, writable: true });
    else Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  } catch { /* a browser that won't let it be wrapped keeps its own */ }
}
