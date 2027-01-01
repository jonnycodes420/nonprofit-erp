// STAGE-1 · /ops, "Ship to customers". Every merge goes to staging first and is
// walked there; prod moves only when a super-admin presses Ship here. Reads
// GET /ops/ship (every 2 minutes, every 20 s while a ship runs). The confirm
// names the builds going out; the server re-checks everything before it ships.
// SHIP-2: the fleet's newest verdict on staging's commit, and a typed reason
// before shipping a commit the fleet hasn't walked or has failed.
import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../../api";

const INK = "#0F1A12", WHITE = "#FFFFFF", CREAM = "#F0EDE6", EMERALD = "#0D5C3A", BRASS = "#C9A84C";
const card = { background: WHITE, borderRadius: 10, padding: "18px 20px", marginBottom: 18, border: "1px solid rgba(15,26,18,0.08)" };
const says = { fontSize: 13, opacity: 0.7, margin: "0 0 12px" };
const cell = { padding: "6px 10px 6px 0", fontSize: 13, verticalAlign: "top", borderTop: `1px solid ${CREAM}` };
const pill = good => ({ display: "inline-block", padding: "1px 8px", borderRadius: 10, fontSize: 12, fontWeight: 600,
  background: good === true ? EMERALD : good === false ? BRASS : CREAM, color: good === true ? WHITE : INK });
const btn = (primary, disabled) => ({ minHeight: 40, padding: "8px 16px", borderRadius: 8, fontSize: 14, fontWeight: 600, fontFamily: "inherit",
  cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.45 : 1,
  background: primary ? EMERALD : WHITE, color: primary ? WHITE : INK, border: primary ? 0 : `1px solid ${INK}40` });
const short = s => (s ? String(s).slice(0, 7) : "none");
const walkWord = w => (!w || !w.state ? "not walked" : w.state === "success" ? "passed" : w.state === "pending" ? "walking" : w.state === "error" ? "not walked" : "failed");
const walkGood = w => (!w || !w.state || w.state === "pending" || w.state === "error" ? null : w.state === "success");
const atlasWord = a => (!a || !a.state ? "not checked" : a.state === "success" ? "agree with the app" : a.state === "pending" ? "not judged yet" : a.state === "error" ? "not judged" : "wrong answer");   // ATLAS-28
const atlasGood = a => (a && a.state === "success" ? true : a && a.state === "failure" ? false : null);
const runWord = r => (!r ? "none yet" : r.status !== "completed" ? "running" : r.conclusion === "success" ? "live, smoke passed" : r.conclusion || "stopped");

// GATE-1 item 4: what the fleet has not verified yet, by its check ID.
const stateWord = { "not walked yet": "not walked yet", failed: "failed", partly: "partly", "no checks": "no fleet checks", unknown: "could not be read" };

// SHIP-2: the fleet's newest verdict on staging's commit, posted by the fleet or imported here.
const verdictGood = v => (!v ? null : v.verdict === "PASS" ? true : false);
const timeWords = iso => { try { return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }) + " ET"; } catch { return iso; } };
const REASON_MIN = 10;

function FleetVerdict({ v, commit }) {
  const [report, setReport] = useState(null);   // null | "loading" | { report } | { error }
  const open = () => { setReport("loading"); apiFetch(`/ops/walk-results/${encodeURIComponent(v.id)}`).then(setReport).catch(() => setReport({ error: "The report could not be read." })); };
  if (!v) return <span data-testid="ship-fleet-none"><span style={pill(null)}>Not walked yet</span> <span style={{ opacity: 0.7 }}>The fleet has posted no verdict on {short(commit)}.</span></span>;
  return <div data-testid="ship-fleet-verdict">
    <span style={pill(verdictGood(v))}>{v.verdict}</span> {v.counts.pass} pass · {v.counts.partly} partly · {v.counts.fail} fail
    <span style={{ opacity: 0.7 }}> · posted {timeWords(v.postedAt)} by {v.by}</span>{" "}
    <button type="button" data-testid="ship-fleet-report" onClick={report && report !== "loading" ? () => setReport(null) : open}
      style={{ background: "none", border: 0, padding: 0, color: EMERALD, textDecoration: "underline", cursor: "pointer", font: "inherit" }}>
      {report && report !== "loading" ? "Hide the report" : "Read the full report"}</button>
    {v.topFails && v.topFails.length ? <ol style={{ margin: "6px 0 0", paddingLeft: 18 }}>
      {v.topFails.map((f, i) => <li key={i} style={{ margin: "2px 0" }}><b>{f.id}</b> {f.verdict === "PARTLY" ? "(partly) " : ""}{f.words}</li>)}
    </ol> : null}
    {v.failCount > v.topFails.length ? <div style={{ opacity: 0.7 }}>and {v.failCount - v.topFails.length} more in the report</div> : null}
    {report === "loading" ? <p style={says}>Reading…</p> : report && report.error ? <p style={says}>{report.error}</p>
      : report ? <pre style={{ whiteSpace: "pre-wrap", background: CREAM, borderRadius: 6, padding: "8px 10px", margin: "8px 0 0", fontSize: 12, maxHeight: 360, overflow: "auto" }}>{report.report}</pre> : null}
  </div>;
}

