import { T } from "../shared";

// Billing status badge styling, keyed by orgs.subscription_status.
// "cancelled" (2 l's) is included alongside "canceled" (1 l) because old
// rows may have been written with either spelling (see server.js).
export const BILLING_STATUS_META = {
  active:        { label:"Active",        bg:T.greenDk, color:T.onFill, border:T.greenDk },
  trialing:      { label:"Trialing",      bg:T.white, color:T.ink, border:T.ink3 },
  past_due:      { label:"Past Due",      bg:T.gold500, color:T.onBrass, border:T.gold500 },
  trial_expired: { label:"Trial Expired", bg:T.gold500, color:T.onBrass, border:T.gold500 },
  canceled:      { label:"Canceled",      bg:T.white, color:T.ink, border:T.ink3 },
  cancelled:     { label:"Canceled",      bg:T.white, color:T.ink, border:T.ink3 },
};

// SETTINGS-1 — THE ONE LIST. Every setting is here once, in one group. The rail, the search and the phone's
// list all read it (SettingsShell.jsx), and so does the pop-up menu; nothing else names where a setting lives.
//
//   id     what ?section= says. The ids of before SETTINGS-1 keep working (SECTION_ALIAS below).
//   line   the one plain sentence under the page's title
//   tabs   the page's tabs, in order; ?subtab= names one
//   has    the controls inside, by the name on the screen, so search finds a switch as well as a page.
//          `k` is other words a person types, `v` the value Settings may already hold (settingsValues),
//          `admin` a control only an admin is shown.
//   adminOnly / viewerHidden / portalTierOnly   who has it. The server refuses on its own; this only decides
//          what is listed. A setting somebody can't open is not in the rail, the search or the phone's list.
export const SETTINGS_GROUPS=[
  {id:"you",label:"You",items:[
    {id:"preferences",label:"Your preferences",line:"These only change Steward for you.",k:"my settings me personal account",tabs:[
      // FIX-57 — how each person signs what is drafted for them.
      {id:"profile",label:"Profile",row:"My profile",k:"name photo account",has:[{n:"Name as signed",k:"signature"},{n:"Title"},{n:"Phone"},{n:"Signature on printed letters",k:"sign"}]},
      // STAFF-MAIL-1 — the morning email (what is in it, when) and every other staff email, each off until the person turns it on.
      {id:"myemail",label:"Morning email",row:"Your email",k:"daily digest brief",v:"mail",has:[{n:"Send me the weekly email",k:"monday digest"},{n:"Your daily email",k:"morning hour time",v:"mail"}]},
      // FIX-77 item 4 — what rings each person's bell. In the app only.
      {id:"notifications",label:"Notifications",k:"bell alerts",has:[{n:"In the bell",k:"big gifts refunds declined cards imports"}]},
      // APPEAR-1 — how Steward looks for this person.
      {id:"appearance",label:"Appearance",k:"dark mode light theme night colors",v:"look",has:[{n:"Text size",k:"bigger smaller font",v:"text"},{n:"Reduce motion",k:"animation",v:"motion"},{n:"Dark mode for email previews",k:"inbox"},{n:"Ask Steward button",k:"microphone corner"}]},
      {id:"yourmenu",label:"Your menu",k:"customize sidebar rail hide reorder",crmOnly:true},
      // SEC-1 — this person's own part: two-factor, sessions, the password.
      {id:"signin",label:"Sign-in",k:"security log in login sign out",has:[{n:"Two-factor sign-in",k:"2fa code authenticator mfa recovery"},{n:"Where you're signed in",k:"sessions browsers devices"},{n:"Change your password"}]},
    ]},
  ]},
  {id:"your-organization",label:"Your organization",items:[
    {id:"org",label:"Organization",line:"Your organization's name, its time zone, its people, and what the board sees.",k:"nonprofit charity",has:[{n:"Organization name",k:"rename",v:"org"},{n:"Time Zone",k:"timezone clock"},{n:"Getting set up",k:"onboarding"},{n:"Staff and board",k:"directors members"},{n:"Who gets the board pack",k:"report email"},{n:"Show other income on the board dashboard",k:"earned income store tickets",admin:true}]},
    // BUILD-86 Part B — the five questions, reachable forever after the first run.
    {id:"words",label:"Your words",line:"What you call things, and how a thank-you sounds coming from you.",k:"vocabulary language donors supporters",has:[{n:"When does your year start?",k:"fiscal year"},{n:"What is your one big event or season?"},{n:"Kinds of touch",k:"call visit meeting"},{n:"Your voice, for the thank-yous Steward drafts",k:"greeting sign-off tone samples",admin:true}]},
    {id:"customization",label:"Custom fields",line:"Facts you keep about people and gifts, and what a gift pays for.",k:"customization extra data",has:[{n:"Donor fields",v:"donorFields"},{n:"Gift fields",v:"giftFields"},{n:"Impact Metrics",k:"outcome meals milestone"}]},
    // NAV-1 (menu): the org's sidebar, and the Major Gifts tabs it shows. Admins.
    {id:"menu",label:"Menu for everyone",line:"What your whole team sees on the main menu.",k:"sidebar rail navigation",adminOnly:true},
    {id:"majorgifts",label:"Major gifts",line:"Which parts of Major Gifts your organization uses.",k:"top 100 portfolios plans pipeline",adminOnly:true},
  ]},
  {id:"brand-and-mail",label:"Brand and mail",items:[
    // COMMS-2 — the signer, colors, logo, photos, address and tax words every letter, email and receipt reads.
    {id:"brandkit",label:"Brand kit",line:"How your organization looks and signs, on every letter, email and page.",k:"branding style",tabs:[
      {id:"signs",label:"Who signs",k:"signature signer thank-you letters receipts",v:"signer",has:[{n:"Signature block",k:"signer",v:"signer"}]},
      {id:"logo",label:"Logo and colors",k:"image upload",has:[{n:"Logo",k:"image upload picture"},{n:"Accent color"},{n:"Main color"},{n:"Second color"}]},
      {id:"photos",label:"Photos",k:"pictures images media library videos"},
      {id:"address",label:"Address and tax words",has:[{n:"Your address",k:"mailing footer"},{n:"Questions email",k:"contact reply giving page footer"},{n:"Tax language",k:"receipt deductible ein"},{n:"Year-end statements include \"Your year with us\"",k:"volunteer hours"}]},
    ]},
    {id:"sending",label:"Sending address",line:"The address your email comes from, and the one that logs what you send.",k:"account email domain from",has:[{n:"Send from your own address",k:"domain dns from",admin:true},{n:"Logging email by BCC",k:"log outlook gmail"}]},
    // SEND-GATE-2 — which emails Steward sends on its own, and what is going out.
    {id:"automatic",label:"Automatic email",line:"The emails Steward sends on its own. Each one is off until an admin turns it on.",k:"auto send",has:[{n:"Gift receipts",k:"thank you"},{n:"Year-end tax statements",k:"receipt"},{n:"Thank-you when a card works again"},{n:"Card failed",k:"declined dunning"},{n:"Card expiring"},{n:"Monthly gift changed",k:"recurring"},{n:"Pledge reminders"},{n:"Event tickets and confirmations"},{n:"Waitlist offers"},{n:"Auction sign-in links"},{n:"Fundraiser page links",k:"peer-to-peer"},{n:"Journey and sequence steps"},{n:"Campaign emails"},{n:"An admin approves campaign emails first",k:"approval staff send"}]},
    {id:"going-out",label:"Going out",line:"What is planned to leave in the next seven days, and what already went.",k:"scheduled queue outbox pause reply"},
    // THREAD-2b 3 — a rule the organization keeps, not a thing done to one donor. Fundraising links to it.
    {id:"journeys",label:"Journeys",line:"How you look after somebody, written down once.",k:"steps sequence stewardship"},
  ]},
  {id:"giving-and-money",label:"Giving and money",items:[
    {id:"giving",label:"Giving pages",line:"Your donation pages, and the rules every gift on them follows.",k:"donate form online",has:[{n:"Let Donors Cover Processing Costs",k:"fees"},{n:"Giving levels",k:"major mid cut point"},{n:"Gifts that look too big",k:"check amount typo"},{n:"How Donors Can Pay, And What It Costs",k:"card bank rate processing"},{n:"Employers Who Match Gifts",k:"matching"},{n:"Memberships",k:"levels dues"}]},
    {id:"receipts",label:"Tax receipts",line:"When a receipt goes out, what it says, and the year-end statement.",k:"receipt letter",has:[{n:"Legal name"},{n:"EIN",k:"tax id"},{n:"Receipt address"},{n:"Year-End Giving Statements",k:"annual tax letter"},{n:"Issued receipts",k:"void reissue"}]},
    // BUILD-95 §4, FIX-13 Part 5 — ONE PAGE FOR EVERY OUTSIDE CONNECTION. The old ids are aliases, so every saved
    // link, nav intent and ?sub= URL still lands, on the right card when it names one.
    {id:"connections",label:"Connections",line:"The bank, the inbox and the other places your gifts come from.",k:"integrations sources",viewerHidden:true,has:[{n:"Stripe",k:"payments card processor"},{n:"Gmail and Outlook",k:"inbox email calendar"},{n:"QuickBooks",k:"accounting books"},{n:"PayPal, Zeffy, Givebutter and Square",k:"giving sources"},{n:"Mailchimp",k:"email tool constant contact"},{n:"API keys",k:"zapier developer"}]},
    // 2026-09-10 — a pointer to the Donor Portal tab, for an org whose plan is that tab.
    {id:"portal",label:"Donor portal",line:"Where donors see their own giving.",portalTierOnly:true},
  ]},
  {id:"team-and-safety",label:"Team and safety",items:[
    {id:"team",label:"Team",line:"Who can sign in, and what each person can do.",k:"users people roles",v:"team",viewerHidden:true,has:[{n:"Invite Staff",k:"add user",admin:true},{n:"Viewers can export",admin:true},{n:"Everyone on the team can see Wealth Scores",admin:true},{n:"What each role can do",k:"permissions"}]},
    {id:"security",label:"Security",line:"The sign-in rules for your whole team.",k:"safety",has:[{n:"Require two-factor for everyone on the team",k:"2fa mfa",admin:true},{n:"Require two-factor for admins",k:"2fa mfa",admin:true},{n:"Sign people out after a quiet spell",k:"idle timeout activity",admin:true},{n:"Let staff export more than 1,000 people at once",admin:true},{n:"Steward support access",k:"help",admin:true}]},
    // CLIENT-SAFE-1 — "We serve clients whose details are private".
    {id:"privacy",label:"Privacy",line:"Whose details stay private, and how your data is handled.",k:"clients confidential erase",has:[{n:"Mark people as clients"},{n:"Data processing agreement",k:"dpa contract"},{n:"Erased at a person's request"}]},
    // AGENT-5 — Atlas's rules, in plain words, and its pause switch.
    {id:"atlas",label:"Atlas",line:"What Atlas may do for you, and the switch that pauses it.",k:"agent ai assistant helper"},
    // FIX-11 Part 1 — EVERY CHANGE ANYONE MADE. The route enforces it again.
    {id:"audit",label:"Audit log",line:"Every change anyone made, and when.",k:"history who changed",adminOnly:true,said:"the audit log"},
  ]},
  {id:"your-data",label:"Your data",items:[
    // BUILD-87 Part 1 — every import run, with its receipt and Undo.
    {id:"imports",label:"Imports",line:"Every file you have brought in, each with its receipt.",k:"spreadsheet csv upload migrate",has:[{n:"Bring in a spreadsheet",k:"file"},{n:"Saved mappings"},{n:"Add photos"}]},
    {id:"data",label:"Export",line:"Your data is yours. Take a copy whenever you like.",k:"your data download csv backup",has:[{n:"Export all data (CSV)",k:"download",admin:true},{n:"Reading and drafting",k:"ai anthropic openai switch",v:"ai"},{n:"Change of address (NCOA)"},{n:"Demo Data",k:"sample"}]},
    // FLOWS-4 (W-1107-Finance-35): the people you deleted, with Restore and Empty trash. Settings adds the count to the label.
    {id:"trash",label:"Trash",line:"People you deleted. Bring them back, or empty it.",k:"deleted restore bin recover",v:"trash",adminOnly:true,said:"the trash"},
  ]},
  {id:"plan",label:"Plan",items:[
    // HONEST-2 item 3 — the plan, its price, the next charge, the card and the invoices. ACCESS-4: admins only.
    {id:"billing",label:"Billing",line:"Your plan, the next charge and your invoices.",k:"plan price card invoice subscription cancel",v:"plan",viewerHidden:true,adminOnly:true,said:"billing"},
  ]},
];

