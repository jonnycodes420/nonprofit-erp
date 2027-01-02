// fundraising/ackBacklog.js · HONEST-6 item 2. THE ACKNOWLEDGMENTS BACKLOG, RE-READ WHEN A THANK-YOU MOVES.
//
// Fleet: "a '188 gifts waiting' sentence that never updates with Mark sent or Undo". Acknowledgments read its backlog
// (GET /acknowledgments/backlog: the gifts, and the sentence "N of the M gifts waiting … arrived more than 7 days ago")
// once, when it opened. A thank-you marked sent, its Undo, or any gift or draft change now re-reads it; the gifts she
// had ticked stay ticked, and a gift new to the list is ticked as on first load (startsTicked).
// FIX-236: once she has pressed Preview or Print (`printed`), a gift that arrives later comes in unticked: its letter wasn't in it.
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../../api";
import { useChanged } from "../../lib/changes";
import { THANK_YOUS_CHANGED } from "../ThankYouDrafts";

// Why a gift gets no letter or label unless she ticks it: `row` beside it, `short` in the line above the list (FIX-183). One rule:
// a gift starts ticked when it has none.
const WHY = [
  ["deceased", "Marked deceased: thank the family by hand", "marked deceased"],
  ["doNotContact", "Marked do not contact, so no letter", "marked do not contact"],
  ["doNotMail", "Marked do not mail, so no letter", "marked do not mail"],
  ["mailBack", "Mail to this address came back, so no letter", "mail came back"],
  ["noAddress", "No postal address, so no letter", "no postal address"],
];
export function noLetterWhy(g) {
  const w = WHY.find(([k]) => (k === "noAddress" ? !g.hasAddress : k === "mailBack" ? g.mailBack && g.hasAddress : g[k]));
  return w ? { key: w[0], row: w[1], short: w[2] } : null;
}
export const startsTicked = g => !noLetterWhy(g);
// "3 of these 9 get no letter or label: …": each person once. Somebody marked do not contact or do not mail whom she ticked
// by hand does get a letter, so they aren't in it.
export function noLetterLine(gifts, sel) {
  const none = gifts.filter(g => { const w = noLetterWhy(g); return w && !(/^doNot/.test(w.key) && sel.has(g.id)); });
  if (!none.length) return "";
  const people = [...new Map(none.map(g => [g.donorId || g.id, `${g.name} (${noLetterWhy(g).short})`])).values()], more = people.length - 3;
  return `${none.length} of these ${gifts.length} ${none.length === 1 ? "gets" : "get"} no letter or label: ${people.slice(0, 3).join(", ")}${more > 0 ? ` and ${more} more, named below` : ""}.`;
}

export function useAckBacklog() {
  const [data, setData] = useState(null);
  const [sel, setSel] = useState(() => new Set());
  const shown = useRef(null);
  shown.current = data;
  const printed = useRef(false);
  const reread = () => apiFetch("/acknowledgments/backlog").then(r => {
    const was = new Set(((shown.current && shown.current.gifts) || []).map(g => g.id));
    setSel(s => new Set((r.gifts || []).filter(g => (was.has(g.id) ? s.has(g.id) : !printed.current && startsTicked(g))).map(g => g.id)));
    setData(r);
  }).catch(() => {});
  useEffect(() => {
    window.addEventListener(THANK_YOUS_CHANGED, reread);
    return () => window.removeEventListener(THANK_YOUS_CHANGED, reread);
  }, []);
  useChanged(["draft", "gift"], () => reread(), null, 150);
  return { data, setData, sel, setSel, reread, printed };
}
