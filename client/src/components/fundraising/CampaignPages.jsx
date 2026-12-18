// fundraising/CampaignPages.jsx · DONOR-2 item 5 (F9). THE WAY IN FROM FUNDRAISING.
//
//   PagesDecision    the screen's decision (WHY-1), as GET /fundraising/overview
//                    states it (server/reports/campaignPages.js): a name, the
//                    reason with its figures (each opens its rows) and one step
//   CampaignPageTile a campaign's own giving page on its card: the thumbnail,
//                    Live page or Draft page, Edit page and Copy link
//   PublicPagesRow   the row under the campaigns that opens Public pages
//
// The thumbnail is the page's own cover or, with none, a calm gradient with its
// name: never a stock photo (the card would show a stranger as the org's).
import { useState } from "react";
import { apiFetch } from "../../api";
import { T } from "../shared";
import { Figure } from "../Figure";
import { resolveAssetUrl } from "../../lib/assetUrl";
import { errorMessage } from "../../lib/domainError";

const btn = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "7px 13px", fontSize: 13, fontWeight: 700, color: T.ink, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" };
const link = { background: "none", border: "none", padding: 0, fontSize: 13, fontWeight: 700, color: T.greenDk, cursor: "pointer", fontFamily: "inherit" };
const stop = e => e.stopPropagation();

// Copy a public link; when the clipboard is refused, the link is shown to copy by hand.
export function CopyLinkButton({ href, style = link, testid = "copy-link", label = "Copy link" }) {
  const [done, setDone] = useState(false);
  if (!href) return null;
  const copy = async e => {
    stop(e);
    try { await navigator.clipboard.writeText(href); setDone(true); setTimeout(() => setDone(false), 1800); }
    catch { window.prompt("Copy this link", href); }
  };
  return <button type="button" data-testid={testid} style={style} onClick={copy}>{done ? "Copied" : label}</button>;
}

export function PageThumb({ thumb, title, width = 96, height = 64 }) {
  const src = thumb && thumb.url ? resolveAssetUrl(thumb.url) : null;
  return (
    <div aria-hidden="true" style={{ width, height, flexShrink: 0, borderRadius: 8, overflow: "hidden", border: "1px solid " + T.bg2,
      background: src ? `center / cover no-repeat url("${src}")` : `linear-gradient(135deg, ${T.bg2}, ${T.white})`,
      backgroundPosition: src ? `${Math.round((thumb.fx ?? 0.5) * 100)}% ${Math.round((thumb.fy ?? 0.5) * 100)}%` : undefined,
      display: "flex", alignItems: "flex-end", padding: src ? 0 : 6, boxSizing: "border-box" }}>
      {!src && <span style={{ fontFamily: "'Lora', Georgia, serif", fontSize: 10.5, lineHeight: 1.15, color: T.ink, overflow: "hidden" }}>{title}</span>}
    </div>
  );
}

// A campaign's own page, on its card.
export function CampaignPageTile({ page, isReadOnly }) {
  if (!page) return null;
  const live = page.status === "live";
  return (
    <div data-testid="campaign-page-tile" data-page-status={page.status} onClick={stop}
      style={{ display: "flex", gap: 12, alignItems: "center", border: "1px solid " + T.bg2, borderRadius: 12, padding: 8, background: T.white, minWidth: 0 }}>
      <PageThumb thumb={page.thumb} title={page.title} />
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 12.5, fontWeight: 700, color: live ? T.greenDk : T.gold700, display: "flex", alignItems: "center", gap: 6 }}>
          <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: 99, background: live ? T.greenDk : T.gold }} />{page.statusWords}
        </div>
        <div style={{ fontSize: 12, color: T.ink3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{page.title}</div>
        <div style={{ display: "flex", gap: 12, marginTop: 4, flexWrap: "wrap" }}>
          {!isReadOnly && <a href={page.edit} data-testid="campaign-page-edit" style={{ ...link, textDecoration: "none" }} onClick={stop}>Edit page</a>}
          {live ? <CopyLinkButton href={page.link} testid="campaign-page-copy" />
            : <span style={{ fontSize: 12, color: T.ink3 }}>{page.status === "waiting" ? "Connect payments first" : "No link until it is live"}</span>}
        </div>
      </div>
    </div>
  );
}

