# COMMS-4 · Every page and email an org makes, under Communications

**Why.** Pages lived under Public pages and emails under Communications, so a director had two places to look for "the thing
our donors see", two template lists and two ideas of the brand. And five hubs opened on five different headers.

**What changed.** Public pages left the rail. Communications has four tabs: Everything you've made, Templates, Sending, Brand
and photos. Nothing was deleted: the old screens' files stay, and every old address lands on its new tab
(`client/src/lib/commsTabs.js` holds the map; `tests/lib/comms4Checks.js` §13 walks it).

1. **One list.** `server/outreach/made.js` answers the emails, the thank-you pages and the printed letters; pages still come from
   `/public-pages`. A card states one line, and every figure in it is the page's or the campaign's own figure, not a second sum.
2. **The order of thank-yous** (page, email, year-end statement) is a fact about when each reaches a donor, so it is written once.
3. **Sending** holds Drafts to review (as COMMS-3 left it), campaign emails as rows, and the automatic emails. Their switches are
   Settings' own (`mailTypes`), so both locks still hold: hers and the organization's.
4. **Your look** (`orgs.page_look`) is read when a page or email is made, never later. Picking another changes nothing already made.
5. **One hero** (`client/src/components/PhotoHero.jsx`) opens Home, Communications, Fundraising, Volunteers and Events.

**What the old suites caught.** An organization with no campaigns had lost its New campaign button: only the starter card drew.
The campaign row's More menu was cut off by the table's rounded corner when the table had one row, so Delete could not be
pressed. And two reads on the new screens did not listen for changes. All three were found by suites written for earlier builds.

**What the tiny organization caught.** Colors nobody had picked drew as four white boxes. They now show the look's own colors and
say whose they are.

**Kept on purpose.** The older tabs the brief did not name (Analytics, Sequences, Surveys, Your email tool, Audiences and recent
sends) are under "More of what you send" at the foot of Sending until Jonathan places them.

**After the merge (20 Dec).** The same walk as an officer found Edit on a page card, and Use this on a page template, drawn
for people the server refuses ("Admin access required"; the old Public pages list did it too). `client/src/lib/pageEditor.js`
now says who can change a page, for the cards, the templates and the hubs (comms1 §16). "Show them all" also clears the kind.

Found on the staging walk: an org with no volunteer sign-up page yet saw a black box as the picture of its hours page. It now wears the photo the hub opens with (`useHeroPhoto`).
