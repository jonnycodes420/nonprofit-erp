# DONOR-3 · The email editor, organized by layers and dressed in the org's look (17 Dec 2026)

The Communications editor kept its three panes. The left pane opens on **Layers**, the right pane follows the selection, an
email can wear one of five looks, and a short **Before it sends** list says what the email will claim. Every send is still hers.

- **A layer is a reading of the blocks, never a second document.** `shared/emailLayers.js` turns the saved blocks into the
  tree (an Opening with its Headline, a Letter with its Paragraphs, the locked Logo and Footer) and turns a drag or an eye
  back into a block change. Hidden is a flag on the block or paragraph; the renderer skips it in every mode, so preview,
  test and send can't disagree. The footer and the logo come from Brand and refuse to hide even when a saved email says so:
  the send still gets its address and exactly one unsubscribe.
- **The canvas types into what it shows.** A text block with a hidden paragraph shows the frame fewer paragraphs than it
  holds, so typing would have dropped the hidden ones. `keepHiddenParas` puts them back at the one place every commit passes.
- **Classic is byte for byte what went before.** The looks are one palette table (`shared/emailLooks.js`); the starter-hash
  check in builder2a stayed green without a change, which is the proof.
- **The receipt line is a claim.** It prints only when the legal name, a real EIN and the receipt address are on file
  (YEAREND-2's rule, read through the wiring so Outreach names no Money module), and when it can't, the renderer lists a
  problem: preview shows it, Send's reason names it, and the send path refuses the same email. With the problem disabled,
  §6 went red on the held send; with hidden layers drawn, on "only those"; with the footer slot dropped, on the address.
- **Two names for one block was a class.** The walk found the Add tile saying "Gift summary" and the layer saying "Their
  gift". Both now read `BLOCK_NAME` in `shared/emailLayers.js`.
- **The products ratchet caught real coupling.** The first cut of the editor's extras read `orgs`, `gifts` and
  `giving_pages` with its own SQL and imported a Money and an Atlas module. They became a column on the render context's
  existing org read, Core's one last gift (which now carries the page that took it), and two functions handed over by
  `server/boot/steps-4.js`.
