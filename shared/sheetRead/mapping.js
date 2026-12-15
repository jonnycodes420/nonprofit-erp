// shared/sheetRead/mapping.js · saved mappings, and what a model is shown and may answer.
//
// SPLIT-5: moved VERBATIM from shared/sheetRead.js, which stays as the index. Nothing in it changed.
import { ROLE_LABELS } from "./words.js";
import { s } from "./cells.js";
import { findTables, dataRows } from "./tables.js";

// What a model is shown and what it may answer: the headers and a sample of
// rows, never the whole file, and only a role per column back. Its answer
// goes through applyOverrides like a person's, so a role the cells refute is
// refused there.
export const MAPPING_TOOL = {
  name: "propose_column_roles",
  description: "Propose what each spreadsheet column is. Only columns you are confident about.",
  input_schema: {
    type: "object", additionalProperties: false, required: ["columns"],
    properties: { columns: { type: "array", items: { type: "object", additionalProperties: false, required: ["index", "role"],
      properties: { index: { type: "integer" }, role: { type: "string", enum: Object.keys(ROLE_LABELS) } } } } },
  },
};
export function modelPrompt(table) {
  const rows = dataRows(table).slice(0, 8).map(b => b.cells);
  return `A small nonprofit's spreadsheet. Columns (index: header):\n${table.header.map((h, i) => `${i}: ${h || "(no header)"}`).join("\n")}\n\nFirst rows:\n${rows.map(r => r.join(" | ")).join("\n")}\n\nRoles: ${Object.entries(ROLE_LABELS).map(([k, v]) => `${k} (${v})`).join(", ")}.`;
}
export function tablesForModel(sheets) {
  const out = [];
  for (const sh of sheets || []) findTables(sh.name, sh.grid || []).tables.forEach((t, i) => out.push({ key: `${sh.name}#${i + 1}`, table: t }));
  return out;
}

// IMPORT-5 · SAVED MAPPINGS. Her answers about a file's columns are kept per
// org against the file's header set (every table's headers, normalised, order
// and sheet names ignored), by header, never by position, so the next export
// from the same system reads with no column questions.
const mapHeader = h => s(h).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export function headerSetKey(sheets) {
  const hs = new Set();
  for (const { table } of tablesForModel(sheets)) for (const h of table.header) { const k = mapHeader(h); if (k) hs.add(k); }
  return hs.size ? "sheet:" + [...hs].sort().join("|") : null;
}
export function fileHeaders(sheets) {
  const hs = [];
  for (const { table } of tablesForModel(sheets)) for (const h of table.header) if (s(h) && !hs.includes(s(h))) hs.push(s(h));
  return hs;
}
// overrides { "<table>|<index>": role } → { "<normalised header>": role }
export function mappingFromOverrides(sheets, overrides = {}) {
  const out = {};
  for (const { key, table } of tablesForModel(sheets)) for (const [k, role] of Object.entries(overrides || {})) {
    const [tk, idx] = String(k).split("|");
    if (tk !== key || !(role in ROLE_LABELS)) continue;
    const h = mapHeader(table.header[+idx]);
    if (h) out[h] = role;
  }
  return out;
}
// the reverse, for this file's positions
export function overridesFromMapping(sheets, mapping = {}) {
  const out = {};
  for (const { key, table } of tablesForModel(sheets)) table.header.forEach((h, i) => {
    const role = mapping[mapHeader(h)];
    if (role && role in ROLE_LABELS) out[`${key}|${i}`] = role;
  });
  return out;
}
export function roleLabel(role) { return ROLE_LABELS[role] || null; }

// When the file is this reader's and when it is the workbook screen's: shared/sheetReadRoute.js (IMPORT-13 moved it, verbatim).
export { wantsAdaptiveReading, readsAsWorkbook } from "../sheetReadRoute.js";
