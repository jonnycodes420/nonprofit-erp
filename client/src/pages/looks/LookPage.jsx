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
//   · photos: the page's own cover, then the photos picked
//     for the look; with none, a calm gradient. Never a broken image: an image
//     that fails to load is removed and the gradient behind it shows;
//   · every sentence: the org's own words, or nothing. A section with no words
//     of hers is not filled in: its photo stands alone (FIX-68: the live page draws
//     every photo the canvas draws), and with no photo either it is left out.
import { FontSheet } from "../../lib/publicFonts";   // FIX-74 item 4
import { useState, Fragment } from "react";
import LookForm from "./LookForm";
import { LOOK_CSS, LOOK_FONTS_HREF } from "./looksCss";
import { resolveAssetUrl } from "../../lib/assetUrl";
import { PageRenderer, blockDraws } from "../../components/PortalWidgets";   // FIX-299
import { readPicture, pictureSrc, focusOf } from "../../components/Picture";
import { splitHeadline } from "../../../../shared/looks.js";
import { contrastRatio } from "../../../../shared/pageTheme.js";
import { layerTree } from "../../../../shared/pageLayers.js";   // DONOR-2: the page's order and what is hidden

const SERIF = { evening: "'Lora',Georgia,serif", morning: "'Lora',Georgia,serif", bold: "'Lora',Georgia,serif", editorial: "'Crimson Text',Georgia,serif" };

