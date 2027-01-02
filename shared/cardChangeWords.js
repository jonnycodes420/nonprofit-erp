// shared/cardChangeWords.js · FIX-235. What a donor reads after changing the card on a gift, by how the gift stands
// (server/give/cardChange.js). `{org}` is the organization's name, which each page writes in its own way. One place, so the giving
// page and the donor's own page can't say two things.
export const CARD_CHANGE_WORDS = {
  running: ["Card updated, thank you!", "Your recurring gift to {org} will continue as scheduled. We're grateful for your ongoing support."],
  late: ["Card updated, thank you!", "The {late} that didn't go through is being tried again on your new card. Your next gifts to {org} will continue as scheduled."],
  paused: ["Card updated, thank you!", "Your gift to {org} is still paused. Nothing is charged while it is paused."],
  stopped: ["This gift has stopped", "Your gift to {org} has stopped, so it won't be charged again."],
  saving: ["Thank you", "Your new card is being saved."],
};
export function cardChangeWords(answer) {
  const a = answer || {}, is = a.is === "late" && !a.late ? "saving" : a.is;
  const [heading, words] = Object.hasOwn(CARD_CHANGE_WORDS, is) ? CARD_CHANGE_WORDS[is] : CARD_CHANGE_WORDS.saving;
  return { heading, words: words.replace("{late}", a.late || "") };
}
