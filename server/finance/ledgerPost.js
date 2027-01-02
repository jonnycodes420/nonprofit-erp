// server/finance/ledgerPost.js · LEDGER-3 item 3. A WAITING GIFT CAN ACTUALLY POST.
//
// TRUTH-3's ledger line said a waiting gift "posts with its deposit". Nothing
// did that: imports never post (BUILD-83 Part 6, by design), the imported-
// deposited route only stamps `deposited_on`, and no route posted a waiting
// gift. On prod's demo 33 of 4,238 gifts were posted, so a fund with six
// figures of receipts read $0 on Finance.
//
// Now Finance has "Post to the books": the waiting gifts (shared/numbers/
// ledgerStatus.js, `waiting`) grouped by deposit (`deposit_ref`, else the day
// it was deposited, else "no deposit on file"), each group with its count and
// total, and she confirms the groups she means. Every row is written by
// postGiftRow, the same helper recordGift's Rule 3 calls, so a live gift and
// a posted one can never be booked two ways. One batch, one Undo, which removes
// exactly the rows that batch wrote (fin_transactions.post_batch_id).
//
// Never posted here: history (an import dated before this fiscal year, whose
// books are closed), a gift with no date (recordGift does not post those
// either), and anything when the org posts through its accounting system
// (orgs.ledger_posting_enabled = false). Imports still never post on their own.
//
//   GET  /finance/ledger-post            the waiting gifts by deposit, and recent batches
//   POST /finance/ledger-post            { groups: [{ key, rows, cents }] } or { all: { rows, cents } }  post them; { batchId }
//   POST /finance/ledger-post/:id/undo   remove exactly that batch's rows
"use strict";
const express = require("express");
const { newId } = require("../shared/newId");
const DF = require("../../shared/numbers/defaultFund");
const { formatCentsPlain: usd } = require("../money/cents");
const PS = require("./postingState");
const SAVE = require("../money/giftSave");   // FIX-97

const routers = { r1: express.Router() };

// THE ONE WRITE of a gift's ledger row. `q(sql, params)` returns rows (`?`
// placeholders; inside withAmbientTransaction it is the transaction's). One
// row per gift, ever (uq_fin_txns_gift): a second call writes nothing.
// postGiftRows writes many in one statement per 400; postGiftRow is one of them.
// Returns the gift ids it wrote a row for.
const COLS = 15;
const COUNT_AT = 1000;   // gifts in one posting; the imports' own mark (combined.js IMPORT_ANALYZE_AT)
async function postGiftRows(q, list) {
  const wrote = new Set();
  for (let i = 0; i < list.length; i += 400) {
    const part = list.slice(i, i + 400);
    const rows = await q(
      `INSERT INTO fin_transactions (id,org_id,date,description,vendor_donor,amount,type,account_id,fund_id,donor_id,source,gift_id,created_by,created_by_name,post_batch_id)
       VALUES ${part.map(() => `(${Array(COLS).fill("?").join(",")})`).join(",")}
       ON CONFLICT (gift_id) WHERE gift_id IS NOT NULL DO NOTHING RETURNING gift_id`,
      part.flatMap(r => [newId("ft"), r.orgId, r.date, r.description || `Gift from ${r.donorName || "Donor"}`, r.donorName || "", r.amount, "income",
        r.accountId, r.fundId, r.donorId, r.source || "gift", r.giftId, r.actorId, r.actorName, r.batchId || null]));
    for (const r of rows) wrote.add(r.gift_id);
  }
  return wrote;
}
async function postGiftRow(q, r) { return (await postGiftRows(q, [r])).size > 0; }

