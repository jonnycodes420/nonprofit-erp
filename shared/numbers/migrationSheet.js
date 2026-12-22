// shared/numbers/migrationSheet.js · MIGRATE-1. THE VERIFICATION SHEET, WORKED OUT ONCE. Pure.
//
// Three columns: her old system, Steward, the difference; and every difference in named parts. One rule makes the parts
// add up, whatever the line (the total, a year, a fund, one donor, the counts):
//
//   each file row says what the OLD number holds because of it (oldPart) and what STEWARD holds because of it (nowPart);
//   a row where the two differ is a difference, under its one name (groupOf);
//   Not explained = the difference − every part named under it, worked out in one place (foot, below).
//
// FIX-65: every difference reads In Steward minus your file (+ means Steward holds more), the line's, each part's
// (nowPart − oldPart) and Not explained's alike. So Steward − old = the named parts + Not explained, always, and a part
// left out moves Not explained by exactly its amount. Not explained is a line of its own: it is never hidden and never
// set to zero.
//
// FIX-71 item 5. A PART IS NAMED ONLY WHEN IT CAN BE PART OF THE DIFFERENCE. A part comes from her files' rows, and her old
// system's number can hold less than her files do (a report for fewer years, or one that left out what was set aside). The
// parts then pulled the other way: one sheet said $6,372,395.31 was not explained on a difference of $2,192,856.78. A
// part that takes the line away from its difference is not a reason for it, so it is not named, and Not explained is
// never more than the difference. When parts are left out and something is still not explained, her number and her files
// contradict each other: the line says so (`wrong`), and it can't be signed until it is settled (FIX-77: Sign off names it as not signed).
//
// The old number is her old system's own report when there is one ("report"), or the export file's own rows ("file").
// A report and an export do not count the same things, and most reports do not say what they count. COUNTS is what a
// report is taken to count until she says otherwise; the screen shows each one, and what it changes.
"use strict";
const crypto = require("crypto");

const GROUPS = {
  future: "Dated in the future, so not counted yet",
  deleted: "From people deleted in Steward",
  dup: "Duplicates merged",
  again: "The same gift in more than one of your files",
  already: "Already in Steward before this move",
  refund: "Refunds and reversals",
  soft: "Soft credits, which aren't money",
  pledge: "Pledges, which aren't payments",
  notgift: "Rows that aren't gifts",
  aside: "Set aside for another reason",
  changed: "Changed in Steward since the import",
  unexplained: "Not explained",
};
const ORDER = Object.keys(GROUPS);

// What a summary report is taken to count. `refunds`: refunds already taken off its totals.
const COUNTS = {
  refunds: { def: false, label: "Refunds are already taken off" },
  copies: { def: true, label: "The same gift entered twice counts twice" },
  repeats: { def: false, label: "A gift ID listed twice in the export counts twice" },
  future: { def: true, label: "Gifts dated in the future are counted" },
  others: { def: true, label: "Tickets, fees and other rows Steward set aside are counted" },
  pledges: { def: false, label: "Pledges are counted" },
  soft: { def: false, label: "Soft credits are counted" },
};
const countsOf = given => Object.fromEntries(Object.entries(COUNTS).map(([k, v]) => [k, given && typeof given[k] === "boolean" ? given[k] : v.def]));

const hash = s => crypto.createHash("sha256").update(String(s)).digest("hex").slice(0, 12);
const nameKey = s => String(s ?? "").trim().toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
const MONEY_KINDS = new Set(["gift", "refund", "installment"]);
const NOT_A_GIFT = /\bnot a gift\b|in[- ]?kind|ticket|raffle|transfer|closed lost|withdraw|payout|\bfee\b|expense|invoice|paid out/i;

