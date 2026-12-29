// client/src/components/reports/PrintNames.jsx · FIX-200. NAMES FOR THE ANNUAL REPORT.
//
// The names to print for a year, couples together and anonymous donors never named: what to look at first, the list as it
// prints, and who isn't on it. The server says who is listed and what to ask (server/reports/printNames.js); the levels, the
// copy and their words are shared/printNames.js, so the screen, Copy and the file are one list. Nothing here sends anything,
// and no amount is ever copied. The server sends the first names of each part and how many there are in all; Show more asks for
// the next ones. What Copy puts on the clipboard comes from the server whole, so it never depends on what is on screen.
import { useContext, useEffect, useRef, useState } from "react";
import { apiFetch } from "../../api";
import { T, Modal } from "../shared";
import { Figure, FigureContext } from "../Figure";
import AmountInput, { typedCents } from "../inputs/AmountInput";
import { offerUndo, dismissUndo } from "../EditHistory";
import { useLiveRead } from "../../lib/liveRead";
import { downloadFile } from "../../lib/downloadFile";
import { errorMessage } from "../../lib/domainError";
import { isViewer } from "../../lib/viewOnly";
import { displayDateLong } from "../../../../shared/displayDate";
import { ASK_GROUPS, ANONYMOUS_LINE, placed, withAnonymous, count, nameProblem, readLevels, asShown, openAsFar } from "../../../../shared/printNames.js";

const BTN = { background: T.greenDk, color: T.onFill, border: "none", borderRadius: 8, padding: "10px 18px", fontSize: 13.5, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap" };
const CHIP = { background: T.white, color: T.ink, border: "1px solid " + T.bg3, borderRadius: 8, padding: "8px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap" };
const FIELD = { padding: "9px 11px", borderRadius: 8, border: "1px solid " + T.bg3, background: T.white, color: T.ink, fontSize: 14, boxSizing: "border-box", width: "100%", fontFamily: "var(--font-sans)" };
const PAGE = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 14 };
const LINE = { padding: "12px 0", borderBottom: "1px solid " + T.hair };
const NAME = { background: "none", border: "none", padding: 0, font: "inherit", color: T.ink, textDecoration: "underline", cursor: "pointer" };
const serif = (size, more) => ({ fontFamily: "var(--font-serif)", fontSize: size, color: T.ink, lineHeight: 1.25, ...more });
const names = n => count(n, "name", "names");
const about = r => ({ people: r.people.map(p => p.id), basis: r.basis, told: r.told });
const onFile = r => r.people.map(p => p.name).join(" and ");