// FIX-97 · A GIFT AND ITS LEDGER LINE ARE ONE STATEMENT. The same row as postGiftRows writes, as a piece of the gift's own
// INSERT (like signals.statement), so a server that stops can't leave a gift the books never heard of. It looks up the
// posting setting, account 4010, the default fund and the person's name itself: a read before the save would make every
// gift of that amount wait at the gate (giftGate.js) for it.
//   `from`  the CTE the gift's insert is, RETURNING id: no gift saved, no line
//   `n`     the last placeholder the statement already uses
//   `hold`  leave the line out and say only whether it is owed
// `sql` goes after the gift's CTE. `booked` and `owed` are what to select: the line went in; or it is owed and didn't
// (no chart yet, no fund, held; `fund` is the one it went to), which postOwed below writes straight after. An organization that turned posting off owes none.
function statement(r, { from, n, hold = false }) {
  let k = n;
  const params = [], P = v => { params.push(v); return `$${++k}`; };
  const org = P(r.orgId);
  const posts = `EXISTS (SELECT 1 FROM ${from}) AND ${SAVE.POSTS_SQL(org)}`;
  if (hold) return { sql: "", params, booked: "FALSE", owed: `(${posts})`, fund: "NULL::text" };
  const date = P(r.date), said = P(r.description || null), amount = P(r.amount), fund = P(r.fundId || null), person = P(r.donorId);
  const sql = `,
     booked AS (INSERT INTO fin_transactions (id,org_id,date,description,vendor_donor,amount,type,account_id,fund_id,donor_id,source,gift_id,created_by,created_by_name)
       SELECT ${P(newId("ft"))}, ${org}, ${date}, COALESCE(${said}::text, 'Gift from ' || COALESCE(NULLIF(d.name, ''), 'Donor')), COALESCE(d.name, ''), ${amount}::numeric, 'income',
              a.id, f.id, ${person}, ${P(r.source || "gift")}, ${from}.id, ${P(r.actorId)}, ${P(r.actorName)}
         FROM ${from}
         JOIN LATERAL (SELECT ${SAVE.GIFT_ACCOUNT_SQL(org)} AS id) a ON a.id IS NOT NULL
         JOIN LATERAL (SELECT COALESCE(${fund}::text, ${DF.DEFAULT_FUND_SQL(org)}) AS id) f ON f.id IS NOT NULL
         CROSS JOIN LATERAL (SELECT ${SAVE.PERSON_NAME_SQL(person)} AS name) d
        WHERE ${posts}
       ON CONFLICT (gift_id) WHERE gift_id IS NOT NULL DO NOTHING RETURNING id, fund_id)`;
  return { sql, params, booked: "EXISTS (SELECT 1 FROM booked)", fund: "(SELECT fund_id FROM booked)", owed: `(${posts} AND NOT EXISTS (SELECT 1 FROM booked))` };
}

// The line a saved gift still owes, written straight after it: the chart is made if there is none. The gift is read and held in
// the same statement, so one deleted in between gets no line. Gives back { fund_id } when it is on the books, else null. It may
// throw, and the caller says what that means: the gift is saved, and a line that can't be written waits under Waiting to post.
const postOwed = (q, r, ensureOrgLedger) => SAVE.apart(q, async () => {
  await ensureOrgLedger(r.orgId, { heal: true });
  const L = statement(r, { from: "g", n: 2 });
  const [done] = await q(`WITH g AS (${SAVE.GIFT_HELD_SQL("$1", "$2")})${L.sql}
    SELECT fund_id FROM booked UNION ALL SELECT fund_id FROM fin_transactions WHERE gift_id = $1`, [r.giftId, r.orgId, ...L.params]);
  return done || null;
});

const { GROUP_KEY, groupLabel, fyFromOf, waitingGifts, groupsFor, goneToTrash } = require("../../shared/numbers/waitingToPost");

// FIX-93 item 5: what the undo says of gifts whose person is deleted (waitingToPost.js goneToTrash).
function notWaiting(all, lost) {
  const back = all - lost.gifts, who = lost.people.length === 1 ? lost.people[0].name : lost.people.length ? `${lost.people.length.toLocaleString("en-US")} people` : "";
  const isnt = `${all === 1 ? "It isn't" : back ? `${lost.gifts.toLocaleString("en-US")} ${lost.gifts === 1 ? "isn't" : "aren't"}` : "They aren't"} under Waiting to post, because ${who ? `${who} ${lost.people.length === 1 ? "is" : "are"} in the Trash` : "their person was deleted"}.`;
  return `${back ? `${back.toLocaleString("en-US")} ${back === 1 ? "is" : "are"} back under Waiting to post. ` : ""}${isnt}${who ? ` Bring ${lost.people.length === 1 ? "them" : "each one"} back to post ${lost.gifts === 1 ? "it" : "them"} again.` : ""}`;
}

