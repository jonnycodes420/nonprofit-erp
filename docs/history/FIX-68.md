# FIX-68 · the page editor's three columns each scroll on their own

**Why.** In the editors the whole window scrolled: at the last layer, Publish and the settings were off the screen. Photos the
panel listed as chosen were missing from the canvas, the thumbnails and the live page. "Send me a test" said an email was on
its way when nothing had been sent. Some buttons went Home on the first press after a Ship.

1. **One shell, three scrolls.** `StewardEditor.jsx` owns the full height: the window is still (`useWindowStill`), the
   layers, the canvas and the settings scroll by themselves, notices stack in one bar that never takes more than a third of
   the height, and a top bar with no room folds its secondary buttons into More; Publish never folds. The page, email,
   campaign, event, hours and organization form editors use it.
2. **The photo chosen is the photo drawn.** Five places refused to draw one of Steward's own photos ("never a stranger's
   face") while the panel still listed it as chosen; donors saw the flat field too. `server/shared/startPhotos.js` is the
   one rule now: the org's library first, then Steward's, in every slot of a new page or email, and one thumbnail
   (`pageThumb`) on every list. Thumbnails are the page itself (`publicPages/PagePicture.jsx`, drawn by `pages/looks`).
3. **A test send says what happened.** `server/mail/testSendWords.js`: a send counts only when the provider gave it an id.
   A held page or email still sends its test, and the sentence adds that the real one is still held.
4. **The first press.** After a Ship, background files (analytics, the typing guard) reloaded the page under a press. They
   never reload now; a tab she comes back to moves to the new build by itself (`lib/shipWatch.js`); a missing `/assets/`
   file is a 404, not a page (the staging walk checks it: with no `framework` named, Vercel saw our root `server.js`, took
   the repo for an Express app and added its own last rule, everything else → `/`, so the file came back as the home page); a route nobody knows tries the new build once, then goes Home and tells Sentry
   (`lib/sentHome.js`). And "Edit sign-up page", pressed before Volunteers had read its pages, made a second page: it waits.
5. **Speed.** The editor asks for its page while its code downloads (`headStart`, api.js), loads each kind's parts only for
   that kind, and pictures come at the size shown (an unlisted `?w=` used to send the original). Budgets in
   `tests/page-budget.test.js`.
6. **The page on every card.** `publicPages/PageCard.jsx` from `GET /public-pages/cards`: picture, state and why, Edit page,
   View as a donor, on Memberships, Giving pages & forms, Tickets & sponsors, Volunteers and Events.
7. **No padlocks.** A layer that comes from Brand says "From Brand" and opens Brand on that field (`BrandSheet.jsx`); in an
   email's footer only the unsubscribe link and the address say "Required by law", and its other words are hers.
8. **Test orgs read like customers.** The seeds' titles match their photos; a run's code lives in a slug or an email, and
   `script-guards` fails a script that puts one in a title.

**Learned.** A rule that hides something has to hide it everywhere, the panel included, or the panel lies. A screen's data
should leave with its code, not after it. "Not loaded yet" is not "not made yet".
