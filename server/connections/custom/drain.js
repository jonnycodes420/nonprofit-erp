// server/connections/custom/drain.js · FIX-111. MESSAGES BECOME GIFTS THROUGH THE READ EVERY GIVING SOURCE USES.
//
// There is no second way to write a gift here. A few messages at a time are read by what she chose (fields.js), and handed to
// syncSource (server/boot/helpers-2.js) as the page a company's API would have answered: the same normalizeRow, the same
// planSourceRows and "Same gift?", the same writeSourceRow and recordGift, the same refunds (sourceRefunds.js).
//
//   HISTORY   messages that came before she turned it on. Nothing starts from them. The first read is one import.
//   LIVE      everything after that: gifts like PayPal's. One whose own day is over a month old starts nothing either.
//   WAITING   a gift that can't be read, or that would change one that is here, writes nothing. The row says why, and is read
//             again when she answers, or when its gift arrives (a refund that came first). A message about a payment that is
//             here is a repeat only when it says nothing new: with a field missing, or a word like refund, it waits too.
//             What is settled is never read again, whatever she changes after.
//
// WHAT BECAME OF EACH ONE IS READ BACK, never assumed: after the read, by the payment's own key (settle). So a run that stopped
// halfway, or two at once, end the same: the gift is there once, and the message says so.
"use strict";
const crypto = require("crypto");
const F = require("./fields");
const { isCustom } = require("./store");
const OT = require("../../../shared/numbers/orgTime.js");
const sourceConfig = require("../setup").configOf;
const SYS_SOURCE = { id: "system:giving-source", name: "Connected giving source" };   // what a check of any giving source writes as
const { isOldHistory } = require("../../money/historyGifts");
const JQ = require("../../jobs/jobQueue");
const KEPT = require("../../core/keptFund");
const { query, run, withTransaction } = require("../../../db");

const AT_ONCE = 100, ROUNDS = 200;
const sha = s => crypto.createHash("sha256").update(s).digest("hex");
const parse = v => (typeof v === "string" ? JSON.parse(v) : v);
let ctx = null;   // the read's own helpers, handed over once at boot (server/boot/steps-2.js)
const configure = c => { ctx = c; };

const soon = (orgId, sourceId, { all = false, forward = false } = {}) =>
  JQ.enqueue({ name: "sourceMessages", orgId, key: `sourceMessages:${sourceId}${all ? ":all" : ""}`, payload: { orgId, sourceId, all }, priority: 5, forward });

async function mappingOf(orgId, sourceId) {
  const [m] = await query("SELECT mapping, created_by_name, created_at FROM source_mappings WHERE org_id=? AND source_id=? ORDER BY seq DESC LIMIT 1", [orgId, sourceId]);
  // FIX-170: what she chose is only ever added to, so a fund merged away since is read as the fund kept, and an Undo is followed too.
  return m ? { ...m, mapping: { ...F.BLANK, ...KEPT.remap(await KEPT.awayMap(query, orgId), parse(m.mapping)).doc } } : null;
}
const fundsOf = async orgId => (await query("SELECT id, name, retired_at IS NOT NULL AS retired FROM fin_funds WHERE org_id=? AND COALESCE(is_sample,false)=false ORDER BY name", [orgId]));

// What reading needs to know that a message doesn't say.
async function envOf(orgId) {
  await F.ready();
  const org = await ctx.orgTz(orgId);
  const campaigns = new Map();
  for (const c of await require("../../core/campaignName").all(orgId)) { const k = String(c.name || "").trim().toLowerCase(); campaigns.set(k, campaigns.has(k) ? null : c); }
  return { timezone: org.timezone, today: ctx.orgToday(org), funds: await fundsOf(orgId), campaigns };   // ORG_TZ_SEAM_OK
}

