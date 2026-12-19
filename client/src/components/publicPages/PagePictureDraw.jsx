// publicPages/PagePictureDraw.jsx · FIX-68. WHAT A PAGE'S PICTURE DRAWS (PagePicture.jsx is its frame).
//
//   sample given   the whole giving page in the look (pages/looks/LookPage), the org's own
//                  page with the template's headline and words
//   a look         the top of the page as every kind of page draws it (looks/lookParts LookHero)
//   Classic        the Classic page's own layout: the mark, the cover, the words, the form
import { useMemo } from "react";
import { T } from "../shared";
import { readPicture, pictureSrc, focusOf } from "../Picture";
import { resolveAssetUrl } from "../../lib/assetUrl";
import LookPage from "../../pages/looks/LookPage";
import { LookShell, LookHero } from "../../pages/looks/lookParts";
import { LOOKS, isNewLook, resolveLookTokens, splitHeadline } from "../../../../shared/looks.js";

// The photo at a card's size, as a full address, so the page's own full-width request isn't made.
const small = v => {
  const p = readPicture(v);
  if (!p) return null;
  const src = pictureSrc(p, 640);
  return { ...p, url: src.startsWith("/") ? window.location.origin + src : src };
};

function lookOf(picture, brand) {
  return { key: picture.look, label: LOOKS[picture.look].label, tokens: resolveLookTokens(picture.look, brand.colours || {}).tokens,
    mark: { name: brand.name || "", logo: brand.logo || null, logoLight: brand.logoLight || null, town: brand.town || "" },
    headline: picture.headline || "", headlineParts: splitHeadline(picture.headline || ""), lede: picture.lede || "",
    hero: small(picture.photo), photos: [], words: { cta: picture.cta }, truth: {} };
}

function Classic({ picture, brand }) {
  const p = small(picture.photo);
  const button = (brand.colours && brand.colours.button) || T.greenDk;
  const bar = (w, h = 12) => <div style={{ width: w, height: h, borderRadius: 6, background: T.bg2 }} />;
  return (
    <div style={{ background: T.bg, minHeight: "100%", fontFamily: "'DM Sans', system-ui, sans-serif", color: T.ink }}>
      <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "26px 60px", background: T.white, borderBottom: "1px solid " + T.bg2 }}>
        {brand.logo ? <img src={resolveAssetUrl(brand.logo)} alt="" style={{ height: 52, maxWidth: 260, objectFit: "contain" }} /> : null}
        <span style={{ fontFamily: "'Lora', Georgia, serif", fontSize: 26, fontWeight: 600 }}>{brand.name}</span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1.25fr 1fr", gap: 48, padding: "44px 60px", alignItems: "start" }}>
        <div>
          {p ? <img src={p.url} alt="" style={{ width: "100%", height: 400, objectFit: "cover", objectPosition: focusOf(p), borderRadius: 20, display: "block", marginBottom: 30 }} />
            : <div style={{ height: 400, borderRadius: 20, background: button, marginBottom: 30, display: "grid", placeItems: "center" }}>
                {brand.logo ? <img src={resolveAssetUrl(brand.logo)} alt="" style={{ height: 96, maxWidth: 420, objectFit: "contain", background: T.white, borderRadius: 14, padding: 14 }} />
                  : <span style={{ color: T.white, fontFamily: "'Lora', Georgia, serif", fontSize: 44, fontWeight: 600 }}>{brand.name}</span>}</div>}
          <div style={{ fontFamily: "'Lora', Georgia, serif", fontSize: 54, lineHeight: 1.08, fontWeight: 600 }}>{picture.headline}</div>
          <p style={{ fontSize: 23, lineHeight: 1.55, color: T.ink2, margin: "20px 0 0" }}>{picture.lede}</p>
        </div>
        <div style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 20, padding: 34, display: "grid", gap: 20 }}>
          {bar("60%", 18)}{bar("100%", 60)}{bar("100%", 60)}{bar("80%")}
          <div style={{ background: button, color: T.white, borderRadius: 12, padding: "20px 0", textAlign: "center", fontSize: 24, fontWeight: 700 }}>{picture.cta}</div>
        </div>
      </div>
    </div>
  );
}

export default function PagePictureDraw({ picture, brand, sample }) {
  const look = useMemo(() => (isNewLook(picture.look) ? lookOf(picture, brand) : null), [picture, brand]);
  if (!look) return <Classic picture={picture} brand={brand} />;
  if (!sample) return <LookShell look={look} kind="picture"><LookHero look={look} layers={null}><span className="lk-btn">{picture.cta}</span></LookHero></LookShell>;
  const gp = sample.givingPage || {}, own = gp.look || {};
  return <LookPage givingPage={gp} org={sample.org || { name: brand.name }} headline={picture.headline} lede={picture.lede} impacts={[]} impactFor={() => ""} spec={null} submitErr="" onSubmit={() => {}}
    look={{ ...own, key: look.key, tokens: look.tokens, mark: look.mark, hero: small(own.hero), photos: (own.photos || []).map(small).filter(Boolean), words: picture.starter ? {} : own.words || {}   /* a starter's page has none of this page's own words */, truth: own.truth || {} }} />;
}
