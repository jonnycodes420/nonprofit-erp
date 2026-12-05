# ORDER-4 · For the fleet

**Surfaces changed:** /ops → Sales → a deal → **Steward account** (right rail): when the deal's organization has no Steward
org, a **Make their Steward org** button with one sentence under it; after the press, the org's facts box ("(no plan)",
"Last sign-in: nobody yet", "Trial or beta ends: –"), "Made from this deal by …" and an **Undo** link (gone once she has
signed). The deal header's and the Quote panel's "Send to sign isn't ready" sentence (now names Make their Steward org).
The order page a customer signs (/start/<link>) for a made org, and where Stripe's Checkout lands her afterwards:
/signed-up (signs her in and opens /setup; a used or expired link offers "Email me a sign-in link", which sends "Set your
Steward password"). The staging walk gained step 9b.

**Clicks to try for the next three nights:**
1. **(Needs a write: a super-admin, on staging, never Harborlight.)** /ops → Sales → New deal, link a new organization
   with a made-up name (for example "Hollowmere Seed Library") and a new contact with a made-up `@example.org` email,
   move it to Verbal yes, and save a yearly quote. The header says "**Send to sign** isn't ready: Make their Steward org
   (in Steward account, on the right), or link the one they have". Steward account shows **Make their Steward org**.
   Press it: the facts box appears with the organization's name, "(no plan)", "Last sign-in: nobody yet", "Trial or beta
   ends: –", and the header now shows **Send to sign**.
2. **(Same deal, off the happy path.)** Press **Make their Steward org** in a second tab that still shows the button: it
   says "Not done … already linked to a Steward org" and no second org appears in /admin's org list. Press **Undo**: the
   button comes back and the org is gone from the org list (archived). Press it again to make it once more.
3. **(Same deal.)** Press Send to sign first, then Undo. Open the order link you copied: it says the link was replaced or
   can no longer be used, and signing is refused. Make the org again and Send to sign again for the next step.
4. **(Same deal, a person's check.)** Open the order link in a private window, sign as the made-up contact, and on
   Stripe's page use card 4242 4242 4242 4242, any future date, any CVC. Stripe's page reads "… days free · Then $X per
   year starting <the quote's start day>". After Start trial you land on "Setting up …", then on **Set up Steward for
   me** (/setup), signed in as the contact. On the deal, Undo is gone ("It has a signature now, so it can't be undone
   here."). Open the same /signed-up address again in another window: "This sign-in link has already been used or has
   expired", and **Email me a sign-in link** answers "We emailed a link to set your password to x***@…".
5. **(Read only.)** The staging walk's latest run on main: every step 9b line passed, including "the signer is the new
   org's one admin" and the cleanup line. The walk puts test card 4242 on the session's customer through Stripe's API
   (Stripe challenges a robot browser on its page), so click 4 is the only check of Stripe's own page completing.

**What could have broken nearby:** Send to sign for orgs that already exist (same `canOrder`, a new email check only
when the org has nobody in it); the order page and card step for existing orgs (their Checkout still returns to
/start/<link>?done=1); the close link's /signed-up landing (same page, `o=1` picks the order route); the deal's
Steward account facts box and link/unlink on an organization's page; ONBOARD-2's Onboarding tab (a made org shows up
there once linked); Billing in the new org after the card (ORDER-2's figures).

**Needs a write:** clicks 1 to 4, on staging with a super-admin and made-up names only, never Harborlight. Click 5 reads.
