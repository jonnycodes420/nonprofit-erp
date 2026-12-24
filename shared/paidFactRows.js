// shared/paidFactRows.js · THE FACTS A THANK-YOU SHOWS AFTER A PAYMENT, a gift's (FIX-74 item 6) or a membership's (FIX-90).
const LONG_DATE = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
export function giftFactRows(c) {
  if (!c) return [];
  const rows = [];
  if (c.amountWords) rows.push({ key: "amount", label: "Amount", value: c.amountWords });
  if (c.often) rows.push({ key: "often", label: "How often", value: c.often });
  if (c.fund) rows.push({ key: "fund", label: "Fund", value: c.fund });
  if (c.reference) rows.push({ key: "receipt", label: c.referenceKind === "receipt" ? "Receipt number" : "Your reference", value: c.reference });
  if (c.monthly && /^\d{4}-\d{2}-\d{2}$/.test(String(c.nextCharge || ""))) rows.push({ key: "next", label: "Next charge", value: LONG_DATE.format(new Date(c.nextCharge + "T00:00:00Z")) });
  return rows;
}

// FIX-90 item 3 · THE SAME FACTS AFTER A MEMBERSHIP (server/memberships/embed.js joinConfirmation), and whether the page may
// stop asking. The first look can come before the payment is written, or before its receipt is numbered: the page asks
// again until the number it shows is the one to quote.
export const NO_RENEWAL = "This doesn't renew by itself.";
export const membershipFactRows = c => giftFactRows({ ...c, often: null, fund: null });
export function referenceReady(c, receiptComing = false) {
  return !!(c && c.landed && c.reference && !(receiptComing && c.referenceKind === "gift"));
}
