// server/core/splitFunds.js · FIX-264. A GIFT SPLIT BETWEEN FUNDS THAT BECOME ONE.
//
// $60 to Garden beds and $40 to Youth choir is one $100 gift on two fund lines (shared/numbers/fundLines.js). Merge the two
// funds and both lines would name the kept one, which the database refuses: one line per fund on a gift. So before a merge
// (server/finance/fundMerge.js) renames anything, the parts that meet are joined:
//   · one part left: it isn't a split any more. No lines at all, and the gift sits on the kept fund. One line alone is
//     never left behind: it can't be edited, and Undo couldn't tell how the gift was split.
//   · two parts or more: still a split. The gift's own fund and its books lines go to the largest, as writeLines does.
// The gift's amount, its receipt and its books line's amount are never touched. What each gift was, and what the merge made
// of it, is kept on the merge's own row (fund_merges.funds.joined), and stays out of the merge's plain list.
//
//   holdFunds, holdMerge, noMergeNow       the rows a merge, its Undo, or a gift being put back holds until it commits.
//                                          Always the funds first, then the merge, then the gifts
//   holdGifts(client, orgId, by, queryTx)  every gift a merge or its Undo will write, held at once before the first is written
//   joinParts(client, L, io)               before the merge's loop. Answers what it joined
//   splitAgain(client, orgId, joined, io)  Undo: split as it was, where the gift still reads as the merge left it
//   ownFundStays(client, orgId, split, …)  Undo: gifts whose own fund stays, because their parts were changed since
//   joinedSince(client, orgId, m, …)       Undo: gifts a later merge joined onto the same fund and nobody could split since. They stay whole
//   throughMerges(query, run, orgId, back) gifts an Undo just put back, taken through every merge that still stands
//   changedParts(client, orgId, split, …)  Undo, before anything goes back: gifts on its plain list that were changed since (FIX-170)
//   booksOf, booksFollow                   Undo: a books line ends on its gift's fund, whichever of the two the merge had listed
//   cameBack(orgId, giftId)                a gift written back by itself, through every merge that still stands
//   refundsFollow(query, run, orgId, ids)  FIX-227: the refunds of these gifts, and their books lines, go where the gift is
//   splitCount                             how many gifts are split between these funds
"use strict";
const FL = require("../../shared/numbers/fundLines");
const { cents } = FL;
// FIX-170: asked for when used, never at the top. That file reads the ones that read this one, and whichever loaded second got half of it.
const beingChanged = (...a) => require("../donors/manyGifts").beingChanged(...a);

const largestFirst = (a, b) => b.cents - a.cents || a.fund.localeCompare(b.fund);   // fundLines.normalLines' order
const byGift = rows => { const m = new Map(); for (const r of rows) (m.get(r.gift_id) || m.set(r.gift_id, []).get(r.gift_id)).push(r); return m; };
const key = parts => parts.map(p => `${p.id}|${p.fund}|${p.cents}`).sort().join("\n");
// Somebody's edit, refund or delete of one of these gifts is half way through: wait for it, never merge around it.
const busy = () => Object.assign(new Error("a split gift is being changed"), { code: "GIFT_BUSY" });

// A gift and its books lines name one fund, so they are read and moved together, as the merge's own list does (REFS).
const LEDGER = "fin_transactions";
const BOOKS = `SELECT id, gift_id, fund_id FROM ${LEDGER} WHERE org_id = ? AND gift_id = ANY(?::text[]) ORDER BY id FOR UPDATE`;

