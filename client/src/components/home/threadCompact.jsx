// home/threadCompact.jsx · HOME-8 item 1. THE THREAD ON HOME, ONE LINE PER STEP.
//
// Home's Thread tab mounted the full Thread rows (a face, the clause, the
// reason, Mark done, Log a touch too, Calendar and a menu), so five steps
// filled a screen. On Home each step is one line, as the approved mockup draws
// it: the day ("2 days late" in brass, never red; Today; the weekday or date it
// is due), the name (opens the person), the step, and Done. The rows, their
// order and their count are the Thread's own (Dashboard.jsx builds them from
// the one threads read); only the drawing is shorter. The full Thread rows stay
// where the Thread is not on Home. Its own class, not attn-row: attn-row's phone
// rules (shared.jsx) wrap a row into three lines and stretch its button.
import { T } from "../shared";
import { DonorLink } from "../RecordLink";
import { displayName } from "../../../../shared/displayName.js";
import { displayDateShort } from "../../../../shared/displayDate";
import { orgTodayCivil } from "../../lib/orgToday";
import { rowClick } from "../../lib/appUrls";
import { GiftStartActions } from "../GiftStartNote";   // JOURNEYS-5: an unfinished gift reads its note, never a bare Done

const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const noon = d => Date.parse(String(d).slice(0, 10) + "T12:00:00Z");

// The day a step is due, in words: late (with how many days), Today, a weekday this week, else the date.
export function dayWords(t, today) {
  const due = t.nextStep && t.nextStep.due ? String(t.nextStep.due).slice(0, 10) : null;
  if (t.overdue) { const n = Math.max(1, t.overdueDays || 1); return { late: true, words: n === 1 ? "1 day late" : `${n} days late` }; }
  if (t.band === "today" || (due && due === today)) return { words: "Today" };
  if (!due) return { words: "" };
  const days = Math.round((noon(due) - noon(today)) / 86400000);
  return { words: days > 0 && days < 7 ? DAY[new Date(noon(due)).getUTCDay()] : displayDateShort(due, today) };
}

export function threadRowCompact({ finishRow, isReadOnly, onNavigate, openRailDonor, t, onChanged }) {
  const w = dayWords(t, orgTodayCivil());
  // JOURNEYS-5: a gift left unfinished says what happened ("Started a $100 gift on … and didn't finish").
  const line = t.giftStartId && t.lastTouch && t.lastTouch.line ? t.lastTouch.line : (t.nextStep ? t.nextStep.label : "");
  const step = String(line || "").trim().replace(/\.$/, "");
  return (
    <li key={t.id} className="home-thread-row" data-testid="panel-thread-row" data-late={w.late ? "1" : undefined}
      style={{ display: "flex", gap: 12, alignItems: "center", borderBottom: "1px solid " + T.hair, fontSize: 14, minHeight: 48 }}>
      {/* A plain click on the line opens the person in the rail beside the list (BUILD-89); the name opens the profile (HOME-6). */}
      <div className="attn-row-main home-thread-line" onClick={rowClick(`/donors/${t.donorId}`, () => openRailDonor(t.donorId, t.id))}
        style={{ flex: 1, minWidth: 0, display: "flex", gap: 12, alignItems: "baseline", padding: "12px 0", cursor: "pointer" }}>
        <span data-testid="panel-thread-day" style={{ flex: "0 0 76px", fontSize: 13, fontWeight: 600, color: w.late ? T.brassText : T.ink2 }}>{w.words}</span>
        <span style={{ flex: 1, minWidth: 0, color: T.ink2, lineHeight: 1.45 }}>
          <DonorLink id={t.donorId} data-testid="thread-name" className="attn-donor-name" onOpen={() => onNavigate("donors", { selectDonorId: t.donorId })}
            style={{ fontWeight: 700, color: T.ink, textDecoration: "none" }}>{displayName(t.donorName)}</DonorLink>
          {step && <> · {step}</>}
        </span>
      </div>
      {t.giftStartId && <GiftStartActions t={t} isReadOnly={isReadOnly} compact onChanged={onChanged || (() => {})} />}
      {!isReadOnly && !t.giftStartId && <button type="button" data-testid="thread-row-done" onClick={() => finishRow(t)} title="Marks this step done"
        style={{ background: "none", border: "none", padding: "0 6px", minHeight: 44, color: T.ink, fontSize: 14, fontWeight: 600, textDecoration: "underline", textUnderlineOffset: 2, cursor: "pointer", fontFamily: "inherit", flexShrink: 0 }}>Done</button>}
    </li>
  );
}
