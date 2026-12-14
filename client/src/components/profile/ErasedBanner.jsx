// components/profile/ErasedBanner.jsx · HONEST-11 item 5. AN ERASED RECORD SAYS SO.
//
// Fleet: two "Erased person" records were reachable by URL and global search but invisible to the Donors list. The
// rule is TRUTH-2's: an erased person is on no list and in no search (routes/search.js reads it too; SAFE-7: their gifts too), and a lookup by
// id still opens the record, because it is what holds their gifts. So the record, opened by its link, says what it is.
import { T } from "../shared";
import { fmtDay } from "../../lib/money";

export const erasedSentence = erasedAt =>
  `This person was erased${erasedAt ? ` on ${fmtDay(String(erasedAt).slice(0, 10))}` : ""}. Nothing can be added to or sent from their record, and they are in no list, group, journey or search.`;   // SAFE-7: each clause is now true (middleware/erasedGuard.js, shared/numbers/pickable.js)

export function ErasedBanner({ donor }) {
  if (!donor || !donor.erasedAt) return null;
  return (
    <div data-testid="dp-erased" role="status" style={{ background: T.white, border: "1px solid " + T.gold500, borderRadius: 10, padding: "10px 14px", margin: "12px 0 0", fontSize: 13, color: T.ink }}>
      {erasedSentence(donor.erasedAt)}
    </div>
  );
}
