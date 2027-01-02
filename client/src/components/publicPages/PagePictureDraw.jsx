// publicPages/PagePictureDraw.jsx · FIX-68. WHAT A PAGE'S PICTURE DRAWS (PagePicture.jsx is its frame).
//
//   sample given   the whole giving page in the look (pages/looks/LookPage), the org's own
//                  page with the template's headline and words
//   a look         the top of the page as every kind of page draws it (looks/lookParts LookHero)
//   Classic        DONOR-4: drawn in the one form's look (renderLook), as the page itself now is;
//                  the gray-bar sketch of a form is gone
import { useMemo } from "react";
import { readPicture, pictureSrc } from "../Picture";
import LookPage from "../../pages/looks/LookPage";
import { LookShell, LookHero } from "../../pages/looks/lookParts";
import { LOOKS, renderLook, resolveLookTokens, splitHeadline } from "../../../../shared/looks.js";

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

export default function PagePictureDraw({ picture, brand, sample }) {
  const look = useMemo(() => lookOf({ ...picture, look: renderLook(picture.look) }, brand), [picture, brand]);
  if (!sample) return <LookShell look={look} kind="picture"><LookHero look={look} layers={null}>{picture.cta ? <span className="lk-btn">{picture.cta}</span> : null}</LookHero></LookShell>;
  const gp = sample.givingPage || {}, own = gp.look || {};
  return <LookPage givingPage={gp} org={sample.org || { name: brand.name }} headline={picture.headline} lede={picture.lede} impacts={[]} impactFor={() => ""} spec={null} submitErr="" onSubmit={() => {}}
    look={{ ...own, key: look.key, tokens: look.tokens, mark: look.mark, hero: small(own.hero), photos: (own.photos || []).map(small).filter(Boolean), words: picture.starter ? {} : own.words || {}   /* a starter's page has none of this page's own words */, truth: own.truth || {} }} />;
}
