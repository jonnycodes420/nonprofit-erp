// client/src/pages/looks/lookParts.jsx · DONOR-2. THE PIECES EVERY PAGE IN A LOOK SHARES.
//
// The membership and volunteer pages in a look (MembershipLook.jsx,
// VolunteerLook.jsx) draw with the giving page's stylesheet (looksCss.js) and
// these few parts, so a page in Evening reads as the same org's page whatever
// it asks for:
//   · LookShell: the CSS variables from `look.tokens` (the org's colours after
//     the contrast check), the fonts and the stylesheets;
//   · Photo: the org's photograph, or the look's calm gradient when there is
//     none or it fails to load. Never a broken image;
//   · Mark: the org's logo (its light version on a dark ground), else its name
//     as a wordmark. Never Steward's;
//   · Headline: the italic second half in the look's accent (the server
//     splits it: look.headlineParts, from shared/looks.js splitHeadline);
//   · LookFooter: the mark, the tax line only when pageTruth says it is true
//     (and the page has not hidden it), and the questions address.
// `data-layer` on each section is the id Layers uses (shared/pageLayers.js), so
// a click in the editor's preview can select its layer.
import { FontSheet } from "../../lib/publicFonts";   // FIX-74 item 4
import { LOOK_CSS, LOOK_FONTS_HREF } from "./looksCss";
import { LOOK_PAGES_CSS } from "./lookPagesCss";
import { Photo, Mark, lookVars } from "./lookBits";
export { Photo, Mark, lookVars };
import { isHidden } from "../../../../shared/pageLayers.js";

export function LookShell({ look, kind, children, onClickCapture }) {
  return (
    <div className={"lk lk-" + look.key + " lkp lkp-" + kind} data-testid={kind + "-look"} data-look={look.key} data-page-ready="1"
      data-page-root="public-page" data-page-kind={kind} style={lookVars(look)} onClickCapture={onClickCapture}>
      <FontSheet href={LOOK_FONTS_HREF} />
      <style>{LOOK_CSS}</style>
      <style>{LOOK_PAGES_CSS}</style>
      {children}
    </div>
  );
}

export function Headline({ parts, as = "h1" }) {
  const [a, b] = Array.isArray(parts) ? parts : ["", ""];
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

// The top of a page: on Evening and Bold the photograph is the whole band with
// the words over it; on Morning and Editorial the words sit beside it.
export function LookHero({ look, eyebrow, fallback, children, layers, testid = "look-hero" }) {
  // The page's own headline, split by the server; else the page kind's plain words.
  const parts = look.headline ? look.headlineParts : [fallback || "", ""];
  const lede = look.lede;
  const mark = look.mark || {};
  const dark = look.key === "evening" || look.key === "bold";
  const showLede = !!lede && !isHidden(layers, "hero.lede");
  const words = (
    <>
      {eyebrow ? <div className="lk-eyebrow" style={{ marginBottom: 14 }}>{eyebrow}</div> : null}
      <Headline parts={parts} />
      {showLede && <p className="lk-lede" style={{ marginTop: 18, maxWidth: "34rem", whiteSpace: "pre-line" }}>{lede}</p>}
      {children}
    </>
  );
  if (dark) {
    // Evening sets the headline left and the words under it right on a desktop
    // (two blocks, as the giving page does); Bold centres them in one column.
    const top = <>{eyebrow ? <div className="lk-eyebrow" style={{ marginBottom: 14 }}>{eyebrow}</div> : null}<Headline parts={parts} /></>;
    const rest = <>{showLede && <p className="lk-lede" style={{ whiteSpace: "pre-line" }}>{lede}</p>}{children}</>;
    return (
      <Photo value={look.hero} className="lk-hero" testid={testid} width={2000} layer="hero">
        <div className="lk-scrim" />
        <div className="lk-nav"><Mark mark={mark} dark onPhoto={!!look.hero} /></div>
        {look.key === "evening"
          ? <div className="lk-herotext"><div>{top}</div><div>{rest}</div></div>
          : <div className="lk-herotext">{top}{rest}</div>}
      </Photo>
    );
  }
  return (
    <>
      <div className="lk-nav"><Mark mark={mark} /></div>
      <div className="lk-in">
        <header className="lkp-split">
          <div>{words}</div>
          <Photo value={look.hero} className="lkp-photo" testid={testid} width={1400} layer="hero" />
        </header>
      </div>
    </>
  );
}

