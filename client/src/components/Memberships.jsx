// BUILD-101 Part 1 — MEMBERSHIPS.
//
// Two surfaces, one set of rows:
//   · MembershipPanel sits on the person's record beside their giving. It
//     shows the membership they hold (or held), and puts them on a level.
//   · MembersView is Fundraising → Members: the levels with their counts, and
//     every membership, sortable by expiry.
//
// A membership payment is a GIFT (the server writes it through recordGift with
// the level's fair-market value), so nothing here totals money of its own.
// Every count carries its sentence on hover, from the server.

import RemoveMenu from "./RemoveMenu";
import { askConfirm } from "./ConfirmDialog";   // SAFE-4 item 2: Cancel membership asks once
import { offerUndo } from "./EditHistory";
import { MailTypeSwitches } from "./MailTypes";   // SEND-GATE-2: the same switch as Settings
import { Figure } from "./Figure";
import { useState, useEffect } from "react";
import { apiFetch } from "../api";
import { downloadFile } from "../lib/downloadFile";   // HOUSE-2: it always says what happened
import { T } from "./shared";
import { errorMessage } from "../lib/domainError";
import { displayDate } from "../../../shared/displayDate";
import { endWords } from "../../../shared/membership";   // HONEST-13 item 2: a canceled one shows the day it was canceled
import { isPlainLeftClick } from "../lib/appUrls";
import PhotoField from "./PhotoField";
import { displayOrgDate } from "../lib/orgDay";
import { AddMemberForm } from "./AddMember";
import MembershipSetup from "./MembershipSetup";   // MEMBERS-3: the steps to a live page, and the line for the org's website   // HONEST-11 item 1: a member is added from Memberships too
import AmountInput from "./inputs/AmountInput";   // FIX-70 item 4: the one money box
import { amountsOk } from "../lib/amountInput";
import { useLive } from "../lib/liveRead";   // FIX-71 item 2

const STATUS_LABEL = { active: "Active", grace: "Grace", lapsed: "Lapsed", cancelled: "Canceled", renewed: "Renewed" };
const STATUS_COLOR = { active: T.greenText, grace: T.brassText, lapsed: T.ink3, cancelled: T.ink3, renewed: T.ink3 };
const usd = n => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const inp = { border: "1px solid " + T.bg3, borderRadius: 8, padding: "6px 10px", fontSize: 12, color: T.ink, background: T.white };
const quietBtn = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "6px 12px", fontSize: 12, fontWeight: 700, color: T.ink, cursor: "pointer" };
// PROFILE-1 (header) — the About card's one small link per cell.
const aboutLink = { background: "none", border: "none", padding: 0, color: T.greenText, fontSize: 12.5, fontWeight: 700, textDecoration: "underline", cursor: "pointer", fontFamily: "inherit" };
const primaryBtn = { background: T.gold500, border: "none", borderRadius: 8, padding: "7px 14px", fontSize: 12, fontWeight: 700, color: T.onBrass, cursor: "pointer" };
const newKey = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : String(Date.now()) + Math.random());

function StatusPill({ status }) {
  return <span style={{ fontSize: 11, fontWeight: 700, color: STATUS_COLOR[status] || T.ink3 }}>{STATUS_LABEL[status] || status}</span>;
}

