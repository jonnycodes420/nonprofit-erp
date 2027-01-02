// home/YearEndReadyCard.jsx · YEAREND-1 item 1. "ARE WE READY FOR YEAR-END STATEMENTS?", ON HOME, DECEMBER 1 TO JANUARY 31.
//
// For an admin, who is the one who can run them. It says how many donors get one, how many have no email or address, and
// what is missing, each a click from the box it is typed in. Out of season it is not on Home (HomeCards.jsx doesn't load
// this file then), and the server's own clock has the last word.
import { useEffect } from "react";
import { apiFetch } from "../../api";
import { useLiveRead } from "../../lib/liveRead";
import { T } from "../shared";

const LNK = { font: "inherit", fontSize: 13, fontWeight: 700, background: "none", border: "none", padding: 0, color: T.greenText, textDecoration: "underline", cursor: "pointer", textAlign: "left" };
const n = v => Number(v || 0).toLocaleString("en-US");

export default function YearEndReadyCard({ onNavigate, style, eyebrow }) {
  const { data: r, reload } = useLiveRead("home.year-end-statements", ["gift", "person", "org"], () => apiFetch("/receipts/year-end/ready"));
  // FIX-70: while a run is building them the card counts along, every few seconds; "Made" waits until every one is.
  const going = r && r.making ? `${r.making.id}:${r.making.done}` : null;
  useEffect(() => { if (!r || !r.making) return undefined; const t = setTimeout(reload, 4000); return () => clearTimeout(t); }, [r, going, reload]);
  if (!r || !r.inSeason || !r.statements) return null;
  const go = focus => onNavigate && onNavigate("settings", { section: "receipts", focus });
  const say = { fontSize: 13, color: T.ink2, lineHeight: 1.5 };
  return (
    <div data-testid="home-statements" style={style}>
      <div style={eyebrow}>Year-end statements</div>
      <div data-testid="home-statements-count" style={{ fontSize: 13.5, color: T.ink, lineHeight: 1.5 }}><strong>{n(r.people)}</strong> {r.people === 1 ? "donor gets" : "donors get"} a {r.year} statement{r.households ? `, ${n(r.households)} ${r.households === 1 ? "household" : "households"} on one together` : ""}.</div>
      {(r.noEmail > 0 || r.noPost > 0 || r.mailBack > 0) && <div data-testid="home-statements-reach" style={say}>{[r.noEmail > 0 && `${n(r.noEmail)} with no email`, r.noPost > 0 && `${n(r.noPost)} with no postal address`, r.mailBack > 0 && `${n(r.mailBack)} whose mail came back`].filter(Boolean).join(", ")}.</div>}
      {r.missing.length > 0 ? <div data-testid="home-statements-missing" style={{ marginTop: 6 }}>
        <div style={{ ...say, color: T.ink }}>Before any can go out:</div>
        {r.missing.map(m => <div key={m.key}><button type="button" data-testid={`home-statements-fill-${m.key}`} style={LNK} onClick={() => go(m.focus)}>{`Fill in the ${m.label}`}</button></div>)}
      </div> : <div data-testid="home-statements-set" style={say}>{!r.receiptsOn ? "Tax receipts are off. Turn them on to make these." : r.making || r.built || r.outOfDateTotal ? r.builtSentence : `Everything they need is filled in. ${r.builtSentence}`}</div>}
      {!r.missing.length && r.signatureMissing && <div><button type="button" style={LNK} onClick={() => go("signatureName")}>Add a signature name</button></div>}
      <button type="button" data-testid="home-statements-open" style={{ ...LNK, marginTop: 6 }} onClick={() => go("year-end")}>{r.lastRun ? "Open the statements" : "Preview one"}</button>
    </div>
  );
}
