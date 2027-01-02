// server/atlas/inContext/fixes.js · ATLAS-14 items 2 and 3. FIVE FIXES, EACH A CARD BEFORE A WRITE.
//
// Each fix reads what is on file now, works out the change in code, and
// returns a card (every row it would write, before and after, in plain words)
// and a plan (the calls Approve makes: each one the route a person's own click
// uses, so the same permission checks, the same gift path and after-change
// step, the same audit row). Nothing here writes. When there is nothing to
// propose it says why in one line, and no card is made.
//
//   moveGift   a gift on the wrong fund or campaign: PUT /gifts/:id (the gift form's Save)
//   deposit    a deposit's amount matched to open gifts to the cent: POST /finance/deposits/record
//   recurring  a monthly gift that missed: a draft and a task, SENDS-1's proposal (never sent)
//   setAside   an import's set-aside rows, fixed row by row: POST /imports/:id/set-aside/fix
//   merge      the duplicates on screen, field by field: POST /data-health/merge
//
// Every figure on a card comes from its source (the `gifts` figure source for a
// fund's or a campaign's total, Finance's Not yet on a deposit set, each
// person's Lifetime), and the "after" is that figure with this one change.
// `undo` is the calls Undo makes; "{{0.batchId}}" is filled from what the
// first Approve call answered (a deposit's batch, a merge's id).
"use strict";

const money = require("../../money/cents");
const usd = c => money.formatCents(Math.round(Number(c) || 0));
const usdShort = c => money.formatCentsPlain(Math.round(Number(c) || 0));
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || "")); return m ? `${MON[+m[2] - 1]} ${+m[3]}, ${m[1]}` : "no date"; };
const first = n => String(n || "").split(/\s+/)[0];

// Names on file that appear in her words, longest first ("Building Fund" before "Building").
function namedIn(text, rows) {
  const t = ` ${String(text || "").toLowerCase().replace(/[^a-z0-9$&' ]+/g, " ").replace(/\s+/g, " ")} `;
  return rows.filter(r => r.name && t.includes(` ${String(r.name).toLowerCase().replace(/[^a-z0-9$&' ]+/g, " ").replace(/\s+/g, " ").trim()} `))
    .sort((a, b) => String(b.name).length - String(a.name).length);
}
// The part of her words after "to", "into", "should be in": where the gift goes.
const towards = text => { const p = String(text).split(/\b(?:to|into|onto|under|should (?:be|go) (?:in|on|to|under)|belongs (?:in|to|on))\b/i); return p.length > 1 ? p.slice(1).join(" ") : ""; };

async function personOnScreenOrNamed(c) {
  if (c.screen.donorId) {
    const [d] = await c.query("SELECT id, name FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL", [c.screen.donorId, c.orgId]);
    if (d) return d;
  }
  const v = require("../../auth/portfolio").visibleSql(c.req, "d");
  const rows = await c.query(`SELECT d.id, d.name FROM donors d WHERE d.org_id=? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND length(d.name) > 3
                                AND position(lower(d.name) in lower(?)) > 0${v.sql} ORDER BY length(d.name) DESC LIMIT 3`, [c.orgId, c.text, ...v.args]);
  return rows.length === 1 || (rows.length > 1 && rows[0].name.length > rows[1].name.length) ? rows[0] : null;
}

// The `gifts` figure source's value, as her (GET /figures/gifts/rows): a fund's or a campaign's total.
async function giftsFigure(c, params) {
  const r = await c.get(`/figures/gifts/rows?${new URLSearchParams({ ...params, pageSize: "1" })}`);
  return r.status === 200 && r.body && r.body.cents != null ? Number(r.body.cents) : null;
}

