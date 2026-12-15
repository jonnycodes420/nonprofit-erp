// LANDING-6 items 3, 4 and 5 · WHO WE ARE (/about), HOW WE HELP (/how-we-help) and THE STEWARD
// WAY (/steward-way). Every word, photo and crop is the approved prototype's.
// LANDING-7: three offerings (the CRM, stewardship, coaching and consulting), no training;
// a dictionary entry for "steward" on Who we are; The Steward way leans on design thinking,
// stewardship, the product and how the company runs.
import { useEffect, useRef, useState } from "react";
import { TEAM_FRONT } from "../data/team.js";   // the founder bio lives with the team data
import { Link } from "react-router-dom";
import { Pic } from "./pics";
import Voices from "./Voices";
import { BOOK_HREF, reduce } from "./Shell";

function PageHero({ k, alt, label, h, em, p, darker }) {
  return <section className={"phero" + (darker ? " darker" : "")}>
    <Pic k={k} alt={alt} eager data-par="40" />
    <div className="wrap">
      <span className="lbl">{label}</span>
      <h1 className="sf">{h} <em className="g">{em}</em></h1>
      <p>{p}</p>
    </div>
  </section>;
}

function Next({ href, label, alt }) {
  return <div className="next"><span><small>Next</small><Link to={href}>{label}</Link></span>
    {alt ? <Link className="btn ghost" to={alt[0]}>{alt[1]}</Link> : <Link className="btn" to={BOOK_HREF} data-mag>Book a conversation</Link>}</div>;
}

// ── Who we are ────────────────────────────────────────────────────────────
const VALUES = [
  ["A servant’s heart.", "We come to serve, not to be served. Your mission is the point, and we work for it."],
  ["Everything is entrusted.", "Relationships, resources and time are given to us to care for, not to spend."],
  ["People first, never institutional.", "The habit of the organization never outranks the person in front of you."],
  ["Real needs over assumptions.", "We listen before we build, and we build what you actually need."],
  ["Walking alongside, not selling to.", "We'd rather be the friend who's still there next year."],
];

// Hovering a black and white portrait fades it to colour. The colour file is asked for on the first
// hover, and only shown once it has loaded: a portrait whose colour file is not in client/public/team/
// yet (Wes's, until Jonathan sends one) simply stays black and white. Dropping the file in is enough.
function Portrait({ t }) {
  const [want, setWant] = useState(false), [ready, setReady] = useState(false);
  return <div onMouseEnter={() => { if (!reduce()) setWant(true); }}>
    <div className="tp">
      <img src={t.src} alt={t.alt} width="640" height="640" loading="lazy" decoding="async" style={t.pos ? { objectPosition: t.pos } : undefined} />
      {want && <img className={"col" + (ready ? " ready" : "")} src={t.color} alt="" onLoad={() => setReady(true)} onError={e => { e.currentTarget.style.display = "none"; }} style={t.pos ? { objectPosition: t.pos } : undefined} />}
    </div>
    <b>{t.name}</b><i>{t.role}</i><span>{t.bio}</span>
  </div>;
}

