// shared/numbers/giftPerson.js · SAFE-8 item 1 and 3. WHO A ROW NAMES, WHEN THE PERSON WAS ERASED.
//
// Fleet (13 to 14 Dec): after SAFE-7 locked the erased profile, the listings still named and linked the person:
// Home's Recent gifts, Finance's Transactions, the report builder, Atlas's lists, Volunteers' Records and the
// export all showed "Erased person" rows that opened the record. The help article "Export or erase a donor" says
// what erasure keeps: their gifts, "as anonymous gifts so totals match to the cent". So a row that carries an
// erased person's money (a gift, a ledger line, a pledge) or hours (a shift) keeps its amount and loses its person:
// no name but these words, and no person id, so nothing links. The money and the hours stay in every total.
//
// This file is the rule, once:
//   · SQL, for a reader that joins the person as `d`: PERSON_ID(d) and PERSON_NAME(d) in place of d.id and d.name.
//   · JS, for rows already read: hideErasedRows (server/figures/engine.js runs it on every figure's rows, which is
//     how Home, every drawer, Atlas's lists and each figure's CSV read gifts and hours).
// A list of PEOPLE (a queue, donors.csv) leaves an erased person out instead: shared/numbers/pickable.js NOT_ERASED.
//
// ERASE-2: THE ONE WAY TO NAME A PERSON ON A ROW. `personOnRow(row, who)` answers what a row shows, whatever the surface:
//   · a money or hours row (KEEPS_ROW: gift, pledge, recurring, shift, ...)  the anonymous words, no id, `erased: true`
//   · any other row (a person, a task, a guest, a thread, a membership)      null: the row is not shown, and not counted
// A count of people never counts them (TRUTH-2); a count or a sum of gifts keeps their gifts. In SQL the same two halves
// are PERSON_ID / PERSON_NAME (money) and NOT_ERASED (people); a row with no `d` joined asks NOT_ERASED_ID(its id column).
// The `erased-name` check in scripts/ci/arch-check.js fails on an erased person's stored name written anywhere else.
"use strict";

// The words. ANON_GIFT is the gift form's own mark for an anonymous gift (shared/anonymousWords.js ANON_MARK).
const ANON_GIFT = "Anonymous gift";
const ERASED_VOLUNTEER = "Erased volunteer";
// A grant whose funder's record was erased: the grant stays in the books, its funder is nobody.
const ANON_FUNDER = "Anonymous funder";
// A fundraising page an erased person ran: the page and its gifts stay, whoever ran it is nobody.
const PAST_FUNDRAISER = "A past fundraiser";
// ERASE-2 item 4: how a sentence (Atlas, Ask) says the gift's giver.
const ANON_GIFT_SAID = "an anonymous gift (from someone since erased)";
// How the audit log names them: who did what to a record stays on file, whose record it was does not.
const SOMEONE_ERASED = "Someone since erased";
// What erasePerson writes as the name of the record it keeps (personData.js, the ledger line, the receipt snapshot).
// Read to recognise a stored copy; never shown.
const STORED_ERASED_NAME = "Erased person";

const q = s => `'${s.replace(/'/g, "''")}'`;
// SQL: any detail of the person (their id, so the row links; their email): null when `d` was erased.
const PERSON_FIELD = (d, expr) => `(CASE WHEN ${d}.erased_at IS NULL THEN ${expr} END)`;
const PERSON_ID = (d = "d", id = `${d}.id`) => PERSON_FIELD(d, id);
// SQL: the name a row shows: the words when `d` was erased. `kind` "hours" for a shift.
const PERSON_NAME = (d = "d", name = `${d}.name`, kind = "money") =>
  `(CASE WHEN ${d}.erased_at IS NULL THEN ${name} ELSE ${q(kind === "hours" ? ERASED_VOLUNTEER : kind === "grant" ? ANON_FUNDER : ANON_GIFT)} END)`;
