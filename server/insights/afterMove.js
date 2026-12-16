// server/insights/afterMove.js · THANKS-1 item 4. WHEN NO CARD HAS A MOVE, WHAT COMES NEXT, AND WHY.
//
// The fleet (23 Nov, prod): a $25 second gift retired "First gift, no second yet" and the
// profile said only "Nothing due for Quill right now." The second gift moves the giver from
// the second rung to retain, and no retain card speaks until they go quiet, so the panel
// went blank with no reason. Now, when nextMoveFor has nothing, the profile is told the
// step the rules still give, read live from the gifts (never the stored deck, which may be
// rebuilding):
//   · their newest gift waits for a thank-you (shared/numbers/thanks.js AWAITING, the one
//     rule): thank them for it, before any new ask;
//   · otherwise: nothing is due, and why (the newest gift is thanked, and the cards speak
//     again when their usual time to give passes or they give more than before).
// Answers null for a person with no gift (the profile's own empty states say that).
"use strict";
const { COUNTED } = require("../../shared/numbers/giftCount");
const { AWAITING } = require("../../shared/numbers/thanks");
const { WAITING } = require("../../shared/numbers/thankBacklog");   // HONEST-15: the gifts Home counts as waiting, from the day the org started with Steward
// POLISH-15 item 6: the gift has an open thank-you task (thankYouOnce.js stamps it with thanks_gift_id).
const OPEN_THANK_TASK = g => `EXISTS (SELECT 1 FROM tasks tt WHERE tt.org_id = ${g}.org_id AND tt.thanks_gift_id = ${g}.id AND tt.done = 0 AND tt.voided_at IS NULL)`;

// NUMBERS-11 item 4 (W-1128-Donors-01) made this line name the gift the rail's thank-you thread opened on. HONEST-9
// item 6 turned it round: the thread's step now names the newest gift still waiting (server/tasks/thankGift.js), and
// so does this line, so the two are still one step about one gift, and it is this year's gift, not 2016's.

// `selfId`: whose profile asks. In a household each member's rail shows their own thank-you step, so a gift of
// theirs with an open step comes before another member's (NUMBERS-11: household1 §7 named the other member's).
async function afterMove(query, orgId, ids, selfId = null) {
  if (!ids || !ids.length) return null;
  const rows = await query(
    `SELECT g.id, g.donor_id, gd.name AS giver, LEFT(g.date,10) AS date, ROUND(g.amount*100)::bigint AS cents, ${AWAITING("g")} AS awaiting, (gd.deceased IS NOT TRUE AND ${WAITING("g", "gd")}) AS counted,
            ${OPEN_THANK_TASK("g")} AS open_task
       FROM gifts g JOIN donors gd ON gd.id = g.donor_id AND gd.org_id = g.org_id AND gd.deleted_at IS NULL AND gd.erased_at IS NULL   -- SAFE-7: nor an erased one's; ONE-MOVE-1: a trashed person's gifts drive no step
      WHERE g.org_id = ? AND g.donor_id = ANY(?::text[]) AND ${COUNTED("g")} AND g.date IS NOT NULL
      ORDER BY g.date DESC, g.created_at DESC, g.id DESC`, [await require("../../shared/numbers/stewardStart").stewardStartFor(query, orgId), orgId, ids]);
  if (!rows.length) return null;
  const last = rows[0];
  // POLISH-15 item 6 (W-1127-Settings-01): the profile's rail lists the open thank-you task, which
  // names the gift it was made for ("Thank Rufus · $325 just came in"), while this line named the
  // newest gift ($25). With an open thank-you task for a gift that still waits, this line names
  // that gift, so the two Next step lines are one step about one gift.
  // HONEST-9 item 6: the line names what the rail's thank-you step names (server/tasks/thankGift.js): the newest gift
  // of this person still waiting. POLISH-15's open-task preference named an older gift beside the rail's newer one.
  // HONEST-15 item 1: the newest gift being thanked hid an older one that was not; the newest WAITING gift is the step.
  const wait = rows.filter(r => r.awaiting === true && (last.awaiting === true || r.counted === true)), own = wait.filter(r => r.donor_id === selfId);
  const pick = own[0] || wait.find(r => r.open_task === true) || (last.awaiting !== true && wait[0]) || last;
  // ONE-MOVE-1 item 2: whose gift it is, so another member of the household is never thanked for it by name
  // TRUST-3 item 4 (fleet: "profile Next banner names only one gift for a two-gift donor"): every gift of the same
  // giver still waiting for thanks is named, newest last, so a thank-you for two gifts says both.
  // HONEST-9 item 6: the gifts named are the year up to the gift picked. Eleven Sep 15 gifts typed at once for one
  // person (2016 to 2026) named "Sep 15, 2016" beside this year's; an older one still unthanked is counted, not named.
  const yearBefore = pick.date ? new Date(Date.parse(pick.date + "T12:00:00Z") - 365 * 864e5).toISOString().slice(0, 10) : null;
  const allWaiting = pick.awaiting === true ? rows.filter(r => r.awaiting === true && r.donor_id === pick.donor_id) : [];
  const waiting = allWaiting.filter(r => !yearBefore || String(r.date) >= yearBefore).reverse();
  return words({ giftId: pick.id, giverId: pick.donor_id, giver: pick.giver || null, date: pick.date, cents: Number(pick.cents),
    nth: pick === last ? rows.length : 0, awaiting: pick.awaiting === true,
    waitingGifts: waiting.map(r => ({ giftId: r.id, cents: Number(r.cents), date: r.date })), olderWaiting: allWaiting.length - waiting.length });
}

// The words, server-side so Home's first look carries no extra JavaScript (perf-app's budget).
// The client puts the person's first name into `Next: thank <name> for the <amount> gift on <day>.`
const money = c => { const v = Math.abs(Number(c) || 0) / 100; return "$" + v.toLocaleString("en-US", v % 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {}); };
const dayWords = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || "")) ? new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "";
function words(a) {
  const amount = money(a.cents), day = dayWords(a.date), on = `${amount} on ${day}`, second = a.nth === 2;
  const why = a.awaiting
    ? (second ? "It is their second gift, so the first-gift move is finished, and it isn't thanked yet. A thank-you comes before any new ask."
              : "It isn't thanked yet. A thank-you comes before any new ask.")
    : `${second ? `Their second gift (${on}) finished the first-gift move, and it is thanked.` : `Their last gift (${on}) is thanked.`} Steward suggests the next step when their usual time to give passes or their giving grows.`;
  const each = (a.waitingGifts || []).map(g => `the ${money(g.cents)} gift on ${dayWords(g.date)}`);
  // "the $50 gift on Nov 1, 2026 and the $25 gift on Nov 20, 2026": the one the banner and the thank-you name
  const thankWords = each.length > 1 ? `${each.slice(0, -1).join(", ")} and ${each[each.length - 1]}` : `the ${amount} gift on ${day}`;
  const older = Number(a.olderWaiting) || 0;
  const olderWords = older ? ` ${older} older ${older === 1 ? "gift, more than a year before it, is" : "gifts, more than a year before it, are"} not thanked either.` : "";
  const whyMany = (each.length > 1 ? `None of these ${each.length} gifts is thanked yet. A thank-you comes before any new ask.` : null);
  if (olderWords && a.awaiting) return { ...a, thank: a.awaiting, amount, day, thankWords, why: (whyMany || why) + olderWords };
  return { ...a, thank: a.awaiting, amount, day, thankWords, why: whyMany || why };
}

module.exports = { afterMove };
