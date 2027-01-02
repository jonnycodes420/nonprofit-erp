// client/src/components/merge/KeptHeads.jsx · FLOWS-2 item 4.
// The compare screen's two sides, named for what happens to them: "Kept" and
// "Merged in". Two records with one name (the usual duplicate) were two
// identical headings, so nobody could tell which one stays. Under each name:
// how to reach them, the day it was added and its lifetime giving. FIX-192: it
// was the record's code, which nobody at the organization has ever seen.
import { T } from "../shared";
import { displayOrgDate } from "../../lib/orgDay";

const fmtMoney = c => "$" + (Number(c || 0) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const reachedAt = r => [r.email, r.phone].filter(Boolean).join(" · ")
  || [r.address, r.address2, r.city, r.state].filter(Boolean).join(", ") || "No email, phone or address";

function Side({ word, rec, lifetimeCents, testid }) {
  return (
    <div data-testid={testid} style={{ flex: "1 1 200px", minWidth: 0, background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "8px 10px" }}>
      <div style={{ fontSize: 11, fontWeight: 800, color: T.ink3 }}>{word}</div>
      <div style={{ fontSize: 14, fontWeight: 700, color: T.ink, overflowWrap: "anywhere" }}>{rec.shown || rec.name || "No name"}</div>
      <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5 }}>
        <div data-testid={testid + "-reach"} style={{ overflowWrap: "anywhere" }}>{reachedAt(rec)}</div>
        {"Added "}{rec.created_at ? displayOrgDate(rec.created_at) : "on a day not on file"}
        {" · lifetime "}{fmtMoney(lifetimeCents)}
      </div>
    </div>
  );
}

// The two headings, laid out over the two columns of choices below them.
export function KeptHeads({ kept, other, lifetimeCents }) {
  return (
    <div data-testid="merge-heads" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
      <Side word="Kept" rec={kept} lifetimeCents={lifetimeCents[kept.id]} testid="merge-kept" />
      <Side word="Merged in" rec={other} lifetimeCents={lifetimeCents[other.id]} testid="merge-other" />
    </div>
  );
}

// Which record goes into which, by the headings above it, and the name that is kept.
export const keptSentence = keptName =>
  `The record under Merged in is folded into the one under Kept, which will be called ${keptName}.`;

export default KeptHeads;
