// server/imports/matchEvidence.js · IMPORT-14 item 1. A CANDIDATE NEEDS EVIDENCE.
//
// Round 2's 100,000-row file into an org holding the 25,000-row file's people
// asked 1,998 questions: every "Scale2000 Donor" was offered the same 8
// "Scale1000" records, with different names and different emails. CHECK-2's
// matcher (donorMatch.js) is still the one matcher; this is what the import
// does with its answer:
//   · the same email or the old system's ID is a sure match (matchPeople);
//   · a name match is sure when nothing disagrees with it; when the file's email
//     and the record's email differ, the name alone is not enough: the address,
//     the ZIP or the phone must agree too, or it is a question when the full names
//     are the same, and someone new when they are not;
//   · every question carries the group it belongs to (why it was asked), so she
//     can answer a group at once, or every remaining one as someone new.
"use strict";

const lc = s => String(s || "").trim().toLowerCase();
const digits = s => String(s || "").replace(/\D/g, "").slice(-10);
const zip5 = z => String(z || "").replace(/[^0-9]/g, "").slice(0, 5);
const street = l => { const m = lc(l).replace(/[.,#]/g, " ").match(/^\s*(\d+[a-z]?)\s+([a-z0-9]+)/); return m ? `${m[1]} ${m[2]}` : ""; };
const fullName = s => lc(s).replace(/[^a-z0-9]+/g, " ").trim();

// What else on the row agrees with the record: "same address", "same phone", "same ZIP", or null.
function corroboration(p, rec) {
  if (!rec) return null;
  if (street(p.address) && street(p.address) === street(rec.address)) return "same address";
  if (digits(p.phone).length >= 7 && digits(p.phone) === digits(rec.phone)) return "same phone";
  if (zip5(p.zip) && zip5(p.zip) === zip5(rec.zip)) return "same ZIP";
  return null;
}
const emailsDisagree = (p, rec) => !!(lc(p.email) && rec && lc(rec.email) && lc(p.email) !== lc(rec.email));

const GROUPS = {
  sameEmail: "Same email as someone in Steward, but a different name",
  sameName: "More than one person in Steward has this name",
  otherEmail: "Same name as someone in Steward, but a different email",
  sameId: "Same ID as someone in Steward, but a different name",
};

// judge(m, p, nm, snap) -> a member, from matchDonor's answer m for name nm on record p.
function judge(m, p, nm, snap) {
  if (m.state === "matched" && m.selectedId) {
    const rec = snap.byId(m.selectedId);
    if (m.by === "email" || !emailsDisagree(p, rec)) return { status: "matched", id: m.selectedId, by: m.by || "name" };
    const also = corroboration(p, rec);
    if (also) return { status: "matched", id: m.selectedId, by: `same name and ${also.replace(/^same /, "")}` };
    // the same full name with another email: matched as before (a person changes email), but shown and asked,
    // never silent: an optional question, "Match as suggested" by default, "Someone new" one click
    if (fullName(nm) === fullName(rec && rec.name))
      return { status: "matched", id: rec.id, by: "same name, a different email in your file", group: "otherEmail", optional: true,
               candidates: [{ id: rec.id, name: rec.name, email: rec.email || null }], suggested: rec.id };
    return { status: "new" };
  }
  if (m.state === "choices") {
    const kept = (m.choices || []).map(c => ({ c, rec: snap.byId(c.id) }))
      .filter(({ rec }) => !emailsDisagree(p, rec) || corroboration(p, rec))
      .map(({ c, rec }) => ({ id: c.id, name: c.name, email: (rec && rec.email) || null, why: c.why }));
    if (!kept.length) return { status: "new" };
    const best = kept.find(c => corroboration(p, snap.byId(c.id))) || null;
    return { status: "ambiguous", group: "sameName", candidates: kept, suggested: best ? best.id : null };
  }
  return null;   // matchDonor found nobody; the caller's exact-name rule decides
}

// A question's answer from her group answers, when she gave none for it alone.
function groupPick(x, answers) {
  if (x.optional) {   // asked, defaulted to the suggestion: only "new" changes it
    const g = ((answers && answers.peopleGroups) || {})[x.group];
    return g === "new" || (answers && answers.peopleRest === "new") ? { status: "new", id: null, by: "you" } : null;
  }
  const groups = (answers && answers.peopleGroups) || {};
  const g = groups[x.group];
  if (g === "suggested" && x.suggested) return { status: "matched", id: x.suggested, by: "you (as suggested)" };
  if (g === "new") return { status: "new", id: null, by: "you" };
  if (answers && answers.peopleRest === "new") return { status: "new", id: null, by: "you" };
  return null;
}

// The preview's matched list: every person matched, with the reason, so no row
// is matched without being shown. Counted from the members once per preview.
function matchedList(u, matches, snap, limit = 500) {
  const rows = [], byReason = {};
  for (const p of u.people) {
    const m = matches.get(p.key);
    if (!m) continue;
    for (const x of m.members) if (x.status === "matched") {
      const why = x.by === "email" ? "same email" : x.by === "name_address" ? "same name and address" : x.by === "name" ? "same name" : x.by;
      byReason[why] = (byReason[why] || 0) + 1;
      if (rows.length < limit) { const d = snap.byId(x.id); rows.push({ name: x.name, line: p.lines[0], to: d ? d.name : null, toId: x.id, why }); }
    }
  }
  return { count: Object.values(byReason).reduce((a, b) => a + b, 0), byReason, rows };
}

// The person questions, grouped: { group, text, count, suggested } for the bulk answers.
function questionGroups(questions) {
  const out = new Map();
  for (const q of questions) if (q.kind === "person" && q.group) {
    const g = out.get(q.group) || { group: q.group, text: GROUPS[q.group], count: 0, suggested: 0, optional: !!q.optional };
    g.count++; if (q.suggested) g.suggested++;
    out.set(q.group, g);
  }
  return [...out.values()];
}

module.exports = { judge, groupPick, matchedList, questionGroups, corroboration, GROUPS };
