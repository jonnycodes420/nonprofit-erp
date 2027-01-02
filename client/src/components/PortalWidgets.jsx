// BUILD-54 §4 — the ONE portal-page widget renderer, shared by the live donor
// page (Portal.jsx) and the in-place editor (PortalEditor, which feeds it
// SAMPLE donor data only). Every widget is typed data validated server-side;
// nothing here ever injects markup — strings render as React text nodes, and
// the only iframe sources are BUILT here from a stored {provider, videoId}
// (allowlisted, parsed server-side — never a caller-supplied URL).
import { Component } from "react";
import { fmtFull } from "../lib/money";
import { PAGE_BLOCKS } from "../../../shared/pageBlockKinds.js";
import { resolveAssetUrl } from "../lib/assetUrl";
import { bannerImgStyle, bannerSrcSet, PORTAL_CAMPAIGN_HERO_RATIO, PORTAL_IMPACT_PHOTO_RATIO, PORTAL_WIDGET_IMAGE_RATIO } from "./PortalBanner";
import { displayDate } from "../../../shared/displayDate";
import { VolunteerBlock, volunteerDraws } from "./VolunteerBlocks";
import { PageBlock, goalFor } from "./PageBlocks";

// PAGES-1 · NEVER AN EMPTY BLOCK ON A PUBLIC PAGE. A block with nothing true
// to show renders nothing (the editor draws its own dashed "Empty block" box
// around an empty node), so a template or a half-built page never shows a
// blank card, a broken frame or a placeholder to a donor.
const filled = v => typeof v === "string" ? v.trim() !== "" : v != null;
export function blockHasContent(w) {
  if (!w) return false;
  switch (w.type) {
    case "hero": return filled(w.image) || filled(w.heading) || filled(w.sub);
    case "richtext": return Array.isArray(w.blocks) && w.blocks.some(b => filled(b && b.text) || (Array.isArray(b && b.items) && b.items.some(filled)));
    case "image": return filled(w.image);
    case "gallery": return Array.isArray(w.images) && w.images.some(filled);
    case "stats": return Array.isArray(w.items) && w.items.some(i => i && filled(i.value) && filled(i.label));
    case "staff": return Array.isArray(w.members) && w.members.some(m => m && filled(m.name));
    case "faq": return Array.isArray(w.items) && w.items.some(i => i && filled(i.q) && filled(i.a));
    case "video": return filled(w.videoId);
    case "quote": return filled(w.text);
    default: return true;
  }
}

// FIX-299: does a donor see anything where this block is? Its own content above, and what the server filled in: a match or
// a countdown only while its campaign runs, a list only with something in it. WidgetView draws nothing when this says no,
// so a page can ask first and leave out an empty band.
export function blockDraws(w, ctx) {
  if (!blockHasContent(w)) return false;
  switch (w.type) {
    case "countdown": return !!w.sentence && w.state !== "ended";
    case "matchchallenge": return !!(w.match && w.match.sentence) && (w.match.state === "open" || w.match.state === "met");
    case "recentgifts": return Array.isArray(w.gifts) && w.gifts.length > 0;
    case "campaign": return !!w.campaign;
    case "funds": return Array.isArray(w.funds) && w.funds.length > 0;
    case "impact": return !!(ctx && ctx.me && ctx.me.impact && ctx.me.impact.length) || (Array.isArray(w.updates) && w.updates.length > 0);
    // FIX-299: a volunteer or membership page's own; in the editor they say themselves what is missing.
    case "opportunities": case "volwaiver": case "volimpact": case "volquote": return !!(ctx && ctx.editing) || volunteerDraws(w, ctx && ctx.volData);
    case "goalbar": return !!(ctx && (ctx.editing || goalFor(w, ctx)));
    default: return Object.hasOwn(PAGE_BLOCKS, w.type);   // an email's own block, or a kind nobody knows, draws nothing
  }
}

// FIX-2 C — this surface's colours, named once (it keeps its own palette;
// see tests/fix2-c-hex.test.js for why a public surface does).
const PAL = {
  hair: "#e7e4dc",
  wash: "#efece5",
  bodyDark: "#3a3a35",
  muted: "#6b6b64",
  cream: "#f0ede6",
  white: "#ffffff",
};


