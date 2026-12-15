// shared/migrationPresets.js — BUILD-98 (switch) Part 7. THE FILE PEOPLE STAY FOR.
//
// The reason an organisation stays on Bloomerang is its file. These are
// PRESETS ON THE MAPPER, never second importers (the BUILD-89S 89d rule, the
// BUILD-94 Mailchimp rule and BUILD-97's NPSP preset, applied again): each one
// is the answer the mapper would otherwise ask a fundraiser for, given the
// headers a vendor's gift export carries. Every row still goes through the one
// accounted builder, so the reconciliation sentence stays the proof.
//
// ── WHAT EACH PRESET IS ────────────────────────────────────────────────────
//   columns    mapper field (the txMap vocabulary buildTransactionRows reads)
//              → candidate spellings, most likely first. A header is claimed
//              once; the first candidate present wins.
//   signals    headers only that vendor writes. TWO must be present — an
//              "Amount" column is every export ever written.
//   noTarget   real columns with no home, named with the reason, so the review
//              step says "we read this and set it aside" (BUILD-58 Part 2).
//   checklist  which report to run, and in what order.
//   loses      what does not come across, said before the file does.
//
// ── CONFIDENCE ─────────────────────────────────────────────────────────────
// Every spelling is drawn from the vendor's published export documentation,
// NOT from a real customer file. Each preset says so (`documented-not-walked`)
// and the fixtures in tests/fixtures/build98-migration are hand-built to the
// same documentation. A wrong spelling is an edit to a table and a suite that
// fails by column name, never a file importing quietly wrong.
//
// Salesforce NPSP lives in shared/npspPreset.js: it is two objects and a
// household trap, and needed a module of its own.
//
// Pure: no DB, no network, no clock, no JSX.

import { normalizeHeader } from "./importShape.js";
import * as bloomerang from "./importShape/systems/bloomerang.js";
import * as littlegreenlight from "./importShape/systems/littlegreenlight.js";
import * as donorperfect from "./importShape/systems/donorperfect.js";
import * as neon from "./importShape/systems/neon.js";
import * as kindful from "./importShape/systems/kindful.js";
import * as networkforgood from "./importShape/systems/networkforgood.js";
import * as givebutter from "./importShape/systems/givebutter.js";
import * as zeffy from "./importShape/systems/zeffy.js";

const norm = (h) => normalizeHeader(String(h || ""));

// SPLIT-5: each system's entry is in its own module, shared/importShape/systems/. The order here is the order they are tried in.
export const MIGRATION_PRESETS = {
  ...bloomerang.MIGRATION, ...littlegreenlight.MIGRATION, ...donorperfect.MIGRATION,
  ...neon.MIGRATION, ...kindful.MIGRATION, ...networkforgood.MIGRATION, ...givebutter.MIGRATION,
  ...zeffy.MIGRATION,
};

export const MIGRATION_PRESET_KEYS = Object.keys(MIGRATION_PRESETS);

// Which vendor wrote this file? Two of the vendor's own signals must be
// present, and a TIE is no answer: two presets that both fit is a file the
// person should choose for, not one Steward should guess.
export function detectMigrationPreset(headers = []) {
  const hs = new Set((headers || []).map(norm).filter(Boolean));
  const scored = MIGRATION_PRESET_KEYS
    .map(key => ({ key, score: MIGRATION_PRESETS[key].signals.filter(s => hs.has(norm(s))).length }))
    .filter(x => x.score >= 2)
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return null;
  if (scored[1] && scored[1].score === scored[0].score) return { key: null, ambiguous: scored.map(s => s.key) };
  return { key: scored[0].key, label: MIGRATION_PRESETS[scored[0].key].label, score: scored[0].score };
}

// The answers the mapper would otherwise ask for, in the SAME shape the NPSP
// preset returns: header→field, plus every other column accounted for.
export function migrationMapping(headers = [], key) {
  const p = MIGRATION_PRESETS[key];
  if (!p) return null;
  const hs = (headers || []).filter(h => String(h ?? "").trim() !== "");
  const mapping = {}, used = new Set(), ignored = [], unrecognized = [];
  for (const [field, candidates] of Object.entries(p.columns)) {
    for (const cand of candidates) {
      const hit = hs.find(h => !used.has(h) && norm(h) === norm(cand));
      if (hit) { mapping[hit] = field; used.add(hit); break; }
    }
  }
  // A person's name arrives as first+last OR as one field; never both.
  const vals = new Set(Object.values(mapping));
  if (vals.has("firstName") && vals.has("lastName")) {
    for (const [h, f] of Object.entries(mapping)) if (f === "donorName") { delete mapping[h]; used.delete(h); }
  }
  const noTarget = Object.fromEntries(Object.entries(p.noTarget || {}).map(([h, r]) => [norm(h), r]));
  for (const h of hs) {
    if (used.has(h)) continue;
    const reason = noTarget[norm(h)];
    if (reason) ignored.push({ header: h, reason }); else unrecognized.push(h);
  }
  const txMap = {};
  for (const [h, f] of Object.entries(mapping)) txMap[f] = h;
  const missing = ["amount", "date"].filter(f => !txMap[f]);
  if (!txMap.donorEmail && !txMap.donorName && !(txMap.firstName && txMap.lastName)) missing.push("a name or email");
  return { key, label: p.label, confidence: p.confidence, mapping, txMap, ignored, unrecognized, missing,
           columnsIn: hs.length, accounted: Object.keys(mapping).length + ignored.length + unrecognized.length };
}
