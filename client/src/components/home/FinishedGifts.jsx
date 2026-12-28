// home/FinishedGifts.jsx · FIX-108. HOW MANY OF THE LAST 30 DAYS' GIFTS ARE FINISHED, AND THE NEXT STEP FOR EACH THAT ISN'T.
//
// Under This week's five and above the tabbed panel. Every number and every word but the foot's comes from the server
// (shared/numbers/finishedGifts.js, GET /home/cards `finished`): the headline and its line as pieces, the "?", and up to five
// gifts to finish, each with its reason and its one step. The steps:
//   letter    opens the letter over Home (FIX-103's window)
//   receipt   POST /gifts/:id/receipt with send:false, the profile's own call. It is made and never sent; she sends it from
//             their page
//   books     Finance's Post to the books, open at the gift's deposit
//   gift      the gift on their page
// Nothing here reaches a donor. A made receipt, a posting, a thank-you or an Undo re-reads /home/cards (useRailReads), so the
// headline, the bar and the rows move together.
import { useState } from "react";
import { T } from "../shared";
import { Figure } from "../Figure";
import { HelpLine } from "../HelpLine";
import { DonorLink } from "../RecordLink";
import { apiFetch } from "../../api";
import { errorMessage } from "../../lib/domainError";
import { ROLE_DEFAULT_HIDDEN } from "../../lib/navGroups";
import { fmtFull } from "../../lib/money";

const EDGE = "1px solid " + T.bg3;
const BTN = { background: T.white, color: T.ink, border: EDGE, borderRadius: 8, padding: "10px 16px", fontFamily: "inherit", fontWeight: 600, fontSize: 14, minHeight: 44, cursor: "pointer" };
const LNK = { background: "none", border: "none", padding: 0, color: T.greenText, font: "inherit", fontWeight: 600, textDecoration: "underline", textUnderlineOffset: 3, cursor: "pointer" };
const NAME = { background: "none", border: "none", padding: 0, fontFamily: "inherit", fontSize: 15, color: T.ink, fontWeight: 600, cursor: "pointer", textAlign: "left", textDecoration: "none" };
const OPEN = { kind: "gift", label: "Open the gift" };

// A line of pieces: words, or a number that opens its gifts.
const Pieces = ({ of, bold }) => of.map((p, i) => {
  if (!p.source) return <span key={i}>{p.text}</span>;
  const f = <Figure variant="inline" value={p.value} label={p.label} source={p.source} figureKey={"home-finished-" + p.name} why={false} />;
  return bold ? <b key={i} style={{ color: T.ink }}>{f}</b> : <span key={i}>{f}</span>;
});

function Row({ g, isReadOnly, role, onNavigate, openProfile }) {
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState("");   // why the receipt wasn't made, in the server's words
  const noFinance = (ROLE_DEFAULT_HIDDEN[role] || []).includes("finance");
  // Read only is a lapsed subscription (isReadOnly) or a person with the Viewer role: both see the gift and no other button.
  const step = isReadOnly || role === "viewer" || refused || (g.step.kind === "books" && noFinance) ? OPEN : g.step;
  const press = async () => {
    if (step.kind === "letter") return window.dispatchEvent(new CustomEvent("steward:read-thank-you", { detail: { draftId: step.draftId } }));
    if (step.kind === "books") return onNavigate("finance", { subtab: "overview", deposit: step.deposit });
    if (step.kind === "gift") return onNavigate("donors", { selectDonorId: g.donorId, anchor: "gift-" + g.id });
    if (busy) return undefined;
    setBusy(true);
    try {
      await apiFetch(`/gifts/${encodeURIComponent(g.id)}/receipt`, { method: "POST", body: JSON.stringify({ send: false }) });
      import("../gifts/SavedGift").then(m => m.sayReceiptMade({ name: g.name, donorId: g.donorId, giftId: g.id })).catch(() => {});
    } catch (e) { setRefused((e && (e.sentence || e.message)) || errorMessage(e, "The receipt was not made.")); }
    setBusy(false);
    return undefined;
  };
  return (
    <div className="fin-row" data-testid="finished-row" data-gift={g.id} style={{ display: "grid", padding: "14px 20px", borderTop: "1px solid " + T.hair }}>
      <div className="fin-name" style={{ minWidth: 0 }}><DonorLink id={g.donorId} onOpen={() => openProfile(g.donorId)} className="attn-donor-name" style={NAME}>{g.name}</DonorLink></div>
      <div className="fin-why" data-testid="finished-why" role={refused ? "alert" : undefined} style={{ fontSize: 14, lineHeight: 1.45, color: T.ink2 }}>{refused || g.reason}</div>
      <div className="fin-fig" style={{ fontWeight: 600, fontSize: 15, color: T.ink, fontVariantNumeric: "tabular-nums", textAlign: "right" }}><Figure variant="inline" kind="money" whole={Number.isInteger(g.amount)} value={g.amount} label={`${g.name}: the gift`} source={{ key: "one-gift", params: { id: g.id } }} figureKey="home-finished-row" why={false} /></div>
      <button type="button" className="fin-btn" data-testid="finished-step" data-step={step.kind} aria-label={`${step.label}: ${g.name}, ${fmtFull(g.amount)}`} disabled={busy} onClick={press} style={{ ...BTN, opacity: busy ? 0.6 : 1 }}>{busy ? "Making…" : step.label}</button>
    </div>
  );
}

