# Forms and giving pages

Read this when you touch giving pages, the giving-page builder, widgets, peer-to-peer or form configs.

## Rules
- **Anything a donor sees is edited in ONE editor, `StewardEditor`** (EDITOR-1, Jonathan 29 Oct). Giving pages,
  volunteer pages, the org's donation form, the portal, event pages and every email open in
  `client/src/components/StewardEditor.jsx`: a top bar (Back, name and type badge, Phone / Desktop, the draft's
  state, History / Revert / Send me a test, ONE primary action), a left rail of folding sections (`RailSection`),
  ONE preview at a time (no Side by side), and a right rail only when the type needs one. Below 900 px the rails
  are sheets. The preview is the editing surface: text is typed where it shows (`InlineText` on a page; the
  email's `editable` render in a frame), a photo is clicked for its focus (`PhotoTools`), a block shows its
  handles on hover (up, down, duplicate, remove, and "+" under it). Never a textarea or block form beside a
  preview that mirrors it. The cover photo is a rail section (`RailPhoto`), never a full-width panel. Editing
  affordances inside a giving page's preview are marked `data-editor-only` / `data-editor-wrap` /
  `data-inline`, so give3-pages can strip them and still require the preview to be the live page byte for byte.
- **Only Publish puts a page back online (FIX-121).** An archived page of any kind comes back as a Draft (`PUT` status
  `draft`), and `POST /giving-pages/:id/page/publish` refuses it while it is archived. Never set `active` to bring one back.
  Fundraising lists archived pages under Show archived; the tab's count is still the cards above it.
  Settings > Giving pages follows it for a giving page: its button and the Edit window's Archived box both go through
  `bringBackAsDraft` or `draft`. Volunteer and membership rows there keep Unpublish and Publish again, which say what they do.
- **Every email editor is the builder layout** (BUILDER-1, Jonathan 24 Nov, mockup D). This changes EDITOR-1's
  "left rail of folding sections, right rail only when needed" for email: templates, one-person emails, starters,
  journey templates and campaigns open in `StewardEditor` with `layout="builder"` (one shell, a second layout; never
  a forked shell). A white top bar (Back, name and badge, Desktop / Phone / Dark mode, Preview as, Undo / Redo,
  Send me a test, History, ONE emerald primary), a path line ("Email › Body › Image") with the save state, a LEFT
  pane with tabs Elements / Blocks / Fields, the email on cream in the middle, and a RIGHT pane: a live thumbnail
  of the whole email, then the selected block's Edit and Style tabs, or with nothing selected the email's own
  settings. A click on a block selects it (emerald outline, name tag, up / down / duplicate / remove; no remove or
  duplicate on a locked block); Escape or a click on the cream clears it. Below 900 px both panes are sheets. The
  parts are `client/src/components/email-builder/`. Pages (giving, volunteer, membership, portal, event) keep the
  rails layout until a later build passes `layout="builder"` for them.
- **A block's look is the block's, and only what an inbox can draw** (BUILDER-1). `shared/emailBlockStyle.js`
  holds a block's `style` (alignment, width, padding one value or each side, margin above and below, a thin border
  in a brand colour with rounded corners, a white / cream / brand-band ground, hidden on phones or on desktop) and
  each type's own settings (text size and line spacing, an image's link, a button's brand colour and full width on
  phones, a divider's thickness and spacing, the signature picture, the email's background on its footer).
  `STYLE_CAPS` says which style each type's render draws, and the Style tab offers only those. Every change goes
  through `validateEmailBlocks` before it shows; the renderer draws it with table cells and inline styles only, and
  a block with no style renders byte for byte as before.
- **There is always a photo** (EDITOR-1). A new giving page, event and photo block starts with one of Steward's
  ~40 licensed stock photos (`assets/stock/`, `shared/stockPhotos.js`, `routes/stockPhotos.js`), from the group
  the org's mission words pick (`missionGroup`, community when nothing matches). A photo is stored for the org
  through `assetStore` on first use and carries `stock: true` in its picture meta until it is replaced; the
  server believes `stock` only of a real stock asset. Every file has a row in `assets/stock/LICENSES.md`
  (Unsplash or Pexels licence, photographer, source); `tests/editor1.test.js` §9 holds the two together.
  A row is one photo checked on its own page, never copied from a search page (FIX-60): its Photo ID is
  the end of its Source URL, its Checked date is the day the page named that photographer under the
  Unsplash License (not Unsplash+), and its Fingerprint is the image that ID served, which the file and
  its thumbnail must still match.
  Removing a photo leaves the layout's photo-free version.
- **Anything you can add, you can remove, through the one Remove** (FIX-41). `removal.js` is the
  registry: each kind names its table, what is attached, and whether removing it retires, archives,
  deletes or (for an auction winner) unassigns. Something with money or people on it is RETIRED
  (`retired_at`/`retired_by`, hidden from new use, kept on every past record and report); a page with
  gifts, fundraisers or sign-ups is ARCHIVED, never deleted, whichever route asks. The confirm sentence
  is built there from what is attached; a screen shows it as given (`RemoveMenu.jsx`). Every change is
  kept in `deleted_records` (the whole row for a delete, the old column values otherwise), so
  `POST /removals/undo` is exact. Removing never refunds, emails or touches a payment. A new add-able
  list gets a row in `docs/fix-41/inventory.md`, which `tests/fix41-remove-and-pictures.test.js` reads.
- **Settings and the page editor never undo each other (FIX-165).** A waiting draft holds every setting, so a change to
  the live page made anywhere else is written into the draft in the same transaction (`server/give/pageDraft.js`
  `carryLiveChange`, `carryFormChange`): what that save changed, and nothing else. A page's fund is kept twice, `fund_id` (what it shows) and
  the form's `fixed` designation (what its gifts follow), so a fund changed in Settings moves both, live and waiting;
  a test of a page's fund follows a gift, not only `fund_id`. A merged fund in either, in a draft or in an older version is read as the one kept (FIX-170, `rowOnKept`). Every route that reads the draft and
  writes it back, or publishes it, locks the page's row first (`lockedPage`), and asks Stripe or stores a photo before
  the lock. A screen sends only what she changed (`client/src/lib/onlyChanged.js`), never its whole copy; one form
  choice goes as `PUT /giving-pages/:id/form` `{ change: { … } }`. A new door that sets a page's fund, goal, campaign,
  words, photo or form does all of this.
