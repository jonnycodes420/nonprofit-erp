// server/receipts/statementIssue.js · YEAREND-1. THE ONE PLACE A YEAR-END STATEMENT IS MADE.
//
// snapshotOf() builds everything the paper says, from statementPlan.js's entry. The preview draws it and stops there;
// issue() stores it. So a preview is the statement, word for word, and writes no row.
//
// MAKING NEVER SENDS. issue() emails nothing, whoever calls it (the run, the profile, a household, a reissue). Sending
// is server/receipts/statementSend.js, on a person's click.
//
// WHO CAN'T HAVE ONE is decided inside the lock, from the rows as they are then (statementPlan.js), so every door gives
// the same answer: a statement can't be made for someone erased, whatever the click that asked.
//
// Made again: the one before is voided and the new one says which it replaces. `keepSame` (the run) keeps the one on
// file when the new one would say exactly the same thing, so a second run doesn't renumber papers that didn't change.
// `leaveRight` (FIX-202, the out of date list's button) also leaves one that has gone out and is right line by line, whatever
// else is new (the organization's address, a donor's name), and keeps each paper's own choice about volunteer hours. Except one
// that went by mail and has an old address on it (FIX-183): it came back, and this is the button her list names.
"use strict";
const { toDollars } = require("../money/cents");
const PLAN = require("./statementPlan");
const OUT = require("./statementOut");
const { FACTS } = require("./statementFacts");
const { paperFieldsMissing } = require("../../shared/receiptsReady.js");
const snapOf = r => (typeof r.snapshot === "string" ? JSON.parse(r.snapshot || "{}") : r.snapshot || {});

// What a statement says, without the parts that differ every time it is made. `look` counts the logo and colours too:
// one that has not gone out yet is made again when the brand changed; one the donor is holding is not.
function fingerprint(snapshot, { look = false } = {}) {
  const s = typeof snapshot === "string" ? JSON.parse(snapshot || "{}") : (snapshot || {});
  const { receiptNumber, issueDate, replaces, replacesSent, orgLogo, orgAccent, orgAccentFg, ...said } = s;
  if (look) Object.assign(said, { orgLogo, orgAccent, orgAccentFg });
  const sort = v => (Array.isArray(v) ? v.map(sort) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sort(v[k])])) : v);
  return require("crypto").createHash("sha256").update(JSON.stringify(sort(said))).digest("hex").slice(0, 32);
}

