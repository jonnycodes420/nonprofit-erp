# HONEST-16 · For the fleet

**Surfaces changed:**
- **Every form that records a gift:** a typed gift larger than any on file, at or above the org's line, asks "This is larger than any gift on file ($X). Save anyway?" Settings, Giving Pages, **Gifts that look too big** shows the line and lets an admin set it.
- **The profile, Giving tab:** a gift saved that way says nobody has confirmed the amount, with **The amount is right**. Until then: no suggested ask, no next-gift move and no at-stake figure for anyone in that household.
- **Home, Recent gifts:** cents are shown, never rounded.
- **+ Add, Record a gift's + New person, To confirm, Add a volunteer, a voice memo:** a name or email on file is shown first, with **Open them** and **Add anyway**.
- **Data health:** duplicates are groups. Accept merges the whole group.
- **Memberships:** the headline, its dialogs, the list and the levels count the same people; a line under the headline names what they leave out (people in the Trash, earlier terms).
- **Settings, Tax Receipts:** **Every 2026 statement, accounted for**, one sum above the runs.
- **Settings, Team, the setup screens, the owner pickers and the invitation:** one name for each role.
- **The top search:** "1 person in the Trash matches. Open Trash."

**Clicks to try for the next three nights:**
1. **(Needs a write: org_stagewalk.)** On a person, Add gift, $9,999,999. It asks. Press Go back: nothing is saved. Again, Save anyway: one gift, one audit row, and the profile asks nobody for money. Press The amount is right, then Undo or delete the gift. **Delete it when you are done.**
2. **(Needs a write: org_stagewalk.)** Off the path: save a big gift, then edit its amount down to $50. The note goes and the ask comes back. Edit it up again: it asks again.
3. **(Needs a write: org_stagewalk.)** + Add somebody with a name already on file, in capitals and with two spaces. It shows them. Press Back to the form: what you typed is still there. Press Add anyway: one new person. Data health, Duplicates: one group.
4. **(Read only.)** Memberships: press each headline number and count its dialog, the list filtered to it, and the levels added up. All four agree. Read the line under the headline.
5. **(Needs a write: org_stagewalk.)** Delete a member from Donors, look at Memberships, then restore them from the Trash. Every count moves by one, both ways.
6. **(Read only.)** Tax Receipts: add up the sum by hand. Press Show them on each line. The newest run's print file has as many statements as the line says.
7. **(Read only.)** Search a member, an organization and somebody in the Trash, by first and by last name.
8. **(Read only.)** As the officer: Settings, Giving Pages shows the gift line and can't change it.

**What could break nearby:**
- An org with fewer than ten gifts is asked about its first gift of $50,000 or more.
- Two people who share a name are asked about every time one is added by hand. An import is not.
- A statement voided by hand and a person erased are one line ("voided").
- The Donors export line counts people today; an export made last week has last week's count.
- Atlas's figures and its duplicates answer read the same rules. Try both.

**Needs a write:** clicks 1, 2, 3 and 5, in org_stagewalk only.
