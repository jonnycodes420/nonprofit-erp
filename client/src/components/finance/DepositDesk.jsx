// client/src/components/finance/DepositDesk.jsx · FIX-86 item 5. RECORD A DEPOSIT, AND THE DEPOSITS ALREADY RECORDED: one
// desk, in Finance (Deposits and payouts, Deposit sheet) and in Fundraising (Money in, Deposits) alike.
import { useState } from "react";
import { T, Card, SectionLabel } from "../shared";
import { DepositSheetModal } from "../DepositSheet";
import { DepositList } from "./DepositParts";

export default function DepositDesk({ isReadOnly, roTip, testid }) {
  const [open, setOpen] = useState(false);
  const [rev, setRev] = useState(0);
  const again = () => setRev(n => n + 1);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16, flexWrap: "wrap" }}>
        <div style={{ maxWidth: 600, fontSize: 13, color: T.ink2, lineHeight: 1.6 }}>
          Tick the checks and cash you already typed in, or key or photograph the bank slip. A slip has to add up to the
          cent before anything is recorded, and a gift already on file goes on the deposit and is never written twice.
          Nothing is sent.
        </div>
        <button onClick={() => !isReadOnly && setOpen(true)} disabled={isReadOnly} title={isReadOnly ? roTip || "View only" : undefined} data-testid={testid}
          style={{ background: isReadOnly ? T.bg2 : T.greenDk, border: "none", borderRadius: 10, padding: "10px 18px", color: isReadOnly ? T.ink3 : T.onFill, fontSize: 13, fontWeight: 700, cursor: isReadOnly ? "not-allowed" : "pointer", whiteSpace: "nowrap", fontFamily: "inherit" }}>
          Record a deposit
        </button>
      </div>
      <DepositList isReadOnly={isReadOnly} rev={rev} />
      {open && <DepositSheetModal onClose={() => { setOpen(false); again(); }} onRecorded={again} />}
    </div>
  );
}

export const DepositDeskCard = props => <Card><SectionLabel>Deposits</SectionLabel><DepositDesk {...props} /></Card>;
