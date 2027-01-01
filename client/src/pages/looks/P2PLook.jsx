// client/src/pages/looks/P2PLook.jsx · DONOR-2 item 4 (F8). A SUPPORTER'S PAGE IN ITS CAMPAIGN'S LOOK.
//
// /give/:org/:page/:fundraiser, when the giving page wears Evening, Morning,
// Editorial or Bold. Donate.jsx lazy-loads this in place of the Classic
// fundraiser page; a Classic page's fundraisers draw exactly as before.
//
// Everything drawn comes from the fundraiser payload (server/org/publicPages.js):
//   · the look (tokens, mark, hero) is the parent page's, built by the one
//     builder every giving page uses (server/org/p2pLook.js);
//   · the raised figure, the goal, the supporters count and the recent
//     supporters are the fundraiser's own; the parent page's bar is never shown here;
//   · the tax line and the receipt line come only from look.truth, so a line
//     the org can't stand behind is never printed;
//   · the layers (shared/pageLayers.js OTHER_SECTIONS.p2p): Recent supporters
//     and the footer's tax line can be hidden; the order is the page's own.
// The gift goes through Donate.jsx's postDonation, the same checkout as every
// page (the server re-prices everything). Show my name is off unless ticked.
import { FontSheet } from "../../lib/publicFonts";   // FIX-74 item 4
import { useState } from "react";
import LookForm from "./LookForm";
import { LOOK_CSS, LOOK_FONTS_HREF } from "./looksCss";
import { resolveAssetUrl } from "../../lib/assetUrl";
import { readPicture, pictureSrc, focusOf } from "../../components/Picture";
import { visibleSectionIds, isHidden, normalizeLayers } from "../../../../shared/pageLayers.js";
import AMOUNT from "../../../../shared/numbers/typedAmount.js";   // not amount.js: a giving page downloads this one

const SERIF = { evening: "'Lora',Georgia,serif", morning: "'Lora',Georgia,serif", bold: "'Lora',Georgia,serif", editorial: "'Crimson Text',Georgia,serif" };
const P2P_CSS = `
.lk-p2p .lk-p2pgrid{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:48px;align-items:start}
.lk-p2p .lk-who{display:flex;gap:18px;align-items:center;margin-bottom:22px}
.lk-p2p .lk-avatar{width:88px;height:88px;border-radius:50%;overflow:hidden;flex-shrink:0;border:2px solid var(--lk-acc);background:var(--lk-surf)}
.lk-p2p .lk-avatar img{width:100%;height:100%;object-fit:cover;display:block}
.lk-p2p .lk-who h2{font-family:var(--lk-serif);font-weight:500;font-size:clamp(26px,3vw,36px);margin:0;color:var(--lk-text)}
.lk-p2p .lk-who small{display:block;color:var(--lk-muted);font-size:14px;margin-top:4px}
.lk-p2p .lk-story{color:var(--lk-body);font-size:17px;line-height:1.7;margin:0 0 28px;white-space:pre-line}
.lk-p2p .lk-sup h3{font-family:var(--lk-serif);font-weight:500;font-size:24px;margin:8px 0 10px;color:var(--lk-text)}
.lk-p2p .lk-suprow{display:flex;justify-content:space-between;gap:12px;padding:14px 0;border-bottom:1px solid var(--lk-line);font-size:15px;color:var(--lk-body)}
.lk-p2p .lk-suprow b{color:var(--lk-text);font-weight:700}
.lk-p2p .lk-suprow span:last-child{color:var(--lk-acc);font-weight:600}
.lk-p2p .lk-panel{background:var(--lk-surf);border:1px solid var(--lk-line);border-radius:18px;padding:28px}
.lk-p2p .lk-panel .lk-form{background:transparent;border:0;padding:0;box-shadow:none}
.lk-p2p .lk-names{display:flex;flex-direction:column;gap:8px;margin:0 0 18px}
.lk-p2p .lk-names label{display:flex;gap:10px;align-items:flex-start;font-size:14px;color:var(--lk-body);cursor:pointer;line-height:1.45}
.lk-p2p .lk-names input{width:17px;height:17px;margin-top:2px;accent-color:var(--lk-act);flex-shrink:0}
@media (max-width:860px){.lk-p2p .lk-p2pgrid{grid-template-columns:minmax(0,1fr);gap:32px}.lk-p2p .lk-panelcol{order:-1}}
`;
const centsOf = v => Math.max(0, AMOUNT.readTyped(v).cents || 0);   // MONEY-1: the one amount reader
const money = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });

