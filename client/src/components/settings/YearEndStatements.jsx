// settings/YearEndStatements.jsx · YEAREND-1. YEAR-END STATEMENTS, FROM "ARE WE READY" TO "THEY HAVE THEM".
//
// The one button here was "Generate & send": it made a tax paper for everyone and emailed it as it went, and the first
// time anybody saw one was in a donor's inbox. Now, in order: what is missing, with a link to the box it is typed in; a
// real statement for any donor, before any is made; who gets one; the run, which makes them and sends nothing; a review
// (the first ten, who is left out and why, and the total beside the books); then each way out, on its own click.
import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "../../api";
import { downloadFile } from "../../lib/downloadFile";
import { useLive } from "../../lib/liveRead";
import { errorMessage } from "../../lib/domainError";
import { usePeoplePicker } from "../../lib/people";
import { askConfirm } from "../ConfirmDialog";
import { askSendPlan } from "../SendPlanDialog";
import { T, SectionLabel } from "../shared";
import { Figure } from "../Figure";
import { StatementList } from "./StatementList";   // FIX-70: the run's statements, a page at a time
import { StatementLedger } from "./StatementLedger";   // HONEST-16: the year's one sum
import { StatementsOutOfDate } from "./StatementsOutOfDate";   // FIX-202: every one that is out of date, and why
import { fieldList } from "../../../../shared/receiptsReady.js";
import AmountInput from "../inputs/AmountInput";   // FIX-70 item 4: the one money box
import { amountsOk } from "../../lib/amountInput";

