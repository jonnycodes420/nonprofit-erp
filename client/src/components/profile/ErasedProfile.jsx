// components/profile/ErasedProfile.jsx · SAFE-7 items 2 and 6. AN ERASED RECORD SHOWS THE ERASURE, NOT THE CONTROLS.
//
// Fleet (Dec 12 to 13): on an erased person's profile "nearly every control is live: Draft the note, Send a payment
// link, Draft outreach, Add email or phone, Add to a journey, Record a pledge, Log a touch, Add a task, Start a
// journey, Book a visit, and Brief me", Next move suggested writing to them, and Automatic emails offered "Always
// include". Disabling those one at a time is how three of them got disabled and the rest did not.
//
// ONE FLAG: DonorProfile renders this, and nothing else, when the record is erased (donor.erasedAt). There is no
// button here to forget: back to the list, the erasure notice, and the one line about the money the books keep.
// No figure. The server refuses every write to the record anyway (middleware/erasedGuard.js); this is the screen
// saying so first. The rail stays, on its contrasting ground (CLAUDE.md: no build removes it). Donors.jsx's DonorProfile
// door renders this before the profile's code loads, so no hook of the full profile runs for an erased record.
import { T } from "../shared";
import { ErasedBanner } from "./ErasedBanner";
import { ERASED_LABEL } from "../../../../shared/erasedLabel";

// The rail's ground and label, as ProfileRail.jsx draws them. Not imported from there: this chunk loads alone
// (Donors.jsx), and ProfileRail would pull the whole profile's code into it.
const RAIL = { bg: T.railGreen, text: `var(--rail-text,${T.inkInverse})` };
const LABEL = { margin: "0 0 8px", fontSize: 12.5, fontWeight: 700, fontVariantCaps: "small-caps", letterSpacing: "0.04em", color: T.gold500, lineHeight: 1.3 };
const Section = ({ title, testid, children }) => <section data-testid={testid} style={{ padding: "0 0 16px" }}><h4 style={LABEL}>{title}</h4>{children}</section>;

// The same sentences the server says (server/erasure/erased.js GIFTS_KEPT, NEVER_INCLUDED).
export const GIFTS_KEPT = "Their gifts stay on your books, on Finance's erased line, and in no total.";
export const NEVER_INCLUDED = "Never included: this person was erased.";

export function ErasedProfile({ donor, onClose }) {
  return (
    <div className="fade-in page-takeover dp3-frame" data-testid="donor-profile" data-erased="1" style={{ position: "relative", background: T.bg, display: "flex", flexDirection: "column" }}>
      <div className="donor-profile-body dp2-body takeover-band" data-rail-ground={RAIL.bg} style={{"--band":RAIL.bg, flex: 1, display: "grid", gridTemplateColumns: "minmax(0,1fr) var(--rail-w,360px)", backgroundImage: `linear-gradient(to right, ${T.bg} calc(100% - var(--rail-w,360px)), ${RAIL.bg} calc(100% - var(--rail-w,360px)))` }}>
        <div data-testid="dp-main-column" className="dp3-main" style={{ background: T.bg, minWidth: 0, display: "flex", flexDirection: "column" }}>
          <div data-testid="dp-band" className="dp3-band" style={{ background: T.white, padding: "16px var(--dp-gutter,40px) 20px" }}>
            {onClose && <button onClick={onClose} className="dph-back" aria-label="Back to donors" style={{ background: "none", border: "none", padding: "1px 0", color: T.ink3, fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit", minHeight: 22 }}>← Donors</button>}
            <h1 data-testid="dp-name" style={{ margin: "10px 0 0", fontSize: 26, fontWeight: 700, color: T.ink, letterSpacing: "-0.01em" }}>{ERASED_LABEL}</h1>
            <ErasedBanner donor={donor}/>
          </div>
        </div>
        <div data-testid="dp-right-rail" className="dp-rail-sticky dp3-rail" aria-label="About this person" style={{ minHeight: "calc(100vh - 52px)", boxSizing: "border-box", padding: "24px 22px 48px", display: "flex", flexDirection: "column", background: RAIL.bg, color: RAIL.text, borderLeft: "1px solid " + RAIL.bg }}>
          <Section title="Their gifts" testid="dp-erased-gifts">
            <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5, color: RAIL.text }}>{GIFTS_KEPT}</p>
          </Section>
          <Section title="Automatic emails" testid="dp-erased-auto-email">
            <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5, color: RAIL.text }}>{NEVER_INCLUDED}</p>
          </Section>
        </div>
      </div>
    </div>
  );
}
