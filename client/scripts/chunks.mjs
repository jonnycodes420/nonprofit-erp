// APPEAR-1. SMALL FILES THAT ALWAYS TRAVEL TOGETHER ARE ONE FILE. Each request carries about 1.4 KB of headers,
// so a 0.3 KB file costs five times its code. Named here are only modules every staff page already loads, or a
// set whose members are never loaded apart. A module a donor's page or the public site uses on its own (money,
// ago, countWords, typedAmount) stays out: naming it here would send them staff code. tests/page-budget.test.js holds the sizes.
import { existsSync } from "node:fs";

const GROUPS = {
  look: ["shared/appearance.js", "client/src/theme/tokens.js", "client/src/theme/sheet.js", "client/src/theme/theme.js", "client/src/lib/openRecentChanges.js",
    "client/src/lib/busyPage.js", "client/src/lib/stewardTold.js", "client/src/lib/downloadLater.js"],
  shared: ["client/src/components/shared.jsx", "client/src/components/EditHistory.jsx", "client/src/components/ConfirmDialog.jsx", "client/src/lib/recentUndo.js",
    // What shared.jsx itself imports and Rollup kept beside it before there were groups.
    "client/src/lib/taskDue.js", "shared/driftWords.js", "shared/phone.js", "client/src/lib/pickerFocus.js", "client/src/lib/useModalGuard.js",
    "client/src/lib/rowOpen.js", "client/src/lib/ago.js", "client/src/lib/pages.js", "client/src/lib/latestSearch.js", "client/src/lib/liveRead.js",
    "client/src/lib/people.js", "client/src/lib/stayIn.jsx"],   // FIX-298: shared.jsx's windows keep the cursor with it
  amountBox: ["client/src/components/inputs/AmountInput.jsx", "client/src/lib/amountInput.js"],
  figure: ["client/src/components/Figure.jsx", "client/src/components/HelpLine.jsx",   // FIX-102: Home's five and Donors' Team, which both draw figures
    "client/src/components/RecordLink.jsx"],   // every staff page loads it with them
  addresses: ["client/src/lib/appUrls.js", "client/src/lib/fromPublicPages.js", "client/src/lib/tabRegistry.js",
    "client/src/lib/fundsToOffer.js"],   // every staff page and the page editor load the first three; the last (0.1 KB) is read by both
  words: ["shared/vocabulary.js", "client/src/lib/orgPhoto.js",   // Home loads both
    "shared/birthday.js", "shared/personType.js"],   // Home and Donors load both beside it
  giftBits: ["shared/giftMethods.js", "shared/anonymousWords.js", "client/src/components/inputs/LeaveGuarded.jsx",
    "client/src/lib/requestKey.js"],   // the gift form and the profile's Giving tab, staff only
  savedGift: ["shared/savedGiftWords.js", "shared/numbers/chosenSums.js"],   // the first reads the second
  beacons: ["client/src/lib/vercelBeacons.jsx", "client/node_modules/@vercel/analytics/dist/react/index.mjs", "client/node_modules/@vercel/speed-insights/dist/react/index.mjs"],   // never loaded apart
  pictures: ["client/src/components/Uploader.jsx", "client/src/components/PhotoField.jsx", "client/src/components/MediaPicker.jsx",
    "client/src/lib/imageResize.js"],   // only the first two read it
  publicLook: ["client/src/pages/publicTheme.js", "client/src/lib/publicFonts.js", "client/src/lib/givePrefetch.js"],   // every page a donor sees, and the page editor that previews it
  pageBlocks: ["client/src/components/PortalWidgets.jsx", "client/src/pages/looks/LookBlocks.jsx", "shared/pageBlockKinds.js",
    "client/src/components/PortalBanner.jsx", "client/src/lib/portalCrop.js",
    "client/src/lib/portalScrim.js"],   // FIX-299: the renderer and the pictures it always reads, and the band every look draws with it (FIX-322: and the band's own scrim)
  looksDraw: ["client/src/pages/looks/looksCss.js", "client/src/pages/looks/lookBits.jsx"],   // FIX-299: every page in a look loads both
  payForm: ["client/src/lib/formFault.js", "client/src/lib/leaveForPayment.js"],   // FIX-322: every form that leaves for payment loads both (0.5 KB more for the others)
  picture: ["client/src/components/Picture.jsx", "client/src/lib/assetUrl.js"],   // the first reads the second (0.2 KB)
  pageTheme: ["shared/pageTheme.js", "client/src/lib/pageVars.js"],   // FIX-299: the second is the first as CSS (0.4 KB)
  givingPages: ["client/src/lib/pagePublish.js", "client/src/lib/storyBlocks.js", "client/src/lib/onlyChanged.js",
    "shared/placeholderCopy.js"],   // FIX-165: the page editor loads all three; Fundraising the first two, Settings the last (0.5 KB more for each)
};
const ROOT = new URL("../../", import.meta.url).pathname;
const gone = Object.values(GROUPS).flat().filter(f => !existsSync(ROOT + f));
if (gone.length) throw new Error("chunks.mjs names a file that is gone: " + gone.join(", "));
const OF = new Map(Object.entries(GROUPS).flatMap(([g, files]) => files.map(f => [ROOT + f, g])));

export const chunkOf = id => OF.get(id.replace(/\0/g, "").split("?")[0]);