export function FrontAbout() {
  return <>
    <PageHero k="outdoor" alt="Someone painting at an easel outdoors" label="Who we are" h="Helping you steward" em="what has been entrusted to you."
      p="Your relationships, your resources and your time. We serve you through a CRM, stewardship, and coaching and consulting, so you can fulfill the mission of your organization and go to the next level." />
    <section className="sec defn" aria-label="What a steward is"><div className="wrap" data-rv>
      <p className="word">steward</p>
      <p className="pr">/ˈst(y)o͞o-ərd/<i>noun</i></p>
      <p className="mean">One who looks after what has been entrusted to them, and gives an account of it.</p>
      <p className="ety">From the Old English <b>stigweard</b>, the keeper of the hall. Not its owner. The one trusted with it.</p>
      <hr />
      <blockquote>&ldquo;Stewardship is the willingness to be accountable for the well-being of the larger organization by operating in service, rather than in control, of those around us.&rdquo;<cite>Peter Block, <em>Stewardship: Choosing Service over Self-Interest</em></cite></blockquote>
    </div></section>
    <section className="sec"><div className="wrap" data-rv>
      <span className="lbl">Our vision is</span>
      <p className="vision sf">That nonprofits across the nation are equipped, connected and guided <em className="g">to steward every relationship, every resource and every hour entrusted to them.</em></p>
    </div></section>
    <section className="sec alt vals"><div className="wrap" data-rv>
      <span className="lbl">What we believe</span>
      <ul>{VALUES.map(([b, s]) => <li key={b}><b>{b}</b><span>{s}</span></li>)}</ul>
    </div></section>
    <section className="sec"><div className="wrap" data-rv>
      <span className="lbl" style={{ textAlign: "center" }}>Who you'll work with</span>
      <h2 className="h2 sf center" style={{ maxWidth: "18ch" }}>Here to serve you, <em className="g">and to know your name.</em></h2>
      <div className="team" data-team>
        {TEAM_FRONT.map(t => <Portrait key={t.name} t={t} />)}
      </div>
      <Next href="/how-we-help" label="How we help" />
    </div></section>
  </>;
}

// ── How we help ──────────────────────────────────────────────────────────
// Eight made-up people (never a customer's donor). The card shows three and swaps one every 3.2s.
const SAMPLE = [
  ["MR", "#0D5C3A", "Margaret Reyes", "Gave every spring for six years. Nothing yet this year.", "Call"],
  ["DT", "#C9A84C", "Daniel Thornton", "First gift three weeks ago. No thank-you sent.", "Write"],
  ["AO", "#0F1A12", "Alice Okafor", "Volunteered 40 hours this fall. Never asked to give.", "Visit"],
  ["JP", "#2E7A50", "James Porter", "Monthly gift stopped in October. Card expired.", "Call"],
  ["LC", "#0D5C3A", "Linda Chen", "Gave $1,000 last December. Year-end is two weeks away.", "Call"],
  ["RW", "#C9A84C", "Ruth Walker", "Came to the spring dinner. No follow-up yet.", "Write"],
  ["SM", "#0F1A12", "Sam Medina", "Board member\u2019s neighbor. Gave twice, never thanked by name.", "Write"],
  ["EB", "#2E7A50", "Ellen Brooks", "Gift doubled this year. A call would mean a lot.", "Call"],
];
const SWAP_MS = 3200;

// The living sample card: every 3.2s the bottom row fades out and a new sample person slides in at the top.
function Today() {
  const [rows, setRows] = useState(() => SAMPLE.slice(0, 3).map((d, i) => ({ d, k: i, cls: "" })));
  useEffect(() => {
    if (reduce()) return undefined;
    let next = 3, t1 = 0, r1 = 0, r2 = 0;
    const tick = setInterval(() => {
      setRows(rs => rs.map((r, i) => (i === rs.length - 1 ? { ...r, cls: "leave" } : r)));
      t1 = setTimeout(() => {
        const k = next++;
        setRows(rs => [{ d: SAMPLE[k % SAMPLE.length], k, cls: "enter" }, ...rs.slice(0, -1)]);
        r1 = requestAnimationFrame(() => { r2 = requestAnimationFrame(() => setRows(rs => rs.map(r => (r.k === k ? { ...r, cls: "" } : r)))); });
      }, 450);
    }, SWAP_MS);
    return () => { clearInterval(tick); clearTimeout(t1); cancelAnimationFrame(r1); cancelAnimationFrame(r2); };
  }, []);
  return <div className="today" role="img" aria-label="Sample Steward screen listing three donors to call today, each with a reason">
    <b>Who needs you today</b><small>Sample names, made up for this page</small>
    <div className="rows" data-sample-rows>{rows.map(({ d: [i, c, n, r, go], k, cls }) => <div className={"row" + (cls ? " " + cls : "")} key={k}><span className="av" style={{ background: c }}>{i}</span><span><span className="n">{n}</span><br /><span className="r">{r}</span></span><span className="go">{go}</span></div>)}</div>
  </div>;
}

