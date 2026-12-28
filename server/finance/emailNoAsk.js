// server/finance/emailNoAsk.js · FIX-159 item 6. WHO CARRIES THE TAG "Do not ask for money" IN THE EMAIL TOOL.
//
// Neither tool has a "do not ask" status, and an unsubscribe would stop the news too, so it is a tag, and leaving it out of an
// appeal there is hers to do. emailTags.js puts it on and takes it off like any other; this says who for.
//   · By address: one marked person covers everybody at it.
//   · It reaches people already in the tool, in one of the chosen groups or not, at night too. It never adds anybody.
//   · It comes off only when somebody on file is at the address and nobody at it is marked. Moved to the Trash, or given a new
//     address, is not the mark being taken off: taking the tag off then would get a marked person asked.
"use strict";
const { keyOf, pages } = require("./emailTags");

const lc = e => String(e || "").trim().toLowerCase();

// `everyone` is every record, the Trash included. marked: addresses of people on file who are marked. stays: where a tag Steward
// put on is left alone.
function marksIn(everyone) {
  const marked = new Set(), onFile = new Set(), inTrash = new Set();
  for (const p of everyone) {
    const e = lc(p.email);
    if (!e) continue;
    if (!p.inTrash) onFile.add(e);
    if (p.noAsk) (p.inTrash ? inTrash : marked).add(e);
  }
  return { marked, stays: e => marked.has(e) || inTrash.has(e) || !onFile.has(e) };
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

module.exports = { marksIn, alreadyThere };
