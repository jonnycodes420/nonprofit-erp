// server/receipts/statementOut.js · YEAREND-1. A STATEMENT IS THE DONOR'S ONCE IT HAS GONE TO THEM.
//
// A run makes a statement for everyone so a person can look at them first. The donor's own pages (the portal, the
// giving account, /you) listed every receipt on file, so a statement made and never sent could already be opened by
// the donor. A year-end statement shows there only after it was emailed, or marked as mailed. A gift receipt is as before.
"use strict";

const STATEMENT_TYPES = ["year_end", "household_year_end"];
const isStatement = r => STATEMENT_TYPES.includes(r && r.type);
// SQL: receipt `r` may be shown to the donor it is for.
const DONOR_MAY_SEE = (r = "r") => `(${r}.type NOT IN ('year_end','household_year_end') OR ${r}.sent_at IS NOT NULL OR ${r}.mailed_at IS NOT NULL)`;
const gone = r => !!(r && (r.sent_at || r.mailed_at));

// YEAREND-2: why a statement on file can't be handed out (its own paper has no real EIN, legal name or address), or null.
function paperBlock(r) {
  if (!isStatement(r)) return null;
  const { paperFieldsMissing, paperBlockSentence } = require("../../shared/receiptsReady.js");
  const missing = paperFieldsMissing(typeof r.snapshot === "string" ? JSON.parse(r.snapshot || "{}") : r.snapshot);
  if (!missing.length) return null;
  const s = paperBlockSentence(missing);
  return { error: s, code: "statement_fields_missing", missing, sentence: s };
}

module.exports = { STATEMENT_TYPES, isStatement, DONOR_MAY_SEE, gone, paperBlock };
