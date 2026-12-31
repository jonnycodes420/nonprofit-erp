import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { API } from "../api";
import { safeNext } from "../lib/appUrls";
import { useTabTitle } from "../lib/formFault";
import LoginLook from "../marketing/front/LoginLook";

// SECURE-2 item 7: a long random id this browser keeps for itself. Without
// storage it is simply absent, and the server falls back to the browser's
// description.
const DEVICE_KEY = "steward_device_id";
function deviceId() {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id || !/^[A-Za-z0-9_-]{16,128}$/.test(id)) {
      const b = new Uint8Array(24); crypto.getRandomValues(b);
      id = Array.from(b, x => x.toString(16).padStart(2, "0")).join("");
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch { return undefined; }
}
// FIX-13 Part 6 — a deep link that needed a sign-in (or two-factor) returns
// to that exact page afterwards: ?next= is set by the route guard and by the
// expired-session handler, and only a same-origin path is honoured.
function landingFor(user) {
  if (user?.isSuperAdmin) return "/admin";
  let next = null;
  try { next = safeNext(new URLSearchParams(window.location.search).get("next")); } catch { /* no query */ }
  return next || "/dashboard";
}

// Message set by api.js handleAuthFailure when a stale/invalid token is cleared.
function popAuthNotice() {
  try {
    const m = sessionStorage.getItem("steward_auth_message");
    if (m) sessionStorage.removeItem("steward_auth_message");
    return m || "";
  } catch { return ""; }
}

