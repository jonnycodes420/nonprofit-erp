// server/outreach/surveyAsks.js · FIX-311. A SURVEY ASKS EACH PERSON ONCE.
//
//   stillToAsk   who on a survey's list may be given a draft, and why each of the others is left out
//   sentence     what the press of "Send this survey" says, from those counts
//   notSent      a waiting draft that must not go: its survey is closed, or that person answered it or was sent it already
//
// Who was asked is read from milestone_drafts (`survey:<id>`), in any state. Who answered is read from survey_responses, and
// only for a named survey: an anonymous answer names nobody, so it is never looked at here, and no count is worked out from one.
"use strict";
const { query } = require("../db/query");
const KEY = "survey:", MOST = 200;
const keyOf = id => KEY + id;
const surveyOf = draft => { const k = String(draft.milestone_key || ""); return k.startsWith(KEY) ? k.slice(KEY.length) : null; };

// The named answers of these surveys: who(survey, person, email) says whether that person gave one. Somebody who answered before
// they were on file left their address and no person, so the address is asked too. An anonymous survey's answers are never read.
async function answersOf(orgId, surveys) {
  const rows = await query(`SELECT DISTINCT r.survey_id, r.donor_id, CASE WHEN r.donor_id IS NULL THEN LOWER(TRIM(r.respondent_email)) END AS email
     FROM survey_responses r JOIN surveys s ON s.id = r.survey_id AND s.mode = 'named' WHERE r.org_id=? AND r.survey_id = ANY(?::text[])`, [orgId, surveys]);
  const by = new Set(rows.map(r => (r.donor_id ? `${r.survey_id}\nid\n${r.donor_id}` : `${r.survey_id}\nmail\n${r.email}`)));
  return (survey, person, email) => by.has(`${survey}\nid\n${person}`) || (!!email && by.has(`${survey}\nmail\n${String(email).trim().toLowerCase()}`));
}

// Call it with the survey's lock held until the drafts are written. `drafts`: every draft of this survey, { donor_id, status }. `mayMail(people)` is donorMailDecisions, asked as a milestone.
async function stillToAsk(survey, drafts, people, mayMail) {
  const had = new Map();   // the state that counts when somebody has two: waiting, then sent, then dismissed
  const rank = s => (s === "pending_review" ? 0 : s === "sent" ? 1 : 2);
  for (const d of drafts)
    if (!had.has(d.donor_id) || rank(d.status) < rank(had.get(d.donor_id))) had.set(d.donor_id, d.status);
  const answered = await answersOf(survey.org_id, [survey.id]);
  const out = { waiting: 0, sent: 0, answered: 0, dismissed: 0, cantEmail: 0 }, fresh = [];
  for (const p of people) {
    if (answered(survey.id, p.id, p.email)) out.answered++;
    else if (had.has(p.id)) out[["waiting", "sent", "dismissed"][rank(had.get(p.id))]]++;
    else fresh.push(p);
  }
  const may = fresh.length ? await mayMail(fresh) : new Map();
  const ask = fresh.filter(p => may.get(p.id) && may.get(p.id).send);
  out.cantEmail = fresh.length - ask.length;
  return { now: ask.slice(0, MOST), left: Math.max(0, ask.length - MOST), out };
}

const n = v => v.toLocaleString("en-US");
function sentence({ made, left, out, listed }) {
  const part = (k, one, many) => (k ? [`${n(k)} ${k === 1 ? one : many}`] : []);
  const why = [...part(out.waiting, "has a draft waiting", "have a draft waiting"), ...part(out.sent, "was sent it", "were sent it"),
    ...part(out.answered, "has answered", "have answered"), ...part(out.dismissed, "had their draft dismissed", "had their draft dismissed"),
    ...part(out.cantEmail, "can't be emailed", "can't be emailed")];
  const list = why.length > 1 ? `${why.slice(0, -1).join(", ")} and ${why[why.length - 1]}` : why[0];
  const head = made ? `${n(made)} draft${made === 1 ? " is" : "s are"} waiting in Communications for you to read. Nothing goes out until you send ${made === 1 ? "it" : "them"}.`
    + (left ? ` ${n(left)} more ${left === 1 ? "person is" : "people are"} left. Press Send this survey again for the next ones.` : "")
    : listed ? "Nobody is left to ask." : "Nobody with an email address is in this survey's list.";
  return head + (list ? ` Left out: ${list}.` : "");
}

const SHUT = { code: "survey_closed", why: "That survey is closed.",
  sentence: "That survey is closed, so its link has nothing to answer. Reopen the survey, or dismiss this draft. Nothing was sent." };
const ANSWERED = { code: "survey_answered", why: "They have already answered this survey.",
  sentence: "They have already answered this survey, so there is nothing to ask. Dismiss this draft. Nothing was sent." };
const ASKED = { code: "survey_asked", why: "They were already sent this survey.",
  sentence: "They were already sent this survey. Dismiss this draft. Nothing was sent." };
const TWICE = { code: "survey_asked", why: "They have another draft of this survey on this list.", sentence: ASKED.sentence };

// SQL: whether that person was sent this same survey by another draft. Each draft given to notSent carries it as `survey_sent`, and the person's address as `donor_email`.
const SENT_BEFORE = (md, table) => `(${md}.source = 'survey' AND EXISTS (SELECT 1 FROM ${table} was WHERE was.org_id = ${md}.org_id
  AND was.donor_id = ${md}.donor_id AND was.milestone_key = ${md}.milestone_key AND was.status = 'sent' AND was.id <> ${md}.id))`;

// Map(draft id -> { code, why, sentence }). `why` goes beside a name on a list, `sentence` answers the one press.
async function notSent(orgId, drafts) {
  const out = new Map(), mine = drafts.filter(d => surveyOf(d) && d.status === "pending_review");
  if (!mine.length) return out;
  const ids = [...new Set(mine.map(surveyOf))];
  const pair = (survey, donor) => `${survey}\n${donor}`;
  const open = new Set((await query("SELECT id FROM surveys WHERE org_id=? AND id = ANY(?::text[]) AND status='open'", [orgId, ids])).map(s => s.id));
  const answered = await answersOf(orgId, ids);
  const seen = new Set();
  for (const d of mine) {
    const who = pair(surveyOf(d), d.donor_id);
    const no = !open.has(surveyOf(d)) ? SHUT : answered(surveyOf(d), d.donor_id, d.donor_email) ? ANSWERED : d.survey_sent ? ASKED : seen.has(who) ? TWICE : null;
    if (no) out.set(d.id, no); else seen.add(who);
  }
  return out;
}

module.exports = { keyOf, surveyOf, stillToAsk, sentence, SENT_BEFORE, notSent };
