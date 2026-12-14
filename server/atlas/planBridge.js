// server/atlas/planBridge.js · ATLAS-16 item 1. A COUNT ATLAS STATES IS A SCREEN'S, HOWEVER IT WAS ASKED.
//
// Jarvis (3 to 4 Dec): "in Wave 6 the overdue question answered 75 correctly; by Wave 27 it answered 109 on
// identical data." Reproduced on staging (a353a9b, the walk org): "How many tasks are overdue?" answered 75 from
// screenCount.js, while "How many tasks are overdue for me?", "Overdue tasks?" and "how many of my tasks are
// overdue" answered 109, and "How many thank-yous are waiting?" 279 against Acknowledgments' 210. Nothing changed
// in the night but the wording: screenCount reads a fixed set of shapes, and every other shape went on to POST
// /ask, whose query plan (askQuery.js, AI on) counts tasks and unthanked gifts with its own filter, and whose
// catalog (askCatalog.js, AI off) counts recurring by card only and "lapsed" over rolling months.
//
// So the plan, not the wording, decides. What /ask planned comes back here before its sentence is used:
//   stepOf(body)   a plan that counts one of the screen families is that screen's own step (screenCount.js,
//                  populations.js), run as the person asking. AI on and AI off both plan, so both land here.
//   guarded(body)  a count in a screen family that no screen holds (tasks titled "call", gifts from May not
//                  thanked, canceled plans) is refused, never counted another way:
//                  "I can't count that the way your screens do yet."
// Filtered counts of people ("donors in Mobile") are the query's own figures and stay with it.
//
// ATLAS-24 items 1, 2 and 4 (Jarvis, 13 to 14 Dec): "Atlas and Ask both answer 119 emailable people against Audiences
// 84 email donors"; "Ask overdue reads 158 against Tasks Overdue 99"; "1 membership in grace where the Memberships
// surface shows Grace 0". Two more families: people with an email address (whatever else the plan adds of the
// do-not-email kind) are Communications → Audience's Email part (reachAsk.js); memberships by status are the
// Memberships page's count (membersAsk.js). And Home's Ask box runs this same bridge on every plan it answers
// (askBridge.js), so the box and the panel say one number for one question.
"use strict";

const REFUSAL = "I can't count that the way your screens do yet.";
const COUNTS = new Set(["count", "count_people"]);
const fieldsOf = w => (w || []).map(c => c && c.field);

// tasks: { which: overdue | today | open } from the plan's conditions, or "refuse".
function tasksWhich(where, today) {
  let which = "open";
  for (const c of where || []) {
    if (c.field === "done") { if (c.value !== false) return "refuse"; continue; }
    if (c.field === "assigned_to") continue;   // "mine": the screen's Mine is hers already
    if (c.field !== "due") return "refuse";
    if ((c.op === "lt" && String(c.value) <= today) || (c.op === "lte" && String(c.value) < today)) which = "overdue";
    else if (c.op === "eq" && String(c.value) === today) which = "today";
    else return "refuse";
  }
  return which;
}

// Two runs of gifts, one "any" and one "none", in back-to-back years: LYBUNT, asked by its years.
function lybuntShape(plan) {
  const rel = plan.related || [];
  if ((plan.where || []).length || rel.length !== 2 || rel.some(r => r.entity !== "gifts")) return null;
  const span = r => { const d = (r.where || []).find(c => c.field === "date" && c.op === "between"); return d && Array.isArray(d.value) ? d.value : null; };
  const gave = rel.find(r => !r.none), not = rel.find(r => r.none);
  const a = gave && span(gave), b = not && span(not);
  if (!a || !b || (gave.where || []).length !== 1 || (not.where || []).length !== 1) return null;
  const yr = s => Number(String(s).slice(0, 4));
  const calendarYear = s => /-01-01$/.test(s[0]) && /-12-31$/.test(s[1]) && yr(s[0]) === yr(s[1]);
  if (yr(b[0]) - yr(a[0]) !== 1) return null;
  return { calendar: calendarYear(a) && calendarYear(b), year: yr(b[0]) };
}

