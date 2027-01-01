// Shared design tokens + formatting for the app's fully public, unauthenticated
// pages (Donate.jsx, ManageFundraiser.jsx) — these render outside the
// authenticated app shell, so they don't use client/src/components/shared.jsx's
// `T` (a different, admin-app-specific palette). Factored out here once
// ManageFundraiser.jsx needed the exact same tokens Donate.jsx already had
// locally, rather than letting a second hand-copied `T` object drift from
// the first (see the ShareBlocks.jsx comment for how that already happened
// once with the admin app's tokens).
export const T = {
  bg: "#f0ede6", bg2: "#e8e4db", bg3: "#e8e2d9",
  white: "#faf8f4", ink: "#1a1a1a", ink2: "#2a2a2a", ink3: "#6b6b6b",
  // Note: the off-brand Tailwind emerald was removed (FIX 2026-07-30). Public
  // pages use the brand forest green (greenDk) + gold; nothing here referenced
  // the old emerald token.
  greenDk: "#1a6b4a", gold: "#c9a84c",

  edge: "#857c6b", brassText: "#6f5717",   // FIX-298: where a box begins, and a refusal that can be read

  // FIX-2 C — the giving pages' inline colours, named here once.
  terra100: "#f6e3dd",
  terra200: "#eac6b8",
  terra700: "#8a3a24",
  pureWhite: "#ffffff",
};

export function fmtMoney(n) {
  return "$" + Math.round(n || 0).toLocaleString();
}

// A public form's text box (Donate.jsx and GiveOther.jsx).
export const baseInp = {
  width: "100%", boxSizing: "border-box",
  background: T.bg, border: "1px solid " + T.edge,
  borderRadius: 10, padding: "11px 14px",
  color: T.ink, fontSize: 14, fontFamily: "inherit",
};