export function FrontHelp() {
  return <>
    <PageHero darker k="chapel" alt="Sunlight filling a wooden chapel" label="How we help" h="We come alongside you," em="and serve you in a way that fits you."
      p="Three ways we serve you: a state-of-the-art CRM, stewardship, and coaching and consulting. Every partner is different, so we serve each one in a unique way, shaped around what your community needs to thrive." />
    <section className="sec"><div className="wrap">
      <article className="card c1" style={{ "--i": 0 }} data-rv>
        <div className="txt">
          <span className="kick">01 · The CRM</span>
          <h3 className="sf">The money you need is already in your database.</h3>
          <p>It's in the donor who gave every spring for six years and hasn't this year. It's in the first gift nobody thanked. Steward finds those people every morning, tells you why each one matters, and puts the next step in your hand before they're gone.</p>
          <ul><li>Lapsing donors caught while there's still time</li><li>Every first gift thanked while it still counts</li><li>Gifts entered as fast as you can type</li></ul>
        </div>
        <div className="vis">
          <Today />
        </div>
      </article>
      <article className="card c3" style={{ "--i": 1 }} data-rv>
        <div className="txt">
          <span className="kick">The CRM · Atlas</span>
          <h3 className="sf">Like a development director who has read every gift you've ever received.</h3>
          <p>Ask Atlas who gave last December but not this year. You get eleven names, $1,540, and the one person to call first. It drafts the note in your voice. You read it, and you send it.</p>
          <ul><li>A Monday briefing on who slipped and who's ready for more</li><li>Answers in seconds, with the gifts behind them</li><li>Nothing reaches a donor without your click</li></ul>
        </div>
        <div className="vis">
          <div className="today atl" role="img" aria-label="Sample Atlas answer about lapsed donors, with sample names">
            <div className="ask">Who gave last December but nothing yet this year?</div>
            <div className="ans"><b>11 people, $1,540</b> gave last December and haven&rsquo;t given since. The biggest is <u>Linda Chen</u>, $1,000. Year-end is two weeks away.</div>
            <div className="src">Counted from 11 gifts · <u>open the list</u></div>
            <div className="acts"><span className="pbtn">Draft a note to Linda</span><span className="gbtn">Not now</span></div>
            <small>Sample names, made up for this page</small>
          </div>
        </div>
      </article>
      <article className="card c4" style={{ "--i": 2 }} data-rv>
        <div className="txt">
          <span className="kick">The CRM · Every number opens</span>
          <h3 className="sf">Walk into the board meeting sure of every number.</h3>
          <p>Click any total and see every gift behind it, down to the cent. No more two reports that disagree, and no more Saturday spent reconciling before the packet goes out.</p>
          <ul><li>Board reports that foot to the gift</li><li>Refunds, soft credits and pledges counted the same everywhere</li><li>An audit line for every change, who made it and when</li></ul>
        </div>
        <div className="vis">
          <div className="today opn" role="img" aria-label="Sample figure opened into the gifts behind it">
            <small>Given this fiscal year</small>
            <b className="big">$57,656.70</b>
            <div className="gl"><span>Fenwick Holloway Trust</span><span>Dec 9</span><span>$2,500.00</span></div>
            <div className="gl"><span>Margaret Reyes</span><span>Dec 4</span><span>$250.00</span></div>
            <div className="gl"><span>Daniel Thornton</span><span>Nov 22</span><span>$100.00</span></div>
            <div className="gl"><span>&hellip; 275 more gifts</span><span></span><span></span></div>
            <div className="gl tot"><span>278 gifts, net of 2 refunds</span><span></span><span>$57,656.70</span></div>
            <small>Sample figures, made up for this page</small>
          </div>
        </div>
      </article>
      <article className="card c5" style={{ "--i": 3 }} data-rv>
        <div className="txt">
          <span className="kick">02 · Stewardship</span>
          <h3 className="sf">We steward you the way you steward your donors.</h3>
          <p>Signing on with Steward isn't the end of a sale. It's the start of a relationship, and we don't leave. It begins with a white-glove move in: we map your old records, merge the duplicates, and tie every dollar back to your old system. Then we stay, checking in on how your donors are doing, answering the questions that come up, and noticing what you'd miss.</p>
          <p>Our goal is simple. A year from now, we want to hand you the microphone and let you tell everyone what changed.</p>
          <ul><li>Not a transaction: the same people beside you on day one and day 365</li><li>Moved in from Salesforce, Bloomerang, DonorPerfect, Little Green Light, Neon or spreadsheets</li><li>A year in, your story, told in your own words</li></ul>
        </div>
        <div className="vis">
          <div className="today mig" role="img" aria-label="Sample migration check sheet">
            <b>Your move-in check</b><small>Sample organization and figures</small>
            <div className="mr"><span>Your old system said</span><b>$412,380.00</b></div>
            <div className="mr"><span>Steward says</span><b>$412,380.00</b></div>
            <div className="mr ok"><span>Difference</span><b>$0.00</b></div>
            <div className="why"><span>&#10003; 14 duplicate people merged</span><span>&#10003; 3 refunds matched to their gifts</span><span>&#10003; 2 rows with no date asked, then placed</span></div>
            <div className="sig">Signed off by you and by Steward</div>
          </div>
        </div>
      </article>
      <article className="card c2" style={{ "--i": 4 }} data-rv>
        <div className="txt">
          <span className="kick">03 · Coaching and consulting</span>
          <h3 className="sf">Coaching and consulting</h3>
          <p>Coaching that starts by listening, then looks under the hood at how you raise money. When your plan needs more, we bring in experienced voices in fundraising and vision.</p>
          <ul><li>It starts with an assessment of where you are</li><li>Then a growth plan of your own</li><li>Then six to twelve months walking it with you</li></ul>
        </div>
        <div className="vis"><Pic k="paint" alt="Volunteers painting a wall together" sizes="(max-width: 860px) 100vw, 620px" /></div>
      </article>
    </div></section>
    <section className="sec alt"><div className="wrap" data-rv>
      <span className="lbl">Who we serve</span>
      <h2 className="h2 sf" style={{ maxWidth: "18ch" }}>We serve <em className="g">those who serve.</em></h2>
      <div className="serve">
        <div><b>Growing missions</b><span>Organizations ready to go to the next level and serve more people than they do today.</span></div>
        <div><b>Community builders</b><span>Groups whose work depends on relationships, and who want every one of them to thrive.</span></div>
        <div><b>Small teams</b><span>One to ten staff carrying hundreds of donors, volunteers and friends.</span></div>
      </div>
      <Next href="/steward-way" label="The Steward way" />
    </div></section>
  </>;
}

