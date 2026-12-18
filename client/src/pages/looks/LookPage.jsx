// client/src/pages/looks/LookPage.jsx · DONOR-1. A GIVING PAGE IN ONE OF THE FOUR LOOKS.
//
// Evening, Morning, Editorial and Bold (the reference is
// _briefs/DONOR-1-mockups/library/gen.py). Donate.jsx draws this in place of
// the Classic page only when `givingPage.look.key` is one of the four, and
// never for a peer fundraiser or an embed; Classic is untouched.
//
// What it draws comes from one payload (server/give/lookPayload.js):
//   · colours only from `look.tokens` (the org's own where it set them, the
//     look's palette elsewhere, every unreadable pair already adjusted);
//   · the mark: the org's logo (its light version on a dark look), else the
//     org's name as a wordmark in the display serif; never Steward's;
//   · photos: the page's own cover unless it is stock, then the photos picked
//     for the look; with none, a calm gradient. Never a broken image: an image
//     that fails to load is removed and the gradient behind it shows;
//   · every sentence: the org's own words, or nothing. A section with no words
//     of hers (the portrait, the tiles, the quote) is left out, not filled in.
import { useState } from "react";
import LookForm from "./LookForm";
import { LOOK_CSS, LOOK_FONTS_HREF } from "./looksCss";
import { readPicture, pictureSrc, focusOf } from "../../components/Picture";
import { splitHeadline } from "../../../../shared/looks.js";
import { contrastRatio } from "../../../../shared/pageTheme.js";

const SERIF = { evening: "'Lora',Georgia,serif", morning: "'Lora',Georgia,serif", bold: "'Lora',Georgia,serif", editorial: "'Crimson Text',Georgia,serif" };

