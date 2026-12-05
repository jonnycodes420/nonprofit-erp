// ORDER-4 item 1 · "Make their Steward org", in the deal's Steward account section. Shown when the deal's
// primary organization isn't linked to a Steward org: one press makes the org (the organization's name, in
// onboarding, every mail switch off), links it, and stops there. No account is made and nothing is sent.
// Undo is offered while nothing has been signed. Super-admin only: the routes sit behind /ops's door.
import { useState } from "react";
import { apiFetch } from "../../../api";
import { says, btn, link, brassTag } from "./salesBits";

export default function MakeOrg({ dealId, m, reload }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);
  if (!m || (!m.can && !m.made)) return null;
  const id = encodeURIComponent(dealId);
  const press = async (undo, after) => {
    if (busy) return;
    setBusy(true); setErr(null);
    try {
      const r = undo ? await apiFetch(`/ops/sales/deals/${id}/steward-org/undo`, { method: "POST", body: "{}" })
                     : await apiFetch(`/ops/sales/deals/${id}/steward-org`, { method: "POST", body: "{}" });
      setMsg(after(r)); reload();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  if (m.can) return <div data-sales-make-org="1" style={{ marginTop: 8 }}>
    <button type="button" style={btn} disabled={busy} onClick={() => press(false, r => r.says)} data-sales-make-org-button="1">{busy ? "Making it…" : "Make their Steward org"}</button>
    <p style={{ ...says, marginTop: 6 }}>{m.says}</p>
    {msg ? <p style={says} data-sales-make-org-says="1">{msg}</p> : null}
    {err ? <div style={{ fontSize: 12 }}><span style={brassTag}>Not done</span> {err}</div> : null}
  </div>;
  return <div data-sales-made-org={m.made.orgId} style={{ marginTop: 8 }}>
    <p style={says}>{m.says}</p>
    {m.undo ? <button type="button" style={{ ...link, fontSize: 12 }} disabled={busy} onClick={() => press(true, r => r.says)} data-sales-make-org-undo="1">Undo</button> : null}
    {msg ? <p style={says} data-sales-make-org-says="1">{msg}</p> : null}
    {err ? <div style={{ fontSize: 12 }}><span style={brassTag}>Not done</span> {err}</div> : null}
  </div>;
}
