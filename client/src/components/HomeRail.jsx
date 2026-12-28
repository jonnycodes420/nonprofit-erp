// HOME-4 · THE RIGHT RAIL, FAST AND CALM. It drew piece by piece after the
// page (each part asked for its own read and drew nothing until it came back),
// and what it drew was three zeros, a long list and a box of explanation.
//
// Now every read the rail needs is asked for at once, in its own bundle beside
// the deck's (lib/homeReads.js RAIL_READS, started with Home). Until they are
// all back the rail draws placeholders in its final shape, so nothing jumps.
// FIX-78: but never for longer than RAIL_WAIT_MS. Then it draws what it has,
// and a card whose read is still out says "Still loading" until it lands.
// Then: Today as one card with no zeros, the calls with the top three, To
// confirm as one line, and the automatic email line as SEND-GATE-2 placed it.
import { useEffect, useRef, useState } from "react";
import { useStickyTop } from "../lib/stickyRail";
import { apiFetch, takeParked } from "../api";
import { useLive, useWhileWriting } from "../lib/liveRead";   // NUMBERS-11 item 1
import { T } from "./shared";
import { SkeletonBar } from "./Skeleton";
import { openCheckSnap } from "./CheckSnap";
import { reloadMailTypes, mailTypesNow } from "../lib/mailTypes";
import { useMorningEmail } from "../lib/morningEmail";   // FLOWS-18: the morning email as it really is

const card = { border: "1px solid " + T.bg3, borderRadius: 14, padding: "12px 14px", background: T.white };
const eyebrow = { fontSize: 12, fontWeight: 700, color: T.ink2, marginBottom: 6 };   // HOME-8: the rail cards' one eyebrow (home/HomeCards.jsx EYEBROW)
const link = { background: "none", border: "none", padding: 0, fontFamily: "inherit", fontSize: 13.5, color: T.greenText, fontWeight: 700, cursor: "pointer", textAlign: "left" };

// FIX-78 item 2: the longest the rail holds its placeholders before it draws what it has.
export const RAIL_WAIT_MS = 4000;
const STILL = "Still loading";
// A rail card whose read hasn't landed yet, drawn after RAIL_WAIT_MS in the card's own place.
export function RailWaiting({ title }) {
  return <div data-testid="home-rail-waiting" aria-busy="true" style={card}><div style={eyebrow}>{title}</div><div style={{ fontSize: 13.5, color: T.ink2 }}>{STILL}</div></div>;
}

// The rail's own reads: the calls, the goal under them, the To confirm count
// and the automatic email line. Each one settles (answer or failure) once, and
// the rail is ready when all of them have.
export function useRailReads() {
  // PERF-3: what the boot has parked is drawn from the first frame (the rail
  // used to draw a second time, a long task after Home's first paint); what
  // it has not is read below as before.
  const [first] = useState(() => ({ cards: takeParked("/home/cards"), calls: takeParked("/home/calls"), goal: takeParked("/home/annual-goal"), owners: takeParked("/home/owners"), clock: takeParked("/thank-yous/clock?only=waiting"), mail: mailTypesNow() }));
  const [calls, setCalls] = useState(first.calls === undefined ? undefined : first.calls || null);
  const [goal, setGoal] = useState(first.goal === undefined ? undefined : first.goal && first.goal.goal ? first.goal.goal : null);
  const [clock, setClock] = useState(first.clock === undefined ? undefined : first.clock || null);
  const [mail, setMail] = useState(first.mail);
  const [owners, setOwners] = useState(first.owners === undefined ? undefined : first.owners || null);   // SWEEP-1
  const [cards, setCards] = useState(first.cards === undefined ? undefined : first.cards || null);   // HOME-7: the panel, the cards and the rail
  // FIX-92 item 4: only the newest read of the cards is kept, so Mark sent then Undo never ends on the count between them.
  const cardsSeq = useRef(0);
  const loadCards = () => { const n = ++cardsSeq.current; return apiFetch("/home/cards").then(r => { if (n === cardsSeq.current) setCards(r || null); }); };
  useEffect(() => {
    let alive = true;
    const loadClock = () => apiFetch("/thank-yous/clock?only=waiting").then(r => { if (alive) setClock(r || null); }).catch(() => { if (alive) setClock(null); });
    if (first.calls === undefined) apiFetch("/home/calls").then(r => { if (alive) setCalls(r || null); }).catch(() => { if (alive) setCalls(null); });
    if (first.goal === undefined) apiFetch("/home/annual-goal").then(r => { if (alive) setGoal(r && r.goal ? r.goal : null); }).catch(() => { if (alive) setGoal(null); });
    if (first.cards === undefined) loadCards().catch(() => { if (alive) setCards(c => (c === undefined ? null : c)); });
    if (first.owners === undefined) apiFetch("/home/owners").then(r => { if (alive) setOwners(r || null); }).catch(() => { if (alive) setOwners(null); });
    if (first.clock === undefined) loadClock();
    if (!first.mail) Promise.resolve(reloadMailTypes()).finally(() => { if (alive) setMail(true); });
    // CHECK-2: a check read from anywhere moves the waiting line at once.
    window.addEventListener("steward:capture-changed", loadClock);
    return () => { alive = false; window.removeEventListener("steward:capture-changed", loadClock); };
  }, []);
  // HOME-7: a write anywhere re-reads the cards (FRESH-4's rule: a read after a write is never older than it).
  useEffect(() => { const on = () => loadCards().catch(() => {}); window.addEventListener("steward:home-cards", on); return () => window.removeEventListener("steward:home-cards", on); }, []);
  // NUMBERS-11 item 1: nothing ever fired "steward:home-cards", so Mark sent on Home left the Thank-yous count and the
  // rail's "gift waiting" as they were. A gift, draft or task change now re-reads the cards and the thank-you clock.
  // The worker's echo of a write this rail just re-read for is skipped: a read after a write is already fresh
  // (FRESH-4's scoresPending), and reading twice took one gift on Home past stale1's request budget.
  const railReadAt = useRef(0);
  useLive("home.finished", ["gift", "draft", "task", "person", "totals", "report"], m => {   // FIX-108: the finished gifts card is one of the cards
    const now = Date.now();
    if (m && m.source === "worker" && now - railReadAt.current < 10000) return;
    railReadAt.current = now;
    loadCards().catch(() => {});
    apiFetch("/thank-yous/clock?only=waiting").then(r => setClock(r || null)).catch(() => {});
  });
  useWhileWriting(!!(cards && cards.thankYous && cards.thankYous.onTheWay > 0), () => loadCards().catch(() => {}));   // FIX-85 item 3
  return { calls, goal, clock, owners, cards, ready: calls !== undefined && goal !== undefined && clock !== undefined && owners !== undefined && cards !== undefined && mail };
}