- **A save of a page names the version it started from (FIX-165).** A page has two marks, `settings` and `blocks`
  (`server/give/pageVersion.js`), because the editor saves them apart; the org's donation form has one. Every answer that
  opens or saves a page carries them, a save sends them back as `from`, and they are compared under the row's lock. When
  something is newer nothing is written: `409 changed_elsewhere`, with who, when and what changed. A save's answer moves
  only its own mark. In the editor every save goes through `usePageVersion.js`, one at a time. A new way to save a page
  from an open screen carries the marks, and a new thing a page keeps joins a part in `pageVersion.js`.
- **A giving page's own fields are drafted and published in the one editor** (GIVE-EDIT-1). Headline,
  story, photo, goal bar, fund/campaign and the form wait in `giving_pages.draft_settings`; Publish writes
  them with the blocks, never touches the slug, and adds a `giving_page_versions` row with its actor.
  Restore is a publish of an earlier snapshot. The form is written only when it changed. The org-wide
  form (`/portal-editor?form=org`, page id `org_form`) works the same way on `portal_settings.form_draft`.
- **A volunteer page is a `giving_pages` row with `page_kind = 'volunteer'`** (VOL-PAGE-1). It uses the
  "volunteer" surface of `shared/pageWidgets.js`, so the editor, brand, media library, publish, slug,
  embed, Pages list and ⌘K are the giving page's. Every read that means "a page that takes gifts" filters
  `COALESCE(page_kind,'give') = 'give'` (`volunteerPage.js` GIVE_KIND_SQL): the public giving read, the
  donation paths by page id, the email's giving-page card, the overview counts. Its blocks read roles,
  shifts and impact from records when the page opens (`volunteerPage.pageData`); a quote shows only with
  the volunteer's permission and never leaves the server without it. A sign-up goes through VOL-1's
  `findOrCreatePerson` and `signUp`, lands on the timeline as a note, and its emails are drafts. The
  figures are `volpage-views|signups|shifts`, with param `vpage`: the drawer route keeps `page` for paging.
- **A gift started and not finished is a `gift_starts` row, and "finished" is never stored** (PARITY-4).
  Steward's own forms write it (the three-step form's email step, by a page token, and every Checkout
  session for a gift); `checkout.session.expired` marks it. It is open while no gift from that email,
  dated from the day before it started, has landed, an hour has passed or the session closed, and nobody
  set it aside (`giftStartOpenSql` in server/figures/engine.js, the one definition). A note is a draft a person
  edits and an admin sends, kind `gift_unfinished` (marketing): once per person per form, never after
  they gave. Connected platforms are not seen and the list says so.
  FIX-289: the note's link is worked out when the note is read (`server/give/finishLink.js`: the page, or a friend's page on
  it, at today's address while it can take a gift, else `/give/<org>`, never the bare site or an event's page, which has no gift form), so never read `form_path` as a
  link. Every payment page for a gift carries `gift_start_id` in Stripe's metadata, and `server/give/startOf.js` is the one answer
  to "which record is this message about" (a proposed gift by its `proposal_id`). A mark whose record is gone writes nothing.
  "The same form" is `server/give/startForm.js`, everywhere it is asked.
  Its choices (`shared/giftPicks.js`) are amount before fees, how often and fund, never anything about the person. An amount goes only
  with its schedule, and a page that doesn't offer one of them keeps its own. A new giving form reads them with `useLinkPicks`.
  JOURNEYS-5: a start open for a day whose email is a person on file becomes one task on their Thread
  (`tasks.gift_start_id`, the hourly `giftStartSteps` job, `server/give/giftStartSteps.js`): "Started a $100 gift on
  the Year-End page and didn't finish", owned by their relationship owner, its step the drafted note (Send or
  Dismiss). Nothing sends on its own; sending marks the task done, and dismissing it or a gift arriving voids it.
  A start that matches nobody stays on the list only: a public form never makes a person record.
- **The give form's returning-donor sign-in uses the portal's magic link and shows only when the org's
  portal is on.** The tribute question is on step one. The exit nudge (`form_config.exitNudge`) is off by
  default, desktop only, once per visit. PayPal and Venmo buttons stay hidden until the partner program
  is real. (PARITY-1)
- **Declare a widget only in `shared/pageWidgets.js`.** The server validator, the renderer
  (`PortalWidgets.jsx`) and the editor all read it. `tests/page-widgets.test.js` requires a renderer branch
  for every widget. (BUILD-95 §5B)
- **Make the surface a filter, not a fork.** A widget lists its surfaces, and the server refuses it anywhere
  else. `give` and `mygiving` are portal-only, so a donor's own history can never reach a public giving
  page. (BUILD-95 §5B)
- **Keep one builder and one renderer for both surfaces.** `/portal-editor?page=gp_…` arranges a giving
  page, and `resolveWidgetsPublic` resolves widgets for both. Never write a second builder or resolver.
  (BUILD-95 §5B)
- **Keep the gift form out of the registry and always render it.** `giving_pages.form_position` chooses only
  whether the form leads the page or follows the story. (BUILD-95 §5B)
- **Keep draft and published state on `giving_pages` itself (`draft`/`published` JSONB).** A draft never
  reaches a donor, and an unbuilt page renders byte-for-byte as it always did. (BUILD-95 §5B)
- **The editor's preview of a giving page IS `Donate.jsx`, from the draft's payload** (GIVE-3). The preview route
  (`GET /giving-pages/:id/page/preview`) and the public read build one payload in `givingPagePublicPayload`; the
  editor lays only the fields being typed over it. Never draw a giving page in the editor with a second component.
  `tests/give3-pages.test.js` compares the preview's markup with the live page's at 1440 and 390.
