- **FIX-87-F1** · Delete a planned gift from the menu on its timeline line. Reload. It's gone, and so is its line. Undo, before the reload on a second one, brings both back.
- **FIX-87-F2** · Trash a person from Donors, and another from their profile. The header and "in the Trash" change at once, with no reload.
- **FIX-87-F3** · Search a name with an apostrophe, with and without it, in the top bar, Donors and Trash. Each finds them. Type part of a gift's reference: the box says to type the whole reference number.
- **FIX-87-F4** · Merge two people with different emails. Both emails are on the profile, the second labelled "Second email" and never mailed. Undo: both people are back, each with their own.
- **FIX-87-F5** · Give one person a soft credit. It's on their profile on its own line, and not in their total.

# FIX-87 · For the fleet

**The rule, said once:** whatever a person removes is gone from every number on screen at once, and anyone can be found by the name they actually use.

**Which checks write.** F1, F2, F4 and F5. Use the fleet's own org, never a customer's, and never Harborlight.

**What reads differently on purpose.**
- A line about something kept elsewhere (an event registration, a shift) says "Remove this line", not Delete: only the line goes.
- A canceled plan whose gift was deleted says what it charged, on what day, and that the gift was removed. Its total stays without it.
- The same person, day and hours entered twice is asked about: "Is this another shift?" Yes adds it.
- The Back button on a half-filled new donor form: inside Steward it asks "Leave without saving?". On a page opened by typing its
  address, the browser asks its own question, and an automated browser may accept that by itself. The form is restored on return.
