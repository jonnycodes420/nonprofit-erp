// shared/brandKit.js — COMMS-2. The org's brand kit and its template library.
//
// The palette, the template kinds with Steward's starting wording, and the
// merge fields are defined ONCE here: the Settings brand kit, the template
// editor's picker and preview, and the server's renderer all read this file.
//
// STEWARD'S STARTING WORDING IS A STARTING POINT. A template shows "Not yet
// reviewed" until a person at the org has saved it, because a letter that goes
// out in an organisation's name should be in its own words.

// Two colours, from a palette that is already legible on cream and white (the
// same accents Settings offers for the app). No free hex: a brand colour a
// reader cannot read on a printed letter is not a brand colour.
import { greetMerge } from "./greeting.js";

export const PALETTE = Object.freeze([
  { hex: "#0d5c3a", name: "Emerald" },
  { hex: "#0f1a12", name: "Ink" },
  { hex: "#c9a84c", name: "Brass" },
  { hex: "#7c3a12", name: "Rust" },
  { hex: "#3f5c8a", name: "Slate" },
  { hex: "#6b3f8a", name: "Plum" },
  { hex: "#8a5a1f", name: "Ochre" },
]);
export const PALETTE_HEX = PALETTE.map(p => p.hex);
export const isPaletteColour = c => PALETTE_HEX.includes(String(c || "").toLowerCase());

export const DEFAULT_TAX_LANGUAGE = (legalName) =>
  `${legalName || "This organization"} is a tax-exempt organization. No goods or services were provided in exchange for your giving unless it says so here. Please keep this for your tax records.`;

// ── MERGE FIELDS ────────────────────────────────────────────────────────────
// Each is filled from the donor's own record. A template that uses a field this
// donor has no value for renders with that field listed as missing, so the
// preview shows the gap instead of printing an empty space.
export const MERGE_FIELDS = Object.freeze([
  { key: "first_name",      label: "First name",                  sample: "Margaret" },
  { key: "full_name",       label: "Full name",                   sample: "Margaret Chen" },
  { key: "gift_amount",     label: "The gift this letter is about (the first gift in a first-gift thank-you, else the latest)", sample: "$250" },
  { key: "gift_date",       label: "Date of that gift",           sample: "September 14, 2026" },
  // TRUTH-6: each gift named for what it is (shared/numbers/giftFacts.js).
  { key: "first_gift_amount",   label: "Their first gift",        sample: "$100" },
  { key: "first_gift_date",     label: "Date of their first gift", sample: "September 14, 2024" },
  { key: "last_gift_amount",    label: "Their latest gift",       sample: "$250" },
  { key: "last_gift_date",      label: "Date of their latest gift", sample: "September 14, 2026" },
  { key: "largest_gift_amount", label: "Their largest gift",      sample: "$2,500" },
  { key: "largest_gift_date",   label: "Date of their largest gift", sample: "February 11, 2026" },
  { key: "fund",            label: "Fund of that gift",           sample: "Youth Arts Access" },
  { key: "tribute",         label: "In memory or honor of",      sample: "in memory of Walter Chen" },
  { key: "year",            label: "This year",                   sample: "2026" },
  { key: "year_total",      label: "Given this year",             sample: "$1,250" },
  { key: "lifetime_total",  label: "Given in all",                sample: "$4,800" },
  { key: "monthly_amount",  label: "Their monthly gift",          sample: "$25" },
  { key: "event_name",      label: "Last event they came to",     sample: "Harbor Lights Gala" },
  { key: "volunteer_hours", label: "Volunteer hours this year",   sample: "36" },
  // VOL-PAGE-1: the shift a volunteer email is about, and the group a leader
  // signed up. Filled from the sign-up, never typed.
  { key: "shift_name",      label: "The shift",                   sample: "Saturday studio setup" },
  { key: "shift_when",      label: "When the shift is",           sample: "Saturday, October 17, 9am to noon" },
  { key: "shift_where",     label: "Where the shift is",          sample: "12 Wharf Street" },
  { key: "group_name",      label: "Their group",                 sample: "St. Peter's youth group" },
  { key: "group_size",      label: "How many in the group",       sample: "12" },
  { key: "org_name",        label: "Organization name",           sample: "Harborlight Youth Collective" },
  { key: "signature",       label: "Signature block",             sample: "Dana Reyes\nExecutive Director" },
  { key: "org_address",     label: "Organization address",        sample: "12 Wharf Street, Salem, MA 01970" },
  { key: "tax_language",    label: "Tax language",                sample: "Harborlight Youth Collective is a tax-exempt organization." },
]);
export const MERGE_KEYS = MERGE_FIELDS.map(f => f.key);

