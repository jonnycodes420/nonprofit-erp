// client/src/lib/saveFile.js · HOUSE-2 item 3. A FILE THAT COMES DOWN SAYS SO, EVERY TIME.
//
// Fleet (5 to 6 Dec): the board deck's button made the deck, dropped a refusal with `if (!r.ok) return` and said
// nothing either way. About fifty places in the client saved a file by hand, and eight of them still ended in
// silence. There is one way now, and it can't be quiet: the bytes are saved here, and the outcome is told to `say`.
// `say` is the line at the foot of the screen unless the caller has its own place for the words.
// scripts/ci/silent-downloads.js (arch-check) fails on a file saved any other way, and on a `say` that drops the result.
//
// No import here on purpose: the public pages and the free tools save files too, and they load none of the app.

const sizeWords = n => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const LINK = "color:inherit;background:none;border:0;padding:0;font:inherit;font-weight:700;text-decoration:underline;cursor:pointer;white-space:nowrap";

let host = null, timer = null;

// { ok, sentence, url } → the one line, on any page, over any dialog. A file that came down clears itself after
// twelve seconds; one that didn't stays until it is closed.
export function sayOnScreen(r) {
  if (!host || !host.isConnected) {
    host = document.createElement("div");
    host.dataset.testid = "file-said";
    document.body.appendChild(host);
  }
  clearTimeout(timer);
  host.textContent = "";
  host.setAttribute("role", r.ok ? "status" : "alert");
  // Above the Undo toast, so neither covers the other.
  host.style.cssText = "position:fixed;left:50%;bottom:calc(88px + env(safe-area-inset-bottom, 0px));transform:translateX(-50%);z-index:10000;display:flex;gap:14px;"
    + "align-items:center;background:#0F1A12;color:#FFFFFF;border-radius:12px;padding:12px 18px;font:500 13px/1.5 var(--font-sans,'DM Sans',system-ui,sans-serif);"
    + "max-width:min(560px, calc(100vw - 32px));width:max-content;box-sizing:border-box;box-shadow:0 8px 24px rgba(15,26,18,0.25)";
  const words = document.createElement("span");
  words.textContent = r.sentence;
  words.style.cssText = "flex:1 1 auto;min-width:0;overflow-wrap:anywhere";
  host.appendChild(words);
  if (r.url) {
    const a = document.createElement("a");
    a.href = r.url; a.target = "_blank"; a.rel = "noopener noreferrer"; a.textContent = "Open it"; a.style.cssText = LINK;
    host.appendChild(a);
  }
  const x = document.createElement("button");
  x.type = "button"; x.textContent = "×"; x.setAttribute("aria-label", "Dismiss"); x.style.cssText = LINK + ";text-decoration:none;font-size:16px";
  x.onclick = () => { host.remove(); host = null; };
  host.appendChild(x);
  if (r.ok) timer = setTimeout(() => { if (host) host.remove(); host = null; }, 12000);
}

// Saves bytes the page already holds (a Blob, or text), or with `open` shows them in a new tab.
// `words(name)` replaces the success sentence. Returns { ok, name, url, blob, size, sentence }; it never throws.
// A file name can't hold these; the browser swaps them for "_", and the sentence would then name a file that isn't there.
const fileName = n => String(n || "file").replace(/[?*"<>|]/g, "").replace(/\s*[\\/:]+\s*/g, " - ").trim() || "file";

export function saveFile(content, asked = "file", { type = "text/csv;charset=utf-8", say = sayOnScreen, words, open = false } = {}) {
  const name = fileName(asked);
  let out;
  try {
    const blob = content instanceof Blob ? content : new Blob([content], { type });
    if (!blob.size) throw new Error(`${name} came back empty, so nothing was saved. Try again in a minute.`);
    const url = URL.createObjectURL(blob);
    let shut = false;
    if (open) { const w = window.open(url, "_blank"); if (w) w.opener = null; shut = !w; }
    else {
      const a = document.createElement("a");
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);   // the Open link works for ten minutes
    out = { ok: !shut, name, url, blob, size: blob.size, sentence: shut ? `Your browser blocked the new tab for ${name}.` : (words && words(name)) || (open
      ? `Opened ${name} in a new tab.`
      : `Downloaded ${name} (${sizeWords(blob.size)}). If your browser kept it, it is in your downloads.`) };
  } catch (e) { out = { ok: false, name, sentence: (e && e.message) || `${name} could not be saved. Try again.` }; }
  say(out);
  return out;
}
