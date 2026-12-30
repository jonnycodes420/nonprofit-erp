// INSIGHTS-1 · WHO TO CALL, WHY, AND EXACTLY WHAT TO SAY.
//
// One card component (InsightCard), used on Home, the first look and the
// profile. Every card is What (the facts, with dates and amounts, and the
// people), Why (one sentence), How (who, when, the channel, what to say, the
// ask and its rule) and what Steward can do, each needing her click. Nothing
// here sends anything: a draft opens the person's profile, a task and a group
// are made by her button. The facts and the words come from the server
// (insights.js); this file draws them.
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch, takeParked } from "../api";
import { useChanged } from "../lib/changes";   // STALE-1
import { T, Modal } from "./shared";   // FLOWS-10 item 8: the shared dialog (above the top bar; Escape closes it)
import { DonorLink } from "./RecordLink";
import { fmtWhole } from "../lib/money";   // HOME-6: whole dollars on Home
import { DriftList } from "./home/DriftList";   // HOME-6
import EventRaised from "./EventRaised";   // HOME-3: the first look's events
import { countLabel } from "../../../shared/countWords.js";
import { displayDate } from "../../../shared/displayDate.js";   // SWEEP-1: a written date, never "2025-12-19"
import { moveSentence } from "../lib/moveSentence";
import { alsoKey } from "../lib/alsoKey";   // TIDY-1: two pledges, two keys
import { orgTodayCivil, orgTodayPlus } from "../lib/orgToday";   // MOPUP-1: pre-filled dates are the org's day
import { retryImport } from "../lib/lazyRetry";   // FIX-83: a dropped file is asked for again, never a crashed page
// ASKS-2: one decision for a group of rows. Loaded only when a review card or a
// group's result is on screen, so Home's first look carries none of it (perf-app).
const ReviewGroups = lazy(() => retryImport(() => import("./ReviewGroups")));
const GroupUndoBarLazy = lazy(() => retryImport(() => import("./ReviewGroups")).then(m => ({ default: m.GroupUndoBar })));
const HandledMoves = lazy(() => retryImport(() => import("./home/HandledMoves")));   // NUMBERS-13 item 4: the moves browser's Reopen
let groupDecided = false;   // a group was decided this session: keep its Undo bar after the card goes
const GroupUndoBar = ({ cards, ...p }) => (groupDecided || (cards || []).some(c => c.kind === "review"))
  ? <Suspense fallback={null}><GroupUndoBarLazy {...p} /></Suspense> : null;
import DateInput from "./inputs/LazyDateInput";   // POLISH-6: the one date box, loaded when shown (Home's first look stays in budget)
import AmountInput from "./inputs/AmountInput";   // FIX-70 item 4: the one money box
import { amountsOk } from "../lib/amountInput";
import { useLiveRev } from "../lib/liveRead";   // FIX-71 item 2
import { saysOwnStep } from "../../../shared/askWords.js";   // MOPUP-1, FIX-159

const SERIF = "var(--font-serif)";
const money = c => {
  const v = Math.abs(Number(c) || 0) / 100;
  return (c < 0 ? "-$" : "$") + (v % 1 ? v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : v.toLocaleString("en-US"));
};
const EYEBROW = { fontSize: 11, fontWeight: 700, color: T.ink3 };
const B1 = { background: T.greenDk, color: T.onFill, border: "none", borderRadius: 9, padding: "9px 14px", fontWeight: 700, fontSize: 13, cursor: "pointer", fontFamily: "inherit" };
const B2 = { background: T.white, color: T.ink, border: "1px solid " + T.bg3, borderRadius: 9, padding: "8px 13px", fontWeight: 700, fontSize: 13, cursor: "pointer", fontFamily: "inherit" };
const LNK = { background: "none", border: "none", padding: 0, color: T.greenText, fontWeight: 700, fontSize: 13, textDecoration: "underline", textUnderlineOffset: 3, cursor: "pointer", fontFamily: "inherit" };
const CARD = { background: T.white, border: "1px solid " + T.hair, borderRadius: 14, padding: "16px 18px", marginBottom: 12 };
const CHIP = { display: "inline-block", fontSize: 11, fontWeight: 700, borderRadius: 99, padding: "2px 9px", marginRight: 6, border: "1px solid " + T.bg3, color: T.ink, background: T.bg };
const STATUS_CHIP = { slipping: { ...CHIP, background: T.gold, borderColor: T.gold, color: T.onBrass }, up: { ...CHIP, background: T.greenDk, borderColor: T.greenDk, color: T.onFill }, steady: CHIP };
const today = () => orgTodayCivil();
const plusDays = k => orgTodayPlus(k);

export function RungChips({ unit }) {
  if (!unit) return null;
  return (
    <span data-testid="ladder-rung">
      <span style={CHIP} title="Where this giver sits on the ladder, from their own giving">{unit.rungLabel}</span>
      <span style={STATUS_CHIP[unit.status] || CHIP}>{unit.statusLabel}</span>
      {unit.planned && <span style={CHIP} title={(unit.plannedWhy || []).join(", ")}>Planned</span>}
    </span>
  );
}

// THE LADDER STRIP: each rung's givers and dollars, and how many are slipping or moving up.
// FIX-59: showCoverage is false where the page above already says the coverage line (the first look)
export function LadderStrip({ data, onNavigate, showCoverage = true }) {
  if (!data || !data.ladder) return null;
  return (
    <section data-testid="ladder-strip" style={{ ...CARD, padding: "14px 16px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 8 }}>
        <div style={EYEBROW}>Your donor ladder</div>
        {showCoverage && <div style={{ fontSize: 12, color: T.ink3 }}>{data.coverage && data.coverage.sentence}</div>}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 10, marginTop: 10 }}>
        {data.ladder.map(l => (
          <div key={l.rung} data-rung={l.rung} title={l.sentence} style={{ background: T.bg, borderRadius: 10, padding: "10px 12px" }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: T.ink }}>{l.label}</div>
            <div style={{ fontFamily: SERIF, fontSize: 22, color: T.ink, lineHeight: 1.2 }}>{l.units.toLocaleString("en-US")}</div>
            <div style={{ fontSize: 12, color: T.ink3 }}>{money(l.cents)} last 12 months</div>
            <div style={{ fontSize: 12, color: T.ink3, marginTop: 2 }}>
              {l.slipping > 0 && <span style={{ color: T.ink, fontWeight: 700, borderBottom: "2px solid " + T.gold }}>{l.slipping} slipping</span>}
              {l.slipping > 0 && l.up > 0 && " · "}
              {l.up > 0 && <span style={{ color: T.greenText, fontWeight: 700 }}>{l.up} moving up</span>}
            </div>
          </div>
        ))}
      </div>
      <p style={{ fontSize: 12, color: T.ink3, margin: "8px 0 0" }}>{data.sentences && data.sentences.ladder} {data.centsSentence} {data.majorLine && data.majorLine.rule}</p>
    </section>
  );
}

function When({ how }) {
  if (!how) return null;
  return (
    <div style={{ fontSize: 13, color: T.ink, lineHeight: 1.55 }}>
      <div><b>Who:</b> {how.who}{how.channel ? ` · ${how.channel}` : ""}{how.when ? ` · ${how.when.words}` : ""}</div>
      {how.say && <div style={{ margin: "6px 0", padding: "8px 10px", background: T.bg, borderRadius: 8, fontStyle: "italic" }}>“{how.say}”</div>}
      {how.ask && <div>{!saysOwnStep(how.ask.words) && <b>Ask: </b>}{how.ask.words} <span style={{ color: T.ink3 }}>({how.ask.rule})</span></div>}
    </div>
  );
}

