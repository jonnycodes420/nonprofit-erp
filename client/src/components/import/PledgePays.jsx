// import/PledgePays.jsx · FIX-269. THE OPEN PLEDGES A FILE'S GIFTS PAY, before the import and after it.
import { useState } from "react";
import { T } from "../shared";

const small = { fontSize: 12, color: T.ink3, lineHeight: 1.5 };
const linkBtn = { background: "none", border: "none", padding: 0, color: T.greenText, textDecoration: "underline", cursor: "pointer", fontSize: 12, fontFamily: "inherit" };

export function PledgesPaid({ sentence, rows }) {
  const [open, setOpen] = useState(false), n = (rows || []).length;
  return <>{sentence} {n > 0 && <button type="button" aria-expanded={open} data-testid="pledges-paid-see" style={linkBtn} onClick={() => setOpen(!open)}>{open ? "Hide" : n === 1 ? "See it" : "See them"}</button>}
    {open && <div data-testid="pledges-paid-rows" style={{ marginTop: 2 }}>{rows.slice(0, 50).map((r, i) => <div key={i}>{r.sentence}.</div>)}{n > 50 && <div>And more.</div>}</div>}</>;
}

// The boxes before the import: what pays is ticked, what was given before the pledge is offered and isn't. The workbook asks with the same two.
export function PledgePays({ p, onCount, style }) {
  const [open, setOpen] = useState({});
  const group = (id, x, key) => x.count > 0 && (
    <div data-testid={`sheet-pledges-${id}`} style={id === "near" ? { borderLeft: `2px solid ${T.gold500}`, paddingLeft: 10, marginTop: 8 } : undefined}>
      <div>{x.sentence} <button type="button" aria-expanded={!!open[id]} data-testid={`sheet-pledges-${id}-see`} style={linkBtn} onClick={() => setOpen(o => ({ ...o, [id]: !o[id] }))}>{open[id] ? "Hide" : x.count === 1 ? "See it" : "See them"}</button></div>
      {open[id] && <div data-testid={`sheet-pledges-${id}-rows`} style={{ margin: "2px 0 4px" }}>{x.rows.slice(0, 50).map(r => <div key={r.rowId}>{r.sentence}.</div>)}{x.rows.length > 50 && <div>And {(x.rows.length - 50).toLocaleString("en-US")} more.</div>}</div>}
      <label style={{ display: "inline-flex", gap: 8, alignItems: "center", marginTop: 4, cursor: "pointer" }}>
        <input type="checkbox" data-testid={`sheet-pledges-${id}-count`} checked={!!x.on} style={{ accentColor: T.greenDk }} onChange={e => onCount({ [key]: e.target.checked })} />
        {`Count ${x.count === 1 ? "it" : "them"} toward the ${x.pledges === 1 ? "pledge" : "pledges"}`}</label>
    </div>);
  return <div data-testid="sheet-pledges" style={{ ...small, color: T.ink, margin: "-2px 0 8px 32px", ...style }}>{group("pays", p.pays, "payPledges")}{group("near", p.near, "payOlderPledges")}</div>;
}
