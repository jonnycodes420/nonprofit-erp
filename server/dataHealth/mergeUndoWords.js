// server/dataHealth/mergeUndoWords.js · FIX-275. WHAT UNDO SAYS, BEFORE THE PRESS AND AFTER IT.
//
// Both are written from what the Undo itself did (POST /data-health/merges/:id/look runs it and takes it all back), so the window
// can't say one thing and the press do another. A fact with no word of its own is "Another detail"; the client mark is never named (FIX-104).
"use strict";
const WORDS = { name: "Name", kind: "Kind of record", salutation: "Salutation", middle_name: "Middle name", suffix: "Suffix", contact_name: "Contact", spouse_name: "Spouse", email: "Email", email_unreachable: "Email that bounced", phone: "Phone", phone_unreachable: "Phone that doesn't work",
  address: "Address", address_unmailable: "Address mail came back from", employer: "Employer", household_id: "Household", stage: "Stage", status: "Status", assigned_to: "Relationship owner", birth_month: "Birthday", notes: "Notes", about_them: "About them",
  donor_type: "Donor type", photo_asset_id: "Photo", wealth_rating: "Wealth rating", board_member: "Board member", planned_giving: "Planned giving", in_pipeline: "Pipeline", archived_at: "Archived", deceased: "Deceased", imported_total: "Giving before Steward",
  person_types: "Roles", gifts: "Gifts recorded since", auto_email: "Automatic emails", express_pm_id: "Saved card" };
const MANY = /s$/, cap = w => w.charAt(0).toUpperCase() + w.slice(1);
const wordOf = n => (n.what === "tags" ? `Tag “${n.item}”` : n.what === "custom_fields" ? `“${n.item}”` : n.what === "person_types" ? `Role “${n.item}”` : WORDS[n.what] || "Another detail");

// notes: [{ what, who, item }] from mergeUndoKeeps.sinceMerge (who: "other" went with the other person, "back" taken off and only the other has
// theirs again, "off" taken off, else kept). `again`: nos taken off since that are back, [{ mark, who }]. `later`: names still merged into the kept one.
function linesOf({ notes, again = [], kept, other, later = [], marks }) {
  const seen = new Set(), changed = [], said = [];
  const add = (what, goes, after) => { const k = what + goes; if (seen.has(k)) return; seen.add(k); changed.push({ what, goes }); if (after) said.push(after); };
  for (const n of notes || []) {
    const w = wordOf(n), s = (MANY.test(w) || n.what === "gifts") && n.what !== "stage" && n.what !== "status" && !n.item;
    if (n.who === "other") add(w, `Goes to ${other}. It replaced theirs.`, `${w} went to ${other}, because it replaced theirs.`);
    else if (n.who === "back") add(w, `Taken off since. ${other} gets theirs back.`, `${w} ${s ? "were" : "was"} taken off since, so only ${other} has theirs back.`);
    else if (n.who === "off") add(w, `Taken off since. It stays off ${kept}.`, `${w} was taken off since, and stays off ${kept}.`);
    else add(w, `${s ? "Stay" : "Stays"} on ${kept}.`, `${w} ${s ? "stay" : "stays"} on ${kept}.`);
  }
  for (const a of again) {
    const who = a.who === "both" ? "both" : a.who === "other" ? other : kept;
    add(cap(a.mark), `Taken off since. It comes back on ${who}, as before the merge.`, `${cap(a.mark)} is back on ${who}, as it was before the merge.`);
  }
  for (const m of (marks && marks.both) || []) add(cap(m), "Stays on both.");
  if (marks && marks.deceased) add("Deceased", `Stays on ${kept}.`);
  return { changed, said: [...said, ...later.map(n => `${cap(n)} is still merged into ${kept}.`)].join(" "), still: later.map(n => `${cap(n)} stays merged into ${kept}.`) };
}
module.exports = { linesOf };
