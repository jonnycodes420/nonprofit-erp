// server/figures/index.js · HOUSE-1 item 4. THE ONE INDEX OF EVERY FIGURE SOURCE.
//
// figureSources.js (FIX-2 A, "every number opens") split by domain, moved
// VERBATIM: each piece below is marked "// SPLIT-2 figureSources.js piece N"
// and readSource("figureSources.js") (scripts/lib/readSource.js) lays the
// pieces back in N order, which is figureSources.js as it was. The lines
// outside the pieces only wire the files together.
"use strict";
const { query, EVENT_GIFT_MATCH, EVENT_GUEST_GAVE, EVENT_REGISTERED, EVENT_REGISTERED_STATUSES, EVENT_GUEST_LIVE, EVENT_INVITED, EVENT_DECLINED, EVENT_CAME, EVENT_NO_REPLY, EVENT_GUEST_WORDS, FigureParamError, BOOKKEEPER_EXCLUDED_TYPES, LAPSED_MEMBER_SQL, giftStartFinishedSql, giftStartOpenSql, giftStartVoidedSql, inOrgDays, CONVERSATION_TYPES, AVERAGE_WORDS, RETENTION_WORDS, RETENTION_SAME_POINT_WORDS, sameDatesLastYear, EVENT_FIRST_TIME_SQL, EVENT_SPONSORS_SQL, EVENT_GIVERS_SQL, EVENT_PLEDGE_OPEN, addYears, historicalGiving, sourceDef, allRows, footCheck, figure, figureValue, groupFigureValues, figureSentence } = require("./engine");
const { SOURCES } = require("./registry");
// Every source, in the order figureSources.js declared them (Object.keys order is part of the answer).
const PARTS = [require("./gifts"), require("./donors"), require("./mail"), require("./recurring"), require("./events"), require("./pledges"), require("./grants"), require("./majorGifts"), require("./reports")].flat().sort((a, b) => a[0] - b[0]);
for (const [, part] of PARTS) Object.assign(SOURCES, part);

/* The declaration the parts were cut from, as it read:
// SPLIT-2 figureSources.js piece 2
const SOURCES = {
// SPLIT-2 end
// SPLIT-2 figureSources.js piece 43
};
// SPLIT-2 end
*/
// SPLIT-2 figureSources.js piece 45
Object.assign(SOURCES, require("../reports/sourceModules")({ FigureParamError, query }));
// SPLIT-2 end
// MONEY-2 item 4: the rows route keeps `page` and `pageSize` for paging (GET /figures/:source/rows), so a
// source param by either name never reaches the source. One declared anywhere refuses boot, not a drawer.
for (const [key, def] of Object.entries(SOURCES)) for (const k of Object.keys(def.params || {})) {
  if (k === "page" || k === "pageSize") throw new Error(`figure source ${key} names a param "${k}", which the rows route keeps for paging: call it something else`);
}
// SPLIT-2 figureSources.js piece 47
module.exports = { EVENT_GIFT_MATCH, EVENT_PLEDGE_OPEN, EVENT_FIRST_TIME_SQL, EVENT_SPONSORS_SQL, EVENT_GUEST_GAVE, EVENT_REGISTERED, EVENT_REGISTERED_STATUSES, EVENT_GIVERS_SQL, EVENT_GUEST_LIVE, EVENT_INVITED, EVENT_DECLINED, EVENT_CAME, EVENT_NO_REPLY, EVENT_GUEST_WORDS, sameDatesLastYear, AVERAGE_WORDS, RETENTION_WORDS, RETENTION_SAME_POINT_WORDS, SOURCES, figure, figureValue, allRows, footCheck, historicalGiving, LAPSED_MEMBER_SQL, BOOKKEEPER_EXCLUDED_TYPES, groupFigureValues, figureSentence, sourceDef, FigureParamError, addYears, CONVERSATION_TYPES, giftStartOpenSql, giftStartVoidedSql, inOrgDays, giftStartFinishedSql };
// SPLIT-2 end
module.exports.needsMajorGifts = require("./majorGiftsRule").needsMajorGifts;   // FIX-253