// ── The Steward way ──────────────────────────────────────────────────────
const STEPS = [
  ["The move in", "We bring your records over and tie every dollar back to your old system before you rely on it."],
  ["The first months", "We stay close while Steward becomes part of your week, and answer the questions as they come."],
  ["Every season", "We sit down with you and look at how your donors are doing: who came back, who slipped, and what to try next."],
  ["A year in", "We hand you the microphone. Your story, told in your own words."],
];
const PRODUCT = [
  ["Built from real desks.", "Features start with a director telling us what took twenty steps. We make it take one."],
  ["A person sends every word.", "Steward finds who needs you and drafts the note. Nothing reaches a donor without your click."],
  ["Every number opens.", "Click any total and see the gifts behind it. Steward never states a cause it can't show you."],
];
const COMPANY = [
  ["Your data is yours.", "Your donors, your records, your relationships. We keep them safe and we never contact your donors."],
  ["Small on purpose.", "We grow one partner at a time, so the people who moved you in are the people still here."],
  ["Your story is our marketing.", "We'd rather earn it from you a year in than buy it from an ad."],
];
const DESIGN = [
  ["Empathize", "We sit with your staff, your board and a few of your donors, and learn how giving really works in your organization and where its heart is."],
  ["Define", "We name where relationships are slipping: first-time donors who never give twice, faithful givers going quiet, thank-yous that run late."],
  ["Ideate", "With your team, we sketch ways to reach those people, without judging any idea too early."],
  ["Prototype", "We try the best idea small, with one group of donors, set up in Steward."],
  ["Test", "Steward shows who responded and who came back. We learn, refine, and fold what works into your growth plan."],
];

