// shared/eventShape.js — BUILD-98 (switch) Part 4. THE DONOR SIDE OF A GALA.
//
// Not a ticketing system. Enough that an organisation running a gala or a
// barn open house does not need Eventbrite for the part that is about DONORS:
// ticket and sponsorship levels, a guest list, tables, who came, and a receipt
// that tells the truth about what was deductible.
//
// ── THE RULE THIS MODULE EXISTS TO HOLD ────────────────────────────────────
//     A TICKET IS A GIFT THAT BOUGHT SOMETHING, AND THE RECEIPT SAYS SO.
// A $150 ticket to a dinner worth $60 is a $150 gift of which $90 is
// deductible (IRS Publication 1771, the quid pro quo rule). The FULL amount is
// the gift — it is what the donor paid and what the org received, so totals,
// Drift and the ledger see $150 — and the receipt states the $60 and the $90.
// Everything is integer cents; the split is never re-derived from a float.
//
// A level's fair-market value can never exceed its price: that would be a
// negative deductible, which is a data-entry error, not a tax position.
//
// Pure: no DB, no network, no clock, no JSX.

export const LEVEL_KINDS = ["ticket", "sponsor"];
export const ATTENDANCE = ["registered", "attended", "no_show", "cancelled"];

// THREAD-3 · THE PEOPLE WHO DID NOT COME. One task per event, never one per
// person: most no-shows need no call, so the task holds the list and a draft
// each person can be sent or left. The draft waits in Drafts; nothing is sent.
export const MISSED_YOU = Object.freeze({
  subject: "Missed you at {{event_name}}",
  body: "Dear {{first_name}},\n\nWe missed you at {{event_name}}. I hope all is well. If you would like to hear how the evening went, I would be glad to tell you, and we would love to see you at the next one.\n\nWarmly,\n{{signature}}",
});
export function missedYouTaskTitle(eventName, n, drafted) {
  const who = n === 1 ? "1 person" : `${n} people`;
  return `Missed you at ${eventName}: ${who} did not come` + (drafted ? `, ${drafted === 1 ? "1 draft" : `${drafted} drafts`} waiting in Drafts` : "");
}
export const MAX_QTY = 50;

// FIX-69 item 4 · HOW MANY ONE PERSON MAY CHOOSE. Every number from 1 up to the
// smallest of: the ticket's places left, the event's places left, and MAX_QTY.
// Never a hand-picked list (the old one went 1 to 6, then 8, and 7 was missing).
// `levelLeft` / `eventLeft`: places left, or null when there is no limit.
export function placesOffered(levelLeft, eventLeft) {
  const lim = [levelLeft, eventLeft].filter(n => n != null && Number.isFinite(Number(n))).map(n => Math.max(0, Math.floor(Number(n))));
  return Math.min(MAX_QTY, ...lim);
}

