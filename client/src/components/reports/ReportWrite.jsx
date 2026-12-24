// client/src/components/reports/ReportWrite.jsx · REPORTS-9. THE BOX SHE WRITES A REPORT IN.
//
// WriteBox: the white field with Show me, and what it offers as she types (lib/reportSuggest.js, useOffers).
// readSentence: her words as filters, by ordinary code first and AI for the rest (server/reports/readSentence.js).
// StartBox: the dark box at the top of Reports, with Build with filters and the ready-made starts
// (shared/reportBuilder.js STARTERS).
import { useEffect, useId, useMemo, useState } from "react";
import { apiFetch, apiWriteQuiet } from "../../api";
import { T, alpha } from "../shared";
import { suggest } from "../../lib/reportSuggest";
import { useLiveRead } from "../../lib/liveRead";
import { Glass } from "./ReportSentence";
import { useChoices } from "./ReportPanel";

const WRITE_CSS = `
  .r9-write{position:relative;display:flex;align-items:center;gap:12px;background:${T.white};border:1px solid ${T.bg3};border-radius:14px;padding:7px 7px 7px 18px;}
  .r9-write:focus-within{border-color:${T.mark};box-shadow:0 0 0 1px ${T.mark};}
  .r9-write input{flex:1;min-width:0;border:none;outline:none;background:transparent;color:${T.ink};font-family:var(--font-sans);font-size:16px;padding:9px 0;}
  .r9-write input:focus{box-shadow:none !important;outline:none !important;}
  .r9-write input::placeholder{color:${T.ink3};opacity:1;font-style:normal;}
  .r9-show{background:${T.greenDk};color:${T.onFill};border:none;border-radius:10px;padding:10px 18px;min-height:44px;font-family:var(--font-sans);font-size:15px;font-weight:600;cursor:pointer;white-space:nowrap;}
  .r9-offers{position:absolute;z-index:30;top:calc(100% + 6px);left:0;right:0;margin:0;padding:6px;list-style:none;background:${T.white};border:1px solid ${T.bg3};border-radius:14px;box-shadow:0 10px 28px ${alpha(T.inkFill, "33")};max-height:min(380px,60vh);overflow-y:auto;text-align:left;}
  .r9-offer{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:10px 13px;border-radius:9px;cursor:pointer;font-family:var(--font-sans);font-size:15.5px;line-height:1.35;color:${T.ink};}
  .r9-offer .t{min-width:0;overflow-wrap:anywhere;} .r9-offer .k{flex-shrink:0;font-size:13.5px;color:${T.ink3};}
  .r9-offer:hover{background:${T.wash};} .r9-offer[aria-selected="true"]{background:${T.wash};box-shadow:inset 3px 0 0 ${T.mark};}
  .r9-start{background:${T.inkFill};border-radius:18px;padding:28px 30px 24px;margin-bottom:28px;}
  .r9-start .r9-write{padding:9px 9px 9px 22px;border:none;}
  .r9-start .r9-write input{font-size:18px;}
  .r9-pick{all:unset;box-sizing:border-box;cursor:pointer;font-family:var(--font-sans);font-size:15px;color:${T.inkInverse};border:1px solid ${alpha(T.inkInverse, "44")};border-radius:99px;padding:8px 14px;}
  .r9-pick:hover{border-color:${T.gold500};}
  .r9-pick:focus-visible{outline:2px solid ${T.gold500};outline-offset:2px;}
  .r9-pick-first{border-color:${T.gold500};color:${T.gold500};font-weight:600;}
  @media (max-width:600px){ .r9-start{padding:20px 16px;border-radius:16px;} .r9-start .r9-write{padding:6px 6px 6px 14px;gap:8px;} .r9-start .r9-write input{font-size:16px;} .r9-show{padding:10px 14px;} .r9-offer{min-height:44px;box-sizing:border-box;} .r9-pick{min-height:44px;display:inline-flex;align-items:center;} }
  @media print{ .r9-write{display:none !important;} }
`;

// WHAT SHE WROTE, READ. Ordinary code first (a GET that asks no model). When it left something and AI is on, the rest is
// asked for; if that fails, what the code read stands, with the words it could not read said back to her.
export async function readSentence(text) {
  const first = await apiFetch(`/report-builder/read?text=${encodeURIComponent(text)}`);
  if (!first.more) return first;
  try { return await apiWriteQuiet("/report-builder/read", { text }); } catch { return first; }
}

// WHAT THE BOX OFFERS. This org's cities, tags and funds are read once, when she starts typing.
export function useOffers(text, { starters, saved }) {
  const { of, open } = useChoices("people"), typing = text.trim().length > 1;
  useEffect(() => { if (typing) ["where", "who", "giving"].forEach(open); }, [typing, open]);
  const list = (group, key) => ((of(group) || {}).lists || {})[key];
  const city = list("where", "city"), tags = list("who", "tags"), fund = list("giving", "gave_to_fund");
  return useMemo(() => suggest(text, { starters, saved, lists: { city, tags, fund } }), [text, starters, saved, city, tags, fund]);
}
const NO_STARTERS = [];   // one empty list, so the offers are not worked out again on every draw
const OFFER_KIND = { start: "Ready-made", saved: "Saved report", filter: "Filter" };

