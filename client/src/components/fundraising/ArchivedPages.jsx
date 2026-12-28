// fundraising/ArchivedPages.jsx · FIX-121 item 4. AN ARCHIVED PAGE CAN BE FOUND WHERE SHE WORKS.
//
// A page gifts had come through is archived, never deleted, and it left Giving pages & forms with nothing there to
// say it exists. Under the cards: "Show archived (3)", then each page with the numbers its card showed (every one
// still opens its rows), See the page (the editor's preview, never the public address) and Bring back as a draft.
// Bringing one back never makes it public: Publish does that, with its own checks (server/give/pages.js).
// The editor's reads and every change to a page are an admin's, so someone else sees the list and its numbers.
import { useState } from "react";
import { T } from "../shared";
import { Figure } from "../Figure";
import { errorMessage } from "../../lib/domainError";

const btn = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "7px 13px", fontSize: 13, fontWeight: 600, color: T.ink, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap", textDecoration: "none" };
const KIND = { volunteer: "Archived volunteer page", membership: "Archived membership page" };

// The numbers the page's card shows: nothing new is added up, and a membership page has none, as on its card.
const numbersOf = p => p.page_kind === "membership" ? []
  : p.page_kind === "volunteer"
    ? [["Sign-ups", "count", p.vol_signups, p.vol_signups_source], ["Shifts filled", "count", p.vol_shifts_filled, p.vol_shifts_filled_source], ["Views", "count", p.vol_views, p.vol_views_source]]
    : [["Raised", "money", p.raised_amount, p.raised_source], ["Gifts", "count", p.gifts_count, p.gifts_source], ["Views", "count", p.views, p.views_source]];

// `rows`: the archived pages (lib/pagePublish.js archivedPages); `onBringBack(page)`: bringBackAsDraft, from the same file.
export function ArchivedPages({ rows, isAdmin = false, isReadOnly = false, onBringBack }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  if (!rows.length) return null;
  const bringBack = async p => {
    if (busy) return;
    setBusy(p.id); setErr("");
    try { await onBringBack(p); }
    catch (e) { setErr(errorMessage(e, "It could not be brought back. Try again.")); }
    setBusy("");
  };
  return (
    <div style={{ marginTop: 18 }}>
      <button type="button" data-testid="pages-show-archived" aria-expanded={open} onClick={() => setOpen(o => !o)} style={btn}>{open ? "Hide archived" : "Show archived"} ({rows.length})</button>
      {open && (
        <div data-testid="pages-archived" style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 16, padding: "18px 22px 6px", boxShadow: T.shadow, marginTop: 12 }}>
          <div style={{ fontSize: 13, color: T.ink3, lineHeight: 1.5, paddingBottom: 14 }}>These pages are closed. Every gift and sign-up that came through one is still counted.</div>
          {err && <div role="alert" style={{ fontSize: 13, color: T.ink, paddingBottom: 12 }}>{err}</div>}
          {rows.map(p => {
            const numbers = numbersOf(p);
            return (
              <div key={p.id} data-testid="archived-page" data-page-id={p.id} data-kind={p.page_kind || "give"}
                style={{ display: "flex", alignItems: "center", gap: "14px 24px", flexWrap: "wrap", borderTop: "1px solid " + T.hair, padding: "16px 0" }}>
                <div style={{ flex: "1 1 260px", minWidth: 0 }}>
                  <div style={{ fontFamily: "var(--font-serif)", fontSize: 17, color: T.ink, lineHeight: 1.25, overflowWrap: "anywhere" }}>{p.title}</div>
                  <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 3 }}>{KIND[p.page_kind] || "Archived giving page"}</div>
                </div>
                {numbers.length > 0 && (
                  <div style={{ display: "flex", flex: "0 1 auto" }}>
                    {numbers.map(([label, kind, value, source]) => (
                      <div key={label} style={{ minWidth: 68, paddingRight: 12 }}>
                        <div style={{ fontSize: 17, fontWeight: 600, color: T.ink, whiteSpace: "nowrap" }}>
                          <Figure variant="inline" kind={kind} value={Number(value || 0)} label={`${label} · ${p.title}`} source={source} />
                        </div>
                        <div style={{ fontSize: 11.5, color: T.ink3, whiteSpace: "nowrap" }}>{label}</div>
                      </div>
                    ))}
                  </div>
                )}
                {isAdmin && (
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <a data-testid="archived-see" href={`/portal-editor?page=${encodeURIComponent(p.id)}&preview=1&back=${encodeURIComponent("/app/fundraising?fr=pages")}`} style={btn}>See the page</a>
                    {!isReadOnly && <button type="button" data-testid="archived-bring-back" disabled={!!busy} title={busy ? "Bringing it back" : undefined} onClick={() => bringBack(p)} style={btn}>Bring back as a draft</button>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