export function PrintNames({ year: startYear, yearMode, onYearMode, onOpenPerson }) {
  const [year, setYear] = useState(startYear || null);   // null: the server picks
  const [open, setOpen] = useState(null), [levelsOpen, setLevelsOpen] = useState(false);
  const [anonymousLine, setAnonymousLine] = useState(true), [copied, setCopied] = useState(null), [problem, setProblem] = useState(""), [busy, setBusy] = useState(false);
  const qs = `${year ? `year=${year}&` : ""}yearMode=${yearMode}`;
  const opened = useRef({ of: qs, parts: {} });   // how many names of each part she has opened with Show more: an answer doesn't close them
  const readPart = (y, mode) => async (part, skip) => (await apiFetch(`/reports/annual-names?year=${y}&yearMode=${mode}&part=${encodeURIComponent(part)}&skip=${skip}`)).rows;
  const read = async () => {
    if (opened.current.of !== qs) opened.current = { of: qs, parts: {} };
    const parts = opened.current.parts, fresh = await apiFetch(`/reports/annual-names?${qs}`);
    return openAsFar(fresh, parts, readPart(fresh.year, fresh.yearMode)).catch(() => fresh);
  };
  const { data: d, error, reload } = useLiveRead("reports.print-names", ["gift", "person", "totals", "fund", "report", "org"], read, [qs]);
  const canChange = !isViewer();
  const [more, setMore] = useState({ of: null, rows: [] });   // names asked for since this answer; a fresh answer has read them itself

  // Every answer goes through here: it says what will happen, and offers Undo.
  const answer = async (answers, sentence) => {
    const bad = answers.map(a => (a.off ? "" : nameProblem(a.printAs))).find(Boolean);
    if (bad) { setProblem(bad); return bad; }
    dismissUndo(); setBusy(true); setProblem("");   // FIX-65: a second answer takes the first one's Undo down
    try {
      const { ids, again } = await apiFetch("/reports/annual-names/answer", { method: "POST", body: JSON.stringify({ answers, year: d.year, yearMode: d.yearMode }) });
      await reload();
      if (again) { setProblem(again); return ""; }
      offerUndo({ message: sentence, undoAction: async () => { const u = await apiFetch("/reports/annual-names/undo", { method: "POST", body: JSON.stringify({ ids }) }); await reload(); return u; } }, "printed name");
      return "";
    } catch (e) { const said = errorMessage(e, "That wasn't saved. Try again."); setProblem(said); reload(); return said; }
    finally { setBusy(false); }
  };
  const pickMode = m => { if (m !== yearMode) { setYear(null); setProblem(""); setCopied(null); onYearMode(m); } };
  const seg = on => ({ background: on ? T.inkFill : T.white, color: on ? T.onFill : T.ink, border: "none", padding: "8px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer" });

  const head = <>
    <h1 style={serif(30, { margin: "0 0 6px", fontWeight: 600 })}>Names for the annual report</h1>
    <div style={{ fontSize: 14, color: T.ink2, lineHeight: 1.6, maxWidth: 720 }}>Everybody who gave by name in the year, written the way you'd print them. Amounts never go in the copy.</div>
    <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", margin: "18px 0" }}>
      <div style={{ display: "flex", border: "1px solid " + T.bg3, borderRadius: 8, overflow: "hidden" }}>
        <button type="button" style={seg(yearMode === "calendar")} aria-pressed={yearMode === "calendar"} onClick={() => pickMode("calendar")}>Calendar year</button>
        <button type="button" style={seg(yearMode !== "calendar")} aria-pressed={yearMode !== "calendar"} onClick={() => pickMode("fiscal")}>Fiscal year</button>
      </div>
      {d && <select aria-label="Year" data-testid="pn-year" value={d.year} onChange={e => { setCopied(null); setProblem(""); setYear(Number(e.target.value)); }} style={{ ...FIELD, width: "auto", padding: "8px 12px" }}>
        {!d.years.some(y => y.year === d.year) && <option value={d.year}>{d.label}</option>}
        {d.years.map(y => <option key={y.year} value={y.year}>{y.label}</option>)}
      </select>}
      {d && canChange && <button type="button" style={CHIP} data-testid="pn-levels" onClick={() => setLevelsOpen(true)}>{d.levels.length ? "Change giving levels" : "Add giving levels"}</button>}
    </div>
  </>;
  if (!d) return <div data-testid="print-names" data-state={error ? "failed" : "loading"} style={{ maxWidth: 1080 }}>{head}
    {error ? <div style={{ ...PAGE, padding: "20px 24px" }}>
      <div style={serif(20)}>The names didn't load.</div>
      <div style={{ fontSize: 13.5, color: T.ink2, margin: "6px 0 14px", lineHeight: 1.5 }}>{errorMessage(error, "Steward couldn't read the list just now.")}</div>
      <button type="button" style={BTN} onClick={reload}>Try again</button>
    </div> : <div style={{ fontSize: 13.5, color: T.ink3, padding: "20px 0" }}>Reading the year's names…</div>}
  </div>;

  const extra = more.of === d ? more.rows : [], had = new Set(d.rows.map(r => r.id)), rows = [...d.rows, ...extra.filter(r => !had.has(r.id))];
  const ask = rows.filter(r => r.ask), off = rows.filter(r => r.off), C = d.counts, needs = Object.values(C.ask).reduce((a, b) => a + b, 0);
  const here = placed(rows, d.levels).sections, sections = C.sections.map(s => ({ ...s, rows: (here.find(h => h.fromCents === s.fromCents) || { rows: [] }).rows }));
  const ready = C.ready, sayAnonymous = anonymousLine && d.left.anonymous > 0;
  const text = withAnonymous(d.text, sayAnonymous);
  const showMore = async (part, skip) => {
    setBusy(true); setProblem("");
    try { const got = await readPart(d.year, d.yearMode)(part, skip); opened.current.parts[part] = skip + got.length; setMore(m => ({ of: d, rows: [...(m.of === d ? m.rows : []), ...got] })); }
    catch (e) { setProblem(errorMessage(e, "Those names didn't load. Try again.")); }
    finally { setBusy(false); }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied({ text }); setProblem(""); }
    catch { setCopied(null); setProblem("Couldn't copy. Download the list instead."); }
  };
  const left = (kind, n) => <strong><Figure variant="inline" value={n} label={{ anonymous: "Gave only anonymously", refunded: "Had everything refunded", below: "Gave less than your lowest level" }[kind]} why={false}
    source={{ key: "print-names-left", params: { kind, from: d.from, to: d.to } }} /></strong>;

  return <div data-testid="print-names" data-state="ready" style={{ maxWidth: 1080 }}>
    {head}
    {!d.rows.length ? <div data-testid="pn-empty" style={{ ...PAGE, padding: "20px 24px" }}><div style={serif(22)}>Nobody gave by name in {d.label} yet.</div>
      <div style={{ fontSize: 13.5, color: T.ink2, marginTop: 6 }}>Pick another year, or bring in your gifts.</div></div>
      : <div style={{ ...PAGE, padding: "20px 24px", display: "flex", flexWrap: "wrap", gap: 16, alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ flex: "1 1 320px" }}>
          <div data-testid="pn-ready" style={serif(22)}>{count(ready, "name is", "names are")} ready to print{needs ? `, and ${needs.toLocaleString("en-US")} ${needs === 1 ? "needs" : "need"} a look` : ""}.</div>
          <div style={{ fontSize: 13, color: T.ink3, marginTop: 5, lineHeight: 1.5 }}>{[needs ? "The ones that need a look stay out of the copy until you answer." : "",
            d.running ? `The year isn't over: this counts gifts received through ${displayDateLong(d.today)}.` : ""].filter(Boolean).join(" ")}</div>
          {d.cantTakeAway && ready > 0 && <div data-testid="pn-cant-take" style={{ fontSize: 13, color: T.ink2, marginTop: 5, lineHeight: 1.5 }}>{d.cantTakeAway}</div>}
        </div>
        {!d.cantTakeAway && ready > 0 && <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" data-testid="pn-copy" style={BTN} onClick={copy}>{copied && copied.text === text ? `Copied ${names(ready)}` : `Copy ${names(ready)}`}</button>
          <button type="button" data-testid="pn-download" style={CHIP} onClick={() => downloadFile(`/reports/annual-names.csv?year=${d.year}&yearMode=${d.yearMode}${sayAnonymous ? "&anonymous=1" : ""}`, `names-for-the-annual-report-${d.yearMode === "fiscal" ? "fy" : ""}${d.year}.csv`)}>Download</button>
        </div>}
      </div>}
    {problem && !open && <div role="alert" data-testid="pn-problem" style={{ fontSize: 13.5, fontWeight: 600, color: T.ink, marginTop: 12 }}>{problem}</div>}

    {ask.length > 0 && <section data-testid="pn-ask" style={{ marginTop: 26 }}>
      <h2 style={serif(20, { margin: "0 0 2px", fontWeight: 600 })}>Look at these first</h2>
      <div style={{ fontSize: 13, color: T.ink3, marginBottom: 12 }}>{canChange ? "Answer once. Steward remembers it for next year's report." : "These wait for somebody who can change them."}</div>
      <div style={{ ...PAGE, borderLeft: "4px solid " + T.gold500 }}>
        {ASK_GROUPS.map(g => ({ ...g, total: C.ask[g.kind], rows: ask.filter(r => r.why[0].kind === g.kind) })).filter(g => g.rows.length).map((g, i, all) =>
          <AskGroup key={`${d.year}-${g.kind}`} g={g} last={i === all.length - 1} canChange={canChange} busy={busy} onAnswer={answer} onMore={showMore} />)}
      </div>
    </section>}

    {sections.length > 0 && <section style={{ marginTop: 28 }}>
      <h2 style={serif(20, { margin: "0 0 2px", fontWeight: 600 })}>The list, as it prints</h2>
      <div style={{ fontSize: 13, color: T.ink3, marginBottom: 12 }}>By last name. Choose a name to see their giving{canChange ? " or change how it's printed" : ""}.</div>
      <div data-testid="pn-page" style={{ ...PAGE, padding: "10px clamp(18px, 3vw, 32px) 28px" }}>
        {sections.map(s => <Section key={`${d.year}-${s.name}`} s={s} busy={busy} onOpen={setOpen} onMore={showMore} />)}
        {sayAnonymous && <div style={serif(15, { fontStyle: "italic", marginTop: 24 })}>{ANONYMOUS_LINE}</div>}
      </div>
    </section>}

    <section data-testid="pn-out" style={{ marginTop: 28 }}>
      <h2 style={serif(20, { margin: "0 0 10px", fontWeight: 600 })}>Not on the list</h2>
      <div style={{ ...PAGE, padding: "6px 22px", fontSize: 14, color: T.ink2, lineHeight: 1.55 }}>
        {d.left.anonymous > 0 && <div style={LINE}>{left("anonymous", d.left.anonymous)}<strong> gave only anonymously.</strong> They're never named here. Somebody who also gave by name is listed by those gifts alone.
          {d.rows.length > 0 && <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6, fontSize: 13.5 }}>
            <input type="checkbox" checked={anonymousLine} onChange={e => setAnonymousLine(e.target.checked)} style={{ accentColor: T.greenDk, width: 16, height: 16, flex: "none" }} />End the list with "{ANONYMOUS_LINE}"</label>}</div>}
        {d.left.refunded > 0 && <div style={LINE}>{left("refunded", d.left.refunded)}<strong> had everything refunded.</strong></div>}
        {C.below > 0 && <div style={LINE}>{left("below", C.below)}<strong> gave less than your lowest level.</strong> Lower it to include them.</div>}
        {off.length > 0 && <Off rows={off} total={C.off} busy={busy} onOpen={setOpen} onMore={showMore} />}
        <div style={{ padding: "12px 0" }}>Pledges not paid yet, scheduled gifts, people in the Trash and sample data aren't counted.</div>
      </div>
    </section>
    {open && <OneName r={open} d={d} canChange={canChange} busy={busy} onClose={() => setOpen(null)} onAnswer={answer} onOpenPerson={onOpenPerson} />}
    {levelsOpen && <Levels d={d} start={d.levels} onClose={() => setLevelsOpen(false)} onSaved={() => { setLevelsOpen(false); reload(); }} />}
  </div>;
}

