// email-builder/AskBox.jsx · FIX-125. "DOES THIS EMAIL ASK FOR MONEY?", under "Who it goes to".
// Shown only when somebody in the audience is marked do not ask for money. What Steward found, in
// one line, and her two choices. The rule and the words are shared/asksForGift.js, which the send
// reads too; her answer is kept on the campaign's audience (segment.asks).
import { T } from "../shared";
import { ASK_HEADING, NO_LABEL, yesLabel } from "../../../../shared/asksForGift.js";

export default function AskBox({ read, marked, disabled, onAnswer, style }) {
  if (!read || !(marked > 0)) return null;
  const choice = (val, on, label) => (
    <label style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 8, cursor: disabled ? "default" : "pointer" }}>
      <input type="radio" name="asks-for-gift" data-testid={"ask-" + val} checked={on} disabled={disabled} onChange={() => onAnswer(val)}
        style={{ margin: "2px 0 0", width: 14, height: 14, flexShrink: 0, accentColor: T.greenLine }} />
      <span>{label}</span>
    </label>);
  return (
    <div role="radiogroup" aria-label={ASK_HEADING} data-testid="asks-for-gift" data-marked={marked} data-asks={read.asks} data-answered={read.answered || ""} style={{ ...style, fontSize: 13, marginTop: 8 }}>
      <b>{ASK_HEADING}</b>
      <div data-testid="ask-why">{read.why}</div>
      {choice("yes", read.asks, yesLabel(marked))}
      {choice("no", !read.asks, NO_LABEL)}
    </div>
  );
}
