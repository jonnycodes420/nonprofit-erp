// server/insights/channel.js · FIX-85. A CALL NEEDS A NUMBER, AND A NOTE NEEDS SOMEWHERE TO GO.
//
// Each move picked its channel from the size of the gift alone (a call at $250 or $1,000, a note under it), so a file with
// no phone numbers was told to call 95 people. The size still says which is better; what is on file says which is possible.
//
//   phone  a phone or a mobile number, not marked wrong, and they haven't said no calls
//   write  an email address that takes mail, or a postal address a letter can go to, and they haven't said no to it
//   post   the postal half of that
//
// With neither, the step is to find one. A visit needs nothing on file, so it stands.
"use strict";
const filled = v => String(v == null ? "" : v).trim() !== "";
const COLUMNS = "phone, mobile, do_not_call, phone_unreachable, email, do_not_email, email_unreachable, address, city, state, zip, do_not_mail, address_unmailable";
const FIND = "Find contact details";

// people: rows with COLUMNS (a household's together; a deceased member's number is nobody's to call). A caller whose rows
// carry no phone column at all (undefined, never null) says nothing about phones, so nothing is taken from them.
function waysOf(people) {
  const live = (people || []).filter(p => p && p.deceased !== true && p.do_not_contact !== true);
  const known = live.some(p => p.phone !== undefined || p.mobile !== undefined);
  const post = live.some(p => filled(p.address) && filled(p.city) && (filled(p.state) || filled(p.zip)) && !p.do_not_mail && !p.address_unmailable);
  const email = live.some(p => filled(p.email) && !p.do_not_email && !p.email_unreachable);
  if (!known) return { phone: true, write: true, post: true };
  return { phone: live.some(p => (filled(p.phone) || filled(p.mobile)) && !p.do_not_call && !p.phone_unreachable), write: email || post, post };
}

// { channel, fitted }: the channel that can be used. `fitted` says why it changed, for the button's one-line why.
function fit(channel, ways) {
  if (!ways || !/^(Call|Note|Letter|Email)$/.test(String(channel || ""))) return { channel, fitted: null };
  if (channel === "Call") return ways.phone ? { channel, fitted: null } : ways.write ? { channel: "Note", fitted: "no_phone" } : { channel: FIND, fitted: "no_way" };
  if (ways.write) return { channel: channel === "Letter" && !ways.post ? "Note" : channel, fitted: null };
  return ways.phone ? { channel: "Call", fitted: "no_address" } : { channel: FIND, fitted: "no_way" };
}

// donorId -> ways, read now, for the moves made at the request (Drift, an event's guests, a thank-you put on a stored deck).
async function waysFor(query, orgId, ids) {
  const list = [...new Set((ids || []).filter(Boolean))];
  if (!list.length) return new Map();
  const rows = await query(`SELECT id, deceased, do_not_contact, ${COLUMNS} FROM donors WHERE org_id = ? AND id = ANY(?::text[]) AND deleted_at IS NULL AND erased_at IS NULL`, [orgId, list]);
  return new Map(rows.map(r => [r.id, r]));
}

module.exports = { COLUMNS, FIND, waysOf, fit, waysFor };
