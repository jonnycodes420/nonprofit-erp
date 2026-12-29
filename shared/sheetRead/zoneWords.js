// shared/sheetRead/zoneWords.js · FIX-210. The zone at the end of a time, as files write it: "UTC", "GMT", "+00:00", "-0500", "+00".
//
// Its own file because both the reader's cells (cells.js) and its guesses (../sheetGuesses.js) read a cell without its zone;
// moments.js is what uses the zone.
const OFFSET = "[+-]\\d{2}(?::?\\d{2})?";
const OFFSET_END = new RegExp(`(\\d:\\d{2}(?::\\d{2}(?:\\.\\d+)?)?)\\s*${OFFSET}$`);
const withoutZone = t => t.replace(/\s+(utc|gmt)$/i, "").replace(OFFSET_END, "$1");
export { OFFSET, withoutZone };
