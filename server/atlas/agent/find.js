// server/atlas/agent/find.js · AGENT-6. find_people: THE DONORS LIST'S OWN FILTER, ASKED BY THE AGENT.
//
// Every filter here becomes the Donors list's query (GET /donors and /donors/ids, asked as her), so who she may see, what
// a field means and how it counts are the list's, never a second rule. A field or choice the list doesn't know comes
// back as an error the model can put right, never a guess. `ctx`: { req, query, orgId, today, get, me, lastList, privacy }.
"use strict";
const DL = require("../../donors/donorList");
const { toCents } = require("../../money/cents");
const { usd, day, ago, qs, DAY } = require("./words");
const { collapse } = require("../sameName");
const { spanWords } = require("./basis");
const { marksOf } = require("../../donors/peopleByIds");
const { largestGifts } = require("../../../shared/numbers/largestGift");

const MAX_ROWS = 50;
const IDS_CAP = 2000;          // ids read to count people once; past it the list's own count of records is said
// Fields only some staff may see, and Wealth Score is one (server/wealth/access.js).
const HIDDEN = new Set(["wealth_score", "auto_email", "no_date_gift", "address2", "country"]);
const STATUS = {
  lapsed: { lifecycle: "lapsed", notDeceased: "1" }, lapsing: { lifecycle: "lapsing" }, lybunt: { bunt: "lybunt" }, sybunt: { bunt: "sybunt" },
  new: { firstGiftThisYear: "1" }, not_thanked: { awaitingThanks: "1" }, board_member: { boardMember: "1" },
};
const STATUS_SAID = { lapsed: "lapsed, no gift in 12 months or more", lapsing: "lapsing", lybunt: "gave last fiscal year and nothing yet this one", sybunt: "gave in a fiscal year before last and nothing since",
  new: "first gift ever is this fiscal year", not_thanked: "has a gift not yet thanked", board_member: "board members" };

const FIELD_HELP = "Fields and ops: "
  + "one_gift (over | at_least) one single gift of that amount; gave (between) gave at least once in those dates, value 2025-07-01..2026-06-30; not_gave (between) nothing in those dates; "
  + "gave_total (over: strictly more | at_least: that amount or more) their total, inside the `gave` dates when you also filter by gave; lifetime, last_gift_amount, largest_gift (gte | lte | between, value 500 or 500..1000); "
  + "first_gift_date, last_gift_date, added (after | before | between); gift_count (gte | lte); last_contact (before) no contact on or after that date, people never contacted included; "
  + "status (is) lapsed | lapsing | lybunt | sybunt | new | not_thanked | board_member; monthly, open_pledge, volunteer, household (yes | no); "
  + "name (contains), city (is | in), county (is | in) without the word County, state (is) two letters, zip (is | starts | in), email, phone, employer (contains | blank | not_blank); "
  + "kind (is) person | organization; owner (is) a staff member's name, me, or none; tags, fund, campaign, group, event_attended, event_registered, payment_method, level, membership, stage (is) by name; "
  + "do_not_call, do_not_contact, do_not_email, do_not_mail, do_not_solicit (yes | no); text (contains) words in notes and tags. An imported field is cf:<key>.";

const lc = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const range = v => { const [a, b] = String(v).split("..").map(x => x.trim()); return { from: a || null, to: b || null }; };
const amount = v => { const t = String(v ?? "").replace(/[$,\s]/g, ""); return /^\d+(\.\d{1,2})?$/.test(t) ? t : null; };
const bad = error => ({ error });
const money = v => { const a = amount(v); return a == null ? String(v) : usd(toCents(a)); };

