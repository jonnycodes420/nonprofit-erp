// client/src/pages/EmbeddedMemberships.jsx · MEMBERS-3 item 2. THE MEMBERSHIP LEVELS ON THE ORG'S OWN SITE.
//
// Reached only at /embed/memberships/:orgSlug (optionally ?level=<id>), which is what embed.js's
// `data-memberships` mode frames. It draws the SAME `LevelCard` the membership page draws, from the
// SAME public read (`GET /org/:orgSlug/memberships/public`): a framed level that differed from the
// hosted one would be a second product. The server decides which levels exist here: for sale, on
// show, this org's, and with `?level=` only that one (another org's id is a 404 from the server).
//
// No logo and no "Become a member" banner: it sits on the org's own page, under the org's own
// heading. The page background is transparent, so the host's colour shows between the cards.
//
// ── IT POSTS ITS HEIGHT OUT AND ACCEPTS NOTHING IN (EmbeddedForm's rule) ──────────────────────
// No message listener. The one message is `{ steward: "give-height", formId: "memberships:<org>" }`.
// Join leaves the frame for Stripe at the top, on the supporter's click (LevelCard).

import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { API } from "../lib/apiBase";
import { T } from "./publicTheme";
import { resolvePairing, cardChrome, THEME_DEFAULTS } from "../lib/portalTheme";
import { LevelCard } from "./MembershipsPage";

function resolveTheme(theme) {
  const t = theme || {};
  const primary = t.primary || THEME_DEFAULTS.primary, primaryFg = t.primaryFg || THEME_DEFAULTS.primaryFg;
  const pairing = resolvePairing(t.typePairing);
  return { primary, primaryFg, button: t.buttonColor || primary, buttonFg: t.buttonFg || primaryFg,
    serif: pairing.serif, sans: pairing.sans, cardStyle: t.cardStyle || "rounded", displayName: t.displayName || null };
}

export default function EmbeddedMemberships() {
  const { orgSlug } = useParams();
  const [data, setData] = useState(null);
  const [gone, setGone] = useState(false);
  const rootRef = useRef(null);
  const formId = "memberships:" + orgSlug;

  useEffect(() => {
    let alive = true;
    const level = new URLSearchParams(window.location.search).get("level");
    fetch(`${API}/org/${encodeURIComponent(orgSlug)}/memberships/public${level ? `?level=${encodeURIComponent(level)}` : ""}`)
      .then(r => (r.ok ? r.json() : Promise.reject(new Error("not_found"))))
      .then(d => { if (alive) setData(d); })
      .catch(() => { if (alive) setGone(true); });
    return () => { alive = false; };
  }, [orgSlug]);

  // The host's own background shows through: the page under the cards is transparent.
  useEffect(() => {
    const els = [document.documentElement, document.body];
    const was = els.map(e => e.style.background);
    els.forEach(e => { e.style.background = "transparent"; });
    return () => els.forEach((e, i) => { e.style.background = was[i]; });
  }, []);

  // The height, measured and sent: a ResizeObserver, so a card opening its checkout fields
  // grows the host's frame at once.
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return undefined;
    const send = () => {
      const h = Math.ceil(el.getBoundingClientRect().height) + 8;
      try { window.parent.postMessage({ steward: "give-height", formId, height: h }, "*"); } catch { /* not framed */ }
    };
    send();
    let ro = null;
    if (typeof ResizeObserver === "function") { ro = new ResizeObserver(send); ro.observe(el); }
    return () => { if (ro) ro.disconnect(); };
  }, [formId, data, gone]);

  const th = resolveTheme(data && data.theme);
  // 18px on top leaves room for the highlighted level's badge, which sits on its card's top edge.
  const wrap = { fontFamily: th.sans, background: "transparent", color: T.ink, padding: "18px 8px 16px", boxSizing: "border-box" };
  const card = { background: T.white, ...cardChrome(th.cardStyle, T.bg3), padding: "22px 24px" };
  const note = { ...card, maxWidth: 520, margin: "0 auto", fontSize: 15, color: T.ink, textAlign: "center" };

  if (gone) return <div ref={rootRef} style={wrap}><div style={note} data-testid="embed-closed">These memberships are not available.</div></div>;
  if (!data) return <div ref={rootRef} style={{ ...wrap, minHeight: 120 }} />;
  const closed = !!(data.join && data.join.open === false);
  const one = data.levels.length === 1;
  return (
    <div ref={rootRef} style={wrap} data-testid="embedded-memberships">
      <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700;800&family=DM+Serif+Display&display=swap" rel="stylesheet" />
      {closed && <div role="status" data-testid="membership-closed" style={{ ...note, marginBottom: 14 }}>{data.join.sentence}</div>}
      {!data.levels.length ? null : (
        <div style={{ display: "grid", gap: 16, alignItems: "stretch", maxWidth: one ? 440 : 1120, margin: "0 auto",
                      gridTemplateColumns: one ? "1fr" : "repeat(auto-fit, minmax(min(100%, 260px), 1fr))" }}>
          {data.levels.map(l => (
            <LevelCard key={l.id} l={l} th={th} card={card} orgSlug={orgSlug} prefill={null} mine={null} isMember={false} closed={closed} />))}
        </div>)}
      <div style={{ textAlign: "center", marginTop: 14 }}>
        <span style={{ display: "inline-block", background: T.white, borderRadius: 999, padding: "4px 12px", fontSize: 11.5, color: T.ink3, lineHeight: 1.6 }}>
          Payments are processed securely by Stripe. {data.orgName} never stores your card details.
        </span>
      </div>
    </div>
  );
}
