// page-layers/PrePublishList.jsx · DONOR-2 item 2. BEFORE YOU PUBLISH.
//
// The right pane ends with every line the page prints, the condition that makes
// it true, and whether it is (shared/pagePrePublish.js, the function the
// server's Publish asks too). A false line blocks Publish and says what would
// make it true; a warning names something to confirm and never blocks.
// check: prePublish(kind, …). onHide(id): hide a layer (the tax line's fix).
import { T } from "../shared";
import { paneLabel, paneNote } from "../email-builder/controls";

const mark = (bg, fg, ch, label) => (
  <span role="img" aria-label={label} style={{ width: 18, height: 18, borderRadius: "50%", background: bg, color: fg, fontSize: 11, fontWeight: 800, display: "inline-flex",
    alignItems: "center", justifyContent: "center", flexShrink: 0, marginTop: 1 }}>{ch}</span>
);

export default function PrePublishList({ check, onHide }) {
  if (!check) return null;
  const lines = check.lines || [];
  const warnings = check.warnings || [];
  return (
    <div data-testid="pre-publish" data-blocked={check.blocked ? "1" : "0"} style={{ padding: "14px 16px 18px", borderTop: "1px solid " + T.hair }}>
      <div style={{ ...paneLabel, marginBottom: 10 }}>Before you publish</div>
      {!lines.length && !warnings.length && <div style={paneNote}>This page prints nothing that needs a record behind it.</div>}
      {lines.map(l => (
        <div key={l.id} data-testid={"pre-publish-line-" + l.id} data-ok={l.ok ? "1" : "0"} style={{ display: "flex", gap: 9, alignItems: "flex-start", marginBottom: 11, fontSize: 13, lineHeight: 1.45, color: T.ink }}>
          {l.ok ? mark(T.green, T.onFill, "✓", "True") : mark(T.gold, T.onBrass, "✕", "Not true yet")}
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>{l.says}</div>
            <div style={{ color: l.ok ? T.ink3 : T.ink }}>{l.condition}</div>
            {!l.ok && l.fix && (
              <div style={{ display: "flex", gap: 12, marginTop: 4, flexWrap: "wrap" }}>
                {l.fix.settings && <a href={l.fix.settings} data-testid={"pre-publish-fix-" + l.id} style={{ color: T.greenText, fontWeight: 700, textDecoration: "none" }}>Open Settings</a>}
                {l.fix.hide && onHide && <button type="button" data-testid={"pre-publish-hide-" + l.id} onClick={() => onHide(l.fix.hide)}
                  style={{ border: 0, background: "none", padding: 0, color: T.greenText, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", fontSize: 13 }}>Hide it on this page</button>}
              </div>
            )}
          </div>
        </div>
      ))}
      {warnings.map(w => (
        <div key={w.id} data-testid={"pre-publish-warning-" + w.id} style={{ display: "flex", gap: 9, alignItems: "flex-start", marginBottom: 11, fontSize: 13, lineHeight: 1.45, color: T.ink }}>
          {mark(T.gold, T.onBrass, "!", "To confirm")}
          <div>{w.text}</div>
        </div>
      ))}
      {check.blocked
        ? <div data-testid="pre-publish-blocked" style={{ ...paneNote, color: T.ink }}>Publish waits until every line above is true. A note to confirm never holds it up.</div>
        : warnings.length > 0 ? <div style={paneNote}>The notes above are yours to confirm; they don't hold up Publish.</div> : null}
    </div>
  );
}