// The filters → { q: the list's query, where: [conditions], said: [each in words], window } or { error }.
async function compile(filters, ctx) {
  const q = {}, where = [], said = [];
  let window = null, fields = null, threshold = null;
  for (const f of filters || []) {
    const field = String(f.field || "").trim(), op = String(f.op || "is").trim(), v = String(f.value ?? "").trim();
    if (field === "one_gift" || field === "gave_total") {
      const a = amount(v); if (a == null) return bad(`${field} needs an amount, like 5000.`);
      // ATLAS-27 item 2: "over" is strictly more; "at_least" keeps the amount itself (shared/numbers/threshold.js), and the
      // answer says which (reply.js). The Donors list's gaveOver is strict, so "at least" asks for more than one cent less.
      const inclusive = ["at_least", "gte"].includes(op), cents = toCents(a);
      threshold = { cents, strict: !inclusive, measure: field };
      if (field === "one_gift" && inclusive) { where.push({ field: "largest_gift", op: "gte", value: a }); said.push(`one gift of at least ${money(a)}`); }
      else if (field === "one_gift") { q.giftOver = a; said.push(`one gift over ${money(a)}`); }
      else if (inclusive) { q.gaveOver = ((cents - 1) / 100).toFixed(2); said.push(`gave ${money(a)} or more in total`); }
      else { q.gaveOver = a; said.push(`gave more than ${money(a)} in total`); }
    } else if (field === "gave" || field === "not_gave") {
      const r = range(v);
      if (!DAY.test(r.from || "") || !DAY.test(r.to || "")) return bad(`${field} needs two dates, like 2025-07-01..2026-06-30.`);
      if (field === "gave") { q.gaveFrom = r.from; q.gaveTo = r.to; window = r; } else { q.notGaveFrom = r.from; q.notGaveTo = r.to; }
      said.push(`${field === "gave" ? "gave" : "gave nothing"} between ${day(r.from)} and ${day(r.to)}`);
    } else if (field === "status") {
      const k = lc(v).replace(/ /g, "_");
      if (!STATUS[k]) return bad(`status is one of ${Object.keys(STATUS).join(", ")}.`);
      Object.assign(q, STATUS[k]); said.push(STATUS_SAID[k]);
    } else if (field === "last_contact") {
      if (!DAY.test(v)) return bad("last_contact before needs a date, like 2025-12-16.");
      q.noContactSince = v.slice(0, 10); said.push(`no contact since ${day(v)}`);
    } else {
      fields = fields || new Map((await DL.fieldsFor(ctx.orgId)).filter(x => x.filter && !HIDDEN.has(x.key)).map(x => [x.key, x]));
      const d = fields.get(field);
      if (!d) return bad(`There is no field "${field}". ${FIELD_HELP}`);
      const ops = d.filter.map(o => o.op);
      const o = ops.includes(op) ? op : op === "is" && ops.includes("contains") ? "contains" : null;
      if (!o) return bad(`${field} takes ${ops.join(", ")}.`);
      let value = v, shown = v;
      let how = o;
      // "Jessamine" and "Jessamine County" are one county, however the address was placed.
      if (field === "county" && o !== "blank") { const names = v.split(",").map(x => x.replace(/\s+(?:county|counties)\b/ig, "").trim()).filter(Boolean); shown = names.join(", "); value = names.flatMap(n => [n, `${n} County`]).join(","); how = "in"; }
      if (o === "between") { const r = range(v); value = r; shown = d.format === "money" ? `${money(r.from)} and ${money(r.to)}` : `${day(r.from)} and ${day(r.to)}`; }
      else if (d.format === "money") shown = money(v);
      else if (d.format === "date" && DAY.test(v)) shown = day(v);
      if (o === "is" && d.options) {
        const want = field === "owner" && lc(v) === "me" ? lc(ctx.me.id) : lc(v);
        const hit = d.options.find(x => lc(x.value) === want) || d.options.find(x => lc(x.label) === want) || one(d.options.filter(x => lc(x.label).includes(want)));
        if (!hit) return bad(`There is no ${d.label.toLowerCase()} called "${v}". It is one of: ${d.options.slice(0, 40).map(x => x.label).join(", ")}.`);
        value = hit.value; shown = hit.label;
      }
      where.push({ field, op: how, value });
      said.push(["yes", "no"].includes(o) ? `${d.label.toLowerCase()}: ${o}` : field === "county" ? (o === "blank" ? "no county on file" : `in ${shown} County`) : field === "city" && o !== "blank" && o !== "not_blank" ? `in ${shown}`
        : `${d.label} ${String((d.filter.find(x => x.op === o) || {}).label || o)} ${["blank", "not_blank"].includes(o) ? "" : shown}`.trim());
    }
  }
  return { q, where, said, window, threshold };
}
const one = a => (a.length === 1 ? a[0] : null);

