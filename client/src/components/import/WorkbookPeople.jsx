// FIX-194 · what the workbook's preview says about people its People sheet doesn't name. The words are shared/workbookPeopleWords.js.
import { T } from "../shared";
import { addedWords, emailMarkWords } from "../../../../shared/workbookPeopleWords.js";

const line = { fontSize: 12.5, color: T.ink, marginTop: 6 }, row = { fontSize: 12, padding: "1px 0", overflowWrap: "anywhere" };
// "3 people" stands out, as on the line above it
const Head = ({ of }) => { const [, n, rest] = /^(\S+ \S+)(.*)$/.exec(of); return <><strong>{n}</strong>{rest}</>; };
const Rows = ({ w }) => <>{w.rows.map((r, i) => <div key={i} style={row}>{r}</div>)}{w.more && <div style={row}>{w.more}</div>}</>;

export function AddedPeople({ sub, here }) {
  const w = addedWords(sub, here);
  return w && <div data-testid="wb-people-added" style={line}><Head of={w.head} />
    <details style={{ marginTop: 4 }}><summary style={{ cursor: "pointer" }}>{w.see}</summary><Rows w={w} /></details></div>;
}
export function EmailMarks({ sub, whose }) {
  const w = emailMarkWords(sub, whose);
  return w && <div data-testid="wb-email-marks" style={line}><Head of={w.head} /><Rows w={w} /></div>;
}
export const SecondSheet = ({ of }) => (of ? <div data-testid={`wb-second-${of.sheet}`} style={{ fontSize: 12.5, color: T.ink, background: T.gold100, border: `1px solid ${T.gold300}`, borderRadius: 8, padding: "8px 12px", marginTop: 8, lineHeight: 1.5 }}>{of.text}</div> : null);
