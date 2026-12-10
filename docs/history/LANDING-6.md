# LANDING-6 · The front door (2026-12-10)

**Invariant:** stewardapp.dev opens on one warm, dark site with four pages (Who we are, How we help,
The Steward way, and Talk with us at /book). A visitor can book a call or log in from any page; the nav,
the fade between pages, the footer and the booking path come from one shell; every "Book a
conversation" goes to /book, which books through the existing SlotPicker adapter.

**Why.** The old site sold software page by page. Jonathan wanted a door that says who Steward is (a
CRM plus coaching and training, from Wilmore), built from a prototype he approved word for word.

**What was decided, and why it holds:**
- **A second palette, scoped.** The marketing pages and /login carry ink, cream, emerald, deep green,
  gold and muted text. The brand guard skips `client/src/marketing/` only and proves the app is still in
  scope; it was never loosened for the app (design-system.md, "Marketing site (LANDING-6)").
- **One shell, outside any page.** A page change can remount the whole page, so the "covered" state
  that spans it lives at module scope (`midFade`), and the fade intercepts link clicks in the capture
  phase. The first visit of a session plays the same moment once, from `sessionStorage`; Home's opening
  circle waits for the cover to lift (`opensAt()`), so it is not drawn underneath.
- **No customer in the repo.** The repo is public. The quote, its attribution, the counting figure
  and the logos live in two site tables (no org_id) filled on /ops, served by a cached public GET; logos
  are turned cream on upload by sharp, with the original kept. The section renders nothing when empty.
  Only a figure a super-admin marks counts up, and only if it is in the quote word for word.
- **Booking is a restyle.** The card still reads live times first; with none, it opens SlotPicker inline
  with name and email filled in. This reverses HONEST-4 item 7 ("never the embed") because the brief
  asked for it. TimesFailed, the fallback email and "You're booked" stay.
- **/login is a look, not a rewrite.** Sign-in, reset, two-factor, `?next=`, lockouts and every message
  are the same lines; the page wears `LoginLook`. The walk signed in through it, including a super-admin's
  forced two-factor setup.
- **Older pages stay.** /platform, /crm, /pricing and the rest are live and in the sitemap, inside the new
  shell, just out of the nav. Home lost its price line; the line stays on /pricing.

**Added by Jonathan mid-build (10 Dec 00:12):** the photo-circle fade and first-visit moment, the
counting figure, magnetic buttons, the living sample card, colour-on-hover portraits, Book before Log in,
no Talk with us tab, and the /login restyle.
