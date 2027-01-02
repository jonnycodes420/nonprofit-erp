// server/outreach/whoGetsIt.js · FIX-154 item 4. WHO GETS IT, AS THE BOX BEFORE A SEND SAYS IT.
//
// The box before Send names the people and the number of emails, for the email as it is saved. Both are the send's own
// (campaignAudience and toSend), never a second count. The press then carries what the box said, and the send compares
// it with the very list it is about to mail: if who it goes to or how many has changed since, nothing goes and she is
// asked again (POST /campaigns/:id/send, `expect`). Reading only.
"use strict";
const crypto = require("crypto");
const { audienceOf, plain } = require("./campaignYes");

const parsed = v => { if (typeof v !== "string") return v || {}; return JSON.parse(v || "{}"); };

// The people a campaign is for, as a box names them. A group carries the name it has today, or none when it isn't here any more.
async function namedSegment(campaign, orgId) {
  const raw = parsed(campaign.segment);
  const isGroup = raw.audienceId && (raw.mode === "audience" || raw.mode === "group");   // "group" is a report's old mailing draft
  return isGroup ? { mode: "audience", audienceId: raw.audienceId, audienceName: await require("../groups/groups").nameOf(orgId, raw.audienceId) } : raw;
}

// { count, who, mark, segment }. `mark` stands for what the group says all the way down (campaignPeople.js, FIX-181), so one
// person swapped for another is not the same. `who` stands for the choice of people by its meaning, so the same choice saved again is the
// same. `segment` is what the box names.
async function whoGetsIt(campaign, orgId, aud, said) {
  return {
    count: await require("./onePerAddress").toSend(campaign.id, aud),
    who: crypto.createHash("sha256").update(JSON.stringify(plain(audienceOf(campaign.segment)))).digest("hex").slice(0, 24),
    ...(said ? { mark: require("./campaignPeople").markOf(said) } : {}),   // FIX-201: none for the rest of an email: its people are kept
    segment: await namedSegment(campaign, orgId),
  };
}

// Is what the box said still so? A press that says nothing (another caller, an older page) is let through as before.
const stillSo = (expect, now) => expect == null || (typeof expect === "object" && expect.who === now.who && expect.count === now.count && (!expect.mark || expect.mark === now.mark));

module.exports = { whoGetsIt, namedSegment, stillSo };
