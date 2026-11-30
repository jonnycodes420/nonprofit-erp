// GATE-1 · /ops, "Invariant changes" and "Fleet verdicts".
//
// Invariant changes (item 3): every open pull request that edits docs/INVARIANTS.md, with each
// sentence's old words and new. Approve and Decline set `invariants/approved` on that exact commit;
// only Jonathan's own account may press them (the server says why not to anyone else).
// Fleet verdicts (item 4, realtime from 30 Nov): each build the uploaded reports name, newest first,
// with Jarvis's verdict and each <BRIEF>-F<n> check: verified, partly, failed or not walked yet.
import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { useChanged } from "../../lib/changes";

const INK = "#0F1A12", WHITE = "#FFFFFF", CREAM = "#F0EDE6", EMERALD = "#0D5C3A", BRASS = "#C9A84C";
const card = { background: WHITE, borderRadius: 10, padding: "18px 20px", marginBottom: 18, border: "1px solid rgba(15,26,18,0.08)" };
const says = { fontSize: 13, opacity: 0.7, margin: "0 0 12px" };
const cell = { padding: "6px 10px 6px 0", fontSize: 13, verticalAlign: "top", borderTop: `1px solid ${CREAM}` };
const pill = good => ({ display: "inline-block", padding: "1px 8px", borderRadius: 10, fontSize: 12, fontWeight: 600,
  background: good === true ? EMERALD : good === false ? BRASS : CREAM, color: good === true ? WHITE : INK });
const btn = (primary, disabled) => ({ minHeight: 36, padding: "6px 14px", borderRadius: 8, fontSize: 13, fontWeight: 600, fontFamily: "inherit",
  cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.45 : 1,
  background: primary ? EMERALD : WHITE, color: primary ? WHITE : INK, border: primary ? 0 : `1px solid ${INK}40` });
const short = s => (s ? String(s).slice(0, 7) : "none");
const statusWord = s => (!s || !s.state ? "not set" : s.state === "success" ? "approved" : s.state === "failure" ? "declined" : "waiting for you");
const changeWord = { added: "New sentence", changed: "Changed", removed: "Removed", guards: "Guards changed" };
const stateGood = s => (s === "verified" ? true : s === "failed" || s === "partly" ? false : null);

export function InvariantsView({ data, error, busy, onDecide, result }) {
  if (error) return <section style={card} data-testid="ops-invariants"><h2 style={{ fontSize: 17, margin: "0 0 4px" }}>Invariant changes</h2><p style={says}>{error}</p></section>;
  if (!data) return <section style={card} data-testid="ops-invariants"><h2 style={{ fontSize: 17, margin: "0 0 4px" }}>Invariant changes</h2><p style={says}>Loading…</p></section>;
  const prs = data.prs || [];
  return <section style={card} data-testid="ops-invariants">
    <h2 style={{ fontSize: 17, fontWeight: 700, margin: "0 0 4px" }}>Invariant changes</h2>
    <p style={says}>A sentence in docs/INVARIANTS.md changes only when you approve it. A pull request that edits the list can't merge until you do.</p>
    {!data.ok ? <p style={says}>{data.error}</p> : null}
    {data.ok && !prs.length ? <p style={says}>No open pull request changes a sentence.</p> : null}
    {prs.map(pr => <div key={pr.number} style={{ borderTop: `1px solid ${CREAM}`, padding: "10px 0" }}>
      <div style={{ fontSize: 14, margin: "0 0 6px" }}><a href={pr.url} style={{ color: EMERALD, fontWeight: 600 }}>#{pr.number}</a> {pr.title} · {short(pr.sha)}{" "}
        <span style={pill(pr.status.state === "success" ? true : pr.status.state === "failure" ? false : null)}>{statusWord(pr.status)}</span></div>
      <table style={{ borderCollapse: "collapse", width: "100%", marginBottom: 8 }}><tbody>
        {pr.changes.length ? pr.changes.map(c => <tr key={c.id}><td style={{ ...cell, width: 70, fontWeight: 600 }}>{c.id}</td>
          <td style={{ ...cell, width: 110 }}>{changeWord[c.change] || c.change}</td>
          <td style={cell}>{c.old != null ? <div style={{ opacity: 0.7 }}>Was: {c.old}</div> : null}{c.new != null ? <div>Now: {c.new}</div> : null}</td></tr>)
          : <tr><td style={cell}>No sentence's words change (only the page around them).</td></tr>}
      </tbody></table>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <button type="button" disabled={!data.canDecide || busy} title={data.cannotDecide || ""} style={btn(true, !data.canDecide || busy)} onClick={() => onDecide(pr, "approve")}>Approve</button>
        <button type="button" disabled={!data.canDecide || busy} title={data.cannotDecide || ""} style={btn(false, !data.canDecide || busy)} onClick={() => onDecide(pr, "decline")}>Decline</button>
      </div>
    </div>)}
    {prs.length && !data.canDecide && data.cannotDecide ? <p style={{ ...says, margin: "8px 0 0" }}>{data.cannotDecide}</p> : null}
    {result ? <p style={{ fontSize: 13, margin: "8px 0 0" }}>{result}</p> : null}
  </section>;
}

export function InvariantsCard() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const load = useCallback(() => apiFetch("/ops/invariants").then(d => { setData(d); setError(null); })
    .catch(e => setError(e && e.status === 404 ? "This card is for Steward's super-admins." : "The invariant changes could not be read. Try again in a minute.")), []);
  useEffect(() => { load(); const t = setInterval(load, 120000); return () => clearInterval(t); }, [load]);
  // A decision, made here or in another tab, is announced through api.js as "invariant": every open card re-reads.
  useChanged(["invariant"], load);
  const onDecide = async (pr, decision) => {
    setBusy(true); setResult(null);
    try { const r = await apiFetch("/ops/invariants/decide", { method: "POST", body: JSON.stringify({ pr: pr.number, sha: pr.sha, decision }) }); setResult(r.message); }
    catch (e) { setResult((e && e.body && e.body.message) || (e && e.message) || "That did not go through."); }
    finally { setBusy(false); }
  };
  return <InvariantsView data={data} error={error} busy={busy} onDecide={onDecide} result={result} />;
}

