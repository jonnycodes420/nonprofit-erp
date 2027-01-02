// server/org/apiInput.js · FIX-110. WHAT ANOTHER TOOL SENDS, READ OR REFUSED WITH A SENTENCE IT CAN SHOW.
//
// POST /api/v1/people and /gifts. An amount is read by the one reader (shared/numbers/amount.js) and never rounded: 25.999 was
// saved as $26.00 and 0.001 as $0.00. A person who is on file has their blanks filled, and nothing they have is replaced.
"use strict";
const { query, run, withAdvisoryLock } = require("../../db");
const AMOUNT = require("../../shared/numbers/amount");
const { LIVE } = require("../../shared/numbers/money");
const { newId } = require("../shared/newId");
const { inLine } = require("../shared/inLine");

const MOST = 100000000;   // dollars: ck_gifts_amount_within_cap
const tooMuch = what => `The most the ${what} can be is $${MOST.toLocaleString("en-US")}.`;
const dollarsLike = (what, like) => `Send the ${what} in dollars and cents, like ${like}.`;

// A word or a number somebody sent; anything else (a list, an object) is nothing.
const text = (v, max) => (typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, max) : "");

// Dollars and cents and nothing else: "75 EUR" was saved as $75.00 and "5k" as $5,000.00. A bare number is what it is.
const DOLLARS = /^[-(+]?\s*(?:USD\s*)?[-+]?\$?\s*[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d{0,2})?\s*(?:USD)?\)?$/i;
// A script that adds 1.10 three times sends 3.3000000000000003. That is $3.30; 25.999 is not a cent, and stays refused.
const tidy = v => (typeof v === "number" && Number.isFinite(v) ? Number(v.toPrecision(12)) : v);

// { cents } or { message }. More than two decimals is refused, never rounded.
function dollars(v, { what = "amount", like = "25.00", zero = false } = {}) {
  const s = text(tidy(v), 60), { cents } = DOLLARS.test(s) ? AMOUNT.readAmount(s) : {};
  if (typeof v === "number" && v > MOST) return { message: tooMuch(what) };
  if (cents != null && cents < 0) return { message: `The ${what} can't be negative.` };
  if (cents == null || (!cents && !zero)) return { message: dollarsLike(what, like) };
  return cents > MOST * 100 ? { message: tooMuch(what) } : { cents };
}

// The day, or the sentence. A time after it is dropped.
function day(v) {
  const s = text(v, 40).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return { message: "A gift needs a date as YYYY-MM-DD." };
  const at = new Date(`${s}T00:00:00Z`);   // Feb 31 reads back as Mar 3, or as no day
  return !isNaN(at) && at.toISOString().slice(0, 10) === s && s >= "1000" ? { date: s } : { message: "That date isn't a real day. Send it as YYYY-MM-DD." };
}

// ── The person ───────────────────────────────────────────────────────────────────────────────────────────────────
const PLACE = ["city", "state", "zip"], FIELDS = ["name", "phone", ...PLACE];
const words = v => String(v ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const digits = v => { const d = String(v ?? "").replace(/\D/g, ""); return d.length === 11 && d[0] === "1" ? d.slice(1) : d; };
// "(555) 010-0142" and 5550100142 are one number; an extension or anything short is compared as written.
const phoneOf = v => (/[a-z]/i.test(String(v ?? "")) || digits(v).length < 7 ? words(v) : digits(v));
const alike = (field, a, b) => (field === "phone" ? phoneOf(a) === phoneOf(b) : words(a) === words(b));

// Who this is: the person with that email, or with none sent, the only one with this exact name and phone together.
async function onFile(orgId, sent) {
  // Somebody live only: an address in the Trash or merged away makes a new record that keeps its do-not marks (FIX-104's rule).
  if (sent.email) return (await query(`SELECT d.id FROM donors d WHERE d.org_id = ? AND ${LIVE("d")} AND LOWER(TRIM(d.email)) = ? ORDER BY d.created_at ASC NULLS LAST, d.id LIMIT 1`, [orgId, sent.email]))[0] || null;
  if (!sent.phone) return null;
  const same = (await query(`SELECT d.id, d.phone FROM donors d WHERE d.org_id = ? AND ${LIVE("d")} AND LOWER(TRIM(d.name)) = ? AND COALESCE(TRIM(d.phone), '') <> ''`,
    [orgId, sent.name.toLowerCase()])).filter(d => alike("phone", d.phone, sent.phone));
  return same.length === 1 ? same[0] : null;
}

// sent: { name, email, phone, city, state, zip }, blanks as "". Answers { id, created, changed, kept }, or { busy } when its turn didn't come.
async function savePerson(orgId, sent, who) {
  const lock = sent.email ? `donor:${orgId}:${sent.email}` : `person:${orgId}:${words(sent.name)}:${phoneOf(sent.phone)}`;
  const work = async () => {
    const hit = await onFile(orgId, sent);
    if (!hit) {
      const id = newId("d");
      await run(`INSERT INTO donors (id,org_id,name,email,phone,city,state,zip,stage,person_types,created_by,created_by_name)
                 VALUES (?,?,?,?,?,?,?,?, 'prospect', '["donor"]'::jsonb, ?, ?)`,
        [id, orgId, sent.name, sent.email || null, sent.phone || null, sent.city || null, sent.state || null, sent.zip || null, who.id, who.name]);
      return { id, created: true, changed: false, kept: [] };
    }
    const [had] = await query(`SELECT ${FIELDS.join(", ")}, address_unmailable FROM donors WHERE id = ? AND org_id = ?`, [hit.id, orgId]);
    const differs = f => !!sent[f] && !!words(had[f]) && !alike(f, had[f], sent[f]);
    // A city, state and ZIP are one place: when one she has is another place's, none of them is filled.
    const elsewhere = PLACE.some(differs), leave = f => differs(f) || (elsewhere && PLACE.includes(f) && !!sent[f] && !words(had[f]));
    const kept = FIELDS.filter(leave), blank = FIELDS.filter(f => sent[f] && !words(had[f]) && !leave(f));
    // The blank is looked at again in the write: what she typed a moment ago stays.
    if (blank.length) await run(`UPDATE donors SET ${blank.map(f => `${f} = CASE WHEN COALESCE(TRIM(${f}), '') = '' THEN ? ELSE ${f} END`).join(", ")}, updated_at = NOW() WHERE id = ? AND org_id = ?`,
      [...blank.map(f => sent[f]), hit.id, orgId]);
    // FIX-183: a city, state or ZIP where there was none makes it another address, so mail may reach it now
    if (had.address_unmailable && blank.some(f => PLACE.includes(f))) await require("../donors/addressMark").clear(run, orgId, hit.id);
    return { id: hit.id, created: false, changed: blank.length > 0, kept };
  };
  if (!sent.email && !sent.phone) return work();
  const r = await inLine(lock, () => withAdvisoryLock(lock, work));   // copies wait here, not on the pool
  return r.ran ? r.value : { busy: true };
}

module.exports = { text, dollars, day, savePerson };
