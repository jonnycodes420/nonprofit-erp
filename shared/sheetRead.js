// shared/sheetRead.js · THE INDEX OF THE ONE READER (IMPORT-3: a nonprofit's file is never wrong).
//
// SPLIT-5: what was one 1,954-line file is one module per job in shared/sheetRead/. This file only
// hands on the same names in the same order, so no caller changed. New code goes in the part whose
// job it is; this file is capped (docs/architecture/baseline/split-shells.json).
//
// A file is read in this order: a workbook (sheetRead/workbook.js) or a CSV (sheetRead/csv.js) into
// grids, the tables on each sheet (tables.js), each column by its name and its contents (columns.js),
// then the plan (plan.js). A CSV's encoding is read before this, in importShape/readText.js.
//
// Pure, no I/O: the browser and the server walk one plan. Amounts come from the cells, always. A
// model may propose a column's role; applyOverrides checks it against every row like a person's.
// Nothing here writes; routes/sheetImport.js does, through recordGift.

export { countLines, importButtonSentence } from "./sheetReadLines.js";
export { fixZip } from "./importRows.js";
export { pledgeMoneyWords } from "./pledgeWords.js";
export { SHEET_ROLES, ENGAGE_ROLES, COMMS_ROLES, ROLE_FLAG_ROLES } from "./sheetRead/words.js";
export { isOrgName, commaCoupleFix } from "./sheetRead/names.js";
export { gridsFromWorkbook } from "./sheetRead/workbook.js";
export { gridFromText, sheetFromText } from "./sheetRead/csv.js";
export { findTables } from "./sheetRead/tables.js";
export { profileColumn, mapColumns, applyOverrides } from "./sheetRead/columns.js";
export { readName } from "./sheetRead/names.js";
export { frequencyOf } from "./sheetRead/giftWords.js";
export { eventNameFromFile } from "./sheetRead/events.js";
export { pairExportFiles, understand } from "./sheetRead/plan.js";
export {
  MAPPING_TOOL, modelPrompt, tablesForModel, headerSetKey, fileHeaders, mappingFromOverrides, overridesFromMapping,
  roleLabel,
} from "./sheetRead/mapping.js";
export { wantsAdaptiveReading, readsAsWorkbook } from "./sheetReadRoute.js";
