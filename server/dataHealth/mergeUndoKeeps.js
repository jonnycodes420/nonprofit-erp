// server/dataHealth/mergeUndoKeeps.js · FIX-275. WHOSE IS WHAT, WHEN A MERGE IS UNDONE.
//
// A merge keeps three copies: the kept person before it, the other person before it, and the kept person just after it
// (donor_merges.kept_before, merged_before, kept_after). The Undo compares them with the kept person as they are now:
//   what the merge changed       goes back
//   what somebody changed since  stays: with the other person when it replaced a detail the merge had brought from them,
//                                else with the kept one. The kept one never keeps the other's detail.
//   taken off, not replaced      stays off the kept one, and the other gets theirs back
// Facts that only mean something together (an address, an owner, a birthday, a card, giving before Steward) go as one. Tags, and the
// organization's own fields, go one by one. The do-not marks have their own rule (mergeMarks.js, FIX-137).
//
// Every column of `donors` is named in this file. tests/clean1-merge.test.js reads the table and fails on one that isn't.
"use strict";
const { phoneKey } = require("./dataHealth");
const lowerEmail = e => String(e || "").trim().toLowerCase();
const text = v => JSON.stringify(v ?? null);
const blank = v => v == null || v === "" || v === false || text(v) === "{}" || text(v) === "[]" || v === "[]" || v === "{}";
const same = (a, b) => text(a) === text(b) || (blank(a) && blank(b));
const parse = v => { if (typeof v !== "string") return v; try { return JSON.parse(v); } catch { return null; } };
const only = (d, cols) => Object.fromEntries(cols.map(c => [c, d[c] ?? null]));

// Facts that change together. The first of each names it for the sentence (mergeUndoWords.js).
const DEATH = ["deceased", "deceased_date", "deceased_note", "deceased_remind", "deceased_marked_at", "deceased_marked_by", "deceased_marked_by_name"];
const ONE = [["name"], ["kind"], ["salutation"], ["middle_name"], ["suffix"], ["contact_name"], ["spouse_name"], ["employer"], ["household_id"], ["stage"], ["status"],
  ["assigned_to", "assigned_to_name", "assigned_by", "assigned_by_name", "assigned_at", "pending_assignee_invite_id", "pending_assignee_name"],
  ["birth_month", "birth_day", "birth_year"], ["external_donor_id"], ["external_household_id"], ["notes", "notes_at"], ["about_them"], ["donor_type"],
  ["photo_asset_id", "photo_source_url", "photo_fetch_status", "photo_fetch_error"],
  ["wealth_rating", "wealth_rating_set_at", "wealth_rating_set_by", "wealth_rating_set_by_name"], ["wealth_screen_source", "wealth_screen_rating", "wealth_screen_capacity", "wealth_screen_date"],
  ["funder_type"], ["funder_ein"], ["funder_interests"], ["funder_award_min"], ["funder_award_max"], ["funder_cycle"], ["funder_due_months"], ["funder_notes"],
  ["stripe_customer_id"], ["stripe_subscription_id", "stripe_subscription_status"], ["express_pm_id", "express_pm_brand", "express_pm_last4", "express_pm_saved_at"],
  ["board_member"], ["planned_giving"], ["in_pipeline"], ["imported_sustainer", "imported_sustainer_amount", "imported_sustainer_last_gift"], ["archived_at", "archived_by"],
  ["your_page_sent_at", "your_page_opened_at"], ["volunteer_milestone_hours"], ["list_marks_at", "list_marks"], ["marks_kept_at", "marks_kept"]];
// When and by whom, beside the fact itself: they never say whose the fact was.
const facts = cols => { const f = cols.filter(c => !/_(at|by|by_name|name|id)$/.test(c) || c === cols[0]); return f.length ? f : cols; };
// Words somebody writes on and on. What was added after the other person's words is the kept one's; those words are not.
const PROSE = new Set(["notes", "about_them", "funder_notes"]);
const added = (was, now) => (String(now || "").startsWith(String(was)) ? String(now).slice(String(was).length).replace(/^[\s.,;:]+/, "") : null);
const IMPORTED = ["imported_total", "imported_gift_count", "imported_first_gift_date", "imported_last_gift_date", "imported_last_gift_amount", "imported_through", "imported_source", "imported_on", "imported_import_id"];
const STREET = ["address", "address2", "city", "state", "zip", "country"];
const ADDRESS = [...STREET, "county", "address_unmailable", "address_unmailable_reason", "address_unmailable_at"];
const PLACE = ["latitude", "longitude", "geocoded_at", "geocode_status", "geocode_provider", "geocode_key"];
// Two slots each, and the mark that belongs to whatever is in the first.
const SLOTS = [{ slots: ["email", "email2"], mark: ["email_unreachable", "email_unreachable_at", "email_unreachable_reason"], key: lowerEmail },
  { slots: ["phone", "mobile"], mark: ["phone_unreachable", "phone_unreachable_reason"], key: v => phoneKey(v) || String(v || "").trim().toLowerCase() }];
