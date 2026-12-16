// tests/lib/squareHostStub.js · loaded into a child server with --require (connect3Square.js §13). Every call the server
// makes to a Square host goes to the loopback stand-in instead, carrying the host it was meant for, so a test can see
// which Square a sign-in, a code swap and a refresh each chose. Nothing reaches Square.
const real = globalThis.fetch;
globalThis.fetch = (input, init = {}) => {
  const u = new URL(typeof input === "string" ? input : input.url || String(input));
  if (!/(^|\.)squareup(sandbox)?\.com$/.test(u.hostname)) return real(input, init);
  return real(process.env.SQUARE_STAND_IN + u.pathname + u.search, { ...init, headers: { ...(init.headers || {}), "x-square-host": u.hostname } });
};
