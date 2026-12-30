// server/imports/headerWords.js · FIX-111. The import's own header words, dates and emails, for a company's message
// (server/core/importWords.js). Loaded by server/boot/signalReaders.js.
"use strict";
require("../core/importWords").register(() => import("../../shared/importShape.js"));
