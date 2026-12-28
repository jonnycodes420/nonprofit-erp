// donors/ListOptionsPanel.jsx · FIX-102 item 4. HOW THE LIST LOOKS, AND THE FILE SHE TAKES FROM IT.
//
// Loaded when it is opened. The columns' own headings still sort, drag and resize.
import { T } from "../shared";
import { PAGE_SIZES } from "../DonorColumns";
import { BTN, HEAD, MenuItem, PickBox, Segments } from "./MenuPanel";
import { ViewActions } from "./ViewActions";

const SORTS = [["", "Total given"], ["last_gift_date", "Last gift"], ["name", "Name"], ["last_name", "Last name"], ["engagement", "Engagement"]];
const MAJOR = [["generosity", "Giving strength"], ["room_to_give", "Room to give"]];
const tick = { width: 17, height: 17, accentColor: T.greenLine, flexShrink: 0, cursor: "pointer", margin: 0 };
const line = { display: "flex", alignItems: "center", gap: 12, fontSize: "1em", color: T.ink, cursor: "pointer" };

export default function ListOptionsPanel({ setup, sortBy, onSort, canMajorGifts, pageSize, onPageSize, look, households, onHouseholds, householdsWords, view, exporter, canExport, screening, onClose, showSelect }) {
  const sorts = [...SORTS, ...(canMajorGifts ? MAJOR : [])];
  // LIST-4: a column heading's sort (a custom field, City, Added...) names itself, never "Total given".
  const other = sortBy && sortBy !== "total_giving" && !sorts.some(s => s[0] === sortBy) ? ((setup.fields || []).find(f => f.key === sortBy) || {}).label || sortBy : null;
  return (
    <div>
      <PickBox label="Sort by" data-testid="dir-sort" value={sortBy === "total_giving" ? "" : sortBy || ""} onChange={e => onSort(e.target.value)}>
        {sorts.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        {other && <option value={sortBy}>{other}</option>}
      </PickBox>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 16, margin: "14px 0 15px" }}>
        <PickBox label="Rows on a page" data-testid="dir-page-size" value={pageSize} onChange={e => onPageSize(Number(e.target.value))}>{PAGE_SIZES.map(n => <option key={n} value={n}>{n}</option>)}</PickBox>
        <div style={{ display: "flex", flexDirection: "column", gap: 5 }}><span style={HEAD}>Row spacing</span>
          <Segments label="Row spacing" value={look.density} onPick={look.setDensity} height={36} options={[["comfortable", "Roomy"], ["compact", "Tight"]].map(([v, l]) => ({ value: v, label: l, props: { "data-testid": `dir-density-${v}` } }))} /></div>
      </div>
      <div style={{ borderTop: "1px solid " + T.hair }}>
        {showSelect && <MenuItem label="Select people" data-testid="dir-select-toggle" onClick={() => { look.setSelectMode(true); onClose(); }} />}
        <MenuItem label="Choose columns" data-testid="dir-edit-columns" onClick={() => { onClose(); look.setEditingCols(true); }} />
        <ViewActions {...view} at="menu" onDone={onClose} />
        <label data-testid="dir-households-together" title={householdsWords} style={{ ...line, fontWeight: 600, padding: "9px 0", justifyContent: "space-between", borderBottom: canExport ? "1px solid " + T.hair : "none" }}>
          Show households together<input type="checkbox" checked={!!households} onChange={e => onHouseholds(e.target.checked)} style={tick} /></label>
      </div>
      {canExport && <div style={{ marginTop: 10 }}>
        <div style={{ display: "flex", gap: 10, alignItems: "flex-end" }}>
          <div style={{ flex: 1, minWidth: 0 }}><PickBox label="Export this list for" data-testid="dir-export-for" value={exporter.purpose} onChange={e => exporter.setPurpose(e.target.value)}
            title="For email, calls or a mailing, anyone whose own preference says no is left out. A mailing is one row per household address.">
            <option value="">Everyone</option><option value="email">For email</option><option value="call">For calls</option><option value="mail">For a mailing (one per household)</option></PickBox></div>
          <button type="button" data-testid="dir-export-csv" disabled={exporter.busy || exporter.empty} title="Download everyone on this list, every page, as a spreadsheet" onClick={() => { exporter.run().then(onClose); }}
            style={{ ...BTN, height: 38, opacity: exporter.busy || exporter.empty ? 0.5 : 1, cursor: exporter.busy || exporter.empty ? "not-allowed" : "pointer" }}>{exporter.busy ? "Exporting…" : "Export CSV"}</button>
        </div>
        {screening && <label title="Adds provider, date, capacity range and real estate range" style={{ ...line, marginTop: 11 }}>
          <input type="checkbox" data-testid="dir-export-screening" checked={screening.on} onChange={e => screening.set(e.target.checked)} style={tick} />Include screening results</label>}
      </div>}
    </div>
  );
}
