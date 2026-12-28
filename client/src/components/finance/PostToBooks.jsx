// LEDGER-3 item 3 · POST TO THE BOOKS. The waiting gifts, grouped by the
// deposit they came in with, each group with its count and total. She ticks
// the deposits she means and confirms; every gift posts as revenue to its own
// fund through the same write recordGift uses (server/finance/ledgerPost.js).
// Undo, on this card, takes exactly that batch back off.
import { useState, useEffect, useRef } from "react";
import { T, fmtFull, Card, SectionLabel } from "../shared";
import { apiFetch } from "../../api";
import { errorMessage } from "../../lib/domainError";
import { useLive } from "../../lib/liveRead";   // FRESH-3: the census holds it
import { RecordLink } from "../RecordLink";
import { giftHref, urlParam } from "../../lib/appUrls";
import { displayDate } from "../../../../shared/displayDate";

const btn = (primary, off) => ({ background: primary ? T.green : "transparent", color: primary ? T.onFill : T.ink, border: primary ? "none" : "1px solid " + T.bg3,
  borderRadius: 8, padding: "7px 12px", fontSize: 12.5, fontWeight: 700, cursor: off ? "not-allowed" : "pointer", opacity: off ? 0.5 : 1 });
const SHOW = 12;
const cell = { fontSize: 12.5, color: "inherit", padding: "5px 8px 5px 0", textAlign: "left", verticalAlign: "top" };