// SQL: an id column with no person joined names nobody erased (true when the column is null).
const NOT_ERASED_ID = id => `NOT EXISTS (SELECT 1 FROM donors erx WHERE erx.id = ${id} AND erx.erased_at IS NOT NULL)`;
// SQL: the one person with this id is erased or in Trash; and any of the people in a jsonb list of ids is (FIX-70).
// Found by id alone, then held to the org: asked for both at once, the database read the whole org for every person
// whenever its row counts were behind (just after an import or a big run).
const PERSON_GONE = (id, org) => `EXISTS (SELECT 1 FROM (SELECT org_id, erased_at, deleted_at FROM donors gd WHERE gd.id = ${id} OFFSET 0) gx WHERE gx.org_id = ${org} AND (gx.erased_at IS NOT NULL OR gx.deleted_at IS NOT NULL))`;
const ANYONE_GONE = (ids, org) => `EXISTS (SELECT 1 FROM jsonb_array_elements_text(${ids}) gm WHERE ${PERSON_GONE("gm", org)})`;
// SQL: a calendar meeting (`ce`, person_ids) still stands: it names nobody, or someone not erased.
const MEETING_STANDS = (ce = "ce") => `(cardinality(COALESCE(${ce}.person_ids, '{}')) = 0
  OR EXISTS (SELECT 1 FROM donors erx WHERE erx.id = ANY(${ce}.person_ids) AND erx.erased_at IS NULL))`;
// SQL: a grant's funder (`g` a grant, `d` its funder's record, LEFT JOINed): name, id and stored words, nobody's once erased.
const GRANT_FUNDER = (g = "g", d = "d") => `${PERSON_NAME(d, `${d}.name`, "grant")} AS funder_name,
  ${PERSON_FIELD(d, `${g}.funder_donor_id`)} AS funder_donor_id, ${PERSON_NAME(d, `${g}.funder`, "grant")} AS funder`;
// SQL: who runs a fundraising page (`pf`, person_id): the words when they were erased, whatever joins the query has.
const FUNDRAISER_NAME = (pf = "pf") => `(CASE WHEN ${NOT_ERASED_ID(`${pf}.person_id`)} THEN ${pf}.name ELSE ${q(PAST_FUNDRAISER)} END)`;
// JS: grants already read (`SELECT *`): the funder's typed name and id go when the funder's record was erased.
async function hideErasedFunders(query, orgId, grants) {
  const ids = [...new Set((grants || []).map(g => g && g.funder_donor_id).filter(Boolean))];
  if (!ids.length) return grants;
  const gone = new Set((await query(`SELECT id FROM donors WHERE org_id = ? AND id = ANY(?) AND erased_at IS NOT NULL`, [orgId, ids])).map(r => r.id));
  for (const g of grants) if (gone.has(g.funder_donor_id)) { g.funder = ANON_FUNDER; g.funder_donor_id = null; if ("funder_name" in g) g.funder_name = ANON_FUNDER; }
  return grants;
}
// SQL: the funder's name typed on the grant itself (`g`), for a reader with no funder joined.
const GRANT_TYPED = (g = "g") => `(CASE WHEN ${NOT_ERASED_ID(`${g}.funder_donor_id`)} THEN ${g}.funder ELSE ${q(ANON_FUNDER)} END)`;
// SQL: an auction's bidder (`bd`), whose name and address were typed on the bidder row, not read from the person. The bid
// stays; an erased bidder is nobody, has no address to write to and no record to open.
const PAST_BIDDER = "A past bidder";
const BIDDER = (col, bd = "bd") => `(CASE WHEN ${NOT_ERASED_ID(`${bd}.donor_id`)} THEN ${bd}.${col} ELSE ${col === "name" ? q(PAST_BIDDER) : "NULL"} END)`;
// SQL: whether `d` was erased, for a row that has to say so (a shift has no Edit or Remove).
const PERSON_ERASED = (d = "d") => `(${d}.erased_at IS NOT NULL)`;

// The rows that stay when their person is erased: what the books hold. Every other type of row is about the person.
const KEEPS_ROW = new Set(["gift", "gifts", "refund", "pledge", "pledges", "installment", "subscription", "recurring", "offline_plan", "soft_credit", "matching",
  "transaction", "imported_total", "receipt", "grant", "deadline", "auction_item", "shift", "volunteer_hours", "record", "goal", "day", "report", "import", "fund", "household"]);
