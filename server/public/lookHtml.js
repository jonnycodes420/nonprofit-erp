// server/public/lookHtml.js · DONOR-2. THE FOUR LOOKS, FOR A PAGE THE SERVER DRAWS.
//
// The event page (/e/:slug) and the volunteer hours page (/volunteer/log) are
// HTML the server writes, so they cannot wear client/src/pages/looks/. This
// kit gives them the same look from the same rules:
//   · colours only from shared/looks.js resolveLookTokens, which already holds
//     the org's own colours and every contrast fix (nothing here paints over a
//     colour the org set; the only literal colours are black and white scrims);
//   · the mark: the org's logo (its light version on a dark look), else its
//     name as a wordmark in the display serif. Never Steward's;
//   · the footer's tax status only when the legal name, a real EIN and the
//     receipt address are all on file (shared/receiptsReady.js, the rule
//     shared/lookTruth.js taxReady reads);
//   · every photo the panel lists is drawn, one of Steward's included (FIX-68); a slot with none shows the look's calm gradient.
//
// It reads one org row (lookOrg) and writes strings; it changes nothing.
"use strict";

let MODS = null;
async function mods() {
  if (MODS) return MODS;
  const [L, RR, PH] = await Promise.all([import("../../shared/looks.js"), import("../../shared/receiptsReady.js"), import("../../shared/placeholderCopy.js")]);
  MODS = { L, RR, PH };
  return MODS;
}

const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const SERIF = { evening: "'Lora',Georgia,serif", morning: "'Lora',Georgia,serif", bold: "'Lora',Georgia,serif", editorial: "'Crimson Text',Georgia,serif" };
const FONTS_HREF = "https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Lora:ital,wght@0,400;0,500;1,400;1,500&family=Crimson+Text:ital,wght@0,400;0,600;1,400&display=swap";
const ASSET = /^\/portal-assets\/pa_[a-f0-9]{24}$/;

// The one org row every server-drawn look reads.
async function lookOrg(query, orgId) {
  const [o] = await query(`SELECT id, name, org_slug, legal_name, ein, receipt_address FROM orgs WHERE id = ?`, [orgId]);
  if (!o) return null;
  // The brand is read by Core's one brand resolver (server/boot/helpers-3.js resolveOrgBrandTheme).
  const brand = await require("../boot/share").ctx.resolveOrgBrandTheme(orgId).catch(() => null);
  return { ...o, ...((brand && brand.stored) || {}) };
}

// Is `key` one of the four looks (not Classic, not unknown)?
async function isLook(key) { const { L } = await mods(); return L.isNewLook(key); }

