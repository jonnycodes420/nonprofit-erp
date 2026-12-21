// HONEST-11 item 1 · ADD A MEMBER, FROM MEMBERSHIPS.
//
// The fleet: "Memberships has no staff-side start path anywhere." A membership
// could be started only from a person's own record, so Memberships → Members
// had no way in. This is that way in: find the person, choose the level and how
// it was paid, and record it. It is the same call the person's record makes
// (POST /donors/:id/memberships), so the payment is one gift through recordGift
// and the membership is the same row either way.
import { useState } from "react";
import { apiFetch } from "../api";
import { T } from "./shared";
import { errorMessage } from "../lib/domainError";
import { usePeoplePicker } from "../lib/people";

const usd = n => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const inp = { border: "1px solid " + T.bg3, borderRadius: 8, padding: "6px 10px", fontSize: 12, color: T.ink, background: T.white };
const quietBtn = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "6px 12px", fontSize: 12, fontWeight: 700, color: T.ink, cursor: "pointer" };
const primaryBtn = { background: T.gold500, border: "none", borderRadius: 8, padding: "7px 14px", fontSize: 12, fontWeight: 700, color: T.onBrass, cursor: "pointer" };
export const PAYMENT_METHODS = ["check", "cash", "card", "bank transfer", "other"];
const newKey = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : String(Date.now()) + Math.random());

// `levels`: the org's levels (only current ones are offered). `onDone(sentence)` after a save.
export function AddMemberForm({ levels, onDone, onCancel }) {
  const forSale = (levels || []).filter(l => l.active);
  const [term, setTerm] = useState("");
  const [who, setWho] = useState(null);
  const [levelId, setLevelId] = useState(forSale[0] ? forSale[0].id : "");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [key] = useState(newKey);
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  const [people, pending] = usePeoplePicker(term, { match: "name", limit: 8, enabled: !who });
  const chosen = forSale.find(l => l.id === levelId);
  if (!forSale.length) return (
    <div data-testid="add-member-form" style={{ fontSize: 13, color: T.ink3 }}>
      No level is for sale yet. Add a level above, then add members to it.
      <button style={{ ...quietBtn, marginLeft: 8 }} onClick={onCancel}>Close</button>
    </div>);
  const save = async () => {
    if (!who || !levelId || saving) return;
    setSaving(true); setErr("");
    try {
      const r = await apiFetch(`/donors/${who.id}/memberships`, { method: "POST",
        body: JSON.stringify({ levelId, paymentMethod: paymentMethod || null, idempotencyKey: key }) });
      onDone && onDone((r && r.sentence) || `${who.name} is a member.`);
    } catch (e) { setErr(errorMessage(e, "That membership did not save.")); }
    setSaving(false);
  };
  return (
    <div data-testid="add-member-form" style={{ display: "flex", flexDirection: "column", gap: 6, margin: "4px 0 12px", maxWidth: 560 }}>
      {!who ? (
        <div>
          <input autoFocus aria-label="Find the person" placeholder="Find the person by name" value={term}
            data-testid="add-member-search" onChange={e => setTerm(e.target.value)} style={{ ...inp, width: 280 }} />
          {people.map(p => (
            <button key={p.id} type="button" data-testid="add-member-pick" onClick={() => { setWho(p); setTerm(""); }}
              style={{ display: "block", background: "none", border: "none", padding: "5px 2px", fontSize: 13, color: T.ink, cursor: "pointer", fontFamily: "inherit", textAlign: "left" }}>{p.name}</button>))}
          {term.trim() && !pending && !people.length && <div style={{ fontSize: 12, color: T.ink3 }}>Nobody by that name. Add the person on Donors first.</div>}
        </div>
      ) : (
        <div style={{ fontSize: 13, color: T.ink }}>
          <span data-testid="add-member-who" style={{ fontWeight: 700 }}>{who.name}</span>{" "}
          <button type="button" style={{ background: "none", border: "none", color: T.greenText, fontSize: 12, fontWeight: 700, cursor: "pointer", padding: 0 }}
            onClick={() => setWho(null)}>Change</button>
        </div>)}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <select value={levelId} onChange={e => setLevelId(e.target.value)} style={inp} aria-label="Level" data-testid="add-member-level">
          {forSale.map(l => <option key={l.id} value={l.id}>{l.name} · {usd(l.price)} · {l.termLabel}</option>)}
        </select>
        <select value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)} style={inp} aria-label="How was it paid?">
          <option value="">How was it paid?</option>
          {PAYMENT_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
        </select>
      </div>
      {chosen && <div style={{ fontSize: 12, color: T.ink3 }}>{chosen.fmvSentence} It is recorded as a {usd(chosen.price)} gift.</div>}
      {err && <div role="alert" style={{ fontSize: 12, color: T.ink }}>{err}</div>}
      <div style={{ display: "flex", gap: 6 }}>
        <button style={{ ...primaryBtn, opacity: who ? 1 : 0.5, cursor: who ? "pointer" : "not-allowed" }} disabled={!who || saving}
          title={who ? undefined : "Find the person first"} onClick={save} data-testid="add-member-save">{saving ? "Saving…" : "Record membership"}</button>
        <button style={quietBtn} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