const willPrint = name => `"${name}" will print.`;
const wontPrint = r => `${r.name || onFile(r)} won't print.`;

function AskGroup({ g, last, canChange, busy, onAnswer, onMore }) {
  const [typed, setTyped] = useState({});
  const rows = g.rows, key = r => `${r.id}:${r.basis}`, nameOf = r => typed[key(r)] ?? r.name;
  const some = asShown(rows, g.total);
  const print = list => onAnswer(list.map(r => ({ ...about(r), printAs: nameOf(r).trim() })), list.length === 1 ? willPrint(nameOf(list[0]).trim()) : `${names(list.length)} will print as shown.`);
  return <div data-testid="pn-group" data-kind={g.kind} style={{ padding: "14px 22px 6px", borderBottom: last ? "none" : "1px solid " + T.hair }}>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, minHeight: 34 }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: T.ink2 }}>{g.title}</div>
      {canChange && g.all && rows.length > 1 && <button type="button" style={CHIP} disabled={busy} onClick={() => print(some.rows)}>{some.label}</button>}
    </div>
    {rows.map(r => <div key={key(r)} data-testid="pn-ask-row" style={{ display: "flex", flexWrap: "wrap", gap: "8px 16px", alignItems: "center", padding: "10px 0" }}>
      <div style={{ flex: "1 1 300px", fontSize: 13.5, color: T.ink2, lineHeight: 1.45, overflowWrap: "anywhere" }}>{r.name ? null : <strong style={{ color: T.ink }}>{onFile(r)}. </strong>}{r.why.map(w => w.words).join(" ")}</div>
      {canChange ? <div style={{ display: "flex", gap: 8, flex: "1 1 280px", alignItems: "center", flexWrap: "wrap" }}>
        <input aria-label={`Print ${onFile(r)} as`} placeholder="Type the name to print" value={nameOf(r)} maxLength={200} onChange={e => setTyped(t => ({ ...t, [key(r)]: e.target.value }))} style={{ ...FIELD, flex: "1 1 240px", width: "auto" }} />
        <button type="button" disabled={busy || !nameOf(r).trim()} title={nameOf(r).trim() ? undefined : "Type the name to print first."} style={{ ...CHIP, borderColor: T.greenLine, opacity: nameOf(r).trim() ? 1 : 0.5 }} onClick={() => print([r])}>Print this</button>
        <button type="button" disabled={busy} style={CHIP} onClick={() => onAnswer([{ ...about(r), off: true }], wontPrint(r))}>Don't print</button>
      </div> : <div style={{ flex: "1 1 280px", fontSize: 14, color: T.ink }}>{r.name}</div>}
    </div>)}
    {g.total > rows.length && <button type="button" disabled={busy} style={{ ...CHIP, margin: "6px 0 12px" }} onClick={() => onMore(`ask:${g.kind}`, rows.length)}>Show more ({(g.total - rows.length).toLocaleString("en-US")} left)</button>}
  </div>;
}