// Every gift in a message, read. [{ n, ...readGift }]
function readMessage(sourceId, message, mapping, env) {
  const body = parse(message.body), entries = body == null ? [] : F.entriesOf(body, mapping.list);
  if (!entries) return [{ n: 0, state: "waiting", reason: "no_list", problem: "no_list", detail: { was: mapping.list.join(".") }, paymentId: null }];
  const seen = new Map();
  return entries.map((e, n) => {
    // With no payment id, a gift is what it says: the same words are the same gift, and a second one alike in the same message is another.
    const text = JSON.stringify(e.entry), nth = (seen.get(text) || 0) + 1;
    seen.set(text, nth);
    const r = F.readGift(e, mapping, { ...env, hash: sha(`${sourceId}\n${text}\n${nth}`).slice(0, 40) }, body);
    if (r.row) {
      const c = r.campaign ? env.campaigns.get(r.campaign.toLowerCase()) : null;
      Object.assign(r.row, { fundSaid: r.fundSaid, campaign: c ? c.name : "", campaignId: c ? c.id : null, startsNothing: isOldHistory(r.row.occurredAt, env.today) });
      if (r.campaign && !c) r.row.memo = [r.row.memo, `Campaign: ${r.campaign}`].filter(Boolean).join(" · ");
      r.who = r.row.donorEmail ? "e:" + sha(sourceId + r.row.donorEmail).slice(0, 32) : "n:" + sha(sourceId + r.row.donorName.toLowerCase()).slice(0, 32);
    }
    if (r.from) r.named = [r.from.email && "e:" + sha(sourceId + r.from.email).slice(0, 32), r.from.name && "n:" + sha(sourceId + r.from.name.toLowerCase()).slice(0, 32)].filter(Boolean);
    return { n, ...r };
  });
}

// The gift each payment id already is here, or is asked about: Map id -> { cents, gift, asked, stripe, refunds }.
async function onFile(orgId, provider, ids) {
  const out = new Map(), keys = [...new Set(ids.filter(Boolean))].map(id => `${provider}:${id}`);
  if (!keys.length) return out;
  const id = k => k.slice(provider.length + 1);
  for (const q of await query("SELECT external_key AS k, status, amount_cents::float8 AS cents, candidate->'refund' AS refund FROM gift_duplicate_questions WHERE org_id=? AND external_key = ANY(?::text[])", [orgId, keys]))
    if (q.status === "open") out.set(id(q.k), { cents: q.cents, asked: true, refunded: Number((parse(q.refund) || {}).total) || 0 });
  for (const g of await query(
    `SELECT x.k, g.id, ROUND(g.amount * 100)::float8 AS cents, g.date::text AS on, g.stripe_payment_id IS NOT NULL AS stripe, g.source_refunds FROM unnest(?::text[]) AS x(k)
       JOIN gifts g ON g.org_id=? AND g.external_id = x.k AND g.refund_of IS NULL
     UNION ALL SELECT x.k, g.id, ROUND(g.amount * 100)::float8, g.date::text, g.stripe_payment_id IS NOT NULL, g.source_refunds FROM unnest(?::text[]) AS x(k)
       JOIN gifts g ON g.org_id=? AND g.also_external_ids @> jsonb_build_array(x.k) AND g.refund_of IS NULL`, [keys, orgId, keys, orgId]))
    out.set(id(g.k), { cents: g.cents, gift: g.id, on: String(g.on).slice(0, 10), stripe: g.stripe, refunded: Number((((parse(g.source_refunds) || {}).by || {})[provider] || {}).total) || 0 });
  return out;
}

// How much of a gift has now been given back in all, or the question to ask. `before`: what this connection has said so far.
function refundTotal(e, gift, before, answer) {
  const say = e.refundCents, of = gift.cents;
  if (!say) return { total: of };
  if (say > of) return { wait: ["refund_over", { cents: say, of }] };
  if (answer === "all") return { total: of };
  if (answer === "part" || answer === "in_all") return { total: say };
  if (answer === "more") return before.cents + say > of ? { wait: ["refund_over", { cents: before.cents + say, of }] } : { total: before.cents + say };
  if (say === of) return { total: of };
  // The same message delivered again. Any other one about the same amount may be a second refund.
  if (before && before.cents) return say === before.said && e.m.body_hash === before.hash && e.m.id !== before.message ? { total: before.cents } : { wait: ["refund_more", { cents: say, before: before.cents, of }] };
  return e.chosen || e.state === "gift" ? { total: say } : { wait: ["refund_part", { cents: say, of }] };
}

