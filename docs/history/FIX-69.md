# FIX-69 · one editor, real starter words, and the small lies

**Why.** The page editor had fewer controls than the email editor: two tabs, no Dark mode, no Preview as, no Undo and no
facts. A new giving page opened with grey prompts ("A sentence or two about why this matters"). The email starters had
[brackets] and a two-sentence notice. An event page's How many ignored the event's own limit, and "Hall" printed with a map
link to nowhere.

1. **One shell.** `StewardEditor.jsx` now draws what both editors share: the left tab row (`EditorTabs`: Layers · Add ·
   Fields · Styles, with Shifts in front on a volunteer page), Dark mode (its `dark` prop, the same value the canvas
   carries as `data-dark`) and Undo / Redo (its `undo` prop). `PreviewAs.jsx` moved out of `EmailEditor.jsx` so the page
   editor wears the same one. A fix to one editor's controls is a fix to both. Every document kind keeps its own actions
   (Publish for a page, Save and Send for an email).
2. **The page editor's new parts** live in `components/page-layers/`, because `PortalEditor.jsx` sits at the 1,500-line
   cap (the Add pane moved to `PageLayersTab.jsx` to make room, and two unused imports went):
   - `usePageUndo.js`: one step per change to the blocks or settings, typing folded into one, applied back through
     the same savers.
   - `PageFacts.jsx`: the Fields tab, the facts panel, Dark mode's CSS and sentences, and Preview as's sentence.
3. **Dark mode on a page is the truth about phones.** A web page isn't recoloured the way an email is. The preview shows
   how a browser that darkens websites draws it (light grounds flipped, photos kept), and a dark look says it is already
   dark.
4. **Preview as on a page says what is true.** Since DONOR-4 every giving page is a look, and a look shows every visitor
   the same page (no "Signed in as", nothing filled in). So Preview as says that, and fills nothing in.
5. **Starter words.** `shared/starterWords.js` writes a new page's words from the org's name, the first sentence of its
   mission and its focus. They state no number, person or promise. The brief overrides VOL-PAGE-1's "templates invent
   nothing" only this far: words, never facts.
   - In the editor, an empty optional line draws nothing, as on the page. It is written from the section's settings.
   - The quote band shows the mission it falls back to as text, not as a grey prompt.
   - The email starters keep blank stats tiles (figures only she has) but lost their brackets.
   - The notice is one line, naming at most three parts.
6. **Events.** `shared/eventShape.js` gives `placesOffered` (contiguous, up to the smaller of the ticket's and the event's
   places left) and `venueOf` ("Address coming" for a place with no street address). The look page and the old Classic
   branch both read them.

Already true on staging and not rebuilt: the email Dark mode button agreed with the preview (item 2). FIX-72 had already
fixed the Atlas button covering things; F5 found nothing covered.
