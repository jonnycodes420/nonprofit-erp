// client/src/components/PeerToPeer.jsx — BUILD-103 Part 6.
//
// THE SCREEN AN ORG RUNS A WALK FROM. One campaign at a time: what it has
// raised, every team and every fundraiser against their goal, WHO HAS NOT
// RAISED ANYTHING YET so somebody can pick up the phone, and the leaderboard
// the public sees.
//
// Its totals equal the public page's in cents, because both are the same live
// SUM over the same gift rows — never a stored counter. The identity is
// printed on the screen rather than assumed: teams + solo + direct = the page.
import RemoveMenu from "./RemoveMenu";
import { MailTypeSwitches } from "./MailTypes";   // SEND-GATE-2: the same switch as Settings
import PhotoField from "./PhotoField";
import { useState, useEffect, useRef } from "react";
import { apiFetch } from "../api";
import { downloadFile } from "../lib/downloadFile";   // HOUSE-2: it always says what happened
import { T, Card } from "./shared";
import { errorMessage } from "../lib/domainError";
// PARITY-2 Part 2: a fundraiser's Raised opens the gifts behind it, and the
// coaching drafts come from the one shared module the public side uses.
import { Figure } from "./Figure";
import { coachDrafts, coachMailto } from "../../../shared/p2p.js";
import { displayDate } from "../../../shared/displayDate";
import { offerUndo } from "./EditHistory";
import { askConfirm } from "./ConfirmDialog";   // SAFE-4 item 3: Turn it on asks once
import DateInput from "./inputs/LazyDateInput";   // POLISH-6: the one date box, loaded when first shown
import { endOnName } from "../../../shared/endOnName.js";   // POLISH-12
import AmountInput from "./inputs/AmountInput";   // FIX-70 item 4: the one money box
import { amountsOk } from "../lib/amountInput";
import { useLiveRev, useLive } from "../lib/liveRead";   // FIX-71 item 2

const h = { fontSize: 11, fontWeight: 800, color: T.ink3, marginBottom: 8 };
const btn = primary => ({ background: primary ? T.greenDk : T.white, border: primary ? "none" : "1px solid " + T.bg3,
  borderRadius: 9, padding: "8px 14px", fontSize: 13, fontWeight: 700, color: primary ? T.white : T.ink,
  cursor: "pointer", fontFamily: "inherit" });
const inp = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "7px 9px", fontSize: 13, color: T.ink };

const money = cents => {
  const n = Math.round(Number(cents) || 0) / 100;
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
};

// FIX-7 Part 3.3 — "$950 of $500" reads as a mistake the first time and as
// arithmetic the second. Past the goal, the sentence says so in the one action
// colour; short of it, the fraction is the honest shape.
function goalLine(raisedCents, goalCents) {
  if (!goalCents) return <span>{money(raisedCents)}</span>;
  if (raisedCents > goalCents) return (
    <span style={{ color: T.greenDk, fontWeight: 700 }}>{money(raisedCents)}, goal {money(goalCents)} passed</span>);
  return <span>{money(raisedCents)} of {money(goalCents)}</span>;
}


