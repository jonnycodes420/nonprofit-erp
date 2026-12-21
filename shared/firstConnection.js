// shared/firstConnection.js · FIX-74 item 5. A FIRST CONNECTION GETS ITS MOMENT, ONCE.
//
// The words a staff toast says when an organization connects a tool for the first time, led by what
// is now possible, and the quieter words for a reconnect. Whether it is the first time is never decided
// here or in a browser: it is a stored fact per org and tool (connection_firsts, server/connections/
// firstConnection.js). Pure: no DB, no clock, no JSX. Read by the server (the answer carries the words)
// and the app (the toast).

// The tools that get a moment. `tool` is the stored key; an OAuth provider or a giving source names it
// through toolOf below.
export const FIRST_TOOLS = {
  stripe: { label: "Stripe", now: "Your giving pages can take gifts now.", again: "Nothing changed on your pages." },
  quickbooks: { label: "QuickBooks", now: "Your gifts can post to your books now.", again: "Your fund accounts are as you left them." },
  xero: { label: "Xero", now: "Your deposits can post to your books now.", again: "Your fund accounts are as you left them." },
  gmail: { label: "Gmail", now: "Your emails with donors show on their records now.", again: "Everything it read before is still here." },
  outlook: { label: "Outlook", now: "Your emails with donors show on their records now.", again: "Everything it read before is still here." },
  constantcontact: { label: "Constant Contact", now: "Your lists can stay in step with your donors now.", again: "Your lists are as you left them." },
  mailchimp: { label: "Mailchimp", now: "Your audience can stay in step with your donors now.", again: "Your audience is as you left it." },
  square: { label: "Square", now: "Gifts taken on Square come into Steward now.", again: "Everything it read before is still here." },
  paypal: { label: "PayPal", now: "Gifts made through PayPal come into Steward now.", again: "Everything it read before is still here." },
  zapier: { label: "Zapier", now: "Your Zaps can use your people and gifts now.", again: "Your Zaps are as you left them." },
};

// An OAuth provider key, a giving source provider or a vendor, to the stored tool key (or null: no moment).
const ALIASES = { intuit: "quickbooks", google: "gmail", microsoft: "outlook" };
export function toolOf(key) {
  const k = String(key || "").toLowerCase();
  const t = ALIASES[k] || k;
  return Object.prototype.hasOwnProperty.call(FIRST_TOOLS, t) ? t : null;
}

// The toast: { tool, first, title, line }. First leads with what is now possible.
export function momentWords(tool, first) {
  const w = FIRST_TOOLS[tool];
  if (!w) return null;
  return first
    ? { tool, first: true, title: `${w.label} is connected.`, line: w.now }
    : { tool, first: false, title: `${w.label} reconnected.`, line: w.again };
}
