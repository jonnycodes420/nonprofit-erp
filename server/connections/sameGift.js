// server/connections/sameGift.js · CONNECT-5 item 4. IS THIS PAYMENT A GIFT STEWARD ALREADY HAS? ONE RULE.
//
// The read of a giving source, its preview, a file import, the gift form and a donation through Steward's own pages
// all ask this one question of this one function, so no two of them can disagree:
//   the same person (the record the door already matched, or the same email, or the same exact name), the same
//   cents, and a date within CROSS_SOURCE_DAY_WINDOW days.
// BUILD-92, CONNECT-2 and SQUARE-1 built it for giving sources inside server/boot/helpers-2.js; it moved here to be
// shared. What each door does with the answer is the door's own: a source, a file and the webhook write a question
// (gift_duplicate_questions), the form asks the person typing.
// Reads only. `query` takes ? placeholders.
"use strict";
const money = require("../money/cents");
const { NOT_CREDIT } = require("../money/creditTypes");

const CROSS_SOURCE_DAY_WINDOW = 2;
const FORM_DAY_WINDOW = 7;   // FIX-73 item 4: a gift typed by hand is asked about any gift of theirs of that amount this near
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const ISO = /^\d{4}-\d{2}-\d{2}$/;

// Does one of these two sources ride on the other (a person said "Donorbox sits on top of Stripe")? Either way round.
// A gift with no source has no id, and null === null is never "one stack".
function sourcesRideTogether(a, b) {
  if (!a || !b || !a.id || !b.id) return false;
  return a.sits_on_top_of === b.id || b.sits_on_top_of === a.id;
}

// What one run already knows, page after page, that the database may not say yet (a preview writes nothing).
const newPlanMemo = () => ({ keys: new Set(), asked: new Set(), settled: new Set() });

// rows: [{ donorId?, donorEmail, donorName, amountCents, occurredAt }] -> Map of row index -> the gift it looks like.
//   source     the giving source asking ({ id, provider, sits_on_top_of }): its own gifts are never looked at
//   keyPrefix  a gift already carrying an id under this prefix IS another payment from this door, so it is no match
//   ours       (hit) => true when that gift is another payment from this door too, known by something else (an API key's own
//              gifts carry the caller's reference in idempotency_key)
//   arrived    "any" (default); "form" (the gift form, giftOnFile.js) gifts that came in by a source, Stripe or a file,
//              else one of this person's own however it was entered (`onFile`), the email and name read from the record
//              it names, all in this one statement; "notFile" leaves out gifts a file brought in (a file
//              import: its own rule for those is server/imports/knownGifts.js); "notStripe" leaves out gifts paid
//              through Steward's own pages (the donation webhook: two of those are two payments)
//   after      only gifts written since then (a timestamp): the asking before it was answered already (recentGifts.js)
//   memo       what this run has already matched, so two equal payments are asked about two equal gifts
// Of several, one no open question is about goes first, then the nearest date.
async function findSameGifts(query, orgId, rows, { source = null, keyPrefix = null, ours: oursToo = null, arrived = "any", after = null, memo = newPlanMemo(), days = CROSS_SOURCE_DAY_WINDOW } = {}) {
  const found = new Map();
  const at = rows.map((r, n) => ({ r, n })).filter(x => ISO.test(String(x.r.occurredAt || "")) && x.r.amountCents > 0);
  if (!at.length) return found;
  const form = arrived === "form";
  const through = "(g.import_id IS NOT NULL OR g.giving_source_id IS NOT NULL OR g.stripe_payment_id IS NOT NULL)";
  // FIX-73 item 4 (fleet W68, W198): the form looked at a hand-typed gift only on the very same day, so a copy a day or
  // two out was saved unasked. Every gift of this person's in the window counts now, however it came in.
  const onDay = "(g.donor_id = r.did)";
  const hits = await query(
    `WITH r AS (SELECT u.n, u.did, ${form ? "LOWER(TRIM(COALESCE(p.email, ''))) AS email, LOWER(TRIM(COALESCE(p.name, ''))) AS name" : "u.email, u.name"}, u.cents, u.lo, u.hi, u.day
                  FROM unnest(?::int[], ?::text[], ?::text[], ?::text[], ?::bigint[], ?::text[], ?::text[], ?::text[]) AS u(n, did, email, name, cents, lo, hi, day)
                  ${form ? "JOIN donors p ON p.id = u.did AND p.org_id = ?" : ""}),
          who AS (SELECT r.n, d.id FROM r JOIN donors d ON d.org_id = ? AND r.did <> '' AND d.id = r.did WHERE d.deleted_at IS NULL AND d.erased_at IS NULL
                  UNION SELECT r.n, d.id FROM r JOIN donors d ON d.org_id = ? AND r.email <> '' AND LOWER(d.email) = r.email WHERE d.deleted_at IS NULL AND d.erased_at IS NULL
                  UNION SELECT r.n, d.id FROM r JOIN donors d ON d.org_id = ? AND r.name <> '' AND LOWER(TRIM(d.name)) = r.name WHERE d.deleted_at IS NULL AND d.erased_at IS NULL)
     SELECT r.n, g.id, LEFT(g.date, 10) AS date, g.donor_id, g.external_id, g.also_external_ids, g.idempotency_key, g.stripe_payment_id, g.import_id, g.created_by, g.created_by_name,
            ${form ? `NOT (${NOT_CREDIT("g")} AND ${through})` : "FALSE"} AS on_file, (SELECT gd.name FROM donors gd WHERE gd.id = g.donor_id AND gd.org_id = g.org_id) AS donor_name,
            s.id AS src_id, s.display_name AS src_name, s.provider AS src_provider, s.sits_on_top_of AS src_sits_on_top_of,
            EXISTS (SELECT 1 FROM gift_duplicate_questions q WHERE q.org_id = g.org_id AND q.existing_gift_id = g.id
                       AND q.source_id IS NOT DISTINCT FROM ? AND q.status = 'open') AS asked
       FROM r JOIN who ON who.n = r.n
       JOIN gifts g ON g.org_id = ? AND g.donor_id = who.id AND ROUND(g.amount * 100) = r.cents AND LEFT(g.date, 10) BETWEEN r.lo AND r.hi
       LEFT JOIN giving_sources s ON s.id = g.giving_source_id AND s.org_id = g.org_id
      WHERE (?::text IS NULL OR g.giving_source_id IS DISTINCT FROM ?) AND g.refund_of IS NULL AND ${form ? `((${NOT_CREDIT("g")} AND ${through}) OR ${onDay})` : NOT_CREDIT("g")}
        ${arrived === "notFile" ? "AND g.import_id IS NULL" : arrived === "notStripe" ? "AND g.stripe_payment_id IS NULL" : ""}
        AND (?::timestamptz IS NULL OR g.created_at > ?::timestamptz)`,
    [at.map(x => x.n), at.map(x => x.r.donorId || ""), at.map(x => String(x.r.donorEmail || "").trim().toLowerCase()), at.map(x => String(x.r.donorName || "").trim().toLowerCase()),
     at.map(x => x.r.amountCents), at.map(x => addDays(x.r.occurredAt, -days)), at.map(x => addDays(x.r.occurredAt, days)), at.map(x => x.r.occurredAt),
     ...(form ? [orgId] : []), orgId, orgId, orgId, source ? source.id : null, orgId, source ? source.id : null, source ? source.id : null, after, after]);
  const ours = k => !!keyPrefix && String(k || "").startsWith(keyPrefix);
  const apart = (h, row) => Math.abs(Date.parse(h.date) - Date.parse(row.occurredAt));
  const byRow = new Map();
  for (const h of hits) byRow.set(h.n, [...(byRow.get(h.n) || []), h]);
  for (const { r: row, n } of at) {
    const mine = (byRow.get(n) || []).filter(h => !ours(h.external_id) && !(h.also_external_ids || []).some(ours) && !(oursToo && oursToo(h)) && !memo.settled.has(h.id));
    mine.sort((a, b) => (Number(a.on_file) - Number(b.on_file)) || (Number(a.asked || memo.asked.has(a.id)) - Number(b.asked || memo.asked.has(b.id)))
      || apart(a, row) - apart(b, row) || (a.id < b.id ? -1 : 1));
    if (!mine.length) continue;
    found.set(n, mine[0]);
    const rides = mine[0].src_id && sourcesRideTogether(source, { id: mine[0].src_id, sits_on_top_of: mine[0].src_sits_on_top_of });
    (rides ? memo.settled : memo.asked).add(mine[0].id);
  }
  return found;
}

