// BUILD-51 — theme images arrive from the API as content-addressed URL PATHS
// (/portal-assets/<id>) instead of inline base64 (see assetStore.js). In
// production those paths are same-origin: the vercel.json /portal-assets
// proxy forwards to the backend and the immutable cache headers make them
// CDN-cacheable. Locally (capture stack, vite dev) the path is resolved
// against the API origin. Legacy data: URIs (unmigrated orgs) and absolute
// URLs pass through untouched, so both generations render.
// FIX-68 item 5: `w` asks for the picture at about the width it is shown (double it for a sharp screen);
// the server answers with the next size up (give/portalSettings.js). Only a stored asset has sizes.
export function resolveAssetUrl(v, w) {
  if (!v || typeof v !== "string") return v || null;
  if (!v.startsWith("/portal-assets/")) return v;
  if (w && !v.includes("?")) v += "?w=" + w;
  // BUILD-59 — VITE_ASSET_ORIGIN is the local-capture override: a `vite build`
  // is PROD to Vite but the scratch preview server has no /portal-assets proxy,
  // so the capture recipe points assets at the API origin. Unset in real prod
  // (same-origin path via the vercel.json proxy) — behavior there is unchanged.
  if (import.meta.env.VITE_ASSET_ORIGIN) return import.meta.env.VITE_ASSET_ORIGIN + v;
  if (import.meta.env.PROD) return v;
  return (import.meta.env.VITE_API_URL || "http://localhost:5601") + v;
}
