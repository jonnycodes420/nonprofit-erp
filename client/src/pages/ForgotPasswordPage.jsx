import { useState } from "react";
import { StewardLogo } from "../components/StewardLogo";   // LOGO-1
import { Link } from "react-router-dom";
import "./passwordPages.css";
import { useFault, useTabTitle, focusHere, isEmail } from "../lib/formFault";   // FIX-298

// FIX-2 C — this surface's colours, named once (it keeps its own palette;
// see tests/fix2-c-hex.test.js for why a public surface does).
const PAL = {
  field: "#f8f6f0",
  fieldEdge: "#857c6b",
  ink: "#0f1a12",
  cream: "#f0ede6",
  white: "#ffffff",
  mist: "#f0ede6",
  emerald: "#0d5c3a",
  sageGrey: "#5a554f",
  off: "#6b7c72",
  terra100: "#f6e3dd",
  terra200: "#eac6b8",
  terra700: "#8a3a24",
};


const API = import.meta.env.VITE_API_URL || "https://nonprofit-erp-production.up.railway.app";

const INP = (extra = {}) => ({
  style: {
    width: "100%", background: PAL.field, border: "1px solid "+PAL.fieldEdge,
    borderRadius: 10, padding: "11px 14px", fontSize: 14, color: PAL.ink,
    boxSizing: "border-box", fontFamily: "var(--font-sans)",
    ...extra,
  },
});

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const fault = useFault();
  useTabTitle("Reset your password · Steward");

  async function submit(e) {
    e.preventDefault();
    if (!isEmail(email)) { fault.say("Please type your email address.", "email"); return; }
    setLoading(true); fault.say("");
    try {
      const res = await fetch(`${API}/auth/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Something went wrong");
      setSent(true);
    } catch (err) {
      fault.say(err.message);
    }
    setLoading(false);
  }

  return (
    <div data-type-app="" className="pwp" style={{ background: PAL.ink }}>

      {/* Left panel */}
      <div className="pwp-side">
        <Link to="/" className="pwp-home">
          <StewardLogo on="dark" height={27} />
        </Link>

        <div className="pwp-words">
          <div style={{ fontSize: 30, fontWeight: 400, color: PAL.cream, fontFamily: "var(--font-serif)", lineHeight: 1.25, marginBottom: 12 }}>
            Forgot your <br/>password?
          </div>
          <div style={{ fontSize: 14, color: "rgba(240,237,230,0.7)", lineHeight: 1.6 }}>
            We'll send you a reset link.
          </div>
        </div>

        <div className="pwp-foot" style={{ fontSize: 14, color: "rgba(240,237,230,0.7)" }}>
          Remember it?{" "}
          <Link to="/login" style={{ color: PAL.cream, textDecoration: "none", fontWeight: 600 }}>Sign in →</Link>
        </div>
      </div>

      {/* Right panel */}
      <div className="pwp-card">
        <div className="pwp-box" style={{ background: PAL.white }}>
          {sent ? (
            <div role="status" tabIndex={-1} ref={focusHere} style={{ textAlign: "center", padding: "8px 0" }}>
              <div style={{ width: 48, height: 48, background: PAL.mist, border: "2px solid "+PAL.emerald+"33", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 20px" }}>
                <svg width="22" height="18" viewBox="0 0 22 18" fill="none">
                  <path d="M1 9l7 7L21 1" stroke={PAL.emerald} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              </div>
              <div style={{ fontSize: 18, fontWeight: 700, color: PAL.ink, marginBottom: 10 }}>Check your email</div>
              <div style={{ fontSize: 14, color: PAL.sageGrey, lineHeight: 1.6, marginBottom: 24 }}>
                We sent a reset link to <strong style={{ color: PAL.ink }}>{email}</strong>.<br/>
                It expires in 1 hour.
              </div>
              <Link to="/login" style={{ fontSize: 13, color: PAL.emerald, textDecoration: "none", fontWeight: 600 }}>
                ← Back to login
              </Link>
            </div>
          ) : (
            <>
              <h1 style={{ fontSize: 20, fontWeight: 700, color: PAL.ink, margin: "0 0 6px", fontFamily: "inherit", lineHeight: "inherit", letterSpacing: "inherit" }}>Reset your password</h1>
              <div style={{ fontSize: 13, color: PAL.sageGrey, marginBottom: 28 }}>
                Enter your account email and we'll send a reset link.
              </div>

              <form onSubmit={submit} noValidate style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                <div>
                  <label htmlFor="forgot-email" style={{ display: "block", fontSize: 11, fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase", color: PAL.sageGrey, marginBottom: 5 }}>
                    Email address
                  </label>
                  <input
                    id="forgot-email" autoComplete="email" {...fault.box("email")}
                    type="email"
                    value={email}
                    onChange={e => { setEmail(e.target.value); fault.say(""); }}
                    placeholder="you@org.com"
                    required
                    {...INP()}
                  />
                </div>

                {fault.words && (
                  <div {...fault.alert} style={{ background: PAL.terra100, border: "1px solid "+PAL.terra200, borderRadius: 8, padding: "10px 14px", fontSize: 13, color: PAL.terra700 }}>
                    {fault.words}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  style={{ background: loading ? PAL.off : PAL.emerald, border: "none", borderRadius: 12, padding: "13px 24px", color: PAL.white, fontSize: 15, fontWeight: 700, cursor: loading ? "not-allowed" : "pointer", marginTop: 4 }}
                >
                  {loading ? "Sending…" : "Send reset link →"}
                </button>
              </form>

              <div style={{ marginTop: 20, textAlign: "center" }}>
                {/* HONEST-5 item 6: on the white card, emerald (7.6:1), never cream at 70% (1.1:1). */}
                <Link to="/login" style={{ fontSize: 13, color: PAL.emerald, fontWeight: 600, textDecoration: "none" }}>
                  ← Back to login
                </Link>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
