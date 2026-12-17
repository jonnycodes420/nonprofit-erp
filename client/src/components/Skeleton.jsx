// FIX-21 · NEVER A WHITE SCREEN. While a screen's data or code is on its way,
// the screen's own shape is drawn at once in quiet blocks: a heading, tiles,
// rows. Nothing here imports the rest of the app (no shared.jsx), so the
// entry chunk can use it as the Suspense fallback without pulling the app in.
// The colours are the palette's own: cream ground, white cards, cream's shade.
const CREAM = "#f0ede6", SHADE = "#e8e4db", WHITE = "#ffffff", INK = "#0f1a12";
const PULSE = "@keyframes stwSkel{0%,100%{opacity:1}50%{opacity:.55}}@keyframes stwLate{to{visibility:visible}}";

// FIX-61: a page on its way says so in words, and after ten seconds says it is slow and offers a reload
// (a CSS delay, so nothing has to run for it to show).
function LoadingLine() {
  return (
    <div style={{ fontSize: 13, lineHeight: "18px", color: INK, marginBottom: 12 }}>
      Loading…{" "}
      <span data-testid="skeleton-slow" style={{ visibility: "hidden", animation: "stwLate 0s 10s forwards" }}>
        This is taking longer than usual. <button type="button" onClick={() => window.location.reload()}
          style={{ border: 0, background: "none", padding: 0, font: "inherit", color: "#0d5c3a", textDecoration: "underline", cursor: "pointer" }}>Reload the page</button>
      </span>
    </div>
  );
}

export function SkeletonBar({ width = "100%", height = 12, style }) {
  return <span aria-hidden="true" style={{ display: "block", width, height, borderRadius: 6, background: SHADE,
    animation: "stwSkel 1.4s ease-in-out infinite", ...style }} />;
}

const card = { background: WHITE, border: "1px solid " + SHADE, borderRadius: 12, padding: "16px 18px", boxSizing: "border-box" };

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
      <div style={{ height: 52, background: INK }} />
      {!narrow && <div style={{ position: "fixed", left: 0, top: 52, bottom: 0, width: 240, background: INK }} />}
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
