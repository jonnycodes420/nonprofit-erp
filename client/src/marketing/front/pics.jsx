// LANDING-6 · the front door's photographs. LANDING-8: each is now made from the photo's full
// Unsplash original (credited in assets/stock/LICENSES.md; "unsplash:<id>" names a photo used only
// on the website, with no stock copy), served from
// client/public/front/ as WebP at the widths below. The browser picks the smallest file that
// covers the slot at the screen's density, and no file is ever asked to fill a slot wider than
// itself: `w` is the widest file, and every slot draws at most the viewport's width.

// name: [stock source, widest width, height, the widths on disk]
export const PICS = {
  arttable: ["arts/art-table.jpg", 2800, 1869, [640, 1280, 1920, 2800]],
  barn: ["unsplash:M95Uk7q9848", 2800, 1867, [640, 1280, 1920, 2800]],
  chapel: ["faith/wooden-chapel.jpg", 2800, 1867, [640, 1280, 1920, 2800]],
  dawn: ["animals/horses-at-dawn.jpg", 2240, 2800, [640, 1280, 1920, 2240]],
  first: ["arts/first-painting.jpg", 2800, 1863, [640, 1280, 1920, 2800]],
  fog: ["unsplash:YJsw2TfZ_F4", 2800, 2100, [640, 1280, 1920, 2800]],
  glass: ["faith/stained-glass-light.jpg", 2800, 2103, [640, 1280, 1920, 2800]],
  meadow: ["animals/horses-meadow-mountains.jpg", 2400, 1600, [640, 1280, 1920, 2400]],
  outdoor: ["arts/painting-outdoors.jpg", 1867, 2800, [640, 1280, 1867]],
  paint: ["community/painting-together.jpg", 2800, 1867, [640, 1280, 1920, 2800]],
  ridge: ["unsplash:pL3g7s0n3JQ", 2400, 1800, [640, 1280, 1920, 2400]],
  service: ["faith/sunday-service.jpg", 2800, 1869, [640, 1280, 1920, 2800]],
  signin: ["community/volunteer-sign-in.jpg", 2800, 1575, [640, 1280, 1920, 2800]],
  sort: ["food/sorting-donations.jpg", 2800, 1867, [640, 1280, 1920, 2800]],
  swing: ["kids/rope-swing.jpg", 2800, 1867, [640, 1280, 1920, 2800]],
  valley: ["unsplash:AgNRgzIVo2I", 2800, 1865, [640, 1280, 1920, 2800]],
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
