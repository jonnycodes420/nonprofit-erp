// shared/aiDisclosure.js · HONEST-13 item 6. WHAT STEWARD SENDS TO AN AI PROVIDER, ON THE PRIVACY TAB.
//
// Fleet: Settings > Privacy never named Atlas, or said what it sends or how to stop it. These lines are written from
// the calls themselves (server/ai/aiClient.js is the one door, and each caller of anthropicFor and the transcriber is
// behind one of them), and they agree with shared/subprocessors.js, the public list. A new kind of data sent to a
// model adds its line here in the same commit. Pure data: the screen and the test read it.
export const PROVIDER = "Anthropic";

// `looks`: the organization has Atlas looking things up (GET /org/ai-status atlasLooksUp, server/atlas/agent).
export function aiSent(name = "Atlas", { looks = false } = {}) {
  return [
    `What you type or say to ${name}, and what you ask in Ask Steward.`,
    "The words you write under \"What do you want to see?\" on Reports, when Steward can't read all of them itself, with the names of your filters. No records and no numbers go with them.",
    "The records a draft, brief, score or summary is about: for example a person's name, gifts, notes and next steps, your totals for a board summary, or the grant library pieces you choose.",
    "Photos and scans of checks, forms and letters you give Steward to read.",
    "The text of new email to or from people on file, while the setting above is on, to find health details and hold them back.",
    "The written copy of a voice memo. The recording goes to OpenAI, which turns it into text and gets nothing else.",
    ...(looks ? [`The records ${name} reads to answer a question: for example the names, gifts, contact dates, phone numbers and notes of the people who match. ${PROVIDER} keeps them no longer than its API's own retention period, and Steward stores only the answer.`] : []),
  ];
}

export const aiIntro = (name = "Atlas") =>
  `${name} is Steward's assistant. To read what you ask and to write drafts, ${name} and Steward's other AI features send the part each one needs to ${PROVIDER}, an AI company:`;

// Where the org's one switch stands. `configured`: this Steward has an AI key at all (GET /org/ai-status).
export function aiStateWords({ configured, enabled }, { name = "Atlas", isAdmin = false } = {}) {
  if (!configured) return { state: "none", text: `AI isn't set up on this Steward, so nothing is sent to ${PROVIDER} and there is no switch to turn off. ${name} answers from Steward's own counts.`, link: "" };
  if (!enabled) return { state: "off", text: `AI is off for your organization, so none of this is sent. ${name} still answers from Steward's own counts.`, link: isAdmin ? "Change it in Your Data" : "See the AI setting in Your Data" };
  return { state: "on", text: `AI is on for your organization. One switch turns it off for ${name} and every other AI feature, and then none of this is sent.${isAdmin ? "" : " An admin can turn it off."}`,
    link: isAdmin ? "Turn it off in Your Data" : "See the AI setting in Your Data" };
}