// Every setting, flat, in the list's order.
export const SETTINGS_TABS=SETTINGS_GROUPS.flatMap(g=>g.items);
export const DEFAULT_SECTION="preferences";

// AN OLD ID OPENS THE PAGE AND TAB THAT TOOK IT OVER, and the card it implies when the caller did not name one.
// These are in people's inboxes and bookmarks: a line here is never removed.
export const SECTION_ALIAS={
  integrations:{section:"connections"},
  sources:{section:"connections",focus:"giving"},
  profile:{section:"preferences",tab:"profile"},
  myemail:{section:"preferences",tab:"myemail"},
  notifications:{section:"preferences",tab:"notifications"},
  appearance:{section:"preferences",tab:"appearance"},
  "giving-levels":{section:"giving"},                    // Audience's "Change the levels"
  account:{section:"sending",focusTo:{voice:"words"}},   // FIX-55: ?section=account&focus=voice is Your voice, on Your words
  organization:{section:"org"},                          // shared/pagePrePublish.js has always said this
  agent:{section:"atlas"},
};

// Where an address lands: { section, tab, focus }. A word that names nothing is null, and the caller opens the default.
export function landing(section,tab,focus){
  if(!section)return null;
  const a=Object.prototype.hasOwnProperty.call(SECTION_ALIAS,section)?SECTION_ALIAS[section]:null;
  const f=focus||(a&&a.focus)||null;
  const id=a?(a.focusTo&&a.focusTo[f])||a.section:section;
  const it=SETTINGS_TABS.find(t=>t.id===id);
  if(!it)return null;
  const want=(a&&a.tab)||tab;
  return {section:id,tab:it.tabs?(it.tabs.find(t=>t.id===want)||it.tabs[0]).id:null,focus:f};
}

