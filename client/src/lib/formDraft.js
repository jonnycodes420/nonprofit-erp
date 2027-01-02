// client/src/lib/formDraft.js · FIX-66 item 5 (F7). A HALF-FILLED FORM IS NEVER LOST SILENTLY.
//
// Jarvis (17 to 18 Dec): Add a donor, Record a gift, Add a pledge and Edit a person lost what had been typed on
// Reload and on Back, with no warning. Asking is not enough on its own: a browser answers a reload's question for
// a script, a tab crashes, a laptop sleeps. So every guarded form (the shared Modal's .modal-sheet-inner, and a
// box marked data-form-guard by lib/formLeave.js: LeaveGuarded, GiftForm) keeps a local draft, with no code in
// the form:
//   · the draft is the fields she touched (typed, picked, ticked), kept in this browser's localStorage under one
//     key per org, per form and per person. Never a card number, a security code, a password or a file
//     (SECRET, SKIP_TYPES), never a search or a picker's look-up text;
//   · it is cleared when the form's own write lands (api.js → dirtyGuard.formSaved), and when she presses Cancel
//     and chooses "Leave without saving" (she said so);
//   · a reload, Back or a rail link from a changed form asks "Leave without saving? Your changes will be kept as
//     a draft." (dirtyGuard.leaveIfClean; a reload asks through the browser's own beforeunload), and the draft is
//     written at once (flush) before the page goes;
//   · when the same form opens again for the same person, the draft is put back field by field, through the same
//     events typing sends, so the form's own state and the unsaved-typing guard both see it, and a line says so.
// WHICH FORM. A form names itself with data-draft="<name>" (and data-draft-person="<id>"); data-draft="off" opts
// out. A named form is one record's form. Otherwise the name is the dialog's title (aria-label) or the box's
// data-testid, the person is the profile in the address (/donors/<id>), and the key also carries what the form
// opened with in every field she did not touch (`shape`), so an edit dialog for one record never takes the draft
// typed into the same dialog for another.
import { onFormSaved } from "./dirtyGuard";
import { anotherHere, tabOrg, tabUser } from "./tabSelf.js";   // FIX-286

const PREFIX = "steward:draft:";
const KEEP_DAYS = 14;
const SETTLE_MS = 450;   // after lib/formDirty.js's 400 ms settle: what the form fills in as it opens goes first
const SAVE_MS = 250;
const GUARDED = ".modal-sheet-inner,[data-form-guard]";
const SKIP_TYPES = /^(password|file|hidden|search|submit|button|reset|image)$/i;
const SECRET = /\bcc-|card|cvc|cvv|security.?code|password|passcode|\bpin\b|ssn|social.?security|routing|iban|account.?number/i;
const FIND_WORDS = /search|find|filter|look ?up/i;
const DAY_LIKE = /^(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})/;   // today's date in a new form is not what makes it another form

