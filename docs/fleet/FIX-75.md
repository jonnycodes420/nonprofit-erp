- **FIX-75-F1** · On a made-up person, record a $100 check by hand, then the same $100 check on the same day again, on the same record and on a second record of the same name: each asks "Same gift? You recorded $100 by check on <day>." with "It's a second gift" and "Don't add it". "Don't add it" saves nothing; a $100 by card is not asked.
- **FIX-75-F2** · F8 Duplicate Person (three records, $140 of real gifts): Data health lists the pairs with "same name, and both hold the same $100 check gift", the thank-you queue shows ONE draft for $140, and it opens with "This may be the same person as F8 Duplicate Person (2) and F8 Duplicate Person (3). Merge first?" with Merge first; sending takes one more click (Send anyway). Nothing merges or sends by itself.
- **FIX-75-F3** · Open any thank-you, milestone or Atlas draft and a template: each is signed by the Brand kit signer, title and the org's current name (on staging: Rowena Hartsfield, Executive Director, Alderwick Woods Trust), never "Walk Account" and never "Staging walk (made-up people)". Change the Brand kit signer and re-open: the drafts follow. On an org with no signer: "No signer set. Add one in Brand kit." and no Send.
- **FIX-75-F4** · Staging /health: guardsOk true, no reconciliation.unclean; orphanGifts 0. A refunded Stripe gift with its refund row is accounted for, not an orphan.
- **FIX-75-F5** · /book: no times on Dec 24 (observed), Dec 25 or Jan 1, each day says why ("No times this day (New Year's Day)"), on every week shown. Nothing is booked and nothing reaches Calendly.
- **FIX-75-F6** · With the Top 100 off in Settings, ask Atlas and the Ask box "Give me the top 100 donors by lifetime giving" and "Who are our top 50 donors?": both say "The Top 100 list is turned off for your org. An admin can turn it on in Settings, under Major gifts." with no names, and the link opens Settings at Major gifts. "Who are our top 5 donors?" still answers.

# FIX-75 · For the fleet

**The rule, said once:** a gift is written once unless a person says it is a second one, one person is thanked once for
what they gave, every draft is signed by the Brand kit for the org's name today, and the Top 100 stays off when it is off.

Expect: staging's F8 records reappear in Data health (the earlier "Not a duplicate" answers were given before the shared
gift was in front of anyone, so they no longer hide the pair). Answering "They are different people" again with the gift
shown is kept.
