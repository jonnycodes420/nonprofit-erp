// scripts/seed/fix108-finished.js · FIX-108. HARBORLIGHT'S LAST 30 DAYS OF GIFTS, MOSTLY FINISHED.
//
// Home says how many of the last 30 days' gifts are thanked, receipted and on the books. The demo thanked 48 of them days
// late, made no receipt for any, and never posted the ones from fundraising pages. Now all but five are finished, most of
// them on the day they came in, and the five show each step the card offers:
//   · Halvorsen Family Foundation's $7,500, last night: its thank-you is drafted (home2-days.js)
//   · the newest drafted gift of the three stories in seed-demo.js: a thank-you to read, and a receipt to make if it is $250
//   · a gift of $250 or more, thanked, with no receipt
//   · a gift thanked and not on the books
//   · a gift nobody has thanked, with no letter drafted
//
// Every receipt is a real row with its own number and PDF, made the way the server makes one, and none is marked sent.
// Runs after home2-days.js, on a freshly built demo. Its own gifts only: the last 30 days, already on file.
"use strict";
const FG = require("../../shared/numbers/finishedGifts");
const { renderReceiptPdf } = require("../../server/receipts/receiptPdf");

const DANA = ["u_b72demo", "Dana Reyes"];
// Hours from arriving to thanked, in order: mostly within the day, some the next day or later.
const HOURS = [2, 1, 3, 2, 26, 1, 2, 4, 1, 50, 3, 2, 1, 74, 2, 3];

async function seedFinished(q, ORG, { TODAY, TZ, orgTime, defaultFundSql }) {
  const run = (sql, args) => { let n = 0; return q(sql.replace(/\?/g, () => `$${++n}`), args); };   // the shared rules bind with "?"
  const from = orgTime.addDays(TODAY, -29);
  const [org] = await q(`SELECT * FROM orgs WHERE id=$1`, [ORG]);
  const asks = await FG.asksOf(run, ORG);
  if (!asks.receipts || !asks.books) throw new Error("fix108 seed: Harborlight should have tax receipts and posting turned on");
  const w = { from, to: TODAY, start: from };
  const all = (await FG.gifts(run, ORG, w, asks, "all")).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
  const drafted = new Map((await q(`SELECT gift_id, id FROM thank_you_drafts WHERE org_id=$1 AND sent_at IS NULL`, [ORG])).map(r => [r.gift_id, r.id]));

  // ── The five that aren't finished ─────────────────────────────────────────
  const recent = orgTime.addDays(TODAY, -7), left = new Map();
  const leave = (kind, list) => {
    const g = list.find(x => !left.has(x.id));
    if (!g) throw new Error(`fix108 seed: no gift for "${kind}"`);
    left.set(g.id, kind);
  };
  const big = [...all].sort((a, b) => Number(b.amount) - Number(a.amount) || (a.id < b.id ? -1 : 1));
  const plain = big.filter(g => !drafted.has(g.id) && g.date >= recent && g.date < TODAY);
  leave("letter", all.filter(g => drafted.get(g.id) === "h2_b72_halvorsen"));
  leave("letter", [...all].reverse().filter(g => String(drafted.get(g.id) || "").startsWith("ty_b72_")));
  leave("receipt", plain.filter(g => g.needs_receipt && Number(g.amount) <= 1000));
  leave("books", plain.filter(g => !g.needs_receipt));
  leave("none", plain.filter(g => !g.needs_receipt));

  // ── Everything else, thanked, posted and receipted ────────────────────────
  let made = 0;
  for (const [i, g] of all.entries()) {
    const kind = left.get(g.id), waits = kind === "letter" || kind === "none", hour = 9 + (i * 7) % 8;
    // The Halvorsen gift keeps the hour it came in.
    const came = kind === "letter" ? "received_at" : `LEAST(NOW(), ($3::date + ($4 || ' hours')::interval) AT TIME ZONE $5)`;
    await q(`UPDATE gifts SET received_at = ${came},
                    thanked_at = CASE WHEN $6::int IS NULL THEN NULL ELSE LEAST(NOW(), (($3::date + ($4 || ' hours')::interval) AT TIME ZONE $5) + ($6 || ' hours')::interval) END
              WHERE id=$1 AND org_id=$2`, [g.id, ORG, g.date, String(hour), TZ, waits ? null : HOURS[i % HOURS.length]]);
    if (kind === "books") await q(`DELETE FROM fin_transactions WHERE org_id=$1 AND gift_id=$2`, [ORG, g.id]);
    else {
      await q(`INSERT INTO fin_transactions (id,org_id,date,description,vendor_donor,amount,type,account_id,fund_id,donor_id,source,gift_id)
               SELECT 'ft_' || g.id, g.org_id, g.date, 'Gift from ' || d.name, d.name, g.amount, 'income', 'acct_b72demo', COALESCE(g.fund_id, ${defaultFundSql}), g.donor_id, 'seed', g.id
                 FROM gifts g JOIN donors d ON d.id = g.donor_id WHERE g.org_id = $1 AND g.id = $2
               ON CONFLICT (gift_id) WHERE gift_id IS NOT NULL DO NOTHING`, [ORG, g.id]);
      await q(`UPDATE fin_transactions SET created_at = LEAST(NOW(), ($3::date + ($4 || ' hours')::interval) AT TIME ZONE $5) WHERE org_id=$1 AND gift_id=$2`, [ORG, g.id, g.date, String(hour), TZ]);
    }
    if (g.needs_receipt && !kind) { await receiptFor(q, org, g, hour, { TZ, orgTime }); made++; }
  }

  // Not one of these is a guess: the card's own rule reads them back.
  const n = await FG.counts(run, ORG, w, asks);
  if (n.toFinish !== left.size || n.total !== all.length) throw new Error(`fix108 seed: ${n.finished} of ${n.total} gifts are finished, not ${all.length - left.size} of ${all.length}`);
  if (!n.sameDay || n.sameDay === n.finished) throw new Error(`fix108 seed: ${n.sameDay} of ${n.finished} were finished the day they came in; the demo shows some of each`);
  console.log(`[seed] FIX-108: ${n.finished} of ${n.total} gifts from the last 30 days are finished, ${n.sameDay} the day they came in; ${made} receipts made and none sent; ${left.size} still to finish`);
}

