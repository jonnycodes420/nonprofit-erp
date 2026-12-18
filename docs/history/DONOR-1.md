# DONOR-1 · Public pages, four looks, and every line true (17–18 Dec 2026)

Jonathan's mockups (Public pages with tabs, Templates, Brand and photos, and the four looks drawn for two made-up orgs) asked
for one place for every page a supporter sees, and giving pages that look like the org rather than like Steward.

- **The look is part of the design.** `design.look` drafts and publishes with the rest of the page, so the editor's History,
  Revert and Publish already cover it, and Classic (today's page) stays the default: nobody's live page changed on deploy.
- **The org's colours win, and AA wins over the org.** Mapping Ground onto the existing primary colour gave a mid-tone ground
  that made Harborlight's brass accent fail on every look, so Ground is its own setting. A colour that can't be read is
  walked toward ink or white until it passes (4.5 for words, 3 for the button), on that look only, and Brand says so in a
  sentence. Even the Evening look's own default button failed 3:1 on its ground; it is adjusted like anyone's.
- **Where the mockups and the rules disagree, the rules won.** The mockups print "501(c)(3) nonprofit": Steward doesn't store
  the IRS subsection, so the tax line is the legal name and EIN only. They show stock smiling faces: a look never shows a
  stock photo, which sets aside EDITOR-1's "there is always a photo" for looks (a calm gradient instead). They show a
  "100% goes to" line on every page: it shows only in the org's own words.
- **Being honest reached Classic too.** The tax and donor-advised-fund lines on Classic now need the receipt address as well
  as the EIN: the YEAREND-2 gate, one rule for every look.
- **The fee foots because it is one sum.** The look's button total is `grossUpCents` at `coverFeePayload`'s rate, the same
  function and rate the checkout charges; the test asks the Stripe mock what it was asked for.
- **Money doesn't read other products' tables.** Events, membership levels and thank-you templates reach Public pages through
  readers each product owns, handed over in boot, as ONBOARD-6 did with January.
