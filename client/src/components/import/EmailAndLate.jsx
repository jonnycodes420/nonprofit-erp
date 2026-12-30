// FIX-212 · GIFTS WITH AN EMAIL AND NO NAME, AND GIFTS ALREADY HERE A DAY LATE.
// Every sentence, day and list comes from the server (server/imports/namelessRows.js and lateDays.js); this only draws them. Nothing
// is suggested in either question: the buttons are plain until a person presses one. Links open beside the import, never over it.
import { T } from "../shared";
import { donorHref, tabHref } from "../../lib/appUrls";
import { RecordLink } from "../RecordLink";

const usd = c => (c < 0 ? "-$" : "$") + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const btn = on => ({ background: on ? T.greenDk : T.white, color: on ? T.onFill : T.ink, border: "1px solid " + (on ? T.greenDk : T.bg3), borderRadius: 9, padding: "8px 14px", minHeight: 36,
  fontWeight: 800, fontSize: 12.5, cursor: "pointer", fontFamily: "inherit" });
const card = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 10, padding: "14px 16px" };
const asked = { ...card, border: "1px solid " + T.gold500 };
const h = { fontSize: 13.5, fontWeight: 800, color: T.ink, lineHeight: 1.45 }, small = { fontSize: 12.5, color: T.ink3, lineHeight: 1.5 };
const head = { fontSize: 12.5, fontWeight: 800, color: T.ink, margin: "14px 0 8px" };
const line = { borderTop: "1px solid " + T.hair, padding: "9px 0", display: "flex", gap: "3px 14px", flexWrap: "wrap", fontSize: 13, color: T.ink, alignItems: "baseline", lineHeight: 1.45 };
const link = { color: T.ink, fontWeight: 700, textDecoration: "underline", textUnderlineOffset: 3 };
const nameCol = { flex: "0 1 150px", minWidth: 110, overflowWrap: "anywhere", fontWeight: 700 };
const Who = ({ id, children }) => <span style={nameCol}>{id ? <RecordLink to={donorHref(id)} target="_blank" rel="noreferrer" style={link}>{children}</RecordLink> : children}</span>;
const at = r => (r.sheet && r.sheet !== "Sheet1" ? `${r.sheet} row ${r.line}` : `row ${r.line}`);
const More = ({ k }) => (k > 0 ? <div style={{ ...small, borderTop: "1px solid " + T.hair, padding: "9px 0" }}>{`and ${k.toLocaleString("en-US")} more`}</div> : null);
const onDay = r => `${usd(r.cents)}${r.day ? ` on ${r.day}` : ", no date"}, ${at(r)}`;

function Options({ q, chosen, disabled, onPick }) {
  return <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>{q.options.map(o =>
    <button key={o.key} type="button" data-testid={`sheet-${q.id}-${o.key}`} aria-pressed={chosen === o.key} disabled={disabled} title={disabled ? "Steward is reading or saving the file" : undefined} style={btn(chosen === o.key)} onClick={() => onPick(o.key)}>{o.label}</button>)}</div>;
}

// Nobody has the email: hers to say, and Import waits for it.
export function EmailGifts({ q, answers, setAnswer, disabled }) {
  if (!q) return null;
  return (
    <div data-testid="sheet-question-emailGifts" style={asked}>
      <div style={h}>{q.text}</div>
      <div style={{ ...small, margin: "4px 0 8px" }}>{q.hint}</div>
      {q.rows.map((r, i) => <div key={i} data-testid="sheet-email-gift" style={line}>
        <span style={{ flex: "1 1 220px", minWidth: 0, overflowWrap: "anywhere" }}><strong>{r.email}</strong>{r.said && <span style={{ ...small, display: "block" }}>{`Stripe's file says "${r.said}"`}</span>}</span>
        <span>{onDay(r)}</span></div>)}
      <More k={q.more} />
      <Options q={q} chosen={answers.emailGifts} disabled={disabled} onPick={k => setAnswer({ emailGifts: k })} />
    </div>
  );
}

// Whose the others are, before Import and on its receipt.
export function EmailRows({ r, bare }) {
  if (!r) return null;
  return (
    <div data-testid="sheet-email-rows" style={bare ? { marginTop: 14 } : card}>
      <div style={{ ...h, marginBottom: 8 }}>{r.sentence}</div>
      {r.rows.map((x, i) => <div key={i} data-testid="sheet-email-row" style={line}><Who id={x.donorId}>{x.who}</Who>
        <span style={{ flex: "1 1 190px", minWidth: 0, overflowWrap: "anywhere" }}>{x.email}</span><span>{onDay(x)}</span></div>)}
      <More k={r.more} />
    </div>
  );
}