function Section({ s, busy, onOpen, onMore }) {
  return <div data-testid="pn-section" style={{ marginTop: 22 }}>
    {s.name && <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 12px", alignItems: "baseline", borderBottom: "1px solid " + T.gold500, paddingBottom: 6, marginBottom: 10 }}>
      <span style={serif(19, { fontWeight: 600, overflowWrap: "anywhere" })}>{s.name}</span><span style={{ fontSize: 12.5, color: T.ink3 }}>{s.range} · {names(s.count)}</span></div>}
    <div style={{ columnWidth: 250, columnGap: 28 }}>
      {s.rows.map(r => <button key={r.id} type="button" data-testid="pn-name" onClick={() => onOpen(r)}
        style={{ display: "block", width: "100%", textAlign: "left", background: "none", border: "none", padding: "5px 0", fontSize: 15, color: T.ink, cursor: "pointer", breakInside: "avoid", overflowWrap: "anywhere", fontFamily: "var(--font-sans)" }}>{r.name}</button>)}
    </div>
    {s.count > s.rows.length && <button type="button" data-testid="pn-more" disabled={busy} style={{ ...CHIP, marginTop: 10 }} onClick={() => onMore(s.part, s.rows.length)}>Show more ({(s.count - s.rows.length).toLocaleString("en-US")} left)</button>}
  </div>;
}

