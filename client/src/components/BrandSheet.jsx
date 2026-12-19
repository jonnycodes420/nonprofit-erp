// BrandSheet.jsx · FIX-68 item 7. WHAT COMES FROM BRAND, AND THE WAY TO CHANGE IT.
//
// A padlock read "you're not allowed". What it meant is "this comes from your Brand,
// so it changes everywhere at once". So a layer from Brand wears a small tag that says
// so, and selecting it shows one sentence and Edit Brand. The button opens the Brand
// screen itself (publicPages/BrandPhotos.jsx, not a copy) over the editor, on the field
// the layer uses, and closing it comes back to the same layer with nothing lost.
import { lazy, Suspense, useEffect, useState } from "react";
import { apiFetch } from "../api";
import { useChanged } from "../lib/changes";
import { T, Modal } from "./shared";
import { retryImport } from "../lib/lazyRetry";
import { errorMessage } from "../lib/domainError";

const BrandPhotos = lazy(() => retryImport(() => import("./publicPages/BrandPhotos")));

const TAG = { flexShrink: 0, fontSize: 10.5, fontWeight: 700, lineHeight: 1, padding: "3px 6px", borderRadius: 999, background: T.bg2, color: T.ink2, whiteSpace: "nowrap" };
export const BrandTag = () => <span data-testid="from-brand" title="It comes from Brand, so a change there shows on every page and email" style={TAG}>From Brand</span>;
export const LawTag = () => <span data-testid="required-by-law" title="Every email to a donor has to carry it" style={{ ...TAG, background: T.gold50 }}>Required by law</span>;

// field: "logo" | "colours" | "reply" | "tax", the part of Brand to open on.
export function EditBrandButton({ field = "logo", onChanged, style }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" data-testid="edit-brand" data-brand-opens={field} onClick={() => setOpen(true)}
        style={{ border: "1px solid " + T.green, background: T.white, color: T.green, borderRadius: 8, padding: "7px 12px", fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", ...style }}>Edit Brand</button>
      {open && <BrandSheet field={field} onChanged={onChanged} onClose={() => setOpen(false)} />}
    </>
  );
}

function BrandSheet({ field, onChanged, onClose }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const load = () => apiFetch("/public-pages/brand").then(setData).catch(e => setErr(errorMessage(e, "Your brand could not be loaded.")));
  useEffect(() => { load(); }, []);
  useChanged(["org"], load);
  // Open on the field, once it is drawn: in view and outlined. Only this dialog scrolls.
  const land = el => {
    const at = el && el.querySelector(`[data-brand-field="${field}"]`);
    if (!at || at.dataset.landed) return;
    at.dataset.landed = "1";
    at.style.outline = `2px solid ${T.gold}`; at.style.outlineOffset = "4px"; at.style.borderRadius = "10px";
    let pane = el; while (pane && !/(auto|scroll)/.test(getComputedStyle(pane).overflowY)) pane = pane.parentElement;
    if (pane) pane.scrollTop += at.getBoundingClientRect().top - pane.getBoundingClientRect().top - 44;   // its label stays in view
    const input = at.querySelector("input:not([type=file]):not([type=color]):not([disabled]),button:not([disabled])");
    if (input) input.focus({ preventScroll: true });
  };
  const changed = d => { setData(d); if (onChanged) onChanged(d); };
  return (
    <Modal title="Brand" subtitle="What you change here changes on every page and email." width={820} onClose={onClose} dialogStyle={{ fontFamily: "'DM Sans',Helvetica,Arial,sans-serif" }}
      footer={<div style={{ display: "flex", justifyContent: "flex-end" }}><button type="button" data-testid="brand-sheet-back" onClick={onClose}
        style={{ border: "none", background: T.greenDk, color: T.white, borderRadius: 8, padding: "9px 16px", fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>Back to the editor</button></div>}>
      <div data-testid="brand-sheet">
        {!data ? <div style={{ fontSize: 13.5, color: T.ink3, padding: "20px 0" }}>{err || "Opening Brand…"}</div> : (
          <Suspense fallback={<div style={{ fontSize: 13.5, color: T.ink3, padding: "20px 0" }}>Opening Brand…</div>}>
            <div ref={land}>
              <BrandPhotos data={data} setData={changed} reload={load} orgName={data.orgName} isAdmin={data.canEdit} isReadOnly={!data.canEdit}
                onNavigate={(tab, o) => window.open(`/app/${tab}${o && o.section ? "?section=" + o.section : ""}`, "_blank", "noopener")} />
            </div>
          </Suspense>
        )}
      </div>
    </Modal>
  );
}
