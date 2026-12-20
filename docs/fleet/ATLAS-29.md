# ATLAS-29 · For the fleet

**The rule, said once:** a question about where money sits (a fund's balance, what it spent, gifts waiting to post) gets the
figure Finance prints, says what it covers, and links there, in any wording. Atlas and Help never deny what the app shows.

**Surfaces changed:**
- **Atlas and Ask (Home's and Reports' box):** a fund's balance, every fund's together, a fund's money out, gifts waiting to
  post (with the oldest date), LYBUNT and its period, and "How much is left on <a giving page or campaign>?".
- **Links from those answers:** the fund's card (Finance > Funds), Finance > Overview, a giving page's editor, a campaign's card.
- **Help, in the app and on the public site:** new section "Gifts waiting to post" (Finance) and "Change, edit or delete a
  saved report" (Reports).
- **Finance > Funds and Post to the books:** the same figures, read a quicker way. With 30,000 donors both used to time out.
- **The check after each staging deploy** (`staging/atlas`, on /ops) asks all of these, word for word.

**Clicks to try (org_stagewalk, admin):**
- ATLAS-29-F1 · Ask Atlas "What is the balance of the General Operating fund?", "What is the General Operating fund balance?",
  "How much money does the General Operating fund have in the bank?" and "Open Finance Funds: what does it print as the General
  Operating fund's Balance on books?". Each gives Finance > Funds' balance for that fund, says "on the books, every year", links
  to the fund, and none says "in the bank".
- ATLAS-29-F2 · "what's waiting to post?", "How much money is in the Waiting bucket in Finance?", "How many gifts have not posted
  to the books yet?", "Tell me about deposits that have not posted.": each gives Post to the books' count, amount and oldest date.
- ATLAS-29-F3 · Help, in the app and on stewardapp.dev: "waiting to post" and "can I delete a saved report". One true answer each.
- ATLAS-29-F4 · "How many donors are LYBUNT, and for what period?", "What period does LYBUNT cover in Steward?", "Is LYBUNT
  counted by calendar year or fiscal year?": the same people and dollars as Reports > LYBUNT, and its fiscal sentence each time.
- ATLAS-29-F5 · "How much is left on Winter Drive?" says it has no goal set, and the link opens that page's editor.

**Three nights:**
1. F1 and F2, in Atlas and then in the Ask box on Home. Click each link.
2. F3, F4 and F5.
3. Off the happy path: ask for a fund that isn't there ("What is the balance of the Zephyr fund?"), for a day Finance doesn't
   keep ("the General Operating balance in March 2024"), and F1 signed in as someone who sees only their own people. No made-up
   figure in any of them, and no organization total for the last.

**What could have broken nearby:** "How much did <fund> raise?" (that is received, not the balance); "How is <campaign> doing?";
a pledge's balance; the thank-you queue ("waiting to be thanked" is not "waiting to post"); Finance > Funds' figures.

**Needs a write:** none of F1 to F5. Atlas keeps each question asked, as always.