function Off({ rows, total, busy, onOpen, onMore }) {
  return <div data-testid="pn-off" style={LINE}><strong>{total.toLocaleString("en-US")} you chose not to print:</strong>
    {rows.map((r, i) => <span key={r.id}>{i ? ", " : " "}<button type="button" style={NAME} onClick={() => onOpen(r)}>{r.name || onFile(r)}</button></span>)}
    {rows.length < total && <> <button type="button" disabled={busy} style={NAME} onClick={() => onMore("off", rows.length)}>Show more</button></>}</div>;
}

function OneName({ r, d, canChange, busy, onClose, onAnswer, onOpenPerson }) {
  const [v, setV] = useState(r.name), [problem, setProblem] = useState(""), ctx = useContext(FigureContext);
  const send = async (a, sentence) => { const said = await onAnswer([{ ...about(r), ...a }], sentence); if (said) setProblem(said); else onClose(); };
  return <Modal onClose={onClose} width={480} ariaLabel="How this name is printed" dirty={v !== r.name} dialogStyle={{ background: T.bg, borderRadius: 14 }}>
    <FigureContext.Provider value={{ ...ctx, panelZ: 500 }}><form data-testid="pn-one" onSubmit={e => { e.preventDefault(); if (canChange) send({ printAs: v.trim() }, willPrint(v.trim())); }}>
      <div style={serif(22, { fontWeight: 600, overflowWrap: "anywhere" })}>{r.name || onFile(r)}</div>
      <div style={{ fontSize: 14, color: T.ink2, marginTop: 6, lineHeight: 1.6 }}>Gave <Figure variant="inline" kind="money" value={r.cents / 100} label="Given by name in the year" why={false} source={{ key: "print-names-gifts", params: { person: r.id, from: d.from, to: d.to } }} /> by name in {d.label}, in {count(r.gifts, "gift", "gifts")}.
        {r.via.length ? ` It came through ${r.via.join(" and ")}.` : ""}{r.anonToo ? " Anonymous gifts aren't in this amount and don't change the level." : ""}</div>
      {canChange && <><label style={{ display: "block", marginTop: 16 }}><span style={{ fontSize: 13, fontWeight: 700, color: T.ink2 }}>Print as</span>
        <input data-testid="pn-one-name" value={v} maxLength={200} onChange={e => { setV(e.target.value); setProblem(""); }} style={{ ...FIELD, marginTop: 5 }} /></label>
      <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 6, lineHeight: 1.5 }}>For printed lists only, this year and after. Their record, letters and emails don't change.</div></>}
      {problem && <div role="alert" style={{ fontSize: 13, fontWeight: 600, color: T.ink, marginTop: 10 }}>{problem}</div>}
      <div style={{ display: "flex", gap: 8, marginTop: 18, flexWrap: "wrap" }}>
        {canChange && <button type="submit" disabled={busy} style={BTN}>Save</button>}
        {canChange && !r.off && <button type="button" disabled={busy} style={CHIP} onClick={() => send({ off: true }, wontPrint(r))}>Don't print</button>}
        <span style={{ flex: 1 }} />
        {r.people.map(p => <button key={p.id} type="button" style={CHIP} onClick={() => onOpenPerson(p.id)}>{r.people.length > 1 ? `Open ${p.name.split(" ")[0]}` : "Open profile"}</button>)}
      </div>
    </form></FigureContext.Provider>
  </Modal>;
}

