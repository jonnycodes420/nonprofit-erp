# CLOSE-1 · what needs Jonathan

1. In HubSpot: Settings → Integrations → Private apps → create one with scopes `crm.objects.deals.read`, `crm.objects.deals.write`, `crm.schemas.deals.read`, `crm.schemas.deals.write` (to make the seven `steward_*` deal properties) and, optionally, `crm.objects.owners.read` (so /ops names the deal owner). Put its token on Railway as `HUBSPOT_PRIVATE_APP_TOKEN` on the **worker** and **web** services, staging first. Never paste it in a tab.
2. If /ops says HubSpot has no stage named "Send close link" after the first read, add that stage to the deals pipeline in HubSpot (the build tries to add it, and some plans refuse).
3. In the Stripe dashboard (platform billing account), add `checkout.session.expired` to the events the `/billing/webhook` endpoint receives, staging's test endpoint first. Without it an expired link still reaches its deal, about a day later, through the sync's own check.
