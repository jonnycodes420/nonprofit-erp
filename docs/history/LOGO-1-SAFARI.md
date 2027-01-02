# LOGO-1, Safari · Safari in Dark mode shows the tab icon without a white rim (2026-12-29)

**Why.** Jonathan saw a white rim around the new tab icon in Safari's Dark mode only. Chrome and Safari's Light mode were fine.

**Cause.** The rim is in none of our files: every edge pixel is the green and the corners are clear. Safari puts a white plate
behind a tab icon it finds too dark for its dark tab bar. Apple gives no rule for "too dark", and no way to switch it off.

**What changed.** Safari in Dark mode, and nothing else, is given the same house in green on cream. If Safari ever draws the plate
behind that too, white behind cream hardly shows. A `media` attribute on the icon links was not used: Chrome would follow it as
well, and Chrome was to stay as it is. The swap runs with the entry's code, before the page has loaded, which is when WebKit reads
the icon links (`Document::implicitClose`, `LinkIconCollector`).

**Not covered.** A tab open while the Mac changes between light and dark keeps its icon until it is reloaded. Pages the API draws
itself have no icon link and are unchanged.
