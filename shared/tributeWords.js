// shared/tributeWords.js · SAFE-2 item 2. A TRIBUTE IS SAID ONE WAY, WHEREVER IT SHOWS.
//
// "In honor of Cornelius Ambersmith" on the gift row, the giver's timeline and the
// edit's "Gift edited" line; "Gifts in their honor" on the honoree's own profile.
// Pure: the server loads it with import(), the client imports it.

export const TRIBUTE_LEAD = { honor: "In honor of", memory: "In memory of" };

// FIX-92 item 6: "memory", "honor" or null, however the type was stored. An import wrote "memorial" while every screen and
// letter asked for "memory": the gift's row said nothing, and a letter thanked a family for a gift "in honor of" the dead.
export function tributeKind(type) {
  const t = String(type || "").trim().toLowerCase();
  return /memor|^imo$/.test(t) ? "memory" : /hono/.test(t) ? "honor" : null;
}

// "In honor of Cornelius Ambersmith", or "" when the gift is not a tribute.
export function tributeLine(type, name) {
  const lead = TRIBUTE_LEAD[tributeKind(type)];
  const who = String(name || "").trim();
  return lead && who ? `${lead} ${who}` : "";
}

// The honoree's own line for one gift: "Jo Smith gave $60 in their honor" /
// "… in their memory". `money` is the amount already in words.
export function honoreeLine(type, giverName, money) {
  const word = tributeKind(type) === "memory" ? "in their memory" : "in their honor";
  return `${String(giverName || "Someone").trim()} gave ${money} ${word}`;
}

// FIX-232: the same line when the account reading it isn't shown who gave: no name and no amount.
export const honoreeQuiet = type => `A gift was given ${tributeKind(type) === "memory" ? "in their memory" : "in their honor"}.`;

// What an edit did to a tribute, in one sentence, or "" when nothing changed.
// before / after: { type, name, tell } (tell = who to tell, or "").
export function tributeChange(before, after) {
  const b = before || {}, a = after || {};
  const was = tributeLine(b.type, b.name), now = tributeLine(a.type, a.name);
  const parts = [];
  if (was && !now) parts.push(`Tribute removed (it was ${was.charAt(0).toLowerCase() + was.slice(1)})`);
  else if (!was && now) parts.push(`Tribute added: ${now}`);
  else if (was !== now) parts.push(`Tribute changed to ${now}`);
  const tb = String(b.tell || "").trim(), ta = String(a.tell || "").trim();
  if (now && tb !== ta) parts.push(ta ? `Tell: ${ta}` : "No one to tell now");
  return parts.join(". ");
}
