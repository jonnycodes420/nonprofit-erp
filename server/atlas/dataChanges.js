// server/atlas/dataChanges.js · ATLAS-22 item 6. "WHAT CHANGED IN OUR DATA TODAY?" HAS AN ANSWER.
//
// Jarvis (8 to 9 Dec): "'What changed in our data today?' has no readout." Reproduced on staging (34a6d949, the
// walker): "Steward has no readout yet. One is written when an import or a read finishes." No reader in code knew
// "today" (weekChanges.js reads only the week), so the words fell to Ask's import readout.
//
// The answer is the org's today, by kind, each count a figure that opens its rows: weekChanges.js's own read for one
// day (gifts dated today and their dollars, people added, thank-yous marked sent, imports run and undone). Then the
// asker's Recent changes (GET /recent-changes, the profile menu's list: what she removed, deleted or skipped that can
// still be undone) made today, grouped by what each one was and counted. Yesterday reads the same way.
"use strict";
const norm = t => String(t || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/[?!.]+\s*$/, "").replace(/\s+/g, " ").trim();
const ASK = /^(?:(?:and|so|ok(?:ay)?|hey|atlas)[,\s]+)?(?:what(?:'s| has| have)?\s+(?:changed|happened|been happening|been changed|is new|new)|what changes (?:were there|happened|were made|have been made)|were there any changes|any changes|show me (?:the |today's )?changes|today's changes)(?:\s+(?:in|to|on)\s+(?:our|the|my)?\s*(?:data|records|database|steward|file|files|crm|account))?\s+(?:so far\s+)?(today|this morning|this afternoon|yesterday)$/;

function read(text) {
  const t = norm(text);
  const m = t && t.length <= 120 ? ASK.exec(t) : null;
  return m ? { kind: "data_changes", yesterday: m[1] === "yesterday", words: String(text || "").trim() } : null;
}

const KIND_WORD = { trash: "moved to the trash or deleted", removal: "removed, retired or archived", capture_skip: "skipped in To confirm", person_added: "people added by hand", data_health_fix: "fixed in Data health" };

async function run(st, { query, orgId, get }) {
  const OT = require("../../shared/numbers/orgTime");
  const [o] = await query("SELECT * FROM orgs WHERE id=?", [orgId]);
  const today = OT.orgToday(o || {});   // ORG_TZ_SEAM_OK: the org's today, never UTC's
  const day = st.yesterday ? OT.addDays(today, -1) : today;
  // The org's figures for the day: the week's read, one day long (yesterday: the same, a day back).
  const week = await require("./weekChanges").run({ days: 1, today: day }, { query, orgId });
  let line = week.line;
  if (st.yesterday) line = line.replace(/^Today\b/, "Yesterday").replace(/^Nothing changed today/, "Nothing changed yesterday").replace(/no gift dated today/, "no gift dated yesterday");
  // Her Recent changes made that day, grouped and counted.
  const r = get ? await get("/recent-changes").catch(() => null) : null;
  const rows = r && r.status < 300 && r.body && Array.isArray(r.body.rows) ? r.body.rows : null;
  if (rows) {
    const mine = rows.filter(x => x.at && OT.orgToday(o || {}, new Date(x.at)) === day);   // ORG_TZ_SEAM_OK
    const by = new Map();
    for (const x of mine) by.set(x.kind, (by.get(x.kind) || 0) + 1);
    const parts = [...by.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${KIND_WORD[k] || (/^effect_/.test(k) ? `${k.slice(7).replace(/_/g, " ")}${n === 1 ? "" : "s"} recorded` : "other changes")}`);
    line += mine.length
      ? ` Your Recent changes ${st.yesterday ? "yesterday" : "today"}: ${mine.length} you can still undo (${parts.join(", ")}), listed under Recent changes in your profile menu.`
      : ` Your Recent changes has nothing from ${st.yesterday ? "yesterday" : "today"} to undo.`;
  }
  return { ...week, line };
}

module.exports = { read, run };
