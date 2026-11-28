// NUMBERS-11 item 5 (W-1128-Finance-03) · A REQUIRED FIELD SAYS IT'S REQUIRED.
// Recording a refund with no Reason "did nothing": the dialog's one line of error sat under the
// fields while the cursor stayed on the button, so nothing on screen pointed at what was missing.
// One rule for every dialog: a submit with a field missing puts that field's own message beside it
// (FieldMsg, linked by aria-describedby and aria-invalid) and the cursor in it.
//
//   const req = useRequired();
//   <input {...req.field("reason")} .../>  <FieldMsg {...req.msg("reason")}/>
//   if (!req.check([["reason", !!f.reason.trim(), "Say why it is being refunded."]])) return;
import { useRef, useState } from "react";

let seq = 0;
export function useRequired() {
  const [missing, setMissing] = useState({});   // key -> message
  const els = useRef({});
  const base = useRef(null);
  if (base.current === null) base.current = "req" + (++seq);
  const idOf = k => `${base.current}-${k}`;
  // Checks in order; the first missing field takes the cursor. Answers true when nothing is missing.
  const check = rules => {
    const m = {}; let first = null;
    for (const [k, okay, message] of rules) if (!okay) { m[k] = message; if (first === null) first = k; }
    setMissing(m);
    if (first !== null) {
      const el = els.current[first];
      if (el && el.focus) { el.focus({ preventScroll: true }); if (el.scrollIntoView) el.scrollIntoView({ block: "nearest" }); }
    }
    return first === null;
  };
  // A field's message goes once it is filled in.
  const clear = k => setMissing(p => { if (!p[k]) return p; const n = { ...p }; delete n[k]; return n; });
  const field = k => ({
    ref: el => { els.current[k] = el; },
    "aria-invalid": missing[k] ? "true" : undefined,
    "aria-describedby": missing[k] ? idOf(k) : undefined,
    onInput: () => clear(k),
  });
  const msg = k => ({ id: idOf(k), text: missing[k] || null });
  return { check, field, msg, clear, missing };
}