- **Layout, impact lines, the trust panel and other ways to give live in `shared/givingPageDesign.js`**
  (`giving_pages.design`, drafted in `draft_settings.design`). A trust line shows only when the org's record holds
  its fact (no EIN, no "tax-deductible"; no Stripe account, no Stripe line), and the org can hide any line. No badges.
- **A public page that can be framed leaves for Stripe through `client/src/lib/leaveForPayment.js`** (or `target="_top"` on a server-drawn
  form), never `window.location`: Stripe draws in no frame. Held by the browser, the button becomes a link to the same checkout. (FIX-322)
- What goes on her website for a page comes from `GET /public-pages/website/:id` (`server/give/websiteBox.js`) and is shown in the one box, `publicPages/WebsiteBox.jsx`. No screen builds embed code of its own. What it says of a page that is not open quotes what the framed page shows. (FIX-322)
- **A giving page's layout is by container queries, not media queries**, so the editor's frames draw what a phone and
  a desktop draw.
- **Answer the draft route with `draft`, not `widgets`.** It is one contract for one editor. (BUILD-95 §5B)
- **Let a built page replace the record's title, story and image, and lead with its hero.** The thermometer
  follows the ask. Never open a page on a bare `$0`. (BUILD-95 §5B)
- **Put the control that moves the form in the editor chrome, and show the form in the preview.** Never
  badge a giving page with SAMPLE DONOR DATA. (BUILD-95 §5B)
- **Have `pruneWidgetAssets` and `collectLiveAssetRefs` read every page of the org:** `portal_pages` AND
  `giving_pages`. A photo on a live giving page must never be soft-deleted. (BUILD-95 §5B)
- **Let the page's configured campaign win over a client-sent one (`effectiveCampaignId`).** A linked page
  shows the campaign's live raised and goal. Only an unlinked page keeps its own `goal_amount`.
  (attribution FIX 2026-08-04)
- **Count page and campaign goal progress by the gift amount (donor intent).** Receipts, Reports and Finance
  keep the charged total, including a covered fee. (attribution FIX 2026-08-04)
- **Sell tickets and memberships as giving-page modes (`?event=`, `?membership=`), never as path segments
  or widgets.** `/give/:org/:page/:fundraiser` would swallow a path segment. (BUILD-98 P4, BUILD-101)
- **Price tickets and memberships on the server from the level.** Ignore the page's amount, apply no fee
  gross-up, and have the webhook re-read the level org-scoped. (BUILD-98 P4, BUILD-101)
- **The org's other open doors come from ONE helper, `waysToGive(orgId, slug)` (waysToGive.js).** It
  feeds "More ways to give" on the org-wide giving page only (`org.ways` on `/org/:slug/public`): the
  membership page when a level is for sale and not hidden, each live P2P page, each upcoming event with
  a public page. A new kind of door is one block there. Links are site paths, never a host. (PARITY-2)
- **Render the org name on the three public give payloads via `donorFacingOrgName()`**
  (`portal_settings.display_name`), never the staff "(Demo)" name. (BUILD-58 W-2)
- **Build every share, QR and embed URL with `publicAppUrl()` (publicUrl.js).** Never use a deployment host
  or a request-derived host. (publicUrl FIX 2026-08-04)
- **Style public pages (`Donate.jsx`, `ManageFundraiser.jsx`) with `publicTheme.js`, not `shared.jsx`'s
  `T`.** `Donate.jsx` is a named exclusion from the modal-shell guard. (BUILD-87 F.1)

### EVENTS-2 — the public event page takes a card
- **`POST /e/:slug/checkout` is the donation checkout.** It calls the same named
  `donateHandler` in `server/give/checkout.js` (SPLIT-3; it was `routes/give.js`) through a small response shim that turns `{url}` into a
  303. There is exactly one place a ticket is priced and one place a gift is written.
  (EVENTS-2)
- **It is a plain form POST**, so the public page takes a card with no JavaScript at all.
  (EVENTS-2)
- **A seat is HELD for 15 minutes while somebody pays (`event_seat_holds`), and capacity is
  registrations PLUS live holds**, computed by `eventSeatsLeft` so the page, the checkout and
  `registerForEvent` cannot disagree. A hold is not a registration and never becomes one on its
  own. (EVENTS-2)
- **A registration is confirmed ONLY by the payment webhook.** A checkout that is never
  completed reaches nothing; its hold runs out and the seats are on sale again. (EVENTS-2)
- **The member price is decided by the SERVER**, from the email, against a current membership in
  that org, matched on exact email. A client claiming to be a member changes nothing, and the
  metadata records which price was applied. A member price is never above the price and never
  below the FMV, by validator and by CHECK. (EVENTS-2)
- **`registerForEvent` stamps `gifts.event_id` on EVERY path, including one where the webhook
  wrote the gift.** It used to stamp only gifts it wrote itself, so every ticket bought online
  left its money uncounted against the event. (EVENTS-2)
- **One QR for every door: `shared/passCode.js`.** `POST /events/:id/scan` reads a ticket or a
  member card. A member card is not a ticket, so it never invents a registration — it names the
  person and says whether they are on the list. `/ticket/:code.png` renders the image for an
  email, because no client renders a `data:` URI. (EVENTS-2, MEMBERS-2)
- **The day printed in a code never refuses it.** The guest's own row and the membership's own row answer: canceled,
  every place refunded (ticket or member card), ended. A card says who; the membership they hold today says what. One
  guest row holds every purchase, so places are counted (`placesGivenBack`); a gift Stripe took away is read from
  `gift_refund_facts`. (FIX-325)
- **A waiting-list place is offered by a PERSON pressing a button, never by a sweep.** Nothing
  is held and nothing is charged: the offer is the event's link, in order. (EVENTS-2)
- **A renamed public slug keeps the old one in `events.previous_slug` and `/e/:slug` 301s.** A
  link on a poster is not the org's to take back. (EVENTS-2)
- **Money is formatted `en-US`, named, never `toLocaleString(undefined, …)`.** A browser in half
  of Europe flips the separator, and `$25.000` beside a dollar sign reads as twenty-five dollars.
  (EVENTS-2)