// "I want to call them": who can't be called, taken out and counted, each person under the first reason that fits.
const FOR = {
  call: [["do_not_call", "marked do not call"], ["do_not_contact", "marked do not contact"]],
  email: [["do_not_email", "marked do not email"], ["do_not_contact", "marked do not contact"]],
  ask: [["do_not_solicit", "marked do not solicit"], ["do_not_contact", "marked do not contact"]],
};
const query1 = (c, where, extra = {}) => qs({ ...c.q, ...extra, ...(where.length ? { where: { join: "and", conditions: where } } : {}) });

async function idsOf(ctx, c, where, extra) {
  const ids = []; let total = null, offset = 0;
  while (offset != null && ids.length < IDS_CAP) {
    const r = await ctx.get(`/donors/ids?${query1(c, where, { ...extra, offset })}`);
    if (r.status >= 300) return { error: (r.body && (r.body.sentence || r.body.message || r.body.error)) || "The Donors list couldn't read that." };
    if (total == null) total = r.body.total == null ? null : r.body.total;
    ids.push(...r.body.ids); offset = r.body.next;
  }
  return { ids, total: total == null ? ids.length : total };
}

// ATLAS-26's rule for a person filed as several records (server/atlas/onePerson.js): their records are added up, and a
// ranking by what they gave is by that sum. Map lead id -> { ids, cents, gifts }, for such people only.
const recordsOf = (id, recordIds) => (recordIds && recordIds.length ? recordIds : [id]);
async function addedUp(ctx, folded) {
  const many = (folded || []).filter(x => x.records > 1), out = new Map();
  if (!many.length) return out;
  const ids = many.flatMap(x => x.recordIds);
  const [life, gifts] = await Promise.all([require("../../../shared/numbers/lifetime").lifetimeCents(ctx.query, ctx.orgId, ids), require("../../../shared/numbers/giftCount").giftCounts(ctx.query, ctx.orgId, ids)]);
  for (const x of many) {
    const sum = { ids: x.recordIds, cents: x.recordIds.reduce((n, id) => n + (life.get(id) || 0), 0), gifts: x.recordIds.reduce((n, id) => n + (gifts.get(id) || 0), 0) };
    for (const id of x.recordIds) out.set(id, sum);
  }
  return out;
}
// Those sums on the page's rows, and, when the list is by lifetime or gifts, ranked again by them. Someone whose records
// only reach the page together is read and put in their place.
async function ranked(rows, whole, { ctx, sort, dir }) {
  const put = r => { const w = whole.get(r.donorId); return w ? { ...r, records: w.ids.length, recordIds: w.ids, d: { ...r.d, total_giving: w.cents / 100, gift_count: w.gifts } } : r; };
  const out = rows.map(put), by = { lifetime: "total_giving", gift_count: "gift_count" }[sort];
  if (!by) return out;
  if (dir === "desc" && out.length) {
    const last = Number(out[out.length - 1].d[by]) || 0, here = new Set(out.flatMap(r => recordsOf(r.donorId, r.recordIds)));
    const more = [...new Set(whole.values())].filter(w => !here.has(w.ids[0]) && (sort === "lifetime" ? w.cents / 100 : w.gifts) > last).slice(0, MAX_ROWS);
    const got = await Promise.all(more.map(w => ctx.get(`/donors/${encodeURIComponent(w.ids[0])}`)));
    for (const r of got) if (r.status < 300 && r.body && r.body.id) out.push(put({ donorId: r.body.id, d: r.body }));
  }
  return out.sort((a, b) => (dir === "asc" ? 1 : -1) * ((Number(a.d[by]) || 0) - (Number(b.d[by]) || 0)));
}

const SORTS = { lifetime: "lifetime", largest_gift: "largest_gift", last_gift_date: "last_gift_date", first_gift_date: "first_gift_date", gift_count: "gift_count", name: "name" };
const COLS = "largest_gift,last_contact,first_gift_date";

