// components/groups/GroupPickers.jsx · SPLIT-6. The small group controls other
// screens draw, moved out of Groups.jsx unchanged so a page that shows one (the
// Donors list's bulk bar, a profile, a report, an event's guests, a campaign)
// does not download the whole Groups page with it.
//
// LightningMark  the mark a group by rule carries, wherever groups are listed.
// ProfileGroups  the small Groups control on a donor's profile.
// AddToGroup     the Donors directory's bulk action.
// SaveAsGroup    any list saved as a group (WIRE-1).
//
// Everything reads routes/groups.js.
import { useCallback, useEffect, useState } from "react";
import { Zap } from "lucide-react";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { errorMessage } from "../../lib/domainError";
import { tabHref } from "../../lib/appUrls";
import { RecordLink } from "../RecordLink";
import { offerUndo } from "../EditHistory";
import { useLive } from "../../lib/liveRead";   // FIX-71 item 2

// The same styles as Groups.jsx's.
const ACTION = T.greenDk;
const field = { border: "1px solid " + T.hair, borderRadius: 8, padding: "7px 10px", fontSize: 13, background: T.bgCard, color: T.ink, fontFamily: "inherit" };
const quiet = { background: "transparent", color: T.ink, border: "1px solid " + T.hair, borderRadius: 8, padding: "7px 12px", fontSize: 13, cursor: "pointer", fontFamily: "inherit" };

export function LightningMark({ size = 14 }) {
  return (
    <span title="A group by rule: its people are worked out fresh every time" aria-label="Group by rule" data-testid="group-dynamic"
      style={{ display: "inline-flex", verticalAlign: "-2px", marginLeft: 6 }}>
      <Zap size={size} color={T.gold} aria-hidden="true" />
    </span>
  );
}

// FIX-181: one person put in or taken out says nothing, unless an approved email now waits for an admin because of it.
export function tellWaits(r, groupId, donorId, after, added = false) {
  if (!r || !r.waits) return;
  offerUndo({ message: r.sentence, undoAction: async () => {
    const back = await apiFetch(`/groups/${groupId}/members${added ? "/remove" : ""}`, { method: "POST", body: JSON.stringify({ donorIds: [donorId] }) });
    after(); return back;
  } }, "group");
}

