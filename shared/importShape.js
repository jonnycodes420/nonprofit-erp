// shared/importShape.js · THE INDEX OF THE IMPORT SHAPE LAYER.
//
// SPLIT-5: what was one 4,551-line file is one module per job in shared/importShape/, and one module
// per source system in shared/importShape/systems/. This file only hands on the same names in the
// same order, so no caller changed. New code goes in the part whose job it is; this file is capped
// (docs/architecture/baseline/split-shells.json).
//
// Pure and JSX-free: the browser, the server and the suites read the same functions.
//
// THE ONE CYCLE, and why it is safe: importShape/workbookRows.js reads parseExclusionValue
// from customFieldShape.js, which reads normalizeDate and normalizeMoney from here. Both sides call
// each other's functions at CALL time only, never while a module loads.

export {
  YEAR_HDR_PAT, normalizeName, normalizeHeader, headerTokens, MEASUREMENT_QUALIFIERS, headerMatchesLabel, MONEY_WORDS,
} from "./importShape/headers.js";
export {
  tokenizeText, containsTokenRun, eitherContainsTokenRun, findLeaf, numericLeafEquals, textLeafContains,
} from "./textMatch.js";
export {
  normalizeDate, inferDateConvention, normalizeMoney, inferAmountConvention, moneyOptsFor, normalizeEmail,
  emailIdentity, matchNameKey, matchNamesCompatible, surelySamePerson,
} from "./importShape/cells.js";
export {
  BIRTHDAY_HDR, WEALTH_HDR, WEALTH_SCORE_HDR, wealthScoreOf, wealthScreenOf, detectFlagColumns, parseBoolFlag,
  classifyColumns,
} from "./importShape/flags.js";
export {
  decodeSpreadsheetBytes, repairDoubleEncodedText, decodeSpreadsheetBytesDetailed, parseCsvRecords, scoreHeaderRow,
  detectHeaderRow, dedupeHeaderCells, classifyBodyRow, analyzeSheetRows,
} from "./importShape/readText.js";
export {
  columnTypeEvidence, validateMappingChoice, amountColumnEvidence, scanAmountShapedColumns,
} from "./importShape/columns.js";
export { analyzeCsvText } from "./importShape/readText.js";
export { buildGiftItemsFromLedger } from "./importShape/ledger.js";
export {
  detectImportShape, assessAggregateCollapse, shapeLabel, findDonorIdHdr, detectWorkbookRoles, pickMatchKey,
  linkGiftsToDonors,
} from "./importShape/detect.js";
export { detectOwnerColumn, matchOwnersToUsers, groupOwnerMatches, applyOwnerAssignment } from "./importShape/owners.js";
export { autoDetectTxMapping } from "./importShape/columns.js";
export {
  detectNoteMarkers, detectDonorKind, localCivilToday, NAMEABILITY_REASON, DONOR_KIND_PERSON, DONOR_KIND_ORGANISATION,
  resolveDonorIdentity, STAGE_BASIS_FIELDS, stageAssignmentBasis, resolveIdentities,
} from "./importShape/people.js";
export { fundNameFromCell, classifyGiftStage, classifyGiftType, parseAttributionNote } from "./importShape/giftWords.js";
export { buildProposalRows, buildTransactionRows, detectImportedSustainers, groupTransactions } from "./importShape/ledger.js";
export {
  donorIdKey, normalizeIdCell, evaluateConstantFormula, normalizeMoneyCell, excelSerialToCivil, cellFormatIsDate,
  normalizeDateCell, inferDateConventionCells,
} from "./importShape/workbookCells.js";
export {
  classifyWorkbookBodyRow, analyzeWorkbookSheet, classifyWorkbookSheets, extractWorkbookLegend, YELLOW_FAMILY,
  colourName, buildSheetSignals, buildWorkbookSignals, extractWorkbookFromSheetJS,
} from "./importShape/workbookSheets.js";
export {
  STANDARD_DONOR_FIELDS, STANDARD_GIFT_FIELDS, STANDARD_RECURRING_FIELDS, guessStandardField, buildStandardMapping,
} from "./importShape/workbookFields.js";
export {
  resolveDonorSheetDuplicates, buildWorkbookGiftRows, extractWorkbookPledges,
  reconcileWorkbook, buildWorkbookDonors,
} from "./importShape/workbookRows.js";
export { linkWorkbookGifts } from "./importShape/workbookPeople.js";
export {
  IMPORT_PROMISE_FIELDS, importPromisedRefusalsByReason, buildImportPromise, importReceiptValue,
  buildWorkbookSubmission, pledgesToSend, isPledgePaymentType,
} from "./importShape/workbookSubmission.js";
export { extractWorkbookRecurring, matchWorkbookRecurring, recurringMatched } from "./importShape/workbookRecurring.js";