// FIX-227 · A REFUND SITS WHERE ITS GIFT SITS. A gift's refunds are rows of their own, with a fund of their own, and a gift moved to another
// fund left them behind. Called where a gift's fund or split changes, in the same transaction, and never by an ordinary save: a refund
// recorded long ago doesn't move because somebody changed a note. Its books line goes to the fund of the gift's books line, which for a
// gift with no fund is the organization's default. An imported gift may not be on the books yet, and "Post to the books" will put it on its
// own fund, or on the default when it has none: its refund's line, already there, goes to that same fund now. Which parts a refund of a split gift has is not stored (shared/numbers/fundLines.js).
async function refundsFollow(query, run, orgId, giftIds) {
  const ids = [...new Set(giftIds)];
  if (!ids.length) return;
  await run(`UPDATE gifts r SET fund_id = g.fund_id FROM gifts g
              WHERE r.org_id = ? AND r.refund_of = ANY(?::text[]) AND g.id = r.refund_of AND g.org_id = r.org_id AND r.fund_id IS DISTINCT FROM g.fund_id`, [orgId, ids]);
  const waits = await query(`SELECT 1 FROM gifts r JOIN ${LEDGER} t ON t.gift_id = r.id AND t.org_id = r.org_id
                              WHERE r.org_id = ? AND r.refund_of = ANY(?::text[]) AND r.fund_id IS NULL LIMIT 1`, [orgId, ids]);
  const general = waits.length ? await require("../../shared/numbers/defaultFund").defaultFundId(query, orgId) : null;
  const TO = "CASE WHEN own.gift_id IS NULL THEN COALESCE(r.fund_id, ?, t.fund_id) ELSE own.fund_id END";
  await run(`UPDATE ${LEDGER} t SET fund_id = ${TO} FROM gifts r
               LEFT JOIN (SELECT DISTINCT ON (gift_id) gift_id, fund_id FROM ${LEDGER} WHERE org_id = ? AND gift_id = ANY(?::text[]) ORDER BY gift_id, id) own ON own.gift_id = r.refund_of
              WHERE r.org_id = ? AND r.refund_of = ANY(?::text[]) AND t.gift_id = r.id AND t.org_id = r.org_id AND t.fund_id IS DISTINCT FROM ${TO}`, [general, orgId, ids, orgId, ids, general]);
}
const refundIds = async (query, orgId, giftIds) => (await query("SELECT id FROM gifts WHERE org_id = ? AND refund_of = ANY(?::text[])", [orgId, giftIds])).map(r => r.id);

// One merge of a fund at a time: a second press waits here, then finds the fund put away. True when all of them are still live.
async function holdFunds(client, orgId, ids, queryTx) {
  return (await queryTx(client, "SELECT id FROM fin_funds WHERE org_id = ? AND id = ANY(?::text[]) AND retired_at IS NULL ORDER BY id FOR NO KEY UPDATE", [orgId, ids])).length === ids.length;
}
// Gifts are about to be put back onto funds a merge may be putting away. No fund of the organization is merged, un-merged or
// renamed until this commits. All of them, since a fund may have been merged into another and that one into a third.
// And no campaign is merged or un-merged either. That is a turn of its own (campaignTurn), never the campaigns' rows: an email going out
// writes its campaign's row, and would wait for every file being imported.
const noMergeNow = (query, orgId) => query(`SELECT pg_advisory_xact_lock_shared(hashtext(?)) IS NULL AS turn,
  (SELECT COUNT(*) FROM (SELECT id FROM fin_funds WHERE org_id = ? ORDER BY id FOR SHARE) f) AS funds`, [CAMPAIGN_TURN + orgId, orgId]);
const CAMPAIGN_TURN = "campaign-merge:";
const campaignTurn = (query, orgId) => query("SELECT pg_advisory_xact_lock(hashtext(?))", [CAMPAIGN_TURN + orgId]);
// The merge an Undo takes back, or null when somebody else's Undo was first. Its funds are held first, as a merge holds them. With it,
// `later`: the merges into the same fund made after it that still stand, oldest first, held in one go and by id, as Publish holds them.
async function holdMerge(client, orgId, id, queryTx) {
  await queryTx(client, `SELECT f.id FROM fin_funds f JOIN fund_merges m ON m.id = ? AND m.org_id = f.org_id AND (f.id = m.keeper_id OR m.merged_ids @> to_jsonb(f.id))
                          WHERE f.org_id = ? ORDER BY f.id FOR NO KEY UPDATE OF f`, [id, orgId]);
  const all = await queryTx(client, `SELECT *, created_at::text AS at FROM fund_merges WHERE org_id = ? AND undone_at IS NULL
     AND (id = ? OR keeper_id = (SELECT keeper_id FROM fund_merges WHERE id = ? AND org_id = ?)) ORDER BY id FOR UPDATE`, [orgId, id, id, orgId]);
  const m = all.find(x => x.id === id);
  return m ? { ...m, later: all.filter(x => x.at > m.at).sort((a, b) => (a.at < b.at ? -1 : 1)) } : null;
}