export default function FinishedGifts({ finished: f, toConfirm = 0, isReadOnly, role, onNavigate, openProfile }) {
  const more = f.toFinish > f.rows.length, foot = more || f.older > 0 || toConfirm > 0;
  const pct = f.total ? 100 * f.finished / f.total : 0;
  return (
    <section aria-label="Finished gifts" data-testid="home-finished" className="home-card" style={{ padding: 0, overflow: "hidden" }}>
      <div style={{ padding: "18px 20px 16px" }}>
        <h2 data-testid="finished-head" style={{ margin: 0, fontFamily: "var(--font-serif)", fontSize: 26, fontWeight: 400, lineHeight: 1.25, color: T.ink }}><Pieces of={f.headline} /></h2>
        {f.total > 0
          ? <>
            <div aria-hidden="true" data-testid="finished-bar" style={{ height: 6, borderRadius: 3, background: T.bg2, overflow: "hidden", margin: "12px 0" }}><span style={{ display: "block", height: "100%", width: pct + "%", minWidth: pct ? 6 : 0, background: T.greenDk }} /></div>
            <HelpLine testid="finished-help" about="What finished means" style={{ display: "block", fontSize: 14, color: T.ink2, lineHeight: 1.45 }}
              line={<span data-testid="finished-line"><Pieces of={f.line} bold /></span>}>{f.definition}</HelpLine>
          </>
          : <p data-testid="finished-line" style={{ margin: "6px 0 0", fontSize: 14, color: T.ink2, lineHeight: 1.45 }}><Pieces of={f.line} /></p>}
      </div>
      {f.rows.map(g => <Row key={g.id} g={g} isReadOnly={isReadOnly} role={role} onNavigate={onNavigate} openProfile={openProfile} />)}
      {foot && <div data-testid="finished-foot" style={{ display: "flex", flexWrap: "wrap", gap: "8px 20px", padding: "14px 20px", borderTop: "1px solid " + T.hair, fontSize: 14, color: T.ink2 }}>
        {more && <span style={LNK}><Figure variant="inline" value={f.toFinish} words={`See all ${f.toFinish.toLocaleString("en-US")}`} label="Gifts to finish" source={f.toFinishSource} figureKey="home-finished-all" why={false} /></span>}
        {f.older > 0 && <span data-testid="finished-older"><b style={{ color: T.ink }}>{f.older.toLocaleString("en-US")}</b> {f.older === 1 ? "older gift still needs a thank-you." : "older gifts still need a thank-you."} <span style={LNK}><Figure variant="inline" value={f.older} words="See them" label="Older gifts waiting for a thank-you" source={f.olderSource} figureKey="home-finished-older" why={false} /></span></span>}
        {toConfirm > 0 && <span data-testid="finished-confirm"><b style={{ color: T.ink }}>{toConfirm.toLocaleString("en-US")}</b> more to confirm. <button type="button" style={LNK} onClick={() => onNavigate("fundraising", { frSection: "toconfirm" })}>Review</button></span>}
      </div>}
    </section>
  );
}
