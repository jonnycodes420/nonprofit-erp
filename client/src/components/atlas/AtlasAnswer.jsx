// atlas/AtlasAnswer.jsx · ATLAS-3. A LIST IS A LIST; A PERSON IS WHAT WE KNOW.
//
// Under an Atlas line that answered something: the people (each name opens
// their record, with why they matched, and the count), and "Open list", which
// opens the same people in People (filtered to the answer's saved ids, nothing
// made: SENDS-3 item 4), and "Save as group", the one press that keeps them as
// a group (POST /atlas/actions/:id/group; the same group every time after).
// For one person: the About note, the last conversations and the next step,
// each opening where it lives.
import { useState } from "react";
import { T } from "../shared";
import { apiFetch } from "../../api";
import { errorMessage } from "../../lib/domainError";
import { RefLink } from "../Linked";
import { refPath } from "../../../../shared/itemLinks.js";
import { AgentFigures, AgentPeople } from "./AgentAnswer";   // AGENT-6
import { Figure } from "../Figure";   // ATLAS-13 item 4: a total with a source opens the rows behind it

const link = { background: "none", border: "none", padding: 0, font: "inherit", color: T.ink, textAlign: "left", cursor: "pointer",
  textDecoration: "underline", textDecorationColor: T.bg3, textUnderlineOffset: 3 };
const quiet = { fontSize: 12.5, color: T.ink3, lineHeight: 1.45 };
const usd = c => "$" + (Math.round(Number(c) || 0) / 100).toLocaleString("en-US", { minimumFractionDigits: Number(c) % 100 ? 2 : 0, maximumFractionDigits: 2 });   // ATLAS-8

