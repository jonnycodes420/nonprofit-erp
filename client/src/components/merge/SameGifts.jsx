// client/src/components/merge/SameGifts.jsx · FIX-63 item 4. "SAME GIFT?" ON THE COMPARE SCREEN.
//
// The fleet merged two copies of one person and got the same $2,686.20 gift twice. The server says which gifts both
// records hold (shared/numbers/sameGifts.js); this asks the question a connected source asks, in the same two words:
// Same gift keeps one copy, Two gifts keeps both. The same money starts on Same gift. A gift of the same amount and
// day but another fund or source starts on Two gifts. Nothing is removed that is not listed here.
import { T } from "../shared";
import SUMS from "../../../../shared/numbers/chosenSums.js";
import { displayDate } from "../../../../shared/displayDate.js";

const money = c => "$" + (Number(c || 0) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Pair `i` is one gift: her answer, else the server's own (the same money).
const isOne = (g, i, two) => !!g.removeId && (two[i] === undefined ? g.same : two[i] === false);
export const oneGiftIds = (list, two) => (list || []).filter((g, i) => isOne(g, i, two)).map(g => g.removeId);
export const lifetimeAfter = (sumCents, list, two) => SUMS.lifetimeAfterCents(sumCents, (list || []).filter((g, i) => isOne(g, i, two)));

// How many copies go from one record: `at` is its place in each pair (0 for the pair's first record, 1 for its second).
export const goingFrom = (list, two, at) => (list || []).filter((g, i) => isOne(g, i, two) && g.gifts[at].id === g.removeId).length;

const side = g => [g.fund, g.from].filter(Boolean).join(", ");

export function SameGifts({ list, two, onAnswer }) {
  if (!(list || []).length) return null;
  const btn = on => ({ background: on ? T.green100 : T.white, border: "1px solid " + (on ? T.greenDk : T.bg3), borderRadius: 8, padding: "5px 10px", fontSize: 12.5, fontWeight: on ? 700 : 400, color: T.ink, cursor: "pointer" });
  return (
    <div data-same-gifts data-testid="merge-same-gifts" style={{ background: T.gold50, border: `1px solid ${T.gold300}`, borderRadius: 8, padding: "8px 12px", marginBottom: 10 }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: T.ink }}>Same gift? ({list.length})</div>
      <div style={{ fontSize: 12.5, color: T.ink2, lineHeight: 1.5 }}>Both records hold {list.length === 1 ? "this gift" : "these gifts"}.{list.some(g => g.removeId) ? " Same gift keeps one copy and removes the other. Two gifts keeps both. Undoing the merge brings everything back." : ""}</div>
      <div style={{ maxHeight: 260, overflowY: "auto" }}>
        {list.map((g, i) => {
          const one = isOne(g, i, two), [x, y] = g.gifts;
          return (
            <div key={x.id + y.id} data-testid="merge-same-gift" data-answer={one ? "one" : "two"} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", borderTop: "1px solid " + T.gold300, padding: "7px 0", marginTop: 6 }}>
              <div style={{ flex: "1 1 240px", minWidth: 0, fontSize: 13, color: T.ink }}>
                <b>{money(g.cents)}</b> on {displayDate(g.date)}
                <div style={{ fontSize: 12, color: T.ink3 }}>{side(x) === side(y) ? `Both ${side(x)}.` : `One ${side(x)}. The other ${side(y)}.`}{g.why ? ` ${g.why}` : ""}</div>
              </div>
              {g.removeId && <div role="group" aria-label={`Is the ${money(g.cents)} on ${displayDate(g.date)} one gift?`} style={{ display: "flex", gap: 6 }}>
                <button type="button" data-testid="merge-one-gift" aria-pressed={one} style={btn(one)} onClick={() => onAnswer(i, false)}>Same gift</button>
                <button type="button" data-testid="merge-two-gifts" aria-pressed={!one} style={btn(!one)} onClick={() => onAnswer(i, true)}>Two gifts</button>
              </div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