const Papers = ({ list }) => (list && list.length ? <div style={{ flexBasis: "100%", fontSize: 12.5, lineHeight: 1.55 }}>{list.map(p => <div key={p.text}>{p.text}</div>)}</div> : null);
const Late = ({ r, words, children }) => <div style={line} data-testid="sheet-late-row"><Who id={r.donorId}>{r.who}</Who>
  <span style={{ flex: "0 0 84px", fontVariantNumeric: "tabular-nums" }}>{usd(r.cents)}</span><span style={{ flex: "1 1 270px" }}>{`${r.refund ? "Refund. " : ""}${words}`}</span>
  <Papers list={r.papers} />{children}</div>;

// Gifts already in Steward on the wrong day. Optional: nothing waits for it, and only the ones on this list are moved.
export function LateDays({ q, unsure, answers, setAnswer, disabled }) {
  if (!q && !unsure) return null;
  const out = q ? q.rows.filter(r => (r.papers || []).some(p => p.kind !== "books")) : [], rest = q ? q.rows.filter(r => !out.includes(r)) : [];
  return (
    <div data-testid="sheet-question-lateDays" style={asked}>
      {q && <>
        <div style={h}>{q.text}</div>
        <div style={{ ...small, margin: "4px 0 8px" }}>{q.hint}</div>
        {q.sentHead && <div style={head}>{q.sentHead}</div>}
        {out.map(r => <Late key={r.giftId} r={r} words={r.day} />)}
        {q.restHead && rest.length > 0 && <div style={head}>{q.restHead}</div>}
        {rest.map(r => <Late key={r.giftId} r={r} words={r.day} />)}
        <More k={q.more} />
      </>}
      {unsure && <div data-testid="sheet-late-unsure"><div style={q ? { ...head, marginTop: 10 } : { ...h, marginBottom: 8 }}>{unsure.sentence}</div>
        {unsure.rows.map((r, i) => <div key={i} style={line}><Who id={r.donorId}>{r.who}</Who><span style={{ flex: "0 0 84px" }}>{usd(r.cents)}</span><span style={{ flex: "1 1 270px" }}>{r.day}</span></div>)}
        <More k={unsure.more} /></div>}
      {q && <><div style={{ ...small, borderTop: "1px solid " + T.hair, paddingTop: 10 }}>{q.foot}</div>
        <Options q={q} chosen={answers.lateDays} disabled={disabled} onPick={k => setAnswer({ lateDays: k, lateGifts: k === "fix" ? q.giftIds : undefined })} /></>}
    </div>
  );
}

// The end of the import: what moved, and where a receipt or a statement that already went out is made again. By a person, there.
export function MovedDays({ m }) {
  if (!m) return null;
  return (
    <div data-testid="sheet-moved-days" style={{ margin: "14px 0" }}>
      {m.sentence && <div style={{ ...h, marginBottom: 8 }}>{m.sentence}</div>}
      {m.rows.map(r => {
        const receipt = (r.papers || []).find(p => p.kind === "receipt"), statement = (r.papers || []).find(p => p.kind === "statement");
        return <Late key={r.giftId} r={r} words={r.now}>
          {(receipt || statement) && <div style={{ flexBasis: "100%", display: "flex", gap: "4px 16px", flexWrap: "wrap", fontSize: 12.5 }}>
            {receipt && <RecordLink to={tabHref("settings", { section: "receipts", focus: `issued-${receipt.number}` })} target="_blank" rel="noreferrer" data-testid="sheet-moved-receipt" style={link}>Open the receipt to reissue it</RecordLink>}
            {statement && <RecordLink to={tabHref("settings", { section: "receipts", focus: "year-end" })} target="_blank" rel="noreferrer" data-testid="sheet-moved-statement" style={link}>Open the statements to make it again</RecordLink>}
          </div>}
        </Late>;
      })}
      <More k={m.more} />
      {(m.notMoved || []).map(s => <div key={s} data-testid="sheet-not-moved" style={{ ...line, display: "block" }}>{s}</div>)}
      <More k={m.moreNot} />
    </div>
  );
}