// ── THE LIBRARY ─────────────────────────────────────────────────────────────
// `channel` says how it goes out: an email becomes a draft a person sends; a
// letter prints. Plain and warm, short, and no em dashes.
export const TEMPLATE_KINDS = Object.freeze([
  { kind: "thanks_first", label: "Thank you: first gift", channel: "letter",
    subject: "Thank you, {{first_name}}",
    body: "Dear {{first_name}},\n\nThank you for your first gift to {{org_name}}, {{first_gift_amount}} on {{first_gift_date}}. It goes straight into the work, and we are glad you are part of it.\n\nWe will write now and then to tell you what your gift made possible.\n\nWith thanks,\n{{signature}}" },
  { kind: "thanks_renewal", label: "Thank you: renewal", channel: "letter",
    subject: "Thank you again, {{first_name}}",
    body: "Dear {{first_name}},\n\nThank you for giving again. Your gift of {{gift_amount}} means you have now given {{lifetime_total}} to {{org_name}}, and every year of it has counted.\n\nWith thanks,\n{{signature}}" },
  { kind: "thanks_monthly", label: "Thank you: monthly gift", channel: "email",
    subject: "Thank you for giving every month",
    body: "Dear {{first_name}},\n\nThank you for your monthly gift of {{monthly_amount}}. Gifts that arrive every month are the ones we can plan around, and yours does exactly that.\n\nWith thanks,\n{{signature}}" },
  { kind: "thanks_major", label: "Thank you: major gift", channel: "letter",
    subject: "Thank you, {{first_name}}",
    body: "Dear {{first_name}},\n\nThank you for your gift of {{gift_amount}}. A gift of this size changes what we can do this year, and I wanted to thank you myself.\n\nI would like to show you what it makes possible. I will be in touch to find a time.\n\nWith gratitude,\n{{signature}}" },
  { kind: "thanks_memorial", label: "Thank you: memorial gift", channel: "letter",
    subject: "Thank you for your gift",
    body: "Dear {{first_name}},\n\nThank you for your gift of {{gift_amount}}, {{tribute}}. It is a generous way to remember someone, and we are honored you chose {{org_name}}.\n\nWith sympathy and thanks,\n{{signature}}" },
  { kind: "receipt", label: "Receipt", channel: "email",
    subject: "Your receipt from {{org_name}}",
    body: "Dear {{first_name}},\n\nThank you for your gift of {{gift_amount}} on {{gift_date}}. Your receipt is attached.\n\n{{tax_language}}\n\n{{signature}}\n{{org_address}}" },
  { kind: "year_end", label: "Year-end statement", channel: "email",
    subject: "Your {{year}} giving statement",
    body: "Dear {{first_name}},\n\nThank you for everything you gave to {{org_name}} in {{year}}. Your statement for the year is attached: {{year_total}} in all.\n\n{{tax_language}}\n\nWith thanks,\n{{signature}}" },
  { kind: "lapsed", label: "Lapsed donor note", channel: "letter",
    subject: "We have missed you, {{first_name}}",
    body: "Dear {{first_name}},\n\nIt has been a while since we heard from you, and I wanted to say hello. You have given {{lifetime_total}} to {{org_name}} over the years, and it mattered.\n\nIf you would like to hear what we are doing now, I would be glad to tell you.\n\nWarmly,\n{{signature}}" },
  { kind: "event_followup", label: "Event follow-up", channel: "email",
    subject: "Thank you for coming",
    body: "Dear {{first_name}},\n\nThank you for coming to {{event_name}}. It was good to see you there.\n\nWith thanks,\n{{signature}}" },
  { kind: "volunteer_thanks", label: "Volunteer thank-you", channel: "email",
    subject: "Thank you for your time",
    body: "Dear {{first_name}},\n\nThank you for the {{volunteer_hours}} hours you have given {{org_name}} this year. Time is the hardest thing to give, and you gave it.\n\nWith thanks,\n{{signature}}" },
  // VOL-PAGE-1 · THE OTHER VOLUNTEER EMAILS. Each is a draft a person reviews
  // and sends; the reminder is the words VOL-1's day-before draft now uses.
  { kind: "volunteer_confirm", label: "Volunteer shift confirmation", channel: "email",
    subject: "You are signed up: {{shift_name}}",
    body: "Dear {{first_name}},\n\nThank you for signing up to help with {{org_name}}. You are on {{shift_name}}, {{shift_when}}.\n\nWhere: {{shift_where}}.\n\nIf anything changes, reply to this and we will sort it out.\n\nWith thanks,\n{{signature}}" },
  { kind: "volunteer_reminder", label: "Volunteer reminder, the day before", channel: "email",
    subject: "Tomorrow: {{shift_name}}",
    body: "Dear {{first_name}},\n\nA reminder that you are on {{shift_name}} tomorrow, {{shift_when}}.\n\nWhere: {{shift_where}}.\n\nIf you cannot make it, reply to this and we will find somebody.\n\nThank you,\n{{signature}}" },
  { kind: "volunteer_miss_you", label: "Volunteer: we miss you", channel: "email",
    subject: "We miss you, {{first_name}}",
    body: "Dear {{first_name}},\n\nIt has been a few months since your last shift with {{org_name}}, and we have missed you. There are new dates coming up, and you would be very welcome back whenever it suits you.\n\nWith thanks,\n{{signature}}" },
  { kind: "volunteer_group_leader", label: "Volunteer group leader confirmation", channel: "email",
    subject: "Your group is signed up: {{group_name}}",
    body: "Dear {{first_name}},\n\nThank you for bringing {{group_name}} to {{org_name}}. We have you down for {{group_size}} people on {{shift_name}}, {{shift_when}}.\n\nWe will be in touch to plan the day together. If your numbers change, reply to this.\n\nWith thanks,\n{{signature}}" },
]);
export const KIND_KEYS = TEMPLATE_KINDS.map(t => t.kind);
export const kindDef = k => TEMPLATE_KINDS.find(t => t.kind === k) || null;