async function findPeople(input, ctx) {
  const c = await compile(input.filters, ctx);
  if (c.error) return { result: { error: c.error } };
  if (input.only_last_list) {
    if (!ctx.lastList) return { result: { error: "There is no earlier list in this conversation." } };
    c.q.fromAtlas = ctx.lastList.actionId; c.said.unshift("from the last list");
  }
  const purpose = FOR[input.purpose] ? input.purpose : null;
  const base = c.where.slice();
  const keep = purpose ? [...base, ...FOR[purpose].map(([f]) => ({ field: f, op: "no", value: null }))] : base;
  const extra = purpose ? { notDeceased: "1" } : {};
  const limit = Math.min(Math.max(parseInt(input.limit, 10) || 10, 1), MAX_ROWS);
  const sort = SORTS[input.sort] || "lifetime", dir = input.direction === "asc" ? "asc" : sort === "name" ? "asc" : "desc";
  const [all, page, outs] = await Promise.all([
    idsOf(ctx, c, keep, extra),
    ctx.get(`/donors?${query1(c, keep, { ...extra, cols: COLS, sort, dir, limit: Math.min(limit * 3, 150) })}`),
    purpose ? Promise.all([...FOR[purpose].map(([f], i) => idsOf(ctx, c, [...base, ...FOR[purpose].slice(0, i).map(([p]) => ({ field: p, op: "no", value: null })), { field: f, op: "yes", value: null }], extra)),
      idsOf(ctx, c, base, {}), idsOf(ctx, c, base, extra)]) : null,
  ]);
  if (all.error) return { result: { error: all.error } };
  if (page.status >= 300) return { result: { error: (page.body && page.body.sentence) || "The Donors list couldn't read that." } };
  // Each person once (sameName.js), over everyone who matched, so the count is people and not records.
  const hidden = ctx.privacy && ctx.privacy.on ? ctx.privacy.clientIds : new Set();   // CLIENT-SAFE-1: a client never goes to a model
  const visible = all.ids.filter(id => !hidden.has(id));
  const db = { query: ctx.query, orgId: ctx.orgId };
  const folded = all.total <= IDS_CAP ? (await collapse(visible.map(donorId => ({ donorId })), null, db)).rows : null;
  const whole = await addedUp(ctx, folded);
  const total = folded ? folded.length : all.total;
  let rows = (await collapse(page.body.donors.filter(d => !hidden.has(d.id)).map(d => ({ donorId: d.id, d })), null, db)).rows;
  if (whole.size) rows = await ranked(rows, whole, { ctx, sort, dir });
  rows = rows.slice(0, limit);
  const ids = [...new Set(rows.flatMap(r => recordsOf(r.donorId, r.recordIds)))];
  const PA = require("../../../shared/numbers/periodAmounts");
  const [big, inWindow] = await Promise.all([largestGifts(ctx.query, ctx.orgId, ids), c.window ? PA.periodCents(ctx.query, ctx.orgId, ids, c.window, ctx.today) : null]);
  const people = rows.map(({ donorId, d, records, recordIds }) => personRow(d, { donorId, records, recordIds, big: recordsOf(donorId, recordIds).map(id => big.get(id)).filter(Boolean).sort((a, b) => b.cents - a.cents)[0], window: inWindow ? recordsOf(donorId, recordIds).reduce((n, id) => n + (inWindow.get(id) || 0), 0) : null, today: ctx.today }));
  const left = [];
  if (outs) {
    FOR[purpose].forEach(([, words], i) => { const n = outs[i].total; if (n) left.push({ count: n, why: words }); });
    const dead = outs[outs.length - 2].total - outs[outs.length - 1].total;
    if (dead > 0) left.push({ count: dead, why: "marked deceased" });
  }
  // Fewer than she asked for: how many there would be with one filter let go. Code words the offer (reply.js) and the model
  // never sees the counts: on staging it put one filter's count beside the other's name.
  let loosen = null, unplaced = null;
  const asked = input.filters || [];
  if (total < limit && asked.length > 1) {
    loosen = (await Promise.all(asked.map(async (f, i) => {
      const c2 = await compile(asked.filter((_, k) => k !== i), ctx);
      if (c2.error) return null;
      if (input.only_last_list) c2.q.fromAtlas = ctx.lastList.actionId;
      const r = await idsOf(ctx, c2, purpose ? [...c2.where, ...FOR[purpose].map(([k]) => ({ field: k, op: "no", value: null }))] : c2.where, extra);
      if (r.error) return null;
      // People, as the list itself counts them: each once, and no client.
      const n = r.total <= IDS_CAP ? (await collapse(r.ids.filter(id => !hidden.has(id)).map(donorId => ({ donorId })), null, db)).rows.length : r.total;
      return n <= total ? null : { without: c.said[i + (input.only_last_list ? 1 : 0)], would_match: n };
    }))).filter(Boolean);
  }
  // A county is known only where the address was placed on the map: people it can't see are counted, never guessed.
  if (asked.some(f => f.field === "county" && f.op !== "blank")) {
    const rest = await compile([...asked.filter(f => f.field !== "county"), { field: "county", op: "blank", value: "" }], ctx);
    if (!rest.error) { const r = await idsOf(ctx, rest, rest.where, extra); if (!r.error && r.total) unplaced = r.total; }
  }
  const clients = all.ids.length - visible.length;
  if (clients) left.push({ count: clients, why: "kept private as clients" });
  const fiscal = c.window ? await require("../thisYear").yearSpan(ctx.query, ctx.orgId).catch(() => null) : null;   // ATLAS-27: a fiscal year's amounts say so
  const result = { filters: c.said, ...(c.threshold ? { threshold: require("../../../shared/numbers/threshold").said(c.threshold) } : {}), shown: people.length, total_matching: total, ...(total > people.length ? { not_shown: total - people.length } : {}), left_out: left,
    ...(loosen ? { fewer_than_asked: "Steward adds what letting go of one filter would give. Do not write about that." } : {}), ...(unplaced ? { match_the_rest_but_have_no_county_on_file: unplaced } : {}), people };
  return { result, people: people.map((p, i) => ({ ...card(p, rows[i]), ...(c.window ? { windowSaid: fiscal && fiscal.from === c.window.from ? `this fiscal year (${spanWords(c.window.from, c.window.to, ctx.today)})` : spanWords(c.window.from, c.window.to, ctx.today), window: { from: c.window.from, to: c.window.to > ctx.today ? ctx.today : c.window.to } } : {}) })), list: { ids: folded ? folded.map(x => x.donorId) : visible, said: c.said, threshold: c.threshold, loosen: loosen || [], short: !!loosen, limit, filters: input.filters, total, purpose, left } };
}

