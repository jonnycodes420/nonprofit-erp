// client/src/lib/fundChoice.js · MONEY-5 item 5. WHAT THE GIFT FORM'S FUND BOX SAYS, AND WHAT IT SENDS.
//
// The value is { fund_id, split, lines: [{ fundId, amount }] } (FundField.jsx). Plain JS, so the gift
// form's suite reads the same rule the form draws.
//
// Fleet (11 to 12 Dec): "The gift Edit form pre-selects the default fund on a no fund gift, so saving an
// untouched edit would assign General Operating." On a NEW gift the empty choice is the org's default
// (recordGift puts a gift with no fund there), so it says so. On an EDIT it is the gift's own state,
// NO_FUND_LABEL, and an untouched save sends that state back, which the server reads as "keep it".

import { NO_FUND_LABEL } from "../../../shared/giftWords.js";   // FIX-90 item 4: one word for it
export { NO_FUND_LABEL };
export const emptyFund = () => ({ fund_id: "", split: false, lines: [] });
// FIX-264: one line alone is no split. The gift is an ordinary one on that line's fund, and its next save clears the line.
export const fundFromGift = g => (Array.isArray(g.fund_lines) && g.fund_lines.length > 1
  ? { fund_id: g.fund_id || "", split: true, lines: g.fund_lines.map(l => ({ fundId: l.fundId, amount: String(Number(l.amount)) })) }
  : { fund_id: ((g.fund_lines || [])[0] || {}).fundId || g.fund_id || "", split: false, lines: [] });

// FIX-170: the funds a list offers for new gifts. One that was put away (merged or retired) is left out, unless it is the
// one already chosen on this record, so an open form never loses it. Filters and reports keep every fund: old gifts are there.
export const fundsToOffer = (funds, ...chosen) => {
  const keep = new Set(chosen.flat().filter(Boolean).map(String));
  return (funds || []).filter(f => !f.retired_at || keep.has(String(f.id)));
};

// The words on the box's empty choice. `def` is the org's default fund, when it has one.
export function emptyFundLabel(def, { editing = false } = {}) {
  if (editing) return NO_FUND_LABEL;
  return def ? `Fund: ${def.name} (your default)` : "Fund: your default";
}

// The body the gift routes take: { fund_id } or { fundLines }. An edit sends the fund as the form holds
// it; the empty choice is "" (no fund), never the default's id.
export function fundBody(v, { editing = false } = {}) {
  if (v && v.split) return { fundLines: v.lines.map(l => ({ fundId: l.fundId, amount: Number(l.amount) })) };
  return editing ? { fund_id: (v && v.fund_id) || "", fundLines: null } : { fund_id: (v && v.fund_id) || "" };
}
