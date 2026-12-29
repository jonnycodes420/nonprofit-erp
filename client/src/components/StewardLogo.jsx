// LOGO-1 · THE STEWARD LOGO, and the only way a screen draws it. The files are the designer's own
// (client/public/brand/): never redrawn, stretched, recolored or typed in a font.
//   on="light"  ink, for cream and white grounds      on="dark"  cream, for ink, green and photos
//   house       the house alone, where the name won't fit
// `height` is in pixels; the width follows the file, so it can't be stretched. Leave clear space of
// about half the house around it. docs/decisions/design-system.md, "The logo".
const LOGO = 1018.3 / 256, HOUSE = 176.5 / 173.7;

export default function StewardLogo({ on = "light", house = false, height = 34, alt = "Steward", style, ...rest }) {
  const src = `/brand/steward-${house ? "house" : "logo"}${on === "dark" ? "-on-dark" : ""}.svg`;
  return <img src={src} alt={alt} width={Math.round(height * (house ? HOUSE : LOGO))} height={height} draggable={false}
    style={{ display: "block", width: "auto", height, flexShrink: 0, ...style }} {...rest} />;
}