const muted = { fontSize: 13, color: "#6b6b64", lineHeight: 1.6 };
const h2 = { fontFamily: "var(--pt-serif, 'DM Serif Display',Georgia,serif)", fontWeight: 400, fontSize: 22, margin: "0 0 12px" };
const cardStyle = { background: "#fff", border: "var(--pt-card-border, 1px solid "+PAL.hair+")", borderRadius: "var(--pt-card-radius, 14px)", boxShadow: "var(--pt-card-shadow, none)", padding: "20px 22px", marginBottom: 18 };

export function StoryBlocksView({ blocks }) {
  if (!Array.isArray(blocks) || !blocks.length) return null;
  return (
    <div style={{ fontSize: 14, lineHeight: 1.7 }}>
      {blocks.map((b, i) => {
        if (b.type === "h2") return <div key={i} style={{ ...h2, fontSize: 18, margin: "14px 0 6px" }}>{b.text}</div>;
        if (b.type === "ul") return <ul key={i} style={{ margin: "8px 0", paddingLeft: 22 }}>{(b.items || []).map((it, j) => <li key={j} style={{ marginBottom: 4 }}>{it}</li>)}</ul>;
        return <p key={i} style={{ margin: "8px 0" }}>{b.text}</p>;
      })}
    </div>
  );
}

function GoalBar({ goal }) {
  if (!goal || !(goal.amount > 0)) return null;
  return (
    <div style={{ marginTop: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 6 }}>
        <span style={{ fontWeight: 700 }}>{fmtFull(goal.raised)} raised</span>
        <span style={muted}>of {fmtFull(goal.amount)}{goal.percent != null ? ` · ${goal.percent}%` : ""}</span>
      </div>
      <div style={{ height: 10, background: PAL.wash, borderRadius: 5, overflow: "hidden" }}>
        <div style={{ width: `${Math.max(2, Math.min(100, goal.percent || 0))}%`, height: "100%", background: "var(--pt-primary)" }} />
      </div>
    </div>
  );
}