// Writing one gift also touches its person (the donor_drift trigger), so a merge that wrote some of a person's gifts and then
// waited for another held what that other one's save needed, and the database stopped one of the two. All of them first, by id.
// Their refunds too (FIX-227): they go where the gift goes.
// `by`: { funds } for a merge, { gifts, lines } (what the merge listed) for its Undo.
const holdGifts = (client, orgId, { funds = [], gifts = [], lines = [] }, queryTx) => queryTx(client, `WITH mine AS MATERIALIZED (
    SELECT id FROM gifts WHERE org_id = ? AND fund_id = ANY(?::text[]) UNION SELECT unnest(?::text[])
    UNION SELECT gift_id FROM gift_fund_lines WHERE org_id = ? AND (fund_id = ANY(?::text[]) OR id = ANY(?::text[])))
  SELECT id FROM gifts WHERE org_id = ? AND id IN (SELECT id FROM mine UNION SELECT r.id FROM gifts r JOIN mine ON mine.id = r.refund_of WHERE r.org_id = ?) ORDER BY id FOR UPDATE`, [orgId, funds, gifts, orgId, funds, lines, orgId, orgId]);

const SPLIT_BETWEEN = "SELECT gift_id FROM gift_fund_lines WHERE org_id = ? AND fund_id = ANY(?::text[])";
const TWICE = "GROUP BY gift_id HAVING COUNT(*) > 1";
const splitCount = async (query, orgId, funds) => Number((await query(`SELECT COUNT(*) AS n FROM (${SPLIT_BETWEEN} ${TWICE}) x`, [orgId, funds]))[0].n);

// L = { orgId, keeperId, mergeIds }. `only`: these gifts and no others (throughMerges).
async function joinParts(client, L, { queryTx, runTx }, only = null) {
  const q = (s, p) => queryTx(client, s, p), all = [L.keeperId, ...L.mergeIds];
  const ids = (await q(`${SPLIT_BETWEEN} ${only ? "AND gift_id = ANY(?::text[])" : ""} ${TWICE} ORDER BY gift_id`, only ? [L.orgId, all, only] : [L.orgId, all])).map(r => r.gift_id);
  if (!ids.length) return [];
  const gifts = await q("SELECT id, fund_id, amount FROM gifts WHERE org_id = ? AND id = ANY(?::text[]) ORDER BY id FOR UPDATE", [L.orgId, ids]);
  if (!only && (await beingChanged(q, ids)).size) throw busy();
  const lines = byGift(await q("SELECT gift_id, to_jsonb(l) AS row FROM gift_fund_lines l WHERE org_id = ? AND gift_id = ANY(?::text[]) ORDER BY id FOR UPDATE", [L.orgId, ids]));
  const books = byGift(await q(BOOKS, [L.orgId, ids]));
  const out = [];
  for (const g of gifts) {
    const was = (lines.get(g.id) || []).map(r => r.row), parts = new Map();
    for (const row of was) {
      const fund = L.mergeIds.includes(row.fund_id) ? L.keeperId : row.fund_id, had = parts.get(fund);
      if (!had) parts.set(fund, { id: row.id, fund, cents: cents(row.amount) });
      else { had.cents += cents(row.amount); if (row.fund_id === L.keeperId) had.id = row.id; }   // the kept fund's own line stays
    }
    if (parts.size === was.length) continue;   // changed since it was found: nothing meets any more
    const left = [...parts.values()].sort(largestFirst);
    out.push({ gift: g.id, cents: cents(g.amount), was, wasFund: g.fund_id, books: (books.get(g.id) || []).map(b => ({ id: b.id, fund: b.fund_id })),
      now: left.length > 1 ? left : [], nowFund: left[0].fund });
  }
  if (!out.length) return out;
  const keep = new Set(out.flatMap(o => o.now.map(n => n.id)));
  await runTx(client, "DELETE FROM gift_fund_lines WHERE org_id = ? AND id = ANY(?::text[])", [L.orgId, out.flatMap(o => o.was.map(r => r.id)).filter(id => !keep.has(id))]);
  await setEach(client, runTx, "gift_fund_lines", L.orgId, out.flatMap(o => o.now), "fund_id = x.fund, amount = x.cents / 100.0", "");
  await setEach(client, runTx, "gifts", L.orgId, out.map(o => ({ id: o.gift, fund: o.nowFund })));
  await setEach(client, runTx, LEDGER, L.orgId, out.flatMap(o => o.books.map(b => ({ id: b.id, fund: o.nowFund }))));
  await refundsFollow(q, (s, p) => runTx(client, s, p), L.orgId, out.map(o => o.gift));
  return out;
}