function Photo({ value, className = "", children, width = 1600, testid }) {
  const p = readPicture(value);
  const top = /hero/.test(testid || "");   // FIX-74 item 4: the first screen's photo is asked for at once, first
  const [broken, setBroken] = useState(false);
  const has = !!p && !broken;
  return (
    <div className={"lk-ph " + className + (has ? "" : " lk-nophoto")} data-testid={testid} data-photo={has ? "yes" : "gradient"}>
      {has && <img src={pictureSrc(p, width)} alt={p.alt || ""} loading={top ? "eager" : "lazy"} fetchpriority={top ? "high" : undefined} style={{ objectPosition: focusOf(p) }} onError={() => setBroken(true)} />}
      {children}
    </div>
  );
}

function Mark({ mark, onPhoto, dark }) {
  const [broken, setBroken] = useState(false);
  const logo = (dark || onPhoto) && mark.logoLight ? mark.logoLight : mark.logo;
  return (
    <span className={"lk-mark" + (onPhoto ? " lk-onphoto" : "")} data-testid="look-mark">
      {logo && !broken ? <img src={resolveAssetUrl(logo)} alt={mark.name || ""} onError={() => setBroken(true)} />
        : <span className="lk-word" data-testid="look-wordmark">{mark.name}{mark.town ? <small>{mark.town}</small> : null}</span>}
    </span>
  );
}

