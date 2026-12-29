// client/src/components/profile/HowDidItGo.jsx · FIX-33, FIX-242.
//
// Once a meeting's time has passed, the profile asks how it went. When she has written it down, the same place says what
// was saved ("Saved the $500 pledge, your note and the next step."), until she closes it or opens somebody else.
import { T } from "../shared";
import { displayOrgDateShort } from "../../lib/orgDay";

const card = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 12, padding: "14px 18px", display: "flex", gap: 12, alignItems: "center", justifyContent: "space-between" };

export function HowDidItGo({ person, past, said, onSaid, onWrite, isReadOnly }) {
  const due = isReadOnly ? null : (past || []).find(m => !m.loggedAt && m.startsAt && Date.now() - new Date(m.endsAt || m.startsAt).getTime() < 7 * 864e5);
  return <>
    {said && said.person === person && <div role="status" data-testid="dp-meeting-saved" style={{ ...card, fontSize: 14, color: T.ink, lineHeight: 1.5 }}>
      <span>{said.text}</span>
      <button type="button" aria-label="Close" onClick={() => onSaid(null)} style={{ background: "none", border: "none", color: T.ink3, fontSize: 18, cursor: "pointer", padding: "4px 8px" }}>×</button>
    </div>}
    {due && <section data-testid="dp-how-did-it-go" style={{ ...card, flexWrap: "wrap" }}>
      <div style={{ fontSize: 14, fontWeight: 700, color: T.ink }}>How did it go? {due.title}, {displayOrgDateShort(due.date || due.startsAt, new Date())}</div>
      <button type="button" onClick={() => onWrite(due)} style={{ background: T.white, border: "1.5px solid " + T.ink, borderRadius: 9, padding: "8px 14px", color: T.ink, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>Write it down</button>
    </section>}
  </>;
}
