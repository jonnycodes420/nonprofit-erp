// server/shared/publicFacts.js · DONOR-1. WHAT PUBLIC PAGES ASKS OF CORE.
//
// Public pages (server/give/publicPages.js, Money) shows an org's pages, its brand
// and its photos. The org's own record, its funds and its photo library are Core's,
// so Core reads and writes them here and Money calls these functions: Money's SQL
// names none of Core's tables (docs/architecture/products.json, `core.org`, `core.funds`,
// `core.media`).
"use strict";
const { query, run } = require("../../db");

// Whether the org can take a gift now, and its public address.
async function orgPayState(orgId) {
  const [o] = await query(`SELECT org_slug, org_kind, stripe_connected, stripe_account_id, stripe_charges_enabled, stripe_refused_at FROM orgs WHERE id = ?`, [orgId]);
  return o || null;
}

// The words every public page uses that live on the org record.
async function orgPageWords(orgId) {
  const [o] = await query(
    `SELECT name, legal_name, ein, receipt_address, receipt_signature_name, receipt_signature_title, full_gift_line, sending_from_email, logo_data
       FROM orgs WHERE id = ?`, [orgId]);
  return o || null;
}

async function saveOrgPageWords(orgId, { fullGiftLine, signer, clearLogo } = {}) {
  if (fullGiftLine !== undefined) await run(`UPDATE orgs SET full_gift_line = ? WHERE id = ?`, [fullGiftLine || null, orgId]);
  if (signer) await run(`UPDATE orgs SET receipt_signature_name = ?, receipt_signature_title = ? WHERE id = ?`, [signer.name || null, signer.title || null, orgId]);
  if (clearLogo) await run(`UPDATE orgs SET logo_data = NULL WHERE id = ?`, [orgId]);
}

// FIX-82 item 3 · A DONOR NEVER SEES AN INSIDE NAME. The name a donor reads is the fund's public name, and only that:
// a fund without one isn't offered on a page and isn't named to a donor anywhere (fin_funds.name is the books' word,
// "4010 Gen Op Unrestr"). Every donor-facing read of a fund name goes through DONOR_FUND_NAME.
const DONOR_FUND_NAME = (alias = "") => `NULLIF(TRIM(${alias ? alias + "." : ""}public_name), '')`;
// FIX-236: where the gift `g` went, for a donor to read. A gift split between funds (gift_fund_lines; gifts.fund_id is only its largest
// part) went to no one of them, so it has a name only when every part's fund has that same one.
const GIFT_PARTS = (what, g) => `(SELECT ${what} FROM ${require("../../shared/numbers/fundLines").GIFT_FUND_ROWS(g)} gp LEFT JOIN fin_funds pf ON pf.id = gp.fund_id AND pf.org_id = ${g}.org_id)`;
const GIFT_FUND_NAME = g => GIFT_PARTS(`CASE WHEN COUNT(*) = COUNT(${DONOR_FUND_NAME("pf")}) AND COUNT(DISTINCT ${DONOR_FUND_NAME("pf")}) = 1 THEN MIN(${DONOR_FUND_NAME("pf")}) END`, g);
const GIFT_FUND_UNNAMED = g => GIFT_PARTS(`COALESCE(BOOL_OR(gp.fund_id IS NOT NULL AND ${DONOR_FUND_NAME("pf")} IS NULL), FALSE)`, g);   // a part's fund has no name for donors
const GIFT_SPLIT = g => GIFT_PARTS("COUNT(*) > 1", g);
// Map gift id → { name, split, fundId }, read with the caller's own connection.
async function giftFunds(q, orgId, giftIds) {
  const rows = await q(`SELECT g.id, g.fund_id, ${GIFT_FUND_NAME("g")} AS name, ${GIFT_SPLIT("g")} AS split FROM gifts g WHERE g.org_id = ? AND g.id = ANY(?::text[])`, [orgId, giftIds]);
  return new Map(rows.map(r => [r.id, { name: r.name, split: r.split, fundId: r.fund_id || null }]));
}
const giftFundName = async (orgId, giftId) => ((await giftFunds(query, orgId, [giftId])).get(giftId) || {}).name || null;
// Every name the org's funds have, a donor's and the books', longest first.
async function everyFundName(orgId) {
  const rows = await query(`SELECT TRIM(name) AS n FROM fin_funds WHERE org_id = ? UNION SELECT ${DONOR_FUND_NAME()} FROM fin_funds WHERE org_id = ?`, [orgId, orgId]);
  return rows.map(r => r.n).filter(Boolean).sort((a, b) => b.length - a.length);
}
// Every fund of the org with the name a donor reads ("" for one without a public name, so a form keeps its routing
// but never shows it), for the form spec (shared/formConfig.js offers only the named ones).
async function fundsForDonors(orgId, { retired = true } = {}) {
  return query(`SELECT id, COALESCE(${DONOR_FUND_NAME()}, '') AS name, restricted, description FROM fin_funds WHERE org_id = ?${retired ? "" : " AND retired_at IS NULL"} ORDER BY 2 ASC`, [orgId]);
}
// The funds a page may offer a donor: the named ones only.
async function offeredFunds(orgId) {
  return (await fundsForDonors(orgId, { retired: false })).filter(f => f.name);
}
// FIX-74 item 6: the one fund name a donor reads, for the thank-you. FIX-82: never the inside name.
async function fundPublicName(orgId, fundId) {
  if (!fundId) return null;
  const [f] = await query(`SELECT ${DONOR_FUND_NAME()} AS n FROM fin_funds WHERE id = ? AND org_id = ?`, [fundId, orgId]);
  return f ? f.n : null;
}

async function fundNames(orgId) {
  const rows = await query(`SELECT id, name FROM fin_funds WHERE org_id = ?`, [orgId]);
  return Object.fromEntries(rows.map(r => [String(r.id), r.name]));
}

// The org's photo library, newest first; each with the address a page uses.
async function libraryPhotos(orgId, limit = 500) {
  const rows = await query(
    `SELECT id, title, alt, asset_id, width, height FROM media_items
      WHERE org_id = ? AND kind = 'photo' AND removed_at IS NULL ORDER BY created_at DESC, id DESC LIMIT ?`, [orgId, limit]);
  return rows.map(r => ({ id: r.id, title: r.title || "", alt: r.alt || "", url: `/portal-assets/${r.asset_id}`, width: r.width, height: r.height }));
}

module.exports = { orgPayState, orgPageWords, saveOrgPageWords, fundNames, fundPublicName, DONOR_FUND_NAME, GIFT_FUND_NAME, GIFT_FUND_UNNAMED, GIFT_SPLIT, giftFunds, giftFundName, everyFundName, fundsForDonors, offeredFunds, libraryPhotos };
