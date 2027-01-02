// shared/exportShapes.js · IMPORT-5 item 4. OTHER SYSTEMS' EXPORTS READ
// WITHOUT QUESTIONS.
//
// Real customers come from somewhere: a Salesforce Contacts + Donations pair,
// a Bloomerang transactions file, a QuickBooks report. Each is a known shape:
// its own headers, read the way that system means them. The one reader
// (sheetRead.js understand) asks this module which shape a table is, and a
// table that matches has its columns placed from the shape instead of asking.
//
// The rules (imports.md):
//   * A shape claims a table only on TWO of its own signal headers (a value
//     shape, like a Salesforce record id, counts as one). A tie is no answer.
//   * A shape places columns; it never invents money. Every role it gives is
//     still checked against the cells (contentFits in sheetRead), and a role
//     the cells refuse falls back to the reader's own reading.
//   * A person's own answer (an override) still wins over the shape.
//   * Every spelling is from the system's documented common export, not a real
//     customer file: `documented-not-walked`, like the mapper presets
//     (migrationPresets.js, npspPreset.js), which serve the old mapper.
//
// Pure: no DB, no network, no clock, no JSX.

import * as salesforce from "./importShape/systems/salesforce.js";
import * as bloomerang from "./importShape/systems/bloomerang.js";
import * as donorperfect from "./importShape/systems/donorperfect.js";
import * as littlegreenlight from "./importShape/systems/littlegreenlight.js";
import * as neon from "./importShape/systems/neon.js";
import * as etapestry from "./importShape/systems/etapestry.js";
import * as raisersedge from "./importShape/systems/raisersedge.js";
import * as givebutter from "./importShape/systems/givebutter.js";
import * as donorbox from "./importShape/systems/donorbox.js";
import * as paypal from "./importShape/systems/paypal.js";
import * as quickbooks from "./importShape/systems/quickbooks.js";
import * as benevity from "./importShape/systems/benevity.js";
import * as fundgrants from "./importShape/systems/fundgrants.js";
import * as stripe from "./importShape/systems/stripe.js";

const s = v => (v == null ? "" : String(v)).replace(/\s+/g, " ").trim();
const hnorm = h => s(h).toLowerCase().replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();

const SF_ID = /^[a-zA-Z0-9]{15}([a-zA-Z0-9]{3})?$/;

// columns: header → role, or { role, reason, values, skipWhen }.
//   values    a cell's word → the status word the reader knows (a system's own
//             codes: DonorPerfect's record type G/P, eTapestry's entry types)
//   skipWhen  most cells match → skipped with the reason, else `else` (or kept)
// SPLIT-5: each system's entry is in its own module, shared/importShape/systems/. The order here is the order they are tried in.
export const EXPORT_SHAPES = [
  ...salesforce.SHAPES, ...bloomerang.SHAPES, ...donorperfect.SHAPES, ...littlegreenlight.SHAPES,
  ...neon.SHAPES, ...etapestry.SHAPES, ...raisersedge.SHAPES, ...givebutter.SHAPES,
  ...donorbox.SHAPES, ...paypal.SHAPES, ...quickbooks.SHAPES,
  ...benevity.SHAPES, ...fundgrants.SHAPES, ...stripe.SHAPES,   // FIX-112
];

// Which shape is this table? header: its header row; rows: its data rows'
// cells. Two of a shape's own signals (an id that reads as the system's own
// record id counts as one), and a tie is null. A shape with a `signature`
// claims a table only when one of those headers is there (NUMBERS-5).
// IMPORT-8 · A SOURCE IS NAMED ONLY WHEN ITS OWN COLUMNS SAY SO. "Donor ID"
// and "Gift ID" are on any gift file; on 3 Nov they made a generic file "Read
// as a DonorPerfect gifts export". These headers count toward a shape's score
// but never name it alone: a shape needs one column only that system writes.
const GENERIC_HEADERS = new Set(["donor id", "gift id", "account number", "account id", "appeal", "email address", "gift amount", "payment type",
  "constituent id", "constituent name", "donation id", "donation amount", "purpose", "received", "net amount", "processing fee",
  "recurring donation", "num", "balance", "customer", "memo/description", "close date", "stage", "gl code", "transaction type", "fee covered"]);
export function shapeOfTable(header = [], rows = []) {
  const hs = new Set(header.map(hnorm).filter(Boolean));
  const scored = [];
  for (const sh of EXPORT_SHAPES) {
    // FIX-112: a report known by its set of columns, not by one only its system writes
    if (sh.test) { if (sh.test(hs)) return sh; continue; }
    if (sh.signature && !sh.signature.some(x => hs.has(x))) continue;
    if (!sh.signals.some(x => hs.has(x) && !GENERIC_HEADERS.has(x))) continue;
    let score = sh.signals.filter(x => hs.has(x)).length;
    if (sh.idSignal && hs.has(sh.idSignal.header)) {
      const i = header.findIndex(h => hnorm(h) === sh.idSignal.header);
      const vals = rows.map(r => s(r[i])).filter(Boolean);
      if (vals.length && vals.every(v => SF_ID.test(v) && sh.idSignal.re.test(v))) score++;
    }
    if (score >= 2) scored.push({ sh, score });
  }
  scored.sort((a, b) => b.score - a.score);
  if (!scored.length || (scored[1] && scored[1].score === scored[0].score)) return null;
  return scored[0].sh;
}

