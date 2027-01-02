// server/donors/giftEdit.js · SAFE-2 item 2. EVERY FIELD A PERSON SAVES ON A GIFT IS KEPT, SHOWN AND REMOVABLE.
//
// Three things an edit to a gift owes the record, said once for both edit doors
// (PUT /gifts/:id, the gift's own fields; PUT /gifts/:id/extras, its soft credit,
// tribute and match):
//   · what the gift was and is, read the same way before and after (snapshot);
//   · a "Gift edited" line on the giver's timeline naming what changed;
//   · no audit row when the save changed nothing (req.audit.skip), so a Save
//     pressed on an untouched form leaves no false history.
// And the tribute's own rule: `tribute: null` takes it off the gift, and a tribute
// saved with nobody to tell drops the unsent notice to the family.
"use strict";
const { lazy } = require("../shared/lazy");   // FIX-304: each is looked up once, when it is first needed
const theirView = lazy(() => require("./theirView"));
const personHas = lazy(() => require("../core/personHas"));
const giftPerson = lazy(() => require("../../shared/numbers/giftPerson"));
const creditKept = lazy(() => require("../../shared/numbers/creditKept"));
const { query, run } = require("../../db");
const { inAmbientTransaction } = require("../db/query");
const TL = require("./timelineLine");
const { lineMoney } = require("./timelineLine");
const { storedGiftType } = require("../money/giftTypeStored");
const { methodValue } = require("../../shared/giftMethods.js");

// Columns that are the gift's own facts. An edit that moves none of these, its
// fund lines, its tribute or who to tell, changed nothing.
const WORDS = {
  amount: "amount", date: "date", type: "type", campaign_id: "campaign", campaign: "campaign", event_id: "event",
  notes: "notes", fund_id: "fund", payment_method: "method", thanked_at: "thanked", appeal_id: "appeal",
  giving_page_id: "giving page", peer_fundraiser_id: "fundraiser", anonymous: "anonymous",
  property_description: "property", stock_shares: "stock", stock_ticker: "stock", custom_fields: "custom fields",
};
const norm = (k, v) => {
  if (v === undefined || v === null || v === "") return "";
  if (k === "amount" || k === "stock_shares") return String(Number(v));
  if (k === "anonymous") return v === true ? "1" : "";
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
};

async function snapshot(orgId, giftId) {
  const [g] = await query("SELECT * FROM gifts WHERE id = ? AND org_id = ?", [giftId, orgId]);
  if (!g) return null;
  const lines = await query("SELECT fund_id, amount::text AS amount FROM gift_fund_lines WHERE org_id = ? AND gift_id = ? ORDER BY fund_id", [orgId, giftId]);
  const [n] = await query("SELECT notify_name, notify_email FROM tribute_notices WHERE org_id = ? AND gift_id = ? AND status <> 'sent'", [orgId, giftId]);
  return { g, lines: JSON.stringify(lines), tribute: { type: g.tribute_type || "", name: g.tribute_name || "", tell: (n && (n.notify_name || n.notify_email)) || "" } };
}

// FIX-130: a check saved as "cash" before every door asked for its type by its method is put right by the next save of it. She
// didn't change the type, so the line doesn't say she did.
const onlyPutRight = (b, a) => methodValue(b.payment_method) === methodValue(a.payment_method) && a.type === storedGiftType(b.type, b.payment_method);

// The gift's own fields that moved, as words ("amount", "fund"), in a stable order.
function changedWords(before, after) {
  if (!before || !after) return [];
  const out = new Set();
  for (const k of Object.keys(WORDS)) if (norm(k, before.g[k]) !== norm(k, after.g[k])) out.add(WORDS[k]);
  if (out.has("type") && onlyPutRight(before.g, after.g)) out.delete("type");
  if (before.lines !== after.lines) out.add("fund");
  return [...out];
}