- **`/e/*` and `/ticket/*` are `vercel.json` rewrites.** EVENTS-1 shipped the public event page
  without one, so it was unreachable from www.stewardapp.dev until EVENTS-2. (EVENTS-2)

### PARITY-2 Part 3: the public event page, complete
- **The page's fields have one set of rules: `shared/eventPage.js`.** Times, the video hosts, the
  address, the share row and when the gallery shows are decided there, and both the server page and
  the staff editor read it. (PARITY-2)
- **A time is civil HH:MM in the org's zone (`events.start_time`/`end_time`); none means all day.**
  The calendar file converts through `orgTime.localToInstant`, an end before the start is the next
  morning, a start with no end is entered as two hours, and no time is an all-day entry. The .ics,
  Google and Outlook links come from one builder (`evCalendarEvent`), so they cannot disagree. (PARITY-2)
- **A video is a YouTube or Vimeo link, parsed for an id and rebuilt by us**, embedded from
  youtube-nocookie or Vimeo with `dnt=1`. A pasted embed code or any other host is refused. (PARITY-2)
- **The gallery shows only once the event is over**, and staff may add photos any time. Its paths
  live on `events.gallery` and `collectLiveAssetRefs` reads them, with the hero, so an event photo is
  never purged while the page points at it. (PARITY-2)
- **"Donate" on the event page is the donation checkout, tied to the event by the server.**
  `POST /e/:slug/give` hands `donateHandler` an `eventGift` on the request object it builds (never
  from a body); the event's campaign rides the metadata and the webhook stamps `gifts.event_id` from
  `event_gift_id`, re-checked against the org. No new payment path. (PARITY-2)
- **The share row is plain links built on `publicAppUrl()`**: no third-party script loads on the page. (PARITY-2)
- **Staff publish the page by giving it an address in the event's "public page" card.** An address
  held by any org, current or as a `previous_slug`, is refused (409), because `/e/:slug` carries no
  org. A rename keeps the old address; taking the page down keeps nothing. `PUT /events/:id` writes
  each page field only when named, and leaves the event's own fields alone when the body has no
  `name`, so a page save never blanks the event. (PARITY-2)

### BUILD-103 — peer-to-peer
- **A peer-to-peer campaign is a giving page with `p2p_enabled`.** There is no second kind of
  page and no second campaign attribution: the thermometer is the one Fundraising already shows.
  A page that already had fundraisers had the switch turned on by the migration. (BUILD-103)
- **Peer-to-peer admin reads the page's one state (FIX-76).** `GET /giving-pages/:id/p2p` carries `page.state` from
  `pageCards.stateOf`, the rule Settings' page cards use. A Draft says Draft and offers Publish, and no state but Live
  shows the public address or Copy link. Taken-down teams sit under "Taken down (N)", not in the active list, and each
  team or fundraiser row has one More (its status change above Remove).
- **Peer-to-peer turns off from the card that turned it on** (`server/give/p2pSwitch.js`): refused while a supporter
  page has a gift (it says how many), otherwise its supporter pages are unpublished, with Undo. Turn on asks once. (SAFE-4)
- **A team is a `p2p_teams` row under that page, and its total is a live SUM over the same gift
  rows.** Never a stored counter, so page = teams + solo fundraisers + direct gifts, in cents, by
  construction. The P2P screen prints that identity rather than assuming it. Archiving a team
  leaves its gifts counted on the page: the money did arrive. (BUILD-103)
- **`gifts.show_name_to_fundraiser` is FALSE by default, and the default IS the decision.** A gift
  through a friend's page is still a gift to the organisation, and the friend is not entitled to a
  list of who gave unless each person chose it. `donorLine` in `shared/p2p.js` is the ONE function
  that turns a gift row into something a fundraiser reads: a first name and an amount, or neither.
  (BUILD-103)
- **A fundraiser never sees a donor's email or a gift the donor made elsewhere.** The dashboard's
  SELECT has no email column and there is not going to be one. (BUILD-103)
- **The manage link is hashed at rest (`peer_fundraisers.edit_token_hash`).** A row from before
  this build is migrated on first use, so every link already in an inbox keeps working and stops
  being readable in the database afterwards. `fundraiserByToken` is the one exchange. (BUILD-103)
- **A fundraiser is matched to the CRM by EXACT EMAIL on sign-up, never by name
  (`peer_fundraisers.person_id`).** Somebody nobody has heard of becomes a person typed
  **Volunteer**, never a donor: they are not a donor until they give. (BUILD-103)
- **Every gift through a fundraiser page writes a `gift_soft_credits` row at 100%, role
  `peer_fundraiser`, inside `recordGift`.** Hard credit stays on the donor and no giving total
  anywhere moves. `tests/build103-soft-credit.test.js` plants the three ways that could break.
  (BUILD-103)
- **Steward emails none of a fundraiser's contacts.** The three drafts in `shared/p2p.js` are
  words the fundraiser copies or opens in their own mail client through a `mailto:`. Merge fields
  are the FUNDRAISER'S; the function takes no donor argument, which is why it cannot leak one.
  (BUILD-103)
- **Every share link carries UTM tags** through the same columns every other gift is attributed
  by. The medium is the channel; the campaign is the fundraiser's slug. (BUILD-103)
- **A waiting list of a different kind: a team a supporter starts at sign-up is created by the
  same `p2p_teams` shape the staff screen creates**, so there is one row shape, not two.
  (BUILD-103)
- **Every new Fundraising part id goes in `FR_LEGACY`**, or a link to it silently opens the
  Overview. (BUILD-103)

### PARITY-2 Part 2: the peer-to-peer page
- **The donor count beside the thermometer is computed once, on the server, over the same rows the
  bar sums** (the page's gifts, or its campaign's when it counts toward one): each person once,
  `amount > 0`. `DONOR_COUNT_SENTENCE` in `shared/p2p.js` is its definition. (PARITY-2)
- **The countdown runs to the campaign's end date, or `giving_pages.ends_on` on a page with no
  campaign**, through `countdownSentence` in `shared/campaignPage.js`, in the org's own day. (PARITY-2)
