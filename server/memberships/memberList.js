// server/memberships/memberList.js · HONEST-11 item 1. THE MEMBERS LIST, READ ONCE.
//
// Memberships → Members draws these rows, and its PDF prints them. Both call
// this one reader with the same filter and sort, so the file and the screen
// are the same list (before, Print sent the whole app to the browser's print
// flow, which left the tab unresponsive on a long list).
"use strict";

const { CANCELED_ON_SQL } = require("./canceledOn");   // HONEST-13 item 2: canceled ones show that day, and sort after the rest (they have no expiry)

const { ON_FILE, STATUSES } = require("../../shared/numbers/memberRows");

// opts: { status, sort, levelId } as the screen sends them. `lapsedSql` is
// figureSources.LAPSED_MEMBER_SQL (the Lapsed count's own predicate).
async function listMembers(query, orgId, opts = {}, lapsedSql) {
  const where = ["m.org_id=?", ON_FILE("d")], args = [orgId];   // HONEST-16: the one rule for whose memberships count
  const status = STATUSES.includes(String(opts.status || "")) ? String(opts.status) : "";
  if (status) { where.push("m.status=?"); args.push(status); }
  // "Lapsed" means a PERSON who lapsed, once: their latest membership lapsed
  // and they hold none now (BUILD-101 Part 3 — the same predicate as the
  // Lapsed list, so the count and the list cannot disagree).
  if (status === "lapsed" && lapsedSql) where.push(lapsedSql);
  if (opts.levelId) { where.push("m.level_id=?"); args.push(String(opts.levelId)); }
  const dir = opts.sort === "expiry_desc" ? "DESC" : "ASC";
  return query(
    `SELECT m.id, m.donor_id, d.name AS donor_name, m.status, m.joined_on, m.starts_on, m.expires_on, ${CANCELED_ON_SQL("m")} AS canceled_on, m.gift_id,
            l.id AS level_id, l.name AS level_name, l.term,
            d.your_page_sent_at AS "yourPageSentAt", d.your_page_opened_at AS "yourPageOpenedAt"
       FROM memberships m JOIN membership_levels l ON l.id=m.level_id JOIN donors d ON d.id=m.donor_id
      WHERE ${where.join(" AND ")} ORDER BY (m.status='cancelled'), CASE WHEN m.status='cancelled' THEN NULL ELSE m.expires_on END ${dir} NULLS LAST, m.cancelled_at DESC NULLS LAST, d.name LIMIT 1000`, args);
}

module.exports = { listMembers, STATUSES };
