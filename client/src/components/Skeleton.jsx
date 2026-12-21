// FIX-21 · NEVER A WHITE SCREEN. While a screen's data or code is on its way,
// the screen's own shape is drawn at once in quiet blocks: a heading, tiles,
// rows. Nothing here imports the rest of the app (no shared.jsx), so the
// entry chunk can use it as the Suspense fallback without pulling the app in.
// The colours are the palette's own: cream ground, white cards, cream's shade.
import { INK, PULSE, card, SkeletonBar } from "./SkeletonShell";
export { SkeletonBar, SkeletonPage, SkeletonAppShell, SkeletonPublic } from "./SkeletonShell";   // main-fix: the entry's skeletons live there

// A list of cards (the Groups list while it loads).
export function SkeletonCards({ count = 6, label = "Loading" }) {
  return (
    <div role="status" aria-label={label} data-testid="skeleton"
      style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 12 }}>
      <style>{PULSE}</style>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} style={{ ...card, display: "flex", flexDirection: "column", gap: 10 }}>
          <SkeletonBar width="55%" height={16} />
          <SkeletonBar width="90%" />
          <SkeletonBar width="30%" />
        </div>
      ))}
    </div>
  );
}

// POLISH-11 item 6 (W-1121-Atlas-10): a Settings section while its data is on its way: its heading
// and the shape of its fields at once, never a blank card with a spinner.
export function SkeletonSection({ title, fields = 5, label = "Loading" }) {
  return (
    <div role="status" aria-label={label} data-testid="skeleton-section" style={{ ...card, display: "flex", flexDirection: "column", gap: 14 }}>
      <style>{PULSE}</style>
      {title ? <div style={{ fontSize: 15, fontWeight: 700, color: INK }}>{title}</div> : <SkeletonBar width={200} height={18} />}
      {Array.from({ length: fields }, (_, i) => (
        <div key={i} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <SkeletonBar width={i % 2 ? "22%" : "30%"} height={10} />
          <SkeletonBar width={i % 3 === 2 ? "60%" : "100%"} height={34} />
        </div>
      ))}
    </div>
  );
}
