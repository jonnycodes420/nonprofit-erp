// CampaignEditor.jsx · EDITOR-1, BUILDER-1. A CAMPAIGN, IN THE ONE EDITOR.
//
// The email builder (StewardEditor's builder layout, ./email-builder/), as
// every email is from BUILDER-1:
//
//   Left pane   Elements, Blocks, Fields.
//   The email   as the send draws it, for the first person on the list (or
//               whoever "Preview as" names), typed in and clicked to select.
//   Right pane  the selected block's Edit and Style; with nothing selected,
//               this campaign's own settings: name, subject, preview line,
//               who it goes to in ONE line whose counts add up to the segment
//               and open their lists, the schedule, who it's from, the
//               background, and the checks a send makes.
//   Top bar     Desktop / Phone / Dark mode, Preview as, Undo / Redo, Send me
//               a test, Save draft, and "Send to 212", which is never live
//               while Donor mail is off.
//
// The campaign keeps its own copy of its blocks (campaigns.email_blocks), as a
// campaign started from a template always has; the send renders them for
// each person (emailCompose.render). Nothing here sends without the confirm.
import { useState, useEffect, useRef, useMemo } from "react";
import { apiFetch } from "../api";
import { T, Spin } from "./shared";
import { askConfirm } from "./ConfirmDialog";
import { useDirtyGuard } from "../lib/dirtyGuard";   // FIX-154
import { useLook } from "../theme/theme";   // APPEAR-1
import StewardEditor, { useNarrow, railNote, useShellTop, shellStyle } from "./StewardEditor";
import { BrandSummary, EmailHistory, FromLine, Checks, setPageBackground } from "./EmailEditor";
import PreviewAs from "./PreviewAs";   // FIX-69: the one Preview as
import { useBuilderWorkspace } from "./email-builder/useBuilderWorkspace";
import StarterNote from "./email-builder/StarterNote";   // HUB-1: the starter-words note, with its X
import { StylesTab } from "./email-builder/together";   // FIX-69: Styles, as the template editor has it
import { stripKeys } from "./email-builder/useEmailBuilder";
import { PageBackground } from "./email-builder/Panes";
import { Sec, paneInput, paneBtn, paneNote } from "./email-builder/controls";
import { previewAsParam } from "../lib/previewAs";   // GIFTS-2: Preview as yourself re-draws the preview
import CampaignTurnOn from "./CampaignTurnOn";   // COMMS-1: where Campaign emails are turned on
import { pastGivingFlag, audienceNeverGivenSentence, openClaims, leftOutSentence, includedSentence, INCLUDE_LABEL } from "../../../shared/pastGiving.js";   // FLOWS-12 item 1, FLOWS-15 item 1
import { readAsk, answerFor } from "../../../shared/asksForGift.js";   // FIX-125
import { leaveWords, approveLine } from "./communications/whoGetsIt";   // FIX-154
import AskBox from "./email-builder/AskBox";
import { subjectWarning } from "../lib/lengthWords";   // INPUT-1
import { approveTime, badTime, boxNote, boxZone, earliest } from "./communications/timeBox";   // FIX-222: the box is the organization's clock
import { useSendsFrom, whoOfAudience } from "./email-builder/EmailPanel";   // DONOR-3 item 2

const NOTE_BOX = { background: T.gold50, border: "1px solid " + T.gold300, borderRadius: 8, padding: "10px 12px", fontSize: 12.5, color: T.ink, lineHeight: 1.5 };