// Fill {{field}} tokens. Unknown tokens are left as typed and reported; a
// known field with no value for this person is reported as missing.
export function renderTemplate(text, values) {
  const missing = new Set(), unknown = new Set();
  // FIX-46: a name field after "Dear" is the greeting (values.greeting).
  const out = greetMerge(String(text || ""), values && values.greeting).replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (m, k) => {
    const key = k.toLowerCase();
    if (!MERGE_KEYS.includes(key)) { unknown.add(key); return m; }
    const v = values ? values[key] : null;
    // FIX-57: the org's own address is never printed as "[org address]"; it is
    // left out and reported, and the screen says where to add it.
    if (v === null || v === undefined || v === "") { missing.add(key); return key === "org_address" ? "" : `[${key.replace(/_/g, " ")}]`; }
    return String(v);
  });
  return { text: missing.has("org_address") ? out.replace(/\n+$/, "") : out, missing: [...missing], unknown: [...unknown] };
}

// FIX-56 · THE SIGNATURE IS THE SENDER'S. {{signature}} is never a fact about
// the donor, so it is never "missing" for one. FIX-57: the person it is drafted
// for signs it first (the sender of a campaign, the assignee of a thank-you
// task, the user who opens a draft), from Settings, My profile; else the org's
// signature from Brand (name, title, extra line); else the org's name.
// `from` says which: "person", "brand" or "org", and `fromBrand:false` tells
// the screen to say where a signature is added. Never a donor's or a sample's.
export function personSignature(user) {
  const u = user || {};
  const block = String(u.sign_block || "").trim();
  if (block) return block;
  const name = String(u.sign_name || "").trim();
  if (!name) return "";
  return [name, u.sign_title, u.sign_phone].map(s => String(s || "").trim()).filter(Boolean).join("\n");
}
// FIX-75 item 3 (fleet: drafts signed "Walk Account" though the Brand kit signer was Rowena Hartsfield): the Brand kit's
// signer signs every draft and template, the same one receipts carry, whoever opens it. `user` is no longer read; with no
// signer saved it is the org's name and `missing: true`, and the screen says "No signer set. Add one in Brand kit."
// (server/core/signedBy.js). Never the account's name.
// eslint-disable-next-line no-unused-vars
export function senderSignature(org, user = null) {
  const o = org || {};
  const brand = [o.receipt_signature_name, o.receipt_signature_title, o.brand_signature_extra]
    .map(s => String(s || "").trim()).filter(Boolean).join("\n");
  return { text: brand || String(o.name || "").trim(), fromBrand: !!brand, from: brand ? "brand" : "org", missing: !String(o.receipt_signature_name || "").trim() };
}
// The columns personSignature reads, for a SELECT.
export const SIGN_COLUMNS = "id, name, sign_name, sign_title, sign_phone, sign_photo, sign_block";

