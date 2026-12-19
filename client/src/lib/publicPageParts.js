// client/src/lib/publicPageParts.js · FIX-68. MONEY'S DRAWING OF A PUBLIC PAGE, FOR EVERY PRODUCT'S CARDS.
//
// A picture of a page (components/publicPages/PagePicture.jsx, Core) is drawn by
// the looks themselves, which are Money's. Like pageEditorParts.js, this file
// only hands it over, as a chunk loaded when a picture first needs it
// (docs/architecture/products.json "wiring").
export const loadPageDrawing = () => import("../components/publicPages/PagePictureDraw");
