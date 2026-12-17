// scripts/lib/fixtureOrgs.js · ORG-1. THE ORGANIZATIONS STEWARD MADE UP, BY ID AND SLUG.
//
// App code never names one organization (docs/decisions/house.md): what is different about an org is a setting or a row
// of its own. The ids live here, for the seeds, the repair scripts and the check that keeps them out of app code
// (scripts/ci/org-names.js). Nothing under server/, routes/, shared/, middleware/ or client/ may require this file.
"use strict";

// The demos prospects are shown: Harborlight, CREO (the boot seed), ONBOARD-1's Riverbend, CLIENT-SAFE-1's Meadowbrook.
const DEMO_ORG_IDS = ["org_b72demo", "org_creo", "org_riverbend_demo", "org_meadowbrook_demo"];
// Staging's own, made by scripts/ops/staging-seed.js.
const STAGING_ORG_IDS = ["org_stagewalk", "org_stagefixtures", "org_steward_internal"];
const FIXTURE_SLUGS = ["harborlight", "creo", "riverbend-demo", "meadowbrook-demo", "org-stagewalk", "org-stagefixtures", "org-steward-internal"];

module.exports = { DEMO_ORG_IDS, STAGING_ORG_IDS, FIXTURE_ORG_IDS: [...DEMO_ORG_IDS, ...STAGING_ORG_IDS], FIXTURE_SLUGS };
