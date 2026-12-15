// settings/ExportManifest.jsx · HONEST-13 item 5. "What is in it": the zip's own files, as the server wrote them in
// (X-Steward-Export-Manifest, server/org/exportZip.js). Nothing here knows a file's name.
import { T } from "../shared";
import { countLabel } from "../../../../shared/countWords";

export function readManifest(response) {
  try {
    const m = JSON.parse(response.headers.get("X-Steward-Export-Manifest") || "null");
    return m && Array.isArray(m.files) ? m : null;
  } catch { return null; }
}

export function ExportManifest({ manifest }) {
  if (!manifest) return null;
  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ fontSize: 10, fontWeight: 800, color: T.ink3, marginBottom: 6 }}>What is in it</div>
      <div data-testid="csv-export-counts" style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.8 }}>
        {manifest.files.map(f => <div key={f.name} data-testid="csv-export-file">{f.name}{f.rows == null ? "" : `: ${countLabel(f.rows, "row")}`}</div>)}
      </div>
      {manifest.leftOut && <div data-testid="csv-export-left-out" style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.6, marginTop: 6 }}>{manifest.leftOut}</div>}
    </div>
  );
}
