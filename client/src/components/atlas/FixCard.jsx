// atlas/FixCard.jsx · ATLAS-14 item 2. A PROPOSAL CARD, THEN THE WRITE.
// Every row Atlas would write, before and after, in plain words, and the totals
// that follow. Nothing is written before Approve (POST /atlas/fixes/:id/approve,
// which runs the same route a person's click uses). Undo takes it back the same
// way; undoing a merge somebody has worked on since says what goes where first (FIX-275). A person who can only view never gets this card: the server sends words.
import { T } from "../shared";
import { Figure } from "../Figure";   // a total's "Now" opens the rows behind it, as every figure does

const btn = primary => ({ background: primary ? T.greenDk : T.white, color: primary ? T.onFill : T.ink, border: "1px solid " + (primary ? T.greenLine : T.bg3),
  borderRadius: 10, padding: "6px 14px", minHeight: 36, fontSize: 13.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" });
const cell = { padding: "6px 8px", borderBottom: "1px solid " + T.hair, verticalAlign: "top", fontSize: 13, lineHeight: 1.4, textAlign: "left" };
const HEAD = { proposed: null, approving: "Working on it…", done: "Done.", undoing: "Undoing…", undone: "Undone.", failed: "Nothing was changed.", discarded: "Discarded. Nothing was written." };

function Rows({ rows, testid }) {
  if (!rows || !rows.length) return null;
  return (
    <table data-testid={testid} style={{ width: "100%", borderCollapse: "collapse" }}>
      <thead><tr>{["", "Now", "After"].map(h => <th key={h} style={{ ...cell, fontSize: 11.5, color: T.ink3, fontWeight: 700 }}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i} data-testid={`${testid}-row`}>
        <td style={{ ...cell, fontWeight: 600, color: T.ink }}>{r.label}</td>
        <td style={{ ...cell, color: T.ink2 }}>{r.source && Array.isArray(r.cents)
          ? <Figure value={r.cents[0] / 100} kind="money" variant="cell" label={r.label} source={r.source} why={false}
              definition="Every gift in this fund or campaign over these dates, from the same figure as Finance and Fundraising." />
          : r.before}</td>
        <td style={{ ...cell, color: T.ink }}>{r.after}</td>
      </tr>)}</tbody>
    </table>
  );
}

export default function FixCard({ fix, busy, onApprove, onUndo, onKeep, onDiscard }) {
  if (!fix || !fix.card) return null;
  const c = fix.card, st = fix.state;
  return (
    <section data-testid="atlas-fix" data-state={st} data-kind={fix.kind} style={{ border: "1px solid " + T.greenLine, borderRadius: 12, padding: "12px 14px", display: "flex", flexDirection: "column", gap: 10, background: T.white }}>
      <div style={{ fontSize: 14, fontWeight: 700, color: T.ink }}>{c.title}</div>
      {HEAD[st] && <div data-testid="atlas-fix-head" style={{ fontSize: 13.5, fontWeight: 700, color: T.ink }}>{st === "undone" && fix.sentence ? fix.sentence : HEAD[st]}{st === "failed" && fix.error ? ` ${fix.error}` : ""}</div>}
      {st === "done" && fix.sentence && fix.sentence !== "Done." && <div style={{ fontSize: 13, color: T.ink2 }}>{fix.sentence}</div>}
      <Rows rows={c.rows} testid="atlas-fix-rows" />
      <Rows rows={c.totals} testid="atlas-fix-totals" />
      {(c.stays || []).length > 0 && <details style={{ fontSize: 13, color: T.ink2 }}>
        <summary style={{ cursor: "pointer" }}>{(n => (n === 1 ? "One row stays set aside" : `${n} rows stay set aside`))(c.staysCount || c.stays.length)}{(c.staysCount || 0) > c.stays.length ? "; the receipt lists each one's reason" : ""}</summary>
        <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>{c.stays.map((s, i) => <li key={i}>{s.label}: {s.why}</li>)}</ul>
      </details>}
      {st === "proposed" && <>
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
          <button type="button" data-testid="atlas-fix-discard" disabled={busy} onClick={() => onDiscard(fix.id)} style={btn(false)}>Discard</button>
          <button type="button" data-testid="atlas-fix-approve" disabled={busy} onClick={() => onApprove(fix.id)} style={btn(true)}>Approve</button>
        </div>
        <div style={{ fontSize: 12, color: T.ink3 }}>Nothing is written until you approve. Nothing is sent.</div>
      </>}
      {st === "done" && fix.ask && <div data-testid="atlas-fix-ask" style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13.5, lineHeight: 1.45, color: T.ink }}>
        {fix.ask.map((w, i) => <div key={i}>{w}</div>)}
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
          <button type="button" data-testid="atlas-fix-undo-no" disabled={busy} onClick={() => onKeep(fix.id)} style={btn(false)}>Cancel</button>
          <button type="button" data-testid="atlas-fix-undo-yes" disabled={busy} onClick={() => onUndo(fix.id, true)} style={btn(true)}>Undo merge</button>
        </div>
      </div>}
      {st === "done" && !fix.ask && <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button type="button" data-testid="atlas-fix-undo" disabled={busy} onClick={() => onUndo(fix.id)} style={btn(false)}>Undo</button>
      </div>}
    </section>
  );
}
