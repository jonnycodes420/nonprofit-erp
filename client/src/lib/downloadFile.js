// client/src/lib/downloadFile.js · SAFE-5 item 3. ONE WAY A REPORT'S FILE COMES DOWN, AND IT SAYS WHAT HAPPENED.
//
// Fleet (5 to 6 Dec): "Reports > Board dashboard 'Make the board deck': clicked three times ... shows 'Making
// the deck...' then reverts, with no dialog, download, toast or saved report." The server made the deck every time
// (200 on staging); the button kept quiet either way, and a refusal was dropped with `if (!r.ok) return`.
// HOUSE-2 item 3: every file the server makes comes down through here, and the outcome always reaches the screen:
// on the line at its foot (lib/saveFile.js sayOnScreen), or wherever the caller's `say` puts it.
// FIX-20 Part 0: a private file (a conversation attachment, a grant document) is fetched WITH the session and saved
// from the bytes. A bare link would carry no session, and the server refuses any file request without one.
import { API, getToken, SIGNED_OUT_SENTENCE } from "../api";
import { saveFile, sayOnScreen } from "./saveFile";

export { saveFile, sayOnScreen };

const header = (r, k) => { try { return decodeURIComponent(r.headers.get(k) || ""); } catch { return r.headers.get(k) || ""; } };
const serverName = r => header(r, "X-Steward-Export-Filename") || (/filename="?([^";]+)"?/i.exec(r.headers.get("Content-Disposition") || "") || [])[1] || "";

async function refusal(r) {
  const e = await r.json().catch(() => ({}));
  if (r.status === 401) return SIGNED_OUT_SENTENCE;
  const own = e.sentence || e.message || (r.status !== 404 && typeof e.error === "string" && /\s/.test(e.error) ? e.error : "");
  if (own) return own;
  if (r.status === 404) return "That file is no longer available. Reload the page and try again.";
  return `Steward could not make the file just now (the server answered ${r.status}). Nothing was saved; try again in a minute.`;
}

// path: the API path read with this session. Options:
//   say      where the outcome goes ({ ok, sentence, url, name }); the line at the foot of the screen by default
//   request  () => Response, for a file that comes back from a write (api.js apiWriteFile)
//   words    (name, response) => the success sentence, when there is more to say than its name and size
//   named    true: take the server's name for the file over `name`
//   open     true: show it in a new tab instead of saving it
// Resolves { ok, sentence, name, url, size, response } and never throws.
export async function downloadFile(path, name = "file", { say = sayOnScreen, request, words, named = false, open = false } = {}) {
  let r, blob;
  const token = getToken();
  try {
    try { r = request ? await request() : await fetch(`${API}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} }); }
    catch (e) { throw new Error((request && e && (e.sentence || e.message)) || "Steward could not reach the server, so the file was not made. Check the connection and try again."); }
    if (!r.ok) throw new Error(await refusal(r));
    try { blob = await r.blob(); }
    catch { throw new Error("The connection dropped before the whole file arrived, so nothing was saved. Try again."); }
  } catch (e) {
    const out = { ok: false, name, sentence: e.message };
    say(out);
    return out;
  }
  return { ...saveFile(blob, (named && serverName(r)) || name, { say, open, words: words && (n => words(n, r)) }), response: r };
}
