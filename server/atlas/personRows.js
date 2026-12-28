// server/atlas/personRows.js · FIX-96. Has Atlas any note or action about this person at all: what a donor's page asks
// before it reads them (server/core/personHas.js). The organization and the person, nothing narrower.
"use strict";
require("../core/personHas").register("atlas.actions", "atlas_actions", ["donor_id"]);
