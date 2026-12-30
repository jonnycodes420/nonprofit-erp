// publicUrl.js — the ONE resolver for the canonical public app URL.
//
// Every user-facing link the server ever emits — password-reset and invite
// emails, receipts, campaign/sequence/workflow mail, unsubscribe links, the
// recurring card-update link, Stripe redirect/return URLs, giving-page share
// links — derives its base from publicAppUrl(). A donor reading a reset link
// on a random vercel.app subdomain (or the raw railway.app API host) will,
// correctly, smell phishing — so a FRONTEND_URL value pointing at a
// deployment host is REJECTED and the canonical domain used instead. The
// /unsubscribe and /recurring/update-card backend routes are reachable on the
// canonical domain via the proxy rewrites in vercel.json (root), which is what
// lets those two donor-visible links carry our own address too.
//
// Env source: FRONTEND_URL (the pre-existing var — deliberately not a second
// one), with CORS_ORIGIN's first origin as the local-dev fallback (the scratch
// screenshot stack boots with CORS_ORIGIN=http://localhost:4173 and no
// FRONTEND_URL). http:// is upgraded to https:// except for localhost.
// Pure + JSX/Express-free so tests can assert every branch directly.

const CANONICAL_APP_URL = "https://www.stewardgives.com";
// DOMAIN-1: Steward's first address. It keeps serving every link already sent, but no new link carries it: a FRONTEND_URL
// that still names it is read as the address above, so the move ships (and rolls back) with the code, not with a setting.
const FORMER_HOSTS = new Set(["stewardapp.dev", "www.stewardapp.dev"]);

// Hosts that must never appear in a user-facing link: platform deployment
// domains. localhost is allowed only when it came from an explicit env value
// (local dev) — never as a default.
const DEPLOYMENT_HOST_RE = /(^|\.)(vercel\.app|railway\.app|up\.railway\.app)(:\d+)?$/i;

function hostOf(url) {
  try { return new URL(url).hostname; } catch { return null; }
}

// → { url, fromEnv, rejected } — `url` never has a trailing slash;
// `rejected` carries the offending env value when one was refused.
function resolvePublicAppUrl(env = process.env) {
  const candidates = [
    env.FRONTEND_URL,
    (env.CORS_ORIGIN || "").split(",")[0],
  ];
  for (const raw of candidates) {
    let v = (raw || "").trim().replace(/\/+$/, "");
    if (!v) continue;
    if (!/^https?:\/\//i.test(v)) v = "https://" + v;
    const host = hostOf(v);
    if (!host) return { url: CANONICAL_APP_URL, fromEnv: false, rejected: raw.trim() };
    if (FORMER_HOSTS.has(host.toLowerCase())) return { url: CANONICAL_APP_URL, fromEnv: true, rejected: null };
    if (DEPLOYMENT_HOST_RE.test(host)) return { url: CANONICAL_APP_URL, fromEnv: false, rejected: raw.trim() };
    const isLocal = host === "localhost" || host === "127.0.0.1";
    if (!isLocal) v = v.replace(/^http:\/\//i, "https://");
    return { url: v, fromEnv: true, rejected: null };
  }
  return { url: CANONICAL_APP_URL, fromEnv: false, rejected: null };
}

// The convenience the link builders call. Resolved per call (not cached) so a
// test can flip env; the cost is a couple of string ops.
function publicAppUrl() {
  return resolvePublicAppUrl().url;
}

// FIX-33 · WHERE A PROVIDER'S REDIRECT IS FORWARDED. The API's callback
// routes forward to the app, where the person is signed in. They used to read
// APP_URL, and prod's APP_URL was the Railway API host itself, so
// /gmail/callback forwarded to the API's own /oauth/google/callback, which
// forwarded to itself until Safari stopped with "Too many redirects". The app
// origin now comes from the one resolver every email link uses, which refuses
// a deployment host, so the forward can never point back at the API.
function oauthLandingUrl(providerKey, query = {}, env = process.env) {
  const qs = new URLSearchParams(query || {}).toString();
  return `${resolvePublicAppUrl(env).url}/oauth/${encodeURIComponent(providerKey)}/callback${qs ? "?" + qs : ""}`;
}

// THREAD-4 · THIS SERVER'S OWN PUBLIC ADDRESS, for what only the API serves and a mail app must fetch from outside (the
// morning email's landscape photo, GET /landscapes/:id). PUBLIC_API_URL when it is set; else the domain Railway gives
// the service (RAILWAY_PUBLIC_DOMAIN, set by Railway on every deploy); else this machine's own port (local and the
// battery). Never used for a link a person clicks: those are publicAppUrl's.
function publicApiUrl(env = process.env) {
  const set = String(env.PUBLIC_API_URL || "").trim().replace(/\/+$/, "");
  if (set) return /^https?:\/\//i.test(set) ? set : "https://" + set;
  const rail = String(env.RAILWAY_PUBLIC_DOMAIN || "").trim().replace(/\/+$/, "");
  if (rail) return "https://" + rail.replace(/^https?:\/\//i, "");
  return `http://localhost:${env.PORT || 3001}`;
}

module.exports = { CANONICAL_APP_URL, FORMER_HOSTS, resolvePublicAppUrl, publicAppUrl, publicApiUrl, oauthLandingUrl };