function OutcomeButtons({ card, items, onChanged, isReadOnly }) {
  const [mode, setMode] = useState(null);
  const [until, setUntil] = useState(plusDays(14));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  if (isReadOnly) return null;
  const send = async (state) => {
    setBusy(true);
    try {
      await apiFetch("/insights/outcome", { method: "POST", body: JSON.stringify({ kind: card.kind, itemKeys: items.map(i => i.key), donorIds: items.flatMap(i => i.ids), state,
        until: state === "snoozed" ? until : undefined, reason: state === "dismissed" ? reason : undefined }) });
      setMode(null);
      onChanged && onChanged();
    } finally { setBusy(false); }
  };
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 10 }}>
      <button type="button" style={B2} disabled={busy} onClick={() => send("done")}>Done</button>
      {mode !== "snooze" ? <button type="button" style={B2} disabled={busy} onClick={() => setMode("snooze")}>Not now</button>
        : <span><DateInput aria-label="Show again on" value={until} min={today()} onChange={e => setUntil(e.target.value)} style={{ fontSize: 13, padding: 6, border: "1px solid " + T.bg3, borderRadius: 8 }} /> <button type="button" style={B1} disabled={busy} onClick={() => send("snoozed")}>Snooze</button></span>}
      {mode !== "dismiss" ? <button type="button" style={B2} disabled={busy} onClick={() => setMode("dismiss")}>Doesn't fit</button>
        : <span><input aria-label="Why it doesn't fit (optional)" placeholder="Why (optional)" value={reason} onChange={e => setReason(e.target.value)} style={{ fontSize: 13, padding: 6, border: "1px solid " + T.bg3, borderRadius: 8 }} /> <button type="button" style={B1} disabled={busy} onClick={() => send("dismissed")}>Set aside</button></span>}
    </div>
  );
}

// What Steward can do, each by her click. Nothing sends.
function Does({ card, items, onNavigate, isReadOnly, onDone }) {
  const [msg, setMsg] = useState("");
  if (isReadOnly || !card.does || !card.does.length) return null;
  const lead = items[0];
  const run = async (d) => {
    setMsg("");
    try {
      if (d.action === "draft" || d.action === "brief") {
        if (lead && lead.lead && onNavigate) onNavigate("donors", { selectDonorId: lead.lead, ...(d.action === "brief" ? { openBrief: true } : { openCompose: true }) });
        return;
      }
      if (d.action === "task") {
        // FLOWS-1 item 9: one open task of this kind per person, however many
        // times this is pressed or however often they appear in the list.
        let n = 0, had = 0;
        const seen = new Set();
        for (const it of items.slice(0, 50)) {
          if (!it.lead || seen.has(it.lead)) continue;
          seen.add(it.lead);
          // ASKS-2: the card's own due day for this person (spread from today,
          // never a day gone); a window's start only when it is not past.
          const from = it.how && it.how.when && it.how.when.from;
          const due = it.taskDue || (from && from > today() ? from : today());
          const r = await apiFetch("/tasks", { method: "POST", body: JSON.stringify({ kindKey: card.title, title: `${card.title}: ${it.name}${it.how && it.how.ask && it.how.ask.words ? ". " + it.how.ask.words : ""}`.slice(0, 240), due, type: "donor", donorId: it.lead, priority: "medium" }) });
          if (r && r.existing) had++; else n++;
        }
        setMsg(`${countLabel(n, "task")} made, each dated for when to reach out.${d.says && n ? ` ${d.says}` : ""}${had ? ` ${countLabel(had, "person", "people")} already had one open, so nothing was added for them.` : ""}`);
        return;
      }
      if (d.action === "group" || d.action === "call_list") {
        const name = `${d.action === "call_list" ? "Call list" : "Group"}: ${card.title} (${displayDate(orgTodayCivil())})`;   // POLISH-14 item 2: the org's day
        const g = await apiFetch("/groups", { method: "POST", body: JSON.stringify({ name, kind: "static", description: card.words && card.words.what }) });
        const r = await apiFetch(`/groups/${g.id}/members`, { method: "POST", body: JSON.stringify({ donorIds: [...new Set(items.flatMap(i => i.ids))] }) });
        setMsg(`Made "${name}". Open it from Groups.${r.erasedSentence ? ` ${r.erasedSentence}` : ""}`);
        onDone && onDone();
      }
    } catch (e) { setMsg(e.message || "That didn't work. Nothing was changed."); }
  };
  return (
    <div style={{ marginTop: 10 }}>
      <div style={EYEBROW}>Steward can</div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
        {card.does.map(d => <button key={d.action} type="button" style={B1} title={d.says || undefined} onClick={() => run(d)}>{d.label}</button>)}
      </div>
      {msg && <div role="status" style={{ fontSize: 13, color: T.ink, marginTop: 6 }}>{msg}</div>}
    </div>
  );
}

