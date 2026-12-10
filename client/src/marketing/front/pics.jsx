// LANDING-6 · the front door's photographs. Each is a 2x crop Jonathan approved of a photo in
// assets/stock/ (Unsplash License, credited in assets/stock/LICENSES.md), served from
// client/public/front/ as WebP at the widths below. The browser picks the smallest file that
// covers the slot at the screen's density, and no file is ever asked to fill a slot wider than
// itself: `w` is the widest file, and every slot draws at most the viewport's width.

// name: [stock source, widest width, height, the widths on disk]
export const PICS = {
  arttable: ["arts/art-table.jpg", 2800, 1868, [640, 1280, 1920, 2800]],
  chapel: ["faith/wooden-chapel.jpg", 2800, 1866, [640, 1280, 1920, 2800]],
  dawn: ["animals/horses-at-dawn.jpg", 2240, 2800, [640, 1280, 1920, 2240]],
  first: ["arts/first-painting.jpg", 2800, 1864, [640, 1280, 1920, 2800]],
  glass: ["faith/stained-glass-light.jpg", 2800, 2102, [640, 1280, 1920, 2800]],
  meadow: ["animals/horses-meadow-mountains.jpg", 2800, 1866, [640, 1280, 1920, 2800]],
  outdoor: ["arts/painting-outdoors.jpg", 1866, 2800, [640, 1280, 1866]],
  paint: ["community/painting-together.jpg", 2800, 1866, [640, 1280, 1920, 2800]],
  service: ["faith/sunday-service.jpg", 2800, 1868, [640, 1280, 1920, 2800]],
  signin: ["community/volunteer-sign-in.jpg", 2800, 1574, [640, 1280, 1920, 2800]],
  sort: ["food/sorting-donations.jpg", 2800, 1866, [640, 1280, 1920, 2800]],
  swing: ["kids/rope-swing.jpg", 2800, 1866, [640, 1280, 1920, 2800]],
};

export const picSrc = (k, w) => `/front/${k}-${w}.webp`;
export const picSet = k => PICS[k][3].map(w => `${picSrc(k, w)} ${w}w`).join(", ");

// One photograph. `sizes` says how wide the slot is drawn (full-bleed by default).
export function Pic({ k, alt = "", sizes = "100vw", eager, className, style, ...rest }) {
  const p = PICS[k];
  if (!p) throw new Error("front: no photo named " + k);
  return <img src={picSrc(k, p[3][1] || p[3][0])} srcSet={picSet(k)} sizes={sizes} alt={alt} width={p[1]} height={p[2]}
    loading={eager ? "eager" : "lazy"} decoding="async" {...(eager ? { fetchpriority: "high" } : {})} className={className} style={style} {...rest} />;
}
