// HelpLine.jsx · FIX-102 item 5. ONE LINE, AND A "?" THAT OPENS THE REST.
//
// A long explanation sat under Home's five and above the donor list on every visit. Its first line stays; the
// paragraph opens under it. The "?" is a button, not a hover title, which a phone can't open: a click, a tap or
// Enter opens and closes it, and Esc closes it.
import { useEffect, useId, useState } from "react";
import { T } from "./shared";

const MARK = { width: 18, height: 18, borderRadius: 99, border: "1px solid " + T.bg3, background: T.white, color: T.ink3, fontSize: 11, fontWeight: 700, lineHeight: 1, display: "inline-flex", alignItems: "center", justifyContent: "center" };

// FIX-108: with style display "block" the "?" follows the line's last word, on whichever row that lands.
export function HelpLine({ line, about, children, testid = "help", style, helpStyle }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  useEffect(() => {
    if (!open) return undefined;
    const key = e => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open]);
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0 4px", ...style }}>
        {line}
        {/* the circle is 18 px; the button around it is a full tap target, pulled in so the line keeps its height */}
        <button type="button" data-testid={testid + "-open"} aria-label={`What is this? ${about}`} aria-expanded={open} aria-controls={id} onClick={() => setOpen(o => !o)}
          style={{ background: "none", border: "none", padding: 13, margin: "-13px -8px", cursor: "pointer", display: "inline-flex", verticalAlign: "middle", fontFamily: "inherit" }}><span aria-hidden="true" style={{ ...MARK, ...(open ? { background: T.bg2, color: T.ink } : {}) }}>?</span></button>
      </div>
      {open && <div id={id} role="note" data-testid={testid + "-text"} style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5, marginTop: 8, maxWidth: 760, ...helpStyle }}>{children}</div>}
    </div>
  );
}
