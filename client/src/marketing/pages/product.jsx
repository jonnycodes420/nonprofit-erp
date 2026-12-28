// LANDING-2 · the Platform menu: the platform overview, the three products,
// Connections, Onboarding, and the features index plus its one template.
import { useEffect, useState } from "react";
import { quietReason } from "../../../../shared/connectionWords.js";   // HONEST-5 item 2: the app's own silence words
import { API } from "../../api";
import { A, Hero, Block, Ui, uiOf, Cards, FaqS, Incl, Steps, FinalCta, Related, featureCard , AgentCrew } from "../lib";
import { FEAT, FEATURE_SLUGS, OPEN_API_HREF } from "../data/features";
import { GROUP_ORDER } from "../data/connections";   // HONEST-2 item 2: Settings' three groups
import { PILLAR, FEATURE_PILLAR } from "../data/messaging";

export function Platform() {
  return <>
    <Hero eyebrow="The Steward Platform" pillar={PILLAR[3]} crumbs={[["Platform"]]} h="One calm place for <b>the whole office.</b>"
      lede="Donors, gifts, events, volunteers, email and month end, on one record that watches itself. Steward tells you who needs you each morning, and every number opens to the people behind it."
      photo="team-pointing" proof={["No platform fee on gifts", "Your move done with you", "Month to month"]} />
    <section style={{ paddingTop: 0 }}><div className="wrap">
      <div className="eyebrow">How it fits together</div>
      <h2 className="mix h-l" style={{ marginTop: 22 }}>Keep. Raise. <b>Run.</b></h2>
      <Block tint="brass-tint" h="Keep the donors you have." p="Drift alerts measure each donor against their own rhythm. Journeys keep new donors close through their first year. Major gifts and memberships each get their own pipeline, with a person named on every next step."
        sh="Know who needs you." sp="Home shows the handful of people worth a call today, ranked by what is at stake, with the reason in plain words."
        ui={<Ui t="Going quiet" k="drift" rows={[["MC", "Margaret Chen", "Gives $15,000 each August · <em>no gift yet</em>", "Call"], ["WF", "Walter Fairbanks", "Monthly $250 · <em>card failed twice</em>", "Fix card"], ["RT", "Rosalind Thackeray", "<em>14 months since a visit</em>", "Book visit"]]} />} />
      <Block flip tint="cream-2" h="Raise more from the same people." p="Giving pages on your brand, events with tickets and seating, peer-to-peer teams and grants, all feeding the same donor record. Gifts land in your own Stripe account."
        sh="No platform fee." sp="Your processor charges its normal card fee. Steward takes nothing from any gift."
        ui={<Ui t="Spring Gala" k="events" tots={[["Tickets sold", "of 220", "204"], ["Sponsors", "8 tables", "$42,500"], ["Raised tonight", "paddle raise", "$18,350", 1], ["Guests not yet thanked", "next step", "31"]]} />} />
      <Block tint="cream" h="Run the office without the spreadsheets." p="Receipts and year-end statements in a batch. A monthly gift file for your bookkeeper that foots to the cent. Volunteers, shifts and hours on the same record as giving. An audit log for everything."
        sh="Every number opens." sp="Click any total on any screen and see the gifts behind it. The board gets numbers you can defend."
        ui={<Ui t="Month end · September" k="finance" tots={[["Gifts recorded", "all sources", "412"], ["Stripe payouts", "matched", "$31,204.55", 1], ["Fees", "card processing", "$912.10"], ["Bookkeeper file", "ready", "Download"]]} />} />
    </div></section>
    <Cards eb="Explore the platform" h="Three products, <b>one record.</b>" list={[["/crm", "Steward CRM", "The donor record, drift, journeys, major gifts, forms, events and reports.", "people"], ["/volunteer", "Steward Volunteer", "Shifts, waitlists, kiosk check-in, waivers and hours.", "hand"], ["/agent", "Steward Agent", "Tell it what happened. It does the work, after your yes.", "spark"], ["/connections", "Connections", "Keep your giving tools. Steward watches every one.", "link"], ["/move", "Moving to Steward", "About a day of your time, matched to the cent.", "import"], ["/onboarding", "Onboarding and support", "A named person for the move and the first month.", "check"]]} />
    <FinalCta />
  </>;
}