// ONE LINE THAT ADDS UP, each count opening its list of people.
// `waiting` (FIX-322): the audience as it is with Campaign emails off, when `audience` is what it is once her Send turns them on.
export function AudienceLine({ audience: aud, waiting, testid = "audience-line" }) {
  const audience = waiting ? { ...aud, canReceive: waiting.canReceive, turnOn: waiting.turnOn } : aud;
  const [open, setOpen] = useState(null);
  if (!audience) return <div style={railNote}><Spin /> Counting…</div>;
  const g = open ? audience.groups.find(x => x.reason === open) : null;
  return (
    <div data-testid={testid} data-total={audience.total} data-sendable={audience.sendable}>
      {/* CAMPAIGN-2 item 3: what the org is waiting on leads, with where the switch is; the
          line below keeps every reason as a figure that opens its people. */}
      {audience.canReceive && <div data-testid="can-receive" data-count={audience.canReceive.count} data-of={audience.canReceive.of}
        style={{ ...NOTE_BOX, marginBottom: 8 }}>
        <b>{audience.canReceive.sentence}</b>
        <CampaignTurnOn note={audience.turnOn} style={{ marginTop: 4 }} linkOnly />
        {waiting && <div data-testid="send-turns-on" style={{ marginTop: 4 }}>Or press Send or Schedule here: Steward asks you first, then turns them on.</div>}
        {audience.canReceive.others.length > 0 && <div style={{ marginTop: 4 }}>{audience.canReceive.othersSentence} {audience.groups.filter(x => audience.canReceive.others.includes(x.reason)).map((x, k, arr) => (
          <span key={x.reason}><button type="button" data-testid={"can-receive-other-" + x.reason} data-count={x.count} onClick={() => setOpen(o => (o === x.reason ? null : x.reason))}
            style={{ background: "none", border: "none", padding: 0, color: T.greenText, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", fontSize: 13, textDecoration: "underline", textUnderlineOffset: 2 }}>{x.sentence}</button>{k < arr.length - 1 ? " · " : "."}</span>))}</div>}
      </div>}
      <div data-testid="audience-count" style={{ fontSize: 13, color: T.ink, lineHeight: 1.55 }}>
        <b>{audience.total.toLocaleString()}</b> {audience.noun} {"·"} <b data-testid="audience-sendable">{audience.sendable.toLocaleString()}</b> {waiting ? "will get this email once Campaign emails are on" : "can get this email"}{audience.groups.length ? ": " : "."}
        {audience.groups.map((x, k) => (
          <span key={x.reason}>
            <button type="button" data-testid={"audience-group-" + x.reason} data-count={x.count} aria-expanded={open === x.reason}
              onClick={() => setOpen(o => (o === x.reason ? null : x.reason))}
              style={{ background: "none", border: "none", padding: 0, color: T.greenText, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", fontSize: 13, textDecoration: "underline", textUnderlineOffset: 2 }}>
              {x.sentence}
            </button>{k < audience.groups.length - 1 ? " · " : "."}
          </span>
        ))}
      </div>
      {!audience.canReceive && <CampaignTurnOn note={audience.turnOn} />}
      {g && (
        <div data-testid="audience-group-list" style={{ marginTop: 8, background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "6px 10px", fontSize: 12.5, lineHeight: 1.6 }}>
          {g.people.map(p => <div key={p.id}><a href={`/app/donors/${encodeURIComponent(p.id)}`} style={{ color: T.ink }}>{p.name}</a></div>)}
          {g.count > g.people.length && <div style={{ color: T.ink3 }}>and {(g.count - g.people.length).toLocaleString()} more</div>}
        </div>
      )}
    </div>
  );
}

export default function CampaignEditor({
  mayYes, approvalFirst, isReadOnly, readOnlySent, campaignId, statusBadge, title, form, setForm, initialBlocks, blockTypes, mergeFields, segPreview, onDonorOnlyCopy, onAsksForGift, audiencePicker,
  openedSay, onTimeBox, sending, testState, sendingIdentity, approvalNote, notReviewed, onBack, onSaveDraft, onSend, onSchedule, onRequestApproval, onApprove, me, onTest, onDuplicate, fieldAsk,
}) {
  const narrow = useNarrow();
  // FIX-222: the words under the time box say whose zone it is, so it is asked again when she comes back to this tab or to the box.
  const zoneAsk = useRef(onTimeBox); zoneAsk.current = onTimeBox;
  useEffect(() => { const back = () => zoneAsk.current(); window.addEventListener("focus", back); return () => window.removeEventListener("focus", back); }, []);
  const shellTop = useShellTop();   // CAMPAIGN-2: under the header and the staging strip, measured
  const [device, setDevice] = useState(narrow ? "phone" : "desktop");
  const [dark, setDark] = useState(useLook().darkEmailPreview);   // APPEAR-1: Settings › Appearance says how a preview opens
  const [as, setAs] = useState(undefined);   // GIFTS-2: undefined = first recipient, null = yourself (lib/previewAs.js)
  const [historyOpen, setHistoryOpen] = useState(false);
  const formNow = useRef(form);
  formNow.current = form;
  const meta = useMemo(() => ({ get: () => ({ name: formNow.current.name, subject: formNow.current.subject, preheader: formNow.current.preheader || "" }),
    set: m => setForm(f => ({ ...f, name: m.name, subject: m.subject, preheader: m.preheader })) }), [setForm]);
  const firstId = segPreview && segPreview.first ? segPreview.first.id : null;
  // FLOWS-15 item 1: her tick ("Send it to them anyway") lives on the segment, so the send reads it.
  const includeNeverGiven = !!(form.seg && form.seg.includeNeverGiven);
  const locked = readOnlySent || isReadOnly;
  const wsRef = useRef(null);
  const ws = useBuilderWorkspace({
    initialBlocks, blockTypes, mergeFields, readOnly: !!readOnlySent, meta, narrow, frameTestid: "campaign-preview",
    metaAppend: (which, tok) => wsRef.current.b.changeMeta(() => setForm(x => ({ ...x, [which]: (x[which] ? x[which].replace(/\s*$/, " ") : "") + tok }))),
    previewDeps: [device, dark, as, firstId, segPreview && segPreview.audienceNoGift, includeNeverGiven],
    fetchPreview: blocks => apiFetch("/email-preview", { method: "POST", body: JSON.stringify({ blocks, subject: formNow.current.subject, preheader: formNow.current.preheader || "", dark,
      editable: !locked, as: previewAsParam(as, firstId), campaignName: formNow.current.name, starterKey: formNow.current.starterKey || undefined,   // DONOR-3: the starter-words banner
      audienceNoGift: !!(segPreview && segPreview.audienceNoGift), campaign: true, segment: form.seg || undefined, includeNeverGiven }) }),   // POLISH-9; FLOWS-15 item 1
    stylesTab: <StylesTab onChanged={() => wsRef.current && wsRef.current.force()} say={m => wsRef.current && wsRef.current.say(m)} />,   // FIX-69: the same four tabs as every editor
  });
  wsRef.current = ws;
  // CAMPAIGN-2 item 4: "Start a campaign from this" pressed again opens the same draft; the
  // template editor that said so is gone by now, so this editor says it as it opens.
  useEffect(() => { if (openedSay) ws.say(openedSay); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const { b, preview, redraw } = ws;
  const blocks = b.blocks;
  const email = () => ({ blocks: stripKeys(b.latest.current), preheader: formNow.current.preheader || "" });
  // FLOWS-15 item 1: whether these blocks thank the reader for giving with no first-gift version
  // (donor-only copy); the audience count leaves the never-givers out while it is so.
  const donorOnly = useMemo(() => openClaims(stripKeys(blocks)).length > 0, [blocks]);
  useEffect(() => { if (onDonorOnlyCopy) onDonorOnlyCopy(donorOnly); }, [donorOnly, onDonorOnlyCopy]);
  // FIX-125: whether this email asks for a gift, read as she writes it, with her own answer. The
  // count leaves out the people marked do not ask for money while it does, as the send will.
  const words = useMemo(() => ({ blocks: stripKeys(blocks), subject: form.subject, preheader: form.preheader || "" }), [blocks, form.subject, form.preheader]);
  const ask = useMemo(() => readAsk({ ...words, segment: form.seg }), [words, form.seg]);
  useEffect(() => { if (onAsksForGift) onAsksForGift(ask.asks); }, [ask.asks, onAsksForGift]);
  const setAsk = says => setForm(f => ({ ...f, seg: { ...(f.seg || {}), asks: answerFor(words, says) } }));
  // FLOWS-12 item 1 (W-1114-Fundraising-17): a letter that thanks them for
  // giving, to people who never have. Flagged until each such block has her
  // first-gift version; never rewritten, never blocked: the send is still hers.
  const neverGiven = segPreview && segPreview.audienceNeverGiven != null ? segPreview.audienceNeverGiven : null;   // FLOWS-15: the whole audience, the left-out ones included
  const leftOutNeverGiven = segPreview ? segPreview.neverGivenLeftOut || 0 : 0;
  const setInclude = on => setForm(f => ({ ...f, seg: { ...(f.seg || {}), includeNeverGiven: on ? true : undefined } }));
  const pg = preview.pastGiving || null;
  const pgFlag = pg ? pastGivingFlag({ claims: pg.claims, neverGiven: neverGiven || 0, shownName: pg.shownName }) : null;
  const pgBlocks = pg ? pg.claims.filter(c => !c.hasVersion).map(c => c.index + 1) : [];

  // FIX-322: when only the Campaign emails switch is waiting and her Send can turn it on, the numbers are for once it is on.
  const ifOn = segPreview && segPreview.ifOn, seg = ifOn ? { ...segPreview, ...ifOn } : segPreview;
  const aud = seg && seg.audience;
  const scheduleOn = !!form.scheduledAt;
  const timeBad = badTime(form);   // the sentence, or ""
  const blockers = preview.problems || [];
  // DONOR-3 item 4: a receipt line that can't be true holds Send, and Send says why in its own words.
  const receiptHold = (preview.checks || []).find(c => c.key === "receipt" && c.state === "block");
  const sendReason = aud == null ? "Counting who it goes to…" : (receiptHold ? receiptHold.sentence : aud.blocked || (blockers.length ? "Fix what the checks list before this can go." : null));
  // FIX-134: an email that waits for an admin's yes. Approve is held by what holds Schedule, but not by a time that has passed.
  const waits = approvalFirst && form.status === "awaiting_approval";   // FIX-322: where nobody has to approve, one that waits from before is sent or scheduled like a draft
  const toApprove = mayYes && !readOnlySent && waits, yesTime = approveTime(form), yesHeld = yesTime.bad || sendReason;
  const primary = readOnlySent ? { label: "Duplicate to edit", onClick: onDuplicate, testid: "duplicate-to-edit", disabled: isReadOnly }
    : !mayYes && approvalFirst ? (waits
        ? { label: "Waiting for approval", disabled: true, reason: "Waiting for an admin to approve it.", onClick: () => {} }
        : { label: "Ask an admin to approve", onClick: () => saving(() => onRequestApproval(email())), testid: "campaign-request-approval" })
    : toApprove ? { label: "Approve", onClick: () => saving(() => onApprove(email(), snap() !== saved)), disabled: isReadOnly || !!yesHeld, reason: yesHeld, said: !isReadOnly, testid: "campaign-editor-approve" }
    : scheduleOn
      ? { label: "Schedule", onClick: () => saving(() => onSchedule(email())), disabled: !mayYes || !!sendReason || !!timeBad, reason: timeBad || sendReason, testid: "campaign-schedule" }
      : { label: sending ? "Sending…" : aud == null ? "Counting…" : `Send to ${aud.wouldReach.toLocaleString()}`, onClick: () => saving(() => onSend(email())), disabled: !mayYes || sending || !!sendReason || !aud || aud.sendable === 0, reason: sendReason, testid: "campaign-send" };
  const foot = blocks.find(x => x.type === "footer");
  const sendsFrom = useSendsFrom(sendingIdentity && sendingIdentity.sentence ? sendingIdentity.sentence : null);   // DONOR-3
  const setMeta = (key, v) => b.changeMeta(() => setForm(f => ({ ...f, [key]: v })), key);
  // FIX-287: a missing name or time is said under its box, and the cursor goes there. The email's settings come back first
  // (a block may have them), and on a phone Settings opens. The line goes when she types.
  const [need, setNeed] = useState(null);
  const answered = useRef(fieldAsk);   // one that was asked before this email opened isn't hers
  useEffect(() => {
    if (!fieldAsk || fieldAsk === answered.current) return;
    answered.current = fieldAsk; setNeed(fieldAsk); ws.clear(); if (narrow) ws.openSheet("right");
    setTimeout(() => { const box = document.getElementById(fieldAsk.field === "name" ? "cb-name" : "cb-when"); if (box) box.focus(); }, 60);
  }, [fieldAsk]);   // eslint-disable-line react-hooks/exhaustive-deps
  const needs = field => (need && need.field === field ? { "aria-invalid": true, "aria-describedby": "cb-need-" + field } : {});
  const needLine = field => need && need.field === field && <div id={"cb-need-" + field} role="alert" data-testid={"campaign-need-" + field} style={{ marginTop: 6, borderLeft: "3px solid " + T.gold500, paddingLeft: 8, fontSize: 13, color: T.ink }}>{need.words}</div>;

  const emailSettings = (
    <fieldset disabled={readOnlySent} style={{ border: "none", margin: 0, padding: 0, minWidth: 0 }}>
      {notReviewed && <div data-testid="builder-not-reviewed" style={{ ...NOTE_BOX, margin: "8px 16px" }}>These are Steward&rsquo;s starter words. Read them and make them yours before anyone receives them.</div>}
      <Sec title="Campaign name" testid="rail-details">
        <input id="cb-name" aria-label="Campaign name" {...needs("name")} style={paneInput} value={form.name} placeholder="Spring Appeal 2026" onChange={e => { setNeed(null); setMeta("name", e.target.value); }} />
        {needLine("name")}
      </Sec>
      {/* CAMPAIGN-2 item 3: who can receive it comes before the words, so she knows before she plans. */}
      <Sec>
        <div data-testid="builder-who" style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Who it goes to</div>
        <AudienceLine audience={aud} waiting={ifOn ? segPreview.audience : null} />
        {neverGiven != null && <div data-testid="audience-never-given" data-count={neverGiven} style={{ ...railNote, marginTop: 6 }}>{audienceNeverGivenSentence(neverGiven)}</div>}
        <AskBox read={ask} marked={(segPreview && segPreview.markedNoAsk) || 0} disabled={locked} onAnswer={setAsk} style={NOTE_BOX} />
        {/* FLOWS-15 item 1: a never-giver never receives donor-only copy unless she ticks them in, knowingly. */}
        {donorOnly && (leftOutNeverGiven > 0 || includeNeverGiven) && (neverGiven || 0) > 0 && (
          <div data-testid="never-given-left-out" data-count={leftOutNeverGiven} style={{ ...NOTE_BOX, marginTop: 8 }}>
            {includeNeverGiven ? includedSentence(neverGiven) : leftOutSentence(leftOutNeverGiven)}
            {!readOnlySent && <label style={{ display: "flex", gap: 6, alignItems: "flex-start", marginTop: 6, fontSize: 12.5, cursor: "pointer" }}>
              <input type="checkbox" data-testid="include-never-given" checked={includeNeverGiven} disabled={isReadOnly} onChange={e => setInclude(e.target.checked)} />
              <span>{INCLUDE_LABEL}</span></label>}
          </div>)}
        {aud && aud.blocked && <div data-testid="audience-blocked" style={{ ...NOTE_BOX, marginTop: 8 }}>{aud.blocked}</div>}
        <div data-testid="rail-audience" style={{ marginTop: 10 }}>{audiencePicker}</div>
      </Sec>
      <Sec title="Subject" right={<span data-testid="subject-count" style={{ fontSize: 11.5, color: form.subject.length > 60 ? T.brassText : T.ink3 }}>{form.subject.length}/60</span>}>
        <input aria-label="Subject" data-testid="email-subject" style={paneInput} value={form.subject} placeholder="A message from {{org_name}}" onFocus={() => { ws.lastInput.current = "subject"; }}
          onChange={e => setMeta("subject", e.target.value)} onBlur={redraw} />
        {subjectWarning(form.subject) && <div role="status" data-testid="subject-long" style={{ ...paneNote, color: T.ink, marginTop: 6 }}>{subjectWarning(form.subject)}</div>}
        <label style={{ ...paneNote, display: "block", marginTop: 10 }} htmlFor="cb-pre">Preview line</label>
        <input id="cb-pre" style={{ ...paneInput, marginTop: 4 }} value={form.preheader || ""} placeholder="Shown after the subject in the inbox" onFocus={() => { ws.lastInput.current = "preheader"; }}
          onChange={e => setMeta("preheader", e.target.value)} onBlur={redraw} />
      </Sec>
      <Sec title="Send it later" testid="rail-schedule">
        {/* EDITOR-1: empty until she picks a time; a time that has gone is refused. */}
        <input id="cb-when" type="datetime-local" aria-label="Send it later" data-testid="campaign-schedule-at" value={form.scheduledAt || ""} min={earliest(form)} data-empty={form.scheduledAt ? "false" : "true"}
          onFocus={onTimeBox} {...needs("time")} onChange={e => { setNeed(null); setForm(f => ({ ...f, scheduledAt: e.target.value })); }}
          style={{ ...paneInput, color: form.scheduledAt ? T.ink : T.ink3 }} />
        {needLine("time")}
        <div style={{ ...paneNote, marginTop: 6 }} data-testid="campaign-schedule-note">
          {boxNote(form, mayYes || !approvalFirst, waits)}
        </div>
        {form.scheduledAt && <button type="button" style={{ ...paneBtn, marginTop: 6 }} onClick={() => setForm(f => ({ ...f, scheduledAt: "" }))}>Clear the time</button>}
      </Sec>
      {sendingIdentity && sendingIdentity.sentence ? <Sec title="Who it's from" testid="email-from"><div style={paneNote}>{sendingIdentity.sentence}</div></Sec> : <FromLine />}
      <PageBackground value={foot && foot.page} brand={preview.brand} disabled={!!readOnlySent} onChange={v => { const err = setPageBackground(b, v); if (err) ws.say(err); else ws.force(); }} />
      <Checks problems={blockers} loading={preview.loading} testid="campaign-preview-problems" />
      {(approvalNote || testState) && <Sec>
        {approvalNote && <div style={NOTE_BOX}>{approvalNote}</div>}
        {testState && testState.state === "sent" && <div data-testid="test-result" style={paneNote}>Sent to {testState.to}. It went out from {testState.from} and is not counted against this campaign.</div>}
        {testState && testState.state === "error" && <div style={NOTE_BOX}>{testState.message}</div>}
      </Sec>}
      <Sec title="Design"><BrandSummary /></Sec>
    </fieldset>
  );
  const right = (
    <>
      {historyOpen && campaignId && <div style={{ padding: "12px 16px", borderBottom: "1px solid " + T.hair }}><EmailHistory url={`/campaigns/${campaignId}/history`} what="campaign" onClose={() => setHistoryOpen(false)} /></div>}
      {ws.right(emailSettings, { sendsFrom, who: whoOfAudience(seg) })}
    </>
  );

  // Asked only when something here differs from what was opened.
  // (The group's name, filled in after opening, is a label and not an edit.)
  const snap = () => JSON.stringify([stripKeys(b.latest.current), form.name, form.subject, form.preheader || "", { ...(form.seg || {}), audienceName: undefined }, form.scheduledAt || ""]);
  const [saved, setSaved] = useState(snap);
  const [savedSeg, setSavedSeg] = useState(form.seg);   // who the saved email goes to, for Back's question
  const { audienceId: segGroup, audienceName: segGroupName } = form.seg || {};
  // An old draft can be saved without its group's name. Once the picker has read it, the saved one is known by it too.
  useEffect(() => { if (segGroupName) setSavedSeg(s => (s && s.audienceId === segGroup && !s.audienceName ? { ...s, audienceName: segGroupName } : s)); }, [segGroup, segGroupName]);
  // FIX-154: the menu and closing the tab ask too. No draft of the changes is kept, and the question says so.
  useDirtyGuard(!locked && snap() !== saved, true);
  // A test, a Send she answers No to, an approval request and a Schedule that was not taken save it on the way: what is saved is nothing to ask about.
  const saving = async go => { const now = snap(), seg = form.seg; if (await go() === true) { setSaved(now); setSavedSeg(seg); } };
  const goBack = async () => {
    if (readOnlySent || snap() === saved || await askConfirm({ title: "Leave this campaign?", body: leaveWords({ saved: savedSeg, segment: form.seg, isSaved: !!campaignId, draft: form.status !== "scheduled" }), yes: "Leave" })) onBack();
  };
  const above = (
    <div style={{ padding: "10px 18px 0", display: "flex", flexDirection: "column", gap: 8 }}>
      <div data-testid="email-subject-line" style={{ fontSize: 13, color: T.ink2, textAlign: "center" }}><b style={{ color: T.ink }}>Subject:</b> {preview.subject || form.subject || "No subject yet"}</div>
      {/* FIX-277: its time came and it stayed here. Gone once she changes the email or the words are right. */}
      {!locked && form.source && form.source.missedTime && snap() === saved && <div data-testid="missed-its-time" style={NOTE_BOX}>{form.source.missedTime}</div>}
      {pgFlag && <div data-testid="past-giving-flag" style={NOTE_BOX}>{pgFlag} Click {pgBlocks.length === 1 ? `block ${pgBlocks[0]}` : `blocks ${pgBlocks.join(" and ")}`} and write a first-gift version in its settings; people who have never given read that instead.</div>}
      <StarterNote id={campaignId} sentence={ws.starterBanner} layers={ws.starterLeft} style={NOTE_BOX} />
    </div>
  );
  // The line under the toolbar. FIX-135: staff who open a scheduled campaign are told what a save does.
  const bar = (testid, words) => <div data-testid={testid} style={{ background: T.gold50, color: T.ink, fontSize: 13, padding: "8px 16px", borderBottom: "1px solid " + T.gold300 }}>{words}</div>;
  const notice = readOnlySent ? bar("campaign-read-only", <>This campaign has gone out, so it can&rsquo;t change. Duplicate it to send something like it.</>)
    : !mayYes && approvalFirst && !isReadOnly && form.status === "scheduled" ? bar("campaign-scheduled-note", "This campaign is scheduled. If you save a change, it waits until an admin approves it.")
    : toApprove && !isReadOnly ? bar("campaign-approve-note", approveLine({ row: form.source || {}, me, at: form.scheduledAt, zone: boxZone(form), passed: yesTime.passed, held: yesHeld || (aud.sendable ? "" : "Nobody can get this yet."), edited: snap() !== saved })) : null;
  return (
    <div data-testid="campaign-builder" className="fullscreen-takeover no-caps" style={shellStyle(shellTop)}>
      <StewardEditor kind="campaign" testid="steward-editor" layout="builder" back={{ onClick: goBack, label: "Back" }}
        name={title} badge={statusBadge || "Campaign"} device={device} onDevice={setDevice}
        dark={{ on: dark, onToggle: () => setDark(v => !v) }} undo={ws.undo}
        tools={<PreviewAs bar as={preview.as && preview.as.id ? preview.as : as} onPick={p => setAs(p)} />}
        status={readOnlySent ? "Sent, so it can't change" : waits ? "Waiting for approval" : form.status === "awaiting_approval" ? "Waiting to be sent" : form.status === "scheduled" ? "Scheduled" : "Draft"}
        actions={[
          !readOnlySent && { id: "test", label: testState && testState.state === "sending" ? "Sending…" : "Send me a test", onClick: () => saving(() => onTest(email(), previewAsParam(as, firstId))), testid: "send-me-a-test", disabled: isReadOnly },
          campaignId && { id: "history", label: "History", active: historyOpen, onClick: () => setHistoryOpen(o => !o), testid: "campaign-history" },
          !readOnlySent && { id: "save", label: "Save draft", onClick: () => { onSaveDraft(email()); b.markSaved(); }, testid: "campaign-save-draft", disabled: isReadOnly },
        ]}
        primary={primary} crumb={ws.crumb} left={ws.left} leftTitle="Layers" right={right} rightTitle="Settings" sheet={ws.sheet} onCanvasClick={ws.clear}
        notice={notice}>
        {ws.canvas(device, above, preview.notSent
          ? <div data-testid="preview-not-sent" style={{ ...NOTE_BOX, margin: "24px auto", maxWidth: 460, alignSelf: "flex-start" }}>{preview.notSent} Write a first-gift version in the block's settings, or tick them in under Who it goes to.</div>
          : null)}
      </StewardEditor>
      {ws.overlays}
    </div>
  );
}
