# Mail and notifications

Read this when you touch anything that sends email: Resend, `donorMailDecision`, the mail block, appeals, bulk mail, sequences, notifications, digests, email links, Gmail or calendar links.

## The rule (Jonathan, SEND-GATE-2, 28 Oct 2026)

**Nothing ever sends to a donor automatically without a clear flip of a switch from Jonathan (the org's Donor
mail, in super-admin) and from the org's director (the email type, in Steward). Both of them always see and
know exactly what is going out.** Every screen, word and test about donor mail serves that sentence.

## The staff rule (Jonathan, STAFF-MAIL-1, 30 Oct 2026)

**The morning email is the only email Steward sends a staff member without being asked. Everything else is a
switch that person flips for themselves.** Each person sets up the morning email in Settings → My email: its
sections (`users.brief_sections`: steps, tasks, meetings, readouts, team), its hour (`brief_hour`, org-local,
default 6) and its days (`brief_days`, weekdays or every day); `notify_thread_nudge` is the whole email's switch
and NULL means on. Every other staff email reads `userWantsEmail(user, kind)` where NULL means OFF, and a
`prefKind` that names no switch in `NOTIFY_PREF_COLUMN` never sends (`tests/mail-suppression.test.js` §12 scans
every `prefKind`). A schedule a person set up themselves (a weekly saved report, a board pack) is already that
switch. The org's Staff mail switch (super-admin) still sits above all of it.

**THREAD-4 (21 Dec 2026): the morning email tells her who to call today and why.** One builder,
`server/mail/morningToday.js`, renders what the tick sends, Settings' preview and "Send me a test", byte for byte. In
this order and nothing else: the org's photo (`photoFor`: its Home photo, else a landscape, the JPEG mail cut
`/landscapes/:id?w=1200&mail=1`, never WebP), "Good morning, <first name>." with the dollars riding on today (and the
days left in the year in December, Home's `yearEndSpan`), **Something we noticed** (one computed fact with its
comparison, the larger in dollars, only when its rows are enough: `NOTICE_MIN_CALLED` / `NOTICE_MIN_OTHERS`), **Your
day** (Home's `/home/cards` meetings, one line each from the person's record; the only part a person can leave out),
**Five calls** (Home's `/home/five`, read in-process as her, so the order and the holds are Home's), **Worth doing
today** (up to three: thank-you drafts ready, a match to ask about, volunteers never asked), the button, and a quiet
line (last week, and her tasks due or overdue: `/tasks/counts?scope=mine` read as her, so the number is the one Tasks shows, FIX-81). Every link is a
GET that writes nothing. An empty morning (no five, no day, no wins) sends nothing. One ledger: `thread_nudge`,
`day:<date>`. It never goes from an org whose Kind is set to Demo or Fixture (`neverSends`; staging's walk org is Kind
Fixture), and "Send me a test" still goes, to her own address only. The older section ticks (steps, tasks, readouts,
team) are stored and ignored; the morning email has no task list and no team roll-up.

