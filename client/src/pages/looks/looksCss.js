// client/src/pages/looks/looksCss.js · DONOR-1. THE FOUR LOOKS' STYLESHEET.
//
// One stylesheet for Evening, Morning, Editorial and Bold (the reference is
// _briefs/DONOR-1-mockups/library/gen.py). Every colour is a CSS variable set
// from `givingPage.look.tokens` (shared/looks.js), which already carries the
// org's own colours and the contrast fixes, so nothing here can paint over a
// colour the org set. The only literal colours are black and white scrims over
// photographs (rgba), which add no hue.
//
// Layout is by container queries, as the Classic page (.g3) is, so the
// editor's phone frame draws exactly what a phone draws. The base rules are the
// phone; `@container (min-width: 880px)` is the desktop. Sizes are in rem so a
// browser's text zoom grows them, and no block that holds words has a fixed
// height: a photo band has a minimum, never a maximum.
import { contrastRatio } from "../../../../shared/pageTheme.js";
// The colour a heading takes on cream: the button colour when it reads there, else the accent, else ink.
export const tileEm = t => (contrastRatio(t.act, t.cream) >= 4.5 ? t.act : contrastRatio(t.acc, t.cream) >= 4.5 ? t.acc : "rgba(21,17,13,1)");
export const LOOK_FONTS_HREF = "https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Lora:ital,wght@0,400;0,500;0,600;1,400;1,500&family=Crimson+Text:ital,wght@0,400;0,600;1,400&display=swap";