// The gold path draws itself through the four steps as they scroll into view.
function Road() {
  const road = useRef(null), path = useRef(null);
  useEffect(() => {
    const line = path.current, steps = [...road.current.querySelectorAll(".step")];
    const L = line.getTotalLength ? line.getTotalLength() : 1000;
    line.style.strokeDasharray = String(L);
    const on = () => {
      const H = window.innerHeight, rr = road.current.getBoundingClientRect();
      const rp = reduce() ? 1 : Math.min(1, Math.max(0, (H * 0.85 - rr.top) / (H * 0.55)));
      line.style.strokeDashoffset = (L * (1 - rp)).toFixed(1);
      steps.forEach((s, i) => s.classList.toggle("on", rp >= i / steps.length + 0.02));
    };
    on();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    return () => { window.removeEventListener("scroll", on); window.removeEventListener("resize", on); };
  }, []);
  return <div className="road" ref={road} data-road>
    <svg viewBox="0 0 1000 60" preserveAspectRatio="none" aria-hidden="true"><path ref={path} d="M10 33 C 160 10, 260 56, 380 33 S 620 10, 760 33 S 920 50, 990 33" fill="none" stroke="#C9A84C" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinecap="round" /></svg>
    <div className="steps">{STEPS.map(([h, p]) => <div className="step" key={h}><span className="dot" /><h3 className="sf">{h}</h3><p>{p}</p></div>)}</div>
  </div>;
}

export function FrontWay() {
  return <>
    <PageHero k="first" alt="A child painting at an easel" label="The Steward way" h="We listen first." em="Then we walk it together."
      p="Design thinking is how we build the product, how we serve our partners, and how we run the company: start with real people's needs, not with how things have always been done." />
    <section className="sec"><div className="wrap" data-rv>
      <span className="lbl">Design thinking</span>
      <h2 className="h2 sf" style={{ maxWidth: "20ch" }}>A human way of solving problems, shaped around <em className="g">how nonprofits really raise money.</em></h2>
      <ol className="dt">{DESIGN.map(([b, s]) => <li key={b}><b>{b}</b><span>{s}</span></li>)}</ol>
    </div></section>
    <section className="sec alt"><div className="wrap">
      <span className="lbl">Stewardship</span>
      <h2 className="h2 sf" style={{ maxWidth: "20ch" }}>This is not a transaction. <em className="g">We don&rsquo;t leave.</em></h2>
      <Road />
    </div></section>
    <Voices />
    <section className="sec"><div className="wrap" data-rv>
      <span className="lbl">The product</span>
      <h2 className="h2 sf" style={{ maxWidth: "20ch" }}>Built beside the people <em className="g">who use it every day.</em></h2>
      <div className="bp">{PRODUCT.map(([b, s]) => <div key={b}><b>{b}</b><span>{s}</span></div>)}</div>
    </div></section>
    <section className="sec alt"><div className="wrap" data-rv>
      <span className="lbl">How we run the company</span>
      <h2 className="h2 sf" style={{ maxWidth: "20ch" }}>We hold ourselves to <em className="g">what we ask of you.</em></h2>
      <div className="bp">{COMPANY.map(([b, s]) => <div key={b}><b>{b}</b><span>{s}</span></div>)}</div>
      <Next href={BOOK_HREF} label="Book a conversation" alt={["/about", "Who we are"]} />
    </div></section>
  </>;
}
