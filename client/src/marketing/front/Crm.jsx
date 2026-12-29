// SEARCH-1 · STEWARD CRM (/crm), on the front door's look. The page people find when they search
// for "steward crm", so its address stays and its title and its h1 both say Steward CRM. The old white
// page's words are kept (they were approved with LANDING-4), on How we help's cards. /platform
// and /agent, two more pages of the old design, redirect here (vercel.json, and main.jsx inside the app).
import { Link } from "react-router-dom";
import { FEAT } from "../data/features";
import { PILLAR } from "../data/messaging";
import { Pic } from "./pics";
import { Next, Today, OpenFigure } from "./Inner";

const EVERYTHING = ["drift", "journeys", "major-gifts", "forms", "events", "p2p", "grants", "memberships", "reports", "receipts", "import", "audit"];
const ASKED = [
  ["Do we pay for each person on our team?", "No. Everyone on your team can sign in, at no extra cost."],
  ["Can we keep our current giving tools?", "Yes. Steward connects to the giving tools you already use. Our own giving pages are included if you want them."],
  ["How long does it take to move in?", "About a day of your time for most organizations. We do the move with you and every total is checked to the cent."],
];

export default function FrontCrm() {
  return <>
    <section className="phero" aria-label="Steward CRM"><Pic k="valley" eager alt="" style={{ objectPosition: "50% 20%" }} />
      <div className="wrap">
        <h1 className="sf">Steward CRM, <em className="g">the donor CRM for small nonprofits.</em></h1>
        <p>{PILLAR[1].short}</p>
      </div>
    </section>
    <section className="sec"><div className="wrap">
      <article className="card c1" style={{ "--i": 0 }} data-rv>
        <div className="txt">
          <span className="kick">Drift</span>
          <h2 className="sf">Drift you can act on.</h2>
          <p>Each donor is measured against their own rhythm, not a generic rule. A monthly card that failed, an annual donor past their month, a major donor with no visit in a year. Ranked by what is at stake.</p>
        </div>
        <div className="vis"><Today /></div>
      </article>
      <article className="card c3" style={{ "--i": 1 }} data-rv>
        <div className="txt">
          <span className="kick">The donor record</span>
          <h2 className="sf">The donor record, finally complete.</h2>
          <p>Gifts, pledges, recurring plans, soft credits, households, emails, events, volunteer hours and notes on one page. Lifetime giving, the last gift and the next step at a glance.</p>
          <p>Couples give together and get thanked together.</p>
        </div>
        <div className="vis">
          <div className="today mig" role="img" aria-label="Sample donor record">
            <b>Margaret Chen</b><small>Sample name and figures, made up for this page</small>
            <div className="mr" style={{ marginTop: 14 }}><span>Lifetime giving, since 2017</span><b>$61,200</b></div>
            <div className="mr"><span>Years in a row</span><b>9</b></div>
            <div className="mr"><span>Last email</span><b>Thursday</b></div>
            <div className="mr"><span>Replied</span><b>In 2 hours</b></div>
            <div className="mr ok"><span>Next step</span><b>Coffee on Tuesday</b></div>
          </div>
        </div>
      </article>
      <article className="card c4" style={{ "--i": 2 }} data-rv>
        <div className="txt">
          <span className="kick">Reports</span>
          <h2 className="sf">Reports where every number opens.</h2>
          <p>Retention, LYBUNT and SYBUNT, gifts by fund and source, campaign progress and board summaries. Click any figure and see the gifts behind it.</p>
        </div>
        <div className="vis"><OpenFigure /></div>
      </article>
    </div></section>
    <section className="sec alt"><div className="wrap" data-rv>
      <h2 className="h2 sf">Everything in <em className="g">Steward CRM.</em></h2>
      <div className="bp links">{EVERYTHING.map(s => <div key={s}><Link to={"/features/" + s}><b>{FEAT[s].name}</b></Link></div>)}</div>
    </div></section>
    <section className="sec vals"><div className="wrap" data-rv>
      <span className="lbl">What people ask</span>
      <ul>{ASKED.map(([q, a]) => <li key={q}><b>{q}</b><span>{a}</span></li>)}</ul>
      <Next href="/how-we-help" label="How we help" />
    </div></section>
  </>;
}
