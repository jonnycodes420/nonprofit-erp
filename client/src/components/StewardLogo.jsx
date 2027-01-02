// client/src/components/StewardLogo.jsx · LOGO-1. STEWARD'S LOGO, and the only place a page draws it from.
//
// The one-line house beside "Steward" in Fraunces Medium Italic (logo 52F, LOGO-2), saved as shapes, in one colour.
// The files are Jonathan's own, in client/public/brand/,
// drawn as they are: never redrawn, stretched, part-coloured, or typed out in a font. Height sets the size and the width
// follows. Leave about half the house's height clear on every side.
//
//   <StewardLogo/>             ink, on cream or white
//   <StewardLogo on="dark"/>   cream, on ink, emerald or a photo
//   <StewardLogo on="theme"/>  a staff page whose ground follows Light and Dark
//
// No import from shared.jsx: the landing page, the giving page and the donor portal draw it too.
const RATIO = 1086.9 / 206;   // the file's own viewBox
const FILE = { light: "/brand/steward-logo.svg?v=52f", dark: "/brand/steward-logo-on-dark.svg?v=52f" };   // ?v: a browser may keep a /brand/ file for a day
const THEME_CSS = `.stw-logo-theme{background:url(${FILE.light}) center/contain no-repeat}`
  + `@media not print{:root[data-theme=dark] .stw-logo-theme{background-image:url(${FILE.dark})}}`;

export function StewardLogo({ on = "light", height = 22, className, style, alt = "Steward", ...rest }) {
  const size = { height, width: Math.round(height * RATIO), flexShrink: 0 };
  if (on === "theme") return <span role="img" aria-label={alt} {...rest} className={"stw-logo-theme" + (className ? " " + className : "")}
    style={{ display: "inline-block", verticalAlign: "middle", ...size, ...style }}><style>{THEME_CSS}</style></span>;
  return <img src={FILE[on]} alt={alt} width={size.width} height={size.height} decoding="async" {...rest} className={className}
    style={{ display: "inline-block", verticalAlign: "middle", ...size, ...style }} />;
}