const AS_OPTIONS = [["purchase", "A purchase"], ["ticket", "Tickets"], ["reimbursement", "A reimbursement"]];
const suggestedAs = it => /ticket|raffle/i.test(it.reason || "") ? "ticket" : /reimburse|refund/i.test(it.reason || "") ? "reimbursement" : "purchase";
function ReviewRows({ card, onChanged, isReadOnly }) {
  const [undo, setUndo] = useState(null);
  const [err, setErr] = useState("");
  const [as, setAs] = useState({});
  const [partlyOpen, setPartlyOpen] = useState(null);   // the row whose value received is being entered
  const [value, setValue] = useState("");
  // ASKS-2: rows in a group show under it only when she chooses one by one
  const [openGroup, setOpenGroup] = useState(null);
  const grouped = useMemo(() => { const m = new Map(); for (const g of card.groups || []) for (const id of g.giftIds) m.set(id, g.key); return m; }, [card.groups]);
  const rows = card.items.filter(it => !grouped.has(it.giftId) || grouped.get(it.giftId) === openGroup);
  const decide = async (it, decision) => {
    if (!amountsOk(value)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    setErr("");
    if (decision === "partly") {
      // HOME-3: the value received, in dollars, more than $0 and less than the row
      const v = Number(String(value).replace(/[$,\s]/g, ""));
      if (!(v > 0) || Math.round(v * 100) >= it.cents) { setErr(`Enter the value they received: more than $0 and less than ${money(it.cents)}.`); return; }
    }
    try {
      const r = await apiFetch(`/insights/review/${encodeURIComponent(it.giftId)}`, { method: "POST",
        body: JSON.stringify({ decision, as: as[it.giftId] || suggestedAs(it), ...(decision === "partly" ? { value: String(value).replace(/[$,\s]/g, "") } : {}) }) });
      if (decision === "partly") { setPartlyOpen(null); setValue(""); }
      setUndo({ giftId: it.giftId, sentence: r.sentence || (decision === "keep" ? "Kept as a gift." : "") });
      onChanged && onChanged();
    } catch (e) { setErr(e.message || "That didn't work."); }
  };
  const doUndo = async () => {
    await apiFetch(`/insights/review/${encodeURIComponent(undo.giftId)}/undo`, { method: "POST" });
    setUndo(null);
    onChanged && onChanged();
  };
  return (
    <div>
      {undo && <div role="status" style={{ background: T.bg, borderRadius: 8, padding: "8px 10px", fontSize: 13, marginBottom: 8 }}>{undo.sentence} <button type="button" style={LNK} onClick={doUndo}>Undo</button></div>}
      {err && <div role="alert" style={{ fontSize: 13, color: T.ink, borderLeft: "3px solid " + T.gold, paddingLeft: 8, marginBottom: 8 }}>{err}</div>}
      {(card.groups || []).length > 0 && <Suspense fallback={null}><ReviewGroups card={card} onChanged={() => { groupDecided = true; onChanged && onChanged(); }} isReadOnly={isReadOnly} open={openGroup} onOpen={setOpenGroup} styles={{ B1, B2, LNK, money }} /></Suspense>}
      {rows.map(it => (
        <div key={it.key} data-testid="review-row" style={{ borderTop: "1px solid " + T.hair, padding: "10px 0" }}>
          <div style={{ fontSize: 14, color: T.ink }}><b>{money(it.cents)}</b> · {it.name} · {it.date ? displayDate(it.date) : "no date"}</div>
          <div style={{ fontSize: 13, color: T.ink3 }}>“{it.memo}”. {it.reason}.</div>
          {!isReadOnly && <div style={{ display: "flex", gap: 8, marginTop: 6, flexWrap: "wrap", alignItems: "center" }}>
            <button type="button" style={B2} onClick={() => decide(it, "keep")}>Keep as gift</button>
            <select aria-label="What it was" value={as[it.giftId] || suggestedAs(it)} onChange={e => setAs({ ...as, [it.giftId]: e.target.value })}
              style={{ fontSize: 13, padding: "7px 8px", border: "1px solid " + T.bg3, borderRadius: 8, background: T.white, color: T.ink, fontFamily: "inherit" }}>
              {AS_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            {it.partly !== false && partlyOpen !== it.giftId && <button type="button" style={B2} onClick={() => { setPartlyOpen(it.giftId); setValue(""); setErr(""); }}>Partly a gift</button>}
            <button type="button" style={B1} onClick={() => decide(it, "not_gift")}>Not a gift</button>
          </div>}
          {!isReadOnly && it.partly !== false && partlyOpen === it.giftId && (
            <div style={{ display: "flex", gap: 8, marginTop: 6, flexWrap: "wrap", alignItems: "center" }}>
              <label style={{ fontSize: 13, color: T.ink }}>Value they received $
                <AmountInput aria-label="Value they received" autoFocus value={value} onChange={e => setValue(e.target.value)} placeholder="0.00"
                  style={{ width: 96, marginLeft: 4, fontSize: 13, padding: "7px 8px", border: "1px solid " + T.bg3, borderRadius: 8, background: T.white, color: T.ink, fontFamily: "inherit" }} />
              </label>
              <button type="button" style={B1} onClick={() => decide(it, "partly")}>Save: partly a gift</button>
              <button type="button" style={LNK} onClick={() => setPartlyOpen(null)}>Cancel</button>
            </div>
          )}
        </div>
      ))}
      {!isReadOnly && <p style={{ fontSize: 12, color: T.ink3, margin: "6px 0 0" }}>Not a gift keeps the row: it leaves every giving total and stays in Finance as revenue. Partly a gift moves only the value they received (two tickets, a dinner, an item's worth) to Finance; the rest stays a gift, and its receipt says what they received. Raffle tickets are never a gift, not even in part.</p>}
    </div>
  );
}

function FamilyRows({ card, onChanged, onNavigate, isReadOnly }) {
  const decide = async (it, decision) => {
    await apiFetch("/insights/link", { method: "POST", body: JSON.stringify({ networkKey: it.key, decision, leadIds: (it.members || []).map(m => m.lead) }) });
    onChanged && onChanged();
  };
  return card.items.slice(0, 8).map(it => (
    <div key={it.key} data-testid="family-row" style={{ borderTop: "1px solid " + T.hair, padding: "10px 0" }}>
      <div style={{ fontSize: 14, color: T.ink }}>These {(it.members || []).length} records look like one family: {(it.members || []).map((m, i) => (
        <span key={m.lead}>{i ? ", " : ""}<DonorLink id={m.lead} onOpen={() => onNavigate && onNavigate("donors", { selectDonorId: m.lead })} style={LNK}>{m.name}</DonorLink></span>))}.</div>
      <div style={{ fontSize: 13, color: T.ink3 }}>{(it.reasons || []).slice(0, 3).join(". ")}. Together: {money(it.cents)}.</div>
      {!isReadOnly && <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
        <button type="button" style={B1} onClick={() => decide(it, "link")}>Link</button>
        <button type="button" style={B2} onClick={() => decide(it, "not_related")}>Not related</button>
      </div>}
    </div>
  ));
}

// THE ONE CARD.
export function InsightCard({ card, onNavigate, onChanged, isReadOnly, compact }) {
  const [open, setOpen] = useState(false);
  if (!card || !card.items || !card.items.length) return null;
  const special = card.kind === "review" || card.kind === "family";
  return (
    <article data-testid="insight-card" data-kind={card.kind} style={CARD}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <div style={EYEBROW}>{card.rungLabel ? `${card.rungLabel} · ` : ""}{card.title}</div>
        {card.cents > 0 && card.kind !== "pace" && <div style={{ fontSize: 12, color: T.ink3 }}>{money(card.cents)} at stake</div>}
      </div>
      <p style={{ fontFamily: SERIF, fontSize: 19, color: T.ink, margin: "6px 0 4px", lineHeight: 1.3 }}>{card.words.what}</p>
      <p style={{ fontSize: 13, color: T.ink3, margin: "0 0 10px", lineHeight: 1.5 }}><b style={{ color: T.ink }}>Why:</b>{" " + card.words.why}</p>
      {card.kind === "review" ? <ReviewRows card={card} onChanged={onChanged} isReadOnly={isReadOnly} />
        : card.kind === "family" ? <FamilyRows card={card} onChanged={onChanged} onNavigate={onNavigate} isReadOnly={isReadOnly} />
        : card.kind === "pace" ? null
        : <>
          <div style={EYEBROW}>How · {card.items[0].name}</div>
          <When how={card.how} />
          {card.items.length > 1 && (
            <button type="button" style={{ ...LNK, marginTop: 8 }} aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? "Hide the people" : `Show all ${card.items.length} people`}
            </button>
          )}
          {open && (
            <ul data-testid="insight-people" style={{ listStyle: "none", padding: 0, margin: "8px 0 0" }}>
              {card.items.map(it => (
                <li key={it.key} style={{ borderTop: "1px solid " + T.hair, padding: "8px 0", fontSize: 13 }}>
                  <DonorLink id={it.lead} onOpen={() => onNavigate && onNavigate("donors", { selectDonorId: it.lead })} style={LNK}>{it.name}</DonorLink>
                  <span style={{ color: T.ink3 }}> · {it.facts.map(f => `${f[0]} ${f[1]}`).join(" · ")}</span>
                  {it.how && it.how.ask && <div style={{ color: T.ink }}>{it.how.ask.words}{it.how.when ? ` ${it.how.when.words}.` : ""}</div>}
                  {it.sameName && <div data-testid="insight-same-name" style={{ color: T.ink3, fontSize: 12.5 }}>{it.sameName}</div>}
                </li>
              ))}
            </ul>
          )}
          {!compact && <Does card={card} items={card.items} onNavigate={onNavigate} isReadOnly={isReadOnly} onDone={onChanged} />}
          <OutcomeButtons card={card} items={card.items} onChanged={onChanged} isReadOnly={isReadOnly} />
        </>}
      {special && <p style={{ fontSize: 12, color: T.ink3, margin: "8px 0 0" }}>Nothing changes until you choose.</p>}
    </article>
  );
}

// The cards she was shown, posted once per load (a GET never writes).
function useSeen(cards) {
  const key = useMemo(() => (cards || []).map(c => c.kind + c.items.length).join("|"), [cards]);
  useEffect(() => {
    if (!cards || !cards.length) return;
    const items = cards.filter(c => c.kind !== "pace").flatMap(c => c.items.slice(0, 50).map(it => ({ kind: c.kind, itemKey: it.key, donorIds: it.ids })));
    if (items.length) apiFetch("/insights/seen", { method: "POST", body: JSON.stringify({ items }) }).catch(() => {});
  }, [key]);
}

export function useInsights(view, skip) {
  const path = `/insights${view ? "?view=" + view : ""}`;
  // PERF-3: Home's deck read is parked by the boot; drawn from the first frame.
  const [data, setData] = useState(() => (skip ? null : takeParked(path) || null));
  const [err, setErr] = useState("");
  const had = useRef(data != null);
  const [fails, setFails] = useState(0);
  const load = () => apiFetch(path).then(r => { setData(r); setErr(""); setFails(0); }).catch(e => { setErr(e.message || "Couldn't read the cards."); setFails(n => n + 1); });
  // FIX-61 (lag1's red, 17 Dec): one read that failed was the last one unless something changed, and Home's moves stayed
  // blank. It is asked again after 1, 2, 4 and 8 seconds.
  useEffect(() => { if (skip || !fails || fails > 4) return undefined; const t = setTimeout(load, 500 * 2 ** fails); return () => clearTimeout(t); }, [fails, skip]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (had.current) { had.current = false; return; } if (!skip) load(); }, [view, skip]);
  // STALE-1: a gift, a pledge payment or a task made anywhere moves the deck.
  // LAG-1: and the worker's build of it landing (lib/catchUp.js announces "insights").
  useChanged(["gift", "pledge", "task", "insights"], () => { if (!skip) load(); });
  // LAG-1 (W-1108-Donors-02X): an answer the worker is still rebuilding (stale) is
  // read again every second and a half until it is fresh (two minutes at most);
  // until then the deck says "Updating…" instead of its counts.
  const staleTries = useRef(0);
  useEffect(() => {
    // the org's first build ("being prepared") is waited for the same way
    if (!(data && (data.stale || data.preparing || (data.deck && data.deck.preparing)))) { staleTries.current = 0; return undefined; }
    if (skip || staleTries.current >= 80) return undefined;
    const t = setTimeout(() => { staleTries.current += 1; load(); }, 1500);
    return () => clearTimeout(t);
  }, [data, skip]);   // eslint-disable-line react-hooks/exhaustive-deps
  return [data, load, err];
}

// THE FULL LADDER: the ladder, then every card in rank order. Home keeps it
// one click away ("See your ladder"); the deck is what Home leads with.
export function HomeInsights({ onNavigate, isReadOnly, data: given, onChanged, only }) {
  const [own, load, err] = useInsights("", !!given);
  const data = given || own;
  // HOME-4: a panel over Home reads its own cards; an action re-reads them and tells Home's deck.
  const reload = () => { if (!given) load(); if (onChanged) onChanged(); };
  const [look, setLook] = useState(false);
  useSeen(data && data.cards);
  if (err && !given) return null;
  if (!data) return <div style={{ ...CARD, color: T.ink3, fontSize: 13 }}>Reading your donors…</div>;
  const cards = (data.cards || []).filter(c => !only || c.kind === only);
  return (
    <section data-testid="home-insights" style={{ marginBottom: 18 }}>
      {data.preparing && <div role="note" data-testid="insights-preparing" style={{ ...CARD, fontSize: 14, color: T.ink3 }}>{data.sentence}</div>}
      {!only && data.coverage && data.coverage.stale && (
        <div role="note" style={{ ...CARD, borderLeft: "4px solid " + T.gold, fontSize: 14, color: T.ink }}>{data.coverage.sentence}</div>
      )}
      {look && <Modal onClose={() => { setLook(false); reload(); }} width={880} align="top" ariaLabel="What your data says" padding="0"
        dialogStyle={{ background: "transparent", boxShadow: "none" }}>
        <FirstLook onNavigate={(...a) => { setLook(false); onNavigate && onNavigate(...a); }} isReadOnly={isReadOnly} onClose={() => { setLook(false); reload(); }} />
      </Modal>}
      {!only && <LadderStrip data={data} onNavigate={onNavigate} showCoverage={!(data.coverage && data.coverage.stale)} />}
      {!only && <div style={{ margin: "-4px 0 10px" }}><button type="button" style={LNK} onClick={() => setLook(true)}>What your data says</button></div>}
      <GroupUndoBar cards={cards} onChanged={reload} styles={{ LNK }} />
      {cards.map(c => <InsightCard key={c.kind} card={c} onNavigate={onNavigate} onChanged={reload} isReadOnly={isReadOnly} />)}
      <p style={{ fontSize: 12, color: T.ink3 }}>{data.sentences && data.sentences.never}</p>
    </section>
  );
}

// ── HOME-3 · YOUR MOVES ─────────────────────────────────────────────────────
// The ladder as tabs over one card. Each card is one person or organisation
// (GET /insights deck, insights.js buildDeck): the kind, the name, what is
// happening, why it matters, the line to say, who, when and the ask with its
// rule. One button does the card's thing (it makes a task dated for when to
// reach out; nothing sends), and Done, Not now and Doesn't fit are recorded as
// outcomes. Every move in a tab is reachable by the buttons; the arrow keys
// work while the deck has focus, and a phone swipes. All the moves arrive in
// one read, so the next card is already here when she advances.
const DECK_CSS = `
.moves-deck { container-type: inline-size; }
.moves-tabs { display: grid; grid-template-columns: repeat(var(--tiles, 4), minmax(0, 1fr)); gap: 12px; }
.moves-tab { text-align: left; border-radius: 14px; padding: 12px 16px; min-width: 0; min-height: 68px; cursor: pointer; font-family: inherit;
  background: ${T.white}; color: ${T.ink}; border: 1px solid ${T.bg3}; display: flex; flex-direction: column; justify-content: center; gap: 2px; }
.moves-tab > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@container (max-width: 560px) { .moves-tabs { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.moves-tab[aria-selected="true"] { background: ${T.greenDk}; color: ${T.onFill}; border-color: ${T.greenLine}; }
.moves-tab:focus-visible, .moves-deck:focus-visible, .moves-btn:focus-visible { outline: 2px solid ${T.greenLine}; outline-offset: 2px; }
.moves-card { background: ${T.bg}; border-radius: 18px; padding: 28px 30px; display: flex; flex-direction: column; gap: 14px; touch-action: pan-y; }
.moves-card[data-slide="next"] { animation: movesInNext 180ms ease-out; }
.moves-card[data-slide="prev"] { animation: movesInPrev 180ms ease-out; }
@keyframes movesInNext { from { opacity: 0; transform: translateX(28px); } to { opacity: 1; transform: none; } }
@keyframes movesInPrev { from { opacity: 0; transform: translateX(-28px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .moves-card[data-slide] { animation: none; } }
.moves-swipe { display: none; }
.moves-facts { display: flex; gap: 28px; flex-wrap: wrap; font-size: 14.5px; }
.moves-btn { border-radius: 12px; padding: 12px 20px; font-size: 14.5px; font-weight: 700; cursor: pointer; font-family: inherit; min-height: 44px; }
.moves-round { width: 44px; height: 44px; border-radius: 999px; border: 1px solid ${T.bg3}; background: ${T.white}; color: ${T.ink}; font-size: 20px; cursor: pointer; line-height: 1; }
@media (max-width: 640px) {
  .moves-tab { padding: 10px 12px; min-height: 60px; }
  .moves-acts { display: grid !important; grid-template-columns: 1fr 1fr; }
  .moves-acts .moves-spacer { display: none; }
  .moves-swipe { display: inline !important; }
  .moves-nav { grid-column: 1 / -1; display: flex; justify-content: space-between; align-items: center; }
  .moves-card { padding: 20px 18px; border-radius: 16px; }
  .moves-name { font-size: 26px !important; }
}
`;
const BTN_PRIMARY = { background: T.greenDk, color: T.onFill, border: "1px solid " + T.greenDk };
const BTN_QUIET = { background: T.white, color: T.ink, border: "1px solid " + T.bg3 };
const TASK_TITLE = {
  draft: m => `Note to ${m.name}`, calls: m => `Call ${m.name}`, visit: m => `Visit ${m.name}`,
  brief: m => `Visit ${m.name}: the briefing`, coffee: m => `Coffee with ${m.name}`, collect: m => `Collect from ${m.name}`, find: m => `Find a way to reach ${m.name}`,
};
// "between Dec 17, 2026 and Dec 31, 2026" reads "Dec 17 – Dec 31, 2026"
const whenWords = w => {
  const b = /^between (\w+ \d+), (\d{4}) and (\w+ \d+, (\d{4}))$/.exec(w || "");
  if (b) return b[2] === b[4] ? `${b[1]} – ${b[3]}` : `${b[1]}, ${b[2]} – ${b[3]}`;
  return String(w || "").replace(/^between /, "").replace(/ and /, " – ").replace(/^on /, "");
};
const shortDay = d => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

// HOME-4 · under the deck, one row of small even chips, each opening its
// screen and hidden at zero: rows to review, possible families, the ladder,
// and Drift (its people are moves in the deck; the chip opens its list).
const MOVE_CHIP = { display: "inline-flex", alignItems: "center", gap: 6, background: T.white, border: "1px solid " + T.bg3, borderRadius: 999, padding: "7px 14px",
  fontSize: 13, fontWeight: 600, color: T.ink, cursor: "pointer", fontFamily: "inherit", minHeight: 36 };
// FIX-59: Grow's count says its split ("85 second gifts · 112 more"), less
// any move she has finished here.
// SWEEP-1: a person is one move, under their highest, so a tab can say "74
// second gifts" above a card that is "one of 86"; the server counts how many
// of the group lead with another move.
const elsewhere = (t, m) => (m.group && m.group.elsewhere) || 0;
// PERF-2: the moves a tab carries, less those acted on here. Home's first read
// carries a tab's first moves and says how many it carries in all (`carried`).
const plannedLeft = t => t.left.length + Math.max(0, t.count - t.moves.length);
const carriedLeft = (t, gone) => Math.max(0, (t.carried != null ? t.carried : t.moves.length) - t.moves.filter(m => gone.has(m.id)).length);
function tabCountWords(t, gone) {
  const n = t.left.length + Math.max(0, t.count - t.moves.length);
  if (!t.split) return n.toLocaleString("en-US");
  const second = Math.max(0, t.split.secondGifts - t.moves.filter(m => m.kind === "second_gift" && gone.has(m.id)).length);
  return `${second.toLocaleString("en-US")} second ${second === 1 ? "gift" : "gifts"} · ${Math.max(0, n - second).toLocaleString("en-US")} more`;
}
function MoveChips({ deck, anyMoves, setPanel, onDrift }) {
  const n = x => x.toLocaleString("en-US");
  const d = deck.drift || {};
  const chips = [
    deck.review && deck.review.count > 0 && { key: "review", text: `${n(deck.review.count)} ${deck.review.count === 1 ? "row" : "rows"} to review`, title: "Rows that may not be gifts: Keep as gift, Partly a gift or Not a gift.", on: () => setPanel("review") },
    deck.family && deck.family.count > 0 && { key: "family", text: `${n(deck.family.count)} possible ${deck.family.count === 1 ? "family" : "families"}`, title: "Groups of records that look like one family or network. Steward links nothing until you say so.", on: () => setPanel("family") },
    anyMoves && { key: "ladder", text: "Your ladder", title: "Every giving unit on its rung, and every card in rank order.", on: () => setPanel("ladder") },
    onDrift && (d.medium > 0 || d.high > 0) && { key: "drift", text: d.medium > 0 ? `Drift · ${n(d.medium)} early ${d.medium === 1 ? "sign" : "signs"}` : `Drift · ${n(d.high)} past their pattern`,
      title: "Drift watches each donor's own giving rhythm. The people past it are in your moves; this opens the whole list, early signs too.", on: onDrift },
  ].filter(Boolean);
  if (!chips.length) return null;
  return (
    <div data-testid="moves-chips" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      {chips.map(c => <button key={c.key} type="button" data-testid={"moves-chip-" + c.key} title={c.title} style={MOVE_CHIP} onClick={c.on}>{c.text}</button>)}
    </div>
  );
}

// HOME-4 · an org with no donors yet: one friendly card, never empty tabs.
// POLISH-4: while the setup card above offers the import, this card does not
// offer it a third time; it says where the step is.
function NoDonorsCard({ onNavigate, sample, importAbove = false }) {
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setBusy(true);
    try { await apiFetch("/org/load-sample-data", { method: "POST" }); window.location.reload(); } catch { setBusy(false); }
  };
  return (
    <div data-testid="moves-no-donors" style={{ background: T.bg, borderRadius: 18, padding: "26px 28px", display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ fontSize: 17, fontWeight: 300, lineHeight: 1.5, color: T.ink }}>{importAbove ? "Once your donors are in (the step above), Steward shows you who to call first." : "Bring in your donors and Steward will show you who to call first."}</div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        {!importAbove && <button type="button" className="moves-btn" data-testid="moves-import" style={BTN_PRIMARY} onClick={() => onNavigate && onNavigate("donors", { openImport: true })}>Import a spreadsheet</button>}
        {sample && <button type="button" className="moves-btn" data-testid="moves-sample" style={BTN_QUIET} disabled={busy} onClick={load}>{busy ? "Loading sample data…" : "Explore with sample data"}</button>}
      </div>
    </div>
  );
}

export function HomeMoves({ onNavigate, isReadOnly, noDonors = false, sample = false, drift = null, importAbove = false, onSettled = null, reserve = null, onDeckHeight = null, startTab = null }) {
  // HOME-4: the deck alone; the ladder and "See all" panels read the cards when they open.
  // PERF-2: Home's first read carries each tab's first moves (deck.partial);
  // every move is read when she first reaches for the deck (a touch, a hover,
  // the keyboard, Next or a tab), not with Home's first look.
  const [full, setFull] = useState(false);
  const [data, load, err] = useInsights(full ? "deck&moves=all" : "deck");
  const [tab, setTab] = useState(startTab);   // HOME-7: the Planned card opens the deck at Planned
  const [pos, setPos] = useState({});            // tab -> index
  const [gone, setGone] = useState(() => new Set());   // move ids acted on here
  const [slide, setSlide] = useState(null);
  const [mode, setMode] = useState(null);
  const [until, setUntil] = useState(plusDays(14));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [panel, setPanel] = useState(null);      // null | "ladder" | a card kind
  const touch = useRef(null);
  const deck = data && data.deck;
  const rest = () => { if (!full) setFull(true); };
  // posted once per load: the moves she was shown (a GET writes nothing)
  const seenKey = deck ? deck.tabs.map(t => t.key + t.count).join("|") : "";
  useEffect(() => {
    if (!deck) return;
    const items = deck.seen || deck.tabs.flatMap(t => t.moves.slice(0, 50).map(m => ({ kind: m.kind, itemKey: m.itemKey, donorIds: m.ids })));
    if (items.length) apiFetch("/insights/seen", { method: "POST", body: JSON.stringify({ items }) }).catch(() => {});
  }, [seenKey]);
  // INSIGHTS-2: before an org's first Insights are built the deck has no tabs
  // and says so; it reads again until they are in.
  const preparing = !!(deck && deck.preparing);
  useEffect(() => { if (!preparing) return; const t = setTimeout(load, 4000); return () => clearTimeout(t); }, [data]);
  // FEEL-1: Home draws what sits under the deck once the deck has its size
  // (drawn or failed), so a late deck never pushes the Thread down.
  const settled = !!(deck || err);
  useEffect(() => { if (settled && onSettled) onSettled(); }, [settled]);
  // MOPUP-2: the drawn deck's height is what a phone reserves next time (Home passes reserve and onDeckHeight; lib/movesGate.js).
  const deckRef = useRef(null);
  useEffect(() => { if (deck && deckRef.current && onDeckHeight) onDeckHeight(deckRef.current.offsetHeight); }, [!!deck]);
  // FIX-61: a deck already drawn stays; with none, it says so (it drew nothing at all).
  if (err && !deck) return <section aria-label="Your moves" data-testid="home-moves-failed" style={{ ...CARD, color: T.ink, fontSize: 14 }}>Your moves didn't load.{" "}
    <button type="button" onClick={load} style={{ border: 0, background: "none", padding: 0, font: "inherit", color: T.em, textDecoration: "underline", cursor: "pointer" }}>Try again</button></section>;
  // MOPUP-2: on a phone the stand-in is as tall as the deck it becomes (lib/movesGate.js).
  if (!deck) return <section aria-label="Your moves" data-testid="home-moves" style={{ ...CARD, color: T.ink3, fontSize: 14, boxSizing: "border-box", minHeight: reserve || undefined }}>Reading your donors…</section>;

  const live = t => t.moves.filter(m => !gone.has(m.id));
  const tabs = deck.tabs.map(t => ({ ...t, left: live(t) }));
  const cur = tabs.find(t => t.key === (tab || deck.open)) || tabs[0] || { key: null, moves: [], left: [], count: 0 };
  const moves = cur.left;
  const i = Math.min(pos[cur.key] || 0, Math.max(moves.length - 1, 0));
  const m = moves[i] || null;
  const total = moves.length + Math.max(0, cur.count - cur.moves.length);
  const go = step => {
    if (moves.length < 2) return;
    rest();
    // PERF-2: before every move is in, the deck counts the moves the tab carries
    const n = deck.partial ? Math.max(moves.length, carriedLeft(cur, gone)) : moves.length;
    setMode(null); setMsg(null);
    setSlide(step > 0 ? "next" : "prev");
    setPos({ ...pos, [cur.key]: (i + step + n) % n });
  };
  // the move leaves this deck; the next one takes its place
  const advance = () => {
    // SENDS-1: the person's other moves on this deck leave with it, and the next person rises.
    const same = m.lead ? deck.tabs.flatMap(t => t.moves).filter(x => x.lead === m.lead).map(x => x.id) : [];
    setGone(new Set([...gone, m.id, ...same]));
    // FLOWS-5 (Area 1): each card starts with no form open. A return above
    // these lines left them dead, so the snooze form and its date leaked onto
    // the next card after a snooze.
    setSlide("next");
    setPos({ ...pos, [cur.key]: moves.length - 1 > i ? i : 0 });
    setMode(null); setReason(""); setUntil(plusDays(14));
    return [m.id, ...same];
  };
  const outcome = async (state, extra) => {
    await apiFetch("/insights/outcome", { method: "POST", body: JSON.stringify({ kind: m.kind, itemKeys: [m.itemKey], donorIds: m.ids, lead: m.lead || null, state, ...extra }) });
  };
  const act = async (state, extra, said) => {
    if (!m || busy) return;
    setBusy(true); setMsg(null);
    // POLISH-8 (W-1108-Donors-02X): optimistic. The move leaves the deck, and
    // Keep's count drops, the moment Snooze or Done is pressed; if the server
    // refuses, it comes back with the reason.
    const left = advance();
    try { await outcome(state, extra); setMsg(said ? { text: said } : null); }
    catch (e) { setGone(g => { const n = new Set(g); left.forEach(id => n.delete(id)); return n; }); setMsg({ text: e.message || "That didn't work. Nothing was changed.", err: true }); }
    finally { setBusy(false); }
  };
  const doAction = async () => {
    if (!m || busy) return;
    setBusy(true); setMsg(null);
    try {
      const due = m.whenFrom && m.whenFrom > today() ? m.whenFrom : today();
      const notes = [m.what, m.say ? `Say: "${m.say}"` : null, m.ask ? `${saysOwnStep(m.ask.words) ? "" : "Ask: "}${m.ask.words} (${m.ask.rule})` : null, m.why ? `Why: ${m.why}` : null].filter(Boolean).join("\n\n");
      await apiFetch("/tasks", { method: "POST", body: JSON.stringify({ title: TASK_TITLE[m.action.key](m).slice(0, 240), due, type: "donor", donorId: m.lead, priority: "medium", kind: m.action.taskKind, notes }) });
      await outcome("done");
      advance();
      setMsg({ text: `${TASK_TITLE[m.action.key](m)} is on your tasks for ${shortDay(due)}${m.action.key === "draft" ? ", with the note drafted in it" : ""}. Nothing was sent.`, tasks: true });
    } catch (e) { setMsg({ text: e.message || "That didn't work. Nothing was changed.", err: true }); }
    finally { setBusy(false); }
  };
  const onKey = e => {
    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.key === "ArrowRight") { e.preventDefault(); go(1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
  };
  const onTouchStart = e => { const t = e.touches[0]; touch.current = { x: t.clientX, y: t.clientY }; };
  const onTouchEnd = e => {
    const s = touch.current; touch.current = null;
    if (!s) return;
    const t = e.changedTouches[0], dx = t.clientX - s.x, dy = t.clientY - s.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
  };
  const pick = k => { rest(); setTab(k); setMode(null); setMsg(null); setSlide(null); };
  const anyMoves = tabs.some(t => t.count > 0);
  const tiles = tabs.filter(t => t.count > 0 || t.key === cur.key);
  const driftPeople = deck.drift && deck.drift.count > 0;

  return (
    <section ref={deckRef} aria-label="Your moves" data-testid="home-moves" data-stale={data.stale ? "true" : "false"} className="moves-deck" tabIndex={0} onKeyDown={onKey} onPointerEnter={rest} onTouchStart={rest} onFocus={rest}
      style={{ display: "flex", flexDirection: "column", gap: 18, borderRadius: 12 }}>
      <style>{DECK_CSS}</style>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 10 }}>
        <h2 style={{ margin: 0, fontFamily: SERIF, fontSize: 28, fontWeight: 400, color: T.ink }}>Your moves</h2>
        {/* HOME-4: said only above a card that has a note to say */}
        {m && m.say && !noDonors && <div data-testid="moves-never" style={{ fontSize: 13, color: T.ink3 }}>{data.sentences && data.sentences.never}</div>}
      </div>
      {data.coverage && data.coverage.stale && <div role="note" style={{ fontSize: 13.5, color: T.ink, borderLeft: "3px solid " + T.gold, paddingLeft: 10 }}>{data.coverage.sentence}</div>}
      {noDonors && !anyMoves ? <NoDonorsCard onNavigate={onNavigate} sample={sample} importAbove={importAbove} /> : !anyMoves ? (
        <div data-testid="moves-empty" style={{ background: T.bg, borderRadius: 16, padding: "26px 24px", fontSize: 15, color: T.ink, lineHeight: 1.55 }}>
          {preparing ? data.sentence : "No moves yet. Once gifts are in Steward, the people to reach out to, and what to say, show here one at a time."}
        </div>
      ) : <>
        {/* HOME-6: one row of equal tiles (two by two in a narrow column, never
            three and one). Each tile is its name and count, then one figure in
            whole dollars; Grow's split is in its title. */}
        <div role="tablist" aria-label="Your moves by rung" className="moves-tabs" style={{ "--tiles": tiles.length }}>
          {/* HOME-4: a tab with no moves is not drawn (no zeros as headlines) */}
          {tiles.map(t => (
            <button key={t.key} type="button" role="tab" className="moves-tab" data-testid={`moves-tab-${t.key}`} data-count={t.left.length + Math.max(0, t.count - t.moves.length)}
              aria-selected={t.key === cur.key} onClick={() => pick(t.key)} title={t.split ? `${tabCountWords(t, gone)}. ${deck.sentence || ""}` : deck.sentence}>
              {/* LAG-1: while the worker rebuilds the deck, its count is not shown as current */}
              <span style={{ fontSize: 14.5, fontWeight: 700 }}>{t.label} · {data.stale ? <span data-testid="moves-updating">Updating…</span> : (t.left.length + Math.max(0, t.count - t.moves.length)).toLocaleString("en-US")}</span>
              <span className="moves-stake" data-testid="moves-stake" style={{ fontSize: 12.5, opacity: 0.85 }}>
                {/* SWEEP-1: the tab's own total (every move, not the first 150 the deck carries), less what was acted on here */}
                {/* POLISH-4: Planned says its own people, the same count as its label, never the 150 the deck carries */}
                {t.key === "planned" ? `${plannedLeft(t).toLocaleString("en-US")} with a signal` : `${fmtWhole(((t.cents || 0) - t.moves.filter(x => gone.has(x.id)).reduce((n, x) => n + (x.cents || 0), 0)) / 100)} at stake`}</span>
            </button>
          ))}
        </div>
        {m ? (
          <article key={m.id} className="moves-card" data-testid="move-card" data-move={m.id} data-slide={slide || undefined}
            onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} aria-roledescription="move" aria-label={`${m.name}, ${i + 1} of ${total}`}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <div style={{ ...EYEBROW, color: T.brassText }}>{m.label}</div>
              <div data-testid="move-pos" style={{ fontSize: 13, color: T.ink3 }}>{i + 1} of {total}</div>
            </div>
            <h3 className="moves-name" style={{ margin: 0, fontFamily: SERIF, fontSize: 34, fontWeight: 400, lineHeight: 1.12, color: T.ink }}>
              <DonorLink id={m.lead} onOpen={() => onNavigate && onNavigate("donors", { selectDonorId: m.lead })} style={{ color: T.ink, textDecoration: "none" }}>{m.name}</DonorLink>
            </h3>
            <p data-testid="move-what" style={{ margin: 0, fontSize: 16.5, fontWeight: 300, lineHeight: 1.55, color: T.ink }}>{m.what}</p>
            <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.55, color: T.ink3 }}><b style={{ color: T.ink }}>Why:</b>{" " + m.why}</p>
            {m.say && <blockquote style={{ margin: 0, background: T.white, borderRadius: 12, padding: "14px 16px", fontSize: 15.5, lineHeight: 1.55, fontStyle: "italic", color: T.ink }}>“{m.say}”</blockquote>}
            <div className="moves-facts">
              {m.who && <div><span style={{ color: T.ink3 }}>Who</span><br /><b>{m.who}{m.channel ? ` · ${m.channel.toLowerCase()}` : ""}</b></div>}
              {m.when && <div><span style={{ color: T.ink3 }}>When</span><br /><b>{whenWords(m.when)}</b></div>}
              {m.ask && <div style={{ flex: "1 1 260px" }}>{!saysOwnStep(m.ask.words) && <><span style={{ color: T.ink3 }}>Ask</span><br /></>}<b data-testid="move-ask">{m.ask.words}</b><div style={{ fontSize: 12.5, color: T.ink3, marginTop: 2 }}>{m.ask.rule}</div></div>}
            </div>
            {(m.also || []).length > 0 && (
              <div data-testid="move-also" style={{ fontSize: 13.5, color: T.ink3, lineHeight: 1.5 }}>
                {m.also.map((a, ai) => <div key={alsoKey(a, ai)}><b style={{ color: T.ink }}>Also {a.label.toLowerCase()}:</b> {a.line}</div>)}
              </div>
            )}
            {mode === "snooze" && (
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", fontSize: 14 }}>
                <label htmlFor="move-until">Show again on</label>
                <DateInput id="move-until" value={until} min={today()} onChange={e => setUntil(e.target.value)} style={{ fontSize: 14, padding: 8, border: "1px solid " + T.bg3, borderRadius: 10 }} />
                <button type="button" className="moves-btn" style={BTN_PRIMARY} disabled={busy} onClick={() => act("snoozed", { until }, `${m.name} comes back on ${shortDay(until)}.`)}>Snooze</button>
                <button type="button" className="moves-btn" style={BTN_QUIET} onClick={() => setMode(null)}>Cancel</button>
              </div>
            )}
            {mode === "dismiss" && (
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", fontSize: 14 }}>
                <input aria-label="Why it doesn't fit (optional)" placeholder="Why (optional)" value={reason} onChange={e => setReason(e.target.value)} style={{ fontSize: 14, padding: 9, border: "1px solid " + T.bg3, borderRadius: 10, flex: "1 1 200px" }} />
                <button type="button" className="moves-btn" style={BTN_PRIMARY} disabled={busy} onClick={() => act("dismissed", { reason }, `Set aside. ${m.name} won't show here again.`)}>Set aside</button>
                <button type="button" className="moves-btn" style={BTN_QUIET} onClick={() => setMode(null)}>Cancel</button>
              </div>
            )}
            <div className="moves-acts" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginTop: 4 }}>
              {!isReadOnly && <button type="button" className="moves-btn" data-testid="move-action" title={m.action.why || undefined} style={BTN_PRIMARY} disabled={busy} onClick={doAction}>{m.action.label}</button>}
              {!isReadOnly && <button type="button" className="moves-btn" data-testid="move-not-now" style={BTN_QUIET} disabled={busy} onClick={() => setMode(mode === "snooze" ? null : "snooze")}>Not now</button>}
              {!isReadOnly && <button type="button" className="moves-btn" data-testid="move-not-fit" style={BTN_QUIET} disabled={busy} onClick={() => setMode(mode === "dismiss" ? null : "dismiss")}>Doesn't fit</button>}
              {!isReadOnly && <button type="button" data-testid="move-done" style={LNK} disabled={busy} onClick={() => act("done", {}, `Done. ${m.name} is off your moves.`)}>Done</button>}
              <div className="moves-spacer" style={{ flex: 1 }} />
              <div className="moves-nav" style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <button type="button" className="moves-round" data-testid="move-prev" aria-label="Previous move" disabled={moves.length < 2} onClick={() => go(-1)}>‹</button>
                <span className="moves-swipe" style={{ fontSize: 12, color: T.ink3 }}>{moves.length > 1 ? "Swipe for the next move" : ""}</span>
                <button type="button" className="moves-round" data-testid="move-next" aria-label="Next move" disabled={moves.length < 2} onClick={() => go(1)}>›</button>
              </div>
            </div>
            {m.group && m.group.count > 1 && (
              <div style={{ fontSize: 13, color: T.ink3 }}>
                One of {m.group.count} in {m.group.title.toLowerCase()}{elsewhere(cur, m) > 0 ? `; ${elsewhere(cur, m).toLocaleString("en-US")} of them ${elsewhere(cur, m) === 1 ? "is" : "are"} under a bigger move` : ""} · <button type="button" style={LNK} data-testid="move-see-all"
                  onClick={() => (m.group.eventId && onNavigate ? onNavigate("events", { eventId: m.group.eventId }) : setPanel(m.kind))}>See all {m.group.count}</button>
              </div>
            )}
          </article>
        ) : (
          <div data-testid="moves-caught-up" style={{ background: T.bg, borderRadius: 18, padding: "36px 28px", textAlign: "center", fontSize: 16, color: T.ink }}>All caught up on this one.</div>
        )}
        {msg && <div role="status" style={{ fontSize: 13.5, color: T.ink, ...(msg.err ? { borderLeft: "3px solid " + T.gold, paddingLeft: 8 } : {}) }}>
          {msg.text}{msg.tasks && onNavigate && <> <button type="button" style={LNK} onClick={() => onNavigate("tasks")}>Open Tasks</button></>}</div>}
      </>}
      {/* HOME-6: the drifting people as a list (home/DriftList.jsx); its count is the chip's, so the chip gives way to it */}
      {!noDonors && driftPeople && <DriftList drift={deck.drift} onNavigate={onNavigate} onShowAll={rest} loadingAll={full && deck.partial} />}
      {!noDonors && <MoveChips deck={deck} anyMoves={anyMoves} setPanel={setPanel} onDrift={driftPeople ? null : drift} />}
      {!noDonors && <Suspense fallback={null}><HandledMoves isReadOnly={isReadOnly} onNavigate={onNavigate} onReopened={() => { load(); setGone(new Set()); }} /></Suspense>}
      {panel && (
        // FLOWS-10 item 8 (W-1113-Donors-06): its own overlay sat at z-index 60, under the top bar, so
        // Close was covered at every height, and Escape only worked with focus inside. The shared Modal
        // sits above the bar, keeps its Close in a header that does not scroll, and closes on Escape.
        <Modal onClose={() => { setPanel(null); load(); setGone(new Set()); }} width={880} align="top"
          title={panel === "ladder" ? "Your donor ladder" : "Every move of this kind"} dialogStyle={{ background: T.ground || T.bg }}>
          <div data-testid="moves-panel">
            <HomeInsights onChanged={() => { load(); setGone(new Set()); }} onNavigate={(...a) => { setPanel(null); onNavigate && onNavigate(...a); }} isReadOnly={isReadOnly} only={panel === "ladder" ? null : panel} />
          </div>
        </Modal>
      )}
    </section>
  );
}