// FIX-57 item 4 · NO PLACEHOLDER REACHES A DONOR. What renderTemplate leaves
// for a field with no value ("[org address]"), the email editor's unsigned
// block ("[your name]"), a {{field}} nobody filled, and a greeting with no name
// ("Dear ,"). The send gate holds a donor email that carries any of them
// (sendGate.js), and the draft routes refuse to make one. Returns what it
// found, as written. HTML comments (Outlook's "[if mso]") are not words.
const PLACEHOLDER_WORDS = new Set([...MERGE_KEYS.map(k => k.replace(/_/g, " ")), "your name"]);
// FIX-217: a greeting is a blank when nothing stands where the name goes: a space before the comma ("Dear ,"), or a comma that
// ends its line ("Hi,"). "Hello, Gus." and "Hi, Mrs. Lane," have a name and go. "Dear," is a blank wherever it stands, because
// nobody writes a name after it. In an email a tag that starts or ends a line does what a line break does.
const NEW_LINE_TAG = /<\/?(?:p|div|br|hr|h[1-6]|li|ul|ol|dl|dt|dd|table|thead|tbody|tfoot|tr|td|th|blockquote|pre|center|section|article|header|footer|main|address|body|html)\b[^>]*>/gi;
const NO_NAME = /\b(?:Dear\s*,|(?:Hi|Hello)(?:\s+,|,(?=[^\S\n]*(?:\n|$))))/g;
export function placeholdersIn(...texts) {
  const found = new Set();
  for (const t of texts) {
    const s = String(t || "").replace(/<!--[\s\S]*?-->/g, " ").replace(NEW_LINE_TAG, "\n").replace(/<[^>]+>/g, " ").replace(/&(?:nbsp|#160|#xa0);/gi, " ");
    for (const m of s.matchAll(/\[([a-z][a-z ]{1,30})\]/gi)) if (PLACEHOLDER_WORDS.has(m[1].toLowerCase())) found.add(m[0]);
    for (const m of s.matchAll(/\{\{\s*[a-z_]+\s*\}\}/gi)) found.add(m[0]);
    // ATLAS-10 item 5: a blank she fills ("[add your video link]", "[add the date of your visit]") is never sent unfilled.
    for (const m of s.matchAll(/\[(add [a-z0-9 ,'’-]{2,60})\]/gi)) found.add(m[0]);
    for (const m of s.matchAll(NO_NAME)) found.add(m[0].replace(/\s+/g, " "));
  }
  return [...found];
}

// The unknown tokens in a template, for refusing a save that would print one.
export function unknownFields(text) {
  return renderTemplate(text, Object.fromEntries(MERGE_KEYS.map(k => [k, "x"]))).unknown;
}
