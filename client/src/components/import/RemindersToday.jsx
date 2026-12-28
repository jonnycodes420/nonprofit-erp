// components/import/RemindersToday.jsx · FIX-116. After an import: "12 people have
// a pledge visit in the next 7 days, so their reminders start today." One line for
// each reminder the file's people start today; nothing when it started none.
import { T } from "../shared";
import { importLine } from "../../../../shared/ownFieldWords.js";

// A big file goes up in parts, so the same reminder comes back once per part.
export function addReminders(list, more) {
  const out = (list || []).map(r => ({ ...r }));
  for (const r of more || []) {
    const had = out.find(x => x.key === r.key);
    if (had) had.n += r.n; else out.push({ ...r });
  }
  return out;
}

export function RemindersToday({ list, style }) {
  if (!list || !list.length) return null;
  return (
    <div data-testid="import-reminders-today" style={{ fontSize: 13.5, color: T.ink, lineHeight: 1.6, marginBottom: 16, ...style }}>
      {list.map(r => <div key={r.key}>{importLine(r)}</div>)}
    </div>
  );
}
