// shared/billing/invoiceFooter.js · PAYCHECK-1 item 3. THE CHECK LINE ON EVERY INVOICE STEWARD'S BILLING MAKES.
//
// Steward never creates an invoice by hand: Stripe makes each one from a subscription. The footer lives on the Stripe
// CUSTOMER (invoice_settings.footer), which Stripe prints on that customer's invoice email, hosted page and PDF.
// A new customer is created with it (withFooter). One made before this build, or by Stripe's own Checkout, gets it
// from ensure(), at the seven-day reminder (before its first invoice) and whenever a Checkout or a payment completes.
// It is a field on one customer, never a Stripe account setting. Platform billing only (billingStripe), never Connect.
import { CHECK_LINE } from "./payByCheck.js";

export const withFooter = params => ({ ...params, invoice_settings: { ...(params.invoice_settings || {}), footer: CHECK_LINE } });

// Best effort: a footer never stops a payment, a signature or a webhook. True when Stripe took it.
export async function ensure(stripe, customer) {
  const id = typeof customer === "string" ? customer : customer && customer.id;
  if (!stripe || !id) return false;
  try { await stripe.customers.update(id, { invoice_settings: { footer: CHECK_LINE } }); return true; }
  catch (e) { console.error(`[billing] the check line was not put on ${id}'s invoices:`, e.message); return false; }
}