// FIX-76 item 1: a deposit's gifts, each opening the gift, footing to the row's total to the cent.
function DepositGifts({ got }) {
  if (got.loading) return <div style={{ fontSize: 12.5, color: T.ink3, padding: "4px 0 10px 26px" }}>Reading this deposit's gifts…</div>;
  if (got.error) return <div role="alert" style={{ fontSize: 12.5, color: T.ink, padding: "4px 0 10px 26px" }}>{got.error}</div>;
  return (
    <div data-testid="post-group-gifts" style={{ padding: "2px 0 10px 26px", color: T.ink }}>
      {got.rows.length > 0 && (
        <table style={{ borderCollapse: "collapse", width: "100%" }}>
          <thead><tr style={{ color: T.ink3 }}>{["Donor", "Date", "Method", "Fund", "Amount"].map(h => <th key={h} style={{ ...cell, fontWeight: 700, fontSize: 11.5, textAlign: h === "Amount" ? "right" : "left" }}>{h}</th>)}</tr></thead>
          <tbody>
            {got.rows.map(r => (
              <tr key={r.id} data-testid="post-group-gift" style={{ borderTop: "1px solid " + T.hair }}>
                <td style={cell}>{r.donorId ? <RecordLink to={giftHref(r.donorId, r.id)} data-record-link="gift" title="Open the gift">{r.donorName}</RecordLink> : r.donorName}</td>
                <td style={cell}>{displayDate(r.date)}</td>
                <td style={cell}>{r.method}</td>
                <td style={cell}>{r.fund}</td>
                <td style={{ ...cell, textAlign: "right", fontWeight: 700, paddingRight: 0, whiteSpace: "nowrap" }}>{r.refund ? `Refund ${fmtFull(r.amount)}` : fmtFull(r.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div data-testid="post-group-foot" style={{ fontSize: 12, color: T.ink3, marginTop: 4 }}>{got.sentence}</div>
    </div>
  );
}

export default function PostToBooks({ isReadOnly, onChanged }) {
  const [d, setD] = useState(null);
  const [pick, setPick] = useState({});
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState({});   // FIX-76 item 1: group key → { loading } | the deposit's gifts
  const load = () => apiFetch("/finance/ledger-post").then(r => { setD(r); setPick({}); }).catch(e => setErr(errorMessage(e, "The waiting gifts did not load.")));
  useEffect(() => { load(); }, []);
  const toggleOpen = g => {
    if (open[g.key]) { setOpen(o => { const x = { ...o }; delete x[g.key]; return x; }); return; }
    setOpen(o => ({ ...o, [g.key]: { loading: true } }));
    apiFetch(`/finance/ledger-post/gifts?key=${encodeURIComponent(g.key)}&cents=${g.cents}`)
      .then(r => setOpen(o => o[g.key] ? { ...o, [g.key]: r } : o))
      .catch(e => setOpen(o => o[g.key] ? { ...o, [g.key]: { error: errorMessage(e, "This deposit's gifts did not load.") } } : o));
  };
  // FIX-108: Home's "Post to the books" names a gift's deposit (?deposit=): it opens to its gifts, on screen, once.
  const want = useRef(urlParam("finance", "deposit")), wanted = useRef(null);
  useEffect(() => {
    const at = d && want.current ? (d.groups || []).findIndex(g => g.key === want.current) : -1;
    if (at < 0) return;
    if (at >= SHOW) setAll(true);
    wanted.current = want.current; want.current = null;
    toggleOpen(d.groups[at]);
  }, [d]);   // eslint-disable-line react-hooks/exhaustive-deps
  // Its gifts are in: now its height is known, and the page above it has had time to draw.
  const inView = wanted.current && open[wanted.current] && !open[wanted.current].loading;
  useEffect(() => {
    const el = inView && [...document.querySelectorAll('[data-testid="post-group"]')].find(x => x.dataset.deposit === wanted.current);
    if (el) el.scrollIntoView({ block: "center" });
  }, [inView]);
  useLive("finance.post-to-books", ["gift", "fund"], () => { if (!busy) load(); });
  if (!d) return err ? <Card><div role="alert" style={{ fontSize: 13, color: T.ink }}>{err}</div></Card> : null;
  if (d.postingOff || (!d.groups.length && !d.recent.length && !done)) return null;

  const chosen = d.groups.filter(g => pick[g.key]);
  const n = chosen.reduce((a, g) => a + g.n, 0), cents = chosen.reduce((a, g) => a + g.cents, 0);
  const shown = all ? d.groups : d.groups.slice(0, SHOW);
  const toggleAll = on => setPick(on ? Object.fromEntries(d.groups.map(g => [g.key, true])) : {});

  async function post() {
    setErr(""); setBusy(true);
    try {
      const every = chosen.length === d.groups.length;
      const body = every ? { all: { rows: d.groups.reduce((a, g) => a + g.rows, 0), cents: d.groups.reduce((a, g) => a + g.cents, 0) } }
        : { groups: chosen.map(g => ({ key: g.key, rows: g.rows, cents: g.cents })) };
      const r = await apiFetch("/finance/ledger-post", { method: "POST", body: JSON.stringify(body) });
      setDone(r); await load(); onChanged && onChanged();
    } catch (e) { setErr(errorMessage(e, "Nothing was posted.")); await load(); }
    finally { setBusy(false); }
  }
  async function undo(id) {
    setErr(""); setBusy(true);
    try { const r = await apiFetch(`/finance/ledger-post/${encodeURIComponent(id)}/undo`, { method: "POST", body: "{}" }); setDone({ undone: true, sentence: r.sentence, inTrash: r.canBringBack ? r.inTrash || [] : [] }); await load(); onChanged && onChanged(); }
    catch (e) { setErr(errorMessage(e, "The undo did not go through.")); }
    finally { setBusy(false); }
  }

  async function bringBack(people) {
    setErr(""); setBusy(true);
    try { const r = await apiFetch("/trash/people/restore", { method: "POST", body: JSON.stringify({ ids: people.map(p => p.id) }) }); setDone({ undone: true, sentence: r.sentence }); await load(); onChanged && onChanged(); }
    catch (e) { setErr(errorMessage(e, "They were not brought back. Nothing changed.")); }
    finally { setBusy(false); }
  }

  return (
    <Card>
      <div data-testid="post-to-books">
        <SectionLabel>Post to the books</SectionLabel>
        <div style={{ fontSize: 13, color: T.ink2, lineHeight: 1.6, maxWidth: 700 }}>{d.sentence}</div>
        <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.55, marginTop: 4, maxWidth: 700 }}>{d.definition}</div>
        {d.undatedSentence && <div style={{ fontSize: 12, color: T.ink3, marginTop: 4 }}>{d.undatedSentence}</div>}
        {d.groups.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12.5, fontWeight: 700, color: T.ink, padding: "6px 0", borderBottom: "1px solid " + T.hair }}>
              <input type="checkbox" data-testid="post-all" disabled={isReadOnly} checked={d.groups.length > 0 && chosen.length === d.groups.length} onChange={e => toggleAll(e.target.checked)} />
              Every deposit ({d.groups.length})
            </label>
            <div>{/* no inner scrollbar (smoke-walk §scroll): 12 deposits, then Show all */}
              {shown.map(g => (
                <div key={g.key} data-testid="post-group" data-deposit={g.key} style={{ borderBottom: "1px solid " + T.hair }}>
                  {/* FIX-76 item 1: the row opens the deposit to its gifts; the checkbox is its own target */}
                  <div role="button" tabIndex={0} data-testid="post-group-open" aria-expanded={!!open[g.key]}
                    onClick={() => toggleOpen(g)} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleOpen(g); } }}
                    style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "space-between", fontSize: 13, padding: "7px 0", cursor: "pointer" }}>
                    <span style={{ display: "flex", gap: 8, alignItems: "center", minWidth: 0 }}>
                      <input type="checkbox" data-testid="post-group-pick" aria-label={`Post ${g.label}`} disabled={isReadOnly} checked={!!pick[g.key]}
                        onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}
                        onChange={e => setPick(p => ({ ...p, [g.key]: e.target.checked }))} />
                      <span style={{ color: T.ink }}>{g.label}</span>
                      <span style={{ color: T.ink3, fontSize: 12 }}>{g.n === 1 ? "1 gift" : `${g.n.toLocaleString("en-US")} gifts`}</span>
                    </span>
                    <span style={{ display: "flex", gap: 10, alignItems: "center" }}>
                      <span style={{ fontWeight: 700, color: T.ink, whiteSpace: "nowrap" }}>{fmtFull(g.amount)}</span>
                      <span aria-hidden="true" style={{ color: T.ink3, fontSize: 11 }}>{open[g.key] ? "Hide" : "See gifts"}</span>
                    </span>
                  </div>
                  {open[g.key] && <DepositGifts got={open[g.key]} />}
                </div>
              ))}
            </div>
            {d.groups.length > SHOW && (
              <button type="button" onClick={() => setAll(a => !a)} style={{ ...btn(false), marginTop: 8 }}>{all ? "Show fewer" : `Show all ${d.groups.length} deposits`}</button>
            )}
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 12 }}>
              <button type="button" data-testid="post-confirm" disabled={isReadOnly || busy || !chosen.length} onClick={post} style={btn(true, isReadOnly || busy || !chosen.length)}>
                {chosen.length ? `Post ${n.toLocaleString("en-US")} ${n === 1 ? "gift" : "gifts"} (${fmtFull(cents / 100)})` : "Pick the deposits to post"}
              </button>
              <span style={{ fontSize: 12, color: T.ink3 }}>Each gift posts as revenue to its own fund, dated the day it was given.</span>
            </div>
          </div>
        )}
        {done && <div role="status" data-testid="post-result" style={{ fontSize: 13, color: T.ink, marginTop: 12 }}>{done.sentence}
          {/* FIX-93 item 5: its person is in the Trash; the step brings them back and the gift waits to post again */}
          {!isReadOnly && (done.inTrash || []).length > 0 && <button type="button" data-testid="post-bring-back" disabled={busy} onClick={() => bringBack(done.inTrash)} style={{ ...btn(false, busy), display: "block", marginTop: 8 }}>{done.inTrash.length === 1 ? `Bring ${done.inTrash[0].name} back` : `Bring all ${done.inTrash.length} back`}</button>}</div>}
        {err && <div role="alert" style={{ fontSize: 13, color: T.ink, marginTop: 10 }}>{err}</div>}
        {d.recent.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: T.ink3 }}>Recent postings</div>
            {d.recent.map(b => (
              <div key={b.id} data-testid="post-batch" style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center", fontSize: 12.5, padding: "6px 0", borderBottom: "1px solid " + T.hair }}>
                <span style={{ color: b.undone ? T.ink3 : T.ink }}>{b.words || `${b.n.toLocaleString("en-US")} ${b.n === 1 ? "gift" : "gifts"}, ${fmtFull(b.amount)}`}{b.by ? `, by ${b.by}` : ""}</span>
                {/* MONEY-2 item 1: one undo state (server/finance/postingState.js): an undone posting says so, with no button */}
                {b.undone ? <span data-testid="post-undone" style={{ fontSize: 12, color: T.ink3 }}>{b.undoneWords}</span>
                  : !isReadOnly && <button type="button" data-testid="post-undo" disabled={busy} onClick={() => undo(b.id)} style={btn(false, busy)}>Undo</button>}
              </div>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}

