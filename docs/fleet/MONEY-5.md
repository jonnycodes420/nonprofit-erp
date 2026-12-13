# MONEY-5 · For the fleet

Every click below writes, so run it only in **org_stagewalk** as the walker, with made-up names. Run each item on three
nights. Each item lists its off-path clicks last. Nothing in this build sends mail. If an email reaches a donor address,
that is a FAIL.

## 1 · The Stripe card's gifts open on their rows

**Surfaces changed:**
- Settings › Connections › Stripe › Manage: the "N gifts, $X in the last 30 days" button opens a panel of those gifts;
- each panel row and the gift on the person's profile (Giving) show the Stripe payment id (`pi_…`).

**Clicks:**
1. Settings › Connections › Stripe › Manage, then click "N gifts, $X in the last 30 days".
   - The panel opens on rows, not "Internal server error".
   - The rows count N and add up to $X to the cent. Each row shows its `pi_…` id.
2. Click a row's person. On the gift in Giving, the same `pi_…` id shows under the amount.
3. Off-path checks:
   - Delete a person who gave online in the last 30 days, then open the panel again. The button and the panel both drop
     that person's gift, and they still agree.
   - Refund part of one gift. It stays on the panel at its amount (the refund row is not a gift). Refund another in
     full: it leaves both the button and the panel. Either way the two still agree.
   - Sign in as the officer. The panel reads the same.

## 2 · A peer-to-peer campaign is a campaign everywhere

**Surfaces changed:**
- Peer-to-peer › New peer-to-peer campaign (the page it makes now has its campaign);
- Add a fundraiser on a Draft campaign;
- Fundraising's campaigns list, the goal list, the gift form's Campaign picker and Reports, where the new campaign is
  now listed.

**Clicks:**
1. Peer-to-peer › New peer-to-peer campaign, "<made-up name> Swim", goal $8,000. Don't publish it.
   - Fundraising › Campaigns lists "<made-up name> Swim" with an $8,000 goal.
2. On that Draft campaign, Add a fundraiser (a made-up name and an `@example.org` address).
   - The fundraiser is added. You do not get "That campaign could not be found."
3. Off-path checks:
   - Archive the campaign, then Add a fundraiser. You get "That campaign is archived. Restore it before adding a
     fundraiser."
   - Save the campaign's page twice. Campaigns still lists it once.
   - Turn peer-to-peer on for an existing ordinary page that has no gifts. It joins the campaigns list. A page that
     already has gifts does not; the repair script lists it for Jonathan.

## 3 · A planned gift on file is counted and shown everywhere

**Surfaces changed:**
- Home's Planned giving card ("N have a planned gift on file", which opens on those people);
- the profile's About › Planned giving line;
- the Planned Giving card in Giving (the date reads "Indicated Dec 12, 2026");
- the Donors list's new filter "Planned gift on file".

**Clicks:**
1. Add a person, then add a planned gift: Bequest, $25,000, indicated today.
   - About › Planned giving reads "Bequest, est. $25,000, indicated <today in words>", not "Nothing noted".
   - The card reads "Indicated <Mon D, YYYY>", never a raw timestamp.
2. Open Home. The Planned giving card shows "1 has a planned gift on file" (or the org's count). Click the number. That
   person is a row.
3. Donors › filter "Planned gift on file" › Yes. That person is listed.
4. Off-path checks:
   - Delete the person. Home's count drops by one and the filter no longer lists them. This is what happened to "W138
     Planned Dec12": the walk's own cleanup deleted it at 10:08 on Dec 12, a minute after making it.
   - Mark a person "Planned-giving prospect" only. About shows it, and neither Home nor the filter counts it.
   - Sign in as the officer. The same count shows.

## 4 · Every profile loads its facts

**Surfaces changed:** the profile's right rail.

**Clicks:**
1. Give $100 as one person with a 100% soft credit to another. Open both profiles, then the bequest person's from item 3.
   - No profile says "Some of this person's facts could not be loaded just now."
2. Off-path checks:
   - Open and leave a profile quickly, three times in a row, then stay on the last one. It loads its own facts and never
     shows another person's.
   - If one fact ever fails, the rail says which one ("Not loaded just now: …") and shows the rest. Report the exact
     line: it names the failing query.

**Still OPEN:** the staging failure did not reproduce in four tries (details in the report).

## 5 · Editing a gift never moves its fund

**Surfaces changed:** the gift Edit form's Fund box.

**Clicks:**
1. Record a gift with no fund (an import's, or one with its fund cleared). Open Edit.
   - The Fund box reads "No fund", not "Fund: General Operating (your default)".
2. Save without touching anything. The gift still has no fund, and Finance's fund balances do not move.
3. Off-path checks:
   - Edit a Food Pantry gift and save untouched. It stays on Food Pantry.
   - New gift form: its empty choice still names the default fund, and a gift saved with it goes there.

## What could have broken nearby

- The Connections card's 30-day count now uses the one gift rule (no deleted people's gifts, no gift refunded in full, no
  soft-credit or future-dated row), so the button's number can drop slightly from what it showed before.
- Giving pages: a new peer-to-peer page creates a campaigns row. Watch Fundraising's goal list and the year's campaign
  totals for a duplicate.
- The profile rail is one read with each fact guarded. Watch the Contact card, Coming up and Connected.
- Home's Planned giving card now shows with zero "signs" when a planned gift is on file.

## Checks that need a write

Every click above writes.
