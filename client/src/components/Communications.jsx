import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { tabOrg } from "../lib/tabSelf";   // FIX-286
import { population } from "../../../shared/populationWords.js";   // DEFINE-1
import { MailTypeSwitches } from "./MailTypes";   // SEND-GATE-2: the same switch as Settings
import CampaignTurnOn from "./CampaignTurnOn";   // COMMS-1
import { useChangeRev } from "../lib/changes";   // STALE-1: the "draft" kind (COMMS-1)
import { useLiveRead, useLive } from "../lib/liveRead";   // FRESH-2: Overview, Campaigns and Sent re-read from one place
import { dismissDrafts, DismissX, SelectBar, SelectBox, useSelection, DismissedDrafts } from "./DraftDismiss";   // COMMS-1 item 4
import { AgentDraftsWaiting } from "./AgentDraftsWaiting";   // COMMS-1: Atlas's drafts as rows
import { SurveysPanel } from "./Surveys";
import EmailTemplates from "./EmailTemplates";
import { RecordLink } from "./RecordLink";
import { tabHref, urlParam, dropUrlParam, safeBack } from "../lib/appUrls";
import { apiFetch } from "../api";
import { track } from "../lib/analyticsDoor";   // ANALYTICS-1
import { useAuth } from "../main";
import { T, alpha, Spin, fmtFull, interactive, PersonMark, Modal } from "./shared";
import { askConfirm } from "./ConfirmDialog";
import { askSendPlan } from "./SendPlanDialog";   // SENDS-2: more than one person, the list first
import { offerUndo } from "./EditHistory"; import { offerRemovalUndo } from "../lib/removeThrough";
import { TemplateStart } from "./TemplateStart";
import { errorMessage } from "../lib/domainError";
// EDITOR-1: a campaign is edited in the one editor (CampaignEditor, on StewardEditor).
import CampaignEditor from "./CampaignEditor";
import { htmlToBlocks, blocksToHtml } from "./EmailEditor";
import { withoutAnswer } from "../../../shared/asksForGift.js";   // FIX-125
import { campaignBlocksFromHtml } from "../../../shared/emailTemplateLibrary.js";
// BUILD-88c C.2 — the six live in shared/emailTemplates.js, so the gallery, the
// live preview and the send all read ONE copy of the words. The server route
// adds the org's colours, logo and vocabulary on top; this import is what keeps
// the box from ever being blank if that call fails.
import { renderMergeFields, normalizeMergeFields, templatesFor } from "../../../shared/emailTemplates";
import { makeT } from "../../../shared/vocabulary";
import DupeName from "./DupeName";   // POLISH-8: two of one name say which is which
import { campaignStats, isStopped, sentCount, openRateOf, statusWord, filterCampaigns } from "../../../shared/campaignKind";
import { displayDate } from "../../../shared/displayDate";
import { SendsPerMonth, EmailToolGifts, OpenRows } from "./CommsOpens";
import { AudienceTab } from "./communications/AudienceView";   // COMMS-3: who you can reach
import { Figure } from "./Figure";
import { DonorLink } from "./RecordLink";
import { EmailAsSentPanel } from "./EmailAsSent";
import { ThankYouDrafts } from "./ThankYouDrafts";
import { countLabel } from "../../../shared/countWords.js";
import SendingPanel from "./communications/SendingPanel";   // COMMS-4: the campaign emails, one row each
import { SentForYou, MoreOfSending } from "./communications/SentForYou";
import { InkBanner } from "./publicPages/ppParts";
import { SkeletonPage } from "./Skeleton";   // FIX-74 item 1
import { takeCampaign } from "../lib/openCampaign";
import { useApprove } from "./communications/useApprove";
import { SegmentPicker, segLabel, asGroup } from "./communications/SegmentPicker";   // CAMPAIGN-2: moved out whole
import { askSchedule, askAndSend, sayNo } from "./communications/whoGetsIt";   // FIX-154: the box before it goes
import { useCampaignSave, readToOpen } from "./communications/useCampaignSave";   // FIX-164: one save, and it names its version
import { isElsewhere } from "./communications/changedElsewhere";
import { displayOrgDate } from "../lib/orgDay";
import { timeOf, badTime, boxZone, fillBox, PAST } from "./communications/timeBox";   // FIX-222: the time box is the organization's clock, and one she didn't touch sends back its moment
import { readZone } from "../lib/orgClock";
import { triggerLabel } from "../../../shared/giftWords.js";   // FEEL-1
import { sequencesEmptyLine, sequenceStatusWord, sequencesMailOff } from "../lib/sequencesEmpty";   // ATLAS-4, SENDS-1
import { useCampaignYes, useMailTypes } from "../lib/mailTypes";
import AmountInput from "./inputs/AmountInput";   // FIX-70 item 4: the one money box

// WIRE-1-ADDENDUM: "Templates" and "Email templates" were one thing twice, so
// they are one Templates tab now. An old link to either (?subtab=templates,
// ?subtab=emailtemplates, a bookmark, a card) lands on it.
const COMMS_NAV_ALIASES = { emailtemplates: "templates", "email-templates": "templates", email_templates: "templates" };
export const commsNavOf = id => (id && COMMS_NAV_ALIASES[id]) || id || "hub";

// ── Design constants ──────────────────────────────────────────────────────────
const S = {
  input: {
    background: T.bg, border: "1px solid " + T.bg3, borderRadius: 8,
    padding: "9px 12px", color: T.ink, fontSize: 13, outline: "none", width: "100%", boxSizing: "border-box",
  },
  label: { fontSize: 11, color: T.ink3, display: "block", marginBottom: 4 },
  btn: (variant = "ghost") => ({
    ghost:   { background: "transparent", border: "1px solid " + T.bg3, borderRadius: 8, padding: "8px 14px", color: T.ink2, fontSize: 13, cursor: "pointer" },
    primary: { background: T.gold500, border: "none", borderRadius: 8, padding: "9px 18px", color: T.onBrass, fontSize: 13, fontWeight: 700, cursor: "pointer" },
    danger:  { background: "transparent", border: "1px solid " + T.terracotta, borderRadius: 8, padding: "8px 14px", color: T.terraText, fontSize: 13, cursor: "pointer" },
    amber:   { background: T.brassDeep, border: "none", borderRadius: 8, padding: "9px 18px", color: T.onFill, fontSize: 13, fontWeight: 700, cursor: "pointer" },
    subtle:  { background: T.bg2, border: "1px solid " + T.bg3, borderRadius: 8, padding: "8px 14px", color: T.ink, fontSize: 13, cursor: "pointer" },
    // BUILD-88c C.2 — the one emerald action. A screen gets one of these.
    send:    { background: T.greenDk, border: "none", borderRadius: 8, padding: "9px 18px", color: T.onFill, fontSize: 13, fontWeight: 700, cursor: "pointer" },
  })[variant],
};


// FIX-39 — a subject line as she reads it in a list: merge tags filled with
// one of her own donors, as the preview is (SWEEP-3), never braces.
// It is rendered as text, never as HTML, so React escapes whatever it holds.
// POLISH-4: a list has no donor to fill a subject with, so a merge field reads
// as what it is ("Thank you, (first name)"), never the sample "Margaret".
const subjectPreview = subject => String(subject || "").replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (m, k) => `(${k.replace(/_/g, " ")})`);

// The hard-coded template list that used to live here is gone. The six now
// come from shared/emailTemplates.js through GET /campaigns/templates, so the
// gallery, the preview and the send read the same words. BUILD-88c C.2.

// PARITY-1 E — STARTER COPY IS STEWARD'S UNTIL SOMEBODY HERE CHANGES IT. Brass,
// the product's "look here", on the card and in the editor, until a campaign
// made from that starter is saved with its words changed.
function NotReviewedPill() {
  return (
    <span data-testid="starter-not-reviewed"
      title="This is Steward's starter copy. It counts as reviewed once someone here saves it with their own changes."
      style={{ alignSelf: "flex-start", fontSize: 11, fontWeight: 700, color: T.onBrass, background: T.gold500,
               border: "1px solid " + T.gold500, borderRadius: 99, padding: "2px 9px", whiteSpace: "nowrap" }}>
      Not yet reviewed
    </span>
  );
}

// ── Mini bar chart (Analytics) ────────────────────────────────────────────────
// ── BLANK form ────────────────────────────────────────────────────────────────
const BLANK = { name: "", subject: "", preheader: "", bodyHtml: "", seg: { mode: "all" }, scheduledAt: "" };

// ── Sequence trigger labels ───────────────────────────────────────────────────
const SEQ_TRIGGERS = [
  // FIX-51: one lapse rule. Both ids mean Lapsed (12+ months); the second is
  // kept only so a sequence saved with it still reads its name.
  { id: "lapsed_90",  label: "Lapsed (12+ months)",    ctx: "re-engaging lapsed donors who haven't given in 12 months or more" },
  { id: "lapsed_180", label: "Lapsed (12+ months)",    ctx: "re-engaging lapsed donors who haven't given in 12 months or more", legacy: true },
  { id: "new_donor",  label: "New donor (first gift)", ctx: "welcoming first-time donors and building the relationship after their first gift" },
  { id: "manual",     label: "Manual only",            ctx: "a personal donor outreach sequence" },
];

// ── Single step row in the sequence builder ───────────────────────────────────
function SeqStep({ step, index, total, onChange, onRemove, onAI, aiLoading, aiNote, onUseStarting }) {
  const inp = { background: T.bg, border: "1px solid " + T.bg3, borderRadius: 8, padding: "8px 11px", color: T.ink, fontSize: 13, outline: "none", width: "100%", boxSizing: "border-box" };
  const preview = step.body ? step.body.replace(/{{donor_name}}/g, "Alexandra").replace(/{{org_name}}/g, "your org").slice(0, 80) + (step.body.length > 80 ? "…" : "") : "";
  return (
    <div style={{ background: T.bg2, borderRadius: 12, padding: 14, display: "flex", flexDirection: "column", gap: 10, border: "1px solid " + T.bg3 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: T.ink3 }}>Step {index + 1}</div>
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <button type="button" data-testid={"seq-step-ai-" + index} onClick={onAI} disabled={aiLoading}
            style={{ background: aiLoading ? T.bg3 : T.gold100, border: "1px solid " + T.gold300, borderRadius: 7, padding: "4px 10px", color: aiLoading ? T.ink3 : T.brassText, fontSize: 11, fontWeight: 700, cursor: aiLoading ? "not-allowed" : "pointer", display: "flex", alignItems: "center", gap: 5 }}>
            {aiLoading ? <><Spin/> Writing…</> : "✦ Write with AI"}
          </button>
          {total > 1 && <button onClick={onRemove} style={{ background: "transparent", border: "1px solid " + alpha(T.terracotta, "66"), borderRadius: 7, padding: "4px 9px", color: T.terraText, fontSize: 11, cursor: "pointer" }}>Remove</button>}
        </div>
      </div>
      {/* CAMPAIGN-2 item 5: the button drafted, or this says why not and what to do. */}
      {aiNote && <div role="status" data-testid={"seq-step-ai-note-" + index} data-why={aiNote.why || ""} style={{ fontSize: 12.5, color: T.ink, lineHeight: 1.5, background: T.gold50, border: "1px solid " + T.gold300, borderRadius: 8, padding: "8px 10px" }}>
        {aiNote.tries > 1 ? `Tried again (${aiNote.tries} times). ` : ""}{aiNote.sentence}{aiNote.what ? " " + aiNote.what : ""}
        {aiNote.link && <> <a href={aiNote.link.href} style={{ color: T.greenText, fontWeight: 700 }}>{aiNote.link.label}</a></>}
        {aiNote.starting && <div style={{ marginTop: 6 }}><button type="button" data-testid={"seq-step-use-starting-" + index} onClick={onUseStarting}
          style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 7, padding: "4px 10px", color: T.ink, fontSize: 11.5, cursor: "pointer" }}>Use Steward&rsquo;s starting words</button></div>}
      </div>}
      <div style={{ display: "grid", gridTemplateColumns: "80px 1fr", gap: 10 }}>
        <div>
          <div style={{ fontSize: 10, color: T.ink3, marginBottom: 4 }}>Delay (days)</div>
          <input type="number" min="0" value={step.delayDays} onChange={e => onChange({ delayDays: parseInt(e.target.value) || 0 })} style={inp}/>
        </div>
        <div>
          <div style={{ fontSize: 10, color: T.ink3, marginBottom: 4 }}>Subject</div>
          <input value={step.subject} onChange={e => onChange({ subject: e.target.value })} placeholder="Subject line…" style={inp}/>
        </div>
      </div>
      <div>
        <div style={{ fontSize: 10, color: T.ink3, marginBottom: 4 }}>Body, supports <code style={{ fontSize: 9 }}>{"{{donor_name}}"}</code> and <code style={{ fontSize: 9 }}>{"{{org_name}}"}</code></div>
        <textarea value={step.body} onChange={e => onChange({ body: e.target.value })} placeholder="Write your email body here, or click ✦ Write with AI…" rows={5} style={{ ...inp, resize: "vertical", lineHeight: 1.6 }}/>
        {preview && <div style={{ fontSize: 11, color: T.ink3, marginTop: 5, fontStyle: "italic" }}>Preview: {preview}</div>}
        {!String(step.body || "").replace(/<[^>]*>/g, " ").trim() && <div data-testid="seq-step-not-ready" style={{ fontSize: 12, color: T.ink, marginTop: 5, fontWeight: 700 }}>Not ready: no message yet. The sequence can't be turned on until this step has words.</div>}
      </div>
    </div>
  );
}

// ── Sequences panel ───────────────────────────────────────────────────────────
// ── BUILD-94 Part 3 — the tracked-sequence editor ──────────────────────────
// She writes every word here. Steward offers her the merge fields her own data
// already holds and refuses to save a sentence it cannot render — and that is
// the whole of Steward's contribution to what a donor reads.
// ── FIX-27 Part 9 · ONE TRUTH ABOUT SEQUENCES AND THE TIMEZONE ────────────
// Sequences really do not send until somebody here has chosen the
// organisation's timezone (sequenceShape.timezoneGate). The banner said so
// while the list below it still called a sequence ACTIVE. Now every list says
// "Paused until you set your timezone", and the banner offers the browser's
// own zone in one click (a person choosing it, so it counts), with Settings
// one link away for any other.
let _seqGate = null;
function useSequenceGate() {
  const [gate, setGate] = useState(_seqGate);
  const load = useCallback(() => apiFetch("/sequences/builder").then(b => { _seqGate = { canRun: !!b.canRun, reason: b.blockedReason || "" }; setGate(_seqGate); }).catch(() => {}), []);
  useEffect(() => { if (!_seqGate) load(); }, [load]);
  return [gate, load];
}
const PAUSED_FOR_TZ = "Paused until you set your timezone";
function browserZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch { return ""; }
}
function zoneLabel(z) {
  try {
    const name = new Intl.DateTimeFormat("en-US", { timeZone: z, timeZoneName: "long" }).formatToParts(new Date()).find(p => p.type === "timeZoneName");
    // POLISH-4: the zone in words ("Eastern Daylight Time"), never its database name
    return name ? name.value : z;
  } catch { return z; }
}
function TimezoneGateBanner({ onChosen }) {
  const zone = browserZone();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const orgId = tabOrg().id || "";
  const choose = async () => {
    setBusy(true); setErr("");
    try { await apiFetch(`/orgs/${orgId}`, { method: "PATCH", body: JSON.stringify({ timezone: zone }) }); _seqGate = null; onChosen && onChosen(); }
    catch (e) { setErr(errorMessage(e, "The timezone was not saved.")); }
    setBusy(false);
  };
  return (
    <div data-testid="seq-blocked" style={{ background: T.gold100, border: `1px solid ${T.gold300}`, borderRadius: 12, padding: "16px 18px", fontSize: 13.5, color: T.ink, lineHeight: 1.6, maxWidth: 680 }}>
      <div style={{ fontWeight: 800, marginBottom: 6 }}>Sequences are paused until you set your timezone.</div>
      A sequence sends on weekday mornings where you are, so Steward has to know where that is. Nothing is lost while it waits.
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 10 }}>
        {zone && orgId && <button type="button" data-testid="seq-use-browser-zone" disabled={busy} onClick={choose} style={{ ...S.btn("send"), fontSize: 12.5 }}>{busy ? "Saving…" : `Use ${zoneLabel(zone)}`}</button>}
        <RecordLink to={tabHref("settings", { section: "org", focus: "timezone" })} style={{ color: T.greenText, fontWeight: 700, fontSize: 12.5 }}>Choose another in Settings</RecordLink>
      </div>
      {err && <div style={{ fontSize: 12.5, marginTop: 6 }}>{err}</div>}
    </div>
  );
}

