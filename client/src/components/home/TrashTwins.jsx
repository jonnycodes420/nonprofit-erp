// home/TrashTwins.jsx · FIX-93. The people an online gift made whose email is on somebody in the Trash, on Home. Most days
// there is none, and this never loads (homeWeek.jsx). The rows ride on GET /home/cards (server/donors/trashTwin.js).
import { useState } from "react";
import { T } from "../shared";
import { RecordLink } from "../RecordLink";
import { donorHref } from "../../lib/appUrls";
import { TrashTwin } from "../profile/TrashTwin";

export default function TrashTwins({ rows: now, isAdmin, isReadOnly, onHold }) {
  const [held, setHeld] = useState(null);   // the one she is merging, whose question the restore just settled
  const rows = held && !now.some(r => r.donorId === held.donorId) ? [held, ...now] : now;
  const hold = r => on => { setHeld(on ? r : null); onHold(on); };
  return (
    <div data-testid="home-trash-twins">
      {rows.slice(0, 3).map(r => <TrashTwin key={r.donorId} twin={r} person={{ id: r.donorId, name: r.name }} isAdmin={isAdmin} isReadOnly={isReadOnly} onHold={hold(r)}
        lead={<><RecordLink to={donorHref(r.donorId)} data-record-link="donor" title="Open their page"><strong>{r.name}</strong></RecordLink>{" gave online. "}</>} />)}
      {rows.length > 3 && <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 8 }}>{(rows.length - 3).toLocaleString("en-US")} more like this. Each one's page asks the same.</div>}
    </div>);
}
