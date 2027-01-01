// client/src/components/qbo/CustomerAsk.jsx · FIX-296 item 4. "IS THIS THE SAME PERSON?", ANSWERED.
//
// QuickBooks has a customer with this person's name or email, and not both. The question is the row's own sentence; these are
// its two answers. The gift waits until somebody presses one, and auto-sync never does.
export default function CustomerAsk({ x, busy, btn, onAnswer }) {
  return (<>
    <button type="button" data-testid="qbo-same-person" disabled={busy} title={x.ask.customerName ? `${x.ask.customerName} in QuickBooks` : undefined} style={btn} onClick={() => onAnswer(true)}>Same person</button>
    <button type="button" data-testid="qbo-new-customer" disabled={busy} style={btn} onClick={() => onAnswer(false)}>Add a new customer</button>
  </>);
}
