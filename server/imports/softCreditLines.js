// server/imports/softCreditLines.js · FIX-66 item 3. A SOFT CREDIT IS A LINE UNDER ITS GIFT, NOT A NEW PERSON.
//
// The fleet (17 to 18 Dec, w14-soft-credit.csv): the credited person became a $0 Prospect, their email went into a
// custom column on the giver, and no soft credit was made. The reader now takes a Soft Credit Email column as the
// credited person's email (shared/giftExtras.js softCreditEmail), so the person Steward already has is matched by it.
// This is the preview's half, run on the preview and the commit alike (routes/sheetImport.js buildUnderstanding),
// after people are matched:
//   · each soft credit is one line under its gift: "Row 2: $2,500 from Brightwater Family Foundation, soft credit to
//     Mara Ellison (already in Steward)"; one Steward has nobody for says a contact is added to hold it;
//   · someone the file names only as a soft credit is not one of the file's people: the People count, the button and
//     the People line leave them out, so a three-row gift file never reads "Import 5 people".
// A soft credit is recognition, never money (creditTypes.js): the lines say no amount is added to anyone's giving.
"use strict";

const usd = c => "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });

// The people the file names only as a soft credit (made by the reader for a credit, with no row of their own).
function softOnlyKeys(u) {
  return new Set((u.people || []).filter(p => p.softCredited && !(p.roles || []).some(r => r !== "contact" && r !== "prospect")).map(p => p.key));
}

// The name Steward holds for a matched person comes from the matcher's own snapshot of the org (matches.snap), no query.
function softCreditLines({ u, matches }) {
  const only = softOnlyKeys(u);
  const memberOf = key => { const m = matches.get(key); return m && m.members && m.members[0] ? m.members[0] : null; };
  const snap = matches.snap;
  const names = { get: id => { const d = snap && snap.byId ? snap.byId(id) : null; return d ? d.name : null; } };
  const byRow = new Map((u.gifts || []).map(g => [g.rowId, g]));
  const byKey = new Map((u.people || []).map(p => [p.key, p]));
  const asked = new Map((u.sameGift || []).map(q => [q.row.rowId, q.row]));   // FIX-269: this file's own gift, waiting for an answer
  const lines = [];
  for (const c of u.softCredits || []) {
    const wait = c.giftRowId && !c.existingGiftId && !byRow.get(c.giftRowId) ? asked.get(c.giftRowId) : null, g = wait || (c.giftRowId ? byRow.get(c.giftRowId) : null);
    const p = byKey.get(c.personKey), x = memberOf(c.personKey);
    const status = x ? x.status : "new";
    const who = (x && x.status === "matched" && names.get(x.id)) || (p && p.name) || "someone";
    const where = status === "matched" ? "already in Steward" : status === "ambiguous" ? "waiting on your answer" : "new to Steward: added as a contact to hold the credit";
    const head = g ? `Row ${g.line}: ${usd(g.cents)} from ${g.who}${wait ? ", if you say it's a second gift" : ""}` : `${c.line ? `Row ${c.line}: a` : "A"} gift already in Steward`;
    lines.push({ giftRowId: c.giftRowId || null, existingGiftId: c.existingGiftId || null, line: g ? g.line : c.line, giver: g ? g.who : null, cents: c.cents,
      personKey: c.personKey, credited: who, email: (p && p.email) || null, status, donorId: x && x.status === "matched" ? x.id : null,
      sentence: `${head}, soft credit${!g || c.cents < g.cents ? ` of ${usd(c.cents)}` : ""} to ${who} (${where})` });
  }
  u.softCreditLines = lines;
  u.softCreditSentence = lines.length
    ? `${lines.length.toLocaleString("en-US")} ${lines.length === 1 ? "soft credit" : "soft credits"}: recognition on the person credited, never money, so no one's giving goes up.`
    : null;
  // the people named only as a credit come out of the file's people counts (they are lines under a gift)
  if (only.size && u.counts) {
    const c = u.counts;
    const sub = (k, n) => { if (typeof c[k] === "number") c[k] = Math.max(0, c[k] - n); };
    for (const p of (u.people || []).filter(x => only.has(x.key))) {
      sub("records", 1); sub("people", 1); sub("persons", Math.max(1, (p.people || []).length));
      if (p.kind === "organization") sub("organizations", 1);
      for (const [role, k] of [["contact", "contacts"], ["prospect", "prospects"]]) if ((p.roles || []).includes(role)) sub(k, 1);
    }
    c.softCreditPeople = only.size;
  }
  return only;
}

module.exports = { softCreditLines, softOnlyKeys };
