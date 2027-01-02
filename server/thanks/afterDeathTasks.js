// server/thanks/afterDeathTasks.js · FIX-302. A GIFT OF SOMEBODY WHO DIED IS SAID, NEVER STOPPED, and a waiting
// thank-you stops naming them.
//
// One task for each gift still running, to whoever looks after them, else whoever marked them. It closes when the gift
// is stopped (welcomeClose registers close() with planHistory) and is voided when the mark is undone.
"use strict";
const { run, runTx } = require("../../db");
const { newId } = require("../shared/newId");
const KIND = "after_death:";   // tasks.link_kind, with the gift's id

async function open(client, orgId, d, running, who, today) {
  for (const g of running) await runTx(client, `INSERT INTO tasks (id, org_id, title, due, priority, type, done, donor_id, assigned_to, assigned_to_name, link_kind,
      updated_at, created_by, created_by_name) VALUES (?, ?, ?, ?, 'high', 'donor', 0, ?, ?, ?, ?, NOW(), ?, ?)`,
    [newId("task"), orgId, `${d.name}'s ${g.gift} ${g.paused ? g.state : "is still charging"}. Speak with the family, then stop it or keep it.`, today,
      d.id, d.assigned_to || who.id, d.assigned_to ? d.assigned_to_name : who.name, KIND + g.id, who.id, who.name]);
}

const voidOpen = (client, orgId, donorId) => runTx(client, `UPDATE tasks SET voided_at = NOW(), voided_reason = ?
    WHERE org_id = ? AND donor_id = ? AND link_kind LIKE ? AND COALESCE(done, 0) = 0 AND voided_at IS NULL`, ["Undone: not deceased", orgId, donorId, KIND + "%"]);

const close = (orgId, planId) => run(`UPDATE tasks SET done = 1, completed_at = NOW(), completed_by_name = 'Steward', closed_reason = 'Closed: the gift was stopped', updated_at = NOW()
    WHERE org_id = ? AND link_kind = ? AND COALESCE(done, 0) = 0 AND voided_at IS NULL`, [orgId, KIND + planId]);

// A waiting thank-you nobody has sent or skipped: its first line follows the greeting, only where it is still Steward's.
const swapFirstLine = (orgId, donorId, from, to) => run(`UPDATE thank_you_drafts SET body = ? || SUBSTR(body, ?::int)
    WHERE org_id = ? AND donor_id = ? AND body LIKE ? AND sent_at IS NULL AND skipped_at IS NULL`, [to, from.length + 1, orgId, donorId, `${from}\n`.replace(/[\\_%]/g, "\\$&") + "%"]);

require("../core/afterDeath").on({ openTasks: open, voidTasks: voidOpen, drafts: { thankYou: swapFirstLine } });
module.exports = { close };
