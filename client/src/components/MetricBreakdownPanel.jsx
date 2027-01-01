import { useEffect, useState } from "react";
import { T, Spin, Modal, fmtFull } from "./shared";
import { apiFetch, SIGNED_OUT_SENTENCE } from "../api";
import { downloadFile } from "../lib/downloadFile";   // HOUSE-2: it always says what happened
import { offerUndo } from "./EditHistory";
import { ratioFootLine } from "../lib/figureFoot";
import { DonorLink } from "./RecordLink";
import { donorHref, rowClick } from "../lib/appUrls";
import { useLiveRev } from "../lib/liveRead";   // FIX-71 item 2

// NUMBERS-8 item 3: a rows read that failed says why in her words; signed out, it offers the way back.
function rowsError(e) {
  if (e && e.signedOut) return <span data-testid="figure-signed-out">{SIGNED_OUT_SENTENCE} <a href="/login" style={{ color: T.greenText, fontWeight: 700 }}>Sign in</a></span>;
  return (e && e.message) || "The rows could not be read.";
}

// THE ONE DRILL-THROUGH PANEL. Every number that opens, opens here.
//
// It has two ways in, and there is one panel, not two:
//
// 1. FIX-2 A — `source` (what <Figure> passes). The panel fetches the rows
//    behind the figure from GET /figures/:source/rows — the same definition the
//    figure was computed from, so the rows and the number cannot disagree — and
//    shows the sentence that defines the figure, the rows (paginated; a row
//    that names a person opens that person), and a total that foots to the
//    number on screen to the cent. A percentage shows its numerator's rows and
//    its denominator's rows. A blank ("—") shows the sentence saying exactly
//    what is missing and when it will appear.
//
// 2. The older caller-supplied mode (Home's Stewardship Debt, retention, money
//    at risk and portfolio drill-downs): title, explanation, and rows the
//    caller already has.
//      rows: [{ id, donorId, donorName, detail, value, percentOfTotal }]
//        - id: optional, only needed when a donor can appear more than once.
//        - detail: caller-formatted secondary line.
//        - value: caller-formatted primary number for this row.
//
// BUILD-87 F.1 — the portal, the Escape handler and the focus round-trip are
// the shared Modal's job. The reason they once lived here is worth keeping:
// the Dashboard's root retained a `transform` from `.fade-in`'s fill-mode,
// which made it the containing block for every position:fixed descendant and
// dropped this panel at the vertical middle of the whole tall page.
const UNITS = { months: "months", days: "days", points: "points", hours: "hours", views: "views", gifts: "gifts", donors: "donors" };   // MIGRATE-1: gifts and donors
// ENGAGE-1: points carry up to two decimals (a touch fades with age); months
// and days are whole.
// REPORTS-3: so do HOURS. A volunteer shift is recorded to the quarter hour,
// and the rows behind the board pack's "Volunteer hours" have to add up to the
// figure on it — rounding 6.5 to 7 here would make a drill-through that does
// not foot, which is the one thing the panel exists to guarantee.
// CAPTURE-1: and DAYS. Every earlier days source is whole (they read the
// same), but the gift-to-thank-you clock is an average of 8.75 and 1.5, and
// "9 days" beside a 2.63 mean would not foot.
const UNIT_DECIMALS = new Set(["points", "hours", "days"]);
const unitAmount = (v, unit) => UNIT_DECIMALS.has(unit)
  ? `${Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${unit}`
  : `${Math.round(v)} ${Math.round(v) === 1 && (unit === "gifts" || unit === "donors") ? unit.slice(0, -1) : unit}`;
const PAGE_SIZE = 50;
const qs = params => Object.entries(params || {})
  .filter(([, v]) => v !== undefined && v !== null && v !== "")
  .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
const centsOf = v => Math.round((Number(v) || 0) * 100);