// ── On the person's record ──────────────────────────────────────────────────
export function MembershipPanel({ donor, isReadOnly, onChanged, bare = false }) {
  const [data, setData] = useState(null);
  const [levels, setLevels] = useState([]);
  const [form, setForm] = useState(null); // {levelId, paymentMethod, key}
  const [msg, setMsg] = useState("");
  const load = () => {
    apiFetch(`/donors/${donor.id}/memberships`).then(setData).catch(() => setData(null));
    apiFetch("/membership-levels").then(r => setLevels((r.levels || []).filter(l => l.active))).catch(() => setLevels([]));
  };
  useEffect(() => { load(); }, [donor.id]);
  useLive("profile.membership", ["person", "gift", "org"], load);
  // An org that sells no memberships sees nothing here.
  // PROFILE-1 (header): `bare` is the About card's cell, which carries its own
  // heading, so the panel draws only its value and its one link.
  // HONEST-11 item 1: with no level for sale, the cell says why there is no Add, rather than nothing.
  if (!data || (!data.memberships.length && !levels.length)) return bare && data
    ? <div data-testid="membership-panel" data-empty="1" style={{ fontSize: 13, color: T.ink3 }}>Not a member yet.{!isReadOnly && <span data-testid="membership-no-level"> No level is for sale: add one on Memberships first.</span>}</div> : null;
  const cur = data.current;
  // One form, two acts: joining (no current membership) or renewing the one
  // they hold. A renewal's new term starts the day after the old one ends.
  const join = async () => {
    setMsg("");
    try {
      const body = JSON.stringify({ levelId: form.levelId, paymentMethod: form.paymentMethod || null, idempotencyKey: form.key });
      const r = form.renew
        ? await apiFetch(`/memberships/${cur.id}/renew`, { method: "POST", body })
        : await apiFetch(`/donors/${donor.id}/memberships`, { method: "POST", body });
      setForm(null); setMsg(r?.sentence || ""); load(); onChanged && onChanged();
    } catch (e) { setMsg(errorMessage(e, "That membership did not save.")); }
  };
  // SAFE-4 item 2: Cancel membership, today or at term end, with Undo (server/memberships/cancel.js words the confirm).
  const cancelIt = async () => {
    setMsg("");
    try {
      const q = await apiFetch(`/memberships/${cur.id}/cancel`);
      const a = await askConfirm({ title: q.title, body: q.body, yes: q.today, alt: q.termLabel || undefined, no: "Keep it", danger: true });
      if (!a) return;
      const r = await apiFetch(`/memberships/${cur.id}/cancel`, { method: "POST", body: JSON.stringify({ when: a === "alt" ? "term_end" : "today" }) });
      setMsg(r.sentence || ""); load(); onChanged && onChanged();
      if (r.undo) offerUndo({ message: r.sentence, listed: true, undoAction: async () => {
        const y = await apiFetch(r.undo.path, { method: "POST", body: JSON.stringify(r.undo.body || {}) }); setMsg((y && y.sentence) || ""); load(); onChanged && onChanged(); return y; } }, "membership");
    } catch (e) { setMsg(errorMessage(e, "The membership was not canceled.")); }
  };
  const chosen = form && levels.find(l => l.id === form.levelId);
  // FIX-14 Part 3 — never a member and nothing being typed: one line and its add button.
  if (!data.memberships.length && !form) return (
    <div data-testid="membership-panel" data-empty="1" style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: bare ? 0 : "4px 2px" }}>
      {!bare && <span style={{ fontSize: 10, fontWeight: 800, color: T.ink3 }}>Membership</span>}
      <span style={{ fontSize: bare ? 13 : 12.5, color: T.ink3 }}>Not a member yet.</span>
      {!isReadOnly && levels.length > 0 && <button style={bare ? aboutLink : { ...quietBtn, marginLeft: "auto" }} data-testid="membership-add"
        onClick={() => setForm({ levelId: levels[0].id, paymentMethod: "", key: newKey() })}>Add a membership</button>}
      {msg && <div style={{ fontSize: 12, color: T.ink3, width: "100%" }}>{msg}</div>}
    </div>
  );
  return (
    <div data-testid="membership-panel" style={bare ? { display: "flex", flexDirection: "column", gap: 8 } : { background: T.white, border: "1px solid " + T.bg3, borderRadius: 12, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 10 }}>
      {!bare && <span style={{ fontSize: 10, fontWeight: 800, color: T.ink3 }}>Membership</span>}
      {cur ? (
        <div data-testid="membership-current" title={data.sentence} aria-label={data.sentence} tabIndex={0}>
          <span style={{ fontSize: 16, fontWeight: 800, color: T.ink }}>{cur.level_name}</span>{" "}
          <StatusPill status={cur.status} />
          <div style={{ fontSize: 12, color: T.ink3 }}>
            Member since {displayDate(cur.joined_on)}{cur.expires_on ? ` · through ${displayDate(cur.expires_on)}` : " · lifetime"}
          </div>
          {cur.ends_at_term && <div data-testid="membership-ends" style={{ fontSize: 12, color: T.ink }}>Ends {displayDate(cur.expires_on)} and won't renew.</div>}
        </div>
      ) : (
        <div style={{ fontSize: 13, color: T.ink3 }}>
          {data.memberships.length ? "Not a current member." : "Not a member yet."}
        </div>
      )}
      {data.memberships.filter(m => !cur || m.id !== cur.id).slice(0, 4).map(m => (
        <div key={m.id} style={{ display: "flex", gap: 8, fontSize: 12, color: T.ink }}>
          <span>{m.level_name}</span><StatusPill status={m.status} />
          <span style={{ color: T.ink3, marginLeft: "auto" }}>{m.status === "cancelled" ? `${displayDate(m.starts_on)} · ${endWords({ status: m.status, canceledOn: m.canceled_on }, displayDate)}` : `${displayDate(m.starts_on)}${m.expires_on ? ` to ${displayDate(m.expires_on)}` : ""}`}</span>
        </div>))}
      {!isReadOnly && !cur && levels.length > 0 && !form && (
        <button style={{ ...quietBtn, alignSelf: "flex-start" }} data-testid="membership-add"
          onClick={() => setForm({ levelId: levels[0].id, paymentMethod: "", key: newKey() })}>Add a membership</button>)}
      {cur && !form && (
        <button style={{ background: "transparent", border: "none", color: T.greenText, fontSize: 12, fontWeight: 700, cursor: "pointer", alignSelf: "flex-start", padding: 0 }}
          data-testid="membership-card"
          onClick={() => downloadFile(`/memberships/${cur.id}/card.pdf`, "member-card.pdf", { open: true })}>Member card (PDF)</button>)}
      {!isReadOnly && cur && cur.expires_on && levels.length > 0 && !form && (
        <button style={{ ...quietBtn, alignSelf: "flex-start" }} data-testid="membership-renew"
          onClick={() => setForm({ renew: true, levelId: levels.some(l => l.id === cur.level_id) ? cur.level_id : levels[0].id, paymentMethod: "", key: newKey() })}>Renew</button>)}
      {!isReadOnly && cur && !form && (
        <button style={{ ...quietBtn, alignSelf: "flex-start" }} data-testid="membership-cancel" onClick={cancelIt}>Cancel membership</button>)}
      {form && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <select value={form.levelId} onChange={e => setForm({ ...form, levelId: e.target.value })} style={inp} data-testid="membership-level">
              {levels.map(l => <option key={l.id} value={l.id}>{l.name} · {usd(l.price)} · {l.termLabel}</option>)}
            </select>
            <select value={form.paymentMethod} onChange={e => setForm({ ...form, paymentMethod: e.target.value })} style={inp}>
              <option value="">How was it paid?</option>
              {["check", "cash", "card", "bank transfer", "other"].map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
          {chosen && <div style={{ fontSize: 12, color: T.ink3 }}>{chosen.fmvSentence} It is recorded as a {usd(chosen.price)} gift.
            {form.renew && cur?.expires_on ? ` The new term starts the day after ${displayDate(cur.expires_on)}.` : ""}</div>}
          <div style={{ display: "flex", gap: 6 }}>
            <button style={primaryBtn} onClick={join} data-testid="membership-save">{form.renew ? "Record renewal" : "Record membership"}</button>
            <button style={quietBtn} onClick={() => setForm(null)}>Cancel</button>
          </div>
        </div>)}
      {msg && <div role="status" style={{ fontSize: 12, color: T.ink3 }}>{msg}</div>}
    </div>
  );
}