function make(ctx) {
  const { query, run, allocateReceiptNumber, resolveOrgBrandTheme, resolvePdfLogo, applyReceiptTokens, orgTime, orgToday, orgTz, isDemoOrg } = ctx;
  const { withPersonLock } = require("../shared/personLock");
  const newId = () => require("../shared/newId").newId("rcpt");
  const today = async orgId => orgToday(await orgTz(orgId));   // ORG_TZ_SEAM_OK

  // The org's own day for an instant (a statement's issue date, the day an email went).
  async function dayIn(orgId) { const tz = await orgTz(orgId); return t => orgToday(tz, new Date(t)); }   // ORG_TZ_SEAM_OK

  // What every statement of one org shares: read once for a run.
  async function brandOf(org) {
    const brand = await resolveOrgBrandTheme(org.id).catch(() => null);   // BUILD-64: shared resolver, frozen at issue
    return { brand, logo: await resolvePdfLogo(brand) };                  // BUILD-65: from object storage, not base64-only
  }

  async function snapshotOf(org, entry, year, { number, includeHours = false, replaces = null, replacesSent = false, shared = null } = {}) {
    const { brand, logo } = shared || await brandOf(org);
    const now = await today(org.id);
    const on = await query("SELECT * FROM donors WHERE org_id = ? AND id = ANY(?::text[])", [org.id, [entry.donorId, ...entry.people.map(p => p.id)]]), donor = on.find(d => d.id === entry.donorId);
    // The household's mailing address is the one its members share, else the primary member's.
    const block = await require("./receiptParts").donorBlock(donor);
    const methods = await import("../../shared/giftMethods.js");
    // FIX-312: made by hand for a name the paper can't spell, it prints their email address (receiptDraw.js).
    const mail = id => (on.find(d => d.id === id) || {}).email;
    const spelled = require("./receiptDraw").printAs([entry, ...entry.people].map(p => ({ name: p.name, email: mail(p.id || entry.donorId) })));
    // COMMS-2 §3 — "your year with us": the events they came to that year, unless the org turned the section off.
    let yourYear = null;
    if (!entry.household && org.statement_your_year !== false) {
      const evs = await query(`SELECT e.name, e.date::text AS date FROM event_attendees a JOIN events e ON e.id = a.event_id
                                 WHERE a.org_id=? AND a.donor_id=? AND (a.status='attended' OR a.checked_in_at IS NOT NULL)
                                   AND EXTRACT(YEAR FROM e.date) = ? ORDER BY e.date`, [org.id, entry.donorId, year]);
      if (evs.length) yourYear = { events: evs.map(e => e.name) };
    }
    // JOURNEYS-5 — "Include volunteer hours": the record's own hours, a sentence under the tax lines.
    // A household's are every member's, whether or not they also gave money.
    const helpers = entry.household ? (await query("SELECT id FROM donors WHERE org_id = ? AND household_id = ? AND deleted_at IS NULL AND erased_at IS NULL AND (deceased IS NOT TRUE OR id = ANY(?::text[]))", [org.id, entry.household.id, entry.people.map(p => p.id)])).map(d => d.id) : [entry.people[0].id];
    const hoursGiven = await require("./statementHours").hoursGiven(org.id, helpers, year, { include: includeHours === true, today: now });
    const s = {
      type: "year_end", ...(entry.household ? { household: true, memberIds: entry.people.map(p => p.id) } : {}),
      orgLegalName: org.legal_name || org.name,
      orgAccent: brand ? brand.band : null, orgAccentFg: brand ? brand.bandFg : null,   // BUILD-64: portal primary, never Steward green
      orgLogo: logo,
      orgEin: (await import("../../shared/placeholderCopy.js")).publicEin(org.ein),   // WALKB-1: never a placeholder EIN
      orgAddress: org.receipt_address || "",
      signatureName: org.receipt_signature_name || "", signatureTitle: org.receipt_signature_title || "",
      customMessage: applyReceiptTokens(org.receipt_custom_message, org, donor),
      taxLanguage: org.tax_language || null,   // COMMS-2: the brand kit's tax language
      receiptNumber: number,
      issueDate: orgTime.formatCivil(now),
      donorName: entry.name,
      ...block, ...spelled,   // RECEIPTS-1: the donor's own address, "" when none
      taxYear: year,
      // civil dates formatted from their own Y/M/D — never round-tripped through new Date()
      lineItems: entry.lines.map(l => (l.kind === "property" ? {   // YEAREND-1b: described, and no value is stored either
        date: l.date ? orgTime.formatCivil(l.date) : "", kind: l.kind, description: l.description, ...(l.stock ? { stock: l.stock } : {}), ...(l.partReturned ? { partReturned: true } : {}),
        ...(l.goodsCents > 0 ? { goods: l.goods, goodsValue: toDollars(l.goodsCents) } : {}), ...(l.giver ? { giver: l.giver } : {}),
      } : {
        date: l.date ? orgTime.formatCivil(l.date) : "", amount: toDollars(l.amountCents), deductibleAmount: toDollars(l.deductibleCents),
        paymentMethod: methods.methodValue(l.paymentMethod) || "", kind: l.kind, ...(l.elsewhere ? { elsewhere: l.elsewhere } : {}),   // FIX-180
        ...(l.ofDate ? { ofDate: orgTime.formatCivil(l.ofDate) } : {}),
        ...(l.goodsCents > 0 ? { goods: l.goods, goodsValue: toDollars(l.goodsCents), goodsTakenOff: l.goodsTakenOff } : {}),
        ...(l.giver ? { giver: l.giver } : {}),
      })),
      ...(entry.household ? { members: entry.people.map(p => ({ name: p.name, totalAmount: toDollars(p.totalCents), gifts: p.gifts, ...(p.property ? { property: p.property } : {}) })) } : {}),
      totalAmount: toDollars(entry.totalCents), totalDeductible: toDollars(entry.deductibleCents),
      ...(entry.property ? { noValueSentence: require("./receiptParts").NO_VALUE_SENTENCE } : {}),
      yourYear,
      ...(hoursGiven ? { hoursGiven } : {}),
      ...(replaces ? { replaces, replacesSent } : {}),
      ...(entry.holdUntil ? { holdUntil: entry.holdUntil } : {}),
    };
    if (isDemoOrg(org)) s.demo = true;   // WHY-1 Part 8: a demo statement says so on every page
    return s;
  }

  // The active statement(s) this one takes the place of. In a run, a household's one statement also takes the place of
  // its members' own, and either kind takes the place of another household's that covered somebody on it (FIX-262: they
  // moved): a gift is on one paper.
  async function standing(orgId, entry, year, swap) {
    const ids = entry.people.map(p => p.id);
    // A statement a family asked for with someone who has died on it is theirs: a run's own paper for the survivor doesn't replace it.
    // FIX-70: each half by its own index. Asked as one OR, every statement made read every other one of the year.
    const COLS = "SELECT r.id, r.donor_id, r.receipt_number, r.type, r.household_id, r.snapshot, r.sent_at, r.mailed_at, r.sent_to, r.replaces_id, r.created_at FROM receipts r WHERE r.org_id = ? AND r.tax_year = ? AND r.voided_at IS NULL";
    const own = `${COLS} AND r.type = 'year_end' AND r.donor_id = ANY(?::text[])`, house = `${COLS} AND r.type = 'household_year_end'`;
    const hh = entry.household ? entry.household.id : null;
    const covered = () => query(`${house} AND r.household_id IS DISTINCT FROM ? AND (r.donor_id = ANY(?::text[]) OR jsonb_exists_any(${FACTS("r")} -> 'memberIds', ?::text[]))
            AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(${FACTS("r")} -> 'memberIds') m JOIN donors dd ON dd.id = m AND dd.org_id = r.org_id WHERE dd.deceased)`, [orgId, year, hh, ids, ids]);
    const newest = rows => rows.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    const mine = [...(hh ? await query(`${house} AND r.household_id = ?`, [orgId, year, hh]) : []), ...(!hh || swap ? await query(own, [orgId, year, ids]) : [])], other = swap ? await covered() : [];
    // The first is the one the new statement names. A household's own come before the one somebody brought with them, however new.
    return hh ? [...newest(mine), ...newest(other)] : newest([...mine, ...other]);
  }
  // The last statement before this one that reached the donor: the one before it, or one further back.
  async function lastGone(orgId, r) {
    for (let i = 0; r && i < 50; i++) {
      if (OUT.gone(r)) return r;
      if (!r.replaces_id) return null;
      [r] = await query("SELECT id, receipt_number, sent_at, mailed_at, replaces_id, created_at FROM receipts WHERE id = ? AND org_id = ?", [r.replaces_id, orgId]);
    }
    return null;
  }

  // What the new one says about the one before. It names the last one that went out, when there is one: that is the paper
  // the donor is holding.
  async function replacing(orgId, before, year) {
    let named = null;
    for (const b of before) { named = await lastGone(orgId, b); if (named) break; }
    return { replacesSent: !!named, replaces: named   // FIX-202: one that never went out isn't mentioned: the donor has no earlier paper
      ? `This statement replaces our earlier ${year} statement #${named.receipt_number}, issued ${orgTime.formatCivil((await dayIn(orgId))(named.created_at))}. Please use this one.` : null };
  }

  // The statement as it would be made now, drawn from the same snapshot, stored nowhere.
  async function previewOf(org, entry, year, { includeHours = false } = {}) {
    const before = await standing(org.id, entry, year, true);
    return snapshotOf(org, entry, year, { number: `${year}-PREVIEW`, includeHours, ...(await replacing(org.id, before, year)) });
  }

  async function mailedToOld(orgId, r) {
    if (r.sent_at || !r.mailed_at) return false;
    const [d] = await require("../core/peopleById").peopleById(query, orgId, "d.address, d.address2, d.city, d.state, d.zip", [r.donor_id]);
    return !!d && require("../donors/addressMark").movedSince(snapOf(r).donorAddress, d);
  }

  // Make one statement. `find(today)` reads the entry fresh, under the lock. Returns { receipt, created, change } or { skipped, sentence }.
  function issue(org, key, find, year, { by, number = null, includeHours = false, keepSame = false, swap = false, shared = null, inRun = false, leaveRight = false, runLine = null, inRunAlready = null } = {}) {
    // FIX-149: a run makes four at a time, so each keeps ONE connection, the lock's, and does its work on it. The same key
    // as a statement made by hand, so the two still take turns.
    const locked = inRun ? fn => require("../db/query").withPinnedLock(`year-end:${org.id}:${key}:${year}`, fn, { giveUpMs: 60000 })
      : fn => withPersonLock("year-end", org.id, `${key}:${year}`, fn);
    return locked(async () => {
      // A worker that froze and woke goes on beside the one that took its run over. Under the lock: whoever the run has, it has.
      if (inRunAlready && await inRunAlready()) return { skipped: "in_run" };
      const got = await find(await today(org.id));
      if (!got.entry) return { skipped: got.reason, sentence: got.sentence };
      const entry = got.entry;
      const before = await standing(org.id, entry, year, swap);
      const own = before.filter(b => b.type === entry.type && (!entry.household || b.household_id === entry.household.id));   // another household's is never left standing as this one's
      if (leaveRight && own.length) includeHours = require("./statementHours").includedOn(own[0]);
      if (leaveRight && before.length === 1 && own.length === 1 && OUT.gone(own[0]) && !(await mailedToOld(org.id, own[0])) && !paperFieldsMissing(snapOf(own[0])).length
        && await require("./statementOutOfDate").saysNow(query, org.id, own[0], entry, year)) return { receipt: own[0], created: false, change: "same", entry };
      if (keepSame && before.length === 1 && own.length === 1) {
        const would = await snapshotOf(org, entry, year, { number: "", includeHours, shared });
        const look = !OUT.gone(own[0]);
        if (fingerprint(would, { look }) === fingerprint(own[0].snapshot, { look })) return { receipt: own[0], created: false, change: "same", entry };
      }
      // FIX-312: the plan leaves such a household alone; this is for one whose statement was made since the plan was read.
      if (swap && await PLAN.stillNeeded(query, org.id, year, before.filter(b => b.type === "household_year_end").map(b => snapOf(b).memberIds), entry.people.map(p => p.id), await today(org.id))) return { skipped: "on_household", sentence: PLAN.REASONS.on_household };
      const { replaces, replacesSent } = await replacing(org.id, before, year);
      const receiptNumber = number || await allocateReceiptNumber(org.id);   // RECEIPTS-1: a reissue keeps its number, with a suffix
      const snapshot = await snapshotOf(org, entry, year, { number: receiptNumber, includeHours, replaces, replacesSent, shared });
      const pdf = await require("./receiptPdf").renderReceiptPdf(snapshot);
      // Drawn first, then swapped: a paper that can't be drawn leaves the one on file standing.
      // FIX-192: the old one goes, the new one comes and the run it belongs to is written down in one step. Saved apart, a
      // stop between them left somebody with no statement, or one the page then said was made "from a profile", for good.
      const id = newId(), change = before.length ? "changed" : "new";
      // The people first, as an erasure, a merge and the Trash take them before their receipts: the other way round, each
      // waits for the other. One of them gone since the gifts were read: nothing is made, and the old one is left to them.
      const gone = await require("../db/query").inOneStep(async () => {
        const left = await require("../core/peopleById").holdPeople(query, org.id, [entry.donorId, ...entry.people.map(p => p.id)]);
        if (left) return left;
        if (before.length) await run(`UPDATE receipts SET voided_at=NOW(), void_reason=? WHERE org_id=? AND id = ANY(?::text[]) AND voided_at IS NULL`,
          [`Superseded by a newly generated statement (#${receiptNumber}).`, org.id, before.map(b => b.id)]);
        await run(`INSERT INTO receipts (id, org_id, donor_id, household_id, gift_id, type, tax_year, receipt_number, amount, deductible_amount, snapshot, pdf_data, replaces_id, created_by, created_by_name)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [id, org.id, entry.donorId, entry.household ? entry.household.id : null, null, entry.type, year, receiptNumber, snapshot.totalAmount, snapshot.totalDeductible,
           JSON.stringify(snapshot), pdf.toString("base64"), before[0] ? before[0].id : null, by.id, by.name]);
        if (runLine) await runLine(id, change);
        return null;
      });
      if (gone && entry.household) return { skipped: "changed", sentence: "Somebody in this household was erased, merged or moved to the Trash just now, so no statement was made. Make it again for the others." };
      if (gone) return gone.erased ? { skipped: "erased", sentence: PLAN.REASONS.erased } : { skipped: "changed", sentence: "Their record was merged or moved to the Trash just now, so no statement was made." };
      const [receipt] = await query("SELECT * FROM receipts WHERE id = ?", [id]);
      return { receipt, created: true, change, entry, giftCount: entry.giftCount };
    });
  }

  const issuePerson = (org, donorId, year, opts) => issue(org, donorId, t => PLAN.planPerson(query, org.id, donorId, year, { today: t }), year, opts);
  const issueHousehold = (org, householdId, year, opts = {}) => issue(org, householdId, t => PLAN.planHousehold(query, org.id, householdId, year, { today: t, asked: opts.asked === true }), year, opts);

  return { snapshotOf, previewOf, brandOf, issuePerson, issueHousehold, today, dayIn };
}

module.exports = { make, fingerprint };