// ── PARITY-2 Part 2 · ONE FUNDRAISER, OPENED ────────────────────────────
// Their gifts (every row, footing to the total in cents), their page's words
// for staff to correct, and four coaching drafts. Steward sends none of the
// drafts: each is text with a Copy button and a mailto: that opens the staff
// member's own mail client addressed to the fundraiser.
function FundraiserDetail({ f, page, orgSlug, canEdit, onSaved }) {
  const [g, setG] = useState(null);
  const [err, setErr] = useState("");
  const [edit, setEdit] = useState(null);
  const [copied, setCopied] = useState("");
  const liveRev = useLiveRev("p2p.fundraiser-gifts", ["gift"]);
  useEffect(() => {
    apiFetch(`/peer-fundraisers/${f.id}/gifts`).then(setG).catch(e => setErr(errorMessage(e, "Their gifts did not load.")));
  }, [f.id, liveRev]);
  const save = async () => {
    if (!amountsOk(edit.goal)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    setErr("");
    try {
      await apiFetch(`/peer-fundraisers/${f.id}`, { method: "PUT", body: JSON.stringify({
        name: edit.name, story: edit.story,
        personalGoalAmount: edit.goal === "" ? null : edit.goal }) });
      setEdit(null); onSaved(`${edit.name}'s page is saved.`);
    } catch (e) { setErr(errorMessage(e, "That did not save.")); }
  };
  const link = orgSlug ? `${window.location.origin}/give/${orgSlug}/${page.slug}/${f.slug}` : "";
  const drafts = coachDrafts({ fundraiserName: f.name, orgName: page.orgName || "", causeName: page.title,
    goalCents: f.goalCents, raisedCents: f.raisedCents, link, daysLeft: page.daysLeft });
  const copy = d => {
    const text = `Subject: ${d.subject}\n\n${d.body}`;
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => setCopied(d.key)).catch(() => setCopied(""));
  };
  return (
    <div data-testid="p2p-fundraiser-detail" style={{ width: "100%", background: T.bg2, border: "1px solid " + T.bg3, borderRadius: 10,
      padding: "12px 14px", margin: "6px 0 4px", display: "flex", flexDirection: "column", gap: 14 }}>
      {err && <div role="status" style={{ fontSize: 12.5, color: T.ink }}>{err}</div>}
      <div>
        <div style={h}>Gifts through {f.name.split(" ")[0]}'s page</div>
        {!g && !err && <div style={{ fontSize: 12.5, color: T.ink3 }}>Loading…</div>}
        {g && !g.gifts.length && <div style={{ fontSize: 12.5, color: T.ink3 }}>No gifts through this page yet.</div>}
        {g && g.gifts.map(x => (
          <div key={x.id} data-testid="p2p-fundraiser-gift" style={{ display: "flex", gap: 10, fontSize: 12.5, color: T.ink, padding: "3px 0" }}>
            <span style={{ minWidth: 96, color: T.ink3 }}>{displayDate(x.date) || x.date}</span>
            <span style={{ flex: 1 }}>{x.donorName}{x.shownPublicly ? "" : <span style={{ color: T.ink3 }}> (Anonymous on the page)</span>}</span>
            <span style={{ fontWeight: 700 }}>{money(x.amountCents)}</span>
          </div>))}
        {g && g.gifts.length > 0 && (
          <div style={{ display: "flex", gap: 10, fontSize: 12.5, borderTop: "1px solid " + T.bg3, paddingTop: 4, marginTop: 2 }}>
            <span style={{ flex: 1 }}>Total</span><strong data-testid="p2p-fundraiser-gift-total" data-cents={g.totalCents}>{money(g.totalCents)}</strong>
          </div>)}
        {g && <div style={{ fontSize: 11.5, color: T.ink3, marginTop: 4, lineHeight: 1.5 }}>{g.sentence}</div>}
      </div>

      {canEdit && (edit ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={h}>Their page</div>
          {/* FIX-41: the page's cover photo, first, through the one picture control. It saves at once. */}
          <div style={{ maxWidth: 420 }} data-testid="editor-cover">
            <PhotoField variant="cover" name={edit.name} testid="editor-cover-photo"
              value={edit.cover || (edit.imageUrl ? { url: edit.imageUrl } : null)}
              onChange={async p => { setErr(""); try { const r = await apiFetch(`/pictures/p2p_cover/${f.id}`, { method: "PUT", body: JSON.stringify({ picture: p }) }); setEdit(x => ({ ...x, cover: r.picture, imageUrl: r.picture ? r.picture.url : "" })); } catch (e) { setErr(errorMessage(e, "That photo did not save.")); } }} />
          </div>
          <input aria-label="Name" value={edit.name} onChange={e => setEdit(x => ({ ...x, name: e.target.value }))} style={inp} />
          <textarea aria-label="Story" rows={4} value={edit.story} onChange={e => setEdit(x => ({ ...x, story: e.target.value }))} style={{ ...inp, fontFamily: "inherit" }} />
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <AmountInput aria-label="Goal" placeholder="Goal ($)" value={edit.goal} onChange={e => setEdit(x => ({ ...x, goal: e.target.value }))} style={{ ...inp, width: 110 }} />
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button style={btn(true)} onClick={save} data-testid="p2p-fundraiser-save">Save</button>
            <button style={btn(false)} onClick={() => setEdit(null)}>Cancel</button>
          </div>
          <div style={{ fontSize: 11.5, color: T.ink3 }}>The fundraiser can change these too, from their own manage link. The page address never changes.</div>
        </div>
      ) : (
        <div>
          <button style={btn(false)} data-testid="p2p-fundraiser-edit"
            onClick={() => setEdit({ name: f.name, story: f.story || "", imageUrl: f.imageUrl || "", cover: f.cover || (f.imageUrl ? { url: f.imageUrl, ...(f.imageMeta || f.image_meta || {}) } : null), goal: f.goalCents ? String(f.goalCents / 100) : "" })}>
            Edit their page
          </button>
        </div>
      ))}

      <div>
        <div style={h}>Coach {f.name.split(" ")[0]}</div>
        <div style={{ fontSize: 11.5, color: T.ink3, marginBottom: 8, lineHeight: 1.5 }}>
          Drafts for you to send to the fundraiser yourself. Steward sends none of them: copy one, or open it in your own mail{f.email ? ` addressed to ${f.email}` : ""}.
        </div>
        {drafts.map(d => (
          <details key={d.key} data-testid="p2p-coach-draft" style={{ borderTop: "1px solid " + T.bg3, padding: "6px 0" }}>
            <summary style={{ cursor: "pointer", fontSize: 13, fontWeight: 700, color: T.ink }}>{d.label} <span style={{ fontWeight: 400, color: T.ink3 }}>· {d.when}</span></summary>
            <div style={{ fontSize: 12.5, color: T.ink, margin: "6px 0 4px" }}><strong>Subject:</strong> {d.subject}</div>
            <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", fontSize: 12.5, color: T.ink, margin: 0, background: T.white,
              border: "1px solid " + T.bg3, borderRadius: 8, padding: "8px 10px" }}>{d.body}</pre>
            <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
              <button style={btn(false)} onClick={() => copy(d)} data-testid="p2p-coach-copy">{copied === d.key ? "Copied" : "Copy"}</button>
              {f.email && <a href={coachMailto(f.email, d)} style={{ ...btn(false), textDecoration: "none" }} data-testid="p2p-coach-mailto">Open in my mail</a>}
            </div>
          </details>))}
      </div>
    </div>
  );
}