// Whether an earlier message already held this many gifts under one payment ID: then this one is that list again.
async function twinsOf(orgId, sourceId, all) {
  const twins = all.filter(e => e.sameId > 1);
  if (!twins.length) return () => false;
  const bases = new Map();   // every id a list like this one could have left behind, and whose it is
  for (const e of twins) for (let k = 1; k <= e.sameId; k++) bases.set(k === 1 ? e.sent || e.paymentId : ownId(e.sent || e.paymentId, k), e.sent || e.paymentId);
  const most = new Map(), per = new Map();
  for (const g of await query("SELECT payment_id, message_id FROM source_message_gifts WHERE org_id=? AND source_id=? AND payment_id = ANY(?::text[]) AND NOT (message_id = ANY(?::text[])) AND state <> 'refunded'", [orgId, sourceId, [...bases.keys()], all.map(e => e.m.id)])) {
    const id = bases.get(g.payment_id), k = `${g.message_id}\n${id}`;
    per.set(k, (per.get(k) || 0) + 1); most.set(id, Math.max(most.get(id) || 0, per.get(k)));
  }
  return e => (most.get(e.sent || e.paymentId) || 0) >= e.sameId;
}
const ownId = (id, nth) => `${id}#${nth}`;
// One page: what each message's gifts are to become. Runs inside the source's own lock.
async function decide(orgId, source, messages, mapping, env, answers) {
  const settled = new Set((await query("SELECT message_id, n FROM source_message_gifts WHERE org_id=? AND message_id = ANY(?::text[]) AND state <> 'waiting'", [orgId, messages.map(m => m.id)])).map(r => `${r.message_id}:${r.n}`));
  const all = messages.flatMap(m => {
    const nth = new Map();
    return readMessage(source.id, m, mapping, env).map(e => {
      const id = e.paymentId, answer = answers.get(`${m.id}:${e.n}`) || null;
      const counts = !!id && ["gift", "waiting"].includes(e.state);
      if (counts) nth.set(id, (nth.get(id) || 0) + 1);
      const x = { m, ...e, answer, sameId: counts ? nth.get(id) : 1 };
      // The second gift under one payment ID in one message, once she has said it is a gift of its own.
      if (x.sameId > 1 && answer && answer.do === "another" && x.row) { x.sent = id; x.paymentId = x.row.externalId = ownId(id, x.sameId); }
      return x;
    });
  }).filter(e => !settled.has(`${e.m.id}:${e.n}`));
  const ids = [...new Set(all.flatMap(e => [e.paymentId, e.sent, e.paymentId && e.sameId > 1 && ownId(e.sent || e.paymentId, e.sameId)]).filter(Boolean))];
  // Other gifts under a payment ID, each filed as ID#2, ID#3: a refund of that ID may be of any of them.
  const lines = ids.length ? await query(`SELECT payment_id, state, reason FROM source_message_gifts WHERE org_id=? AND source_id=? AND ((state IN ('gift','asked','taken_out') AND payment_id LIKE ANY(?::text[])) OR (state='waiting' AND reason='same_id' AND payment_id = ANY(?::text[])))`,
    [orgId, source.id, ids.map(id => id.replace(/[\\%_]/g, "\\$&") + "#%"), ids]) : [];
  for (const l of lines) if (l.state !== "waiting" && /#\d+$/.test(l.payment_id) && !ids.includes(l.payment_id)) ids.push(l.payment_id);
  const here = await onFile(orgId, source.provider, ids);
  const amountOf = new Map(all.filter(e => e.row).map(e => [e.paymentId, e.row.amountCents]));
  const gone = await require("../takenOut").takenOut(query, orgId, source.provider, ids.map(id => ({ externalId: id, amountCents: amountOf.get(id) ?? null })));
  // What this connection has already said about each payment: the message that made the gift, and what was given back.
  const facts = new Map(), backs = new Map(), away = await KEPT.awayMap(query, orgId);   // FIX-170
  if (ids.length) for (const r of await query(
    `SELECT g.payment_id, g.state, g.message_id, g.n, g.cents::float8 AS cents, g.made_on::text AS on, g.who, g.fund_id, g.refund_cents::float8 AS refund_cents, (g.detail->>'said')::float8 AS said, m.body_hash FROM source_message_gifts g JOIN source_messages m ON m.id = g.message_id
      WHERE g.org_id=? AND g.source_id=? AND g.payment_id = ANY(?::text[]) AND g.state IN ('gift','asked','taken_out','refunded') ORDER BY m.seq, g.n`, [orgId, source.id, ids])) {
    const own = all.some(e => e.m.id === r.message_id && e.n === r.n);
    if (own) continue;
    r.fund_id = away.get(r.fund_id) || r.fund_id;
    if (r.state !== "refunded" && !facts.has(r.payment_id)) facts.set(r.payment_id, r);
    if (r.refund_cents && r.refund_cents >= ((backs.get(r.payment_id) || {}).cents || 0)) backs.set(r.payment_id, { cents: r.refund_cents, said: r.said ?? r.refund_cents, hash: r.body_hash, message: r.message_id });
  }
  const knownTwin = await twinsOf(orgId, source.id, all);
  const rows = [], refunds = [];
  const hold = (e, reason, detail, problem = `${e.m.id}:${e.n}`) => Object.assign(e, { state: "waiting", reason, problem: `${reason}:${problem}`, detail });
  // The day it says, when that is after the gift's own. A notice that only repeats the gift's day was given back the day it came.
  const refundDay = e => {
    const came = OT.orgDayOf(e.m.received_at, env), its = (facts.get(e.paymentId) || {}).on || (here.get(e.paymentId) || {}).on;
    return e.on && e.on <= env.today && !(its && e.on <= its) ? e.on : came < env.today ? came : env.today;
  };
  const factOf = id => here.get(id) || (rows.find(r => r.externalId === id) && { cents: rows.find(r => r.externalId === id).amountCents }) || null;
  // Which gift a refund is of, when several have its payment ID: { id }, { all: [ids] }, or { wait }. Matched only when nothing is left to guess.
  const whichGift = e => {
    const id = e.paymentId, mine = x => x === id || (x.startsWith(`${id}#`) && /^\d+$/.test(x.slice(id.length + 1)));
    const family = [...new Set([...ids, ...rows.map(r => r.externalId)])].filter(x => mine(x) && (factOf(x) || gone.has(x)));
    const open = lines.some(l => l.state === "waiting" && l.payment_id === id && !all.some(x => x.paymentId === id && x.reason !== "same_id" && x.sameId > 1)) || all.some(x => x !== e && x.state === "waiting" && x.reason === "same_id" && x.paymentId === id);
    if (family.length < 2 && !open) return { id };
    const live = family.filter(x => !gone.has(x)), said = (e.answer || {}).which;
    if (said === "all" && !open) return { all: live };
    if (live.includes(said)) return { id: said };
    // The whole order, line by line: as many refunds as gifts, for the same amounts.
    const beside = all.filter(x => x.m === e.m && x.state === "refund" && (x.asked || x.paymentId) === id && !(x.answer || {}).do);
    const centsOf = x => (factOf(x) || {}).cents, left = family.slice();
    if (!open && live.length === family.length && beside.length === family.length && beside.every(x => x.refundCents)) {
      const pairs = new Map();
      for (const x of beside) { const i = left.findIndex(f => centsOf(f) === x.refundCents); if (i < 0) break; pairs.set(x, left.splice(i, 1)[0]); }
      if (!left.length) return { id: pairs.get(e) };
    }
    // The one of them whose donor it names, for no more than that gift.
    const theirs = open || !e.refundCents ? [] : family.filter(x => (e.named || []).includes((facts.get(x) || {}).who));
    if (theirs.length === 1 && live.includes(theirs[0]) && e.refundCents <= centsOf(theirs[0])) return { id: theirs[0] };
    const sum = live.reduce((t, x) => t + centsOf(x), 0);
    return { wait: { cents: e.refundCents || null, open, gifts: live.map(x => ({ id: x, giftId: (here.get(x) || {}).gift || null, cents: centsOf(x) })), all: !open && live.length > 1 && (!e.refundCents || e.refundCents === sum) ? sum : null } };
  };
  const giveBack = (e, gift) => {
    const t = refundTotal(e, gift, backs.get(e.paymentId), e.saysBack && (e.answer || {}).do === "part" && backs.has(e.paymentId) ? null : (e.answer || {}).do);
    if (t.wait) { hold(e, t.wait[0], t.wait[1]); return false; }
    e.total = t.total;
    backs.set(e.paymentId, { cents: Math.max(t.total, (backs.get(e.paymentId) || {}).cents || 0), said: e.refundCents || t.total, hash: e.m.body_hash, message: e.m.id });
    if (!gift.stripe) refunds.push({ paymentId: e.paymentId, totalCents: t.total, occurredOn: refundDay(e) });
    return true;
  };
  for (const e of all) {
    const did = (e.answer || {}).do, prior = facts.get(e.paymentId), gift = here.get(e.paymentId);
    if (did === "leave_out" || did === "keep") { Object.assign(e, { state: did === "keep" ? "kept" : "left_out" }); continue; }
    if (did === "given_back" && e.reason === "negative") Object.assign(e, { state: "refund", refundCents: Math.abs(e.about.cents), on: e.about.on });
    const own = e.saysBack ? e.saysBack.cents || (e.about || {}).cents || null : null;   // how much that word may be about
    if (e.saysBack && (["all", "part", "more", "in_all"].includes(did) || (e.answer || {}).which)) Object.assign(e, { state: "refund", refundCents: did === "all" ? null : own, on: (e.about || {}).on || null });
    // About a payment that is here, and it can't all be read: that may be news, so it is never taken for a repeat.
    const back = () => hold(e, "says_back", { ...e.saysBack, cents: own, here: !!prior, of: prior ? prior.cents : e.row.amountCents });
    if (e.state === "waiting" && prior && ["missing", "bad_amount", "bad_date"].includes(e.reason) && !gone.has(e.paymentId)) { if (e.saysBack) { back(); continue; } e.detail = { ...e.detail, here: true }; e.problem += ":here"; }
    if (e.state === "never" && prior && !gone.has(e.paymentId) && prior.cents) { hold(e, "changed", { was: prior.cents, what: "status" }); continue; }
    if (e.state === "refund") {
      const which = whichGift(e);
      if (which.wait) { hold(e, "refund_which", which.wait); continue; }
      if (which.all) {
        e.asked = e.paymentId; e.isRefund = true; e.each = which.all.map(id => ({ id, total: factOf(id).cents, stripe: factOf(id).stripe })); e.total = e.each[0].total;
        for (const x of e.each) {
          backs.set(x.id, { cents: x.total, said: x.total, hash: e.m.body_hash, message: e.m.id });
          if (!x.stripe) refunds.push({ paymentId: x.id, totalCents: x.total, occurredOn: refundDay({ ...e, paymentId: x.id }) });
        }
        continue;
      }
      e.asked = e.paymentId; e.paymentId = which.id;
      if (gone.has(e.paymentId)) { e.state = "taken_out"; continue; }
      const its = factOf(e.paymentId);
      if (!its) { hold(e, "refund_unknown", { cents: e.refundCents }, "all"); continue; }
      e.isRefund = giveBack(e, its);
      continue;
    }
    if (e.state !== "gift") continue;
    if (e.saysBack && !["a_gift", "another"].includes(did) && !gone.has(e.paymentId)) { back(); continue; }
    if (e.sameId > 1 && did !== "another") { if (knownTwin(e)) e.state = "again"; else hold(e, "same_id", {}); continue; }
    if (prior) {
      const other = prior.who && e.who[0] === prior.who[0] && prior.who !== e.who;
      const what = prior.cents !== e.row.amountCents ? "amount" : prior.on !== e.row.occurredAt ? "date" : other ? "who" : prior.fund_id && e.row.fundId && prior.fund_id !== e.row.fundId ? "fund" : null;
      if (what) { hold(e, "changed", { was: prior.cents, now: e.row.amountCents, wasOn: prior.on, on: e.row.occurredAt, what }); continue; }
      if (!e.refundCents) { e.state = "again"; continue; }
      e.again = true;
    } else if (gift && gift.cents !== e.row.amountCents) {   // here already, and nothing kept of how it came (a run that stopped halfway)
      hold(e, "changed", { was: gift.cents, now: e.row.amountCents, what: "amount" }); continue;
    } else {
      facts.set(e.paymentId, { cents: e.row.amountCents, on: e.row.occurredAt, who: e.who, fund_id: e.row.fundId });
      rows.push(e.row);
    }
    if (e.refundCents && !gone.has(e.paymentId)) e.isRefund = giveBack(e, gift || { cents: e.row.amountCents });
  }
  return { all, rows, refunds };
}

// After the read: what is really here, written on each gift's own line.
async function settle(orgId, source, all, who) {
  const checked = all.filter(e => e.paymentId && (e.state === "gift" || e.isRefund));
  const here = await onFile(orgId, source.provider, checked.flatMap(e => [e.paymentId, ...(e.each || []).map(x => x.id)]));
  const gone = await require("../takenOut").takenOut(query, orgId, source.provider, checked.map(e => ({ externalId: e.paymentId, amountCents: e.row ? e.row.amountCents : null })));
  const missed = e => Object.assign(e, { state: "waiting", reason: "not_saved", problem: "not_saved" });
  for (const e of checked) {
    const g = here.get(e.paymentId);
    if (!g) { if (gone.has(e.paymentId)) e.state = "taken_out"; else missed(e); continue; }
    if (e.each && e.each.some(x => !x.stripe && ((here.get(x.id) || {}).refunded || 0) < x.total)) { missed(e); continue; }
    if (e.isRefund && !g.stripe && g.refunded < e.total) { missed(e); continue; }
    e.giftId = g.gift || null;
    e.state = e.state === "refund" ? "refunded" : e.again ? (e.isRefund ? "refunded" : "again") : g.asked ? "asked" : "gift";
  }
  const rows = all.map(e => ({ m: e.m.id, n: e.n, p: e.paymentId || null, s: e.state, r: e.state === "waiting" ? e.reason : null, b: e.state === "waiting" ? e.problem : null,
    d: e.state === "waiting" ? e.detail || {} : e.giftId || e.isRefund ? { giftId: e.giftId || undefined, said: e.isRefund ? e.refundCents || e.total : undefined } : null,
    c: (e.row ? e.row.amountCents : (e.about || {}).cents) ?? null, o: (e.row || {}).occurredAt || e.on || (e.about || {}).on || null, w: e.who || null, f: (e.row || {}).fundId || null, t: e.isRefund && e.state !== "waiting" ? e.total : null }));
  try { await write(orgId, source, rows, who); }
  catch (e) {   // One the database refuses never holds up the rest: each on its own, and that one waits.
    console.error(`[connection-in] org=${orgId} source=${source.id}: not settled together (${e.code || e.message})`);
    for (const id of [...new Set(rows.map(r => r.m))]) {
      try { await write(orgId, source, rows.filter(r => r.m === id), who); }
      catch (one) { console.error(`[connection-in] org=${orgId} message=${id}: ${one.code || one.message}`); await setAside(orgId, source, id, who); }
    }
  }
  return rows;
}
// A message Steward couldn't deal with. It is tried again by itself, and a person can end it.
const setAside = (orgId, source, id, who) => write(orgId, source, [{ m: id, n: 0, p: null, s: "waiting", r: "not_saved", b: "not_saved", d: {}, c: null, o: null, w: null, f: null, t: null }], who);
async function write(orgId, source, rows, who) {
  const messages = [...new Set(rows.map(e => e.m))], waits = new Set(rows.filter(r => r.s === "waiting").map(r => r.m));
  await withTransaction(async client => {
    const tx = (sql, args) => { let i = 0; return client.query(sql.replace(/\?/g, () => `$${++i}`), args); };
    await tx(
      `INSERT INTO source_message_gifts AS g (message_id, n, org_id, source_id, payment_id, state, reason, problem, detail, cents, made_on, who, fund_id, refund_cents, created_by, created_by_name)
       SELECT x.m, x.n, ?, ?, x.p, x.s, x.r, x.b, x.d, x.c, x.o::date, x.w, x.f, x.t, ?, ? FROM jsonb_to_recordset(?::jsonb) AS x(m text, n int, p text, s text, r text, b text, d jsonb, c bigint, o text, w text, f text, t bigint)
       ON CONFLICT (message_id, n) DO UPDATE SET payment_id=EXCLUDED.payment_id, state=EXCLUDED.state, reason=EXCLUDED.reason, problem=EXCLUDED.problem, detail=EXCLUDED.detail, cents=EXCLUDED.cents, made_on=EXCLUDED.made_on,
         who=EXCLUDED.who, fund_id=EXCLUDED.fund_id, refund_cents=EXCLUDED.refund_cents, updated_at=NOW() WHERE g.state = 'waiting'`, [orgId, source.id, who.id, who.name, JSON.stringify(rows)]);
    await tx(`UPDATE source_messages SET state = CASE WHEN id = ANY(?::text[]) THEN 'waiting' ELSE 'done' END, settled_at = CASE WHEN id = ANY(?::text[]) THEN NULL ELSE COALESCE(settled_at, NOW()) END,
        outcome = (SELECT string_agg(DISTINCT g.state, ',' ORDER BY g.state) FROM source_message_gifts g WHERE g.message_id = source_messages.id)
       WHERE org_id=? AND id = ANY(?::text[]) AND state <> 'done'`, [[...waits], [...waits], orgId, messages]);
  });
}

const isOn = source => !!source && source.status !== "disconnected" && !!sourceConfig(source).onAt;
const isPaused = source => !!sourceConfig(source).paused;

// Of these messages, those that can't even be looked at. Nothing is written.
async function unreadable(orgId, sourceId, ids) {
  const source = await ctx.loadGivingSource(orgId, sourceId), map = await mappingOf(orgId, sourceId), env = await envOf(orgId), bad = [];
  for (const m of await query("SELECT id, body, body_hash, received_at FROM source_messages WHERE org_id=? AND source_id=? AND id = ANY(?::text[]) AND state <> 'done' AND blanked_at IS NULL ORDER BY seq", [orgId, sourceId, ids]))
    try { await decide(orgId, source, [m], map.mapping, env, new Map()); } catch (e) { console.error(`[connection-in] org=${orgId} message=${m.id} can't be read: ${e.code || e.message}`); bad.push(m.id); }
  return bad;
}

// One batch through the read. `history`: the messages that came before she turned it on.
async function batch(orgId, sourceId, ids, { history, first, who }) {
  const kept = { all: [] };
  const adapter = { readsAll: true, fetchRows: async () => {
    const source = await ctx.loadGivingSource(orgId, sourceId), map = await mappingOf(orgId, sourceId);
    if (!isOn(source) || isPaused(source) || !map) return { rows: [], done: true };   // paused, or disconnected, while it waited its turn
    // Read again inside the source's lock: one that another run has dealt with meanwhile is left alone.
    const messages = await query("SELECT id, body, body_hash, received_at FROM source_messages WHERE org_id=? AND source_id=? AND id = ANY(?::text[]) AND state <> 'done' AND blanked_at IS NULL ORDER BY seq", [orgId, sourceId, ids]);
    const answers = new Map((await query("SELECT message_id, n, answer FROM source_message_gifts WHERE org_id=? AND message_id = ANY(?::text[]) AND answer IS NOT NULL", [orgId, messages.map(m => m.id)])).map(a => [`${a.message_id}:${a.n}`, parse(a.answer)]));
    kept.all = messages.map(m => ({ m, none: true }));
    const env = await envOf(orgId), out = await decide(orgId, source, messages, map.mapping, env, answers);
    kept.entries = out.all; kept.empty = messages.filter(m => !out.all.some(e => e.m.id === m.id));
    return { rows: out.rows, refunds: out.refunds, done: true };
  } };
  const read = () => ctx.syncSource(orgId, sourceId, { adapter, reason: "message", actor: who, firstRead: first, startsNothing: history, quiet: !first });
  let r = await read();
  if (!r.ok && ids.length) {   // One message nobody can read never holds up the others: find it, set it aside, and read the rest.
    const bad = await unreadable(orgId, sourceId, ids);
    if (bad.length) {
      const source = await ctx.loadGivingSource(orgId, sourceId);
      for (const id of bad) await setAside(orgId, source, id, who);
      ids = ids.filter(id => !bad.includes(id));
      r = await read();
    }
  }
  if (!r.ok) throw Object.assign(new Error(`the messages were not read: ${r.error}`), { code: r.error });
  const source = await ctx.loadGivingSource(orgId, sourceId);
  if (kept.entries && kept.entries.length) await settle(orgId, source, kept.entries, who);
  if (kept.empty && kept.empty.length) await run("UPDATE source_messages SET state='done', outcome='empty', settled_at=NOW() WHERE org_id=? AND id = ANY(?::text[]) AND state <> 'done'", [orgId, kept.empty.map(m => m.id)]);
  return kept.entries || [];
}

/**
 * Bring in what has come. all: every waiting message is read again too (she answered something, or changed the fields).
 * Otherwise only those that another message can settle: a refund that came before its gift, and one the database refused.
 * Answers { gifts, waiting, left } for the screen that asked.
 */
async function drain(orgId, sourceId, { all = false, who = SYS_SOURCE, rounds = ROUNDS } = {}) {
  const out = { read: 0, gifts: 0, asked: 0, waiting: 0, more: false };
  let source = await ctx.loadGivingSource(orgId, sourceId);
  if (!source || !isCustom(source.provider) || !isOn(source) || isPaused(source)) return out;
  const count = entries => { out.read += entries.length; for (const e of entries) { if (e.state === "gift") out.gifts++; if (e.state === "asked") out.asked++; if (e.state === "waiting") out.waiting++; } };
  const onAt = sourceConfig(source).onAt;
  if (!source.backfilled_at) {   // the first read: one import, even when there is nothing in it yet
    const first = await query("SELECT id FROM source_messages WHERE org_id=? AND source_id=? AND state='new' AND received_at <= ?::timestamptz ORDER BY seq LIMIT ?", [orgId, sourceId, onAt, AT_ONCE]);
    count(await batch(orgId, sourceId, first.map(m => m.id), { history: true, first: true, who })); rounds--;
  }
  let after = 0;
  const waits = all ? "" : "AND EXISTS (SELECT 1 FROM source_message_gifts g WHERE g.message_id = m.id AND g.state='waiting' AND g.reason IN ('refund_unknown','not_saved'))";
  for (const state of ["new", "waiting"]) for (after = 0;; rounds--) {
    if (rounds <= 0) { out.more = true; return out; }
    const next = await query(`SELECT m.id, m.seq, m.received_at <= ?::timestamptz AS history FROM source_messages m WHERE m.org_id=? AND m.source_id=? AND m.state=? AND m.blanked_at IS NULL
       ${state === "waiting" ? `AND m.seq > ? ${waits}` : ""} ORDER BY m.seq LIMIT ?`, [onAt, orgId, sourceId, state, ...(state === "waiting" ? [after] : []), AT_ONCE]);
    if (!next.length) break;
    // One kind at a time, in the order they came: history never starts anything, and live gifts do.
    const cut = next.findIndex(m => m.history !== next[0].history), some = cut < 0 ? next : next.slice(0, cut);
    count(await batch(orgId, sourceId, some.map(m => m.id), { history: next[0].history, first: false, who }));
    after = Number(some[some.length - 1].seq);
    source = await ctx.loadGivingSource(orgId, sourceId);
    if (!isOn(source) || isPaused(source)) return out;
  }
  return out;
}

JQ.handle("sourceMessages", async ({ orgId, sourceId, all }) => {
  const r = await drain(orgId, sourceId, { all });
  if (r.more) await soon(orgId, sourceId, { all, forward: true });
});

// Every quarter hour: a message whose turn was never queued (the server stopped between keeping it and saying so), and bodies
// that have done their work. Donor data isn't kept longer than it is needed.
const KEEP_BODY_DAYS = 90;
async function sweep() {
  const left = await query(
    `SELECT DISTINCT m.org_id, m.source_id FROM source_messages m
      WHERE m.state='new' OR (m.state='waiting' AND EXISTS (SELECT 1 FROM source_message_gifts g WHERE g.message_id = m.id AND g.state='waiting' AND g.reason='not_saved'))`);
  let owed = 0;
  for (const m of left) {
    const source = await ctx.loadGivingSource(m.org_id, m.source_id);
    if (isOn(source) && !isPaused(source)) { owed++; await soon(m.org_id, m.source_id); }
  }
  // A message of a connection that is gone has nobody to settle it, so the day its address closed counts.
  const blanked = await query(
    `UPDATE source_messages m SET body=NULL, blanked_at=NOW()
      WHERE m.blanked_at IS NULL AND (m.settled_at < NOW() - (?::int * INTERVAL '1 day')
         OR (m.received_at < NOW() - (?::int * INTERVAL '1 day') AND EXISTS (SELECT 1 FROM source_addresses a WHERE a.source_id = m.source_id HAVING BOOL_AND(COALESCE(a.closed_at < NOW() - (?::int * INTERVAL '1 day'), false))))) RETURNING m.org_id`, [KEEP_BODY_DAYS, KEEP_BODY_DAYS, KEEP_BODY_DAYS]);
  return { orgs: [...new Set(blanked.map(b => b.org_id))], detail: `${owed} to read, ${blanked.length} blanked` };
}

module.exports = { configure, ctx: () => ctx, soon, drain, sweep, mappingOf, fundsOf, envOf, readMessage, isOn, isPaused, onFile, decide, KEEP_BODY_DAYS };
