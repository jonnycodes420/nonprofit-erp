# DONOR-3 · For the fleet

**The rule, said once:** the Communications email editor keeps its layout and reads the email as layers. A hidden
layer is in no preview, test or send; the logo and the footer come from Brand and never hide or go; a receipt line
prints only when it is true, and when it can't be, Send waits with the reason named. Every send is still hers.

**Checks (IDs at the start of each line):**

DONOR-3-F1 · Open a Harborlight campaign email: Layers shows the tree, and dragging "Paragraph 3" above "Paragraph 2" moves it on the canvas.
DONOR-3-F2 · Hide "Quote": Send me a test arrives without it.
DONOR-3-F3 · The logo and footer show a lock and can't be deleted. Editing the footer address in Brand changes it here.
DONOR-3-F4 · Click the headline: the right panel shows only headline settings. "Who it goes to" opens the same people the count says.
DONOR-3-F5 · Switch the look to Morning: the words stay, and Send me a test arrives in Morning.
DONOR-3-F6 · Open a Thank-you template from Public pages › Templates: it opens here as a draft with the starter-words banner.
DONOR-3-F7 · (needs a write) Remove the EIN: Send is blocked with the reason named. Add it back: Send works.
DONOR-3-F8 · Gmail and Outlook, light and dark mode, images off: the test reads, with alt text in place of photos and the unsubscribe link present.

**How to reach each one on staging (org_stagewalk, Harborlight):**
- F1, F2, F4, F5: Communications › Campaigns › open a draft campaign (or New campaign from a starter). The left pane opens on
  **Layers**. A paragraph drags among the paragraphs of its own letter; a block drags among blocks. The eye hides; Undo
  puts it back. **Send me a test** goes only to the signed-in staff member.
- F3: the Header row (Logo from Brand) and the Footer row (address, unsubscribe) carry a brass lock, no eye and no delete
  handle on the canvas. Brand's address is Settings › Tax receipts (receipt address); the footer reads it at render time.
- F4: "Who it goes to" sits under the selection, always. Its count is a figure: click it and the people open (source
  `campaign-audience`, part `reach`; the "more can't receive it" count opens part `cannot`, each with its reason).
- F6: Public pages › Templates › Thank-you emails › **Open in Communications** (DONOR-1) makes the org's own copy of the
  starter and opens it here; the starter-words banner reads that copy's starter. A direct address does the same:
  `/app/communications?start=<key>` (keys in `shared/emailTemplateLibrary.js`), for example `?start=thank_you`.
- F7: the receipt line is on a **Their gift** block (its setting "Print the receipt line", or the locked tax lines of
  Receipts). With no EIN the right panel's **Before it sends** shows the receipt line as holding Send, the Checks list names
  the EIN, and the campaign's Send is off with that reason. The server refuses the same send (the renderer's problem), so
  it is not only the button.

**Surfaces changed:**
- Communications email editor (templates and campaigns): left tabs **Layers · Add · Fields** (+ Styles where offered);
  Add holds today's Elements with the Blocks under them. Right panel: the selected layer's own settings on top (the
  Opening's headline has Words, Gold italic part, Size, Align and "Ask Steward for three shorter headlines", drafts only);
  below, always: This email (Look, Button goes to, Sends from), Who it goes to, Before it sends.
- The canvas: a soft shadow under the email, the selected layer's name on its outline ("Opening › Headline").
- The rendered email: five looks (Classic unchanged byte for byte), hidden layers, the headline's accent part, a button
  that goes to a giving page by id, a gift box's receipt line.
- `POST /email-headlines` (new, drafts only), `/campaigns/segment-preview` adds `whoSource`, the preview answers add
  `checks`, `look`, `lookFrom`, `starterBanner`, `starterLeft`.

**What could break nearby:**
- Anything that types into a text block that hides a paragraph: the frame reads only the paragraphs it shows, and
  `keepHiddenParas` puts the hidden ones back. A paragraph that vanishes after typing is this seam.
- A receipt template (locked tax lines) in an org with no EIN now lists a problem in its preview, and its designed-email
  test is refused until the EIN is on file. The one-person receipt draft (text) path is unchanged.
- The last-gift rule (`shared/numbers/lastGift.js`) now also carries the page that took the gift; nothing else reads it.
- Browser suites that clicked `builder-left-tabs-blocks` (gone: the Blocks are under Add) or expected the tiles without
  opening Add (the editor opens on Layers).
