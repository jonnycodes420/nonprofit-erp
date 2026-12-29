// client/src/lib/disconnect.js · FIX-109. WHAT DISCONNECT DOES ON A CONNECTION CARD, AND WHAT IT SAYS AFTERWARDS.
//
// `d` is the card's shape.disconnect: { title, keeps, calls } or { title, keeps, method, path }. A card that stands for a
// list (API keys, webhook addresses, Zapier) also has `now` = { path, of(answer), what }: where the list is read, and what
// Disconnect would be for it, null when it is empty. A Zap turned on or off elsewhere changes that list while the page is
// open, so it is read before the question, so the question counts what is really there, and read again afterwards:
// "Disconnected" is said only when that reading shows none. One added in between was never named to her, so it is left and said.
//
// Returns the sentence she reads, or null when she kept it. A refusal is thrown to the caller.
export async function disconnect(d, { call, ask }) {
  const look = async () => d.now.of(await call(d.now.path));
  const it = d.now ? await look() : d;
  if (!it) return `Disconnected. ${d.keeps}`;   // all of it went since the page loaded
  if (!(await ask({ title: it.title, body: it.keeps, yes: "Disconnect", no: "Keep it" }))) return null;
  let last = null;
  for (const c of it.calls || [it]) {
    try { last = await call(c.path, { method: c.method, ...(c.body || c.method === "POST" ? { body: JSON.stringify(c.body || {}) } : {}) }); }
    catch (e) { if (!(d.now && e && e.status === 404)) throw e; }   // gone already; the reading below decides what is said
  }
  if (d.now) {
    let left;
    try { left = await look(); } catch { return "Steward couldn't check that everything is disconnected. Look at this card again in a minute."; }
    if (left) {
      const n = left.calls.length;
      return `${n.toLocaleString("en-US")} ${n === 1 ? `${d.now.what[0]} is` : `${d.now.what[1]} are`} still connected. Press Disconnect again to remove ${n === 1 ? "it" : "them"}.`;
    }
  }
  return (last && last.sentence) || `Disconnected. ${it.keeps}`;
}
