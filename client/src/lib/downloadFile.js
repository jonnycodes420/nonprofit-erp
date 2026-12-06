// client/src/lib/downloadFile.js · SAFE-5 item 3. ONE WAY A REPORT'S FILE COMES DOWN, AND IT SAYS WHAT HAPPENED.
//
// Fleet (5 to 6 Dec): "Reports > Board dashboard 'Make the board deck': clicked three times ... shows 'Making
// the deck...' then reverts, with no dialog, download, toast or saved report." The server made the deck every time
// (200 on staging); the button kept quiet either way, and a refusal was dropped with `if (!r.ok) return`. The
// board pack's download (SavedDashboards) is the path that works; the deck and the pack both use this now, and
// the screen says the outcome in words: the file's name and size with an Open link, or why it was not made.
// FIX-20 Part 0: a private file (a conversation attachment, a grant document) is fetched WITH the session and saved
// from the bytes. A bare link would carry no session, and the server refuses any file request without one.
import { API, getToken } from "../api";

const kb = n => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// Resolves { name, url, sentence }; throws an Error whose message is the sentence to show.
export async function downloadFile(path, name = "file") {
  let r;
  const token = getToken();
  try { r = await fetch(`${API}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} }); }
  catch { throw new Error("Steward could not reach the server, so the file was not made. Check the connection and try again."); }
  if (!r.ok) {
    if (r.status === 404) throw new Error("That file is no longer available. Reload the page and try again.");
    const e = await r.json().catch(() => ({}));
    throw new Error(e.sentence || e.message || (typeof e.error === "string" && /\s/.test(e.error) ? e.error : "")
      || `Steward could not make the file just now (the server answered ${r.status}). Nothing was saved; try again in a minute.`);
  }
  const blob = await r.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);   // the Open link works for ten minutes
  return { name, url, sentence: `Downloaded ${name} (${kb(blob.size)}). If your browser kept it, it is in your downloads.` };
}
