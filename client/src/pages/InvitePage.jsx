import { useState, useEffect } from "react";
import { useParams, Link } from "react-router-dom";
import { roleWord } from "../../../shared/viewOnly.js";   // ACCESS-1
const signedInAsInvitee = email => { try { return String((JSON.parse(localStorage.getItem("npe_user") || "null") || {}).email || "").toLowerCase() === String(email || "").toLowerCase(); } catch { return false; } };

const API = import.meta.env.VITE_API_URL || "https://nonprofit-erp-production.up.railway.app";

// Brand tokens (BUILD-12 palette). The invite page follows the SAME PUBLIC auth
// convention as sign-in/reset (BUILD-36 B1): cream page, serif wordmark +
// headline, GOLD primary action with INK text (never white-on-gold), forest
// links, terracotta errors. It used to be a near-black navy card with the
// retired green button — a different product than the front door. Tokens only;
// guarded by tests/brand-glyph.test.js (§10, the auth-adjacent bucket).
const T = {
  cream:  "#f0ede6",
  cream2: "#e8e4db",
  cream3: "#ddd9d0",
  ink:    "#0f0f0f",
  ink2:   "#2a2a2a",
  ink3:   "#6b6b6b",
  gold:   "#c9a84c",   // gold500 — primary action + title underline (ink text on it)
  forest: "#0d5c3a",   // greenDk — standard link/accent, WCAG AA on cream
  greenDark: "#0d5c3a",
  red:    "#8a3a24",   // deep terracotta — errors ride terracotta, never library red
  // FIX-2 C — named here once, where they were inline.
  gold100: "#f6eccf",
  terra100: "#f6e3dd",
  terra200: "#eac6b8",
};

function Shell({ children }) {
  return (
    <div style={{ minHeight: "100vh", background: T.cream, display: "flex", flexDirection: "column", fontFamily: "var(--font-sans)" }}>
      <nav style={{ padding: "20px 32px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <Link to="/" style={{ textDecoration: "none", display: "flex", alignItems: "center" }}>
          <span style={{ fontFamily: "var(--font-serif)", fontWeight: 400, fontSize: 21, color: T.ink, letterSpacing: "-0.02em" }}>Steward</span>
        </Link>
        <Link to="/login" style={{ fontSize: 14, color: T.ink2, textDecoration: "none" }}>
          Have an account? <span style={{ color: T.forest, fontWeight: 600 }}>Sign in</span>
        </Link>
      </nav>
      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: "40px 24px" }}>
        <div style={{ width: "100%", maxWidth: 420 }}>{children}</div>
      </div>
    </div>
  );
}

const cardStyle = {
  background: "#fff",
  border: `1px solid ${T.cream3}`,
  borderRadius: 16,
  padding: "32px 32px 28px",
  boxShadow: "0 2px 16px rgba(15,15,15,0.06)",
};

