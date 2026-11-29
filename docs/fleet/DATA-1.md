# DATA-1 · For the fleet

**Surfaces changed:** Donors → **Data health** (a new Suggestions card at the top: a count, one row per suggestion with
what Steward found and the fix it proposes, Accept / Edit (Compare for a duplicate) / Dismiss on each, a chip per kind,
and Accept all of a kind; the old lines sit below it under "Every check"). Settings → **Imports** → open an import's
receipt (a new line "N suggestions for the people this file brought in", and **Download the receipt (PDF)**). A
person's record → the right rail's **Contact** rows (Email, Other email, Phone, Mobile, Address): hovering one shows
**Copy** and **History**. Donors → **Directory** (tabs All, Mine, No owner and pinned saved views, each with its count;
"Arrange tabs"; "Pin this view"; quick chips Owner, Giving this year, Last gift, Tag; the filter builder's button now
reads **More filters**).

**Clicks to try for the next three nights:**
1. **(Needs a write: org_stagewalk.)** Add two people with the same made-up name and the same email. Donors → Data
   health: the Suggestions count goes up by one and a "Likely duplicate" row names both, with "Fix: Merge the two into
   one…". Press **Accept**: "1 suggestion accepted. Undo a merge from the merges list below for 30 days." The count
   drops by one. In the merges list below, press **Undo**: both people are back and the row is back in Suggestions.
2. **(Needs a write.)** Add a person named "MARGARET HOLLOWAY-PIKE" (made up). Data health → chip **Names in capitals
   or lower case** → her row: "Fix: Write it "Margaret Holloway-Pike"." **Accept**, then **Undo the names**: the name
   is in capitals again. Then **Dismiss** the row, reload the page: it does not come back.
3. **(Needs a write.)** Add a person with a street, city and state and no ZIP. Data health → **Addresses missing a
   ZIP** → **Edit** → type `123` → Save: "A ZIP is five digits, like 04101, or nine, like 04101-1234." and nothing
   changes. Type a five-digit ZIP → Save: the row leaves and the count drops by one.
4. **(Read only, Harborlight.)** Data health: the number at the top equals the rows listed under **All** (press Show
   more until none is left), and each chip's number equals the rows under that chip. Accept all's sentence says how
   many it takes and how many stay.
5. **(Read only.)** Settings → Imports → open any import → **Download the receipt (PDF)**: one page; its Rows in,
   People added, People already here, Gifts, Given and Set aside equal the receipt on screen; each set-aside reason is
   one of the check page's lines; and it says "The check page agrees" or lists each difference the check page marks ≠.
6. **(Read only.)** On that receipt, the "N suggestions for the people this file brought in" link opens Data health
   showing "Suggestions for <file>" with the same N; **Show everyone's** returns to the whole org's count.
7. **(Read only.)** Open a person → hover the Email row → **Copy** reads "Copied"; **History** lists each change with
   who, when and where from (Typed on the record, an import by name, A merge, Data health). For email, phone and
   address it says the audit log keeps no copy of the values (FIX-12) instead of showing blanks.
8. **(Needs a write for the pin; the counts are read only.)** Donors → Directory: tabs **All**, **Mine**, **No owner**,
   each with a number. Click each: the list's own count line says the same number. Save a view, then **Pin this
   view**: it becomes a tab; **Arrange tabs** → ◀ moves it left; reload: the order holds. Sign in as another person:
   their tabs are their own (All, Mine, No owner).
9. **(Read only.)** Chip **Giving this year → Gave this year**, then **Last gift → Last gift over 2 years ago**: two
   chips appear in the filter row ("This year at least $0.01", "Last gift on or before …") and the count says 0 or the
   few who fit both. Remove one chip with ×: the matching quick chip goes back to "any".

**What could have broken nearby:** the Possible duplicates line and its Review pairs panel (they share the pair
dismissal); the merges list and its Undo; Data health's notice on Home after an import; the Directory's rows, count
line, Export CSV and select-all (they read the same query builder, `lib/listFilters.js listQuery`); saved views
(apply, Update, Delete: a deleted view falls off the tabs); the receipt and Undo in Settings → Imports; the check page
(`/imports/:id/verify`, its answer is now a function the PDF also calls).

**Needs a write:** 1, 2, 3 and the pin in 8 run in org_stagewalk only.
