// Settings, Brand kit, Address and tax words · FIX-88 item 2. THE QUESTIONS EMAIL.
//
// Every giving page prints "Questions" and an address. Publishing refused a page whose address was still a placeholder, and
// no Settings screen showed it (it was edited only in the portal editor). It is kept here now: portal_settings.contact_email,
// the one value the pages, the portal and the refusal (server/give/publishCheck.js) all read.
import { useState, useEffect, useRef } from "react";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { useChanged } from "../../lib/changes";   // the portal editor saves the same address
import { errorMessage } from "../../lib/domainError";
import { isPlaceholderEmail } from "../../../../shared/placeholderCopy.js";

const card = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 12, padding: "16px 18px", marginTop: 14 };
const field = { width: "100%", boxSizing: "border-box", border: "1px solid " + T.bg3, borderRadius: 8, padding: "9px 10px", fontSize: 13.5, fontFamily: "inherit", background: T.white, color: T.ink };
const btn = { background: T.greenDk, color: T.onFill, border: "none", borderRadius: 8, padding: "8px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function QuestionsEmail({ isAdmin, isReadOnly }) {
  const [saved, setSaved] = useState(null);   // null while it loads, false when it could not
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const typed = useRef(false);   // a change saved elsewhere never replaces what she is typing
  const read = () => apiFetch("/portal-settings").then(p => { const e = (p && p.contact_email) || ""; setSaved(e); if (!typed.current) setV(e); }).catch(() => setSaved(s => (s === null ? false : s)));
  useEffect(() => { read(); }, []);
  useChanged(["org"], read);
  const can = isAdmin && !isReadOnly, email = v.trim(), stand = saved && isPlaceholderEmail(saved);
  const bad = email && !EMAIL.test(email) ? "Write a whole email address, like the one on your website." : email && isPlaceholderEmail(email) ? "That is an example address. Use one your donors can write to." : "";
  const save = async () => {
    setBusy(true); setMsg("");
    try { await apiFetch("/portal-settings", { method: "PUT", body: JSON.stringify({ contactEmail: email }) }); typed.current = false; setSaved(email); setV(email); setMsg(email ? "Saved. Your giving pages print it now." : "Saved. Your giving pages print no questions line."); }
    catch (e) { setMsg(errorMessage(e, "The questions email could not be saved.")); }
    setBusy(false);
  };
  return (
    <div data-testid="questions-email" style={card}>
      <label htmlFor="questions-email" style={{ display: "block", fontSize: 11, fontWeight: 700, color: T.ink3, marginBottom: 8 }}>Questions email</label>
      {saved === false ? <div style={{ fontSize: 13, color: T.ink2 }}>The questions email could not be loaded.</div> : <>
        <input id="questions-email" type="email" value={v} maxLength={200} disabled={!can || saved === null} onChange={e => { typed.current = true; setV(e.target.value); setMsg(""); }} style={field} />
        <div style={{ fontSize: 12, color: T.ink3, marginTop: 8, lineHeight: 1.5 }}>Your giving pages print it at the foot, for a donor with a question. A page can't be published while it is an example address.</div>
        {stand && !msg && <div data-testid="questions-email-placeholder" style={{ fontSize: 13, color: T.brassText, marginTop: 6 }}>This is still an example address, so no donor sees it.</div>}
        {can && <div style={{ marginTop: 10 }}><button type="button" style={{ ...btn, opacity: busy || bad || email === saved ? 0.6 : 1 }} disabled={busy || !!bad || email === saved}
          title={bad || (email === saved ? "Nothing has changed" : busy ? "Saving" : undefined)} data-testid="questions-email-save" onClick={save}>{busy ? "Saving" : "Save questions email"}</button></div>}
      </>}
      {(bad || msg) && <div role="status" style={{ fontSize: 13, color: T.ink2, marginTop: 8 }}>{bad || msg}</div>}
    </div>
  );
}
