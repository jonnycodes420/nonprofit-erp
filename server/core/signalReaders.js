// server/core/signalReaders.js · SIGNALS-1. CORE'S OWN ROWS AS SIGNALS: gifts, and what was said on the timeline.
"use strict";
const { register, window } = require("./signalSources");
const { MONEY } = require("../../shared/numbers/money");
const { THANKED, THANKED_AT } = require("../../shared/numbers/thanks");
const orgTime = require("../../shared/numbers/orgTime");
const { CONVERSATION_TYPES, TOUCH_LOGGED } = require("../donors/meetings");

const toCents = v => Math.round(Number(v || 0) * 100);
const BY = (id, name) => `CASE WHEN COALESCE(${id}, '') LIKE 'system:%' THEN NULL ELSE ${name} END`;
const TODAY = org => orgTime.orgTodaySql(orgTime.orgTzSql(org));

register("gift.recorded", async ({ q, orgId, ...w }) => {
  const end = window(w, { person: "g.donor_id", row: "g.id", day: "LEFT(g.date, 10)", order: "ORDER BY LEFT(g.date, 10) DESC NULLS LAST, g.id DESC" });
  const rows = await q(`SELECT g.id, g.donor_id, LEFT(g.date, 10) AS date, g.amount, g.fund_id, g.refund_of, g.import_id, ${BY("g.created_by", "g.created_by_name")} AS by
      FROM gifts g WHERE g.org_id = ? AND ${MONEY("g")} AND (g.date IS NULL OR LEFT(g.date, 10) <= ${TODAY("g.org_id")}::text) ${end.sql}`, [orgId, ...end.args]);
  return rows.map(g => ({ personId: g.donor_id, sourceId: g.id, date: g.date || null, facts: { cents: toCents(g.amount), date: g.date || null, fundId: g.fund_id || null, refundOf: g.refund_of || null },
    by: g.by, importId: g.import_id, ref: { kind: "gift", id: g.id, donorId: g.donor_id } }));
});

register("thanks.sent", async ({ q, orgId, ...w }) => {
  const day = `${orgTime.orgDateOfSql(THANKED_AT("g"), orgTime.orgTzSql("g.org_id"))}::text`;
  const end = window(w, { person: "g.donor_id", row: "g.id", day, order: `ORDER BY ${THANKED_AT("g")} DESC NULLS LAST` });
  const rows = await q(`SELECT g.id, g.donor_id, ${THANKED_AT("g")} AS at, ${day} AS date, g.import_id, ${BY("g.acknowledged_by", "g.acknowledged_by_name")} AS by
      FROM gifts g WHERE g.org_id = ? AND ${THANKED("g")} ${end.sql}`, [orgId, ...end.args]);
  return rows.map(g => ({ personId: g.donor_id, sourceId: g.id, at: g.at, date: g.date, facts: { giftId: g.id, date: g.date }, by: g.by, importId: g.import_id, ref: { kind: "gift", id: g.id, donorId: g.donor_id } }));
});

// A line a connected inbox wrote carries the provider and its message; anything else in these types, somebody did.
const SYNCED = "(i.metadata->>'provider' IS NOT NULL AND i.metadata->>'message_id' IS NOT NULL)";
const lines = async ({ q, orgId, ...w }, where, args) => {
  const end = window(w, { person: "i.donor_id", row: "i.id", day: "LEFT(i.date, 10)", order: "ORDER BY LEFT(i.date, 10) DESC NULLS LAST, i.id DESC" });
  return q(`SELECT i.id, i.donor_id, i.type, LEFT(i.date, 10) AS date, i.metadata->>'direction' AS direction, i.import_id, ${BY("i.created_by", "i.logged_by_name")} AS by
      FROM interactions i WHERE i.org_id = ? AND ${where} AND i.date IS NOT NULL AND i.date <> '' AND LEFT(i.date, 10) <= ${TODAY("i.org_id")}::text ${end.sql}`, [orgId, ...args, ...end.args]);
};
const lineRow = (i, facts) => ({ personId: i.donor_id, sourceId: i.id, date: i.date, facts: { ...facts, date: i.date }, by: i.by, importId: i.import_id, ref: { kind: "interaction", id: i.id, donorId: i.donor_id } });

register("touch.logged", async o => (await lines(o,
  `(i.type = ANY(?) OR i.type = 'meeting' OR (i.type = 'note' AND COALESCE(i.metadata->>'conversation', '') = 'true') OR ${TOUCH_LOGGED}) AND NOT ${SYNCED}
   AND COALESCE(i.created_by, '') NOT LIKE 'system:%' AND COALESCE(i.metadata->>'calendar_event_id', '') = ''`, [CONVERSATION_TYPES])).map(i => lineRow(i, { type: i.type })));
register("mail.synced", async o => (await lines(o, `i.type = 'email' AND ${SYNCED}`, [])).map(i => lineRow(i, { type: "email", inbound: i.direction === "inbound" })));

// FIX-96: what a donor's page asks first: has this person any row here at all (server/core/personHas.js). The organization and
// the person, nothing narrower, so a row is never missed.
const HAS = require("./personHas");
HAS.register("core.links", "donor_relationships", ["donor_id_a", "donor_id_b"]);   // a link counts from either end
HAS.register("core.credits", "gift_soft_credits", ["donor_id"]);
HAS.register("core.honored", "gifts", ["tribute_donor_id"]);   // a gift somebody else gave in their honor or memory
HAS.register("core.matches", "gifts", ["match_employer_id"]);   // a gift they matched
HAS.register("core.designations", "donor_designations", ["donor_id"]);
HAS.register("core.materials", "donor_materials", ["donor_id"]);
HAS.register("core.attachments", "interaction_attachments", ["donor_id"]);
HAS.register("core.signals", "person_signals", ["person_id"]);
