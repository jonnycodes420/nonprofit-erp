// client/src/pages/looks/lookPagesCss.js · DONOR-2. THE MEMBERSHIP AND VOLUNTEER PAGES IN A LOOK.
//
// Added to the giving page's stylesheet (looksCss.js), never instead of it: the
// same variables, the same container queries (phone first, `min-width: 880px`
// for the desktop), sizes in rem, and no colour that is not a look token or a
// black or white scrim over a photograph.
export const LOOK_PAGES_CSS = `
.lkp-split{display:grid;grid-template-columns:1fr;gap:28px;padding:12px 0 40px;align-items:center}
.lkp-split h1{font-size:min(2.6rem,15cqi);line-height:1.04;letter-spacing:-.02em}
.lkp-split .lkp-photo{border-radius:28px;min-height:240px}
.lkp-count{font-size:.95rem;color:var(--lk-muted);margin-top:16px}
.lk-hero .lkp-count{color:rgba(255,255,255,.86)}
.lk-hero.lk-nophoto .lkp-count{color:var(--lk-muted)}
.lkp-sec{padding:16px 0 56px}
.lk .lkp-h2{font-size:1.9rem;line-height:1.1;margin-bottom:22px}
/* membership: the level cards */
.lkp-levels{display:grid;grid-template-columns:1fr;gap:16px}
.lkp-level{background:var(--lk-surf);border:1px solid var(--lk-line);border-radius:22px;padding:26px 24px;display:flex;flex-direction:column;gap:14px;min-width:0}
.lkp-level.lkp-on{border-color:var(--lk-act);box-shadow:0 0 0 1px var(--lk-act) inset}
.lkp-level h3{font-size:1.7rem;line-height:1.15}
.lkp-price{font-family:var(--lk-serif);font-size:2.4rem;color:var(--lk-text);line-height:1}
.lkp-price span{font-family:'DM Sans',sans-serif;font-size:.95rem;color:var(--lk-muted);margin-left:6px}
.lkp-ticks{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px;font-size:.95rem;line-height:1.45}
.lkp-ticks li{display:flex;gap:10px}
.lkp-ticks li::before{content:"\\2713";color:var(--lk-acc);font-weight:700}
.lkp-choose{margin-top:auto;display:block;width:100%;border:1px solid var(--lk-line);background:transparent;color:var(--lk-text);border-radius:12px;padding:.85rem 1rem;font-size:1rem;cursor:pointer;min-height:48px}
.lkp-choose[aria-pressed=true]{background:var(--lk-act);color:var(--lk-act-text);border-color:var(--lk-act);font-weight:700}
.lkp-join{margin-top:20px;background:var(--lk-surf);border:1px solid var(--lk-line);border-radius:22px;padding:26px 24px;display:grid;grid-template-columns:1fr;gap:18px}
.lkp-join h3{font-size:1.6rem;line-height:1.2;margin-top:8px}
.lkp-fields{display:grid;grid-template-columns:1fr;gap:12px}
/* membership: the member card */
.lkp-cardsec{background:var(--lk-cream);padding:56px 0;color:rgba(21,17,13,.86)}
.lkp-cardsec h2{color:rgba(21,17,13,1);font-size:2rem;line-height:1.1}
.lkp-cardsec h2 em{color:rgba(21,17,13,.78)}
.lkp-cardgrid{display:grid;grid-template-columns:1fr;gap:28px;align-items:center}
.lkp-cardphoto{border-radius:24px;min-height:260px}
.lkp-member{margin-top:24px;background:rgba(21,17,13,1);color:white;border-radius:20px;padding:24px;display:flex;justify-content:space-between;gap:16px;align-items:center}
.lkp-member .lk-eyebrow{color:rgba(255,255,255,.8)}
.lkp-member b{display:block;font-family:var(--lk-serif);font-weight:500;font-size:1.5rem;margin:6px 0 4px}
.lkp-member small{font-size:.85rem;color:rgba(255,255,255,.78)}
.lkp-qr{flex:none;width:72px;height:72px;border-radius:12px;background:white;color:rgba(21,17,13,1);display:flex;align-items:center;justify-content:center;font-size:.7rem;text-align:center;line-height:1.2;padding:6px}
/* volunteer: the shift list and the sign-up */
.lkp-vgrid{display:grid;grid-template-columns:1fr;gap:20px;align-items:start}
.lkp-shifts{display:flex;flex-direction:column;gap:12px}
.lkp-shift{background:var(--lk-surf);border:1px solid var(--lk-line);border-radius:18px;padding:18px;display:grid;grid-template-columns:3.6rem minmax(0,1fr);gap:12px 16px;align-items:center}
.lkp-shift.lkp-on{border-color:var(--lk-acc)}
.lkp-day{font-family:var(--lk-serif);font-size:1.5rem;color:var(--lk-text);line-height:1}
.lkp-day small{display:block;font-family:'DM Sans',sans-serif;font-size:.62rem;letter-spacing:.02em;font-weight:600;color:var(--lk-muted);margin-top:6px}
.lkp-shift h3{font-family:'DM Sans',sans-serif;font-size:1rem;font-weight:700}
.lkp-shift p{font-size:.88rem;line-height:1.45;color:var(--lk-muted);margin-top:4px}
.lkp-when{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center;justify-content:space-between}
.lkp-open{font-size:.85rem;color:var(--lk-body);min-width:10rem;flex:1}
.lkp-open .lk-bar{margin-top:6px}
.lkp-tag{display:inline-block;font-size:.72rem;border:1px solid var(--lk-line);border-radius:999px;padding:2px 8px;margin-left:8px;color:var(--lk-muted);vertical-align:middle}
.lkp-signbtn{border:none;background:var(--lk-act);color:var(--lk-act-text);border-radius:10px;padding:.7rem 1.2rem;font-weight:700;font-size:.95rem;cursor:pointer;min-height:44px}
.lkp-signbtn.lkp-wait{background:transparent;color:var(--lk-text);border:1px solid var(--lk-line)}
.lkp-every{background:none;border:none;padding:10px 0;font:inherit;color:inherit;font-weight:600;text-decoration:underline;cursor:pointer}
.lkp-full{font-size:.9rem;color:var(--lk-acc);font-weight:600}
.lkp-panel{background:var(--lk-surf);border:1px solid var(--lk-line);border-radius:22px;padding:24px 22px;display:flex;flex-direction:column;gap:14px}
.lkp-panel h3{font-size:1.45rem;line-height:1.2}
@container (min-width:880px){
  .lkp-split{grid-template-columns:1fr 1.05fr;gap:64px;padding:40px 0 80px}
  .lkp-split h1{font-size:min(4.4rem,8cqi)}
  .lkp-split .lkp-photo{min-height:560px}
  .lkp-sec{padding:24px 0 90px}
  .lk .lkp-h2{font-size:2.6rem}
  .lkp-levels{grid-template-columns:repeat(auto-fit,minmax(16rem,1fr))}
  .lkp-join{grid-template-columns:1fr 1.4fr;padding:36px 36px}
  .lkp-fields{grid-template-columns:1fr 1fr}
  .lkp-cardsec{padding:100px 0}
  .lkp-cardsec h2{font-size:3rem}
  .lkp-cardgrid{grid-template-columns:1fr 1fr;gap:56px}
  .lkp-cardphoto{min-height:440px}
  .lkp-vgrid{grid-template-columns:minmax(0,1.7fr) minmax(0,1fr)}
  .lkp-panel{position:sticky;top:24px}
  .lkp-shift{grid-template-columns:4.2rem minmax(0,1fr) auto}
  .lkp-when{grid-column:auto;justify-content:flex-end}
}
`;