// ── 1 · A GIFT ON THE WRONG FUND OR CAMPAIGN ────────────────────────────────
const MOVE = /\b(move|moved|put|switch|change|recode|re-code|reassign|belongs?|should (?:be|go)|wrong|on the wrong|in the wrong)\b/i;
const MOVE_WHAT = /\b(fund|campaign|appeal|designation)\b/i;
const A_GIFT = /\b(gift|donation|check|cheque|contribution)\b|\$\s?\d/i;   // "put her in the appeal group" is not a gift
async function moveGift(c) {
  if (!MOVE.test(c.text) || !A_GIFT.test(c.text) || !(MOVE_WHAT.test(c.text) || c.screen.giftId)) return null;
  const AT = await import("../../../shared/atlas.js");
  const [funds, camps] = await Promise.all([
    c.query("SELECT id, name FROM fin_funds WHERE org_id=? AND retired_at IS NULL", [c.orgId]),
    c.query("SELECT id, name, start_date, end_date FROM campaigns WHERE org_id=?", [c.orgId]),
  ]);
  // Which gift: the one open on screen, else the person's gift of the amount she said.
  let gift = null;
  const cents = AT.amountFromWords(c.text);
  if (c.screen.giftId) [gift] = await c.query("SELECT * FROM gifts WHERE id=? AND org_id=?", [c.screen.giftId, c.orgId]);
  const person = gift ? null : await personOnScreenOrNamed(c);
  if (!gift && person && cents) {
    [gift] = await c.query(`SELECT g.* FROM gifts g WHERE g.org_id=? AND g.donor_id=? AND ROUND(g.amount * 100) = ? AND g.refund_of IS NULL ORDER BY g.date DESC NULLS LAST, g.id LIMIT 1`, [c.orgId, person.id, cents]);
  }
  if (!gift) return { line: person ? (cents ? `I don't see a ${usdShort(cents)} gift from ${person.name}. Open the gift, or say its amount as it's recorded.` : `Which of ${first(person.name)}'s gifts? Say its amount.`)
    : "Which gift? Open the person, or say their name and the gift's amount." };
  const v = require("../../auth/portfolio").visibleSql(c.req, "d");
  const [donor] = await c.query(`SELECT d.id, d.name FROM donors d WHERE d.id=? AND d.org_id=? AND d.deleted_at IS NULL${v.sql}`, [gift.donor_id, c.orgId, ...v.args]);
  if (!donor) return { line: "That gift belongs to someone you can't open, so I can't change it." };
  // Where it goes: a fund or a campaign named after "to" (or anywhere), never the one it is on.
  const after = towards(c.text) || c.text;
  const fundTo = namedIn(after, funds).find(f => f.id !== gift.fund_id) || null;
  const campTo = namedIn(after, camps).find(k => k.id !== gift.campaign_id) || null;
  const wantCamp = /\b(campaign|appeal)\b/i.test(c.text) && !/\bfund\b/i.test(c.text) ? true : !/\b(campaign|appeal)\b/i.test(c.text) ? false : null;
  const to = wantCamp === true ? (campTo ? { camp: campTo } : null) : wantCamp === false ? (fundTo ? { fund: fundTo } : null) : (fundTo || campTo ? { fund: fundTo, camp: campTo } : null);
  if (!to) return { line: `Where should ${first(donor.name)}'s ${usdShort(Math.round(gift.amount * 100))} gift go? Say the fund or campaign by its name.` };
  const amount = Math.round(Number(gift.amount) * 100);
  const rows = [{ label: "Gift", before: `${usd(amount)} from ${donor.name}, ${day(gift.date)}`, after: "the same gift, the same amount and date" }];
  const totals = [];
  const fundName = id => (funds.find(f => f.id === id) || {}).name || "no fund";
  const campName = id => (camps.find(k => k.id === id) || {}).name || "no campaign";
  const body = {}, undoBody = {};
  const fy = require("../../../shared/numbers/fiscalYear");
  const sm = fy.startMonth(c.org);
  const yr = gift.date ? fy.yearStarting(fy.startYearOf(gift.date, sm), sm) : null;
  const toDay = yr ? (yr.end < c.today ? yr.end : c.today) : null;
  if (to.fund) {
    // FIX-227: its parts as they are now (less than was given once Stripe's own page lowered it), so Undo's add up to the gift
    let lines = ((await require("../../../shared/numbers/fundLines").partsFor(c.query, c.orgId, [gift.id])).get(gift.id) || []).filter(p => p.cents).map(p => ({ fund_id: p.fundId, amount: p.cents / 100 }));
    if (lines.length === 1) { gift = { ...gift, fund_id: lines[0].fund_id }; lines = []; }   // FIX-264: one line alone is an ordinary gift on that fund
    rows.push({ label: "Fund", before: lines.length ? `split across ${lines.length} funds` : fundName(gift.fund_id), after: to.fund.name });
    body.fundId = to.fund.id;
    undoBody.fundId = gift.fund_id || null;
    if (lines.length) undoBody.fundLines = lines.map(l => ({ fundId: l.fund_id, amount: Number(l.amount) }));
    if (yr && gift.date >= yr.start && gift.date <= toDay) {
      const label = `${yr.chartLabel}, to ${day(toDay)}`;
      // FIX-227: its refunds go with it, so what moves is the gift less those of this same year
      const moves = amount - await require("../../../shared/numbers/refunds").refundedOf(c.query, c.orgId, gift.id, yr.start, toDay);
      const was = await giftsFigure(c, { from: yr.start, to: toDay, fund: gift.fund_id || "none" });
      const now = await giftsFigure(c, { from: yr.start, to: toDay, fund: to.fund.id });
      if (!lines.length && was != null) totals.push({ label: `${fundName(gift.fund_id)} (${label})`, before: usd(was), after: usd(was - moves), source: { key: "gifts", params: { from: yr.start, to: toDay, fund: gift.fund_id || "none" } }, cents: [was, was - moves] });
      if (now != null) totals.push({ label: `${to.fund.name} (${label})`, before: usd(now), after: usd(now + moves), source: { key: "gifts", params: { from: yr.start, to: toDay, fund: to.fund.id } }, cents: [now, now + moves] });
    }
  }
  if (to.camp) {
    const refusal = require("../../money/campaignMatch").campaignWindowRefusal(to.camp, gift.date);
    if (refusal) return { line: `I can't move it to ${to.camp.name}: ${String(refusal).replace(/\.$/, "")}.` };
    rows.push({ label: "Campaign", before: campName(gift.campaign_id), after: to.camp.name });
    body.campaignId = to.camp.id;
    undoBody.campaignId = gift.campaign_id || null;
    for (const [k, sign] of [[gift.campaign_id ? camps.find(x => x.id === gift.campaign_id) : null, -1], [to.camp, 1]]) {
      if (!k) continue;
      const p = { from: String(k.start_date || "1900-01-01").slice(0, 10), to: String(k.end_date || c.today).slice(0, 10) < c.today ? String(k.end_date).slice(0, 10) : c.today, campaign: k.id };
      const was = await giftsFigure(c, p);
      if (was != null) totals.push({ label: `${k.name} raised`, before: usd(was), after: usd(was + sign * amount), source: { key: "gifts", params: p }, cents: [was, was + sign * amount] });
    }
  }
  rows.push({ label: "The gift's history", before: "", after: "a line saying Atlas moved it, approved by you" });
  const where = [to.fund ? to.fund.name : null, to.camp ? to.camp.name : null].filter(Boolean).join(" and ");
  return {
    kind: "move_gift", donorId: donor.id,
    card: { title: `Move ${first(donor.name)}'s ${usdShort(amount)} gift to ${where}`, rows, totals,
      sentence: `I'd move ${donor.name}'s ${usd(amount)} gift of ${day(gift.date)} to ${where}. The amount and date stay the same; the totals below follow it.` },
    plan: [{ method: "PUT", path: `/gifts/${gift.id}`, body }],
    undo: [{ method: "PUT", path: `/gifts/${gift.id}`, body: undoBody }],
    after: { tab: "donor", donorId: donor.id, section: "giving" },
  };
}