export const LOOK_CSS = `
.lk{container-type:inline-size;width:100%;min-height:100vh;background:var(--lk-bg);color:var(--lk-body);font-family:'DM Sans',system-ui,sans-serif;-webkit-font-smoothing:antialiased;overflow-x:hidden}
.lk *{box-sizing:border-box}
.lk{--focus-out:var(--lk-text);--focus-in:var(--lk-bg)}
.lk-blocks,.lk-tilesec{--focus-out:initial;--focus-in:initial}
.lk h1,.lk h2,.lk h3,.lk .lk-serif{font-family:var(--lk-serif);font-weight:500;color:var(--lk-text);margin:0}
.lk h1 em,.lk h2 em,.lk h3 em{color:var(--lk-acc);font-style:italic}
.lk p{margin:0}
.lk a{color:inherit}
.lk a.lk-btn,.lk a.lk-pill{color:var(--lk-act-text)}
.lk button,.lk input,.lk select{font-family:inherit}
.lk-in{max-width:1200px;margin:0 auto;padding:0 20px}
.lk-eyebrow{font-size:.75rem;letter-spacing:.02em;font-weight:600;color:var(--lk-acc);overflow-wrap:anywhere}
/* the mark: the org's logo, or its name as a wordmark in the display serif */
.lk-mark{display:flex;align-items:center;gap:12px;min-width:0;text-decoration:none}
.lk-mark img{display:block;height:44px;width:auto;max-width:min(300px,62vw);object-fit:contain}
.lk-word{font-family:var(--lk-serif);font-size:1.2rem;line-height:1.1;color:var(--lk-text);overflow-wrap:anywhere}
.lk-word small{display:block;font-family:'DM Sans',sans-serif;font-size:.7rem;letter-spacing:.02em;font-weight:600;color:var(--lk-muted);margin-top:3px}
.lk-onphoto .lk-word,.lk-onphoto .lk-word small{color:rgba(255,255,255,.94)}
.lk-nav{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:18px 20px;position:relative;z-index:3}
.lk-pill{display:inline-block;background:var(--lk-act);color:var(--lk-act-text);padding:10px 18px;border-radius:10px;font-weight:600;font-size:.9rem;text-decoration:none;white-space:nowrap}
.lk-btn{display:inline-block;background:var(--lk-act);color:var(--lk-act-text);border:none;border-radius:12px;padding:1rem 1.6rem;font-size:1.05rem;font-weight:700;text-align:center;text-decoration:none;cursor:pointer;line-height:1.3}
.lk-btn.lk-block{display:block;width:100%}
.lk-btn[disabled]{opacity:.7;cursor:wait}
/* photographs, or the calm gradient when there is none */
.lk-ph{position:relative;overflow:hidden;background:linear-gradient(150deg,var(--lk-surf) 0%,var(--lk-bg) 55%,var(--lk-line) 130%)}
.lk-ph > img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}
.lk-ph .lk-fade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,0) 45%,rgba(12,8,5,.84))}
.lk-cap{position:relative;z-index:2;padding:28px 24px}
.lk-cap .lk-eyebrow{color:rgba(255,255,255,.86)}
.lk-cap h3{color:white;font-size:1.6rem;line-height:1.18;margin-top:8px}
.lk-cap p{color:rgba(255,255,255,.9);font-size:1rem;line-height:1.55;margin-top:8px;max-width:26rem}
.lk-nophoto > .lk-fade,.lk-nophoto > .lk-shade{display:none}
.lk-nophoto .lk-cap h3,.lk-nophoto .lk-cap p{color:var(--lk-text)}
.lk-nophoto .lk-cap .lk-eyebrow{color:var(--lk-acc)}
/* the give card */
.lk-card{background:var(--lk-surf);border:1px solid var(--lk-line);border-radius:22px}
.lk-form{padding:28px 22px;display:flex;flex-direction:column;gap:18px}
.lk-form h2{font-size:1.9rem;line-height:1.12}
.lk-raised{font-family:var(--lk-serif);font-size:1.45rem;color:var(--lk-text)}
.lk-raised span{font-family:'DM Sans',sans-serif;font-size:.9rem;color:var(--lk-muted)}
.lk-bar{height:6px;border-radius:9px;background:var(--lk-line);overflow:hidden;margin-top:12px}
.lk-bar b{display:block;height:100%;background:var(--lk-acc)}
.lk-meta{font-size:.875rem;color:var(--lk-muted);margin-top:9px}
.lk-toggle{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;border:1px solid var(--lk-line);border-radius:999px;padding:4px;background:var(--lk-bg)}
.lk-toggle button{background:transparent;border:none;padding:10px 8px;border-radius:999px;font-size:.9rem;color:var(--lk-muted);cursor:pointer;min-height:44px}
.lk-toggle button[aria-pressed=true]{background:var(--lk-text);color:var(--lk-bg);font-weight:600}
.lk-amts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.lk-amt{border:1px solid var(--lk-line);border-radius:12px;padding:14px 6px;text-align:center;font-size:1.15rem;font-weight:600;color:var(--lk-text);background:transparent;cursor:pointer;min-height:56px;line-height:1.2}
.lk-amt small{display:block;font-weight:400;font-size:.72rem;color:var(--lk-muted);margin-top:4px;line-height:1.3;overflow-wrap:anywhere}
.lk-amt[aria-pressed=true]{border-color:var(--lk-acc);box-shadow:0 0 0 1px var(--lk-acc) inset}
.lk-other{width:100%;border:1px solid var(--lk-acc);border-radius:12px;padding:12px 14px;font-size:1.05rem;background:var(--lk-surf);color:var(--lk-text);min-height:48px}
.lk-check{display:flex;gap:10px;align-items:flex-start;font-size:.875rem;line-height:1.45;color:var(--lk-body);cursor:pointer}
.lk-check input{width:18px;height:18px;margin:1px 0 0;flex:none;accent-color:var(--lk-acc)}
.lk-fine{font-size:.8rem;color:var(--lk-muted);text-align:center;line-height:1.5}
.lk-field{display:flex;flex-direction:column;gap:6px;font-size:.85rem;color:var(--lk-muted)}
.lk-field input,.lk-field select{border:1px solid var(--lk-edge);border-radius:10px;padding:11px 12px;font-size:1rem;background:var(--lk-surf);color:var(--lk-text);min-height:46px;width:100%}
.lk-row2{display:grid;grid-template-columns:1fr;gap:10px}
.lk-err{font-size:.875rem;color:var(--lk-text);border-left:3px solid var(--lk-acc);padding:6px 10px}
/* sections */
.lk-band{padding:24px 0 64px}
.lk-grid{display:grid;grid-template-columns:1fr;border-radius:24px;overflow:hidden;background:var(--lk-surf);border:1px solid var(--lk-line)}
.lk-portrait{min-height:300px;display:flex;flex-direction:column;justify-content:flex-end}
.lk-grid>.lk-portrait{order:2}
/* FIX-299: her own blocks. White cards on the look's cream, so a card reads the same on a dark look and a light one. */
.lk-blocks{background:var(--lk-cream);color:rgba(21,17,13,.86);padding:48px 0 30px;--pt-serif:var(--lk-serif);--pt-primary:var(--lk-tile-em);--pt-accent:var(--lk-acc);--pt-link:var(--lk-tile-em);overflow-wrap:anywhere;--pt-button:var(--lk-act);--pt-button-fg:var(--lk-act-text)}
.lk-blocks .pt-widgets{max-width:760px;margin:0 auto}
.lk-blocks h2,.lk-blocks h3{color:rgba(21,17,13,1)}
.lk-tilesec{background:var(--lk-cream);padding:64px 0;color:rgba(21,17,13,.86)}
.lk-tilesec h2{font-size:2.2rem;line-height:1.06;color:rgba(21,17,13,1)}
.lk-tilesec h2 em{color:var(--lk-tile-em)}
.lk-tilehead{display:flex;flex-direction:column;gap:14px;margin-bottom:28px}
.lk-tilehead p{max-width:22rem;font-size:1rem;line-height:1.6}
.lk-tiles{display:grid;grid-template-columns:1fr;gap:16px}
.lk-tile{border-radius:20px;min-height:340px;display:flex;flex-direction:column;justify-content:flex-end}
.lk-tile .lk-t{position:relative;z-index:2;padding:22px}
.lk-tile .lk-a2{font-family:var(--lk-serif);font-size:2.4rem;color:white;line-height:1}
.lk-tile .lk-w{font-size:1rem;line-height:1.5;color:rgba(255,255,255,.92);margin-top:8px}
.lk-tile.lk-nophoto .lk-a2,.lk-tile.lk-nophoto .lk-w{color:var(--lk-text)}
.lk-quote{min-height:420px;display:flex;align-items:center}
.lk-quote .lk-shade{position:absolute;inset:0;background:linear-gradient(90deg,rgba(12,8,5,.86) 0%,rgba(12,8,5,.55) 55%,rgba(12,8,5,.25))}
.lk-quote .lk-q{position:relative;z-index:2;max-width:38rem;padding:64px 24px}
.lk-quote blockquote{margin:0;font-family:var(--lk-serif);font-style:italic;font-size:1.65rem;line-height:1.3;color:white}
.lk-quote.lk-nophoto blockquote{color:var(--lk-text)}
.lk-quote .lk-who{margin-top:20px;font-size:.8rem;letter-spacing:.02em;font-weight:600;color:var(--lk-acc)}
.lk-foot{padding:40px 0}
.lk-foot .lk-in{display:flex;flex-direction:column;gap:22px}
.lk-facts{display:flex;flex-wrap:wrap;gap:20px 40px;font-size:.875rem;color:var(--lk-muted)}
.lk-facts b{display:block;color:var(--lk-text);font-weight:600;margin-top:4px;overflow-wrap:anywhere}
/* heroes */
.lk-hero{position:relative;display:flex;flex-direction:column;min-height:560px}
.lk-hero .lk-scrim{position:absolute;inset:0;z-index:1}
.lk-hero h1{font-size:min(2.6rem,15cqi);line-height:1.02;letter-spacing:-.02em;overflow-wrap:break-word}
.lk-lede{font-size:1.05rem;line-height:1.6}
.lk-evening .lk-scrim{background:linear-gradient(180deg,rgba(0,0,0,.55) 0%,rgba(0,0,0,.1) 22%,rgba(0,0,0,.2) 45%,var(--lk-bg) 98%)}
.lk-evening .lk-herotext{position:relative;z-index:2;margin-top:auto;padding:24px 20px 36px;display:flex;flex-direction:column;gap:22px}
.lk-evening .lk-herotext h1{color:white}
.lk-evening .lk-herotext .lk-lede{color:rgba(255,255,255,.92)}
.lk-evening .lk-hero.lk-nophoto .lk-herotext h1,.lk-evening .lk-hero.lk-nophoto .lk-herotext .lk-lede{color:var(--lk-text)}
.lk-morning .lk-herogrid{display:grid;grid-template-columns:1fr;gap:28px;padding:12px 0 48px}
.lk-morning .lk-herophoto{border-radius:28px;min-height:200px}
.lk-editorial .lk-split{display:grid;grid-template-columns:1fr}
.lk-editorial .lk-splitphoto{min-height:240px;display:flex;align-items:flex-end}
.lk-editorial .lk-splitphoto .lk-orgline{position:relative;z-index:2;padding:22px;color:white;font-size:.75rem;letter-spacing:.02em;font-weight:600}
.lk-editorial .lk-splittext{padding:8px 20px 40px}
.lk-editorial h1{font-size:min(2.6rem,15cqi);line-height:1.02}
.lk-editorial .lk-rule{height:1px;background:var(--lk-line);margin:24px 0}
.lk-editorial .lk-lede{font-family:var(--lk-serif);font-size:1.25rem;line-height:1.65}
.lk-editorial .lk-card{margin-top:28px}
.lk-bold .lk-scrim{background:linear-gradient(180deg,rgba(0,0,0,.6),rgba(0,0,0,.42) 40%,rgba(0,0,0,.6) 80%,var(--lk-bg))}
.lk-bold .lk-herotext{position:relative;z-index:2;text-align:center;padding:48px 20px 120px;display:flex;flex-direction:column;align-items:center;gap:18px}
.lk-bold .lk-herotext h1{color:white;font-size:min(2.9rem,16cqi);line-height:.98}
.lk-bold .lk-herotext .lk-lede{color:rgba(255,255,255,.92);max-width:38rem}
.lk-bold .lk-hero.lk-nophoto .lk-herotext h1,.lk-bold .lk-hero.lk-nophoto .lk-herotext .lk-lede{color:var(--lk-text)}
.lk-bold .lk-dash{width:80px;height:2px;background:var(--lk-acc)}
.lk-bold .lk-rise{margin-top:-80px;position:relative;z-index:3}
/* the editor's affordances */
.lk [data-editor-wrap]{position:relative}
@container (min-width:880px){
  .lk-in{padding:0 48px}
  .lk-nav{padding:28px 56px}
  .lk-form{padding:46px 48px;gap:20px}
  .lk-form h2{font-size:2.35rem}
  .lk-row2{grid-template-columns:1fr 1fr}
  .lk-band{padding:40px 0 110px}
  .lk-grid{grid-template-columns:1fr 1fr}
  .lk-portrait{min-height:640px}
  .lk-grid>.lk-portrait{order:0}
  .lk-blocks{padding:88px 0 70px}
  .lk-tilesec{padding:110px 0}
  .lk-blocks + .lk-tilesec{padding-top:24px}
  .lk-tilesec h2{font-size:3.3rem}
  .lk-tilehead{flex-direction:row;justify-content:space-between;align-items:flex-end;margin-bottom:44px}
  .lk-tiles{grid-template-columns:1.25fr 1fr 1fr}
  .lk-tile{min-height:480px}
  .lk-quote{min-height:560px}
  .lk-quote .lk-q{padding:120px 0 120px 120px}
  .lk-quote blockquote{font-size:2.5rem}
  .lk-foot .lk-in{flex-direction:row;justify-content:space-between;align-items:center}
  .lk-hero{min-height:820px}
  .lk-hero h1{font-size:min(5.2rem,9cqi)}
  .lk-evening .lk-herotext{flex-direction:row;justify-content:space-between;align-items:flex-end;padding:0 64px 72px;gap:40px}
  .lk-evening .lk-herotext > div:first-child{max-width:52rem}
  .lk-evening .lk-herotext > div:last-child{max-width:22rem;padding-bottom:10px}
  .lk-morning .lk-herogrid{grid-template-columns:1fr 1.05fr;gap:64px;align-items:center;padding:40px 0 90px}
  .lk-morning .lk-herophoto{min-height:640px}
  .lk-morning .lk-hero{min-height:0}
  .lk-morning h1{font-size:min(4.5rem,8cqi)}
  .lk-editorial .lk-split{grid-template-columns:1fr 1fr;min-height:1100px}
  .lk-editorial .lk-splitphoto{min-height:0}
  .lk-editorial .lk-splittext{padding:20px 64px 64px 64px}
  .lk-editorial h1{font-size:min(4.7rem,8cqi)}
  .lk-bold .lk-herotext{padding:120px 120px 200px}
  .lk-bold .lk-herotext h1{font-size:min(6.4rem,10cqi)}
  .lk-bold .lk-rise{margin-top:-110px}
}
`;