const LISTS = ["tags", "person_types"], KEYED = ["custom_fields", "external_donor_ids"];
// The do-not marks: mergeMarks.js decides what was set since. Automatic emails is one choice in several columns.
const AUTO = ["auto_email_never", "auto_email", "auto_email_by", "auto_email_by_name", "auto_email_at"];
const MARKS = ["do_not_contact", "do_not_solicit", "do_not_mail", "do_not_email", "do_not_call", "is_client"];
// Worked out from the gifts and the score, and worked out again once both are back.
const WORKED_OUT = ["total_giving", "last_gift_amount", "last_gift_date", "gift_count", "first_gift_date", "wealth_score", "capacity_tier", "score_confidence", "score_last_updated", "score_rationale", "suggested_stage"];
// The record's own, which neither a merge nor a person changes on a kept record: each copy has its own.
const OWN = ["id", "org_id", "created_at", "updated_at", "created_by", "created_by_name", "created_import_id", "volunteer_import_id", "staged_import_id", "is_sample", "file_name_as_written", "deleted_at", "erased_at"];
const NAMED = new Set([...ONE.flat(), ...DEATH, ...IMPORTED, ...ADDRESS, ...PLACE, ...SLOTS.flatMap(s => [...s.slots, ...s.mark]), ...LISTS, ...KEYED, ...AUTO, ...MARKS, ...WORKED_OUT, ...OWN]);

const changed = (cols, a, b) => cols.some(c => !same(a[c], b[c]));
const list = v => { const l = parse(v); return Array.isArray(l) ? l : []; };
const as = (like, v) => (typeof like === "string" ? JSON.stringify(v) : v);

// Two email (or phone) slots: whose is each value now, and where does it sit?
function slotsOf({ slots, mark, key }, { before, other, after, now }, note) {
  const at = d => slots.map(c => key(d[c])), was = at(after), here = at(now), mine = at(before), hers = at(other);
  const K = slots.map(c => before[c] ?? null), O = slots.map(c => other[c] ?? null);
  const gone = [0, 1].filter(i => was[i] && !here.includes(was[i])), come = [0, 1].filter(i => here[i] && !was.includes(here[i]));
  const put = (i, v) => {   // the value at after[i] is now v, on whoever it belonged to
    const m = mine.indexOf(was[i]), h = hers.indexOf(was[i]);
    if (m >= 0) K[m] = v; else if (h >= 0) { if (v != null) O[h] = v; } else if (v != null) K[i] = v;
    note(slots[0], m < 0 && h >= 0 ? (v == null ? "back" : "other") : "kept");
  };
  const pairs = gone.filter(i => come.includes(i)).map(i => [i, i]), left = come.filter(i => !gone.includes(i));
  for (const i of gone.filter(i => !come.includes(i))) pairs.push([i, left.length ? left.shift() : null]);
  for (const [i, j] of pairs) put(i, j == null ? null : now[slots[j]]);
  for (const j of left) { const s = K[j] == null || K[j] === "" ? j : 1 - j; K[s] = now[slots[j]]; note(slots[0], "kept"); }
  for (const i of [0, 1]) {   // still on file: written another way, or moved to the other slot
    const j = was[i] ? here.indexOf(was[i]) : -1;
    if (j < 0) continue;
    const m = mine.indexOf(was[i]), h = hers.indexOf(was[i]), side = m >= 0 ? K : O, s = m >= 0 ? m : h;
    if (s < 0) continue;
    if (text(after[slots[i]]) !== text(now[slots[j]])) { side[s] = now[slots[j]]; note(slots[0], m >= 0 ? "kept" : "other"); }
    if (j !== i && !was[j] && s === i && !side[j]) { side[j] = side[s]; side[s] = null; note(slots[0], m >= 0 ? "kept" : "other"); }
  }
  if (mine[0] && mine[1] && was[0] === mine[0] && was[1] === mine[1] && here[0] === was[1] && here[1] === was[0]) { K.reverse(); note(slots[0], "kept"); }
  const marked = changed(mark, after, now), first = key(now[slots[0]]);
  const markOf = (d, v) => {
    const k = key(v);
    if (k && k === key(d[slots[0]])) return marked && k === first && k === was[0] ? only(now, mark) : only(d, mark);
    return k && k === first ? only(now, mark) : { ...only({}, mark), [mark[0]]: false };
  };
  if (marked && !gone.length && !come.length) note(mark[0], first && !mine.includes(first) && hers.includes(first) ? "other" : "kept");
  return { kept: { ...Object.fromEntries(slots.map((c, i) => [c, K[i]])), ...markOf(before, K[0]) }, other: { ...Object.fromEntries(slots.map((c, i) => [c, O[i]])), ...markOf(other, O[0]) } };
}