- **One board query per kind (`p2pTeamBoard` in server/shared/givingPagePayload.js, `p2pIndividualBoard` in server/org/publicPages.js)** feeds both
  the top ten on the page and "See all" (`GET /org/:org/giving-page/:page/leaderboard`), so they
  cannot rank differently. Public money on these pages is net of a covered fee, like the page's
  own bar. (PARITY-2)
- **A team page is a mode, `?team=<slug>`, never a path segment**, so it cannot collide with a
  fundraiser's slug. It shows names and totals only, never who gave. (PARITY-2)
- **Whoever starts a team at sign-up is its captain** (`p2p_teams.captain_fundraiser_id`); staff
  can hand it to another member of the same team, and only to one. (PARITY-2)
- **Recent donors on a fundraiser's page go through `publicGiftLine`, amounts on**: a first name
  only where `gifts.show_name_publicly` is true, otherwise Anonymous. The form asks that question
  in its own box, separate from "let the fundraiser see my name". (PARITY-2)
- **"New fundraiser pages need approval" (`giving_pages.p2p_requires_approval`) is off by
  default.** On, a sign-up is written `status = 'pending'`, which is never public and takes no
  gift (every public read and the donate route filter `status = 'active'`), and its email says it
  is waiting rather than live. (PARITY-2)
- **Coaching drafts (`coachDrafts` in `shared/p2p.js`) are words staff send a fundraiser
  themselves**, by Copy or a `mailto:` to the fundraiser. Steward sends none of them and nothing
  is scheduled. The function takes no donor. (PARITY-2)
- **A fundraiser's Raised on the staff screen is a `<Figure>` on `fundraiser-gifts`**, the same set
  `GET /peer-fundraisers/:id/gifts` lists and foots. (PARITY-2)

### GIVE-2 — the form that raises more
- **Never pin Checkout to `payment_method_types`.** Omitting it is what turns on Stripe's dynamic
  payment methods, and it is the ONLY way to be certain nothing is offered that the org's account
  cannot take: the account itself decides. `GET /give-settings/payment-methods` reads the account's
  capabilities so an org can SEE the answer, and it is a report, never a gate. (GIVE-2 §2)
- **Venmo is not offered and that is a fact, not an omission.** Steward takes payments on the org's
  own Stripe account, Stripe does not offer Venmo, and Steward's PayPal connection reads a statement
  rather than taking a payment. The settings card says so rather than showing a row that never
  lights up. (GIVE-2 §2)
- **A suggested amount comes from the org's own gifts or the donor's own history, never from
  anything bought from anybody.** `shared/smartAmounts.js` holds the arithmetic and the sentence;
  the switch is `form_config.smartAmounts`, OFF by default, because a fundraiser who typed four
  numbers is not overruled by a median. Fewer than eight gifts is not a distribution and the typed
  amounts stand. (GIVE-2 §3)
- **`withSmartAmounts` wraps EVERY public form payload.** There are two — `/forms/:id/public` and
  the giving-page payload in server/shared/givingPagePayload.js — and the first cut wired only one, so the page a donor actually
  opens still showed Steward's $25/$50/$100/$250 guess. The browser walk caught it. (GIVE-2 §3)
- **A ladder rung missing from `FRIENDLY_CENTS` is a 150% jump.** The first cut skipped $2,000 and
  $3,000, so a donor whose largest gift was $2,000 was asked for $5,000. The list is 1/1.5/2/2.5/3.5
  /5/7.5 in every decade. (GIVE-2 §3)
- **A returning donor's first button is their OWN number, unrounded.** "That, a step up, and a
  bigger step" means the $120 they gave, not the $100 nearest it. (GIVE-2 §3)
- **"Remember me" is opt-in, one-time gifts only, and saves nothing to Steward.** The card lives on
  the org's own Stripe customer; `donors.stripe_customer_id` / `express_pm_id` / `express_pm_brand`
  / `express_pm_last4` are an id and the four digits a person recognises. No card number, no expiry,
  no CVC, ever. (GIVE-2 §4)
- **An express link and a portal link are the same table and must never be the same link.**
  `portal_magic_links.purpose` is load-bearing and BOTH consumers filter on it in SQL: an express
  link may not open the portal and a portal link may not charge a card. (GIVE-2 §4)
- **The express link is consumed by a POST.** A GET never changes state, and a single-use token is
  state. The email's link opens the APP, which then posts. (GIVE-2 §4)
- **The matching-employer list is the org's own typed rows.** `shared/employerMatch.js` has the
  adapter shape for a paid lookup partner and names none, behind `MATCHING_LOOKUP_ENABLED` with no
  provider registered. Resolution order: the org's list, then the curated snapshot in
  `matchingGifts.js` at the root, then a flagged provider. A `form_url` is https or it is refused at
  write time rather than dropped. (GIVE-2 §8)
- **The org may name the monthly suggestion (`orgs.form_upsell_monthly_cents`).** NULL keeps a third
  of the gift, which is every org today. (GIVE-2 §6)

### CAMPAIGN-2 — a campaign's public page
- **A campaign's page IS a giving page.** `giving_pages.campaign_id` already makes the thermometer the
  campaign's and peer-to-peer fundraisers already roll into the page's own total, so linking the page is
  what makes every one of those gifts count toward the same bar with no aggregation written anywhere.
  There is no second page system and no second thermometer. (CAMPAIGN-2 §1, §4)