// A deposit is to the cent: "$6,345.50" is 634550. MONEY-1: amountFromWords reads through the one
// reader (shared/numbers/amount.js) now, so the slip no longer needs a reader of its own.
function centsOnSlip(text, AT) {
  return AT.amountFromWords(text);
}

// ── 2 · A DEPOSIT MATCHED TO ITS GIFTS ──────────────────────────────────────
const DEPOSIT = /\b(deposit|deposited|bank deposit|deposit slip|payout|went to the bank|banked)\b/i;
const DEPOSIT_DO = /\b(record|match|reconcile|enter|log|add|made|make|took|went|banked|deposited)\b/i;
async function deposit(c) {
  if (!DEPOSIT.test(c.text) || !DEPOSIT_DO.test(c.text)) return null;
  const AT = await import("../../../shared/atlas.js");
  const cents = centsOnSlip(c.text, AT);
  if (!cents) return { line: "How much was the deposit? Say the amount on the slip, to the cent." };
  if (require("../../auth/portfolio").isScoped(c.req.user)) return { line: "You see the people assigned to you, so a deposit, which holds everyone's gifts, is for a colleague who sees everyone." };
  const ND = require("../../finance/notYetDeposited");
  const open = (await c.query(`SELECT g.id, g.date, g.payment_method, ROUND(g.amount * 100)::bigint AS cents, ${require("../../../shared/numbers/giftPerson").PERSON_NAME("d")} AS name
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND d.deleted_at IS NULL AND ${ND.SQL("g")} ORDER BY g.date, g.id LIMIT 400`, [c.orgId]))
    .map(r => ({ id: r.id, date: String(r.date || "").slice(0, 10), method: r.payment_method, cents: Number(r.cents), name: r.name }));
  const S = require("../../../shared/numbers/depositMatch");
  const all = S.heldCents(open);
  const match = S.exact(open, cents);
  const list = gs => gs.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  if (!match) {
    const near = S.closest(open, cents);
    const nearWords = near ? ` The closest is ${usd(near.cents)}, ${near.items.length} ${near.items.length === 1 ? "gift" : "gifts"} (${list(near.items).slice(0, 4).map(g => `${g.name} ${usdShort(g.cents)}`).join(", ")}${near.items.length > 4 ? ", and more" : ""}), ${usd(Math.abs(cents - near.cents))} ${near.cents < cents ? "short" : "over"}.` : "";
    return { line: `No set of the ${open.length.toLocaleString("en-US")} gifts on Not yet on a deposit adds up to exactly ${usd(cents)}.${nearWords} I recorded nothing. Check the slip for a gift that isn't in Steward yet.` };
  }
  const on = c.today;
  const ref = require("../../finance/recordDeposit").refOf(on, cents);
  const rows = list(match).map(g => ({ label: `${g.name}, ${day(g.date)}${g.method ? `, ${String(g.method).toLowerCase()}` : ""}`, before: `${usd(g.cents)}, not yet on a deposit`, after: ref }));
  return {
    kind: "deposit",
    card: { title: `Record the ${usdShort(cents)} deposit: ${match.length} ${match.length === 1 ? "gift" : "gifts"}`, rows,
      totals: [{ label: "Not yet on a deposit (checks, cash and bank transfers, last 90 days)", before: `${open.length} gifts, ${usd(all)}`, after: `${open.length - match.length} gifts, ${usd(all - cents)}` },
        { label: "This deposit", before: "", after: `${match.length} gifts, ${usd(cents)}, to the cent` }],
      sentence: `${match.length} open ${match.length === 1 ? "gift adds" : "gifts add"} up to exactly ${usd(cents)}. I'd record them as one deposit on ${day(on)}.` },
    plan: [{ method: "POST", path: "/finance/deposits/record", body: { giftIds: match.map(g => g.id), cents, depositedOn: on } }],
    undo: [{ method: "POST", path: "/finance/imported-deposited/undo", body: { batchId: "{{0.batchId}}" } }],
    after: { tab: "finance" },
  };
}

