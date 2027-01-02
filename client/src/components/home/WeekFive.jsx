// home/WeekFive.jsx · HOME-7 item 1. THIS WEEK'S FIVE.
//
// Under the greeting, one card: five people for the week, ranked by what is at
// stake (server/insights/weekFive.js chooses them and keeps them all week). The
// first open row is opened: name, its group, the figure, the reason, the draft
// and Add to calls (the one emerald button), Not now and Doesn't fit. The rest
// are one line each with Open. Done moves a person to the done strip; Not now
// and Doesn't fit bring in the next in rank. Under the card, how many more
// people have a next move, and See all opens the four-tab deck (`Deck`, the
// moves deck, kept whole as its own view). Nothing here sends.
import { Figure } from "../Figure";   // HONEST-6 item 5
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { retryImport } from "../../lib/lazyRetry";
import { apiFetch, apiWriteQuiet, takeParked } from "../../api";
import { orgTodayCivil } from "../../lib/orgToday";
import { T, alpha } from "../shared";
import { HelpLine } from "../HelpLine";
import { DonorLink } from "../RecordLink";
import { offerUndo, dismissUndo } from "../EditHistory";   // NUMBERS-13 item 4: Done and Not now can be taken back
import { useLive } from "../../lib/liveRead";   // FIX-67 item 3: a Reopen or Undo anywhere puts the person back here, no reload

