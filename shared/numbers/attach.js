// shared/numbers/attach.js · TRUST-3 item 7. ONE HOME FOR HOW A FIGURE'S SOURCE IS ATTACHED.
//
// A figure on a screen carries { key, params }, and clicking it opens the rows behind it (figureSources.js). When
// two modules wrote the same key's descriptor for one screen, each could say a different thing about the same number
// (the route map's "Two sources" list, HOUSE-1). Every module that attaches one of these keys calls the builder
// here, so a key is described in one place: what "lifetime" means for hours, which way a gives-through link points,
// which params a gifts figure takes. scripts/ci/route-map.js reads the keys from SOURCES below, and its ratchet
// (docs/architecture/baseline/two-sources.json) fails a build that adds a Two sources row.
"use strict";

const LIFETIME = { from: "1900-01-01", to: "2999-12-31" };   // every shift, any date: the figure itself stops at today

const SOURCES = {
  // Gifts in a span, optionally one fund ("none" for no fund), campaign or person, or counted (measure: "count").
  gifts: params => ({ key: "gifts", params: { ...params } }),
  // One person's volunteer hours between two days; `span` is { from, to } or "lifetime".
  "volunteer-hours": (donor, span = "lifetime") => ({ key: "volunteer-hours", params: { ...(span === "lifetime" ? LIFETIME : { from: span.from, to: span.to }), donor } }),
  // What `donor` gives through `through` (an organization, a trust, a DAF): the same figure from either side.
  "gives-through": (donor, through) => ({ key: "gives-through", params: { donor, through } }),
  // Gifts waiting to go to QuickBooks, dated on or after `since`: the Pending list, and the line that says a send stopped.
  "qbo-pending": since => ({ key: "qbo-pending", params: { since } }),
};

module.exports = { SOURCES, gifts: SOURCES.gifts, volunteerHours: SOURCES["volunteer-hours"], givesThrough: SOURCES["gives-through"], qboPending: SOURCES["qbo-pending"], LIFETIME };