// before, other, after: the merge's three copies. now: the kept record today.
// Answers { kept, other, notes }: what to write over each copy, and which facts stayed or moved, for the sentence.
function sinceMerge({ before, other, after, now }) {
  const kept = {}, back = {}, notes = [], note = (what, who, item) => notes.push({ what, who, ...(item ? { item } : {}) });
  const touched = cols => changed(cols, after, now);
  // The merge had put the other person's detail there, so what replaced it is theirs.
  const theirs = all => { const cols = facts(all); return changed(cols, before, after) && cols.some(c => !blank(other[c])) && cols.every(c => same(after[c], other[c])); };
  const give = (cols, with_ = []) => {
    const from = theirs(cols), more = from && PROSE.has(cols[0]) ? added(after[cols[0]], now[cols[0]]) : null;
    if (more) { Object.assign(kept, only(now, cols), { [cols[0]]: [before[cols[0]], more].filter(x => !blank(x)).join("\n") }); return note(cols[0], "kept"); }
    if (from && facts(cols).every(c => blank(now[c]))) return note(cols[0], "back");
    Object.assign(from ? back : kept, only(now, [...cols, ...with_]));
    note(cols[0], from ? "other" : "kept");
  };
  for (const cols of ONE) if (touched(cols)) give(cols);
  // Marked deceased since is mergeMarks.js's; the mark taken off, or its day corrected, is an edit like any other.
  if (touched(DEATH) && !(now.deceased === true && !before.deceased && !other.deceased)) {
    const from = !before.deceased && other.deceased;
    if (from && now.deceased !== true) note("deceased", "back");
    else { Object.assign(from ? back : kept, only(now, DEATH)); note("deceased", from ? "other" : "kept"); }
  }
  if (touched(ADDRESS)) {
    const from = changed(STREET, before, after) && STREET.some(c => !blank(other[c])) && STREET.every(c => same(after[c], other[c]));
    if (from && STREET.every(c => blank(now[c]))) note("address", "back");
    else { Object.assign(from ? back : kept, only(now, [...ADDRESS, ...PLACE])); note(touched(STREET) ? "address" : "address_unmailable", from ? "other" : "kept"); }
  }
  // Giving before Steward: the merge adds the two up, so a change to the sum is the kept one's by as much as it changed.
  if (touched(IMPORTED)) {
    if (before.imported_total != null && other.imported_total != null && now.imported_total != null) {
      const less = c => Math.round((Number(now[c] || 0) - Number(after[c] || 0)) * 100) / 100, sum = c => Math.max(0, Math.round((Number(before[c] || 0) + less(c)) * 100) / 100);
      kept.imported_total = sum("imported_total");
      kept.imported_gift_count = sum("imported_gift_count") || null;
      note("imported_total", "kept");
    } else give(IMPORTED);
  }
  for (const s of SLOTS) if (touched([...s.slots, ...s.mark])) { const x = slotsOf(s, { before, other, after, now }, note); Object.assign(kept, x.kept); Object.assign(back, x.other); }
  // Lists: what the merge added goes, what somebody added stays on the kept one, what they took off stays off it.
  for (const c of LISTS) if (touched([c])) {
    const b = list(before[c]), a = list(after[c]), n = list(now[c]), added = n.filter(x => !a.includes(x)), gone = a.filter(x => !n.includes(x));
    if (!added.length && !gone.length) continue;
    kept[c] = as(before[c] ?? now[c], [...b.filter(x => !gone.includes(x)), ...added.filter(x => !b.includes(x))]);
    for (const x of added) note(c, "kept", x);
    for (const x of gone) note(c, b.includes(x) ? "off" : "back", x);
  }
  for (const c of KEYED) if (touched([c])) {
    const b = parse(before[c]) || {}, o = parse(other[c]) || {}, a = parse(after[c]) || {}, n = parse(now[c]) || {};
    if ([b, o, a, n].some(Array.isArray)) { const l = v => (Array.isArray(v) ? v : []); kept[c] = [...l(b).filter(x => l(n).includes(x)), ...l(n).filter(x => !l(a).includes(x))]; note(c, "kept"); continue; }
    const K = { ...b }, O = { ...o };
    for (const k of new Set([...Object.keys(a), ...Object.keys(n)])) {
      if (same(a[k], n[k])) continue;
      const from = blank(b[k]) && !blank(o[k]) && same(a[k], o[k]), off = blank(n[k]);
      if (!off) (from ? O : K)[k] = n[k]; else if (!from) delete K[k];
      note(c, from ? (off ? "back" : "other") : "kept", c === "custom_fields" ? k : undefined);
    }
    kept[c] = before[c] == null && !Object.keys(K).length ? null : K;
    back[c] = other[c] == null && !Object.keys(O).length ? null : O;
  }
  // Always send automatic emails, chosen since. A Never either had before comes back with its copy.
  if (touched(AUTO) && now.auto_email_never !== true && !before.auto_email_never) { Object.assign(kept, only(now, AUTO)); if (!same(now.auto_email, after.auto_email)) note("auto_email", "kept"); }
  if (Object.keys(kept).length) kept.updated_at = now.updated_at;
  if (Object.keys(back).some(c => !same(back[c], other[c]))) back.updated_at = now.updated_at;
  return { kept, other: back, notes };
}

