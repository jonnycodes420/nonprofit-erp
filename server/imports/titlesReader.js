// server/imports/titlesReader.js · FIX-294. The import's reading of the titles and suffixes a name was written with, for Data health.
"use strict";
require("../dataHealth/writtenApart").register(() => import("../../shared/importShape/twoPeople.js"));