// One gift's receipt: the server's own snapshot (server/boot/helpers-3.js issueGiftReceiptNow) and its PDF. The demo's recent
// gifts are money with nothing given in return, so nothing is taken off and there is no property to describe.
async function receiptFor(q, org, g, hour, { TZ, orgTime }) {
  const [gift] = await q(`SELECT * FROM gifts WHERE id=$1 AND org_id=$2`, [g.id, org.id]);
  const [donor] = await q(`SELECT * FROM donors WHERE id=$1 AND org_id=$2`, [g.donor_id, org.id]);
  if (gift.quid_pro_quo_value || require("../../server/receipts/receiptParts").nonCash(gift)) throw new Error(`fix108 seed: gift ${g.id} is not plain money, so its receipt needs more than this`);
  const [{ receipt_counter: count }] = await q(`UPDATE orgs SET receipt_counter = COALESCE(receipt_counter, 0) + 1 WHERE id=$1 RETURNING receipt_counter`, [org.id]);
  const number = `${g.date.slice(0, 4)}-${String(count).padStart(5, "0")}`, amount = Number(g.amount);
  const { methodValue } = await import("../../shared/giftMethods.js"), { publicEin } = await import("../../shared/placeholderCopy.js");
  const snapshot = {
    type: "gift", orgLegalName: org.legal_name || org.name, orgAccent: org.brand_primary || null, orgAccentFg: "#ffffff", orgLogo: null,
    orgEin: publicEin(org.ein), orgAddress: org.receipt_address || "", signatureName: org.receipt_signature_name || "", signatureTitle: org.receipt_signature_title || "",
    customMessage: "", taxLanguage: org.tax_language || null, receiptNumber: number, issueDate: orgTime.formatCivil(g.date), donorName: donor.name,
    ...(await require("../../server/receipts/receiptParts").donorBlock(donor)), giftDate: orgTime.formatCivil(g.date), giftDateRaw: g.date,
    amount, deductibleAmount: amount, paymentMethod: methodValue(gift.payment_method) || "", quidProQuoDesc: null, quidProQuoValue: null, demo: true,
  };
  const pdf = await renderReceiptPdf(snapshot);
  await q(`INSERT INTO receipts (id,org_id,donor_id,gift_id,type,receipt_number,amount,deductible_amount,snapshot,pdf_data,created_at,created_by,created_by_name)
           VALUES ($1,$2,$3,$4,'gift',$5,$6,$6,$7,$8,LEAST(NOW(), ($9::date + ($10 || ' hours')::interval) AT TIME ZONE $11),$12,$13)`,
    [`rcpt_${g.id}`, org.id, g.donor_id, g.id, number, amount, JSON.stringify(snapshot), pdf.toString("base64"), g.date, String(hour), TZ, ...DANA]);
  await q(`UPDATE gifts SET acknowledgement_sent=true, acknowledgement_sent_at=COALESCE(acknowledgement_sent_at, (SELECT created_at FROM receipts WHERE id=$3)) WHERE id=$1 AND org_id=$2`, [g.id, org.id, `rcpt_${g.id}`]);
}

module.exports = { seedFinished };
