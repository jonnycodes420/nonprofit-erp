// ONBOARD-6 · /ops → Onboarding, the "January 1" card above the board. Draws GET /ops/january: one row per org with a
// charge or a statement run due in January, six dots (charge, statements, data, thank-yous, mail, people), and when the
// checks last ran. A dot opens its line and the rows behind it. Recheck runs every check now (POST /ops/january/recheck).
// Internal: the customer never sees this card. Four colours only: emerald is right, brass is wrong (filled) or to look
// at (ring), an ink ring is nothing due.
import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../../api";

const INK = "#0F1A12", WHITE = "#FFFFFF", CREAM = "#F0EDE6", EMERALD = "#0D5C3A", BRASS = "#C9A84C";
const KEYS = [["charge", "Charge"], ["statements", "Statements"], ["data", "Data"], ["thanks", "Thank-yous"], ["mail", "Mail"], ["people", "People"]];
const STATE_WORDS = { green: "Right", amber: "Look at this", red: "Will go wrong", none: "Nothing due" };
const card = { background: WHITE, borderRadius: 12, padding: "18px 20px", marginBottom: 16, border: `1px solid ${INK}14` };
const says = { fontSize: 13, opacity: 0.72, margin: "0 0 10px" };
const cell = { padding: "10px 12px 10px 0", fontSize: 13.5, verticalAlign: "top", borderTop: `1px solid ${CREAM}` };
const usd = c => (c == null ? "" : `$${(Number(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayWords = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || "")); return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}` : ""; };
const when = v => (v ? new Date(v).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }) + " ET" : "never");

function Dot({ state, label, open, onClick }) {
  const filled = state === "green" ? EMERALD : state === "red" ? BRASS : "transparent";
  const ring = state === "green" ? EMERALD : state === "none" ? `${INK}55` : BRASS;
  return <button type="button" onClick={onClick} aria-pressed={open} aria-label={`${label}: ${STATE_WORDS[state] || state}`} title={`${label}: ${STATE_WORDS[state] || state}`}
    data-jan-dot={label} data-state={state}
    style={{ width: 22, height: 22, borderRadius: "50%", border: `2.5px solid ${ring}`, background: filled, cursor: "pointer", padding: 0, outline: open ? `2px solid ${INK}` : "none", outlineOffset: 2 }} />;
}

function Rows({ c }) {
  if (!c.rows || !c.rows.length) return null;
  return <div style={{ overflowX: "auto" }}>
    <table style={{ borderCollapse: "collapse", width: "100%", marginTop: 6 }} data-jan-rows={c.key}>
      <tbody>{c.rows.map((r, i) => <tr key={`${r.id}:${i}`} data-jan-row={r.id}>
        <td style={{ ...cell, fontWeight: 600 }}>{r.name}</td>
        <td style={cell}>{dayWords(r.date)}</td>
        <td style={{ ...cell, textAlign: "right" }}>{usd(r.cents)}</td>
        <td style={cell}>{r.detail || ""}</td>
      </tr>)}</tbody>
    </table>
    {c.total > c.rows.length ? <p style={{ ...says, marginTop: 6 }}>The first {c.rows.length.toLocaleString("en-US")} of {c.total.toLocaleString("en-US")}.</p> : null}
  </div>;
}

export default function JanuaryCard() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(null);   // "orgId:key"
  const load = useCallback(() => apiFetch("/ops/january").then(setData).catch(() => setErr("The January 1 checks could not be read.")), []);
  useEffect(() => { load(); }, [load]);
  const recheck = async () => {
    setBusy(true); setErr(null);
    try { const d = await apiFetch("/ops/january/recheck", { method: "POST", body: "{}" }); setData(prev => ({ ...(prev || {}), run: d.run })); }
    catch (e) { setErr((e && e.message) || "The checks did not run. Try again in a minute."); }
    setBusy(false);
  };
  const run = data && data.run;
  return <section style={card} data-testid="ops-january">
    <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
      <h2 style={{ fontSize: 18, margin: 0 }}>January 1</h2>
      <span style={{ fontSize: 13, opacity: 0.75 }} data-jan-ran="1">Last run {when(run && run.ranAt)}{run && run.kind === "recheck" && run.by ? ` (Recheck by ${run.by})` : run ? " (the 6 AM run)" : ""}</span>
      <button type="button" onClick={recheck} disabled={busy} data-jan-recheck="1"
        style={{ marginLeft: "auto", fontSize: 13, fontWeight: 700, padding: "7px 14px", borderRadius: 8, border: 0, background: EMERALD, color: WHITE, cursor: "pointer", fontFamily: "inherit", minHeight: 34 }}>{busy ? "Checking…" : "Recheck"}</button>
    </div>
    <p style={{ ...says, marginTop: 8 }}>{data ? data.sentence : "Loading…"} Emerald is right, a filled brass dot will go wrong, a brass ring is worth a look, an ink ring has nothing due. Press a dot for its line and rows.</p>
    {err ? <p style={{ ...says, opacity: 1 }}>{err}</p> : null}
    {run && run.stripeRead === false ? <p style={{ ...says, opacity: 1 }}>{run.stripeError}</p> : null}
    {!run ? <p style={says}>The checks have not run yet. Press Recheck.</p> : !run.orgs.length ? <p style={says}>No org has a charge or a statement run due in January.</p> :
      <table style={{ borderCollapse: "collapse", width: "100%" }}>
        <thead><tr>{["Org", ...KEYS.map(k => k[1])].map(h => <th key={h} style={{ textAlign: "left", fontSize: 12, fontWeight: 600, opacity: 0.65, padding: "0 12px 8px 0" }}>{h}</th>)}</tr></thead>
        <tbody>{run.orgs.flatMap(o => {
          const at = open && open.startsWith(o.orgId + ":") ? open.slice(o.orgId.length + 1) : null, c = at && o.checks[at];
          return [<tr key={o.orgId} data-jan-org={o.orgId} data-state={o.state}>
            <td style={{ ...cell, fontWeight: 700 }}>{o.name}</td>
            {KEYS.map(([k, label]) => <td key={k} style={cell}><Dot state={o.checks[k].state} label={label} open={at === k} onClick={() => setOpen(v => (v === `${o.orgId}:${k}` ? null : `${o.orgId}:${k}`))} /></td>)}
          </tr>,
          c ? <tr key={o.orgId + ":open"}><td colSpan={7} style={{ padding: 0 }}>
            <div style={{ background: CREAM, borderRadius: 10, padding: "12px 16px", margin: "4px 0 10px" }} data-jan-open={`${o.orgId}:${at}`}>
              <div style={{ fontSize: 14 }}><b>{KEYS.find(k => k[0] === at)[1]}: {STATE_WORDS[c.state]}.</b> <span data-jan-line="1">{c.line}</span></div>
              <Rows c={c} />
            </div>
          </td></tr> : null];
        })}</tbody>
      </table>}
  </section>;
}
