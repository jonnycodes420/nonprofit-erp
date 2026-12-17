# FIX-62 · For the fleet

**Surfaces changed:** no screen looks different. What changed is what happens when two things reach one person at the same moment.
- **Add gift, and any new line about a person:** two at once on one person no longer end in an error with the gift saved.
- **Erase a person:** Home and Insights can't bring the name back afterwards.
- **The Thread, Tasks, the profile's Next step:** ticking a step and un-ticking it puts the journey back where it was.
- **Import:** "done" now means totals, Lapsing and On track are on their way and your column answers are kept.
- **Billing, the record count:** the same number, worked out faster on a large org.

**Clicks to try for the next three nights:**
1. **(Needs a write: org_stagewalk.)** Two tabs on one person. Press Save on a $10 gift in each, as close together as you can. Both say saved. The profile shows two gifts, the timeline two lines, Finance two rows. **Delete both when you are done.**
2. **(Needs a write: org_stagewalk.)** A person on a journey: tick the step, then un-tick it. Step one is open again, step two is not, and the Thread shows one line for them.
3. **(Needs a write: org_stagewalk.)** Off the path: tick the step in one tab and un-tick it in another within a second or two. You get one open step, never two, and never an error.
4. **(Needs a write: org_stagewalk.)** Import a messy file of 20 or so gifts with one unknown column. Answer the column question. The moment it says done, open Fundraising and Reports, then import the same file again: your column answer is remembered.
5. **(Needs a write: org_stagewalk.)** Add a made-up person with a gift large enough to be on Home. Open Home and Insights, then erase them and reload both at once. The name is on neither, then or ten minutes later.
6. **(Read only.)** Insights, then Reports, then Insights again. The same day's numbers, never yesterday's.
7. **(Read only.)** As the officer: Home, the Thread, a profile and Tasks all open.

**What could break nearby:**
- Two people ticking steps for the same person now wait for each other. It should be too short to notice.
- Right after an erasure, Insights may say it is being worked out for a little longer.
- An import may stay on its last line a moment longer before "done".

**Needs a write:** clicks 1 to 5, in org_stagewalk only.