// ATLAS-24 item 1: { donors } when the plan is "an email on file" plus only reach rules; else null.
const REACH_RULES = new Set(["do_not_email", "do_not_contact", "deceased", "email_unreachable", "do_not_solicit"]);
function emailShape(where) {
  let email = false, donors = false;
  for (const c of where || []) {
    if (!c) return null;
    if (c.field === "email" && (c.op === "not_empty" || c.op === "is_set" || c.op === "exists")) { email = true; continue; }
    if (REACH_RULES.has(c.field) && c.value === false) continue;
    if (c.field === "person_types" && /donor/i.test(String(c.value))) { donors = true; continue; }
    return null;
  }
  return email ? { donors } : null;
}
// ATLAS-24 item 4: the one status a memberships plan names (the page's words), "refuse" for any other filter, null for none.
const MEMBER_WORDS = { active: "active", current: "active", grace: "grace", lapsed: "lapsed", expired: "lapsed", cancelled: "cancelled", canceled: "cancelled" };
function memberStatus(where) {
  const w = where || [];
  if (!w.length) return null;
  if (w.length !== 1 || w[0].field !== "status" || !["eq", "contains", "is"].includes(w[0].op)) return "refuse";
  const k = String(w[0].value || "").toLowerCase().replace(/[^a-z]/g, "");
  return MEMBER_WORDS[k] || "refuse";
}

// The screen step a plan is, or null. `body`: POST /ask's answer; `today`: the org's day.
function stepOf(body, { today, words }) {
  if (!body || typeof body !== "object") return null;
  const qp = body.qplan, cp = body.plan;
  if (qp && qp.measure && COUNTS.has(qp.measure.fn) && !qp.groupBy) {
    if (qp.entity === "tasks") {
      const which = tasksWhich(qp.where, today);
      return which === "refuse" ? { refuse: true } : { kind: "screen_count", family: "tasks", which, everyone: false, words, via: "plan" };
    }
    if (qp.entity === "gifts" && (qp.where || []).some(c => c.field === "thanked")) {
      const ok = (qp.where || []).every(c => c.field === "thanked" && c.value === false) && !(qp.related || []).length;
      return ok ? { kind: "screen_count", family: "unthanked", words, via: "plan" } : { refuse: true };
    }
    if (qp.entity === "recurring") {
      const running = (qp.where || []).every(c => c.field === "status" && ((c.op === "eq" && /^(active|running)$/i.test(c.value)) || (c.op === "in" && [].concat(c.value).every(v => /^(active|running|past_due)$/i.test(v)))));
      if (!running || (qp.related || []).length) return { refuse: true };
      return { kind: "screen_count", family: "recurring", which: qp.measure.fn === "count_people" ? "people" : "plans", words, via: "plan" };
    }
    if (qp.entity === "people") {
      const ly = lybuntShape(qp);
      // The screen's LYBUNT is this fiscal year against the last (Reports > LYBUNT, the Fundraising page). Asked by
      // calendar years, that one comes first, then the calendar years she named, each saying which it is.
      if (ly) return ly.calendar ? [{ kind: "population", key: "lybunt", words, askedCalendar: ly.year, via: "plan" }, { kind: "population", key: "lybunt", words, calendar: true, year: ly.year, via: "plan" }]
        : { kind: "population", key: "lybunt", words, via: "plan" };
      if (!(qp.related || []).length) {
        const f = fieldsOf(qp.where);
        if (!f.length) return { kind: "screen_count", family: "people", which: "everyone", words, via: "plan" };
        if (f.length === 1 && f[0] === "person_types" && /donor/i.test(String(qp.where[0].value))) return { kind: "screen_count", family: "people", which: "donors", words, via: "plan" };
        // ATLAS-24 item 1: an email on file, and nothing beyond the reach rules (do not email or contact, deceased,
        // donor): Communications → Audience's Email part.
        const em = emailShape(qp.where);
        if (em) return { kind: "reach_email", count: true, donorsWord: em.donors, words, via: "plan" };
      }
    }
    if (qp.entity === "memberships" && !(qp.related || []).length && qp.measure && COUNTS.has(qp.measure.fn) && !qp.groupBy) {
      const st = memberStatus(qp.where);
      if (st === "refuse") return { refuse: true };
      if (st) return { kind: "members_count", status: st, words, via: "plan" };
    }
    return null;
  }
  if (cp && cp.metric) {
    // AI off's catalog: monthly giving read card plans only, and "lapsed" was the rolling 12 months.
    const f = cp.filters || {};
    const narrowed = Object.keys(f).some(k => f[k] != null && f[k] !== "" && !(Array.isArray(f[k]) && !f[k].length));
    if (cp.metric === "recurring_monthly_value") return narrowed ? { refuse: true } : { kind: "screen_count", family: "recurring", which: "money", words, via: "plan" };
    if (cp.metric === "recurring_donors") return narrowed ? { refuse: true } : { kind: "screen_count", family: "recurring", which: "people", words, via: "plan" };
    if (cp.metric === "lapsed_count" && !narrowed) return { kind: "population", key: "lybunt", lapsedWord: true, words, via: "plan" };
  }
  return null;
}

module.exports = { stepOf, tasksWhich, lybuntShape, REFUSAL };