const keepsRow = type => KEEPS_ROW.has(String(type || "gift"));
// The words for one row of `type` (a figure row's type: 'shift' is hours, 'grant' a funder, anything else is money).
const wordsFor = type => (type === "shift" || type === "volunteer_hours" ? ERASED_VOLUNTEER : ["grant", "deadline", "report"].includes(type) ? ANON_FUNDER : ANON_GIFT);

// ERASE-2 item 1 · the function. `who`: { id, name, erased } (erased: the erasure date, true, or a Set holding the id).
// Returns { id, name, erased } to show, or null when the row is not shown at all.
function personOnRow(type, who) {
  const w = who || {};
  const gone = w.erased instanceof Set ? w.erased.has(w.id) : !!w.erased || w.name === STORED_ERASED_NAME;
  if (!gone) return { id: w.id || null, name: w.name || "", erased: false };
  return keepsRow(type) ? { id: null, name: wordsFor(type), erased: true } : null;
}

// ERASE-2 item 3 · SQL: a source's rows (`sql`, columns id, type, donor_id, ...) without the rows that are only about an
// erased person. The money and hours rows stay. Takes the org's id as one more argument, after the source's own.
const WITHOUT_ERASED = sql => `SELECT per.* FROM (${sql}) per WHERE (per.donor_id IS NULL OR per.type IN (${[...KEEPS_ROW].map(q).join(", ")})
  OR per.donor_id NOT IN (SELECT erx.id FROM donors erx WHERE erx.org_id = ? AND erx.erased_at IS NOT NULL))`;
// The same over rows already read ({ type, donor_id, people? }).
function dropErased(rows, erased) {
  if (!erased || !erased.size) return rows;
  return (rows || []).filter(r => {
    if (Array.isArray(r.people) && r.people.length) {
      r.people = r.people.filter(x => !(x && erased.has(x.id || x.donorId)));
      if (!r.people.length) return false;
    }
    return !(r.donor_id && erased.has(r.donor_id)) || keepsRow(r.type) || (Array.isArray(r.people) && r.people.length > 0);
  });
}

// Rows already read (figure rows: { type, donorId, name, people?, refunds? }). `erased` is a Set of person ids.
// Each row naming an erased person keeps its amount, date and detail and loses its person. Returns the rows.
function hideErasedRows(rows, erased) {
  if (!Array.isArray(rows) || !erased || !erased.size) return rows;
  const order = [...erased];
  for (const r of rows) {
    if (!r || typeof r !== "object") continue;
    // `countKey`: one key per erased person within this answer, so a count of givers stays what it was; it opens no one.
    if (r.donorId && erased.has(r.donorId)) { r.countKey = `erased:${order.indexOf(r.donorId) + 1}`; r.donorId = null; r.name = wordsFor(r.type); r.erased = true; }
    if (Array.isArray(r.people)) r.people = r.people.filter(x => !(x && x.donorId && erased.has(x.donorId)));
    if (Array.isArray(r.refunds)) hideErasedRows(r.refunds, erased);
  }
  return rows;
}

// Every person id a list of figure rows names (rows, their people and refunds), for the one erased lookup.
function personIdsOf(rows, out = new Set()) {
  for (const r of rows || []) {
    if (!r) continue;
    if (r.donorId) out.add(r.donorId);
    for (const x of r.people || []) if (x && x.donorId) out.add(x.donorId);
    if (r.refunds) personIdsOf(r.refunds, out);
  }
  return out;
}

module.exports = { GRANT_TYPED, BIDDER, PAST_BIDDER, SOMEONE_ERASED, PAST_FUNDRAISER, FUNDRAISER_NAME, hideErasedFunders, ANON_GIFT, ANON_GIFT_SAID, ANON_FUNDER, ERASED_VOLUNTEER, STORED_ERASED_NAME, PERSON_FIELD, PERSON_ID, PERSON_NAME, PERSON_ERASED, NOT_ERASED_ID, PERSON_GONE, ANYONE_GONE, MEETING_STANDS, GRANT_FUNDER,
  KEEPS_ROW, keepsRow, personOnRow, WITHOUT_ERASED, dropErased, wordsFor, hideErasedRows, personIdsOf };
