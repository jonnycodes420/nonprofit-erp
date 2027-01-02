// communications/SendingPanel.jsx · COMMS-4 item 4 (FIX-39, FIX-40, WHY-1). THE CAMPAIGN EMAILS, ONE ROW EACH.
//
// Moved out of Communications.jsx whole: that screen still owns the campaigns, the editor and every action
// (send, approve, duplicate, delete), and hands them here in `x`. Drawn as COMMS-4 drew it: the email's own
// picture, who gets it, how many people, when, and what happened. Each number is a figure the server computed
// (GET /communications/sending `results`) or the send's own count. Opens are per campaign, never per person.
import { agoWords } from "../../lib/ago";   // FIX-72 item 1: the one relative day
import { useState, useCallback } from "react";
import { apiFetch } from "../../api";
import { useLiveRead } from "../../lib/liveRead";
import { errorMessage } from "../../lib/domainError";
import { tabHref } from "../../lib/appUrls";
import { displayOrgDate } from "../../lib/orgDay";
import { orgWhen } from "../../lib/orgClock";
import { sentCount, sentWord, wentOutToNobody, NOBODY_SENTENCE, openRateWord, statusWord, CAMPAIGN_FILTERS, filterCampaigns, isStopped } from "../../../../shared/campaignKind.js";
import { countLabel } from "../../../../shared/countWords.js";
import { T, alpha, Spin, fmtFull, StartHere, interactive, Modal } from "../shared";
import { RecordLink, DonorLink } from "../RecordLink";
import { OpenRows } from "../CommsOpens";
import { Figure } from "../Figure";
import DupeName from "../DupeName";   // POLISH-8: two of one name say which is which
import DateInput from "../inputs/LazyDateInput";
import AmountInput, { amountsOk } from "../inputs/AmountInput";
import { EmailPicture } from "../publicPages/PagePicture";
import { DISPLAY, h2, pillStyle, PillDot } from "../publicPages/ppParts";
import { segLabel } from "./SegmentPicker";
import { askConfirm } from "../ConfirmDialog";
import { endQuestion, sayNo } from "./whoGetsIt";