// Who has a setting, a tab or a control. `who` is { isAdmin, viewer, portalTier }.
export const canOpen=(t,who)=>(!t.portalTierOnly||who.portalTier)&&(!t.crmOnly||!who.portalTier)&&(!t.adminOnly||who.isAdmin)&&(!t.viewerHidden||!who.viewer);
// The list this person has. A group with nothing in it is not drawn.
export const groupsFor=who=>SETTINGS_GROUPS.map(g=>({...g,items:g.items.filter(t=>canOpen(t,who)).map(t=>t.tabs?{...t,tabs:t.tabs.filter(x=>canOpen(x,who))}:t)})).filter(g=>g.items.length>0);

// "Team, billing and the audit log": what this person doesn't have, for the phone list's last line.
export function heldBack(who){
  const names=SETTINGS_TABS.filter(t=>!t.portalTierOnly&&!canOpen(t,who)).map(t=>t.said||t.label.toLowerCase());
  if(!names.length)return "";
  const s=names.length===1?names[0]:names.slice(0,-1).join(", ")+" and "+names[names.length-1];
  return s[0].toUpperCase()+s.slice(1)+(who.viewer?(names.length===1?" isn't":" aren't")+" open to you.":(names.length===1?" is":" are")+" for admins.");
}

// SEARCH: every word typed must start a word of the setting's name, its line or the extra words. One row per
// setting or control, with where it lives; the control's own page is named when it has one.
const wordsOf=s=>String(s||"").toLowerCase().replace(/[’']/g,"").split(/[^a-z0-9]+/).filter(Boolean);
export function searchSettings(groups,typed,isAdmin){
  const want=wordsOf(typed);
  if(!want.length)return [];
  const hit=(...text)=>{const have=text.flatMap(wordsOf);return want.every(w=>have.some(h=>h.startsWith(w)));};
  const out=[];
  for(const g of groups)for(const t of g.items){
    if(hit(t.label,t.k,t.line))out.push({name:t.label,line:t.line,v:t.v,where:[g.label],section:t.id,tab:null});
    for(const p of t.tabs||[t]){
      const at=p===t?{where:[t.label],tab:null}:{where:[t.label,p.label],tab:p.id};
      if(p!==t&&hit(p.label,p.k))out.push({name:p.label,v:p.v,where:[t.label],section:t.id,tab:p.id});
      for(const c of p.has||[])if((!c.admin||isAdmin)&&hit(c.n,c.k)&&c.n!==p.label)out.push({name:c.n,v:c.v,section:t.id,...at});
    }
  }
  return out;
}

// The pop-up menu's row for it (SettingsMenu.jsx); what is beside it is read from her own settings.
export const MORNING_ROW="Your morning email";