export default function P2PLook({ givingPage, org, fundraiser, impactFor, submitting, submitErr, onSubmit, onShowNameToFundraiser }) {
  const look = givingPage.look;
  const t = look.tokens;
  const design = givingPage.design || {};
  const layers = normalizeLayers(design.layers);
  const shown = visibleSectionIds("p2p", { layers: design.layers });
  const truth = look.truth || {};
  const mark = look.mark || { name: org.name };
  const first = String(fundraiser.name || "").trim().split(/\s+/)[0] || "them";
  const [showPublic, setShowPublic] = useState(false);
  const [showThem, setShowThem] = useState(false);
  const vars = {
    "--lk-bg": t.bg, "--lk-surf": t.surf, "--lk-text": t.text, "--lk-body": t.body, "--lk-muted": t.muted,
    "--lk-acc": t.acc, "--lk-line": t.line, "--lk-edge": t.edge || t.muted, "--lk-cream": t.cream, "--lk-act": t.act, "--lk-act-text": t.actText,
    "--lk-serif": SERIF[look.key] || SERIF.evening,
  };
  const cover = fundraiser.cover || (fundraiser.imageUrl ? { url: fundraiser.imageUrl } : null) || look.hero || null;
  const goal = centsOf(fundraiser.personalGoalAmount);
  const raised = centsOf(fundraiser.raisedAmount);
  const pct = goal > 0 ? Math.min(100, Math.round((raised / goal) * 100)) : 0;
  // The form, with the parent page's own bar and donor line taken out: this page's figures are the fundraiser's.
  const formLook = { ...look, truth: { ...truth, bar: null, donorsLine: null } };
  const give = p => onSubmit({ ...p, showNamePublicly: showPublic });
  const toForm = e => { e.preventDefault(); const el = document.getElementById("look-give-form"); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); };
  const supporters = Array.isArray(fundraiser.recentDonors) ? fundraiser.recentDonors : [];

  const sections = {
    hero: (
      <Photo key="hero" value={cover} className="lk-hero" testid="look-hero" width={2000} layer="hero">
        <div className="lk-scrim" />
        <div className="lk-nav"><Mark mark={mark} onPhoto={!!cover} dark={t.dark} /><a className="lk-pill" href="#look-give-form" onClick={toForm}>Give</a></div>
        <div className="lk-herotext">
          <div>
            <div className="lk-eyebrow" style={{ marginBottom: 14 }}>{givingPage.title || mark.name}</div>
            <h1>{fundraiser.name} is raising money <em>for {givingPage.title || mark.name}.</em></h1>
          </div>
        </div>
      </Photo>
    ),
    who: (
      <div key="who" data-testid="p2p-look-who">
        <div className="lk-who">
          {fundraiser.imageUrl ? <div className="lk-avatar"><img src={fundraiser.imageUrl} alt={fundraiser.name} /></div> : null}
          <div><h2>{fundraiser.name}</h2>{fundraiser.team ? <small>Team {fundraiser.team.name}</small> : null}</div>
        </div>
        {fundraiser.story ? <p className="lk-story">{fundraiser.story}</p> : null}
      </div>
    ),
    supporters: supporters.length ? (
      <div key="supporters" className="lk-sup" data-testid="p2p-recent-donors">
        <h3>Recent supporters</h3>
        {supporters.map((r, i) => <div key={i} className="lk-suprow"><span><b>{r.who}</b></span><span>{r.amount}</span></div>)}
        {fundraiser.recentDonorsSentence ? <div className="lk-meta" style={{ marginTop: 10 }}>{fundraiser.recentDonorsSentence}</div> : null}
      </div>
    ) : null,
    progress: (
      <div key="progress" className="lk-panel" id="look-give-form" style={{ scrollMarginTop: 16 }} data-testid="p2p-look-progress">
        <div className="lk-raised" data-testid="p2p-look-raised">{money(raised)} {goal > 0 ? <span>raised of {money(goal)}</span> : <span>raised</span>}</div>
        {goal > 0 && <div className="lk-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`Raised toward ${first}'s goal`}><b style={{ width: pct + "%" }} /></div>}
        <div className="lk-meta" style={{ marginBottom: 18 }}>{[fundraiser.donorCountLine, fundraiser.countdown].filter(Boolean).join(" · ")}</div>
        <div className="lk-names">
          <label><input type="checkbox" data-testid="show-name-publicly" checked={showPublic} onChange={e => setShowPublic(e.target.checked)} />Show my first name on {first}&rsquo;s page</label>
          <label><input type="checkbox" data-testid="show-name-to-fundraiser" checked={showThem} onChange={e => { setShowThem(e.target.checked); onShowNameToFundraiser && onShowNameToFundraiser(e.target.checked); }} />Let {first} see my first name, so they can thank me</label>
        </div>
        <LookForm look={formLook} spec={givingPage.form} impactFor={impactFor} fundName={givingPage.fundName || ""} heading={`Give to ${first}'s page`} words={{}}
          submitting={submitting} submitErr={submitErr} onSubmit={give} title={false} />
      </div>
    ),
  };
  const left = shown.filter(id => id === "who" || id === "supporters").map(id => sections[id]).filter(Boolean);
  const taxShown = !isHidden(layers, "footer.tax") && truth.taxLine;

  return (
    <div className={"lk lk-p2p lk-" + look.key} data-testid="giving-page" data-look={look.key} data-p2p-look="" style={vars}>
      <FontSheet href={LOOK_FONTS_HREF} />
      <style>{LOOK_CSS + P2P_CSS}</style>
      {sections.hero}
      <section className="lk-band">
        <div className="lk-in lk-p2pgrid">
          <div>{left}</div>
          <div className="lk-panelcol">{sections.progress}</div>
        </div>
      </section>
      {shown.includes("footer") && (
        <footer className="lk-foot" data-testid="look-footer">
          <div className="lk-in">
            <Mark mark={mark} dark={t.dark} />
            <div className="lk-facts">
              {taxShown && <div data-testid="look-tax-line">Tax status<b>{truth.taxLine}</b>{truth.deductibleLine ? <span style={{ display: "block", marginTop: 4 }}>{truth.deductibleLine}</span> : null}</div>}
              {look.contactEmail && !isHidden(layers, "footer.contact") && <div>Questions<b>{look.contactEmail}</b></div>}
            </div>
            <a className="lk-btn" href="#look-give-form" onClick={toForm}>Give to {first}&rsquo;s page</a>
          </div>
        </footer>
      )}
    </div>
  );
}