// ── Campaign Briefing panel (rendered inside expanded row) ──────────────────
function CampaignBriefing({ campaign }) {
  const progressRead = useLiveRead("campaign.briefing", ["fund", "gift", "totals"], () => apiFetch(`/campaigns/${campaign.id}/progress`), [campaign.id]);
  const progress = progressRead.data;
  const [briefing, setBriefing] = useState(campaign.briefing || "");
  const [goal, setGoal] = useState(campaign.goal_amount || "");
  const [startDate, setStartDate] = useState(campaign.start_date ? campaign.start_date.split("T")[0] : "");
  const [endDate, setEndDate] = useState(campaign.end_date ? campaign.end_date.split("T")[0] : "");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const save = useCallback(async () => {
    if (!amountsOk(goal)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    setSaving(true); setSaved(false);
    try {
      await apiFetch(`/campaigns/${campaign.id}/briefing`, {
        method: "PUT",
        body: JSON.stringify({ briefing, goal_amount: goal || null, start_date: startDate || null, end_date: endDate || null }),
      });
      progressRead.reload();
      setSaved(true); setTimeout(() => setSaved(false), 2000);
    } catch (e) { console.error(e); }
    setSaving(false);
  }, [campaign.id, briefing, goal, startDate, endDate]);

  const raisedAmt = progress?.raised || 0;
  const goalAmt = parseFloat(goal) || 0;
  const pct = goalAmt > 0 ? Math.min(Math.round(raisedAmt / goalAmt * 100), 100) : 0;

  return (
    <div style={{ borderTop: "1px solid " + T.bg3, background: T.bg, padding: "16px" }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: T.ink3, marginBottom: 12 }}>Campaign Briefing</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 24 }}>
        {/* Left: briefing text + timeline */}
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <textarea
            value={briefing}
            onChange={e => setBriefing(e.target.value)}
            onBlur={save}
            placeholder="Strategy, key messages, target segments, talking points…"
            rows={5}
            style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "10px 12px", color: T.ink, fontSize: 12, outline: "none", resize: "vertical", lineHeight: 1.6, fontFamily: "inherit" }}
          />
          <div style={{ display: "flex", gap: 8 }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 10, color: T.ink3, marginBottom: 4 }}>Start date</div>
              <DateInput value={startDate} onChange={e => setStartDate(e.target.value)} onBlur={save} style={{ width: "100%", background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "7px 10px", color: T.ink, fontSize: 12, outline: "none", boxSizing: "border-box" }} />
            </div>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 10, color: T.ink3, marginBottom: 4 }}>End date</div>
              <DateInput value={endDate} onChange={e => setEndDate(e.target.value)} onBlur={save} style={{ width: "100%", background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "7px 10px", color: T.ink, fontSize: 12, outline: "none", boxSizing: "border-box" }} />
            </div>
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 8 }}>
            {saved && <span style={{ fontSize: 11, color: T.greenText }}>✓ Saved</span>}
            <button onClick={save} disabled={saving} style={{ background: T.gold500, border: "none", borderRadius: 8, padding: "7px 14px", color: T.onBrass, fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
        {/* Right: goal + progress */}
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div>
            <div style={{ fontSize: 10, color: T.ink3, marginBottom: 4 }}>Campaign Goal ($)</div>
            <AmountInput value={goal} onChange={e => setGoal(e.target.value)} onBlur={save} placeholder="e.g. 50000" style={{ width: "100%", background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "7px 10px", color: T.ink, fontSize: 12, outline: "none", boxSizing: "border-box" }} />
          </div>
          {goalAmt > 0 && (
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: T.greenText }}>{fmtFull(raisedAmt)} raised</span>
                <span style={{ fontSize: 12, color: T.ink3 }}>of {fmtFull(goalAmt)} goal · {pct}%</span>
              </div>
              <div style={{ height: 8, background: T.bg3, borderRadius: 99, overflow: "hidden" }}>
                <div style={{ height: "100%", width: `${pct}%`, background: pct >= 100 ? T.greenDk : T.greenMid, borderRadius: 99, transition: "width 0.4s" }} />
              </div>
              {progress?.donorCount > 0 && <div style={{ fontSize: 11, color: T.ink3, marginTop: 6 }}>{countLabel(progress.donorCount, "donor")} contributed</div>}
              {progress?.daysRemaining !== null && progress?.daysRemaining !== undefined && (
                <div style={{ fontSize: 11, color: progress.daysRemaining < 0 ? T.brassText : T.ink3, marginTop: 4, fontWeight: progress.daysRemaining < 7 ? 700 : 400 }}>
                  {progress.daysRemaining < 0 ? `Ended ${agoWords(-progress.daysRemaining)}` : progress.daysRemaining === 0 ? "Ends today" : `${countLabel(progress.daysRemaining, "day")} remaining`}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// FIX-39 — an item in a row's More menu: a real button, with words.
const menuItem = { background: "transparent", border: "none", textAlign: "left", padding: "8px 12px", fontSize: 13, color: T.ink, cursor: "pointer", borderRadius: 6, fontFamily: "inherit" };

// ── Status badge ──────────────────────────────────────────────────────────────
// COMMS-4: each state in its one colour (publicPages/ppParts.jsx pillStyle). WHY-1 Part 8 — HONEST "SENT":
// nothing went is never Sent, and "Sent to N of M" opens the failed rows.
const PILL_OF = { scheduled: "scheduled", sending: "scheduled", sent: "sent" };
function StatusBadge({ status, campaign, onFailed }) {
  // SECURE-2: what the campaign did is the server's one answer
  // (campaignDelivery.js): "Sent to 412 of 500 · 88 not sent", or "Not sent".
  const d = campaign && campaign.delivery;
  const partial = !!d && d.state === "partial";
  const notSent = !!d && d.state === "not_sent";
  const bad = partial || notSent || wentOutToNobody(campaign) || status === "failed";
  // POLISH-7: a campaign that reached nobody is never "Sent".
  const nobody = !partial && wentOutToNobody(campaign);
  const label = nobody ? NOBODY_SENTENCE : d && d.sentence ? d.sentence : statusWord(status);
  const clickable = (partial || notSent || status === "failed") && onFailed;
  return (
    <span data-testid="camp-status" data-status={partial ? "partial" : notSent ? "failed" : status} role={clickable ? "button" : undefined} tabIndex={clickable ? 0 : undefined}
      title={d && d.why ? "Why: " + d.why : clickable ? ((d && d.reasons && d.reasons.length ? "Why: " + d.reasons.map(r => `${r.n.toLocaleString("en-US")} ${r.reason.toLowerCase()}`).join(", ") + ". " : "") + "Show the ones that did not go") : undefined}
      onClick={clickable ? e => { e.stopPropagation(); onFailed(); } : undefined}
      style={{ ...pillStyle(partial ? "sent" : bad || isStopped(campaign) ? "draft" : PILL_OF[status] || "draft"), cursor: clickable ? "pointer" : "default", borderRadius: label.length > 22 ? 12 : 99, maxWidth: "100%" }}>
      <PillDot />{label}
    </span>
  );
}

// ── FIX-201 · ONE THAT STOPPED PARTWAY ────────────────────────────────────────
// Why it waits, and who hasn't had it: the number opens them.
function StoppedWords({ c, mayYes }) {
  const { stoppedWhy, left } = c.delivery;
  return <span data-testid="camp-stopped">{stoppedWhy}{left > 0 && <> <b style={{ fontWeight: 700 }}><Figure variant="inline" whole value={left} label={`Who hasn't had ${c.name}`} source={{ key: "campaign-waiting", params: { campaign: c.id } }} figureKey="camp.waiting" why={false} /> {left === 1 ? "person hasn't" : "people haven't"} had it.</b></>}{!mayYes && " An admin can send the rest."}</span>;
}

// ── Campaign donation link copy button ────────────────────────────────────────
function CampaignLinkBtn({ campaignId, campaignName }) {
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const generate = async (e) => {
    e.stopPropagation();
    setLoading(true);
    try {
      const r = await apiFetch("/stripe/campaign-link", {
        method: "POST",
        body: JSON.stringify({ campaignId, campaignName }),
      });
      await navigator.clipboard.writeText(r.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch (err) {
      sayNo("That didn't go through", errorMessage(err, "Connect Stripe in Settings to generate donation links."));
    }
    setLoading(false);
  };
  return (
    <button onClick={generate} disabled={loading}
      style={{ background: copied ? T.greenDk : T.wash, border: "1px solid " + T.greenLine, borderRadius: 8, padding: "8px 14px", color: copied ? T.onFill : T.greenText, fontSize: 12, fontWeight: 700, cursor: loading ? "not-allowed" : "pointer", display: "flex", alignItems: "center", gap: 6 }}>
      {loading ? <><Spin /> Generating…</> : copied ? "✓ Link copied!" : "Copy Donation Link"}
    </button>
  );
}

export default function SendingPanel({ x, results }) {
  const { S, isReadOnly, isAdmin, mayYes, approvalFirst, loading, cstats, statRows, setStatRows, sendResult, setSendResult, emailCampaigns, shownCampaigns, campFilter, setCampFilter, sentById, expandedId, setExpandedId,
    failedOnly, setFailedOnly, moreFor, setMoreFor, loadCampaigns, renderPreview, setAsSent, duplicateCampaign, deleteCampaign, approveCampaign, sendNow, sending, openBuilder, setNav } = x;
  // Whoever may send an email may send the rest of it, or end it.
  const mayFinish = c => mayYes && !isReadOnly && isStopped(c);
  const sendRest = async c => { await sendNow(c.id); loadCampaigns(); };
  const endSend = async c => {
    if ((await askConfirm(endQuestion(c.delivery))) !== true) return;
    try { await apiFetch(`/campaigns/${c.id}/end-send`, { method: "POST" }); } catch (e) { sayNo("That didn't go through", errorMessage(e)); }
    loadCampaigns();
  };
  return (
          <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "6px 14px", flexWrap: "wrap" }}>
              <h2 style={h2}>Campaign emails</h2>
              <span data-testid="camp-promise" style={{ fontSize: 13, color: T.ink3 }}>Nothing goes out until you press Send. Steward never sends one for you.</span>
            </div>

            {/* ── FIX-6 item 5 · EVERY FIGURE OPENS ITS ROWS ────────────
                The count and the list behind it come from ONE computation
                (shared/campaignKind.js), so a number cannot stop matching the
                campaigns it claims to be about. */}
            {statRows && (
              <Modal onClose={() => setStatRows(null)} title={`${statRows.label} · ${statRows.value}`} width={620}>
                <p data-testid="camp-stat-sentence" style={{ fontSize: 13, color: T.ink3, lineHeight: 1.6, marginTop: 0 }}>{statRows.sentence}</p>
                <div style={{ maxHeight: 340, overflowY: "auto" }}>
                  {statRows.rows.map(c => (
                    <div key={c.id} data-testid="camp-stat-row" style={{ padding: "9px 0", borderBottom: "1px solid " + T.bg3 }}>
                      <div style={{ fontSize: 13.5, fontWeight: 600, color: T.ink }}>{c.name}</div>
                      <div style={{ fontSize: 12, color: T.ink3, marginTop: 2 }}>
                        {sentWord(c)}{sentCount(c) > 0 ? ` · ${openRateWord(c)} opened` : ""}
                        {c.sent_at ? ` · ${displayOrgDate(c.sent_at)}` : c.scheduled_at ? ` · scheduled ${orgWhen(c.scheduled_at)}` : ""}
                      </div>
                    </div>
                  ))}
                  {!statRows.rows.length && (
                    <div data-testid="camp-stat-empty" style={{ fontSize: 13, color: T.ink3, lineHeight: 1.6 }}>
                      No campaign yet. This number is zero because nothing has happened, not because something is missing.
                    </div>
                  )}
                </div>
              </Modal>
            )}

            {/* Send result toast */}
            {sendResult && (
              <div style={{ background: T.wash, border: "1px solid " + T.bg3, borderRadius: 10, padding: "12px 16px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ color: T.ink, fontWeight: 700, fontSize: 14 }}>
                  {sendResult.queued
                    ? `✓ Queued, sending to ${countLabel(sendResult.recipientCount, "recipient")}`
                    : `✓ Sent to ${sendResult.sent} donors`}
                </span>
                <button onClick={() => setSendResult(null)} style={{ background: "transparent", border: "none", color: T.greenText, cursor: "pointer", fontSize: 20 }}>×</button>
              </div>
            )}

            {/* ── FIX-39 · ONE TABLE ───────────────────────────────────────
                There used to be two: a "Sent" table (which also listed a
                campaign waiting for approval) above this one, with the same
                rows twice. One table now, under four filters, and the tab's
                count is the number of rows under "All". The Sent and Opened
                counts are the server's (/campaigns/sent), COUNTS ONLY:
                nothing per person, anywhere. */}
            {loading ? (
              <div style={{ color: T.ink3, fontSize: 13, padding: "40px 0", textAlign: "center" }}>Loading…</div>
            ) : emailCampaigns.length === 0 ? (
              /* First-run signpost (BUILD-08 Phase D) — the gold "start
                 here" pattern from shared.jsx, not a bare "no data" box. */
              <>
              <StartHere
                line="Your first campaign doesn't need to be clever. A plain thank-you to everyone who gave this year is the highest-return email in fundraising. Three warm sentences; Steward handles the sending, the footer, and who opened it."
                actionLabel={isReadOnly?undefined:"Write that thank-you →"} onAction={()=>openBuilder()}/>
              {!isReadOnly && <button type="button" onClick={() => openBuilder()} style={{ ...S.btn("ghost"), alignSelf: "flex-start", width: "fit-content", marginTop: 12, padding: "6px 12px", fontSize: 12.5, fontWeight: 700, color: T.ink }}>New campaign</button>}
              </>
            ) : (
              <div data-testid="campaigns-table" style={{ border: "1px solid " + T.bg3, borderRadius: 14, background: T.white }}>
                <style>{`
                  .fx39-row { display: grid; grid-template-columns: 96px minmax(0,1.5fr) minmax(0,1.2fr) 76px 138px minmax(0,1.3fr) 138px; gap: 14px; align-items: center; padding: 12px 16px; }
                  .fx39-head { background: ${T.bg}; padding-top: 10px; padding-bottom: 10px; }
                  .fx39-cell { min-width: 0; font-size: 13.5px; color: ${T.ink2}; }
                  .fx39-cell[data-label]::before { content: none; }
                  @media (max-width: 1080px) {
                    .fx39-head { display: none; }
                    .fx39-row { grid-template-columns: 96px 1fr 1fr; row-gap: 8px; }
                    .fx39-row > .fx39-name, .fx39-row > .fx39-actions { grid-column: 2 / -1; justify-content: flex-start!important; }
                    .fx39-row > .fx39-cell[data-label] { grid-column: auto; }
                    .fx39-row > .fx39-pic { grid-row: 1 / span 3; align-self: start; }
                    .fx39-row > .fx39-what { grid-column: 2 / -1!important; }
                    .fx39-cell[data-label]::before { content: attr(data-label); display: block; font-size: 11px; font-weight: 700; color: ${T.ink3}; margin-bottom: 2px; }
                  }
                `}</style>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", padding: "10px 16px", borderBottom: "1px solid " + T.hair }}>
                  <div role="tablist" aria-label="Show campaigns" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {CAMPAIGN_FILTERS.map(f => {
                    const n = filterCampaigns(emailCampaigns, f.id).length;
                    const on = campFilter === f.id;
                    return (
                      <button key={f.id} type="button" role="tab" aria-selected={on} data-testid={"camp-filter-" + f.id}
                        onClick={() => setCampFilter(f.id)}
                        style={{ fontFamily: "inherit", fontSize: 12.5, fontWeight: 700, cursor: "pointer", borderRadius: 99, padding: "5px 12px",
                                 border: "1px solid " + (on ? T.ink : T.bg3), background: on ? T.inkFill : T.white, color: on ? T.onFill : T.ink2 }}>
                        {f.label} {n}
                      </button>
                    );
                  })}
                  </div>
                  {/* FIX-6 item 5: real values, and each one opens its rows. */}
                  <div style={{ display: "flex", gap: "4px 16px", flexWrap: "wrap", marginLeft: "auto", alignItems: "center" }}>
                  {[
                    { key: "sent", label: "Emails sent", value: cstats.totalSentWord, rows: cstats.totalSentRows, sentence: cstats.totalSentSentence },
                    { key: "open", label: "Open rate", value: cstats.openRateWord, rows: cstats.openRateRows, sentence: cstats.openRateSentence },
                    { key: "active", label: "Active", value: cstats.activeWord, rows: cstats.activeRows, sentence: cstats.activeSentence },
                  ].map(({ key, label, value, rows, sentence }) => (
                    <button key={label} data-testid={"camp-stat-" + key} title={sentence} onClick={() => setStatRows({ label, value, rows, sentence })}
                      style={{ background: "none", border: "none", padding: "4px 0", cursor: "pointer", fontFamily: "inherit", fontSize: 12.5, color: T.ink3 }}>
                      {label} <b style={{ color: T.ink }}>{value}</b>
                    </button>
                  ))}
                  {!isReadOnly && <button type="button" data-testid="comms-write" onClick={x.writeThankYou} style={{ background: "none", border: "none", padding: "4px 0", fontSize: 12.5, fontWeight: 700, color: T.greenText, cursor: "pointer", fontFamily: "inherit" }}>Write a thank-you</button>}
                  <button type="button" onClick={() => openBuilder()} disabled={isReadOnly} title={isReadOnly ? "Reactivate your subscription to make changes." : undefined}
                    style={{ ...S.btn("ghost"), padding: "6px 12px", fontSize: 12.5, fontWeight: 700, color: T.ink, opacity: isReadOnly ? 0.45 : 1 }}>New campaign</button>
                  </div>
                </div>
                <div className="fx39-row fx39-head eyebrow" aria-hidden="true" style={{ fontSize: 11, fontWeight: 700, color: T.ink3, letterSpacing: "0.07em", margin: 0 }}>
                  <span></span><span>Email</span><span>Who gets it</span><span>People</span><span>When</span><span>What happened</span><span></span>
                </div>
                {shownCampaigns.length === 0 && (
                  <div data-testid="camp-filter-empty" style={{ padding: "14px 16px", fontSize: 13, color: T.ink3, borderTop: "1px solid " + T.hair }}>
                    No campaign here yet.
                  </div>
                )}
                {shownCampaigns.map(c => {
                  const raw = typeof c.segment === "string" ? JSON.parse(c.segment || "{}") : (c.segment || {});
                  const recs = c.recipients || [];
                  const sr = sentById[c.id] || null;
                  const sentCt = sr ? sr.delivered : (sentCount(c) || recs.filter(r => r.sent_at).length || 0);
                  const openCt = sr ? sr.opened : (c.open_count || recs.filter(r => r.opened_at).length || 0);
                  const openRate = sentCt > 0 ? Math.round(openCt / sentCt * 100) : 0;
                  const gone = ["sent", "sending", "failed"].includes(c.status) || !!c.sent_at;
                  const isOpen = expandedId === c.id, res = results[c.id] || {};
                  return (
                    <div key={c.id} data-testid="camp-row" data-status={c.status} style={{ borderTop: "1px solid " + T.hair }}>
                      <div {...interactive(() => setExpandedId(isOpen ? null : c.id), { row: true, className: "fx39-row", href: tabHref("communications", { subtab: "campaigns", campaignId: c.id }) })} aria-expanded={isOpen}>
                        <div className="fx39-cell fx39-pic"><EmailPicture path={`/communications/picture/campaign/${encodeURIComponent(c.id)}${c.version ? `?v=${encodeURIComponent(c.version)}` : ""}`} ratio="4 / 3" label={`${c.name}, as it arrives`} /></div>
                        <div className="fx39-cell fx39-name">
                          <RecordLink to={tabHref("communications", { subtab: "campaigns", campaignId: c.id })} data-record-link="email-campaign"
                            onOpen={() => setExpandedId(isOpen ? null : c.id)}
                            style={{ display: "block", fontSize: 13.5, fontWeight: 700, color: T.ink }}>{c.name}</RecordLink><DupeName row={c} rows={emailCampaigns} path="campaigns" onRenamed={loadCampaigns} canRename={!isReadOnly} />
                          <div data-testid="camp-subject" style={{ fontSize: 12, color: T.ink3, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {c.subject ? renderPreview(c.subject, { text: true }) : "No subject yet"}
                          </div>
                          <div style={{ marginTop: 6 }}><StatusBadge status={c.status} campaign={c} onFailed={() => { setExpandedId(c.id); setFailedOnly(c.id); }} /></div>
                        </div>
                        <div className="fx39-cell" data-label="Who gets it">
                          <button type="button" data-testid="camp-who" onClick={() => setNav("audience")} title="See who you can reach" style={{ background: "none", border: "none", padding: 0, font: "inherit", color: T.ink2, cursor: "pointer", textAlign: "left", lineHeight: 1.4 }}>{segLabel(raw)}</button>
                        </div>
                        <div className="fx39-cell" data-label="People" data-testid="camp-row-sent" style={{ fontFamily: DISPLAY, fontSize: 22, color: T.ink }}>
                          {gone && sentCt > 0
                            ? <OpenRows testid="camp-sent-open" source={{ key: "emails-sent", params: { campaign: c.id } }} title={`Emails ${c.name} sent`} value={sentCt}>{sentCt.toLocaleString("en-US")}</OpenRows>
                            : !gone && res.people && res.people.value > 0 ? <Figure variant="inline" whole value={res.people.value} label={`Who ${c.name} goes to`} source={res.people.source} figureKey="camp.reach" why={false} />
                            : <span style={gone ? undefined : { fontFamily: "var(--font-sans)", fontSize: 13.5, color: T.ink3 }}>{gone ? "0" : "Not yet"}</span>}
                        </div>
                        <div className="fx39-cell" data-label="When" data-testid="camp-row-date" style={{ color: T.ink }}>
                          {c.status === "sending" && c.delivery && c.delivery.startedAt ? `Started ${displayOrgDate(c.delivery.startedAt)}` : c.sent_at ? displayOrgDate(c.sent_at) : c.scheduled_at ? orgWhen(c.scheduled_at) : "No date yet"}
                        </div>
                        <div className="fx39-cell fx39-what" data-label="What happened" data-testid="camp-row-rate" style={{ lineHeight: 1.45 }}>
                          {isStopped(c) ? <StoppedWords c={c} mayYes={mayYes} /> : gone && sentCt > 0 && c.status !== "sending" ? <span style={{ color: T.greenText, fontWeight: 700 }}>
                              <button type="button" data-testid="camp-rate-open" onClick={() => setAsSent(`/campaigns/${c.id}/as-sent`)} className="figure-inline" aria-label={`${c.name}: ${openRate}% opened. Opens the campaign.`}
                                style={{ background: "none", border: "none", padding: 0, font: "inherit", color: "inherit", cursor: "pointer" }}>{`${openRate}% opened`}</button>
                              {res.gave && res.gave.value > 0 && <> &middot; <Figure variant="inline" whole value={res.gave.value} label={`Who gave to ${c.name}`} source={res.gave.source} figureKey="camp.gave" why={false} /> gave</>}
                              {res.raised && res.raised.value > 0 && <> &middot; <Figure variant="inline" kind="money" whole value={res.raised.value} label={`Given to ${c.name}`} source={res.raised.source} figureKey="camp.raised" why={false} /></>}
                            </span>
                            : c.status === "awaiting_approval" ? (approvalFirst ? "Waiting for an admin to approve it." : "Waiting to be sent. Open it to send or schedule it.") : c.status === "scheduled" ? "It goes then. You can change it until it does." : c.status === "sending" ? "Going out now." : gone ? "It reached nobody." : c.missedTime || "Still a draft. It goes when you press Send."}
                        </div>
                        <div className="fx39-cell fx39-actions" style={{ display: "flex", gap: 6, justifyContent: "flex-end", flexWrap: "wrap", position: "relative" }}>
                          {mayFinish(c) && <button type="button" data-testid="camp-send-rest" disabled={sending} onClick={() => sendRest(c)} style={{ ...S.btn("send"), padding: "5px 10px", fontSize: 12.5 }}>Send the rest</button>}
                          {gone
                            ? <button type="button" data-testid="camp-view" onClick={() => openBuilder(c)} style={{ ...S.btn("ghost"), padding: "5px 10px", fontSize: 12.5 }}>View</button>
                            : <button type="button" data-testid="edit-in-editor" disabled={isReadOnly} title={isReadOnly ? "Reactivate your subscription to make changes." : undefined} onClick={() => openBuilder(c)} style={{ ...S.btn("ghost"), padding: "5px 10px", fontSize: 12.5 }}>Edit in editor</button>}
                          <button type="button" data-testid="camp-more" aria-haspopup="menu" aria-expanded={moreFor === c.id}
                            onClick={() => setMoreFor(moreFor === c.id ? null : c.id)}
                            style={{ ...S.btn("ghost"), padding: "5px 10px", fontSize: 12.5 }}>More</button>
                          {moreFor === c.id && (
                            <div role="menu" data-testid="camp-more-menu"
                              style={{ position: "absolute", right: 0, top: "100%", marginTop: 4, zIndex: 20, background: T.white, border: "1px solid " + T.bg3, borderRadius: 10, boxShadow: "0 8px 24px rgba(var(--t-shade,15,26,18),0.12)", padding: 4, minWidth: 150, display: "flex", flexDirection: "column" }}>
                              <button type="button" role="menuitem" disabled={isReadOnly} title={isReadOnly ? "Reactivate your subscription to make changes." : undefined} onClick={() => { setMoreFor(null); duplicateCampaign(c); }} style={menuItem}>Duplicate</button>
                              {mayFinish(c) && <button type="button" role="menuitem" data-testid="camp-end" onClick={() => { setMoreFor(null); endSend(c); }} style={menuItem}>Don't send the rest</button>}
                              {(isAdmin ? c.status !== "sending" : !isReadOnly && (c.status === "draft" || (mayYes && ["scheduled", "awaiting_approval"].includes(c.status)))) && (   /* HONEST-10: a draft is anyone's to delete */
                                <button type="button" role="menuitem" data-testid="camp-delete" onClick={() => { setMoreFor(null); deleteCampaign(c); }} style={menuItem}>Delete</button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Expanded row: briefing + recipient table */}
                      {isOpen && (
                        <div style={{ borderTop: "1px solid " + T.bg3 }}>
                          <CampaignBriefing campaign={c} />
                        <div style={{ background: T.bg, padding: "14px 16px" }}>
                          {/* Stats */}
                          {c.status === "sent" && sentCt > 0 && (
                            <div style={{ display: "flex", gap: 10, marginBottom: 14 }}>
                              {[["Sent", sentCt, T.ink], ["Opened", openCt, T.greenText], ["Open rate", openRate + "%", openRate >= 25 ? T.greenText : T.brassText], ["Unsubscribed", sr ? sr.unsubscribed : 0, T.ink], ["Failed", sr ? sr.failed : recs.filter(r => r.why).length, T.ink]].map(([lbl, val, col]) => (
                                <div key={lbl} style={{ background: T.bg2, borderRadius: 8, padding: "10px 14px", flex: 1 }}>
                                  <div style={{ fontSize: 10, color: T.ink3 }}>{lbl}</div>
                                  <div style={{ fontSize: 20, fontWeight: 800, color: col, marginTop: 2 }}>{val}</div>
                                </div>
                              ))}
                            </div>
                          )}
                          {/* Draft/scheduled/sent actions */}
                          <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
                            {c.status !== "sent" && c.status !== "failed" && c.status !== "sending" && <button type="button" data-testid="edit-in-editor" onClick={() => openBuilder(c)} style={S.btn("subtle")}>Edit in editor</button>}
                            {c.status === "awaiting_approval" && approvalFirst && (mayYes
                              ? <button onClick={() => approveCampaign(c)} data-testid="campaign-approve" style={S.btn("send")}>Approve</button>
                              : <span style={{ fontSize: 12.5, color: T.ink2, alignSelf: "center" }}>Waiting for an admin to approve it.</span>)}
                            {c.approved_by_name && c.status !== "awaiting_approval" && (
                              <span style={{ fontSize: 12.5, color: T.ink3, alignSelf: "center" }}>Approved by {c.approved_by_name}</span>
                            )}
                            {mayYes && c.status !== "sending" && c.status !== "sent" && c.status !== "failed" && (c.status !== "awaiting_approval" || !approvalFirst) && (
                              <button onClick={() => sendNow(c.id)} disabled={sending}
                                style={{ ...S.btn("primary"), opacity: sending ? 0.6 : 1 }}>
                                {sending ? <><Spin /> Sending…</> : "↑ Send Now"}
                              </button>
                            )}
                            {mayFinish(c) && <>
                              <button type="button" data-testid="camp-send-rest-open" disabled={sending} onClick={() => sendRest(c)} style={S.btn("send")}>Send the rest</button>
                              <button type="button" data-testid="camp-end-open" onClick={() => endSend(c)} style={S.btn("ghost")}>Don't send the rest</button>
                            </>}
                            <CampaignLinkBtn campaignId={c.id} campaignName={c.name} />
                          </div>
                          {/* Recipient list */}
                          {recs.some(r => r.why) && (
                            <div style={{ fontSize: 12, marginBottom: 8 }}>
                              <button type="button" data-testid="camp-failed-toggle" onClick={() => setFailedOnly(failedOnly === c.id ? null : c.id)}
                                style={{ background: "none", border: "none", padding: 0, color: T.greenText, fontWeight: 700, cursor: "pointer", textDecoration: "underline", fontFamily: "inherit", fontSize: 12 }}>
                                {failedOnly === c.id ? "Show everyone" : `Show the ${recs.filter(r => r.why).length} that did not go`}
                              </button>
                            </div>
                          )}
                          {recs.length > 0 && (
                            <div style={{ border: "1px solid " + T.bg3, borderRadius: 8, overflow: "hidden" }}>
                              <div style={{ display: "grid", gridTemplateColumns: "1fr 80px 80px", padding: "7px 12px", background: T.bg2, fontSize: 10, color: T.ink3, gap: 8 }}>
                                <span>Recipient</span><span>Status</span><span>Time</span>
                              </div>
                              {(failedOnly === c.id ? recs.filter(r => r.why) : recs.slice(0, 30)).map(r => (
                                <div key={r.id} style={{ display: "grid", gridTemplateColumns: "1fr 80px 80px", padding: "8px 12px", borderTop: "1px solid " + T.hair, fontSize: 12, gap: 8, alignItems: "center" }}>
                                  {r.donor_id
                                    ? <DonorLink id={r.donor_id} style={{ color: T.ink, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.donor_name || r.email}</DonorLink>
                                    : <span style={{ color: T.ink, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.donor_name || r.email}</span>}
                                  <span style={{ color: r.opened_at ? T.greenText : r.why ? T.brassText : r.sent_at ? T.ink3 : T.brassText }}
                                    title={r.why || undefined}>
                                    {r.opened_at ? "Opened" : r.why ? "Failed" : r.sent_at ? "Delivered" : "Pending"}
                                  </span>
                                  {failedOnly === c.id && r.why && <span data-testid="camp-failed-reason" style={{ gridColumn: "1 / -1", color: T.ink3, fontSize: 11.5 }}>{r.why}</span>}
                                  <span style={{ color: T.ink3, fontSize: 11 }}>
                                    {(r.opened_at || r.sent_at) ? new Date(r.opened_at || r.sent_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "No date yet"}
                                  </span>
                                </div>
                              ))}
                              {failedOnly !== c.id && recs.length > 30 && <div style={{ padding: "8px 12px", fontSize: 11, color: T.ink3, borderTop: "1px solid " + T.hair }}>+{recs.length - 30} more</div>}
                            </div>
                          )}
                        </div>
                        </div>
                      )}
                    </div>
                  );
                })}
                <div style={{ padding: "8px 16px", borderTop: "1px solid " + T.hair, fontSize: 11.5, color: T.ink3, lineHeight: 1.5 }}>
                  Opens are counted per campaign. Steward never shows who opened what.
                </div>
              </div>
            )}
          </div>
  );
}
