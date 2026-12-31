// PARITY-2 Part 1: THE MEMBERSHIP PAGE. `/give/:orgSlug?memberships`.
//
// Every level the org sells and has not hidden, as a card: its name, its price
// and term, what it is for, what a member receives, and what the receipt will
// call deductible. Join opens that level's checkout in the card: the server
// prices it from the level (the `?membership=` rule), the webhook writes the
// membership, the gift and the receipt exactly as a single-level join does.
//
// A query MODE on the org's own giving page, never a path segment: a page
// slug "join" or "members" must stay free for the org (forms.md).
//
// A signed-in member (the portal's own magic link, the same session the give
// form reads, asked from this page even with the portal off: FIX-20) sees their level and its expiry on its card, with Renew. Nobody
// else is shown anything about anybody: an anonymous visit asks nothing.
//
// The colours, type and logo are the ORG's (resolveTheme in Donate.jsx hands
// them down as `th`); nothing here is Steward's.

import { useState, useEffect, lazy, Suspense } from "react";
import { StewardLogo } from "../components/StewardLogo";   // LOGO-1
import { FontSheet } from "../lib/publicFonts";   // FIX-74 item 4
import { API } from "../lib/apiBase";   // SPLIT-6
import { T } from "./publicTheme";
import { errorMessage } from "../lib/domainError";
import { takePrefetched } from "../lib/givePrefetch";
import { maybeSignedIn } from "../lib/portalHint";
import { displayDate } from "../../../shared/displayDate";
import ShareRow from "./ShareRow";
import { useFault, isEmail } from "../lib/formFault";   // FIX-298
import Picture from "../components/Picture";
// FIX-74 item 6: /give/<org>?memberships&look=<key> is drawn in that look, as every page type's address is.
const MembershipLook = lazy(() => import("./looks/MembershipLook"));
const LOOK_ASKED = () => { const k = new URLSearchParams(window.location.search).get("look") || ""; return /^(evening|morning|editorial|bold)$/.test(k) ? k : ""; };

// `en-US`, named (the EVENTS-2 rule): $12.50 must never read as $13.
function fmtPrice(n) {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  const whole = v % 1 === 0;
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD",
    minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 }).format(v);
}
const RENEW_WORD = { annual: "each year", monthly: "each month" };

// MEMBERS-3 item 3: inside ANY frame (embed.js's, or the plain iframe code from
// Share), Stripe's page must open at the TOP: Stripe refuses to draw inside a
// frame, and a supporter was left looking at a grey skeleton. A frame may move
// the top window on the supporter's own click (`allow-top-navigation-by-user-
// activation`); if a browser refuses anyway, the card shows a link to tap.
const framed = () => { try { return window.top !== window.self; } catch { return true; } };
// Where "Back to …" on the welcome points: the host page as the browser told the
// frame (document.referrer, usually the origin). Never read from the host page.
const hostPage = () => { try { return framed() && document.referrer ? document.referrer : ""; } catch { return ""; } };

function deductibleSentence(l) {
  return l.fmv > 0
    ? `${fmtPrice(l.fmv)} of each payment is the value of what members receive, so ${fmtPrice(l.deductible)} is tax-deductible.`
    : "All of it is tax-deductible.";
}

// THE ONE JOIN (DONOR-2: the card here and the level cards of a page in a look
// both call this). The server prices the level; Stripe takes the money; the
// webhook writes the membership and the gift through recordGift. Resolves to
// null once the page is leaving for Stripe, or to the checkout URL when a frame
// was refused the top window and the person must tap through.
export async function joinMembership({ orgSlug, level, firstName, lastName, email, autoRenew }) {
  const r = await fetch(`${API}/donate/${orgSlug}`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ membershipLevelId: level.id, firstName: String(firstName).trim(), lastName: String(lastName).trim(), email: String(email).trim(),
      frequency: autoRenew && level.autoRenewFrequency ? level.autoRenewFrequency : "once", backTo: hostPage() || undefined }) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || "Something went wrong.");
  if (!framed()) { window.location.href = j.url; return null; }
  try { window.top.location.href = j.url; } catch { /* the browser refused: the caller shows the link */ }
  // Navigating the top unloads this frame. If we are still here, the browser held it.
  await new Promise(res => setTimeout(res, 1500));
  return j.url;
}
export { fmtPrice, deductibleSentence, RENEW_WORD };

