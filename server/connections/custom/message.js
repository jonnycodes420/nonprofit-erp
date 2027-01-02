// server/connections/custom/message.js · FIX-111. ONE MESSAGE FROM A COMPANY PEOPLE CONNECTED: ITS TEXT TO FIELDS, SAFELY.
//
// Everything in a message is data. Nothing here runs it, follows it or sends it to a model.
//   parseBody   the text to an object. Numbers keep the digits they were written with: 75.00 stays "75.00" (a dollar amount,
//               where 7500 could be cents) and a 20-digit id loses nothing. A form post becomes nested fields.
//   scrub       card and bank numbers blanked, by the field's name and by what the value looks like, BEFORE anything is kept.
//   leavesOf    every field with its path, for the screen where a person says which is which.
// Pure: no database and no clock.
"use strict";
const crypto = require("crypto");
const qs = require("querystring");

const MAX_DEPTH = 12, MAX_LEAVES = 2000;
const HIDDEN = "[number removed]", ERASED = "[erased]", UNSAFE = ["__proto__", "constructor", "prototype"];
class NotReadable extends Error {}

const clean = s => String(s).replace(/\u0000/g, "").replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD");   // what the database refuses to keep

function tidy(v, depth, count) {
  if (depth > MAX_DEPTH || ++count.n > MAX_LEAVES) throw new NotReadable("too large");
  if (Array.isArray(v)) return v.map(x => tidy(x, depth + 1, count));
  if (v && typeof v === "object") {
    const o = {};
    for (const [k, x] of Object.entries(v)) if (!UNSAFE.includes(k)) o[clean(k).slice(0, 200)] = tidy(x, depth + 1, count);
    return o;
  }
  return typeof v === "string" ? clean(v) : v;
}

// donor[name]=A&items[0][amount]=5 → { donor: { name }, items: [{ amount }] }. The same name twice is a list.
function fromForm(text) {
  const flat = qs.parse(text, "&", "=", { maxKeys: MAX_LEAVES }), out = {};
  for (const [key, value] of Object.entries(flat)) {
    const path = /^[^[\]]+(\[[^[\]]*\])+$/.test(key) ? key.replace(/\]/g, "").split("[") : [key];
    if (path.some(p => UNSAFE.includes(p)) || path.length > MAX_DEPTH) continue;
    let at = out;
    path.forEach((p, i) => {
      if (i === path.length - 1) { at[p] = value; return; }
      if (!at[p] || typeof at[p] !== "object") at[p] = {};
      at = at[p];
    });
  }
  const lists = v => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return v;
    const keys = Object.keys(v);
    for (const k of keys) v[k] = lists(v[k]);
    return keys.length && keys.every((k, i) => k === String(i)) ? keys.map(k => v[k]) : v;
  };
  return lists(out);
}

