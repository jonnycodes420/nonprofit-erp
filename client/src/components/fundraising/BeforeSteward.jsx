// client/src/components/fundraising/BeforeSteward.jsx · FIX-63 item 5. DRAFTS FOR GIFTS FROM BEFORE STEWARD.
//
// Under the ready thank-yous (Communications, Acknowledgments, the profile, Home): one collapsed section with how many
// drafts there are for gifts dated before the organization's first day with Steward, what they come to, and one Clear for
// all of them, with Undo. The server splits the list (server/outreach/beforeSteward.js). `children` are the rows as the
// list above draws them; Home, which has no room for them, names each one and opens the person.
import { useState } from "react";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { Figure } from "../Figure";
import { DonorLink } from "../RecordLink";
import { offerUndo } from "../EditHistory";
import { errorMessage } from "../../lib/domainError";
import { displayName } from "../../../../shared/displayName.js";
import SUMS from "../../../../shared/numbers/chosenSums.js";
import { displayDate } from "../../../../shared/displayDate";

// What a list of drafts thanks for: each gift in it, after refunds.
const inDollars = drafts => {
  const c = SUMS.draftsCents(drafts);
  return "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
};
const SHOWN = 50;

export function BeforeSteward({ before, rows, children, startOpen = false, onChanged, onNavigate, donorId = null }) {
  const [open, setOpen] = useState(startOpen);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (!before || !rows.length) return null;
  const whole = rows.length === before.count;   // one person's profile holds part of them, so it offers no Clear for all
  const clear = async () => {
    setBusy(true); setErr("");
    try {
      const r = await apiFetch("/thank-yous/before/clear", { method: "POST" });
      if (onChanged) onChanged();
      if (r.undo) offerUndo({ message: r.sentence, undoAction: async () => { const y = await apiFetch(r.undo.path, { method: "POST" }); if (onChanged) onChanged(); return y; } }, "thank-you");
    } catch (e) { setErr(errorMessage(e, "Those drafts were not cleared.")); }
    setBusy(false);
  };
  return (
    <section data-testid="ty-before" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", gap: 14, alignItems: "baseline", flexWrap: "wrap" }}>
        <button type="button" data-testid="ty-before-toggle" aria-expanded={open} onClick={() => setOpen(x => !x)}
          style={{ background: "none", border: "none", padding: 0, cursor: "pointer", fontFamily: "inherit", fontSize: 13, fontWeight: 700, color: T.ink, textDecoration: "underline", textUnderlineOffset: 2, textAlign: "left" }}>
          {before.label} ({rows.length.toLocaleString("en-US")})
        </button>
        {whole && <button type="button" data-testid="ty-before-clear" disabled={busy} onClick={clear}
          style={{ background: T.white, border: "1px solid " + T.ink, borderRadius: 8, padding: "6px 12px", fontSize: 12.5, fontWeight: 700, color: T.ink, cursor: "pointer", fontFamily: "inherit" }}>
          {busy ? "Clearing…" : `Clear ${rows.length === 1 ? "it" : `all ${rows.length.toLocaleString("en-US")}`}`}</button>}
      </div>
      {open && <div data-testid="ty-before-list">
        <div style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5, marginBottom: 6 }}>
          {`${rows.length === 1 ? "This draft is" : "These drafts are"} for gifts dated before ${before.sinceWords}, the day you started with Steward: `}<Figure variant="inline" kind="money" value={SUMS.draftsCents(rows) / 100} label={before.label} source={{ key: "thanks-before", params: donorId ? { donor: donorId } : {} }} />{" in all. They aren't in the count above. Clear sets them aside; Steward sends nothing."}
        </div>
        <div style={{ background: T.white, border: "1px solid " + T.hair, borderRadius: 12 }}>
          {children || rows.slice(0, SHOWN).map((d, i) => (
            <div key={d.id} data-testid="ty-before-row" style={{ padding: "10px 14px", borderTop: i ? "1px solid " + T.hair : "none", fontSize: 13, color: T.ink2 }}>
              <DonorLink id={d.donorId} onOpen={onNavigate ? () => onNavigate("donors", { selectDonorId: d.donorId }) : undefined}
                style={{ background: "none", border: "none", padding: 0, font: "inherit", fontWeight: 700, color: T.ink, cursor: "pointer" }}>{displayName(d.donorName)}</DonorLink>
              {` · ${inDollars([d])} on ${displayDate(String(d.giftDate || "").slice(0, 10))}`}
            </div>
          ))}
        </div>
        {!children && rows.length > SHOWN && <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 6 }}>{`and ${(rows.length - SHOWN).toLocaleString("en-US")} more, in Communications under Drafts to review`}</div>}
      </div>}
      {err && <div role="alert" style={{ fontSize: 12.5, color: T.ink }}>{err}</div>}
    </section>
  );
}