// Each row by its own id. The ids are listed as well as joined, so Postgres reads those rows and no others, whatever it
// believes about the size of a table that was just filled. A gift or a books line already on that fund isn't written.
async function setEach(client, runTx, table, orgId, rows, set = "fund_id = x.fund", moved = "AND t.fund_id IS DISTINCT FROM x.fund") {
  if (!rows.length) return;
  await runTx(client, `UPDATE ${table} t SET ${set} FROM jsonb_to_recordset(?::jsonb) AS x(id text, fund text, cents bigint)
                        WHERE t.id = x.id AND t.id = ANY(?::text[]) AND t.org_id = ? ${moved}`, [JSON.stringify(rows), rows.map(r => r.id), orgId]);
}

// `joined`: what the merge kept. A gift with another amount, fund or split than the merge left it with can't be cut the old
// way without guessing, so it stays and is counted. Anything else about it may have changed.
// `m`: the merge. `since`: the rows joinedSince keeps. `stayed`: the ids of the gifts it didn't split.
async function splitAgain(client, orgId, m, joined, since, { queryTx, runTx }) {
  if (!joined || !joined.length) return { back: 0, left: 0, stayed: [] };
  const q = (s, p) => queryTx(client, s, p), ids = joined.map(j => j.gift).sort();
  const gifts = new Map((await q("SELECT id, fund_id, amount FROM gifts WHERE org_id = ? AND id = ANY(?::text[]) ORDER BY id FOR UPDATE", [orgId, ids])).map(g => [g.id, g]));
  if ((await beingChanged(q, ids)).size) throw busy();
  const lines = byGift(await q("SELECT id, gift_id, fund_id AS fund, amount FROM gift_fund_lines WHERE org_id = ? AND gift_id = ANY(?::text[]) ORDER BY id FOR UPDATE", [orgId, ids]));
  const as = j => { const g = gifts.get(j.gift);
    return g && g.fund_id === j.nowFund && cents(g.amount) === j.cents && key((lines.get(j.gift) || []).map(l => ({ ...l, cents: cents(l.amount) }))) === key(j.now); };
  // Marked "Not a gift" since: the gift is gone, and its books line stayed as other income. That line goes back as well.
  // Not onto a fund that was put away meanwhile, though: then it stays, and is counted.
  const gone = joined.filter(j => !gifts.has(j.gift) && !since.has(j.gift)).flatMap(j => j.books.map(b => ({ id: b.id, gift: j.gift, fund: b.fund, from: j.nowFund })));
  let stuck = 0;
  if (gone.length) {
    const loose = new Map((await q(`SELECT id, fund_id FROM ${LEDGER} WHERE org_id = ? AND id = ANY(?::text[]) AND gift_id IS NULL ORDER BY id FOR UPDATE`, [orgId, gone.map(b => b.id)])).map(b => [b.id, b.fund_id]));
    const live = new Set([null, ...m.merged_ids, ...(await q("SELECT id FROM fin_funds WHERE org_id = ? AND id = ANY(?::text[]) AND retired_at IS NULL", [orgId, gone.map(b => b.fund)])).map(f => f.id)]);
    const theirs = gone.filter(b => loose.get(b.id) === b.from);
    await setEach(client, runTx, LEDGER, orgId, theirs.filter(b => live.has(b.fund)));
    stuck = new Set(theirs.filter(b => !live.has(b.fund)).map(b => b.gift)).size;
  }
  const back = joined.filter(as), left = joined.filter(j => gifts.has(j.gift)).length - back.length + stuck;
  if (back.length) {
    const theirs = back.map(j => j.gift), fundOf = new Map(back.map(j => [j.gift, j.wasFund])), before = new Map(back.flatMap(j => j.books.map(b => [b.id, b.fund])));
    await runTx(client, "DELETE FROM gift_fund_lines WHERE org_id = ? AND gift_id = ANY(?::text[])", [orgId, theirs]);
    await runTx(client, `INSERT INTO gift_fund_lines SELECT (jsonb_populate_record(NULL::gift_fund_lines, x)).* FROM jsonb_array_elements(?::jsonb) AS x WHERE x->>'org_id' = ?`,
      [JSON.stringify(back.flatMap(j => j.was)), orgId]);
    await setEach(client, runTx, "gifts", orgId, back.map(j => ({ id: j.gift, fund: j.wasFund })));
    // its books lines, the one posted since the merge too
    const books = await q(BOOKS, [orgId, theirs]);
    await setEach(client, runTx, LEDGER, orgId, books.map(b => ({ id: b.id, fund: before.has(b.id) ? before.get(b.id) : fundOf.get(b.gift_id) })));
  }
  const split = new Set(back.map(j => j.gift));
  return { back: back.length, left, stayed: joined.map(j => j.gift).filter(id => !split.has(id)) };
}