// The row that opens every public page.
export function PublicPagesRow({ onNavigate, count }) {
  return (
    <div data-testid="fr-public-pages-row" style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", background: T.white, border: "1px solid " + T.bg3, borderRadius: 16, padding: "14px 18px", marginTop: 16 }}>
      <div style={{ flex: "1 1 260px", minWidth: 0 }}>
        <div style={{ fontSize: 14.5, fontWeight: 700, color: T.ink }}>All your public pages in one place</div>
        <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 2 }}>Giving, membership, volunteer sign-up, events and the emails that follow{count ? `. ${count} giving ${count === 1 ? "page" : "pages"} so far.` : "."}</div>
      </div>
      <button type="button" style={btn} onClick={() => onNavigate && onNavigate("publicpages")}>Open public pages</button>
    </div>
  );
}

// The screen's decision: the reason's figures open their rows; the step is a person's.
export function PagesDecision({ d, isReadOnly, onNavigate, onNew, onOpenCampaign }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (!d || !Array.isArray(d.parts) || !d.parts.length) return null;
  const s = d.step || {};
  const run = async () => {
    setErr("");
    if (s.kind === "edit" && s.href) { window.location.href = s.href; return; }
    if (s.kind === "new") { onNew && onNew(); return; }
    if (s.kind === "connect") { onNavigate && onNavigate("settings", { section: "connections" }); return; }
    if (s.kind === "open" && s.campaignId) { onOpenCampaign && onOpenCampaign(s.campaignId); return; }
    if (s.kind === "start" && s.campaignId) {
      // The one page-creation path (POST /giving-pages), linked to the campaign; it opens a draft in the editor.
      setBusy(true);
      try {
        const row = await apiFetch("/giving-pages", { method: "POST", body: JSON.stringify({ title: s.title || "Our campaign", campaignId: s.campaignId }) });
        if (row && row.id) window.location.href = `/portal-editor?page=${encodeURIComponent(row.id)}&back=${encodeURIComponent("/app/fundraising")}`;
      } catch (e) { setErr(errorMessage(e, "The page could not be made. Try again in a moment.")); }
      setBusy(false);
    }
  };
  const writes = ["start", "new"].includes(s.kind);
  return (
    <div data-testid="fr-pages-decision" style={{ background: T.ink, color: T.white, borderRadius: 16, padding: "16px 20px", marginBottom: 18, display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
      <div style={{ flex: "1 1 320px", fontSize: 14.5, lineHeight: 1.55, minWidth: 0 }}>
        {d.parts.map((p, i) => p.figure
          ? <span key={i} style={{ fontWeight: 700 }}><Figure variant="inline" kind={p.figure.measure === "money" ? "money" : "count"} whole value={p.figure.value} label={p.figure.label}
              definition={p.figure.sentence || undefined} source={p.figure.source} why={false} /></span>
          : <span key={i}>{p.text}</span>)}
        {err && <div role="alert" style={{ marginTop: 6, fontSize: 13 }}>{err}</div>}
      </div>
      {s.kind === "copy" ? <CopyLinkButton href={s.link} label={s.label} testid="fr-decision-step"
          style={{ ...btn, background: T.greenDk, color: T.white, border: "none" }} />
        : (!writes || !isReadOnly) && s.label && (
          <button type="button" data-testid="fr-decision-step" disabled={busy} onClick={run}
            style={{ ...btn, background: T.greenDk, color: T.white, border: "none", opacity: busy ? 0.7 : 1 }}>{busy ? "Opening…" : s.label}</button>
        )}
    </div>
  );
}
