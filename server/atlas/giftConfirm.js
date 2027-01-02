// server/atlas/giftConfirm.js · ATLAS-15 item 2. A SUGGESTION NEVER WRITES A GIFT WITHOUT A YES, AND THE AMOUNT IS EXACT.
//
// Jarvis (2 to 3 Dec): "One click on Record: no confirmation dialog, no amount confirmation ... It created a real
// $6,345 gift ... the gift's own note says 'Ottoline Fenwhistle gave $6,345.50 today' but the gift was recorded at
// exactly $6,345.00."
//
// Two causes. The click went straight to the card's yes (POST /atlas/actions/:id/yes), which wrote the gift.
// And with AI on, the amount was read from the model's `amountWords` ("$6,345"), not from her own words: the
// shared reader (MONEY-1, shared/numbers/amount.js) read what it was given, exactly, and was given the wrong text.
//
// Now:
//   · exactCents: her own words hold the amount. An amount in them that is the model's to the dollar wins, so
//     "$6,345.50" stays $6,345.50 whatever the model wrote.
//   · Record opens a confirm step (GET /atlas/actions/:id/confirm): the amount, the date, the person, the fund and
//     where the suggestion came from (her words). Confirm posts { amount, date } back; the amount is read again by
//     the shared reader, and the gift is written by recordGift (the Add Gift route) only then. A yes without the
//     confirm is refused (needsConfirm), in the Atlas route and in the card route under it, and Do all leaves gift
//     suggestions waiting for their own confirm.
//   · Two waiting suggestions that look like one gift (the same person, the same amount to the dollar, said within
//     three days of each other) show as one, with "Another suggestion looks like this one" and a choice: record
//     once (the other is let go) or keep both as two gifts (`separate` on the later card).
"use strict";
const NO_FUND = require("../../shared/giftWords.js").NO_FUND_LABEL;   // FIX-90 item 4: a gift with no fund, in one word everywhere
const AMOUNT = require("../../shared/numbers/amount");
const usd = cents => require("../money/cents").formatCentsPlain(Math.round(cents || 0));
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TWIN_DAYS = 3;

// Every amount written in `text`, in cents, left to right.
function amountsIn(text) {
  const out = [];
  let rest = String(text || "");
  for (let i = 0; i < 12 && rest; i++) {
    const hit = AMOUNT.amountInText(rest);
    if (!hit) break;
    out.push(hit.cents);
    const at = rest.indexOf(hit.words);
    rest = at < 0 ? "" : rest.slice(at + hit.words.length);
  }
  return out.filter(c => c > 0);
}

// The cents a gift card carries: the model's amount, unless her own words hold that amount to the cent.
function exactCents(modelCents, ...texts) {
  if (!modelCents) return modelCents;
  for (const t of texts) for (const c of amountsIn(t)) if (Math.floor(c / 100) === Math.floor(modelCents / 100)) return c;
  return modelCents;
}

// The card behind a waiting gift line (or, ATLAS-21, a pledge line when `kinds` says so), or null.
async function giftCard({ query, parse }, orgId, a, kinds = ["gift"]) {
  if (!a || !a.request_id || !a.card_id) return null;
  const [m] = await query("SELECT id, text, cards, source, read FROM voice_memos WHERE id=? AND org_id=?", [a.request_id, orgId]);
  const c = m && (parse(m.cards) || []).find(x => x.id === a.card_id);
  return c && c.kind === "money" && kinds.includes(c.moneyKind) ? { memo: m, card: c } : null;
}

// What the confirm step shows.
async function sheet(ctx, orgId, a, today) {
  const g = await giftCard(ctx, orgId, a, ["gift", "pledge"]);
  if (!g) return null;
  const { query } = ctx;
  const [d] = await query("SELECT id, name FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL", [g.card.donorId, orgId]);
  const token = require("./cardToken").tokenFor(orgId, g.memo.id, g.card.id);   // ATLAS-21: Confirm carries the card's own token
  if (g.card.moneyKind === "pledge") {   // ATLAS-21 item 1: a pledge asks first too; its date is the day it is due
    const read = ctx.parse(g.memo.read) || {};
    const due = (read.followUps && read.followUps[0] && read.followUps[0].due) || "";   // FIX-246: nothing said when, so she picks it: today would be late tomorrow
    return { actionId: a.id, kind: "pledge", token, cents: g.card.cents, amount: usd(g.card.cents), date: due, donor: d ? { id: d.id, name: d.name } : null, fund: null,
      source: String(g.card.quote || g.memo.text || "").slice(0, 400), sourceWords: `You told Atlas: "${String(g.card.quote || g.memo.text || "").slice(0, 400)}"` };
  }
  const chosen = g.card.fundId ? (await query("SELECT id, name FROM fin_funds WHERE id=? AND org_id=?", [await require("../core/keptFund").keptFund(query, orgId, g.card.fundId), orgId]))[0] : null;
  const fund = chosen || await require("../../shared/numbers/defaultFund").defaultFund(query, orgId);
  return { actionId: a.id, kind: "gift", token, cents: g.card.cents, amount: usd(g.card.cents), date: today, donor: d ? { id: d.id, name: d.name } : null,
    fund: fund ? { id: fund.id, name: fund.name } : { id: null, name: NO_FUND },
    source: String(g.card.quote || g.memo.text || "").slice(0, 400), sourceWords: `You told Atlas: "${String(g.card.quote || g.memo.text || "").slice(0, 400)}"` };
}