// The ledger: file rows beside their gifts. `ledger` is migrationLedger()'s answer; `runs` the imports, with their summaries.
function rowsOf(ledger, runs) {
  const gifts = new Map(ledger.gifts.map(g => [g.id, g])), mine = new Set(runs.map(r => r.id)), out = [], used = new Set();
  const giftView = g => g && { ...g, inM: mine.has(g.import_id) };
  const files = new Map(runs.map(r => [r.id, r.fileName]));
  const base = r => ({ id: `${r.import_id}:${r.n}`, importId: r.import_id, file: files.get(r.import_id), sheet: r.sheet, line: r.line, kind: r.kind, reason: r.reason, words: r.words,
    donorId: r.donor_id, who: r.who, oldKey: r.old_key, oldId: r.old_id, date: r.date, cents: r.cents, fund: r.fund, campaign: r.campaign });
  // a set-aside row she fixed became a gift (setAsideFix.js): the run says which
  const fixed = new Map(runs.flatMap(r => (r.fixedAside || []).filter(m => m.giftId).map(m => [`${r.id}|${m.sheet || ""}|${m.line}`, m.giftId])));
  for (const r of ledger.rows) {
    const x = base(r), fix = r.kind === "aside" ? fixed.get(`${r.import_id}|${r.sheet || ""}|${r.line}`) : null;
    if (fix && gifts.has(fix)) Object.assign(x, { kind: "gift", reason: null, fixed: true, gift: giftView(gifts.get(fix)) });
    else x.gift = giftView(gifts.get(r.gift_id)) || null;
    x.owner = MONEY_KINDS.has(x.kind) && x.reason !== "here" && !!x.gift && x.gift.inM;   // the one row Steward's gift is counted under
    if (x.owner) used.add(x.gift.id);
    out.push(x);
  }
  for (const g of ledger.gifts) {
    if (used.has(g.id) || !mine.has(g.import_id)) continue;
    // an import from before Steward kept the file's rows: the gift stands for its own row, and the sheet says so
    const before = !ledger.kept.has(g.import_id);
    out.push({ id: `g:${g.id}`, importId: g.import_id, file: files.get(g.import_id), sheet: null, line: null, kind: before ? (g.cents < 0 ? "refund" : "gift") : "added", reason: null, words: null,
      donorId: g.donor_id, who: null, oldKey: `d:${g.donor_id}`, oldId: null, date: g.day, cents: g.cents, fund: g.fund_name, campaign: g.campaign || null, gift: giftView(g), owner: true });
  }
  for (const r of runs) if (!ledger.kept.has(r.id)) (r.aside || []).forEach((a, i) => a.cents && a.reasonKey !== "total" && !a.splitTotal && out.push({ id: `${r.id}:a${i}`, importId: r.id, file: r.fileName, sheet: a.sheet, line: a.line,
    kind: "aside", reason: a.reasonKey, words: a.reason, donorId: null, who: a.who || null, oldKey: null, oldId: null, date: null, cents: a.cents, fund: null, campaign: null, gift: null, owner: false }));
  // ...and what that import brought in that is no longer its gifts' total: deleted or edited since. It can't say which rows,
  // only how much, because nothing kept them; a newer import names each one.
  for (const r of runs) if (!ledger.kept.has(r.id) && r.made && r.made.cents > 0) {
    const left = ledger.gifts.filter(g => g.import_id === r.id), cents = r.made.cents - left.reduce((n, g) => n + g.cents, 0), n = r.made.gifts - left.filter(g => g.cents > 0).length;
    if (cents || n > 0) out.push({ id: `${r.id}:since`, importId: r.id, file: r.fileName, sheet: null, line: null, kind: "since", reason: null, n: Math.max(0, n), donorId: null, who: "Changed after the import", oldKey: null, oldId: null, date: null, cents, fund: null, campaign: null, gift: null, owner: false,
      words: `${n > 0 ? `${n.toLocaleString("en-US")} of the gifts this import brought in ${n === 1 ? "is" : "are"} no longer in Steward` : "gifts from this import were edited after it"}. Steward didn't keep this file's rows, so it can't say which` });
  }
  return out;
}

// What the old number holds because of this row: { cents, n }, or null for nothing. counts = null reads the export file itself.
function oldPart(r, counts) {
  if (r.kind === "added") return null;
  if (r.kind === "since") return { cents: r.cents, n: r.n };
  const whole = { cents: r.cents, n: r.cents > 0 ? 1 : 0 };
  if (r.kind === "pledge") return counts && counts.pledges ? whole : null;
  if (r.kind === "soft") return counts && counts.soft ? whole : null;
  if (!counts) return whole;
  if (r.cents < 0) return counts.refunds ? whole : null;
  if (r.kind === "aside") {
    if (r.reason === "refund" || /refund|revers|chargeback/i.test(r.words || "")) return counts.refunds ? null : whole;
    if (r.reason === "copy" || r.reason === "same" || r.reason === "here") return counts.copies ? whole : null;
    if (r.reason === "repeatId") return counts.repeats ? whole : null;
    if (r.reason === "future") return counts.future ? whole : null;
    // the old system's amount moved after the first file: one gift there, so only what it moved by is a difference
    if (r.reason === "changed" && r.gift && r.gift.inM) return { cents: r.cents - r.gift.cents, n: 0 };
    if (r.reason === "deleted") return whole;
    return counts.others ? whole : null;
  }
  if (r.reason === "here" && r.gift && r.gift.inM) return null;   // a second file naming a gift the first brought in
  if (r.gift && r.gift.scheduled) return counts.future ? whole : null;
  return whole;
}
// What Steward holds because of it: the gift as it stands now. A deleted or erased person's gift, and one dated ahead, hold nothing.
function nowPart(r) {
  const g = r.owner && r.gift;
  return g && g.live && g.money ? { cents: g.cents, n: g.counted ? 1 : 0 } : null;
}