// ctx: { giveSlug, me | null, renderMyGiving() — supplied by the host page
//        (live donor data on the portal, SAMPLE data in the editor) }
export function WidgetView({ w, ctx }) {
  if (!blockDraws(w, ctx)) return null;
  switch (w.type) {
    case "hero":
      return (
        <div style={{ marginBottom: 18 }}>
          {/* BUILD-65 Part 3 — fixed-ratio media frame + non-destructive crop
              (focal-center fallback); the editor crop preview shares it. */}
          {w.image && (
            <div style={{ position: "relative", width: "100%", aspectRatio: PORTAL_WIDGET_IMAGE_RATIO, overflow: "hidden", borderRadius: "var(--pt-card-radius, 14px)" }}>
              <img src={resolveAssetUrl(w.image)} {...(bannerSrcSet(w.image) ? { srcSet: bannerSrcSet(w.image), sizes: "100vw" } : {})} alt={w.alt || ""} loading="lazy" decoding="async" style={bannerImgStyle(undefined, w.imageCrop)} />
            </div>
          )}
          {(w.heading || w.sub) && (
            <div style={{ padding: w.image ? "14px 4px 0" : "8px 4px 0" }}>
              {w.heading && <div role="heading" aria-level={2} style={{ ...h2, fontSize: w.size === "tall" ? 30 : 24, marginBottom: 4 }}>{w.heading}</div>}
              {w.sub && <div style={{ fontSize: 15, lineHeight: 1.6, color: PAL.bodyDark }}>{w.sub}</div>}
            </div>
          )}
        </div>
      );
    case "richtext":
      return <div style={cardStyle}><StoryBlocksView blocks={w.blocks} /></div>;
    case "image":
      return (
        <figure style={{ margin: "0 0 18px" }}>
          {/* BUILD-65 Part 3 — fixed-ratio frame + non-destructive crop. */}
          <div style={{ position: "relative", width: "100%", aspectRatio: PORTAL_WIDGET_IMAGE_RATIO, overflow: "hidden", borderRadius: "var(--pt-card-radius, 14px)" }}>
            <img src={resolveAssetUrl(w.image)} {...(bannerSrcSet(w.image) ? { srcSet: bannerSrcSet(w.image), sizes: "100vw" } : {})} alt={w.alt || w.caption || ""} loading="lazy" decoding="async" style={bannerImgStyle(undefined, w.imageCrop)} />
          </div>
          {w.caption && <figcaption style={{ ...muted, marginTop: 6 }}>{w.caption}</figcaption>}
        </figure>
      );
    case "gallery":
      return (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(140px,1fr))", gap: 8, marginBottom: 18 }}>
          {(w.images || []).filter(filled).map((u, i) => (
            <img key={i} src={resolveAssetUrl(u)} alt="" style={{ width: "100%", height: 120, objectFit: "cover", borderRadius: 10, display: "block" }} />
          ))}
        </div>
      );
    case "stats":
      return (
        <div style={{ ...cardStyle, display: "flex", gap: 28, flexWrap: "wrap" }}>
          {(w.items || []).filter(s => s && filled(s.value) && filled(s.label)).map((s, i) => (
            <div key={i}>
              <div style={{ fontSize: 28, fontWeight: 700, fontFamily: "var(--pt-serif, Georgia,serif)" }}>{s.value}</div>
              <div style={{ fontSize: 12, fontWeight: 700, color: PAL.muted }}>{s.label}</div>
            </div>
          ))}
        </div>
      );
    case "funds":
      return (
        <div style={cardStyle}>
          {w.heading && <h2 style={h2}>{w.heading}</h2>}
          {(w.funds || []).map(f => (
            <div key={f.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "10px 0", borderTop: "1px solid "+PAL.cream }}>
              <div>
                <div style={{ fontSize: 14, fontWeight: 700 }}>{f.name}</div>
                {f.description && <div style={{ ...muted, marginTop: 2 }}>{f.description}</div>}
              </div>
              {/* BUILD-55 — each card's Give carries ITS fund as the designation
                  (?fund= preselects on the giving page → gifts.fund_id → the
                  impact matcher), never the generic undesignated link. */}
              <a href={`/give/${ctx.giveSlug}?fund=${encodeURIComponent(f.id)}`} aria-label={`Give to ${f.name}`} style={{ background: "var(--pt-button, var(--pt-primary))", color: "var(--pt-button-fg, "+PAL.white+")", textDecoration: "none", borderRadius: 8, padding: "8px 16px", fontSize: 13, fontWeight: 700, whiteSpace: "nowrap" }}>Give</a>
            </div>
          ))}
        </div>
      );
    case "campaign": {
      const c = w.campaign;   // never fabricate: no content, no widget (blockDraws)
      return (
        <div style={{ ...cardStyle, padding: 0, overflow: "hidden" }}>
          {/* BUILD-65 Part 3 — non-destructive crop (or focal fallback) into a
              fixed ratio, so the editor crop preview shows exactly this. */}
          {c.heroImage && (
            <div style={{ position: "relative", width: "100%", aspectRatio: PORTAL_CAMPAIGN_HERO_RATIO, overflow: "hidden" }}>
              <img src={resolveAssetUrl(c.heroImage)} {...(bannerSrcSet(c.heroImage) ? { srcSet: bannerSrcSet(c.heroImage), sizes: "100vw" } : {})} alt="" loading="lazy" decoding="async" style={bannerImgStyle(c.heroFocal, c.heroCrop)} />
            </div>
          )}
          <div style={{ padding: "20px 22px" }}>
            <h2 style={{ ...h2, marginBottom: 6 }}>{c.name}</h2>
            {c.description && <p style={{ fontSize: 14, lineHeight: 1.7, margin: "0 0 8px", color: PAL.bodyDark }}>{c.description}</p>}
            <StoryBlocksView blocks={c.story} />
            <GoalBar goal={c.goal} />
          </div>
        </div>
      );
    }
    // ── CAMPAIGN-2 · THE THREE A CAMPAIGN PAGE NEEDS ──────────────────────
    // Each renders NOTHING when the server had nothing true to hand it: the
    // `campaign` branch above's rule ("never fabricate — no content, no
    // widget"), applied to a deadline nobody set, a match nobody funded and a
    // list with no gifts in it yet. FIX-299: nor a match or a countdown whose
    // campaign is over. blockDraws, above, says so for all three.
    case "countdown": {
      return (
        <div style={{ ...cardStyle, textAlign: "center" }}>
          {w.heading ? <div role="heading" aria-level={2} style={{ ...h2, marginBottom: 6 }}>{w.heading}</div> : null}
          <div className="w-countdown" style={{ fontSize: 20, fontWeight: 800, color: PAL.bodyDark }}>{w.sentence}</div>
        </div>
      );
    }
    case "matchchallenge": {
      const m = w.match;
      const pct = m.potCents > 0 ? Math.min(100, Math.round((m.claimedCents / m.potCents) * 100)) : 0;
      return (
        <div className="w-match" style={{ ...cardStyle }}>
          <div role="heading" aria-level={2} style={{ ...h2, marginBottom: 6 }}>{m.state === "met" ? "The match has been met" : "Gifts are being doubled"}</div>
          <p style={{ fontSize: 14, lineHeight: 1.7, margin: "0 0 10px", color: PAL.bodyDark }}>{m.sentence}</p>
          <div style={{ height: 10, background: PAL.wash, borderRadius: 5, overflow: "hidden" }}>
            <div style={{ width: `${Math.max(2, pct)}%`, height: "100%", background: "var(--pt-primary)" }} />
          </div>
        </div>
      );
    }
    case "recentgifts": {
      const gifts = w.gifts;
      const nobodyNamed = gifts.every(g => !g.amount && g.who === "Anonymous");   // FIX-299: a count, not eight lines of one word
      return (
        <div className="w-recentgifts" style={{ ...cardStyle }}>
          <div role="heading" aria-level={2} style={{ ...h2, marginBottom: 8 }}>{w.heading || "Recent gifts"}</div>
          {nobodyNamed ? <p style={{ fontSize: 14, margin: 0, color: PAL.bodyDark }}>{gifts.length} recent {gifts.length === 1 ? "gift" : "gifts"}.</p> : <ul style={{ margin: 0, padding: 0, listStyle: "none" }}>
            {gifts.map((g, i) => (
              <li key={i} style={{ display: "flex", justifyContent: "space-between", gap: 10,
                                   fontSize: 14, padding: "6px 0", borderTop: i ? `1px solid ${PAL.wash}` : "none" }}>
                <span style={{ color: PAL.bodyDark, fontWeight: 600 }}>{g.who}</span>
                {/* THE AMOUNT IS ONLY HERE WHEN THE ORGANISATION TURNED IT ON.
                    With it off the server sends no number at all, so this page
                    cannot leak one by rendering a field it was handed. */}
                {g.amount ? <span style={muted}>{g.amount}</span> : null}
              </li>
            ))}
          </ul>}
          <div style={{ ...muted, fontSize: 12, marginTop: 10, lineHeight: 1.5 }}>{w.definition}</div>
        </div>
      );
    }
    case "impact": {
      // Donor-matched feed when the signed-in donor HAS matches; otherwise the
      // resolved org-wide published updates (BUILD-55 — a signed-in donor with
      // no matches, and the editor's sample donor, used to see nothing/sample
      // here even when the org had real published updates).
      const updates = (ctx.me?.impact?.length) ? ctx.me.impact : (w.updates || []);
      return (
        <div style={cardStyle}>
          <h2 style={h2}>{w.heading || "What your giving made possible"}</h2>
          {updates.map(u => (
            <div key={u.id} style={{ marginBottom: 20 }}>
              <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 4 }}>{u.title}</div>
              {(u.photos || []).length > 0 && (
                <div style={{ display: "flex", gap: 8, margin: "8px 0", flexWrap: "wrap" }}>
                  {/* BUILD-65 Part 3 — per-photo crop (or center fallback) in the
                      fixed impact ratio; the editor preview shares it. */}
                  {u.photos.map((p, i) => (
                    <div key={i} style={{ position: "relative", width: 200, maxWidth: "100%", aspectRatio: PORTAL_IMPACT_PHOTO_RATIO, borderRadius: 8, overflow: "hidden" }}>
                      <img src={resolveAssetUrl(p)} alt="" loading="lazy" decoding="async" style={bannerImgStyle(undefined, (u.photoCrops || [])[i])} />
                    </div>
                  ))}
                </div>
              )}
              {u.body && <div style={{ fontSize: 14, lineHeight: 1.7, whiteSpace: "pre-wrap" }}>{u.body}</div>}
              <div style={{ ...muted, marginTop: 4, fontSize: 12 }}>{displayDate(u.date)}</div>
            </div>
          ))}
        </div>
      );
    }
    case "quote":
      if (!String(w.text || "").trim()) return null;   // EDITOR-1: no words yet, nothing to show
      return (
        <blockquote style={{ ...cardStyle, margin: "0 0 18px", borderLeft: "4px solid var(--pt-accent)" }}>
          <div style={{ fontFamily: "var(--pt-serif, Georgia,serif)", fontSize: 18, lineHeight: 1.6 }}>“{w.text}”</div>
          {w.attribution && <div style={{ ...muted, marginTop: 8 }}>{w.attribution}</div>}
        </blockquote>
      );
    case "staff":
      return (
        <div style={cardStyle}>
          <div style={{ display: "flex", gap: 18, flexWrap: "wrap" }}>
            {(w.members || []).filter(m => m && filled(m.name)).map((m, i) => (
              <div key={i} style={{ width: 120, textAlign: "center" }}>
                {m.photo
                  ? <img src={resolveAssetUrl(m.photo)} alt="" style={{ width: 72, height: 72, borderRadius: "50%", objectFit: "cover", margin: "0 auto 8px", display: "block" }} />
                  : <div style={{ width: 72, height: 72, borderRadius: "50%", background: "var(--pt-primary)", color: "var(--pt-primary-fg,"+PAL.white+")", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "var(--pt-serif,Georgia,serif)", fontSize: 26, margin: "0 auto 8px" }}>{m.name.slice(0, 1)}</div>}
                <div style={{ fontSize: 13, fontWeight: 700 }}>{m.name}</div>
                {m.role && <div style={{ ...muted, fontSize: 12 }}>{m.role}</div>}
              </div>
            ))}
          </div>
          {w.contactEmail && <div style={{ ...muted, marginTop: 12 }}>Questions? <a href={`mailto:${w.contactEmail}`} style={{ color: "var(--pt-link, var(--pt-button, var(--pt-primary)))" }}>{w.contactEmail}</a></div>}
        </div>
      );
    case "faq":
      return (
        <div style={cardStyle}>
          {(w.items || []).filter(it => it && filled(it.q) && filled(it.a)).map((it, i) => (
            <details key={i} style={{ borderTop: i ? "1px solid "+PAL.cream : "none", padding: "10px 0" }}>
              <summary style={{ fontSize: 14, fontWeight: 700, cursor: "pointer" }}>{it.q}</summary>
              <div style={{ fontSize: 14, lineHeight: 1.7, marginTop: 6 }}>{it.a}</div>
            </details>
          ))}
        </div>
      );
    case "video": {
      // Allowlisted providers only; src is CONSTRUCTED from the stored id.
      const src = w.provider === "vimeo"
        ? `https://player.vimeo.com/video/${encodeURIComponent(w.videoId)}`
        : `https://www.youtube-nocookie.com/embed/${encodeURIComponent(w.videoId)}`;
      return (
        <figure style={{ margin: "0 0 18px" }}>
          <div style={{ position: "relative", paddingBottom: "56.25%", height: 0, borderRadius: "var(--pt-card-radius, 14px)", overflow: "hidden" }}>
            <iframe title={w.caption || "Video"} src={src} allow="encrypted-media; picture-in-picture; fullscreen"
              style={{ position: "absolute", inset: 0, width: "100%", height: "100%", border: 0 }} />
          </div>
          {w.caption && <figcaption style={{ ...muted, marginTop: 6 }}>{w.caption}</figcaption>}
        </figure>
      );
    }
    case "give":
      // §5 vertical rhythm — a solid band in the org's own color, not another
      // white card in a uniform stack.
      return (
        <div style={{ background: "var(--pt-primary)", color: "var(--pt-primary-fg, "+PAL.white+")", borderRadius: "var(--pt-card-radius, 14px)", padding: "26px 24px", marginBottom: 18, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div role="heading" aria-level={2} style={{ fontFamily: "var(--pt-serif, Georgia,serif)", fontSize: 20 }}>{w.heading || "Make a new gift"}</div>
          <a href={`/give/${ctx.giveSlug}`} style={{ background: "var(--pt-primary-fg, "+PAL.white+")", color: "var(--pt-primary)", textDecoration: "none", borderRadius: 10, padding: "12px 26px", fontSize: 15, fontWeight: 700 }}>{w.buttonLabel || "Give"}</a>
        </div>
      );
    case "mygiving":
      return ctx.renderMyGiving ? ctx.renderMyGiving() : null;
    // VOL-PAGE-1 — the volunteer page's own blocks, drawn from the programme's
    // live data (VolunteerBlocks.jsx), through this same one renderer.
    case "opportunities": case "shiftpicker": case "volsignup": case "volwaiver":
    case "volimpact": case "volquote": case "groupsignup":
      return <VolunteerBlock w={w} ctx={ctx} />;
    case "pageheader": case "goalbar": case "memberlevels": case "pagefooter":
      return <PageBlock w={w} ctx={ctx} />;
    default:
      return null;
  }
}

