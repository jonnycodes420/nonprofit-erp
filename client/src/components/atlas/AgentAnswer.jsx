// atlas/AgentAnswer.jsx · AGENT-6. WHAT ATLAS FOUND WHEN IT LOOKED: THE FIGURES, THE PEOPLE, AND THE CHOICES.
//
// Under Atlas's sentence: each figure opens its rows, each name opens the person, "Open list" opens everyone who matched
// (the list is the shared one, AtlasAnswer.jsx), who was left out and why, and any question back to her as one press each.
import { T } from "../shared";
import { Figure } from "../Figure";
import { displayDate } from "../../../../shared/displayDate";

const quiet = { fontSize: 12.5, color: T.ink3, lineHeight: 1.45 };
const name = { background: "none", border: "none", padding: 0, font: "inherit", fontWeight: 700, color: T.ink, textAlign: "left", cursor: "pointer",
  textDecoration: "underline", textDecorationColor: T.bg3, textUnderlineOffset: 3 };
const valueOf = f => (f.kind === "money" ? (f.cents || 0) / 100 : f.kind === "percent" ? f.percent : f.count);

export function AgentFigures({ figures }) {
  if (!figures || !figures.length) return null;
  return (
    <dl data-testid="atlas-agent-figures" style={{ margin: 0, display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 12px", fontSize: 13 }}>
      {figures.map((f, i) => <div key={f.label + i} style={{ display: "contents" }}><dt style={quiet}>{f.label}</dt>
        <dd style={{ margin: 0, color: T.ink, fontVariantNumeric: "tabular-nums" }}><Figure variant="inline" kind={f.kind} value={valueOf(f)} label={f.label} definition={f.definition} source={f.source} figureKey={`atlas-agent-${f.source ? f.source.key : i}`} />
          {(f.period || f.basis) && <div data-testid="atlas-agent-figure-basis" style={quiet}>{[f.period && `${f.period}.`, f.basis].filter(Boolean).join(" ")}</div>}</dd></div>)}
    </dl>
  );
}

export function AgentPeople({ people, onGo }) {
  if (!people || !people.length) return null;
  return (
    <ol data-testid="atlas-agent-people" style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 8 }}>
      {people.map(p => <li key={p.donorId} data-testid="atlas-agent-person" data-donor={p.donorId} style={{ fontSize: 13.5, lineHeight: 1.4, color: T.ink }}>
        <button type="button" style={name} onClick={() => onGo({ tab: "donor", donorId: p.donorId })}>{p.name}</button>
        {p.life && <span data-testid="atlas-agent-lifetime"> · Lifetime{" "}
          <Figure variant="inline" kind="money" value={(p.life.cents || 0) / 100} label={`${p.name}: lifetime giving`} source={p.life.source} figureKey="atlas-agent-lifetime" why={false} /></span>}
        {p.figure && <span data-testid="atlas-agent-largest"> · {p.figure.label}{" "}
          <Figure variant="inline" kind="money" value={(p.figure.cents || 0) / 100} label={`${p.name}: ${String(p.figure.label || "largest gift").toLowerCase()}`} source={p.figure.source} figureKey="atlas-agent-largest" why={false} />
          {p.figure.on ? ` on ${displayDate(p.figure.on) || p.figure.on}` : ""}</span>}
        {p.reason && <div style={quiet}>{p.reason}</div>}
        {p.detail && <div data-testid="atlas-agent-detail" style={quiet}>{p.detail}</div>}</li>)}
    </ol>
  );
}
