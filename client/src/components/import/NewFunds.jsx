// IMPORT-14 item 6 · FUNDS THE ORG DOESN'T HAVE ARE ASKED, NEVER MADE UNASKED.
// "2 funds aren't in Steward yet: Fund That Does Not Exist 2099, Buidling Fund".
// Each: Create it, or Put these gifts in… (a close existing name is suggested:
// Buidling → Building). Import waits until each is answered; "Create all N" is
// one click. Answers ride the commit as answers.newFunds (server/imports/fundsAsked.js).
import { T } from "../shared";

const btn = (on, suggested) => ({ background: on ? T.greenDk : T.white, color: on ? T.onFill : T.ink, border: on ? "none" : suggested ? "1px dashed " + T.greenLine : "1px solid " + T.bg3,
  borderRadius: 9, padding: "6px 12px", fontWeight: 800, fontSize: 12.5, cursor: "pointer", fontFamily: "inherit" });

export function NewFunds({ q, answers = {}, setAnswers, disabled }) {
  if (!q) return null;
  const picks = answers.newFunds || {};
  const pick = (k, v) => setAnswers(a => ({ ...a, newFunds: { ...(a.newFunds || {}), [k]: v } }));
  return (
    <div data-testid="sheet-new-funds" style={{ background: T.white, border: "1px solid " + T.gold500, borderRadius: 10, padding: "12px 14px" }}>
      <div style={{ fontSize: 13, fontWeight: 800, color: T.ink, margin: "0 0 6px" }}>{q.text}</div>
      <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5 }}>{q.hint}</div>
      {q.funds.length > 1 && (
        <button type="button" data-testid="sheet-new-funds-create-all" disabled={disabled} style={{ ...btn(q.funds.every(f => picks[f.key] === "create")), marginTop: 8 }}
          onClick={() => setAnswers(a => ({ ...a, newFunds: { ...(a.newFunds || {}), ...Object.fromEntries(q.funds.map(f => [f.key, "create"])) } }))}>
          {`Create all ${q.funds.length}`}
        </button>)}
      {q.funds.map(f => {
        const cur = picks[f.key];
        const into = cur && cur !== "create" ? cur : "";
        return (
          <div key={f.key} data-testid="sheet-new-fund" style={{ borderTop: "1px solid " + T.hair, padding: "8px 0", marginTop: 8, fontSize: 13 }}>
            <div><b>{f.name}</b> <span style={{ color: T.ink3, fontSize: 12 }}>· {f.sentence}</span></div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6, alignItems: "center" }}>
              <button type="button" data-testid="sheet-new-fund-create" aria-pressed={cur === "create"} disabled={disabled} style={btn(cur === "create")}
                onClick={() => pick(f.key, "create")}>Create it</button>
              {f.suggest && (
                <button type="button" data-testid="sheet-new-fund-suggest" aria-pressed={cur === f.suggest.id} disabled={disabled} style={btn(cur === f.suggest.id, !cur)}
                  onClick={() => pick(f.key, f.suggest.id)}>{`Put these gifts in ${f.suggest.name}`}</button>)}
              {q.orgFunds.length > 0 && (
                <select aria-label={`Put the gifts to ${f.name} in`} data-testid="sheet-new-fund-into" disabled={disabled} value={into}
                  onChange={e => e.target.value && pick(f.key, e.target.value)}
                  style={{ fontSize: 12.5, padding: "5px 8px", borderRadius: 8, border: "1px solid " + T.bg3, fontFamily: "inherit" }}>
                  <option value="">Put these gifts in…</option>
                  {q.orgFunds.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>)}
              {f.suggest && !cur && <span style={{ fontSize: 12, color: T.ink3 }}>{`Did you mean ${f.suggest.name}?`}</span>}
            </div>
          </div>);
      })}
    </div>
  );
}
