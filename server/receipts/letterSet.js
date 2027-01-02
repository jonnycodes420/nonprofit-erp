// server/receipts/letterSet.js · BUILD-98's letter batch, moved from
// server/outreach/thanks.js by LETTERS-1 so the event and campaign letters
// (letters.js) and the acknowledgment queue print through one path.
//
// The gifts, grouped into one letter per donor. Every id is checked against
// this org; a foreign id is simply not found. What LETTERS-1 added:
//   * a template uploaded from Word carries a `layout`, filled per donor;
//   * the signature image (the receipt signer's, else the printer's own);
//   * {{event_name}}, {{campaign_name}}, {{deductible_amount}}, {{today}};
//   * `excludeDoNotContact`: the event letters leave out, by name, a person
//     marked do not contact or do not mail (the acknowledgment queue keeps
//     BUILD-98's rule: it starts them unticked, and a person can tick one).
"use strict";
const BACK = require("../donors/addressMark");
const { GIFT_FUND_NAME, GIFT_FUND_UNNAMED } = require("../shared/publicFacts");

const { unprinted, GOODS_UNPRINTED } = require("../shared/unprinted");

function makeLetterSet({ query, ACK_READY, donorFacingOrgName }) {
  async function ackOrg(orgId) {
    const [o] = await query(
      `SELECT id, name, legal_name, receipt_address, receipt_signature_name, receipt_signature_title, receipt_signature_image,
              logo_data, brand_accent, brand_accent_fg, ack_backlog_days FROM orgs WHERE id=?`, [orgId]);
    if (!o) return null;
    const display = await donorFacingOrgName(orgId, o.name || "").catch(() => o.name || "");
    return { ...o, display };
  }

  // Steward's own letter, chosen by this id. An own letter's id starts alt_, so none can be it.
  const standardLetter = ACK => ({ id: "standard", name: "Standard thank-you", body: ACK.DEFAULT_ACK_TEMPLATE, is_default: false, builtIn: true });
  // FIX-238: every letter she can choose, Steward's own included, and the one that prints when nobody chooses.
  // ackTemplate decides that one, so the box and the paper can't differ. It comes first: an older page shows the
  // first and sends nothing.
  async function letterChoices(orgId) {
    const ACK = await ACK_READY;
    const own = await query(`SELECT id, name, body, is_default, created_by_name, updated_at, (layout IS NOT NULL) AS from_word, source_name, not_carried
                               FROM ack_letter_templates WHERE org_id=? ORDER BY name, created_at`, [orgId]);
    const startId = (await ackTemplate(orgId, null)).id;
    return { startId, templates: [...own, standardLetter(ACK)].map(t => ({ ...t, is_default: t.id === startId })).sort((a, b) => Number(b.is_default) - Number(a.is_default)) };
  }

  async function ackTemplate(orgId, templateId) {
    const ACK = await ACK_READY;
    if (templateId === "standard") return standardLetter(ACK);
    // Only a template somebody MARKED default stands in for "no choice". Taking
    // whichever saved template came first would print the wrong letter.
    const asked = templateId || null;
    const [t] = await query("SELECT * FROM ack_letter_templates WHERE org_id=? AND CASE WHEN ?::text IS NULL THEN is_default ELSE id=? END ORDER BY created_at ASC LIMIT 1", [orgId, asked, asked]);
    if (asked) return t || null;
    return t || standardLetter(ACK);
  }

  // The signer rule (BUILD-98) is unchanged: the org's receipt signer, else the
  // person printing. The signature image follows the name: the org's when the
  // org's signer signs, the printer's own when they do.
  async function signerOf(org, userId) {
    const [me] = userId ? await query("SELECT name, signature_image FROM users WHERE id=?", [userId]) : [];
    if (org.receipt_signature_name) return { name: org.receipt_signature_name, title: org.receipt_signature_title || "", image: org.receipt_signature_image || null };
    return { name: (me && me.name) || "", title: "", image: (me && me.signature_image) || null };
  }

  async function ackLetterSet(orgId, giftIds, templateId, { addressesOnly = false, userId = null, excludeDoNotContact = false, today = "", word = false } = {}) {
    const ACK = await ACK_READY;
    const L = require("./letterDoc"), PARTS = require("./receiptParts");
    const D = require("../../shared/numbers/deductible"), { deductibleElsewhere, CAME } = require("../../shared/numbers/deductibleElsewhere");
    const ids = [...new Set((Array.isArray(giftIds) ? giftIds : []).map(String).filter(Boolean))].slice(0, 1000);
    if (!ids.length) return { error: "Choose the gifts to write letters for." };
    const tpl = await ackTemplate(orgId, templateId);
    if (!tpl) return { notFound: true };
    let layout = null;
    if (tpl.layout) { try { layout = typeof tpl.layout === "string" ? JSON.parse(tpl.layout) : tpl.layout; } catch { layout = null; } }
    // FIX-277: a letter saved with {first name} in it prints for nobody. Labels carry no words of hers, so they still print.
    const why = addressesOnly || tpl.builtIn ? "" : L.cannotPrint(tpl.body, layout);
    if (why) return { error: why };
    const org = await ackOrg(orgId);
    const rows = await query(
      `SELECT g.id, g.donor_id, g.amount, g.date, g.tribute_type, g.tribute_name, ${GIFT_FUND_NAME("g")} AS fund, ${GIFT_FUND_UNNAMED("g")} AS fund_unnamed, g.quid_pro_quo_value, g.deductible_amount,
              g.type, g.payment_method, g.notes, g.external_id, g.also_external_ids,
              ev.name AS event_name, cp.name AS campaign_name,
              d.name, d.kind, d.salutation, d.address, d.address2, d.city, d.state, d.zip, d.country, d.deceased, d.do_not_contact, d.do_not_mail, d.address_unmailable
         FROM gifts g JOIN donors d ON d.erased_at IS NULL AND d.id = g.donor_id AND d.org_id = g.org_id
         LEFT JOIN events ev ON ev.id = g.event_id AND ev.org_id = g.org_id
         LEFT JOIN campaigns cp ON cp.id = g.campaign_id AND cp.org_id = g.org_id
        WHERE g.org_id=? AND g.id = ANY(?) AND d.deleted_at IS NULL
        ORDER BY d.name, g.date`, [orgId, ids]);
    await require("../core/livingSpouse").greetable(orgId, rows, { id: "donor_id" });   // FIX-302: a saved greeting that names the dead
    const byDonor = new Map(), property = await require("../core/propertyWords").ofGifts(query, orgId, ids);   // FIX-301
    for (const r of rows) {
      const e = byDonor.get(r.donor_id) || { donor: r, gifts: [], rows: [] };
      // FIX-301: a gift of property is named, never valued. The statement's rule (statementTotals.js) for one that went back:
      // a return, or property that all went back, is not in the letter; one partly returned says so.
      const own = property.get(r.id);
      if (own && own.all) { e.returned = [...(e.returned || []), r.id]; byDonor.set(r.donor_id, e); continue; }
      e.rows.push(r);
      e.gifts.push({ id: r.id, amount: r.amount, date: r.date, fund: r.fund, fundUnnamed: r.fund_unnamed, tributeType: r.tribute_type, tributeName: r.tribute_name,
                     qpqValue: r.quid_pro_quo_value, deductible: r.deductible_amount, event: r.event_name, campaign: r.campaign_name,
                     given: own ? own.given : null, partReturned: !!own && own.part, noValue: PARTS.NO_VALUE_SENTENCE,
                     // NUMBERS-9 item 2: the one deductible rule (shared/numbers/deductible.js), read by the letter's words too
                     deductibleCents: D.giftDeductibleCents(r), elsewhere: own ? "" : CAME[deductibleElsewhere(r)] || "" });   // FIX-180: why none of it is, in words
      byDonor.set(r.donor_id, e);
    }
    // Never blank: an unsigned letter is not posted.
    const signer = await signerOf(org, userId);
    // FIX-316: a letter greets the couple the profile says it does
    const spouses = addressesOnly ? new Map() : await require("../core/atAddress").spousesOnPaper(orgId, [...byDonor.keys()]);
    const orgFields = { name: org.display, signer: signer.name, signerTitle: signer.title };
    const letters = [], skipped = [];
    for (const { donor, gifts, rows: theirs, returned } of byDonor.values()) {
      const giftIdsHere = gifts.length ? gifts.map(g => g.id) : returned;
      // A letter to somebody who has died is not a thank-you; it goes to the
      // family by hand, and the batch says so rather than printing it.
      if (donor.deceased) { skipped.push({ donorId: donor.donor_id, name: donor.name, giftIds: giftIdsHere, why: "marked deceased" }); continue; }
      if (excludeDoNotContact && donor.do_not_contact) { skipped.push({ donorId: donor.donor_id, name: donor.name, giftIds: giftIdsHere, why: "marked do not contact" }); continue; }
      if (excludeDoNotContact && donor.do_not_mail) { skipped.push({ donorId: donor.donor_id, name: donor.name, giftIds: giftIdsHere, why: "marked do not mail" }); continue; }   // FIX-123
      if (BACK.held(donor)) { skipped.push({ donorId: donor.donor_id, name: donor.name, giftIds: giftIdsHere, why: BACK.WHY }); continue; }   // FIX-183: ticked or not, letter or label
      const address = ACK.addressLines(donor);
      if (!address) { skipped.push({ donorId: donor.donor_id, name: donor.name, giftIds: giftIdsHere, why: "no postal address on file" }); continue; }
      const cant = word ? null : unprinted(donor.name, address);
      if (cant) { skipped.push({ donorId: donor.donor_id, name: donor.name, giftIds: giftIdsHere, why: cant, letters: true }); continue; }
      // Labels need an address and nothing else; a template the gift cannot fill
      // must not cost somebody their envelope.
      if (addressesOnly) { letters.push({ donorId: donor.donor_id, name: donor.name, address, text: "", giftIds: giftIdsHere, totalCents: 0 }); continue; }
      if (returned) skipped.push({ donorId: donor.donor_id, name: donor.name, giftIds: returned, why: `a gift of property here was returned${gifts.length ? ", so the letter leaves it out" : ""}` });
      if (!gifts.length) continue;
      if (gifts.some(g => g.given === "")) { skipped.push({ donorId: donor.donor_id, name: donor.name, giftIds: giftIdsHere, why: "a gift of property here has no description; add one on the gift first" }); continue; }
      const goods = word ? null : gifts.some(g => g.given && unprinted("", [], [g.given]));   // FIX-312: which words, so she knows where to change them
      if (goods) { skipped.push({ donorId: donor.donor_id, name: donor.name, giftIds: giftIdsHere, why: GOODS_UNPRINTED, letters: true }); continue; }
      const fields = ACK.letterFields({ donor: { ...donor, spouse_name: spouses.get(donor.donor_id) }, gifts, org: orgFields, today });
      const r = ACK.renderLetter(tpl.body, fields);
      if (r.missing.length) {
        const why = r.missing.includes("gift_date") && fields._undated
          ? `${fields._undated === 1 ? "a gift here has" : `${fields._undated} gifts here have`} no date; set the date on the gift first`
          : r.missing.length === 1 && r.missing[0] === "fund" && gifts.some(g => g.fundUnnamed) ? "the fund has no name for donors; add it under Finance, Funds"   // FIX-236
          : r.missing.includes("deductible_amount") ? "a gift of property has no deductible amount to state; choose a letter without one"   // FIX-301
          : `nothing to put in ${r.missing.map(k => `{{${k}}}`).join(", ")}`;
        skipped.push({ donorId: donor.donor_id, name: donor.name, giftIds: giftIdsHere, why }); continue;
      }
      // HOME-3: what was received in exchange, and what is deductible, under every letter that needs it
      // FIX-180: and a letter whose own words state the deductible amount says why it is $0.00
      const under = fields._goodsServices || (fields._elsewhere && ACK.templateTokens(tpl.body).includes("deductible_amount") ? fields._elsewhere : "");
      const text = under ? `${r.text}\n\n${under}` : r.text;
      const said = word ? null : unprinted("", [], [text, org.display, org.receipt_address, signer.name, signer.title]);
      if (said) { skipped.push({ donorId: donor.donor_id, name: donor.name, giftIds: giftIdsHere, why: said, letters: true }); continue; }
      const deductibleCents = D.deductibleAcross(theirs.filter((_, i) => gifts[i].given == null)).deductibleCents;   // NUMBERS-9 item 2: = the letter's own "In all" line
      letters.push({ donorId: donor.donor_id, name: donor.name, address, text, giftIds: giftIdsHere, totalCents: fields._totalCents, deductibleCents, property: gifts.filter(g => g.given != null).length,
                     signer: signer.name, goodsServices: under, elsewhere: gifts.some(g => g.elsewhere), layout: layout ? L.fillLayout(layout, fields) : null });
    }
    const found = new Set(rows.map(r => r.id));
    return { template: { id: tpl.id, name: tpl.name, builtIn: !!tpl.builtIn, fromWord: !!layout }, org, signer, letters, skipped,
             notFound: ids.filter(id => !found.has(id)).length };
  }

  return { ackOrg, letterChoices, ackTemplate, ackLetterSet, signerOf };
}

module.exports = { makeLetterSet };
