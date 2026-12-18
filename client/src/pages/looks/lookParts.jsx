// client/src/pages/looks/lookParts.jsx · DONOR-2. THE PIECES EVERY PAGE IN A LOOK SHARES.
//
// The membership and volunteer pages in a look (MembershipLook.jsx,
// VolunteerLook.jsx) draw with the giving page's stylesheet (looksCss.js) and
// these few parts, so a page in Evening reads as the same org's page whatever
// it asks for:
//   · LookShell: the CSS variables from `look.tokens` (the org's colours after
//     the contrast check), the fonts and the stylesheets;
//   · Photo: the org's photograph, or the look's calm gradient when there is
//     none or it fails to load. Never a broken image, never a stock photo;
//   · Mark: the org's logo (its light version on a dark ground), else its name
//     as a wordmark. Never Steward's;
//   · Headline: the italic second half in the look's accent (splitHeadline);
//   · LookFooter: the mark, the tax line only when pageTruth says it is true
//     (and the page has not hidden it), and the questions address.
// `data-layer` on each section is the id Layers uses (shared/pageLayers.js), so
// a click in the editor's preview can select its layer.
import { useState } from "react";
import { LOOK_CSS, LOOK_FONTS_HREF } from "./looksCss";
import { LOOK_PAGES_CSS } from "./lookPagesCss";
import { readPicture, pictureSrc, focusOf } from "../../components/Picture";
import { splitHeadline } from "../../../../shared/looks.js";
import { isHidden } from "../../../../shared/pageLayers.js";

const SERIF = { evening: "'Lora',Georgia,serif", morning: "'Lora',Georgia,serif", bold: "'Lora',Georgia,serif", editorial: "'Crimson Text',Georgia,serif" };

export function lookVars(look) {
  const t = look.tokens || {};
  return {
    "--lk-bg": t.bg, "--lk-surf": t.surf, "--lk-text": t.text, "--lk-body": t.body, "--lk-muted": t.muted,
    "--lk-acc": t.acc, "--lk-line": t.line, "--lk-cream": t.cream, "--lk-act": t.act, "--lk-act-text": t.actText,
    "--lk-serif": SERIF[look.key] || SERIF.evening,
  };
}

export function LookShell({ look, kind, children, onClickCapture }) {
  return (
    <div className={"lk lk-" + look.key + " lkp lkp-" + kind} data-testid={kind + "-look"} data-look={look.key} data-page-ready="1"
      data-page-root="public-page" data-page-kind={kind} style={lookVars(look)} onClickCapture={onClickCapture}>
      <link href={LOOK_FONTS_HREF} rel="stylesheet" />
      <style>{LOOK_CSS}</style>
      <style>{LOOK_PAGES_CSS}</style>
      {children}
    </div>
  );
}

export function Photo({ value, className = "", children, width = 1600, testid, style }) {
  const p = readPicture(value);
  const [broken, setBroken] = useState(false);
  const has = !!p && !broken;
  return (
    <div className={"lk-ph " + className + (has ? "" : " lk-nophoto")} data-testid={testid} data-photo={has ? "yes" : "gradient"} style={style}>
      {has && <img src={pictureSrc(p, width)} alt={p.alt || ""} loading="lazy" style={{ objectPosition: focusOf(p) }} onError={() => setBroken(true)} />}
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
        ? <img src={logo} alt={mark.name || ""} onError={() => setBroken(true)} />
        : <span className="lk-word" data-testid="look-wordmark">{mark.name}{mark.town ? <small>{mark.town}</small> : null}</span>}
    </span>
  );
}

export function Headline({ text, as = "h1" }) {
  const [a, b] = splitHeadline(text || "");
  const Tag = as;
  return <Tag>{a}{b ? <> <em>{b}</em></> : null}</Tag>;
}

export function LookFooter({ look, layers }) {
  const truth = look.truth || {};
  const mark = look.mark || {};
  const showTax = !!truth.taxLine && !isHidden(layers, "footer.tax");
  return (
    <footer className="lk-foot" data-testid="look-footer" data-layer="footer">
      <div className="lk-in">
        <Mark mark={mark} dark={look.tokens && look.tokens.dark} />
        <div className="lk-facts">
          {showTax && <div data-testid="look-tax-line">Tax status<b>{truth.taxLine}</b></div>}
          {look.contactEmail && !isHidden(layers, "footer.contact") && <div>Questions<b>{look.contactEmail}</b></div>}
        </div>
      </div>
    </footer>
  );
}

// "$25", "$12.50": en-US and never rounded away.
export function usd(dollars) {
  const v = Math.round((Number(dollars) || 0) * 100) / 100;
  const whole = v % 1 === 0;
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 }).format(v);
}

// The top of a page: on Evening and Bold the photograph is the whole band with
// the words over it; on Morning and Editorial the words sit beside it.
export function LookHero({ look, eyebrow, headline, lede, children, layers, testid = "look-hero" }) {
  const mark = look.mark || {};
  const dark = look.key === "evening" || look.key === "bold";
  const showLede = !!lede && !isHidden(layers, "hero.lede");
  const words = (
    <>
      {eyebrow ? <div className="lk-eyebrow" style={{ marginBottom: 14 }}>{eyebrow}</div> : null}
      <Headline text={headline} />
      {showLede && <p className="lk-lede" style={{ marginTop: 18, maxWidth: "34rem", whiteSpace: "pre-line" }}>{lede}</p>}
      {children}
    </>
  );
  if (dark) {
    return (
      <Photo value={look.hero} className="lk-hero" testid={testid} width={2000}>
        <div className="lk-scrim" />
        <div className="lk-nav"><Mark mark={mark} dark onPhoto={!!look.hero} /></div>
        <div className="lk-herotext"><div>{words}</div></div>
      </Photo>
    );
  }
  return (
    <>
      <div className="lk-nav"><Mark mark={mark} /></div>
      <div className="lk-in">
        <header className="lkp-split">
          <div>{words}</div>
          <Photo value={look.hero} className="lkp-photo" testid={testid} width={1400} />
        </header>
      </div>
    </>
  );
}

