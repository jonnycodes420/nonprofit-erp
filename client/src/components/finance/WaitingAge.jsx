// client/src/components/finance/WaitingAge.jsx · SCOPE-1 item 4. Moved here to keep Finance.jsx under its size limit.
import { T } from "../shared";
import { Figure } from "../Figure";
import { displayDate } from "../../../../shared/displayDate";

// SCOPE-1 item 4 (waves 31, 114, 133, 193): the waiting money has an age and a next step. The oldest waiting gift's date,
// how many are over 30 and over 90 days old (each opens its gifts, oldest first), and the step: match them to a bank
// deposit, the oldest first. Every figure is shared/numbers/ledgerStatus.js waitingAge.
export default function WaitingAge({ age, count, onDeposits }) {
  if (!age || !count) return null;
  const src = before => ({ key: "ledger-status", params: { status: "waiting", ...(before ? { before } : {}) } });
  return (
    <div data-testid="waiting-age" style={{ flex:"1 1 100%", fontSize:12.5, color:T.ink2, lineHeight:1.6 }}>
      {age.oldest ? <>The oldest gift waiting to post is from <strong data-testid="waiting-oldest">{displayDate(age.oldest)}</strong>. </> : null}
      <Figure variant="inline" kind="count" value={age.over30.n} unit={age.over30.n === 1 ? "gift" : "gifts"} label="Waiting to post more than 30 days" definition={`${age.sentence} Dated before ${displayDate(age.over30.olderThan)}.`} source={{ ...src(age.over30.olderThan), params: { ...src(age.over30.olderThan).params, measure: "count" } }} />
      {` (`}<Figure variant="inline" kind="money" value={age.over30.cents / 100} label="Waiting to post more than 30 days, dollars" definition={age.sentence} source={src(age.over30.olderThan)} />{`) have waited more than 30 days, and `}
      <Figure variant="inline" kind="count" value={age.over90.n} unit={age.over90.n === 1 ? "gift" : "gifts"} label="Waiting to post more than 90 days" definition={`${age.sentence} Dated before ${displayDate(age.over90.olderThan)}.`} source={{ ...src(age.over90.olderThan), params: { ...src(age.over90.olderThan).params, measure: "count" } }} />
      {` (`}<Figure variant="inline" kind="money" value={age.over90.cents / 100} label="Waiting to post more than 90 days, dollars" definition={age.sentence} source={src(age.over90.olderThan)} />{`) more than 90. `}
      <span data-testid="waiting-step">Match these to a bank deposit, the oldest first: <Figure variant="inline" kind="count" value={count} unit={count === 1 ? "gift waiting to post" : "gifts waiting to post"} label="Waiting to post, oldest first" definition={age.sentence} source={{ key: "ledger-status", params: { status: "waiting", measure: "count" } }} />{", then "}
        <button type="button" data-testid="waiting-to-deposits" onClick={onDeposits} style={{ background:"none", border:"none", padding:0, color:T.greenText, fontWeight:700, fontSize:12.5, cursor:"pointer", fontFamily:"inherit", textDecoration:"underline" }}>open the deposit sheet</button>.</span>
    </div>
  );
}


// SCOPE-1 item 1: Transactions' "How this compares" line (shared/numbers/txnScope.js compare).
export function TxnCompare({ scope, cmp }) {
  return <>
    {scope && <div data-testid="txn-scope" style={{ fontSize:12.5, color:T.ink3, lineHeight:1.55 }}>{scope}</div>}
    {cmp && cmp.sentence && <div data-testid="txn-compare" data-foots={cmp.foots == null ? "" : String(cmp.foots)} style={{ fontSize:12.5, color:T.ink2, lineHeight:1.55 }}>{cmp.sentence}</div>}
  </>;
}