export function ShipView({ data, error, busy, onShip, onRollback, result }) {
  const [confirm, setConfirm] = useState(null);   // "ship" | "rollback"
  const [unverifiedOk, setUnverifiedOk] = useState(false);
  const [reason, setReason] = useState("");
  if (error) return <section style={card} data-testid="ops-ship"><h2 style={{ fontSize: 17, margin: "0 0 4px" }}>Ship to customers</h2><p style={says}>{error}</p></section>;
  if (!data) return <section style={card} data-testid="ops-ship"><h2 style={{ fontSize: 17, margin: "0 0 4px" }}>Ship to customers</h2><p style={says}>Loading…</p></section>;
  const st = data.staging || {};
  const builds = data.pending || [];
  const split = data.split || null, prod = data.prod || {};   // FIX-158: the server, the worker and the website don't match
  const names = builds.map(b => b.build || b.title);
  const unverified = (data.verification && data.verification.unverified) || [];
  const verifiedOf = b => ((data.verification && data.verification.builds) || []).find(v => v.build === b.build) || null;
  const need = data.fleetNeedsReason || null;
  const needReason = confirm === "ship" && !!need;
  const blocked = confirm === "ship" && (needReason ? reason.trim().length < REASON_MIN : unverified.length > 0 && !unverifiedOk);
  const fleetWord = v => !v ? "" : v.done ? "fleet: verified" : `fleet: ${v.checks.filter(c => c.state === "verified").length} of ${v.checks.length} verified`;
  return <section style={card} data-testid="ops-ship">
    <h2 style={{ fontSize: 17, fontWeight: 700, margin: "0 0 4px" }}>Ship to customers</h2>
    <p style={says}>Every merge goes to staging and is walked there. Customers get it only when you press Ship, which deploys exactly staging's commit to prod and runs the prod smoke.</p>
    <table style={{ borderCollapse: "collapse", width: "100%", marginBottom: 12 }}><tbody>
      <tr><td style={{ ...cell, width: 150, fontWeight: 600 }}>Prod</td><td style={cell} data-testid="ship-prod">{split ? <>web {short(data.prodSha)} · worker {prod.worker ? short(prod.worker) : "not known"} · frontend {prod.site ? short(prod.site) : "not known"} <span style={pill(false)}>don't match</span></> : short(data.prodSha)}{data.previousSha ? <span style={{ opacity: 0.7 }}> · before it {short(data.previousSha)}</span> : null}</td></tr>
      <tr><td style={{ ...cell, fontWeight: 600 }}>Staging</td><td style={cell}>{!st.configured ? "not set up yet" : st.error ? st.error
        : <>web {short(st.web)} · worker {short(st.worker)} · frontend {short(st.frontend)} · walk <span style={pill(walkGood(data.walk))}>{walkWord(data.walk)}</span>
          {data.walk && data.walk.url ? <> <a href={data.walk.url} style={{ color: EMERALD }}>the run</a></> : null}</>}</td></tr>
      <tr data-testid="ship-atlas"><td style={{ ...cell, fontWeight: 600 }}>Atlas's answers</td><td style={cell}><span style={pill(atlasGood(data.atlas))}>{atlasWord(data.atlas)}</span>
        {data.atlas && data.atlas.says ? <> {data.atlas.says}</> : null}
        {data.atlas && data.atlas.url ? <> <a href={data.atlas.url} style={{ color: EMERALD }}>the run</a></> : null}</td></tr>
      {st.configured && st.web ? <tr><td style={{ ...cell, fontWeight: 600 }}>Fleet verdict</td><td style={cell}><FleetVerdict v={data.fleetVerdict} commit={st.web} /></td></tr> : null}
      <tr><td style={{ ...cell, fontWeight: 600 }}>Muse on staging</td><td style={cell}>{data.muse ? `${data.muse.date}: ${data.muse.fail} fail · ${data.muse.pass} pass · ${data.muse.skip} skip` : "no staging walk imported yet"}</td></tr>
      <tr><td style={{ ...cell, fontWeight: 600 }}>Last ship</td><td style={cell}>{data.lastShip ? <><span style={pill(data.lastShip.status !== "completed" ? null : data.lastShip.conclusion === "success")}>{runWord(data.lastShip)}</span> {data.lastShip.title} · <a href={data.lastShip.url} style={{ color: EMERALD }}>the run</a></> : "none yet"}</td></tr>
    </tbody></table>
    <div style={{ fontWeight: 600, fontSize: 14, margin: "0 0 6px" }}>On staging, not yet with customers{builds.length ? ` (${builds.length})` : ""}</div>
    {builds.length === 0 ? <p style={says}>Nothing waiting.</p> :
      <table style={{ borderCollapse: "collapse", width: "100%", marginBottom: 12 }}><tbody>
        {builds.map(b => <tr key={b.sha}><td style={{ ...cell, width: 150, fontWeight: 600 }}>{b.build || short(b.sha)}</td>
          <td style={cell}>{b.title}{verifiedOf(b) && verifiedOf(b).checks.length ? <span style={{ opacity: 0.7 }}> · {fleetWord(verifiedOf(b))}</span> : null}</td>
          <td style={{ ...cell, width: 110 }}><span style={pill(walkGood(b.walk))}>{walkWord(b.walk)}</span></td></tr>)}
      </tbody></table>}
    {data.held && data.held.rows && data.held.rows.length ? <div data-testid="ship-held" style={{ background: CREAM, borderRadius: 8, padding: "10px 14px", margin: "0 0 12px" }}>
      <div style={{ fontWeight: 600, fontSize: 14, margin: "0 0 4px" }}>Staging deploy held until {(data.held.until || "the overnight walk ends").replace(/ ET$/, "")} ({data.held.rows.length} waiting)</div>
      <p style={{ ...says, margin: "0 0 6px" }}>The fleet walks staging overnight, so merges wait. When the walk window ends, the latest one deploys, and the earlier ones go out with it.</p>
      <table style={{ borderCollapse: "collapse", width: "100%" }}><tbody>
        {data.held.rows.map(b => <tr key={b.sha}><td style={{ ...cell, width: 150, fontWeight: 600 }}>{b.build || short(b.sha)}</td><td style={cell}>{b.title}</td></tr>)}
      </tbody></table>
    </div> : null}
    {data.landed && data.landed.rows.length ? <div data-testid="ship-landed" style={{ background: CREAM, borderRadius: 8, padding: "10px 14px", margin: "0 0 12px" }}>
      <div style={{ fontWeight: 600, fontSize: 14, margin: "0 0 4px" }}>Landed during the walk ({data.landed.rows.length})</div>
      <p style={{ ...says, margin: "0 0 6px" }}>These reached staging between 11:30 PM and 7:30 AM ET on the fleet's latest night, so the fleet re-checks each one from its fleet file.</p>
      <table style={{ borderCollapse: "collapse", width: "100%" }}><tbody>
        {data.landed.rows.map(b => <tr key={b.sha}><td style={{ ...cell, width: 150, fontWeight: 600 }}>{b.fleet.map(f => f.build).join(", ") || short(b.sha)}</td>
          <td style={cell}>{b.title}
            {b.landings.map(l => <div key={l.at} style={{ opacity: 0.7 }}>landed during the walk at {l.time}{l.frontendOnly ? " (frontend only)" : ""}</div>)}
            <div>{b.fleet.length ? b.fleet.map((f, i) => <span key={f.build}>{i ? " · " : ""}<a href={f.url} style={{ color: EMERALD }}>{f.build} fleet file</a></span>) : <span style={{ opacity: 0.7 }}>No fleet file in this deploy.</span>}</div></td></tr>)}
      </tbody></table>
    </div> : null}
    {data.errors && data.errors.length ?<p style={says}>Could not read: {data.errors.join(" ")}</p> : null}
    {unverified.length ? <div data-testid="ship-unverified" style={{ background: CREAM, borderRadius: 8, padding: "10px 14px", margin: "0 0 12px" }}>
      <div style={{ fontWeight: 600, fontSize: 14, margin: "0 0 4px" }}>Not verified by the fleet yet ({unverified.length})</div>
      <p style={{ ...says, margin: "0 0 6px" }}>Shipping waits for nothing: you can ship these, and the confirm asks you to say you are shipping them unverified.</p>
      <table style={{ borderCollapse: "collapse", width: "100%" }}><tbody>
        {unverified.map((u, i) => <tr key={`${u.build}-${u.id || i}`}><td style={{ ...cell, width: 150, fontWeight: 600 }}>{u.id || u.build}</td>
          <td style={cell}>{u.text}</td><td style={{ ...cell, width: 130 }}><span style={pill(u.state === "failed" || u.state === "partly" ? false : null)}>{stateWord[u.state] || u.state}</span></td></tr>)}
      </tbody></table>
    </div> : null}
    {confirm ? <div role="dialog" aria-label="Confirm" style={{ background: CREAM, borderRadius: 8, padding: "12px 14px", margin: "0 0 10px" }}>
      <p style={{ margin: "0 0 10px", fontSize: 14 }}>{confirm === "ship" && data.finish
        ? <>Finish shipping <b>{short(st.web)}</b>? The server, the background worker and the website will all be on it.</> : confirm === "ship"
        ? <>Ship {short(st.web)} to customers? Going out: <b>{names.join(", ") || "one commit"}</b>.</>
        : <>Roll prod back from {short(data.prodSha)} to {short(data.previousSha)}? Customers lose what shipped since.</>}</p>
      {needReason ? <div data-testid="ship-reason" style={{ margin: "0 0 10px", fontSize: 14 }}>
        <p style={{ margin: "0 0 6px", fontWeight: 600 }}>{need.says}</p>
        {need.fails && need.fails.length ? <ol style={{ margin: "0 0 6px", paddingLeft: 18, fontSize: 13 }}>{need.fails.map((f, i) => <li key={i}><b>{f.id}</b> {f.words}</li>)}</ol> : null}
        {unverified.length ? <p style={{ margin: "0 0 6px", fontSize: 13 }}>Also not verified by the fleet: {unverified.map(u => u.id || u.build).join(", ")}.</p> : null}
        <label style={{ display: "block", fontSize: 13, margin: "0 0 4px" }} htmlFor="ship-reason-input">Why does it ship anyway? One line, kept with this ship.</label>
        <input id="ship-reason-input" data-testid="ship-reason-input" type="text" maxLength={300} value={reason} onChange={e => setReason(e.target.value.replace(/[\r\n]+/g, " "))}
          style={{ width: "100%", boxSizing: "border-box", minHeight: 38, padding: "6px 10px", borderRadius: 6, border: `1px solid ${INK}40`, fontFamily: "inherit", fontSize: 14 }} />
      </div> : null}
      {confirm === "ship" && unverified.length && !needReason ? <label style={{ display: "block", fontSize: 14, margin: "0 0 10px" }}>
        <input type="checkbox" data-testid="ship-unverified-ok" checked={unverifiedOk} onChange={e => setUnverifiedOk(e.target.checked)} />{" "}
        I'm shipping {unverified.length === 1 ? "this item" : `these ${unverified.length} items`} unverified.</label> : null}
      <button type="button" disabled={busy || blocked}
        title={blocked ? (needReason ? `Write the reason (at least ${REASON_MIN} characters).` : "Tick the box to say you are shipping what the fleet has not verified.") : ""}
        style={btn(true, busy || blocked)}
        onClick={() => { const why = reason.trim(); setConfirm(null); setUnverifiedOk(false); setReason(""); (confirm === "ship" ? () => onShip(unverified.length > 0, needReason ? why : null) : onRollback)(); }}>
        {confirm === "ship" && data.finish ? "Finish the ship" : confirm === "ship" ? `Ship ${names.length || 1} to customers` : "Roll back"}</button>{" "}
      <button type="button" style={btn(false, false)} onClick={() => { setConfirm(null); setUnverifiedOk(false); setReason(""); }}>Cancel</button>
    </div> : null}
    {data.billing && data.billing.ok === false ? <div data-testid="ship-billing" role="alert" style={{ borderLeft: `4px solid ${BRASS}`, background: CREAM, borderRadius: 8, padding: "10px 14px", margin: "0 0 12px" }}>
      {/* ORDER-3 item 1: billing can't take a card. Brass, not red: red is only for a destructive confirm (CLAUDE.md). */}
      <div style={{ fontWeight: 700, fontSize: 14, margin: "0 0 4px" }}>Billing is not ready{data.billing.ordersBlocked ? ": Send to sign is off" : ""}</div>
      <p style={{ ...says, margin: 0, opacity: 0.9 }}>{data.billing.sentence}</p>
      {data.billing.missing && data.billing.missing.length ? <p style={{ ...says, margin: "4px 0 0" }}>Set or fix: {data.billing.missing.join(", ")}. Then redeploy; /health checks again at boot and every hour.</p> : null}
    </div> : null}
    {split ? <div data-testid="ship-split" role="status" style={{ borderLeft: `4px solid ${BRASS}`, background: CREAM, borderRadius: 8, padding: "10px 14px", margin: "0 0 12px" }}>
      <div style={{ fontWeight: 600, fontSize: 14, margin: "0 0 4px" }}>{split.title}</div>
      <p style={{ ...says, margin: 0, opacity: 0.9 }}>{split.says}</p>
    </div> : null}
    <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
      <button type="button" data-testid="ship-button" disabled={!data.canShip || busy} title={data.shipReason || ""} style={btn(true, !data.canShip || busy)} onClick={() => setConfirm("ship")}>Ship to customers</button>
      <button type="button" data-testid="rollback-button" disabled={!data.canRollback || busy} title={data.rollbackReason || ""} style={btn(false, !data.canRollback || busy)} onClick={() => setConfirm("rollback")}>Roll back</button>
    </div>
    {!data.canShip && data.shipReason ? <p style={{ ...says, margin: "8px 0 0" }}>Ship is off: {data.shipReason}</p> : null}
    {data.canShip && data.later ? <p data-testid="ship-later" style={{ ...says, margin: "8px 0 0" }}>Newer merges are still being tested. This ship sends {short(st.web)} and nothing newer.</p> : null}
    {result ? <p style={{ fontSize: 13, margin: "8px 0 0" }}>{result}</p> : null}
  </section>;
}

export default function ShipCard() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const load = useCallback(() => apiFetch("/ops/ship").then(d => { setData(d); setError(null); })
    .catch(e => setError(e && e.status === 404 ? "This card is for Steward's super-admins." : "The ship card could not be read. Try again in a minute.")), []);
  const running = !!(data && data.lastShip && data.lastShip.status !== "completed");
  useEffect(() => { load(); const t = setInterval(load, running ? 20000 : 120000); return () => clearInterval(t); }, [load, running]);
  const send = async (path, sha, extra = {}) => {
    setBusy(true); setResult(null);
    try { const r = await apiFetch(path, { method: "POST", body: JSON.stringify({ sha, ...extra }) }); setResult(r.message); }
    catch (e) { setResult((e && e.body && e.body.message) || (e && e.message) || "That did not start."); }
    finally { setBusy(false); load(); }
  };
  return <ShipView data={data} error={error} busy={busy} result={result}
    onShip={(unverifiedOk, reason) => send("/ops/ship", data.staging.web, { ...(unverifiedOk ? { unverifiedOk: true } : {}), ...(reason ? { reason } : {}) })} onRollback={() => send("/ops/rollback", data.previousSha)} />;
}
