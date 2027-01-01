// client/src/pages/looks/lookBits.jsx · FIX-299. WHAT EVERY PAGE IN A LOOK DRAWS WITH, ONCE.
//
// The colours, the photograph and the mark, for a giving page (LookPage.jsx) and, through lookParts.jsx, for every other
// page in a look. Each used to keep its own copy. No stylesheet is loaded from here.
import { useState } from "react";
import { tileEm } from "./looksCss";
import { resolveAssetUrl } from "../../lib/assetUrl";
import { readPicture, pictureSrc, focusOf } from "../../components/Picture";

const SERIF = { evening: "'Lora',Georgia,serif", morning: "'Lora',Georgia,serif", bold: "'Lora',Georgia,serif", editorial: "'Crimson Text',Georgia,serif" };

export function lookVars(look) {
  const t = look.tokens || {};
  return {
    "--lk-bg": t.bg, "--lk-surf": t.surf, "--lk-text": t.text, "--lk-body": t.body, "--lk-muted": t.muted,
    "--lk-acc": t.acc, "--lk-line": t.line, "--lk-edge": t.edge || t.muted, "--lk-cream": t.cream, "--lk-act": t.act, "--lk-act-text": t.actText,
    "--lk-serif": SERIF[look.key] || SERIF.evening, "--lk-tile-em": tileEm(t),
  };
}

export function Photo({ value, className = "", children, width = 1600, testid, style, layer }) {
  const top = layer === "hero" || /hero/.test(testid || "");   // the hero is the page's largest paint: fetched first, never lazily
  const p = readPicture(value);
  const [broken, setBroken] = useState(false);
  const has = !!p && !broken;
  return (
    <div className={"lk-ph " + className + (has ? "" : " lk-nophoto")} data-testid={testid} data-layer={layer} data-photo={has ? "yes" : "gradient"} style={style}>
      {has && <img src={pictureSrc(p, width)} alt={p.alt || ""} loading={top ? "eager" : "lazy"} fetchpriority={top ? "high" : undefined} style={{ objectPosition: focusOf(p) }} onError={() => setBroken(true)} />}
      {children}
    </div>
  );
}

export function Mark({ mark, dark, onPhoto }) {
  const [broken, setBroken] = useState(false);
  const logo = (dark || onPhoto) && mark.logoLight ? mark.logoLight : mark.logo;
  return (
    <span className={"lk-mark" + (onPhoto ? " lk-onphoto" : "")} data-testid="look-mark">
      {logo && !broken
        ? <img src={resolveAssetUrl(logo)} alt={mark.name || ""} onError={() => setBroken(true)} />
        : <span className="lk-word" data-testid="look-wordmark">{mark.name}{mark.town ? <small>{mark.town}</small> : null}</span>}
    </span>
  );
}
