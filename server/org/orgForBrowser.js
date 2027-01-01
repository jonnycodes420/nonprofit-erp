// server/org/orgForBrowser.js · FIX-172. THE ORGANIZATION'S ROW, AS A SIGNED-IN PERSON'S BROWSER GETS IT.
//
// Every answer that carries the row goes through here: signing in (after checkout and after a signed order too), GET /me,
// GET /org, saving it, switching, joining and finishing two-factor. `role` is the role the person holds in that organization.
"use strict";

// Read on the server only. No screen reads these from the row, so nobody's browser gets them.
const SERVER_ONLY = ["last_import_stats", "smtp_host", "smtp_port", "smtp_user", "smtp_pass", "smtp_from"];

// All a volunteer coordinator gets: what the app's frame, the Volunteers screens and their own settings read. A new column
// is not theirs until it is named here.
const COORDINATOR_KEEPS = [
  "id", "name", "mission", "org_slug", "website", "focus_area", "founded_year", "created_at",
  "org_kind", "is_demo_org", "is_test_org",                                                        // whose app this is
  "logo_data", "brand_accent", "brand_accent_fg", "brand_primary", "brand_secondary", "home_photo", "page_look",
  "timezone", "timezone_confirmed_at", "vocabulary_json", "vocabulary_set_at",
  "plan", "trial_ends_at", "subscription_status", "grace_until", "onboarding_complete",            // the plan's state, never its price
  "ai_enabled", "emails_enabled", "staff_mail_enabled", "onboarded_at", "thread_nudge_weekends",   // what their email page says goes out
  "volunteer_reminders_enabled", "volunteer_waiver_text",
];

function orgForBrowser(row, role) {
  if (!row) return row;
  if (role === require("../auth/auth").VOLUNTEER_COORDINATOR) return Object.fromEntries(COORDINATOR_KEEPS.filter(k => k in row).map(k => [k, row[k]]));
  const out = { ...row };
  for (const k of SERVER_ONLY) delete out[k];
  if (out.receipt_custom_message) out.receipt_message_left = require("../shared/receiptMessage").leftIn(out.receipt_custom_message);   // FIX-277: why it is off the receipts
  return out;
}

module.exports = { orgForBrowser, COORDINATOR_KEEPS, SERVER_ONLY };
