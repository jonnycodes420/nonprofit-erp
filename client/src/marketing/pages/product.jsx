// LANDING-2 · Volunteer, Connections, Onboarding, and the features index plus its one template.
// SEARCH-1: Steward CRM is front/Crm.jsx now; the platform overview and the Agent page redirect to it.
import { useEffect, useState } from "react";
import { quietReason } from "../../../../shared/connectionWords.js";   // HONEST-5 item 2: the app's own silence words
import { API } from "../../api";
import { A, Hero, Block, Ui, uiOf, Cards, FaqS, Incl, Steps, FinalCta, Related, featureCard } from "../lib";
import { FEAT, FEATURE_SLUGS, OPEN_API_HREF } from "../data/features";
import { GROUP_ORDER } from "../data/connections";   // HONEST-2 item 2: Settings' three groups
import { PILLAR, FEATURE_PILLAR } from "../data/messaging";

export function Volunteer() {
  return <>
    <Hero eyebrow="Steward Volunteer" crumbs={[["Steward CRM", "/crm"], ["Steward Volunteer"]]} h={PILLAR[3].h}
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
    <Hero eyebrow="Connections" crumbs={[["Steward CRM", "/crm"], ["Connections"]]} h={PILLAR[5].h}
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
    <Hero eyebrow="Onboarding and support" pillar={PILLAR[6]} crumbs={[["Steward CRM", "/crm"], ["Onboarding and support"]]} h="Your move, <b>done with you.</b>"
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
    <Cards list={FEATURE_SLUGS.map(featureCard).concat([["/volunteer", "Steward Volunteer", "Shifts, hours, waivers and kiosk.", "hand"], [OPEN_API_HREF, "Open API", "Scoped keys and webhooks.", "code"]])} />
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