// FIX-69 item 4 · WHERE IT IS. An event's place is shown as its address, or the
// page says the address is coming. A name with no street or town ("Hall") is
// never printed alone as if it were the address, and gets no map link (a map of
// "Hall" finds nothing). An address has a number in it (a street or a ZIP) or
// a comma (a place and its town).
export const ADDRESS_COMING = "Address coming";
export function venueOf(location) {
  const where = String(location == null ? "" : location).replace(/\s+/g, " ").trim().replace(/[.\s]+$/, "");
  if (!where) return { name: "", address: "", coming: true, map: "" };
  const isAddress = /\d/.test(where) || /,\s*\S/.test(where);
  return isAddress
    ? { name: "", address: where, coming: false, map: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(where)}` }
    : { name: where, address: "", coming: true, map: "" };
}

const toCents = v => Math.round(Number(v) * 100);

// EVENTS-4: a free ticket is a ticket at $0. It needs no payments connected:
// registering for it writes the guest and no gift (server/events/freeTickets.js).
export const isFreeLevel = l => !!l && (l.kind || "ticket") === "ticket" && toCents(l.price) === 0;

export function validateLevel(raw) {
  const errors = [];
  const kind = LEVEL_KINDS.includes(raw?.kind) ? raw.kind : "ticket";
  const name = String(raw?.name || "").trim().slice(0, 120);
  if (!name) errors.push("a level needs a name");
  // EVENTS-4: a ticket may be free ($0, typed as 0: registering for it writes
  // no gift). A sponsorship is money, so it is still more than $0. An empty
  // price is not a free ticket; it is a price nobody typed.
  const price = raw?.price === undefined || raw?.price === null || String(raw.price).trim() === "" ? NaN : toCents(raw.price);
  if (!Number.isFinite(price) || price < 0 || (price === 0 && kind === "sponsor"))
    errors.push(kind === "sponsor" ? "a price greater than zero" : "a price: 0 for a free ticket, or more");
  const fmv = raw?.fmv === undefined || raw?.fmv === null || raw?.fmv === "" ? 0 : toCents(raw.fmv);
  if (!Number.isFinite(fmv) || fmv < 0) errors.push("a fair-market value of zero or more");
  if (Number.isFinite(price) && Number.isFinite(fmv) && fmv > price)
    errors.push("the fair-market value cannot be more than the price, the deductible part would be negative");
  // EVENTS-2 — the member price. Null means the level has one price. It is
  // never above the full price and never below the fair-market value: a
  // ticket whose deductible part is negative is not a discount, it is a
  // mistake, and the same CHECK stands behind this in the database.
  const memberPrice = raw?.memberPrice === undefined || raw?.memberPrice === null || raw?.memberPrice === ""
    ? null : toCents(raw.memberPrice);
  if (memberPrice !== null) {
    if (!Number.isFinite(memberPrice) || memberPrice <= 0) errors.push("a member price greater than zero, or none at all");
    else {
      if (Number.isFinite(price) && memberPrice > price) errors.push("a member price cannot be more than the price");
      if (Number.isFinite(fmv) && memberPrice < fmv) errors.push("a member price below the fair-market value would make the deductible part negative");
    }
  }
  const capacity = raw?.capacity === undefined || raw?.capacity === null || raw?.capacity === "" ? null : Number(raw.capacity);
  if (capacity !== null && (!Number.isInteger(capacity) || capacity <= 0)) errors.push("capacity is a whole number of places");
  const recognition = String(raw?.recognition || "").trim().slice(0, 200) || null;
  // PARITY-2 Part 3: what a sponsorship comes with, one line each, shown as
  // a list on the public page's sponsor card. A textarea or an array.
  const benefits = (Array.isArray(raw?.benefits) ? raw.benefits : String(raw?.benefits || "").split(/\r?\n/))
    .map(x => String(x == null ? "" : x).trim().replace(/^[-*\u2022]\s*/, "").slice(0, 200)).filter(Boolean).slice(0, 12);
  return errors.length ? { ok: false, errors }
    : { ok: true, level: { kind, name, priceCents: price, fmvCents: fmv, memberPriceCents: memberPrice, capacity, recognition, benefits } };
}

// The split for a purchase of `qty` at this level, in cents.
export function ticketSplit({ priceCents, fmvCents = 0, qty = 1 }) {
  const q = Math.max(1, Math.min(MAX_QTY, Math.floor(Number(qty) || 1)));
  const total = priceCents * q;
  const received = fmvCents * q;
  return { qty: q, totalCents: total, fmvCents: received, deductibleCents: total - received };
}

// What the receipt says the donor received, in the donor's own terms.
export function quidProQuoDescription({ eventName, levelName, qty = 1, kind = "ticket" }) {
  const what = kind === "sponsor" ? `${levelName} sponsorship benefits` : `${qty === 1 ? "one" : qty} ${levelName} ${qty === 1 ? "ticket" : "tickets"}`;
  return `${what} to ${eventName}`;
}

// The line that thanks a sponsor in the programme and on the website. The org
// may write its own per level; otherwise the donor's name and the level.
export function recognitionLine({ donorName, levelName, recognition }) {
  if (recognition) return recognition.replace(/\{\{\s*name\s*\}\}/g, donorName || "");
  return `${donorName} · ${levelName}`;
}

// FIX-184: the same line for a sponsor who asked to be anonymous. A level's own words keep their shape when they say
// where the name goes; words typed without {{name}} may hold a name Steward can't see, so the level is said instead.
// `level` is the row's level: gone, or a ticket (a seat bought after the sponsorship), it says only "Sponsor".
export function anonymousLine(level) {
  const { kind, name, recognition } = level || {};
  const sponsor = kind === "sponsor";
  return recognitionLine({ donorName: "Anonymous", levelName: (sponsor && name) || "Sponsor",
    recognition: sponsor && /\{\{\s*name\s*\}\}/.test(recognition || "") ? recognition : null });
}

// Tables: a short label a person types ("Table 4", "Head table"). Normalised
// so "table 4" and "Table 4" are the same table on the seating list.
export function tableLabel(raw) {
  const t = String(raw || "").trim().replace(/\s+/g, " ").slice(0, 40);
  if (!t) return null;
  if (/^\d+$/.test(t)) return `Table ${t}`;
  return t.replace(/^table\b/i, "Table");
}

// ── EVENTS-1 · WHAT THE NIGHT DID ─────────────────────────────────────────
// The four questions an ED is asked the morning after, and the sentence that
// defines each one. Built here so the card, the report and the PDF all read
// the same number from the same arithmetic, and so a figure can never appear
// without the sentence that says what it counts.
//
// RAISED IS NEVER TYPED. It is the sum of the gifts attributed to the event,
// which is why `raisedCents` arrives already summed from rows the caller can
// open. `revenue` on the events row is a figure somebody typed and it is not
// used here.
export const EVENT_FIGURES = {
  raised: "Every gift attributed to this event: tickets, sponsorships and anything given on the night. The full amount paid, not the deductible part.",
  goal: "What the event was aiming at. Set when the event was created, and changed by a person.",
  // EVENTS-3: a guest count is parties (a household once), as the guest list is
  registered: "Each party in which someone said they were coming or came, once. A household is one party; someone only invited, or who declined, is not counted.",
  attended: "Each party in which someone was marked as having come, or checked in at the door, once. A household is one party. Nobody is counted as attending until somebody says they did.",
  declined: "Each party on the event's list that said it would not come. Not counted as registered.",
  // NUMBERS-10 item 5: the same words as the figure source (shared/numbers/eventFirstGift.js SENTENCE).
  firstTime: "Each person whose first gift ever was for this event, once: the gift carries the event, or, with no event on it, the event's campaign (its name when it has no campaign). On a day with two gifts, the first is the one recorded first, so a gift earlier that day elsewhere means they were not new here. Giving in an old system before it counts as giving. A refund or a credit is not a gift.",
  sponsors: "Sponsorships sold, at any level. A sponsorship that has not been paid yet is a pledge and is counted here as sold.",
};

export function eventProgress({ raisedCents = 0, goalCents = null }) {
  const raised = Math.max(0, Math.round(raisedCents));
  const goal = goalCents == null ? null : Math.max(0, Math.round(goalCents));
  if (!goal) {
    return { raised, goal: null, percent: null, met: false,
             sentence: "No goal was set for this event, so there is nothing to measure against." };
  }
  const percent = Math.round((raised / goal) * 100);
  const over = raised - goal;
  return {
    raised, goal, percent, met: raised >= goal,
    sentence: raised >= goal
      ? `${percent}% of the goal, ${fmtCents(over)} over.`
      : `${percent}% of the goal, ${fmtCents(goal - raised)} to go.`,
  };
}

// FIX-72 item 2: `upcoming` is the event's day in words when it has not come yet. Nobody counts as came before it
// (HONEST-8), so the line never says "0 of 3 came" over rows marked Attended: it says when they count, and how many
// are marked already (`early`).
export function attendanceRate({ registered = 0, attended = 0, upcoming = null, early = 0 }) {
  const r = Math.max(0, Number(registered) || 0);
  const a = Math.max(0, Number(attended) || 0);
  const e = Math.max(0, Number(early) || 0);
  if (upcoming && r) {
    return { registered: r, attended: 0, early: e, percent: null,
             sentence: `${r.toLocaleString("en-US")} registered. Who came is counted from the day, ${upcoming}.${e ? ` ${e.toLocaleString("en-US")} already marked Attended ${e === 1 ? "counts" : "count"} then.` : ""}` };
  }
  if (!r) return { registered: 0, attended: a, percent: null,
                   sentence: "Nobody is registered, so there is no rate to give." };
  return { registered: r, attended: a, percent: Math.round((a / r) * 100),
           sentence: `${a} of ${r} registered came.` };
}

function fmtCents(c) {
  const n = Math.round(Number(c) || 0) / 100;
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
}

// ── THE SEATING CHART ─────────────────────────────────────────────────────
// Guests grouped by table, with the unseated kept as their own group rather
// than hidden: the people without a seat are the ones the chart exists to
// show. Tables sort naturally, so Table 2 comes before Table 10.
//
// FIX-11 Part 2 — THE TABLES ARE NOW PASSED IN. A table used to exist only
// because somebody was sitting at it, which is why a real gala's chart had no
// tables on it and no way to add one. An empty table is still a table, and a
// table has a NUMBER OF SEATS, which is the fact the whole screen turns on.
// Called without tables it behaves exactly as it did, so every existing caller
// (the print chart, the name tags) is unchanged.
// SWEEP-4: `cameOnly` is a past event's chart. It speaks only of who came:
// "9 still without a seat" was about guests who never came through the door.
export const guestCame = g => g.status === "attended" || (!!g.checked_in_at && !["cancelled", "canceled", "declined"].includes(g.status));
export function seatingChart(guests = [], { perTable = 10, tables: tableRows = null, cameOnly = false } = {}) {
  const byTable = new Map();
  const unseated = [];
  for (const g of guests) {
    if (g.status === "cancelled" || g.status === "declined") continue;   // FIX-59: a guest who said no has no seat
    if (cameOnly && !guestCame(g)) continue;
    const t = tableLabel(g.table_label ?? g.table);
    if (!t) { unseated.push(g); continue; }
    if (!byTable.has(t)) byTable.set(t, []);
    byTable.get(t).push(g);
  }
  const natural = (a, b) => {
    const na = Number(String(a).replace(/\D+/g, "")), nb = Number(String(b).replace(/\D+/g, ""));
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    return String(a).localeCompare(String(b));
  };

  // Every label that exists: the tables the organisation declared, plus any
  // label a guest carries that has no row (legacy data, or a row removed while
  // somebody was still on it). An orphan table is SHOWN rather than dropped,
  // because dropping it would hide a seated guest.
  const declared = Array.isArray(tableRows) ? tableRows : [];
  const declaredByLabel = new Map(declared.map(t => [tableLabel(t.label), t]));
  const labels = [...new Set([...declaredByLabel.keys(), ...byTable.keys()])].filter(Boolean);

  const sortOf = label => {
    const row = declaredByLabel.get(label);
    return row && row.sort != null ? Number(row.sort) : null;
  };
  labels.sort((a, b) => {
    const sa = sortOf(a), sb = sortOf(b);
    if (sa != null && sb != null && sa !== sb) return sa - sb;
    return natural(a, b);
  });

  const tables = labels.map(label => {
    const row = declaredByLabel.get(label) || null;
    const seats = row && row.seats != null ? Number(row.seats) : perTable;
    const list = (byTable.get(label) || []).slice()
      .sort((x, y) => String(x.name).localeCompare(String(y.name)));
    const count = list.length;
    return {
      label, seats, seats_: seats,
      id: row ? row.id : null,
      sponsorName: row ? (row.sponsor_name || null) : null,
      declared: !!row,
      // PARITY-4: the drawn room. A table is round unless it was set long,
      // and `places` is the chair-by-chair view of the same guests, so the
      // chart and the list can never disagree about who is at the table.
      shape: row && row.shape === "long" ? "long" : "round",
      places: seatPlaces(list, seats),
      seats_list: list, count,
      open: Math.max(0, seats - count),
      full: count >= seats,
      over: Math.max(0, count - seats),
      // "Table 3 · 6 of 8" — the sentence the card shows, built here so the
      // card, the print-out and anything later say the same words.
      // FIX-59: a table seated over its size says so in words ("13 seated,
      // 3 over"), never a bare "13 of 10".
      fill: count > seats ? `${count} seated, ${count - seats} over` : `${count} of ${seats}`,
      sentence: `${label} · ${count > seats ? `${count} seated at ${seats} seats, ${count - seats} over` : `${count} of ${seats}`}`,
    };
  });
  // `seats` was the guest ARRAY on this shape before Part 2 and three callers
  // read it that way (the print chart, the name tags, the card). It stays the
  // array; the number of seats is `capacity`.
  for (const t of tables) { t.capacity = t.seats; t.seats = t.seats_list; delete t.seats_; delete t.seats_list; }

  const seated = tables.reduce((s, t) => s + t.count, 0);
  const capacity = tables.reduce((s, t) => s + t.capacity, 0);
  return {
    tables, unseated, perTable, seated, capacity,
    openSeats: Math.max(0, capacity - seated),
    sentence: !tables.length
      ? (unseated.length
          ? `${unseated.length} ${unseated.length === 1 ? "guest" : "guests"} and no tables yet.`
          : cameOnly ? "Nobody who came had a seat recorded." : "Nobody has been given a seat yet.")
      : `${seated} ${cameOnly ? "who came sat" : "seated"} across ${tables.length} ${tables.length === 1 ? "table" : "tables"}`
        + (unseated.length ? (cameOnly ? `, and ${unseated.length} who came had no seat recorded.` : `, ${unseated.length} still without a seat.`) : "."),
    over: tables.filter(t => t.over > 0).map(t => ({ label: t.label, over: t.over })),
  };
}

// ── PARITY-4 · THE CHAIRS AT A TABLE ──────────────────────────────────────
// `seat_no` is the chair (1-based) a guest was put on. A guest seated before
// chairs existed has none, and a chair number can be stale (a table shrunk, two
// people given the same chair by an older writer). So: a guest keeps their
// chair when it is real and theirs alone, and everybody else takes the lowest
// free chair, in name order. The server runs this SAME function before it
// decides whether a chair is free, so the chart a person drops onto and the
// chair the server allows are one computation.
//
// Returns an array of `capacity` entries (guest or null), plus any guests who
// do not fit appended past the end, so an over-full table still shows everyone.
export function seatPlaces(tableGuests = [], capacity = 0) {
  const n = Math.max(0, Number(capacity) || 0);
  const places = new Array(n).fill(null);
  const rest = [];
  const sorted = tableGuests.slice().sort((x, y) => String(x.name).localeCompare(String(y.name)));
  for (const g of sorted) {
    const k = Number(g.seat_no);
    if (Number.isInteger(k) && k >= 1 && k <= n && !places[k - 1]) places[k - 1] = g;
    else rest.push(g);
  }
  const over = [];
  for (const g of rest) {
    const free = places.indexOf(null);
    if (free === -1) over.push(g); else places[free] = g;
  }
  return places.concat(over);
}

// ── A PARTY ───────────────────────────────────────────────────────────────
// Two people on one ticket are a party, and a party sits together: `guest_of`
// names the registration a guest was brought by, so the registrant and their
// guests share one key. A party only fits where there is room for ALL of them,
// which is the rule that stops a couple being split across the room by a
// well-meaning auto-seater.
export function partyKey(g) {
  return String((g && (g.guest_of || g.id)) || "");
}

export function parties(guests = []) {
  const byKey = new Map();
  for (const g of guests) {
    if (g.status === "cancelled") continue;
    const k = partyKey(g);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(g);
  }
  return [...byKey.entries()].map(([key, members]) => ({
    key, members, size: members.length,
    // The party's name is the registrant's, because that is who the office
    // knows it as.
    name: (members.find(m => !m.guest_of) || members[0]).name,
    sponsor: members.some(m => m.sponsor_pledge_id || /sponsor/i.test(String(m.level_kind || ""))),
    sponsorName: (members.find(m => m.recognition) || {}).recognition || null,
  }));
}

// ── CAN THIS PARTY SIT HERE? ──────────────────────────────────────────────
// One answer, used by the route that refuses and by the planner that places,
// so the screen and the server can never disagree about whether a seat exists.
// Returns a reason rather than a boolean, because "Table 3 has 2 seats open and
// this party is 4" is the thing the person needs to read.
export function seatFit({ table, party, movingFrom = null }) {
  const size = Array.isArray(party) ? party.length : Number(party) || 1;
  if (!table) return { ok: false, reason: "That table does not exist." };
  // Somebody already at this table is not taking a NEW seat.
  const already = movingFrom === table.label ? size : 0;
  const open = table.open + already;
  if (size > open) {
    return {
      ok: false,
      reason: open === 0
        ? `${table.label} is full.`
        : `${table.label} has ${open} ${open === 1 ? "seat" : "seats"} open and this party is ${size}.`,
      open,
    };
  }
  return { ok: true, open };
}

// ── SEAT EVERYONE ─────────────────────────────────────────────────────────
// Sponsors first, at their own tables. Then the remaining parties largest
// first, because a party of six placed last has nowhere to go while six
// singles placed last have six choices. Never splits a party. Returns a PLAN
// rather than performing it, so the screen can show what it is about to do and
// the person can say no.
export function seatEveryonePlan(guests = [], tableRows = []) {
  const chart = seatingChart(guests, { tables: tableRows });
  // Work on a copy of the open counts; nothing here mutates the input.
  const room = new Map(chart.tables.map(t => [t.label, { label: t.label, id: t.id, open: t.open, sponsorName: t.sponsorName }]));
  const unseatedIds = new Set(chart.unseated.map(g => g.id));
  const toSeat = parties(chart.unseated.filter(g => unseatedIds.has(g.id)));

  const moves = [];
  const refused = [];
  const place = (party, table) => {
    for (const m of party.members) moves.push({ attendeeId: m.id, name: m.name, table: table.label, tableId: table.id });
    table.open -= party.size;
  };

  const sponsorParties = toSeat.filter(p => p.sponsor);
  const rest = toSeat.filter(p => !p.sponsor).sort((a, b) => b.size - a.size || String(a.name).localeCompare(String(b.name)));

  // A sponsor goes to the table held in their name when there is one, and is
  // otherwise placed like anybody else. A sponsor table nobody claims is left
  // empty rather than filled, which is the whole point of holding it.
  const heldLabels = new Set([...room.values()].filter(t => t.sponsorName).map(t => t.label));
  for (const p of sponsorParties) {
    const held = p.sponsorName
      ? [...room.values()].find(t => t.sponsorName && String(t.sponsorName).toLowerCase() === String(p.sponsorName).toLowerCase())
      : null;
    const target = held && held.open >= p.size ? held : null;
    if (target) { place(p, target); continue; }
    rest.unshift(p);   // largest-first ordering still applies below
  }

  for (const p of rest) {
    const choices = [...room.values()]
      .filter(t => t.open >= p.size && (!heldLabels.has(t.label) || !t.sponsorName))
      // The TIGHTEST table that still fits, so a party of two does not take
      // two seats out of the only table a party of eight could have used.
      .sort((a, b) => a.open - b.open || String(a.label).localeCompare(String(b.label)));
    if (!choices.length) {
      refused.push({ name: p.name, size: p.size,
        reason: p.size > Math.max(0, ...[...room.values()].map(t => t.open))
          ? `No table has ${p.size} seats open together, and a party is never split.`
          : "There are no seats left." });
      continue;
    }
    place(p, choices[0]);
  }

  const seatedNow = moves.length;
  return {
    moves, refused,
    sentence: !toSeat.length
      ? "Everybody already has a seat."
      : refused.length
        ? `${seatedNow} ${seatedNow === 1 ? "guest" : "guests"} would be seated, and ${refused.reduce((s, r) => s + r.size, 0)} would have nowhere to go.`
        : `${seatedNow} ${seatedNow === 1 ? "guest" : "guests"} would be seated.`,
  };
}

// A name tag is a name and, when there is one, the table to find. Nothing
// else: a badge that prints somebody's giving level is a badge that tells the
// room what they gave.
export function nameTags(guests = []) {
  return seatingChart(guests).tables.flatMap(t => t.seats.map(g => ({ name: g.name, table: t.label })))
    .concat(seatingChart(guests).unseated.map(g => ({ name: g.name, table: null })));
}