// LANDING-6 item 8: the page wears the marketing site's look (marketing/front/LoginLook.jsx and
// login.css, under the marketing palette exception in docs/decisions/design-system.md). Only the
// render changed: sign-in, reset, two-factor, ?next=, lockouts and every message are as they were.
export default function LoginPage() {
  const [email, setEmail]       = useState("");
  const [password, setPassword] = useState("");
  const [error, setError]       = useState("");
  const [notice, setNotice]     = useState(popAuthNotice);
  const [loading, setLoading]   = useState(false);
  // BUILD-98 (switch) Part 8 — two-step sign-in.
  const [needCode, setNeedCode] = useState(false);
  const [code, setCode]         = useState("");
  const [setup, setSetup]       = useState(null);   // {token, secret, otpauthUrl}
  const [setupCode, setSetupCode] = useState("");
  // SEC-1 — "trust this browser for 30 days" (off by default), and the
  // recovery codes shown once at the end of a forced setup.
  const [trust, setTrust]       = useState(false);
  const [recovery, setRecovery] = useState(null);   // {codes, sentence, data}
  const trustKey = () => "npe_trust_" + String(email || "").trim().toLowerCase();

  // FIX-298: what went wrong is spoken and the cursor goes to the box at fault. "Sign in" is off while it works, which drops the cursor.
  const form = useRef(null);
  useTabTitle("Sign in · Steward");
  useEffect(() => {
    if (loading || !error || !form.current) return;
    const el = form.current.querySelector('[autocomplete="one-time-code"]') || form.current.querySelector("#login-password");
    if (el) el.focus();
  }, [error, loading]);
  const wrong = error ? { "aria-invalid": "true", "aria-describedby": "login-err" } : {};

  const submit = async (e) => {
    e.preventDefault();
    setLoading(true); setError(""); setNotice("");
    try {
      // API resolves to the same Railway URL in production; the previously
      // hardcoded prod URL ignored VITE_API_URL, which made logging in against
      // a local backend (dev/E2E stacks) impossible.
      const res = await fetch(`${API}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password,
          ...(needCode ? { code, trustBrowser: trust } : {}),
          trustToken: (() => { try { return localStorage.getItem(trustKey()) || undefined; } catch { return undefined; } })(),
          // SECURE-2 item 7: this browser's own random id, so a sign-in from
          // a browser never seen before can be told to the person.
          deviceId: deviceId() }),
      });
      // Prefer the server's SENTENCE over its code. A deactivated account now
      // answers {error:"account_deactivated", message:"This account has been
      // deactivated. Contact your workspace admin."} and rendering `error`
      // would put the machine word on the screen. The older paths send only
      // `error` (already a sentence: "Invalid credentials"), so it stays the
      // fallback.
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        if (d.error === "mfa_required") { setNeedCode(true); setNotice(d.message); setLoading(false); return; }
        if (d.error === "mfa_locked") { setNeedCode(true); setError(d.message); setLoading(false); return; }
        throw new Error(d.message || d.error || "Login failed");
      }
      const data = await res.json();
      if (data.mfaSetupRequired) {
        const s0 = await fetch(`${API}/me/mfa/setup`, { method: "POST", headers: { Authorization: "Bearer " + data.token } });
        const sd = await s0.json().catch(() => ({}));
        if (!s0.ok) throw new Error(sd.error || "Two-step setup is not available right now.");
        setSetup({ token: data.token, method: "totp", secret: sd.secret, otpauthUrl: sd.otpauthUrl, qr: sd.qr });
        setNotice(data.message); setLoading(false); return;
      }
      if (data.trustToken) { try { localStorage.setItem(trustKey(), data.trustToken); } catch { /* private window */ } }
      localStorage.setItem("npe_token", data.token);
      localStorage.setItem("npe_user", JSON.stringify(data.user));
      localStorage.setItem("npe_org",  JSON.stringify(data.org));
      window.location.href = landingFor(data.user);
    } catch (err) {
      setError(err.message);
    }
    setLoading(false);
  };

  const finishSetup = async (e) => {
    e.preventDefault();
    setLoading(true); setError("");
    try {
      const r = await fetch(`${API}/me/mfa/enable`, { method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + setup.token },
        body: JSON.stringify({ code: setupCode, method: setup.method }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.message || d.error || "That code did not match.");
      // The recovery codes are shown ONCE, here, before anything else.
      if (d.recoveryCodes?.length && !recovery) { setRecovery({ codes: d.recoveryCodes, sentence: d.recoverySentence, data: d }); setLoading(false); return; }
      localStorage.setItem("npe_token", d.token);
      localStorage.setItem("npe_user", JSON.stringify(d.user));
      localStorage.setItem("npe_org",  JSON.stringify(d.org));
      window.location.href = landingFor(d.user);
    } catch (err) { setError(err.message); }
    setLoading(false);
  };

  const useEmailInstead = async () => {
    setError("");
    const r = await fetch(`${API}/me/mfa/setup`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + setup.token }, body: JSON.stringify({ method: "email" }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setError(d.message || d.error || "Could not send a code."); return; }
    setSetup(x => ({ ...x, method: "email", secret: null, qr: null, otpauthUrl: null })); setNotice(d.sentence);
  };
  const continueAfterCodes = () => {
    const d = recovery.data;
    localStorage.setItem("npe_token", d.token);
    localStorage.setItem("npe_user", JSON.stringify(d.user));
    localStorage.setItem("npe_org",  JSON.stringify(d.org));
    window.location.href = landingFor(d.user);
  };

  return (
    <LoginLook>
      {notice && <div className="note" role="status">{notice}</div>}
      {recovery && (
        <div data-testid="mfa-recovery" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ fontSize: 16, fontWeight: 600 }}>Your recovery codes</div>
          <div className="hint">{recovery.sentence}</div>
          <div className="codes">{recovery.codes.map(c => <span key={c}>{c}</span>)}</div>
          <button type="button" className="quiet" onClick={() => navigator.clipboard?.writeText(recovery.codes.join("\n"))}>Copy them</button>
          <button type="button" className="go" onClick={continueAfterCodes}>I have saved them. Continue</button>
        </div>
      )}
      {setup && !recovery && (
        <form ref={form} data-testid="mfa-setup" onSubmit={finishSetup}>
          {setup.method === "email" ? (
            <div className="hint">Type the six-digit code we emailed you.</div>
          ) : <>
            <div className="hint">
              Scan this with your authenticator app, or type the key, then enter the six-digit code it shows.
            </div>
            {setup.qr && <img src={setup.qr} alt="QR code for your authenticator app" width={180} height={180} style={{ alignSelf: "center", borderRadius: 8 }}/>}
            <code>{setup.secret}</code>
            <a href={setup.otpauthUrl}>Open in an authenticator app on this device</a>
            <button type="button" className="linkish" onClick={useEmailInstead}>No authenticator app? Use a code by email instead</button>
          </>}
          <input value={setupCode} onChange={e => setSetupCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code"
            placeholder="123456" aria-label="Six-digit code" {...wrong} required />
          {error && <div id="login-err" role="alert" className="err">{error}</div>}
          <button type="submit" className="go" disabled={loading}>Turn on two-factor</button>
        </form>
      )}
      {!setup && !recovery && <form ref={form} onSubmit={submit}>
        <div>
          <label htmlFor="login-email">Email address</label>
          <input id="login-email" type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@org.com" required />
        </div>
        <div>
          <label htmlFor="login-password">Password</label>
          <input id="login-password" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Your password" {...(needCode ? {} : wrong)} required />
          <div className="row2"><Link to="/forgot-password">Forgot your password?</Link></div>
        </div>

        {needCode && (
          <div>
            <label htmlFor="login-code">Six-digit code</label>
            <input id="login-code" value={code} onChange={e => setCode(e.target.value)} inputMode="text" autoComplete="one-time-code"
              placeholder="123456" {...wrong} required autoFocus />
            <div className="hint" style={{ marginTop: 6 }}>Lost your phone? Type one of your recovery codes instead.</div>
            <label className="check">
              <input type="checkbox" checked={trust} onChange={e => setTrust(e.target.checked)} data-testid="trust-browser"/>
              Trust this browser for 30 days
            </label>
          </div>
        )}

        {error && <div id="login-err" role="alert" className="err">{error}</div>}

        <button type="submit" className="go" disabled={loading}>{loading ? "Signing in…" : "Sign in"}</button>
      </form>}
    </LoginLook>
  );
}