// The one name a difference goes under, and why, in a few plain words.
function groupOf(r) {
  const g = r.gift;
  if (r.kind === "added") return ["changed", "added to this import in Steward, not in the file"];
  if (r.kind === "since") return ["changed", r.words];
  if (r.kind === "soft") return ["soft", "a soft credit: recognition, not money"];
  if (r.kind === "pledge") return ["pledge", "a pledge: a promise, not a payment"];
  if (r.kind === "aside") {
    if (r.reason === "future") return ["future", r.words];
    if (r.reason === "deleted") return ["deleted", r.words];
    if (["copy", "same", "here", "repeatId"].includes(r.reason)) return ["dup", r.words];
    if (r.reason === "noname") return ["aside", r.words];
    if (/money paid out/i.test(r.words || "")) return ["notgift", r.words];
    if (r.reason === "refund" || r.reason === "refundNoGift" || r.cents < 0 || /refund|revers|chargeback/i.test(r.words || "")) return ["refund", r.words];
    if (NOT_A_GIFT.test(r.words || "")) return ["notgift", r.words];
    return ["aside", r.words];
  }
  if (r.reason === "here") return g && g.inM ? ["again", "this gift came in with another of your files"] : ["already", "Steward had this gift before this move"];
  if (g && g.scheduled) return ["future", "in Steward as a scheduled gift: it counts on its date"];
  if (g && !g.live) return ["deleted", g.erased ? "the person was erased in Steward" : "the person was deleted in Steward after the import"];
  if (r.kind === "refund") return ["refund", "Steward takes this refund off"];
  if (!g) return ["changed", "the gift is no longer in Steward"];
  if (!g.money) return ["notgift", `recorded in Steward as ${g.type || "a credit"}, not money`];
  if (g.cents === r.cents && g.full_refund) return ["refund", "refunded in full, so Steward doesn't count it as a gift"];
  return ["changed", "edited in Steward after the import"];
}

// The org's funds and each file label's fund: the name she mapped, the fund of that name, else where its gifts went.
function dimsOf(rows, { funds = [], fundMaps = [] }) {
  const byName = new Map(), names = new Map(funds.map(f => [f.id, f.name])), mapped = new Map(fundMaps.map(m => [m.label_key, m.fund_id]));
  for (const f of funds) if (!byName.has(nameKey(f.name))) byName.set(nameKey(f.name), f.id);
  const votes = new Map(), owners = new Map();
  const vote = (m, k, v) => { if (!m.has(k)) m.set(k, new Map()); const x = m.get(k); x.set(v, (x.get(v) || 0) + 1); };
  const top = m => m && [...m].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0][0];
  for (const r of rows) if (r.owner && r.gift) { vote(votes, nameKey(r.fund), r.gift.fund_id || "none"); if (r.oldKey) vote(owners, r.oldKey, r.gift.donor_id); }
  const fundKey = label => {
    const k = nameKey(label);
    if (mapped.has(k) && names.has(mapped.get(k))) return "f:" + mapped.get(k);
    if (k && byName.has(k)) return "f:" + byName.get(k);
    if (votes.has(k)) return "f:" + top(votes.get(k));
    return !k || ["unrestricted", "no fund", "none", "undesignated", "no fund named"].includes(k) ? "f:none" : "l:" + hash(k);
  };
  const labels = new Map();
  for (const r of rows) if (r.fund && !labels.has(fundKey(r.fund))) labels.set(fundKey(r.fund), r.fund);
  const donorOf = r => r.donorId || (owners.has(r.oldKey) ? top(owners.get(r.oldKey)) : null);
  return {
    fund: { old: r => fundKey(r.fund), now: r => "f:" + (r.gift.fund_id || "none"), ofLabel: fundKey, label: k => (k === "f:none" ? "No fund named" : names.get(k.slice(2)) || labels.get(k) || "A fund no longer in Steward") },
    campaign: { old: r => "c:" + hash(nameKey(r.campaign)), now: r => "c:" + hash(nameKey(r.gift.campaign)), ofLabel: l => "c:" + hash(nameKey(l)),
      label: k => { const r = rows.find(x => "c:" + hash(nameKey(x.campaign)) === k); return (r && r.campaign) || "No campaign named"; } },
    donor: { old: r => { const d = donorOf(r); return d ? "d:" + d : r.who ? "w:" + hash(nameKey(r.who)) : "w:none"; }, now: r => "d:" + r.gift.donor_id },
    ownerOf: oldKey => (owners.has(oldKey) ? top(owners.get(oldKey)) : (rows.find(r => r.oldKey === oldKey && r.donorId) || {}).donorId || null),
  };
}

const inSpan = (day, span) => !span || (!!day && day >= span.from && day <= span.to);

