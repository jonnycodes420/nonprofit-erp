// ORDER-5 item 1 · "CHOOSE A PASSWORD SO YOU CAN SIGN IN NEXT TIME".
//
// The signer of an order for a new org lands on /setup signed in by a one-time key, with no password she knows
// (server/onboard/firstPassword.js). The first thing she sees is the welcome screen (the mockup's screen 3): her
// org is ready, one password field (8 characters or more, show/hide), and the order she signed. "Skip for now"
// is allowed once; after it, /setup carries a brass line with the same field until she sets one.
import { useCallback, useEffect, useState } from "react";
import { apiFetch, API } from "../../api";
import { T } from "../../components/shared";

const SERIF = "'DM Serif Display',Georgia,serif";
const BTN = off => ({ background: T.green, color: T.white, border: 0, borderRadius: 10, padding: "13px 20px", fontSize: 15.5, fontWeight: 700,
  cursor: off ? "default" : "pointer", opacity: off ? 0.5 : 1, fontFamily: "inherit" });
const LINK = { background: "none", border: 0, padding: 0, color: T.green, fontWeight: 700, cursor: "pointer", fontSize: 14, fontFamily: "inherit" };

// { state: "loading" | "welcome" | "line" | "none", data, reload }
export function useFirstPassword() {
  const [data, setData] = useState(null);
  const reload = useCallback(() => apiFetch("/onboard/first-password").then(setData).catch(() => setData({ due: false })), []);
  useEffect(() => { reload(); }, [reload]);
  const state = !data ? "loading" : !data.due ? "none" : data.skipped ? "line" : "welcome";
  return { state, data, reload };
}

function PasswordField({ onSaved, label, min = 8, testid, button = "Set password and start setup" }) {
  const [pw, setPw] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const save = async e => {
    e.preventDefault();
    if (pw.length < min) { setMsg(`Your password needs at least ${min} characters.`); return; }
    setBusy(true); setMsg(null);
    try { await apiFetch("/onboard/first-password", { method: "POST", body: JSON.stringify({ password: pw }) }); onSaved(); }
    catch (err) { setMsg((err && err.message) || "That didn't save. Try again."); setBusy(false); }
  };
  return (
    <form onSubmit={save} data-testid={testid}>
      <label htmlFor={`${testid}-input`} style={{ display: "block", fontSize: 14, fontWeight: 600, marginBottom: 6 }}>{label}</label>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <input id={`${testid}-input`} type={show ? "text" : "password"} value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password"
          data-testid={`${testid}-input`} style={{ flex: "1 1 220px", padding: "11px 12px", border: "1px solid rgba(15,26,18,.18)", borderRadius: 9, font: "inherit", color: T.ink, background: T.white }} />
        <button type="button" onClick={() => setShow(v => !v)} style={{ ...LINK, padding: "0 6px" }} aria-pressed={show} data-testid={`${testid}-show`}>{show ? "Hide" : "Show"}</button>
      </div>
      <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 6 }}>At least {min} characters.</div>
      {msg ? <p role="alert" style={{ margin: "8px 0 0", fontWeight: 600 }}>{msg}</p> : null}
      <button type="submit" disabled={busy} style={{ ...BTN(busy), marginTop: 14 }} data-testid={`${testid}-save`}>{busy ? "Saving…" : button}</button>
    </form>
  );
}

async function downloadPdf(number) {
  const r = await fetch(`${API}/onboard/order.pdf`, { headers: { Authorization: "Bearer " + localStorage.getItem("npe_token") } });
  if (!r.ok) return;
  const url = URL.createObjectURL(await r.blob());
  const el = document.createElement("a");
  el.href = url; el.download = `${number || "steward-order"}-signed.pdf`; el.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// The mockup's screen 3: the whole page, before setup.
export function Welcome({ data, onDone }) {
  const w = data.welcome || {};
  const o = w.order;
  const [busy, setBusy] = useState(false);
  const skip = async () => { setBusy(true); await apiFetch("/onboard/first-password/skip", { method: "POST", body: "{}" }).catch(() => {}); onDone(); };
  const row = (k, v) => <div style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "10px 0", borderTop: "1px solid rgba(15,26,18,.1)", fontSize: 14, flexWrap: "wrap" }}><span style={{ color: T.ink3 }}>{k}</span><span style={{ fontWeight: 600, textAlign: "right" }}>{v}</span></div>;
  return (
    <div style={{ minHeight: "100vh", background: T.bg, color: T.ink, fontFamily: "'DM Sans',system-ui,sans-serif", fontSize: 15, lineHeight: 1.55 }} data-testid="first-password-welcome">
      <div style={{ background: T.ink, color: T.white, padding: "16px 24px", fontFamily: SERIF, fontSize: 22 }}>Steward</div>
      <main style={{ maxWidth: 560, margin: "0 auto", padding: "32px 16px 64px" }}>
        <h1 style={{ fontFamily: SERIF, fontWeight: 400, fontSize: 32, margin: "0 0 8px", lineHeight: 1.15 }}>Welcome to Steward{w.firstName ? `, ${w.firstName}` : ""}.</h1>
        <p style={{ color: T.ink3, margin: "0 0 22px" }}>{w.orgName || "Your organization"}'s account is ready.{o && o.firstChargeOn ? ` Your plan starts ${o.firstChargeOn}, and until then everything is free to use.` : ""}</p>
        <div style={{ background: T.white, borderRadius: 12, padding: "22px 22px", marginBottom: 16 }}>
          <PasswordField label="Choose a password so you can sign in next time" min={data.minLength || 8} onSaved={onDone} testid="first-password" />
          <button type="button" onClick={skip} disabled={busy} style={{ ...LINK, marginTop: 14, fontWeight: 600, color: T.ink3 }} data-testid="first-password-skip">Skip for now</button>
        </div>
        {o ? <div style={{ background: T.white, borderRadius: 12, padding: "12px 22px" }} data-testid="first-password-order">
          {row("Order", `${o.number} · signed`)}
          {row("Plan", `${o.plan}${o.reason ? ` · ${o.reason}` : ""}`)}
          {row("First charge", `${o.firstChargeOn}${o.card ? ` · ${o.card}` : ""}`)}
          {row("Signed copy", <button type="button" style={LINK} onClick={() => downloadPdf(o.number)} data-testid="first-password-pdf">Download PDF</button>)}
        </div> : null}
      </main>
    </div>
  );
}

// After "Skip for now": a brass line at the top of /setup with the same field, until she sets one.
export function PasswordLine({ data, onDone }) {
  return (
    <div role="status" data-testid="first-password-line" style={{ border: `2px solid ${T.gold}`, background: T.white, borderRadius: 12, padding: "16px 18px", marginBottom: 18 }}>
      <div style={{ fontWeight: 700, marginBottom: 10 }}>You haven't set a password yet.</div>
      <PasswordField label="Choose one so you can sign in next time" min={data.minLength || 8} onSaved={onDone} testid="first-password-line" button="Set password" />
    </div>
  );
}
