// shared/lockedBlock.js · THE BLOCKS THAT NEVER HIDE: the Header, the Footer and the tax lines of a receipt.
// Read by the Layers tab and the draw (shared/emailLayers.js, shared/emailBlocks.js) and by the reader that
// decides whether an email asks for a gift (shared/asksForGift.js), so all three agree on what is drawn.
export const isLockedBlock = b => !!b && (b.type === "header" || b.type === "footer" || b.locked === true);