// FIX-28: A NEW PEER-TO-PEER CAMPAIGN, FROM THIS TAB. It goes through the one
// page-creation path (POST /giving-pages) with the switch already on, so it is
// the same kind of page the Campaigns form makes with its tick.
const slugify = s => String(s || "").toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
function NewCampaignForm({ orgSlug, onMade, onCancel }) {
  const [f, setF] = useState({ title: "", goalAmount: "", endsOn: "", slug: "", approval: false });
  const [slugTouched, setSlugTouched] = useState(false);
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  const slug = slugTouched ? slugify(f.slug) : slugify(f.title);
  const save = async () => {
    if (!amountsOk(f.goalAmount)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    setErr("");
    if (!f.title.trim()) { setErr("Give the campaign a name."); return; }
    setSaving(true);
    try {
      const page = await apiFetch("/giving-pages", { method: "POST", body: JSON.stringify({
        title: f.title.trim(), goalAmount: f.goalAmount || undefined, endsOn: f.endsOn || undefined,
        slug: slug || undefined, p2pEnabled: true, p2pRequiresApproval: f.approval }) });
      onMade(page);
    } catch (e) { setErr(errorMessage(e, "The campaign did not save.")); setSaving(false); }
  };
  const lab = { display: "flex", flexDirection: "column", gap: 4, fontSize: 12, color: T.ink2 };
  return (
    <Card style={{ padding: "16px 18px" }} data-testid="p2p-new-form">
      <div style={h}>New peer-to-peer campaign</div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
        <label style={{ ...lab, flex: "1 1 220px" }}>Name
          <input value={f.title} onChange={e => setF({ ...f, title: e.target.value })} style={inp} data-testid="p2p-new-name" autoFocus /></label>
        <label style={lab}>Goal ($)
          <AmountInput value={f.goalAmount} onChange={e => setF({ ...f, goalAmount: e.target.value })} style={{ ...inp, width: 120 }} data-testid="p2p-new-goal" /></label>
        <label style={lab}>Ends on{" "}
          <DateInput value={f.endsOn} onChange={e => setF({ ...f, endsOn: e.target.value })} style={inp} data-testid="p2p-new-ends" /></label>
      </div>
      <label style={{ ...lab, marginTop: 10 }}>Public page address
        <input value={slugTouched ? f.slug : slug} onChange={e => { setSlugTouched(true); setF({ ...f, slug: e.target.value }); }} style={{ ...inp, maxWidth: 320 }} data-testid="p2p-new-slug" /></label>
      <div style={{ fontSize: 12, color: T.ink3, marginTop: 4, wordBreak: "break-all" }} data-testid="p2p-new-url">
        {slug ? `${typeof window !== "undefined" ? window.location.origin : ""}/give/${orgSlug || "your-org"}/${slug}` : "The address comes from the name."}
        {" "}If it is taken, Steward adds a number.
      </div>
      <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12.5, color: T.ink2, marginTop: 10 }}>
        <input type="checkbox" checked={f.approval} onChange={e => setF({ ...f, approval: e.target.checked })} data-testid="p2p-new-approval" />
        New fundraiser pages need approval before they go public
      </label>
      {err && <div role="status" style={{ fontSize: 12.5, color: T.ink, marginTop: 8 }}>{err}</div>}
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button style={btn(true)} onClick={save} disabled={saving} data-testid="p2p-new-save">{saving ? "Making it…" : "Make the campaign"}</button>
        <button style={btn(false)} onClick={onCancel}>Cancel</button>
      </div>
    </Card>);
}

