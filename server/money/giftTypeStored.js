// server/money/giftTypeStored.js · MONEY-3 item 3, FIX-130. THE TYPE A GIFT IS STORED WITH, AT EVERY DOOR.
//
// Fleet (8 to 9 Dec, W76): "Type 'Cash' but Method 'Card'". Every door's default type is "cash", so Gift History, the gift
// detail and the export said a card gift was cash. MONEY-3 mended cards on the one gift path; FIX-130 made it one rule for
// every way of paying (shared/giftMethods.js giftTypeFor) and gave it to the doors that missed it: the edit, the many-gift
// writer, both file imports and the sample gifts. A new door that writes `gifts.type` asks this.
"use strict";
const { giftTypeFor } = require("../../shared/giftMethods.js");

module.exports = { storedGiftType: giftTypeFor };
