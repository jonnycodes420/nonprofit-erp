// server/core/signedBy.js · FIX-75 item 3. EVERY DRAFT IS SIGNED BY THE BRAND KIT SIGNER, FOR THE ORG'S CURRENT NAME.
//
// Fleet (d0065f2e, 52fc2fc2): the Brand kit signer was Rowena Hartsfield, yet every thank-you draft (gift, milestone,
// Atlas) thanked the gift "to Staging walk (made-up people)" and signed "Walk Account", and templates printed "Walk
// Account" over a "Your title" placeholder. Two causes: a draft's words were written with the org's name of the day it
// was made (staging was renamed Alderwick Woods Trust since: 383 of 406 open drafts still named the old one), and the
// read signed it with whoever opened the queue (POLISH-2, FIX-57: her own signature ahead of Brand's).
//
// The rule now: drafts, templates, letters, receipts and statements read the signer, title and org name from ONE place
// at the moment they are drawn: the Brand kit (orgs.receipt_signature_name / _title / brand_signature_extra, the columns
// receipts already read) and the org's name a donor sees (the portal display name, else orgs.name). Never text stored
// when the draft was made, and never the account's name. With no signer in the Brand kit the draft is signed with the
// org's name only, says so in the editor ("No signer set. Add one in Brand kit."), and Send waits.
//
// restate() changes only what it can recognise: a name the org was called before (orgs.former_names, kept by a trigger
// on every rename), and the lines under the sign-off when every one of them is a signer line (a colleague's name or
// title, a Brand kit line, an org name). Her own words are left as she wrote them.
"use strict";

const NO_SIGNER = "No signer set. Add one in Brand kit.";
// The sign-off a letter's signature sits under.
const SIGNOFF = /^(with\s+(many\s+|warm\s+|heartfelt\s+|deep\s+|our\s+)?(thanks|gratitude|appreciation|regards|love|warmth|wishes|warm wishes)|warmly|warm regards|kind regards|best regards|sincerely|gratefully|in gratitude|many thanks|thank you( again| so much)?|thanks( again)?|best( wishes)?|all the best|yours( truly| sincerely)?|blessings|cheers)\s*[,.!]?$/i;
const PLACEHOLDERS = ["your name", "your title", "[your name]", "[your title]", "the sender"];

const clean = s => String(s || "").trim();
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// "Staging walk (made-up people)" is also said "Staging walk"; a name with a note in brackets is matched without it.
const variants = name => { const n = clean(name); const core = n.replace(/\s*\([^)]*\)\s*$/, "").trim(); return [...new Set([n, core])].filter(v => v.length >= 4); };

// FIX-172: a person's own signature photo, when it is from this organization's media library, else null. Somebody in two
// organizations has one signature, and a photo picked in one is never shown in the other.
async function photoHere(query, path, orgId) {
  if (!path) return null;
  const [m] = await query("SELECT id FROM media_items WHERE asset_id=? AND org_id=? LIMIT 1", [String(path).split("/").pop(), orgId]);
  return m ? path : null;
}

// The org's signer and names, read once. `query` takes ? placeholders.
async function signerFor(query, orgId) {
  const [o] = await query(`SELECT name, legal_name, receipt_signature_name, receipt_signature_title, brand_signature_extra,
                                  COALESCE(former_names, ARRAY[]::text[]) AS former_names FROM orgs WHERE id = ?`, [orgId]);
  if (!o) return null;
  // The name a donor sees: the one rule every receipt and letter reads (server/boot/helpers-3.js donorFacingOrgName).
  const facing = require("../boot/share").ctx.donorFacingOrgName;
  o.display_name = facing ? await facing(orgId, o.name).catch(() => "") : "";
  const users = await query("SELECT name, sign_name, sign_title, sign_phone, sign_block FROM users WHERE org_id = ?", [orgId]);
  const orgName = clean(o.display_name) || clean(o.name);
  const name = clean(o.receipt_signature_name), title = clean(o.receipt_signature_title), extra = clean(o.brand_signature_extra);
  const current = new Set([orgName, clean(o.name), clean(o.legal_name)].filter(Boolean).map(s => s.toLowerCase()));
  // Former names: never one the org still goes by, and never one the current name contains ("Alder" in "Alderwick").
  const former = [...new Set((o.former_names || []).flatMap(variants))]
    .filter(v => !current.has(v.toLowerCase()) && ![...current].some(c => c.includes(v.toLowerCase())))
    .sort((a, b) => b.length - a.length);
  const known = new Set([...PLACEHOLDERS, ...current, ...former.map(f => f.toLowerCase()), name, title, extra,
    ...users.flatMap(u => [u.name, u.sign_name, u.sign_title, u.sign_phone, ...String(u.sign_block || "").split("\n")])]
    .map(s => clean(s).toLowerCase()).filter(Boolean));
  return { orgName, name, title, extra, missing: !name, former, known,
    lines: [name, title, extra].filter(Boolean),
    // What the editor says, and what the screen holds Send on.
    sentence: name ? null : NO_SIGNER };
}

// The words, as they are drawn today: former names said as the current one, and the signature under the sign-off the
// Brand kit's (with the org's name under it). Anything it does not recognise is left exactly as written.
function restate(body, s) {
  let text = String(body == null ? "" : body);
  if (!s || !text.trim()) return text;
  for (const f of s.former) text = text.replace(new RegExp(`(?<![\\w'])${esc(f)}(?![\\w])`, "gi"), s.orgName);
  const lines = text.split("\n");
  let at = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (SIGNOFF.test(lines[i].trim())) { at = i; break; }
  if (at < 0) return text;
  const tail = lines.slice(at + 1).map(l => l.trim());
  while (tail.length && !tail[tail.length - 1]) tail.pop();
  if (!tail.every(l => !l || s.known.has(l.toLowerCase()))) return text;
  return [...lines.slice(0, at + 1), ...s.lines, s.orgName].filter((l, i, a) => i <= at || l).join("\n");
}

// A template's signature block, drawn today: empty, a colleague's name or a placeholder becomes the Brand kit's signer.
function signBlocks(blocks, s) {
  if (!s || !Array.isArray(blocks)) return blocks;
  return blocks.map(b => {
    if (!b || b.type !== "signature") return b;
    const nm = clean(b.name).toLowerCase();
    if (nm && !s.known.has(nm)) return b;   // a name she typed that is nobody on staff: hers to keep
    return { ...b, name: s.name, title: s.name ? s.title : "", ...(s.missing ? { unsigned: true } : {}) };
  });
}

// The signature as lines under a sign-off: the Brand kit's signer, title and extra line, else the org's name.
async function signatureText(query, orgId) {
  const s = await signerFor(query, orgId);
  return s ? (s.lines.length ? s.lines.join("\n") : s.orgName) : "";
}

// The phones the staff sign with. A spreadsheet's reader never copies one onto a person (IMPORT-8).
const signPhones = async (query, orgId) => (await query("SELECT sign_phone FROM users WHERE org_id=? AND sign_phone IS NOT NULL AND sign_phone <> ''", [orgId])).map(r => r.sign_phone);

module.exports = { photoHere, signPhones, signerFor, restate, signBlocks, signatureText, NO_SIGNER, SIGNOFF };