function personRow(d, { donorId, records = 1, big, window, today }) {
  const cell = d.cells || {};
  const last = d.last_gift_date ? String(d.last_gift_date).slice(0, 10) : null;
  return {
    id: donorId, name: d.name, ...(records > 1 ? { filed_as_records: records } : {}),
    city: d.city || null, county: d.county || null, state: d.state || null, phone: d.phone || "no phone on file",
    lifetime: usd(toCents(d.total_giving || 0)), gifts: d.gift_count || 0,
    largest_gift: big ? usd(big.cents) : "none", largest_gift_on: big ? day(big.date) : null,
    last_gift: last ? usd(toCents(d.last_gift_amount || 0)) : "none", last_gift_on: day(last), last_gift_was: ago(last, today),
    ...(cell.first_gift_date ? { first_gift_on: day(cell.first_gift_date) } : {}),
    ...(window != null ? { gave_in_those_dates: usd(window) } : {}),
    last_contact: cell.last_contact ? day(cell.last_contact) : "never contacted", last_contact_was: cell.last_contact ? ago(cell.last_contact, today) : null,
    owner: d.assigned_to_name || null,
    marks: marksOf(d),
  };
}
// What the card under the sentence shows: the same values the model read.
const card = (p, r) => ({ donorId: p.id, name: p.name, records: r ? r.records : 1, recordIds: r ? r.recordIds : [p.id], marks: p.marks, phone: p.phone,
  largest: p.largest_gift, largestOn: p.largest_gift_on, lastContact: p.last_contact, lastContactWas: p.last_contact_was, lifetime: p.lifetime, inWindow: p.gave_in_those_dates || null, place: [p.city, p.county ? `${p.county} County` : null].filter(Boolean).join(", ") });

module.exports = { findPeople, compile, personRow, card, FIELD_HELP, STATUS, MAX_ROWS };