// The column spec a shape gives one header, normalised: { role, reason, values }.
// IMPORT-14: a system that heads its gift columns "Transaction Fund" or "Gift
// Campaign" means its own Fund or Campaign; the prefix falls back to the bare
// column only for where the money went (fund, campaign, appeal), never an id or a date.
const PREFIXED = /^(transaction|gift|donation|opportunity) (.+)$/;
const PREFIX_ROLES = new Set(["fund", "campaign", "giftNote"]);
export function shapeColumn(shape, header, cells = []) {
  let spec = shape && shape.columns[hnorm(header)];
  if (!spec && shape) {
    const m = hnorm(header).match(PREFIXED), base = m && shape.columns[m[2]];
    if (typeof base === "string" && PREFIX_ROLES.has(base)) spec = base;
  }
  if (!spec) return null;
  if (typeof spec === "string") return { role: spec };
  if (spec.skipWhen) {
    const vals = cells.map(s).filter(Boolean);
    const hit = vals.length && vals.filter(v => spec.skipWhen.test(v)).length >= vals.length * 0.8;
    return hit ? { role: spec.whenRole || "ignore", reason: spec.reason } : { role: spec.else || "keep" };
  }
  return { role: spec.role, reason: spec.reason || null, values: spec.values || null, wholeName: spec.role === "ignore" && /^the same person as/.test(spec.reason || "") };
}

// What the preview says when the file is a known shape: "Read as a Salesforce
// Contacts + Donations export". A pair is one sentence.
export function knownShapeSentence(shapes = []) {
  const seen = [];
  for (const sh of shapes) if (sh && !seen.includes(sh)) seen.push(sh);
  if (!seen.length) return null;
  const bySystem = new Map();
  for (const sh of seen) { if (!bySystem.has(sh.system)) bySystem.set(sh.system, []); bySystem.get(sh.system).push(sh.part); }
  const parts = [...bySystem].map(([sys, ps]) => `${/^[AEIOU]/i.test(sys) ? "an" : "a"} ${sys} ${ps.join(" + ")} export`);
  const systems = [...bySystem.keys()];
  return { system: systems.join(" + "), keys: seen.map(x => x.key), parts: seen.map(x => x.part),
           sentence: `Read as ${parts.join(" and ")}.`, confidence: "documented-not-walked" };
}

// QuickBooks's Sales by Customer Detail writes the customer as a row above
// their lines ("Aldous Penhale", then rows with a blank first cell, then
// "Total for Aldous Penhale"). Each line gets its customer, and the blank
// first header reads "Customer". Any other grid comes back unchanged.
export function reshapeKnownGrid(grid = []) {
  const hi = grid.findIndex(r => Array.isArray(r) && !s(r[0]) && ["date", "transaction type", "num", "amount"].every(h => r.some(x => hnorm(x) === h)));
  if (hi < 0) return grid;
  // only when the report names nobody in a column (a Deposit Detail has a
  // Customer column, and its "Checking" above the lines is an account), and a
  // label above the lines is closed by its own "Total for <label>"
  if (grid[hi].some(x => ["customer", "name", "donor", "received from"].includes(hnorm(x)))) return grid;
  const closes = new Set(grid.slice(hi + 1).map(r => (Array.isArray(r) ? s(r[0]) : "")).filter(x => /^total for /i.test(x)).map(x => x.slice(10).toLowerCase()));
  const labels = grid.slice(hi + 1).filter(r => Array.isArray(r) && s(r[0]) && !r.slice(1).some(x => s(x))).map(r => s(r[0]).toLowerCase());
  if (!labels.some(l => closes.has(l)) || labels.some(l => /^(checking|savings|undeposited funds|income|expenses?)$/.test(l))) return grid;
  const out = grid.map(r => (Array.isArray(r) ? r.slice() : r));
  out[hi][0] = "Customer";
  let who = "";
  for (let i = hi + 1; i < out.length; i++) {
    const r = out[i];
    if (!Array.isArray(r)) continue;
    const first = s(r[0]), rest = r.slice(1).filter(x => s(x));
    if (first && !rest.length && !/^total\b/i.test(first)) { who = first; continue; }
    if (/^total for /i.test(first) || /^total$/i.test(first)) { if (/^total$/i.test(first)) who = ""; continue; }
    if (!first && rest.length && who) r[0] = who;
  }
  return out;
}
