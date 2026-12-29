// server/connections/custom/person.js · FIX-111. ONE PERSON, IN WHAT A CONNECTED COMPANY SENT.
//
// The messages are donor data like the gifts made from them, so they go with a person's own export and with their erasure
// (server/erasure/alsoErase.js; an organization's whole export and its deletion read every table by org_id already).
//
// WHOSE A PIECE OF A MESSAGE IS: the gift it became is theirs. While it is nobody's gift, it says their whole email address
// or their whole name (ann@ is not joann@). A piece that became another person's gift is never theirs.
//
// ERASED: a message that is dealt with and is only about them goes whole. Otherwise their piece keeps what the money needs
// (the fields she matched: amount, day, payment ID, status, fund) and every other word in it goes. The gift stays, as ever.
"use strict";
const M = require("./message");
const F = require("./fields");
const ALSO = require("../../erasure/alsoErase");

const parse = v => (typeof v === "string" ? JSON.parse(v) : v);
const like = s => `%${JSON.stringify(s).slice(1, -1).replace(/[\\%_]/g, "\\$&")}%`;
const tidy = s => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
const addressesIn = s => (s.match(/[^\s<>()[\]{},;:"'|=?&/\\]+@[^\s<>()[\]{},;:"'|=?&/\\]+/g) || []).map(a => a.replace(/^\.+|\.+$/g, ""));   // whole ones: "Ann <ann@x.org>" holds one
const MONEY_NEEDS = ["amount", "date", "paymentId", "fee", "net", "fund", "repeats", "status", "refund", "campaign"];

// q(sql with $1.., args) -> rows. Every piece of a message that is this person's: { message, entries: [n], all, mapping }.
async function theirs(q, orgId, { donorId, name, emails }) {
  await F.ready();
  const full = tidy(name), parts = full.split(" ").filter(Boolean), mails = emails.map(tidy).filter(Boolean);
  const rows = await q(
    `SELECT m.id, m.source_id, m.body, m.state, m.received_at FROM source_messages m
      WHERE m.org_id = $1 AND m.body IS NOT NULL AND (
            m.id IN (SELECT l.message_id FROM source_message_gifts l JOIN gifts g ON g.id = l.detail->>'giftId' AND g.org_id = l.org_id WHERE l.org_id = $1 AND g.donor_id = $2)
         OR lower(m.body::text) LIKE ANY($3::text[]) OR ($4::text <> '' AND lower(m.body::text) LIKE $4 AND lower(m.body::text) LIKE $5)) ORDER BY m.seq`,
    [orgId, donorId, mails.map(like), parts.length ? like(parts[0]) : "", parts.length ? like(parts[parts.length - 1]) : ""]);
  if (!rows.length) return [];
  const lines = await q(`SELECT l.message_id, l.n, g.donor_id FROM source_message_gifts l LEFT JOIN gifts g ON g.id = l.detail->>'giftId' AND g.org_id = l.org_id WHERE l.org_id = $1 AND l.message_id = ANY($2::text[])`, [orgId, rows.map(r => r.id)]);
  const saved = await q(`SELECT DISTINCT ON (source_id) source_id, mapping FROM source_mappings WHERE org_id = $1 AND source_id = ANY($2::text[]) ORDER BY source_id, seq DESC`, [orgId, [...new Set(rows.map(r => r.source_id))]]);
  const maps = new Map(saved.map(s => [s.source_id, { ...F.BLANK, ...parse(s.mapping) }]));
  const out = [];
  for (const r of rows) {
    const body = parse(r.body), mapping = maps.get(r.source_id) || await F.suggest([body]);
    const list = F.entriesOf(body, mapping.list) || [{ entry: body, root: body }];
    const own = list.map((e, n) => {
      const whose = (lines.find(l => l.message_id === r.id && l.n === n) || {}).donor_id;
      if (whose) return whose === donorId ? n : null;
      const words = M.leavesOf(e.entry, [], [], Infinity).map(l => tidy(l.value));
      if (words.some(w => addressesIn(w).some(a => mails.includes(a)))) return n;
      const said = tidy(mapping.donorName.map(p => F.pull(e, p)).filter(F.has).join(" "));
      return full && (said === full || words.includes(full)) ? n : null;
    }).filter(n => n !== null);
    if (own.length) out.push({ message: r, body, mapping, list, own });
  }
  return out;
}

ALSO.on("source-messages", async ({ step, orgId, donorId, name, emails }) => {
  const q = async (sql, args) => (await step(sql, args)).rows;
  for (const { message, body, mapping, list, own } of await theirs(q, orgId, { donorId, name, emails })) {
    if (message.state === "done" && own.length === list.length) { await step("UPDATE source_messages SET body = NULL, blanked_at = NOW() WHERE id = $1 AND org_id = $2", [message.id, orgId]); continue; }
    const keep = new Set([...MONEY_NEEDS.map(f => mapping[f]), ...MONEY_NEEDS.flatMap(f => (mapping.instead || {})[f] || [])].filter(Boolean).map(p => JSON.stringify(p)));
    for (const n of own) for (const { path } of M.leavesOf(list[n].entry, [], [], Infinity)) {
      if (keep.has(JSON.stringify(path)) || !path.length) continue;
      const holder = M.at(list[n].entry, path.slice(0, -1)), last = path[path.length - 1];
      if (typeof holder[last] === "string" || typeof holder[last] === "number") holder[last] = M.ERASED;
    }
    await step("UPDATE source_messages SET body = $1::json WHERE id = $2 AND org_id = $3", [JSON.stringify(body), message.id, orgId]);
  }
});

ALSO.onExport("messagesFromConnectedCompanies", async ({ rows, orgId, donorId, name, emails }) => {
  const out = [];
  for (const { message, list, own } of await theirs(rows, orgId, { donorId, name, emails })) {
    const source = await require("./drain").ctx().loadGivingSource(orgId, message.source_id);
    for (const n of own) out.push({ company: source ? source.display_name : null, received_at: message.received_at, said: list[n].entry });
  }
  return out;
});

module.exports = { theirs };
