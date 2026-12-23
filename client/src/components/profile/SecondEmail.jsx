// components/profile/SecondEmail.jsx · FIX-87 item 4. THE SECOND EMAIL SAYS WHAT IT IS.
//
// A merge keeps the other record's email as this one's second. Steward only ever mails the main email, so the second
// says so, and a person can make it the main one: the two trade places (PATCH /donors/:id/contact { swapEmails }).
import { useState } from "react";
import { apiFetch } from "../../api";
import { errorMessage } from "../../lib/domainError";

export const SECOND_EMAIL = "Second email";

export function SecondEmail({ donorId, isReadOnly, dim, button }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const swap = async () => {
    setBusy(true); setErr("");
    try { await apiFetch(`/donors/${encodeURIComponent(donorId)}/contact`, { method: "PATCH", body: JSON.stringify({ swapEmails: true }) }); }
    catch (e) { setErr(errorMessage(e, "That didn't save. The main email is unchanged.")); }
    setBusy(false);
  };
  return (
    <span data-testid="dp-second-email" style={{ display: "block", fontSize: 12, color: dim, marginTop: 2 }}>
      Steward never mails this one.{!isReadOnly && <>{" "}
        <button type="button" data-testid="dp-make-main" disabled={busy} onClick={swap} style={button}>{busy ? "Saving…" : "Make it the main email"}</button></>}
      {err && <span role="alert" style={{ display: "block" }}>{err}</span>}
    </span>
  );
}
