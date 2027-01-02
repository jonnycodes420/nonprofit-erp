// server/auth/portfolioMail.js · ACCESS-2, FIX-232. A STAFF EMAIL SAYS WHAT THE PAGES WOULD SAY TO THE PERSON IT GOES TO.
//
// Somebody who sees only the people assigned to them gets emails about those people and nobody else. Every email Steward
// writes to a team member asks here, by who they are now, before a word of it is written and before its day or week is
// taken (`reserveDigest`). The rules are portfolio.js's, the ones every screen uses; nothing is decided again here.
//
//   const mail = await mailFor(orgId, userId);
//     mail.limited            they see only their own people. False: everything below hands back what it was given.
//     mail.visible(alias)     " AND …" and its args over a donors row, for a count or a sum
//     mail.people(rows, of)   the rows about somebody who is theirs (`of` reads the person's id off a row)
//     mail.tasks(rows)        the tasks Tasks would list for them: a person's, a household's, one about nobody
//     mail.meetings(list)     their own calendar: a meeting keeps its title and time, and names only who is theirs
//     mail.opens({ ... })     may they open this person, household or task? For an email about one thing
//
// It throws when what they may see can't be read. Whoever is writing then sends nothing and reserves nothing, so the
// next look tries again (TRY_AGAIN). Nothing an email says ever tells them that something was left out.
"use strict";
const PF = require("./portfolio");

const TRY_AGAIN = "could_not_read_what_they_see";
const personOf = x => (x && (x.donor_id || x.donorId || (x.donor && x.donor.id))) || null;

async function mailFor(orgId, userId) {
  const portfolio = await PF.accessFor(userId, orgId, { strict: true });
  const role = await require("./access").liveRoleIn(userId, orgId);
  const user = { userId, orgId, role, portfolio };
  if (!PF.isScoped(user)) return { limited: false, visible: () => ({ sql: "", args: [], scoped: false }), people: async r => r, tasks: async r => r, meetings: async r => r, opens: async () => true };

  // Nobody named on a row is nobody of theirs.
  const people = async (rows, of = personOf) => {
    const hidden = new Set(await PF.hiddenOf(user, orgId, rows.map(of).filter(Boolean)));
    return rows.filter(r => of(r) && !hidden.has(String(of(r))));
  };
  const tasks = async rows => {
    const hidden = new Set(await PF.hiddenTasks(user, orgId, rows.map(t => t.id)));
    return rows.filter(t => !hidden.has(t.id));
  };
  const meetings = async list => {
    const named = m => [...(m.people || []), ...(m.candidates || [])].map(p => p.id);
    const hidden = new Set(await PF.hiddenOf(user, orgId, list.flatMap(named))), theirs = p => !hidden.has(String(p.id));
    return list.map(m => {
      const left = (m.people || []).filter(theirs), all = left.length === (m.people || []).length;
      return { ...m, people: left, personIds: left.map(p => p.id), candidates: (m.candidates || []).filter(theirs),
        brief: all && left.length ? m.brief || null : null };   // a brief is about the one person a meeting is with
    }).filter(m => m.kind !== "logged" || m.people.length);      // one written down in Steward, not on their calendar, is about its person
  };
  const opens = async ({ donorId = null, householdId = null, taskId = null } = {}) =>
    !(donorId && (await PF.hiddenOf(user, orgId, [donorId])).length) && !(householdId && !(await PF.ownHousehold(user, orgId, householdId)))
    && !(taskId && (await PF.hiddenTasks(user, orgId, [taskId])).length);
  return { limited: true, user, visible: (alias = "d") => PF.visibleSql({ user }, alias), people, tasks, meetings, opens };
}

// A notice that didn't get through waits with the words it was written in, for who they were then. Before it is tried
// again: is what it is about still theirs? Its key says what that is. One that names nothing we can look up is not sent
// to somebody limited.
async function noticeIsTheirs(orgId, userId, eventKey) {
  const mail = await mailFor(orgId, userId);
  if (!mail.limited) return true;
  const [, kind, id] = /^(taskassign|taskwf|gift|portal:recurring_[a-z]+):([^:]+)/.exec(String(eventKey || "")) || [];
  if (!kind) return false;
  if (kind.startsWith("task")) return (await PF.ownTasks(mail.user, orgId, [id])).size > 0;
  const what = kind === "gift" ? "gift" : "recurringplan";   // server/give/driftAlert.js says whose a plan is
  return (await PF.recordOnFile(what, id, orgId)) && !(await PF.recordHidden(mail.user, orgId, what, id));
}
// The same, for the retry of a notice that waits (server/boot/helpers-6.js): null when it can't be read, so it waits for the next look.
const stillTheirs = f => noticeIsTheirs(f.org_id, f.recipient_user_id, f.event_key).catch(e => { console.error("[notify] who reads it:", e.message); return null; });
// A task just given to somebody: may they open it? Not read: no email.
const taskOpens = (orgId, userId, t) => mailFor(orgId, userId).then(m => m.opens({ taskId: t.id, donorId: t.donor_id || null, householdId: t.household_id || null }))
  .catch(e => { console.error("[task email] who reads it:", e.message); return false; });

// The parts of server/mail/morningBrief.js, kept to what they may see.
async function forPortfolio(orgId, u, parts) {
  const mail = await mailFor(orgId, u.id);
  if (!mail.limited) return { ...parts, scoped: false };
  // Every list the tasks part carries (rows, overdue, due today), so a list added there later is filtered too.
  const tasks = { ...parts.tasks };
  for (const k of Object.keys(tasks)) if (Array.isArray(tasks[k])) tasks[k] = await mail.tasks(tasks[k].filter(Boolean));
  return { scoped: true, threads: await mail.people(parts.threads), tasks: { ...tasks, count: (tasks.rows || []).length }, meetings: await mail.meetings(parts.meetings), readouts: [] };
}

module.exports = { mailFor, noticeIsTheirs, stillTheirs, taskOpens, forPortfolio, TRY_AGAIN };
