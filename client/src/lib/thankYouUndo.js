// client/src/lib/thankYouUndo.js · NUMBERS-11 item 1 (W-1128-Fundraising-T1).
// Home's Mark sent and Skip took the row away with no word and no Undo. Each now offers the
// shared toast (EditHistory offerUndo: a minute, held while read), naming the person and the
// gift. After the minute, the gift's row on the profile says "Mark not thanked" for good.
import { displayName } from "../../../shared/displayName.js";
import { fmtFull } from "../components/shared";

export function tyGiftWords(d) {
  const who = d && d.donorName ? displayName(d.donorName) : "";
  const amt = d && d.amount != null ? `${fmtFull(d.amount)} ` : "";
  return who ? `${who}'s ${amt}gift` : `the ${amt}gift`;
}

export function tyUndoOffer(d, what, undoAction) {
  const gift = tyGiftWords(d);
  const message = what === "sent"
    ? `Marked ${gift} thanked. Steward sent nothing.`
    : `Skipped the thank-you for ${gift}. It is out of the list.`;
  return { message, undoAction };
}
