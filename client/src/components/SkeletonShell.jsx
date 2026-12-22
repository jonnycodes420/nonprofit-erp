// main-fix (entry budget) · THE SKELETONS THE ENTRY DRAWS, AND WHAT THEY ARE MADE OF.
// main.jsx's Suspense fallbacks (the app shell and a public page) need these at once, so they ride in main-*.js, which every
// visitor loads and which is held to 32 KB gzipped (tests/page-budget.test.js). The skeletons only lazy screens use
// (SkeletonCards, SkeletonSection) stay in Skeleton.jsx, which re-exports these, so they leave the entry.
//
// FIX-21 · NEVER A WHITE SCREEN. While a screen's data or code is on its way,
// the screen's own shape is drawn at once in quiet blocks: a heading, tiles,
// rows. Nothing here imports the rest of the app (no shared.jsx), so the
// entry chunk can use it as the Suspense fallback without pulling the app in.
// The colours are the palette's own: cream ground, white cards, cream's shade. Written as theme/tokens.js
// writes them (tests/palette.test.js holds them equal), so a dark app's first frame is dark (APPEAR-1).
export const CREAM = "var(--t-bg,#f0ede6)", SHADE = "var(--t-skeleton,#e8e4db)", WHITE = "var(--t-white,#ffffff)", INK = "var(--t-ink,#0f1a12)";
const SHELL = "var(--t-shell,#0f1a12)";
export const PULSE = "@keyframes stwSkel{0%,100%{opacity:1}50%{opacity:.55}}@keyframes stwLate{to{visibility:visible}}";

// FIX-61: a page on its way says so in words, and after ten seconds says it is slow and offers a reload
// (a CSS delay, so nothing has to run for it to show).
function LoadingLine() {
  return (
    <div style={{ fontSize: 13, lineHeight: "18px", color: INK, marginBottom: 12 }}>
      Loading…{" "}
      <span data-testid="skeleton-slow" style={{ visibility: "hidden", animation: "stwLate 0s 10s forwards" }}>
        This is taking longer than usual. <button type="button" onClick={() => window.location.reload()}
          style={{ border: 0, background: "none", padding: 0, font: "inherit", color: "var(--t-greentext,#0d5c3a)", textDecoration: "underline", cursor: "pointer" }}>Reload the page</button>
      </span>
    </div>
  );
}

export function SkeletonBar({ width = "100%", height = 12, style }) {
  return <span aria-hidden="true" style={{ display: "block", width, height, borderRadius: 6, background: SHADE,
    animation: "stwSkel 1.4s ease-in-out infinite", ...style }} />;
}

export const card = { background: WHITE, border: "1px solid " + SHADE, borderRadius: 12, padding: "16px 18px", boxSizing: "border-box" };

// A record page: heading, a row of figure tiles, a chart, then rows.
export function SkeletonPage({ tiles = 5, rows = 8, label = "Loading" }) {
  return (
    <div role="status" aria-label={label} data-testid="skeleton">
      <style>{PULSE}</style>
      <SkeletonBar width={260} height={26} style={{ marginBottom: 10 }} />
      <LoadingLine />
      {tiles > 0 && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, marginBottom: 16 }}>
          {Array.from({ length: tiles }, (_, i) => (
            <div key={i} style={{ ...card, display: "flex", flexDirection: "column", gap: 10 }}>
              <SkeletonBar width="60%" height={10} />
              <SkeletonBar width="45%" height={20} />
            </div>
          ))}
        </div>
      )}
      <div style={{ ...card, marginBottom: 16, height: 150 }}>
        <SkeletonBar width={140} height={10} style={{ marginBottom: 14 }} />
        <SkeletonBar height={90} style={{ borderRadius: 8 }} />
      </div>
      <div style={card}>
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} style={{ display: "flex", gap: 12, alignItems: "center", padding: "10px 0", borderTop: i ? "1px solid " + SHADE : "none" }}>
            <SkeletonBar width="35%" />
            <SkeletonBar width="12%" style={{ marginLeft: "auto" }} />
          </div>
        ))}
      </div>
    </div>
  );
}

// The whole signed-in app while its code loads: the top bar, the ink rail
// and a page, so a click into the app never shows a blank screen.
export function SkeletonAppShell() {
  const narrow = typeof window !== "undefined" && window.innerWidth < 768;
  return (
    <div style={{ minHeight: "100vh", background: CREAM }} role="status" aria-label="Loading Steward" data-testid="skeleton-shell">
      <style>{PULSE}</style>
      <div style={{ height: 52, background: SHELL }} />
      {!narrow && <div style={{ position: "fixed", left: 0, top: 52, bottom: 0, width: 240, background: SHELL }} />}
      <div style={{ marginLeft: narrow ? 0 : 240, padding: "20px 32px 28px" }}>
        <SkeletonPage />
      </div>
    </div>
  );
}

// A public page while its code loads: the cream ground and one card's shape.
export function SkeletonPublic() {
  return (
    <div style={{ minHeight: "100vh", background: CREAM, display: "flex", justifyContent: "center", padding: "64px 16px", boxSizing: "border-box" }}
      role="status" aria-label="Loading" data-testid="skeleton-public">
      <style>{PULSE}</style>
      <div style={{ ...card, width: "100%", maxWidth: 560, height: "fit-content", display: "flex", flexDirection: "column", gap: 12 }}>
        <SkeletonBar width="50%" height={22} />
        <SkeletonBar />
        <SkeletonBar width="80%" />
        <SkeletonBar width="65%" />
      </div>
    </div>
  );
}