export default function InvitePage() {
  const { token } = useParams();

  const [invite, setInvite] = useState(null);
  const [status, setStatus] = useState("loading"); // loading | ready | accepted | error
  const [errMsg, setErrMsg] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formErr, setFormErr] = useState("");
  const [twoFactor, setTwoFactor] = useState(null);   // FIX-172: { message, url? } when the organization requires two-factor sign-in

  useEffect(() => {
    fetch(`${API}/auth/invite/${token}`)
      .then(r => r.json())
      .then(data => {
        if (data.error) { setErrMsg(data.error); setStatus("error"); }
        else { setInvite(data); setStatus("ready"); }
      })
      .catch(() => { setErrMsg("Could not reach the server. Please try again."); setStatus("error"); });
  }, [token]);

  async function handleAccept(e) {
    e.preventDefault();
    setFormErr(""); setTwoFactor(null);
    // ACCESS-1: an address that already has an account joins signed in as it.
    const existing = !!(invite && invite.existingAccount);
    if (!existing && !name.trim()) return setFormErr("Please enter your name.");
    if (!existing && password.length < 8) return setFormErr("Password must be at least 8 characters.");
    if (!existing && password !== confirm) return setFormErr("Passwords don't match.");

    setSubmitting(true);
    try {
      const r = await fetch(`${API}/auth/invite/accept`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(existing && localStorage.getItem("npe_token") ? { Authorization: "Bearer " + localStorage.getItem("npe_token") } : {}) },
        body: JSON.stringify(existing ? { token } : { token, name: name.trim(), password }),
      });
      const data = await r.json();
      if (data.error === "two_factor_required") { setTwoFactor({ message: data.message, url: data.setupUrl }); setSubmitting(false); return; }
      if (r.ok && data.twoFactorRequired) { setTwoFactor({ message: data.message }); setStatus("accepted"); return; }   // the account is made; no session until it is set up
      if (!r.ok) { setFormErr(data.message || data.error || "Something went wrong."); setSubmitting(false); return; }

      localStorage.setItem("npe_token", data.token);
      localStorage.setItem("npe_user", JSON.stringify(data.user));
      localStorage.setItem("npe_org",  JSON.stringify(data.org));
      setStatus("accepted");
      setTimeout(() => { window.location.href = "/dashboard"; }, 1500);
    } catch {
      setFormErr("Network error. Please try again.");
      setSubmitting(false);
    }
  }

  if (status === "loading") {
    return (
      <Shell>
        <div style={{ ...cardStyle, textAlign: "center" }}>
          <div style={{ fontSize: 14, color: T.ink3 }}>Verifying your invitation…</div>
        </div>
      </Shell>
    );
  }

  if (status === "error") {
    return (
      <Shell>
        <div style={{ marginBottom: 32 }}>
          <h1 style={{ fontFamily: "var(--font-serif)", fontSize: "clamp(30px,5vw,40px)", fontWeight: 400, color: T.ink, lineHeight: 1.15, letterSpacing: "-0.02em", margin: "0 0 10px" }}>
            Invite{" "}<span style={{ borderBottom: `3px solid ${T.gold}`, paddingBottom: 2 }}>unavailable</span>
          </h1>
          <p style={{ fontSize: 15, color: T.ink3, margin: 0 }}>{errMsg}</p>
        </div>
        <div style={cardStyle}>
          <p style={{ fontSize: 14, color: T.ink2, margin: "0 0 16px" }}>
            This invitation may have expired or already been used. Ask your admin to send a new one.
          </p>
          <Link to="/login" style={{ color: T.forest, fontSize: 14, fontWeight: 700, textDecoration: "none" }}>Go to sign in →</Link>
        </div>
      </Shell>
    );
  }

  if (status === "accepted") {
    return (
      <Shell>
        <div style={{ ...cardStyle, textAlign: "center" }}>
          <div style={{ width: 48, height: 48, background: T.gold100, border: `1px solid ${T.gold}`, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 16px", fontSize: 22, color: T.forest }}>✓</div>
          <div style={{ fontFamily: "var(--font-serif)", fontSize: 24, fontWeight: 400, color: T.ink, marginBottom: 8 }}>Welcome aboard</div>
          {twoFactor ? <>
            <div style={{ fontSize: 14, color: T.ink3, lineHeight: 1.55 }}>{twoFactor.message}</div>
            <Link to="/login" data-testid="invite-sign-in" style={{ display: "block", marginTop: 18, background: T.gold, borderRadius: 10, padding: "13px 20px", color: T.ink, fontSize: 15, fontWeight: 700, textDecoration: "none" }}>Sign in</Link>
          </> : <div style={{ fontSize: 14, color: T.ink3 }}>Taking you to your workspace…</div>}
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <div style={{ marginBottom: 32 }}>
        <h1 style={{ fontFamily: "var(--font-serif)", fontSize: "clamp(30px,5vw,42px)", fontWeight: 400, color: T.ink, lineHeight: 1.15, letterSpacing: "-0.02em", margin: "0 0 12px" }}>
          You're{" "}<span style={{ borderBottom: `3px solid ${T.gold}`, paddingBottom: 2 }}>invited</span>
        </h1>
        <p style={{ fontSize: 15, color: T.ink3, margin: 0 }}>
          Join <span style={{ color: T.ink2, fontWeight: 700 }}>{invite.orgName}</span> on Steward.
        </p>
        <div style={{ marginTop: 14, display: "inline-block", background: T.cream2, border: `1px solid ${T.cream3}`, borderRadius: 20, padding: "4px 14px", fontSize: 12.5, color: T.ink2, fontWeight: 600 }}>
          {invite.email} · {roleWord(invite.role)}
        </div>
      </div>

      <div style={cardStyle}>
        {/* PRICING-2: a teammate joining an organization pays nothing, so this page names no
            price. It used to quote an earlier plan's founding rate. */}
        <form onSubmit={handleAccept} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {invite.existingAccount && <div style={{ fontSize: 13.5, color: T.ink2, lineHeight: 1.6 }}>
            {signedInAsInvitee(invite.email)
              ? <>Add {invite.orgName} to your Steward account. You switch between organizations from your account menu.</>
              : <>{invite.email} already has a Steward account. <Link to="/login" style={{ color: T.forest, fontWeight: 700 }}>Sign in to it</Link>, then open this invite again.</>}
          </div>}
          {!invite.existingAccount && <Field label="Your name">
            <input style={inputStyle} type="text" placeholder="Full name" value={name} onChange={e => setName(e.target.value)} autoFocus />
          </Field>}
          {!invite.existingAccount && <Field label="Create password">
            <input style={inputStyle} type="password" placeholder="At least 8 characters" value={password} onChange={e => setPassword(e.target.value)} />
          </Field>}
          {!invite.existingAccount && <Field label="Confirm password">
            <input style={inputStyle} type="password" placeholder="Repeat password" value={confirm} onChange={e => setConfirm(e.target.value)} />
          </Field>}

          {twoFactor && (
            <div role="alert" style={{ background: T.gold100, border: `1px solid ${T.gold}`, borderRadius: 8, padding: "10px 14px", fontSize: 13, color: T.ink, lineHeight: 1.5 }}>
              {twoFactor.message}
              <a href={twoFactor.url} data-testid="invite-setup" style={{ display: "block", width: "fit-content", marginTop: 6, color: T.forest, fontWeight: 700 }}>Set up two-factor sign-in</a>
            </div>
          )}
          {formErr && (
            <div style={{ background: T.terra100, border: `1px solid ${T.terra200}`, borderRadius: 8, padding: "10px 14px", fontSize: 13, color: T.red }}>
              {formErr}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || (invite.existingAccount && !signedInAsInvitee(invite.email))}
            style={{
              marginTop: 4,
              background: submitting ? T.cream3 : T.gold,
              border: "none",
              borderRadius: 10,
              padding: "13px 20px",
              color: submitting ? T.ink3 : T.ink,
              fontSize: 15,
              fontWeight: 700,
              cursor: submitting ? "not-allowed" : "pointer",
              transition: "background 0.15s",
              fontFamily: "inherit",
            }}
          >
            {submitting ? (invite.existingAccount ? "Adding…" : "Creating account…") : (invite.existingAccount ? `Add ${invite.orgName} →` : "Accept invitation →")}
          </button>
        </form>
      </div>

      <div style={{ marginTop: 20, textAlign: "center", fontSize: 12.5, color: T.ink3 }}>
        Already have an account?{" "}
        <Link to="/login" style={{ color: T.forest, fontWeight: 600, textDecoration: "none" }}>Sign in</Link>
      </div>
    </Shell>
  );
}

function Field({ label, children }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <label style={{ fontSize: 13, fontWeight: 600, color: T.ink2 }}>{label}</label>
      {children}
    </div>
  );
}

const inputStyle = {
  width: "100%",
  background: T.cream,
  border: `1px solid ${T.cream3}`,
  borderRadius: 8,
  padding: "11px 14px",
  color: T.ink,
  fontSize: 14,
  outline: "none",
  fontFamily: "inherit",
  boxSizing: "border-box",
  transition: "border-color 0.15s",
};
