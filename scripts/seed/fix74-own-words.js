// scripts/seed/fix74-own-words.js · FIX-74 item 3. EVERY PERSON'S HISTORY IN THEIR OWN WORDS.
//
// The demo's three years of conversations (seed-demo.js, FIX-35) drew every
// call, meeting, email and note from a list of six to eight sentences, so
// searching "fund a student" on staging returned four people with the same
// lunch, and 151 people had the same voicemail. A real office's log is never
// the same line twice. Each sentence here is a template with the program it
// was about, a student's first name (made up), a relative of the donor's, or
// where they met; the seed hands out each finished sentence ONCE across the
// whole org, so no two people share a line and nobody hears the same one twice.
//
// A person keeps one relative across their own history (the niece in the call
// is the niece in the note), chosen by the same hash as everything else here.
// Deterministic: no Math.random, the same file every run.
"use strict";

const PROGRAM = [
  "the after-school studio", "the summer intensive", "Thursday mentoring", "the teen media lab",
  "the college-prep workshop", "the youth choir", "the robotics club", "the Saturday art class",
  "the paddling program", "the homework club", "the poetry circle", "the photography club",
];
const KIN = [
  "niece", "nephew", "grandson", "granddaughter", "neighbor's son", "neighbor's daughter",
  "godson", "goddaughter", "son", "daughter", "cousin's boy", "cousin's girl",
];
// Students the office writes about. First names only, made up for the demo.
const STUDENT = [
  "Mateo", "Aaliyah", "Jonah", "Priyanka", "Tobias", "Imani",
  "Rafael", "Sienna", "Kofi", "Lena", "Desmond", "Marisol",
];
const PLACE = [
  "the coffee shop on Front Street", "the harbor cafe", "their office downtown", "the diner on Elm Street",
  "the bakery near the studio", "the museum cafe", "their home", "the boathouse",
];

const SAID = {
  call: [
    "Called to say thank you. Their {kin} is in {program} this year and loves it.",
    "Left a voicemail thanking them for the gift. Mentioned {student} just started in {program}.",
    "Talked about {program}. Told them how much {student} has grown since joining.",
    "Quick call to confirm the gift should go to {program}. Their {kin} went through it years ago.",
    "Called about the showcase. They can't make it but asked for a photo of {student} from {program}.",
    "Called back about the year-end statement and sent a fresh copy. They asked how {student} is doing in {program}.",
    "Asked whether {program} still needs volunteers. Their {kin} might help too.",
    "Good call. Their {kin} still talks about {program}.",
    "Called to thank them and shared that {student} just finished a first season in {program}.",
    "Returned their call about matching gifts. They want the match to support {program}, where {student} started this year.",
    "Caught them before dinner. They asked whether {student} made it into {program}.",
    "Called to invite them to the open night for {program}. Their {kin} may come along.",
  ],
  meeting: [
    "Coffee at {place}. Wants to hear more about {program}.",
    "Toured {program} during a session. Met {student} and stayed an hour.",
    "Lunch at {place}. They would like to cover a full year for one student in {program}.",
    "Met at the showcase reception. Introduced them to {student}'s teacher from {program}.",
    "Visited them at home to drop off the annual report. Long talk about their {kin} and {program}.",
    "Met at {place} to go over what their gift paid for in {program} last year.",
  ],
  note: [
    "Prefers a phone call to email. Their {kin} is in {program}.",
    "Gives in December most years. Liked reading about {student} and {program} in the year-end letter.",
    "Spouse decides on gifts; include both names on mail. Their {kin} was in {program}.",
    "May give stock next year, for {program}. Met {student} at the showcase.",
    "Off the gala mailing but still wants the newsletter, mainly for news of {program} and {student}.",
    "Came to the open night for {program} with their {kin}. Both signed up for the newsletter.",
    "Employer matches 1:1. Asked that the match go to {program}, where their {kin} volunteers.",
    "Reply card came back with a note: keep it up, and say hello to {student} in {program}.",
  ],
  email: [
    "Sent the fall newsletter with a note at the top about {student} in {program}.",
    "Emailed photos from {program}, including one of {student}.",
    "Sent the scholarship outcomes letter. Added a line about {student}, who joined {program} on a scholarship.",
    "Replied about matching gifts at work and sent the form. They want it to go to {program}, where their {kin} is.",
    "Emailed the invitation to the open night for {program}. Their {kin} is welcome too.",
    "Sent an update on the new teaching artist in {program}, hired with last year's gifts. {student} is in the first class.",
    "Emailed a thank-you after the gala with the table photo and a note from {student} in {program}.",
    "Sent the impact report and invited them to tour {program} with their {kin}.",
    "Answered their question about the schedule for {program}, for their {kin}.",
    "Forwarded a thank-you note {student} wrote after a term in {program}.",
    "Sent the year-end receipt with a photo from {program} and a line from {student}.",
  ],
};

