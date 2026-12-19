// HONEST-11 item 2 · ONE OF AN EVENT CARD'S FIGURES (Goal, Registered).
//
// A figure with rows behind it is a button that opens them; one with none (the
// goal) is a plain figure. Before, the goal was a disabled button reading
// "None set", which the fleet read as a dead control.
import { T } from "../shared";
import AmountInput from "../inputs/AmountInput";   // FIX-70 item 4: the one money box

const box = { background: T.bg, border: "1px solid " + T.bg3, borderRadius: 9, padding: "7px 9px", textAlign: "left" };
const head = { fontSize: 9.5, fontWeight: 800, color: T.ink3 };
const big = { fontSize: 14, fontWeight: 800, color: T.ink, fontFamily: "'DM Serif Display',serif", lineHeight: 1.25 };

export function EventCardFigure({ label, value, sentence, onOpen }) {
  const inner = <><div style={head}>{label}</div><div style={big}>{value}</div></>;
  const testid = "ev-card-" + label.toLowerCase();
  if (!onOpen) return <div data-testid={testid} title={sentence} style={box}>{inner}</div>;
  return (
    <button data-testid={testid} title={sentence} onClick={e => { e.stopPropagation(); onOpen(); }}
      style={{ ...box, fontFamily: "inherit", cursor: "pointer" }}>{inner}</button>);
}

// New event's "Goal ($)" field (Edit event carries it in its own field list).
export function EventGoalInput({ value, onChange, labelStyle, inputStyle }) {
  return (
    <div><label style={labelStyle} htmlFor="ev-new-goal">Goal ($)</label>
      <AmountInput id="ev-new-goal" data-testid="ev-new-goal" value={value} onChange={onChange}
        placeholder="What this event is aiming to raise" style={inputStyle} /></div>);
}
