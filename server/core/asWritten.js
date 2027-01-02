// server/core/asWritten.js · FIX-152 item 7. A PERSON'S NAME AS THEIR FILE WROTE IT.
//
// The everyday import takes "Mrs." off a name and used to keep it nowhere, so a later file's "Mr. John Vale, Deceased" marked the
// living Mrs. John Vale. donors.file_name_as_written now keeps what the row said, for comparing names in a later import. A
// screen may say it to staff ("In your file: Mrs. Sam Reed", server/dataHealth/inYourFile.js). No letter or greeting reads it, and `name` and `salutation` are what they always were.
//   { saved, name, title, middle, suffix }   saved: the name the import gave the record. The rest counts only while the record still
//   has that name, so a name somebody changed by hand drops it. title, middle and suffix are from columns of their own.
// Null: the record wasn't made by the everyday import, or was made before this build.
"use strict";

const TITLED = /^\s*(?:mr|mrs|ms|miss|mx|dr|prof|rev|revd|fr|sr|hon)\b/i, AFTER_COMMA = /^[^,]+,\s*((?:mr|mrs|ms|miss|mx|dr|prof|rev|revd|fr|hon)\b\.?)/i;
const json = v => { if (typeof v !== "string") return v || null; try { return JSON.parse(v); } catch { return null; } };

// the column's value for a person this import makes. A couple's row makes two people and names neither alone: only the saved name is kept
function forNew(p, member) {
  const saved = member.name || p.name, w = p.written || {};
  if (p.kind !== "person" && p.kind !== "household") return null;
  const alone = (p.people || []).length <= 1 && !(p.named || {}).two && w.name;
  return JSON.stringify(alone ? { saved, name: w.name, title: w.title || null, middle: w.middle || null, suffix: w.suffix || null } : { saved, name: saved });
}
const read = d => { const w = json(d.file_name_as_written); return w && w.saved === d.name ? w : null; };

// the record's name for shared/sheetRead/oneEmail.js
function nameOf(d) {
  const w = read(d);
  return { name: w ? w.name : d.name || "", title: (w && w.title) || d.salutation || null, middle: d.middle_name || (w && w.middle) || null, suffix: d.suffix || (w && w.suffix) || null };
}
// the record for shared/importShape/cells.js surelySamePerson. titleUnknown: an earlier import made it, and dropped any title it had
function seen(d) {
  const w = read(d), inComma = w && String(w.name).match(AFTER_COMMA);
  const name = !w ? d.name : inComma ? `${inComma[1]} ${d.name}` : TITLED.test(w.name) || !/,/.test(w.name) ? w.name : d.name;
  return { ...d, name, salutation: TITLED.test(d.salutation || "") ? d.salutation : (w && w.title) || d.salutation, middleName: d.middle_name || (w && w.middle), suffix: d.suffix || (w && w.suffix),
    titleUnknown: !!d.created_import_id && !json(d.file_name_as_written) && !TITLED.test(d.salutation || "") && !TITLED.test(d.name || "") };
}
// the whole name and columns the file gave, whatever the record is called now, with `saved`; null when nothing was kept
function filed(d) {
  const w = json(d.file_name_as_written);
  return w && w.name ? { saved: w.saved || w.name, name: w.name, salutation: w.title || null, middleName: w.middle || null, suffix: w.suffix || null } : null;
}
module.exports = { forNew, nameOf, seen, filed };
