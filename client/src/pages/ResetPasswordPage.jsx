import { useState, useEffect } from "react";
import { StewardLogo } from "../components/StewardLogo";   // LOGO-1
import { Link, useNavigate } from "react-router-dom";
import "./passwordPages.css";
import { useFault, useTabTitle, focusHere } from "../lib/formFault";   // FIX-298

// FIX-2 C — this surface's colours, named once (it keeps its own palette;
// see tests/fix2-c-hex.test.js for why a public surface does).
const PAL = {
  warmField: "#faf6f3",
  field: "#f8f6f0",
  terracotta: "#b8593f",
  fieldEdge: "#857c6b",
  ink: "#0f1a12",
  sageGrey: "#5a554f",
  off: "#6b7c72",
  cream: "#f0ede6",
  white: "#ffffff",
  mist: "#f0ede6",
  emerald: "#0d5c3a",
  terra100: "#f6e3dd",
  terra200: "#eac6b8",
  terra700: "#8a3a24",
};


const API = import.meta.env.VITE_API_URL || "https://nonprofit-erp-production.up.railway.app";

export default function ResetPasswordPage() {
  const navigate = useNavigate();
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState({});
  const fault = useFault();
  useTabTitle("Reset your password · Steward");
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("token");
    if (t) setToken(t);
  }, []);

  function validate() {
    const e = {};
    if (!password) e.password = "Password is required";
    else if (password.length < 8) e.password = "Must be at least 8 characters";
    if (confirm !== password) e.confirm = "Passwords do not match";
    return e;
  }

  async function submit(e) {
    e.preventDefault();
    const errs = validate();
    if (Object.keys(errs).length) { setErrors(errs); const k = errs.password ? "password" : "confirm"; fault.say(errs[k], k); return; }
    setLoading(true); fault.say("");
    try {
      const res = await fetch(`${API}/auth/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Reset failed");
      setSuccess(true);
      setTimeout(() => navigate("/login", { replace: true }), 2000);
    } catch (err) {
      fault.say(err.message);
    }
    setLoading(false);
  }

  const INP = (k) => ({
    id: "reset-" + k, autoComplete: "new-password", ...fault.box(k), "aria-describedby": errors[k] ? "reset-err-" + k : undefined,
    value: k === "password" ? password : confirm,
    onChange: e => { if (k === "password") setPassword(e.target.value); else setConfirm(e.target.value); setErrors(p => ({ ...p, [k]: "" })); fault.say(""); },
    style: {
      width: "100%", background: errors[k] ? PAL.warmField : PAL.field,
      border: `1px solid ${errors[k] ? PAL.terracotta : PAL.fieldEdge}`,
      borderRadius: 10, padding: "11px 14px", fontSize: 14, color: PAL.ink,
      boxSizing: "border-box", fontFamily: "var(--font-sans)",
    },
  });

  const LBL = { display: "block", fontSize: 11, fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase", color: PAL.sageGrey, marginBottom: 5 };
  const ERR = { fontSize: 12, color: PAL.terracotta, marginTop: 4 };

  return (
    <div data-type-app="" className="pwp" style={{ background: PAL.ink }}>

      {/* Left panel */}
      <div className="pwp-side">
        <Link to="/" className="pwp-home">
          <StewardLogo on="dark" height={27} />
        </Link>

        <div className="pwp-words">
          <div style={{ fontSize: 30, fontWeight: 400, color: PAL.cream, fontFamily: "var(--font-serif)", lineHeight: 1.25, marginBottom: 12 }}>
            Set a new <br/>password.
          </div>
          <div style={{ fontSize: 14, color: "rgba(240,237,230,0.7)", lineHeight: 1.6 }}>
            Choose something strong and memorable.
          </div>
        </div>

        <div className="pwp-foot" style={{ fontSize: 14, color: "rgba(240,237,230,0.7)" }}>
          <Link to="/login" style={{ color: PAL.cream, textDecoration: "none", fontWeight: 600 }}>← Back to login</Link>
        </div>
      </div>

      {/* Right panel */}
      <div className="pwp-card">
        <div className="pwp-box" style={{ background: PAL.white }}>
          {success ? (
            <div role="status" tabIndex={-1} ref={focusHere} style={{ textAlign: "center", padding: "8px 0" }}>
              <div style={{ width: 48, height: 48, background: PAL.mist, border: "2px solid "+PAL.emerald+"33", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 20px" }}>
                <svg width="22" height="18" viewBox="0 0 22 18" fill="none">
                  <path d="M1 9l7 7L21 1" stroke={PAL.emerald} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              </div>
              <div style={{ fontSize: 18, fontWeight: 700, color: PAL.ink, marginBottom: 10 }}>Password updated!</div>
              <div style={{ fontSize: 14, color: PAL.sageGrey }}>Redirecting to login…</div>
            </div>
          ) : (
            <>
              <h1 style={{ fontSize: 20, fontWeight: 700, color: PAL.ink, margin: "0 0 6px", fontFamily: "inherit", lineHeight: "inherit", letterSpacing: "inherit" }}>Create new password</h1>
              <div style={{ fontSize: 13, color: PAL.sageGrey, marginBottom: 28 }}>Must be at least 8 characters.</div>

              {!token && (
                <div style={{ background: PAL.terra100, border: "1px solid "+PAL.terra200, borderRadius: 8, padding: "10px 14px", fontSize: 13, color: PAL.terra700, marginBottom: 20 }}>
                  Missing reset token. Use the link from your email.
                </div>
              )}

              <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 18 }}>
                <div>
                  <label htmlFor="reset-password" style={LBL}>New Password</label>
                  <input type="password" placeholder="8+ characters" {...INP("password")}/>
                  {errors.password && <div id="reset-err-password" role="alert" style={ERR}>{errors.password}</div>}
                </div>
                <div>
                  <label htmlFor="reset-confirm" style={LBL}>Confirm Password</label>
                  <input type="password" placeholder="Repeat your password" {...INP("confirm")}/>
                  {errors.confirm && <div id="reset-err-confirm" role="alert" style={ERR}>{errors.confirm}</div>}
                </div>

                {fault.words && !errors.password && !errors.confirm && (
                  <div {...fault.alert} style={{ background: PAL.terra100, border: "1px solid "+PAL.terra200, borderRadius: 8, padding: "10px 14px", fontSize: 13, color: PAL.terra700 }}>
                    {fault.words}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading || !token}
                  style={{ background: loading || !token ? PAL.off : PAL.emerald, border: "none", borderRadius: 12, padding: "13px 24px", color: PAL.white, fontSize: 15, fontWeight: 700, cursor: loading || !token ? "not-allowed" : "pointer", marginTop: 4 }}
                >
                  {loading ? "Updating…" : "Set new password →"}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