export function LevelCard({ l, th, card, orgSlug, prefill, mine, isMember, closed = false }) {
  const [open, setOpen] = useState(false);
  const [firstName, setFirstName] = useState(prefill?.firstName || "");
  const [lastName, setLastName] = useState(prefill?.lastName || "");
  const [email, setEmail] = useState(prefill?.email || "");
  const [autoRenew, setAutoRenew] = useState(false);
  const [busy, setBusy] = useState(false);
  const fault = useFault();
  const [manual, setManual] = useState("");   // MEMBERS-3: the tap-to-continue link when the browser held the top
  // A signed-in visitor's own details arrive after the page has drawn.
  useEffect(() => {
    if (!prefill) return;
    setFirstName(f => f || prefill.firstName || "");
    setLastName(v => v || prefill.lastName || "");
    setEmail(v => v || prefill.email || "");
  }, [prefill]);

  const lifetimeHeld = mine && l.term === "lifetime";
  const canRenew = mine && !lifetimeHeld && !mine.autoRenew;
  const actionLabel = mine ? "Renew" : isMember ? "Move to this level" : "Join";

  async function pay(e) {
    e.preventDefault();
    const box = !firstName.trim() ? "first" : !lastName.trim() ? "last" : !isEmail(email) ? "email" : null;
    if (box) {
      fault.say("Your first and last name and your email, for the receipt.", box); return;
    }
    setBusy(true); fault.say("");
    try {
      const held = await joinMembership({ orgSlug, level: l, firstName, lastName, email, autoRenew });
      if (held) { setManual(held); setBusy(false); }
    } catch (e2) { fault.say(errorMessage(e2, "Something went wrong. Please try again.")); setBusy(false); }
  }

  const inp = { width: "100%", minWidth: 0, boxSizing: "border-box", border: `1px solid ${T.edge}`, borderRadius: 10,
                padding: "11px 12px", fontSize: 15, color: T.ink, background: T.pureWhite, fontFamily: th.sans };
  const btn = { background: th.button, color: th.buttonFg, border: "none", borderRadius: 10, padding: "12px 16px", minHeight: 44,
                fontSize: 15, fontWeight: 700, cursor: busy ? "wait" : "pointer", fontFamily: th.sans, width: "100%" };
  return (
    <div data-testid="membership-card" data-level={l.id} data-highlighted={l.highlighted ? "1" : undefined}
      style={{ ...card, padding: 22, display: "flex", flexDirection: "column", gap: 10, minWidth: 0, position: "relative",
               border: mine || l.highlighted ? `2px solid ${th.primary}` : card.border,
               boxShadow: l.highlighted ? "0 10px 30px rgba(15,26,18,0.10)" : card.boxShadow }}>
      {l.highlighted && !mine && (
        <span data-testid="membership-recommended" style={{ position: "absolute", top: -12, left: 20, background: th.button, color: th.buttonFg, borderRadius: 999,
          padding: "3px 12px", fontSize: 11.5, fontWeight: 700, letterSpacing: "0.02em", lineHeight: "18px" }}>Recommended</span>)}
      {l.picture && <div style={{ width: 96 }}><Picture value={l.picture} alt={l.name} ratio="1 / 1" radius={10} width={240} testid="level-picture" /></div>}
      <div style={{ fontSize: 22, color: T.ink, fontFamily: th.serif, lineHeight: 1.2 }}>{l.name}</div>
      <div style={{ fontSize: 15, color: T.ink }}>
        <strong style={{ fontSize: 24, color: th.primary }}>{fmtPrice(l.price)}</strong>{" "}
        <span>{l.priceSuffix}</span>
        {l.scope === "household" ? <span style={{ color: T.ink3 }}> · for your household</span> : null}
      </div>
      {mine && (
        <div data-testid="membership-mine" style={{ fontSize: 14, color: T.ink, background: T.bg, borderRadius: 8, padding: "8px 10px", lineHeight: 1.5 }}>
          Your membership: {l.name}{mine.expiresOn ? `, ${mine.status === "grace" ? "expired" : "expires"} ${displayDate(mine.expiresOn)}` : ", for life"}.
          {mine.autoRenew ? ` It renews by itself ${RENEW_WORD[l.autoRenewFrequency] || ""}.` : ""}
        </div>)}
      {l.description ? <div style={{ fontSize: 15, color: T.ink2, lineHeight: 1.55 }}>{l.description}</div> : null}
      {l.benefits.length > 0 && (
        <ul style={{ margin: 0, padding: 0, listStyle: "none", fontSize: 14, color: T.ink, lineHeight: 1.55, display: "flex", flexDirection: "column", gap: 4 }}>
          {l.benefits.map((b, i) => (
            <li key={i} style={{ display: "flex", gap: 8 }}><span aria-hidden="true" style={{ color: th.primary, fontWeight: 700 }}>✓</span><span>{b}</span></li>))}
        </ul>)}
      <div style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5, marginTop: "auto" }}>{deductibleSentence(l)}</div>
      {(lifetimeHeld || (mine && mine.autoRenew) || closed) ? null : manual ? (
        <a data-testid="membership-continue" href={manual} target="_top" rel="noopener" style={{ ...btn, textAlign: "center", textDecoration: "none", boxSizing: "border-box" }}>
          Continue to secure payment
        </a>
      ) : !open ? (
        <button type="button" data-testid="membership-join" onClick={() => setOpen(true)} style={btn}>
          {actionLabel}
        </button>
      ) : (
        <form onSubmit={pay} style={{ display: "flex", flexDirection: "column", gap: 8 }} data-testid="membership-checkout">
          {isMember && !mine && (
            <div style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5 }}>Your new level starts the day after your current membership ends, so you lose no time.</div>)}
          {canRenew && (
            <div style={{ fontSize: 13, color: T.ink2, lineHeight: 1.5 }}>Renewing early costs you nothing: the new term starts the day after this one ends.</div>)}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input aria-label="First name" autoComplete="given-name" {...fault.box("first")} placeholder="First name" value={firstName} onChange={e => setFirstName(e.target.value)} style={{ ...inp, flex: "1 1 120px" }} />
            <input aria-label="Last name" autoComplete="family-name" {...fault.box("last")} placeholder="Last name" value={lastName} onChange={e => setLastName(e.target.value)} style={{ ...inp, flex: "1 1 120px" }} />
          </div>
          <input aria-label="Email" autoComplete="email" {...fault.box("email")} placeholder="Email" type="email" value={email} onChange={e => setEmail(e.target.value)} style={inp} />
          {l.autoRenewFrequency && (
            <label style={{ fontSize: 13.5, color: T.ink, display: "flex", gap: 8, alignItems: "flex-start", lineHeight: 1.5 }}>
              <input type="checkbox" checked={autoRenew} onChange={e => setAutoRenew(e.target.checked)} />
              <span>Renew automatically {RENEW_WORD[l.autoRenewFrequency]} at {fmtPrice(l.price)}. You can cancel any time.</span>
            </label>)}
          {fault.words && <div {...fault.alert} style={{ fontSize: 13, color: T.ink }}>{fault.words}</div>}
          <button type="submit" disabled={busy} style={btn}>
            {busy ? "One moment…" : `Pay ${fmtPrice(l.price)}`}
          </button>
        </form>
      )}
    </div>
  );
}

