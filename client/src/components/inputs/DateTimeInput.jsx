// client/src/components/inputs/DateTimeInput.jsx · FORMS-1 item 6. A DATE AND TIME THAT TAKES TYPED DIGITS.
//
// Fleet (10 Dec): "Auction datetime fields mangle typed digits." The auction's Opens and Closes were the
// browser's datetime-local control: typing 12202026 then 0630PM ran the time's digits into the year (its
// year takes six) and the field came back empty, at 390 and 1440. This is a drop-in for it: the same value
// ("YYYY-MM-DDTHH:MM", or "") and the same onChange(e) with e.target.value, drawn as the one date box
// (DateInput: MM/DD/YYYY, eight digits, a pasted ISO date) beside the one time box (TimeInput: "6:30pm",
// "18:30", "1830"). It hands a value up only when both halves are read; a time with no date waits.
import { useEffect, useRef, useState } from "react";
import DateInput from "./LazyDateInput";
import TimeInput from "./TimeInput";

const split = v => { const s = String(v || ""); return { day: s.slice(0, 10), time: s.length >= 16 ? s.slice(11, 16) : "" }; };

export default function DateTimeInput({ value, onChange, style, "aria-label": ariaLabel = "", disabled, testid }) {
  const [parts, setParts] = useState(split(value));
  const last = useRef(value || "");
  useEffect(() => {   // a value set from outside (a reset, another auction) replaces what is typed
    if ((value || "") !== last.current) { last.current = value || ""; setParts(split(value)); }
  }, [value]);
  const put = next => {
    setParts(next);
    const v = next.day && next.time ? `${next.day}T${next.time}` : "";
    if (v !== last.current) { last.current = v; if (onChange) onChange({ target: { value: v }, currentTarget: { value: v } }); }
  };
  const box = { ...(style || {}), minWidth: 0 };
  return (
    <span style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "flex-start" }} data-testid={testid}>
      <DateInput aria-label={`${ariaLabel} date`.trim()} value={parts.day} disabled={disabled} style={{ ...box, width: 130 }}
        onChange={e => put({ ...parts, day: e.target.value })} />
      <TimeInput aria-label={`${ariaLabel} time`.trim()} value={parts.time} disabled={disabled} style={{ ...box, width: 100 }}
        onChange={e => put({ ...parts, time: e.target.value })} />
    </span>
  );
}
