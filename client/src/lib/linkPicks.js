// client/src/lib/linkPicks.js · FIX-289, part 2. WHAT A "FINISH YOUR GIFT" LINK FILLS IN ON A GIVING FORM.
//
// The three-step form and the looks' form ask this once, as they open: the picks in this page's own address, as far as the form
// offers them (shared/giftPicks.js). The organization's plain form asks `ownFormPicks` in Donate.jsx, where its amounts arrive. `off`: the editor's preview, which reads no link.
import { useState } from "react";
import { picksFor, readPicks } from "../../../shared/giftPicks.js";

export function useLinkPicks(offers, off = false) {
  const [picks] = useState(() => (off ? {} : picksFor(readPicks(new URLSearchParams(window.location.search)), offers)));
  return picks;
}

// The organization's own form: which "how often", which button and what is typed, or null when the link names no "how often".
// Its amounts are in dollars, its word for once is "one-time", and it takes any "how often" and any amount.
export function ownFormPicks(params, { monthly, once }, usualIndex) {
  const picks = readPicks(params);
  if (!picks || !picks.frequency) return null;
  const mine = picks.frequency === "monthly" ? monthly : once;
  const at = picksFor(picks, { frequencies: [picks.frequency], amountsCents: mine.map(a => Math.round(a * 100)) });
  return { frequency: picks.frequency === "once" ? "one-time" : picks.frequency, preset: at.cents ? at.cents / 100 : mine[usualIndex(mine)], typed: at.typed || "" };
}
