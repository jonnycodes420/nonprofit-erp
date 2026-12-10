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

const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };

export default function JoinedWelcome({ api, orgSlug, orgName, th, sessionId, back, receiptComing }) {
  const [c, setC] = useState(null);
  useEffect(() => {
    if (!sessionId) return undefined;
    let live = true, tries = 0, timer = null;
    const read = () => fetch(`${api}/give/${encodeURIComponent(orgSlug)}/membership-confirmation?s=${encodeURIComponent(sessionId)}`, { cache: "no-store" })
      .then(r => (r.ok ? r.json() : null)).then(x => {
        if (!live) return;
        if (x) setC(x);
        if ((!x || !x.landed) && ++tries < 15) timer = setTimeout(read, 2000);
      }).catch(() => { if (live && ++tries < 15) timer = setTimeout(read, 2000); });
    read();
    return () => { live = false; clearTimeout(timer); };
  }, [api, orgSlug, sessionId]);

  const name = orgName;
  const backHost = back ? hostOf(back) : "";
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
      {receiptComing ? <div style={{ fontSize: 14.5 }}>Your receipt is on its way to your email, and it says how much of the membership is tax-deductible.</div> : null}
      <div data-testid="joined-your-page" style={{ fontSize: 14.5 }}>
        Your member card, with the code to show at the door, is on your own page.{" "}
        <a href={`/you/${encodeURIComponent(orgSlug)}`} style={{ color: th.primary, fontWeight: 700 }}>Open your page</a>{" "}
        and we will email a link to the address you paid with.
      </div>
      {backHost && (
        <a data-testid="joined-back" href={back} rel="noopener" style={{ color: th.primary, fontWeight: 700, fontSize: 15 }}>Back to {backHost}</a>)}
    </div>
  );
}