// Everything a page needs to wear `lookKey`: tokens, the CSS variables, the
// mark, and the truth of the tax line.
// inert: the staff editor's preview, a sandboxed frame where no handler may run.
async function lookKit(org, lookKey, { inert = false } = {}) {
  const { L, RR, PH } = await mods();
  const key = L.isNewLook(lookKey) ? lookKey : "evening";
  const { tokens: t } = L.resolveLookTokens(key, org || {});
  const facts = { legalName: (org && org.legal_name) || "", ein: PH.publicEin(org && org.ein), receiptAddress: (org && org.receipt_address) || "" };
  const taxReady = RR.statementFieldsMissing(facts).length === 0;   // shared/lookTruth.js taxReady, the same rule
  const name = String((org && org.display_name) || "").trim() || (org && org.name) || "";
  const logo = org && (ASSET.test(String(org.logo || "")) || /^data:image\//.test(String(org.logo || "")) || /^https:\/\//.test(String(org.logo || ""))) ? org.logo : null;
  const logoLight = org && ASSET.test(String(org.logo_light_url || "")) ? org.logo_light_url : null;
  const vars = {
    "--lk-bg": t.bg, "--lk-surf": t.surf, "--lk-text": t.text, "--lk-body": t.body, "--lk-muted": t.muted,
    "--lk-acc": t.acc, "--lk-line": t.line, "--lk-edge": t.edge || t.muted, "--lk-cream": t.cream, "--lk-act": t.act, "--lk-act-text": t.actText,
    "--lk-serif": SERIF[key],
  };
  return {
    key, tokens: t, dark: !!t.dark, taxReady, inert,
    taxLine: taxReady ? `${facts.legalName} · EIN ${facts.ein}` : null,
    varsCss: Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(";"),
    mark: { name, logo, logoLight, town: L.townOf(org && org.receipt_address) },
    contactEmail: String((org && org.contact_email) || "").trim(),
    orgSlug: (org && org.org_slug) || "",
    splitHeadline: L.splitHeadline,
  };
}

// The org's mark: its logo, else its name in the display serif, with the town under it.
function markHtml(kit, { onPhoto = false, sub = "" } = {}) {
  const m = kit.mark;
  const logo = (kit.dark || onPhoto) && m.logoLight ? m.logoLight : m.logo;
  const small = sub || m.town;
  return `<span class="lk-mark${onPhoto ? " lk-onphoto" : ""}" data-testid="look-mark">${logo
    ? `<img src="${esc(logo)}" alt="${esc(m.name)}"${kit.inert ? "" : ` onerror="this.remove()"`}><span class="lk-word lk-sr">${esc(m.name)}</span>`
    : `<span class="lk-word" data-testid="look-wordmark">${esc(m.name)}${small ? `<small>${esc(small)}</small>` : ""}</span>`}</span>`;
}

// A headline with its second half in the accent's italic (the org's own words, split).
function headlineHtml(kit, text, { tag = "h1", attrs = "" } = {}) {
  const [a, b] = kit.splitHeadline(text);
  return `<${tag}${attrs}>${esc(a)}${b ? ` <em>${esc(b)}</em>` : ""}</${tag}>`;
}

// A photograph, or the look's gradient when there is none or it fails to load.
function photoHtml(path, { cls = "", alt = "", width = 1600, focus = "50% 50%", inner = "", attrs = "", inert = false } = {}) {
  const ok = ASSET.test(String(path || ""));
  return `<div class="lk-ph ${cls}${ok ? "" : " lk-nophoto"}" data-photo="${ok ? "yes" : "gradient"}"${attrs}>${ok
    ? `<img src="${esc(path)}?w=${width}" alt="${esc(alt)}" style="object-position:${esc(focus)}"${inert ? "" : ` onerror="this.parentNode.classList.add('lk-nophoto');this.remove()"`}>` : ""}${inner}</div>`;
}

// The footer: the mark, the tax status only when it is true, and the contact
// address only when the org gave one. `hideTax` is the page's own layer.
function footerHtml(kit, { hideTax = false, extra = "" } = {}) {
  return `<footer class="lk-foot" data-testid="look-footer"><div class="lk-in">${markHtml(kit)}<div class="lk-facts">
    ${kit.taxLine && !hideTax ? `<div data-testid="look-tax-line">Tax status<b>${esc(kit.taxLine)}</b></div>` : ""}
    ${kit.contactEmail ? `<div>Questions<b>${esc(kit.contactEmail)}</b></div>` : ""}${extra}</div></div></footer>`;
}

// The stylesheet the server-drawn looks share. The phone first; wider screens
// by media query (these pages are never drawn in the editor's phone frame
// except through an iframe, which has its own viewport).
const BASE_CSS = `
*{box-sizing:border-box}
html,body{margin:0}
:where(.lk :focus-visible){outline:2px solid var(--lk-text);outline-offset:2px;box-shadow:0 0 0 2px var(--lk-bg)}
.lk{min-height:100vh;background:var(--lk-bg);color:var(--lk-body);font-family:'DM Sans',system-ui,sans-serif;-webkit-font-smoothing:antialiased;overflow-x:hidden;font-size:16px}
.lk h1,.lk h2,.lk h3{font-family:var(--lk-serif);font-weight:500;color:var(--lk-text);margin:0;overflow-wrap:break-word}
.lk h1 em,.lk h2 em,.lk h3 em{color:var(--lk-acc);font-style:italic}
.lk p{margin:0}
.lk a{color:inherit}
.lk-in{max-width:1200px;margin:0 auto;padding:0 20px}
.lk-eyebrow{font-size:.75rem;letter-spacing:.02em;font-weight:600;color:var(--lk-acc);overflow-wrap:anywhere}
.lk-label{display:block;font-size:.72rem;letter-spacing:.02em;font-weight:600;color:var(--lk-muted);margin:0 0 6px}
.lk-mark{display:flex;align-items:center;gap:12px;min-width:0;text-decoration:none}
.lk-mark img{display:block;height:44px;width:auto;max-width:min(300px,62vw);object-fit:contain}
.lk-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
.lk-word{font-family:var(--lk-serif);font-size:1.15rem;line-height:1.15;color:var(--lk-text);overflow-wrap:anywhere}
.lk-word small{display:block;font-family:'DM Sans',sans-serif;font-size:.68rem;letter-spacing:.02em;font-weight:600;color:var(--lk-muted);margin-top:3px}
.lk-onphoto .lk-word,.lk-onphoto .lk-word small{color:rgba(255,255,255,.94)}
.lk-nav{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:18px 0}
.lk-pill{display:inline-block;background:var(--lk-act);color:var(--lk-act-text);padding:10px 18px;border-radius:10px;font-weight:600;font-size:.9rem;text-decoration:none;white-space:nowrap}
.lk-btn{display:inline-block;background:var(--lk-act);color:var(--lk-act-text);border:none;border-radius:12px;padding:1rem 1.6rem;font-size:1.05rem;font-weight:700;text-align:center;text-decoration:none;cursor:pointer;line-height:1.3;min-height:48px;font-family:inherit}
.lk a.lk-btn,.lk a.lk-pill{color:var(--lk-act-text)}
.lk-btn.lk-block{display:block;width:100%}
.lk-ph{position:relative;overflow:hidden;background:linear-gradient(150deg,var(--lk-surf) 0%,var(--lk-bg) 55%,var(--lk-line) 130%)}
.lk-ph > img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}
.lk-fade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,0) 35%,rgba(12,8,5,.82))}
.lk-nophoto > .lk-fade{display:none}
.lk-card{background:var(--lk-surf);border:1px solid var(--lk-line);border-radius:22px}
.lk input,.lk select,.lk textarea{font:inherit;font-size:16px;width:100%;background:var(--lk-bg);color:var(--lk-text);border:1px solid var(--lk-edge);border-radius:12px;padding:12px 14px;min-height:48px}
.lk-small{font-size:.875rem;color:var(--lk-muted);line-height:1.5}
.lk-note{background:var(--lk-surf);border:1px solid var(--lk-line);border-left:4px solid var(--lk-acc);border-radius:12px;padding:12px 16px;color:var(--lk-text);margin:0 0 16px}
.lk-hp{position:absolute;left:-9999px;width:1px;height:1px;opacity:0}
.lk-foot{border-top:1px solid var(--lk-line);padding:32px 0 40px;margin-top:40px}
.lk-foot .lk-in{display:flex;flex-wrap:wrap;gap:20px 40px;align-items:center;justify-content:space-between}
.lk-facts{display:flex;flex-wrap:wrap;gap:16px 32px;font-size:.8rem;color:var(--lk-muted)}
.lk-facts b{display:block;font-weight:500;color:var(--lk-text);margin-top:3px;font-size:.9rem}
`;

// A whole page in the look.
function pageHtml(kit, { title, css = "", body, script = "" }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="${FONTS_HREF}" rel="stylesheet">
<style>${BASE_CSS}${css}</style></head>
<body><div class="lk lk-${esc(kit.key)}" data-look="${esc(kit.key)}" style="${esc(kit.varsCss)}">${body}</div>${script ? `<script>${script}</script>` : ""}</body></html>`;
}

module.exports = { lookOrg, lookKit, isLook, markHtml, headlineHtml, photoHtml, footerHtml, pageHtml, esc };
