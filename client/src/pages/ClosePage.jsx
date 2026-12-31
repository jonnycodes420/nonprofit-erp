// BILL-1 item 2 · /close/:token. WHAT A CLOSE LINK OPENS.
// The price, how often it is billed and the day of the first charge, exactly as agreed, then Stripe's card page. A link
// that can't be used says so, and that nothing was charged. Opening this page changes nothing.
import { useEffect, useState } from "react";
import { StewardLogo } from "../components/StewardLogo";   // LOGO-1
import { useParams } from "react-router-dom";
import { apiFetch } from "../api";

const C = { ink: "#0F1A12", white: "#FFFFFF", cream: "#F0EDE6", emerald: "#0D5C3A", muted: "#5a554f" };
const SERIF = "var(--font-serif)";
const card = { background: C.white, borderRadius: 12, padding: "24px 24px", boxShadow: "0 1px 2px rgba(15,26,18,0.08)" };

function Shell({ children }) {
  return (
    <main style={{ minHeight: "100vh", background: C.cream, fontFamily: "var(--font-sans)", color: C.ink }}>
      <div style={{ maxWidth: 560, margin: "0 auto", padding: "28px 16px 64px" }}>
        <div style={{ marginBottom: 20 }}><StewardLogo height={26} /></div>
        {children}
      </div>
    </main>
  );
}
const h1 = { fontFamily: SERIF, fontWeight: 400, fontSize: 26, margin: "0 0 8px", lineHeight: 1.2 };

export default function ClosePage() {
  const { token } = useParams();
  const [d, setD] = useState(null);
  const [gone, setGone] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const path = `/public/close/${encodeURIComponent(token)}`;
  useEffect(() => {
    apiFetch(path).then(setD).catch(e => setGone((e && e.message) || "This link couldn't be opened. Nothing was charged."));
  }, [path]);
  const go = async () => {
    setBusy(true); setErr("");
    try { const r = await apiFetch(`${path}/checkout`, { method: "POST", body: "{}" }); window.location.assign(r.checkoutUrl); }
    catch (e) { setErr((e && e.message) || "The card page couldn't be opened. Nothing was charged."); setBusy(false); }
  };
  if (gone) return <Shell><div style={card} data-testid="close-gone"><h1 style={h1}>This link can't be used</h1><p style={{ margin: 0, lineHeight: 1.6 }}>{gone}</p></div></Shell>;
  if (!d) return <Shell><div style={card}>Opening…</div></Shell>;
  if (d.state === "completed") return <Shell><div style={card} data-testid="close-completed"><h1 style={h1}>{d.orgName} is set up</h1><p style={{ margin: 0, lineHeight: 1.6 }}>{d.message}</p></div></Shell>;
  const line = (k, v, id, sub) => (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 16, padding: "11px 0", borderTop: "1px solid #ddd9d0" }}>
      <dt style={{ color: C.muted, fontSize: 14, whiteSpace: "nowrap" }}>{k}</dt>
      <dd data-testid={id} style={{ margin: 0, textAlign: "right", fontWeight: 600, fontSize: 15 }}>{v}{sub && <div style={{ fontWeight: 400, fontSize: 12.5, color: C.muted, marginTop: 2 }}>{sub}</div>}</dd>
    </div>
  );
  return (
    <Shell>
      <div style={card} data-testid="close-terms">
        <h1 style={h1}>Steward for {d.orgName}</h1>
        <p style={{ margin: "0 0 16px", lineHeight: 1.6 }}>Here is what was agreed. Next you save a card on Stripe's secure page.</p>
        <dl style={{ margin: 0 }}>
          {line("Plan", d.planName, "close-plan")}
          {line("Price", d.price, "close-price", d.billed)}
          {line("Today", d.today, "close-today", d.setup ? `The ${d.setup} setup fee, once` : "Nothing is charged today")}
          {line("First charge", `${d.firstChargeAmount} on ${d.firstCharge}`, "close-first-charge", d.rule)}
        </dl>
        <button type="button" data-testid="close-continue" onClick={go} disabled={busy}
          style={{ marginTop: 18, width: "100%", background: C.emerald, color: C.white, border: 0, borderRadius: 8, padding: "13px 18px", fontSize: 15, fontWeight: 600, fontFamily: "inherit", cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1 }}>
          {busy ? "Opening Stripe…" : "Save a card"}
        </button>
        {err && <p role="alert" data-testid="close-error" style={{ fontWeight: 600, margin: "12px 0 0", lineHeight: 1.5 }}>{err}</p>}
        <p style={{ fontSize: 12.5, color: C.muted, margin: "12px 0 0" }}>This link works until {d.linkEnds}.</p>
      </div>
    </Shell>
  );
}