// A gift split with a fund the merge didn't touch, and split another way since: none of its parts is on the fund it would go
// back to. Its own fund stays with its parts, and its books line with it. `split`: the merge's plain list. Answers the row ids
// that stay, and how many gifts they are.
async function ownFundStays(client, orgId, split, keeperId, since, { queryTx }) {
  const fundOf = new Map(Object.entries(split.gifts || {}).flatMap(([f, ids]) => ids.map(id => [id, f])));
  const partOf = new Map(Object.entries(split.gift_fund_lines || {}).flatMap(([f, ids]) => ids.map(id => [id, f])));
  const ids = [...fundOf.keys()].filter(id => !since.has(id));   // joinedSince has said so already
  if (!ids.length) return { rows: new Set(), gifts: 0 };
  const lines = byGift(await queryTx(client, `SELECT l.id, l.gift_id, l.fund_id FROM gift_fund_lines l JOIN gifts g ON g.id = l.gift_id AND g.org_id = l.org_id
     WHERE l.org_id = ? AND l.gift_id = ANY(?::text[]) AND g.fund_id = ?`, [orgId, ids, keeperId]));
  const stay = [...lines].filter(([gift, ls]) => !ls.some(l => (l.fund_id === keeperId && partOf.get(l.id) || l.fund_id) === fundOf.get(gift))).map(([gift]) => gift);
  const books = stay.length ? await queryTx(client, BOOKS, [orgId, stay]) : [];
  return { rows: new Set([...stay, ...books.map(b => b.id)]), gifts: stay.length };
}