// A photograph, or the look's calm gradient when there is none or it fails.
function Photo({ value, className = "", children, width = 1600, testid, style }) {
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

function Mark({ mark, dark, onPhoto }) {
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

function Headline({ text, as = "h1", preview, onText, InlineText, field, testid }) {
  if (preview && onText && InlineText) {
    return <InlineText as={as} field={field} testid={testid} value={text} placeholder="Your headline" onChange={t => onText(field, t)} />;
  }
  const [a, b] = splitHeadline(text);
  const Tag = as;
  return <Tag>{a}{b ? <> <em>{b}</em></> : null}</Tag>;
}

export default function LookPage({ givingPage, org, look, spec, impacts, impactFor, headline, lede, submitting, submitErr, onSubmit, preview, InlineText, INLINE_CSS, pick }) {
  const t = look.tokens;
  const words = look.words || {};
  const onText = preview && preview.onText;
  const edit = !!(preview && onText);
  const mark = look.mark || { name: org.name };
  const fundName = givingPage.fundName || "";
  const eyebrow = fundName || givingPage.campaignName || mark.name || "";
  const truth = look.truth || {};
  // The tiles' heading sits on cream: the button colour when it reads there,
  // else the heading ink, so the org's colour is never swapped for one of ours.
  const tileEm = contrastRatio(t.act, t.cream) >= 4.5 ? t.act : contrastRatio(t.acc, t.cream) >= 4.5 ? t.acc : "rgba(21,17,13,1)";
  const vars = {
    "--lk-bg": t.bg, "--lk-surf": t.surf, "--lk-text": t.text, "--lk-body": t.body, "--lk-muted": t.muted,
    "--lk-acc": t.acc, "--lk-line": t.line, "--lk-cream": t.cream, "--lk-act": t.act, "--lk-act-text": t.actText,
    "--lk-serif": SERIF[look.key] || SERIF.evening, "--lk-tile-em": tileEm,
  };
  const photos = Array.isArray(look.photos) ? look.photos : [];
  const portraitPhoto = photos[0] || null;
  const tilePhotos = photos.slice(1);
  const quotePhoto = photos[photos.length - 1] && photos.length > 1 ? photos[photos.length - 1] : null;
  const cta = words.cta || "Give now";
  const toForm = e => { e.preventDefault(); const el = document.getElementById("look-give-form"); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); };
  const ctaBtn = <a className="lk-btn" href="#look-give-form" onClick={toForm} data-testid="look-cta">{cta}</a>;
  const pill = <a className="lk-pill" href="#look-give-form" onClick={toForm}>Give</a>;
  const wordEdit = (k, as, ph, extra = {}) => edit && InlineText
    ? <InlineText as={as} field={"look." + k} testid={"inline-look-" + k} value={words[k] || ""} placeholder={ph} multiline={!!extra.multiline} onChange={v => onText("look." + k, v)} />
    : null;

  const form = (title = true) => (
    <div id="look-give-form" style={{ scrollMarginTop: 16 }}>
      <LookForm look={look} spec={spec} impactFor={impactFor} fundName={fundName} heading={mark.name} words={words}
        submitting={submitting} submitErr={submitErr} onSubmit={onSubmit} preview={preview} onText={onText} InlineText={InlineText} title={title} />
    </div>
  );

  // The portrait beside the form: her photo and her words, or nothing.
  const hasPortrait = edit || !!(words.portraitTitle || words.portraitText);
  const portrait = hasPortrait ? (
    <Photo value={portraitPhoto} className="lk-portrait" testid="look-portrait">
      <div className="lk-fade" />
      <div className="lk-cap">
        {edit ? wordEdit("portraitEyebrow", "div", "A short label") : words.portraitEyebrow ? <div className="lk-eyebrow">{words.portraitEyebrow}</div> : null}
        {edit ? wordEdit("portraitTitle", "h3", "Who a gift reaches") : words.portraitTitle ? <h3>{words.portraitTitle}</h3> : null}
        {edit ? wordEdit("portraitText", "p", "A sentence or two about them", { multiline: true }) : words.portraitText ? <p>{words.portraitText}</p> : null}
      </div>
    </Photo>
  ) : null;
  const giveGrid = (first, second) => (
    <div className="lk-grid" style={second ? undefined : { gridTemplateColumns: "minmax(0,1fr)" }}>{first}{second}</div>
  );

  // The tiles: what each amount does, in her words from the page's impact lines.
  const tiles = impacts.length ? (
    <section className="lk-tilesec" data-testid="look-tiles">
      <div className="lk-in">
        <div className="lk-tilehead">
          <h2>What a gift <em>actually buys.</em></h2>
          {edit ? wordEdit("tilesIntro", "p", "A sentence about where the money goes", { multiline: true }) : words.tilesIntro ? <p>{words.tilesIntro}</p> : null}
        </div>
        <div className="lk-tiles">
          {impacts.slice(0, 3).map(([c, line], i) => (
            <Photo key={c} value={tilePhotos[i] || null} className="lk-tile" width={900}>
              <div className="lk-fade" />
              <div className="lk-t"><div className="lk-a2">{"$" + (c / 100).toLocaleString("en-US")}</div><div className="lk-w">{line}</div></div>
            </Photo>
          ))}
        </div>
      </div>
    </section>
  ) : null;

  const quote = edit || words.quote ? (
    <Photo value={quotePhoto} className="lk-quote" testid="look-quote">
      <div className="lk-shade" style={quotePhoto ? undefined : { display: "none" }} />
      <div className="lk-in" style={{ width: "100%" }}>
        <div className="lk-q">
          {edit ? wordEdit("quote", "blockquote", "Something a person you serve said", { multiline: true }) : <blockquote>{"“" + words.quote + "”"}</blockquote>}
          {edit ? wordEdit("quoteWho", "div", "Who said it") : words.quoteWho ? <div className="lk-who">{words.quoteWho}</div> : null}
        </div>
      </div>
    </Photo>
  ) : null;

  // The footer: tax status only when the legal name, EIN and receipt address
  // are all set (pageTruth); questions only when she gave an address.
  const footer = (
    <footer className="lk-foot" data-testid="look-footer">
      <div className="lk-in">
        <Mark mark={mark} dark={t.dark} />
        <div className="lk-facts">
          {truth.taxLine && <div data-testid="look-tax-line">Tax status<b>{truth.taxLine}</b>{truth.deductibleLine ? <span style={{ display: "block", marginTop: 4 }}>{truth.deductibleLine}</span> : null}</div>}
          {look.contactEmail && <div>Questions<b>{look.contactEmail}</b></div>}
        </div>
        {ctaBtn}
      </div>
    </footer>
  );

  const nav = onPhoto => <div className="lk-nav"><Mark mark={mark} dark={t.dark} onPhoto={onPhoto} />{pill}</div>;
  const ledeEl = edit && InlineText
    ? <InlineText as="p" className="lk-lede" field="story" testid="inline-look-lede" multiline value={lede} placeholder="A sentence or two about why this matters" onChange={v => onText("story", v)} />
    : lede ? <p className="lk-lede" style={{ whiteSpace: "pre-line" }}>{lede}</p> : null;
  const h = <Headline text={headline} preview={preview} onText={onText} InlineText={InlineText} field="headline" testid="inline-headline" />;

  let body;
  if (look.key === "evening") {
    body = <>
      <Photo value={look.hero} className="lk-hero" testid="look-hero" width={2000}>
        <div className="lk-scrim" />
        {nav(!!look.hero)}
        <div className="lk-herotext">
          <div><div className="lk-eyebrow" style={{ marginBottom: 14 }}>{eyebrow}</div>{h}</div>
          <div>{ledeEl}<div style={{ marginTop: 20 }}>{ctaBtn}</div></div>
        </div>
      </Photo>
      <section className="lk-band"><div className="lk-in">{giveGrid(portrait, form())}</div></section>
    </>;
  } else if (look.key === "morning") {
    body = <>
      {nav(false)}
      <div className="lk-in">
        <header className="lk-herogrid">
          <div>
            <div className="lk-eyebrow" style={{ marginBottom: 18 }}>{eyebrow}</div>{h}
            <div style={{ margin: "22px 0 26px", maxWidth: "32rem" }}>{ledeEl}</div>
            <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>{ctaBtn}{truth.donorsLine && <span className="lk-meta" style={{ marginTop: 0 }}>{truth.donorsLine}</span>}</div>
          </div>
          <Photo value={look.hero} className="lk-herophoto" testid="look-hero" width={1400} />
        </header>
      </div>
      <section className="lk-band" style={{ paddingTop: 0 }}><div className="lk-in">{giveGrid(form(), portrait)}</div></section>
    </>;
  } else if (look.key === "editorial") {
    body = <>
      <header className="lk-split">
        <Photo value={look.hero} className="lk-splitphoto" testid="look-hero" width={1400}>
          {look.hero && <div className="lk-fade" />}
          {look.hero && <div className="lk-orgline">{mark.name}</div>}
        </Photo>
        <div>
          {nav(false)}
          <div className="lk-splittext">
            <div className="lk-eyebrow" style={{ marginBottom: 16 }}>{eyebrow}</div>{h}
            <div className="lk-rule" />
            {ledeEl}
            <div className="lk-card">{form(false)}</div>
          </div>
        </div>
      </header>
      {portrait && <section className="lk-band"><div className="lk-in">{giveGrid(portrait, null)}</div></section>}
    </>;
  } else {
    body = <>
      <Photo value={look.hero} className="lk-hero" testid="look-hero" width={2000}>
        <div className="lk-scrim" />
        {nav(!!look.hero)}
        <div className="lk-herotext">
          <div className="lk-eyebrow">{eyebrow}</div>
          <Headline text={headline} preview={preview} onText={onText} InlineText={InlineText} field="headline" testid="inline-headline" />
          <div className="lk-dash" />
          {ledeEl}
        </div>
      </Photo>
      <section className="lk-band lk-rise"><div className="lk-in">{giveGrid(form(), portrait)}</div></section>
    </>;
  }

  return (
    <div className={"lk lk-" + look.key} data-testid="giving-page" data-look={look.key} style={vars} onClickCapture={pick}>
      <link href={LOOK_FONTS_HREF} rel="stylesheet" />
      <style>{LOOK_CSS}</style>
      {edit && INLINE_CSS ? <style>{INLINE_CSS}</style> : null}
      {body}
      {tiles}
      {quote}
      {footer}
    </div>
  );
}