// THE FIRST LOOK: "What your file says", after an import and on demand from Home.
export function FirstLook({ onNavigate, isReadOnly, onClose }) {
  const [data, load, err] = useInsights("first");
  useSeen(data && data.cards);
  return (
    <section data-testid="first-look" aria-label="What your file says" style={{ background: T.ground || T.bg, borderRadius: 16, padding: "18px 18px 8px", maxWidth: 880, margin: "0 auto" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <h2 style={{ fontFamily: SERIF, fontSize: 26, color: T.ink, margin: 0, fontWeight: 400 }}>What your file says</h2>
        {onClose && <button type="button" style={B2} onClick={onClose}>Go to Home</button>}
      </div>
      {err && <p style={{ fontSize: 14, color: T.ink }}>{err}</p>}
      {!data && !err && <p style={{ fontSize: 14, color: T.ink3 }}>Reading the file…</p>}
      {data && <>
        <p data-testid="first-look-coverage" style={{ fontSize: 14, color: T.ink, margin: "6px 0 12px" }}>{data.coverage.sentence}</p>
        {/* HOME-3: what each recent event raised, the way she says it. */}
        {(data.events || []).length > 0 && <div data-testid="first-look-events" style={{ margin: "0 0 12px" }}>
          {data.events.map(e => <EventRaised key={e.id} e={e} />)}
        </div>}
        <LadderStrip data={data} onNavigate={onNavigate} showCoverage={false} />
        <GroupUndoBar cards={data.cards} onChanged={load} styles={{ LNK }} />
        {data.cards.map(c => <InsightCard key={c.kind} card={c} onNavigate={onNavigate} onChanged={load} isReadOnly={isReadOnly} />)}
        <p style={{ fontSize: 12, color: T.ink3 }}>{data.sentences.never}</p>
      </>}
    </section>
  );
}

// REPORTS: what happened after each kind of card.
const KIND_LABEL = { review: "Rows that may not be gifts", year_end: "Year-end givers due", sponsors: "Sponsors to renew", second_gift: "First gift, no second yet",
  gave_before: "Gave before Steward, once since",  upgraded: "Upgraded on their own", major_slipping: "Major donor slipping", pledges: "Open pledges to collect", planned: "Planned-gift signals", family: "Family or network to link",
  lapsing: "Lapsing donors", thank: "Thank them first", impact_note: "What their first gift did" };
export function WhatWorked() {
  const [d, setD] = useState(null);
  const liveRev = useLiveRev("insights.worked", ["gift", "insights"]);
  useEffect(() => { apiFetch("/insights/worked").then(setD).catch(() => setD(null)); }, [liveRev]);
  if (!d) return null;
  return (
    <section data-testid="what-worked" style={CARD}>
      <div style={EYEBROW}>What worked</div>
      <p style={{ fontSize: 13, color: T.ink3, margin: "4px 0 10px" }}>{d.sentence}</p>
      {!d.rows.length ? <p style={{ fontSize: 14, color: T.ink }}>No suggestions shown yet. They start counting the first time Home shows them.</p> : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead><tr style={{ textAlign: "left", color: T.ink3 }}><th style={{ padding: 6 }}>Suggestion</th><th style={{ padding: 6 }}>Shown</th><th style={{ padding: 6 }}>Done</th><th style={{ padding: 6 }}>Gave within {d.days} days</th><th style={{ padding: 6 }}>Dollars</th></tr></thead>
            <tbody>{d.rows.map(r => (
              <tr key={r.kind} style={{ borderTop: "1px solid " + T.hair }}>
                <td style={{ padding: 6 }}>{KIND_LABEL[r.kind] || r.kind}</td><td style={{ padding: 6 }}>{r.shown}</td><td style={{ padding: 6 }}>{r.acted}</td><td style={{ padding: 6 }}>{r.followed}</td><td style={{ padding: 6 }}>{money(r.cents)}</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// PROFILE-2 · THE NEXT MOVE, AS ONE CARD. A brass eyebrow (the kind of move),
// the move as one plain sentence in the serif, Why in a sentence, the words in
// the person's own voice in a quiet box, then the one emerald button, Done,
// Not now and Doesn't fit, and the ask on the right. No field labels and no
// rung chips: the profile's one tag set is the header's. With no move it is
// one quiet line, so the timeline moves up.
export function ProfileNextMove({ donorId, firstName, isReadOnly, onDraft, aiOn, quietNone = false, onAfter = null, onTask = null, onNote = null }) {
  const [d, setD] = useState(undefined);
  // HONEST-6 item 5: the rail's thank-you step names the gifts this line names (useProfileRail.jsx).
  useEffect(() => { if (onAfter) onAfter(d && !(d.move && d.move.item) ? d.after || null : null); }, [d]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [copied, setCopied] = useState(false);
  const load = () => apiFetch(`/insights/donor/${encodeURIComponent(donorId)}`).then(setD).catch(() => setD(null));
  useEffect(() => { if (donorId) { setD(undefined); load(); } }, [donorId]);
  // PLEDGES-2 (W-1107-Finance-20X): a payment, write-off or delete re-reads the move, and an
  // answer the worker is still rebuilding (stale) is read again shortly, at most three times.
  const staleTries = useRef(0);
  useChanged(["gift", "pledge", "insights"], () => { staleTries.current = 0; if (donorId) load(); });   // LAG-1: and the worker's build landing
  useEffect(() => {
    if (!(d && d.stale) || staleTries.current >= 3) return undefined;
    const t = setTimeout(() => { staleTries.current += 1; load(); }, 2500);
    return () => clearTimeout(t);
  }, [d]);
  if (d === undefined) return <div data-testid="dp-next-move-loading" style={{ height: 22 }} />;
  // INSIGHTS-2: the org's first Insights are still being built on the worker.
  if (d && d.preparing) return <div data-testid="dp-next-move-preparing" style={{ fontSize: 14, color: T.ink3, padding: "2px 0" }}>{d.sentence}</div>;
  const m = d && d.move;
  if (!m || !m.item) {
    // PROFILE-3: a person with nothing logged gets the start card instead of this line.
    if (quietNone) return null;
    // THANKS-1 item 4: the step the rules still give (thank the newest gift), or why nothing is due.
    const after = d && d.after;   // the words come from the server (server/insights/afterMove.js)
    // ONE-MOVE-1 item 2: a household member's gift is named as theirs (the words are the server's, nextMoveOf.js)
    const hh = after && after.household;
    if (after && after.thank) return <div data-testid="dp-next-move-thank" style={{ padding: "2px 0" }}>
      <div style={{ fontSize: 15, color: T.ink, fontWeight: 700 }}>{hh ? hh.line : `Next: thank ${firstName || "them"} for ${after.thankWords || `the ${after.amount} gift on ${after.day}`}.`}</div>
      {hh && <div data-testid="dp-next-move-household" style={{ fontSize: 12.5, color: T.ink3 }}>{hh.note}</div>}
      <div data-testid="dp-next-move-none-why" style={{ fontSize: 13, color: T.ink3, lineHeight: 1.5 }}>{after.why}</div></div>;
    // FIX-73 item 2: someone marked do not contact is offered a task or a note, never a drafted send
    if (after && after.doNotContact) return <div data-testid="dp-next-move-do-not-contact" style={{ padding: "2px 0" }}>
      <div data-testid="dp-next-move-none-why" style={{ fontSize: 14, color: T.ink, lineHeight: 1.5 }}>{after.why}</div>
      {!isReadOnly && <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
        {[[onNote, "Add a note", "dp-dnc-note"], [onTask, "Add a task", "dp-dnc-task"]].filter(x => x[0]).map(([act, label, id]) => <button key={id} type="button" data-testid={id} onClick={act}
          style={{ background: T.white, border: "1px solid " + T.ink, borderRadius: 8, padding: "7px 13px", fontSize: 13, fontWeight: 700, color: T.ink, cursor: "pointer", fontFamily: "inherit" }}>{label}</button>)}</div>}</div>;
    return <div style={{ padding: "2px 0" }}><div data-testid="dp-next-move-none" style={{ fontSize: 14, color: T.ink3 }}>
      {firstName ? `Nothing due for ${firstName} right now.` : "Nothing due right now."}</div>
      {after && <div data-testid="dp-next-move-none-why" style={{ fontSize: 13, color: T.ink3, lineHeight: 1.5 }}>{after.why}</div>}</div>;
  }
  const how = m.item.how || {};
  const sentence = moveSentence(how, firstName, m.title);
  const copy = () => { try { navigator.clipboard.writeText(how.say || ""); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* clipboard refused */ } };
  return (
    <section data-testid="profile-next-move" style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 14, padding: "18px 22px", display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ fontSize: 10.5, fontWeight: 800, color: T.brassText }}>{m.household ? "Household move" : "Next move"} · {m.title}</div>
      {m.household && <div data-testid="dp-next-move-household" style={{ fontSize: 12.5, color: T.ink3 }}>{m.household.sentence}</div>}
      <div data-testid="dp-next-move-sentence" style={{ fontFamily: "var(--font-serif)", fontSize: 21, lineHeight: 1.3, color: T.ink }}>{sentence}</div>
      {m.why && <div data-testid="dp-next-move-why" style={{ fontSize: 13.5, color: T.ink, lineHeight: 1.5 }}><b>Why:</b>{" " + m.why}</div>}
      {how.say && <div data-testid="dp-next-move-draft" style={{ background: T.bg, borderRadius: 10, padding: "10px 14px", fontSize: 14, lineHeight: 1.55, color: T.ink }}>“{how.say}”</div>}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {!isReadOnly && (aiOn && onDraft
            ? <button type="button" data-testid="dp-next-move-draft-btn" onClick={onDraft} style={{ background: T.greenDk, color: T.onFill, border: "none", borderRadius: 9, padding: "9px 16px", fontSize: 13.5, fontWeight: 700, cursor: "pointer", minHeight: 40 }}>Draft the note</button>
            : how.say ? <button type="button" data-testid="dp-next-move-copy" onClick={copy} style={{ background: T.greenDk, color: T.onFill, border: "none", borderRadius: 9, padding: "9px 16px", fontSize: 13.5, fontWeight: 700, cursor: "pointer", minHeight: 40 }}>{copied ? "Copied" : "Copy the words"}</button> : null)}
          <OutcomeButtons card={{ kind: m.kind }} items={[m.item]} onChanged={load} isReadOnly={isReadOnly} />
        </div>
        {/* FLOWS-10 item 3: while the worker rebuilds after a change (stale), the ask says so; it never shows
            the $150 from before the gift was deleted as current. */}
        {how.ask && (d.stale ? <div data-testid="dp-next-move-ask-updating" style={{ fontSize: 13.5, color: T.ink3 }}>Updating the ask…</div>
          : <div data-testid="dp-next-move-ask" style={{ fontSize: 13.5, color: T.ink, fontWeight: 700 }} title={how.ask.rule}>{saysOwnStep(how.ask.words) ? how.ask.words : `Ask: ${how.ask.words}`}</div>)}
      </div>
    </section>
  );
}
