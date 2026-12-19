// client/src/lib/feeBox.js · HOTFIX-FEE. HOW THE COVER-THE-FEE BOX STARTS, SAID ONCE.
//
// Every form that takes a gift (the four looks, a fundraiser's page, Classic,
// the three-step form and its embed, the one-tap screen) and the editor's
// preview hold their fee box through this hook. It starts as the org set it
// (`coverFeesStartChecked` on the public payload, orgs.cover_fees_start_checked),
// and anything but a plain `true` starts it unchecked: a donor is never charged
// a fee they were not shown as ticked by the org's own choice.
//
// The donor's own tick wins from the moment they make it, so a payload that
// lands after the form is drawn can't undo what they chose.
import { useState } from "react";

export function useFeeBox(startChecked) {
  const [chosen, setChosen] = useState(null);   // null = the donor has not touched the box
  return [chosen === null ? startChecked === true : chosen, setChosen];
}
