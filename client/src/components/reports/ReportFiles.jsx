// client/src/components/reports/ReportFiles.jsx · HONEST-11 item 4 (fleet: "The saved-report PDF button does nothing
// visible"). A saved report's CSV and PDF came down through a quiet fetch: no word while the server made the file,
// none when it arrived, and a detached link the browser could drop. They now come through the one download
// (lib/downloadFile.js, SAFE-5's board pack), the button says "Making the PDF…" while it waits, and the screen says
// what happened: the file's name and size with an Open link, or why it was not made.
import { useState } from "react";
import { T } from "../shared";
import { downloadFile } from "../../lib/downloadFile";

export function ReportFiles({ id, name, fileQs, btnStyle }) {
  const [busy, setBusy] = useState(null);
  const [said, setSaid] = useState(null);
  const get = async kind => {
    setBusy(kind); setSaid(null);
    const path = `/saved-reports/${encodeURIComponent(id)}/${kind}${fileQs ? "?" + fileQs : ""}`;
    try { setSaid({ ok: true, ...(await downloadFile(path, `${name || "report"}.${kind}`)) }); }
    catch (e) { setSaid({ ok: false, sentence: e.message }); }
    setBusy(null);
  };
  const label = kind => busy === kind ? `Making the ${kind.toUpperCase()}…` : kind.toUpperCase();
  return <>
    <button type="button" data-testid="rb-file-csv" style={btnStyle} disabled={!!busy} title={busy ? "Waiting for the file being made" : undefined} onClick={() => get("csv")}>{label("csv")}</button>
    <button type="button" data-testid="rb-file-pdf" style={btnStyle} disabled={!!busy} title={busy ? "Waiting for the file being made" : undefined} onClick={() => get("pdf")}>{label("pdf")}</button>
    {said && <div role={said.ok ? "status" : "alert"} data-testid="rb-file-said" style={{ flexBasis: "100%", fontSize: 12.5, color: T.ink, lineHeight: 1.5 }}>
      {said.sentence}{said.ok && said.url && <> <a href={said.url} target="_blank" rel="noopener noreferrer" style={{ color: T.greenDk, fontWeight: 700 }}>Open it</a></>}</div>}
  </>;
}
