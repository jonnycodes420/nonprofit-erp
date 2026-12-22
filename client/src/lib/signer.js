// lib/signer.js · SETTINGS-1. Does anybody sign this organization's letters? One answer for the dot in Settings,
// the pop-up menu and the Who signs tab: GET /brand-kit's signatureSaved, which the server reads from the check
// that holds unsigned mail (server/core/signedBy.js). The number waiting is GET /thank-yous' own count, asked
// only when nobody signs. Saving a signer is an "org" change, so the dot goes without a reload.
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../api";
import { useChanged } from "./changes";
import { plural } from "../../../shared/countWords.js";

// null until it is read; { missing, name, waiting } after. `waiting` is null when there is no count to say.
export function useSigner(on = true) {
  const [s, setS] = useState(null);
  const turn = useRef(0);
  const read = () => {
    if (!on) return;
    const mine = ++turn.current, say = v => { if (mine === turn.current) setS(v); };
    apiFetch("/brand-kit").then(k => {
      if (!k) return;
      if (k.signatureSaved) { say({ missing: false, name: k.signatureName || "", waiting: null }); return; }
      say({ missing: true, name: "", waiting: null });
      apiFetch("/thank-yous").then(t => say({ missing: true, name: "", waiting: t && Number(t.count) > 0 ? Number(t.count) : null })).catch(() => {});
    }).catch(() => {});
  };
  useEffect(() => { read(); return () => { turn.current++; }; }, [on]);   // eslint-disable-line react-hooks/exhaustive-deps
  useChanged(["org"], read);
  return s;
}

export const waitingWords = s => (s && s.waiting ? `${s.waiting.toLocaleString("en-US")} ${plural(s.waiting, "thank-you")} ${s.waiting === 1 ? "is" : "are"} waiting.` : "Thank-yous wait until someone signs them.");