const attr = (el, k) => (el && typeof el.getAttribute === "function" ? el.getAttribute(k) : null) || "";
const store = () => { try { return typeof window !== "undefined" ? window.localStorage : null; } catch { return null; } };
// FIX-288: whose draft it is: "<org>:<who typed it>". lib/signOutClear.js reads the second part when somebody signs in.
const mine = () => { const o = tabOrg().id, u = tabUser().id; return o && u ? `${clean(o)}:${clean(u)}` : ""; };
const personFromUrl = () => {
  if (typeof window === "undefined") return "";
  const m = window.location.pathname.match(/^\/donors\/([^/?#]+)/);
  return m ? decodeURIComponent(m[1]) : "";
};
const clean = s => String(s || "").replace(/:/g, "·").slice(0, 80);

// "<org>:<who typed it>:<form>:<person>:" and whether the form named itself; null when it keeps no draft.
function baseOf(box) {
  const who = mine(), named = box.closest("[data-draft]");
  const form = named ? attr(named, "data-draft") : (attr(box, "aria-label") || attr(box, "data-testid"));
  if (!who || !form || form === "off") return null;
  const person = attr(box.closest("[data-draft-person]"), "data-draft-person") || personFromUrl() || "-";
  return { stem: `${PREFIX}${who}:${clean(form)}:${clean(person)}:`, named: !!named };
}
const stemOf = (form, person) => { const who = mine(); return who && form ? `${PREFIX}${who}:${clean(form)}:${clean(person || "-")}:` : null; };

const secret = el => SECRET.test([attr(el, "autocomplete"), attr(el, "name"), el.id, attr(el, "aria-label"), attr(el, "placeholder"), attr(el, "data-testid")].join(" "));
const lookingUp = el => attr(el, "role") === "combobox" || FIND_WORDS.test([attr(el, "placeholder"), attr(el, "aria-label"), attr(el, "data-testid"), attr(el, "name")].join(" "));
const draftable = (el, box) => !!el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && !SKIP_TYPES.test(el.type || "")
  && el.closest(GUARDED) === box && !el.closest("[data-no-guard],[data-no-draft]") && !secret(el) && !lookingUp(el);

// A field's name inside its form: what it says it is, made unique by order.
const labelOf = el => { const l = el.closest("label"); return l ? (l.textContent || "").trim().slice(0, 40) : ""; };
const nameOf = el => [el.tagName, el.type || "", attr(el, "data-testid") || attr(el, "name") || (el.id && !el.id.includes(":") ? el.id : "")
  || attr(el, "aria-label") || attr(el, "placeholder") || labelOf(el)].join("|");
function fieldKeys(box) {
  const seen = new Map(), out = new Map();
  for (const el of box.querySelectorAll("input,select,textarea")) {
    if (!draftable(el, box)) continue;
    const b = nameOf(el), n = seen.get(b) || 0;
    seen.set(b, n + 1);
    out.set(el, `${b}#${n}`);
  }
  return out;
}
const valueOf = el => (el.type === "checkbox" || el.type === "radio" ? { c: !!el.checked } : { v: String(el.value ?? "") });

// What the form holds in every field outside `skip`, as a short hash: a form opened on another record differs.
function shape(box, skip) {
  let h = 5381;
  for (const [el, k] of fieldKeys(box)) {
    if (skip.has(k)) continue;
    const v = valueOf(el), s = "c" in v ? (v.c ? "1" : "0") : v.v;
    if (el.type === "date" || DAY_LIKE.test(s)) continue;
    for (const ch of k + "=" + s + ";") h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
  }
  return h.toString(36);
}

function parse(s, key) {
  try {
    const d = JSON.parse(s.getItem(key) || "null");
    if (!d || !d.values || !Object.keys(d.values).length) return null;
    if (Date.now() - Number(d.at || 0) > KEEP_DAYS * 864e5) { s.removeItem(key); return null; }
    return d;
  } catch { return null; }
}
const keysUnder = stem => { const s = store(), out = []; if (!s || !stem) return out; for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k && k.startsWith(stem)) out.push(k); } return out; };

// A form that opens in place (Add a donor) asks this to open itself again.
export const hasDraft = (form, person = "") => keysUnder(stemOf(form, person)).some(k => !!parse(store(), k));

// The draft this box would take back, if any: { key, d }.
function findDraft(box) {
  const b = baseOf(box), s = store();
  if (!b || !s) return null;
  for (const key of keysUnder(b.stem)) {
    const d = parse(s, key);
    if (!d) continue;
    if (b.named || key === b.stem + shape(box, new Set(Object.keys(d.values)))) return { key, d };
  }
  return null;
}

const touched = new WeakMap();   // box → Set of fields she touched
const lastKey = new WeakMap();   // box → the key its draft was last written under
const pending = new Map();       // box → timer
const watched = new Set();

function write(box) {
  const b = baseOf(box), s = store(), t = touched.get(box);
  if (!b || !s || !t || !t.size || anotherHere()) return;
  const keys = fieldKeys(box), values = {};
  for (const el of t) if (el.isConnected && keys.has(el)) values[keys.get(el)] = valueOf(el);
  if (!Object.keys(values).length) return;
  const key = b.stem + (b.named ? "x" : shape(box, new Set(Object.keys(values))));
  try {
    const was = lastKey.get(box);
    if (was && was !== key) s.removeItem(was);
    s.setItem(key, JSON.stringify({ at: Date.now(), values }));
    lastKey.set(box, key);
  } catch { /* full or private mode: nothing kept */ }
}
function flush() { for (const [box, timer] of pending) { clearTimeout(timer); pending.delete(box); write(box); } }
function onEdit(e) {
  const el = e.target;
  if (!el || !el.closest) return;
  const box = el.closest(GUARDED);
  if (!box || !watched.has(box) || !draftable(el, box)) return;
  if (!touched.has(box)) touched.set(box, new Set());
  touched.get(box).add(el);
  clearTimeout(pending.get(box));
  pending.set(box, setTimeout(() => { pending.delete(box); write(box); }, SAVE_MS));
}

// The draft is gone: its form was saved, or she chose to leave it.
export function discardDraft(box) {
  if (!box) return;
  clearTimeout(pending.get(box));
  pending.delete(box);
  const s = store(), was = lastKey.get(box), found = findDraft(box);
  try { if (was) s?.removeItem(was); if (found) s?.removeItem(found.key); } catch { /* nothing kept */ }
  lastKey.delete(box);
  touched.delete(box);
}

const setNative = (el, v) => {
  const proto = el.tagName === "SELECT" ? HTMLSelectElement.prototype : el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const d = Object.getOwnPropertyDescriptor(proto, "value");
  if (d && d.set) d.set.call(el, v); else el.value = v;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
};
// Puts the draft back; answers the number of fields filled.
function fill(box, d, done) {
  let n = 0;
  for (const [el, k] of fieldKeys(box)) {
    if (done.has(k) || !d.values[k]) continue;
    const want = d.values[k];
    if ("c" in want) { if (!!el.checked !== want.c) el.click(); }
    else if (String(el.value ?? "") !== want.v) setNative(el, want.v);
    done.add(k);
    n++;
  }
  return n;
}

const clock = at => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
function sayRestored(at) {
  if (typeof document === "undefined") return;
  document.querySelector("[data-testid='draft-restored']")?.remove();
  const el = document.createElement("div");
  el.setAttribute("role", "status");
  el.setAttribute("data-testid", "draft-restored");
  el.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483000;background:#0F1A12;color:#FFFFFF;max-width:calc(100vw - 32px);"
    + "border-radius:10px;padding:10px 14px;font:600 13px var(--font-sans,'DM Sans',system-ui,sans-serif);display:flex;gap:12px;align-items:center;box-shadow:0 6px 24px rgba(15,26,18,.25)";
  const t = document.createElement("span");
  t.textContent = `Your unsaved changes from ${clock(at)} are back. Save to keep them, or Cancel to let them go.`;
  const x = document.createElement("button");
  x.type = "button"; x.textContent = "✕"; x.setAttribute("aria-label", "Dismiss");
  x.style.cssText = "background:none;border:none;color:#FFFFFF;cursor:pointer;font-size:14px;padding:0";
  x.onclick = () => el.remove();
  el.append(t, x);
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 12000);
}

let installed = false;
function install() {
  if (installed || typeof document === "undefined") return;
  installed = true;
  onFormSaved(discardDraft);
  document.addEventListener("input", onEdit, true);
  document.addEventListener("change", onEdit, true);
  // A reload, closing the tab, Back out of the app: what is waiting is written now.
  window.addEventListener("beforeunload", flush);
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
}

// The shared wrappers call this when a guarded form opens. Returns the stop.
export function watchForm(box) {
  if (!box) return () => {};
  install();
  watched.add(box);
  const restore = setTimeout(() => {
    if (!box.isConnected || (touched.get(box) || new Set()).size) return;
    const found = findDraft(box);
    if (!found) return;
    lastKey.set(box, found.key);
    const done = new Set();
    const n = fill(box, found.d, done);
    // A field that shows only once another is filled (More, a tribute's name) gets a second pass.
    setTimeout(() => { if (box.isConnected) fill(box, found.d, done); }, 80);
    if (n) sayRestored(found.d.at);
  }, SETTLE_MS);
  return () => {
    clearTimeout(restore);
    if (pending.has(box)) { clearTimeout(pending.get(box)); pending.delete(box); write(box); }
    watched.delete(box);
  };
}