const dollars = c => (c % 100 ? (c / 100).toFixed(2) : String(c / 100));
let lineNo = 0;
const line = (name = "", from = "") => ({ key: ++lineNo, name, from });

function Levels({ d, start, onClose, onSaved }) {
  const [L, setL] = useState(() => (start.length ? start.map(l => line(l.name, dollars(l.fromCents))) : [line()]));
  const [problem, setProblem] = useState(""), [busy, setBusy] = useState(false), [touched, setTouched] = useState(false);
  const change = next => { setL(next); setTouched(true); setProblem(""); };
  const set = (key, k, v) => change(L.map(l => (l.key === key ? { ...l, [k]: v } : l)));
  // The counts beside the boxes are of the whole list, placed by what is typed so far.
  const cents = l => (String(l.from).trim() ? typedCents(l.from) : null), whole = L.filter(l => l.name.trim() && cents(l) != null && cents(l) >= 0);
  const typedNow = [...new Set(whole.map(cents))].sort((a, b) => a - b).join(), [asked, setAsked] = useState(typedNow);
  useEffect(() => { const t = setTimeout(() => setAsked(typedNow), 250); return () => clearTimeout(t); }, [typedNow]);
  const { data: counted } = useLiveRead("reports.print-levels", ["gift", "person", "totals", "fund", "report", "org"],
    () => (asked ? apiFetch(`/reports/annual-names/level-counts?year=${d.year}&yearMode=${d.yearMode}&from=${asked}`) : { counts: [] }), [asked, d.year, d.yearMode]);
  const inIt = l => { const c = asked === typedNow && counted && counted.counts.find(x => x.fromCents === cents(l)); return c ? names(c.count) : ""; };
  const save = async e => {
    e.preventDefault();
    const levels = L.map(({ name, from }) => ({ name, from: String(from) })), read = readLevels(levels, typedCents);
    if (read.problem) return setProblem(read.problem);
    setBusy(true);
    try { await apiFetch("/reports/annual-names/levels", { method: "POST", body: JSON.stringify({ levels }) }); onSaved(); }
    catch (err) { setProblem(errorMessage(err, "The levels weren't saved. Try again.")); setBusy(false); }
  };
  return <Modal onClose={onClose} width={560} ariaLabel="Giving levels" dirty={touched} dialogStyle={{ background: T.bg, borderRadius: 14 }}>
    <form data-testid="pn-levels-box" onSubmit={save}>
      <div style={serif(22, { fontWeight: 600 })}>Giving levels</div>
      <div style={{ fontSize: 13.5, color: T.ink2, margin: "5px 0 16px", lineHeight: 1.55 }}>Each name goes in the highest level it reaches. These are for printed lists only. Leave them out for one list by last name.</div>
      {L.map(l => <div key={l.key} data-testid="pn-level" style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8, flexWrap: "wrap" }}>
        <input aria-label="Name of the level" placeholder="Name of the level" value={l.name} maxLength={80} onChange={e => set(l.key, "name", e.target.value)} style={{ ...FIELD, flex: "1 1 180px", width: "auto" }} />
        <span style={{ fontSize: 13, color: T.ink2 }}>from $</span>
        <AmountInput aria-label="Lowest amount" value={l.from} onChange={e => set(l.key, "from", e.target.value)} style={{ ...FIELD, width: 92 }} />
        <span data-testid="pn-level-count" style={{ fontSize: 13, color: T.ink3, width: 70 }}>{whole.includes(l) ? inIt(l) : ""}</span>
        <button type="button" aria-label={`Remove ${l.name || "level"}`} style={{ ...CHIP, padding: "8px 11px" }} onClick={() => change(L.filter(x => x.key !== l.key))}>Remove</button>
      </div>)}
      <button type="button" style={CHIP} onClick={() => change([...L, line()])}>Add a level</button>
      {problem && <div role="alert" data-testid="pn-levels-problem" style={{ fontSize: 13, fontWeight: 600, color: T.ink, marginTop: 12 }}>{problem}</div>}
      <div style={{ display: "flex", gap: 8, marginTop: 20 }}>
        <button type="submit" disabled={busy} style={BTN}>Save</button>
        <button type="button" style={CHIP} onClick={onClose}>Cancel</button>
      </div>
    </form>
  </Modal>;
}
