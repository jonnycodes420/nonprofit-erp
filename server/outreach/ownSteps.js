// server/outreach/ownSteps.js · FIX-85. THE STEP LABELS THAT ARE STEWARD'S OWN WORDS: the starter journeys', as shipped.
// A journey step whose words somebody here changed is hers, so it is not one of these. Read by server/insights/channel.js.
"use strict";
let labels = null;
require("../insights/channel").ownWords(async () => labels || (labels = (await import("../../shared/journeyShape.js")).allPresetSteps().map(s => s.label)));
