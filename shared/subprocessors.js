// shared/subprocessors.js — TRUST-2 Part 3. EVERY THIRD PARTY THAT RECEIVES
// CUSTOMER DATA, built from the code and the deployment's variable names, not
// from memory (see the build report for the call sites and env vars behind
// each row). FIX-177: THIS IS THE ONLY LIST. /subprocessors, the privacy policy
// and the DPA all print it in its own words, and the Terms point to it, so no two
// pages can disagree. tests/landing2-marketing.test.js fails when the code names
// an outside address that belongs to nobody here.
//
// Regions are NOT listed: none is stated in the code, and a region on this
// page has to be one we have confirmed with the provider.
//
// `when`: "always" is used for every organisation; "connected" only when an
// organisation connects that service; "configured" only when Steward has
// turned the feature on for the deployment; "used" only when somebody uses that
// feature; "unless_off" from the first day until an admin turns AI off.
//
// Pure data. Change it in the same commit as the code that adds or removes a
// third party.
export const SUBPROCESSORS = [
  { name: "Supabase", what: "Every record in Steward: donors, gifts, notes, users and settings.", why: "The managed Postgres database Steward runs on.", when: "always" },
  { name: "Railway", what: "Everything Steward processes while it runs, application logs, and uploaded files (photos, check images, logos, grant documents) in its storage bucket.", why: "Hosts the Steward application and its file storage.", when: "always" },
  { name: "Vercel", what: "Page requests to the Steward website and app, including page addresses, and anonymous page-speed and visit measurements.", why: "Hosts the website and the app's pages.", when: "always" },
  { name: "Resend", what: "Recipient addresses, subjects and the body of every email Steward sends (receipts include the donor's name, the amount and the date), and email sent to your BCC logging address.", why: "Sends and receives email.", when: "always" },
  { name: "Sentry", what: "Error reports from the app, which can include the page and request details at the moment something failed.", why: "Tells us when something breaks so we can fix it.", when: "always" },
  { name: "PostHog", what: "Which pages and buttons staff use in the app and visitors use on our website, with the staff member's name and role and the organization's name, and recordings of app sessions with every word on screen and everything typed hidden. Never donors' giving or portal pages, and no donor names, emails or gift amounts.", why: "Shows us where Steward is hard to use.", when: "always" },
  { name: "Stripe", what: "Donor name, email and card for online gifts and monthly plans, and your organization's billing details.", why: "Takes payments, through your own connected Stripe account, and bills your Steward subscription.", when: "connected" },
  { name: "Anthropic", what: "What a drafting, reading or answering feature needs: for example what you ask, a donor's record rows for a brief or a draft, the grant library pieces chosen for a grant section, gift numbers, a photo of a check, a PDF or picture a donor emails to a connected mailbox, the text of new email when privacy mode is on, or the transcript of a voice memo with the donor's name.", why: "Drafting, reading checks, answering questions and analysis. Nothing is sent once your organization turns AI off in Settings.", when: "unless_off" },
  { name: "OpenAI", what: "The audio of a voice memo a staff member records about a donor, and nothing else: no donor name, no organization name. It sends back the transcript.", why: "Turns a voice memo into text. Nothing is sent once your organization turns AI off in Settings.", when: "configured" },
  { name: "Google", what: "Steward reads messages and calendar events involving people already in your Steward from a staff member's own Gmail and Google Calendar. It sends Google the email addresses it searches for, the meetings a staff member books from a profile and, if they turn it on, their own dated steps and deadlines.", why: "Logs email and meetings onto the donor record.", when: "connected" },
  { name: "Microsoft", what: "The same as Google, for Outlook and Microsoft 365.", why: "Logs email and meetings onto the donor record.", when: "connected" },
  { name: "Mailchimp, Constant Contact", what: "Donor email addresses, first and last names and tags you choose to sync, and the opens, clicks and unsubscribes they send back.", why: "Keeps your mailing list and your donor record in step.", when: "connected" },
  { name: "QuickBooks Online, Xero", what: "Deposit lines with amounts and funds. Donor names only if you turn that on (it is off by default).", why: "Posts deposits to your books.", when: "connected" },
  { name: "Zapier, and any other address you give Steward", what: "The updates you choose to send there: gifts, refunds, new and changed people, failed monthly gifts, volunteer sign-ups and event registrations.", why: "Passes them on to the tools you choose.", when: "connected" },
  { name: "PayPal, Square, Zeffy, Givebutter", what: "Steward reads payer names, emails and amounts from these and sends them nothing but the connection's credentials.", why: "Brings gifts taken elsewhere onto the record.", when: "connected" },
  { name: "Geocodio", what: "Donor street addresses.", why: "Places donors on the map.", when: "configured" },
  { name: "OpenStreetMap", what: "The map tiles your browser asks for when you open the donor map, which reveals the area being viewed.", why: "Draws the donor map.", when: "always" },
  { name: "Apple, Google, Mozilla and Microsoft, for alerts", what: "The phone and computer alerts a staff member turns on. Each alert is encrypted, so they can't read it.", why: "Deliver the alerts to the device.", when: "used" },
  { name: "YouTube and Vimeo", what: "A visitor's network address, when an organization puts a video on its own page or in an email.", why: "Play the video.", when: "used" },
  { name: "Calendly", what: "The name and email you type when you book a call with us, the time you pick, and anything you add on Calendly's own page.", why: "Books the call.", when: "used" },
  // CLOSE-1, BILL-1 · Steward's own sales list (server/billing/hubspot*.js), never a customer's donors.
  { name: "HubSpot", what: "Your organization's name, the email address of the person who signs up, and the plan, price and date of your order. Never your donors' information.", why: "Keeps track of our own sales.", when: "configured" },
  { name: "Google Fonts", what: "The visitor's network address when a page loads its typefaces.", why: "Serves the typefaces Steward's pages use.", when: "always" },
];

export const WHEN_WORDS = {
  always: "Used for every organization",
  connected: "Only if your organization connects it",
  configured: "Only when the feature is switched on",
  used: "Only when somebody uses that feature",
  unless_off: "Used until your organization turns AI off",
};

// PROSPECT-1 · no company to name: Steward never sends the file. Printed under the list.
export const SCREENING_NOTE = "If a staff member buys wealth screening, they choose the provider and send the file themselves.";

export default { SUBPROCESSORS, WHEN_WORDS, SCREENING_NOTE };