// SWEEP-1 · nobody owns a donor yet (every import starts that way): her 25
// largest givers become hers in one click, and Undo takes that batch back.
export function OwnersCard({ owners, onNavigate, isAdmin = true }) {
  const [done, setDone] = useState(null);   // { ids, n } once assigned
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const mail = useMorningEmail();   // FLOWS-18
  if (!owners) return null;
  // HOME-8: once owners are chosen the card still says what is true: the givers she owns, or that
  // none are hers yet (an admin can choose on Donors). It hides only when nobody has given.
  const mine = Number(owners.mine) || 0;
  if (!owners.offer && !done) {
    if (!owners.givers || (!mine && !isAdmin)) return null;
    return (
      <div data-testid="home-owners" data-state={mine ? "mine" : "none"} style={card}>
        <div style={eyebrow}>Your givers</div>
        <div style={{ fontSize: 13.5, color: T.ink, lineHeight: 1.5 }}>
          {mine ? `${mine === 1 ? "1 donor is" : `${mine.toLocaleString("en-US")} donors are`} yours, and your five start with them.`
            : "No givers are yours yet. Choose yours on Donors, and your five start with them."}</div>
        {mine > 0 && <div data-testid="home-owners-def" style={{ fontSize: 12, color: T.ink3, marginTop: 3, lineHeight: 1.45 }}>{owners.mineSentence}</div>}
        <button type="button" data-testid="home-owners-donors" style={{ ...link, marginTop: 8 }} onClick={() => onNavigate && onNavigate("donors", mine && owners.userId ? { owner: owners.userId } : undefined)}>{mine ? "Open them on Donors" : "Choose on Donors"}</button>
      </div>
    );
  }
  const go = async () => {
    setBusy(true); setMsg("");
    try { const r = await apiFetch("/home/owners/assign", { method: "POST", body: "{}" }); setDone(r); }
    catch (e) { setMsg(e.message || "That didn't work. Nothing was changed."); }
    finally { setBusy(false); }
  };
  const undo = async () => {
    setBusy(true); setMsg("");
    try { await apiFetch("/home/owners/undo", { method: "POST", body: JSON.stringify({ ids: done.ids }) }); setDone(null); setMsg("Undone. Nobody has an owner again."); }
    catch (e) { setMsg(e.message || "That didn't work. Nothing was changed."); }
    finally { setBusy(false); }
  };
  const n = owners.top;
  return (
    <div data-testid="home-owners" style={card}>
      <div style={eyebrow}>Your givers</div>
      {done ? <>
        <div data-testid="home-owners-done" style={{ fontSize: 13.5, color: T.ink, lineHeight: 1.5 }}>
          Your {done.n === 1 ? "largest giver is" : `${done.n.toLocaleString("en-US")} largest givers are`} yours now. {mail && mail.on ? "Home, the calls and your morning email start with them." : "Home and the calls start with them."}</div>
        <div style={{ display: "flex", gap: 14, marginTop: 8 }}>
          <button type="button" data-testid="home-owners-undo" style={link} disabled={busy} onClick={undo}>Undo</button>
          <button type="button" style={link} onClick={() => onNavigate && onNavigate("donors")}>Choose owners for the rest</button>
        </div>
      </> : <>
        {/* HOME-7: the offer, without the count of everyone nobody owns */}
        <div style={{ fontSize: 13.5, color: T.ink, lineHeight: 1.5 }}>
          Take your {n === 1 ? "largest giver" : `${n.toLocaleString("en-US")} largest givers`} as your own, and your five start with them.</div>
        <button type="button" data-testid="home-owners-assign" style={{ ...link, marginTop: 8 }} disabled={busy} onClick={go}>
          {n === 1 ? "Make them mine" : `Make my top ${n.toLocaleString("en-US")} mine`}</button>
      </>}
      {msg && <div role="status" style={{ fontSize: 12.5, color: T.ink3, marginTop: 6 }}>{msg}</div>}
    </div>
  );
}

