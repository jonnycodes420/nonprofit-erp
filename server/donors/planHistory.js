// server/donors/planHistory.js · FIX-87 item 5. A CANCELED PLAN KEEPS ITS HISTORY, AND ITS WELCOME GOES WITH IT.
//
// The fleet deleted a canceled monthly plan's one gift and the plan read "No gifts yet", though the card had been
// charged. A plan's total is its gifts on file, which is right: a removed gift is in no total. What the plan was
// charged is a fact of its own, so the plan says it, and that the gift was removed (shared/numbers/removedCharges.js).
//
// ended(): a canceled plan has nobody to welcome, so the "Welcome …" task that started with it closes. Money says who
// the plan belongs to and when it began, and Outreach, which owns tasks, closes it: each registers its part with on()
// and server/boot/signalReaders.js loads them.
"use strict";
const { query } = require("../db/query");
const RC = require("../../shared/numbers/removedCharges");
const usd = c => require("../money/cents").formatCentsPlain(c);
let DD = null;
import("../../shared/displayDate.js").then(m => { DD = m; }).catch(() => {});

const removedByPlan = (orgId, planIds) => RC.removedByPlan(query, orgId, planIds);

// "Charged $15 on Dec 23, 2026. That gift was removed, so it is in no total."
function removedLine(r, { offline = false } = {}) {
  if (!r || !r.count) return null;
  const verb = offline ? "Paid" : "Charged";
  if (r.count === 1) return `${verb} ${usd(r.cents)}${r.day && DD ? ` on ${DD.displayDate(r.day)}` : ""}. That gift was removed, so it is in no giving total.`;
  return `${verb} ${usd(r.cents)} in ${r.count} payments whose gifts were removed, so they are in no giving total.`;
}

const parts = {};
let loaded = false;
const on = part => { Object.assign(parts, part); };   // { startOf(orgId, planId) → { donorId, at } , closeWelcome({ orgId, donorId, name, at }) }
// Never stops the cancel: a task left open is a smaller wrong than a plan still charging.
async function ended(orgId, planId) {
  try {
    if (!loaded) { loaded = true; require("../boot/signalReaders"); }
    if (planId && parts.closeAfterDeath) await parts.closeAfterDeath({ orgId, planId });   // FIX-302
    const plan = planId ? await parts.startOf(orgId, planId) : null;
    if (!plan || !plan.donorId) return;
    const [d] = await query("SELECT name FROM donors WHERE id = ? AND org_id = ? AND erased_at IS NULL", [plan.donorId, orgId]);
    await parts.closeWelcome({ orgId, donorId: plan.donorId, name: d ? d.name : null, at: plan.at });
  } catch (e) { console.error("[recurring] welcome task:", e.message); }
}

module.exports = { removedByPlan, removedLine, on, ended };