// Every row that makes a line, with what it holds on each side. `pick` narrows to a fund, a donor or a span of days.
function cellsOf(rows, { counts, span, dim, key }) {
  const out = [];
  for (const r of rows) {
    const o = oldPart(r, counts), w = nowPart(r);
    const old = o && inSpan(r.date, span) && (!dim || dim.old(r) === key) ? o : null;
    const now = w && inSpan(r.gift.day, span) && (!dim || dim.now(r) === key) ? w : null;
    if (old || now) out.push({ r, old, now });
  }
  return out;
}

// The parts of one difference, footed: { reasons, unexplained, wrong }. `gap` is how much more her files hold than the number
// printed. diff = Σ reasons + unexplained, and |unexplained| <= |diff|, always. `fileSide`: the old number is the files' own
// total, so any gap at all is Steward's rows not adding up to it.
function foot({ diff, parts, gap, fileSide = false }) {
  const sum = list => list.reduce((n, r) => n + r.value, 0), all = parts.filter(r => r.value);
  if (fileSide && gap) return { reasons: [], unexplained: diff, wrong: "rows" };
  if (Math.abs(diff - sum(all)) <= Math.abs(diff)) return { reasons: all, unexplained: diff - sum(all), wrong: null };
  const toward = all.filter(r => Math.sign(r.value) === Math.sign(diff)), left = diff - sum(toward);
  if (Math.abs(left) <= Math.abs(diff) && Math.sign(left) !== -Math.sign(diff)) return { reasons: toward, unexplained: left, wrong: left ? "contradicts" : null };
  return { reasons: [], unexplained: diff, wrong: diff ? "contradicts" : null };
}

// One line of the sheet. `printed` is the old number (null: the old side doesn't print one).
function lineOf({ key, label, kind, printed, cells, note, fileSide }) {
  const f = kind === "money" ? "cents" : "n", sum = side => cells.reduce((t, c) => t + (c[side] ? c[side][f] : 0), 0);
  const steward = sum("now"), accounted = sum("old");
  if (printed == null) return { key, label, kind, old: null, steward, diff: null, reasons: [], unexplained: 0, gap: 0, wrong: null, ...(note ? { note } : {}) };
  const by = new Map();
  for (const c of cells) { const d = (c.now ? c.now[f] : 0) - (c.old ? c.old[f] : 0); if (d) { const [g] = groupOf(c.r); by.set(g, (by.get(g) || 0) + d); } }
  const gap = accounted - printed;
  const parts = [...by].map(([g, v]) => ({ key: g, label: GROUPS[g], value: v })).sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key));
  return { key, label, kind, old: printed, steward, diff: steward - printed, gap, ...foot({ diff: steward - printed, parts, gap, fileSide }), ...(note ? { note } : {}) };
}

// The donors line counts people, so its parts are people: an old record with nothing counted in Steward, two old records
// that are one person here, and a person here the old side doesn't name.
function donorCells(cells) {
  const old = new Map(), now = new Set(), claimed = new Map(), out = [];
  for (const c of cells) {
    if (c.now && c.now.n) now.add(c.r.gift.donor_id);
    if (!c.old || c.old.n <= 0 || c.r.kind === "since") continue;   // gifts it can't name are nobody it can count
    const k = c.r.oldKey || `row:${c.r.id}`;
    if (!old.has(k)) old.set(k, { row: c, donors: [] });
    const o = old.get(k);
    if (c.now && c.now.n && !o.donors.includes(c.r.gift.donor_id)) o.donors.push(c.r.gift.donor_id);
  }
  for (const [k, o] of old) {
    const free = o.donors.find(d => !claimed.has(d));
    if (free) { claimed.set(free, k); continue; }
    const [g, why] = o.donors.length ? ["dup", "two records in your old system, one person in Steward"] : groupOf(o.row.r);
    out.push({ r: o.row.r, group: g, why, value: -1 });
  }
  for (const d of now) if (!claimed.has(d)) { const c = cells.find(x => x.now && x.r.gift.donor_id === d); out.push({ r: c.r, group: "changed", why: "counted in Steward under someone your old system doesn't list", value: 1 }); }
  return { old: old.size, steward: now.size, parts: out, now: [...now] };
}

// What the old side of these cells comes to, and the files' own totals added up.
const oldCents = cells => cells.reduce((n, c) => n + (c.old ? c.old.cents : 0), 0);
const oldGifts = rows => rows.reduce((n, r) => { const o = oldPart(r, null); return n + (o ? o.n : 0); }, 0);
const fileCents = runs => runs.reduce((n, r) => n + r.moneyCents, 0);

module.exports = { oldCents, oldGifts, fileCents, GROUPS, ORDER, COUNTS, countsOf, rowsOf, oldPart, nowPart, groupOf, dimsOf, cellsOf, foot, lineOf, donorCells, hash, nameKey };
