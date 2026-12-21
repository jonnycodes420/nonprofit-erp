// IMPORT-14 item 1 · "IS THIS SOMEONE ALREADY HERE?", ASKED IN GROUPS.
// Round 2 asked 1,998 questions one by one with no way to answer them at once.
// The questions come grouped by why they were asked (server/imports/matchEvidence.js),
// each group with one answer for all, and "Treat every remaining one as someone
// new" sits at the top. One by one is still there, under each group. The matched
// list shows every person matched, with the reason: nobody is matched unshown.
import { useState } from "react";
import { T } from "../shared";

const n = (k, one, many) => `${Number(k).toLocaleString("en-US")} ${k === 1 ? one : many || one + "s"}`;
const btn = on => ({ background: on ? T.greenDk : T.white, color: on ? T.onFill : T.ink, border: on ? "none" : "1px solid " + T.bg3,
  borderRadius: 9, padding: "6px 12px", fontWeight: 800, fontSize: 12.5, cursor: "pointer", fontFamily: "inherit" });
const box = { background: T.white, border: "1px solid " + T.gold500, borderRadius: 10, padding: "12px 14px" };
const PAGE = 50;

export function PeopleQuestions({ u, answers, setAnswers, disabled }) {
  const qs = (u && u.questions || []).filter(q => q.kind === "person");
  const groups = (u && u.questionGroups) || [];
  const [shown, setShown] = useState({});
  if (!qs.length && !answers.peopleRest && !Object.keys(answers.peopleGroups || {}).length) return null;
  const picks = answers.people || {};
  const setGroup = (g, v) => setAnswers(a => ({ ...a, peopleGroups: { ...(a.peopleGroups || {}), [g]: v } }));
  const setPerson = (key, v) => setAnswers(a => ({ ...a, people: { ...(a.people || {}), [key]: v } }));
  const rest = answers.peopleRest === "new";
  return (
    <div style={box} data-testid="sheet-people-questions">
      <div style={{ fontSize: 13, fontWeight: 800, color: T.ink, margin: "0 0 6px" }}>
        {qs.length ? `${n(qs.length, "person", "people")} in this file might already be in Steward` : "Your answers about who is already in Steward"}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
        <button type="button" style={btn(rest)} disabled={disabled} data-testid="sheet-people-rest-new"
          onClick={() => setAnswers(a => ({ ...a, peopleRest: rest ? undefined : "new" }))}>Treat every remaining one as someone new</button>
      </div>
      {groups.map(g => {
        const mine = qs.filter(q => q.group === g.group);
        const chosen = (answers.peopleGroups || {})[g.group];
        const limit = shown[g.group] || 0;
        return (
          <div key={g.group} style={{ borderTop: "1px solid " + T.hair, padding: "8px 0", fontSize: 13 }} data-testid={`sheet-people-group-${g.group}`}>
            <div style={{ fontWeight: 700 }}>{`${g.text}: ${n(g.count, "person", "people")}`}</div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
              <button type="button" style={btn(chosen === "new")} disabled={disabled} data-testid={`sheet-people-group-${g.group}-new`}
                onClick={() => setGroup(g.group, "new")}>{g.count === 1 ? "This one is someone new" : `These ${g.count.toLocaleString("en-US")} are someone new`}</button>
              {g.suggested > 0 && <button type="button" style={btn(chosen === "suggested")} disabled={disabled} data-testid={`sheet-people-group-${g.group}-suggested`}
                onClick={() => setGroup(g.group, "suggested")}>{`Match ${g.suggested === 1 ? "this one" : `these ${g.suggested.toLocaleString("en-US")}`} as suggested`}</button>}
            </div>
            {mine.length > 0 && (
              <details style={{ marginTop: 6 }} onToggle={e => { if (e.currentTarget.open && !limit) setShown(s => ({ ...s, [g.group]: PAGE })); }}>
                <summary style={{ cursor: "pointer", fontSize: 12 }}>One by one</summary>
                {mine.slice(0, limit).map(q => (
                  <div key={q.id} style={{ padding: "6px 0", borderTop: "1px dashed " + T.hair }}>
                    <div>{q.text}</div>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
                      {(q.options || []).map(o => <button type="button" key={o.key} style={{ ...btn(picks[q.key] === o.key), padding: "5px 9px", fontSize: 12 }} disabled={disabled}
                        onClick={() => setPerson(q.key, o.key)}>{o.label}{q.suggested === o.key ? " (suggested)" : ""}</button>)}
                    </div>
                  </div>))}
                {mine.length > limit && <button type="button" style={{ ...btn(false), marginTop: 6 }} onClick={() => setShown(s => ({ ...s, [g.group]: limit + PAGE }))}>{`Show ${Math.min(PAGE, mine.length - limit)} more`}</button>}
              </details>
            )}
          </div>);
      })}
    </div>
  );
}

export function MatchedList({ u }) {
  const m = u && u.matchedList;
  if (!m || !m.count) return null;
  const reasons = Object.entries(m.byReason).map(([why, k]) => `${k.toLocaleString("en-US")} by ${why}`).join(", ");
  return (
    <details style={{ fontSize: 12, color: T.ink }} data-testid="sheet-matched-list">
      <summary style={{ cursor: "pointer" }}>{`${n(m.count, "person", "people")} already in Steward (${reasons}). See who`}</summary>
      {m.rows.map((r, i) => <div key={i}>{`Row ${String(r.line).split(":").pop()}: ${r.name} is ${r.to || "a person in Steward"}, ${r.why}`}</div>)}
      {m.count > m.rows.length && <div>{`and ${(m.count - m.rows.length).toLocaleString("en-US")} more, matched the same ways.`}</div>}
    </details>
  );
}