// The text of a message to an object or a list. Throws NotReadable when it is neither JSON nor a form.
function parseBody(text) {
  const s = String(text || "").replace(/^\uFEFF/, "").trim();
  if (!s) throw new NotReadable("empty");
  let v;
  if (/^[[{]/.test(s)) {
    try { v = JSON.parse(s, (k, x, ctx) => (typeof x === "number" ? (ctx && ctx.source) || String(x) : x)); } catch { throw new NotReadable("not JSON"); }
  } else {
    if (!/^[^\s=&<>{}]{1,200}=/.test(s)) throw new NotReadable("not a form");
    v = fromForm(s);
    // Some tools put the JSON in one form field (payload={...}).
    const only = Object.keys(v);
    if (only.length === 1 && typeof v[only[0]] === "string" && /^\s*[[{]/.test(v[only[0]])) { try { return parseBody(v[only[0]]); } catch { /* the form as it came */ } }
  }
  if (!v || typeof v !== "object" || !Object.keys(v).length) throw new NotReadable("empty");
  return tidy(v, 0, { n: 0 });
}

// ── CARD AND BANK NUMBERS ──────────────────────────────────────────────────
const words = k => String(k).replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const SECRET_NAME = /^(pan|cvc2?|cvv2?|cid|csc|iban|ssn|itin)$/;
const NAMED = [/\b(card|cc|creditcard|debitcard) ?(number|num|no|pan)\b/, /\b(card|cc) ?(cvc|cvv|code|security code|pin)\b/, /\bsecurity code\b/, /\b(account|acct) ?(number|num|no)\b/, /\baccount ?no\b/,
  /\brouting( ?(number|num|no|transit))?\b/, /\bsort code\b/, /\bbank account( id)?\b/, /\bsocial security\b/, /\b(cardnumber|accountnumber|routingnumber|ccnum|ccnumber|acctnum)\b/, /\btrack ?[12]\b/];
const HOLDERS = /\b(card|creditcard|debitcard|bank|bank account|ach|routing|payment method details)\b/;
const luhn = d => { let sum = 0; for (let i = 0; i < d.length; i++) { let n = +d[d.length - 1 - i]; if (i % 2) { n *= 2; if (n > 9) n -= 9; } sum += n; } return sum % 10 === 0; };
// Every card brand's own beginning and length, so a long payment id that happens to pass the check digit is left alone.
const BRANDS = [/^4\d{12}(\d{3}){0,2}$/, /^(5[1-5]\d{14}|2(22[1-9]|2[3-9]\d|[3-6]\d\d|7[01]\d|720)\d{12})$/, /^3[47]\d{13}$/, /^(6011|65\d\d|64[4-9]\d|622\d)\d{12}(\d{3})?$/, /^3(0[0-5]|[689]\d)\d{11}(\d{2})?$/, /^35(2[89]|[3-8]\d)\d{12}(\d{3})?$/, /^(5[0678]|6\d)\d{10,17}$/, /^62\d{14,17}$/];
const isCard = d => d.length >= 12 && d.length <= 19 && !/^(\d)\1+$/.test(d) && luhn(d) && BRANDS.some(b => b.test(d));
const RUN = /(?<![A-Za-z0-9])\d(?:[ .\-_/]{0,2}\d){11,18}(?![A-Za-z0-9])/g;
const IBAN = /(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?(?![A-Za-z0-9])/g;
const ibanOk = s => {
  const t = s.replace(/ /g, "");
  if (t.length < 15 || t.length > 34) return false;
  let r = 0;
  for (const c of t.slice(4) + t.slice(0, 4)) for (const d of (/\d/.test(c) ? c : String(c.charCodeAt(0) - 55))) r = (r * 10 + +d) % 97;
  return r === 1;
};
// With letters stuck to either end (PAN4242...). An id that mixes letters and digits all through is left alone.
const GLUED = /(?<![A-Za-z0-9])([A-Za-z]{0,12})(\d{12,19})([A-Za-z]{0,12})(?![A-Za-z0-9])/g;
const scrubText = s => s.replace(RUN, m => (isCard(m.replace(/\D/g, "")) ? HIDDEN : m)).replace(GLUED, (m, a, d, b) => (isCard(d) ? a + HIDDEN + b : m)).replace(IBAN, m => (ibanOk(m) ? HIDDEN : m));
// The last four on their own, or "true", tell nobody the number.
const givesNumber = v => (typeof v === "string" && v.replace(/\D/g, "").length > 4) || (typeof v === "string" && /^\d{3,4}$/.test(v));

function scrub(body) {
  let removed = 0;
  const go = (v, key, holder) => {
    if (Array.isArray(v)) return v.map(x => go(x, key, holder));
    if (v && typeof v === "object") { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = go(x, k, HOLDERS.test(words(key).join(" ")) || (holder && !/[a-z]/i.test(k))); return o; }
    if (typeof v !== "string" || v === "") return v;
    const w = words(key), name = w.join(" ");
    const last4 = /\b(last ?4|last four|last4)\b/.test(name);
    const secret = !last4 && (w.some(x => SECRET_NAME.test(x)) || NAMED.some(re => re.test(name)) || (holder && /^(number|num|no|pan|code|account|routing)$/.test(name)));
    if (secret && givesNumber(v)) { removed++; return HIDDEN; }
    const t = scrubText(v);
    if (t !== v) removed++;
    return t;
  };
  const out = go(body, "", false);
  return { body: out, removed };
}

// The same bytes to the same connection are the same message. With a number blanked, the hash is keyed: a plain one beside
// everything else in the message would let somebody holding the database work the number out.
function hashOf(sourceId, text, removed) {
  const key = process.env.STEWARD_CREDENTIAL_KEY || process.env.JWT_SECRET || "";
  return (removed ? crypto.createHmac("sha256", key) : crypto.createHash("sha256")).update(sourceId + "\n" + text).digest("hex");
}

// ── FIELDS AND PATHS ───────────────────────────────────────────────────────
// A path is a list of names and positions: ["donor","email"], ["items",1,"amount"]. "^" first: outside the list of gifts.
const pathText = p => (p || []).filter(x => x !== "^").join(".");
function at(root, path) {
  let v = root;
  for (const k of path) { if (v == null || typeof v !== "object" || !Object.prototype.hasOwnProperty.call(v, k)) return undefined; v = v[k]; }
  return v;
}
function leavesOf(v, path = [], out = [], cap = 400) {
  if (out.length >= cap) return out;
  if (v && typeof v === "object") { for (const k of Object.keys(v)) leavesOf(v[k], [...path, Array.isArray(v) ? Number(k) : k], out, cap); return out; }
  out.push({ path, value: v == null ? "" : String(v) });
  return out;
}
function mapLeaves(v, fn) {
  if (Array.isArray(v)) return v.map(x => mapLeaves(x, fn));
  return v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapLeaves(x, fn)])) : fn(v);
}

module.exports = { NotReadable, HIDDEN, ERASED, parseBody, scrub, scrubText, hashOf, words, pathText, at, leavesOf, mapLeaves };