// ── Fundraising → Members ───────────────────────────────────────────────────
// FIX-20 Part 8: isAdmin defaults to FALSE. The admin-only controls (Add a
// level, reorder, the renewal and grace settings, price, value and term) are
// hidden or locked for anyone else; the server refuses them anyway.
export function MembersView({ isReadOnly, isAdmin = false, onNavigate, orgSlug = "" }) {
  const [levels, setLevels] = useState(null);
  const [list, setList] = useState(null);
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState("expiry_asc");
  const [draft, setDraft] = useState(null); // new level form
  const [edit, setEdit] = useState(null);   // PARITY-2 Part 1: one level being edited
  const [msg, setMsg] = useState("");
  const [settings, setSettings] = useState(null);
  const [lapsed, setLapsed] = useState(null);
  const [cover, setCover] = useState(null);   // FIX-41
  const [adding, setAdding] = useState(false);   // HONEST-11: the Add a member form
  const [memberMsg, setMemberMsg] = useState("");
  const loadLevels = () => apiFetch("/membership-levels").then(r => setLevels(r.levels || [])).catch(() => setLevels([]));
  const loadList = () => {
    const qs = new URLSearchParams(); if (status) qs.set("status", status); if (sort === "expiry_desc") qs.set("sort", "expiry_desc");
    apiFetch("/memberships?" + qs.toString()).then(setList).catch(() => setList({ members: [], byStatus: {}, sentence: "" }));
  };
  useEffect(() => { loadLevels(); apiFetch("/org/membership-settings").then(setSettings).catch(() => setSettings(null));
    apiFetch("/pictures/membership_cover/org").then(r => setCover(r.picture)).catch(() => setCover(null)); }, []);
  const saveSettings = async patch => {
    setMsg("");
    try { await apiFetch("/org/membership-settings", { method: "PUT", body: JSON.stringify(patch) }); setSettings(await apiFetch("/org/membership-settings")); }
    catch (e) { setMsg(errorMessage(e, "That setting did not save.")); }
  };
  useEffect(() => { loadList(); }, [status, sort]);
  // Lapsed members are their own list (Part 3): who, which level, when, how
  // many years, and whether they still give. Never a filter on the donor list.
  useEffect(() => { if (status === "lapsed") apiFetch("/memberships/lapsed").then(setLapsed).catch(() => setLapsed({ members: [], sentence: "" })); }, [status]);
  useLive("memberships.list", ["person", "gift", "org"], () => { loadList(); loadLevels(); if (status === "lapsed") apiFetch("/memberships/lapsed").then(setLapsed).catch(() => {}); });
  const saveLevel = async () => {
    if (!amountsOk(draft.price, draft.fmv)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    setMsg("");
    try {
      const r = await apiFetch("/membership-levels", { method: "POST", body: JSON.stringify({ ...draft, benefits: String(draft.benefits || "").split("\n") }) });
      setDraft(null); setMsg(r.sentence || ""); loadLevels();
    } catch (e) { setMsg(errorMessage(e, "That level did not save.")); }
  };
  // PARITY-2 Part 1: edit a level's words, hide it from the public page, and
  // set the page's order. The server decides who may change what: price,
  // value, term and scope stay with an admin.
  const saveEdit = async () => {
    if (!amountsOk(edit.price, edit.fmv)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    setMsg("");
    try {
      const r = await apiFetch(`/membership-levels/${edit.id}`, { method: "PUT", body: JSON.stringify({ ...edit, benefits: String(edit.benefits || "").split("\n") }) });
      setEdit(null); setMsg(r.sentence || "Saved."); loadLevels();
    } catch (e) { setMsg(errorMessage(e, "That level did not save.")); }
  };
  const setHidden = async (l, hidden) => {
    setMsg("");
    try { await apiFetch(`/membership-levels/${l.id}`, { method: "PUT", body: JSON.stringify({ hidden }) });
      setMsg(hidden ? `${l.name} is off the membership page. Its own join link still works.` : `${l.name} is back on the membership page.`); loadLevels(); }
    catch (e) { setMsg(errorMessage(e, "That did not save.")); }
  };
  // MEMBERS-3 item 4: the one level the page sets apart. Admin-only on the server too.
  const setHighlight = async (l, on) => {
    setMsg("");
    try { const r = await apiFetch(`/membership-levels/${l.id}/highlight`, { method: "PUT", body: JSON.stringify({ highlighted: on }) }); setMsg(r.sentence || ""); loadLevels(); }
    catch (e) { setMsg(errorMessage(e, "That did not save.")); }
  };
  const move = async (i, dir) => {
    const ids = levels.map(x => x.id);
    const j = i + dir; if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    setMsg("");
    try { await apiFetch("/membership-levels/order", { method: "PUT", body: JSON.stringify({ ids }) }); loadLevels(); }
    catch (e) { setMsg(errorMessage(e, "The order did not save.")); }
  };
  const pageUrl = orgSlug ? `${window.location.origin}/give/${orgSlug}?memberships` : "";
  if (!levels || !list) return <div style={{ padding: 48, textAlign: "center", color: T.ink3, fontSize: 13 }}>Loading…</div>;
  const by = list.byStatus || {};
  return (
    <div data-testid="members-view" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <MembershipSetup where="members" isAdmin={isAdmin} isReadOnly={isReadOnly} refreshKey={levels.map(l => `${l.id}${l.active}${l.hidden}`).join()}
        onAddLevel={() => setDraft({ name: "", price: "", fmv: "", term: "12_months", scope: "individual", benefits: "", description: "" })} />
      {/* SEND-GATE-2: renewals send nothing on their own; a renewal note is a journey step. */}
      <div style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5 }}>Steward doesn't email renewals on its own. A renewal note goes as a journey step, or as a draft you send.
        <MailTypeSwitches keys={["journey_steps"]} from="memberships" /></div>
      <div style={{ display: "flex", gap: 28, flexWrap: "wrap" }} title={list.sentence} aria-label={list.sentence} tabIndex={0} data-testid="members-counts">
        {/* REPORTS-4: the count opens the memberships it counts; the label
            under it still filters the list. Two controls, never one nested
            in the other. */}
        {["active", "grace", "lapsed", "cancelled"].map(s => (
          <div key={s} style={{ textAlign: "left", borderBottom: status === s ? "2px solid " + T.gold500 : "2px solid transparent" }}>
            <div style={{ fontSize: 26, fontFamily: "var(--font-serif)", fontWeight: 800, color: T.ink }}>{list.byStatusSource?.[s]
              ? <Figure variant="inline" kind="count" value={by[s] || 0} label={`${STATUS_LABEL[s]} members`} source={list.byStatusSource[s]} />
              : (by[s] || 0)}</div>
            <button onClick={() => setStatus(status === s ? "" : s)} aria-pressed={status === s}
              style={{ background: "transparent", border: "none", padding: 0, fontSize: 12, color: T.ink3, cursor: "pointer", fontFamily: "inherit", textDecoration: status === s ? "none" : "underline dotted" }}>{STATUS_LABEL[s]}</button>
          </div>))}
      </div>
      {/* HONEST-16: what the counts leave out, named */}
      {list.leftOut?.sentence && <div data-testid="members-left-out" style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5, marginTop: -8 }}>{list.leftOut.sentence}</div>}

      {settings && (
        <div data-testid="membership-settings" style={{ fontSize: 13, color: T.ink2, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <span>A renewal thread opens</span>
          <input type="number" min="0" max="365" defaultValue={settings.renewalDays} disabled={!isAdmin || isReadOnly} aria-label="Renewal window in days"
            onBlur={e => Number(e.target.value) !== settings.renewalDays && saveSettings({ renewalDays: e.target.value })} style={{ ...inp, width: 64 }} />
          <span>days before a membership expires; an expired one stays in grace for</span>
          <input type="number" min="0" max="365" defaultValue={settings.graceDays} disabled={!isAdmin || isReadOnly} aria-label="Grace period in days"
            onBlur={e => Number(e.target.value) !== settings.graceDays && saveSettings({ graceDays: e.target.value })} style={{ ...inp, width: 64 }} />
          <span>days, then lapses. Steward drafts the renewal note; nothing is sent.</span>
        </div>)}

      {/* FIX-41: the membership page's cover photo, at the top of what shapes the page. */}
      <section data-testid="editor-cover" style={{ maxWidth: 520 }}>
        <h3 style={{ margin: "0 0 6px", fontSize: 16, color: T.ink }}>Membership page cover photo</h3>
        <PhotoField variant="cover" name="Become a member" disabled={isReadOnly} testid="editor-cover-photo" value={cover}
          onChange={async p => { setMsg(""); try { const r = await apiFetch("/pictures/membership_cover/org", { method: "PUT", body: JSON.stringify({ picture: p }) }); setCover(r.picture); setMsg(p ? "The cover photo is on your membership page." : "The cover photo is off your membership page."); } catch (e) { setMsg(errorMessage(e, "That photo did not save.")); } }} />
      </section>

      <section>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
          <h3 style={{ margin: 0, fontSize: 16, color: T.ink }}>Levels</h3>
          {isAdmin && !isReadOnly && !draft && (
            <button style={quietBtn} data-testid="level-add" onClick={() => setDraft({ name: "", price: "", fmv: "", term: "12_months", scope: "individual", benefits: "", description: "" })}>Add a level</button>)}
        </div>
        {pageUrl && levels.some(l => l.active && !l.hidden) && (
          <div style={{ fontSize: 13, color: T.ink2, marginBottom: 8 }}>Your membership page lists every level that is for sale and not hidden, in this order.</div>)}
        {!levels.length && !draft && (
          <div style={{ fontSize: 13, color: T.ink3 }}>No levels yet. Add one with its price, its term and the value of what members receive, and receipts will state the deductible part.</div>)}
        {levels.map((l, i) => {
          const c = l.counts || {};
          const linkBtn = { background: "transparent", border: "none", color: T.greenText, fontSize: 12, fontWeight: 700, cursor: "pointer", padding: 0 };
          return (
            <div key={l.id}>
            <div data-testid="level-row" style={{ display: "flex", gap: 14, alignItems: "baseline", flexWrap: "wrap", padding: "8px 0", borderBottom: "1px solid " + T.bg3, opacity: l.active ? 1 : 0.6 }}>
              {isAdmin && !isReadOnly && (
                <span style={{ display: "inline-flex", gap: 2 }}>
                  <button style={{ ...linkBtn, color: T.ink3, minWidth: 32, minHeight: 32 }} aria-label={`Move ${l.name} up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                  <button style={{ ...linkBtn, color: T.ink3, minWidth: 32, minHeight: 32 }} aria-label={`Move ${l.name} down`} disabled={i === levels.length - 1} onClick={() => move(i, 1)}>↓</button>
                </span>)}
              <span style={{ fontWeight: 700, color: T.ink, minWidth: 140 }}>{l.name}{!l.active ? " (retired)" : l.hidden ? " (hidden)" : ""}</span>
              <span style={{ fontSize: 13, color: T.ink }} title={l.fmvSentence} aria-label={l.fmvSentence} tabIndex={0}>{usd(l.price)} · {l.termLabel}</span>
              <span style={{ fontSize: 12, color: T.ink3 }}>{l.scope === "household" ? "Household" : "Individual"}</span>
              {orgSlug && l.active && <button style={{ background: "transparent", border: "none", color: T.greenText, fontSize: 12, fontWeight: 700, cursor: "pointer" }}
                data-testid="level-link"
                onClick={async () => { const url = `${window.location.origin}/give/${orgSlug}?membership=${l.id}`;
                  try { await navigator.clipboard.writeText(url); setMsg(`Link copied: ${url}`); } catch { setMsg(url); } }}>Copy join link</button>}
              {!isReadOnly && l.active && (
                <button style={linkBtn} data-testid="level-hide" onClick={() => setHidden(l, !l.hidden)}>{l.hidden ? "Show on page" : "Hide from page"}</button>)}
              {isAdmin && !isReadOnly && l.active && !l.hidden && (
                <button style={{ ...linkBtn, color: l.highlighted ? T.ink : T.greenText }} data-testid="level-highlight" aria-pressed={!!l.highlighted}
                  onClick={() => setHighlight(l, !l.highlighted)}>{l.highlighted ? "Highlighted · undo" : "Highlight"}</button>)}
              <RemoveMenu kind="membership_level" id={l.id} disabled={isReadOnly || !isAdmin || !l.active} onDone={loadLevels} />
              {!isReadOnly && (
                <button style={linkBtn} data-testid="level-edit"
                  onClick={() => setEdit({ id: l.id, name: l.name, description: l.description || "", benefits: (l.benefits || []).join("\n"),
                                           price: l.price, fmv: l.fmv, term: l.term, scope: l.scope })}>Edit</button>)}
              <span style={{ fontSize: 12, color: T.ink3, marginLeft: "auto" }}
                title="People holding this level now, and people whose membership at this level has lapsed.">
                {c.active + c.grace} current · {c.lapsed} lapsed
              </span>
            </div>
            {edit && edit.id === l.id && (
              <div data-testid="level-edit-form" style={{ display: "flex", flexDirection: "column", gap: 6, margin: "10px 0", maxWidth: 560 }}>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <input aria-label="Level name" value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} style={{ ...inp, width: 160 }} />
                  <AmountInput aria-label="Price" value={edit.price} disabled={!isAdmin} onChange={e => setEdit({ ...edit, price: e.target.value })} style={{ ...inp, width: 90 }} />
                  <AmountInput aria-label="Value of benefits" value={edit.fmv} disabled={!isAdmin} onChange={e => setEdit({ ...edit, fmv: e.target.value })} style={{ ...inp, width: 130 }} />
                  <select aria-label="Term" value={edit.term} disabled={!isAdmin} onChange={e => setEdit({ ...edit, term: e.target.value })} style={inp}>
                    <option value="12_months">12 months</option><option value="1_month">Monthly</option><option value="calendar_year">Calendar year</option><option value="lifetime">Lifetime</option>
                  </select>
                </div>
                {/* FIX-41: an optional small picture on the level's card. It saves at once. */}
                <PhotoField variant="small" name={edit.name} testid="level-picture" value={l.picture}
                  onChange={async p => { try { await apiFetch(`/pictures/membership_level/${l.id}`, { method: "PUT", body: JSON.stringify({ picture: p }) }); loadLevels(); } catch (e) { setMsg(errorMessage(e, "That photo did not save.")); } }} />
                <textarea aria-label="Description" placeholder="A sentence or two for the card on your membership page" rows={2} value={edit.description} onChange={e => setEdit({ ...edit, description: e.target.value })} style={{ ...inp, fontFamily: "inherit" }} />
                <textarea aria-label="Benefits" placeholder="Benefits, one per line" rows={3} value={edit.benefits} onChange={e => setEdit({ ...edit, benefits: e.target.value })} style={{ ...inp, fontFamily: "inherit" }} />
                {!isAdmin && <div style={{ fontSize: 12, color: T.ink3 }}>An admin sets a level's price, the value of its benefits and its term.</div>}
                <div style={{ display: "flex", gap: 6 }}>
                  <button style={primaryBtn} onClick={saveEdit} data-testid="level-edit-save">Save</button>
                  <button style={quietBtn} onClick={() => setEdit(null)}>Cancel</button>
                </div>
              </div>)}
            </div>);
        })}
        {draft && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 10, maxWidth: 560 }}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <input placeholder="Level name" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} style={{ ...inp, width: 160 }} />
              <AmountInput placeholder="Price" value={draft.price} onChange={e => setDraft({ ...draft, price: e.target.value })} style={{ ...inp, width: 90 }} />
              <AmountInput placeholder="Value of benefits" value={draft.fmv} onChange={e => setDraft({ ...draft, fmv: e.target.value })} style={{ ...inp, width: 130 }} />
              <select value={draft.term} onChange={e => setDraft({ ...draft, term: e.target.value })} style={inp}>
                <option value="12_months">12 months</option><option value="1_month">Monthly</option><option value="calendar_year">Calendar year</option><option value="lifetime">Lifetime</option>
              </select>
              <select value={draft.scope} onChange={e => setDraft({ ...draft, scope: e.target.value })} style={inp}>
                <option value="individual">Individual</option><option value="household">Household</option>
              </select>
            </div>
            <textarea placeholder="A sentence or two for the card on your membership page" rows={2} value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} style={inp} />
            <textarea placeholder="Benefits, one per line" rows={3} value={draft.benefits} onChange={e => setDraft({ ...draft, benefits: e.target.value })} style={inp} />
            <div style={{ fontSize: 12, color: T.ink3 }}>The value of benefits is your number. Steward never estimates it; at $0 receipts call the whole payment deductible.</div>
            <div style={{ display: "flex", gap: 6 }}>
              <button style={primaryBtn} onClick={saveLevel} data-testid="level-save">Save level</button>
              <button style={quietBtn} onClick={() => setDraft(null)}>Cancel</button>
            </div>
          </div>)}
        {msg && <div role="status" style={{ fontSize: 12, color: T.ink3, marginTop: 6 }}>{msg}</div>}
      </section>

      <section>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
          <h3 style={{ margin: 0, fontSize: 16, color: T.ink }}>Members{status ? ` · ${STATUS_LABEL[status]}` : ""}</h3>
          {!isReadOnly && !adding && (
            <button style={quietBtn} data-testid="member-add" onClick={() => { setMemberMsg(""); setAdding(true); }}>Add a member</button>)}
          <button style={{ ...quietBtn, marginLeft: "auto" }} data-testid="directory-csv"
            onClick={() => downloadFile("/reports/members-directory?format=csv", "members-directory.csv")}>Directory CSV</button>
          {/* HONEST-11 item 1: a PDF of this list, the way a report downloads, in place of the browser's print flow. */}
          <button style={quietBtn} data-testid="members-pdf"
            onClick={() => { const qs = new URLSearchParams(); if (status) qs.set("status", status); if (sort === "expiry_desc") qs.set("sort", "expiry_desc");
              downloadFile("/memberships/list.pdf?" + qs.toString(), "members.pdf"); }}>Download PDF</button>
          <select value={sort} onChange={e => setSort(e.target.value)} style={inp} aria-label="Sort by expiry">
            <option value="expiry_asc">Expiring soonest</option><option value="expiry_desc">Expiring latest</option>
          </select>
        </div>
        {adding && <AddMemberForm levels={levels} onCancel={() => setAdding(false)}
          onDone={sentence => { setAdding(false); setMemberMsg(sentence); loadList(); loadLevels(); }} />}
        {memberMsg && !adding && <div role="status" data-testid="members-msg" style={{ fontSize: 12, color: T.ink3, margin: "0 0 8px" }}>{memberMsg}</div>}
        {status === "lapsed" && lapsed && (
          <div data-testid="lapsed-members" title={lapsed.sentence} style={{ overflowX: "auto" }}>
            {!lapsed.members.length && <div style={{ fontSize: 13, color: T.ink3 }}>No lapsed members. When a membership passes its grace period, the person appears here.</div>}
            {lapsed.members.length > 0 && (
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead><tr style={{ textAlign: "left", color: T.ink3, fontSize: 11 }}>
                  <th style={{ padding: "6px 8px" }}>Member</th><th style={{ padding: "6px 8px" }}>Level</th>
                  <th style={{ padding: "6px 8px" }}>Lapsed</th>
                  <th style={{ padding: "6px 8px" }} title="The membership terms they held.">Years as a member</th>
                  <th style={{ padding: "6px 8px" }} title="A gift that was not a membership payment.">Still gives</th>
                </tr></thead>
                <tbody>{lapsed.members.map(m => (
                  <tr key={m.id} data-testid="lapsed-row" style={{ borderTop: "1px solid " + T.bg3 }}>
                    <td style={{ padding: "8px" }}>
                      <a href={`/donors/${m.donor_id}`} onClick={e => { if (onNavigate && isPlainLeftClick(e)) { e.preventDefault(); onNavigate("donors", { selectDonorId: m.donor_id }); } }}
                        style={{ color: T.ink, fontWeight: 600, textDecoration: "none" }}>{m.donor_name}</a>
                    </td>
                    <td style={{ padding: "8px", color: T.ink }}>{m.level_name}</td>
                    <td style={{ padding: "8px", color: T.ink3 }}>{displayDate(m.lapsed_on)}</td>
                    <td style={{ padding: "8px", color: T.ink }}>{m.membership_years}</td>
                    <td style={{ padding: "8px", color: T.ink3 }}>{m.lastGiftDate ? `Yes, last gift ${displayDate(m.lastGiftDate)}` : "No"}</td>
                  </tr>))}</tbody>
              </table>)}
          </div>)}
        {status !== "lapsed" && !list.members.length && <div style={{ fontSize: 13, color: T.ink3 }}>No members{status ? ` who are ${STATUS_LABEL[status].toLowerCase()}` : " yet"}. Click "Add a member" to add one.</div>}
        <div style={{ overflowX: "auto" }}>
          {status !== "lapsed" && list.members.length > 0 && (
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead><tr style={{ textAlign: "left", color: T.ink3, fontSize: 11 }}>
                <th style={{ padding: "6px 8px" }}>Member</th><th style={{ padding: "6px 8px" }}>Level</th>
                <th style={{ padding: "6px 8px" }}>Status</th><th style={{ padding: "6px 8px" }}>Joined</th><th style={{ padding: "6px 8px" }}>Expires</th>
                <th style={{ padding: "6px 8px" }} title="Whether this member has opened their own page, the page with their card, their renewal and their receipts on it.">Their page</th>
              </tr></thead>
              <tbody>{list.members.map(m => (
                <tr key={m.id} data-testid="member-row" style={{ borderTop: "1px solid " + T.bg3 }}>
                  <td style={{ padding: "8px" }}>
                    <a href={`/donors/${m.donor_id}`} onClick={e => { if (onNavigate && isPlainLeftClick(e)) { e.preventDefault(); onNavigate("donors", { selectDonorId: m.donor_id }); } }}
                      style={{ color: T.ink, fontWeight: 600, textDecoration: "none" }}>{m.donor_name}</a>
                  </td>
                  <td style={{ padding: "8px", color: T.ink }}>{m.level_name}</td>
                  <td style={{ padding: "8px" }}><StatusPill status={m.status} /></td>
                  <td style={{ padding: "8px", color: T.ink3 }}>{displayDate(m.joined_on)}</td>
                  <td data-testid="member-ends" style={{ padding: "8px", color: T.ink3 }}>{endWords({ status: m.status, expiresOn: m.expires_on, canceledOn: m.canceled_on }, displayDate)}</td>
                  <td style={{ padding: "8px", color: T.ink3 }} data-testid="member-page-state">
                    {m.yourPageOpenedAt ? `Opened ${displayOrgDate(m.yourPageOpenedAt)}`
                      : m.yourPageSentAt ? `Sent ${displayOrgDate(m.yourPageSentAt)}, not opened`
                      : "Not sent"}
                  </td>
                </tr>))}</tbody>
            </table>)}
        </div>
      </section>
    </div>
  );
}
