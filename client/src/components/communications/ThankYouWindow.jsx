// client/src/components/communications/ThankYouWindow.jsx · FIX-103. THE THANK-YOU OPENS WHERE SHE IS.
//
// "Read the thank-you" on the message a saved gift shows opens this over the page she is on. The letter and its buttons are
// the thank-you list's own (ThankYouOpen.jsx), read from the list's own route for one draft. I sent it or Not sending this
// closes it, and the shared Undo message follows. App.jsx loads this file only when it is first opened.
import { useEffect, useState } from "react";
import { T, Modal } from "../shared";
import { apiFetch } from "../../api";
import { errorMessage } from "../../lib/domainError";
import { useLiveRead } from "../../lib/liveRead";
import { daysAgo } from "../../lib/orgToday";
import { displayName } from "../../../../shared/displayName.js";
import { giftListWords } from "../../../../shared/draftNote";
import { dayName } from "../../../../shared/savedGiftWords.js";
import SUMS from "../../../../shared/numbers/chosenSums.js";
import { ThankYouNotes, ThankYouOpen, announce, markOpened, markSent, setAside } from "./ThankYouOpen";

// "For $250 given today, to General Operating". The fund only when every gift went to it, the day only when it is one day.
export function givenLine(d) {
  const all = [{ date: d.giftDate, fund_id: d.fundId }, ...(d.alsoGifts || [])], day = String(d.giftDate || "").slice(0, 10);
  const oneDay = day && all.every(g => !g.date || String(g.date).slice(0, 10) === day), n = daysAgo(day);
  const when = !oneDay ? "" : n === 0 ? " given today" : n === 1 ? " given yesterday" : ` given ${dayName(day, n)}`;
  const fund = d.fundName && all.every(g => (g.fund_id || null) === (d.fundId || null)) ? `, to ${d.fundName}` : "";
  return `For ${giftListWords(SUMS.draftCentsList(d))}${when}${fund}`;
}

export default function ThankYouWindow({ draftId, onClose }) {
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const read = useLiveRead("gifts.thank-you-window", ["draft", "gift", "person"], () => apiFetch(`/thank-yous?draft=${encodeURIComponent(draftId)}`), [draftId]);
  const d = read.data && (read.data.drafts || [])[0];
  useEffect(() => { if (d) markOpened(d); }, [d && d.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const act = write => async () => {
    setErr(""); setBusy(true);
    try { await write(d); onClose(); }
    catch (e) { setErr(errorMessage(e, "That could not be saved.")); setBusy(false); }
  };
  const gone = !d && (read.data || read.error) && !busy;
  if (!d && !gone) return null;   // a moment, before the first answer
  const heading = d ? `Thank-you to ${displayName(d.donorName)}` : "Thank-you";
  return (
    <Modal onClose={onClose} width={560} ariaLabel={heading} title={<span style={{ fontSize: 25 }}>{heading}</span>} subtitle={d ? <span data-testid="ty-window-for" style={{ fontSize: 14, color: T.ink }}>{givenLine(d)}</span> : null}>
      <div data-testid="ty-window">
        {d ? <>
          <ThankYouNotes d={d} onChanged={() => { read.reload(); announce(); }} />
          <ThankYouOpen d={d} fit busy={busy} setErr={setErr} onSent={act(markSent)} onNotSending={act(setAside)} />
        </> : <div data-testid="ty-window-gone" style={{ fontSize: 13.5, color: T.ink, lineHeight: 1.5 }}>{read.error ? "Steward could not open this thank-you. Close this and try again." : "This thank-you is no longer waiting to be sent."}</div>}
        {err && <div role="alert" style={{ fontSize: 12.5, color: T.ink, borderLeft: "3px solid " + T.gold, paddingLeft: 8, marginTop: 10 }}>{err}</div>}
      </div>
    </Modal>
  );
}