// ── 3 · A RECURRING GIFT THAT MISSED ───────────────────────────────────────
const RECURRING = /\b(recurring|monthly|sustain\w*|subscription)\b/i;
const MISSED = /\b(miss\w*|fail\w*|didn'?t (?:come|go) through|declined|bounced|lapsed|stopped|skipped|late|overdue)\b/i;
// FIX-88 item 5: about every plan, not one person's gift: "our recurring health", "which monthly gifts failed?". With no
// person named, that is a question for the readers after this one, never "Whose monthly gift?".
const EVERY_PLAN = /\b(?:our|any(?:one|body|thing)?|every(?:one|body)?|all|how many|who(?:se)?|which|list|donors|people|plans|gifts|givers|sustainers)\b/i;
async function recurring(c) {
  if (!RECURRING.test(c.text) || !MISSED.test(c.text)) return null;
  const every = EVERY_PLAN.test(c.text);
  const person = await personOnScreenOrNamed(every ? { ...c, screen: {} } : c);
  if (!person && every) return null;
  if (!person) return { line: "Whose monthly gift? Open their record, or say their name." };
  const [s] = await c.query(`SELECT id, status, interval, ROUND(COALESCE(amount, 0) * 100)::bigint AS cents, ${require("../../../shared/numbers/orgTime").orgDayTextSql("current_period_end", "recurring_subscriptions.org_id")} AS period_end
       FROM recurring_subscriptions WHERE org_id=? AND donor_id=? ORDER BY created_at DESC LIMIT 1`, [c.orgId, person.id]);
  if (!s) return { line: `${person.name} has no recurring gift in Steward.` };
  const failing = ["past_due", "unpaid", "failed", "incomplete", "incomplete_expired"].includes(String(s.status));
  const overdue = s.period_end && new Date(`${s.period_end}T00:00:00Z`).getTime() + 7 * 864e5 < new Date(`${c.today}T00:00:00Z`).getTime() && ["active", "recovering"].includes(String(s.status));
  if (!failing && !overdue) return { line: `${person.name}'s ${s.interval === "year" ? "yearly" : "monthly"} gift of ${usd(s.cents)} hasn't missed: it is ${String(s.status).replace(/_/g, " ")}${s.period_end ? `, paid through ${day(s.period_end)}` : ""}.` };
  const fn = first(person.name);
  const AT = await import("../../../shared/atlas.js");
  const subject = `Your ${s.interval === "year" ? "yearly" : "monthly"} gift`;
  const said = require("../../../shared/spokenName.cjs").spokenFirst(person.name);   // FIX-212
  const body = `${said ? `Dear ${said}` : "Hello"},\n\nThank you for giving ${usd(s.cents)} every ${s.interval === "year" ? "year" : "month"}. Your last ${s.interval === "year" ? "yearly" : "monthly"} gift didn't come through${s.period_end ? ` after ${day(s.period_end)}` : ""}, so I wanted you to know. If you'd like to keep giving, reply here and we'll help you update it.\n\nWith gratitude,`;
  const due = AT.addDays(c.today, 2);
  return {
    kind: "recurring", donorId: person.id,
    // SENDS-1's proposal: the draft and the task, written only by her Save, and nothing sent.
    proposal: [
      { kind: "draft", donorId: person.id, name: person.name, subject, body, thanks: false, meet: false, month: null, remindMe: false, remindDue: AT.addDays(c.today, 7), remindTitle: `Follow up with ${person.name} about the monthly gift` },
      { kind: "follow_up", donorId: person.id, name: person.name, title: `Call ${fn} about the ${s.interval === "year" ? "yearly" : "monthly"} gift that missed`, due },
    ],
    line: `${person.name}'s ${s.interval === "year" ? "yearly" : "monthly"} gift of ${usd(s.cents)} ${failing ? `is ${String(s.status).replace(/_/g, " ")}` : `hasn't been paid since ${day(s.period_end)}`}. I drafted a follow-up and a task for you to save. Nothing is sent, and I didn't touch the plan in Stripe.`,
  };
}

// ── 4 · SET-ASIDE IMPORT ROWS ──────────────────────────────────────────────
const ASIDE = /\b(set[- ]aside|set aside|skipped rows?|left out|rows? (?:it|steward) (?:couldn'?t|didn'?t) (?:read|import)|unreadable|fix (?:these|the|those) rows)\b/i;
async function setAside(c) {
  if (!ASIDE.test(c.text) && !(c.screen.importId && /\bfix\b/i.test(c.text))) return null;
  let importId = c.screen.importId;
  if (!importId) { const [r] = await c.query("SELECT id FROM imports WHERE org_id=? AND reversed_at IS NULL AND rows_set_aside > 0 ORDER BY created_at DESC LIMIT 1", [c.orgId]); importId = r && r.id; }
  if (!importId) return { line: "No import has rows set aside. Open an import's receipt and ask again." };
  if (require("../../auth/portfolio").isScoped(c.req.user)) return { line: "You see the people assigned to you, so an import's rows are for a colleague who sees everyone." };
  const plan = await require("../../imports/setAsideFix").fixesFor({ query: c.query }, c.orgId, importId);
  if (!plan) return { line: "That import isn't one of this organization's." };
  const fixable = plan.rows.filter(r => r.fix), stay = plan.rows.filter(r => !r.fix);
  const count = Math.max(plan.setAside, plan.rows.length), staying = count - fixable.length;
  if (!fixable.length) return { line: `None of the ${count} rows set aside from ${plan.name} is one I can fix: ${stay.slice(0, 2).map(r => `line ${r.line}, ${r.why.replace(/\.$/, "")}`).join("; ")}${stay.length > 2 ? "; and the rest the same way" : ""}.` };
  const cents = require("../../../shared/numbers/depositMatch").heldCents(fixable);
  return {
    kind: "set_aside",
    card: { title: `Fix ${fixable.length} set-aside ${fixable.length === 1 ? "row" : "rows"} from ${plan.name}`,
      rows: fixable.map(r => ({ label: `Line ${r.line}${r.sheet ? ` of ${r.sheet}` : ""}: ${r.fix.name}, ${usd(r.cents)}`, before: `set aside: the date "${r.fix.from}"`, after: `a gift dated ${day(r.fix.date)}` })),
      totals: [{ label: "Set aside on the receipt", before: `${count} rows`, after: `${staying} ${staying === 1 ? "row" : "rows"}` }, { label: "Gifts this import brought in", before: "", after: `${fixable.length} more, ${usd(cents)}` }],
      stays: stay.slice(0, 20).map(r => ({ label: `Line ${r.line}${r.who ? `, ${r.who}` : ""}`, why: r.why })),
      staysCount: staying,
      sentence: `${fixable.length} of the ${count} rows set aside from ${plan.name} have a date with a letter for a digit. I'd read each one again, record ${fixable.length === 1 ? "it as a gift" : "them as gifts"} through the import (${usd(cents)}), and update the receipt.${staying ? ` ${staying} ${staying === 1 ? "stays" : "stay"} set aside, each with its reason on the receipt.` : ""}` },
    plan: [{ method: "POST", path: `/imports/${importId}/set-aside/fix`, body: { rows: fixable.map(r => ({ sheet: r.sheet, line: r.line })) } }],
    undo: [{ method: "POST", path: `/imports/${importId}/set-aside/unfix`, body: { batchId: "{{0.batchId}}" } }],
    after: { tab: "import", importId },
  };
}

// ── 5 · DUPLICATES ON SCREEN ───────────────────────────────────────────────
const MERGE = /\b(merge|combine|duplicates?|same person|dupes?)\b/i;
async function merge(c) {
  if (!MERGE.test(c.text)) return null;
  let pair = c.screen.pairs.length === 1 ? c.screen.pairs[0] : null;
  if (!pair && c.screen.pairs.length > 1) return { line: `${c.screen.pairs.length} pairs are on screen. Open the one you mean, then ask me to merge it.` };
  if (!pair) return null;   // no duplicates on screen: Atlas's old rule says it (Data health, for her to decide)
  const r = await c.get(`/data-health/pair?${new URLSearchParams({ a: pair.a, b: pair.b })}`);
  if (r.status !== 200 || !r.body) return { line: "I couldn't open that pair just now." };
  const p = r.body, kept = p.records[p.keptId], other = p.records[p.otherId];
  if (!p.confidence) return { line: `${kept.name} and ${other.name} don't look like the same person to Steward, so I won't propose merging them. Data health's Merge is there if you're sure.` };
  const shown = v => (v === null || v === undefined || String(v).trim() === "" ? "blank" : String(v).slice(0, 80));
  const rows = [];
  for (const f of p.fields) {
    const a = kept[f.key], b = other[f.key];
    if (shown(a) === shown(b)) continue;
    const pick = p.choices[f.key] === "other" ? b : a;
    rows.push({ label: f.label, before: `${shown(a)} / ${shown(b)}`, after: shown(pick) });
  }
  // FIX-63 item 4: a gift both records hold is on the card, kept once, before she approves.
  const twice = (p.sameGifts || []).filter(g => g.same && g.removeId);
  for (const g of twice) rows.push({ label: "Same gift?", before: `${usd(g.cents)} on ${g.date}, on both records`, after: "kept once" });
  const life = (p.lifetimeCents[p.keptId] || 0) + (p.lifetimeCents[p.otherId] || 0);
  return {
    kind: "merge", donorId: p.keptId,
    card: { title: kept.name === other.name ? `Merge the two records of ${kept.name}` : `Merge ${other.name} into ${kept.name}`, rows,
      totals: [{ label: `Lifetime giving of ${kept.name}`, before: `${usd(p.lifetimeCents[p.keptId] || 0)} and ${usd(p.lifetimeCents[p.otherId] || 0)}`, after: usd(twice.length ? p.ifOneCents : life) }],
      sentence: `Steward rates these two a ${p.confidence} match (${(p.reasons || []).slice(0, 2).join("; ") || "the same name"}). I'd keep ${kept.name === other.name ? "the record with more on it" : `${kept.name}'s record`} and bring the other one's gifts, notes and history into it. Each field below shows both records, then the one kept. Data health can undo it for 30 days.` },
    plan: [{ method: "POST", path: "/data-health/merge", body: { keptId: p.keptId, mergedId: p.otherId, choices: p.choices, ...(twice.length ? { oneGift: twice.map(g => g.removeId) } : {}) } }],
    undo: [{ method: "POST", path: "/data-health/merges/{{0.mergeId}}/undo", body: {} }],
    after: { tab: "donor", donorId: p.keptId },
  };
}

const ALL = [setAside, deposit, recurring, merge, moveGift];
// A question is answered, never fixed: "how many gifts aren't on a deposit?" goes to Atlas's readers.
const ASKS = /^\s*(?:and\s+)?(how|what|why|when|which|who|whom|whose|is|are|was|were|did|does|do|has|have|should|tell me|show me|list)\b/i;
async function propose(c) {
  if (ASKS.test(c.text) || require("../briefing").listed(c.text)) return null;   // FIX-88: a briefing is never a fix
  for (const f of ALL) { const out = await f(c); if (out) return out; }
  return null;
}

module.exports = { propose, moveGift, deposit, recurring, setAside, merge, namedIn, towards };
