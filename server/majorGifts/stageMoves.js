// server/majorGifts/stageMoves.js · FIX-109. The moves, as the list of stage changes reads them (server/core/stageChanges.js).
// `automatic` is Steward's own (recordAutoMove): nobody's id is on it. Loaded by server/boot/signalReaders.js.
"use strict";
require("../core/stageChanges").register(() => `(SELECT id, org_id, donor_id, from_stage, to_stage, created_at AS at, officer_id IS NULL AS automatic
          FROM moves WHERE COALESCE(from_stage, '') <> COALESCE(to_stage, ''))`);
