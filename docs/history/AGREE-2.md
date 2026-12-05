# AGREE-2 · The Customer Agreement says what an order actually does

Jonathan read the Agreement (2026-12-03) the night an order went out and found parts of it out of date.

- §2 said the setup fee is charged when you sign up and is "the only thing charged that day". Since ORDER-2 an order charges $0 at signing and adds the setup fee to the first invoice (`server/onboard/startComplete.js`). The close link still charges it at checkout (`server/billing/closeLink.js`), so the new text names both.
- "At any point in those thirty days" assumed a 30-day trial. Orders start on their own date, so it now reads "before your first-charge date".
- §6 refunded "any prepaid month"; yearly plans are the norm, so it is now "any period you have paid for and not used".
- "Price changes" read against "Steward never changes what you pay without your agreement". List-price changes now apply from the next renewal on a yearly plan, and an order's price holds for its term.
- The developer paragraph (closeLink.js, terms_acceptances, sha256) and "the Agent" came out of the customer's text; Atlas is named instead. §5 no longer says "one person's company" or support "directly, to Jonathan", since the team is growing.

The §2 table, the record rule and "ten times the monthly price" are unchanged, so `tests/agree1-contract.test.js` and `tests/lib/agreementTable.js` hold as they were. VERSION is 2026-12-05 in the same commit. Open orders show the new text on their next load and are signed under it (AGREE-1 §3).
