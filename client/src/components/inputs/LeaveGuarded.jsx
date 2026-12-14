// client/src/components/inputs/LeaveGuarded.jsx · FORMS-1 item 1. A form drawn in place, inside a larger
// component, gets lib/formLeave.js's guard without becoming a component of its own: the box is marked as a
// form (so typing in it holds a refresh, Back and a rail link), Escape inside it asks, and its Cancel calls
// the `leave` it is handed, which asks "Leave without saving?" when she has typed and closes it when not.
import { useFormLeave } from "../../lib/formLeave";

export default function LeaveGuarded({ onClose, dirty = false, children, ...rest }) {
  const { leave, guardProps } = useFormLeave(onClose, dirty);
  return <div {...rest} {...guardProps}>{typeof children === "function" ? children(leave) : children}</div>;
}
