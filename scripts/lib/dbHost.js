// The one thing a script may print about a database: its host. Never the address, not even with the password starred out:
// a pattern that hides ":…@" misses a password holding "/" or ":", and a refusal is exactly when the address is a live one.
function dbHost(url) {
  if (!url) return "unset";
  try { return new URL(url).hostname || "no host"; } catch { return "an address that cannot be read"; }
}
module.exports = { dbHost };