export function Crm() {
  return <>
    <Hero eyebrow="Steward CRM" crumbs={[["Platform", "/platform"], ["Steward CRM"]]} h={PILLAR[1].h}
      lede={PILLAR[1].p}
      photo="phone-laughing" proof={["Move in about a day", "No platform fee", "Your whole team included"]} />
    <section style={{ paddingTop: 0 }}><div className="wrap">
      <Block tint="brass-tint" h="The donor record, finally complete." p="Gifts, pledges, recurring plans, soft credits, households, emails, events, volunteer hours and notes on one page. The right rail shows lifetime giving, the last gift and the next step at a glance."
        sh="Households and soft credits." sp="Couples give together and get thanked together. Donor-advised funds and peer-to-peer credit the person who made it happen."
        ui={<Ui t="Margaret Chen" k="people" rows={[["$", "Lifetime giving", "Since 2017 · 9 years in a row", "$61,200", "c"], ["✉", "Last email", "Thursday · replied in 2 hours", "Open"], ["→", "Next step", "Coffee on Tuesday · Dana", "Brief"]]} />} />
      <Block flip tint="cream-2" h="Drift you can act on." p="Each donor is measured against their own rhythm, not a generic rule. A monthly card that failed, an annual donor past their month, a major donor with no visit in a year. Ranked by what is at stake."
        sh="Journeys that run on time." sp="A first year of thank-yous, updates, visits and asks on a schedule, with a person named on every step and staff doing the sending."
        ui={<Ui t="Drift this week" k="drift" rows={[["WF", "Walter Fairbanks", "Monthly $250 · <em>card failed twice</em>", "Fix card"], ["HC", "Hope Community Church", "Quarterly $992 · <em>missed June</em>", "Write"], ["JL", "Joan Laramie", "Annual $1,200 · <em>3 weeks past her month</em>", "Call"]]} />} />
      <Block tint="cream" h="Reports where every number opens." p="Retention, LYBUNT and SYBUNT, gifts by fund and source, campaign progress and board summaries. Click any figure and see the gifts behind it."
        sh="No mystery math." sp="If a number is on the screen, you can explain it to your treasurer in one click."
        ui={<Ui t="Retention · this year" k="reports" tots={[["Donors last year", "2025", "1,184"], ["Gave again", "so far", "702"], ["Retention", "to date", "59.3%", 1], ["LYBUNT", "worth a call", "482"]]} />} />
    </div></section>
    <Cards eb="Everything in Steward CRM" h="Everything in <b>Steward CRM.</b>" list={["drift", "journeys", "major-gifts", "forms", "events", "p2p", "grants", "memberships", "reports", "receipts", "import", "audit"].map(featureCard)} />
    <FaqS items={[["Do we pay for each person on our team?", "No. Everyone on your team can sign in, at no extra cost."], ["Can we keep our current giving tools?", "Yes. Steward connects to the giving tools you already use. Our own giving pages are included if you want them."], ["How long does it take to move in?", "About a day of your time for most organizations. We do the move with you and every total is checked to the cent."]]} />
    <FinalCta />
  </>;
}

export function Volunteer() {
  return <>
    <Hero eyebrow="Steward Volunteer" crumbs={[["Platform", "/platform"], ["Steward Volunteer"]]} h={PILLAR[3].h}
      lede="Right now your people are scattered: donors in a spreadsheet, volunteers in another app, gala guests on a clipboard. But they're not separate people. Steward keeps one story per person, every gift, every hour, every conversation, so a volunteer who gives and a donor who serves are thanked for both."
      photo="aprons-produce" proof={["Kiosk and phone check-in", "Waivers on file", "Part of Steward"]} />
    <section style={{ paddingTop: 0 }}><div className="wrap">
      <Block tint="cream-2" h="Shifts that fill themselves." p="Post shifts with roles and capacity, open a waitlist when a shift fills, and let groups sign up together. Volunteers pick their own shifts from a simple page."
        ui={<Ui t="Saturday pantry" k="events" rows={[["AM", "Morning sort", "8 of 10 filled", "2 open"], ["PM", "Distribution", "12 of 12 filled", "Waitlist 3", "c"], ["GR", "Grace Church youth", "Group of 9", "Confirmed", "c"]]} />} />
      <Block flip tint="brass-tint" h="Check in from a tablet or a phone." p="Set a tablet by the door as a kiosk, or let volunteers check in from their own phones. Hours are counted automatically from check-in to check-out."
        sh="Waivers and background checks." sp="Signed waivers are stored on the person, and background-check dates are tracked so you know who is due."
        ui={<Ui t="Kiosk · today" k="hand" tots={[["Checked in", "this morning", "14"], ["Hours this month", "all programs", "612.5", 1], ["Waivers missing", "before next shift", "2"], ["Checks due", "within 30 days", "3"]]} />} />
      <Block tint="cream" h="Volunteers who give, givers who serve." p="One person, one record. A volunteer who gives shows up in your donor lists. A donor who serves gets thanked for both. Volunteer hours appear on the profile beside gifts." photo="high-five-checkin" />
    </div></section>
    <Incl h="Everything Steward Volunteer <b>does today.</b>" list={["Shifts with roles and capacity", "Waitlists when a shift fills", "Group sign-ups", "Kiosk check-in on a tablet", "Check-in from a phone", "Hours counted automatically", "Signed waivers on the person", "Background-check dates tracked", "Hours reports for grants", "Coordinator logins with their own access", "Volunteer and giving on one record", "Thank-you lists by hours served"]} />
    <FaqS items={[["Is Steward Volunteer a separate subscription?", "No. It is included on every Steward plan."], ["Can a volunteer coordinator log in without seeing donor giving?", "Yes. Coordinators get their own sign-in that is scoped to volunteers."], ["Does Steward run background checks?", "Not today. Steward tracks the dates of checks you run with your existing provider so you know who is due."]]} />
    <FinalCta />
  </>;
}