export function FleetVerdictsView({ data, error }) {
  const head = <h2 style={{ fontSize: 17, fontWeight: 700, margin: "0 0 4px" }}>Fleet verdicts</h2>;
  if (error) return <section style={card} data-testid="ops-fleet-verdicts">{head}<p style={says}>{error}</p></section>;
  if (!data) return <section style={card} data-testid="ops-fleet-verdicts">{head}<p style={says}>Loading…</p></section>;
  const builds = data.builds || [];
  return <section style={card} data-testid="ops-fleet-verdicts">
    {head}
    <p style={says}>Each build's verdict from the fleet, as soon as its report is imported above. A build is done when every one of its checks is verified on staging.</p>
    {!data.ok ? <p style={says}>{data.error}</p> : null}
    {data.ok && !builds.length ? <p style={says}>No verdict imported yet.</p> : null}
    {builds.map(b => <div key={b.build} style={{ borderTop: `1px solid ${CREAM}`, padding: "8px 0" }}>
      <div style={{ fontSize: 14, margin: "0 0 4px" }}><b>{b.build}</b>{" "}
        <span style={pill(b.done ? true : stateGood(b.state))}>{b.done ? "done" : b.state}</span>
        {b.verdict ? <span style={{ opacity: 0.7 }}> · verdict {b.verdict.verdict}{b.verdict.date ? ` (${b.verdict.date})` : ""}{b.verdict.words ? `: ${b.verdict.words}` : ""}</span> : null}
        {b.error ? <span style={{ opacity: 0.7 }}> · {b.error}</span> : null}</div>
      {b.checks.length ? <table style={{ borderCollapse: "collapse", width: "100%" }}><tbody>
        {b.checks.map(c => <tr key={c.id}><td style={{ ...cell, width: 120, fontWeight: 600 }}>{c.id}</td><td style={cell}>{c.text}</td>
          <td style={{ ...cell, width: 120 }}><span style={pill(stateGood(c.state))}>{c.state}</span></td></tr>)}
      </tbody></table> : null}
    </div>)}
  </section>;
}

export function FleetVerdictsCard() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => apiFetch("/ops/fleet-verdicts").then(d => { setData(d); setError(null); })
    .catch(e => setError(e && e.status === 404 ? "This card is for Steward's super-admins." : "The fleet's verdicts could not be read. Try again in a minute.")), []);
  useEffect(() => { load(); const t = setInterval(load, 120000); return () => clearInterval(t); }, [load]);
  return <FleetVerdictsView data={data} error={error} />;
}