// After an edit: the timeline line, or the audit skip when nothing changed. FIX-212: in the edit's own transaction where there is
// one, so a line that can't be written fails the edit, never half of it.
async function recordEdit(req, before, after) {
  const TW = await import("../../shared/tributeWords.js");
  const words = changedWords(before, after);
  const trib = TW.tributeChange(before && before.tribute, after && after.tribute);
  if (!words.length && !trib) {
    if (req.audit) req.audit.skip("nothing changed");
    return { changed: false };
  }
  const g = after.g;
  const what = [words.length ? `${words.join(", ")} changed` : "", trib].filter(Boolean).join(". ");
  const day = String(g.date || "").slice(0, 10);
  await (inAmbientTransaction() ? TL.writeTimelineLine : TL.timelineLine)({ orgId: g.org_id, donorId: g.donor_id, date: null, actorId: (req.user && req.user.userId) || "system:gift-edit", actorName: null,
    note: `Gift edited: the ${lineMoney(g.amount)} gift${day ? ` of ${day}` : ""}. ${what.charAt(0).toUpperCase() + what.slice(1)}.`,
    metadata: { via: "gift_edit", gift_id: g.id, changed: words, tribute: trib || null } });
  return { changed: true, words, tribute: trib };
}

// The tribute rule for PUT /gifts/:id/extras. `sent` is the request body's tribute:
// absent = leave it; null = take it off; an object = set (writeGiftExtras does it),
// and with nobody to tell, the family's unsent notice goes too.
async function settleTribute(orgId, giftId, body, written) {
  if (!body || !Object.prototype.hasOwnProperty.call(body, "tribute")) return;
  if (body.tribute === null || body.tribute === false) {
    await run("UPDATE gifts SET tribute_type = NULL, tribute_donor_id = NULL, tribute_name = NULL WHERE id = ? AND org_id = ?", [giftId, orgId]);
    await run("DELETE FROM tribute_notices WHERE gift_id = ? AND org_id = ? AND status <> 'sent'", [giftId, orgId]);
    return;
  }
  const t = written && written.tribute;
  if (t && !t.notifyName && !t.notifyEmail && !t.notifyAddress)
    await run("DELETE FROM tribute_notices WHERE gift_id = ? AND org_id = ? AND status = 'waiting'", [giftId, orgId]);
}

// The honoree's own profile: gifts given in their honor or memory, by someone else.
async function honoredBy(orgId, donorId, viewer = null) {
  return theirView().honors(viewer, orgId, await personHas().read("core.honored", orgId, donorId, () => query(
    `SELECT g.id, ROUND(g.amount * 100)::int AS amount_cents, LEFT(g.date, 10) AS date, g.tribute_type, d.id AS giver_id, d.name AS giver_name, g.anonymous
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id AND d.deleted_at IS NULL
      WHERE g.org_id = ? AND g.tribute_donor_id = ? AND g.donor_id <> ? AND g.tribute_type IS NOT NULL
        AND ${require("../../shared/numbers/giftCount").KEPT("g")}
      ORDER BY g.date DESC NULLS LAST, g.id DESC LIMIT 50`, [orgId, donorId, donorId])));
}

// FIX-87 item 6: gifts other people gave that are soft-credited to this person, each its own line on their timeline.
// Recognition, never their giving: the line carries the credited amount and nothing adds it to a total.
async function creditedTo(orgId, donorId, viewer = null) {
  const GP = giftPerson();
  return theirView().credits(viewer, orgId, await personHas().read("core.credits", orgId, donorId, () => query(
    `SELECT sc.id, g.id AS gift_id, ${creditKept().CREDIT_CENTS()}::int AS amount_cents, ROUND(g.amount * 100)::int AS gift_cents, ${creditKept().KEPT_CENTS()}::int AS kept_cents, LEFT(g.date, 10) AS date,
            ${GP.PERSON_ID("d")} AS giver_id, ${GP.PERSON_NAME("d")} AS giver_name, g.anonymous, true AS credit, d.id AS real
       FROM gift_soft_credits sc JOIN gifts g ON g.id = sc.gift_id AND g.org_id = sc.org_id
       JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE sc.org_id = ? AND sc.donor_id = ? AND g.donor_id <> ? AND (d.deleted_at IS NULL OR d.erased_at IS NOT NULL)
        AND ${require("../../shared/numbers/giftCount").KEPT("g")} AND ${creditKept().CREDIT_CENTS()} > 0
      ORDER BY g.date DESC NULLS LAST, g.id DESC LIMIT 50`, [orgId, donorId, donorId])));
}

module.exports = { snapshot, changedWords, recordEdit, settleTribute, honoredBy, creditedTo };