// Merge Choir into Garden, then Boat into Garden: a gift split between Choir and Boat is now one part, with the money of both.
// The first merge's list still names that part, so its Undo would take Boat's money to Choir as well. While the second merge
// stands, such a gift stays whole, with its lines and its books lines, and the second one's Undo gives Boat its part back. If that
// Undo had to leave the gift too (funds.stayed, written by fundMerge.js undoInTx), its part still holds the money of both.
// `doc`: this merge's own { split, joined }. Answers the row ids that stay, and how many gifts splitAgain won't count itself.
async function joinedSince(client, orgId, m, { split = {}, joined = [] }, { queryTx }) {
  const later = await queryTx(client, `SELECT funds->'joined' AS joined, funds->'stayed' AS stayed, undone_at FROM fund_merges WHERE org_id = ? AND (undone_at IS NULL OR funds->'stayed' IS NOT NULL) AND id <> ?
     AND created_at >= (SELECT created_at FROM fund_merges WHERE id = ?) AND (keeper_id = ? OR merged_ids @> to_jsonb(?::text))`, [orgId, m.id, m.id, m.keeper_id, m.keeper_id]);
  const listed = new Set(["gifts", "gift_fund_lines", LEDGER].flatMap(t => Object.values(split[t] || {}).flat())), mine = new Set(joined.map(j => j.gift));
  const both = later.flatMap(l => { const still = l.undone_at && new Set(l.stayed); return (l.joined || []).filter(j => !still || still.has(j.gift)); })
    .filter(j => mine.has(j.gift) || listed.has(j.gift) || j.was.some(r => listed.has(r.id)) || j.books.some(b => listed.has(b.id)));
  const ids = [...new Set(both.map(j => j.gift))];
  if (!ids.length) return { rows: new Set(), gifts: 0 };
  const books = new Map(both.flatMap(j => j.books.map(b => [b.id, j.gift])));
  const own = await queryTx(client, `SELECT id, id AS gift FROM gifts WHERE org_id = ? AND id = ANY(?::text[]) UNION ALL SELECT id, gift_id FROM gift_fund_lines WHERE org_id = ? AND gift_id = ANY(?::text[])
     UNION ALL SELECT id, gift_id FROM ${LEDGER} WHERE org_id = ? AND (gift_id = ANY(?::text[]) OR id = ANY(?::text[]))`, [orgId, ids, orgId, ids, orgId, ids, [...books.keys()]]);
  // a gift that was deleted since has nothing left to stay
  const there = new Set(own.map(r => r.gift || books.get(r.id)));
  return { rows: new Set(own.map(r => r.id)), gifts: ids.filter(id => there.has(id) && !mine.has(id)).length };
}

// FIX-170: saving a split writes new rows, so a merge's list of parts, read by row, no longer knows them, and Undo left that part on the
// kept fund while it said every row had moved. `split`: the merge's plain list; `split.of` says which gift each part was on. `known`: { rows,
// own } the rows that stay for another reason and are counted there, and `joined`. Answers the gifts and the books lines without a gift that
// were moved by hand since (sets of ids), and how many gifts have a part that was saved again. A deleted gift is not counted.
async function changedParts(client, orgId, split, { rows, own, joined }, keeperId, { queryTx }) {
  const listed = t => Object.values(split[t] || {}).flat(), skip = id => rows.has(id) || own.has(id), mine = new Set(joined.map(j => j.gift));
  const q = (s, p) => queryTx(client, s, p), of = split.of || {}, parts = listed("gift_fund_lines").filter(id => !rows.has(id));
  const plain = listed("gifts").filter(id => !skip(id) && !mine.has(id)), split1 = [...new Set(parts.map(id => of[id]).filter(id => id && !skip(id) && !mine.has(id)))];
  const now = new Map((await q(`SELECT g.id, g.fund_id, EXISTS (SELECT 1 FROM gift_fund_lines l WHERE l.gift_id = g.id AND l.org_id = g.org_id) AS split
     FROM gifts g WHERE g.org_id = ? AND g.id = ANY(?::text[])`, [orgId, [...plain, ...split1]])).map(g => [g.id, g]));
  const there = new Set((await q("SELECT id FROM gift_fund_lines WHERE org_id = ? AND id = ANY(?::text[]) AND fund_id = ?", [orgId, parts, keeperId])).map(l => l.id));
  const moved = plain.filter(id => now.has(id) && now.get(id).fund_id !== keeperId), goesBack = new Set(plain.filter(id => now.has(id) && now.get(id).fund_id === keeperId));
  const again = new Set(parts.filter(id => !there.has(id) && now.has(of[id]) && !goesBack.has(of[id])).map(id => of[id]));
  for (const id of moved) if (now.get(id).split) again.add(id);
  const books = await q(`SELECT id FROM ${LEDGER} WHERE org_id = ? AND id = ANY(?::text[]) AND gift_id IS NULL AND fund_id IS DISTINCT FROM ?`, [orgId, listed(LEDGER).filter(id => !skip(id)), keeperId]);
  return { gifts: new Set(moved.filter(id => !again.has(id))), split: again.size, books: new Set(books.map(b => b.id)) };
}