// The profile's small control: the groups this person is in, and a way to
// add them to one kept by hand.
// POLISH-3 · given a function as `children`, it hands back the group chips
// and the add control instead of drawing its own row, so the profile header
// can put them on one line with the tags.
export function ProfileGroups({ donorId, isReadOnly, children }) {
  const [d, setD] = useState(null);
  const [pick, setPick] = useState("");
  const load = useCallback(() => {
    if (!donorId) return;
    apiFetch(`/donors/${donorId}/groups`).then(setD).catch(() => setD(null));
  }, [donorId]);
  useEffect(() => { load(); }, [load]);
  useLive("profile.groups", ["group", "person", "gift"], load);
  // PROFILE-3: the profile draws two of these (the rail's Groups and About's
  // picker); adding in one re-reads the other.
  useEffect(() => {
    const on = e => { if (!e.detail || e.detail === donorId) load(); };
    window.addEventListener("steward:groups-changed", on);
    return () => window.removeEventListener("steward:groups-changed", on);
  }, [donorId, load]);
  const asParts = typeof children === "function";
  if (!d || (!d.groups.length && !d.canJoin.length)) return asParts ? children([], null) : null;
  const changed = () => window.dispatchEvent(new CustomEvent("steward:groups-changed", { detail: donorId }));
  const add = () => {
    if (!pick) return;
    apiFetch(`/groups/${pick}/members`, { method: "POST", body: JSON.stringify({ donorIds: [donorId] }) }).then(r => { tellWaits(r, pick, donorId, changed, true); setPick(""); changed(); }).catch(() => {});
  };
  const out = gid => apiFetch(`/groups/${gid}/members/remove`, { method: "POST", body: JSON.stringify({ donorIds: [donorId] }) }).then(r => { load(); tellWaits(r, gid, donorId, changed); }).catch(() => {});
  if (asParts) {
    const chips = d.groups.map(g => (
      <span key={"g:" + g.id} data-testid="profile-group-chip" title={`Group: ${g.name}`} style={{ border: "1px solid " + T.hair, borderRadius: 999, padding: "2px 9px", background: T.bgCard, display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, color: T.ink2, whiteSpace: "nowrap" }}>
        {g.name}{g.kind === "dynamic" ? <LightningMark size={12} /> : (!isReadOnly && (
          <button type="button" aria-label={`Take out of ${g.name}`} onClick={() => out(g.id)}
            style={{ background: "none", border: "none", padding: "0 0 0 2px", cursor: "pointer", color: T.ink3, font: "inherit" }}>×</button>
        ))}
      </span>
    ));
    const addCtl = !isReadOnly && d.canJoin.length > 0 ? (
      <span data-testid="profile-groups" style={{ display: "inline-flex", gap: 4, flexShrink: 0 }}>
        <select aria-label="Add to a group" value={pick} onChange={e => setPick(e.target.value)} style={{ ...field, padding: "2px 6px", fontSize: 12, width: "auto", maxWidth: 140 }}>
          <option value="">+ Group</option>
          {d.canJoin.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        {pick && <button type="button" style={{ ...quiet, padding: "2px 9px", fontSize: 12 }} onClick={add}>Add</button>}
      </span>
    ) : null;
    return children(chips, addCtl);
  }
  return (
    <div data-testid="profile-groups" style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", fontSize: 12.5, color: T.ink2, marginTop: 6 }}>
      <span style={{ color: T.ink3 }}>Groups:</span>
      {d.groups.map(g => (
        <span key={g.id} style={{ border: "1px solid " + T.hair, borderRadius: 999, padding: "2px 9px", background: T.bgCard, display: "inline-flex", alignItems: "center", gap: 4 }}>
          {g.name}{g.kind === "dynamic" ? <LightningMark size={12} /> : (!isReadOnly && (
            <button type="button" aria-label={`Take out of ${g.name}`} onClick={() => out(g.id)}
              style={{ background: "none", border: "none", padding: "0 0 0 2px", cursor: "pointer", color: T.ink3, font: "inherit" }}>×</button>
          ))}
        </span>
      ))}
      {!d.groups.length && <span style={{ color: T.ink3 }}>none</span>}
      {!isReadOnly && d.canJoin.length > 0 && (
        <span style={{ display: "inline-flex", gap: 4 }}>
          <select aria-label="Add to a group" value={pick} onChange={e => setPick(e.target.value)} style={{ ...field, padding: "3px 6px", fontSize: 12 }}>
            <option value="">Add to a group</option>
            {d.canJoin.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          {pick && <button type="button" style={{ ...quiet, padding: "3px 9px", fontSize: 12 }} onClick={add}>Add</button>}
        </span>
      )}
    </div>
  );
}

// The Donors directory's bulk action: put the ticked people in a group kept
// by hand. FIX-155: it only ever sits on the dark bar (Donors, and Audience in
// Communications), so its words are brass or cream, never a white page's ink.
export function AddToGroup({ donorIds, onDone }) {
  const [groups, setGroups] = useState(null);
  const [pick, setPick] = useState("");
  const [msg, setMsg] = useState("");
  useEffect(() => { apiFetch("/groups").then(r => setGroups(((r && r.groups) || []).filter(g => g.kind === "static"))).catch(() => setGroups([])); }, []);
  if (!groups || !groups.length) return null;
  const add = () => {
    if (!pick || !donorIds.length) return;
    apiFetch(`/groups/${pick}/members`, { method: "POST", body: JSON.stringify({ donorIds }) })
      .then(r => { setMsg(r.sentence || ""); setPick(""); onDone && onDone(); })
      .catch(e => setMsg(errorMessage(e, "They were not added.")));
  };
  return (
    <span data-testid="bulk-add-to-group" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
      <select aria-label="Add to a group" value={pick} onChange={e => setPick(e.target.value)} style={{ ...field, padding: "5px 8px" }}>
        <option value="">Add to a group</option>
        {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
      </select>
      {pick && <button type="button" style={{ ...quiet, padding: "5px 10px", background: T.gold500, borderColor: T.gold500, color: T.onBrass, fontWeight: 700 }} onClick={add}>Add {donorIds.length}</button>}
      <span role="status" style={{ fontSize: 13, fontWeight: 600, color: T.inkInverse, marginLeft: msg ? 0 : -6 }}>{msg}</span>
    </span>
  );
}

// WIRE-1 · EVERY LIST CAN BECOME A GROUP. A guest list, a campaign's donors,
// the Donors list's filters: one press saves them as a group by rule, so the
// people in it keep up with the list by themselves. The shared Undo toast
// takes it back. A name already used gets the date added, never a refusal.
// FLOWS-5: with `donorIds` (a list report's rows) it keeps those people as a
// hand-kept group, since a report like Lost has no list filter to keep.
// FLOWS-8 (W-1112-Volunteers-34X): saved from a list report (`fromReport`), it
// asks which: "Keep updating" (a group by rule, when the report has one:
// `reportRules`) or "Freeze today's list" (hand-kept, remembering the report and
// the day, so its page says how many have changed since).
export function SaveAsGroup({ name, rules, donorIds = null, label = "Save as a group", testid = "save-as-group", style, fromReport = null, reportRules = null }) {
  const [saved, setSaved] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const save = async (how = null) => {
    if (fromReport && !how) { setChoosing(true); return; }
    setChoosing(false);
    setBusy(true); setErr("");
    const keep = how === "rule" && reportRules;
    const post = async n => {
      if (keep) return apiFetch("/groups", { method: "POST", body: JSON.stringify({ name: n.slice(0, 60), kind: "dynamic", rules: reportRules }) });
      if (!donorIds) return apiFetch("/groups", { method: "POST", body: JSON.stringify({ name: n.slice(0, 60), kind: "dynamic", rules }) });
      const g = await apiFetch("/groups", { method: "POST", body: JSON.stringify({ name: n.slice(0, 60), kind: "static", ...(fromReport ? { fromReport } : {}) }) });
      await apiFetch(`/groups/${encodeURIComponent(g.id)}/members`, { method: "POST", body: JSON.stringify({ donorIds }) });
      return g;
    };
    try {
      let g;
      try { g = await post(name); }
      catch (e) {
        if (e?.status !== 409) throw e;
        g = await post(`${name.slice(0, 47)} ${new Date().toISOString().slice(0, 10)}`);
      }
      setSaved(g);
      offerUndo({ message: donorIds && !keep ? `Saved ${donorIds.length} ${donorIds.length === 1 ? "person" : "people"} as the group ${g.name}.` : `Saved as the group ${g.name}. It keeps up with the list by itself.`,
        undoAction: async () => { const r = await apiFetch(`/groups/${g.id}`, { method: "DELETE" }); setSaved(null); return r; } }, "group");
    } catch (e) { setErr(e?.error || errorMessage(e, "That group did not save.")); }
    setBusy(false);
  };
  if (saved) return (
    <span data-testid={testid + "-done"} style={{ fontSize: 12.5, color: (style && style.color) || T.ink2 }}>
      Saved as a group. <RecordLink to={tabHref("groups", { groupId: saved.id })} style={{ color: (style && style.color) || T.greenText, fontWeight: 600, textDecoration: "underline" }}>Open {saved.name}</RecordLink>
    </span>
  );
  return (
    <span style={{ display: "inline-flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
      {!choosing && <button type="button" data-testid={testid} disabled={busy} onClick={() => save()} style={{ ...quiet, padding: "5px 10px", fontSize: 12.5, ...(style || {}) }}>
        {busy ? "Saving…" : label}
      </button>}
      {choosing && <>
        {reportRules && <button type="button" data-testid={testid + "-rule"} onClick={() => save("rule")} style={{ ...quiet, padding: "5px 10px", fontSize: 12.5 }}
          title="A group by rule: whoever the report finds, today and every day after.">Keep updating (a rule group)</button>}
        <button type="button" data-testid={testid + "-freeze"} onClick={() => save("freeze")} style={{ ...quiet, padding: "5px 10px", fontSize: 12.5 }}
          title="A hand-kept group of the people on the report now. Its page says how many have changed since.">Freeze today's list (hand-kept)</button>
        <button type="button" onClick={() => setChoosing(false)} style={{ background: "none", border: "none", color: T.ink3, fontSize: 12.5, cursor: "pointer" }}>Cancel</button>
      </>}
      {err && <span role="alert" style={{ fontSize: 12, color: T.ink }}>{err}</span>}
    </span>
  );
}
