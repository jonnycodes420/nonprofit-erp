// dataHealth/SuggestionQueue.jsx · DATA-1 item 1. DATA HEALTH IS A QUEUE OF SUGGESTIONS.
//
// One row per suggestion: who, what Steward found, the fix it proposes, and
// Accept, Edit or Dismiss. Accept all takes every row of one kind that has a
// fix to make. The number at the top is the number of rows below it (the
// server's list, GET /data-health/suggestions). Steward suggests; she accepts.
// A merge has its Undo in the merges list below; a name has its Undo here.
import { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { T, Card } from "../shared";
import { countLabel } from "../../../../shared/countWords.js";
import { useLive } from "../../lib/liveRead";

const KIND = {
  duplicate: { label: "Likely duplicates", tag: "Likely duplicate", one: "likely duplicate" },
  name_case: { label: "Names in capitals or lower case", tag: "Name", one: "name" },
  email_bounced: { label: "Emails that bounced", tag: "Bounced email", one: "email" },
  address_no_zip: { label: "Addresses missing a ZIP", tag: "Missing ZIP", one: "address" },
  gifts_no_address: { label: "Givers with no address", tag: "No address", one: "giver" },
};
const KINDS = Object.keys(KIND);
const btn = (primary, disabled) => ({
  background: primary ? T.greenDk : T.white, color: primary ? T.onFill : T.ink2,
  border: primary ? "none" : "1px solid " + T.bg3, borderRadius: 8, padding: "7px 12px", fontSize: 13,
  fontWeight: 700, cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.5 : 1, whiteSpace: "nowrap", fontFamily: "inherit",
});
const chip = on => ({ background: on ? T.inkFill : T.white, color: on ? T.onFill : T.ink2, border: "1px solid " + (on ? T.ink : T.bg3),
  borderRadius: 99, padding: "5px 12px", fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" });
const input = { border: "1px solid " + T.bg3, borderRadius: 8, padding: "7px 10px", fontSize: 13, fontFamily: "inherit", color: T.ink, background: T.white, minWidth: 0 };
const PAGE = 100;

function EditBox({ row, onSave, onCancel, busy }) {
  const start = row.edit ? row.edit.value : "";
  const [v, setV] = useState(start);
  if (row.kind === "gifts_no_address") {
    const set = k => e => setV(o => ({ ...o, [k]: e.target.value }));
    return <div data-testid="dhq-edit" style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginTop: 8 }}>
      <input aria-label="Street" placeholder="Street" value={v.address} onChange={set("address")} style={{ ...input, flex: "2 1 180px" }} />
      <input aria-label="Line 2" placeholder="Line 2" value={v.address2} onChange={set("address2")} style={{ ...input, flex: "1 1 90px" }} />
      <input aria-label="City" placeholder="City" value={v.city} onChange={set("city")} style={{ ...input, flex: "1 1 110px" }} />
      <input aria-label="State" placeholder="State" value={v.state} onChange={set("state")} style={{ ...input, width: 64 }} />
      <input aria-label="ZIP" placeholder="ZIP" value={v.zip} onChange={set("zip")} style={{ ...input, width: 90 }} />
      <button type="button" disabled={busy} onClick={() => onSave(v)} style={btn(true, busy)}>Save</button>
      <button type="button" onClick={onCancel} style={btn(false)}>Cancel</button>
    </div>;
  }
  const label = row.kind === "name_case" ? "Name" : row.kind === "email_bounced" ? "New email (leave empty to take it off)" : "ZIP";
  return <form data-testid="dhq-edit" onSubmit={e => { e.preventDefault(); onSave(v); }} style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginTop: 8 }}>
    <input aria-label={label} placeholder={label} value={v} autoFocus onChange={e => setV(e.target.value)} style={{ ...input, flex: "1 1 220px" }} />
    <button type="submit" disabled={busy} style={btn(true, busy)}>Save</button>
    <button type="button" onClick={onCancel} style={btn(false)}>Cancel</button>
  </form>;
}

