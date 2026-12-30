// client/src/components/inputs/AmountInput.jsx · FIX-70 item 4.
// THE ONE MONEY BOX. A drop-in for <input>: the same value and the same onChange(e) with e.target.value. It shows
// exactly what was typed and never takes a character out: "abc123" used to save $123, because a number input (or a
// strip-the-letters onChange) dropped the letters on the way in. A readable amount goes up as a plain number
// ("$1,250.00" is "1250.00"), anything else goes up as typed, and the box says what is wrong beside it. The form's
// save asks lib/amountInput.js amountsOk() first and sends nothing while a box says so.
import { useEffect, useId, useRef, useState } from "react";
import AMOUNT from "../../../../shared/numbers/typedAmount.js";
import { AMOUNT_CHECK } from "../../lib/amountInput";
export { amountsOk, typedCents } from "../../lib/amountInput";   // so a form needs one import

const str = v => (v === null || v === undefined ? "" : String(v));

// `hold`: the form saves by itself or keeps a number, so it hears only amounts that read.
// `quiet`: the form writes the sentence itself, beside its own label.
export default function AmountInput({ value, onChange, onBlur, inputRef, quiet = false, hold = false, ...rest }) {
  const [text, setText] = useState(str(value)), [left, setLeft] = useState(false);
  const last = useRef(str(value)), errId = useId();
  useEffect(() => {   // a value set from outside (a reset, another record, a filled-in remainder) replaces what is shown
    const was = AMOUNT.readTyped(last.current), now = AMOUNT.readTyped(value);
    if (str(value) !== last.current && !(was.cents != null && (now.cents || 0) === was.cents && (now.cents != null || now.blank))) { setText(str(value)); setLeft(false); }
    last.current = str(value);
  }, [value]);
  useEffect(() => {
    const check = () => setLeft(true);
    window.addEventListener(AMOUNT_CHECK, check);
    return () => window.removeEventListener(AMOUNT_CHECK, check);
  }, []);
  const { problem } = AMOUNT.readTyped(text);
  const say = problem && (left || !/^[\s$.,\-\d]*$/.test(text));   // "$" or "12." on the way to an amount isn't a mistake yet
  const change = e => {
    const t = e.target.value, r = AMOUNT.readTyped(t), up = r.problem ? t : r.blank ? "" : r.plain;
    setText(t);
    if (!(hold && r.problem)) last.current = up;
    const target = { value: up, name: rest.name, id: rest.id, type: "text" };
    if (onChange && !(hold && r.problem)) onChange({ target, currentTarget: target });
  };
  return (
    <>
      <input autoComplete="off" {...rest} ref={inputRef} type="text" inputMode="decimal" data-amount-input="" data-amount-bad={problem ? "" : undefined}
        value={text} onChange={change} onBlur={e => { setLeft(true); if (onBlur) onBlur(e); }} aria-invalid={say ? "true" : rest["aria-invalid"]} aria-describedby={say && !quiet ? errId : rest["aria-describedby"]} />
      {say && !quiet && <span id={errId} role="alert" data-testid="amount-input-error" style={{ display: "block", flexBasis: "100%", marginTop: 4, fontSize: 11.5, fontWeight: 600, lineHeight: 1.35, color: "inherit", textTransform: "none", letterSpacing: 0, whiteSpace: "normal" }}>{problem}</span>}
    </>
  );
}

// The same box for a form that keeps cents. onCents(cents), or onCents(null) when it is emptied. `refill`: an amount
// the form can't be without comes back into a box left empty.
export function CentsInput({ cents, onCents, refill = false, ...rest }) {
  const [n, setN] = useState(0);
  return <AmountInput key={n} {...rest} hold value={cents === null || cents === undefined ? "" : String(cents / 100)}
    onChange={e => onCents(AMOUNT.readTyped(e.target.value).cents ?? null)}
    onBlur={e => { if (refill && !e.target.value.trim()) setN(n + 1); }} />;
}
