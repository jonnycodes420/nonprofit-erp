// POLISH-5 · THE TAX RECEIPTS BADGE READS THE SWITCHES. It said "Enabled"
// whenever the legal details were saved, even with both receipt switches
// (gift receipts, year-end statements) off, so nothing was going out. Now it
// says what is actually sent. JSX-free so a suite can import it.
//   detailsOn: the org's receipts_enabled (the Enable receipts button)
//   types:     the mail types (lib/mailTypes.js); null while they load
//   mailOn:    the org's master (Settings, Automatic email). FIX-73 item 6: while it is off both switches are drawn off, so
//              the badge over them is off too; it read the saved choices alone and said "On" above two off switches.
export function receiptBadge(detailsOn, types, mailOn = true) {
  if (!detailsOn) return { on: false, words: "Off" };
  if (!types) return { on: false, words: "Checking" };
  if (!mailOn) return { on: false, words: "Off: email is off" };
  const on = key => !!(types.find(t => t.key === key) || {}).on;
  const gift = on("gift_receipt"), year = on("year_end");
  if (gift && year) return { on: true, words: "On" };
  if (gift) return { on: true, words: "Gift receipts on" };
  if (year) return { on: true, words: "Year-end on" };
  return { on: false, words: "Off: both switches are off" };
}