**STAFF-MAIL-2 (Jonathan, 31 Oct 2026): the weekly email is the default.** Everyone new (the person who signs up
the org, and everyone they invite) starts with the weekly email ("Your week", `notify_weekly`) ON and every other
staff email OFF, the daily morning email included (`notify_thread_nudge` defaults to false). People who existed
before keep exactly what they had: `notify_weekly` was added with no default (their rows are NULL, which reads off)
and the defaults were set afterwards, so the deploy wrote no rows. The weekly email goes Monday from 7 AM in the
org's time zone (`runWeeklyEmailForOrg`, on the morning tick, ledger `weekly_email`), built from the morning email's
parts and Home's figures (`gifts`, `unthanked` from Home's own start date, donorStatus's lapsed rule), and an empty
week still sends one line. Turning the daily email on turns the weekly one off (`PUT /me/notification-prefs`
answers `weeklyTurnedOff`, and the page's Undo sends both back); ticking both gets both. Its footer link opens
Settings → Your email (a GET never changes state), where the switch is one click. The org's Staff mail switch
stops it like everything else. Tested in `tests/mail-suppression.test.js` §12a and §13. A step with a time today stays in
the morning email unless the person turned on its own reminder, so no step goes unmentioned.

## Rules
- **A staff send to more than one person needs a send plan she was shown (SENDS-2, 22 Nov 2026).** A staff confirm
  (`sendGate.recordStaffConfirm`) is minted by the server, so a route that looped over drafts passed the gate as N
  hand sends ("Send 33 emails", one click, no dialog). Now `POST /send-plans` (`server/mail/sendPlan.js`) builds the
  list (each name, address and subject, and what is refused and why) and `POST /send-plans/:id/commit` sends exactly
  it: once, by the person who built it, within 10 minutes, skipping and naming anything changed since. It is the only
  place a request may mint a second confirm (`server/mail/confirmScope.js` throws `send_list_required` otherwise), each
  confirm records its `plan_id`, and a confirm is for one address. Each bulk door registers a kind (`volunteer`,
  `milestone_reviewed`, `milestone`, `reconnect`); its old route sends one person and refuses more. The browser shows
  every plan in one dialog (`askSendPlan`, `client/src/components/SendPlanDialog.jsx`) and preselects nothing. CI runs
  `scripts/ci/send-plan-scan.js`, which fails on any loop (server, or a browser loop of single sends) that mints
  confirms outside a plan. One click on one draft is unchanged. `tests/sends2.test.js`.
- **A person's Send asks for one yes, by name, before it goes (FIX-308).** `recordStaffConfirm({ …, about })`, or `recordPress` when the
  person's own switches still decide: `about` names the email (`draft:<id>`), and `server/mail/oneSend.js` gives one yes at a time for
  it. A 409 carries its own sentence. A new Send button needs an `about` (`send-plan-scan.js`) and a row in `tests/lib/fix308Once.js`.
- **A gift's thank-you card sends once, whoever holds it (FIX-232, part 3).** Cards are named by the person and the gift's day, and a gift
  already marked thanked gets only the receipt it lacks, or a refusal with who and when (`server/atlas/cardThanks.js`). One written by hand on a task is never held to it.
- **A volunteer reminder is only a reminder while its shift is tomorrow (SENDS-2).** The list hides one whose shift
  (its slot, or its sign-up's) is not tomorrow in org time, a send refuses it by id ("Ana's shift was Nov 14, so this
  reminder is out of date."), and the hourly volunteer sweep sets it `expired`. Any other volunteer draft older than
  14 days is listed under Older drafts (`server/volunteers/toSend.js`).
- **A starter names only fields its engine fills (FLOWS-18, 17 Nov 2026).** The campaign starters open in the block
  editor, so they use its fields (`shared/emailBlocks.js` EMAIL_MERGE_FIELDS: `{{last_gift_amount}}`, never the older
  `{{gift_amount}}`, which it now reads as the same gift for drafts already saved); letters use the brand kit's.
  `tests/flows18.test.js` §2 fails on any starter, template or letter tag its engine can't fill.
- **One audience, reasons that add up (FLOWS-7, 12 Nov 2026).** The Overview, the campaign editor and the send read
  `shared/numbers/audienceReasons.js`: Everyone's people only (an archived or erased record is never mailed by a campaign), each
  in one place by `donorMailDecision`. The suppression list gives bounced, then complained, then the newest reason.
- **A draft's links open (FLOWS-7).** Drafts to review checks every link and any video claim (`server/drafts/linkCheck.js`);
  a problem is one brass line at the top of the draft, and the words are never changed for her.

- **One master switch: Off means nothing goes out (SENDS-1, 7 Nov 2026).** The org's Donor mail (`orgs.emails_enabled`,
  with mailPolicy's onboarding and demo rules) is the master; each email type in Settings, Automatic email only narrows what
  it allows. While the master is off, every surface says Off (`/mail-types/status` state `off`, never "Waiting"; each
  type's switch draws Off and keeps her choice for later; the Sequences page reads "Off: email is off"), and no journey or
  sequence step sends: a due step becomes a draft in Communications (`server/outreach/sendsOff.js`, one per step per
  person, `milestone_drafts` source `journey` or `sequence`), the journey send is `skipped` with reason `email_off`, and no
  enrollment is closed as "unsubscribed". A sequence with an empty step or no trigger can't be Active: every way of turning
  one on refuses with the reason (`sequenceActivationProblem`; the milestone sequence, which drafts each email per
  person, is the one exception). `tests/sends1.test.js` §1 runs a whole worker day with Off and counts zero sends.
  `scripts/ops/sends1-off-audit.js` lists orgs that broke this before it was a rule.
- **Every renderer goes through giftSentence (SENDS-1).** The send, the draft (the text part), the subject, the test,
  the campaign preview and the editor's own preview (chips) all apply `withoutMissingGift`. In the editor a swapped
  sentence is a locked span (`data-st-keep`) that reads back as her own words, so a preview never rewrites a template.
  `tests/sends1.test.js` §5 renders every starter for a never-giver and scans for "given before" and "again".

- **A preview is one of her donors (SWEEP-3).** With nobody chosen, a template's preview, a card's subject and an
  Automatic email sample are the org's newest giver (`defaultPreviewDonorId`, `sampleDonor`), with the org's own
  name; "me" is Preview as yourself, and a test send is always to her, as her. A one-person email leaves out a
  missing org address and says where to add it, never "[org address]". A campaign segment named Lapsed is the lapse
  rule (`lapsedIds` from `donorStatus.quietIds`), the people Audience counts as Lapsing or lapsed.
- **SECURE-2 (2026-10-29): a campaign says what it did.** "Sent to 412 of 500 · 88 not sent" with its
  reasons, "Sent to 500", or "Not sent", from `campaignDelivery.js`, read by every surface that names
  a sent campaign; the truth check (`mailCampaigns`) holds them together.
- **SECURE-1 (2026-10-28): a merge value is text.** A donor's name filled into email HTML is
  escaped (`renderMergeFields`, `legacyCampaignBody`, sequence steps); a subject passes
  `{ text: true }`. HTML put into the editor or preview goes through `client/src/lib/safeHtml.js`.
- **Every automatic donor email is a type in `mailTypes.js`, and every type starts off (SEND-GATE-2).** The gate
  (`sendGate.js` `decide`) sends an automatic message only if Donor mail is on (`orgs.emails_enabled`, asked by the
  proxy first) AND its type is on in `org_mail_types` AND (who gets it is Everyone and the person is not Never, OR it
  is Only donors I choose and the person is Always include). The person's setting is `donors.auto_email` (Always
  include) and `donors.auto_email_never` (Never); neither is Follows your settings. A kind in no type is one of
  the two exempt links a donor asks for (`express_link`, and `your_page_link` below) or mail a person sends by hand (`BY_HAND`), held without that press. Tag a new
  donor send with a kind its type lists, or `tests/send-gate-2.test.js` fails (it also fails on a type no path
  sends). The ONE write of a type is `POST /mail-types/:key` (routes/mailTypes.js), with `confirm: true` and who
  gets it to turn one on; every switch in an editor is that same call. Every automatic email that goes is kept in
  `auto_mail_sent` with what it said (Going out's Sent); every held one is `mail_blocked` with `held_reason`.
  Going out's "next 7 days" (goingOut.js) reads the sweeps' own due dates and the same rule; a new automatic send
  that runs on a schedule adds its due rows there. Membership renewals send nothing on their own (a renewal note
  is a journey step).
- **The Your page link a donor asks for always goes (`your_page_link`).** Jonathan said yes on 2026-12-28 ("yes to both").
  It passes only the "Fundraiser page links" switch. Donor mail off, a bounced or blocked address, the Trash and a death
  still hold it, and the page then says so and never that one was sent. Two callers, both in `routes/supporter.js`: the
  donor's own request, and a person on staff pressing "Send their page link"; a third fails `tests/send-gate-2.test.js`. A link staff or a volunteer page
  makes stays `fundraiser_manage_link`. (FIX-199, PR 2)
- **The note after a donor changes their own gift (`portal_change`) follows the "Monthly gift changed" switch**, off by
  default like the rest. It goes only after Stripe agreed, once a change, and a note that can't go never undoes the change.
  The same yes, the same day. (FIX-199, PR 2)
- **Staff mail and Donor mail start OFF, and only the super-admin toggle turns either on (FIX-53).** `orgs.emails_enabled`
  (Donor mail) and `orgs.staff_mail_enabled` (Staff mail) default false, and every org insert writes both as a `false`
  literal. The one write of ON is `POST /admin/orgs/:id/mail-switches` with `confirm: true`; it stamps
  `<staff|donor>_mail_set_at/_by/_by_name`, and the console shows that, or "Off since created". `/email-switch` only
  turns mail off. Signup, provisioning, Close a deal, Mark onboarded, a plan change, a payment, a webhook, an import, a
  boot step, a seed or AI never turn a switch on: `tests/fix53-mail-off.test.js` scans every non-test `.js` file for it.
  Existing NULL Staff mail still follows Donor mail; no deploy rewrites an existing org's switch.
- **A donor gets automatic email only if the org turned it on for them (SEND-GATE-1, extended by SEND-GATE-2 above).** `donors.auto_email`
  starts false and only a person on staff turns it on (`routes/mailTypes.js`, which took over `routes/autoEmail.js`). `sendGate.js` `sendToDonor`, inside the
  wrapped client, sends an org's donor mail only to switched-on people or on a staff click recorded in
  `send_confirms` for that one message (pass `_stewardConfirm` from `recordStaffConfirm`). A held message is a
  `mail_blocked` row with Send, never a queue. Tag every new donor send with `_stewardOrgId` and a kind; an untagged
  send outside the named staff/sign-in/Jonathan list fails `tests/send-gate.test.js`. An import fires no trigger.
- **Privacy mode decides what capture may keep, and with it off nothing changes (CLIENT-SAFE-1).** `orgs.client_privacy`
  plus `donors.is_client`. Every capture door asks `clientSafe.js` first: `privacyFor(orgId)` (who is a client) and
  `screenForStore(...)` (what of an email may be stored). A client is never SEARCHED for, a message with one on it is
  read for its From/To/Cc only and never fetched whole (Gmail `format=metadata`, Graph `$select` of addresses), the BCC
  address drops it, a capture card is never made from it, a calendar meeting with one is not logged, and Tell Steward
  refuses a memo about one and keeps nothing. Every other email has its health sentences replaced with
  `HELD_LINE` before ANY write (subject included); with AI off, or a model read that failed, only the date, direction,
  people and subject are kept. `privacy_holds` records that something was held, never what. Gifts are untouched.
  Never claim HIPAA compliance in any copy: Steward is not compliant and has no business associate agreements.
  `tests/clientsafe1.test.js`.
- **An email is built from the same widget blocks as a page (EMAIL-1).** shared/pageWidgets.js has the
  "email" surface; shared/emailBlocks.js `renderEmail` turns blocks into table-based, inline-styled HTML with
  the org's ONE brand (portal_settings) read at render time, so a colour change reaches pages and emails at
  once. In send mode any problem (an image without alt text, an unknown field, a blank still in brackets)
  throws `EMAIL_NOT_READY` and the whole send is refused. The footer slot is always emitted and is filled
  with `unsubscribeEmailFooterHtml` for each person. No WebP in email: media photos are stored as JPEG.
- **Every email is written in its preview (EDITOR-1).** `client/src/components/EmailEditor.jsx` (templates,
  one-person emails, starters, journey steps' templates) and `CampaignEditor.jsx` (campaigns) sit on
  StewardEditor. The preview is the server's render with `editable: true` (`renderEmail`, preview mode only):
  typed fields carry `data-st-edit="<block>.<field>"` (a text block is one region, Enter makes a paragraph) and
  every field is a chip (`data-st-token`) filled for the person previewed, so typing around it keeps the field;
  the editor reads chips back as `{{field}}`. "Preview as" names any person of the org (`as`, org-scoped). A field
  always lands somewhere (BUILDER-1): from the Fields tab it goes at the caret when she is typing in the selected
  text, else at the end of the selected text block, else of the first text block, as `{{field}}` in the words
  themselves, and a toast says where ("First name added at the end of the letter"). The Fields tab shows each
  field's value for the person previewed (`fieldInfo` on the preview answer), or that it is empty for them. Undo
  and Redo cover typing, settings, adding, moving and removing back to the last save; History is the saved
  versions. A block waiting for its event, giving page or video is a box saying so in a preview (none in a send,
  which refuses it). A locked block (the tax lines) is never marked and has no Remove. A send never
  carries any of it. A campaign keeps its own blocks (`campaigns.email_blocks`, written by PUT/POST
  `emailBlocks`), and an older HTML campaign is converted to blocks when it is opened (`htmlToBlocks`), never in
  the database. Unsaved blocks preview through `POST /email-preview`.
- **The full builder's parts live under the editor, not in it (BUILDER-2A).** Columns, Box, Social and Code are
  email blocks (`shared/emailMoreBlocks.js`, drawn inside `renderEmail` with its own helpers): real table cells and
  nested tables, the phone stack through `PHONE_MEDIA`, a plain-text part, every problem refusing a send. A Box holds
  blocks one level deep (a Box in a Box is refused) and its children count toward `MAX_BLOCKS`. Social reads
  `portal_settings.social_links` (Brand, https only) at render time and leaves out a network with no link; its icons
  are Steward's own PNGs in `client/public/email-icons/`. Code is pasted HTML cleaned to the email allowlist
  (`shared/emailCodeSanitize.js`); whatever was taken out is a problem, so a send with it is refused; it is
  admins' only (`roles` in pageWidgets.js, the screen enforces it). There is ONE style model, BUILDER-1's
  (`shared/emailBlockStyle.js`: `style { align, width, height, pad, mt, mb, border, radius, bg, hide }`, what each
  type takes in `STYLE_CAPS`); `EMAIL_BLOCK_STYLE` publishes it, read from those constants, never a second copy.
  The new blocks have their caps there; an image's `height` (BUILDER-2A) keeps its shape. A block may carry an
  `id`, kept and never added; a block without style or id renders byte for byte as before
  (`tests/builder2a-email-parts.test.js` §3 holds every starter to main's hash). Saved blocks are
  `email_saved_blocks` rows (org-scoped, actor-stamped, removed through the one Remove with Undo); using one, or one
  of Steward's ready-made sections (`shared/emailReadyBlocks.js`), hands back a copy with fresh ids, never a link.
  `POST /email-export` is the email as HTML with a sample unsubscribe line; it reads, never sends.
- **The builder moves blocks three ways, each one undo step (BUILDER-2B).** A tile or a saved block dragged from the
  left pane (the browser's own drag, `DRAG_TYPE`), the ⠿ grip on a selected block (pointer events: press, move,
  release; the browser's drag is unreliable when it starts inside the frame), and Alt+Up/Down (not inside paragraphs
  of text, where Option+arrow moves the caret). All land through `client/src/components/email-builder/frameDnD.js`'s
  drop line and `useEmailBuilder` (`insert`/`insertBlocks`/`moveTo`); the footer stays last, a leading header first.
  The floating "+" between blocks opens the same tiles and blocks. Saved and ready-made blocks come back from the
  server as copies with fresh ids. Copy and paste carries `STEWARD-EMAIL-BLOCKS:` + the blocks and the org on the
  clipboard; a paste from another org is refused, and every paste is validated with the email it joins.
  **A click selects the block it lands on (BUILDER-2B):** nothing the editor draws sits over another block. The
  selected block's handles stand in the margin beside the email (inside its own corner when there is no margin);
  the "+" shows only once the pointer rests on a line. `tests/builder2b-drag-blocks.test.js` §5 clicks every block
  type's middle, edge and padding, and the corner where the handles used to sit.
- **A preview is light unless Dark mode is pressed (BUILDER-2B).** Both preview routes pass the render through
  `previewScheme(html, dark)` (shared/emailBlocks.js): pressed, the dark block applies; not pressed, it is disabled
  and the page says `color-scheme: light`, so a viewer's dark computer does not darken it. A send never goes through
  it: real inboxes still get light and dark.
- **A campaign follows its type, not the automatic-email switch (TRUST-1, Jonathan 27 Oct).** A campaign is a send
  someone clicks. `donorMailDecision("campaign")` asks `mailTypes.holdReason` like `sendGate.decide`: Campaign emails
  on; Everyone and not Never, or Only donors I choose and Always include; plus the marketing refusals. `auto_email`
  governs automatic kinds only. With Campaign emails off the people "wait" and a pressed campaign is held at the gate.
- **A do-not mark survives the Trash (FIX-104).** The mail decision reads live people only. A person who comes back after they
  were deleted starts with their old marks because a trigger on `donors` puts them there (`trg_new_person_keeps_marks`, see
  `people-and-records.md`), not because a send looks in the Trash. An unsubscribe click is kept by address
  (`email_suppressions`) and on the person (FIX-146, below).
- **A request sweeps its own org only (TRUST-1).** A route that triggers a sweep passes `req.user.orgId`; the
  all-org pass is the hourly job's. A sequence Steward makes on its own is made off (`paused`).
- **No gift, no gift sentence (TRUST-1).** `shared/giftSentence.js`: every renderer turns a sentence naming a gift
  field into "Thank you for being part of this." for a person with no gift.
- **A campaign says who it can reach in one line that adds up (EDITOR-1).** `segment-preview` answers `audience`:
  total = can get it + one group per reason, and while Donor mail is off (or the demonstration org, or not
  onboarded) the people it would reach are one group and `sendable` is 0. "Send to N" names who it would reach
  and is never live while `sendable` is 0; `blocked` is the sentence beside it. A scheduled time that has gone
  is refused by the server; the Send it later field starts empty.
- **Every email in Templates opens in the EMAIL-1 editor (FIX-30).** A one-person email (the five
  `channel:"email"` kinds in shared/brandKit.js) and a campaign starter (shared/emailTemplates.js) open as a
  saved template with `starter_key` `person_<kind>` or `campaign_<key>`, made from the org's current words on
  first open (shared/emailTemplateLibrary.js has the converters). A one-person email's save writes its words
  back to `message_templates` and marks it reviewed, so `/templates/:kind/draft`, journeys and the volunteer
  sweep keep reading the store they always read; its fields are the brand kit's; a receipt or year-end
  statement carries its tax lines as a locked block a save cannot drop or change. `emailCompose.templateFor`
  never returns a `person_` template, so it cannot become a campaign or another draft's words. Printed
  letters keep their own editor.
  `/templates/:kind/draft` takes Steward's unchanged words (FIX-322): the draft waits unreviewed for a person. `letter.pdf` needs saved words.
- **The thank-yous are emails too (FIX-56).** The four thank-you kinds print as letters and fill the
  thank-you task's email, so they are in `PERSON_KINDS` and open in the EMAIL-1 editor; their card keeps
  "Quick edit and print" for the letter form. A card says "Edit in editor" only when it opens that editor; a
  letter-only kind (the lapsed note) says "Edit letter" and opens in place of the library, never above it.
- **The signature is the sender's (FIX-56).** `{{signature}}` is `brandKit.senderSignature(org)`: the Brand
  signature, else the org's name. It is never a missing fact about a donor, and a preview with no Brand
  signature says "Add your signature in Brand". An organisation's `{{first_name}}` is its named contact,
  else "friends at <name>" (shared/greeting.js).
- **Each person signs for themself first (FIX-57).** `senderSignature(org, user)`: the user's own signature from
  Settings, My profile (`users.sign_*`; the block, else name, title, phone), else Brand's, else the org's name.
  The signer is the user who opens the draft, a campaign starter's creator, or a thank-you task's assignee
  (`taskId` on `/templates/:kind/preview` and `/draft`). Never a donor's name or a sample person's.
- **No placeholder reaches a donor (FIX-57).** The send gate holds, before anything else and even after a staff
  click, a receipt or year-end statement when the org has no `receipt_address` (`no_org_address`), and any donor
  email whose words still carry a merge placeholder (`brandKit.placeholdersIn`: "[org address]", a `{{field}}`,
  "Dear ,", "Hi," alone on its line, never "Hello, Gus.", FIX-217), reason `placeholder`. Both show on Going out's Held list. `renderTemplate` leaves an empty org
  address out rather than print "[org address]", and reports it missing.
- **What counts as an unfilled field is decided in `shared/numbers/unfilled.js` and nowhere else (FIX-277).** A campaign with
  one can't be sent, scheduled or approved, and a sequence with one can't be saved or turned on; nobody is mailed first. Every
  email somebody here typed passes `server/shared/emailLeft.js` at the send gate, which holds it and says which words. Names on file
  (`server/core/namesOnFile.js`) don't count, and a receipt or notice in Steward's own words keeps only the older check, so it goes; a journey email
  with one goes back to drafts, with one task for an admin.
- **Video in email is a picture.** The video block is its thumbnail with a play button, linking to the
  org's own video page `GET /watch/:orgSlug/:provider/:videoId`; no inbox plays video.
- **Whose yes a campaign needs is the organization's choice (FIX-322).** `orgs.campaign_approval_first` is an admin's choice in Settings,
  Automatic email. Until one chooses it is off, except for organizations already using approval when it came (`campaign_approval_used`, a list
  taken once). `mayYes` in `server/outreach/campaignYes.js` is the one answer: an admin always; off, any staff
  member who sees everybody; never a view-only person, a volunteer coordinator or staff kept to their own people. Nothing else asks for a role.
  Turning it on or off sends nothing and changes no campaign. Turning campaign emails ON stays an admin's: their Send or Schedule box names
  what it turns on and any other email that would go with it, does it through `POST /mail-types/campaign`, then sends what it said.
- **With it on, a campaign goes out only on an admin's yes (FIX-135).** They sent it, scheduled it or approved it. An
  admin who presses Schedule on one that waits for approval has said yes to it (FIX-134); anybody else's save leaves
  it waiting, and so does a test. `statusFor` in
  `server/outreach/campaignYes.js` is the one place that answers `scheduled`; no route sets it on its own.
  A yes covers the words, who it goes to and when: anyone else's change to one of them sends it back to
  `awaiting_approval`, which the scheduler never picks up, with everything kept. A save that changes nothing, or
  only the name, keeps the yes (unless the email says the campaign's name). An admin's own edit needs nobody's yes.
  Admin means admin of the organization being worked in (`isAdminHere`), never of the home one. A campaign put back
  from the trash after its send time is a draft. The scheduled send claims each campaign at its own turn, only while
  still scheduled and due, and sends the row the claim gives back. While one is scheduled,
  waiting or going, taking it out and putting it back are an admin's. Core asks through `server/core/ownRules.js`.
- **Every admin is told that one waits, in the bell (FIX-134).** One line each under Waiting for you, soonest send time first, read
  off the campaign as it stands (`server/outreach/bellWaiting.js`, handed to Core through `server/core/bellWaiting.js`). Who is an admin is
  `isAdminHere`, and for anybody else no campaign is read. It has no Dismiss and no switch: it goes when the campaign stops waiting. It is
  not in `bellNotices`, so it never reaches a phone. Who made it wait, when and why (`asked`, `changed`, or `people` when a group's people
  changed) is written by `asked` in `campaignYes.js`; every write that can leave one waiting adds what it answers. Approving leaves it, for an Undo.
- **A yes covers the email that was on her screen (FIX-134).** Both Approve buttons send the `version` she read (FIX-164) and the `mark` of who
  the box named (FIX-181); `POST /campaigns/:id/approve` compares both under the row's lock and approves nothing when either is different.
  A call that names neither works as before, for a tab opened earlier.
  In the list that is the version from when she opened the row, not from the list's latest read of itself. A box left open past the send
  time asks again.
- **For a group, or people picked one by one, that yes covers the people it reached then (FIX-181).** `server/outreach/campaignPeople.js` keeps
  it in `campaign_yes_people` and is the one place that compares. Anything that writes a group, its people, a saved
  audience or a saved report goes through `ownRules.around(table, req, id, work)`, which sends the emails it
  changes back to an admin and gives the sentence to show; the scheduled send checks again and mails the list it
  checked. Every path that gives a yes calls `keepYes` in its own transaction. Fewer people, a new name and somebody
  who comes to fit an unchanged rule keep the yes. Locks: `turn()` before any other, then the emails in id order,
  then the group. Removing a group
  an email uses is an admin's, and the email becomes a draft. A retired or merged email is a draft, and Schedule,
  Approve, Ask and Send refuse it.
- **A journey step can start from a template (`draft: "template:<id>"`)**: it writes a review draft, never
  a send. Review and Agent drafts can start from a template the same way.
- **A video thank-you is a draft, never a send.** Saving one writes a `milestone_drafts` row with a link
  to `/v/:token`; staff send it. The page's GET writes nothing; the view is a POST beacon that records it
  once on the timeline (`video_thanks`). Files are per org through assetStore, 60 MB, WebM or MP4 by magic
  bytes. There is no virus scan on the host. (PARITY-1)
- **Auction notes are drafts (`milestone_drafts`, keys `auction-closing:<id>` and `auction-winner:<id>`).**
  "Bidding closes soon" and the winners' pay links are written by a staff press, one per person, once, and
  sent by a person through `/milestone-drafts/:id/send`. The closing note is kind `milestone`; a winner's
  pay link is kind `auction_winner`, TRANSACTIONAL (FIX-20), so an unsubscribed winner gets it once a person
  presses Send, and a bounce, complaint, deceased or sample flag still refuses it: no draft is written for that
  winner and the Winners list says why beside Copy pay link. Steward sends no outbid email or text. A sent
  draft's http(s) links are clickable. (PARITY-2, FIX-20)
- **A bidder's second-device sign-in link is kind `auction_signin`, transactional** (FIX-20). It is asked for
  on the auction page and goes only to an email registered for that auction.
- **No workflow recipe sends to a donor (FIX-12).** It writes a draft to Drafts to review. The automatic
  donor-facing sends that remain are listed in `docs/history/FIX-12.md`; a new one needs Jonathan.
- **The automatic sends Jonathan has confirmed.** The FIX-12 list in `docs/history/FIX-12.md`. Volunteer shift
  reminders were on it (FIX-14) and came OFF it in PARITY-3, by Jonathan's brief: they are drafted the day
  before and staff send them in one tap (`docs/decisions/people-and-records.md`).
- **Volunteer mail goes through `donorMailDecision` like donor mail.** Kinds `volunteer_reminder` and
  `volunteer_link` are transactional: deceased, bounced/complained, `email_unreachable` and `is_sample`
  refuse, as do the block list, the org switch and the demo org; the marketing opt-out does not. (FIX-14)
- **"Your meetings today" is opt-in (`users.notify_meeting_brief`, default false) and goes to the staff
  member's own address only**, built by the same `composeTodayMeetings` as Home. (FIX-12)
- **Decide every donor-facing send through `donorMailDecision(kind, email, orgId)`, and add a new kind to
  `DONOR_MAIL_POLICY` before it can send.** An unclassified kind fails closed; `getSuppressionReason` may be
  called only from there (source-scan pinned in `tests/mail-suppression.test.js`). (BUILD-58)
- **Mail is decided by the person, not only the address (FIX-169).** Always pass `donorId`. The marks are read by address among people
  on file, so somebody in the Trash has none there. In the Trash is `in_trash`, nobody found is `nobody_found`, and merged since is the
  kept person's answer (`heldWho`). The lookup is never caught: if it can't be read, nothing goes. `donorMailDecisions` (a whole list)
  doesn't look, so give it only people read with `deleted_at IS NULL`.
- **What still reaches somebody in the Trash, by itself:** a receipt for a payment just taken, the notice that their own monthly gift
  changed, and a sign-in link they asked for (`GOES_FROM_TRASH`). A person pressing Send on a receipt is refused. (FIX-169)
- **A refusal for the Trash changes nothing that is waiting (FIX-169).** The draft, the held email, the pledge's next reminder and the failed-card
  count stay as they are, and are there again after Restore. A job passes over them in its query, because a refusal moves a count on.
  Lists of waiting email leave them out; a send list names them under who won't get it. The one thing that ends is a sequence: the
  place is closed as `removed` in both jobs, and Restore doesn't start it again.
- **A sender with a person says who, `_stewardDonorId`.** Without it the send gate puts a held email down to somebody found at the address,
  and for two people who share one that can be the wrong one. The held row's payload keeps the id, so a row without it is known to be a
  guess: somebody else on file at that address is enough for it to go, by their own marks. Receipts, year-end statements and pledge reminders
  always said whose they were, so they never use the guess. A new sender passes the donor id (`sendDonorLifecycleEmail`, last argument). (FIX-169)
- **Failed-card emails keep the days between them,** however late one goes (`dueAfter`). (FIX-169)
- **Transactional mail ignores the marketing opt-out but never deliverability.** Receipts, year-end,
  dunning, recovered thank-you, recurring changes and card-expiring skip `email_suppressions` opt-outs and
  still honour bounced/complained, `email_unreachable` and `deceased`. (BUILD-58, BUILD-94)
- **One mail policy: `mailPolicy.js`, asked by `orgMaySendEmail` and the client proxy (MAIL-1).** Every send
  is staff, donor, account, billing, Jonathan or onboarding by its `_stewardKind`; an unknown kind on an
  org's send is donor mail. Onboarding never sends. Staff and donor mail wait for `orgs.onboarded_at` (first
  real donor-file import, or a super-admin's mark) and the org switch. Account and Jonathan mail always go,
  except that a demonstration organization sends nothing outside itself (`server/core/demoMail.js`, a closed list: a new account kind
  starts refused there, and the screen that asked says nothing was sent) (FIX-252);
  billing goes before onboarding unless `MAIL_BILLING_BEFORE_ONBOARDING=0`. Tag every new org send with
  `_stewardOrgId` and a kind, or route it through `donorSendOpts`, `notifyUserOnce` or `sendDigestEmail`.
- **Three mail switches per org, in super-admin (FIX-48).** `POST /admin/orgs/:id/mail-switches` sets Staff
  (`staff_mail_enabled`), Donor (`emails_enabled`, refused on a demo org) and Billing (`billing_mail_enabled`),
  audit-logged in that org's log. Staff off: Steward sends the team nothing automatic ("Send me a test" still goes,
  `STAFF_ON_REQUEST`). A staff switch never set (NULL) follows the donor switch, as it always did; any press writes all
  three. Sign-in mail has no switch. A staff send asks `orgMaySendEmail(orgId, CATEGORY.STAFF)`, never the default.
- **A refused send is failed once and never retried (FIX-48, `mailRefusal.js`).** Every "not delivered" is one of
  three: `wait` (the org's own mail is off: not consumed, goes when it is on), `transient` (5xx, 429, network,
  Steward's own key or From: retried, a pledge reminder a day later) or `permanent` (a 4xx about the message, a hard
  bounce, unsubscribed, deceased, no address, the block list: marked failed with its reason, in `email_log`, never
  tried again). Pledge reminders keep it on `pledges.reminder_failed_at`/`reminder_error`; dunning logs `dunning_skipped`.
- **Before the real Resend key goes back on, or an org's donor mail is switched on, run
  `DATABASE_URL=<prod> node scripts/ci/mail-preflight.js`.** It only reads, in a READ ONLY transaction. (MAIL-1)
- **No automated onboarding or welcome series to org staff, ever (Jonathan, 2026-10-04).** He writes and
  sends onboarding himself; nothing creates an onboarding sequence and the engine stops any left over.
- **Refuse `is_sample` donors, demo orgs and mail-off orgs for every kind, above the transactional split.**
  `orgMaySendEmail` reads `orgs.emails_enabled` + `is_demo_org`, fails closed, and is asked by
  `donorMailDecision`, the digests and the onboarding drip. (INCIDENT 2026-09-22)
- **Send only through the wrapped `resend` client in server.js and never construct another.** Its Proxy logs
  every `emails.send` to `email_log` (recipient DOMAIN only, never the address) and applies the permanent
  block; `opsAlert` and `routes/migc.js` are the known raw sends and check the block themselves. (BUILD-97)
- **`email_log.gate` and `donor_ids` (ids, never addresses) record which arm of the send gate let a donor
  message go and to whom (HARDEN-1).** `scripts/ops/auto-mail-switches-readonly.sql` reads them by hand. The
  3:30 AM nightly check that read them was removed (NIGHTLY-OFF); its five checks live on as read-only
  `scripts/*-readonly.sql` files that Jonathan runs.
- **Build org-scoped send options with `donorSendOpts` (or set `_stewardOrgId`/`_stewardKind`).** That tag is
  how the proxy attributes the send and refuses it when the org's mail is off. (BUILD-97)
- **Seed scripts create orgs with `emails_enabled=false, is_demo_org=true` and seed addresses only at
  `*.example.com`.** script-guards enforces it; `/admin/orgs/:id/email-switch` refuses to enable a demo org. (INCIDENT)
- **A `provisioned: true` registration is born with mail off and gets no onboarding-sequence row at all.**
  A dormant enrolment fires the day mail comes back on. (INCIDENT)
- **Take From, Reply-To and List-Unsubscribe from `orgSendingIdentity(orgId)` only.** Unverified: Steward's
  domain, the org's display name, a Reply-To that reaches a human. A domain belongs to one org (global unique
  index). (BUILD-88c)
- **Any emailed link that changes state renders a confirm page on GET and acts on POST.** Link scanners
  prefetch; `/unsubscribe` names the org on GET, and the RFC 8058 one-click POST gets a bare 200. (BUILD-94, BUILD-90)
- **Write an unsubscribe to `email_suppressions` as well as `do_not_email`, imports included.** The decision
  reads suppressions; a Mailchimp unsubscribed contact imports as unsubscribed, never reachable. (BUILD-94)
- **The unsubscribe link marks the person as well as the address** (FIX-146, `server/webhooks/markUnsubscribed.js`), in one
  transaction, stamped `system:unsubscribe`, so a merge or a change of email never makes them mailable. That organization only,
  the Trash too, the record they were merged into; never an erased person, and nobody when the link names no organization.
  Who an address is, is asked of `server/core/whoseAddress.js` only: whoever has it, or whoever had it when nobody does now. Receipts,
  year-end statements and failed-card notices still go. No Undo (a merge, an import, a memo) takes the mark off afterwards
  (`pressedSince`, `server/core/unsubscribed.js`).
- **Somebody who unsubscribed gets email again only when they asked** (FIX-123, `server/donors/emailAgain.js`), with how and which
  day, in one transaction that keeps the ask (`email_asked_again`). Only this organization's unsubscribes go: never a bounce, a
  complaint, another organization's line or one with none. The email tool's older word is skipped, a newer or undated one counts
  (`askedSince`). Who said no is asked of `server/donors/emailNo.js` only, which never guesses. Whoever shares the address and
  didn't ask is marked themselves. A box opened before a newer unsubscribe is refused (`seen`).
- **What a person said about their own email is kept on that person until they ask again** (FIX-123, `email_said_no`,
  `server/core/ownNo.js`), marked already or not: the link, the email tool and a spam complaint write it, and `keep` writes down
  what is said only elsewhere before that goes (another's ask, a couple's split, an erase, an emptied Trash). Only their own ask
  ends it. Two records that are one each keep their own, so undoing a merge gives each back what they said. An Undo asks `kept`.
- **Mailchimp's date for an unsubscribe is the last time anything on that contact changed there**, a tag Steward put on included.
  So somebody who asked for email again and is still unsubscribed there can be stopped again, dated that day. It is the safe side,
  and why the dialog says to change it there too.
- **The email tool connection reads by default and adds people only when `mapping.push` is true.** One address
  the tool refuses is listed on the card with its reason and skipped; BROKEN is for a dead connection only. Demo,
  sample and not-real addresses are never pushed. Read-back lands only on people already in Steward. (MAILCHIMP-1)
- **Everybody who unsubscribed in the email tool is stopped here, and a list read partway never counts as read.** Any list from
  either tool is read by `server/finance/emailToolList.js`, whose `finished` is true only when the tool said that was all. Not
  finished: nobody is added, no tag changes, "Last read" keeps its time, and the card says so. Who an address is and how it is saved
  is `server/core/emailToolOptOuts.js` only, for the read and for Mailchimp's message: an unsubscribe follows the person to a new
  address, one that stopped working doesn't. (FIX-208)
- **A group's tag goes on in the email tool and comes off when they leave, and only tags Steward put on come off**
  (`server/finance/emailTags.js`, `email_tool_tags`). Whose comes off is worked out from everybody in the groups, never from who
  a run may add. Mailchimp tag calls always carry `is_syncing`, so none starts an automation. The night
  adds nobody and puts on no tag a press didn't ask for: joining a list, or a tag, can start an automatic email there. A no from
  either person covers a shared address, and the marks are read again right before each call. A tag that fails, or a tool that says "slow down", is a sentence and never BROKEN. (FIX-160)
- **A hard bounce sets `email_unreachable` with date and reason; a complaint unsubscribes; both write a
  timeline line.** (BUILD-94)
- **Map a Resend webhook event to an org only by the From address matching exactly one verified sending
  domain, never by payload fields.** Global suppression still applies; `email.opened` stays unsubscribed. (BUILD-94)
- **No postal address, no marketing send: refuse it, do not warn.** Scheduled campaigns go back to draft and
  sequences HOLD without consuming a step; this supersedes the older "footer degrades, never blocks" note. (BUILD-94)
- **An empty explicit segment is zero recipients, in preview and send.** `filterBySegment` must
  never fall through to everyone; "All Donors" filters to donors and only "Everyone with an email" crosses
  person types. (BUILD-88c, BUILD-94)
- **A campaign writes exactly one email interaction per email, on the record it went to (`metadata.via="campaign"`); "Send me a
  test" goes only to the caller and writes no recipient row or interaction.** (BUILD-88c)
- **Render the composer preview with the send's own renderer for a real named recipient, and take the merge
  chips from the renderer's list.** An offered token the renderer lacks ships braces to donors. (BUILD-88c)
- **Report delivered, opened and unsubscribed as counts only, never per person.** Per-person opens is a
  data-handling and customer-agreement change, not a switch. (BUILD-94)
- **Convert a scheduled `datetime-local` with `orgTime.localToInstant`, never straight into timestamptz.**
  (BUILD-94)
- **Sequences: she wrote every word, she turned it on, each send is hers, and no model is on the send path.**
  `/sequences/tracked/:id/turn-on` refuses a super-admin; turn-on is audited and every send's timeline line
  quotes it. (BUILD-94)
- **A journey email step can send itself, and only like a sequence (AUTO-1, 21 Oct 2026, Jonathan's yes).**
  Off on every journey, ready-made ones included; `journey_auto_steps` holds who turned one step on and a
  fingerprint of its words, and new words hold the sends until someone turns it on again. Only words a person
  on staff saved (`email_templates.words_saved_*`, stamped by her own Save or Publish, never by a starter, an AI
  proposal, a super-admin or the Agent). Owners and admins only, never a super-admin or the Agent, after a
  confirm with the words and "About N people will get this in the next 7 days" (audited). A step that opens is
  scheduled (`journey_sends`, one row per step, the claim) for the next weekday, never the same day, so
  "Sending tomorrow" can be read and skipped the night before; it sends 9 to 11 AM in a human-confirmed org
  timezone through `sendStaffWrittenEmail`, the one sender a tracked sequence uses. Skipped with a timeline
  reason: clients and privacy mode, unsubscribed, bounced, do not contact, deceased, a journey email this week,
  a gift in the last 3 days. An empty or unknown merge field is held with a task. Pause all (Journeys, and
  Settings, Journeys) is read before every claim; 200 sends per org per day, the rest wait and the owner gets
  one task; demo orgs never send. Each send is a timeline email, an audit row and a journey count, all
  "sent automatically". `tests/auto1-send.test.js`.
- **Sequence enrolment comes only from its closed trigger set and is never retroactive; first-gift fires
  inside `recordGift` after the rollup.** A logged conversation is not a stop. (BUILD-94)
- **One job sends each kind of sequence (FIX-167).** `processTrackedSequences` sends those made in the builder (`sequences.tracks`
  is set), `processSequences` the Earlier ones. Ask the sequence, never the person's `track_key`.
- **Every sequence send is taken before it goes, and a person's place moves only from the step that was read (FIX-167).** Two
  workers send one email and move them once. Refused: tried again a day later. No answer: it may have gone, so the builder's job
  never sends it again. Nobody whose `place_known` is false is sent anything (`server/outreach/sequencePlaces.js`).
  An email never goes sooner after the one before it than the days set between them (`dueAfter`).
- **Sequences send only in the weekday-morning window of a human-confirmed org timezone.** `validateSequence`
  refuses unknown merge tokens at save and a last track that is not "Everyone else". (BUILD-94)
- **Reserve the idempotency row BEFORE the provider call.** `workflow_runs`, `digest_sends`,
  `notification_sends`, `sequence_sends` are each UNIQUE-keyed; ride the existing 5-min tick, never a second
  scheduler. (BUILD-13, BUILD-17, BUILD-36, BUILD-94)
- **On a real provider failure, release the reservation and queue the send in `notification_failures`.** Send
  helpers return real success; `retryFailedNotifications` retries and `/health` surfaces the count. (BUILD-44)
- **Log a send (`dunning_sent`, `sent:true`) only after real delivery.** An outage must retry, not eat the only warning.
  (BUILD-58, BUILD-90)
- **Save its place before you send (FIX-190).** An email Steward sends by itself takes its place in one write that says the step (or
  the number of tries) it read, then asks the mail service. Never compare a time read into JavaScript: microseconds are lost. A
  clear no puts the place back. So a save that fails, a stop, or a second worker never sends it twice. The write also refuses an
  archived organization and a pledge or card no longer waiting. A line on the timeline comes after the place, and may fail alone.
- **No automatic pledge reminder in the first 14 days after a pledge is recorded (FIX-246, `server/core/firstReminder.js`).** Neither the donor's email, nor the staff task, nor a journey on "A pledge installment is 14 days late". A person can still press Send reminder.
- **Unsure is never "sent", and never sent again by itself (FIX-190).** No answer, or a yes with no message number, may have gone.
  One stated exception, a campaign's email asked for again with its own key (FIX-201, below). Don't widen it to an email with no key.
  One rule says so, `mayHaveGone` in `server/core/whyNotSent.js`; a 500 is an answer, so it is a no. (Campaigns and the builder's
  sequences also count a 500 as unsure: `noAnswer`.) The saved reason starts `unsure:`, the failed-card log says `dunning_unsure`,
  and the words are "The email service didn't confirm it. X may have gone". A test sink must answer with an `id`.
  A count of steps is not a count of emails: a sentence that says how many went counts the ones the log says were sent.
- **`orgSendsSql` leaves out archived organizations as well as demo ones (FIX-190).** Their places wait for Restore, which carries on
  from the same one. A campaign that came due goes back to a draft. Receipts, links somebody asked for and the trial reminder go.
- **A list she confirms asks the mail rules first (FIX-311),** each draft as the kind it is sent as (`draftText.kindOf`), so the number she
  confirms is the number that goes. A survey asks each person once: `server/outreach/surveyAsks.js`, asked by the list and the press.
- **A staff email asks who its reader is before it is written (FIX-232).** `mailFor(orgId, userId)` in `server/auth/portfolioMail.js`, before
  the day or week is reserved. It throws when that can't be read: send nothing, reserve nothing, try again. Never a line saying something was left out.
- **A scheduled report to named people is staff mail with its own Unsubscribe (REPORTS-6).** Kind `report_schedule`; its
  link is a staff token on `/unsubscribe` (`staff: "report_schedule"`, the schedule and the address): GET and HEAD render
  and write nothing, the POST stops that one schedule for that one address (`report_schedule_unsubs`). Nothing else changes.
- **Staff mail (digests, gift alerts, task notices) carries `brandEmailHeaderHtml` and no unsubscribe footer;
  donor marketing carries both.** An all-zero digest shows a nudge or is suppressed, period still reserved. (BUILD-35, BUILD-36)
- **One email per person per event: `notifyUserOnce` keys on (org, event_key, recipient) without channel;
  an opted-out pref reserves nothing.** (BUILD-36)
- **The bell rings for money, and sends nothing (FIX-77).** A gift of the org's Calls to make size or more (not from a
  file, not an old history read), a refund, a declined monthly card, an import finished and an import undone are each a
  line in the bell that opens its record (`server/core/bell.js`, gifts read in `shared/numbers/bellMoney.js`). "Old history" is a
  row a system path or a connection wrote, dated more than 30 days before; a gift a person types in late always shows
  (FIX-118). The lines
  are read off their own rows each time, never stored, so an undone or erased row leaves the bell with it. Each person turns
  each kind off in Settings > Notifications (`users.bell_prefs`, a kind not named is on). A big import keeps its FIX-71
  job line and gets no second one. Someone who sees only their own people sees only their people's money and no imports.
- **The bell's number is what waits plus what is new since she last opened it (FIX-118).** It is counted on the server from the
  very lines the panel draws, so it never counts one she can't see. Her own doing is listed and not counted, except a large
  import or undo. Opening the panel posts the newest line's time (`POST /me/bell-seen`, `bell_seen_at`, one per organization, never
  back); the read stays a GET that changes nothing. Each kind has its own 40 and its own failure: one busy or broken kind
  never hides another.
- **Pass every org or person name entering mail through `displayNameCase`; donor mail names the org via
  `donorFacingOrgName`.** (BUILD-35, BUILD-58)
- **Build every emailed link from `publicAppUrl()`; server.js never reads `FRONTEND_URL` or a request host.**
  Backend links (unsubscribe, card update) ride vercel.json proxies declared before the SPA catch-all. (FIX 2026-08-04)
- **Calendar links: one builder for Outlook, Google and `.ics`; UID `steward-<org>-<task>@stewardapp.dev`
  forever; no time means all-day.** No sync and no OAuth, and `NOT_SYNC_NOTE` stays in the menu. (BUILD-94)
- **BCC logging stays off behind `INBOUND_EMAIL_ENABLED` (404 off, 503 with no secret).** The org is the
  plus-address only, the sender must be an org user, inbound never creates a donor; no provider is chosen. (BUILD-87)

- **Synced mail is sealed at rest (SECURE-3).** A mailbox read writes `note` as the one line
  (`conversationNote`) and seals the body into `interactions.body_sealed` (+ `body_key_id`); an attachment
  it keeps (grant document, capture card) is stored sealed (`portal_assets.sealed_header`). Envelope
  encryption in `server/mail/sealedMail.js`: a random data key per row, wrapped by the mail key (`k1` =
  `STEWARD_CREDENTIAL_KEY`, or the first entry of `STEWARD_MAIL_KEYS`), AAD `mail:<org>:<row id>`. No key
  means the read fails, never a plaintext row. The body opens only through `openInteraction` on her own
  screens about one person (the profile timeline, `PUT /interactions/:id`, `/gmail/thread`, the
  relationship threads, the meeting brief) and the person export; everything else (search, Ask, reports,
  Atlas and other server-side AI context, the org-wide export, the dashboard feed) gets the line. Subject,
  addresses and metadata stay unsealed. Old rows: `scripts/ops/seal-synced-mail.js` (dry run by default),
  which also rewraps after a key rotation.
- **A connected mailbox is never just "Connected" (FIX-33).** Every mail read, calendar read and push writes one
  `mailbox_sync_runs` row, ok or not, with the one plain sentence of what went wrong. The health panel, the Home
  banner, `/health.mailboxSync` and the prod smoke read only those rows. A provider that refuses every request is a
  failed read, never "nothing new". Outlook is asked twice: the inbox by sender, Sent Items by recipient.
- **A mailbox is read only while its owner is on the team (FIX-186).** `server/core/mailboxDoors.js` holds the one
  test (`ON_TEAM`: an account not removed, at home in that organization or a member of it) and is what every caller asks;
  `server/mail/mailboxAccess.js` does every closing and registers itself there.
  Removing somebody closes theirs at once; every background read asks first and closes instead when the owner has gone;
  the five-minute fan-out closes paused and refused ones too. New background work on a mailbox calls `closeLeft` before
  it starts, then `watch`: `still()` before each request to the provider, `still(true)` before each thing it files or
  writes on their calendar. It throws, so nothing after it runs, and `leftWhile` keeps that from being recorded as a
  failed read. A refreshed token is saved through `keepToken`. An admin still can't see,
  pause or disconnect a colleague's mailbox.
- **A new background job asks `server/orgs/asleep.js` before it lists an organization (FIX-203).** AWAKE to read, or to write for
  staff; CAUGHT_UP to email a donor or start a sequence or a journey. After a week or more archived, what came due before Restore is put
  away (`server/outreach/putAway.js`) and never sent by itself. A person still can.
- **An archived organization's mailboxes sleep (FIX-195).** Nothing is read and nothing is closed: Restore carries on from the same
  place. Every door asks `mayRead` (on the team, active, organization not archived), not `closeLeft` alone, and `stillOpen` asks it
  again during the work. A route a person presses calls `refuseAsleep`, which says why. The notices are forgotten, never renewed.
- **A Gmail read asks as many addresses per search as Gmail runs (SCALE-2).** `mailboxFetch.js`: one `{}` group
  per search up to `GMAIL_QUERY_MAX` encoded characters (6,000); a search Gmail refuses as too long (400, 413,
  414) is split and every later search shrinks to three quarters of it, so no address is ever dropped. Kept in
  the old order, so the same messages are kept. A new connection's first read is the `mailboxFirstRead` job, never
  part of the connect request; it writes `mailbox_connections.read_progress` and the card shows
  "Reading your mailbox: N%" only while that job is waiting or running.
- **A calendar event is stored only when someone on file is a guest or is named in the title with a meeting word
  (FIX-33 Part 3b).** Two possible people are kept as candidates and a person picks; the description is still never
  read, so the title is the only text matched.
- **The morning email carries today's meetings (FIX-34).** Under the same `notify_daily_tasks` setting as its
  task section, from `composeTodayMeetings`; a person whose morning email carried them gets no separate
  meetings email. Its unsubscribe line is a staff token on `/unsubscribe` (`staff: "morning_brief"`): GET and
  HEAD render and write nothing; the POST turns off `notify_daily_tasks` and `notify_thread_nudge` for that
  user only and never touches donor suppression. A demo org sends nothing (`sendDigestEmail`'s org gate).
- **Instant updates are a doorbell, never a delivery (PUSH-1).** A notice from Google or Microsoft only says
  something changed; Steward answers it with the same incremental read the tick does (Gmail history id, the
  Calendar sync token, Graph delta), under the same lock, so nothing a notice carries is ever stored. Every notice
  is verified before anything is read: Gmail by the Pub/Sub OIDC token (signature, issuer, audience, service
  account), Calendar by channel id + resource id + the channel's secret token, Graph by subscription id + its
  clientState. Secrets are stored as SHA-256 only. Unverified is a 401 and one `[push] refused` log line.
  `mailboxPush.js` holds the rules, `routes/push.js` the three endpoints, `mailbox_push` one row per channel.
- **The tick is the safety net, not the schedule.** With push on for mail (or calendar) the tick reads every
  30 minutes; otherwise every 5. A 30-minute read that finds a change no notice announced pauses push for that
  connection ("Instant updates paused: Google stopped sending. Reading every 5 minutes."), and a paused or failed
  channel is made again at most once an hour. Renewal: Gmail watch daily (lasts 7 days), Calendar channel with
  2 of 7 days left, Graph subscriptions asked for 10,070 minutes and extended with 3 days left.

- **A journey on a date every year, and many people at once (DATES-1, 3 Nov 2026).** `yearly_date` starts on its
  month and day in the org's own date (Feb 29 on the 28th), for its audience, once a year (`yearly:<year>`), through
  `maybeStartJourney`; skips are kept in `journey_start_skips`. The Donors list's "Add to a journey" uses the same
  path per person (by hand); one Undo per batch for 30 days stops what it started and keeps steps already done. Neither
  sends anything. How an add is carried through a stop: FIX-206 in `agent-and-ai.md`.

## Gotchas
- **The Resend SDK silently drops `reply_to`.** Pass `replyTo`. (BUILD-88c)
- **Wrapping the Resend client in an object literal deleted `resend.domains`.** Use a Proxy that overrides
  only `emails.send`. (BUILD-97)
- **The per-recipient org gate made bulk sends slow enough to expose a race.** Keep the 5s
  `orgMailGateCache`; the switch route clears it. (INCIDENT)
- **`grep -r` skipped a fixture as binary and called 440 real addresses clean.** For a safety sweep, read the
  bytes in Node. (INCIDENT)
- **Mail suites need the server booted with `RESEND_BASE_URL=http://localhost:5602`.** The local key is a
  dummy, so a real-phone send is Jonathan's step. (BUILD-25, BUILD-88c)
- **A captured email measured at 390px needs a `width=device-width` viewport injected.** A bare email
  document lays out at 980px. (BUILD-88c)
- **Clock-dependent sequence suites pass or fail by the hour.** Pin `now` on `/sequences/tracked/run`
  (TEST_MODE only). (BUILD-94)
- **`POST /workflows/simulate` without `dedupKey` mints a new event.** Pass the real key to test idempotency.
  (BUILD-35)

## Where the code is
- `resend` Proxy + `_logOutboundEmail` (server.js top) — every send, logged to `email_log`
- `donorMailDecision` / `DONOR_MAIL_POLICY` / `orgMaySendEmail` — the one send decision and the org gate
- `donorSendOpts` / `orgSendingIdentity` / `sendingDomainPayload` — sender identity and its sentence
- `/unsubscribe` (GET page, POST action), `/resend/webhook` — opt-outs, bounces, complaints
- `publicUrl.js` `publicAppUrl()` — the only base for emailed links
- `shared/sequenceShape.js`, `shared/emailTemplates.js`, `shared/calendarLinks.js`, `shared/inboundEmail.js`
- `notifyUserOnce`, `retryFailedNotifications`, `reserveDigest`, `sendDigestEmail`, `sendWorkflowEmail`

---

The sections below were moved verbatim from the old CLAUDE.md. Build entries they cite live in `docs/history/` (one file per brief).

## THE PERMANENT MAIL BLOCK (2026-09-24) — Jonathan's list, nobody else edits it
`mailBlock.js` holds addresses Steward must never email, from any org, for any reason: **`hello@pilot-equine.example`**. It is checked at **the Resend client proxy** in server.js (every send in that file passes through it, including ones written later; a blocked send returns a provider-style error, is logged to `email_log` as `blocked`, and never reaches Resend), in **`donorMailDecision`** (first, above the org switch), in **`opsAlert`** (the one raw-client send) and in **routes/migc.js** (its own client). `tests/mail-block.test.js` (19) plants an invite and a donor receipt to the address, asserts nothing reaches the sink while a control invite does, and pins the entry by name; it is proven able to fail with the proxy check planted off, and its receipt leg proves the donor gate independently. **Remove an address only on Jonathan's word, and in both files.**

## Gmail integration
**Steward reads a connected mailbox and never sends from one.** Sending was taken out on 30 Sep 2026: the `gmail.send`
scope, the `POST /gmail/send` route and the "Send Email" button that called it are gone, and the tokens moved out of the
plain-text table into `mailbox_connections`, sealed. Why, and the rules that replaced it: `docs/history/INT-4.md`. The
privacy policy says so in section 6 (FIX-177), so bringing sending back changes that page and Google's review. Write
"does not send", never "can't": an account connected before that day may still hold the old permission at Google.

INT-4 let a synced email finish an open "Send thank-you note". FIX-285 changed that, because the email may be about anything, or be theirs: it still gives up the
place on the Thread, but while the gift waits for thanks its thank-you goes on as the gift's own task (`server/thanks/contactStep.js`).

### Tables
- `mailbox_connections` — one row per person and provider (Google, Microsoft), tokens in `credentials_sealed`. The old `gmail_connections` table keeps its rows with the token columns emptied (`server/db/ddl/part1.js`)
- `interactions.metadata JSONB` — added column; Gmail interactions store `{ gmail_message_id, from, to, subject, direction: 'inbound'|'outbound' }`
- `gmail_sync_exclusions` — id, org_id, gmail_message_id, created_at, UNIQUE(org_id, gmail_message_id). Written by `DELETE /interactions/:id` when the deleted row was Gmail-synced; checked by `syncGmail` (loaded into a Set per org at sync start, before the per-message dedup query) so a staff-deleted email interaction never resyncs — without it, deletion would only last until the next 15-min pass

### Auth flow
- `POST /gmail/auth-url` (requireAuth) → returns `{ url }` for frontend to redirect to
- `GET /gmail/callback` (public) → exchanges code, upserts gmail_connections, redirects to `${FRONTEND_URL}/dashboard?gmailConnected=true`
- `makeOAuth2Client()` factory in server.js reads `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`

### Sync logic (inbound)
- `syncGmail(userId, orgId)` — async function, chunks donor emails 20 at a time, deduplicates via `metadata->>'gmail_message_id'`, inserts `type='email'` interactions
- `syncAllGmail()` — iterates connections `WHERE status='active'` only; called on startup (+10s) and every 15 min via setInterval — a connection marked `disconnected` is excluded from all future runs, so it stops being retried
- Token refresh: `oauth2Client.on('tokens')` persists new tokens; a dead connection is detected two ways, both set `status='disconnected'`: a genuine 401 from the Gmail API, OR `invalid_grant` (message === "invalid_grant", HTTP 400 — thrown by google-auth-library when the refresh token itself has been revoked/expired at the token-refresh step, *before* any Gmail API call happens). `invalid_grant` is NOT a 401 and was previously falling through uncaught, retrying forever every 15 min — both are now caught in the same `catch` in `syncGmail`'s `gmail.users.messages.list` call
- Interaction note format: `"Subject: X\n\nsnippet"` — parsed by TouchpointTimeline into subject + snippet display

### The thread route
- `GET /gmail/thread/:donorId` (requireAuth) — returns last 20 email interactions for AI context. Response: `[{id, date, created_at, subject, snippet, direction, note}]`

### Env vars required
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`
- PUSH-1 instant updates, all optional; with none set, push is off and the 5-minute read is unchanged:
  `PUSH_BASE_URL` (the API's public https origin; turns Calendar and Outlook push on), `GMAIL_PUBSUB_TOPIC`
  (`projects/<project>/topics/<topic>`) and `PUBSUB_PUSH_SERVICE_ACCOUNT` (the account the push subscription signs
  as; both needed for Gmail push), `PUBSUB_PUSH_AUDIENCE` (defaults to `<PUSH_BASE_URL>/push/google/gmail`).
  Test seams only: `GOOGLE_OIDC_CERTS_URL`, `MAILBOX_TICK_MS` + `MAILBOX_TICK_ORG` (TEST_MODE only), `PUSH_RETRY_MS`.

### Frontend pattern
- Settings Integrations section calls `POST /gmail/auth-url` then redirects; reads `?gmailConnected` on return
- `TouchpointTimeline` (its own file) parses email note format and shows direction badge (Received=green, Sent=blue), ✉ icon, "via Gmail" label when `metadata.gmail_message_id` exists
- Dashboard activity feed shows "Email — [subject]" for Gmail-synced messages
- `DonorProfile` has no send button for a mailbox: an email is written in her own mail program, and the sync logs it.
- `getAI` in Donors component: fetches thread for "email"/"outreach" types and prepends to prompt
- `adaptData` in api.js includes `metadata` in interactions so direction badges render from DB data

## Database tables (moved from the old "Database — key tables and columns")

### Email campaigns
- email_campaigns — id, org_id, name, subject, body, audience, status, sent_at, open_count
- email_opens — id, campaign_id, opened_at, donor_id (nullable)
- **CAN-SPAM footer (2026-07-17)**: `unsubscribeEmailFooterHtml(email, orgId, source)` is **async** — it looks up the org's `legal_name`/`name` + `receipt_address` (the tax-receipt settings address) itself and renders an HTML-escaped "Legal Name · address" line above the unsubscribe link; every call site (campaigns, sequences, milestone drafts, dunning, recovery thank-you, pledge reminders, onboarding drip) `await`s it. No `receipt_address` → unsubscribe-only footer (sends are never blocked), and Communications.jsx shows an "Add your mailing address" prompt (checks `GET /me`; admins get an `onNavigate("settings")` button — App.jsx now passes `onNavigate` to Communications) until it's set.

## Email Sequences

### Tables
- `sequences` — id, org_id, name, trigger (`lapsed_90`|`lapsed_180`|`new_donor`|`stage_change`|`manual`|`onboarding`), trigger_stage, status (`active`|`paused`), created_at
- `sequence_steps` — id, sequence_id (FK→sequences ON DELETE CASCADE), step_order, delay_days, subject, body
- `sequence_enrollments` — id, sequence_id, org_id, donor_id, enrolled_at, current_step, status (`active`|`completed`|`unsubscribed`|`bounced`), next_send_at, completed_at. UNIQUE(sequence_id, donor_id)

### Engine pattern
- `processSequences()` + `autoEnroll()` in server.js (module-level async functions)
- Called on startup via `setTimeout(fn, 5000)` and every hour via `setInterval(fn, 3600000)`
- Also exposed as `POST /sequences/process` (admin-only) for manual trigger
- Email sent via `resend.emails.send()` using `DEMO_SMTP_FROM` env var (or `FOUNDER_EMAIL` for onboarding trigger)
- Interaction logged to `interactions` table on each send (skipped for `onboarding` trigger — donor_id stores user_id)
- INTERVAL with variable days uses template literal: `` `INTERVAL '${parseInt(n,10)} days'` `` (safe — n is integer from DB)
- Token replacements: `{{donor_name}}`, `{{user_name}}`, `{{first_name}}` (first word of name), `{{org_name}}`

### Onboarding trigger
- Trigger type `'onboarding'` is reserved for the signup drip sequence — excluded from `autoEnroll()`
- `sendOnboardingSequence(orgId, userId, userName, userEmail)` called fire-and-forget at end of `POST /auth/register-org`
- Stores `userId` in `donor_id` column of `sequence_enrollments` (no FK constraint on that column)
- `processSequences()` detects `seq_trigger === "onboarding"` and looks up `users` table instead of `donors`
- Sender: `FOUNDER_EMAIL` env var (default `jonathan@stewardapp.dev`), with `reply_to` set to same
- 7 steps at delay_days: 0, 2, 4, 7, 10, 18, 28

### Frontend
- Sequences subtab in Communications.jsx section tabs (after Analytics)
- `SequencesPanel` and `SeqStep` are module-level components (before `export function Communications`)
- DonorProfile (Donors.jsx) has inline enroll dropdown — `sequences` prop passed from `Donors` component which fetches `GET /sequences` on mount

### Route ordering note
`POST /sequences/process` is declared BEFORE `GET /sequences/:id` routes to prevent Express matching "process" as an :id param

- **A draft's total is read today (TRUTH-3), and nothing else in it is guessed at (FIX-279).** Keys `{{total_giving}}`,
  `{{giving_this_year}}`, `{{last_gift_amount}}`, `{{gift_count}}`, a gift's (`giftKey`) and a year's (`yearKey`, `shared/numbers/draftRender.js`) are
  filled on every open, preview and send by one function (`server/core/draftText.js` `wordsOf`), signature included. Every list or
  send of `milestone_drafts` or `agent_drafts` reads words through `renderDrafts` or `readDrafts`, never the row.
- **Keys go in when words are saved, never when they are read (FIX-279).** A writer that knows the figure writes its key; the
  AI's words go through `wordsToSave`; her edit through `editToSave`. Then `words_rule` = 1, and the draft is only ever filled. A
  draft with no mark is an older version's: only in Steward's own words, until she saves or reviews it, is a plain figure read as the
  total, and only where the sentence says so (`saysTotal`: a short list of sure forms, never a list of exceptions).
- **A draft's key is letters and underscores only (FIX-279).** An older server, after a Roll back, holds an email with a key it doesn't
  know only when `placeholdersIn` sees it. An editor of a draft sends the words it opened with (`opened`) beside the edit.
- **A key for stock or goods says what was given, never a value (FIX-301).** The gift's key reads `propertyWords.ofGifts`, and the
  totals' keys read `shared/numbers/totalsSaid.js`. A new key that names a gift or a total asks the same two.
- **A year-end email's `{{year}}` and `{{year_total}}` are its statement's year (FIX-279):** `yearSaid` in `routes/templates.js`, the
  Statements page's `defaultYear`. Never today's year: in January that is the wrong one. Every other template says this year.
- **An amount Steward can't be sure of is a blank she fills (FIX-279):** `[gift amount]`, `[year total]`. A draft that holds one
  isn't sent, and says why (`shared/numbers/oneDraft.js` `refusalOf`).

## A letter that thanks them for giving (FLOWS-12)
- **A never-giver reads her first-gift version, or the preview says they won't.** `shared/pastGiving.js` finds the
  words that thank a reader for giving ("Your support…", "give once more"); a sentence naming a gift field is
  TRUST-1's, not this. The campaign editor says how many in the audience have never given
  (`shared/numbers/neverGave.js`, segment-preview `audienceNeverGiven`). A text block may carry `firstGift`, her own
  words, which a person with no gift reads instead, in the send, a test and the preview (`shared/emailBlocks.js`).
  With a claim and no version, the preview flags it: "This letter thanks them for giving. 212 people in this
  audience never have." Steward never writes the version and never blocks the send on it.

## An email that asks for a gift (FIX-125)
- **It leaves out people marked do not ask for money, unless a person says it isn't an ask.** `shared/asksForGift.js` reads the
  email: a Give button, a giving page block, a link to a giving or peer-to-peer page, or a sentence that asks. One list, read
  by the editor and by the server (`server/shared/askRule.js`). When the words are unclear, they are left out.
- **Her answer lives with the audience** (`segment.asks`). A No names the asks it covered, so an ask added later opens the
  question again. The server reads the saved email and the saved answer, never what a browser said about them.
- **One refusal, `do_not_ask`, in `donorMailDecision`** (pass `asks`). By address, and before the email type's switch, so
  nobody marked is held and mailed later. The count, the list, the send, a scheduled send, held campaign mail, a journey step
  and a sequence all ask it, and so does a held campaign, journey or sequence email when somebody lets it go. A new way to
  send in bulk passes `asks` too.
- A sequence or journey skips that one email, writes a timeline line, and carries on. Receipts, pledge reminders, failed card
  notes and one-to-one emails never ask this question. The reader knows English only: an ask in Spanish needs a give button,
  a giving link, or her Yes. A new wording it gets wrong goes in the table in `tests/fix125-no-ask.test.js` first. `campaigns.type` is not evidence of an ask: nobody fills it in.

## Who a draft is for (FIX-154)
- **An email's draft is saved with who it is for from its first moment,** in the request that creates it. Never create it and then
  put the people on the screen: the editor counts what it opened with as saved, so nothing says it isn't.
- **A way in names its people for one email** (`openBuilder(null, null, seg)`). With nobody named, a new campaign is for all donors.
- **A group is `{ mode: "audience", audienceId, audienceName }`.** `group` with an id is an old report draft, read as that group.
  `group` with no id, a group from another organization, and a kind nobody knows are nobody, on the screen and in the send.
  One still saved as `group` when its scheduled time comes goes back to a draft: the screens said nobody gets it when it was
  approved, so that yes covers nobody. Approve and the editor's save make it an `audience`.
- **The editor registers with `useDirtyGuard`.** An action that saves on the way answers `true`, so it doesn't ask about what is saved.
- **The box before a send names them:** who gets it and how many, for the email as saved (`GET /campaigns/:id/who`,
  `server/outreach/whoGetsIt.js`). The number is the send's own, `campaignAudience` and `toSend`; never a second count. The words are
  in `client/src/components/communications/whoGetsIt.js`. If the number can't be read, nothing goes and she is told.
- **Send carries what the box said** (`expect: { who, count }`). The route compares it with the list it is about to mail, and answers
  409 `audience_changed` with the new one, before anything is claimed. A call without `expect` works as before.
- **Schedule asks before it saves,** so Cancel changes nothing. Approve asks the same way, in the editor and in the list (FIX-134, `useApprove.js`); one
  with no send time isn't asked about, because that yes sends nothing.

## Which version of an email a save started from (FIX-164)
- **A save names the version it started from, and a newer one is never written over.** `PUT /campaigns/:id` and the editor's Send carry
  `version`; it is compared under the row's own lock, and a different one writes nothing and answers 409 `changed_elsewhere`.
  Saving what is saved already is a success. No button saves over the newer one, on purpose.
- **A version is `versionOf` in `server/outreach/campaignVersion.js` and nothing else.** Never `updated_at`: a goal or a date moves it.
  Approve (FIX-134) and anything else that must know an email changed uses this one.
- **A new way to save or open a campaign carries the version.** Every answer that can open the editor has it (read one, create, save,
  from-template, take-template). One without it leaves the first save unprotected. A list never makes one for each row, except one that waits for approval, because Approve is pressed there.
- **In the editor every save goes through `useCampaignSave`.** Null means she was told, so nothing after it happens: no test, no
  schedule, no approval, no send. An email opens by reading it again, never from the row a list is holding.
- **Who saved it comes from the audit trail,** the name from `users`. When the trail can't account for the last change, it is Somebody.

## Whose clock a send time is on (FIX-222)
- **A box for a time holds the organization's clock, and says so in words** ("Eastern Time", never `America/New_York`). It is never
  filled with `new Date(...)`'s own hours: that is the computer's clock. When the computer reads otherwise, her own time is shown beside it.
- **A box she didn't touch sends back the moment it was given;** one she changed sends its text and the zone it was opened on
  (`scheduledZone`). In the client that is `timeOf` in `communications/timeBox.js`; on the server `timeAsked` in `server/outreach/routes.js`.
- **The zone a box starts on is read from the server when it opens** (`readZone`, `client/src/lib/orgClock.js`), never the one the tab
  loaded with: an admin may have changed it since. Changed while she writes, the time stays the one she read. "Your organization's
  time zone" is said only of the zone the organization is on now.
- **A time that doesn't exist (the hour the clocks skip) or can't be read is refused with a sentence,** never moved and never dropped.
- A time on a screen goes through `orgWhen` (`client/src/lib/orgClock.js`), which names the zone when this computer is on another.
- **A meeting is the same** (part 2). Every form that books or moves one shows the organization's clock, asks for the zone as it opens
  (`useMeetingZone`, `client/src/lib/meetingTime.js`) and sends the day, the time, that zone and the minutes. The server makes the moment
  (`server/shared/clockAsked.js`, which `timeAsked` uses too), never the browser. A start or a length she didn't touch goes back as it
  was. The Calendar's Reschedule and its drag send the same (`shared/calendarMoves.js`), worked out on the clock the Calendar shows: a day is
  never 1,440 minutes. Only Undo sends two moments. Read a meeting's time with `orgTimeOf` or `whenLabel`.

## An ask a person presses Send on (FIX-159)
- **An ask invites money the person hasn't already given or promised.** When Steward isn't sure, it is an ask.

| Message | An ask? |
|---|---|
| Receipt, year-end statement, failed or expiring card, pledge reminder | No |
| Thank-you | No, unless its words ask |
| Pause, cancel, change of fund, the same or a lower amount, a new card | No |
| Event, auction and shift emails, news, invitations | No |
| Reconnect your monthly gift | Yes |
| A new recurring gift proposed, or one that takes more in a year | Yes |
| The note about a gift somebody started and didn't finish | Yes |
| A draft Steward wrote (Atlas, the review queue) | When its words ask |

- **Some kinds always ask** (`ALWAYS_ASKS` in `server/shared/askRule.js`), whatever their words. Do not ask, do not contact and
  an unsubscribe each stop them, before anything is saved, with a sentence that names the person (`askRefusal`), and again
  when one that was held is let go. When the mark is a housemate's at the same address, the sentence says "someone at".
- An email a person writes themselves to one person is never stopped by the do not ask mark.
- **Mailchimp and Constant Contact carry the mark as a tag**, "Do not ask for money" (`server/finance/emailNoAsk.js`). The night puts it
  on, only for people already there. It comes off only when somebody on file is at the address and nobody there is marked, and only where
  Steward put it. Whose an address is, an old or second one included,
  comes from `whoseAddress.js`. `email_tool_tags.for_mark` tells this tag from a group of hers with the same words.
- **Steward's own drafts** ask `server/shared/draftAsks.js`: before Atlas writes one, for each name in a plan, and at Send.
- **Held email is decided by the person, not the address** (`server/shared/heldGiftAsk.js`): campaigns, journeys, sequences and
  the two kinds above. A merge is followed, marks are read at their address today and at the one on the email, and nothing goes
  to somebody in the Trash. News still goes to somebody marked only do not ask.

## Two people at one address, and Send pressed again (FIX-132)
- **One campaign, one email per address.** An address is compared with `emailKey` (`shared/numbers/onePerson.js`), never with a
  trim of your own. The send takes its list from the count's answer (`campaignAudience`: `sharing` and `at`), so there is one
  place that picks. That goes for send now, a scheduled send and held copies, and while Campaign emails are off.
- **It goes to the person added to Steward first, among those who can get this email.** Never the order the rows come back in.
- **A no from either covers the address:** do not email, do not contact, Never, unsubscribed, bounced, and do not ask when the
  email asks. Each person is asked about again just before their email goes.
- **Two reasons belong to the person, not the address:** they have died, or they have never given and the letter thanks people
  for giving. The other still gets it, so both are decided before one is picked.
- **It greets both only when they are one household and both could have had it.** One name for strangers, for three at an
  address, when either is an organization, and when the other isn't in the audience or is left out. The rule is `otherOfCouple` in
  `server/outreach/whoIsGreeted.js`, one small function, easy to change. The other's row says `suppressed: same_address`, and
  the last gift is always the recipient's own. A spouse typed on the
  record isn't named when their own record says they have died, were left out of this email, or never gave and it thanks people for
  giving. A held copy that greets somebody who has died since isn't let go, and says so.
- **Pressing Send again never mails anyone twice.** `server/outreach/onePerAddress.js` says what a row means. Went, may have
  gone (no sent time and no reason, or `unsure: …`) and held are done for good. Left out or refused may be sent. The row is
  written before the provider is asked, and a unique index lets one row a campaign have an address. A running send touches
  `updated_at` every 30 seconds. A refusal is a status from 400 to 499 or one of Steward's own names;
  anything else may have gone. A row that can't be written is logged and passed over: it never stops the rest of the mailing.
- **Every reason has its own true words** in `reasonWord` (`server/mail/campaignDelivery.js`). The list of who
  did not get it reads the same words from the server (`withWhy`), never the code on the row. A new one without words says "Left
  out" and turns `tests/fix132-one-per-address.test.js` red.
- **A journey writes to an inbox once a week.** The second person's step is skipped and stays on the Thread, and Going out lists one.

## A campaign that a restart cuts off (FIX-201)
- **Only the worker mails a campaign** (`server/outreach/campaignSend.js`). A press of Send, and a scheduled one at its time, save three
  things together or not at all: `sending`, the kept list (`campaign_sends`) and the job. Anything new that sends one calls `keep()` in
  the transaction that marks it, and nothing else. Stopped before that save, it is still a draft, or still scheduled.
- **The list and the words are the press's.** Joining the audience since adds nobody, and leaving it takes nobody off. Each person's own
  marks are asked again at their turn, somebody merged is who they were merged into, and a new address is where it goes.
- **In turns of about two minutes,** stopped only between two people. A deploy hands the job back. The queue gives back a killed
  worker's after ten minutes. The five-minute pass finds one with no job.
- **An email with no answer is asked for again with the key it was first asked for with,** to the same person and address, at most
  twice (5 seconds, then 30) and within 23 hours. Resend keeps a key for 24, and answers the same key and words without sending
  (https://resend.com/docs/dashboard/emails/idempotency-keys). Older, with no key, or refused for other words: it stays "May have
  gone". Never a new key for one that may have gone. So nothing in the email may change between two asks (no clock, no random
  word), and a test sink must honour the key or it counts doubles Resend wouldn't send.
- **It stops and waits for a person** after more than an hour without moving, at the email service's daily or monthly limit, after
  five failed tries, and when the subscription, the mailing address, donor mail or the organization itself is off. Each has its words
  in `STOPPED`, and an admin gets one task. "Slow down" (`rate_limit_exceeded`) isn't a stop: it waits and asks again.
- **Send the rest and Don't send the rest are a person's press,** by whoever may press Send (`YES.onlyYes`). One from before this build
  kept no list: it shows as stopped after 15 minutes and never starts by itself.
- **A second ask never leaves a held copy.** It goes only on a plain yes, Campaign emails on included. Otherwise it stays "May have
  gone", because "Send" on a held copy carries no key (`_stewardNeverHold`).
- **A used address outlives its person.** Each is kept as a hash beside its row (`campaign_used`, saved in the same statement), so
  nobody else at the address is mailed when the one who had it is erased or removed. The hashes go when the email is over.
- **Refused by the service once, it is left** until a person presses again (`campaign_sends.pressed_at`).
- **"N people haven't had it" is `waiting()`:** one person an address, whatever their marks say today. The row, the rows it opens and
  the box's sum are that one list.

## Alerts on a staff member's phone (FIX-119)

- **Staff only, and only who asked.** Nobody is asked for permission except by the button in Settings, Notifications. A giving page
  never asks. Nothing here reaches a donor.
- **The bell's notices are the only source** (`server/core/bell.js` with `phone`). A new kind goes in the bell first.
- **Every send asks again** who may get it (`STANDS` in `server/core/phone/devices.js`) and who it names (`whoNow` in `alerts.js`).
  Access is read with `accessFor(…, { strict: true })`: a read that fails sends nothing, never "sees everyone".
- **Names off is a list of what may be said, not of what may not** (`words.js`): a page only when its whole title is an ordinary phrase,
  a connection only by its company's name. A gift given anonymously is never named, whatever she chose.
- **A notice is taken a device,** so a busy one gets it later. Only no answer or a 5xx speaks for a service, and never from one person.
- **Sign out ends them on the server** (`signedOut`), even when the sign-in had already ended for sitting idle.
- An alert carries an amount, a page and, when she asked for it, a name. Never an email, phone, address, note, history or wealth.
- **Four services only** (`address.js`), checked at sign-up and at sending, no redirects. A device's address and keys are sealed and
  never returned, logged or exported.
- **Reserve, then send,** in `notification_sends` under `push:`. Quiet from 9 PM to 7 AM on the organization's clock, meetings aside.
- **Meetings come through `server/core/phone/door.js`:** Outreach owns the calendar and registers its reader.
- No `VAPID_*` pair means no card and no work. Changing the pair ends every device.
