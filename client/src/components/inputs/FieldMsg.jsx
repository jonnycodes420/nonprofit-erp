// NUMBERS-11 item 5 · the message beside a required field that was left empty (lib/required.js).
import { T } from "../shared";

export default function FieldMsg({ id, text }) {
  if (!text) return null;
  return <div id={id} role="alert" data-testid="field-msg"
    style={{ fontSize: 12.5, fontWeight: 600, color: T.ink, lineHeight: 1.4, marginTop: 5, paddingLeft: 8, borderLeft: "3px solid " + T.gold500 }}>{text}</div>;
}