// One page of a source's rows, with its own paging. A ratio's two halves are
// each one of these.
export function SourceRows({ source, initial, onSelectDonor, heading }) {
  const [data, setData] = useState(initial || null);
  const [page, setPage] = useState(initial?.page || 1);
  const [loading, setLoading] = useState(!initial);
  const [error, setError] = useState(null);
  const liveRev = useLiveRev("figure.rows", ["person", "gift", "pledge", "task", "fund", "event", "grant", "volunteer"]);
  useEffect(() => {
    if (initial && !liveRev && page === (initial.page || 1)) { setData(initial); setLoading(false); return; }
    let live = true;
    setLoading(true);
    apiFetch(`/figures/${encodeURIComponent(source.key)}/rows?${qs({ ...source.params, page, pageSize: PAGE_SIZE })}`)
      .then(r => { if (live) { setData(r); setError(null); } })
      .catch(e => { if (live) setError(rowsError(e)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.key, JSON.stringify(source.params), page, liveRev]);

  const giftRows = data?.rows || [];
  const total = data?.totalRows || 0;
  const first = total ? (page - 1) * (data?.pageSize || PAGE_SIZE) + 1 : 0;
  const last = Math.min(total, first + giftRows.length - 1);
  // FLOWS-11 (W-1113-Fundraising-01): the pager counts gifts. A gift's refunds are listed under
  // it, and the rows not counted as gifts (refunded in full, a refund on its own) once, at the end.
  const rest = data?.notCounted && last >= total ? data.notCounted : null;
  const rows = [
    ...giftRows.flatMap(r => [r, ...(r.refunds || []).map(x => ({ ...x, sub: true }))]),
    ...(rest ? [{ id: "not-counted-head", head: rest.sentence }, ...rest.rows.map(x => ({ ...x, notCounted: true }))] : []),
  ];
  // PROFILE-1 — a source may measure something that is not money. `months`
  // was the first (recurring-months); `days` is the second (the profile's
  // "Last contact", where the figure is the gap and only the most recent
  // conversation carries it, so the rows still add to it). A row with no
  // amount renders BLANK, never 0 — a zero there would read as "nothing on
  // that day" instead of "this row is not what the number counts".
  const unit = UNITS[data?.amountKind];
  const amount = r => r.amount === null || r.amount === undefined ? ""
    : unit ? unitAmount(r.amount, unit) : fmtFull(r.amount);
  return (
    <div data-figure-part={heading ? heading.role : undefined} data-testid="figure-rows" data-total={loading ? undefined : total}>
      {heading && (
        <div style={{ padding: "14px 24px 6px", display: "flex", justifyContent: "space-between", gap: 12, alignItems: "baseline",
                      borderTop: "1px solid " + T.hair, background: T.bg }}>
          <div style={{ fontSize: 11, color: T.ink3, fontWeight: 700 }}>
            {heading.roleWord} · {heading.label}
          </div>
          <div style={{ fontSize: 15, fontWeight: 800, color: T.ink }} data-figure-part-total
            data-cents={heading.measure === "sum" ? String(centsOf(heading.value)) : undefined} data-value={String(heading.value)}>
            {heading.measure === "sum" ? fmtFull(heading.value) : Number(heading.value).toLocaleString("en-US")}
          </div>
        </div>
      )}
      {data?.sentence && <div style={{ padding: "8px 24px 4px", fontSize: 12, color: T.ink3, lineHeight: 1.5 }}>{data.sentence}</div>}
      {data?.alsoOnFile?.sentence && <div data-testid="figure-also-on-file" style={{ padding: "2px 24px 4px", fontSize: 12, color: T.ink3, lineHeight: 1.5 }}>{data.alsoOnFile.sentence}</div>}
      {loading &&<div style={{ padding: "22px 24px", color: T.ink3, fontSize: 13, display: "flex", gap: 8, alignItems: "center" }}><Spin />Reading the rows…</div>}
      {error && <div style={{ padding: "16px 24px", color: T.ink, fontSize: 13 }}>{error}</div>}
      {!loading && !error && rows.length === 0 && (
        <div style={{ padding: "18px 24px", color: T.ink3, fontSize: 13 }}>No rows. That is why this reads zero.</div>
      )}
      {!loading && rows.map(r => {
        if (r.head) return <div key={r.id} data-testid="figure-not-counted" style={{ padding: "12px 24px 6px", fontSize: 12, color: T.ink3, lineHeight: 1.5, borderTop: "1px solid " + T.hair }}>{r.head}</div>;
        const main = (
          <>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: T.ink, overflowWrap: "anywhere" }}>{r.name || "Unnamed"}</div>
              <div style={{ fontSize: 12, color: T.ink3, marginTop: 2 }}>
                {[r.dateLabel, r.detail].filter(Boolean).join(" · ")}
              </div>
            </div>
            <div style={{ fontSize: 14, fontWeight: 700, color: T.ink, flexShrink: 0, textAlign: "right" }}>{amount(r)}</div>
          </>
        );
        const rowStyle = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: r.sub ? "6px 24px 9px 44px" : "11px 24px",
                           borderBottom: "1px solid " + T.bg, width: "100%", textAlign: "left", background: "transparent",
                           border: "none", borderTop: "none", font: "inherit" };
        // EVENTS-3 — a party (a household who came together) is one row,
        // named the way the household reads, with its people under it, each a
        // link to their own record.
        if (Array.isArray(r.people) && r.people.length > 1) {
          return (
            <div key={r.id} data-figure-row data-party-row={r.id} style={{ padding: "11px 24px", borderBottom: "1px solid " + T.bg }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: T.ink, overflowWrap: "anywhere" }}>{r.name || "Unnamed"}</div>
                <div style={{ fontSize: 12, color: T.ink3, flexShrink: 0 }}>{r.people.length} people</div>
              </div>
              {r.people.map(x => x.donorId
                ? <DonorLink key={x.donorId} id={x.donorId} data-person-row={x.donorId}
                    onOpen={onSelectDonor ? () => onSelectDonor({ donorId: x.donorId, donorName: x.name }) : undefined}
                    title={`Open ${x.name}`} style={{ display: "block", padding: "4px 0 0 14px", fontSize: 13, color: T.ink, cursor: "pointer", background: "transparent", border: "none", textAlign: "left", font: "inherit", width: "100%" }}>{x.name}</DonorLink>
                : <div key={x.name} style={{ padding: "4px 0 0 14px", fontSize: 13, color: T.ink }}>{x.name}</div>)}
            </div>
          );
        }
        // FIX-13 Part 6 — a person's row is a real link to them even where the
        // page gave no handler: a plain click then goes through the router.
        return r.donorId
          ? <DonorLink key={r.id} id={r.donorId} data-figure-row data-person-row={r.donorId}
              onOpen={onSelectDonor ? () => onSelectDonor({ donorId: r.donorId, donorName: r.name }) : undefined}
              title={`Open ${r.name}`} style={{ ...rowStyle, cursor: "pointer", borderBottom: "1px solid " + T.bg }}>{main}</DonorLink>
          : <div key={r.id} data-figure-row style={{ ...rowStyle, borderBottom: "1px solid " + T.bg }}>{main}</div>;
      })}
      {total > (data?.pageSize || PAGE_SIZE) && (
        <div style={{ padding: "10px 24px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, fontSize: 12.5, color: T.ink3 }}>
          <span>Showing {first}–{last} of {total.toLocaleString("en-US")}</span>
          <span style={{ display: "flex", gap: 8 }}>
            <button type="button" disabled={page <= 1} onClick={() => setPage(p => p - 1)} style={pagerBtn(page <= 1)}>Previous</button>
            <button type="button" disabled={last >= total} onClick={() => setPage(p => p + 1)} style={pagerBtn(last >= total)}>Next</button>
          </span>
        </div>
      )}
    </div>
  );
}
const pagerBtn = off => ({ background: T.bgCard, border: "1px solid " + T.bg3, borderRadius: 8, padding: "5px 11px",
  fontSize: 12.5, color: off ? T.ink3 : T.ink, cursor: off ? "default" : "pointer" });

const ROLE_WORD = { numerator: "Counted", denominator: "Out of", plus: "This year", minus: "Less last year" };

// The figure's own foot: the total of every row, which IS the number on screen.
export function Foot({ data, figure }) {
  const box = { padding: "14px 24px", borderTop: "2px solid " + T.ink, display: "flex", justifyContent: "space-between",
                alignItems: "baseline", gap: 12, background: T.bgCard };
  if (data.value === null || data.value === undefined) return null;
  if (data.measure === "ratio") {
    const [n, d] = data.parts || [];
    return (
      <div style={box} data-figure-total data-value={String(data.value)}>
        <span style={{ fontSize: 13, color: T.ink3 }}>
          {ratioFootLine(data.formula, n, d)}
        </span>
        <strong style={{ fontSize: 18, color: T.ink }}>{`${data.value}%`}</strong>
      </div>
    );
  }
  if (data.measure === "difference") {
    const [a, b] = data.parts || [];
    return (
      <div style={box} data-figure-total data-cents={String(data.cents)}>
        <span style={{ fontSize: 13, color: T.ink3 }}>{fmtFull(a.value)} − {fmtFull(b.value)}</span>
        <strong style={{ fontSize: 18, color: T.ink }}>{fmtFull(data.value)}</strong>
      </div>
    );
  }
  const totUnit = UNITS[data.amountKind];
  // REPORTS-4: an average gift is the rows' total over their count; a median
  // is the middle row once they are in order.
  const money = data.measure === "sum" || data.measure === "mean" || data.measure === "median" || data.measure === "per_gift";
  const word = data.measure === "sum" ? "Total of every row" : data.measure === "mean" ? "Total of every row, divided by how many there are"
    : data.measure === "per_gift" ? `Total of every row, refunds taken off, divided by the ${data.giftCount ?? ""} gifts`.replace("the  gifts", "the gifts")
    : data.measure === "median" ? "The middle row, once they are in order of amount" : data.measure === "avg" ? "Average of every row" : "Rows";
  const shown = money ? (totUnit ? unitAmount(data.value, totUnit) : fmtFull(data.value))
    : data.measure === "avg" ? `${data.value}${totUnit ? " " + totUnit : ""}`
    : Number(data.value).toLocaleString("en-US");
  const matches = figure && figure.value !== null && figure.value !== undefined
    && (money ? centsOf(figure.value) === data.cents : Number(figure.value) === data.value);
  return (
    <div style={box} data-figure-total data-cents={money ? String(data.cents) : undefined} data-value={String(data.value)}>
      <span style={{ fontSize: 13, color: T.ink3 }}>{word}{matches ? ", the number on screen" : ""}</span>
      <strong style={{ fontSize: 18, color: T.ink }}>{shown}</strong>
    </div>
  );
}

// REPORTS-4 · KEEP THESE ROWS. Every figure's rows can leave the drawer two
// ways: as a file (the same rows, every page), or as a Group of the people in
// them, made through the Groups routes so the change is audited and the
// shared Undo takes it back. A percentage keeps the people it counts.
export function KeepRows({ source, title }) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const params = qs(source.params);
  const fileName = `${(title || source.key).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "rows"}.csv`;
  const download = async () => {
    setBusy(true); setMsg("");
    await downloadFile(`/figures/${encodeURIComponent(source.key)}/export.csv?${params}`, fileName, { say: r => setMsg(r.sentence) });   // NUMBERS-8 item 3: signed out is said as signed out
    setBusy(false);
  };
  const save = async () => {
    const n = name.trim();
    if (!n) { setMsg("Give the group a name."); return; }
    setBusy(true); setMsg("");
    try {
      const ppl = await apiFetch(`/figures/${encodeURIComponent(source.key)}/people?${params}`);
      if (!ppl.donorIds.length) { setMsg("There are no people in these rows to save."); setBusy(false); return; }
      const g = await apiFetch("/groups", { method: "POST", body: JSON.stringify({ name: n, kind: "static" }) });
      const r = await apiFetch(`/groups/${encodeURIComponent(g.id)}/members`, { method: "POST", body: JSON.stringify({ donorIds: ppl.donorIds }) });
      const k = ppl.donorIds.length - (r.erasedLeftOut || 0);
      const said = `Saved ${k} ${k === 1 ? "person" : "people"} as the group ${n}.${r.erasedSentence ? ` ${r.erasedSentence}` : ""}`;
      setMsg(said); setNaming(false); setName("");
      offerUndo({ message: said, undoAction: () => apiFetch(`/groups/${encodeURIComponent(g.id)}`, { method: "DELETE" }) }, "group",
        () => setMsg(`The group ${n} was taken back out.`));
    } catch (e) { setMsg(e?.message || "The group could not be saved."); }
    setBusy(false);
  };
  const btn = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "6px 11px", fontSize: 12.5, fontWeight: 700, color: T.ink, cursor: busy ? "default" : "pointer" };
  return (
    <div data-testid="figure-keep" style={{ padding: "10px 24px", display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", borderBottom: "1px solid " + T.hair }}>
      <button type="button" style={btn} disabled={busy} onClick={download} data-testid="figure-export">Download CSV</button>
      {!naming && <button type="button" style={btn} disabled={busy} onClick={() => { setNaming(true); setMsg(""); }} data-testid="figure-save-group">Save as a group</button>}
      {naming && <>
        <input value={name} onChange={e => setName(e.target.value)} placeholder="Name the group" aria-label="Group name" autoFocus
          onKeyDown={e => { if (e.key === "Enter") save(); if (e.key === "Escape") setNaming(false); }}
          style={{ border: "1px solid " + T.bg3, borderRadius: 8, padding: "6px 10px", fontSize: 13, minWidth: 0, flex: "1 1 160px" }} />
        <button type="button" style={{ ...btn, background: T.greenDk, color: T.onFill, border: "none" }} disabled={busy} onClick={save}>Save</button>
        <button type="button" style={{ ...btn, border: "none", background: "transparent", color: T.ink3 }} onClick={() => setNaming(false)}>Cancel</button>
      </>}
      {msg && <span role="status" style={{ fontSize: 12.5, color: T.ink3, flexBasis: "100%" }}>{msg}</span>}
    </div>
  );
}

export function SourcePanel({ source, figure, onSelectDonor, title }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const liveRev = useLiveRev("figure.panel", ["person", "gift", "pledge", "task", "fund", "event", "grant", "volunteer"]);
  useEffect(() => {
    let live = true;
    apiFetch(`/figures/${encodeURIComponent(source.key)}/rows?${qs({ ...source.params, page: 1, pageSize: PAGE_SIZE })}`)
      .then(r => { if (live) setData(r); })
      .catch(e => { if (live) setError(rowsError(e)); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.key, JSON.stringify(source.params), liveRev]);
  if (error) return <div style={{ padding: "24px", fontSize: 13, color: T.ink }}>{error}</div>;
  if (!data) return <div style={{ padding: "32px 24px", color: T.ink3, fontSize: 13, display: "flex", gap: 8, alignItems: "center", justifyContent: "center" }}><Spin />Reading the rows…</div>;
  const blank = (figure && (figure.value === null || figure.value === undefined)) || data.value === null ? (data.blank || figure?.blank) : null;
  return (
    <div data-figure-panel={source.key}>
      <KeepRows source={data.parts ? data.parts[0].source : source} title={title} />
      {blank && (
        <div style={{ margin: "14px 24px 4px", padding: "12px 14px", borderLeft: "3px solid " + T.gold, background: T.bg, fontSize: 13.5, color: T.ink, lineHeight: 1.55 }}
          data-figure-blank>{blank}</div>
      )}
      {data.parts
        ? <>
            {data.sentence && <div style={{ padding: "10px 24px 4px", fontSize: 12.5, color: T.ink3, lineHeight: 1.5 }}>{data.sentence}</div>}
            {data.parts.map(p => (
              <SourceRows key={p.role} source={p.source} initial={p} onSelectDonor={onSelectDonor}
                heading={{ role: p.role, roleWord: ROLE_WORD[p.role] || p.role, label: p.label, value: p.value, measure: p.measure }} />
            ))}
          </>
        : <SourceRows source={source} initial={data} onSelectDonor={onSelectDonor} />}
      <Foot data={data} figure={figure} />
    </div>
  );
}

export default function MetricBreakdownPanel({ open, onClose, title, explanation, total, totalLabel, totalCount, rows = [], loading = false, onSelectDonor, source, figure, zIndex }) {
  if (!open) return null;
  const isSource = !!(source && source.key);
  const shownFigure = isSource && figure && figure.value !== null && figure.value !== undefined
    ? (figure.kind === "money" ? fmtFull(figure.value) : figure.kind === "percent" ? `${figure.value}%` : Number(figure.value).toLocaleString("en-US"))
    : null;
  return (
    <Modal onClose={onClose} width={660} ariaLabel={title || "Details"} {...(zIndex ? { zIndex } : {})}
      backdrop="rgba(var(--t-shade,15,26,18),0.5)" blur={false} padding={0}
      dialogStyle={{ borderRadius: T.radiusLg, maxHeight: "86vh" }}
      header={(
        <div style={{ padding: "20px 24px 16px", borderBottom: "1px solid " + T.bg3 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 18, fontFamily: "var(--font-serif)", color: T.ink, marginBottom: 4 }}>{title}</div>
              {shownFigure && <div style={{ fontSize: 28, fontFamily: "var(--font-serif)", color: T.ink, lineHeight: 1.15 }}>{shownFigure}</div>}
              {!isSource && total != null && (
                <div style={{ fontSize: 13, color: T.ink3 }}>
                  {totalLabel || "Total"}: <strong style={{ color: T.ink }}>{total}</strong>
                  {totalCount != null && rows.length < totalCount && <span> · showing top {rows.length} of {totalCount}</span>}
                </div>
              )}
            </div>
            <button onClick={onClose} aria-label="Close" style={{ background: "transparent", border: "none", fontSize: 22, color: T.ink3, cursor: "pointer", lineHeight: 1, padding: 4 }}>×</button>
          </div>
          {explanation && <div style={{ fontSize: 13, color: T.ink2, marginTop: 10, lineHeight: 1.55 }}>{explanation}</div>}
        </div>
      )}>
        {isSource ? <SourcePanel source={source} figure={figure} onSelectDonor={onSelectDonor} title={title} /> : (
        <div>
          {loading ? (
            <div style={{ padding: "32px 24px", textAlign: "center", color: T.ink3, fontSize: 13, display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}><Spin/>Loading…</div>
          ) : rows.length === 0 ? (
            <div style={{ padding: "32px 24px", textAlign: "center", color: T.ink3, fontSize: 13 }}>Nothing to show yet.</div>
          ) : rows.map((r, i) => (
            <div
              key={r.id || r.donorId || i}
              onClick={onSelectDonor && r.donorId ? rowClick(donorHref(r.donorId), () => onSelectDonor(r)) : undefined /* TRUST-3: a row with no person opens nothing, never the whole Donors list */}
              style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "12px 24px", borderBottom: "1px solid " + T.bg, cursor: onSelectDonor && r.donorId ? "pointer" : "default" }}
            >
              <div style={{ minWidth: 0, display: "flex", alignItems: "baseline", gap: 8 }}>
                <span style={{ fontSize: 10, fontWeight: 800, color: T.ink3 }}>#{i + 1}</span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 700, color: T.ink, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.donorId ? <DonorLink id={r.donorId} onOpen={onSelectDonor ? () => onSelectDonor(r) : undefined}>{r.donorName}</DonorLink> : r.donorName}</div>
                  {r.detail && <div style={{ fontSize: 12, color: T.ink3, marginTop: 2 }}>{r.detail}</div>}
                </div>
              </div>
              <div style={{ textAlign: "right", flexShrink: 0 }}>
                <div style={{ fontSize: 15, fontWeight: 800, color: T.ink, fontFamily: "var(--font-serif)" }}>{r.value}</div>
                {r.percentOfTotal != null && <div style={{ fontSize: 11, color: T.ink3 }}>{r.percentOfTotal}% of total</div>}
              </div>
            </div>
          ))}
        </div>)}
    </Modal>
  );
}