// A photograph, or the look's calm gradient when there is none or it fails.
function Photo({ value, className = "", children, width = 1600, testid, style, layer }) {
  const p = readPicture(value);
  const top = /hero/.test(testid || "");   // FIX-74 item 4: the first screen's photo is asked for at once, first
  const [broken, setBroken] = useState(false);
  const has = !!p && !broken;
  return (
    <div className={"lk-ph " + className + (has ? "" : " lk-nophoto")} data-testid={testid} data-layer={layer} data-photo={has ? "yes" : "gradient"} style={style}>
      {has && <img src={pictureSrc(p, width)} alt={p.alt || ""} loading={top ? "eager" : "lazy"} fetchpriority={top ? "high" : undefined} style={{ objectPosition: focusOf(p) }} onError={() => setBroken(true)} />}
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
        ? <img src={resolveAssetUrl(logo)} alt={mark.name || ""} onError={() => setBroken(true)} />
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
  return <Tag data-layer="hero.headline">{a}{b ? <> <em>{b}</em></> : null}</Tag>;
}

// FIX-299: the look draws the page's story under its headline, so a text block's paragraph that says the same words is not
// drawn a second time (a campaign plan saves its story in both places). A block left with nothing but headings goes too;
// `storyTwice` lets the editor say why. The stored words are never changed.
const sameWords = s => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
function withoutStoryTwice(blocks, story) {
  const said = new Set(String(story || "").split(/\n\s*\n/).map(sameWords).filter(Boolean));
  if (!said.size) return blocks;
  return blocks.map(w => {
    if (w.type !== "richtext" || !Array.isArray(w.blocks)) return w;
    const left = w.blocks.filter(b => !(b && b.type === "p" && said.has(sameWords(b.text))));
    if (left.length === w.blocks.length) return w;
    return left.some(b => b && b.type !== "h2") ? { ...w, blocks: left } : { ...w, blocks: [], storyTwice: true };
  });
}

export default function LookPage({ givingPage, org, look, spec, impacts, impactFor, headline, lede, submitting, submitErr, onSubmit, preview, InlineText, INLINE_CSS, pick, blocks = [], blockCtx }) {
  const t = look.tokens;
  const words = look.words || {};
  const onText = preview && preview.onText;
  const edit = !!(preview && onText);
  const mark = look.mark || { name: org.name };
  const fundName = givingPage.fundName || "";
  const eyebrow = fundName || givingPage.campaignName || mark.name || "";
  const truth = look.truth || {};
  // DONOR-2: the page's own order and what it hides (shared/pageLayers.js). A
  // section or part marked `data-layer` is what a click in the editor selects.
  const tree = layerTree("give", { look: look.key, layers: givingPage.design && givingPage.design.layers });
  const off = new Set(tree.flatMap(sec => [...(sec.hidden ? [sec.id] : []), ...sec.parts.filter(p => p.hidden).map(p => p.id)]));
  const order = tree.filter(sec => !sec.hidden).map(sec => sec.id);
  const shows = id => !off.has(id);
  // The tiles' heading sits on cream: the button colour when it reads there,
  // else the heading ink, so the org's colour is never swapped for one of ours.
  const tileEm = contrastRatio(t.act, t.cream) >= 4.5 ? t.act : contrastRatio(t.acc, t.cream) >= 4.5 ? t.acc : "rgba(21,17,13,1)";
  const vars = {
    "--lk-bg": t.bg, "--lk-surf": t.surf, "--lk-text": t.text, "--lk-body": t.body, "--lk-muted": t.muted,
    "--lk-acc": t.acc, "--lk-line": t.line, "--lk-edge": t.edge || t.muted, "--lk-cream": t.cream, "--lk-act": t.act, "--lk-act-text": t.actText,
    "--lk-serif": SERIF[look.key] || SERIF.evening, "--lk-tile-em": tileEm,
  };
  const photos = Array.isArray(look.photos) ? look.photos : [];
  const portraitPhoto = photos[0] || null;
  // Three tiles want three photos. With fewer chosen, the story photo and then the top photo fill in,
  // so no tile is an empty dark box (FIX-68).
  const tilePhotos = [...photos.slice(1), photos[0], look.hero].filter(p => p && p.url);
  const quotePhoto = photos[photos.length - 1] && photos.length > 1 ? photos[photos.length - 1] : null;
  const cta = words.cta || "Give now";
  const toForm = e => { e.preventDefault(); const el = document.getElementById("look-give-form"); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); };
  const ctaBtn = <a className="lk-btn" href="#look-give-form" onClick={toForm} data-testid="look-cta" data-layer="hero.cta">{cta}</a>;
  const pill = <a className="lk-pill" href="#look-give-form" onClick={toForm}>Give</a>;
  // FIX-69 item 3: an optional line with nothing in it draws nothing, in the editor as on the page
  // (it is written from the section's settings on the right); `keep` draws a line that shows a fallback.
  const wordEdit = (k, as, ph, extra = {}) => edit && InlineText && (words[k] || extra.keep)
    ? <InlineText as={as} field={"look." + k} testid={"inline-look-" + k} value={words[k] || extra.shown || ""} placeholder={ph} multiline={!!extra.multiline} onChange={v => onText("look." + k, v)} />
    : null;

  const form = (title = true) => (
    <div id="look-give-form" style={{ scrollMarginTop: 16 }}>
      <LookForm look={look} spec={spec} impactFor={impactFor} fundName={fundName} heading={mark.name} words={words}
        submitting={submitting} submitErr={submitErr} onSubmit={onSubmit} preview={preview} onText={onText} InlineText={InlineText} title={title} />
    </div>
  );

  // The portrait beside the form: her photo, with her words when she wrote some.
  const hasPortrait = shows("story") && (edit || !!(words.portraitTitle || words.portraitText || portraitPhoto));
  const captioned = !!(words.portraitEyebrow || words.portraitTitle || words.portraitText);
  const portrait = hasPortrait ? (
    <Photo value={portraitPhoto} className="lk-portrait" testid="look-portrait" layer="story">
      {captioned && <div className="lk-fade" />}
      {captioned && <div className="lk-cap">
        {edit ? wordEdit("portraitEyebrow", "div", "A short label") : words.portraitEyebrow ? <div className="lk-eyebrow">{words.portraitEyebrow}</div> : null}
        {edit ? wordEdit("portraitTitle", "h3", "Who a gift reaches") : words.portraitTitle ? <h3>{words.portraitTitle}</h3> : null}
        {edit ? wordEdit("portraitText", "p", "A sentence or two about them", { multiline: true }) : words.portraitText ? <p>{words.portraitText}</p> : null}
      </div>}
    </Photo>
  ) : null;
  const giveGrid = (first, second) => (
    <div className="lk-grid" style={second ? undefined : { gridTemplateColumns: "minmax(0,1fr)" }}>{first}{second}</div>
  );

  // The tiles: what each amount does, in her words from the page's impact lines.
  // DONOR-4 item 1: a page with no impact lines still shows the section, on its
  // own amounts, each saying only what is true: where that gift goes.
  const ladder = ((spec && spec.amount && spec.amount.amountsCents) || []).filter(c => Number.isInteger(c) && c > 0);
  const goesTo = fundName ? `Goes to the ${fundName.replace(/^the\s+/i, "")}.` : `Goes to ${mark.name || "our work"}.`;
  const tileRows = impacts.length ? impacts : (ladder.length ? ladder : [2500, 5000, 10000]).slice(0, 3).map(c => [c, goesTo]);
  const tiles = tileRows.length ? (
    <section className="lk-tilesec" data-testid="look-tiles" data-layer="tiles">
      <div className="lk-in">
        <div className="lk-tilehead">
          <h2>What a gift <em>actually buys.</em></h2>
          {!shows("tiles.intro") ? null : edit ? wordEdit("tilesIntro", "p", "A sentence about where the money goes", { multiline: true }) : words.tilesIntro ? <p>{words.tilesIntro}</p> : null}
        </div>
        <div className="lk-tiles">
          {tileRows.slice(0, 3).map(([c, line], i) => (
            <Photo key={c} value={tilePhotos[i] || null} className="lk-tile" width={900}>
              <div className="lk-fade" />
              <div className="lk-t"><div className="lk-a2">{"$" + (c / 100).toLocaleString("en-US")}</div><div className="lk-w">{line}</div></div>
            </Photo>
          ))}
        </div>
      </div>
    </section>
  ) : null;

  // DONOR-4 item 1: the quote band is always drawn, over its photo. Her quote,
  // else her organization's mission in its own name (her words, never invented).
  const qText = words.quote || look.mission || "";
  const qWho = words.quote ? words.quoteWho : (look.mission ? mark.name : "");
  const bandPhoto = quotePhoto || tilePhotos[tilePhotos.length - 1] || look.hero || null;
  const quote = (
    <Photo value={bandPhoto} className="lk-quote" testid="look-quote" layer="quote">
      <div className="lk-shade" style={qText ? undefined : { display: "none" }} />
      {!!qText && <div className="lk-in" style={{ width: "100%" }}>
        <div className="lk-q">
          {edit ? wordEdit("quote", "blockquote", "", { multiline: true, keep: true, shown: qText }) : <blockquote>{"“" + qText + "”"}</blockquote>}
          {!shows("quote.who") ? null : edit ? wordEdit("quoteWho", "div", "", { keep: !!qWho, shown: qWho }) : qWho ? <div className="lk-who">{qWho}</div> : null}
        </div>
      </div>}
    </Photo>
  );

  // The footer: tax status only when the legal name, EIN and receipt address
  // are all set (pageTruth); questions only when she gave an address.
  const footer = (
    <footer className="lk-foot" data-testid="look-footer" data-layer="footer">
      <div className="lk-in">
        <Mark mark={mark} dark={t.dark} />
        <div className="lk-facts">
          {truth.taxLine && shows("footer.tax") && <div data-testid="look-tax-line" data-layer="footer.tax">Tax status<b>{truth.taxLine}</b>{truth.deductibleLine ? <span style={{ display: "block", marginTop: 4 }}>{truth.deductibleLine}</span> : null}</div>}
          {look.contactEmail && <div>Questions<b>{look.contactEmail}</b></div>}
        </div>
        {ctaBtn}
      </div>
    </footer>
  );

  const nav = onPhoto => <div className="lk-nav"><Mark mark={mark} dark={t.dark} onPhoto={onPhoto} />{pill}</div>;
  const ledeEl = !shows("hero.lede") ? null : edit && InlineText
    ? <InlineText as="p" className="lk-lede" field="story" testid="inline-look-lede" multiline value={lede} placeholder="A sentence or two about why this matters" onChange={v => onText("story", v)} />
    : lede ? <p className="lk-lede" style={{ whiteSpace: "pre-line" }} data-layer="hero.lede">{lede}</p> : null;
  const h = <Headline text={headline} preview={preview} onText={onText} InlineText={InlineText} field="headline" testid="inline-headline" />;

  // DONOR-2: each section where the page's order puts it. The ask keeps its
  // story photo beside it while "Story photo" follows "The ask" (as each look
  // was drawn); moved anywhere else, the story photo is a band of its own.
  // Editorial draws the form inside its top split while the ask follows the top.
  const askOn = order.includes("ask");
  const storyPaired = askOn && look.key !== "editorial" && order.indexOf("story") === order.indexOf("ask") + 1;
  const askInHero = look.key === "editorial" && order[1] === "ask";
  const paired = storyPaired ? portrait : null;
  let hero, ask;
  if (look.key === "evening") {
    hero = (
      <Photo value={look.hero} className="lk-hero" testid="look-hero" width={2000} layer="hero">
        <div className="lk-scrim" />
        {nav(!!look.hero)}
        <div className="lk-herotext">
          <div><div className="lk-eyebrow" style={{ marginBottom: 14 }}>{eyebrow}</div>{h}</div>
          <div>{ledeEl}<div style={{ marginTop: 20 }}>{ctaBtn}</div></div>
        </div>
      </Photo>
    );
    ask = <section className="lk-band" data-layer="ask"><div className="lk-in">{giveGrid(paired, form())}</div></section>;
  } else if (look.key === "morning") {
    hero = <div data-layer="hero">
      {nav(false)}
      <div className="lk-in">
        <header className="lk-herogrid">
          <div>
            <div className="lk-eyebrow" style={{ marginBottom: 18 }}>{eyebrow}</div>{h}
            <div style={{ margin: "22px 0 26px", maxWidth: "32rem" }}>{ledeEl}</div>
            <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>{ctaBtn}{truth.donorsLine && <span className="lk-meta" style={{ marginTop: 0 }}>{truth.donorsLine}</span>}</div>
          </div>
          <Photo value={look.hero} className="lk-herophoto" testid="look-hero" width={1400} layer="hero" />
        </header>
      </div>
    </div>;
    ask = <section className="lk-band" style={{ paddingTop: 0 }} data-layer="ask"><div className="lk-in">{giveGrid(form(), paired)}</div></section>;
  } else if (look.key === "editorial") {
    hero = (
      <header className="lk-split" data-layer="hero">
        <Photo value={look.hero} className="lk-splitphoto" testid="look-hero" width={1400} layer="hero">
          {look.hero && <div className="lk-fade" />}
          {look.hero && <div className="lk-orgline">{mark.name}</div>}
        </Photo>
        <div>
          {nav(false)}
          <div className="lk-splittext">
            <div className="lk-eyebrow" style={{ marginBottom: 16 }}>{eyebrow}</div>{h}
            <div className="lk-rule" />
            {ledeEl}
            {askInHero && <div className="lk-card" data-layer="ask">{form(false)}</div>}
          </div>
        </div>
      </header>
    );
    ask = askInHero ? null : <section className="lk-band" data-layer="ask"><div className="lk-in">{giveGrid(form(), null)}</div></section>;
  } else {
    hero = (
      <Photo value={look.hero} className="lk-hero" testid="look-hero" width={2000} layer="hero">
        <div className="lk-scrim" />
        {nav(!!look.hero)}
        <div className="lk-herotext">
          <div className="lk-eyebrow">{eyebrow}</div>
          {h}
          <div className="lk-dash" />
          {ledeEl}
        </div>
      </Photo>
    );
    ask = <section className="lk-band lk-rise" data-layer="ask"><div className="lk-in">{giveGrid(form(), paired)}</div></section>;
  }
  const storyBand = !storyPaired && portrait ? <section className="lk-band"><div className="lk-in">{giveGrid(portrait, null)}</div></section> : null;
  const SECTION = { hero, ask, story: storyBand, tiles, quote, footer };
  // FIX-299: the page's own blocks, right after the ask (and the photo beside it), on the look's cream.
  const own = withoutStoryTwice(blocks, shows("hero.lede") ? lede : "");
  const drawn = preview && preview.decorate ? own : own.filter(w => blockDraws(w, blockCtx));
  const blockBand = drawn.length ? (
    <section className="lk-blocks" data-testid="look-blocks" data-edit="blocks">
      <div className="lk-in"><PageRenderer page={{ widgets: drawn }} ctx={blockCtx} decorate={preview ? preview.decorate : undefined} /></div>
    </section>
  ) : null;
  const afterId = storyPaired ? "story" : "ask";
  const body = order.map(id => <Fragment key={id}>{SECTION[id] || null}{id === afterId ? blockBand : null}</Fragment>);

  return (
    <div className={"lk lk-" + look.key} data-testid="giving-page" data-look={look.key} style={vars} onClickCapture={pick}>
      <FontSheet href={LOOK_FONTS_HREF} />
      <style>{LOOK_CSS}</style>
      {edit && INLINE_CSS ? <style>{INLINE_CSS}</style> : null}
      {body}
    </div>
  );
}