function TrackedSequences() {
  const { page: mailPage, types: mailTypes } = useMailTypes();   // SENDS-1: Off means Off on every surface
  const mailOff = sequencesMailOff(mailPage, mailTypes);
  const [builder, setBuilder] = useState(null);
  const [list, setList] = useState([]);
  const [view, setView] = useState("list");       // list | edit
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(null);
  const [problems, setProblems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const [turnOn, setTurnOn] = useState(null);     // the confirm screen's payload

  const [earlier, setEarlier] = useState([]);      // ATLAS-4: the Earlier list below, so "none" is said only when there are none
  const reload = () => apiFetch("/sequences/home").then(r => { setList(r.sequences || []); }).catch(() => setList([]));
  useEffect(() => { apiFetch("/sequences/builder").then(setBuilder).catch(() => setBuilder(null)); reload();
    apiFetch("/sequences").then(r => setEarlier(Array.isArray(r) ? r : [])).catch(() => setEarlier([])); }, []);

  const blank = () => ({
    name: "", trigger: "first_gift",
    tracks: [{ key: "everyone", label: "Everyone else", rule: "everyone_else", value: "" }],
    steps: [{ trackKey: "everyone", dayOffset: 0, subject: "", body: "", sendEvenAfterGift: true }],
  });

  const open = async (id) => {
    setProblems([]); setPreview(null);
    if (!id) { setForm(blank()); setEditingId(null); setView("edit"); return; }
    const s = await apiFetch(`/sequences/tracked/${id}`).catch(() => null);
    if (!s) return;
    setEditingId(id);
    setForm({
      name: s.name, trigger: s.trigger,
      tracks: Array.isArray(s.tracks) ? s.tracks : [],
      steps: (s.steps || []).map(st => ({ trackKey: st.track_key, dayOffset: st.delay_days,
        subject: st.subject, body: st.body, sendEvenAfterGift: st.send_even_after_gift === true })),
    });
    setView("edit");
  };

  const save = async () => {
    setBusy(true); setProblems([]);
    try {
      const path = editingId ? `/sequences/tracked/${editingId}` : "/sequences/tracked";
      const r = await apiFetch(path, { method: editingId ? "PUT" : "POST", body: JSON.stringify(form) });
      setEditingId(r.id); await reload(); setView("list");
    } catch (e) {
      // A sequence that cannot be turned on says so BEFORE she tries — the
      // server's own refusals, in her words, not a stack trace.
      const p = e && e.body && e.body.problems;
      setProblems(Array.isArray(p) ? p : [errorMessage(e, "Could not save this sequence")]);
    }
    setBusy(false);
  };

  const askTurnOn = async (id) => {
    const p = await apiFetch(`/sequences/tracked/${id}/turn-on-preview`).catch(() => null);
    if (p) setTurnOn({ id, ...p });
  };
  const doTurnOn = async () => {
    try { await apiFetch(`/sequences/tracked/${turnOn.id}/turn-on`, { method: "POST" }); setTurnOn(null); reload(); }
    catch (e) { sayNo("Not turned on", errorMessage(e, "Could not turn this on")); }
  };
  const turnOff = async (id) => {
    try { await apiFetch(`/sequences/tracked/${id}/turn-off`, { method: "POST" }); reload(); }
    catch (e) { sayNo("Not turned off", errorMessage(e, "Could not turn this off")); }
  };
  const showPreview = async (id) => {
    const p = await apiFetch(`/sequences/tracked/${id}/preview`).catch(() => null);
    setPreview(p);
  };

  const [, reloadGate] = useSequenceGate();
  const tzPaused = !!(builder && !builder.canRun);
  const gateChosen = () => { apiFetch("/sequences/builder").then(setBuilder).catch(() => {}); reloadGate(); reload(); };

  const upd = (p) => setForm(f => ({ ...f, ...p }));
  const updTrack = (i, p) => setForm(f => ({ ...f, tracks: f.tracks.map((t, j) => j === i ? { ...t, ...p } : t) }));
  const updStep = (i, p) => setForm(f => ({ ...f, steps: f.steps.map((s, j) => j === i ? { ...s, ...p } : s) }));

  if (view === "edit" && form) {
    return (
      <div data-testid="seq-editor" style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 820 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <button onClick={() => setView("list")} style={{ ...S.btn("ghost"), padding: "6px 12px", fontSize: 12 }}>← Back</button>
          <span style={{ fontSize: 15, fontWeight: 700, color: T.ink }}>{editingId ? "Edit sequence" : "New sequence"}</span>
        </div>

        {problems.length > 0 && (
          <div data-testid="seq-problems" style={{ background: T.gold100, border: `1px solid ${T.gold300}`, borderRadius: 10, padding: "10px 14px", fontSize: 12.5, color: T.ink, lineHeight: 1.6 }}>
            {problems.map((p, i) => <div key={i}>{p}</div>)}
          </div>
        )}

        <div>
          <label style={S.label}>What is it called</label>
          <input value={form.name} onChange={e => upd({ name: e.target.value })} placeholder="Welcome" style={S.input} data-testid="seq-name" />
        </div>
        <div>
          <label style={S.label}>What starts it</label>
          <select value={form.trigger} onChange={e => upd({ trigger: e.target.value })} style={S.input} data-testid="seq-trigger">
            {(builder?.triggers || []).map(t => <option key={t.key} value={t.key}>{t.label}</option>)}
          </select>
          <div style={{ fontSize: 11.5, color: T.ink3, marginTop: 5, lineHeight: 1.5 }}>
            It starts from the day you turn it on. Nobody who already qualified is added.
          </div>
        </div>

        {/* TRACKS. Tried in order, first match wins — so the order on this
            screen IS the rule, and the last one has to be Everyone else. */}
        <div>
          <label style={S.label}>Tracks, tried in order, first match wins</label>
          {form.tracks.map((t, i) => (
            <div key={i} style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 6 }}>
              <input value={t.label || ""} onChange={e => updTrack(i, { label: e.target.value, key: t.key || e.target.value.toLowerCase().replace(/\W+/g, "_") })}
                placeholder="Name this track" style={{ ...S.input, flex: "0 0 180px", marginBottom: 0 }} />
              <select value={t.rule} onChange={e => updTrack(i, { rule: e.target.value })} style={{ ...S.input, flex: 1, marginBottom: 0 }}>
                {(builder?.trackRules || []).map(r => <option key={r.key} value={r.key}>{r.label}</option>)}
              </select>
              {(t.rule === "fund" || t.rule === "source") && (
                <input value={t.value || ""} onChange={e => updTrack(i, { value: e.target.value })}
                  placeholder={t.rule === "fund" ? "Which fund" : "Which source"} style={{ ...S.input, flex: "0 0 150px", marginBottom: 0 }} />
              )}
              {form.tracks.length > 1 && (
                <button onClick={() => setForm(f => ({ ...f, tracks: f.tracks.filter((_, j) => j !== i) }))}
                  style={{ ...S.btn("ghost"), padding: "6px 10px", fontSize: 12 }}>✕</button>
              )}
            </div>
          ))}
          <button onClick={() => setForm(f => ({ ...f, tracks: [...f.tracks.slice(0, -1),
              { key: "track_" + (f.tracks.length), label: "", rule: "gift_major", value: "" }, f.tracks[f.tracks.length - 1]] }))}
            style={{ ...S.btn("ghost"), fontSize: 12 }}>+ Add a track</button>
        </div>

        {/* STEPS. Her words. Steward will not write them. */}
        <div>
          <label style={S.label}>Steps</label>
          {form.steps.map((s, i) => (
            <div key={i} style={{ border: `1px solid ${T.bg3}`, borderRadius: 10, padding: 12, marginBottom: 8, background: T.white }}>
              <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
                <select value={s.trackKey} onChange={e => updStep(i, { trackKey: e.target.value })} style={{ ...S.input, flex: "0 0 180px", marginBottom: 0 }}>
                  {form.tracks.map(t => <option key={t.key} value={t.key}>{t.label || t.key}</option>)}
                </select>
                <span style={{ fontSize: 12, color: T.ink3 }}>day</span>
                <input type="number" min="0" value={s.dayOffset} onChange={e => updStep(i, { dayOffset: parseInt(e.target.value, 10) || 0 })}
                  style={{ ...S.input, flex: "0 0 72px", marginBottom: 0 }} />
                <span style={{ fontSize: 12, color: T.ink3 }}>after they join</span>
                <button onClick={() => setForm(f => ({ ...f, steps: f.steps.filter((_, j) => j !== i) }))}
                  style={{ ...S.btn("ghost"), padding: "6px 10px", fontSize: 12, marginLeft: "auto" }}>✕</button>
              </div>
              <input value={s.subject} onChange={e => updStep(i, { subject: e.target.value })} placeholder="Subject" style={S.input} />
              <textarea value={s.body} onChange={e => updStep(i, { body: e.target.value })} rows={5}
                placeholder="Your words. Steward will not write them." style={{ ...S.input, resize: "vertical", fontFamily: "inherit" }} />
              <label style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12, color: T.ink2, cursor: "pointer" }}>
                <input type="checkbox" checked={!!s.sendEvenAfterGift} onChange={e => updStep(i, { sendEvenAfterGift: e.target.checked })}
                  style={{ accentColor: T.greenLine }} />
                Send this one even if they give again
              </label>
            </div>
          ))}
          <button onClick={() => setForm(f => ({ ...f, steps: [...f.steps, { trackKey: f.tracks[0].key, dayOffset: 3, subject: "", body: "", sendEvenAfterGift: false }] }))}
            style={{ ...S.btn("ghost"), fontSize: 12 }}>+ Add a step</button>
        </div>

        <div style={{ fontSize: 11.5, color: T.ink3, lineHeight: 1.6, background: T.bg2, borderRadius: 8, padding: "9px 12px" }}>
          <strong>Fields you can use:</strong> {(builder?.mergeFields || []).map(f => "{{" + f.key + "}}").join("  ")}
          <div style={{ marginTop: 6 }}>{builder?.stopNote}</div>
        </div>

        <div style={{ display: "flex", gap: 10 }}>
          <button onClick={save} disabled={busy} data-testid="seq-save" style={{ ...S.btn("send"), opacity: busy ? 0.6 : 1 }}>
            {busy ? <><Spin /> Saving…</> : "Save, and leave it off"}
          </button>
          <button onClick={() => setView("list")} style={S.btn("ghost")}>Cancel</button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, maxWidth: 820 }}>
      {tzPaused && <TimezoneGateBanner onChosen={gateChosen} />}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ fontSize: 13, color: T.ink2, lineHeight: 1.6, maxWidth: 560 }}>
          A sequence runs for each new person on its own, in your words, on weekday
          mornings where you are. You write it, you turn it on, and every send is yours.
        </div>
        <button onClick={() => open(null)} data-testid="seq-new" style={S.btn("send")}>New sequence</button>
      </div>

      {list.length === 0
        ? (sequencesEmptyLine(list, earlier) && <div data-testid="seq-empty" style={{ fontSize: 13, color: T.ink3 }}>{sequencesEmptyLine(list, earlier)}</div>)
        : list.map(s => (
          <div key={s.id} data-testid="seq-row" {...interactive(() => open(s.id), { row: true, label: `Edit ${s.line}` })} style={{ border: `1px solid ${T.bg3}`, borderRadius: 12, padding: "13px 16px", background: T.white, display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: T.ink }}>{s.line}</div>
              <div style={{ fontSize: 11.5, color: T.ink3, marginTop: 3 }} data-testid="seq-status">
                {sequenceStatusWord({ active: s.status === "active", tzPaused, mailOff, tzWord: PAUSED_FOR_TZ })}
              </div>
            </div>
            <button onClick={() => showPreview(s.id)} style={{ ...S.btn("ghost"), fontSize: 12 }}>Preview</button>
            <button onClick={() => open(s.id)} style={{ ...S.btn("ghost"), fontSize: 12 }}>Edit</button>
            {s.status === "active"
              ? <button onClick={() => turnOff(s.id)} data-testid="seq-off" style={{ ...S.btn("ghost"), fontSize: 12 }}>Turn off</button>
              : <button onClick={() => askTurnOn(s.id)} data-testid="seq-on" style={{ ...S.btn("send"), fontSize: 12 }}>Turn on</button>}
          </div>
        ))}

      {/* THE MOMENT OF TURNING IT ON is the moment to say that enrollment is
          not retroactive, with the number attached. */}
      {turnOn && (
        <Modal onClose={() => setTurnOn(null)} title="Turn this on">
          <div style={{ fontSize: 13.5, color: T.ink, lineHeight: 1.65, marginBottom: 14 }} data-testid="turn-on-sentence">
            {turnOn.retroactiveSentence}
          </div>
          <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.6, marginBottom: 16 }}>{turnOn.stopNote}</div>
          {turnOn.blockedReason && <div data-testid="turn-on-blocked" style={{ fontSize: 13, color: T.ink, lineHeight: 1.6, marginBottom: 14 }}>{turnOn.blockedReason}</div>}
          <div style={{ display: "flex", gap: 10 }}>
            <button onClick={doTurnOn} disabled={!turnOn.canTurnOn} data-testid="turn-on-confirm" style={S.btn("send")}>Turn it on</button>
            <button onClick={() => setTurnOn(null)} style={S.btn("ghost")}>Not yet</button>
          </div>
        </Modal>
      )}

      {preview && (
        <Modal onClose={() => setPreview(null)} title={preview.person ? `What ${preview.person.name} would read` : "Preview"}>
          {!preview.person
            ? <div style={{ fontSize: 13, color: T.ink3 }}>{preview.note}</div>
            : preview.steps.map(st => (
              <div key={st.trackKey + "-" + st.stepOrder} style={{ borderBottom: `1px solid ${T.hair}`, paddingBottom: 12, marginBottom: 12 }}>
                <div style={{ fontSize: 11, color: T.ink3, marginBottom: 4 }}>{st.trackKey} · day {st.dayOffset}</div>
                <div style={{ fontSize: 14, fontWeight: 700, color: T.ink, marginBottom: 6 }}>{subjectPreview(st.subject)}</div>
                <div style={{ fontSize: 13, color: T.ink2, lineHeight: 1.65, whiteSpace: "pre-wrap" }}>{st.body}</div>
                {st.missing.length > 0 && (
                  <div style={{ fontSize: 11.5, color: T.brassText, marginTop: 6 }}>
                    Blank for {preview.person.name}: {st.missing.map(m => "{{" + m + "}}").join(", ")}
                  </div>
                )}
              </div>
            ))}
        </Modal>
      )}
    </div>
  );
}