export function Agent() {
  return <>
    <Hero eyebrow="Steward Agent" crumbs={[["Platform", "/platform"], ["Steward Agent"]]} h={PILLAR[2].h}
      lede="Every nonprofit leader has the same nightmare: software that says the wrong thing to the right donor. So we built the opposite. Steward remembers everything and assumes nothing. Tell it what happened and it shows you the plan, and it never sends, publishes or acts without your yes."
      photo="laptop-coffee" proof={["Small steps at once, with Undo", "Every action can be undone", "Never sends on its own"]} />
    <section style={{ paddingTop: 0 }}><div className="wrap">
      <Block tint="brass-tint" h="A plan you can read before anything happens." p={"Type \"Ada just became a volunteer and wants to do 15 hours a week\" and the Agent shows one short plan. Say yes and Ada is on the Volunteers page with 15 hours a week, on the record she already had. Each step says Done only once Steward has looked and found it there."}
        ui={<Ui t="Agent · plan" k="spark" rows={[["1", "Make Ada a volunteer, 15 hours a week", "Same record · in the Volunteers group", "Done", "c"], ["2", "Draft a welcome to Ada", "In your voice, for you to send", "Review"]]} />} />
      <Block flip tint="cream" h="The work, not a note about the work." p={"People: a new email, phone or address, an owner, a stage, a group, a household. Conversations: a call, meeting or email logged with its date, and the next step set. Volunteers: the volunteer record, a shift, hours given. Journeys started or stopped, a name on a free event's guest list, a gift marked thanked, a duplicate proposed for you to merge. A gift you tell it about becomes one card you record with one click. What it cannot do, the plan says in one sentence at the top."}
        ui={<Ui t="Agent · what it did" k="spark" rows={[["1", "Logged a call with Margaret", "Today · last contact updated", "Done", "c"], ["2", "Set her next step: meet in November", "Due Nov 3", "Done", "c"], ["3", "Gift from the Sunrise Foundation", "$5,000 · waiting for you to record", "Review"]]} />} />
      <Block flip tint="cream-2" h="Every action recorded, every action reversible." p="Whatever the Agent does is in the audit log with who approved it. Changed your mind? Undo it from the same screen." photo="team-pointing-wide" />
    </div></section>
    <AgentCrew />
    <FaqS items={[["Will the Agent email our donors?", "Never on its own. It drafts. Your staff review and send."], ["Can it move money or change a gift?", "No. It prepares a gift you tell it about as one card, and you record it. It never records, changes or refunds a gift itself."], ["What if it cannot do part of what I asked?", "The plan says so in one sentence at the top. It never leaves a note or a tag in place of the thing you asked for."], ["Is the Agent included?", "Yes. It comes with Steward."]]} />
    <FinalCta />
  </>;
}

// HONEST-2 item 2: the list comes from GET /public/connections (server/connections/publicList.js),
// built from the registries Settings reads, so a tool is "Connects" here only where it is in the app.
function ConnectionGroups() {
  const [d, setD] = useState(null);
  useEffect(() => { fetch(API + "/public/connections").then(r => r.json()).then(setD).catch(() => setD({ groups: {}, words: {} })); }, []);
  if (!d) return <p className="lede" style={{ marginTop: 18 }}>Reading what connects today…</p>;
  return GROUP_ORDER.filter(k => (d.groups[k] || []).length).map(k => (
    <div key={k} data-group={k} style={{ marginTop: 28 }}>
      <h3 className="h-s">{d.words[k].title}</h3>
      <p style={{ marginTop: 6 }}>{d.words[k].sentence}</p>
      <div className="conn">
        {d.groups[k].map(c => <div className="cn" key={c.key} id={c.key === "api" ? "api" : undefined}><div><b>{c.name}</b><span>{c.line}</span></div>
          <span className={"chip" + (k === "connects" || k === "build" ? "" : k === "files" ? " soon" : " q")}>{d.words[k].title}</span></div>)}
      </div>
    </div>));
}

