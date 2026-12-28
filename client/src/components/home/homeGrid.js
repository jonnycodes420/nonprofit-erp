// home/homeGrid.js · HOME-6. HOME'S ONE GRID.
//
// Jonathan, 5 Nov, on a 6,393-person org: "everything needs to be symmetrical
// and right now it's jumbled." Home keeps BUILD-89's one white panel; this is
// the grid inside it, in one place:
//
//   columns   at 1100 px and up, the work and the rail in fixed proportions,
//             7 : 3 (the rail never under 300 px); below that, one column
//   spacing   one scale, 8 · 12 · 16 · 24 · 32 · 40 px (--h-1 … --h-6):
//             sections in the work column are --h-5 apart, rail cards --h-2
//   cards     one radius (--h-radius, 14 px) and one padding (--h-pad, 20 px;
//             a rail card --h-pad-tight, 12 px 16 px). A card's left and right
//             edges are its column's, so every card in a column lines up
//
// shared.jsx keeps the panel's older rules; these come after them and win.
// The work column is `.home-shell-top > :first-child` (the main column's own
// class name stays in Dashboard.jsx, where home2-living reads the order).
import { T } from "../shared";

export const HOME_GRID_CSS = `
.home-shell { --h-1: 8px; --h-2: 12px; --h-3: 16px; --h-4: 24px; --h-5: 32px; --h-6: 40px;
  --h-radius: 14px; --h-pad: 20px; --h-pad-tight: 12px 16px; }
.home-shell-top > :first-child { padding: var(--h-6); gap: var(--h-5); }
.home-head-wide { gap: var(--h-4); margin-bottom: 0; }
.home-rail { padding: var(--h-5) var(--h-4); }
.home-rail [data-testid="home-rail"] { gap: var(--h-2) !important; }
.home-card { background: ${T.white}; border: 1px solid ${T.bg3}; border-radius: var(--h-radius); padding: var(--h-pad); box-sizing: border-box; width: 100%; }
.home-card-tight { padding: var(--h-pad-tight); }
.home-shell .moves-deck { gap: var(--h-3) !important; }
.home-shell .moves-card { border-radius: var(--h-radius); padding: var(--h-4); }
.home-shell .moves-tab { border-radius: var(--h-radius); }
.home-shell [data-testid="home-today"], .home-shell [data-testid="home-to-confirm"], .home-shell [data-testid="home-owners"] { border-radius: var(--h-radius); padding: var(--h-pad-tight); }
/* HOME-7: on a phone the rail comes last: greeting, the five, the panel, the two cards, then the rail (it was first, order -1) */
.home-shell .home-rail { order: 0; }
/* HOME-7: two cards side by side (Major gifts and Planned giving; Recent gifts and Drift), one column on a phone */
.home-pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: var(--h-4); align-items: start; }
/* HOME-8: the Thread tab on Home, one line per step (threadCompact.jsx) */
.home-thread-row:hover { background: ${T.ground || T.bg}; }
@media (max-width: 600px) {
  .home-thread-line { flex-wrap: wrap; row-gap: 2px !important; }
  .home-thread-line > [data-testid="panel-thread-day"] { flex: 1 1 100% !important; }
}
/* HOME-8: a row of the five. Wide: rank, the name over the reason, the figure, Open. On a phone (HOME-7's report: the name
   squeezed against the figure) it stacks: the name, then the figure and the reason, then Open. */
.five-row { grid-template-columns: 28px minmax(0, 1fr) auto auto; grid-template-areas: "rank name fig btn" "rank what fig btn"; column-gap: 16px; row-gap: 2px; align-items: center; }
.five-rank { grid-area: rank; align-self: start; } .five-name { grid-area: name; } .five-fig { grid-area: fig; } .five-btn { grid-area: btn; }
.five-what { grid-area: what; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (max-width: 600px) {
  .five-row { grid-template-columns: 28px minmax(0, 1fr); grid-template-areas: "rank name" "rank fig" "rank what" "rank btn"; column-gap: 12px; row-gap: 4px; }
  .five-what { white-space: normal; }
  .five-btn { justify-self: start; margin-top: 6px; }
}
/* FIX-108: a gift to finish. Wide: the name over the reason, the amount, one button, all the same width. On a phone the
   amount sits beside the name, then the reason, then the button. .fin-hold keeps the card's room while it loads. */
.fin-row { grid-template-columns: minmax(0, 1fr) auto 180px; grid-template-areas: "name fig btn" "why fig btn"; column-gap: 16px; row-gap: 2px; align-items: center; }
.fin-name { grid-area: name; } .fin-why { grid-area: why; } .fin-fig { grid-area: fig; } .fin-btn { grid-area: btn; }
.fin-hold { min-height: 540px; }
@media (max-width: 600px) {
  .fin-row { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "name fig" "why why" "btn btn"; row-gap: 4px; }
  .fin-btn { justify-self: start; margin-top: 8px; }
  .fin-hold { min-height: 820px; }
}
@media (min-width: 1100px) {
  .home-shell-top { display: grid; grid-template-columns: minmax(0, 7fr) minmax(300px, 3fr); align-items: stretch; }
  .home-rail { width: auto; }
}
@media (max-width: 768px) {
  .home-shell-top > :first-child { padding: var(--h-3) !important; gap: var(--h-4); }
  .home-head-narrow { padding: var(--h-4) var(--h-3) var(--h-1) !important; gap: var(--h-4); }
  .home-rail { padding: var(--h-3) !important; }
  .home-shell .moves-card { padding: var(--h-3); }
}
`;
