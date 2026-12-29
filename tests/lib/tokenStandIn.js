// Preload (node -r) for a suite's own server: a mailbox's token renewal goes to the stand-in at TOKEN_STAND_IN, never to
// Google or Microsoft. server/boot/helpers-7.js calls the provider's own token address, which has no setting of its own.
const real = globalThis.fetch;
globalThis.fetch = (u, o) => {
  const host = new URL(typeof u === "string" ? u : u.url || String(u)).hostname;
  return real(["oauth2.googleapis.com", "login.microsoftonline.com"].includes(host) ? process.env.TOKEN_STAND_IN + "/token" : u, o);
};
