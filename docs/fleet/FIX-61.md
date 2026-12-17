# FIX-61 · For the fleet

**The rule, said once:** no page a director opens is blank, hung or wrong by a dollar, and Atlas never says Steward doesn't
keep something it only failed to look up.

**Surfaces changed:** Major Gifts, Pipeline, Fundraising's first three tabs (loading and failed states); every page opened
while another is still loading; Atlas and the Ask box on Home and Reports; the import receipt and its check page ("Totals
agree"); deleting or refunding one of several gifts given on one day; Home, the profile menu's Recent changes, Undo's "See all".

**Clicks to try for the next three nights:**
1. Open **Major Gifts** from the rail, reload, ten times; then **Pipeline**. Right: "Loading…" within a second, then the page.
   Never an empty white middle. The same signed in as staff.
2. **Cmd+K**, type a name, open it, and press **Donors** in the rail before the profile finishes. Ten times. Then back, forward,
   back. Right: each opens within two seconds.
3. **(Needs a write: org_stagewalk.)** Import the DonorPerfect files. On the check page, "Your file" and "In Steward" are both
   $6,430,325.26 with a tick; pledges and split totals are named under them; each figure opens its gifts. Import the same
   files again. Right: the second page has the same two totals, says the gifts were in Steward before this import, and its
   figures open the first import's gifts. Nothing is added twice.
4. Ask Atlas six questions about people, funds and dates. Right: an answer, or "I couldn't look that up just now" with a page
   you can open. Never "I can't answer that from what Steward keeps" about something Steward plainly has.
5. **Off the happy path, (needs a write):** record two gifts for one person on one day, then delete the first, then the second.
   Right: both go, with Undo, and the thank-you draft follows whichever gift is left.
6. Open **Recent changes** from the profile menu, and from "See all" on an Undo. Right: the list opens each time.

**What could have broken nearby:** going back to a page after leaving it mid-load (it should finish loading on return); Home's
"what's going out" line; suggested-ask lines in the Thread and on profiles; an import with refunds (the check page's ten donors).

**Known and not fixed here (OPEN), so don't report them as new:** on an import's check page, the People line counts only people
the file's rows name, against everyone the import added (a spouse, someone honored), so it can read "differs" on a good import; and
gifts with no fund in the file sit on a "(no fund named)" line while Steward's side shows them under the fund they went to. In the ten
donors, someone who gave before this file is marked as differing, because their lifetime in Steward includes the earlier gifts.
