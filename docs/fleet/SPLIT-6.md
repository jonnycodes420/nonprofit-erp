# SPLIT-6 · For the fleet

**Surfaces changed:** none by design. Every screen should look and behave exactly as before. What changed is
when code arrives: Home's code, the donor profile's code and the help articles now load when they are opened,
not on every first load. The public giving page (/give/<org>) loads none of the CRM. Two new short states can
flash on a slow line: "Loading this person…" when a profile is opened from the Donors list for the first time,
and "Loading the article for this screen…" in the help panel ("The help articles didn't load. Ask above, or
open the help center." if the fetch fails).

**Clicks to try:**
1. **(Read only.)** Sign in fresh (or a private window) straight onto Home. Home draws in one go, with the
   Thread, the right rail and the numbers, and no blank or skeleton frame for the page itself.
2. **(Read only.)** Paste a /donors link into a fresh window. The list draws, then click a name. The profile
   opens with its right rail. Back, then another name: no "Loading this person…" the second time.
3. **(Read only.)** Paste a /donors/<id> link into a fresh window: the profile draws directly.
4. **(Read only.)** From the profile, click Home in the rail: Home draws (its code loads now).
5. **(Read only, phone width.)** More → Help: the article for the current screen shows. Switch screens, then
   open Help again: the new screen's article, with no wait.
6. **(Read only.)** Open the org's public giving page (/give/<slug>) in a fresh window: the form, the brand
   header and the amounts as before. Give nothing.
7. **Off the happy path:** with the network throttled to "Slow 3G" in devtools, open a profile from the Donors
   list: "Loading this person…" shows, then the profile; no error boundary, no blank screen.
8. **(Needs a write: org_stagewalk.)** On a profile, About → groups → "Add to group", pick a group, then remove it again; and Donors → select two → "Save as group" → Cancel. The pickers moved file; they
   should behave as before.

**What could have broken nearby:** the help center pages on the public site (they read the same JSON at build
time), Atlas's help answers (the server reads `shared/help/articles.json`), a deploy that leaves an old tab open
(a lazy chunk from the old build: the existing chunk-reload path covers it), the "Add to group" / "Save as
group" pickers on Donors, Reports, Events and Communications (moved file), and the stage colour on a profile's
modals (`stageTone` moved).

**Checks that need a write in org_stagewalk:** only 8 (adding a person to a group and taking them out). Everything else is read only.
