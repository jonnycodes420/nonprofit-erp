// page-layers/PageNotices.jsx · the lines under the page editor's top bar: what went wrong, a newer version waiting
// (FIX-165), whatever the editor adds, and why the page can't take gifts yet (FLOWS-8). Moved out of PortalEditor.jsx.
import { E } from "../../pages/PortalEditorBlockOptions";

const cream = { background: E.cream, color: E.ink, borderBottom: "2px solid " + E.gold, fontSize: 13, padding: "8px 16px", display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" };
const link = { color: E.greenText, fontWeight: 700 };

export default function PageNotices({ err, held, onNewer, meta, children }) {
  const wrong = held === "deleted" ? "This page was deleted while you had it open. Nothing here can be saved." : err;
  return <>
    {wrong ? <div style={{ background: E.terra100, color: E.terra, fontSize: 13, padding: "8px 16px" }}>{wrong}</div> : null}
    {held === "newer" ? <div data-testid="editor-newer" role="status" style={cream}>
      <span>This page has a newer version. Nothing you change here is saved until you open it.</span>
      <button type="button" data-testid="editor-open-newer" onClick={onNewer} style={{ color: E.greenText, fontWeight: 600, fontFamily: "inherit", fontSize: 13, background: "none", border: "none", padding: 0, textDecoration: "underline", cursor: "pointer" }}>Open the newer page</button></div> : null}
    {children}
    {meta && meta.takesGifts === false ? <div data-testid="editor-no-gifts" style={cream}>
      <span>{meta.notTakingWhy}</span>
      <a href="/app/settings?section=connections" data-testid="editor-connect-stripe" style={link}>Connect Stripe</a></div> : null}
  </>;
}
