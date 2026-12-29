// server/finance/emailNoAsk.js · FIX-159 item 6. WHO CARRIES THE TAG "Do not ask for money" IN THE EMAIL TOOL.
//
// Neither tool has a "do not ask" status, and an unsubscribe would stop the news too, so it is a tag, and leaving it out of an
// appeal there is hers to do. emailTags.js puts it on and takes it off like any other; this says who for.
//   · By address: one marked person covers everybody at it.
//   · The tool may hold somebody under an address that isn't their main one now: an old one, a second one, a merged record's, or
//     that of somebody in the Trash. core/atAddress.js says who an address is about, and the mark on them decides.
//   · It reaches people already in the tool, in one of the chosen groups or not, at night too. It never adds anybody.
//   · Also do not contact, or unsubscribed only in Steward: the tool still has them subscribed, so an appeal from there still
//     reaches them, and they get the tag. Nothing else of theirs is touched.
//   · It comes off only when somebody on file is at the address and nobody at it is marked. Moved to the Trash, or given a new
//     address, is not the mark being taken off: taking the tag off then would get a marked person asked.
//   · Only one Steward put on for the mark comes off that way (`for_mark`). Her own group may carry a tag with the same words, and
//     that one follows the group's rules.
"use strict";
const { keyOf, pages } = require("./emailTags");
const AT = require("../core/atAddress");

const lc = e => String(e || "").trim().toLowerCase();

// What the marks say about these addresses. marked: the tag goes on. stays: one Steward put on is left alone.
async function read(orgId, emails, known) {
  const about = await AT.aboutPeople(orgId, emails, known), at = e => about.get(e) || { main: false, people: [] };
  return {
    marked: new Set(emails.filter(e => { const { main, people } = at(e); return people.some(p => p.noAsk && !(main && p.inTrash)); })),
    stays: e => { const { people } = at(e); return !people.some(p => !p.inTrash) || people.some(p => p.noAsk || p.saysNo); },
  };
}
// The same for everybody marked, and for every address that has the tag from Steward. `samples`: ids of people who never leave Steward.
async function marksIn(orgId, known, tagged, samples) {
  return read(orgId, [...new Set([...await AT.addressesOfMarked(orgId, samples), ...tagged])], known);
}

// Of `emails`, those the tool already holds and that still need the tag: Map address -> { ref, answer, already }. The tool's own
// list is read and compared here, so an address in no chosen group is never sent there to ask about it.
async function alreadyThere(c, emails, tag) {
  const out = new Map(), gone = s => /^(unsubscribed|cleaned|archived)$/i.test(String(s || ""));
  if (!emails.size) return out;
  if (c.provider !== "mailchimp") {
    await pages(c, "/contacts?limit=500", b => { for (const p of b.contacts || []) {
      const e = lc(p.email_address && p.email_address.address);
      if (emails.has(e) && p.contact_id && !gone(p.email_address.permission_to_send)) out.set(e, { ref: p.contact_id, already: true });
    } });
    return out;
  }
  const fields = "members.email_address,members.status,members.tags,members.tags_count,total_items";
  for (let offset = 0; ; offset += 1000) {
    const b = await c.call(`/lists/${encodeURIComponent(c.audienceId)}/members?count=1000&offset=${offset}&fields=${fields}`), page = b.members || [];
    for (const m of page) {
      const e = lc(m.email_address);
      if (emails.has(e) && !gone(m.status) && !(m.tags || []).some(t => keyOf(t.name) === keyOf(tag))) out.set(e, { ref: null, answer: { tags: m.tags, tags_count: m.tags_count }, already: true });
    }
    if (page.length < 1000 || offset + 1000 >= Number(b.total_items || 0)) return out;
  }
}

module.exports = { read, marksIn, alreadyThere };