// onShow(text). offers and onOffer(offer): what is under the box while she types; a filter finishes her sentence and
// leaves her in the box, a ready-made start or a saved report opens. `busy`: the last sentence is being read.
export function WriteBox({ value, onChange, onShow, busy = false, placeholder = "People who gave over $1,000 this year", testid = "r9-write", offers = [], onOffer }) {
  const [open, setOpen] = useState(false), [at, setAt] = useState(-1), id = useId();
  const showing = open && offers.length > 0, on = showing && at < offers.length ? at : -1;
  const pick = o => { setAt(-1); setOpen(false); if (o.kind === "filter") onChange(o.text); else onOffer(o); };
  const key = e => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!offers.length) return;
      e.preventDefault(); setOpen(true);
      const n = offers.length, step = e.key === "ArrowDown" ? 1 : -1;
      setAt(on < 0 ? (step > 0 ? 0 : n - 1) : (on + step + n) % n);
    } else if (e.key === "Escape" && showing) { e.preventDefault(); e.stopPropagation(); setOpen(false); setAt(-1); }
    else if (e.key === "Enter" && on >= 0) { e.preventDefault(); pick(offers[on]); }
  };
  useEffect(() => { const el = on >= 0 && document.getElementById(`${id}-${on}`); if (el) el.scrollIntoView({ block: "nearest" }); }, [on, id]);
  return <form className="r9-write" onSubmit={e => { e.preventDefault(); setOpen(false); setAt(-1); onShow(value.trim()); }}>
    <style>{WRITE_CSS}</style>
    <Glass />
    <input data-testid={testid} data-no-guard="" aria-label="What do you want to see?" autoComplete="off" maxLength={300} placeholder={placeholder} value={value}
      role="combobox" aria-autocomplete="list" aria-expanded={showing} aria-controls={showing ? id : undefined} aria-activedescendant={on >= 0 ? `${id}-${on}` : undefined}
      onChange={e => { onChange(e.target.value); setOpen(true); setAt(-1); }} onKeyDown={key} onBlur={() => { setOpen(false); setAt(-1); }} />
    <button type="submit" className="r9-show" data-testid={testid + "-show"} aria-busy={busy ? "true" : undefined}>{busy ? "Reading…" : "Show me"}</button>
    {showing && <ul className="r9-offers" id={id} role="listbox" aria-label="Suggestions" data-testid="r9-offers" onMouseDown={e => e.preventDefault()}>
      {offers.map((o, i) => <li key={o.kind + o.id} id={`${id}-${i}`} role="option" aria-selected={i === on} className="r9-offer" data-testid="r9-offer" data-kind={o.kind} onClick={() => pick(o)}>
        <span className="t">{o.text || o.label}</span><span className="k">{OFFER_KIND[o.kind]}</span></li>)}
    </ul>}
  </form>;
}

// THE TOP OF REPORTS. onBuild({ def } | { text } | {}) opens the builder with a ready-made start, her words, or nothing checked.
// saved: the org's saved reports; onOpenSaved(id) opens one.
export function StartBox({ onBuild, saved, onOpenSaved }) {
  const [text, setText] = useState("");
  // The box works without them: writing and Build with filters need no list.
  const { data } = useLiveRead("reports.start-box", ["report"], () => apiFetch("/report-builder/catalogue"));
  const starters = (data && data.starters) || NO_STARTERS;
  const offers = useOffers(text, { starters, saved });
  return <section className="r9-start" data-testid="reports-build" aria-labelledby="r9-start-title">
    <h2 id="r9-start-title" style={{ fontFamily: "var(--font-serif)", fontWeight: 400, fontSize: 28, lineHeight: 1.2, color: T.inkInverse, margin: "0 0 16px" }}>What do you want to see?</h2>
    <WriteBox value={text} onChange={setText} onShow={t => onBuild(t ? { text: t } : {})} testid="r9-start-write"
      offers={offers} onOffer={o => (o.kind === "saved" ? onOpenSaved(o.id) : onBuild({ def: o.def, words: o.label }))} />
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 9, marginTop: 16, minHeight: 38 }}>
      <button type="button" className="r9-pick r9-pick-first" data-testid="r9-build-with-filters" onClick={() => onBuild({})}>Build with filters</button>
      {starters.length > 0 && <span style={{ fontSize: 15, color: alpha(T.inkInverse, "b3"), marginRight: 4 }}>Or pick one</span>}
      {starters.slice(0, 4).map(s => <button key={s.key} type="button" className="r9-pick" data-testid="r9-starter" data-starter={s.key} onClick={() => onBuild({ def: s.def })}>{s.label}</button>)}
    </div>
  </section>;
}
