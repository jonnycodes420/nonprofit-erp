// client/src/components/profile/MaterialName.jsx · HONEST-11 item 4 (fleet: "Profile file names are plain text, not
// clickable, Delete is the only control"). The name of a file on the Files tab opens it: an upload comes down with
// the session (GET /materials/:id/file, lib/downloadFile.js) and the line under it says it arrived; a web link or a
// check's photograph opens in a new tab. A row Steward kept only the name of says so, and offers nothing dead.
import { useState } from "react";
import { T } from "../shared";
import { downloadFile } from "../../lib/downloadFile";

export const opensMaterial = m => !!(m && (m.has_file || m.file_data || (m.file_url && /^https?:\/\//i.test(String(m.file_url).trim()))));

export function MaterialName({ m, onView }) {
  const [said, setSaid] = useState(null);
  const [busy, setBusy] = useState(false);
  const nameStyle = { fontSize: 13, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
  if (!opensMaterial(m)) return <>
    <div style={{ ...nameStyle, color: T.ink }}>{m.file_name}</div>
    <div data-testid="dp-file-nocopy" style={{ fontSize: 11, color: T.ink3, marginTop: 1 }}>Only the name was kept, so there is nothing to open. Upload the file again to keep a copy.</div>
  </>;
  const open = async () => {
    if (!m.has_file) { onView(m); return; }
    setBusy(true); setSaid(null);
    try { setSaid({ ok: true, ...(await downloadFile(`/materials/${encodeURIComponent(m.id)}/file`, m.file_name || "file")) }); }
    catch (e) { setSaid({ ok: false, sentence: e.message }); }
    setBusy(false);
  };
  return <>
    <button type="button" data-testid="dp-file-open" title={`Open ${m.file_name}`} disabled={busy} onClick={open}
      style={{ ...nameStyle, display: "block", maxWidth: "100%", background: "none", border: 0, padding: 0, color: T.greenDk, textDecoration: "underline", cursor: busy ? "wait" : "pointer", textAlign: "left", fontFamily: "inherit" }}>
      {busy ? `Opening ${m.file_name}…` : m.file_name}</button>
    {said && <div role={said.ok ? "status" : "alert"} data-testid="dp-file-said" style={{ fontSize: 11, color: T.ink, marginTop: 2, lineHeight: 1.45 }}>
      {said.sentence}{said.ok && said.url && <> <a href={said.url} target="_blank" rel="noopener noreferrer" style={{ color: T.greenDk, fontWeight: 700 }}>Open it</a></>}</div>}
  </>;
}
