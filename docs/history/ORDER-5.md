# ORDER-5 · A one-page order form, the Agreement linked, and a password she chose (5 Dec 2026)

Invariant: the order a director signs fits on one screen like a paper order form, points to the Customer Agreement
instead of pasting it, and leaves her with a password she chose, in her own org.

## Why
ORDER-4 let a new organization sign before it had an account, but three things were wrong once she had signed. The
order page pasted the whole Customer Agreement under the order, so the order read as a contract, not a form. Her
account was made with a random password nobody was told; the one-time key got her in once, and the next morning she
had to use Forgot password. And customer screens said "talk to Jonathan", which stops working the day someone else
answers.

## What changed
- **First password** (`server/onboard/firstPassword.js`, `client/src/pages/setup/FirstPassword.jsx`): the account
  `orderSignin.makeAdmin` makes is marked `users.first_password_due`. `/setup` opens on a welcome screen that asks for
  a password (8+, show/hide). Saving replaces the random hash and revokes nothing else; "Skip for now" works once,
  after which /setup carries a brass line with the same field. Forgot password and Settings → password clear the flag
  too. The route refuses (409) for any account that isn't due one, so a session can't change a password without the
  current one.
- **One-page order form** (`client/src/pages/order/OrderView.jsx`, `server/onboard/order.js` `planTable`,
  `orderRoutes.js` `sign`): the mockup's sections in order. The snapshot carries `plan`, `charges`, `boxes` and
  `stewardSigns`, so the page, the PDF and the hash agree. Signing needs all three boxes; what she filled in is kept on
  `order_signatures` (`org_name_signed`, `mailing_address`, `signer_phone`, `billing_name`, `billing_email`, `agreed`).
  The billing email gets Steward's own reminders (`billingContact.js`) and is the Stripe customer's email.
- **Agreement linked** (`/agreement`, `AgreementPage.jsx`): the page snapshot carries `{version, sha256, url}` and no
  body; the sha pins the text. `withAgreementText` adds the body to the signed record only, so the PDF and
  `start_signatures` are complete. AGREE-1 §3's stale check is unchanged.
- **Steward, not Jonathan** (69 strings in 25 files): customer screens say "Steward" or "your Steward contact". /ops,
  super-admin, internal mail and the /ops board drafts he sends himself keep his name; `STEWARD_SIGNS` stays. The guard
  is `tests/polish2/jonathan.js` (`§jonathan` in polish2-voice).
- **One signed copy** (`server/onboard/signedCopy.js`): sent when the signature and the card both exist, claimed by
  `start_links.copy_claimed_at` before sending so two Stripe deliveries send one. It replaces ORDER-1's at-signing copy.
- **Staging founder** (`scripts/ops/stagingFounder.js`): the seed makes FOUNDER_EMAIL a super-admin in
  `org_steward_internal`, with no known password. He sets it once from a one-time reset link the seed prints to his own
  terminal only (`--founder-only --founder-link`; never in CI or to a pipe).
- **Walk** (step 9b): ticks the three boxes, checks the password ask and the one captured copy, and screenshots each
  customer screen to the `staging-walk-shots` artifact.

## Where the mockups and the product disagree (the product wins)
- The mockup sends the signed copy "the moment she signs"; it goes at paper done (signature AND card), per the brief.
- The mockup's welcome screen says "Your plan starts …, and until then everything is free to use"; kept, but the
  card line reads the card Stripe holds ("Visa ending 4242"), not a typed last-four.
- The mockup shows a "Why it's lower" pill always; it shows only when the order has a list price above the price.
- The mockup's Agreement link has no version beside it on the card step; the order form names the version, the card
  step doesn't repeat it.

## What only the walk caught
The brass line's button first said "Set password and start setup" while she was already on setup; it says "Set
password" there.

## Tests
`tests/order5-first-password.test.js` (new): red on main (6 of 10, her login 401), green here; planted
`ORDER5_PLANT=randomhash` turns the login red. `tests/order1.test.js` §2/§3/§5/§8 and `tests/agree1-contract.test.js` §3:
`ORDER5_PLANT=pasted` (the page pastes the body), `onebox` (no Agreement box accepted), `twocopies` (a copy at signing as
well) each turn them red.

## Existing rows
Orders signed before this keep their old snapshot (no form fields); their PDFs are unchanged. Accounts ORDER-4 made
before this have `first_password_due` false: `scripts/ops/order5-repair.js` lists them (dry run) and `--apply` sets the
flag so /setup asks. Nothing runs at deploy.
