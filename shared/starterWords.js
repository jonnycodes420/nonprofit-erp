// shared/starterWords.js · FIX-69 item 3. A NEW PAGE STARTS WITH FINISHED WORDS, WRITTEN FOR THE ORG.
//
// A new giving, membership or volunteer page used to open with grey prompts
// ("A sentence or two about why this matters"). It now opens with words a
// director could publish as they are: written around the organization's own
// name, its mission's first sentence when it has one, and its focus (the kind
// of work it does). The words state no fact Steward can't show: no numbers, no
// people, no promises. They are words, and she can change every one.
//
// Read by server/give/pages.js when a page is made. Pure: no database, no DOM.

const clean = s => String(s == null ? "" : s).replace(/\s+/g, " ").trim();
const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : s);

// The mission's first sentence, ended with a stop; "" when there is no mission.
export function missionSentence(mission) {
  const t = clean(mission);
  if (!t) return "";
  const m = t.match(/^.{12,240}?[.!?](?=\s|$)/);
  const s = (m ? m[0] : t.slice(0, 240)).trim();
  return /[.!?]$/.test(s) ? s : s + ".";
}

// org: { name, mission, focus_area }
export function orgVoice(org) {
  const o = org || {};
  const name = clean(o.name) || "our organization";
  const focus = clean(o.focus_area || o.focus).toLowerCase().replace(/[.]+$/, "").slice(0, 60);
  const mission = missionSentence(o.mission);
  const why = mission || `${name} does its ${focus ? focus + " " : ""}work because neighbors like you make it possible.`;
  return { name, focus, mission, why };
}

// The words a new page starts with, by kind: a giving page's story and look
// words; a membership or volunteer page's line under its headline.
export function pageStarterWords(kind, org) {
  const v = orgVoice(org);
  if (kind === "membership") return { lede: `Members keep ${v.name} going all year. Choose the level that fits you.` };
  if (kind === "volunteer") return { lede: `${v.name} runs on people who give their time. Pick a shift that suits you, and bring a friend.` };
  return {
    story: `${v.why} A gift today keeps that work going.`,
    lookWords: {
      formTitle: "Make your gift today",
      portraitEyebrow: v.focus ? cap(v.focus) : "Where it goes",
      portraitTitle: "Who your gift reaches",
      portraitText: `Every gift to ${v.name} goes to the work${v.focus ? " of " + v.focus : ""} and the people it reaches.`,
      tilesIntro: `What a gift to ${v.name} makes possible.`,
    },
  };
}
