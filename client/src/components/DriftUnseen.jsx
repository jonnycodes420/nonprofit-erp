// components/DriftUnseen.jsx · FIX-280. Who Drift can't judge, because a company their gifts come through can't be read
// (server/core/missedStep.js unseenLines). On Donors, the count opens their names here; on Home it opens Drift.
import { useState } from "react";
import { T } from "./shared";
import { DonorLink } from "./RecordLink";
import { SeeConnection } from "./SeeConnection";

const PLAIN = { background: "none", border: "none", padding: 0, font: "inherit", color: "inherit", cursor: "pointer" };

export function DriftUnseen({ lines, isAdmin, onNavigate, onOpen, onPerson }) {
  const [open, setOpen] = useState(null);
  return (lines || []).map(l => (
    <div key={l.words.join("")} data-testid="drift-unseen" style={{ fontSize: 13, lineHeight: 1.5, color: T.ink2, borderLeft: "3px solid " + T.gold, paddingLeft: 10, margin: "8px 0" }}>
      {l.words[0]}
      <button type="button" data-testid="drift-unseen-count" aria-expanded={onOpen ? undefined : open === l} onClick={() => (onOpen ? onOpen() : setOpen(open === l ? null : l))}
        style={{ ...PLAIN, fontWeight: 700, textDecoration: "underline dotted", textUnderlineOffset: 3 }}>{l.words[1]}</button>
      {l.words[2]} <SeeConnection isAdmin={isAdmin} onNavigate={onNavigate} />
      {!onOpen && open === l && <div data-testid="drift-unseen-people" style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", marginTop: 6 }}>
        {l.people.map(p => <DonorLink key={p.donorId} id={p.donorId} onOpen={() => onPerson && onPerson(p.donorId)} style={{ ...PLAIN, color: T.ink, fontWeight: 700 }}>{p.donorName}</DonorLink>)}
      </div>}
    </div>));
}