const SERIF = "var(--font-serif)";
const B1 = { background: T.greenDk, color: T.onFill, border: "1px solid " + T.greenDk, borderRadius: 8, padding: "10px 16px", fontWeight: 700, fontSize: 14, cursor: "pointer", fontFamily: "inherit", minHeight: 44 };
const B2 = { background: T.white, color: T.ink, border: "1px solid " + T.bg3, borderRadius: 8, padding: "10px 16px", fontWeight: 600, fontSize: 14, cursor: "pointer", fontFamily: "inherit", minHeight: 44 };
const LNK = { background: "none", border: "none", padding: 0, color: T.greenText, fontWeight: 700, fontSize: 14, cursor: "pointer", fontFamily: "inherit", textDecoration: "underline", textUnderlineOffset: 3 };
const NAME = { background: "none", border: "none", padding: 0, fontFamily: "inherit", color: T.ink, fontWeight: 700, cursor: "pointer", textAlign: "left" };
const PILL = { display: "inline-block", fontSize: 12, fontWeight: 600, color: T.ink2, background: T.bg, borderRadius: 999, padding: "2px 9px", whiteSpace: "nowrap" };
const RANK = { flex: "0 0 28px", height: 28, borderRadius: 999, border: "1px solid " + T.bg3, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, fontWeight: 600, color: T.ink2 };
const ROW = { display: "flex", gap: 16, alignItems: "flex-start", padding: "16px 20px", borderTop: "1px solid " + T.hair };
const shortDay = d => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export function WeekFive({ Deck, onNavigate, isReadOnly, noDonors, sample, importAbove, onSettled, onData, deckProps = {} }) {
  const [data, setData] = useState(() => { const p = takeParked("/home/five"); return p === undefined ? null : p; });
  const [err, setErr] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [deck, setDeck] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("moves") === "all");
  const [deckTab, setDeckTab] = useState(null);
  const take = d => { setData(d); if (onData) onData(d); };
  // The Planned card's See all opens the deck at its tab (home/homeWeek.jsx).
  useEffect(() => { const on = e => { setDeckTab(e.detail || null); setDeck(true); }; window.addEventListener("steward:home-deck", on); return () => window.removeEventListener("steward:home-deck", on); }, []);
  useEffect(() => {
    let alive = true;
    const keep = d => { if (alive) take(d); };
    // HONEST-8 item 6: also when a Done found at read (a gift, a call) left a slot nobody took (`topUp`), so the five stay five.
    const start = d => (d && (d.preview || d.topUp) && !isReadOnly ? apiWriteQuiet("/home/five/start").then(keep).catch(() => {}) : null);
    if (data) { if (onData) onData(data); start(data); }
    else apiFetch("/home/five").then(d => { keep(d); start(d); }).catch(e => { if (alive) setErr(e); });
    return () => { alive = false; };
  }, []);
  // FIX-67 item 3 (Jarvis: "Undo on the toast didn't revert Done; Reopen needed a reload"): the five re-read when a move is
  // marked or reopened anywhere (the moves browser, the toast's Undo after Home redrew, another tab) and when a gift or a
  // call lands (either can make someone done this week). The five's own clicks announce `insights` (changeTopics.cjs).
  useLive("home.five", ["insights", "gift", "note"], () => apiFetch("/home/five").then(take).catch(() => {}));
  // INSIGHTS-2: before an org's first Insights are built, read again until they are in.
  useEffect(() => { if (!data || !data.preparing) return; const t = setTimeout(() => apiFetch("/home/five").then(take).catch(() => {}), 4000); return () => clearTimeout(t); }, [data]);
  const settled = !!(data || err);
  useEffect(() => { if (settled && onSettled) onSettled(); }, [settled]);
  // MOPUP-2's rule for the five: a phone reserves the height the five drew last time (lib/movesGate.js).
  const boxRef = useRef(null), writing = useRef(false);   // writing: Write to them is on its way (FIX-184)
  useEffect(() => { if (data && boxRef.current && deckProps.onDeckHeight) deckProps.onDeckHeight(boxRef.current.offsetHeight); }, [!!data]);

  if (deck && Deck) return (
    <div data-testid="home-five-all" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <button type="button" data-testid="home-five-back" style={{ ...LNK, alignSelf: "flex-start" }} onClick={() => setDeck(false)}>Back to this week's five</button>
      <Deck key={deckTab || "deck"} startTab={deckTab} onNavigate={onNavigate} isReadOnly={isReadOnly} noDonors={noDonors} sample={sample} importAbove={importAbove} {...deckProps} />
    </div>
  );
  if (err) return <section aria-label="This week's five" data-testid="home-five" className="home-card" style={{ fontSize: 14, color: T.ink }}>This week's five could not be read just now. Reload the page to try again.</section>;
  if (!data) return <section aria-label="This week's five" data-testid="home-five" className="home-card" style={{ color: T.ink3, fontSize: 14, minHeight: deckProps.reserve || 120, boxSizing: "border-box" }}>Reading your donors…</section>;
  if (noDonors && !data.open.length && !data.done.length && Deck) return <Deck onNavigate={onNavigate} isReadOnly={isReadOnly} noDonors sample={sample} importAbove={importAbove} {...deckProps} />;

  const open = data.open || [], done = data.done || [];
  const cur = open.find(r => r.id === openId) || open[0] || null;
  const openRow = r => { setOpenId(r.id); setMsg(null); };
  const person = id => onNavigate && onNavigate("donors", { selectDonorId: id });
  // NUMBERS-13 item 4: Reopen puts a Done, Not now or Doesn't fit back (POST /home/five/:id/reopen), then the five is read again.
  const reopen = async id => {
    const y = await apiFetch(`/home/five/${encodeURIComponent(id)}/reopen`, { method: "POST", body: "{}" });
    take(await apiFetch("/home/five")); setOpenId(id); setMsg({ text: y && y.sentence });
    return y;
  };
  const act = async (path, body, said) => {
    if (busy || !cur || !cur.id) return;
    const id = cur.id;
    // FIX-65 item 5: the last press's Undo comes down as this one starts. It stayed up while this Done was on its way,
    // so an Undo pressed then took back the fourth person, not the fifth (the toast still said the fourth).
    dismissUndo();
    setBusy(true); setMsg(null);
    try {
      const d = await apiFetch(`/home/five/${encodeURIComponent(id)}/${path}`, { method: "POST", body: JSON.stringify(body || {}) }); take(d); setOpenId(null); if (said) setMsg({ text: said });
      offerUndo({ message: said || (d && d.undo && d.undo.sentence) || "Done.", undoAction: () => reopen(id) }, "move");   // the standard Undo toast
    }
    catch (e) { setMsg({ text: e.message || "That didn't work. Nothing was changed.", err: true }); }
    finally { setBusy(false); }
  };
  const toCalls = async () => {
    if (busy || !cur || !cur.id) return;
    setBusy(true); setMsg(null);
    try {
      const today = orgTodayCivil();
      const due = cur.whenFrom && cur.whenFrom > today ? cur.whenFrom : today;
      const notes = [cur.what, cur.say ? `Say: "${cur.say}"` : null, cur.ask ? cur.ask.words : null].filter(Boolean).join("\n\n");
      await apiFetch("/tasks", { method: "POST", body: JSON.stringify({ title: `Call ${cur.name}`.slice(0, 240), due, type: "donor", donorId: cur.donorId, priority: "medium", kind: "call", notes }) });
      await apiFetch(`/home/five/${encodeURIComponent(cur.id)}/called`, { method: "POST", body: JSON.stringify({ due }) });
      take({ ...data, open: open.map(r => (r.id === cur.id ? { ...r, calledOn: due } : r)) });
      setMsg({ text: `Call ${cur.name} is on your calls for ${shortDay(due)}. Nothing was sent.`, tasks: true });
    } catch (e) { setMsg({ text: e.message || "That didn't work. Nothing was changed.", err: true }); }
    finally { setBusy(false); }
  };
  // FIX-184: the person's page opens with the draft she is reading, and says "Copied" only when the browser said it was.
  // A browser that never answers is a no after 0.8 s, so the press always goes somewhere.
  const writeTo = async r => {
    if (writing.current) return;
    writing.current = true;
    let copied = false;
    try { copied = await Promise.race([navigator.clipboard.writeText(r.say).then(() => true, () => false), new Promise(done => setTimeout(done, 800, false))]); }
    catch { /* no clipboard in this browser: the window offers Copy the draft */ }
    writing.current = false;
    if (onNavigate) onNavigate("donors", { selectDonorId: r.donorId, draft: { text: r.say, copied } });
  };
  const copySay = r => {
    const done = () => setMsg({ text: "The draft is copied. Nothing was sent." });
    try { navigator.clipboard.writeText(r.say).then(done, () => setMsg({ text: "Your browser didn't allow copying. Select the words and copy them.", err: true })); }
    catch { setMsg({ text: "Your browser didn't allow copying. Select the words and copy them.", err: true }); }
  };
  // HONEST-6 item 5: the stake opens its rows (the open ask, or the year's gifts), from the server's source.
  const fig = r => <span style={{ whiteSpace: "nowrap" }}><b data-testid="five-stake" style={{ fontVariantNumeric: "tabular-nums", color: T.ink }}>{r.stakeSource
    ? <Figure variant="inline" kind="money" whole value={r.stakeCents / 100} label={`${r.name}: ${r.figureWords}`} definition={r.stakeDefinition} source={r.stakeSource} figureKey="home-five-stake" why={false} />
    : r.stakeWords}</b><span style={{ color: T.ink3, fontSize: 13 }}>{" " + r.figureWords}</span></span>;

  return (
    <div ref={boxRef} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <section aria-label="This week's five" data-testid="home-five" data-preview={data.preview ? "1" : undefined} className="home-card" style={{ padding: 0, overflow: "hidden" }}>
        <div style={{ padding: "18px 20px 14px", display: "flex", justifyContent: "space-between", gap: 16, alignItems: "flex-start", flexWrap: "wrap" }}>
          <div style={{ minWidth: 0, flex: "1 1 260px" }}>
            <h2 style={{ margin: 0, fontFamily: SERIF, fontSize: 26, fontWeight: 400, color: T.ink }}>This week's five</h2>
            {/* SCOPE-1 item 5: whose people they are, in the heading (server/insights/weekFive.js whose) */}
            {/* FIX-102 item 5: that line stays; the paragraph under it opens from the "?". */}
            {!data.preparing && data.heading
              ? <HelpLine testid="five-help" about="How the five are picked" style={{ fontSize: 14.5, fontWeight: 600, color: T.ink, marginTop: 4 }} line={<span data-testid="five-heading">{data.heading}</span>}>{`${data.headingSentence ? data.headingSentence + " " : ""}${data.sentence}`}</HelpLine>
              : <div style={{ fontSize: 13, color: T.ink3, marginTop: 4, lineHeight: 1.45 }}>{data.preparing ? "Insights are being prepared. Your five show here once they are in." : data.sentence}</div>}
          </div>
          {!data.preparing && (open.length + done.length) > 0 && (
            <div data-testid="five-progress" style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6 }}>
              <span style={{ fontSize: 13, color: T.ink2 }}>{data.counter || `${open.length} to reach · ${done.length} done this week`}</span>
            </div>
          )}
        </div>
        {!data.preparing && !open.length && !done.length && (
          <div data-testid="five-none" style={{ ...ROW, fontSize: 14.5, color: T.ink }}>No moves yet. Once gifts are in Steward, the people to reach out to show here, five a week.</div>
        )}
        {data.allDone && <div data-testid="five-all-done" style={{ ...ROW, fontSize: 15, color: T.ink }}>That's this week. Next week's five are ready Monday.</div>}
        {open.map((r, i) => {
          const rank = i + 1;
          if (cur && r.id === cur.id) return (
            <article key={r.donorId} data-testid="five-open" data-donor={r.donorId} style={{ ...ROW, background: alpha(T.bg, "66") }}>
              <span style={RANK}>{rank}</span>
              <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "baseline" }}>
                  <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap", minWidth: 0 }}>
                    <DonorLink id={r.donorId} onOpen={() => person(r.donorId)} data-testid="five-name" className="attn-donor-name" style={{ ...NAME, fontFamily: SERIF, fontWeight: 400, fontSize: 24, textDecoration: "none" }}>{r.name}</DonorLink>
                    <span style={PILL}>{r.pill}</span>
                  </div>
                  {fig(r)}
                </div>
                <p data-testid="five-why" style={{ margin: 0, fontSize: 15, fontWeight: 300, lineHeight: 1.55, color: T.ink }}>{r.what}</p>
                {r.say && <blockquote data-testid="five-draft" style={{ margin: 0, background: T.white, border: "1px solid " + T.hair, borderRadius: 8, padding: "12px 14px", fontSize: 14.5, lineHeight: 1.55, fontStyle: "italic", color: T.ink }}>“{r.say}”</blockquote>}
                {/* TRUST-3 item 3: a draft is never shown without a way to use it, preview or not. Copy puts its words on the
                    clipboard; Write to them opens the person with the same words copied, to paste into her own email. */}
                {r.say && <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center" }}>
                  <button type="button" data-testid="five-draft-copy" style={LNK} onClick={() => copySay(r)}>Copy the draft</button>
                  {!isReadOnly && <button type="button" data-testid="five-draft-write" style={LNK} onClick={() => writeTo(r)}>Write to them</button>}
                </div>}
                {(r.also || []).length > 0 && <div data-testid="five-also" style={{ fontSize: 13.5, color: T.ink2, lineHeight: 1.5 }}>
                  Also this week: {r.also.join(" ")}</div>}
                {r.calledOn && <div style={{ fontSize: 13, color: T.ink2 }}>On your calls for {shortDay(r.calledOn)}.</div>}
                {!isReadOnly && !data.preview && (
                  <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                    {!r.calledOn && <button type="button" data-testid="five-calls" style={B1} disabled={busy} onClick={toCalls}>Add to calls</button>}
                    <button type="button" data-testid="five-not-now" style={B2} disabled={busy} onClick={() => act("skip", { why: "not_now" }, `${r.name} is out of this week's five. The next person is in.`)}>Not now</button>
                    <button type="button" data-testid="five-not-fit" style={B2} disabled={busy} onClick={() => act("skip", { why: "not_fit", kind: r.kind, itemKey: r.itemKey }, `Set aside. ${r.name} won't be suggested again.`)}>Doesn't fit</button>
                    <button type="button" data-testid="five-done" style={{ ...LNK, fontWeight: 600 }} disabled={busy} onClick={() => act("done", { kind: r.kind, itemKey: r.itemKey }, `Done. ${r.name} is in this week's done list.`)}>Done</button>
                  </div>
                )}
              </div>
            </article>
          );
          return (
            // HOME-8: a grid (homeGrid.js .five-row): one line on a wide screen; on a phone the name, then the figure and the reason, then Open.
            <div key={r.donorId} data-testid="five-row" data-donor={r.donorId} className="five-row" style={{ ...ROW, display: "grid", gap: undefined, alignItems: undefined }}>
              <span className="five-rank" style={RANK}>{rank}</span>
              <div className="five-name" style={{ display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap", minWidth: 0 }}>
                <DonorLink id={r.donorId} onOpen={() => person(r.donorId)} className="attn-donor-name" style={{ ...NAME, fontSize: 15, textDecoration: "none" }}>{r.name}</DonorLink><span style={PILL}>{r.pill}</span>
              </div>
              <div className="five-what" style={{ fontSize: 13.5, color: T.ink2, minWidth: 0 }}>{r.what}</div>
              <span className="five-fig">{fig(r)}</span>
              <button type="button" className="five-btn" data-testid="five-open-row" style={B2} onClick={() => openRow(r)}>Open</button>
            </div>
          );
        })}
        {done.length > 0 && (
          <div data-testid="five-done-strip" style={{ padding: "14px 20px", borderTop: "1px solid " + T.hair, background: alpha(T.bg, "80") }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: T.ink2, marginBottom: 6 }}>Done this week</div>
            {done.map(r => (
              <div key={r.donorId} style={{ fontSize: 14, color: T.ink, lineHeight: 1.7 }}>
                <span aria-hidden style={{ color: T.greenText }}>✓ </span><DonorLink id={r.donorId} onOpen={() => person(r.donorId)} className="attn-donor-name" style={{ ...NAME, fontWeight: 600, textDecoration: "none" }}>{r.name}</DonorLink> · {r.outcome}
                {r.id && r.state === "done" && !isReadOnly && <> <button type="button" data-testid="five-reopen" style={{ ...LNK, fontWeight: 600, fontSize: 13 }} disabled={busy}
                  onClick={() => { setBusy(true); reopen(r.id).catch(e => setMsg({ text: e.message || "That didn't reopen.", err: true })).finally(() => setBusy(false)); }}>Reopen</button></>}
              </div>
            ))}
          </div>
        )}
        {msg && <div role="status" style={{ padding: "10px 20px", borderTop: "1px solid " + T.hair, fontSize: 13.5, color: T.ink, ...(msg.err ? { borderLeft: "3px solid " + T.gold } : {}) }}>
          {msg.text}{msg.tasks && onNavigate && <> <button type="button" style={LNK} onClick={() => onNavigate("tasks")}>Open Tasks</button></>}</div>}
      </section>
      {!data.preparing && (data.more > 0 || data.restSentence) && Deck && (
        <div data-testid="five-more" style={{ fontSize: 14, color: T.ink2 }}>
          {[data.more > 0 && data.moreSentence, data.restSentence].filter(Boolean).join(" ") + " "}<button type="button" data-testid="five-see-all" style={LNK} onClick={() => setDeck(true)}>See all</button>
        </div>
      )}
    </div>
  );
}

// HOME-7: Home's first look is this file (lib/bootReads.js startHomeCode). The four-tab deck is its
// See all, and its code (Insights.jsx) loads when See all opens, never with Home's first look.
const DeckLater = lazy(() => retryImport(() => import("../Insights")).then(m => ({ default: m.HomeMoves })));
const Deck = p => <Suspense fallback={<div className="home-card" style={{ color: T.ink3, fontSize: 14 }}>Reading your moves…</div>}><DeckLater {...p} /></Suspense>;
export function HomeWeek(p) { return <WeekFive {...p} Deck={Deck} />; }
