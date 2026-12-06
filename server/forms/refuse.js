// server/forms/refuse.js · SAFE-5 item 6. THE SERVER REFUSES WHAT THE FORM REFUSES, IN THE SAME SENTENCE.
// shared/formChecks.js is the one list of checks (ESM); a route asks here and answers 400 with the sentence.
"use strict";
let FC = null;
const checks = async () => FC || (FC = await import("../../shared/formChecks.js"));

// refuse(res, problem) → true when it answered 400 (the route returns), false when there was nothing to refuse.
function refuse(res, problem) {
  if (!problem) return false;
  res.status(400).json({ error: problem, code: "impossible_input" });
  return true;
}

module.exports = { checks, refuse };

// SAFE-5 item 6: a task's due date, checked as middleware on the task writes (POST/PUT/PATCH /tasks), so the
// routes file does not grow. A body with no `due` passes untouched.
async function taskDue(req, res, next) {
  try {
    const due = req.body && req.body.due;
    if (due == null || due === "") return next();
    const { query } = require("../../db");
    const [o] = await query("SELECT timezone FROM orgs WHERE id=?", [req.user.orgId]);
    const today = require("../../shared/numbers/orgTime").orgToday(o || {});   // ORG_TZ_SEAM_OK
    if (refuse(res, (await checks()).taskDueProblem(due, today))) return;
    next();
  } catch (e) { next(e); }
}

module.exports.taskDue = taskDue;

// SAFE-5 item 6: one body field (or several) checked by a shared check, as middleware in a route's chain.
// bodyCheck("grantAmountProblem", "amount") refuses a POST/PUT whose amount is below zero.
function bodyCheck(fn, ...fields) {
  return async (req, res, next) => {
    try {
      const b = req.body || {};
      if (refuse(res, (await checks())[fn](...fields.map(f => b[f])))) return;
      next();
    } catch (e) { next(e); }
  };
}

module.exports.bodyCheck = bodyCheck;