export default function AtlasAnswer({ line, onGo, onAsk, busy }) {
  const a = line && line.answer;
  const [opening, setOpening] = useState(false);
  const [err, setErr] = useState("");
  if (!a) return null;
  // ATLAS-11 item 1: "Did you mean Annual Fund 2026 or Annual Fund 2025?", one press each, asked as a follow-up.
  const choices = options => (
    <div data-testid="atlas-choices" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
      {options.map(o => <button key={o.label} type="button" data-testid="atlas-choice-ask" disabled={busy || !onAsk} onClick={() => onAsk && onAsk(o.ask)}
        style={{ background: T.white, color: T.ink, border: "1px solid " + T.greenLine, borderRadius: 8, padding: "4px 12px", minHeight: 32, fontSize: 12.5, fontWeight: 700, cursor: "pointer" }}>{o.label}</button>)}
    </div>
  );
  if (a.type === "choices") return choices(a.options || []);
  if (a.type === "person") return (
    <ul data-testid="atlas-person" style={{ listStyle: "none", margin: "6px 0 0", padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
      {a.facts.map((f, i) => <li key={i} data-fact={f.kind} style={{ fontSize: 13.5, lineHeight: 1.45, color: T.ink }}>
        {f.ref && refPath(f.ref) ? <RefLink refItem={f.ref} style={link}>{f.line}</RefLink> : <button type="button" style={link} onClick={() => onGo(f.link)}>{f.line}</button>}</li>)}
    </ul>
  );
  // ATLAS-8: a why answer draws every person behind its total: their reason and what is at stake,
  // and the total of the rows drawn, footing to the cent. A Home figure draws each of its parts.
  if (a.type === "figure" && !(Array.isArray(a.parts) && a.parts.length)) return null;   // ATLAS-20b: no parts, nothing to draw (never a crash)
  if (a.type === "figure") return (
    <dl data-testid="atlas-figure" style={{ margin: "6px 0 0", display: "grid", gridTemplateColumns: "auto 1fr", gap: "2px 12px", fontSize: 13 }}>
      {a.parts.map(p => <div key={p.label} style={{ display: "contents" }}><dt style={quiet}>{p.label}</dt><dd data-testid="atlas-figure-part" style={{ margin: 0, color: T.ink, fontVariantNumeric: "tabular-nums" }}>{p.source && p.source.key
        ? <Figure variant="inline" kind={p.count != null ? "count" : "money"} value={p.count != null ? Number(p.count) : (Number(p.cents) || 0) / 100} label={p.label} source={p.source} figureKey={`atlas-${p.source.key}`} />
        : p.count != null ? Number(p.count).toLocaleString("en-US") : usd(p.cents)}</dd></div>)}
    </dl>
  );
  if (a.type !== "list" && a.type !== "why" && a.type !== "agent") return null;
  const open = () => onGo({ tab: "people", actionId: line.id });
  const save = async () => {
    setOpening(true); setErr("");
    try { const r = await apiFetch(`/atlas/actions/${line.id}/group`, { method: "POST", body: "{}" }); onGo({ tab: "groups", groupId: r.groupId }); }
    catch (e) { setErr(errorMessage(e, "The group wasn't saved. Try again.")); }
    setOpening(false);
  };
  const footer = (
    <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
      <span data-testid="atlas-list-count" style={{ fontSize: 13, color: T.ink2 }}>{a.head ? `The top ${a.head.toLocaleString("en-US")} of ${a.count.toLocaleString("en-US")} people${(a.people || []).length < a.head ? `, ${(a.people || []).length} shown here` : ""}` : `${a.count === 1 ? "1 person" : `${a.count.toLocaleString("en-US")} people`}${a.more > 0 ? `, ${a.more.toLocaleString("en-US")} more in the list` : ""}`}.</span>
      <button type="button" data-testid="atlas-open-list" disabled={busy} onClick={open}
        style={{ background: T.white, color: T.ink, border: "1px solid " + T.greenLine, borderRadius: 8, padding: "4px 12px", minHeight: 32, fontSize: 12.5, fontWeight: 700, cursor: "pointer" }}>
        Open list</button>
      <button type="button" data-testid="atlas-save-group" disabled={busy || opening} onClick={save} style={{ ...link, fontSize: 12.5, minHeight: 32 }}>
        {opening ? "Saving…" : "Save as group"}</button>
    </div>
  );
  // AGENT-6: the figures, the people and who was left out, then the same list footer; a question back to her last.
  if (a.type === "agent") return (
    <div data-testid="atlas-agent" style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 8 }}>
      <AgentFigures figures={a.figures} />
      <AgentPeople people={a.people} onGo={onGo} />
      {a.leftOut && <div data-testid="atlas-agent-left-out" style={quiet}>{a.leftOut}</div>}
      {a.basis && <div data-testid="atlas-agent-basis" style={quiet}>{a.basis}</div>}
      {a.people.length > 0 && footer}
      {a.choices.length > 0 && choices(a.choices)}
      {err && <div role="alert" style={quiet}>{err}</div>}
    </div>
  );
  return (
    <div data-testid="atlas-list" style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 6 }}>
      {a.reason && <div style={quiet}>Each of them: {a.reason}.</div>}
      {a.type === "why" ? <ol data-testid="atlas-why" style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 6 }}>
        {a.people.map(p => <li key={p.donorId} data-testid="atlas-why-person" style={{ fontSize: 13.5, lineHeight: 1.4, color: T.ink }}>
          <button type="button" style={{ ...link, fontWeight: 700 }} onClick={() => onGo({ tab: "donor", donorId: p.donorId })}>{p.name}</button>
          {p.cents > 0 && <span data-testid="atlas-why-stake" style={{ fontVariantNumeric: "tabular-nums" }}> · {p.atStake} {a.stakeWord || "at stake"}</span>}
          <div style={quiet}>{p.reason}</div></li>)}
      </ol> : <ol style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 4 }}>
        {a.people.map(p => <li key={p.donorId} data-testid="atlas-list-person" style={{ fontSize: 13.5, lineHeight: 1.4, color: T.ink }}>
          <button type="button" style={{ ...link, fontWeight: 700 }} onClick={() => onGo({ tab: "donor", donorId: p.donorId })}>{p.name}</button>
          {/* ATLAS-4: what matched the question first; lifetime second, quieter */}
          {p.amount ? <><span data-testid="atlas-list-amount" style={{ fontSize: 13.5, color: T.ink }}> · {p.amount}</span>
            <span style={{ ...quiet, fontSize: 12 }}> · {p.lifetime}</span></> : <span style={quiet}> · {p.reason}</span>}</li>)}
      </ol>}
      {a.type === "why" && a.totalCents > 0 && <div data-testid="atlas-why-total" title={a.definition} style={{ fontSize: 13, color: T.ink, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
        {a.more > 0 ? `These ${a.people.length}: ${a.total} ${a.stakeWord || "at stake"}` : `Together: ${a.total} ${a.stakeWord || "at stake"}`}</div>}
      {footer}
      {/* FIX-89 item 6: one gift or all their gifts, and the other reading one press away */}
      {(a.choices || []).length > 0 && choices(a.choices)}
      {err && <div role="alert" style={quiet}>{err}</div>}
    </div>
  );
}
