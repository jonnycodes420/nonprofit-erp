// server/give/startForm.js · FIX-289. ONE FORM, ONE KEY, for "one note a form at most", in all the places that ask it
// (checkout.js: the list, its draft, the send; giftStartSteps.js: the Thread's steps). The giving page, else the address. The
// organization's own form is '' whether it was saved as /give/<organization> or not at all. `a`: the gift_starts alias.
"use strict";
const formKeySql = a => `COALESCE(${a}.giving_page_id, CASE WHEN ${a}.form_path ~ '^/give/[^/]+$' THEN '' ELSE ${a}.form_path END, '')`;
// ...and its name: as saved, else (a record from before FIX-289) the page's own title.
const formNameSql = a => `COALESCE(${a}.form_name, (SELECT fp.title FROM giving_pages fp WHERE fp.id = ${a}.giving_page_id AND fp.org_id = ${a}.org_id))`;
module.exports = { formKeySql, formNameSql };
