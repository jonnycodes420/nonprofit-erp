// fundraising/ackBacklog.js · HONEST-6 item 2. THE ACKNOWLEDGMENTS BACKLOG, RE-READ WHEN A THANK-YOU MOVES.
//
// Fleet: "a '188 gifts waiting' sentence that never updates with Mark sent or Undo". Acknowledgments read its backlog
// (GET /acknowledgments/backlog: the gifts, and the sentence "N of the M gifts waiting … arrived more than 7 days ago")
// once, when it opened. A thank-you marked sent, its Undo, or any gift or draft change now re-reads it; the gifts she
// had ticked stay ticked, and a gift new to the list is ticked as on first load (it has an address, and is not deceased or marked do not contact or do not mail).
// FIX-236: once she has pressed Preview or Print (`printed`), a gift that arrives later comes in unticked: its letter wasn't in it.
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../../api";
import { useChanged } from "../../lib/changes";
import { THANK_YOUS_CHANGED } from "../ThankYouDrafts";

export function useAckBacklog() {
  const [data, setData] = useState(null);
  const [sel, setSel] = useState(() => new Set());
  const shown = useRef(null);
  shown.current = data;
  const printed = useRef(false);
  const reread = () => apiFetch("/acknowledgments/backlog").then(r => {
    const was = new Set(((shown.current && shown.current.gifts) || []).map(g => g.id));
    setSel(s => new Set((r.gifts || []).filter(g => (was.has(g.id) ? s.has(g.id) : !printed.current && g.hasAddress && !g.deceased && !g.doNotContact && !g.doNotMail)).map(g => g.id)));
    setData(r);
  }).catch(() => {});
  useEffect(() => {
    window.addEventListener(THANK_YOUS_CHANGED, reread);
    return () => window.removeEventListener(THANK_YOUS_CHANGED, reread);
  }, []);
  useChanged(["draft", "gift"], () => reread(), null, 150);
  return { data, setData, sel, setSel, reread, printed };
}
