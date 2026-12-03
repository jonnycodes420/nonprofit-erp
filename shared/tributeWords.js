// shared/tributeWords.js · SAFE-2 item 2. A TRIBUTE IS SAID ONE WAY, WHEREVER IT SHOWS.
//
// "In honor of Cornelius Ambersmith" on the gift row, the giver's timeline and the
// edit's "Gift edited" line; "Gifts in their honor" on the honoree's own profile.
// Pure: the server loads it with import(), the client imports it.

export const TRIBUTE_LEAD = { honor: "In honor of", memory: "In memory of" };

// "In honor of Cornelius Ambersmith", or "" when the gift is not a tribute.
export function tributeLine(type, name) {
  const lead = TRIBUTE_LEAD[String(type || "").toLowerCase()];
  const who = String(name || "").trim();
  return lead && who ? `${lead} ${who}` : "";
}

// The honoree's own line for one gift: "Jo Smith gave $60 in their honor" /
// "… in their memory". `money` is the amount already in words.
export function honoreeLine(type, giverName, money) {
  const word = String(type || "").toLowerCase() === "memory" ? "in their memory" : "in their honor";
  return `${String(giverName || "Someone").trim()} gave ${money} ${word}`;
}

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
