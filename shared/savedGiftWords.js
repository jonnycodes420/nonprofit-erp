// shared/savedGiftWords.js · FIX-103. WHAT STEWARD SAYS WHEN A GIFT IS SAVED, one function for every place that saves one.
//
// `saved` is what was saved: [{ giftIds: [ids], name, cents, was? }], one entry a save (a payment above a pledge that also records
// an extra gift is one entry with two ids). `letters` is what the server answered for those ids (GET /thank-yous/for-gifts),
// a Map giftId -> { state, draftId, covers, day, reason }, or null while nothing has answered: then only "Saved …" is said.
// `daysAgo` and `usd` are the caller's (the org's today, the app's money). Nothing here is guessed from the save.
//
// Returns { text, button: null | "letter" | "letters" | "gift", draftId, writing }.
import SUMS from "./numbers/chosenSums.js";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// "December 20", and with its year when the day is most of a year away (`away`, days from today either way).
export function dayName(day, away = 0) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(day || ""));
  return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}${Math.abs(away) > 300 ? `, ${m[1]}` : ""}` : "";
}

const WHY_NONE = { deceased: "Marked deceased, so no thank-you was written.", do_not_contact: "Marked do not contact, so no thank-you was written." };

// FIX-251: saved for somebody merged away while the form was open. `was` is the name the form had, `name` the record that was
// kept. Returns what follows "Saved $75" or "Note saved", and the sentence after it; two records of one name say so.
export function onKept({ name, was }) {
  return { on: ` on ${name}'s record`, then: was && was !== name ? ` ${was} was merged into it.` : " The two records were merged." };
}
// "Note saved." for a form that says only that, with the record it went on when that changed.
export function savedWords(what, savedOn, show = n => n) {
  if (!savedOn) return `${what}.`;
  const k = onKept({ name: show(savedOn.name), was: show(savedOn.was) });
  return `${what}${k.on}.${k.then}`;
}

function oneGift(s, letters, { daysAgo, usd }) {
  const kept = s.was === undefined ? null : onKept(s), then = kept ? kept.then : "";
  const said = `Saved ${usd(s.cents / 100)}${kept ? kept.on : ` from ${s.name}`}`;
  const got = letters ? s.giftIds.map(id => letters.get(id)).filter(Boolean) : [];
  if (!got.length) return { text: `${said}.${then}`, button: letters ? "gift" : null, draftId: null, writing: false };
  if (got.some(l => l.state === "writing")) return { text: `${said}.${then} The thank-you is being written.`, button: null, draftId: null, writing: true };
  const ready = got.find(l => l.state === "ready");
  if (ready) {
    const n = ready.covers, day = ready.day, away = day ? daysAgo(day) : null;
    const which = n < 2 || !day ? "" : away === 0 ? (n === 2 ? "both of today's gifts" : `all ${n} of today's gifts`)
      : `${n === 2 ? "both" : `all ${n}`} gifts from ${dayName(day, away)}`;
    return { text: `${said}.${then}${which ? ` One thank-you covers ${which}.` : ""}`, button: "letter", draftId: ready.draftId, writing: false };
  }
  const none = got.find(l => l.reason) || got[0];
  if (none.reason === "scheduled") return { text: `${said}, dated ${dayName(none.day, daysAgo(none.day))}.${then} The thank-you will be written that day.`, button: "gift", draftId: null, writing: false };
  return { text: `${said}.${then}${WHY_NONE[none.reason] ? ` ${WHY_NONE[none.reason]}` : ""}`, button: "gift", draftId: null, writing: false };
}

export function savedGiftWords(saved, letters, how) {
  if (saved.length === 1) return oneGift(saved[0], letters, how);
  const ids = saved.flatMap(s => s.giftIds), said = `Saved ${ids.length} gifts, ${how.usd(SUMS.sittingCents(saved) / 100)}.`;
  const got = letters ? ids.map(id => letters.get(id)).filter(Boolean) : [];
  if (got.some(l => l.state === "writing")) return { text: `${said} Their thank-yous are being written.`, button: null, draftId: null, writing: true };
  const ready = got.filter(l => l.state === "ready"), drafts = [...new Set(ready.map(l => l.draftId))];
  if (!drafts.length) return { text: said, button: null, draftId: null, writing: false };
  if (drafts.length === 1) return { text: `${said} 1 thank-you is ready.`, button: "letter", draftId: drafts[0], writing: false };
  return { text: `${said} ${ready.length === ids.length ? "Their" : drafts.length} thank-yous are ready.`, button: "letters", draftId: null, writing: false };
}
