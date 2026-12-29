// fundraising/AcknowledgmentsView.jsx · Money → Thank-yous. FIX-71: moved out of Fundraising.jsx as it was.
import { useEffect, useRef, useState } from "react";
import { apiFetch, apiWriteFile } from "../../api";
import { downloadFile } from "../../lib/downloadFile";   // HOUSE-2: it always says what happened
import { errorMessage } from "../../lib/domainError";
import { giftHref } from "../../lib/appUrls";
import { useLive } from "../../lib/liveRead";
import { displayDate } from "../../../../shared/displayDate";
import { T, fmtFull } from "../shared";
import { RecordLink } from "../RecordLink";
import { ThankYouDrafts } from "../ThankYouDrafts";
import { useAckBacklog } from "./ackBacklog";
import { ThankClock } from "./ThankClock";
import { useLetterChoice, LetterBox, LetterChoiceLine, LETTER_GONE } from "../inputs/letterChoice";

// The gifts nobody has thanked, older than the org's own N days. Pick them,
// print one letter per donor (window-envelope address block), print labels,
// then mark them sent. Printing changes nothing; marking is its own press,
// because a printed letter still in the tray has not been sent.
export function AcknowledgmentsView({ isReadOnly, roTip, onNavigate }) {
  const { data, setData, sel, setSel } = useAckBacklog();   // HONEST-6 item 2: re-read on I sent it and Undo (fundraising/ackBacklog.js)
  const [preview, setPreview] = useState(null);
  const letters = useLetterChoice();   // FIX-238: the box, Preview and the PDF read one choice
  const [msg, setMsg] = useState("");
  const [unprinted, setUnprinted] = useState(0);   // FIX-236: letters that weren't printed, whose gifts were unticked
  const [busy, setBusy] = useState(false);
  // FIX-71: after a change made elsewhere the list re-reads and keeps who she had ticked or unticked
  const reread = () => apiFetch("/acknowledgments/backlog").then(r => {
    const had = new Set(((data && data.gifts) || []).map(g => g.id));
    setData(r); setSel(s => new Set((r.gifts || []).filter(g => (had.has(g.id) ? s.has(g.id) : g.hasAddress && !g.deceased && !g.doNotContact)).map(g => g.id)));
  }).catch(() => {});
  const load = () => {
    apiFetch("/acknowledgments/backlog").then(r => { setData(r); setSel(new Set((r.gifts || []).filter(g => g.hasAddress && !g.deceased && !g.doNotContact).map(g => g.id))); })
      .catch(e => setMsg(errorMessage(e, "Could not load the gifts waiting for a thank-you.")));
    letters.reload();
  };
  useEffect(() => { load(); }, []);
  useLive("fundraising.acknowledgments", ["gift", "person", "draft"], reread);
  const ids = [...sel];
  // FIX-238: a preview belongs to the letter and the gifts it was asked for. Change either and it goes, and an answer
  // that lands after the change is dropped.
  const choiceOf = list => [letters.id, ...[...list].sort()].join(" ");   // a re-read can put the same gifts in another order
  const askedFor = choiceOf(ids), now = useRef(askedFor);
  now.current = askedFor;
  const settled = useRef(null);
  useEffect(() => { if (askedFor !== settled.current) { setPreview(null); setUnprinted(0); } }, [askedFor]);
  // FIX-236: "Mark as sent" marks what is ticked, so a gift whose letter wasn't printed is unticked. She can tick it again.
  const settle = p => {
    const out = new Set((p.skipped || []).flatMap(s => s.giftIds || [])), left = ids.filter(id => !out.has(id));
    settled.current = choiceOf(left);
    setPreview(p); setUnprinted((p.skipped || []).length); setSel(new Set(left));
  };
  const body = () => JSON.stringify({ giftIds: ids, templateId: letters.id });
  const look = () => apiFetch("/acknowledgments/letters/preview", { method: "POST", body: body() }).then(p => { if (now.current === askedFor) settle(p); });
  const download = async (path, name, labels) => {
    setBusy(true); setMsg("");
    let some = false;
    await downloadFile(null, name, { request: () => apiWriteFile(path, { body: body() })   // FRESH-5: through api.js, so the write announces
      .catch(e => { some = !!e && e.error === "no_letters"; throw letters.gone(e) ? { sentence: LETTER_GONE } : e; }),
      words: (n, r) => {
        const skipped = Number(r.headers.get("X-Letters-Skipped") || 0);
        some = skipped > 0;
        return `Downloaded ${n}, ready to print${labels ? "" : `, written with ${letters.name}`}.${skipped ? ` ${skipped} could not be printed. Check the list below for why.` : ""}`;
      }, say: r => setMsg(r.sentence) });
    if (some && !labels) await look().catch(() => {});   // which ones, and why
    setBusy(false);
  };
  const doPreview = async () => {
    setBusy(true); setMsg("");
    try { await look(); } catch (e) { if (now.current === askedFor) setMsg(letters.gone(e) ? LETTER_GONE : errorMessage(e, "Could not preview the letters.")); }
    setBusy(false);
  };
  const mark = async () => {
    setBusy(true); setMsg("");
    try {
      const r = await apiFetch("/acknowledgments/mark", { method: "POST", body: JSON.stringify({ giftIds: ids, via: "letter" }) });
      setMsg(`${r.marked} marked as thanked by letter.`); setPreview(null); setUnprinted(0); reread();   // FIX-236: what she unticked, or Steward did, stays unticked
    } catch (e) { setMsg(errorMessage(e, "Could not mark them.")); }
    setBusy(false);
  };
  const gifts = data?.gifts || [];
  const toggle = id => setSel(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const btn = (label, onClick, primary, testId, off) => (
    <button onClick={onClick} disabled={busy || off || !ids.length || (isReadOnly && primary)} title={isReadOnly && primary ? roTip : undefined} data-testid={testId}
      style={{ background: primary ? T.gold : T.white, border: primary ? "none" : "1px solid " + T.bg3, borderRadius: 10, padding: "9px 16px",
        color: primary ? T.onBrass : T.ink, fontSize: 13, fontWeight: 700, cursor: busy || off || !ids.length ? "not-allowed" : "pointer", opacity: busy || off || !ids.length ? 0.55 : 1 }}>{label}</button>
  );
  if (!data) return <div style={{ padding: 32, color: T.ink3, fontSize: 13 }}>{msg || "Loading…"}</div>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }} data-testid="ack-view">
      <ThankClock />
      <ThankYouDrafts testid="ack-ty-drafts" onNavigate={onNavigate} skipped={{ isReadOnly, roTip }} />
      <div style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
        <div style={{ fontSize: 13, color: T.ink3, lineHeight: 1.6, maxWidth: 620 }}>{data.sentence}</div>
        <label style={{ fontSize: 12, color: T.ink3, display: "flex", alignItems: "center", gap: 6 }}>
          Days
          <input type="number" min={0} max={365} defaultValue={data.days} data-testid="ack-days" disabled={isReadOnly}
            onBlur={e => { const n = Number(e.target.value); if (Number.isInteger(n) && n !== data.days)
              apiFetch("/acknowledgments/settings", { method: "PUT", body: JSON.stringify({ backlogDays: n }) }).then(reread)
                .catch(err => setMsg(errorMessage(err, "Only an administrator can change this."))); }}
            style={{ width: 60, background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "6px 8px", fontSize: 13, color: T.ink }} />
        </label>
      </div>
      {gifts.length === 0 ? (
        <div style={{ fontSize: 13, color: T.ink }}>Every gift older than {data.days === 1 ? "a day" : `${data.days} days`} {data.beforeSentence ? "since you started with Steward " : ""}has been thanked.{data.beforeSentence ? ` ${data.beforeSentence} See the list above, under From before you used Steward.` : ""}</div>
      ) : (<>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <LetterBox letters={letters} testId="ack-template" onPick={() => setMsg(m => m === LETTER_GONE ? "" : m)} style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "8px 10px", fontSize: 13, color: T.ink }} />
          {btn("Preview", doPreview, false, "ack-preview", !letters.id)}
          {btn("Print letters", () => download("/acknowledgments/letters/pdf", "thank-you-letters.pdf"), false, "ack-print", !letters.id)}
          {btn("Mailing labels", () => download("/acknowledgments/labels/pdf", "mailing-labels.pdf", true), false, "ack-labels")}
          {btn("Mark as sent", mark, true, "ack-mark")}
          <span style={{ fontSize: 12, color: T.ink3 }}>{ids.length} of {gifts.length} chosen</span>
        </div>
        <LetterChoiceLine letters={letters} />
        {msg && <div role="status" style={{ fontSize: 13, color: T.ink }}>{msg}</div>}
        <div style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 12, overflow: "hidden" }}>
          {gifts.map(g => (
            <label key={g.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "10px 14px", borderTop: "1px solid " + T.bg3, fontSize: 13, color: T.ink, cursor: "pointer" }}>
              <input type="checkbox" checked={sel.has(g.id)} onChange={() => toggle(g.id)} style={{ accentColor: T.greenLine }} />
              <span style={{ fontWeight: 700, minWidth: 160 }}>{g.donorId
                ? <RecordLink to={giftHref(g.donorId, g.id)} data-record-link="gift" title={`Open ${g.name}`}>{g.name}</RecordLink>
                : g.name}</span>
              <span style={{ color: T.ink3, minWidth: 90 }}>{displayDate(g.date)}</span>
              <span>{fmtFull(g.amount)}</span>
              {g.fund && <span style={{ color: T.ink3 }}>{g.fund}</span>}
              <span style={{ marginLeft: "auto", color: T.ink3, fontSize: 12 }}>
                {g.deceased ? "Marked deceased: thank the family by hand" : g.doNotContact ? "Marked do not contact, so no letter" : !g.hasAddress ? "No postal address, so no letter" : ""}
              </span>
            </label>
          ))}
        </div>
      </>)}
      {preview && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }} data-testid="ack-preview-list">
          {preview.letters?.length > 0 && <div style={{ fontSize: 13, fontWeight: 700, color: T.ink }} data-testid="ack-written-with">Written with {preview.template.name}</div>}
          {preview.skipped?.length > 0 && (
            <div style={{ fontSize: 13, color: T.ink }}>
              Not printed: {preview.skipped.map(s => `${s.name} (${s.why})`).join("; ")}.
              {unprinted > 0 && <div data-testid="ack-unticked" style={{ marginTop: 4 }}>{unprinted === 1 ? "1 letter wasn't printed, so its gifts aren't ticked." : `${unprinted} letters weren't printed, so their gifts aren't ticked.`}</div>}
            </div>
          )}
          {(preview.letters || []).slice(0, 3).map(l => (
            <pre key={l.donorId} style={{ whiteSpace: "pre-wrap", fontFamily: "Georgia, serif", fontSize: 13, background: T.white, border: "1px solid " + T.bg3, borderRadius: 10, padding: 16, margin: 0, color: T.ink }}>
              {l.address.join("\n") + "\n\n" + l.text}
            </pre>
          ))}
          {(preview.letters || []).length > 3 && <div style={{ fontSize: 12, color: T.ink3 }}>and {preview.letters.length - 3} more in the PDF.</div>}
        </div>
      )}
    </div>
  );
}