export function Connections() {
  return <>
    <Hero eyebrow="Connections" crumbs={[["Platform", "/platform"], ["Connections"]]} h={PILLAR[5].h}
      lede={PILLAR[5].p}
      photo="desk-notes" />
    <section style={{ paddingTop: 0 }}><div className="wrap">
      <Block tint="cream" h="A quiet connection is a warning." p="If a tool that usually sends four gifts a week sends none for twelve days, Steward flags it on Home. Most lost gifts are a broken connection nobody noticed."
        ui={<Ui t="Connections · an example" k="link" rows={[["St", "Stripe", "142 gifts · $18,240 this month", "Connected", "c"], ["Pp", "PayPal", "37 gifts · $2,915", "Connected", "c"], ["Gb", "Givebutter", `Usually about 4 a week · ${quietReason(12)}`, "Needs attention", "q"]]} />} />
    </div></section>
    <section className="pricing"><div className="wrap">
      <div className="eyebrow">Every connection, honestly labeled</div>
      <h2 className="mix h-m" style={{ marginTop: 22 }}>What connects today, <b>and what doesn't yet.</b></h2>
      <p className="lede" style={{ marginTop: 18 }}>What connects today, and, under its own heading, what you import from a file. Nothing here is listed before it works.</p>
      <ConnectionGroups />
    </div></section>
    <FaqS items={[["Do we have to stop using our giving platform?", "No. Keep it. Steward pulls the gifts in and watches the connection."], ["What does Steward read from my inbox?", "Only emails with people who are already in Steward. Everything else is ignored, and you can pause or hide any thread."], ["Can our developer build on Steward?", <>Yes. The open API has scoped keys and webhooks. See <A href="/developers">the developer page</A>.</>]]} />
    <FinalCta />
  </>;
}

export function Onboarding() {
  return <>
    <Hero eyebrow="Onboarding and support" pillar={PILLAR[6]} crumbs={[["Platform", "/platform"], ["Onboarding and support"]]} h="Your move, <b>done with you.</b>"
      lede="Every new organization gets a real person for the move, the setup and the first month. You will know their name and their email address."
      photo="trainer-laptop" />
    <Steps eb="Your first 30 days" h="Four steps <b>to settled.</b>" list={[["Kickoff call", "Twenty minutes. We look at where your donors live today and what you need first."], ["The move", "You export, we map it with you, and the Move Report checks every total to the cent."], ["Connect your tools", "Stripe, Mailchimp, your inbox and the rest, connected together on a call."], ["First month check-in", "We review drift, journeys and your first month-end file together."]]} />
    <Incl eb="Included" h="What every organization <b>gets.</b>" list={["A named person for the move", "Mapping of your old fields", "Connections set up on a call", "Thirty days to settle in before the first monthly charge", "Staff training on a call", "Email answers from a person", "Your data exported any time", "Undo the move for 30 days"]} />
    <FinalCta />
  </>;
}

export function Features() {
  return <>
    <Hero eyebrow="Features" pillar={PILLAR[3]} crumbs={[["Features"]]} h="Everything Steward <b>does.</b>" lede="Each feature, what it does, and where it lives in Steward." />
    <Cards list={FEATURE_SLUGS.map(featureCard).concat([["/volunteer", "Steward Volunteer", "Shifts, hours, waivers and kiosk.", "hand"], ["/agent", "Steward Agent", "Tell it what happened. It does the work, after your yes.", "spark"], [OPEN_API_HREF, "Open API", "Scoped keys and webhooks.", "code"]])} />
    <FinalCta />
  </>;
}

// The one template for all fourteen feature pages.
export function Feature({ slug }) {
  const f = FEAT[slug];
  return <>
    <Hero eyebrow={f.name} pillar={PILLAR[FEATURE_PILLAR[slug] || 1]} crumbs={[["Features", "/features"], [f.name]]} h={f.h} lede={f.lede} photo={f.photo} />
    <section style={{ paddingTop: 0 }}><div className="wrap"><div className="problem"><span className="eyebrow">The problem</span><p>{f.problem}</p></div></div></section>
    <Steps eb="How it works" h="Three steps, <b>no manual.</b>" list={f.steps} />
    <section style={{ paddingTop: 0 }}><div className="wrap">
      <Block tint={["brass-tint", "cream-2", "cream"][slug.length % 3]} h="What it looks like." p="A real screen from Steward with example data." ui={uiOf(f.ui)} />
    </div></section>
    <Incl h={f.name + ", <b>included.</b>"} list={f.incl} />
    {f.faq && <FaqS items={f.faq} />}
    <Related slugs={f.rel || ["drift", "journeys", "reports"]} />
    <FinalCta />
  </>;
}