// Today: only what is not zero, as short lines with counts. Nothing due is one line.
export function TodayCard({ items, waiting = false }) {   // FIX-78: `waiting`, a count's read is still out
  const live = items.filter(i => typeof i.n === "number" && i.n > 0);
  const late = live.some(i => i.key === "overdue") && !live.some(i => i.key === "due");   // FIX-72: nothing due today, some past due
  return (
    <div data-testid="home-today" style={card}>
      <div data-testid="home-today-label" style={{ ...eyebrow, ...(late ? { color: T.brassText } : {}) }}>{late ? "Overdue" : "Today"}</div>
      {waiting && <div data-testid="home-rail-waiting" aria-busy="true" style={{ fontSize: 13.5, color: T.ink2 }}>{STILL}</div>}
      {live.length === 0
        ? !waiting && <div data-testid="home-today-none" style={{ fontSize: 13.5, color: T.ink2 }}>Nothing due today.</div>
        : <div style={{ fontSize: 13.5, color: T.ink, lineHeight: 1.6 }}>
            {live.map((i, k) => (
              <span key={i.key}>{k > 0 && <span aria-hidden style={{ color: T.ink3 }}> · </span>}
                <button type="button" data-testid={"home-today-" + i.key} onClick={i.onOpen} title={i.definition}
                  style={{ ...link, color: T.ink, fontWeight: 600 }}>{i.n.toLocaleString("en-US")} {i.n === 1 ? i.one : i.many}</button>
              </span>
            ))}
          </div>}
    </div>
  );
}

// To confirm: the count and the action, or, with none waiting, one short line and Snap a check.
export function ToConfirmLine({ clock, onNavigate }) {
  if (!clock) return null;
  const n = Number(clock.waiting) || 0;
  return (
    <div data-testid="home-to-confirm" style={{ ...card, display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap", fontSize: 13.5, color: T.ink }}>
      {n > 0 ? <>
        <span data-testid="home-to-confirm-count">{n.toLocaleString("en-US")} {n === 1 ? "gift" : "gifts"} waiting to confirm</span>
        <span aria-hidden style={{ color: T.ink3 }}>·</span>
        <button type="button" data-testid="home-to-confirm-review" style={link} onClick={() => onNavigate && onNavigate("fundraising", { frSection: "toconfirm" })}>Review</button>
      </> : <>
        <span style={{ color: T.ink2 }}>A check can be read from a photo.</span>
        <button type="button" data-testid="home-snap-check" style={link} onClick={() => openCheckSnap({ camera: true })}>Snap a check</button>
      </>}
    </div>
  );
}

// Placeholders in the rail's final shape: Today, the calls, To confirm, the email line.
export function HomeRailSkeleton() {
  const line = (w, h = 12) => <div style={{ margin: "6px 0" }}><SkeletonBar width={w} height={h} /></div>;
  return (
    <div data-testid="home-rail-loading" aria-busy="true" aria-label="Loading Today" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={card}>{line(44, 9)}{line("70%")}</div>
      <div style={{ padding: "4px 0" }}>{line(120, 18)}{[0, 1, 2].map(i => <div key={i} style={{ padding: "8px 0", borderTop: i ? "1px solid " + T.hair : "none" }}>{line("80%")}{line("45%", 10)}</div>)}</div>
      <div style={card}>{line("75%")}</div>
      {line("90%")}
    </div>
  );
}

// PROFILE-2 Part 1 · the rail stays in view with no scrollbar of its own. HOME-4
// capped it at the window's height with overflow auto, so a tall rail scrolled
// inside the page; now a tall rail scrolls with the page until its foot shows.
export function HomeRailColumn({ children }) {
  const ref = useRef(null);
  const top = useStickyTop(ref, 68);
  return <div className="home-rail"><div ref={ref} className="home-rail-inner" style={{ top }}>{children}</div></div>;
}
