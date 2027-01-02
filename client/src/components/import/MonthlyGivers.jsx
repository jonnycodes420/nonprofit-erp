// FIX-292 · What people give each month, said on the import screens: who gets the mark, and every row that doesn't, by its line.
// The words are shared/monthlyGivers.js's, so the preview, the button and the receipt say the same thing.
import { T } from "../shared";
import { monthlyWords, notGiftsWords, otherLine, othersWords } from "../../../../shared/monthlyGivers.js";

export { monthlyWords };

const line = { fontSize: 12, color: T.ink, lineHeight: 1.5 };

// Rows of a monthly givers sheet that mark nobody: [{ sheet, line, who, sentence }]
export function NotMarked({ rows, testid, style }) {
  if (!rows || !rows.length) return null;
  const list = (from, to) => rows.slice(from, to).map((o, i) => <div key={i} data-testid={`${testid}-row`} style={{ overflowWrap: "anywhere" }}>{o.sentence}</div>);
  return (
    <div data-testid={testid} style={{ ...line, ...style }}>
      <div>{othersWords(rows.length)}</div>
      {list(0, 5)}
      {rows.length > 5 && <details><summary style={{ cursor: "pointer" }}>See {(rows.length - 5).toLocaleString("en-US")} more</summary>{list(5, 500)}
        {rows.length > 500 && <div>And {(rows.length - 500).toLocaleString("en-US")} more.</div>}</details>}
    </div>
  );
}

// The line under a sheet's name in "What each sheet is".
export function MonthlySheetNote({ u, sheet }) {
  const s = ((u.monthlyGivers || {}).sheets || []).find(x => x.sheet === sheet);
  if (!s) return null;
  return (
    <span data-testid="sheet-monthly-note" style={{ ...line, color: T.ink3, display: "block" }}>
      What people give each month. Steward marks them as monthly givers and adds no gifts from this sheet.
      {s.chosen && <b data-testid="sheet-monthly-not-gifts" style={{ display: "block", color: T.brassText }}>{notGiftsWords(s)}</b>}
    </span>
  );
}

// The preview's own layer: what the Layer in SpreadsheetImport shows.
export const monthlyLayer = m => ({
  main: m.people ? monthlyWords(m) : "Nobody to mark as a monthly giver",
  sub: "Marked for your staff. No gifts are added from this sheet, and nobody is charged.",
  notes: m.others.length ? [<NotMarked key="o" testid="sheet-monthly-others" rows={m.others.map(o => ({ ...o, sentence: otherLine(o, m.sheets.length > 1) }))} />] : [],
});

export function MonthlyReceipt({ m }) {
  if (!m) return null;
  return (
    <div data-testid="sheet-result-monthly" style={{ ...line, marginTop: 6 }}>
      {m.lines.map(x => <div key={x}>{x}</div>)}
      <NotMarked testid="sheet-result-monthly-others" rows={m.others} style={{ marginTop: 4 }} />
    </div>
  );
}
