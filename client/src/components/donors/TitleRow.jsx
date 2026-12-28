// donors/TitleRow.jsx · FIX-102 item 1. THE THINGS SHE DOES SIT BESIDE THE TITLE.
import { T } from "../shared";
import { BTN, Chevron, Menu } from "./MenuPanel";

const OFF = "Reactivate your subscription to make changes.";

export function TitleRow({ title, phone, isReadOnly, menu, setMenu, onLogTouch, onRecordGift, onAddPerson, renderImport }) {
  const ro = isReadOnly ? { disabled: true, title: OFF } : {};
  const size = phone ? { height: 44, flex: "1 1 0", minWidth: 0, padding: "0 10px" } : {};
  const dim = isReadOnly ? { opacity: 0.45, cursor: "not-allowed" } : {};
  return (
    <div data-testid="donors-title-row" style={{ display: "flex", flexDirection: phone ? "column" : "row", alignItems: phone ? "stretch" : "flex-start", justifyContent: "space-between", gap: phone ? 4 : 20 }}>
      <div style={{ minWidth: 0, paddingTop: phone ? 0 : 2 }}>{title}</div>
      <div style={{ display: "flex", gap: 9, flexShrink: 0 }}>
        {/* BUILD-81 Part 5: logging a conversation is the primary act; above the fold at 1440 and 390. */}
        <button type="button" data-testid="donors-log-touch" onClick={onLogTouch} {...ro} style={{ ...BTN, background: T.gold500, border: "1px solid " + T.gold500, color: T.onBrass, ...size, ...dim }}>Log a touch</button>
        <button type="button" data-testid="donors-record-gift" onClick={onRecordGift} title="Record a gift, from someone on file or a new person" {...ro} style={{ ...BTN, ...size, ...dim }}>Record a gift</button>
        {!phone && <button type="button" data-testid="donors-add-person" onClick={onAddPerson} {...ro} style={{ ...BTN, ...dim }}>Add a person</button>}
        <Menu id="import" menu={menu} setMenu={setMenu} role="menu" title={phone ? "Add" : "Import"} sheet={phone} width={330} buttonProps={{ "data-testid": "donors-tools-toggle", "data-viewer-ok": "1" }} buttonStyle={phone ? { height: 44 } : undefined}
          label={<>{phone ? "Add" : "Import"}<Chevron up={menu === "import"} /></>}>{renderImport({ phone })}</Menu>
      </div>
    </div>
  );
}
