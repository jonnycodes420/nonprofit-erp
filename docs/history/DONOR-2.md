# DONOR-2 · one editor by layers, every public page in the org's look

**Why.** Six kinds of public page were edited five different ways, only giving pages could wear a look, and nothing said before
Publish whether what a page printed was true. A volunteer coordinator reached her sign-up page from Settings, not from Volunteers.

1. **Layers.** `shared/pageLayers.js` turns any page (a look's fixed sections, Classic's regions, a block page's widgets) into one
   tree; the order and what is hidden are stored on the design (`design.layers = {order, hidden}`), and a block page hides on the
   block itself (`widget.hidden`), which the public resolver drops. The editor (`PortalEditor.jsx`, layout `builder`) reads the
   tree through `usePageLayers`; a click on the page finds its layer with `layerAt`. LayerIcon and the pane controls moved to Core
   first, in a commit that changed nothing.
2. **Before you publish.** `shared/pagePrePublish.js` lists each line a page prints, its condition and whether it holds; the client
   draws it and the server refuses Publish (409 `not_true`) on a false line, only for a design that carries `layers`, so pages and
   suites from before go on as they were. The deductible rule moved to `shared/numbers/priceDeductible.js` (browser-safe, no
   requires) so the check and the event page state the same number: a deductible larger than the price is refused (planted in §18).
3. **Looks everywhere.** The looks became Core (`shared/looks.js`, `lookTruth.js`, `receiptsReady.js`): membership and volunteer
   pages draw through `MembershipLook` / `VolunteerLook`, events through `server/events/lookEventPage.js`, the hours page through
   `server/volunteers/hoursPage.js`, a fundraiser through its parent page's look. Server-drawn looks read the brand through
   Core's `resolveOrgBrandTheme` and the person through `peopleByIds`, so no product names another's table.
4. **Volunteers.** Each shift carries its age and three switches. Since PARITY-3 a reminder is a draft a person sends and Steward
   sends no texts, so the check warns about texting instead of reading a reminders switch that no longer exists.
5. **The ways in.** Fundraising's campaign cards carry their page; a published page waiting on payments is not called a draft.
   Volunteers shows its two pages and a decision; its first reads joined the boot bundle (7 requests to 4).
6. **Old pages.** `scripts/ops/donor2-layer-map.js` lists pages whose config would not map (READ ONLY). Its first run on the demo
   found two giving pages whose blocks had no id (saved before blocks carried ids): on the canvas but not in the tree. Fixed as a
   class: the editor names an id-less block when it opens (`withBlockIds`), and the next save gives it a `wid_` id, as any new block
   gets. The dry run now finds every page maps.

Built in four tracks (editor and check; membership/volunteer looks; events and hours; entry points and P2P), merged in one branch.
