// server/billing/hubspotApi.js · CLOSE-1. THE HUBSPOT CRM API, AS FEW CALLS AS THE CLOSE NEEDS.
//
// A private app token (HUBSPOT_PRIVATE_APP_TOKEN, Railway) and nothing else:
// no OAuth, no per-org connection. This is Steward's own sales pipeline, not a
// customer's. HUBSPOT_API_BASE is the stand-in seam (tests/close1-hubspot.test.js
// points it at a local fake); unset, it is HubSpot.
"use strict";

const token = () => String(process.env.HUBSPOT_PRIVATE_APP_TOKEN || "").trim();
const base = () => String(process.env.HUBSPOT_API_BASE || "https://api.hubapi.com").replace(/\/+$/, "");
const configured = () => !!token();

class HubspotError extends Error {
  constructor(status, message, body) { super(message); this.status = status; this.body = body; }
}

async function call(method, path, body) {
  if (!configured()) throw new HubspotError(0, "HUBSPOT_PRIVATE_APP_TOKEN is not set");
  const r = await fetch(base() + path, {
    method,
    headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const text = await r.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  if (!r.ok) throw new HubspotError(r.status, `HubSpot ${method} ${path.split("?")[0]} answered ${r.status}: ${(json && json.message) || text.slice(0, 200)}`, json);
  return json;
}

const get = path => call("GET", path);
const post = (path, body) => call("POST", path, body);
const patch = (path, body) => call("PATCH", path, body);

// Deals whose stage is one of `stageIds`. The filter is HubSpot's; the caller
// checks the stage again on every deal it is handed.
async function dealsInStages(stageIds, properties) {
  const out = [];
  let after;
  for (let page = 0; page < 50; page++) {
    const r = await post("/crm/v3/objects/deals/search", {
      filterGroups: [{ filters: [{ propertyName: "dealstage", operator: "IN", values: stageIds }] }],
      properties, limit: 100, ...(after ? { after } : {}),
    });
    out.push(...((r && r.results) || []));
    after = r && r.paging && r.paging.next && r.paging.next.after;
    if (!after) break;
  }
  return out;
}

// A note on a deal. 214 is HubSpot's own note-to-deal association type.
function noteOnDeal(dealId, body, at = new Date()) {
  return post("/crm/v3/objects/notes", {
    properties: { hs_timestamp: at.toISOString(), hs_note_body: body },
    associations: [{ to: { id: String(dealId) }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: 214 }] }],
  });
}

const updateDeal = (dealId, properties) => patch(`/crm/v3/objects/deals/${encodeURIComponent(dealId)}`, { properties });

module.exports = { configured, get, post, patch, dealsInStages, noteOnDeal, updateDeal, HubspotError };