// ── THE WORDS ───────────────────────────────────────────────────────────────────────────────────────────────────
const enteredByHand = g => !g.src_id && !g.stripe_payment_id && !g.import_id && !/^system:/.test(String(g.created_by || ""));
const MONTHS = ["Jan", "Feb", "March", "April", "May", "June", "July", "Aug", "Sept", "Oct", "Nov", "Dec"];
// The money through the one renderer, the ".00" trimmed off the string, never the number rounded (money-cents §5).
const dollarsOf = cents => money.formatCents(cents).replace(/\.00$/, "");
// A day in another year than `day` says which year.
const dayOf = (date, day) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ""));
  return m ? `${MONTHS[+m[2] - 1]} ${+m[3]}${m[1] === String(day || "").slice(0, 4) ? "" : `, ${m[1]}`}` : String(date || "");
};
// The line on a question: the money, and the place the gift that is here came from.
function sameGiftSentence(amountCents, other, day) {
  const when = dayOf(other.date, day), same = `Looks like the same ${dollarsOf(amountCents)} gift`;
  if (other.src_id) return `${same} already here from ${other.src_name || other.src_provider} on ${when}.`;
  if (other.stripe_payment_id) return `${same} already here from Stripe on ${when}.`;
  if (enteredByHand(other)) return `${same} ${other.created_by_name ? `${other.created_by_name} entered by hand` : "entered by hand"}, dated ${when}.`;
  return `${same} already here${other.import_id ? " from a file you imported" : ""}, dated ${when}.`;
}
// FIX-73 item 4: the form's question names the gift and where it came from, whatever that is:
// "A $20 gift from Stripe on Dec 18 already exists. Same gift?"
function formSentence(amountCents, other, day, typedFor = null) {
  const from = other.src_id ? ` from ${other.src_name || other.src_provider}` : other.stripe_payment_id ? " from Stripe" : other.import_id ? " from a file you imported"
    : enteredByHand(other) ? ` ${other.created_by_name ? `${other.created_by_name} entered by hand` : "entered by hand"}` : "";
  const when = enteredByHand(other) ? `, dated ${dayOf(other.date, day)},` : ` on ${dayOf(other.date, day)}`;
  const whose = typedFor && other.donor_id !== typedFor ? ` for ${other.donor_name}` : "";
  const dollars = dollarsOf(amountCents);
  return `${/^\$(8|11\b|11,|18\b|18,)/.test(dollars) ? "An" : "A"} ${dollars} gift${whose}${from}${when} already exists. Same gift?`;
}

module.exports = { CROSS_SOURCE_DAY_WINDOW, FORM_DAY_WINDOW, formSentence, dollarsOf, findSameGifts, newPlanMemo, sourcesRideTogether, enteredByHand, sameGiftSentence };