// A gift put back after a merge (Undo of "Not a gift", server/insights/reviewDecide.js) stands as it was that day. It goes
// through each merge that still stands, oldest first, as if it had been there: joined where its parts meet, moved where they
// don't, and on that merge's list either way, so undoing the merges, newest first, brings every part back.
// `back`: [{ gift, book }], the books line it had (null: it had none). A campaign merged since is followed with them (FIX-170).
async function campaignsToo(query, run, orgId, ids) {
  const MERGES = require("../shared/followMerges");
  const pairs = (await query(`SELECT g.id, g.campaign_id FROM gifts g JOIN ${MERGES.CAMPAIGN.things} c ON c.id = g.campaign_id AND c.retired_at IS NOT NULL WHERE g.org_id = ? AND g.id = ANY(?::text[]) ORDER BY g.id`, [orgId, ids])).map(g => [g.id, g.campaign_id]);
  if (!pairs.length) return;
  const now = [...await MERGES.follow(query, orgId, MERGES.CAMPAIGN, pairs.map(p => p[1]))].filter(([was, to]) => was !== to);
  if (!now.length) return;
  await run(`UPDATE gifts g SET campaign_id = c.id, campaign = c.name FROM jsonb_to_recordset(?::jsonb) AS x(was text, "to" text) JOIN ${MERGES.CAMPAIGN.things} c ON c.id = x."to"
              WHERE g.org_id = ? AND c.org_id = g.org_id AND g.campaign_id = x.was AND g.id = ANY(?::text[])`, [JSON.stringify(now.map(([was, to]) => ({ was, to }))), orgId, ids]);
  await MERGES.join(query, run, orgId, MERGES.CAMPAIGN, "gifts", pairs);
}
async function throughMerges(query, run, orgId, back) {
  const ids = back.map(b => b.gift), io = { queryTx: (_, s, p) => query(s, p), runTx: (_, s, p) => run(s, p) };
  if (!ids.length) return;
  await campaignsToo(query, run, orgId, ids);
  const TABLES = [["gifts", "id"], ["gift_fund_lines", "gift_id"], [LEDGER, "gift_id"]];
  const onto = new Set();
  for (const [t, by] of TABLES) for (const r of await query(`SELECT DISTINCT fund_id AS f FROM ${t} WHERE org_id = ? AND ${by} = ANY(?::text[])`, [orgId, ids])) onto.add(r.f);
  for (const { id } of await query("SELECT id FROM fund_merges WHERE org_id = ? AND undone_at IS NULL ORDER BY created_at, id", [orgId])) {
    const [m] = await query("SELECT keeper_id, merged_ids, funds FROM fund_merges WHERE id = ? AND org_id = ? AND undone_at IS NULL FOR UPDATE", [id, orgId]);
    if (!m) continue;
    const doc = m.funds, split = doc.split || (doc.split = {});
    // While it was away its books line stayed, as other income, and a merge may have moved that row by itself: off that list
    // again, whether or not the gift goes through this merge now. A merge that moved the gift before keeps both.
    const knows = new Set([...Object.values(split.gifts || {}).flat(), ...(doc.joined || []).map(j => j.gift)]);
    const alone = new Set(back.filter(b => b.book && !knows.has(b.gift)).map(b => b.book));
    let off = false;
    for (const [f, l] of Object.entries(split[LEDGER] || {})) if (l.some(id => alone.has(id))) { split[LEDGER][f] = l.filter(id => !alone.has(id)); off = true; }
    if (!m.merged_ids.some(f => onto.has(f))) {
      if (off) await run("UPDATE fund_merges SET funds = ?::jsonb WHERE id = ? AND org_id = ?", [JSON.stringify(doc), id, orgId]);
      continue;
    }
    const joined = await joinParts(null, { orgId, keeperId: m.keeper_id, mergeIds: m.merged_ids }, io, ids);
    if (joined.length) doc.joined = [...(doc.joined || []), ...joined];
    for (const [t, by] of TABLES) {
      const rows = await query(`SELECT id, ${by} AS gift, fund_id AS f FROM ${t} WHERE org_id = ? AND ${by} = ANY(?::text[]) AND fund_id = ANY(?::text[]) ORDER BY id FOR UPDATE`, [orgId, ids, m.merged_ids]);
      if (!rows.length) continue;
      const list = split[t] || (split[t] = {});
      for (const r of rows) list[r.f] = [...(list[r.f] || []), r.id];
      if (t === "gift_fund_lines") split.of = { ...split.of, ...Object.fromEntries(rows.map(r => [r.id, r.gift])) };
      await run(`UPDATE ${t} SET fund_id = ? WHERE org_id = ? AND id = ANY(?::text[])`, [m.keeper_id, orgId, rows.map(r => r.id)]);
    }
    onto.add(m.keeper_id);
    await run("UPDATE fund_merges SET funds = ?::jsonb WHERE id = ? AND org_id = ?", [JSON.stringify(doc), id, orgId]);
  }
}