function mount(ctx) {
  const { query, requireAuth, checkWriteAccess, wrap, actor } = ctx;
  const { withAmbientTransaction, withAdvisoryLock } = require("../../db");
  const app = routers.r1;
  const gate = checkWriteAccess || ((req, res, next) => next());

  app.get("/finance/ledger-post", requireAuth, wrap(async (req, res) => {
    const orgId = req.user.orgId;
    const [org] = await query("SELECT ledger_posting_enabled FROM orgs WHERE id = ?", [orgId]);
    const off = !!org && org.ledger_posting_enabled === false;
    const { groups, undated, oldest } = await groupsFor(query, orgId);
    // MONEY-2 item 1: live and undone postings, each with the one state (postingState.js)
    const recent = await PS.recentPostings(query, orgId, { limit: 5 });
    const n = groups.reduce((a, g) => a + g.n, 0), cents = groups.reduce((a, g) => a + g.cents, 0);
    res.json({
      postingOff: off,
      groups: groups.map(g => ({ ...g, amount: g.cents / 100 })),
      waiting: { n, cents, amount: cents / 100, oldest },
      undated: { ...undated, amount: undated.cents / 100 },
      recent: recent.map(b => ({ id: b.id, n: b.gift_count, cents: Number(b.cents), amount: Number(b.cents) / 100, at: b.created_at, by: b.created_by_name,
        words: b.words, undone: b.state.undone, undoneWords: b.state.words })),
      sentence: off
        ? "This organization posts through its accounting system, so Steward does not post gifts to its own books."
        : n
          ? `${n.toLocaleString("en-US")} ${n === 1 ? "gift is" : "gifts are"} waiting to post (${usd(cents)}), in ${groups.length} ${groups.length === 1 ? "deposit" : "deposits"}. Each gift posts as revenue to its own fund, dated the day it was given.`
          : "Nothing is waiting to post.",
      definition: "A waiting gift is recorded in Steward and not on the books yet. A gift recorded by hand on a gift form posts at once; imported gifts wait here until you post them. Gifts imported from before this fiscal year are history and never post.",   // THANKS-1 item 5
      ...(undated.n ? { undatedSentence: `${undated.n} waiting ${undated.n === 1 ? "gift has" : "gifts have"} no date, so ${undated.n === 1 ? "it" : "they"} cannot post until a date is added.` } : {}),
    });
  }));

  // FIX-76 item 1: a deposit opens to its gifts before she posts it. The same read
  // the POST checks against (waitingGifts, one group), so the rows foot to the
  // group's total to the cent: `cents` is their sum and `matches` says it equals
  // the row she clicked (the list may have moved since; then it says so).
  app.get("/finance/ledger-post/gifts", requireAuth, wrap(async (req, res) => {
    const orgId = req.user.orgId, key = String(req.query.key || "");
    if (!key) return res.status(400).json({ error: "pick_group", sentence: "Pick a deposit to open." });
    const asked = /^-?\d+$/.test(String(req.query.cents || "")) ? Math.trunc(+req.query.cents) : null;   // the row's own cents, as the list sent them
    res.json(await require("../../shared/numbers/waitingToPost").depositGifts(query, orgId, key, asked));
  }));

  app.post("/finance/ledger-post", requireAuth, gate, wrap(async (req, res) => {
    const orgId = req.user.orgId, who = actor(req);
    const every = req.body && req.body.all && typeof req.body.all === "object" ? { rows: Number(req.body.all.rows), cents: Number(req.body.all.cents) } : null;
    const asked = every ? [] : (Array.isArray(req.body && req.body.groups) ? req.body.groups : []).slice(0, 2000)
      .map(g => ({ key: String((g && g.key) || ""), rows: Number(g && g.rows), cents: Number(g && g.cents) })).filter(g => g.key);
    if (!every && !asked.length) return res.status(400).json({ error: "pick_groups", sentence: "Pick at least one deposit to post." });
    const [org] = await query("SELECT ledger_posting_enabled FROM orgs WHERE id = ?", [orgId]);
    if (org && org.ledger_posting_enabled === false) return res.status(409).json({ error: "posting_off", sentence: "This organization posts through its accounting system, so nothing was posted here." });

    const out = await withAdvisoryLock("ledgerpost:" + orgId, () => withAmbientTransaction(async () => {
      const fyFrom = await fyFromOf(query, orgId);
      const gifts = await waitingGifts(query, orgId, fyFrom, every ? null : asked.map(g => g.key));
      // What she saw is what posts: a group that changed since she looked is refused, whole.
      if (every) {
        const c = gifts.reduce((s, g) => s + Math.round(Number(g.amount) * 100), 0);
        if (gifts.length !== every.rows || c !== every.cents) return { status: 409, body: { error: "changed", sentence: `The waiting gifts changed since this list was read: ${gifts.length} can post now (${usd(c)}). Nothing was posted. Read the list again.` } };
        const keys = new Map();
        for (const g of gifts) { const k = keys.get(g.gkey) || { key: g.gkey, rows: 0, cents: 0 }; k.rows++; k.cents += Math.round(Number(g.amount) * 100); keys.set(g.gkey, k); }
        asked.push(...keys.values());
      }
      for (const a of (every ? [] : asked)) {
        const mine = gifts.filter(g => g.gkey === a.key);
        const c = mine.reduce((s, g) => s + Math.round(Number(g.amount) * 100), 0);
        if (mine.length !== a.rows || c !== a.cents) {
          return { status: 409, body: { error: "changed", sentence: `${groupLabel(a.key)} changed since this list was read: it now holds ${mine.length} ${mine.length === 1 ? "gift" : "gifts"} (${usd(c)}). Nothing was posted. Read the list again.` } };
        }
      }
      // MONEY-2 item 1: a posting of nothing is no posting (it would read as already undone, with no rows)
      if (!gifts.length) return { status: 409, body: { error: "nothing_waiting", sentence: "Nothing is waiting to post, so nothing was posted." } };
      const ledger = await ctx.ensureOrgLedger(orgId, { heal: true });
      const fallback = await DF.ensureDefaultFund(query, (sql, p) => query(sql, p), orgId) || ledger.genFundId;
      const batchId = newId("lpb");
      const wrote = await postGiftRows(query, gifts.map(g => ({
        orgId, giftId: g.id, date: g.date, amount: Number(g.amount), fundId: g.fund_id || fallback, donorId: g.donor_id, donorName: g.donor_name,
        accountId: ledger.contribAcctId, description: Number(g.amount) < 0 ? `${g.lost ? "Dispute lost" : "Refund"}: ${g.donor_name || "gift"}` : undefined,
        source: "post", actorId: who.id, actorName: who.name, batchId,
      })));
      let n = 0, cents = 0;
      for (const g of gifts) if (wrote.has(g.id)) { if (g.counted) n++; cents += Math.round(Number(g.amount) * 100); }
      await query(
        `INSERT INTO ledger_post_batches (id, org_id, groups, gift_count, cents, created_by, created_by_name)
         VALUES (?,?,?::jsonb,?,?,?,?) RETURNING id`,
        [batchId, orgId, JSON.stringify(asked.map(a => ({ key: a.key, label: groupLabel(a.key), rows: a.rows, cents: a.cents }))), n, cents, who.id, who.name]);
      return { status: 201, body: { batchId, n, cents, amount: cents / 100,
        sentence: `${n.toLocaleString("en-US")} ${n === 1 ? "gift" : "gifts"} posted to the books (${usd(cents)}), each to its own fund. Undo takes exactly these rows back off.` } };
    }));
    // FIX-227: a big posting is most of the books Postgres has never counted, and Finance's summary, read the moment this answers,
    // was refused after 10 s (34,000 gifts). So the table is counted first, as an import does. It can't fail or hold up the posting.
    if (out.status === 201 && out.body.n >= COUNT_AT) await require("../core/countTables").countTables("ledger-post", ["fin_transactions"]);
    if (out.status === 201) {
      req.audit && req.audit.entity && req.audit.entity("ledger_post", out.body.batchId, `${out.body.n} gifts posted`);
      req.audit && req.audit.action && req.audit.action(`posted ${out.body.n} waiting gifts (${usd(out.body.cents)}) to the books`);
    }
    res.status(out.status).json(out.body);
  }));

  app.post("/finance/ledger-post/:id/undo", requireAuth, gate, wrap(async (req, res) => {
    const orgId = req.user.orgId, who = actor(req), id = String(req.params.id);
    const out = await withAdvisoryLock("ledgerpost:" + orgId, () => withAmbientTransaction(async () => {
      const [b] = await query(`SELECT b.*, ${PS.ROWS_LEFT("b")} AS rows_left FROM ledger_post_batches b WHERE b.id = ? AND b.org_id = ? FOR UPDATE`, [id, orgId]);
      if (!b) return { status: 404, body: { error: "not_found", sentence: "That posting is not one of yours." } };
      // MONEY-2 item 1: undone by its Undo, or emptied by an import's undo or a delete: one state, refused in a sentence
      const st = PS.postingState(b);
      if (st.undone) return { status: 409, body: { error: "already_undone", undoneWords: st.words, sentence: st.sentence } };
      const gone = await query(
        `DELETE FROM fin_transactions WHERE org_id = ? AND post_batch_id = ? RETURNING ROUND(amount * 100)::bigint AS c, gift_id`, [orgId, id]);
      const lost = await goneToTrash(query, orgId, gone.map(r => r.gift_id).filter(Boolean));   // FIX-93 item 5
      await query("UPDATE ledger_post_batches SET undone_at = NOW(), undone_by = ?, undone_by_name = ? WHERE id = ? AND org_id = ? RETURNING id", [who.id, who.name, id, orgId]);
      const cents = gone.reduce((s, r) => s + Number(r.c), 0);
      return { status: 200, body: { undone: gone.length, cents, amount: cents / 100, inTrash: lost.people,
        sentence: `Undone. ${gone.length.toLocaleString("en-US")} ${gone.length === 1 ? "gift is" : "gifts are"} off the books again (${usd(cents)})${lost.gifts ? `. ${notWaiting(gone.length, lost)}` : " and back under Waiting to post."}` } };
    }));
    if (out.status === 200 && out.body.inTrash.length) out.body.canBringBack = !!req.user.support || (await require("../auth/access").liveRoleIn(req.user.userId, orgId)) === "admin";   // Restore is an admin's
    if (out.status === 200) req.audit && req.audit.action && req.audit.action(`undid posting ${id}: ${out.body.undone} gifts off the books`);
    res.status(out.status).json(out.body);
  }));
}

module.exports = { routers, mount, postGiftRow, postGiftRows, statement, postOwed };
