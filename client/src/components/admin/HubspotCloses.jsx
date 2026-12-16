// components/admin/HubspotCloses.jsx · CLOSE-1. THE HUBSPOT DOOR, SEEN ON /ops.
// A deal in HubSpot's "Send close link" stage gets its close link from Steward
// (server/billing/hubspotClose.js). This shows whether that sync is on and what
// it last did, with "Sync now"; the two cells below put a HubSpot-minted link's
// deal, owner and outcome in the same table as every other close link.
import { useState } from "react";
import { errorMessage } from "../../lib/domainError";

function lastRunWords(r) {
  if (!r) return "It has not run in this process yet.";
  if (r.configured === false) return "HUBSPOT_PRIVATE_APP_TOKEN is not set, so nothing is read.";
  if (r.error) return r.error;
  if (r.stageFound === false) return 'HubSpot has no "Send close link" stage, so no deal asks for a link here.';
  const parts = [`${r.minted || 0} made`, `${r.kept || 0} already had one`, `${r.missing || 0} missing a property`,
    `${r.refused || 0} refused`, `${(r.told || 0) + ((r.followed && r.followed.won + r.followed.noted) || 0)} outcomes told`];
  if (r.followed && r.followed.unmatched) parts.push(`${r.followed.unmatched} with no one deal to move (the table says which)`);
  if (r.error > 0) parts.push(`${r.error} failed (see the logs)`);
  return `Last read ${new Date(r.at).toLocaleString("en-US")}: ${parts.join(", ")}.`;
}

export function HubspotSyncLine({ status, closeFetch, onDone, A }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [run, setRun] = useState(null);
  const sync = async () => {
    setBusy(true); setNote("");
    try { setRun(await closeFetch("/admin/hubspot-close/run", { method: "POST", body: "{}" })); onDone && onDone(); }
    catch (e) { setNote(errorMessage(e, "Steward could not reach HubSpot just now.")); }
    setBusy(false);
  };
  const s = status || {};
  return (
    <div data-testid="hubspot-close-line" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", margin: "8px 0 12px", fontSize: 12.5, color: A.secondary }}>
      <span>
        <strong style={{ color: A.ink }}>HubSpot:</strong>{" "}
        {/* BILL-1 item 3: which stages the close uses, as the sync found them */}
        {s.configured ? <span data-testid="hubspot-mapping" data-mode={s.mapping ? s.mapping.mode : ""}>{s.mapping ? s.mapping.words : `a deal moved to "${s.stageLabel}" gets its link here, at list price, once.`}{s.mapping && s.mapping.reason ? ` HubSpot's reason: ${s.mapping.reason}.` : ""}</span> : "not connected (HUBSPOT_PRIVATE_APP_TOKEN is not set)."}{" "}
        {note || lastRunWords(run || s.lastRun)}
      </span>
      {s.configured && (
        <button type="button" data-testid="hubspot-close-sync" disabled={busy} onClick={sync}
          style={{ background: A.green, color: "#FFFFFF", border: "none", borderRadius: 6, padding: "5px 12px", fontSize: 12, fontWeight: 600, cursor: busy ? "default" : "pointer" }}>
          {busy ? "Reading HubSpot…" : "Sync now"}
        </button>
      )}
    </div>
  );
}

// The Source cell's HubSpot half: the deal and its owner.
export function HubspotSource({ link, A }) {
  const h = link.hubspot;
  if (!h) return null;
  return (
    <div data-testid="cl-hubspot">
      <div style={{ color: A.ink }}>HubSpot · {h.dealName || `deal ${h.dealId}`}</div>
      <div style={{ color: A.muted, fontSize: 11, marginTop: 3 }}>{h.ownerName ? `owner ${h.ownerName}` : "no owner read"}</div>
    </div>
  );
}
