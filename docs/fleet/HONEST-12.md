# HONEST-12 · For the fleet

**Surfaces changed:**
- Settings → Your words: an unsaved word asks "Leave without saving?" on a rail link or a section switch. The browser asks on reload.
- Donors: the heading reads the org's word ("Your supporters."), and so do the empty-list sentences. The Everyone · Donors · Contacts switch keeps "Donors", the name the count sentences use.
- Giving page → the thank-you after Stripe Checkout: Stripe's receipt line shows only for a live one-time payment that Stripe will email.
- /status: each bar's tooltip says what the dip sentence says about that day.
- Donor profile → right rail → Mark done on a thank-you: "Was <first name> thanked?" Giving tab → Mark not thanked reopens the task too.
- Tasks, the profile's Tasks tab, Calendar and Home's Thread: a Done on a thank-you that couldn't ask first is refused with the question.
- Donor profile → Giving → a pledge's × dialog: the payment count.
- Next move and the Open pledges card (Home, Insights): the pledge letter names the next installment.
- Home and Insights card rows for a name several records share: "(record N of M)" counts every record.

**Clicks to try for the next three nights:**
1. **(Needs a write: org_stagewalk.)** Settings → Your words → press "supporters" → click Donors in the rail. Expected: "Leave without saving?". Keep editing → Save → "Saved." → Donors. The heading reads "Your supporters." Back, then reload: Your words still shows supporter / supporters. **Off the path:** press a preset and reload; the browser asks first. Then set the words back to donors and Save.
2. **(Needs a write: org_stagewalk.)** With receipts off, give a $10 one-time test gift on the walk page. The thank-you shows the amount and reference, and no Stripe line and no receipt line (staging is test mode). Reload twice: the same text. Give monthly: no Stripe line.
3. **(Read only.)** /status: hover Stripe gift sync's bars for Dec 2 to 5 and Other connection syncs' for Nov 30 to Dec 6. Each reads "N checks stored, none measured anything", like the sentence above. Dec 7 reads "29.4% of 2,844 checks working".
4. **(Needs a write: org_stagewalk.)** Add a $40 cheque gift for a new made-up person, open the profile and press the rail's Mark done. Expected: "Was <first name> thanked?" with Cancel, No thank-you needed and Yes, they were thanked. Yes: the toast reads "Done: Send thank-you note" with Undo, and the draft leaves the queue. Giving tab → Mark not thanked: the rail's Mark done is back, the task is open on Tasks, and the draft waits in the queue. **Off the path:** Cancel changes nothing; the toast's Undo after Yes brings back both the task and the draft.
5. **(Needs a write: org_stagewalk.)** A pledge with three installment payments → its × on the Giving tab says "3 payments". Close changes nothing.
6. **(Needs a write: org_stagewalk.)** A person with a 4×$125 monthly pledge → Next move: "Your next installment is $125, due …" and "Collect $125: the next installment of the $500 pledge." Record a $75 payment: "$50 is left on your next installment of $125".
7. **(Needs a write: org_stagewalk.)** Four records with one name and one email, each with a $2,686.20 gift: Home reads "(record N of 4)" and "3 other records have this name". Merge one in Data health: "of 3".

**What could have broken nearby:**
- Anything reading the org's words: Home's hero and Communications.
- Every leave-guarded form, because they share one registry.
- The member welcome after Join, which reads `receiptComing` and is unchanged.
- The /status heading and gap sentence.
- Places that complete thank-yous:
  - Home's Thread Done
  - the Calendar card's Mark done
  - the Tasks tick and bulk Done
  - Acknowledgments and the thank-you queue counts
  - the deceased mark, which uses the same pairing rule
- Atlas and Ask answers that quote a pledge move.
- Data health duplicates, and the Lapsing and Second gift dialogs.
