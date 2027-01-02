import { displayOrgDate } from "../../lib/orgDay";
import { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { errorMessage } from "../../lib/domainError";
import { told } from "../../lib/stewardTold";
import { useLive } from "../../lib/liveRead";   // FRESH-2: one place
import { cancelHeld } from "../../lib/cancelPlan";
import { T } from "../shared";

// INTEGRITY-2 · THE TRASH (W-1107-Finance-35). A searchable list of the
// people in the trash: who deleted each one, when and why ("Import undo of
// donors.csv, 8 Nov"), and the day they leave on their own. Restore on each
// row and on a selection, through the one door back, so their gifts, notes,
// household and relationship links come back with them.
const PAGE = 50;
const dayOf = iso => displayOrgDate(iso);   // FIX-89 item 3: the org's day, as every date reads

export function TrashList({ isAdmin, isReadOnly, onChanged }) {
  const [q, setQ] = useState("");
  const [data, setData] = useState(null);
  const [asking, setAsking] = useState(null);   // IMPORT-14: the restore confirm
  const [more, setMore] = useState([]);
  const [picked, setPicked] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const [err, setErr] = useState("");
  const [tick, setTick] = useState(0);
  // FRESH-1 item 1: Empty trash, a delete anywhere, an Undo: every write that moves a person
  // re-reads the list and its sentence (lib/changes.js). Only a Restore from here re-read it,
  // so after Empty trash the row and "1 person is in the trash" stayed until a reload.
  useLive("trash.list", ["person"], () => setTick(k => k + 1));

  useEffect(() => {
    if (!isAdmin) return undefined;
    let live = true;
    const t = setTimeout(() => {
      apiFetch(`/trash/people?limit=${PAGE}&q=${encodeURIComponent(q)}`, { cache: "no-store" })
        .then(r => { if (live) { setErr(""); setData({ ...r, forQ: q }); setMore([]); setPicked(new Set()); } })
        .catch(e => { if (live) setErr(errorMessage(e, "Could not read the trash.")); });
    }, q ? 250 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [q, isAdmin, tick]);

  if (!isAdmin) return null;
  // TRASH-1 item 5: the rows on screen narrow on each key at once; the server's
  // answer for the whole trash (250 ms later) then replaces them.
  // FIX-71: only until that answer lands. The server finds people by a phone, an accent or the words in any order too, and
  // this plain match then took them back off the screen.
  const plain = x => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const words = data && data.forQ !== q ? plain(q).split(/\s+/).filter(Boolean) : [];
  const people = (data ? [...data.people, ...more] : [])
    .filter(p => words.every(w => plain(`${p.name || ""} ${p.email || ""}`).includes(w)));
  const showMore = async () => {
    try { const r = await apiFetch(`/trash/people?limit=${PAGE}&offset=${people.length}&q=${encodeURIComponent(q)}`, { cache: "no-store" }); setMore(m => [...m, ...r.people]); }
    catch (e) { setErr(errorMessage(e, "Could not read the trash.")); }
  };
  // IMPORT-14: Restore first says what comes back, counted (GET /trash/people/restore-preview), then she presses it
  const ask = async ids => {
    setErr(""); setSaid("");
    try { const r = await apiFetch(`/trash/people/restore-preview?ids=${encodeURIComponent(ids.join(","))}`, { cache: "no-store" }); setAsking({ ids, sentence: r.sentence }); }
    catch (e) { setErr(errorMessage(e, "Could not read what Restore brings back.")); }
  };
  const restore = async ids => {
    setAsking(null);
    setBusy(true); setErr(""); setSaid("");
    try {
      const r = await apiFetch("/trash/people/restore", { method: "POST", body: JSON.stringify({ ids }) });
      // the restored rows leave the list at once; the recount follows
      const back = new Set(r.ids || []);
      setData(d => d && { ...d, people: d.people.filter(p => !back.has(p.id)), total: Math.max(0, d.total - back.size), inTrash: Math.max(0, d.inTrash - back.size),
        sentence: d.sentence.replace(/^[\d,]+ (people are|person is)/, () => { const k = Math.max(0, d.inTrash - back.size); return `${k.toLocaleString("en-US")} ${k === 1 ? "person is" : "people are"}`; }) });
      setMore(m => m.filter(p => !back.has(p.id))); setPicked(new Set());
      setSaid(r.sentence || "Restored."); setTick(k => k + 1); told({ donors: true }); if (onChanged) onChanged();
      try { window.dispatchEvent(new Event("steward:trash-changed")); } catch { /* no window */ }   // TRASH-1: Settings' "Trash (n)" re-reads
    } catch (e) { setErr(e?.body?.sentence || errorMessage(e, "Nobody was restored.")); }
    setBusy(false);
  };
  // FIX-161: the same confirm and the same cancel as Recurring. Never kept back by the organization's own billing, as there.
  const cancel = async p => {
    setBusy(true); setErr(""); setSaid("");
    try { const r = await cancelHeld(p, p.stays); if (r) setSaid(r); }
    catch (e) { setErr(errorMessage(e, "The plan was not canceled.")); }
    setBusy(false); setTick(k => k + 1);
  };
  const toggle = id => setPicked(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const btn = primary => ({ background: primary ? T.greenDk : T.white, color: primary ? T.onFill : T.ink, border: primary ? "none" : "1px solid " + T.bg3,
    borderRadius: 8, padding: "6px 12px", fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" });

  return (
    <div data-testid="trash-list" style={{ marginBottom: 16 }}>
      <div style={{ fontSize: 13, color: T.ink3, lineHeight: 1.6, marginBottom: 10 }}>{data ? data.sentence : "Reading the trash…"}</div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
        <input data-testid="trash-search" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search by name or email"
          aria-label="Search the trash" style={{ flex: "1 1 220px", minWidth: 0, padding: "7px 10px", border: "1px solid " + T.bg3, borderRadius: 8, fontFamily: "inherit", fontSize: 13 }} />
        <button type="button" data-testid="trash-restore-selected" style={{ ...btn(true), opacity: picked.size && !isReadOnly ? 1 : 0.45 }}
          disabled={!picked.size || busy || isReadOnly} onClick={() => ask([...picked])}>
          {busy ? "Restoring…" : `Restore ${picked.size ? picked.size.toLocaleString("en-US") + " " : ""}selected`}
        </button>
      </div>
      {asking && (
        <div data-testid="trash-restore-confirm" style={{ border: "1px solid " + T.gold500, borderRadius: 10, padding: "10px 12px", margin: "6px 0", background: T.white, fontSize: 13, color: T.ink }}>
          <div data-testid="trash-restore-says">{asking.sentence}</div>
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <button type="button" data-testid="trash-restore-yes" style={btn(true)} disabled={busy || isReadOnly} onClick={() => restore(asking.ids)}>Restore</button>
            <button type="button" style={btn(false)} onClick={() => setAsking(null)}>Cancel</button>
          </div>
        </div>
      )}
      {said && <div role="status" data-testid="trash-restored" style={{ fontSize: 13, margin: "6px 0", color: T.ink }}>{said}</div>}
      {err && <div role="alert" style={{ fontSize: 13, margin: "6px 0", color: T.ink }}>{err}</div>}
      {/* FIX-324: nothing is said about a search until its answer is back. */}
      {data && data.forQ !== q && !people.length && !err && <div data-testid="trash-searching" style={{ fontSize: 13, color: T.ink3 }}>Searching the trash…</div>}
      {data && data.forQ === q && !people.length && <div style={{ fontSize: 13, color: T.ink3 }}>{q ? "Nobody in the trash matches that." : "The trash is empty."}</div>}
      {people.length > 0 && (
        <div style={{ border: "1px solid " + T.bg3, borderRadius: 10, overflow: "hidden" }}>
          {people.map(p => (
            <div key={p.id} data-testid="trash-row" style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "9px 12px", borderTop: "1px solid " + T.bg3, background: T.white, flexWrap: "wrap" }}>
              <input type="checkbox" aria-label={`Select ${p.name}`} checked={picked.has(p.id)} onChange={() => toggle(p.id)} style={{ marginTop: 3 }} />
              <div style={{ flex: "1 1 220px", minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 13.5, color: T.ink }}>{p.name}{p.email ? <span style={{ fontWeight: 400, color: T.ink3 }}> · {p.email}</span> : null}</div>
                <div style={{ fontSize: 12.5, color: T.ink3 }}>
                  {p.why} · by {p.deletedBy}{p.leavesOn ? ` · leaves on its own ${dayOf(p.leavesOn)}` : ""}
                </div>
                {p.stays && <div data-testid="trash-stays" style={{ fontSize: 12.5, color: T.ink, borderLeft: "3px solid " + T.gold500, paddingLeft: 8, margin: "4px 0" }}>{p.stays.sentence}</div>}
                {p.comesBack && <div data-testid="trash-comes-back" style={{ fontSize: 12.5, color: T.ink }}>{`Restore brings back: ${p.comesBack}`}</div>}
              </div>
              {p.stays && <button type="button" data-testid="trash-cancel-plan" style={btn(false)} disabled={busy} onClick={() => cancel(p)}>Cancel the plan</button>}
              <button type="button" data-testid="trash-restore" style={btn(false)} disabled={busy || isReadOnly} onClick={() => ask([p.id])}>Restore</button>
            </div>
          ))}
        </div>
      )}
      {data && data.forQ === q && people.length < data.total && (
        <button type="button" style={{ ...btn(false), marginTop: 8 }} onClick={showMore}>Show more ({(data.total - people.length).toLocaleString("en-US")} left)</button>
      )}
    </div>
  );
}