function SequencesPanel({ data }) {
  const { page: mailPage, types: mailTypes } = useMailTypes();   // SENDS-1
  const mailOff = sequencesMailOff(mailPage, mailTypes);
  const [seqGate] = useSequenceGate();
  const tzPaused = !!(seqGate && !seqGate.canRun);
  const [seqList, setSeqList] = useState([]);
  const [seqLoading, setSeqLoading] = useState(true);
  const [view, setView] = useState("list");
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ name: "", trigger: "manual", triggerStage: "", status: "active", steps: [{ delayDays: 0, subject: "", body: "" }] });
  const [saveLoading, setSaveLoading] = useState(false);
  const [expandedEnr, setExpandedEnr] = useState(null);
  const [enrollmentsMap, setEnrollmentsMap] = useState({});
  const [stepAiLoading, setStepAiLoading] = useState({});

  const loadSeqs = async () => {
    setSeqLoading(true);
    try { setSeqList(await apiFetch("/sequences")); } catch (e) {}
    setSeqLoading(false);
  };
  useEffect(() => { loadSeqs(); }, []);
  useLive("comms.sequences", ["task"], loadSeqs);

  const openBuilder = async (seq = null) => {
    if (seq) {
      setEditing(seq);
      const steps = await apiFetch(`/sequences/${seq.id}/steps`).catch(() => []);
      setForm({
        name: seq.name,
        trigger: seq.trigger,
        triggerStage: seq.trigger_stage || "",
        status: seq.status,
        steps: steps.length ? steps.map(s => ({ delayDays: s.delay_days, subject: s.subject, body: s.body })) : [{ delayDays: 0, subject: "", body: "" }],
      });
    } else {
      setEditing(null);
      setForm({ name: "", trigger: "manual", triggerStage: "", status: "active", steps: [{ delayDays: 0, subject: "", body: "" }] });
    }
    setView("builder");
  };

  const saveSeq = async () => {
    if (!form.name.trim()) return;
    setSaveLoading(true);
    try {
      const payload = { ...form };
      if (editing) await apiFetch(`/sequences/${editing.id}`, { method: "PUT", body: JSON.stringify(payload) });
      else await apiFetch("/sequences", { method: "POST", body: JSON.stringify(payload) });
      await loadSeqs();
      setView("list"); setEditing(null);
    } catch (e) { sayNo("Not saved", errorMessage(e)); }
    setSaveLoading(false);
  };

  const deleteSeq = async (id) => {
    if (!(await askConfirm({ title: "Delete this sequence?", body: "The sequence and every enrollment in it go for good. Nobody in it gets another step. This cannot be undone.", yes: "Delete sequence", danger: true }))) return;
    try { await apiFetch(`/sequences/${id}`, { method: "DELETE" }); await loadSeqs(); }
    catch (e) { sayNo("Not removed", errorMessage(e)); }
  };

  const toggleStatus = async (seq) => {
    const newStatus = seq.status === "active" ? "paused" : "active";
    try {
      await apiFetch(`/sequences/${seq.id}/status`, { method: "PATCH", body: JSON.stringify({ status: newStatus }) });
      setSeqList(prev => prev.map(s => s.id === seq.id ? { ...s, status: newStatus } : s));
    } catch (e) { sayNo(newStatus === "active" ? "Not turned on" : "Not turned off", errorMessage(e)); }
  };

  const viewEnrollments = async (seqId) => {
    if (expandedEnr === seqId) { setExpandedEnr(null); return; }
    setExpandedEnr(seqId);
    try {
      const rows = await apiFetch(`/sequences/${seqId}/enrollments`);
      setEnrollmentsMap(prev => ({ ...prev, [seqId]: rows }));
    } catch (e) {}
  };

  const unenroll = async (seqId, donorId) => {
    try {
      await apiFetch(`/sequences/${seqId}/unenroll`, { method: "POST", body: JSON.stringify({ donorId }) });
      setEnrollmentsMap(prev => ({ ...prev, [seqId]: (prev[seqId] || []).map(e => e.donor_id === donorId ? { ...e, status: "unsubscribed" } : e) }));
    } catch (e) { sayNo("Not removed", errorMessage(e)); }
  };

  const addStep = () => setForm(f => ({ ...f, steps: [...f.steps, { delayDays: 3, subject: "", body: "" }] }));
  const removeStep = i => setForm(f => ({ ...f, steps: f.steps.filter((_, idx) => idx !== i) }));
  const updateStep = (i, patch) => setForm(f => ({ ...f, steps: f.steps.map((s, idx) => idx === i ? { ...s, ...patch } : s) }));

  // CAMPAIGN-2 item 5: "Write with AI" "produced no visible change at all": with AI unavailable the
  // route answered Steward's starting words (often the words already there) and the reason was
  // dropped. Now a draft fills the step; anything else leaves her words alone and says why not, what
  // to do, and offers the starting words as her choice.
  const [stepAiNote, setStepAiNote] = useState({});
  const writeWithAI = async (i) => {
    const step = form.steps[i];
    const trig = SEQ_TRIGGERS.find(t => t.id === form.trigger) || SEQ_TRIGGERS[3];
    setStepAiLoading(prev => ({ ...prev, [i]: true }));
    try {
      const r = await apiFetch("/ai/draft-email", { method: "POST",
        body: JSON.stringify({ purpose: "sequence", context: trig.ctx, step: i + 1, steps: form.steps.length, subjectHint: step.subject || "" }) });
      const patch = step.subject ? { body: r.body } : { subject: r.subject, body: r.body };
      if (r.source === "ai") {
        updateStep(i, patch);
        setStepAiNote(prev => ({ ...prev, [i]: { sentence: "Steward wrote this step. Read every word before you turn the sequence on." } }));
      } else {
        const wn = r.whyNot || { sentence: "Steward set the written draft aside, so nothing was drafted.", what: (r.reasons || []).join(" ") || "Write the words yourself." };
        // Pressed again for the same reason: the note says it was tried again, so the press is answered.
        setStepAiNote(prev => ({ ...prev, [i]: { ...wn, why: wn.reason || "set_aside", starting: patch,
          tries: prev[i] && prev[i].why === (wn.reason || "set_aside") ? (prev[i].tries || 1) + 1 : 1 } }));
      }
    } catch (e) {
      setStepAiNote(prev => ({ ...prev, [i]: { sentence: errorMessage(e, "The draft could not be written just now."), what: e && e.aiOff ? "Write the words yourself." : "Try again in a minute, or write the words yourself.", why: "error" } }));
    }
    setStepAiLoading(prev => ({ ...prev, [i]: false }));
  };

  const trigLabel = id => SEQ_TRIGGERS.find(t => t.id === id)?.label || triggerLabel(id);   // FEEL-1: "First gift", never "first_gift"
  const inp = { background: T.bg, border: "1px solid " + T.bg3, borderRadius: 8, padding: "9px 12px", color: T.ink, fontSize: 13, outline: "none", width: "100%", boxSizing: "border-box" };

  // Builder view
  if (view === "builder") return (
    <div data-testid="seq-builder" style={{ display: "flex", flexDirection: "column", gap: 18, maxWidth: 680 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <button onClick={() => { setView("list"); setEditing(null); }} style={{ ...S.btn("ghost"), padding: "6px 12px", fontSize: 12 }}>← Back</button>
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: T.ink }}>{editing ? "Edit sequence" : "New sequence"}</h2>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 12, background: T.bg2, borderRadius: 12, padding: 16 }}>
        <div>
          <div style={S.label}>Sequence Name</div>
          <input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder="e.g. Lapsed donor re-engagement" style={inp}/>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <div>
            <div style={S.label}>Trigger</div>
            <select value={form.trigger} onChange={e => setForm(f => ({ ...f, trigger: e.target.value }))} style={{ ...inp, cursor: "pointer" }}>
              {SEQ_TRIGGERS.filter(t => !t.legacy || form.trigger === t.id).map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
          </div>
          <div>
            <div style={S.label}>Status</div>
            <select value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value }))} style={{ ...inp, cursor: "pointer" }}>
              <option value="active">Active</option>
              <option value="paused">Paused</option>
            </select>
          </div>
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: T.ink }}>Steps</div>
        {form.steps.map((step, i) => (
          <SeqStep key={i} step={step} index={i} total={form.steps.length}
            onChange={patch => updateStep(i, patch)}
            onRemove={() => removeStep(i)}
            onAI={() => writeWithAI(i)}
            aiLoading={!!stepAiLoading[i]}
            aiNote={stepAiNote[i] || null}
            onUseStarting={() => { const n = stepAiNote[i]; if (n && n.starting) updateStep(i, n.starting); setStepAiNote(prev => ({ ...prev, [i]: null })); }}
          />
        ))}
        <button onClick={addStep} style={{ ...S.btn("ghost"), alignSelf: "flex-start", fontSize: 12, display: "flex", alignItems: "center", gap: 5 }}>+ Add Step</button>
      </div>

      <div style={{ display: "flex", gap: 8 }}>
        <button onClick={saveSeq} disabled={saveLoading || !form.name.trim()} style={{ ...S.btn("primary"), opacity: saveLoading || !form.name.trim() ? 0.6 : 1 }}>
          {saveLoading ? "Saving…" : editing ? "Save Changes" : "Create Sequence"}
        </button>
        <button onClick={() => { setView("list"); setEditing(null); }} style={S.btn("ghost")}>Cancel</button>
      </div>
    </div>
  );

  // List view. SWEEP-3: the sequence builder above is where a sequence is
  // made now; this list is only the ones made before it, so with none there
  // is nothing to draw (it was a second "No sequences yet" and a second New
  // button), and the "Trigger now" control that answered with a browser alert is gone.
  if (seqLoading || seqList.length === 0) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: T.ink }}>Earlier sequences</h2>
      </div>

      <div style={{ background: T.bg2, borderRadius: 10, padding: "12px 16px", fontSize: 12, color: T.ink3, lineHeight: 1.6 }}>
        Sequences made before the builder above. Each one sends its steps on its own while it is on and Journey emails are on.
      </div>

      {(
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {seqList.map(seq => {
            const isActive = seq.status === "active";
            const enrList = enrollmentsMap[seq.id] || [];
            return (
              <div key={seq.id} style={{ background: T.white, borderRadius: 12, border: "1px solid " + T.bg3, overflow: "hidden", boxShadow: T.shadow }}>
                <div style={{ padding: "14px 16px" }}>
                  <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                    <div style={{ flex: 1 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <div style={{ fontSize: 15, fontWeight: 700, color: T.ink }}>{seq.name}</div>
                        <span data-testid="legacy-seq-status" style={{ fontSize: 10, fontWeight: 700, borderRadius: 99, padding: "3px 9px", background: isActive && !tzPaused && !mailOff ? T.wash : T.bg2, color: isActive && !tzPaused && !mailOff ? T.greenText : T.ink3 }}>{sequenceStatusWord({ active: isActive, tzPaused, mailOff, legacy: true, tzWord: PAUSED_FOR_TZ })}</span>
                      </div>
                      <div style={{ fontSize: 12, color: T.ink3, marginTop: 4 }}>
                        {trigLabel(seq.trigger)} · <span style={{ color: T.brassText, fontWeight: 700 }}>{seq.step_count} step{seq.step_count != 1 ? "s" : ""}</span> · {seq.active_enrollments} active
                      </div>
                      {/* FLOWS-8 (W-1112-Fundraising-21): a step with no words is not a finished step */}
                      {seq.not_ready && <div data-testid="seq-not-ready" style={{ fontSize: 12.5, color: T.ink, marginTop: 6, lineHeight: 1.5 }}>
                        <strong>{seq.not_ready_why === "unfilled_field" ? "Needs a fix." : "Not ready: no message yet."}</strong> {seq.not_ready}</div>}
                    </div>
                    <div style={{ display: "flex", gap: 6, flexShrink: 0, flexWrap: "wrap" }}>
                      <button onClick={() => viewEnrollments(seq.id)} style={{ ...S.btn("ghost"), fontSize: 11, padding: "5px 10px" }}>
                        {expandedEnr === seq.id ? "Hide" : "Enrollments"}
                      </button>
                      <button onClick={() => toggleStatus(seq)} data-testid="legacy-seq-toggle" disabled={!isActive && !!seq.not_ready}
                        title={!isActive && seq.not_ready ? seq.not_ready : undefined} style={{ ...S.btn("ghost"), fontSize: 11, padding: "5px 10px", opacity: !isActive && seq.not_ready ? 0.5 : 1 }}>
                        {isActive ? "Pause" : "Resume"}
                      </button>
                      <button onClick={() => openBuilder(seq)} style={{ ...S.btn("subtle"), fontSize: 11, padding: "5px 10px" }}>Edit</button>
                      <button onClick={() => deleteSeq(seq.id)} style={{ ...S.btn("danger"), fontSize: 11, padding: "5px 10px" }}>Delete</button>
                    </div>
                  </div>
                </div>

                {expandedEnr === seq.id && (
                  <div style={{ borderTop: "1px solid " + T.bg3, padding: "12px 16px", background: T.bg }}>
                    {enrList.length === 0 ? (
                      <div style={{ fontSize: 12, color: T.ink3, textAlign: "center", padding: "8px 0" }}>No enrollments yet.</div>
                    ) : (
                      <div>
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 160px 80px 100px 100px 80px", gap: 8, padding: "5px 0", fontSize: 10, fontWeight: 700, color: T.ink3, borderBottom: "1px solid " + T.bg3, marginBottom: 4 }}>
                          <span>Donor</span><span>Email</span><span>Step</span><span>Next Send</span><span>Status</span><span></span>
                        </div>
                        {enrList.map(e => (
                          <div key={e.id} style={{ display: "grid", gridTemplateColumns: "1fr 160px 80px 100px 100px 80px", gap: 8, padding: "7px 0", borderBottom: "1px solid " + T.hair, alignItems: "center" }}>
                            <span style={{ fontSize: 13, fontWeight: 600, color: T.ink, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{e.donor_name}</span>
                            <span style={{ fontSize: 11, color: T.ink3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{e.donor_email}</span>
                            <span style={{ fontSize: 12, color: T.brassText, fontWeight: 700 }}>{e.current_step}/{e.total_steps}</span>
                            <span style={{ fontSize: 11, color: T.ink3 }}>{e.next_send_at ? new Date(e.next_send_at).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "not scheduled"}</span>
                            <span style={{ fontSize: 10, fontWeight: 700, borderRadius: 99, padding: "2px 7px", background: e.status === "active" ? T.wash : T.bg2, color: e.status === "active" ? T.greenText : T.ink3, display: "inline-block" }}>{e.status}</span>
                            {e.status === "active" && (
                              <button onClick={() => unenroll(seq.id, e.donor_id)} style={{ fontSize: 10, background: "transparent", border: "1px solid " + alpha(T.terracotta, "66"), borderRadius: 6, padding: "2px 7px", color: T.terraText, cursor: "pointer" }}>Unenroll</button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Milestone Drafts panel ───────────────────────────────────────────────────
// AI-drafted giving-milestone/anniversary emails, queued here for a human to
// approve/edit/send rather than going out automatically — see
// processSequences()'s 'milestone' branch in server.js for why.
// WIRE-1-ADDENDUM: the Agent's drafts are drafts to review too. They keep
// their own queue (approving one marks its gift thanked), so this is the door
// to it: how many are waiting, and Review all, in a row.
function MilestoneDraftsPanel({ highlightDraftId, onEditTemplate, onReady = null }) {
  const [drafts, setDrafts] = useState([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => { if (!loading && onReady) onReady(); }, [loading]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState({ subject: "", body: "" });
  const [busyId, setBusyId] = useState(null);
  const rowRefs = useRef({});

  // COMMS-3 item 1: only the first read shows the spinner. A re-read after a change keeps the
  // page on screen: the spinner unmounted the thank-yous below, and the draft she had just
  // opened closed under her click (staging, 26 Nov). The newest read's answer wins.
  const seq = useRef(0);
  const load = async () => {
    const n = ++seq.current;
    try { const r = await apiFetch("/milestone-drafts"); if (n === seq.current) setDrafts(r); } catch (e) {}
    if (n === seq.current) setLoading(false);
  };
  useEffect(() => { load(); }, []);

  useEffect(() => {
    if (!highlightDraftId || loading) return;
    const el = rowRefs.current[highlightDraftId];
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [highlightDraftId, loading]);

  const startEdit = (d) => { setEditingId(d.id); setEditForm({ subject: d.subject, body: d.body, opened: { subject: d.subject, body: d.body } }); };   // FIX-279: a gift can land while she edits, so Save says what she was shown
  const cancelEdit = () => { setEditingId(null); };

  const saveEdit = async (id) => {
    setBusyId(id);
    try {
      // FIX-279: what is on the screen is what was saved, never this page's own copy of what she typed.
      const saved = await apiFetch(`/milestone-drafts/${id}`, { method: "PUT", body: JSON.stringify(editForm) });
      setDrafts(prev => prev.map(d => d.id === id ? { ...d, ...saved } : d));
      setEditingId(null);
    } catch (e) { sayNo("Not saved", errorMessage(e)); }
    setBusyId(null);
  };

  const send = async (id) => {
    if (!(await askConfirm({ title: "Send this email now?", body: "It goes to the donor as soon as you say so.", yes: "Send" }))) return;
    setBusyId(id);
    try {
      await apiFetch(`/milestone-drafts/${id}/send`, { method: "POST" });
      setDrafts(prev => prev.filter(d => d.id !== id));
    } catch (e) {
      if (e.code === "already_sent") setDrafts(prev => prev.filter(d => d.id !== id));   // FIX-308: it went, so it leaves the list
      sayNo("Not sent", errorMessage(e));
    }
    setBusyId(null);
  };

  // FIX-12 Part 2: "reviewed" is her saying the words are right. Only
  // reviewed drafts go out with "Send all reviewed".
  const markReviewed = async (id) => {
    setBusyId(id);
    try {
      await apiFetch(`/milestone-drafts/${id}/reviewed`, { method: "POST" });
      setDrafts(prev => prev.map(d => d.id === id ? { ...d, reviewed_at: new Date().toISOString() } : d));
    } catch (e) { sayNo("Not saved", errorMessage(e)); }
    setBusyId(null);
  };
  const reviewedCount = drafts.filter(d => d.reviewed_at && !(d.linkCheck && !d.linkCheck.ok)).length;   // FLOWS-9: a draft with a broken link is never ready
  // SENDS-2: the send plan shows every name before anything goes, and sends exactly that list.
  const sendAllReviewed = async () => {
    setBusyId("all");
    try {
      const r = await askSendPlan({ kind: "milestone_reviewed", ids: drafts.filter(d => d.reviewed_at).map(d => d.id) });
      if (r && ((r.failed && r.failed.length) || (r.skipped && r.skipped.length))) sayNo(r.sent > 0 ? "Sent, except for some" : "Not sent", r.message);
      if (r) await load();
    } catch (e) { sayNo("Not sent", errorMessage(e)); }
    setBusyId(null);
  };

  // EMAIL-1 — the draft's words from a template, with this person's name in
  // them. Still a draft; Undo puts the old words back.
  const fromTemplate = async (d, tpl) => {
    setBusyId(d.id);
    try {
      const r = await apiFetch(`/milestone-drafts/${d.id}/from-template`, { method: "POST", body: JSON.stringify({ templateId: tpl.id }) });
      setDrafts(prev => prev.map(x => x.id === d.id ? { ...x, ...r.draft } : x));
      offerUndo({ message: r.sentence, undoAction: async () => {
        const y = await apiFetch(`/milestone-drafts/${d.id}/restore`, { method: "POST", body: JSON.stringify(r.previous) });
        setDrafts(prev => prev.map(x => x.id === d.id ? { ...x, ...y.draft } : x));
        return y;
      } }, "draft");
    } catch (e) { sayNo("That didn't go through", errorMessage(e)); }
    setBusyId(null);
  };

  // COMMS-1: × archives the draft (never deletes it), with Undo; Select dismisses many.
  const dismiss = async (id) => {
    setBusyId(id);
    try {
      if (await dismissDrafts([{ kind: "milestone", id }], { onRestored: () => load() })) setDrafts(prev => prev.filter(d => d.id !== id));
    } catch (e) { sayNo("Not removed", errorMessage(e)); }
    setBusyId(null);
  };
  const sel = useSelection();
  const [tyCount, setTyCount] = useState(0), [agentCount, setAgentCount] = useState(0);   // COMMS-3: "Select several" needs two or more
  const dismissSelected = async () => {
    try {
      if (await dismissDrafts(sel.list, { onRestored: () => load() })) {
        const gone = new Set(sel.list.filter(x => x.kind === "milestone").map(x => x.id));
        setDrafts(prev => prev.filter(d => !gone.has(d.id)));
        sel.setSelecting(false);
      }
    } catch (e) { sayNo("Not removed", errorMessage(e)); }
  };
  const draftRev = useChangeRev(["draft"]);
  useEffect(() => { if (draftRev) load(); }, [draftRev]);   // eslint-disable-line react-hooks/exhaustive-deps

  const inp = { background: T.bg, border: "1px solid " + T.bg3, borderRadius: 8, padding: "9px 12px", color: T.ink, fontSize: 13, outline: "none", width: "100%", boxSizing: "border-box", fontFamily: "inherit" };

  if (loading) return <Spin />;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div>
        <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: T.ink }}>Drafts to review</h2>
        {/* COMMS-3 item 2: what to do, in one line. */}
        <p data-testid="drafts-lead" style={{ margin: "4px 0 0", fontSize: 13.5, color: T.ink2 || T.ink }}>
          Steward wrote these for you. Read one, send it from your own email, then mark it sent.
        </p>
        <div style={{ marginTop: 12 }}><SelectBar selecting={sel.selecting} setSelecting={sel.setSelecting} selected={sel.list} onDismiss={dismissSelected} total={drafts.length + tyCount + agentCount} /></div>
        <AgentDraftsWaiting highlightDraftId={highlightDraftId} selection={sel} onCount={setAgentCount} />
        <div style={{ marginTop: 14 }}><ThankYouDrafts highlightId={highlightDraftId} testid="comms-ty-drafts" selection={sel} onCount={setTyCount}
          intro="Each one is for a gift. The words are a draft: change anything in your own email before you send it." /></div>
        {reviewedCount > 0 && (
          <button type="button" data-commit data-testid="drafts-send-reviewed" onClick={sendAllReviewed} disabled={busyId === "all"}
            style={{ marginTop: 12, background: T.green, border: "none", borderRadius: 8, padding: "8px 14px", color: T.onFill, fontSize: 12.5, fontWeight: 700, cursor: "pointer" }}>
            {busyId === "all" ? "Sending…" : `Send all reviewed (${reviewedCount})`}
          </button>
        )}
      </div>

      {drafts.length + tyCount + agentCount === 0 && (
        <div style={{ background: T.bg2, borderRadius: 12, padding: 40, textAlign: "center", color: T.ink3, fontSize: 14 }}>
          Nothing waiting on you. When a donor crosses a milestone, hits a giving anniversary or reaches a journey step, the draft waits here for you. Nothing sends itself.
        </div>
      )}

      {drafts.map(d => (
        <div key={d.id} ref={el => { rowRefs.current[d.id] = el; }} style={{ background: T.white, border: (highlightDraftId === d.id ? "2px solid " + T.gold : "1px solid " + T.bg3), boxShadow: highlightDraftId === d.id ? "0 0 0 3px " + alpha(T.gold, "22") : "none", borderRadius: 12, padding: 18, transition: "box-shadow 0.3s" }}>
          <div data-testid="milestone-draft-row" data-draft={d.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 10, gap: 10 }}>
            {sel.selecting && <SelectBox checked={sel.has("milestone", d.id)} onChange={on => sel.toggle("milestone", d.id, on)} label={`Select the draft to ${d.donor_name}`} />}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 15, fontWeight: 700, color: T.ink }}>
                {d.donor_id ? <DonorLink id={d.donor_id} data-testid="draft-person" style={{ color: T.ink }}>{d.donor_name}</DonorLink> : d.donor_name}
              </div>
              <div style={{ fontSize: 12, color: T.ink3 }}>{d.donor_email} · {d.donor_id
                ? <Figure variant="cell" kind="money" value={Number(d.donor_total_giving || 0)} label={`${d.donor_name}, lifetime giving`} source={{ key: "donor-lifetime", params: { donor: d.donor_id } }} />
                : fmtFull(d.donor_total_giving || 0)} lifetime giving{Number(d.donor_before_steward) > 0 ? `, including ${fmtFull(d.donor_before_steward)} before Steward` : ""}</div>
              <div style={{ fontSize: 11.5, color: T.ink3, marginTop: 2 }}>
                {d.source && d.source.startsWith("workflow:") ? "Drafted by an automatic step" : d.source === "journey" ? "From a journey step" : "Milestone draft"}
                {d.reviewed_at ? <strong style={{ color: T.greenText }}> · Reviewed</strong> : null}
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <div style={{ fontSize: 11, color: T.ink3 }}>{displayOrgDate(d.created_at)}</div>
              <DismissX onClick={() => dismiss(d.id)} disabled={busyId === d.id} label={`Dismiss the draft to ${d.donor_name}`} />
            </div>
          </div>

          {/* FLOWS-7: a link that does not open, or a video nobody recorded, said in brass at the top. */}
          {d.linkCheck && !d.linkCheck.ok && (
            <div data-testid="draft-link-warning" role="note" style={{ background: T.gold50, border: "1px solid " + T.gold300, color: T.brassText, borderRadius: 8, padding: "8px 12px", fontSize: 12.5, fontWeight: 600, marginBottom: 10, lineHeight: 1.5, overflowWrap: "anywhere" }}>
              {d.linkCheck.sentence}
            </div>
          )}
          {editingId === d.id ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <input style={inp} value={editForm.subject} onChange={e => setEditForm(f => ({ ...f, subject: e.target.value }))} placeholder="Subject" />
              <textarea style={{ ...inp, minHeight: 140, resize: "vertical" }} value={editForm.body} onChange={e => setEditForm(f => ({ ...f, body: e.target.value }))} placeholder="Body" />
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={() => saveEdit(d.id)} disabled={busyId === d.id} style={{ background: T.green, border: "none", borderRadius: 8, padding: "8px 14px", color: T.onFill, fontSize: 12, fontWeight: 700, cursor: "pointer" }}>Save</button>
                <button onClick={cancelEdit} style={{ background: "transparent", border: "1px solid " + T.bg3, borderRadius: 8, padding: "8px 14px", color: T.ink3, fontSize: 12, cursor: "pointer" }}>Cancel</button>
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ background: T.bg, borderRadius: 8, padding: 14 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: T.ink, marginBottom: 6 }}>{d.subject}</div>
                <div style={{ fontSize: 13, color: T.ink2 || T.ink, lineHeight: 1.6, whiteSpace: "pre-wrap" }}>{d.body}</div>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={() => send(d.id)} disabled={busyId === d.id} style={{ background: T.green, border: "none", borderRadius: 8, padding: "8px 14px", color: T.onFill, fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
                  {busyId === d.id ? "Sending…" : "Send"}
                </button>
                {!d.reviewed_at && <button onClick={() => markReviewed(d.id)} disabled={busyId === d.id} style={{ background: "transparent", border: "1px solid " + T.bg3, borderRadius: 8, padding: "8px 14px", color: T.ink, fontSize: 12, cursor: "pointer" }}>Mark reviewed</button>}
                <button onClick={() => startEdit(d)} style={{ background: "transparent", border: "1px solid " + T.bg3, borderRadius: 8, padding: "8px 14px", color: T.ink, fontSize: 12, cursor: "pointer" }}>Edit</button>
                <TemplateStart disabled={busyId === d.id} onPick={tpl => fromTemplate(d, tpl)} />
                {/* FIX-39: a draft made from a template opens that template in the email editor. */}
                {d.template_id && onEditTemplate && (
                  <button type="button" data-testid="edit-in-editor" onClick={() => onEditTemplate(d.template_id)}
                    style={{ background: "transparent", border: "1px solid " + T.bg3, borderRadius: 8, padding: "8px 14px", color: T.ink2, fontSize: 12, cursor: "pointer" }}>Edit in editor</button>
                )}
              </div>
            </div>
          )}
        </div>
      ))}
      <DismissedDrafts />
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────
// ── INT-3 · THE CAMPAIGNS SOMEBODY ELSE SENT ────────────────────────────────
//
// Every number here opens its people, and the gifts column says what it is:
// gifts that arrived within thirty days of the send, sitting BESIDE the
// campaign. Not credited to it. A column headed "raised" beside an open rate is
// read as attribution whatever the footnote says, so the words do the work.
function EmailToolPanel({ onNavigate }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState(null);   // {campaign, which, people}
  useEffect(() => {
    apiFetch("/email-marketing/campaigns")
      .then(setD).catch(e => setErr(errorMessage(e, "That did not load.")));
  }, []);
  // FIX-40 · `page` opens the campaign's own page (what the tool reports about
  // it, then the people it can name); otherwise the people behind one number.
  const openRows = (c, which, page) => {
    apiFetch(`/email-marketing/campaigns/${c.id}/people?which=${which}`)
      .then(r => setOpen({ ...r, page: !!page })).catch(e => setErr(errorMessage(e, "Those rows did not load.")));
  };
  const pct = r => r === null || r === undefined ? "" : Math.round(r * 100) + "%";
  // A DATE FORMATTER, NOT A MONEY ONE. `fmtFull` is currency, and it printed
  // "$0" in the Sent column for every campaign: a date rendered as nothing,
  // twice a lie, because $0 also reads as a campaign that raised nothing.
  const sentDay = v => {
    if (!v) return "not sent";
    const d = new Date(String(v).length <= 10 ? String(v) + "T00:00:00Z" : v);
    return isNaN(d) ? String(v).slice(0, 10)
      : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
  };

  if (err) return <div style={{ color: T.ink, padding: 24 }}>{err}</div>;
  if (!d) return <Spin />;
  const rows = d.campaigns || [];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div>
        <div style={{ fontSize: 20, fontWeight: 700, color: T.ink }}>Your email tool</div>
        <div style={{ fontSize: 13, color: T.ink3, marginTop: 6, maxWidth: 680, lineHeight: 1.5 }}>
          The campaigns your organization sent from Mailchimp or Constant Contact. Steward did not send
          these and cannot resend one. It reads who opened, who clicked and who asked to stop, and puts
          that on the person's own record.
        </div>
      </div>

      {!rows.length && (
        <div style={{ background: T.bg, border: `1px solid ${T.bg3}`, borderRadius: 10, padding: 20 }}>
          <div style={{ fontWeight: 600, color: T.ink }}>Nothing read back yet.</div>
          <div style={{ fontSize: 13, color: T.ink3, marginTop: 6 }}>
            Connect Mailchimp on the Connections screen, choose which audience to keep
            in step, and the campaigns you have already sent will appear here.
          </div>
          {onNavigate && (
            <button onClick={() => onNavigate("settings", { section: "connections" })}
              style={{ marginTop: 14, background: T.green, color: T.onFill, border: "none", borderRadius: 8,
                       padding: "9px 16px", fontWeight: 600, cursor: "pointer" }}>
              Open Connections
            </button>
          )}
        </div>
      )}

      {!!rows.length && (
        <div style={{ border: `1px solid ${T.bg3}`, borderRadius: 10, overflowX: "auto", background: T.white }}>
          <table style={{ width: "100%", minWidth: 640, borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ background: T.bg, textAlign: "left" }}>
                <th style={{ padding: "10px 12px", color: T.ink }}>Campaign</th>
                <th style={{ padding: "10px 12px", color: T.ink }}>Sent</th>
                <th style={{ padding: "10px 12px", color: T.ink }}>Delivered</th>
                <th style={{ padding: "10px 12px", color: T.ink }}>Opened</th>
                <th style={{ padding: "10px 12px", color: T.ink }}>Clicked</th>
                <th style={{ padding: "10px 12px", color: T.ink }}>Gifts within 30 days</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(c => (
                <tr key={c.id} style={{ borderTop: `1px solid ${T.bg3}` }}>
                  <td style={{ padding: "10px 12px" }}>
                    <button {...interactive(() => openRows(c, "delivered", true), { label: `Open ${c.name}` })} data-testid="emailtool-name"
                      style={{ background: "none", border: "none", padding: 0, color: T.ink, fontWeight: 600, cursor: "pointer", textDecoration: "underline", textAlign: "left", font: "inherit" }}>
                      {c.name}
                    </button>
                  </td>
                  <td style={{ padding: "10px 12px", color: T.ink3 }}>{sentDay(c.sentAt)}</td>
                  <td style={{ padding: "10px 12px" }}>
                    <button {...interactive(() => openRows(c, "delivered"), { label: `Who ${c.name} went to` })} data-testid="emailtool-delivered"
                      style={{ background: "none", border: "none", padding: 0, color: T.greenText, fontWeight: 600, cursor: "pointer", textDecoration: "underline" }}>
                      {c.sends.toLocaleString()}
                    </button>
                  </td>
                  <td style={{ padding: "10px 12px" }}>
                    <button {...interactive(() => openRows(c, "opens"), { label: `Who opened ${c.name}` })}
                      style={{ background: "none", border: "none", padding: 0, color: T.greenText,
                               fontWeight: 600, cursor: "pointer", textDecoration: "underline" }}>
                      {c.opens.toLocaleString()}{pct(c.openRate) ? ` (${pct(c.openRate)})` : ""}
                    </button>
                  </td>
                  <td style={{ padding: "10px 12px" }}>
                    <button {...interactive(() => openRows(c, "clicks"), { label: `Who clicked ${c.name}` })}
                      style={{ background: "none", border: "none", padding: 0, color: T.greenText,
                               fontWeight: 600, cursor: "pointer", textDecoration: "underline" }}>
                      {c.clicks.toLocaleString()}{pct(c.clickRate) ? ` (${pct(c.clickRate)})` : ""}
                    </button>
                  </td>
                  <td style={{ padding: "10px 12px", color: T.ink }}>
                    {/* "none" rather than a dash: no em dashes reach a screen,
                        and a word says what an empty cell means. */}
                    <EmailToolGifts campaign={c} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ padding: "10px 12px", borderTop: `1px solid ${T.bg3}`, background: T.bg,
                        fontSize: 12, color: T.ink3, lineHeight: 1.5 }}>
            {d.giftWindowSentence}
          </div>
        </div>
      )}

      {open && (
        <Modal onClose={() => setOpen(null)} title={open.page ? open.campaign.name : `${open.campaign.name}: ${open.which === "delivered" ? "who it went to" : open.which}`}>
          {open.page && (
            <div data-testid="emailtool-campaign-page" style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "6px 14px", fontSize: 13, marginBottom: 14 }}>
              <span style={{ color: T.ink3 }}>Subject</span><span style={{ color: T.ink }}>{open.campaign.subject || "Not reported by the email tool"}</span>
              <span style={{ color: T.ink3 }}>Sent</span><span style={{ color: T.ink }}>{sentDay(open.campaign.sentAt)} from {open.campaign.provider}</span>
              <span style={{ color: T.ink3 }}>Delivered</span><span style={{ color: T.ink }}>{Number(open.campaign.sends || 0).toLocaleString()}</span>
              <span style={{ color: T.ink3 }}>Body</span><span style={{ color: T.ink3 }}>Steward does not read the email's body or the list name from {open.campaign.provider}. Open it there to see the words.</span>
            </div>
          )}
          {/* The tool's count and the people Steward can name are two numbers,
              and the sentence says so rather than letting 188 open onto three
              rows as though that footed. */}
          <div style={{ fontSize: 13, color: T.ink3, marginBottom: 10, lineHeight: 1.5 }}>
            {open.sentence}
          </div>
          <div style={{ maxHeight: 360, overflowY: "auto" }}>
            {open.people.map((p, i) => (
              <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 12,
                                    padding: "7px 0", borderTop: i ? `1px solid ${T.bg3}` : "none" }}>
                {p.donorId
                  ? <DonorLink id={p.donorId} data-testid="emailtool-person" style={{ color: T.ink, fontWeight: 600 }}>{p.name}</DonorLink>
                  : <span style={{ color: T.ink }} title="An address on the list that is not a person on file here">{p.name}</span>}
                <span style={{ color: T.ink3, fontSize: 12 }}>
                  {p.clicked ? (p.clickedLabel ? `clicked ${p.clickedLabel}` : "clicked") : p.opened ? "opened" : ""}
                </span>
              </div>
            ))}
            {!open.people.length && <div style={{ color: T.ink3 }}>Nobody yet.</div>}
          </div>
        </Modal>
      )}
    </div>
  );
}

export function Communications({ data, isReadOnly, initialNav, onInitialNavConsumed, highlightDraftId, onNavigate, section = null, draftCount = 0, onNav = null, onFull = null }) {
  const [hubSeqGate] = useSequenceGate();   // FIX-27 Part 9: one truth about paused sequences
  const { auth } = useAuth();
  const isAdmin = auth?.user?.role === "admin";

  // CAN-SPAM: every campaign/sequence footer carries the org's postal address
  // (sourced from Settings → Tax Receipts' receipt_address). Until it's set,
  // surface a prompt here — sends still work, they just go out without the
  // legally required address line. null = confirmed missing; undefined =
  // loading/fetch failed (no banner either way, never a false alarm).
  const [orgPostalAddress, setOrgPostalAddress] = useState(undefined);
  useEffect(() => {
    apiFetch("/me").then(({ org }) => setOrgPostalAddress(org?.receipt_address || null)).catch(() => {});
  }, []);

  // Sidebar nav
  // DONOR-3 item 3: Public pages › Templates opens an email here (?start=<starter key>), as a draft of her own.
  const [startKey] = useState(() => { const k = urlParam("communications", "start"); return k && /^[a-z0-9_]{1,60}$/.test(k) ? k : null; });
  const [nav, setNavTo] = useState(() => (startKey ? "templates" : commsNavOf(initialNav)));
  // COMMS-4: "campaigns" and "milestones" are both Sending; letters are a kind on Everything you've made.
  const setNav = to => (to === "letters" ? onNavigate("communications", { subtab: "letters" }) : setNavTo(to));
  useEffect(() => { if (onNav) onNav(nav); }, [nav]);   // eslint-disable-line react-hooks/exhaustive-deps
  const sendingOpen = nav === "campaigns" || nav === "milestones";
  const wantsDrafts = section === "drafts" || nav === "milestones" || draftCount > 0;
  const [draftsShown, setDraftsShown] = useState(wantsDrafts);
  // FIX-74 item 1: Drafts to review sits above the campaign emails, so Sending draws once it has read them.
  // Drawn before, Sending opened on Campaign emails and jumped down a moment later, on every visit.
  const [draftsReady, setDraftsReady] = useState(false);
  useEffect(() => { if (wantsDrafts) setDraftsShown(true); }, [wantsDrafts]);
  const draftsRef = useRef(null);
  useEffect(() => { if ((section === "drafts" || nav === "milestones") && draftsRef.current) draftsRef.current.scrollIntoView({ block: "nearest" }); }, [nav, draftsReady]);   // eslint-disable-line react-hooks/exhaustive-deps
  const sendingRead = useLiveRead("comms.sending", ["fund", "totals", "gift", "person"], () => (sendingOpen ? apiFetch("/communications/sending") : Promise.resolve(null)), [sendingOpen]);
  // CHECK-2: the draft a link names is held here, because the intent that
  // carried it is cleared on mount, before the drafts panel has loaded.
  const [heldDraftId] = useState(highlightDraftId || null);
  // BUILD-97 — the hub's single read. One request, so the landing screen does
  // not assemble itself in a different order on every visit.
  // FRESH-2: Overview's Recent sends and the counts beside it re-read when a campaign is
  // made, sent or deleted, or who can be reached changes (it was read once, on mount).
  const hubRead = useLiveRead("comms.overview", ["fund", "totals", "person", "draft"], () => (nav === "hub" ? apiFetch("/communications/hub") : Promise.resolve(null)), [nav === "hub"]);
  const hub = hubRead.data === undefined ? null : hubRead.data;
  const hubErr = hubRead.error ? (hubRead.error.message || "Could not load") : "";
  useEffect(() => { if (initialNav && onInitialNavConsumed) onInitialNavConsumed(); }, []);

  // Campaigns
  // FRESH-2: the campaigns list re-reads on every change to campaigns (lib/liveRead.js), and only
  // the newest read is kept, so a delete's re-read never lands under its Undo's ("one step behind").
  const campaignsRead = useLiveRead("comms.campaigns", ["fund", "totals", "draft"], () => apiFetch("/campaigns"));
  const campaigns = Array.isArray(campaignsRead.data) ? campaignsRead.data : [];
  const loading = campaignsRead.loading && campaignsRead.data === undefined;
  // FIX-15 Part 5: /app/communications?subtab=campaigns&campaign=<id> opens
  // with that campaign expanded, so a campaign's name is a real link.
  const [expandedId, setExpandedId]   = useState(() => urlParam("communications", "campaign"));
  // WIRE-1: /app/communications?audience=<group id> (a Group page's "Email
  // this group") opens a new campaign with that group as its audience. It
  // opens a draft and nothing more: she writes it, and each send is hers.
  const [presetSeg, setPresetSeg] = useState(() => { const a = urlParam("communications", "audience"); return a ? { mode: "audience", audienceId: a } : null; });
  const [failedOnly, setFailedOnly]   = useState(null);   // WHY-1 Part 8: the campaign whose failed rows are showing
  // FIX-6 item 5 — which figure is open, and the rows behind it.
  const [statRows, setStatRows] = useState(null);
  // FIX-39 — the one table's filter, and which row's More menu is open.
  const [campFilter, setCampFilter] = useState("all");
  const [moreFor, setMoreFor] = useState(null);
  // FIX-39 · EDIT IN EDITOR. Which template the email editor is open on, and
  // where its Back goes. From inside Communications that is the screen it came
  // from; from another screen (?template=<id>&back=<path>) it is that path,
  // on this site's own origin only (safeBack refuses anything else).
  const [tplOpen, setTplOpen] = useState(() => {
    const id = urlParam("communications", "template");
    if (!id) return null;
    const backPath = safeBack(urlParam("communications", "back"));
    return { id, back: backPath ? () => window.location.assign(window.location.origin + backPath) : () => {} };
  });
  const [sendResult, setSendResult]   = useState(null);

  // Builder
  const [view, setView]               = useState("list"); // list | builder
  // POLISH-3: the second click of a double click lands after the screen has
  // changed, on whatever the editor put under the pointer. For half a second
  // after the editor opens, a click goes nowhere, so pressing twice lands
  // exactly where pressing once does.
  const openTemplateEditor = (id, back, ctx = {}) => {
    const swallow = e => { e.stopPropagation(); e.preventDefault(); };
    document.addEventListener("click", swallow, true);
    setTimeout(() => document.removeEventListener("click", swallow, true), 500);
    setView("list"); setTplOpen({ id, back: back || (() => {}), title: ctx.title || null, backLabel: ctx.backLabel || null }); setNav("templates");
  };
  // WIRE-1: arriving with a group opens New Campaign (the starting emails),
  // and whichever she picks starts with that group as its audience.
  useEffect(() => { if (presetSeg && !isReadOnly) { setNav("campaigns"); setView("gallery"); } }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (onFull) onFull(view !== "list" || !!tplOpen); }, [view, tplOpen]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [form, setForm]               = useState(BLANK);
  // FIX-164: the id and the version of the email that is open, and the one save every button uses.
  const viewNow = useRef(view); viewNow.current = view;   // FIX-164: asked by an answer that comes late
  useEffect(() => () => { viewNow.current = null; }, []);
  const { editingId, opens, here, still, save: saveCampaign, elsewhere } = useCampaignSave({ inEditor: () => viewNow.current === "builder", onNewer: c => openBuilder(c), onCopied: () => setView("list"), say: m => sayNo("Not saved", m) });
  const { mayYes, approvalFirst, campaignsOn } = useCampaignYes(isAdmin, (view === "builder" || sendingOpen) && `${view} ${editingId || ""}`);   // FIX-322
  const [sending, setSending]         = useState(false);
  const [fieldAsk, setFieldAsk] = useState(null), missing = (field, words = "Give this campaign a name first. Donors don't see it.") => setFieldAsk({ field, words });   // FIX-287: said at the box (CampaignEditor)
  // EDITOR-1: the blocks a builder session opens on, and its key, so each
  // campaign opened is a fresh editor.
  const [cInit, setCInit]             = useState([]);
  const [editorKey, setEditorKey]     = useState(0);
  const [emailMeta, setEmailMeta]     = useState(null);   // { blockTypes, mergeFields } for the editor

  // Donors (loaded lazily)

  // Audience tab segment preview
  // FIX-40 · the campaign page: the email as sent, when, and to whom.
  const [asSent, setAsSent] = useState(null);
  const [newBtnHover, setNewBtnHover] = useState(false);
  const [hoveredRowId, setHoveredRowId] = useState(null);

  // ── BUILD-88c C.2 — never a blank box ──────────────────────────────────────
  const [gallery, setGallery]       = useState(null);  // server: the six + brand
  const [segPreview, setSegPreview] = useState(null);  // the segment, as people
  const [openedSay, setOpenedSay] = useState(null);   // CAMPAIGN-2: the reopened draft's sentence, said by the editor it opens in
  const [testState, setTestState]   = useState(null);  // send-me-a-test result
  // EMAIL-1 — the org's own email templates, offered first in New Campaign.
  // null while loading; [] when there are none or the route is not there.
  const [myTemplates, setMyTemplates] = useState(null);
  const [approvalNote, setApprovalNote] = useState("");
  const t = useMemo(() => makeT(data?.org?.vocabulary), [data?.org?.vocabulary]);
  // The server's six carry the org's real name and vocabulary. If that call
  // fails the same six are built here from the shared module — the gallery is
  // never empty, because an empty gallery is a blank box with extra steps.
  const templates = useMemo(() => (
    gallery?.templates?.length ? gallery.templates
      : templatesFor({ orgName: data?.org?.name || "your organization", t })
  ), [gallery, data?.org?.name, t]);
  const brand = gallery?.brand || null;
  // Which sending identity is in force — hers, or Steward's with her name on
  // it. The preview says so under the email, because "who is this from" is the
  // first thing a donor decides and she should see the same answer they will.
  const [sendingIdentity, setSendingIdentity] = useState(null);
  useEffect(() => {
    apiFetch("/org/sending-domain").then(setSendingIdentity).catch(() => {});
  }, []);
  // Re-read whenever the builder closes, so a starter somebody just made their
  // own stops saying "Not yet reviewed" without a reload.
  useEffect(() => {
    if (view === "builder") return;
    apiFetch("/campaigns/templates").then(setGallery).catch(() => {});
  }, [view]);
  useEffect(() => {
    if (view !== "gallery") return;
    apiFetch("/email-templates")
      .then(r => setMyTemplates((Array.isArray(r) ? r : (Array.isArray(r?.templates) ? r.templates : [])).filter(x => !x.archived && !x.personKind)))
      .catch(() => setMyTemplates([]));
  }, [view]);

  const loadCampaigns = () => campaignsRead.reload();

  // BUILD-94 Part 4 — the sent list's counts, server-computed so the screen
  // and the numbers cannot disagree.
  const sentRead = useLiveRead("comms.sent", ["fund", "totals"], () => apiFetch("/campaigns/sent").then(r => (r && r.campaigns) || []).catch(() => []));
  const sentRows = sentRead.data || [];
  const loadSent = () => sentRead.reload();
  // COMMS-SPEED-1: nothing here reads every person. The hand-picked audience
  // searches on the server as you type (communications/ManualAudience.jsx);
  // the counts and reasons are the server's (segment-preview, the hub).

  // Poll while any campaign is sending
  const anySending = campaigns.some(c => c.status === "sending" && !isStopped(c));
  useEffect(() => {
    if (!anySending) return;
    const tid = setInterval(() => { loadCampaigns(); loadSent(); }, 5000);
    return () => clearInterval(tid);
  }, [anySending]);

  // ── Analytics (must be before any early return — Rules of Hooks) ────────────
  const topByOpen = useMemo(() => {
    return [...campaigns]
      .filter(c => c.status === "sent" && sentCount(c) > 0)
      .map(c => ({ ...c, rate: openRateOf(c) }))
      .sort((a, b) => b.rate - a.rate)
      .slice(0, 5);
  }, [campaigns]);

  // The segment, as PEOPLE, answered by the side that does the sending. It is
  // the only count on the screen (FIX-26): the browser used to count its own,
  // and two answers to "who gets this" is one too many.
  const segKey = JSON.stringify(form.seg);
  // FLOWS-15 item 1: whether the editor's live blocks thank the reader for giving with no first-gift
  // version; the count then leaves the never-givers out, as the send will.
  const [donorOnlyCopy, setDonorOnlyCopy] = useState(false);
  const [asksForGift, setAsksForGift] = useState(false);   // FIX-125: whether the live email asks for a gift, her answer included
  useEffect(() => {
    if (view !== "builder") return;
    let dead = false;
    const tid = setTimeout(() => {
      apiFetch("/campaigns/segment-preview", { method: "POST", body: JSON.stringify({ segment: JSON.parse(segKey), donorOnlyCopy, asksForGift, campaignId: editingId || undefined }) })
        .then(r => { if (!dead) setSegPreview(r); })
        .catch(() => { if (!dead) setSegPreview(null); });
    }, 250);
    return () => { dead = true; clearTimeout(tid); };
  }, [view, segKey, donorOnlyCopy, asksForGift, editingId, campaignsOn]);

  // EDITOR-1 · the block types and personal fields the campaign editor offers,
  // the same ones every email in Templates has.
  useEffect(() => {
    if (view !== "builder" || emailMeta) return;
    apiFetch("/email-templates").then(r => setEmailMeta({ blockTypes: r.blockTypes || [], mergeFields: r.mergeFields || [] }))
      .catch(() => setEmailMeta({ blockTypes: [], mergeFields: [] }));
  }, [view, emailMeta]);

  // ── Builder actions ─────────────────────────────────────────────────────────
  // FIX-154: `to` is who a way in chose (a group's page, Email these, Write to them again), for this
  // one email. With nobody named, a new campaign starts with all donors, whatever was opened before.
  const opening = useRef(0);
  // FIX-222: the time box starts on the organization's zone as it is when the email opens, not when this tab did. If that can't be
  // read it opens on the zone this tab knows, which the box names. The lists are on it too, read as she comes in.
  const [, zoneRead] = useState(0);
  useEffect(() => { readZone().then(() => zoneRead(n => n + 1)).catch(() => {}); }, []);
  const onZoneNow = async then => { const mine = ++opening.current; await readZone().catch(() => {}); if (opening.current === mine) then(); };
  const openBuilder = (campaign = null, said = null, to = null) => (campaign ? onZoneNow(() => showBuilder(campaign, said, to)) : showBuilder(null, said, to));
  const showBuilder = (campaign, said, to) => {
    setTestState(null); setSegPreview(null); setOpenedSay(said); opening.current++;
    // NEVER A BLANK BOX. A new campaign starts at the six, not at a cursor —
    // writing an appeal from nothing is the hardest thing on the screen and it
    // is not what Steward should ask for first.
    if (campaign || !to) dropUrlParam("communications", "audience");   // its email is made, or nobody was named: a reload doesn't bring the group back
    if (!campaign) { setPresetSeg(to ? asGroup(to) : null); setView("gallery"); return; }
    const raw = asGroup(typeof campaign.segment === "string" ? JSON.parse(campaign.segment || "{}") : (campaign.segment || {}));
    const mode = raw.mode || "all";
    const body = normalizeMergeFields(campaign.body || "");
    setForm({ name: campaign.name || "", subject: campaign.subject || "", preheader: campaign.preheader || "", bodyHtml: body,
      // CAMPAIGN-2 item 1: only the chosen kind's own choices come along (a stale stage under
      // "All donors" is dropped here, and the server ignores one anyway).
      seg: { mode, ...(mode === "byStage" ? { stages: raw.stages || [] } : {}), ...(mode === "byTier" ? { tiers: raw.tiers || [] } : {}),
             ...(mode === "manual" ? { donorIds: raw.donorIds || [] } : {}),
             ...(raw.audienceId ? { audienceId: raw.audienceId, audienceName: raw.audienceName || undefined } : {}),
             ...(raw.includeNeverGiven === true ? { includeNeverGiven: true } : {}),   // FLOWS-15 item 1: her tick, kept
             ...(raw.asks ? { asks: raw.asks } : {}) },   // FIX-125: and her answer to "Does this email ask for money?"
      ...fillBox(campaign.scheduled_at),   // EDITOR-1: an empty time stays empty
      status: campaign.status || "draft", templateId: campaign.template_id || null, source: campaign });
    // EDITOR-1: a campaign's words are blocks. One written in the old plain
    // editor is converted here, on open, and saved as blocks only when she saves.
    const own = Array.isArray(campaign.email_blocks) && campaign.email_blocks.length ? campaign.email_blocks : null;
    setCInit(own || htmlToBlocks(body));
    setApprovalNote("");
    opens(campaign);
    setEditorKey(k => k + 1); setView("builder");
  };

  // FIX-164: from a list, it opens as it is saved now. A press on another one while this is read wins.
  const openSaved = async (c, gone, said = null) => {
    if (!c || !c.id) return openBuilder(c);
    const mine = ++opening.current, now = await readToOpen(signal => apiFetch(`/campaigns/${c.id}`, { signal }), m => sayNo("That didn't go through", m), gone);
    if (now && opening.current === mine) showBuilder(now, said, null);
  };

  // COMMS-4: "Edit" on a campaign's card on Everything opens it here, once the list is in.
  const [asked, setAsked] = useState(() => takeCampaign());
  const [toTemplates, setToTemplates] = useState(null);   // FIX-322: the campaign "Use this" opened, whose Back is Templates
  useEffect(() => {
    if (!asked) return;
    setAsked(null);
    setToTemplates(asked.toTemplates ? asked.id : null);
    openSaved({ id: asked.id }, "That campaign isn't here any more.", asked.said || null);   // FIX-134: read by itself, so one the list hasn't yet opens too
  }, [asked]);   // eslint-disable-line react-hooks/exhaustive-deps

  // One of the six, opened as a campaign. The words arrive already written and
  // already in the org's name; what is left is the part that is hers.
  const openTemplate = (tpl, to = presetSeg) => onZoneNow(() => {
    dropUrlParam("communications", "audience");
    const body = normalizeMergeFields(tpl.body || "");
    setForm({ name: tpl.label || tpl.name || "", subject: tpl.subject || "", preheader: "", bodyHtml: body,
      seg: to ? { ...to } : { mode: "all" }, ...fillBox(null),
      // PARITY-1 E — which starter this came from, so a save can say whether
      // its words were changed (the server decides).
      starterKey: tpl.key || "", starterReviewed: !!tpl.reviewed, starterBody: body });
    // The same blocks the starter opens as in Templates (shared/emailTemplateLibrary.js).
    setCInit(campaignBlocksFromHtml(tpl.key || "", body));
    opening.current++; opens(null); setTestState(null);
    setEditorKey(k => k + 1); setView("builder");
  });

  // FIX-39: returns the copy, so "Duplicate to edit" can open it. A campaign
  // built from a template is copied from that template, so the copy keeps its
  // blocks instead of becoming a plain email of the rendered words.
  const duplicateCampaign = async (c) => {
    const raw = typeof c.segment === "string" ? JSON.parse(c.segment || "{}") : (c.segment || {});
    const payload = { name: "Copy of " + c.name, subject: c.subject, body: c.body, segment: raw, status: "draft" };
    try {
      const copy = c.template_id
        ? await apiFetch("/campaigns/from-template", { method: "POST", body: JSON.stringify({ templateId: c.template_id, name: "Copy of " + c.name, segment: raw }) })   // FIX-125: to the same people, with her answer
        : await apiFetch("/campaigns", { method: "POST", body: JSON.stringify(payload) });
      return copy;
    } catch (e) { sayNo("That didn't go through", errorMessage(e)); return null; }
  };

  // EDITOR-1 · ONE PAYLOAD for every save: the blocks are the campaign's words,
  // and `body` is their plain HTML for the lists and the starter check.
  const payloadOf = (email, status, extra = {}) => ({
    name: form.name || "Untitled", subject: form.subject, body: blocksToHtml(email.blocks), segment: form.seg, status,
    emailBlocks: email.blocks, preheader: email.preheader || "", starterKey: form.starterKey || undefined, ...extra,
  });

  // A template of her own, opened as a draft campaign. Undo deletes the draft.
  // FIX-72 item 5: the press answers on the button itself: "Opening…", then the draft, or why not, there.
  const [tplPress, setTplPress] = useState(null);   // { id, busy } or { id, error }
  const startFromMyTemplate = async (tpl) => {
    if (tplPress && tplPress.busy) return;
    setTplPress({ id: tpl.id, busy: true });
    try {
      const c = await apiFetch("/campaigns/from-template", { method: "POST", body: JSON.stringify({ templateId: tpl.id, name: tpl.name, segment: presetSeg || undefined }) });   // FIX-154: saved with who it is for from its first moment
      offerUndo({ message: c.sentence || `Started ${c.name} from a template.`,
        undoAction: async () => { const x = await apiFetch(`/campaigns/${c.id}`, { method: "DELETE" }); setView("list"); return x; } }, "campaign");
      await openBuilder(c);
      setTplPress(null);
    } catch (e) { setTplPress({ id: tpl.id, error: errorMessage(e, "That draft could not be started.") }); }
  };

  // Approval: somebody who is not an admin asks; an admin approves. Each has
  // its Undo.
  const requestApproval = async (email) => {
    if (!form.name.trim()) return missing("name");
    const mine = here(); let saved = false;   // FIX-154: this, Send and a test answer true once the campaign is saved, for the editor's "unsaved changes"
    try {
      const payload = payloadOf(email, "draft", { ...timeOf(form), asking: true });
      const sv = await saveCampaign(payload, timeOf(form));
      if (!sv) return false;
      const id = sv.id;
      saved = true; if (still(mine)) setForm(f => ({ ...f, ...noteOf(f, sv) }));
      const r = await apiFetch(`/campaigns/${id}/request-approval`, { method: "POST", body: JSON.stringify({ version: sv.version }) })
        .catch(async e => { if (!isElsewhere(e)) throw e; await elsewhere(e, payload, timeOf(form), mine); });
      if (!r) return false;
      offerUndo({ message: r.sentence, undoAction: async () => { const x = await apiFetch(`/campaigns/${id}/withdraw-approval`, { method: "POST", body: "{}" }); return x; } }, "approval request");
      if (still(mine)) setView("list");
    } catch (e) { if (still(mine)) setApprovalNote(errorMessage(e)); else sayNo("That didn't go through", errorMessage(e)); }
    return saved;
  };
  const readWho = id => apiFetch(`/campaigns/${id}/who`);   // who the saved email goes to now, asked at the press
  // FIX-134: Approve, in the list and in the editor.
  const { approveCampaign, approveHere } = useApprove({ readWho, openRow: view === "list" ? campaigns.find(c => c.id === expandedId) : null, editingId, here, still, save: saveCampaign, elsewhere, form, payloadOf, donorOnlyCopy, asksForGift, missing,
    onDone: () => setView("list"), onStale: () => { setExpandedId(null); sendingRead.reload(); loadCampaigns(); } });

  // FIX-277: "This didn't go out at its time" is as true as the last save, not as the email was when it opened.
  const noteOf = (f, sv) => (f.source ? { source: { ...f.source, missedTime: sv.missedTime } } : {});

  const saveDraft = async (email) => {
    if (!form.name.trim()) return missing("name");
    const mine = here(), payload = payloadOf(email, "draft", timeOf(form));   // FIX-135: a draft keeps its time
    try {
      if (await saveCampaign(payload, timeOf(form)) && still(mine)) setView("list");
    } catch (e) { sayNo("Not saved", errorMessage(e)); }
  };

  const scheduleIt = async (email) => {
    if (!form.scheduledAt || badTime(form)) return missing("time", form.scheduledAt ? badTime(form) : "Pick a date and time first.");
    if (!form.name.trim()) return missing("name");
    // FIX-154: asked before anything is saved, so Cancel leaves the campaign as it was.
    const yes = await askSchedule({ segment: form.seg, donorOnlyCopy, asksForGift, at: form.scheduledAt, zone: boxZone(form), id: editingId });
    if (!yes) return;
    const mine = here(), payload = payloadOf(email, "scheduled", timeOf(form));
    try {
      const sv = await saveCampaign(payload, timeOf(form));
      if (!sv) return false;
      if (sv.status === "scheduled") { await yes.finish(sv.id).catch(e => sayNo("Not turned on", e.message)); if (still(mine)) setView("list"); return true; }
      // FIX-134: a Schedule that didn't schedule never closes as if it had.
      if (still(mine)) setForm(f => ({ ...f, status: sv.status, ...noteOf(f, sv) }));
      sayNo("Not scheduled", `${still(mine) ? "This email" : payload.name} isn't scheduled. ${sv.status === "awaiting_approval" ? "It is still waiting for approval." : "It was saved as a draft."}`);
      return true;
    } catch (e) { sayNo("Not scheduled", errorMessage(e)); return false; }
  };

  const sendNow = async (directId, email = null) => {
    const mine = here(); let id = directId, version;
    if (!id) {
      if (!form.name.trim()) return missing("name");
      const payload = payloadOf(email, "draft");
      try {
        const sv = await saveCampaign(payload, timeOf(form));
        if (!sv || !still(mine)) return;   // she went on to something else: nothing asks her to send this one there
        id = sv.id; version = sv.version; setForm(f => ({ ...f, ...noteOf(f, sv) }));
      } catch (e) { sayNo("Not sent", errorMessage(e)); return; }
    }
    setSendResult(null);
    try {
      const r = await askAndSend(id, () => readWho(id), setSending, version);   // FIX-154: the box says who and how many, and the send holds to it
      if (!r) return true;
      track("campaign_sent", { via: "communications", recipients: Number(r.sent ?? r.queued ?? r.recipients) || 0 });
      setSendResult(r); if (!directId && still(mine)) setView("list");
    } catch (e) { if (!email || !isElsewhere(e)) sayNo("Not sent", errorMessage(e)); else { await elsewhere(e, payloadOf(email, "draft"), timeOf(form), mine); return false; } }   // hers isn't saved, so leaving asks
    return true;
  };

  // One save path for the two things that need a campaign id — the test and the
  // send — so a test never creates a second draft beside the one on screen.
  const saveForSend = async (email) => {
    // FIX-135: the time is kept (a test is not a new time), and the word at the top is what the save made it.
    const gone = !editingId && badTime(form) === PAST;   // a new campaign's past time is refused; a test isn't the place
    // FIX-134: one that waits for approval still waits after a test. Asking for a draft took back the request.
    const mine = here(), payload = payloadOf(email, form.status === "awaiting_approval" ? form.status : "draft", gone ? {} : timeOf(form));
    const saved = await saveCampaign(payload, timeOf(form));
    if (!saved) return null;
    if (still(mine)) setForm(f => ({ ...f, status: saved.status || f.status, ...noteOf(f, saved) }));
    return saved.id;
  };

  // SEND ME A TEST. One copy, to her, under whatever sending identity is in
  // force — and it is not a recipient: nobody's record gets an email on it and
  // the campaign's count does not move.
  const sendTest = async (email, as) => {
    setTestState({ state: "sending" });
    const timeGone = !editingId && badTime(form) === PAST;   // saveForSend leaves that time out
    let saved = false;
    try {
      const id = await saveForSend(email);
      if (!id) { setTestState(null); return false; }   // she was told a newer one is there: no test goes
      saved = !timeGone;
      // FLOWS-3: the test reads as the person the preview shows.
      const r = await apiFetch(`/campaigns/${id}/test`, { method: "POST", body: JSON.stringify(as ? { as } : {}) });
      // FIX-15 Part 3: a 200 with sent:false (no mail key configured) is not a send.
      if (r && r.sent === false) setTestState({ state: "error", message: r.message || r.error || "The test was not sent: email is not set up on this server." });
      else setTestState({ state: "sent", to: r.to, from: r.from, verified: r.verified });
    } catch (e) { setTestState({ state: "error", message: errorMessage(e) }); }
    return saved;
  };

  const deleteCampaign = async (c) => {
    const id = c.id;
    if (!(await askConfirm({ title: `Delete "${c.name}"?`, body: c.sent_at ? "The campaign and its counts leave this list. Nothing already sent is recalled." : "The draft and its words are deleted. You can undo it straight after.", yes: "Delete campaign", danger: true }))) return;
    try { const r = await apiFetch(`/campaigns/${id}`, { method: "DELETE" }); if (r.undoIds) offerRemovalUndo(r, "campaign", loadCampaigns); else offerUndo(r, "campaign"); }   // FIX-124: one with gifts is retired, and says so
    catch (e) { sayNo("Not removed", errorMessage(e)); }
  };

  // FIX-27 Part 7: the server writes the draft and checks every claim in it
  // against the record (no invented video, link, amount, date, meeting or
  // event); a draft that fails comes back as the plain template instead.
  // THE PREVIEW IS THE EMAIL. Same renderer as the server's send, and the name
  // in it is the FIRST RECIPIENT's — what she reads on the right of the screen
  // is what the first person on the list will open. "Margaret" only when the
  // segment is still empty.
  // SWEEP-3: before there is a list, one of her donors (the server's newest giver).
  const previewFirst = segPreview?.first || gallery?.sampleDonor || null;
  const previewOrgName = gallery?.orgName || data?.org?.name || "your organization";
  const renderPreview = (html, opts) => renderMergeFields(html || "", {
    first_name: previewFirst?.firstName || "Margaret",
    donor_name: previewFirst?.name || "Margaret Chen",
    org_name: previewOrgName,
    // SWEEP-3: the sample donor's own gift and total, so a preview never reads
    // "your gift of your last gift" or "comes to $0" for somebody who gave.
    // TRUST-1: a real person with no gift is named as such (""), so the
    // preview shows the thank-you sentence the send will write.
    ...(previewFirst ? { gift_amount: previewFirst.giftAmount || "", total_giving: previewFirst.totalGiving || "" } : {}),
  }, opts);

  // ── THE SIX — full screen, in the org's own colours ─────────────────────────
  // This is what "New Campaign" is now. Six emails that could go out today,
  // each one already carrying the org's name, its colours and its logo, so the
  // first decision is "which of these", not "what do I write".
  if (view === "gallery") {
    const stripTags = h => String(h || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return (
      <div data-testid="campaign-gallery" className="fullscreen-takeover no-caps" style={{ position: "fixed", top: 52, left: 0, right: 0, bottom: 0, zIndex: 200, background: T.bg, color: T.ink, overflowY: "auto" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 20px", background: T.white, borderBottom: "1px solid " + T.bg3 }}>
          <button onClick={() => setView("list")} style={{ ...S.btn("ghost"), padding: "6px 12px", fontSize: 12 }}>← Back</button>
          <span style={{ fontSize: 15, fontWeight: 700, color: T.ink }}>New campaign</span>
        </div>

        <div style={{ maxWidth: 880, margin: "0 auto", padding: "32px 20px 64px" }}>
          <h2 style={{ margin: 0, fontFamily: "var(--font-serif)", fontSize: 28, fontWeight: 400, color: T.ink }}>Start from one of these.</h2>
          <p style={{ margin: "10px 0 28px", fontSize: 14, color: T.ink3, lineHeight: 1.6, maxWidth: 560 }}>
            Every one is a finished email in {previewOrgName}&rsquo;s words, not a skeleton. Change the parts that are yours and press send.
          </p>

          {/* EMAIL-1 — START FROM A TEMPLATE: the org's own, first. */}
          {Array.isArray(myTemplates) && myTemplates.length > 0 && (
            <div data-testid="my-email-templates" style={{ marginBottom: 28 }}>
              <div style={{ ...S.label, marginBottom: 10 }}>Start from a template</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                {myTemplates.map(mt => (
                  <button key={mt.id} type="button" data-testid={"my-template-" + mt.id} onClick={() => startFromMyTemplate(mt)} aria-busy={!!(tplPress && tplPress.id === mt.id && tplPress.busy)}
                    style={{ ...S.btn("ghost"), textAlign: "left", display: "flex", flexDirection: "column", gap: 2, maxWidth: 260 }}>
                    <span style={{ fontWeight: 700, color: T.ink }}>{mt.name}</span>
                    {mt.subject && <span style={{ fontSize: 12, color: T.ink3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 230 }}>{renderPreview(mt.subject, { text: true })}</span>}
                    {tplPress && tplPress.id === mt.id && <span role={tplPress.error ? "alert" : "status"} data-testid="my-template-said" style={{ fontSize: 12.5, fontWeight: 700, color: T.ink, whiteSpace: "normal", lineHeight: 1.45 }}>{tplPress.busy ? "Opening the draft…" : tplPress.error}</span>}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(380px, 1fr))", gap: 20 }}>
            {templates.map(tpl => (
              <div key={tpl.key} data-testid={"template-" + tpl.key}
                {...interactive(() => openTemplate(tpl), { label: `Use the ${tpl.label} email` })}
                style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 14, padding: 32,
                  display: "flex", flexDirection: "column", gap: 12 }}>
                {/* The org's band and logo, because this is THEIR email. */}
                <div style={{ background: brand?.band || T.greenDk, color: brand?.bandFg || T.onFill, borderRadius: 10, padding: "12px 14px", display: "flex", alignItems: "center", gap: 10, minHeight: 20 }}>
                  {brand?.logo
                    ? <img src={brand.logo} alt="" style={{ height: 32, maxWidth: 170, objectFit: "contain" }} />
                    : <span style={{ fontFamily: "'DM Serif Display',serif", fontSize: 15 }}>{brand?.displayName || previewOrgName}</span>}
                </div>
                <div style={{ fontFamily: "var(--font-serif)", fontSize: 21, color: T.ink, lineHeight: 1.2 }}>{tpl.label}</div>
                {!tpl.reviewed && <NotReviewedPill />}
                <div style={{ fontSize: 13, color: T.ink3, lineHeight: 1.6 }}>{tpl.blurb}</div>
                <div style={{ borderTop: "1px solid " + T.bg3, paddingTop: 12, display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: T.ink }}>{renderPreview(tpl.subject)}</div>
                  <div style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.6, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical" }}>
                    {stripTags(renderPreview(tpl.body))}
                  </div>
                </div>
                <span style={{ fontSize: 13, fontWeight: 700, color: T.greenText }}>Use this &rarr;</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // ── Builder full-screen ─────────────────────────────────────────────────────
  // EDITOR-1: the campaign opens in the one editor. Its email is typed in the
  // preview; the audience line adds up to the segment; Send is never live
  // while Donor mail is off.
  if (view === "builder") {
    // FIX-39 — a campaign that has gone out opens read-only. Its words are
    // what people received; the way to change them is a copy.
    const readOnlySent = !!editingId && ["sent", "sending", "failed"].includes(form.status);
    const duplicateToEdit = async () => {
      const copy = await duplicateCampaign(form.source || { id: editingId, name: form.name, subject: form.subject, body: form.bodyHtml, segment: form.seg, template_id: form.templateId });
      if (copy && copy.id) openBuilder(copy);
    };
    if (!emailMeta) return <div data-testid="campaign-builder" style={{ padding: 40 }}><Spin /></div>;
    const segSeen = segPreview?.ifOn ? { ...segPreview, ...segPreview.ifOn } : segPreview, segSentence = segSeen?.sentence || "";   // FIX-322
    return (
      <CampaignEditor key={editorKey} openedSay={openedSay} mayYes={mayYes} approvalFirst={approvalFirst} isReadOnly={isReadOnly} readOnlySent={readOnlySent} campaignId={editingId}
        title={readOnlySent ? form.name : form.name || (editingId ? "Edit campaign" : "New campaign")}
        statusBadge={readOnlySent ? statusWord(form.source || { status: form.status }) || "Sent" : "Campaign"}
        form={form} setForm={setForm} initialBlocks={cInit} blockTypes={emailMeta.blockTypes} mergeFields={emailMeta.mergeFields}
        segPreview={segPreview} onDonorOnlyCopy={setDonorOnlyCopy} onAsksForGift={setAsksForGift} sending={sending} testState={testState} sendingIdentity={sendingIdentity}
        approvalNote={approvalNote} onTimeBox={() => readZone().then(() => zoneRead(n => n + 1)).catch(() => {})}
        notReviewed={!!(form.starterKey && !form.starterReviewed)}
        audiencePicker={<>
          <SegmentPicker seg={form.seg} onChange={seg => setForm(f => ({ ...f, seg }))} tierSentence={segPreview && segPreview.tierSentence} />
          {/* THE SEGMENT, AS PEOPLE. Nobody notices that 17 is too many;
              everybody notices a name that should not be on the list. */}
          {/* EDITOR-1: with nobody in reach the audience line says why; the
              old "Nobody yet. Widen the segment" beside it said the opposite. */}
          {segSentence && segSeen && segSeen.count > 0 && <div data-testid="segment-sentence" style={{ marginTop: 10, fontSize: 13, color: T.ink2, lineHeight: 1.55 }}>{segSentence}</div>}
          {Array.isArray(segSeen?.names) && segSeen.names.length > 0 && (
            <div data-testid="segment-faces" style={{ marginTop: 8, display: "flex", flexWrap: "wrap", gap: 4 }}>
              {segSeen.names.map(n => <PersonMark key={n.id} id={n.id} name={n.name} size={24} title={n.name} />)}
            </div>
          )}
        </>}
        onBack={() => { if (toTemplates && toTemplates === editingId) onNavigate("communications", { subtab: "templates" }); else setView("list"); }} onSaveDraft={saveDraft} onSend={email => sendNow(null, email)} onSchedule={scheduleIt} onApprove={approveHere} me={auth?.user?.id}
        onRequestApproval={requestApproval} onTest={sendTest} onDuplicate={duplicateToEdit} fieldAsk={fieldAsk} />
    );
  }

  // ── Analytics ───────────────────────────────────────────────────────────────
  // FIX-6 item 5 — OVER EMAIL CAMPAIGNS ONLY. `campaigns` holds fundraising
  // goals too (shared/campaignKind.js says why), and counting them here is
  // what made every figure on this screen empty: Harborlight's two rows are
  // the Annual Fund and the gala, which are goals, so nothing was ever `sent`
  // and the whole screen read as broken rather than as empty.
  const cstats = campaignStats(campaigns);
  const emailCampaigns = cstats.emails;
  // FIX-39 — what the table shows, and the server's counts for each row.
  const shownCampaigns = filterCampaigns(emailCampaigns, campFilter);
  const sentById = Object.fromEntries(sentRows.map(r => [r.id, r]));
  const sentCampaigns = cstats.totalSentRows;
  const allTimeSent   = cstats.totalSent;
  const allTimeOpen   = sentCampaigns.reduce((s, c) => s + (c.open_count || 0), 0);
  const overallRate   = allTimeSent > 0 ? Math.round(allTimeOpen / allTimeSent * 100) : 0;
  const bestCampaign  = topByOpen[0] || null;

  // COMMS-4 · THE DECISION: what the last campaign did, who hasn't heard since, and the step. Each number is its figure.
  const last = sendingRead.data && sendingRead.data.banner;
  const num = (f, label, kind = "count") => <Figure variant="inline" kind={kind} whole value={f.value} label={label} source={f.source} figureKey="sending.banner" why={false} />;
  const to = last ? segLabel(last.segment) : "", lower = to.charAt(0).toLowerCase() + to.slice(1);
  const quiet = last && last.quiet && last.quiet.value > 0 ? last.quiet : null;
  const sendBanner = last && (
    <InkBanner testid="sending-banner" action={quiet && !isReadOnly ? "Write to them again" : "See the email"}
      onAction={() => { if (!quiet || isReadOnly) return setAsSent(`/campaigns/${last.id}/as-sent`); openBuilder(null, null, withoutAnswer(last.segment)); }}>
      {last.gave && last.gave.value > 0 && last.raised
        ? <>{num(last.gave, `Who gave to ${last.name}`)} {last.gave.value === 1 ? "person" : "people"} gave {num(last.raised, `Given to ${last.name}`, "money")} to {last.name}, which went to {lower} on {displayOrgDate(last.when)}.</>
        : <>{last.name} went to {lower} on {displayOrgDate(last.when)}. No gift has come in through it yet.</>}
      {quiet && <> {num(quiet, `Not heard since ${last.name}`)} of them {quiet.value === 1 ? "hasn't" : "haven't"} heard from you since.</>}
    </InkBanner>
  );

  // ── Main layout ─────────────────────────────────────────────────────────────
  return (
    <div className="comm-layout no-caps" style={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
      {/* COMMS-4: the tabs are Communications' four (communications/CommsHome.jsx). A part opened from Sending says the way back. */}
      {!sendingOpen && !tplOpen && nav !== "templates" && <button type="button" data-testid="back-to-sending" onClick={() => onNavigate("communications", { subtab: "sending" })}
        style={{ alignSelf: "flex-start", background: "none", border: "none", padding: 0, marginBottom: 14, fontSize: 13, fontWeight: 700, color: T.greenText, cursor: "pointer", fontFamily: "inherit" }}>&larr; Back to Sending</button>}
      {nav === "sequences" && <MailTypeSwitches keys={["journey_steps"]} from="sequences" />}

      {/* Main content */}
      <div className="comm-main" style={{ flex: 1, minHeight: 0 }}>
        {/* FIX-40 · a campaign's own page: the email as sent and who it went to. */}
        {asSent && <EmailAsSentPanel path={asSent} onClose={() => setAsSent(null)} />}

        {/* CAN-SPAM postal-address prompt — brass = needs attention (SWEEP-3: never red) */}
        {orgPostalAddress === null && (
          <div style={{ background: T.white, border: "1px solid " + T.bg3, borderLeft: "3px solid " + T.gold500, borderRadius: 12, padding: "12px 16px", marginBottom: 18, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <div style={{ flex: "1 1 320px", fontSize: 13, color: T.ink2, lineHeight: 1.45 }}>
              <span style={{ fontWeight: 800, color: T.ink }}>Add your mailing address. </span>
              Commercial email is required to include your organization's postal address (CAN-SPAM). Set it once under Settings → Tax Receipts and it appears in every campaign and sequence footer automatically.{isAdmin ? "" : " Ask an admin to add it."}
            </div>
            {isAdmin && onNavigate && (
              <button onClick={() => onNavigate("settings", { section: "receipts" })} style={{ background: "transparent", border: "1px solid " + T.bg3, borderRadius: 8, padding: "7px 14px", fontSize: 13, fontWeight: 700, color: T.ink, cursor: "pointer", whiteSpace: "nowrap" }}>
                Open Settings →
              </button>
            )}
          </div>
        )}

        {/* COMMS-4: Drafts to review opens Sending whenever one waits (COMMS-3's list, unchanged). Once shown it stays, so an Undo has its place. */}
        {sendingOpen && draftsShown && !draftsReady && <SkeletonPage tiles={0} rows={5} label="Loading what you send" />}
        {sendingOpen && draftsShown && <section ref={draftsRef} data-testid="sending-drafts" style={{ marginBottom: 26, ...(draftsReady ? {} : { display: "none" }) }}>
          <MilestoneDraftsPanel highlightDraftId={highlightDraftId || heldDraftId} onReady={() => setDraftsReady(true)} onEditTemplate={id => openTemplateEditor(id, () => setNav("milestones"))}/></section>}

        {/* ── HUB ──────────────────────────────────────────────────────────
            BUILD-97. The screen that makes Communications its own place
            rather than a folder of four lists.

            The right rail is the point. Allie's volunteers, staff and board
            live on the SAME table as her donors, which is correct and is also
            completely invisible — so every audience says, in words, which
            screen its people are on and links straight to them. "Where are my
            volunteers kept?" should never be a question this product makes
            somebody ask. */}
        {nav === "hub" && (
          <div className="comm-hub" style={{ display: "flex", gap: 20, alignItems: "flex-start", flexWrap: "wrap" }}>

            {/* ── main column ── */}
            <div style={{ flex: "1 1 520px", minWidth: 0, display: "flex", flexDirection: "column", gap: 16 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 26, fontWeight: 800, color: T.ink, fontFamily: "var(--font-serif)" }}>
                  Audiences and recent sends
                </h2>
                <div style={{ fontSize: 14, color: T.ink2, marginTop: 6, lineHeight: 1.5, maxWidth: "52ch" }}>
                  {hub === null && !hubErr ? "Counting who you can reach…"
                    : hubErr ? "Could not load who you can reach, " + hubErr
                    : hub.reach === 0
                      ? (hub.withEmail ? `${hub.withEmail.toLocaleString()} ${hub.withEmail === 1 ? "person has" : "people have"} an email address; none can get a campaign email yet.`
                        : "Nobody on file has an email address yet. Add one to a person and they become reachable here.")
                      : <>You can reach <strong style={{ color: T.ink }}>{hub.reach.toLocaleString()}</strong>{" "}
                         {hub.reach === 1 ? "person" : "people"} across{" "}
                         <strong style={{ color: T.ink }}>{hub.audiences.length}</strong>{" "}
                         {hub.audiences.length === 1 ? "audience" : "audiences"}.</>}
                </div>
                {hub && hub.reach === 0 && hub.withEmail > 0 && <CampaignTurnOn note={hub.campaignTurnOn} testid="hub-campaign-turn-on" />}
                {/* MAIL-1: one sentence from the mail policy. Before the donor file
                    is in, "Email turns on once your donor file is in."; once it
                    sends, the From address. Never a raw flag. */}
                {hub?.mail?.sentence && (
                  <div data-testid="comm-mail-state" style={{ fontSize: 13, color: T.ink3, marginTop: 6, lineHeight: 1.5, maxWidth: "60ch" }}>
                    {hub.mail.sentence}
                  </div>
                )}
              </div>

              {/* the three numbers that describe sending, not people */}
              {hub && (
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  {/* FIX-40 · each opens: every email sent, the sent
                      campaigns, the sequences. */}
                  {[
                    { label: "Emails sent", id: "sent", value: (hub.stats.totalSent || 0).toLocaleString(), source: { key: "emails-sent", params: {} }, n: hub.stats.totalSent || 0 },
                    { label: "Open rate", id: "rate", value: hub.stats.openRate === null ? "Not sent yet" : hub.stats.openRate + "%", go: () => { setCampFilter("sent"); setNav("campaigns"); } },
                    { label: "Sequences running", id: "sequences", value: hub.stats.activeSequences, go: () => setNav("sequences"), title: hub.stats.sequencesSentence },
                  ].map(({ label, id, value, source, n, go, title }) => {
                    const inner = (
                      <>
                        <span style={{ display: "block", fontSize: 10.5, fontWeight: 700, color: T.ink3 }}>{label}</span>
                        <span style={{ display: "block", fontSize: 22, fontWeight: 800, color: T.ink, fontFamily: "var(--font-serif)", marginTop: 3 }}>{value}</span>
                      </>
                    );
                    const box = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 12, padding: "12px 16px", minWidth: 132, textAlign: "left" };
                    return source
                      ? <OpenRows key={label} testid={"hub-stat-" + id} source={source} title={label} value={n} style={box}>{inner}</OpenRows>
                      : <button key={label} type="button" data-testid={"hub-stat-" + id} onClick={go} title={title || undefined} style={{ ...box, font: "inherit", cursor: "pointer" }}>{inner}</button>;
                  })}
                </div>
              )}

              {/* what she actually sent */}
              <div data-testid="comms-recent-sends" style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 14, overflow: "hidden" }}>
                <div style={{ padding: "14px 18px", borderBottom: "1px solid " + T.bg3, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
                  <span style={{ fontSize: 15, fontWeight: 800, color: T.ink, fontFamily: "var(--font-serif)" }}>Recent sends</span>
                  <button onClick={() => { setNav("campaigns"); openBuilder(); }} disabled={isReadOnly}
                    title={isReadOnly ? "Reactivate your subscription to make changes." : undefined}
                    style={{ ...S.btn("send"), cursor: isReadOnly ? "not-allowed" : "pointer", opacity: isReadOnly ? 0.45 : 1 }}>
                    New campaign
                  </button>
                </div>
                {!hub ? (
                  <div style={{ padding: 22 }}><Spin /></div>
                ) : hub.campaigns.length === 0 ? (
                  <div style={{ padding: "20px 18px", fontSize: 13.5, color: T.ink2, lineHeight: 1.55, maxWidth: "58ch" }}>
                    Nothing has gone out yet. A plain thank-you to everyone who gave this year is the
                    highest-return email in fundraising, three warm sentences, and Steward handles the
                    footer, the suppressions and who opened it.
                  </div>
                ) : (
                  <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                    {hub.campaigns.map((c, i) => {
                      const rate = openRateOf(c);
                      return (
                        <li key={c.id} data-testid="hub-recent" {...interactive(() => c.status === "sent" ? setAsSent(`/campaigns/${c.id}/as-sent`) : setNav("campaigns"), { label: `Open ${c.name}` })}
                          style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 18px", cursor: "pointer",
                                                borderBottom: i < hub.campaigns.length - 1 ? "1px solid " + T.hair : "none" }}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: 13.5, fontWeight: 700, color: T.ink, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.name}</div>
                            <div style={{ fontSize: 11.5, color: T.ink3, marginTop: 2 }}>
                              {/* SECURE-2: the server's one sentence (campaignDelivery.js), never a count worked out here. */}
                              {(c.delivery && c.delivery.sentence) || (c.status === "sending" ? "Sending…" : statusWord(c.status))}
                            </div>
                          </div>
                          {c.status === "sent" && rate !== null && (
                            <div style={{ textAlign: "right", flexShrink: 0 }}>
                              <div style={{ fontSize: 15, fontWeight: 800, color: T.ink, fontFamily: "var(--font-serif)" }}>{rate}%</div>
                              <div style={{ fontSize: 10, fontWeight: 700, color: T.ink3 }}>opened</div>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>

            {/* ── RIGHT RAIL: the audiences, and where their people live ── */}
            <aside className="comm-hub-rail" style={{ flex: "0 0 320px", width: 320, display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 14, overflow: "hidden" }}>
                <div style={{ padding: "13px 16px", borderBottom: "1px solid " + T.bg3 }}>
                  <div style={{ fontSize: 14.5, fontWeight: 800, color: T.ink, fontFamily: "var(--font-serif)" }}>Audiences</div>
                  <div style={{ fontSize: 11.5, color: T.ink3, marginTop: 3, lineHeight: 1.45 }}>
                    Everyone lives on one list of people. An audience is a way of looking at it.
                  </div>
                </div>
                {!hub ? <div style={{ padding: 18 }}><Spin /></div> : (
                  <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                    {hub.audiences.map((a, i) => (
                      <li key={a.id} style={{ padding: "12px 16px", borderBottom: i < hub.audiences.length - 1 ? "1px solid " + T.hair : "none" }}>
                        <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                          <span aria-hidden style={{ width: 7, height: 7, borderRadius: 99, flexShrink: 0,
                            background: T[a.tone] || T.greenMid, transform: "translateY(-1px)" }} />
                          <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 700, color: T.ink }}>{a.name}</span>
                          <span data-testid="hub-audience-count" style={{ fontSize: 14, fontWeight: 800, color: T.ink, fontFamily: "var(--font-serif)" }}>
                            {/* COUNTS-1 · the number is the campaign builder's count (who a
                                campaign to this audience would reach), and it opens
                                the builder on it, where who is left out is named. */}
                            <button type="button" data-testid="hub-audience-reach" onClick={() => { setNav("campaigns"); openBuilder({ name: a.name, segment: a.segment || { mode: a.mode } }); }}
                              aria-label={`${a.name}: ${a.count} can get a campaign email. Opens a campaign to them.`} className="figure-inline"
                              title="How many a campaign email to this audience would reach today, counted the way the campaign builder counts."
                              style={{ background: "none", border: "none", padding: 0, font: "inherit", color: "inherit", cursor: "pointer" }}>{a.count.toLocaleString()}</button>
                          </span>
                        </div>
                        <div style={{ fontSize: 11.5, color: T.ink3, marginTop: 4, lineHeight: 1.45, paddingLeft: 15 }}>
                          {/* DEFINE-1: an audience that is a registry population says its name and sentence (shared/populationWords.js). */}
                          {a.population && population(a.population) ? <span data-testid={`aud-population-${a.id}`} data-population={a.population}><strong style={{ color: T.ink2 }}>{population(a.population).name}</strong>{`: ${population(a.population).sentence.replace(/^[^:]+:\s*/, "")}`}</span> : a.description}{a.sentence ? <span data-testid={`aud-sentence-${a.id}`}>{` ${a.sentence}`}</span> : a.inSegment !== undefined && a.inSegment !== a.count ? ` ${countLabel(a.inSegment, "person", "people")} in it; ${a.count.toLocaleString()} can get a campaign email.` : ""}
                        </div>
                        {/* WHERE THEY LIVE — the sentence this rail exists for,
                            and it is shown at a count of ZERO too. An empty
                            audience is exactly when somebody needs telling
                            where those people would be kept; hiding the link
                            there answers the question only for people who
                            already knew the answer. */}
                        {onNavigate && (
                          <button onClick={() => onNavigate(a.livesOn.tab, a.livesOn.filter ? { personType: a.livesOn.filter } : {})}
                            style={{ marginTop: 6, marginLeft: 15, background: "transparent", border: "none", padding: 0,
                                     fontSize: 11.5, fontWeight: 700, color: (a.inSegment ?? a.count) > 0 ? T.greenText : T.ink3,
                                     cursor: "pointer", textAlign: "left" }}>
                            {(a.inSegment ?? a.count) > 0 ? `${a.livesOn.label} →` : `None yet. They are kept in ${a.livesOn.label} →`}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                <div style={{ padding: "11px 16px", borderTop: "1px solid " + T.bg3, background: T.bg2 }}>
                  <button onClick={() => setNav("audience")}
                    style={{ background: "transparent", border: "none", padding: 0, fontSize: 12, fontWeight: 700, color: T.ink2, cursor: "pointer" }}>
                    Build a new audience →
                  </button>
                </div>
              </div>

              {/* sequences, because a running sequence is mail she is sending
                  right now and belongs beside the audiences it draws from */}
              {hub && hub.sequences.length > 0 && (
                <div style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 14, overflow: "hidden" }}>
                  <div style={{ padding: "13px 16px", borderBottom: "1px solid " + T.bg3, fontSize: 14.5, fontWeight: 800, color: T.ink, fontFamily: "var(--font-serif)" }}>
                    Sequences
                  </div>
                  <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                    {hub.sequences.map((q, i) => (
                      <li key={q.id} style={{ padding: "11px 16px", display: "flex", alignItems: "center", gap: 10,
                                              borderBottom: i < hub.sequences.length - 1 ? "1px solid " + T.hair : "none" }}>
                        <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 700, color: T.ink, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{q.name}</span>
                        <span style={{ fontSize: 11, color: q.status === "active" ? T.greenText : T.ink3, fontWeight: 700, flexShrink: 0 }}>
                          {q.status === "active" ? (hubSeqGate && !hubSeqGate.canRun ? PAUSED_FOR_TZ : `${q.active} enrolled`) : "Off"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </aside>
          </div>
        )}

        {/* ── CAMPAIGNS ────────────────────────────────────────────────────── */}
        {sendingOpen && (!draftsShown || draftsReady) && (
          <>
            {sendBanner}
            <SendingPanel results={(sendingRead.data && sendingRead.data.results) || {}} x={{ S, isReadOnly, isAdmin, mayYes, approvalFirst, loading, cstats, statRows, setStatRows, sendResult, setSendResult, emailCampaigns, shownCampaigns,
              campFilter, setCampFilter, sentById, expandedId, setExpandedId, failedOnly, setFailedOnly, moreFor, setMoreFor, loadCampaigns, renderPreview, setAsSent, duplicateCampaign, deleteCampaign,
              approveCampaign, sendNow, sending, openBuilder: openSaved, setNav, writeThankYou: () => { const tpl = templates.find(x => x.key === "thank_you"); if (tpl) openTemplate(tpl, null); else openBuilder(); } }} />
            <div style={{ marginTop: 12 }}><MailTypeSwitches keys={["campaign"]} from="campaigns" /></div>
            <SentForYou auto={sendingRead.data && sendingRead.data.auto} onNavigate={onNavigate} />
            <MoreOfSending onNavigate={onNavigate} />
          </>
        )}

        {/* ── TEMPLATES ─────────────────────────────────────────────────────
            WIRE-1-ADDENDUM: one tab. Letters and thank-yous, the campaign
            starters New Campaign opens on and the designed emails, in four
            sections (EmailTemplates.jsx says the rule). */}
        {nav === "templates" && (
          <EmailTemplates isReadOnly={isReadOnly} key={tplOpen ? "open-" + tplOpen.id : "library"}
            openTemplateId={tplOpen ? tplOpen.id : null} openTitle={tplOpen ? tplOpen.title : null} openBackLabel={tplOpen ? tplOpen.backLabel : null} onBackFromOpen={tplOpen ? () => { const b = tplOpen.back; setTplOpen(null); b(); } : null}
            campaignStarters={templates} previewSubject={s => renderPreview(s)} startKey={tplOpen ? null : startKey}
            onOpenCampaigns={() => setNav("campaigns")} onOpenDrafts={() => setNav("milestones")}
            onOpenCampaign={(c, sentence) => { setTplOpen(null); setNav("campaigns"); openBuilder(c, c.reused ? sentence : null); }} />
        )}

        {/* ── AUDIENCE ──────────────────────────────────────────────────────── */}
        {/* COMMS-3: "Start a campaign to Lapsed" and "Email these N" open CAMPAIGN-2's flow with that audience chosen. */}
        {nav === "audience" && <AudienceTab onNavigate={onNavigate} onOpenLetters={() => setNav("letters")}
          onEmailSegment={isReadOnly ? null : seg => { setNav("campaigns"); openBuilder(null, null, seg); }} />}

        {/* ── ANALYTICS ─────────────────────────────────────────────────────── */}
        {nav === "analytics" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
            <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: T.ink }}>Analytics</h2>

            {/* FIX-40 · every number opens. Total emails sent opens every email
                sent (figure source emails-sent); the open rate and Campaigns
                sent open the sent campaigns. The "Industry avg ~20%" line had
                no source and is gone, with nothing in its place. */}
            <div className="comm-stats" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
              <Figure label="Total emails sent" value={allTimeSent} figureKey="comms-total-sent"
                source={{ key: "emails-sent", params: {} }} />
              <div className="fig-tile" style={{ background: T.bgCard, border: "1px solid " + T.hair, borderRadius: 12 }}>
                <button type="button" data-testid="analytics-open-rate" onClick={() => { setCampFilter("sent"); setNav("campaigns"); }}
                  aria-label="Overall open rate. Opens the sent campaigns, each with its own rate."
                  style={{ textAlign: "left", background: "transparent", border: "none", width: "100%", padding: "16px 18px 12px", cursor: "pointer", display: "flex", flexDirection: "column", gap: 6, font: "inherit", color: T.ink }}>
                  <span style={{ fontSize: 11, color: T.ink3, fontWeight: 700 }}>Overall open rate</span>
                  <span style={{ fontFamily: "var(--font-serif)", fontSize: 30, lineHeight: 1.1 }}>{allTimeSent > 0 ? overallRate + "%" : "Not sent yet"}</span>
                </button>
              </div>
              <div className="fig-tile" style={{ background: T.bgCard, border: "1px solid " + T.hair, borderRadius: 12 }}>
                <button type="button" data-testid="analytics-campaigns-sent" onClick={() => { setCampFilter("sent"); setNav("campaigns"); }}
                  aria-label="Campaigns sent. Opens those campaigns."
                  style={{ textAlign: "left", background: "transparent", border: "none", width: "100%", padding: "16px 18px 12px", cursor: "pointer", display: "flex", flexDirection: "column", gap: 6, font: "inherit", color: T.ink }}>
                  <span style={{ fontSize: 11, color: T.ink3, fontWeight: 700 }}>Campaigns sent</span>
                  <span style={{ fontFamily: "var(--font-serif)", fontSize: 30, lineHeight: 1.1 }}>{sentCampaigns.length.toLocaleString("en-US")}</span>
                </button>
              </div>
            </div>

            {bestCampaign && (
              <button type="button" data-testid="analytics-best" onClick={() => setAsSent(`/campaigns/${bestCampaign.id}/as-sent`)}
                style={{ textAlign: "left", font: "inherit", cursor: "pointer", background: T.white, border: "1px solid " + T.bg3, borderRadius: 12, padding: 16 }}>
                <div style={{ fontSize: 11, color: T.ink3, fontWeight: 700 }}>Best campaign</div>
                <div style={{ fontSize: 14, fontWeight: 700, color: T.ink, marginTop: 2, textDecoration: "underline" }}>{bestCampaign.name}</div>
                <div style={{ fontSize: 12, color: T.ink3 }}>{bestCampaign.rate}% open rate, {sentCount(bestCampaign).toLocaleString("en-US")} sent</div>
              </button>
            )}

            {sentCampaigns.length > 0 && (
              <div style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 12, padding: 18 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: T.ink, marginBottom: 14 }}>Sends per month, last 12 months</div>
                <SendsPerMonth campaigns={sentCampaigns} />
              </div>
            )}

            {topByOpen.length > 0 && (
              <div style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 12, overflow: "hidden" }}>
                <div style={{ padding: "12px 16px", borderBottom: "1px solid " + T.bg3, fontSize: 13, fontWeight: 700, color: T.ink }}>Top campaigns by open rate</div>
                {topByOpen.map((c, i) => (
                  <button key={c.id} type="button" data-testid="analytics-top-row" onClick={() => setAsSent(`/campaigns/${c.id}/as-sent`)}
                    style={{ display: "flex", width: "100%", alignItems: "center", padding: "11px 16px", border: "none", borderTop: i > 0 ? "1px solid " + T.bg3 : "none", gap: 12, background: "none", font: "inherit", cursor: "pointer", textAlign: "left" }}>
                    <span style={{ fontSize: 11, color: T.ink3, width: 16, textAlign: "right" }}>{i + 1}</span>
                    <span style={{ flex: 1 }}>
                      <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: T.ink, textDecoration: "underline" }}>{c.name}</span>
                      <span style={{ display: "block", fontSize: 11.5, color: T.ink3 }}>{sentCount(c).toLocaleString("en-US")} sent, {displayOrgDate(c.sent_at)}</span>
                    </span>
                    <span style={{ fontSize: 16, fontWeight: 800, color: T.ink }}>{c.rate}%</span>
                  </button>
                ))}
              </div>
            )}

            {sentCampaigns.length === 0 && (
              <div style={{ background: T.white, borderRadius: 12, padding: 40, textAlign: "center", color: T.ink3, fontSize: 14 }}>
                Send your first campaign to see analytics.
              </div>
            )}
          </div>
        )}

        {/* ── SEQUENCES ─────────────────────────────────────────────────────── */}
        {nav === "sequences" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>
            <TrackedSequences />
            {/* The BUILD-13 recipe engine (milestones, at-risk, lapsed) is a
                different thing wearing the same word and stays where it is. */}
            <SequencesPanel data={data} />
          </div>
        )}

        {/* ── INT-3 · WHAT THE EMAIL TOOL SENT ─────────────────────────────── */}
        {nav === "emailtool" && <EmailToolPanel onNavigate={onNavigate} />}

        {/* ── MILESTONE DRAFTS ──────────────────────────────────────────────── */}
        {nav === "surveys" && <SurveysPanel openId={urlParam("communications", "survey")} isReadOnly={isReadOnly} orgName={data?.org?.name || ""} onOpenDrafts={() => setNav("milestones")} />}
      </div>
    </div>
  );
}
