# FIX-68 · For the fleet

**The rule, said once:** in every editor the Layers column, the canvas and the Selected panel each scroll by themselves and
the top bar and notices stay put; the photo chosen is the photo drawn, everywhere; a message about a test email says what
really happened.

**Checks (IDs at the start of each line):**

- **FIX-68-F1** · Public pages › a giving page › Edit at 1440 wide. Scroll Layers to its last layer, the canvas to the footer, the Selected panel to its last field. Each moves alone; the top bar never moves.
- **FIX-68-F2** · Same as F1 in the email editor and the volunteer editor.
- **FIX-68-F3** · Same as F1 at 1920 and 1024 wide and at 200% zoom; Publish and every top-bar button are fully visible (some are inside More).
- **FIX-68-F4** · (needs a write) With the EIN missing and Stripe not connected, both notices show and the last layer and last panel field are still reachable.
- **FIX-68-F5** · Templates, Recommended and More looks all show photos. (needs a write) Choose a stock photo for the top photo: Evening, Morning, Editorial, Bold, Preview and the published page all show it.
- **FIX-68-F6** · (needs a write) With the EIN removed, press "Send me a test" on a giving page and on an email: the message matches what happened. Harborlight never sends, and its message says so.
- **FIX-68-F7** · Right after staging deploys, with a tab left open on the build before, click Public pages › Edit once: the editor opens. Repeat for Fundraising's and Volunteers' page buttons. A press that is still lost is named on screen, never a trip Home. The old tab must itself be on this build or later for the new behavior.
- **FIX-68-F8** · Cold load of Home and of the page editor: no worse than before DONOR-1 (the PR's table), and `page-budget` is green in CI.
- **FIX-68-F9** · Fundraising › Campaigns & pages › Memberships, Giving pages & forms, Tickets & sponsors; Volunteers; an event: each shows the page's thumbnail, its state, Edit page and View as a donor. A page with no address yet says so in place of View as a donor; the hours page is opened from a volunteer's own link and says that.
- **FIX-68-F10** · (needs a write) Make a giving, membership and volunteer page and an email from each template: every photo slot is filled, in an org with no photos too.
- **FIX-68-F11** · No padlock in the three editors. Header and Logo say "From Brand", and Edit Brand opens Brand on that field and comes back to the same layer. In an email's footer only the unsubscribe link and the address say "Required by law"; the footer's own words edit and save.
- **FIX-68-F12** · Every category under "What are you making?": each template is a picture of the real page or email with a photo, and clicking one opens its editor.
- **FIX-68-F13** · The walk org's Communications, Public pages, giving page and Brand: a real name, logo, colors and photos, and no test code in a title. Harborlight's photos match their names and its volunteer page has no video.