// Every finished sentence for one kind, in a fixed order that does not keep
// one template's sentences together (so a hashed start spreads across them).
function sentences(kind) {
  const out = [];
  SAID[kind].forEach((tpl, ti) => {
    const kinSlots = tpl.includes("{kin}") ? KIN : [null];
    const studentSlots = tpl.includes("{student}") ? STUDENT : [null];
    const placeSlots = tpl.includes("{place}") ? PLACE : [null];
    for (const program of PROGRAM) for (const kin of kinSlots) for (const student of studentSlots) for (const place of placeSlots) {
      const text = tpl.replace("{program}", program).replace("{kin}", kin).replace("{student}", student).replace("{place}", place);
      out.push({ text: text.charAt(0).toUpperCase() + text.slice(1), kin, key: (out.length * 7919 + ti) });
    }
  });
  return out.sort((a, b) => (a.key % 1009) - (b.key % 1009) || a.key - b.key);
}

// say(personId, kind, draw) → a sentence nobody else in the org has.
// `draw(id, salt)` is the seed's own 0..1 hash.
function makeTeller(draw) {
  const lists = {}, used = {};
  const kinOf = id => KIN[Math.floor(draw(id, "kin") * KIN.length)];
  return function say(personId, kind, k) {
    if (!SAID[kind]) return null;
    const list = lists[kind] || (lists[kind] = sentences(kind));
    const taken = used[kind] || (used[kind] = new Set());
    const kin = kinOf(personId);
    const start = Math.floor(draw(personId, `say:${kind}:${k}`) * list.length);
    let fallback = -1;
    for (let i = 0; i < list.length; i++) {
      const j = (start + i) % list.length;
      if (taken.has(j)) continue;
      if (list[j].kin && list[j].kin !== kin) { if (fallback < 0) fallback = j; continue; }
      taken.add(j); return list[j].text;
    }
    if (fallback >= 0) { taken.add(fallback); return list[fallback].text; }
    throw new Error(`[seed] FIX-74: every ${kind} sentence is used (${list.length}). Add a template to scripts/seed/fix74-own-words.js.`);
  };
}

// The check, against the DATABASE: no call, meeting or note a person in the
// office wrote is on two people. Steward's own log lines ("Journey started: …",
// written by a system: actor) say the same thing for everybody by design and are
// not counted. Returns the lines that fail.
async function checkOwnWords(q, orgId) {
  const rows = await q(
    `SELECT type, COUNT(DISTINCT donor_id)::int AS people, LEFT(note, 80) AS said
       FROM interactions
      WHERE org_id = $1 AND type IN ('call','meeting','note') AND donor_id IS NOT NULL AND COALESCE(btrim(note), '') <> ''
        AND COALESCE(created_by, '') NOT LIKE 'system:%'
      GROUP BY type, note HAVING COUNT(DISTINCT donor_id) > 1
      ORDER BY 2 DESC LIMIT 10`, [orgId]);
  return rows.map(r => `${r.people} people share the ${r.type} "${r.said}"`);
}

module.exports = { SAID, makeTeller, checkOwnWords, sentences };
