// client/src/pages/JoinedWelcome.jsx · MEMBERS-3 item 3. THE WELCOME AFTER STRIPE SAYS WHAT WAS BOUGHT.
//
// Back from a membership checkout (`?joined=1&s=<session>`), the supporter reads the membership
// itself (its level and its dates, from GET /give/:org/membership-confirmation, which reads the
// session on the org's own Stripe account and writes nothing), the card as it will look, where the
// card with its door code lives ("Your page"), and, when the page was framed on the org's own site
// and the browser said which page, a way back to it. Before the webhook lands the level shows with
// "being set up", and the page asks again every two seconds for half a minute.
import { useEffect, useState } from "react";
import { T } from "./publicTheme";
import { displayDate } from "../../../shared/displayDate";
import FactList from "../components/FactList";
import { NO_RENEWAL, membershipFactRows, referenceReady } from "../../../shared/paidFactRows.js";   // FIX-90 item 3

// `back` arrives in the address bar, so anyone can hand-craft it. The server cleans it before Stripe
// sees it (cleanBack), and the page cleans it again here: only an http(s) page elsewhere, rebuilt from
// its parts (no credentials, no fragment), never a javascript: or data: address and never Steward's own.
function safeBack(raw) {
  let u; try { u = new URL(String(raw || "")); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password || u.origin === window.location.origin) return null;
  return { href: `${u.protocol}//${u.host}${u.pathname}${u.search}`, host: u.hostname.replace(/^www\./, "") };
}

export default function JoinedWelcome({ api, orgSlug, orgName, th, sessionId, back, receiptComing }) {
  const [c, setC] = useState(null);
  useEffect(() => {
    if (!sessionId) return undefined;
    let live = true, tries = 0, timer = null;
    const read = () => fetch(`${api}/give/${encodeURIComponent(orgSlug)}/membership-confirmation?s=${encodeURIComponent(sessionId)}`, { cache: "no-store" })
      .then(r => (r.ok ? r.json() : null)).then(x => {
        if (!live) return;
        if (x) setC(x);
        if (!referenceReady(x, receiptComing) && ++tries < 27) timer = setTimeout(read, tries < 15 ? 2000 : 10000);   // the reference fills in by itself
      }).catch(() => { if (live && ++tries < 27) timer = setTimeout(read, tries < 15 ? 2000 : 10000); });
    read();
    return () => { live = false; clearTimeout(timer); };
  }, [api, orgSlug, sessionId, receiptComing]);

  const name = orgName;
  const backTo = safeBack(back);
  const dates = !c ? null
    : !c.landed ? "Your membership is being set up. This page shows it in a few seconds."
    : c.expiresOn ? `Member from ${displayDate(c.startsOn)} through ${displayDate(c.expiresOn)}${c.autoRenews ? ", and it renews by itself" : ""}.`
    : "A member for life.";
  return (
    <div className="thanks-joined" data-testid="joined-welcome" style={{ fontSize: 16, color: T.ink2, maxWidth: 440, lineHeight: 1.6, display: "flex", flexDirection: "column", gap: 14, alignItems: "center" }}>
      <div>You are a member of <strong>{name}</strong>. Thank you for joining.</div>
      {c && (
        <div data-testid="joined-card" aria-label={`${c.levelName} membership card`}
          style={{ width: "100%", maxWidth: 340, boxSizing: "border-box", borderRadius: 16, padding: "18px 20px", textAlign: "left",
                   background: th.primary, color: th.primaryFg, boxShadow: "0 12px 28px rgba(15,26,18,0.18)" }}>
          <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", opacity: 0.85 }}>{name}</div>
          <div style={{ fontSize: 24, fontFamily: th.serif, margin: "10px 0 6px", lineHeight: 1.2 }}>{c.levelName}</div>
          <div data-testid="joined-dates" style={{ fontSize: 13.5, opacity: 0.92 }}>{dates}</div>
        </div>)}
      {c && <FactList rows={membershipFactRows(c)} testId="joined-facts" />}
      {c && c.landed && !c.autoRenews && c.expiresOn && <div data-testid="joined-renewal" style={{ fontSize: 14.5 }}>{NO_RENEWAL}</div>}
      {c && !c.reference && <div data-testid="joined-coming" aria-live="polite" style={{ fontSize: 13.5, opacity: 0.85 }}>Your reference is on the way. This page fills it in when Stripe confirms.</div>}
      {receiptComing ? <div style={{ fontSize: 14.5 }}>Your receipt is on its way to your email, and it says how much of the membership is tax-deductible.</div> : null}
      <div data-testid="joined-your-page" style={{ fontSize: 14.5 }}>
        Your member card, with the code to show at the door, is on your own page.{" "}
        <a href={`/you/${encodeURIComponent(orgSlug)}`} style={{ color: th.primary, fontWeight: 700 }}>Open your page</a>{" "}
        and we will email a link to the address you paid with.
      </div>
      {backTo && (
        <a data-testid="joined-back" href={backTo.href} rel="noopener" style={{ color: th.primary, fontWeight: 700, fontSize: 15 }}>Back to {backTo.host}</a>)}
    </div>
  );
}
