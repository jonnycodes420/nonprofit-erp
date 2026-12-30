// client/src/lib/linkPicks.js · FIX-289, part 2. WHAT A "FINISH YOUR GIFT" LINK FILLS IN ON A GIVING FORM.
//
// The three-step form and the looks' form ask this once, as they open: the picks in this page's own address, as far as the form
// offers them (shared/giftPicks.js). The organization's plain form reads the same two functions in Donate.jsx, where its
// amounts arrive. `off`: the editor's preview, which reads no link.
import { useState } from "react";
import { picksFor, readPicks } from "../../../shared/giftPicks.js";

export function useLinkPicks(offers, off = false) {
  const [picks] = useState(() => (off ? {} : picksFor(readPicks(new URLSearchParams(window.location.search)), offers)));
  return picks;
}