export function SuggestionQueue({ importId = null, onClearImport, onOpenDonor, onCompare, onDone, isReadOnly = false, tick = 0, onCounts = null }) {
  const [data, setData] = useState(null);
  const [kind, setKind] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);
  const qs = (n = shown) => {
    const p = new URLSearchParams({ limit: String(n) });
    if (kind) p.set("kind", kind);
    if (importId) p.set("importId", importId);
    return p.toString();
  };
  const load = (n = shown) => apiFetch(`/data-health/suggestions?${qs(n)}`).then(r => { setData(r); setErr(null); if (onCounts && !importId) onCounts(r.byKind || {}); }).catch(e => setErr(e.sentence || e.message || "The suggestions didn't load."));
  useEffect(() => { setShown(PAGE); load(PAGE); }, [kind, importId, tick]);
  useLive("data-health.suggestions", ["person", "gift", "health"], () => load());   // a record changed anywhere: the queue re-reads

  const act = async (path, body, after) => {
    setBusy(true); setErr(null);
    try {
      const r = await apiFetch(path, { method: "POST", body: JSON.stringify(body) });
      setEditing(null);
      setMsg({ sentence: r.sentence, nameBatchId: r.nameBatchId || null, merged: (r.accepted || []).some(a => a.kind === "duplicate") });
      await load();
      onDone && onDone(null);
      after && after(r);
    } catch (e) { setErr(e.sentence || e.message || "That didn't save."); }
    setBusy(false);
  };
  const accept = (row, edit) => act("/data-health/suggestions/accept", { importId, items: [{ kind: row.kind, key: row.key, ...(edit !== undefined ? { edit } : {}) }] });
  const dismiss = row => act("/data-health/suggestions/dismiss", { items: [{ kind: row.kind, key: row.key }] });
  const acceptAll = k => act("/data-health/suggestions/accept", { importId, kind: k, all: true });
  const undoNames = id => act("/data-health/suggestions/undo", { batchId: id }, r => setMsg({ sentence: r.left ? r.sentence : "Undone. The names are back as they were." }));

  if (err && !data) return <Card><div style={{ fontSize: 14, color: T.ink2 }}>{err}</div><button style={{ ...btn(false), marginTop: 10 }} onClick={() => load()}>Try again</button></Card>;
  if (!data) return <Card><div style={{ color: T.ink3, fontSize: 13 }}>Looking for suggestions…</div></Card>;
  const rows = data.rows || [];
  const nAll = kind ? data.byKind[kind] : data.total;
  const allN = kind ? (data.acceptAll || {})[kind] || 0 : 0;
  return (
    <Card>
      <div data-testid="dhq" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
          <div data-testid="dhq-count" style={{ fontFamily: "var(--font-serif)", fontSize: 30, color: T.ink, lineHeight: 1 }}>{data.total.toLocaleString("en-US")}</div>
          <div style={{ flex: "1 1 260px", minWidth: 0 }}>
            <div style={{ fontSize: 15, fontWeight: 800, color: T.ink }}>{data.total === 1 ? "Suggestion" : "Suggestions"}{data.import ? ` for ${data.import.name}` : ""}</div>
            <div data-testid="dhq-sentence" style={{ fontSize: 13, color: T.ink3, marginTop: 2 }}>{data.sentence} Nothing changes until you accept it.</div>
            {data.measure && <div data-testid="dhq-measure" style={{ fontSize: 12, color: T.ink3, marginTop: 4, lineHeight: 1.5, maxWidth: 720 }}>{data.measure}</div>}
          </div>
          {data.import && <button type="button" data-testid="dhq-all-people" onClick={onClearImport} style={btn(false)}>Show everyone's</button>}
        </div>
        {data.total > 0 && <div role="tablist" aria-label="Kind of suggestion" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button type="button" role="tab" aria-selected={!kind} data-testid="dhq-kind-all" onClick={() => setKind("")} style={chip(!kind)}>All {data.total.toLocaleString("en-US")}</button>
          {KINDS.filter(k => data.byKind[k] > 0 || kind === k).map(k => (
            <button key={k} type="button" role="tab" aria-selected={kind === k} data-testid={`dhq-kind-${k}`} onClick={() => setKind(k)} style={chip(kind === k)}>
              {KIND[k].label} {data.byKind[k].toLocaleString("en-US")}
            </button>))}
        </div>}
        {kind && !isReadOnly && <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 13, color: T.ink3 }}>
          <button type="button" data-testid="dhq-accept-all" disabled={busy || !allN} onClick={() => acceptAll(kind)} style={btn(true, busy || !allN)}>
            Accept all {allN.toLocaleString("en-US")}
          </button>
          <span data-testid="dhq-accept-all-words">{kind === "duplicate"
            ? `Merges the ${countLabel(allN, "high-confidence group")} from one household, each person once. ${nAll - allN > 0 ? `The other ${(nAll - allN).toLocaleString("en-US")} stay for you to merge one at a time.` : ""}`
            : nAll - allN > 0 ? `${countLabel(nAll - allN, "row")} need${nAll - allN === 1 ? "s" : ""} you to type the fix, and stay.` : `Every ${KIND[kind].one} below takes its proposed fix.`}</span>
        </div>}
        {msg && <div role="status" data-testid="dhq-flash" style={{ background: T.bg, border: "1px solid " + T.bg3, borderRadius: 8, padding: "8px 12px", fontSize: 13, color: T.ink, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <span>{msg.sentence}{msg.merged ? " Undo a merge from the merges list below for 30 days." : ""}</span>
          {msg.nameBatchId && <button type="button" data-testid="dhq-undo-names" onClick={() => undoNames(msg.nameBatchId)} style={btn(false)}>Undo the names</button>}
        </div>}
        {err && <div role="alert" style={{ fontSize: 13, color: T.ink }}>{err}</div>}
        <div data-testid="dhq-rows">
          {rows.map(r => (
            <div key={r.kind + "|" + r.key} data-testid="dhq-row" data-kind={r.kind} style={{ padding: "12px 0", borderTop: "1px solid " + T.hair }}>
              <div style={{ display: "flex", gap: 12, alignItems: "flex-start", flexWrap: "wrap" }}>
                <div style={{ flex: "1 1 280px", minWidth: 0 }}>
                  <button type="button" onClick={() => onOpenDonor && onOpenDonor(r.donorId)} style={{ background: "none", border: "none", padding: 0, font: "inherit", fontSize: 14, fontWeight: 800, color: T.ink, cursor: "pointer", textAlign: "left", textDecoration: "underline dotted" }}>{r.name}</button>
                  <span style={{ fontSize: 12, color: T.ink3, marginLeft: 8 }}>{KIND[r.kind].tag}{r.confidence ? ` · ${r.confidence} confidence` : ""}</span>
                  <div style={{ fontSize: 13, color: T.ink2, marginTop: 3 }}>{r.found}</div>
                  <div data-testid="dhq-fix" style={{ fontSize: 13, color: T.ink, marginTop: 2 }}><span style={{ color: T.ink3 }}>Fix: </span>{r.fix}</div>
                </div>
                {!isReadOnly && <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button type="button" data-testid="dhq-accept" disabled={busy || !r.canAccept} title={r.canAccept ? undefined : "Type the fix with Edit"} onClick={() => accept(r)} style={btn(true, busy || !r.canAccept)}>Accept</button>
                  <button type="button" data-testid="dhq-edit-open" disabled={busy} onClick={() => r.kind === "duplicate" ? onCompare && onCompare({ a: r.keptId, b: r.mergedId, ids: [r.keptId, ...(r.mergedIds || [r.mergedId])] }) : setEditing(editing === r.key ? null : r.key)} style={btn(false, busy)}>{r.kind === "duplicate" ? "Compare" : "Edit"}</button>
                  <button type="button" data-testid="dhq-dismiss" disabled={busy} onClick={() => dismiss(r)} style={btn(false, busy)}>Dismiss</button>
                </div>}
              </div>
              {editing === r.key && <EditBox row={r} busy={busy} onCancel={() => setEditing(null)} onSave={v => accept(r, v)} />}
            </div>))}
        </div>
        {data.shown > rows.length && <button type="button" data-testid="dhq-more" onClick={() => { const n = shown + PAGE; setShown(n); load(n); }} style={{ ...btn(false), alignSelf: "flex-start" }}>
          Show {Math.min(PAGE, data.shown - rows.length).toLocaleString("en-US")} more of {data.shown.toLocaleString("en-US")}
        </button>}
      </div>
    </Card>
  );
}