// FIX-28: STAFF ADD A FUNDRAISER FOR SOMEBODY. Nobody is emailed; the manage
// link comes back here for the staff member to pass on.
function AddFundraiserForm({ pageId, teams, onMade, onCancel }) {
  const [f, setF] = useState({ name: "", email: "", personalGoalAmount: "", teamId: "" });
  const [err, setErr] = useState("");
  const save = async () => {
    if (!amountsOk(f.personalGoalAmount)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    setErr("");
    try {
      const r = await apiFetch(`/giving-pages/${pageId}/fundraisers`, { method: "POST", body: JSON.stringify({
        name: f.name, email: f.email, personalGoalAmount: f.personalGoalAmount || undefined, teamId: f.teamId || undefined }) });
      onMade(r, f.name.trim());
    } catch (e) { setErr(errorMessage(e, "That fundraiser did not save.")); }
  };
  return (
    <div style={{ marginTop: 10 }} data-testid="p2p-add-fundraiser-form">
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <input placeholder="Their name" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} style={{ ...inp, width: 180 }} data-testid="p2p-addf-name" />
        <input placeholder="Their email" type="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} style={{ ...inp, width: 210 }} data-testid="p2p-addf-email" />
        <AmountInput placeholder="Goal ($)" value={f.personalGoalAmount} onChange={e => setF({ ...f, personalGoalAmount: e.target.value })} style={{ ...inp, width: 110 }} />
        {teams.length > 0 && <select value={f.teamId} onChange={e => setF({ ...f, teamId: e.target.value })} style={inp} aria-label="Team">
          <option value="">No team</option>
          {teams.filter(t => t.status === "active").map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>}
        <button style={btn(true)} onClick={save} data-testid="p2p-addf-save">Add</button>
        <button style={btn(false)} onClick={onCancel}>Cancel</button>
      </div>
      <div style={{ fontSize: 12, color: T.ink3, marginTop: 4 }}>Steward finds them by email, or adds them as a new person. Nobody is emailed.</div>
      {err && <div role="status" style={{ fontSize: 12.5, color: T.ink, marginTop: 6 }}>{err}</div>}
    </div>);
}

export function PeerToPeerView({ isReadOnly, isAdmin = true, orgSlug = "", onNavigate, openPageId = "" }) {
  const [pages, setPages] = useState(null);
  const [pageId, setPageId] = useState("");
  const [d, setD] = useState(null);
  const [msg, setMsg] = useState("");
  const [undo, setUndo] = useState(null);
  const [openRaised, setOpenRaised] = useState(false);
  const [newTeam, setNewTeam] = useState(null);
  const [openF, setOpenF] = useState("");
  const [creating, setCreating] = useState(false);
  const [addingF, setAddingF] = useState(false);
  const [manage, setManage] = useState(null);
  const [pagesTick, setPagesTick] = useState(0);
  const [wantPage, setWantPage] = useState("");

  useEffect(() => {
    apiFetch("/giving-pages")
      .then(r => {
        const list = (Array.isArray(r) ? r : r.pages || []).filter(p => p.status !== "archived");
        setPages(list);
        // FIX-7 Part 4 — a page the caller asked for wins, so a campaign just
        // created with peer-to-peer on opens on its OWN page, not on whichever
        // one happens to be first.
        setPageId(x => (wantPage && list.some(p => p.id === wantPage) ? wantPage : null)
          || (openPageId && list.some(p => p.id === openPageId) ? openPageId : (list.some(p => p.id === x) ? x : ""))
          || list.find(p => p.p2p_enabled)?.id || list[0]?.id || "");
      })
      .catch(() => setPages([]));
  }, [openPageId, pagesTick, wantPage]);

  const made = page => {
    setCreating(false); setMsg("");
    setWantPage(page.id); setPagesTick(n => n + 1);
    offerUndo({ message: `Made ${page.title}.`, undoAction: async () => {
      const r = await apiFetch(`/giving-pages/${page.id}`, { method: "PUT", body: JSON.stringify({ status: "archived" }) });
      setWantPage(""); setPageId(""); setPagesTick(n => n + 1);
      return r;
    } }, "campaign");
  };
  const fundraiserMade = (r, name) => {
    setAddingF(false); setMsg(r.sentence || `${name}'s page is live.`); setManage({ name, url: r.manageUrl });
    load();
    offerUndo({ message: `Added ${endOnName(name)}`, undoAction: async () => {
      const x = await apiFetch(`/peer-fundraisers/${r.id}`, { method: "PUT", body: JSON.stringify({ status: "archived" }) });
      setManage(null); load(); return x;
    } }, "fundraiser");
  };
  const newBtn = !isReadOnly && isAdmin && !creating && (
    <button style={btn(true)} data-testid="p2p-new" onClick={() => setCreating(true)}>New peer-to-peer campaign</button>);
  const newForm = creating && <NewCampaignForm orgSlug={orgSlug} onMade={made} onCancel={() => setCreating(false)} />;

  // FLOWS-18: only the answer for the campaign now chosen is drawn; an older answer that lands
  // late (a switch, a reload after a save) never paints over it.
  const wantRef = useRef("");
  const load = () => {
    if (!pageId) return;
    const want = wantRef.current = pageId;
    apiFetch(`/giving-pages/${pageId}/p2p`).then(r => { if (wantRef.current === want) setD(r); })
      .catch(e => { if (wantRef.current !== want) return; setD(null); setMsg(errorMessage(e, "That campaign did not load.")); });
  };
  // The team a row names is the team card's own, from the same read.
  const teamOf = f => (d && f && f.teamId ? (d.teams || []).find(t => t.id === f.teamId) || null : null);
  useEffect(() => { load(); }, [pageId]);
  useLive("p2p.campaign", ["gift", "person"], load);

  const pageState = d && d.page && d.page.state;
  const publishPage = async () => {
    setMsg("");
    try {
      const r = await apiFetch(`/giving-pages/${pageId}/page/publish`, { method: "POST", body: JSON.stringify({}) });
      setMsg((r && r.sentence) || `${d.page.title} is published.`); load();
    } catch (e) { setMsg(errorMessage(e, "It could not be published.")); }
  };
  const takedown = async (kind, id, status, name, prevStatus = "") => {
    setMsg(""); setUndo(null);
    try {
      const r = kind === "team"
        ? await apiFetch(`/p2p-teams/${id}`, { method: "PUT", body: JSON.stringify({ status }) })
        : await apiFetch(`/peer-fundraisers/${id}`, { method: "PUT", body: JSON.stringify({ status }) });
      setMsg(r.sentence || (status === "archived"
        ? `${name} is off the public site. Past gifts still count.`
        : `${name} is back up.`));
      setUndo(prevStatus === "pending" ? null : { kind, id, name, status: status === "archived" ? "active" : "archived" });
      load();
    } catch (e) { setMsg(errorMessage(e, "That did not go through.")); }
  };
  const addTeam = async () => {
    if (!amountsOk(newTeam.goalAmount)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    setMsg("");
    try {
      await apiFetch(`/giving-pages/${pageId}/teams`, { method: "POST", body: JSON.stringify(newTeam) });
      setNewTeam(null); load();
    } catch (e) { setMsg(errorMessage(e, "That team did not save.")); }
  };
  // PARITY-2 Part 2: the page's own settings for its peer-to-peer side.
  const savePage = async (body, done) => {
    setMsg("");
    try { await apiFetch(`/giving-pages/${pageId}`, { method: "PUT", body: JSON.stringify(body) }); setMsg(done); load(); }
    catch (e) { setMsg(errorMessage(e, "That did not save.")); }
  };
  const setCaptain = async (teamId, captainFundraiserId) => {
    setMsg("");
    try {
      const r = await apiFetch(`/p2p-teams/${teamId}`, { method: "PUT", body: JSON.stringify({ captainFundraiserId: captainFundraiserId || null }) });
      setMsg(r.sentence || "Saved."); load();
    } catch (e) { setMsg(errorMessage(e, "That did not save.")); }
  };
  const markPage = on => setPages(ps => (ps || []).map(p => p.id === pageId ? { ...p, p2p_enabled: on } : p));   // the picker's "(not peer-to-peer yet)"
  // SAFE-4 item 3: Turn it on asks once; Turn off refuses while a supporter page has gifts, with Undo (server/give/p2pSwitch.js).
  const turnOn = async () => {
    setMsg("");
    const title = (pages.find(p => p.id === pageId) || {}).title || "this page";
    if (!(await askConfirm({ title: "Turn on peer-to-peer?", body: `Supporters will be able to make their own pages for ${title}. You can turn it off again from this card while none of their pages has a gift.`, yes: "Turn it on", no: "Not now" }))) return;
    try { await apiFetch(`/giving-pages/${pageId}`, { method: "PUT", body: JSON.stringify({ p2pEnabled: true }) }); setMsg(`Peer-to-peer is on for ${title}.`); markPage(true); load(); }
    catch (e) { setMsg(errorMessage(e, "That did not save.")); }
  };
  const turnOff = async () => {
    setMsg("");
    const title = (pages.find(p => p.id === pageId) || {}).title || "this page";
    if (!(await askConfirm({ title: "Turn off peer-to-peer?", body: `The public page for ${title} stops offering "start your own fundraiser", and any supporter page under it is unpublished. Undo puts them back.`, yes: "Turn it off", no: "Keep it on", danger: true }))) return;
    try {
      const r = await apiFetch(`/giving-pages/${pageId}/p2p/off`, { method: "POST" });
      setMsg(r.sentence || "Turned off."); markPage(false); load();
      if (r.undo) offerUndo({ message: r.sentence, listed: true, undoAction: async () => { const y = await apiFetch(r.undo.path, { method: "POST" }); setMsg(y.sentence || ""); markPage(true); load(); return y; } }, "peer-to-peer");
    } catch (e) { setMsg(errorMessage(e, "Peer-to-peer is still on.")); }
  };

  if (!pages) return <div style={{ padding: 48, textAlign: "center", color: T.ink3, fontSize: 13 }}>Loading…</div>;
  if (!pages.length) return (
    <div data-testid="p2p-view" style={{ display: "flex", flexDirection: "column", gap: 12, alignItems: "flex-start" }}>
      <div style={{ fontSize: 13, color: T.ink3, maxWidth: 520 }}>
        No peer-to-peer campaigns yet. Make one and supporters can start their own fundraisers under it.
      </div>
      {newBtn}
      {newForm && <div style={{ alignSelf: "stretch" }}>{newForm}</div>}
    </div>);

  const t = d?.totals;
  return (
    <div data-testid="p2p-view" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <MailTypeSwitches keys={["p2p_link"]} from="peer_to_peer" />
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <select value={pageId} onChange={e => setPageId(e.target.value)} style={inp} aria-label="Campaign" data-testid="p2p-campaign">
          {pages.map(p => <option key={p.id} value={p.id}>{p.title}{p.p2p_enabled ? "" : " (not peer-to-peer yet)"}</option>)}
        </select>
        {newBtn}
        <button style={{ ...btn(false), marginLeft: "auto" }} data-testid="p2p-csv"
          onClick={() => downloadFile("/reports/p2p-fundraisers?format=csv", "fundraisers-by-campaign.csv")}>Fundraisers CSV</button>
      </div>
      {msg && <div role="status" style={{ fontSize: 12.5, color: T.ink, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <span>{msg}</span>
        {undo && <button style={{ ...btn(false), padding: "4px 10px", fontSize: 12 }} data-testid="p2p-undo"
          onClick={() => takedown(undo.kind, undo.id, undo.status, undo.name)}>Undo</button>}
        {manage?.url && <button style={{ ...btn(false), padding: "4px 10px", fontSize: 12 }} data-testid="p2p-copy-manage"
          onClick={() => {
            if (navigator.clipboard?.writeText) navigator.clipboard.writeText(manage.url).then(() => setMsg(`${manage.name}'s manage link is copied. Send it to them yourself.`)).catch(() => setMsg(manage.url));
            else setMsg(manage.url);
          }}>Copy their manage link</button>}
      </div>}
      {newForm}

      {d && !d.page.p2pEnabled && (
        <Card style={{ padding: "16px 18px" }}>
          <div style={h}>Not peer-to-peer yet</div>
          <div style={{ fontSize: 13, color: T.ink2, maxWidth: 560, marginBottom: 10 }}>
            Turning this on puts a "start your own fundraiser" button on the public page. Supporters get their own page
            under this campaign, and every gift through one counts on this campaign as well as on theirs.
          </div>
          {!isReadOnly && isAdmin && <button style={btn(true)} onClick={turnOn} data-testid="p2p-enable">Turn it on</button>}
        </Card>)}

      {d && d.page.p2pEnabled && <>
        {/* THE TOTALS, AND THE IDENTITY THEY FOOT TO. Printed, not assumed. */}
        <Card style={{ padding: "16px 18px" }}>
          <div style={h}>{d.page.title}</div>
          {/* FIX-7 Part 3.1 — the identity lives BEHIND the total, where a
              figure's rows live everywhere else in this app. Somebody who
              wants to check the number opens it; everybody else reads four
              numbers and gets on with the walk. */}
          <div style={{ display: "flex", gap: 26, flexWrap: "wrap", marginBottom: 8 }}>
            {[["Raised", money(t.pageCents)], ["Through people", money(t.throughPeopleCents)],
              ["Given directly", money(t.directCents)],
              ["Goal", d.page.goalCents ? money(d.page.goalCents) : "None set"]].map(([label, value]) => (
              <div key={label}>
                {label === "Raised"
                  ? <button data-testid="p2p-raised" aria-expanded={openRaised} onClick={() => setOpenRaised(x => !x)}
                      title="What this is made of" style={{ background: "none", border: "none", padding: 0, cursor: "pointer",
                        fontSize: 22, fontWeight: 800, color: T.ink, fontFamily: "'DM Serif Display',serif",
                        borderBottom: "1px dashed " + T.bg3 }}>{value}</button>
                  : <div style={{ fontSize: 22, fontWeight: 800, color: T.ink, fontFamily: "'DM Serif Display',serif" }}>{value}</div>}
                <div style={{ fontSize: 11.5, color: T.ink3 }}>{label}</div>
              </div>))}
          </div>
          {openRaised && (
            <div data-testid="p2p-foots" style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5,
              background: T.bg2, border: "1px solid " + T.bg3, borderRadius: 9, padding: "10px 12px", marginBottom: 8 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 3, marginBottom: 6 }}>
                {[["Through teams", t.teamCents], ["Through fundraisers with no team", t.soloCents],
                  ["Given to the page directly", t.directCents]].map(([l, v]) => (
                  <div key={l} style={{ display: "flex", gap: 10 }}>
                    <span>{l}</span><span style={{ marginLeft: "auto", color: T.ink, fontWeight: 700 }}>{money(v)}</span>
                  </div>))}
                <div style={{ display: "flex", gap: 10, borderTop: "1px solid " + T.bg3, paddingTop: 3 }}>
                  <span>Raised</span><span style={{ marginLeft: "auto", color: T.ink, fontWeight: 800 }}>{money(t.pageCents)}</span>
                </div>
              </div>
              {t.footsSentence} {d.sentence}
            </div>)}
          {/* FIX-76 item 5: the page's one state, as Settings' page list says it (server/give/pageCards.js stateOf).
              A Draft says Draft and offers Publish; a page that isn't live offers no link a stranger would land on "Not live yet" from. */}
          {pageState && pageState.status !== "live" && <div data-testid="p2p-page-state" data-state={pageState.status}
            style={{ fontSize: 12.5, color: T.ink, marginTop: 8, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <strong>{pageState.statusWords}</strong><span style={{ color: T.ink3 }}>{pageState.why}</span>
            {pageState.status === "draft" && !isReadOnly && isAdmin && <button style={{ ...btn(true), padding: "4px 10px", fontSize: 12 }}
              data-testid="p2p-publish" onClick={publishPage}>Publish</button>}
          </div>}
          {orgSlug && (!pageState || pageState.status === "live") && <div style={{ fontSize: 12, color: T.ink3, marginTop: 8, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span>The public page:</span>
            <span style={{ color: T.ink, wordBreak: "break-all" }} data-testid="p2p-public-url">/give/{orgSlug}/{d.page.slug}</span>
            <button style={{ ...btn(false), padding: "4px 10px", fontSize: 12 }} data-testid="p2p-copy-link"
              onClick={() => {
                const url = `${window.location.origin}/give/${orgSlug}/${d.page.slug}`;
                if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(() => setMsg("Link copied.")).catch(() => setMsg(url));
                else setMsg(url);
              }}>Copy link</button>
          </div>}
          {!isReadOnly && isAdmin && <button style={{ ...btn(false), padding: "4px 10px", fontSize: 12, marginTop: 10 }} data-testid="p2p-disable" onClick={turnOff}>Turn off peer-to-peer</button>}
          {/* PARITY-2 Part 2: approval and the countdown's date. */}
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center", marginTop: 10, fontSize: 12.5, color: T.ink2 }}>
            <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input type="checkbox" data-testid="p2p-approval" checked={!!d.page.requiresApproval} disabled={isReadOnly || !isAdmin}
                onChange={e => savePage({ p2pRequiresApproval: e.target.checked }, e.target.checked
                  ? "New fundraiser pages now wait for approval before they go public."
                  : "New fundraiser pages go public as soon as they are made.")} />
              New fundraiser pages need approval
            </label>
            {d.page.campaignEndDate
              ? <span>The public countdown runs to the campaign's end, {displayDate(d.page.campaignEndDate) || d.page.campaignEndDate}.</span>
              : <label style={{ display: "flex", gap: 6, alignItems: "center" }}>Ends on
                  <DateInput data-testid="p2p-ends-on" value={d.page.endsOn || ""} disabled={isReadOnly || !isAdmin} style={inp}
                    onChange={e => savePage({ endsOn: e.target.value }, e.target.value ? "The public page counts down to that date." : "The countdown is off.")} />
                </label>}
          </div>
        </Card>

        {/* PARITY-2 Part 2: WAITING FOR APPROVAL. */}
        {d.pending && d.pending.length > 0 && (
          <Card style={{ padding: "16px 18px" }} data-testid="p2p-pending">
            <div style={h}>{d.pending.length} {d.pending.length === 1 ? "page is" : "pages are"} waiting for approval</div>
            <div style={{ fontSize: 12, color: T.ink3, marginBottom: 10, lineHeight: 1.5 }}>{d.pendingSentence}</div>
            {d.pending.map(f => (
              <div key={f.id} data-testid="p2p-pending-row" style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap", fontSize: 13, color: T.ink, padding: "8px 0", borderTop: "1px solid " + T.bg3 }}>
                <strong style={{ minWidth: 160 }}>{f.name}</strong>
                {teamOf(f) && <span style={{ color: T.ink3 }}>{teamOf(f).name}</span>}
                <span style={{ color: T.ink2, flex: "1 1 220px", fontSize: 12.5 }}>{f.story ? (f.story.length > 140 ? f.story.slice(0, 140) + "…" : f.story) : "No story yet."}</span>
                {!isReadOnly && isAdmin && <span style={{ display: "flex", gap: 6 }}>
                  <button style={btn(true)} data-testid="p2p-approve" onClick={() => takedown("fundraiser", f.id, "active", f.name, "pending")}>Approve</button>
                  <button style={btn(false)} data-testid="p2p-hide" onClick={() => takedown("fundraiser", f.id, "archived", f.name, "pending")}>Hide</button>
                </span>}
              </div>))}
          </Card>)}

        {/* WHO HAS NOT RAISED ANYTHING YET. First, because it is the list
            somebody actually does something about. */}
        {d.notYet.length > 0 && (
          <Card style={{ padding: "16px 18px" }} data-testid="p2p-not-yet">
            <div style={h}>{d.notYet.length} {d.notYet.length === 1 ? "fundraiser has" : "fundraisers have"} not raised anything yet</div>
            <div style={{ fontSize: 12, color: T.ink3, marginBottom: 10, lineHeight: 1.5 }}>{d.notYetSentence}</div>
            <div style={{ fontSize: 13.5, color: T.ink }}>
              {d.notYet.map(f => f.name).join(" · ")}
            </div>
          </Card>)}

        {/* TEAMS */}
        <Card style={{ padding: "16px 18px" }} data-testid="p2p-teams">
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
            <div style={{ ...h, marginBottom: 0 }}>Teams</div>
            {!isReadOnly && !newTeam && <button style={btn(false)} data-testid="p2p-team-add"
              onClick={() => setNewTeam({ name: "", goalAmount: "" })}>Add a team</button>}
          </div>
          {!d.teams.length && !newTeam && <div style={{ fontSize: 13, color: T.ink3 }}>
            No teams yet. Supporters can start one when they sign up, or add one here.
          </div>}
          {d.teams.filter(tm => tm.status === "active").map(tm => (
            <div key={tm.id} data-testid="p2p-team-row" style={{ display: "flex", gap: 12, alignItems: "baseline", fontSize: 13,
              color: T.ink, padding: "8px 0", borderTop: "1px solid " + T.bg3, flexWrap: "wrap", opacity: tm.status === "active" ? 1 : 0.55 }}>
              <strong style={{ minWidth: 170 }}>{tm.name}{tm.status === "archived" ? " (taken down)" : ""}</strong>
              {goalLine(tm.raisedCents, tm.goalCents)}
              <span style={{ color: T.ink3 }}>{tm.members} {tm.members === 1 ? "fundraiser" : "fundraisers"}</span>
              {/* PARITY-2 Part 2: the captain: whoever started the team, or
                  whoever staff hand it to. */}
              {!isReadOnly && isAdmin
                ? <label style={{ color: T.ink3, display: "flex", gap: 6, alignItems: "center" }}>Captain
                    <select value={tm.captainId || ""} data-testid="p2p-team-captain" style={inp}
                      onChange={e => setCaptain(tm.id, e.target.value)}>
                      <option value="">None</option>
                      {d.fundraisers.filter(f => f.teamId === tm.id && f.status !== "archived").map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
                    </select>
                  </label>
                : tm.captainName && <span style={{ color: T.ink3 }}>Captain: {tm.captainName}</span>}
              {/* FIX-76 item 5: one More per row, Take it down above Remove. */}
              <span style={{ marginLeft: "auto" }}><RemoveMenu kind="p2p_team" id={tm.id} disabled={isReadOnly || !isAdmin} onDone={load}
                items={[{ label: "Take it down", testid: "p2p-team-takedown", onClick: async () => {
                  if (await askConfirm({ title: `Take ${tm.name} down?`, body: `${tm.name} comes off the public site and stops taking gifts. Its past gifts still count. You can put it back.`, yes: "Take it down", no: "Keep it" }))
                    takedown("team", tm.id, "archived", tm.name);
                } }]} /></span>
            </div>))}
          {d.teams.some(tm => tm.status !== "active") && <details data-testid="p2p-teams-down" style={{ marginTop: 8, fontSize: 12.5, color: T.ink3 }}>
            <summary style={{ cursor: "pointer" }}>{`Taken down (${d.teams.filter(tm => tm.status !== "active").length})`}</summary>
            {d.teams.filter(tm => tm.status !== "active").map(tm => (
              <div key={tm.id} data-testid="p2p-team-down-row" style={{ display: "flex", gap: 12, alignItems: "baseline", padding: "6px 0", borderTop: "1px solid " + T.bg3, color: T.ink }}>
                <span style={{ minWidth: 170 }}>{tm.name}</span>
                {goalLine(tm.raisedCents, tm.goalCents)}
                <span style={{ marginLeft: "auto" }}><RemoveMenu kind="p2p_team" id={tm.id} disabled={isReadOnly || !isAdmin} onDone={load}
                  items={[{ label: "Put it back", testid: "p2p-team-putback", onClick: () => takedown("team", tm.id, "active", tm.name) }]} /></span>
              </div>))}
          </details>}
          {newTeam && <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 10 }}>
            <input placeholder="Team name" value={newTeam.name} onChange={e => setNewTeam(x => ({ ...x, name: e.target.value }))} style={{ ...inp, width: 190 }} />
            <AmountInput placeholder="Goal ($)" value={newTeam.goalAmount} onChange={e => setNewTeam(x => ({ ...x, goalAmount: e.target.value }))} style={{ ...inp, width: 110 }} />
            <button style={btn(true)} onClick={addTeam} data-testid="p2p-team-save">Save</button>
            <button style={btn(false)} onClick={() => setNewTeam(null)}>Cancel</button>
          </div>}
        </Card>

        {/* EVERY FUNDRAISER — the leaderboard the public sees, plus takedown */}
        <Card style={{ padding: "16px 18px" }} data-testid="p2p-fundraisers">
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
            <div style={{ ...h, marginBottom: 0 }}>Fundraisers</div>
            {!isReadOnly && isAdmin && !addingF && <button style={btn(false)} data-testid="p2p-add-fundraiser"
              onClick={() => setAddingF(true)}>Add a fundraiser</button>}
          </div>
          {addingF && <AddFundraiserForm pageId={pageId} teams={d.teams} onMade={fundraiserMade} onCancel={() => setAddingF(false)} />}
          <div style={{ fontSize: 12, color: T.ink3, marginBottom: 10, lineHeight: 1.5 }}>
            In the order the public leaderboard shows them. Raised is a live sum of the gifts each one brought in; click it to see them. Open a name for their gifts, their page and words to coach them with.
          </div>
          {!d.fundraisers.length && <div style={{ fontSize: 13, color: T.ink3 }}>
            Nobody has signed up yet. The button is on the public page, or add somebody here.
          </div>}
          {d.fundraisers.map((f, i) => (
            <div key={f.id} data-testid="p2p-fundraiser-row" style={{ display: "flex", gap: 12, alignItems: "baseline", fontSize: 13,
              color: T.ink, padding: "8px 0", borderTop: "1px solid " + T.bg3, flexWrap: "wrap", opacity: f.status === "active" || openF === f.id ? 1 : 0.55 }}>
              <span style={{ color: T.ink3, width: 22 }}>{i + 1}</span>
              <button type="button" data-testid="p2p-fundraiser-open" aria-expanded={openF === f.id}
                onClick={() => setOpenF(x => (x === f.id ? "" : f.id))}
                style={{ minWidth: 160, textAlign: "left", background: "none", border: "none", padding: 0, cursor: "pointer",
                         font: "inherit", fontWeight: 700, color: T.ink, textDecoration: "underline", textDecorationColor: T.bg3 }}>
                {f.name}{f.status === "archived" ? " (taken down)" : f.status === "pending" ? " (waiting for approval)" : ""}
              </button>
              {/* PARITY-2 Part 2: Raised opens the gifts behind it. */}
              <span>
                <Figure variant="cell" kind="money" value={f.raisedCents / 100} label={`Raised by ${f.name}`}
                  definition="Every gift given through this fundraiser's own page, added up to the cent."
                  source={{ key: "fundraiser-gifts", params: { fundraiser: f.id } }} />
                {f.goalCents ? <span style={{ color: f.raisedCents > f.goalCents ? T.greenDk : T.ink3 }}>{f.raisedCents > f.goalCents ? `, goal ${money(f.goalCents)} passed` : ` of ${money(f.goalCents)}`}</span> : null}
              </span>
              {/* FLOWS-18: the row's team is the team card's own (same read), never a name carried on the row. */}
              {teamOf(f) && <span data-testid="p2p-fundraiser-team" style={{ color: T.ink3 }}>{teamOf(f).name}</span>}
              <span style={{ color: T.ink3 }}>{f.giftCount} {f.giftCount === 1 ? "gift" : "gifts"}</span>
              {!f.isPerson && <span style={{ color: T.ink3 }} title="This fundraiser is not matched to a person in the CRM, so no soft credit is being recorded for them. Matching is by exact email only.">no record matched</span>}
              {/* FIX-76 item 5: one More per row. */}
              <RemoveMenu kind="p2p_page" id={f.id} disabled={isReadOnly || !isAdmin} onDone={load}
                items={[{ label: f.status === "active" ? "Take it down" : f.status === "pending" ? "Approve" : "Put it back", testid: "p2p-fundraiser-status",
                  onClick: async () => {
                    const body = f.status === "active"
                      ? `${f.name}'s page comes off the public site and stops taking gifts. Their past gifts still count. You can put it back.`
                      : f.status === "pending" ? `${f.name}'s page goes public and can take gifts.`
                      : `${f.name}'s page goes back on the public site and can take gifts again.`;
                    const yes = f.status === "active" ? "Take it down" : f.status === "pending" ? "Approve" : "Put it back";
                    if (await askConfirm({ title: `${yes}: ${f.name}?`, body, yes, no: "Cancel" })) takedown("fundraiser", f.id, f.status === "active" ? "archived" : "active", f.name, f.status);
                  } }]} />
              {openF === f.id && <FundraiserDetail f={f} page={d.page} orgSlug={orgSlug} canEdit={!isReadOnly && isAdmin}
                onSaved={m => { setMsg(m); load(); }} />}
            </div>))}
        </Card>
      </>}
    </div>
  );
}

export default PeerToPeerView;
