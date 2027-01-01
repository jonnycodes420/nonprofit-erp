// theme/sheet.js · APPEAR-1. THE DARK LOOK AS A STYLESHEET, and the script that puts it on before first paint.
//
// Two callers, one text: scripts/prerender.mjs writes both into app.html (every app page is served that file),
// and theme/theme.js adds the sheet when a page arrived some other way (from the marketing site, or vite dev).
import { DARK, LIGHT, RING, cssName } from "./tokens.js";

export const SHEET_ID = "steward-theme";
const vars = o => Object.entries(o).map(([k, v]) => `${cssName(k)}:${v}`).join(";");

const BOX = ":is(input:not([type=checkbox],[type=radio],[type=range],[type=color]),textarea,select):not([data-edge=own],[data-theme=light] *,[data-testid=editor-canvas] *)";

// `not print`: paper and a saved PDF are always light. A box marked data-theme="light" (a donor's page or
// email inside a staff screen) drops back to every token's light value and is never dark.
export const THEME_CSS =
  `@media not print{:root[data-theme=dark]{color-scheme:dark;background:${DARK.bg};${vars(DARK)};--t-shade:10,8,7;--focus-out:#C9A84C;--focus-in:#0F1A12}:root[data-theme=dark] body{background:${DARK.bg}!important}:root[data-theme=dark] ::placeholder{color:${DARK.ink3}}`
  + `[data-theme=dark] [data-theme=light]{color-scheme:light;color:${LIGHT.ink};${Object.keys(DARK).map(k => cssName(k) + ":initial").join(";")};--t-shade:initial;--focus-out:initial;--focus-in:initial}[data-theme=dark] [data-theme=light] ::placeholder{color:${LIGHT.ink3}}}`
  // A tick or a dot is emerald on every staff page, also those outside the app's shell; a donor's page previewed inside one keeps its own.
  + `:root[data-staff] input:not([data-theme=light] *,[data-testid=editor-canvas] *){accent-color:var(${cssName("greenLine")},${LIGHT.greenLine})}`
  // FIX-298: every text box and list has an edge that can be seen, and says when the cursor is in it. Set here once, over each
  // screen's own quiet line. A box inside a frame of its own (no border) isn't touched; data-edge="own" keeps its color.
  + `:root[data-staff] ${BOX}{border-color:var(${cssName("edge")},${LIGHT.edge})!important}`
  + `:root[data-staff] ${BOX}[aria-invalid=true]{border-color:var(${cssName("brassText")},${LIGHT.brassText})!important}`
  + `:root[data-staff] :is(input,textarea,select):focus-visible:not([data-theme=light] *,[data-testid=editor-canvas] *){${RING.replace(/;|$/g, "!important;")}}`
  // A button whose own inline style wipes everything (all: unset) says data-ring="own", and still shows when the keyboard is on it.
  + `:root[data-staff]:not([data-pointer]) [data-ring=own]:focus-visible{${RING.replace(/;|$/g, "!important;")}}`
  // A box drawn by the frame round it (data-ring="frame"): the frame has the edge and the ring, the box inside has neither.
  + `:root[data-staff] [data-ring=frame]{border-color:var(${cssName("edge")},${LIGHT.edge})}:root[data-staff] [data-ring=frame]:has(:is(input,textarea,select):focus-visible){${RING}}`
  + `:root[data-staff] [data-ring=frame] :is(input,textarea,select):focus-visible:not([data-theme=light] *,[data-testid=editor-canvas] *){outline:none!important;box-shadow:none!important}`
  + `:root[data-text=smaller]{font-size:93.75%}:root[data-text=larger]{font-size:112.5%}`
  + `:root[data-motion=reduce] *,:root[data-motion=reduce] ::before,:root[data-motion=reduce] ::after{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important;scroll-behavior:auto!important}`;

// The staff pages a look applies to. A donor's page, sign-in and the marketing site are not here, so whatever a
// person picked never reaches them. client/src/theme/theme.js reads the same pattern.
export const STAFF_PATHS = "^\\/(app|dashboard|donors|setup|welcome|imports|migrations|onboard|portal-editor)(\\/|$)";

// Runs in <head>, ahead of everything: the choice kept in this browser, on the page before anything is drawn.
// Its text is fixed, so its hash in vercel.json's script-src only moves when this does (prerender.mjs checks it).
export const BOOT_JS = `(function(){try{if(!new RegExp(${JSON.stringify(STAFF_PATHS)}).test(location.pathname))return;`
  + `var u=JSON.parse(localStorage.getItem("npe_user")||"null");if(!u)return;var l=JSON.parse(localStorage.getItem("npe_look")||"null");`
  + `if(!l||l.u!==u.id)l=u.appearance||{};var d=document.documentElement;`
  + `if(l.theme==="dark"||l.theme==="match"&&matchMedia("(prefers-color-scheme: dark)").matches)d.setAttribute("data-theme","dark");`
  + `if(l.textSize&&l.textSize!=="standard")d.setAttribute("data-text",l.textSize);if(l.reduceMotion)d.setAttribute("data-motion","reduce");}catch(e){}})();`;