export default function MembershipsPage({ orgSlug, th, BASE, card, portalBase, sessionTick, signIn, monogram }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [me, setMe] = useState(null);   // { membership, prefill } for a signed-in visitor
  useEffect(() => {
    const look = LOOK_ASKED();
    const url = `${API}/org/${orgSlug}/memberships/public${look ? "?look=" + look : ""}`;
    const early = takePrefetched(url);   // HARDEN-2: asked for by give.html
    (early || fetch(url).then(r => r.ok ? r.json().then(data => ({ ok: true, data })) : { ok: false }))
      .then(x => x.ok ? x.data : Promise.reject(new Error("This page is not available.")))
      .then(setData)
      .catch(e => setErr(errorMessage(e, "This page is not available.")));
  }, [orgSlug]);
  // The visitor's OWN membership, through their own session. FIX-20 Part 7:
  // asked whether or not the org's portal is on, since the membership page
  // signs a member in either way; anonymous is a 401 and changes nothing.
  // Asked again after a sign-in link is spent (sessionTick).
  useEffect(() => {
    if (!maybeSignedIn()) return undefined;   // FIX-57: no donor session, no 401
    let cancelled = false;
    fetch(`${portalBase}/${orgSlug}/give-default`, { credentials: "include", headers: { "Content-Type": "application/json" } })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (!cancelled && d) setMe({ membership: d.membership || null, prefill: d.prefill || null }); })
      .catch(() => { /* anonymous */ });
    return () => { cancelled = true; };
  }, [orgSlug, portalBase, sessionTick]);

  if (err) return <div style={BASE}><div style={{ ...card, padding: 28, color: T.ink }}>{err}</div></div>;
  if (!data) return <div style={BASE}><div style={{ color: T.ink3, fontSize: 14 }}>Loading…</div></div>;
  if (data.look) return <Suspense fallback={null}><MembershipLook look={data.look} levels={data.levels || []} data={data} orgSlug={orgSlug} /></Suspense>;
  const mine = me?.membership || null;
  const closed = !!(data.join && data.join.open === false);   // MEMBERS-3 item 5
  const pageUrl = `${window.location.origin}/give/${orgSlug}?memberships`;
  return (
    <div style={BASE}>
      <FontSheet href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700;800&family=DM+Serif+Display:ital@0;1&display=swap" />
      <div style={{ width: "100%", maxWidth: 1040, boxSizing: "border-box" }} data-testid="memberships-page">
        {data.cover && <div style={{ maxWidth: 760, margin: "0 auto 20px" }}><Picture value={data.cover} alt="Become a member" ratio="16 / 9" radius={16} testid="page-cover" /></div>}
        <div style={{ textAlign: "center", marginBottom: 22 }}>
          {th.logo ? (
            <img src={th.logo} alt={th.displayName || data.orgName}
              style={{ maxHeight: 52, maxWidth: 220, objectFit: "contain", margin: "0 auto 12px", display: "block" }}
              onError={e => { e.target.style.display = "none"; }} />
          ) : (
            <div style={{ width: 46, height: 46, background: th.primary, borderRadius: 13, display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 12px" }}>
              <span style={{ fontFamily: th.serif, fontSize: 24, fontWeight: 700, color: th.primaryFg, lineHeight: 1 }}>{monogram}</span>
            </div>)}
          <div style={{ fontSize: 12, fontWeight: 700, color: T.ink3, marginBottom: 6 }}>{data.orgName}</div>
          <h1 style={{ margin: 0, fontSize: 28, color: T.ink, fontFamily: th.serif, letterSpacing: "-0.01em" }}>Become a member</h1>
          <p style={{ margin: "8px auto 0", maxWidth: 520, fontSize: 15, color: T.ink2, lineHeight: 1.6 }}>
            Choose a level. Membership is paid like a gift, and your receipt says how much of it is tax-deductible.
          </p>
          <div style={{ marginTop: 12, display: "flex", justifyContent: "center" }}>{signIn}</div>
        </div>
        {closed && data.levels.length > 0 && (
          <div data-testid="membership-closed" role="status" style={{ ...card, padding: "14px 18px", color: T.ink, textAlign: "center", marginBottom: 16, fontSize: 15 }}>{data.join.sentence}</div>)}
        {!data.levels.length ? (
          <div data-testid="membership-closed" style={{ ...card, padding: 24, color: T.ink, textAlign: "center" }}>{(data.join && data.join.sentence) || "Memberships are not open right now."}</div>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 280px), 1fr))", gap: 16, alignItems: "stretch" }}>
            {data.levels.map(l => (
              <LevelCard key={l.id} l={l} th={th} card={card} orgSlug={orgSlug} prefill={me?.prefill || null}
                mine={mine && mine.levelId === l.id ? mine : null} isMember={!!mine} closed={closed} />))}
          </div>
        )}
        {mine && !data.levels.some(l => l.id === mine.levelId) && (
          <div data-testid="membership-mine" style={{ ...card, marginTop: 16, padding: 18, fontSize: 14, color: T.ink }}>
            Your membership: {mine.levelName}{mine.expiresOn ? `, expires ${displayDate(mine.expiresOn)}` : ""}.
            {mine.forSale && !mine.autoRenew && mine.term !== "lifetime" ? <>{" "}<a href={`/give/${orgSlug}?membership=${encodeURIComponent(mine.levelId)}`} style={{ color: th.primary, fontWeight: 700 }}>Renew it</a></> : null}
          </div>)}
        <div style={{ display: "flex", justifyContent: "center", textAlign: "center" }}>
          <ShareRow url={pageUrl} orgName={data.orgName} th={th} heading="Ask a friend to join"
            text={`Become a member of ${data.orgName}:`} subject={`Join ${data.orgName}`} />
        </div>
        <div style={{ textAlign: "center", fontSize: 11, color: T.ink3, lineHeight: 1.6, marginTop: 24 }}>
          {th.footerText ? <>{th.footerText}<br /></> : null}
          Payments are processed securely by Stripe. {data.orgName} never stores your card details.
          {th.poweredBy && <><br /><span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>Powered by <StewardLogo height={14} /></span></>}
        </div>
      </div>
    </div>
  );
}