// 2026-08-15 wide-width pass — the kind→span map for the published-page grid.
// At >=1280px Portal.jsx's PortalStyles turns .pt-widgets into a two-track CSS
// grid; full-width kinds span both tracks via inline gridColumn, pairable
// kinds take one column each and FLOW IN SOURCE ORDER (grid auto-placement),
// which preserves the published widget-order contract. The editor deliberately
// does NOT load PortalStyles, so its previews stay a single column — below
// 1280px (and everywhere without the CSS) the wrappers are inert divs and the
// page renders exactly as before.
// BUILD-95 §5B — from the ONE registry (`shared/pageWidgets.js`), not a second
// literal. A widget whose layout is declared in two places eventually has two
// different layouts.

// `decorate(w, node)` (optional) lets a host wrap each widget's rendered node
// with chrome INSIDE its grid cell — the editor's selection/reorder controls
// ride this seam so the desktop preview keeps the REAL .pt-widgets grid
// instead of falling back to one PageRenderer per widget (BUILD-55 Part 2).
// FIX-299: a block that can't be drawn (damaged saved data) is left out by itself. It never takes the page, and the giving form, with it.
class OneBlock extends Component {
  constructor(p) { super(p); this.state = { bad: false }; }
  static getDerivedStateFromError() { return { bad: true }; }
  componentDidUpdate(was) { if (this.state.bad && was.w !== this.props.w) this.setState({ bad: false }); }   // mended in the editor
  render() { return this.state.bad ? null : <WidgetView w={this.props.w} ctx={this.props.ctx} />; }
}

export function PageRenderer({ page, ctx, decorate }) {
  if (!page || !Array.isArray(page.widgets) || !page.widgets.length) return null;
  return (
    <div className="pt-widgets">
      {page.widgets.map(w => (
        <div key={w.id} style={PAGE_BLOCKS[w.type] === true ? { gridColumn: "1 / -1", minWidth: 0 } : { minWidth: 0 }}>
          {decorate ? decorate(w, <OneBlock w={w} ctx={ctx} />) : <OneBlock w={w} ctx={ctx} />}
        </div>
      ))}
    </div>
  );
}

// LOGO-1. The line under a donor's page when the organization turned it on: "Powered by" and Steward's logo. Here and not
// in StewardLogo.jsx because the giving page and the portal have this file already (tests/page-budget.test.js counts each file).
export function PoweredBySteward() {
  return <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>Powered by <img src="/brand/steward-logo.svg?v=52f"
    alt="Steward" width={74} height={14} decoding="async" /></span>;
}