// Whatever a merge listed, a books line ends an Undo on the fund its gift ends on. One saved while the merge ran can be listed without
// the other. `gifts`, `books`: the ids listed; `funds`: the kept fund and the ones that are back.
const booksOf = async (client, orgId, books, { queryTx }) => (books.length ? await queryTx(client, `SELECT gift_id FROM ${LEDGER} WHERE org_id = ? AND id = ANY(?::text[]) AND gift_id IS NOT NULL`, [orgId, books]) : []).map(b => b.gift_id);
const booksFollow = (client, orgId, { gifts, books, funds }, { runTx }) => runTx(client, `UPDATE ${LEDGER} f SET fund_id = g.fund_id FROM gifts g
   WHERE f.org_id = ? AND (f.gift_id = ANY(?::text[]) OR f.id = ANY(?::text[])) AND g.id = f.gift_id AND g.org_id = f.org_id AND f.fund_id <> g.fund_id
     AND f.fund_id = ANY(?::text[]) AND g.fund_id = ANY(?::text[])`, [orgId, gifts, books, funds, funds]);

// A gift written back by itself, long after (a dispute won back): through the merges made meanwhile, with its books line.
async function cameBack(orgId, giftId) {
  const DB = require("../db/query");
  await DB.inOneStep(async () => {
    await noMergeNow(DB.query, orgId);
    const [book] = await DB.query(`SELECT id FROM ${LEDGER} WHERE org_id = ? AND gift_id = ?`, [orgId, giftId]);
    await throughMerges(DB.query, DB.run, orgId, [{ gift: giftId, book: book ? book.id : null }]);
  });
}

module.exports = { refundsFollow, refundIds, booksOf, booksFollow, cameBack, holdFunds, holdMerge, holdGifts, noMergeNow, campaignTurn, joinParts, splitAgain, ownFundStays, joinedSince, changedParts, throughMerges, splitCount };