- **`giving_pages.is_campaign_page` is the ONE page**, with a partial unique index on (org, campaign). A
  campaign may legitimately have several linked pages (an appeal page and a walk's p2p page); only one is
  the page the campaign screen opens and the template creates. (CAMPAIGN-2 §1)
- **The goal bar carries the sentence that says what it counts**, computed from the same two figures the
  bar is drawn from so the two cannot disagree. It names the two things people assume it leaves out: a
  cheque somebody posted, and a gift given through a supporter's own page. (CAMPAIGN-2 §2)
- **A template's steps are TASKS, not Threads.** A Thread is one person's list and requires a donor by
  construction (`threads.donor_id NOT NULL`); "write the three social posts" belongs to the campaign and
  to nobody in particular until somebody takes it. `tasks.campaign_id` is what lets the plan be read back
  as a plan. Nothing a template creates sends anything. (CAMPAIGN-2 §3)
- **GivingTuesday is computed, never listed.** It is the Tuesday after the fourth Thursday of November and
  it moves every year; a hard-coded table is a thing that silently stops being true, and this one would
  stop being true on the date the whole campaign is about. A template whose day has gone rolls to next
  year's. (CAMPAIGN-2 §3)
- **One campaign per template per year.** Pressing the button twice is the likeliest thing to happen to
  that route, and two GivingTuesday 2026 campaigns is two thermometers measuring the same money.
  (CAMPAIGN-2 §3)
- **A template-created page gets a CONFIGURED form** (`form_config`), because the name-on-the-page
  question only exists on the three-step form. A template that left it null stood up a page with a
  recent-gifts list and no way for a donor to join it; the browser walk found exactly that. (CAMPAIGN-2 §1)
- **`gifts.show_name_publicly` is FALSE by default and the default IS the decision** — BUILD-103's rule
  applied to a public page. It is a SEPARATE column from `show_name_to_fundraiser` because they are two
  different audiences: a donor may be happy for the friend whose page they gave through to know, and not
  for the internet. `publicGiftLine` in `shared/campaignPage.js` is the ONE function that turns a gift row
  into something a stranger reads, and with amounts off it emits no number at all, so a page cannot leak
  one by rendering a field it was handed. (CAMPAIGN-2 §1)
- **A matching challenge renders nothing until the org enters one**, and what is left of it is counted
  from gifts recorded SINCE it began (`campaigns.match_started_at`). A gift on the day it began counts:
  `gifts.date` is a civil date, and counting the whole day can only say LESS is left than really is, which
  errs against the organisation rather than against a donor deciding whether their gift will be doubled.
  (CAMPAIGN-2 §2)
- **A suggested-amount ladder may not span more than ten times its first rung** (`MAX_LADDER_SPREAD`), and
  the padding rungs obey the ceiling too. Harborlight's median is $126 and its 90th percentile is in the
  thousands, so the uncapped ladder read $150 / $500 / $3,500 / $5,000 — four unrelated asks rather than a
  ladder. Capping the percentiles and then padding past the cap caps nothing. (CAMPAIGN-2, found on the
  GIVE-2 ladder by the campaign page's own walk)

### PARITY-2 Part 4: auctions
- **Who won is decided once, in `auctionCore.js`: the highest bid, and between equal amounts the earliest
  (created_at, then id).** It is computed at read time from the bids, never stored, and the staff screen, the
  public page, the pay link, the checkout, the webhook and the `auction-*` figure sources all read it.
  `tests/parity2-auction.test.js` plants the reversed order. (PARITY-2)
- **A bid is accepted inside one transaction that locks the item row, by the database clock.** Bidding
  stops at the close to the second (`clock_timestamp()`), the next bid must be at least the high bid plus the
  increment, and two equal bids at the same moment give one high bid. A bid at or over the buy-now price
  closes that item at the buy-now price. (PARITY-2)
- **A bidder is a donors row matched by exact email, plus an `auction_bidders` row with a hashed session
  token in an HttpOnly cookie.** Somebody unknown becomes a person typed "other". An email already registered
  for the auction is not handed a second session by registering again: the bidder asks for a one-use,
  fifteen-minute sign-in link (`portal_magic_links`, purpose `auction:<id>`), and the device it is opened on
  gets its own token in `auction_bidder_devices`. The link page's GET writes nothing; pressing Sign in POSTs
  the token. (PARITY-2, FIX-20)
- **The public page is `/auction/:slug` (server-rendered, `shared/publicPage.js`, a `vercel.json` rewrite).**
  GET writes nothing; registering and bidding are form POSTs; the page polls `/status` for "You're the high
  bidder" / "You've been outbid". Donors of items are not named publicly. (PARITY-2)
- **A winner pays through the donation checkout.** `POST /auction/pay/:token` is a shim onto `donateHandler`
  like `/e/:slug/checkout`; the server prices from the winning bid the token was signed for and takes the
  payer's email from the bidder row. The pay token is the item id plus an HMAC of (item, winning bid): nothing
  stored, and it dies if that bid stops being the winner. (PARITY-2)
- **One item, one paid winner (FIX-20).** A new checkout for an item expires the earlier open one in Stripe,
  under a per-item lock, and is refused once paid or once an earlier checkout is complete. The webhook claims
  the item in one UPDATE (`auction_items.paid_payment_id`); a second payment records no gift and becomes an
  `auction_refund_flags` row the staff screen shows with its Stripe payment id. Steward never refunds; a person
  refunds in Stripe and marks it. `tests/fix20-auction-double-checkout.test.js`.
- **An item is paid in one place, `server/events/auctionPaid.js`, and a payment that is taken away makes it unpaid.** Read
  `PAID_SQL`, never the bare `paid_gift_id`. (FIX-231)
- **The donated item is an in-kind gift at fair market value, recorded once by a person pressing "Record as
  in-kind gift"** (`recordGift`, `idempotency_key auction-inkind:<item>`, `auction_items.in_kind_gift_id`).
  Never on item creation: the value may be corrected after listing. (PARITY-2)

- **A giving page wears a look; every line a look prints is true (DONOR-1, approved 17 Dec).** `design.look` is
  `classic` (the default, and every page made before DONOR-1) or one of `evening`, `morning`, `editorial`, `bold`
  (`shared/looks.js`). A look is a layout plus tokens: its colours come from `resolveLookTokens`, the org's own colours
  first, and any pair under WCAG AA (4.5 text, 3 for the button) is adjusted on the page and said on Brand and photos;
  a look never hard-codes over a colour the org set. Switching looks keeps the words, fund, amounts and photos. A
  look draws every photo its panel lists, one of Steward's included, and a page made in a look starts with every
  slot filled from the org's library and then Steward's (FIX-68, `server/shared/startPhotos.js`; until then a stock
  photo was listed and never drawn); never Steward's logo (the org's name as a wordmark instead). Its lines come from one function, `pageTruth`: the tax line and EIN only when legal name, a real EIN and
  the receipt address are set (YEAREND-2's `statementFieldsMissing`, the same gate now on Classic's trust and DAF
  lines; never "501(c)(3)": Steward doesn't store the subsection); the fee line only with fee coverage on, at
  `coverFeePayload`'s rate, and the button total is `grossUpCents`, the very sum the checkout charges; "100% goes
  to…" only from `orgs.full_gift_line`; the bar and "N neighbors have given" from the page's or campaign's own
  figures. `tests/give3-pages.test.js` §9.
- **Every public page lists in one place, Raise → Public pages (DONOR-1).** `server/give/publicPages.js` (Money)
  draws Your pages, Templates and Brand and photos; the rows of other products come from their own readers handed
  over in boot (`publicPagesReaders`: `server/events/publicPageRows.js`, `server/memberships/publicPageRows.js`,
  `server/outreach/pageThankYou.js`). Thank-you emails are not a tab: each row opens the org's own thank-you
  template in Communications. The catalog Templates searches is `shared/publicTemplates.js`; folders are
  `template_folders`. Every photo upload asks for permission to post the faces in it (`facesOk`, `media_items.faces_confirmed_*`).

- **A giving page is never live before it can take money (FUNDRAISING-2).** Until the org has `stripe_connected` and a Stripe account (`orgTakesGifts`), its pages read "Draft · connect payments to go live", are not counted as live, and the public address answers `notOpen` ("Not open yet").
- **A public page is edited by layers, and publishes only when what it prints is true** (DONOR-2). The tree is
  `shared/pageLayers.js`; order and hidden parts live on `design.layers`, a hidden block is `widget.hidden`. Before you
  publish is `shared/pagePrePublish.js` `prePublish(kind, x)`: lines block, warnings never do, and the server refuses a false
  line (409 `not_true`) for any design with `layers`. A new printed claim adds its line there, not a check of its own.
- **A look draws the page's own blocks, under the giving form (FIX-299).** Every look, in the page's own order, through the one
  `PageRenderer`; `blockDraws` (`PortalWidgets.jsx`) is the one answer to "does a donor see anything here", so nothing
  prints an empty card or band, and the editor says why instead (`blockNote`). A paragraph that repeats the story is drawn
  once; the saved words are never changed. A match or a countdown shows only while its campaign runs, by `endsOn`: open,
  met, or (before its first day and after its last) no sentence at all. Nothing said to a donor or to staff works a match out a second way. Volunteer and membership
  pages do the same (`looks/LookBlocks.jsx`), after the sign-up or after Join (`bandAfter`), leaving out what the look already
  draws (`ownBlocks`, `shared/pageLayers.js`). What a role asks for first is said in the sign-up too, block or no block.
  A page's first Hero block gives its photo when there is no cover, and its second line when there is no story.
- **Every product's page wears the same looks** (`shared/looks.js` is Core). Server-drawn looks read the brand through
  `resolveOrgBrandTheme` and never name another product's table; the editor reaches Programs' page parts only through
  `client/src/lib/pageEditorParts.js`.

## Gotchas
- **A browser assertion on the builder can pass for the wrong reason.** A widget's chrome label carries its
  name, so open the palette and read the palette. (BUILD-95 §5B)
- **A `useCallback` that gains a closed-over value needs it in its deps,** or it goes stale (`apiBase`,
  `formPosition`). (BUILD-95 §5B)
- **"Set up online giving" ticks on EITHER a processor OR a giving source.** "Where giving comes in" lives
  on Integrations, not in the page builder. (BUILD-95 §4)

## Where the code is
- `shared/pageWidgets.js` — the one widget registry (`WIDGETS`, `SURFACES`, `typesForSurface`)
- `client/src/pages/PortalEditor.jsx` — the one builder, portal or `?page=gp_…`
- `client/src/components/PortalWidgets.jsx` — the one renderer
- `server.js` `resolveWidgetsPublic`, `/giving-pages/:id/page/{draft,publish,starter,revert}`
- `client/src/pages/Donate.jsx` — org page, giving page, peer page, `?event=`/`?membership=` modes
- `client/src/components/Settings.jsx` `GivingPagesManager` — list, create, share, fundraisers
- `tests/page-widgets`, `giving-page-builder`, `cover-fees`, `giving-flow-brand`, `build103-soft-credit`
- `shared/p2p.js` — the words, the arithmetic and `donorLine`; `client/src/components/PeerToPeer.jsx`
  (the org's campaign screen), `client/src/pages/ManageFundraiser.jsx` (the fundraiser's dashboard)

---

The sections below were moved verbatim from the old CLAUDE.md. Build entries they cite live in `docs/history/` (one file per brief).

## Database tables (moved from the old "Database — key tables and columns")

### Giving Pages — 2026-07-15
Campaign-specific donation pages, e.g. `/give/:orgSlug/:pageSlug` — distinct from the one org-wide `/give/:orgSlug` page, and **not** the same concept as the `campaigns` table (email campaigns). A gift can carry neither, either, or both of `gifts.campaign_id` (which *email* got them here) and `gifts.giving_page_id` (which *donation page* they gave through) — two independent questions.

- **`giving_pages`** — id, org_id, slug (unique per org, not globally — the public URL is already namespaced by org_slug), title, goal_amount, story, image_url, fund_id (nullable — a page designated to a fund IS that fund's ask, and `Donate.jsx` hides the fund selector when set), status (`active`\|`archived`), created_at, updated_at.
- **`gifts.giving_page_id`** — nullable, no FK constraint (deleting a page never fails/cascades; existing gifts simply keep an id that no longer resolves — same "tolerated dangling reference" pattern as elsewhere, see "Admin data integrity"). Progress bars are always `SUM(gifts.amount) WHERE giving_page_id = ?`, computed live, never a manually-set counter.
- **Archiving** (`PUT /giving-pages/:id`, `{status:'archived'}`) makes the public view route 404 (indistinguishable from never-existing) and makes `POST /donate/:orgSlug` reject new donations against it with 400 — both enforced by `WHERE status='active'` clauses, not a soft UI-only hide. Hard delete (`DELETE /giving-pages/:id`) is separate and irreversible; gifts already attributed to a deleted page are preserved (dangling reference, as above).
- `Donate.jsx` (`client/src/pages/Donate.jsx`) renders the org-wide page, every Giving Page, and every peer-to-peer fundraiser page (below) from one component — not three forks. It branches on whether `useParams()` has `pageSlug`/`fundraiserSlug`, fetches the matching public data endpoint, and threads `givingPageId`/`peerFundraiserId` into `POST /donate/:orgSlug`'s Stripe Checkout metadata.
- `QrCodeBlock`/`EmbedCodeBlock` (`client/src/components/ShareBlocks.jsx`) — one QR/embed mechanism parameterized by URL, reused for the org-wide page, each Giving Page, and each peer fundraiser's own link. Deliberately doesn't import the admin app's `T` design tokens (see file comment) — it renders on both the authenticated Settings screen and fully public pages, which carry their own separate token sets.
- Settings.jsx's `GivingPagesManager` — list/create/edit/archive/delete UI, each page's row expands into a "Share" panel (QR/embed) and (as of peer-to-peer fundraising below) a "Fundraisers" panel.

### Peer-to-peer fundraising — 2026-07-15
A supporter starts their own personal fundraiser under a live Giving Page — turning one donor-facing page into many supporter-facing ones, each shareable to a network the org itself has no relationship with. The single most-cited differentiator of Givebutter-style tools in this product's competitive research; everything else built this session makes Steward better at managing donors it already has, this is the one growth-loop feature.

- **`peer_fundraisers`** — id, org_id (denormalized from giving_page_id specifically so the codebase's "AND org_id = ?" convention — see "Org_id scoping" below — works directly on this table without every query needing the join), giving_page_id (`ON DELETE CASCADE` — a fundraiser cannot outlive its parent campaign, "no such thing as a fundraiser not tied to a campaign"), name, email, slug (unique per giving_page_id, not globally), personal_goal_amount, story, image_url, status (`active`\|`archived`), edit_token (unique, long random value), created_at, updated_at.
- **`gifts.peer_fundraiser_id`** — nullable, no FK (same tolerated-dangling-reference pattern as giving_page_id). A peer-fundraiser gift always carries **both** `peer_fundraiser_id` and the parent's `giving_page_id` — `POST /donate/:orgSlug` re-derives `giving_page_id` from the fundraiser row server-side rather than trusting the client, so the two can never disagree. This is what makes rollup free: the parent page's own `SUM(amount) WHERE giving_page_id=?` already includes every peer gift with zero extra aggregation, and the fundraiser's personal total is the identical pattern one level down (`SUM(amount) WHERE peer_fundraiser_id=?`).
- **No account system for v1** — `edit_token` (same shape as `invites.token`: two concatenated stripped UUIDs, 64 hex chars, stored and looked up directly) is the entire "manage your fundraiser" auth model. `POST /org/:orgSlug/giving-page/:pageSlug/fundraisers` (public, `donateLimiter`) creates the row and emails the supporter a `/fundraiser/manage/:token` link via `sendFundraiserManageEmail()` — **the token is deliberately never returned in the create response itself**, only via email to the address the caller claims is theirs. (Unlike `invites.token`, which is safely returned to the *authenticated admin's own* response because the caller is already a trusted, accountable staff member — this route is fully public and unauthenticated, so returning the token directly would let anyone submit a stranger's real name+email and get durable control of a page attributed to them.) `GET`/`PUT /peer-fundraisers/manage/:token` (public, own `fundraiserManageLimiter` — a separate budget from `donateLimiter` so a fundraiser owner editing their page can't get rate-limited out by unrelated donor traffic sharing their IP) can edit name/goal/story/image but never status/slug/email — status is admin-only (below), slug/email changes would break the link already shared.
- **Admin takedown** — anyone can spin up a public page under an org's name, so `GET /giving-pages/:id/fundraisers` (requireAuth) lists every fundraiser under a page in Settings.jsx's expandable "Fundraisers" panel, and `PUT /peer-fundraisers/:id` (requireAdmin + checkWriteAccess, status-only — not a general edit route, content edits are the owner's own business via their token) lets staff archive one immediately. Archiving has the exact same effect as archiving a Giving Page: the public fundraiser page 404s and `POST /donate/:orgSlug` rejects new donations against it. Both admin routes explicitly omit `edit_token` from their SELECT column list — the admin UI has no legitimate reason to see a supporter's own credential.
- **Leaderboard** (public Giving Page view, ranked by amount raised, active fundraisers only) — this is a fundraiser-facing leaderboard (people who opted in to solicit on the org's behalf), not the donor-facing tiers/badges/leaderboards the "Strategic pivot" section documents as deliberately rejected. That rejection was about gamifying a *donor's own* giving history in a donor-facing portal; this ranks *fundraisers'* voluntary campaign performance, the same standard mechanic every P2P fundraising product (walk-a-thons, Givebutter teams, GoFundMe teams) ships — a different concept, not a quiet reversal of that decision.
- New routes on `Donate.jsx`: `/give/:orgSlug/:pageSlug/:fundraiserSlug` (fundraiser's own public page, same component as the org-wide/Giving-Page cases) and `/fundraiser/manage/:token` (`ManageFundraiser.jsx` — separate lightweight page, not a `Donate.jsx` branch, since it's an edit form not a donation form).
- `client/src/pages/publicTheme.js` — shared `T`/`fmtMoney` for the app's fully public pages (`Donate.jsx`, `ManageFundraiser.jsx`), which render outside the authenticated app shell and don't use `components/shared.jsx`'s `T` (a different, admin-app palette). Factored out once a second public page needed the exact tokens `Donate.jsx` already had locally, rather than letting a hand-copied second `T` drift from the first.
