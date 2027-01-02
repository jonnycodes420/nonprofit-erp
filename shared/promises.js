// shared/promises.js · FIX-177. A PROMISE MADE ON MORE THAN ONE PAGE IS WRITTEN HERE, ONCE.
//
// /security, the Terms, the privacy policy and the DPA all print the breach promise from this file
// (tests/landing2-marketing.test.js). Jonathan chose 72 hours on 28 December 2026, and
// docs/security/breach-plan.md is how it is kept. Changing a word here changes a contract.
export const BREACH_PROMISE =
  "If someone who shouldn't have it gets your organization's data, we will tell your account's admins within 72 hours of learning of it: what happened, what data was involved and what we have done. If we don't know everything by then, we will say so and write again.";

// The same promise in the DPA, where the two sides have names.
export const BREACH_PROMISE_DPA =
  "If someone who shouldn't have it gets the Customer's data, Steward will tell the Customer's admins within 72 hours of learning of it: what happened, what data was involved and what Steward has done. If Steward doesn't know everything by then, it will say so and write again.";