// A newer merge was taken off and made again. What somebody had taken off the record since it was first made would come back with
// it, so it is taken off again. `after`: that merge's copy. `now`: the record before the press. `first`: just before the merge was made
// again. `last`: just after. -> the columns to write.
function stillOff({ after, now, first, last }) {
  const out = {}, off = cols => cols.some(c => !blank(last[c])) && cols.some(c => !blank(after[c])) && cols.every(c => blank(now[c]) && blank(first[c]));
  for (const cols of [...ONE, STREET]) if (off(cols)) Object.assign(out, only(now, cols === STREET ? [...ADDRESS, ...PLACE] : cols));
  for (const { slots, mark, key } of SLOTS) {
    const has = (d, v) => slots.some(c => key(d[c]) === v);
    slots.forEach((c, i) => { const v = key(last[c]); if (v && has(after, v) && !has(now, v) && !has(first, v)) Object.assign(out, { [c]: null }, i === 0 ? { ...only({}, mark), [mark[0]]: false } : {}); });
  }
  for (const c of LISTS) { const l = list(last[c]), keep = l.filter(x => !list(after[c]).includes(x) || list(now[c]).includes(x) || list(first[c]).includes(x)); if (keep.length < l.length) out[c] = as(last[c], keep); }
  for (const c of KEYED) {
    const [a, n, f, l] = [after, now, first, last].map(d => parse(d[c]) || {});
    if ([a, n, f, l].some(Array.isArray)) continue;
    const go = Object.keys(l).filter(k => !blank(l[k]) && !blank(a[k]) && blank(n[k]) && blank(f[k]));
    if (go.length) out[c] = Object.fromEntries(Object.entries(l).filter(([k]) => !go.includes(k)));
  }
  for (const c of MARKS) if (off([c])) out[c] = false;
  if (off(["deceased"])) Object.assign(out, only(now, DEATH));
  if (last.auto_email_never && after.auto_email_never && !now.auto_email_never && !first.auto_email_never) Object.assign(out, only(now, AUTO));
  if (STREET.every(c => same(last[c], now[c])) && changed(PLACE, last, now)) Object.assign(out, only(now, PLACE));   // the same address is in the same place
  return out;
}

// The choices for making a merge again: as they were, but a fact the kept person held only through the merge now undone is the other's.
function choicesAgain(l, kept, other) {
  const was = l.kept_before || {}, pick = { ...l.choices };
  for (const [f, side] of Object.entries(pick)) if (side === "kept" && !STREET.includes(f) && blank(kept[f]) && !blank(was[f]) && !blank(other[f])) pick[f] = "other";
  const has = d => STREET.some(c => c !== "country" && !blank(d[c]));
  if (pick.address === "kept" && !has(kept) && has(was) && has(other)) for (const f of STREET) pick[f] = "other";
  return pick;
}

module.exports = { sinceMerge, stillOff, choicesAgain, NAMED, ONE, IMPORTED, STREET, ADDRESS, PLACE, SLOTS, LISTS, KEYED, AUTO, DEATH, WORKED_OUT, blank, same, parse, only };
