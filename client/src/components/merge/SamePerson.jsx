// client/src/components/merge/SamePerson.jsx · FIX-73 item 1. THIS PERSON IS ON FILE MORE THAN ONCE, SAID ON THEIR DRAFT.
//
// `sameAs` is the server's ({ ids, sentence }, shared/numbers/sameThanks.js): the other records with the same name and
// email. Compare and merge opens Data health's own compare screen on all of them; They are different people is its Not a
// duplicate. Either one settles the queue: one person has one draft, two people have one each.
import { lazy, Suspense, useState } from "react";
import { T } from "../shared";
import { apiFetch } from "../../api";
import { errorMessage } from "../../lib/domainError";
import { retryImport } from "../../lib/lazyRetry";   // FIX-83: a dropped file is asked for again, never a crashed page

const CompareGroup = lazy(() => retryImport(() => import("./CompareGroup")).then(m => ({ default: m.CompareGroup })));
const link = { background: "none", border: "none", padding: "4px 0", color: T.greenText, fontSize: 12.5, fontWeight: 700, textDecoration: "underline", textUnderlineOffset: 2, cursor: "pointer", fontFamily: "inherit" };

export function SamePerson({ donorId, sameAs, onChanged }) {
  const [comparing, setComparing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  if (!sameAs || !(sameAs.ids || []).length) return said ? <div role="status" style={{ fontSize: 12.5, color: T.ink3, marginTop: 4 }}>{said}</div> : null;
  const ids = [donorId, ...sameAs.ids];
  const different = async () => {
    setBusy(true); setSaid("");
    try {
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++)
        await apiFetch("/data-health/pairs/dismiss", { method: "POST", body: JSON.stringify({ a: ids[i], b: ids[j] }) });
      setSaid("Marked as different people. Each has their own thank-you."); onChanged && onChanged();
    } catch (e) { setSaid(errorMessage(e, "That could not be saved.")); }
    setBusy(false);
  };
  // FIX-75 item 1: the question at the top, Merge first; the longer why under it.
  return (
    <div data-testid="ty-same-person" role="note" style={{ fontSize: 12.5, color: T.ink, lineHeight: 1.5, borderLeft: "3px solid " + T.gold, paddingLeft: 8, marginTop: 6 }}>
      {sameAs.question && <div data-testid="ty-same-question" style={{ fontWeight: 700 }}>{sameAs.question}</div>}
      <div style={{ color: T.ink2 }}>{sameAs.sentence}</div>
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
        <button type="button" data-testid="ty-same-compare" style={link} onClick={() => setComparing(true)}>Merge</button>
        <button type="button" data-testid="ty-same-different" style={{ ...link, color: T.ink3 }} disabled={busy} onClick={different}>They are different people</button>
      </div>
      {said && <div role="status">{said}</div>}
      {comparing && <Suspense fallback={null}><CompareGroup ids={ids} onClose={() => setComparing(false)} onMerged={msg => { setComparing(false); setSaid(msg); onChanged && onChanged(); }} /></Suspense>}
    </div>
  );
}
