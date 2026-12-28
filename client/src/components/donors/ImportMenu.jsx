// donors/ImportMenu.jsx · FIX-102 item 1. WHAT IMPORT HOLDS (on a phone, what Add holds, with Add a person first).
//
// BUILD-33: one menu, each path named for the case it serves. HARDEN-1: one reader for every people or gifts file.
// The aria-labels say Import, which is also what lib/viewOnlyGate.js reads to keep a viewer from pressing them.
// FIX-58: the screening tools, for admins and the major gifts permission only (the routes refuse anyone else).
import { T } from "../shared";
import { HEAD, MenuItem } from "./MenuPanel";

export default function ImportMenu({ onPick, onAdd = null, canMajorGifts, isReadOnly }) {
  const it = (key, label, hint, extra = {}) => <MenuItem key={key} role="menuitem" label={label} hint={hint} onClick={() => onPick(key)} {...extra} />;
  return (
    <>
      {onAdd && <MenuItem role="menuitem" label="Add a person" data-testid="donors-add-person" onClick={onAdd} />}
      {it("sheet", "Import a spreadsheet", "Donors, gifts, contacts or an event sheet")}
      {it("history", "Bring your notes and history", "Notes, calls, meetings and letters")}
      {it("hours", "Volunteer hours", null, { "aria-label": "Import volunteer hours" })}
      {it("grants", "Grants", null, { "aria-label": "Import grants" })}
      {it("reports", "Old reports", null, { "aria-label": "Import old reports", last: !canMajorGifts })}
      {canMajorGifts && <>
        <div style={{ ...HEAD, borderTop: "1px solid " + T.hair, marginTop: 4, paddingTop: 14, marginBottom: 6 }}>Wealth screening</div>
        {it("screen", "Prepare a screening file", null, { "data-testid": "dir-screening-group", last: isReadOnly })}
        {!isReadOnly && it("screened", "Bring in screening results", null, { "data-testid": "dir-screening-import", last: true })}
      </>}
    </>
  );
}