const usd = c => { const n = Math.round(Number(c) || 0); return (n < 0 ? "-$" : "$") + (Math.abs(n) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
const num = n => Number(n || 0).toLocaleString("en-US");
const when = t => (t ? new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const civil = d => new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });   // a gift's own day, no time zone
const btn = (kind = "plain", off = false) => ({ font: "inherit", fontSize: 12.5, fontWeight: 700, borderRadius: 8, padding: "8px 14px", cursor: off ? "not-allowed" : "pointer", opacity: off ? 0.6 : 1,
  background: kind === "go" ? T.green : T.white, color: kind === "go" ? T.onFill : T.ink, border: "1px solid " + (kind === "go" ? T.greenLine : T.ink) });
const field = { font: "inherit", fontSize: 13, color: T.ink, background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "7px 10px", boxSizing: "border-box", maxWidth: "100%" };
const line = { display: "flex", justifyContent: "space-between", gap: 12, padding: "6px 0", borderBottom: "1px solid " + T.hair, fontSize: 12.5, flexWrap: "wrap" };
const small = { fontSize: 12.5, color: T.ink2, lineHeight: 1.55 };
const panel = { background: T.bg, borderRadius: 10, padding: "12px 16px", fontSize: 13, color: T.ink };
const link = { font: "inherit", background: "none", border: "none", padding: 0, color: T.greenText, fontWeight: 700, textDecoration: "underline", cursor: "pointer", textAlign: "left" };
const H = ({ children }) => <h4 style={{ margin: "0 0 6px", fontSize: 13.5, fontWeight: 700, color: T.ink }}>{children}</h4>;
const Say = ({ text, testid }) => (text ? <div role="alert" data-testid={testid} style={{ fontSize: 12.5, color: T.ink, background: T.white, borderLeft: "3px solid " + T.gold, padding: "8px 12px", lineHeight: 1.55 }}>{text}</div> : null);
const said = (e, fallback) => (e && (e.sentence || e.message)) || errorMessage(e, fallback);

// What stops a statement, with each box one click away.
// `unsaved` (YEAREND-2): a legal box above that says something else than what is saved, which is what would be printed.
export function MissingFields({ ready, onFill, unsaved = [] }) {
  if (!ready || (ready.ready && !ready.signatureMissing && !unsaved.length)) return null;
  return (
    <div data-testid="year-end-missing" style={{ ...panel, borderLeft: "3px solid " + T.gold }}>
      {unsaved.length > 0 && <div style={{ fontWeight: 700, marginBottom: 4 }}>Save what you changed above, or reload the page to put it back, before you make or send any:</div>}
      {unsaved.map(m => (
        <div key={m.key} data-testid={`year-end-unsaved-${m.key}`} style={{ ...line, borderBottom: "none", padding: "3px 0", justifyContent: "flex-start" }}>
          <button type="button" onClick={() => onFill(m.focus)} style={link}>{`Go to the ${m.label}`}</button><span style={{ color: T.ink2 }}>{m.why}</span>
        </div>))}
      {ready.missing.length > 0 && <div style={{ fontWeight: 700, marginBottom: 4 }}>Nothing can be made or sent until {ready.missing.length === 1 ? "this is" : "these are"} filled in:</div>}
      {ready.missing.map(m => (
        <div key={m.key} style={{ ...line, borderBottom: "none", padding: "3px 0", justifyContent: "flex-start" }}>
          <button type="button" data-testid={`year-end-fill-${m.key}`} onClick={() => onFill(m.focus)} style={link}>{`Fill in the ${m.label}`}</button><span style={{ color: T.ink2 }}>{m.why}</span>
        </div>))}
      {!ready.missing.length && !ready.receiptsOn && <div data-testid="year-end-receipts-off">Tax receipts are off. Press Enable receipts above, then make the statements.</div>}
      {ready.signatureMissing && <div style={{ ...line, borderBottom: "none", padding: "3px 0", justifyContent: "flex-start" }}>
        <button type="button" data-testid="year-end-fill-signature" onClick={() => onFill("signatureName")} style={link}>Add a signature name</button><span style={{ color: T.ink2 }}>It isn't required. Without one the statement is unsigned.</span></div>}
    </div>
  );
}

// One real donor's paper and email, before anything is made.
function Preview({ year, hours, onFill, wait }) {
  const [text, setText] = useState("");
  const [who, setWho] = useState(null);        // null: the top giver
  const [p, setP] = useState(null), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const asked = useRef(0);
  const [found] = usePeoplePicker(text, { match: "name", limit: 8, enabled: !!text && (!who || who.name !== text) });
  useEffect(() => { asked.current++; setP(null); setErr(""); setBusy(false); }, [year, hours]);
  const qs = id => `year=${year}${id ? `&donorId=${encodeURIComponent(id)}` : ""}${hours ? "&hours=1" : ""}`;
  const look = async person => {
    const mine = ++asked.current;
    setBusy(true); setErr(""); setP(null);
    try { const r = await apiFetch(`/receipts/year-end/preview?${qs(person && person.id)}`); if (mine === asked.current) setP(r); }
    catch (e) { if (mine === asked.current) setErr(said(e, "The preview did not load.")); }
    if (mine === asked.current) setBusy(false);
  };
  const pick = d => { setWho(d); setText(d.name); look(d); };
  useLive("settings.year-end-preview", ["gift", "person", "org"], () => { if (p) look(who); });
  return (
    <div data-testid="year-end-preview">
      <H>See one first</H>
      <div style={{ ...small, marginBottom: 8 }}>The exact statement and email for a real donor, with their {year} gifts. Looking saves nothing and sends nothing.</div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-start" }}>
        <div style={{ position: "relative", flex: "1 1 220px", maxWidth: 340 }}>
          <input data-testid="year-end-preview-who" aria-label="Whose statement to preview" value={text} placeholder="Your top giver, or type a name" style={{ ...field, width: "100%" }}
            onChange={e => { setText(e.target.value); setWho(null); }} onKeyDown={e => { if (e.key === "Enter" && found[0] && text) { e.preventDefault(); pick(found[0]); } }} />
          {text && (!who || who.name !== text) && found.length > 0 && (
            <div data-testid="year-end-preview-found" style={{ position: "absolute", zIndex: 5, left: 0, right: 0, top: "100%", background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, maxHeight: 220, overflowY: "auto" }}>
              {found.map(d => <button key={d.id} type="button" data-testid="year-end-preview-pick" onClick={() => pick(d)} style={{ font: "inherit", display: "block", width: "100%", textAlign: "left", background: "none", border: "none", padding: "8px 12px", fontSize: 13, color: T.ink, cursor: "pointer" }}>{d.name}</button>)}
            </div>)}
        </div>
        <button type="button" data-testid="year-end-preview-go" disabled={busy || (!!text && !who)} title={text && !who ? "Pick a person from the list, or clear the box for your top giver." : undefined} onClick={() => look(who)} style={btn("plain", busy || (!!text && !who))}>{busy ? "Opening…" : "Preview"}</button>
      </div>
      {err && <div style={{ marginTop: 8 }}><Say text={err} testid="year-end-preview-error" /></div>}
      {p && (
        <div data-testid="year-end-preview-card" style={{ ...panel, marginTop: 10 }}>
          <div data-testid="year-end-preview-sentence" style={{ fontWeight: 600, lineHeight: 1.55 }}>{p.sentence}</div>
          {p.household && <div style={small}>One statement for {p.household.people.join(" and ")}, who share an address.</div>}
          {p.missing.length > 0 && <div data-testid="year-end-preview-missing" style={{ ...small, marginTop: 4 }}>This can't go out yet: {p.missing.map((m, i) => <span key={m.key}>{i ? ", " : ""}<button type="button" onClick={() => onFill(m.focus)} style={link}>{m.label}</button></span>)} still needed.</div>}
          <div style={{ margin: "10px 0" }}><button type="button" data-testid="year-end-preview-pdf" disabled={!!wait || p.missing.length > 0} title={wait || (p.missing.length ? "Fill in what is missing first. The PDF is the paper as it would go." : undefined)} onClick={() => downloadFile(`/receipts/year-end/preview.pdf?${qs(p.donorId)}`, `${year} statement preview.pdf`, { open: true })} style={btn("plain", !!wait || p.missing.length > 0)}>Open the PDF</button></div>
          <div style={{ fontSize: 12, color: T.ink2 }}>{p.email.to ? `The email, to ${p.email.to}` : "No email on file, so theirs would be printed. The email would read:"}</div>
          <div data-testid="year-end-preview-subject" style={{ fontWeight: 700, margin: "2px 0 6px" }}>{p.email.subject}</div>
          <iframe title={`The email to ${p.name}`} data-testid="year-end-preview-email" sandbox="" srcDoc={p.email.html} style={{ width: "100%", height: 340, border: "1px solid " + T.bg3, borderRadius: 8, background: T.onFill }} />
        </div>)}
    </div>
  );
}

function People({ rows, testid, right, max = 200, total = rows.length }) {
  return (
    <div data-testid={testid} style={{ maxHeight: 260, overflowY: "auto", borderTop: "1px solid " + T.bg3 }}>
      {rows.slice(0, max).map((r, i) => (
        <div key={r.receiptId || r.donorId || i} data-testid={`${testid}-row`} style={line}><span style={{ minWidth: 0 }}>{r.name}{r.why && <span style={{ color: T.ink2 }}> · {r.why}</span>}</span><span style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{right(r)}</span></div>))}
      {total > Math.min(max, rows.length) && <div style={{ ...small, paddingTop: 6 }}>and {num(total - Math.min(max, rows.length))} more.</div>}
    </div>
  );
}

// Beside the books: every part of the difference on its own line with its own amount, signed as it adds up, and the gifts
// behind it one press away. The last line is their sum, which is the difference.
function Books({ books }) {
  const [open, setOpen] = useState({});
  const row = { ...line, flexWrap: "nowrap" };   // an amount stays beside its words on a phone
  const amount = { fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };
  return (
    <div data-testid="year-end-books-lines" style={{ borderTop: "1px solid " + T.bg3, marginTop: 4 }}>
      {books.lines.map(l => (
        <div key={l.key}>
          <div data-testid={`year-end-books-${l.key}`} style={{ ...row, fontWeight: l.key === "unexplained" ? 700 : 400 }}>
            <span style={{ minWidth: 0 }}>{l.sentence}{l.rows.length > 0 && <> <button type="button" data-testid={`year-end-books-open-${l.key}`} aria-expanded={!!open[l.key]} onClick={() => setOpen(o => ({ ...o, [l.key]: !o[l.key] }))} style={{ ...link, fontSize: 12.5 }}>{open[l.key] ? "Hide them" : "Show them"}</button></>}</span>
            <span data-testid={`year-end-books-${l.key}-cents`} style={amount}>{usd(l.cents)}</span>
          </div>
          {open[l.key] && <div data-testid={`year-end-books-rows-${l.key}`} style={{ maxHeight: 260, overflowY: "auto", background: T.bg, padding: "0 12px" }}>
            {l.rows.map(r => <div key={r.id} data-testid="year-end-books-row" style={row}><span style={{ minWidth: 0 }}>{r.name}{r.date && <span style={{ color: T.ink2 }}> · {civil(r.date)}</span>}</span><span style={amount}>{usd(r.cents)}</span></div>)}
            {l.rest && <div data-testid="year-end-books-row" style={row}><span>and {num(l.rest.n)} more</span><span style={amount}>{usd(l.rest.cents)}</span></div>}
          </div>}
        </div>))}
      <div data-testid="year-end-books-total" style={{ ...row, fontWeight: 700 }}><span>{books.footSentence}</span><span style={amount}>{usd(books.differenceCents)}</span></div>
    </div>
  );
}

function Review({ v, reload, onFill, isReadOnly, wait: unsavedWait }) {
  const [busy, setBusy] = useState(""), [note, setNote] = useState(""), [showCorrects, setShowCorrects] = useState(false);
  const { run, books } = v, blocked = v.blocked, off = isReadOnly || !!blocked || !!unsavedWait || !!busy;
  const sending = run.send && run.send.status === "sending";
  const wait = isReadOnly ? "Reactivate your subscription to make changes." : blocked ? blocked.sentence : unsavedWait;   // why a button waits
  const email = async () => {
    setBusy("email"); setNote("");
    const r = await askSendPlan({ kind: "year_end", ids: [run.id] });
    if (r) setNote(r.message);
    await reload(); setBusy("");
  };
  const print = async who => { setBusy(who); await downloadFile(`/receipts/year-end/runs/${run.id}/print.pdf?who=${who}`, `${run.year} statements to print.pdf`); setBusy(""); };
  const mailed = async () => {
    const n = v.paperToMail;
    if (!(await askConfirm({ title: `Mark ${num(n)} as mailed?`, body: "Say yes once they are in the post. Each person's own giving page then lists their statement. This can't be taken back.", yes: "They're in the post" }))) return;
    setBusy("mailed"); setNote("");
    try { setNote((await apiFetch(`/receipts/year-end/runs/${run.id}/mailed`, { method: "POST", body: JSON.stringify({ who: "paper" }) })).sentence); await reload(); }
    catch (e) { setNote(said(e, "That did not save.")); }
    setBusy("");
  };
  return (
    <div data-testid="year-end-review" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={panel}>
        <div data-testid="year-end-review-head" style={{ fontSize: 15, fontWeight: 700 }}>{num(v.statements)} {v.statements === 1 ? "statement" : "statements"}, {usd(v.cents)} in all</div>
        <div style={{ ...small, marginTop: 2 }}>{run.who}. Made {when(run.finishedAt)} by {run.by || "Steward"}. {run.changeSentence}</div>
        {!v.current && <div data-testid="year-end-superseded" style={{ ...small, marginTop: 4 }}>A newer run has taken this one's place for anyone whose gifts changed.</div>}
        {v.noField > 0 && <div data-testid="year-end-no-field" style={{ ...small, marginTop: 4, color: T.ink, fontWeight: 600 }}>{num(v.noField)} of these {v.noField === 1 ? "was" : "were"} made without a real EIN, legal name or receipt address, so {v.noField === 1 ? "it" : "they"} can't go out. Make the statements again.</div>}
        {v.stale > 0 && <div data-testid="year-end-stale" style={{ ...small, marginTop: 4, color: T.ink, fontWeight: 600 }}>{num(v.stale)} {v.stale === 1 ? "person's gifts have" : "people's gifts have"} changed since. Make the statements again before you send; {v.stale === 1 ? "it is" : "they are"} held back until you do.</div>}
        {v.staleSent > 0 && <div data-testid="year-end-stale-sent" style={{ ...small, marginTop: 4, color: T.ink, fontWeight: 600 }}>{num(v.staleSent)} {v.staleSent === 1 ? "person's gifts have" : "people's gifts have"} changed since theirs was emailed or mailed. Make the statements again to get {v.staleSent === 1 ? "a corrected one" : "corrected ones"} to send.</div>}
        {v.corrects > 0 && <div data-testid="year-end-corrects" style={{ ...small, marginTop: 4, color: T.ink, fontWeight: 600 }}>{num(v.corrects)} of these {v.corrects === 1 ? "corrects" : "correct"} a statement the donor already has, and {v.corrects === 1 ? "hasn't" : "haven't"} gone out yet. <button type="button" data-testid="year-end-corrects-open" aria-expanded={showCorrects} onClick={() => setShowCorrects(o => !o)} style={{ ...link, fontSize: 12.5 }}>{showCorrects ? "Hide them" : "Show them"}</button></div>}
        {v.corrects > 0 && showCorrects && <div style={{ marginTop: 8 }}><StatementList run={run} list="corrects" testid="year-end-corrects-list" /></div>}
      </div>

      {books && <div data-testid="year-end-books">
        <H>Beside the books</H>
        <div style={small} data-testid="year-end-books-sentence">{books.sentence}</div>
        {books.lines.length > 0 && <Books books={books} />}
        <div style={{ ...small, marginTop: 6 }}>All giving dated in {run.year}: <Figure variant="inline" kind="money" value={books.givenCents / 100} label={`All giving dated in ${run.year}`} definition="Every gift dated in the year, less refunds. The figure Reports and Finance show; press it for the gifts." source={books.givenSource} figureKey="year-end-given" why={false} /></div>
        <div style={small} data-testid="year-end-books-posted">{books.postedSentence}</div>
        {books.creditSentence && <div style={small}>{books.creditSentence}</div>}
        <div style={small} data-testid="year-end-books-people">{books.people.sentence}</div>
      </div>}

      <div>
        <H>Open a few before they go</H>
        <StatementList run={run} list="all" testid="year-end-first" find={v.statements > 10} />
      </div>

      {v.leftOut.length > 0 && <div><H>Left out, and why</H><People rows={v.leftOut} total={v.leftOutTotal} testid="year-end-left-out" right={r => usd(r.cents)} /></div>}
      {v.failed.length > 0 && <div><H>Not made</H><People rows={v.failed} testid="year-end-failed" right={() => ""} /></div>}

      <div data-testid="year-end-send" style={{ borderTop: "1px solid " + T.bg3, paddingTop: 14 }}>
        <H>Send them</H>
        <div style={{ ...small, marginBottom: 8 }}>{v.emailSentence} {v.paperSentence}{v.sent > 0 && <> <span data-testid="year-end-sent">{num(v.sent)} already emailed.</span></>}{v.mailed > 0 && <> {num(v.mailed)} marked as mailed.</>}</div>
        <div style={{ ...small, marginBottom: 10 }} data-testid="year-end-unsend">{v.unsendSentence}</div>
        {blocked && <div style={{ marginBottom: 10 }}><Say text={blocked.sentence} testid="year-end-blocked" />{(blocked.missing || []).map(m => <button key={m.key} type="button" onClick={() => onFill(m.focus)} style={{ ...link, marginRight: 12, marginTop: 6, fontSize: 12.5 }}>{`Fill in the ${m.label}`}</button>)}</div>}
        {sending && <div data-testid="year-end-sending" role="status" style={{ ...small, marginBottom: 10 }}>Sending: {num(run.send.done)} of {num(run.send.total)} done. You can leave this page.</div>}
        {run.send && run.send.status === "sent" && <div data-testid="year-end-send-done" role="status" style={{ ...small, marginBottom: 10 }}>The last send emailed {num(run.send.sent)} of {num(run.send.total)}.</div>}
        {v.notSent.length > 0 && <div style={{ marginBottom: 10 }}><People rows={v.notSent} total={v.notSentTotal} testid="year-end-not-sent" right={() => ""} /></div>}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" data-testid="year-end-email" disabled={off || sending || !v.canEmail} title={wait || (sending ? "The last send is still going." : !v.canEmail ? "Nobody in this run is waiting for an email." : undefined)} onClick={email} style={btn("go", off || sending || !v.canEmail)}>{busy === "email" ? "Opening the list…" : `Email ${num(v.canEmail)}…`}</button>
          <button type="button" data-testid="year-end-print-paper" disabled={off || !v.paperPrint} title={wait || (!v.paperTotal ? "Nobody in this run is paper only." : !v.paperPrint ? "None of these can be mailed yet. Each says why below." : undefined)} onClick={() => print("paper")} style={btn("plain", off || !v.paperPrint)}>{busy === "paper" ? "Making the file…" : `Print the ${num(v.paperPrint)} paper only`}</button>
          <button type="button" data-testid="year-end-print-all" disabled={off || !v.statements} title={wait || (!v.statements ? "There is nothing in this run to print." : undefined)} onClick={() => print("all")} style={btn("plain", off || !v.statements)}>{busy === "all" ? "Making the file…" : "Print every one"}</button>
          {v.paperToMail > 0 && <button type="button" data-testid="year-end-mailed" disabled={off} title={wait} onClick={mailed} style={btn("plain", off)}>I mailed the paper ones</button>}
        </div>
        {note && !(run.send && run.send.status === "sent" && /going out now/.test(note)) && <div data-testid="year-end-note" role="status" style={{ ...small, marginTop: 8, color: T.ink, fontWeight: 600 }}>{note}</div>}
        {(v.waiting || []).length > 0 && <div style={{ marginTop: 12 }}><H>Waiting for a gift's day</H><StatementList run={run} list="waiting" testid="year-end-waiting" /></div>}
        {v.paper.length > 0 && <div style={{ marginTop: 12 }}><H>Paper only</H><StatementList run={run} list="paper" testid="year-end-paper" /></div>}
      </div>
    </div>
  );
}

export default function YearEndStatements({ isReadOnly, onFill, stamp = 0, unsaved = [] }) {
  const [year, setYear] = useState(null);
  const [ready, setReady] = useState(null), [err, setErr] = useState("");
  const [yearEndHours, setYearEndHours] = useState(false);   // TRUST-3 item 5: Include volunteer hours, for the whole run
  const [campaign, setCampaign] = useState(""), [group, setGroup] = useState(""), [over, setOver] = useState("");
  const [lists, setLists] = useState({ campaigns: [], groups: [] });
  const [dry, setDry] = useState(null), [busy, setBusy] = useState("");
  const [runs, setRuns] = useState([]), [ledger, setLedger] = useState(null), [openId, setOpenId] = useState(null), [view, setView] = useState(null);
  const [poke, setPoke] = useState(0);   // after a send or a "mailed": read the run again, and follow it
  const seq = useRef(0);

  // The year's readiness and its runs. Asked again when a field above is saved (`stamp`).
  const load = useCallback(async y => {
    const mine = ++seq.current;
    try {
      const r = await apiFetch(`/receipts/year-end/ready${y ? `?year=${y}` : ""}`);
      if (mine !== seq.current) return;
      setReady(r); setErr("");   // FIX-70: the screen opens on this, the newest run opens with it, and the runs' history lands on its own
      if (r.lastRun) setOpenId(id => id || r.lastRun.id);
      const h = await apiFetch(`/receipts/year-end/runs?year=${r.year}`);
      if (mine !== seq.current) return;
      setRuns(h.runs); setLedger(h.ledger || null); if (!y) setYear(r.year);
      setOpenId(id => (id && h.runs.some(x => x.id === id) ? id : (h.runs[0] || {}).id || null));
    } catch (e) { if (mine === seq.current) setErr(said(e, "The year-end statements did not load.")); }
  }, []);
  useEffect(() => { load(year); }, [year, stamp, load]);   // eslint-disable-line react-hooks/exhaustive-deps
  // A gift, a person or the organization's fields saved anywhere: the counts and the run on screen are read again.
  useLive("settings.year-end-statements", ["gift", "person", "org"], () => { load(year); setPoke(n => n + 1); });
  useEffect(() => {
    apiFetch("/campaigns").then(r => setLists(l => ({ ...l, campaigns: Array.isArray(r) ? r : [] }))).catch(() => {});
    apiFetch("/groups").then(r => setLists(l => ({ ...l, groups: r.groups || [] }))).catch(() => {});
  }, []);

  const openRun = useCallback(async id => { const v = await apiFetch(`/receipts/year-end/runs/${id}`); setView(v); return v; }, []);
  // Follow a run while it is being made, and while its emails go.
  useEffect(() => {
    setView(v => (v && v.run.id === openId ? v : null));
    if (!openId) return undefined;
    let live = true, timer = null, was = false;
    const tick = async () => {
      let v = null;
      try { v = await openRun(openId); } catch (e) { if (live) setErr(said(e, "That run did not load.")); return; }
      if (!live) return;
      const going = ["waiting", "running"].includes(v.run.status) || (v.run.send && v.run.send.status === "sending");
      if (going) { was = true; timer = setTimeout(tick, 1500); }
      else if (was) load(year);   // the history's line and the count above say how it ended
    };
    tick();
    return () => { live = false; clearTimeout(timer); };
  }, [openId, openRun, poke, busy, stamp]);   // eslint-disable-line react-hooks/exhaustive-deps

  const changed = f => e => { f(e.target.type === "checkbox" ? e.target.checked : e.target.value); setDry(null); };
  const body = { campaign: campaign || null, group: group || null, over: over || null };
  const filtered = !!(campaign || group || Number(over) > 0);
  const see = async () => {
    if (!amountsOk(over)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    setBusy("see"); setErr(""); setDry(null);
    try { setDry(await apiFetch("/receipts/year-end-run", { method: "POST", body: JSON.stringify({ year: Number(year), dryRun: true, includeHours:yearEndHours, ...body }) })); }
    catch (e) { setErr(said(e, "The list did not load.")); }
    setBusy("");
  };
  // `again` (FIX-202): the out of date list's button. Everyone, whatever is picked in the boxes.
  const make = async again => {
    if (!again && !amountsOk(over)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    setBusy(again ? "again" : "make"); setErr("");
    try {
      const r = await apiFetch("/receipts/year-end-run", { method: "POST", body: JSON.stringify(again ? { year: ready.year, again: true } : { year: Number(year), dryRun: false, includeHours:yearEndHours, ...body }) });
      setDry(null); setOpenId(r.runId); await load(year);
    } catch (e) { setErr(said(e, "The statements were not made.")); }
    setBusy("");
  };
  if (!ready) return <div data-testid="year-end" style={{ borderTop: "1px solid " + T.bg3, paddingTop: 20 }}><SectionLabel>Year-End Giving Statements</SectionLabel>{err ? <Say text={err} /> : <div style={small}>Loading…</div>}</div>;

  const thisYear = Number(String(ready.today).slice(0, 4)), years = [0, 1, 2, 3, 4, 5, 6].map(n => thisYear - n);
  const run = view && view.run, making = run && ["waiting", "running"].includes(run.status);
  const unsavedWait = unsaved.length ? `Save the ${fieldList(unsaved.map(u => u.label))} above first. The statements print what is saved.` : undefined;
  const cantWhy = isReadOnly ? "Reactivate your subscription to make changes." : !ready.ready ? "Fill in what is missing above first." : unsavedWait;
  const cant = isReadOnly || !ready.ready || !!unsavedWait || !!busy || !!making;
  return (
    <div data-testid="year-end" id="receipt-year-end" style={{ borderTop: "1px solid " + T.bg3, paddingTop: 20, display: "flex", flexDirection: "column", gap: 18 }}>
      <div>
        <SectionLabel>Year-End Giving Statements</SectionLabel>
        <div style={{ ...small, marginBottom: 10 }}>One statement for each donor, or household, with every gift of the calendar year on it. Making them sends nothing: you look first, then send.</div>
        <label style={{ display: "inline-flex", gap: 8, alignItems: "center", fontSize: 13, color: T.ink }}>Tax year
          <select data-testid="year-end-year" value={year || ready.year} onChange={e => { setYear(Number(e.target.value)); setDry(null); setOpenId(null); }} style={field}>{years.map(y => <option key={y} value={y}>{y}</option>)}</select></label>
        <div data-testid="year-end-ready" style={{ fontSize: 13.5, color: T.ink, marginTop: 10, lineHeight: 1.55 }}>{ready.sentence}{ready.builtSentence && !making && <> <span data-testid="year-end-built">{ready.builtSentence}</span></>}</div>
      </div>
      <MissingFields ready={ready} onFill={onFill} unsaved={unsaved} />
      {err && <Say text={err} testid="year-end-error" />}
      {!making && !ready.making && <StatementsOutOfDate key={ready.year} ready={ready} onMake={() => make(true)} cant={cant} why={cantWhy} busy={busy === "again"} />}
      {ready.statements > 0 && <Preview year={ready.year} hours={yearEndHours} onFill={onFill} wait={unsavedWait} />}

      <div>
        <H>Make them</H>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
          <select data-testid="year-end-campaign" aria-label="Only people who gave to a campaign" value={campaign} onChange={changed(setCampaign)} style={field}><option value="">Any campaign</option>{lists.campaigns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <select data-testid="year-end-group" aria-label="Only people in a group" value={group} onChange={changed(setGroup)} style={field}><option value="">Any group</option>{lists.groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
          <label style={{ fontSize: 13, color: T.ink, display: "inline-flex", gap: 6, alignItems: "center" }}>Gave more than $<AmountInput data-testid="year-end-over" value={over} onChange={changed(setOver)} placeholder="0" style={{ ...field, width: 90 }} /></label>
        </div>
        {filtered && <div style={{ ...small, marginBottom: 8 }}>This chooses who gets one. Each statement still has that person's whole year on it.</div>}
        <label data-testid="year-end-run-hours" style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: T.ink, marginBottom: 12, cursor: "pointer" }}>
          <input type="checkbox" checked={yearEndHours} onChange={changed(setYearEndHours)} />
          Include volunteer hours: each statement says how many hours the person gave that year, under the tax lines. Never money.
        </label>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" data-testid="year-end-dry" disabled={!!busy} title={busy ? "One moment." : undefined} onClick={see} style={btn("plain", !!busy)}>{busy === "see" ? "Checking…" : "See who gets one"}</button>
          <button type="button" data-testid="year-end-make" disabled={cant} onClick={() => make(false)} title={cantWhy} style={btn("go", cant)}>{busy === "make" || making ? "Making them…" : "Make the statements"}</button>
        </div>
        {!filtered && !making && ready.statements > 0 && ready.left > 0 && <div data-testid="year-end-withdraws" style={{ ...small, marginTop: 8, color: T.ink, fontWeight: 600 }}>{ready.left === 1 ? `This also withdraws 1 statement, for someone with nothing left to state for ${ready.year}. It is named in the list above.` : `This also withdraws ${num(ready.left)} statements, for people with nothing left to state for ${ready.year}. They are named in the list above.`}</div>}
        {dry && (
          <div data-testid="year-end-dry-result" style={{ ...panel, marginTop: 12 }}>
            <strong>{num(dry.donorCount)}</strong> {dry.donorCount === 1 ? "statement" : "statements"}, {usd(dry.totalCents)} in all.{dry.noEmail > 0 && ` ${num(dry.noEmail)} with no email on file, so ${dry.noEmail === 1 ? "it is" : "they are"} made to print.`}{dry.backNoEmail > 0 && (dry.noEmail === 1 ? " Mail came back from that address, so it isn't printed until the address is corrected." : ` Mail came back from ${num(dry.backNoEmail)} of their addresses, so ${dry.backNoEmail === 1 ? "that one isn't" : "those aren't"} printed until the address is corrected.`)}
            <div data-testid="year-end-dry-hours" style={{ ...small, marginTop: 6 }}>{dry.hoursSentence}</div>
            {dry.rows.length > 0 && <div data-testid="year-end-dry-rows" style={{ marginTop: 10, maxHeight: 260, overflowY: "auto", borderTop: "1px solid " + T.bg3 }}>
              {dry.rows.slice(0, 200).map(r => (
                <div key={r.donorId} data-testid="year-end-dry-row" style={line}><span>{r.name}{!r.email && <span style={{ color: T.ink2 }}> · no email</span>}</span>
                  <span style={{ whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>{usd(r.givenCents)}{r.hours != null && <span style={{ color: T.ink2 }}> · {num(r.hours)} {r.hours === 1 ? "hour" : "hours"}</span>}</span></div>))}
              {dry.rowsTotal > 200 && <div style={{ ...small, paddingTop: 6 }}>and {num(dry.rowsTotal - 200)} more.</div>}
            </div>}
          </div>)}
      </div>

      {making && <div data-testid="year-end-making" role="status" style={panel}>Making the {run.year} statements: {num(run.done)} of {num(run.total)}. You can leave this page. Nothing is emailed.</div>}
      {run && run.status === "stopped" && <Say text={`This run stopped. ${run.error || ""} Make them again; what was already made is kept.`} testid="year-end-stopped" />}
      {run && run.status === "void" && <Say text={`${run.error || "This run is void."} Make the statements again.`} testid="year-end-void" />}
      {!run && openId && ready.lastRun && ready.lastRun.id === openId && ready.lastRun.status === "done" && <div><H>Open a few before they go</H><StatementList run={{ id: openId, year: ready.year }} list="all" testid="year-end-first" find={ready.statements > 10} /></div>}
      {run && run.status === "done" && <Review v={view} wait={unsavedWait} reload={() => setPoke(n => n + 1)} onFill={onFill} isReadOnly={isReadOnly} />}

      <StatementLedger ledger={ledger} />
      {runs.length > 0 && <div data-testid="year-end-history">
        <H>Runs for {ready.year}</H>
        {runs.map(r => (
          <div key={r.id} data-testid="year-end-history-row" style={line}>
            <span><button type="button" aria-current={r.id === openId ? "true" : undefined} onClick={() => setOpenId(r.id)} style={{ ...link, textDecoration: r.id === openId ? "none" : "underline" }}>{when(r.at)}</button> <span style={{ color: T.ink2 }}>by {r.by || "Steward"} · {r.who}{r.changeSentence ? ` · ${r.changeSentence}` : ""}</span></span>
            <span style={{ fontVariantNumeric: "tabular-nums" }}>{r.status === "void" ? "void" : r.result ? `${num(r.result.statements)} · ${usd(r.result.cents)}` : r.status === "stopped" ? "stopped" : "being made"}</span>
          </div>))}
      </div>}
    </div>
  );
}
