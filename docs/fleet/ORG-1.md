# ORG-1 · For the fleet

Steward's code used to know four demo orgs and the walk org by their ids. Now each runs on its own settings. Nothing should look different; these are the places where a miss would show.

**Surfaces changed:**
- **/admin, an organization's panel:** the delete guard now reads Kind ("its Kind is Demo"), not a list of ids.
- **Atlas, looking things up:** on by default for an org whose Kind is Demo. On staging it is on everywhere, as before.
- **Background work in the walk org:** it runs because "Run background work for this test org" is on.
- **`/embed-demo.html` on the staging API:** with no `?org=`, it shows the test org that switch is on for.

**Clicks to try for the next three nights:**
1. **(Needs a write: org_stagewalk.)** Add a gift to somebody in the walk org, wait ten minutes, and open Home and the person. The suggested move, the scores and the Thread have moved on, as they did last week. If nothing in the walk org has updated since 17 December, the switch is off: that is this build's FAIL.
2. **(Read only.)** Open the staging API's `/embed-demo.html`: the walk org's membership levels draw inside the dark page. Then `/embed-demo.html?org=harborlight`, then `?org=nobody-here`: the last one says these memberships are not available.
3. **(Read only.)** In Harborlight, ask Atlas who gave the most this year. It looks it up and names its rows.
4. **(Read only.)** Harborlight still says it is a demonstration and sends nothing: open a thank-you draft and read the send button's line. Its public giving page still says it is an example.
5. **(Off the path, read only.)** In the walk org as the officer: Home, Donors and Atlas open as they did.

**What could have broken nearby:**
- Every sweep reads the same list of live orgs: smart moves, digests, scores, drift, the mailbox read and its stale alarm.
- A brand-new database: its one made-up org must come up with Kind Demo and send nothing.
- Uploads: a picture added on a page or in Brand kit still appears after a reload. The half-hour job that retried old failed uploads is gone, because an upload now goes to storage or says it failed.

**Needs a write:** only step 1, in org_stagewalk.