// Her confirm, read: { cents, date } or { error, sentence }. The amount is read by the shared reader.
// ATLAS-21 item 1: a pledge is confirmed the same way; its date is the day it is due, so it may be ahead.
function readConfirm(body, today, kind = "gift") {
  const c = body && body.confirm;
  if (!c || typeof c !== "object") return { error: "confirm_first", sentence: "Check the amount, the date and where it came from, then confirm. Nothing is recorded until you do." };
  const r = AMOUNT.readAmount(String(c.amount == null ? "" : c.amount));
  if (!r || !(r.cents > 0)) return { error: "bad_amount", sentence: "That amount didn't read as money. Type it as you'd write it, like $6,345.50." };
  const date = String(c.date || "");
  if (!DAY.test(date)) return { error: "bad_date", sentence: kind === "pledge" ? "Pick the day the pledge is due." : "Pick the day the gift came in." };
  if (kind === "gift" && date > today) return { error: "future_date", sentence: "A gift can't be dated after today. Pick the day it came in." };
  return { cents: r.cents, date };
}

// ── LOOK-ALIKES ─────────────────────────────────────────────────────────────
// Over waiting gift lines `rows` (atlas_actions rows): Map keptId -> [twin rows], and the set of folded ids.
// The earliest of a look-alike set is kept; a later card marked `separate` stands on its own.
async function lookAlikes(ctx, orgId, rows) {
  const gifts = rows.filter(r => r.kind === "gift" && r.state === "waiting" && r.waits === true && r.request_id && r.card_id);
  const folded = new Set(), twins = new Map();
  if (gifts.length < 2) return { twins, folded };
  const memos = await ctx.query("SELECT id, cards FROM voice_memos WHERE org_id=? AND id = ANY(?::text[])", [orgId, [...new Set(gifts.map(r => r.request_id))]]);
  const cardsOf = new Map(memos.map(m => [m.id, ctx.parse(m.cards) || []]));
  const withCard = gifts.map(r => ({ r, c: (cardsOf.get(r.request_id) || []).find(x => x.id === r.card_id) }))
    .filter(x => x.c && x.c.state === "waiting" && x.c.cents > 0)
    .sort((x, y) => new Date(x.r.created_at) - new Date(y.r.created_at) || String(x.r.id).localeCompare(String(y.r.id)));
  for (let i = 0; i < withCard.length; i++) {
    const a = withCard[i];
    if (folded.has(a.r.id)) continue;
    for (let k = i + 1; k < withCard.length; k++) {
      const b = withCard[k];
      if (folded.has(b.r.id) || b.c.separate) continue;
      const days = Math.abs(new Date(b.r.created_at) - new Date(a.r.created_at)) / 864e5;
      if (b.c.donorId === a.c.donorId && Math.floor(b.c.cents / 100) === Math.floor(a.c.cents / 100) && days <= TWIN_DAYS) {
        folded.add(b.r.id);
        if (!twins.has(a.r.id)) twins.set(a.r.id, []);
        twins.get(a.r.id).push({ id: b.r.id, line: b.r.line, source: String(b.c.quote || "").slice(0, 200), at: b.r.created_at });
      }
    }
  }
  return { twins, folded };
}

// Lines out (actionOut's shape) with the look-alikes folded under the first, and how many it folded.
async function foldLines(ctx, orgId, rows, lines) {
  const { twins, folded } = await lookAlikes(ctx, orgId, rows);
  const out = lines.filter(l => !folded.has(l.id)).map(l => (twins.has(l.id)
    ? { ...l, alike: twins.get(l.id), alikeLine: twins.get(l.id).length === 1 ? "Another suggestion looks like this one." : `${twins.get(l.id).length} other suggestions look like this one.` } : l));
  return { lines: out, folded: folded.size };
}

// Mounted by routes/atlas.js. `yes(req, a, confirm)` is the Atlas route's own yes (the card's, with her confirm).
function mount(app, { query, run, wrap, requireAuth, checkWriteAccess, parse, actionRow, today, setSeparate, settle }) {
  const ctx = { query, parse };
  app.get("/atlas/actions/:id/confirm", requireAuth, wrap(async (req, res) => {
    let a = await actionRow(req.user.orgId, req.params.id);
    if (!a) return res.status(404).json({ error: "Not found" });
    // The same gift recorded another way since it was suggested (POLISH-3): said when the step opens, not after Confirm.
    if (a.state === "waiting" && settle && await settle(req.user.orgId, a)) a = await actionRow(req.user.orgId, a.id);
    if (a.state !== "waiting") return res.status(409).json({ error: "not_waiting", sentence: a.state === "done" ? `This ${a.kind === "pledge" ? "pledge" : "gift"} is already recorded, so there is nothing to confirm.` : "This suggestion isn't waiting any more." });
    const s = await sheet(ctx, req.user.orgId, a, await today(req.user.orgId));
    if (!s) return res.status(400).json({ error: "not_a_gift", sentence: "Only a gift or a pledge is confirmed this way." });
    const mine = await require("./whose").linesSql(req);   // FIX-230
    const { twins } = await lookAlikes(ctx, req.user.orgId, await query(`SELECT * FROM atlas_actions WHERE org_id=? AND kind='gift' AND waits=true AND state='waiting'${mine.sql}`, [req.user.orgId, ...mine.args]));
    res.json({ sheet: { ...s, alike: twins.get(a.id) || [] } });
  }));
  // "They're two gifts": the later suggestion stands on its own from now on.
  app.post("/atlas/actions/:id/separate", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const a = await actionRow(req.user.orgId, req.params.id);
    if (!a || !(await giftCard(ctx, req.user.orgId, a))) return res.status(404).json({ error: "Not found" });
    await setSeparate(req.user.orgId, a);
    res.json({ ok: true, sentence: "Kept as two gifts. Each waits for its own confirm." });
  }));
}

module.exports = { amountsIn, exactCents, giftCard, sheet, readConfirm, lookAlikes, foldLines, mount, TWIN_DAYS };
