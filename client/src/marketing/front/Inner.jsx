// LANDING-6 items 3, 4 and 5 · WHO WE ARE (/about), HOW WE HELP (/how-we-help) and THE STEWARD
// WAY (/steward-way). Every word, photo and crop is the approved prototype's.
// LANDING-8: every page opens its own way. Who we are: the word "steward" filled with a photo,
// then the statement beside a photo carrying Peter Block's line. How we help: three rows that open
// into landscapes, then the cards. The Steward way: words around an arch, a scroll story of the five
// steps, the stewardship path, the product room and a signed pledge. Offerings: the CRM,
// stewardship and Executive Partner. Portraits stay black and white.
import { useEffect, useRef, useState } from "react";
import { TEAM_FRONT } from "../data/team.js";   // the founder bio lives with the team data
import { Link } from "react-router-dom";
import { Pic, picSrc } from "./pics";
import Voices from "./Voices";
import { BOOK_HREF, reduce } from "./Shell";

export function Next({ href, label, alt }) {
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

// The team portraits stay black and white (LANDING-8).
function Portrait({ t }) {
  return <div>
    <div className="tp"><img src={t.src} alt={t.alt} width="640" height="640" loading="lazy" decoding="async" style={t.pos ? { objectPosition: t.pos } : undefined} /></div>
    <b>{t.name}</b><i>{t.role}</i><span>{t.bio}</span>
  </div>;
}

// The word filled with the painting. It holds still: Safari repaints text-clipped backgrounds on
// every scroll frame and the word flashed (WORDMASK-1), so the photo does not drift.
function WordMask() {
  return <section className="wmask" aria-label="Who we are"><span className="glow" aria-hidden="true" />
    <p className="big" aria-label="steward" style={{ "--wimg": `url(${picSrc("outdoor", 1867)})` }}>steward</p>
    <div className="wrap strip">
      <span className="pr">/ˈst(y)o͞o-ərd/<i>noun</i></span>
      <p className="mean">One who looks after what has been entrusted to them, and gives an account of it.</p>
      <p className="ety">From the Old English <b>stigweard</b>, the keeper of the hall. Not its owner. The one trusted with it.</p>
    </div>
  </section>;
}

export function FrontAbout() {
  return <>
    <WordMask />
    <section className="wstate"><div className="wrap" data-rv>
      <div>
        <h1 className="sf">Helping you steward what has been <u>entrusted</u> to you.</h1>
        <p className="lead">Your relationships, your resources and your time. We serve you through a CRM, stewardship and an Executive Partner, so you can fulfill the mission of your organization and go to the next level.</p>
      </div>
      <div className="pic"><Pic k="swing" alt="A child on a rope swing" sizes="(max-width: 860px) 92vw, 560px" />
        <figure data-quote="book">
          <blockquote data-quote="book">&ldquo;Stewardship is the willingness to be accountable for the well-being of the larger organization by operating in service, rather than in control, of those around us.&rdquo;</blockquote>
          <figcaption>Peter Block, <em>Stewardship: Choosing Service over Self-Interest</em></figcaption>
        </figure>
      </div>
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
export function Today() {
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

// A figure opened into the gifts behind it: How we help and Steward CRM (Crm.jsx) both show it.
export function OpenFigure() {
  return <div className="today opn" role="img" aria-label="Sample figure opened into the gifts behind it">
    <small>Given this fiscal year</small>
    <b className="big">$57,656.70</b>
    <div className="gl"><span>Fenwick Holloway Trust</span><span>Dec 9</span><span>$2,500.00</span></div>
    <div className="gl"><span>Margaret Reyes</span><span>Dec 4</span><span>$250.00</span></div>
    <div className="gl"><span>Daniel Thornton</span><span>Nov 22</span><span>$100.00</span></div>
    <div className="gl"><span>&hellip; 275 more gifts</span><span></span><span></span></div>
    <div className="gl tot"><span>278 gifts, net of 2 refunds</span><span></span><span>$57,656.70</span></div>
    <small>Sample figures, made up for this page</small>
  </div>;
}

// name, line, photo, how far down the photo the crop centres (percent), the card it scrolls to
const ROWS = [
  ["01", "The CRM", "Know who needs you today, and why.", "valley", 18, "c1"],
  ["02", "Stewardship", "We move you in, and we never leave.", "barn", 42, "c5"],
  ["03", "Executive Partner", "A seasoned fundraiser in your corner.", "ridge", 28, "c2"],
];

export function FrontHelp() {
  return <>
    <section className="hrows" aria-label="How we help">
      <h1 className="fd-hide">How we help: the CRM, stewardship and Executive Partner</h1>
      <ol>{ROWS.map(([n, t, line, k, down, go]) => <li key={n}>
        <span className="ph" aria-hidden="true"><Pic k={k} sizes="100vw" style={{ objectPosition: "center " + down + "%" }} /></span>
        <a href={"#" + go} onClick={e => { e.preventDefault(); const c = document.querySelector(".card." + go); if (c) window.scrollTo({ top: c.getBoundingClientRect().top + window.scrollY - 110, behavior: reduce() ? "auto" : "smooth" }); }}>
          <span><span className="n">{n}</span><b>{t}</b></span><small>{line}<span className="go">See it &darr;</span></small>
        </a>
      </li>)}</ol>
    </section>
    <section className="sec"><div className="wrap">
      <article className="card c1" style={{ "--i": 0 }} data-rv>
        <div className="txt">
          <span className="kick">01 · The CRM</span>
          <h3 className="sf">The money you need is already in your database.</h3>
          <p>It's in the donor who gave every spring for six years and hasn't this year. It's in the first gift nobody thanked. Steward finds those people every morning, tells you why each one matters, and puts the next step in your hand before they're gone.</p>
          <ul><li>Lapsing donors caught while there's still time</li><li>Every first gift thanked while it still counts</li><li>Gifts entered as fast as you can type</li></ul>
          <p style={{ marginTop: 18 }}><Link className="inl" to="/crm">See everything in Steward CRM</Link></p>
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
          <OpenFigure />
        </div>
      </article>
      <article className="card c5" style={{ "--i": 3 }} data-rv>
        <div className="txt">
          <span className="kick">02 · Stewardship</span>
          <h3 className="sf">We steward you the way you steward your donors.</h3>
          <p>Signing on isn't the end of a sale. It's the start of a relationship, and we don't leave. We move your records in, tie every dollar back to your old system, then stay close to how your donors are doing.</p>
          <p>A year from now, we want to hand you the microphone.</p>
          <ul><li>The same people beside you on day one and day 365</li><li>Moved from Salesforce, Bloomerang, DonorPerfect, Neon or spreadsheets</li></ul>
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
          <span className="kick">03 · Executive Partner</span>
          <h3 className="sf">Executive Partner</h3>
          <p>A seasoned fundraiser in your corner, working from your real numbers inside the tool you use every day. Before every conversation, Steward has already pulled who lapsed, who gave more and where the dollars moved. Your partner reads it with you and tells you what to do next.</p>
          <ul><li><b>Advisory:</b> a strategy session each quarter and a review of your board report</li><li><b>Partner:</b> a monthly strategy call, an appeal calendar and your quarterly board reports</li><li><b>Embedded:</b> everything in Partner, plus hands-on help planning and running your big campaigns</li><li><b>A single project:</b> an appeal plan or a review of your donor file</li></ul>
        </div>
        <div className="vis"><Pic k="ridge" alt="Mountain slopes in evening light" sizes="(max-width: 860px) 100vw, 620px" /></div>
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
const COMPANY = [
  ["Your data is yours.", "Your donors, your records, your relationships. We keep them safe, and we never contact your donors."],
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

// The five steps as a scroll story: one big word stays put on the left and changes to whichever
// step is in the middle of the screen; the gold bar fills as you go.
function Story() {
  const root = useRef(null);
  const [on, setOn] = useState(0);
  useEffect(() => {
    const ls = [...root.current.querySelectorAll(".beats li")];
    const pick = () => { const mid = window.innerHeight / 2; let best = 0, d = 1e9;
      ls.forEach((l, k) => { const r = l.getBoundingClientRect(); const dd = Math.abs(r.top + r.height / 2 - mid); if (dd < d) { d = dd; best = k; } });
      setOn(best); };
    pick();
    window.addEventListener("scroll", pick, { passive: true });
    window.addEventListener("resize", pick);
    return () => { window.removeEventListener("scroll", pick); window.removeEventListener("resize", pick); };
  }, []);
  return <div className="story" ref={root}>
    <div className="stk" aria-hidden="true">
      <span className="cap">How we solve problems</span>
      <div className="words">{DESIGN.map(([w], k) => <b key={w} className={k === on ? "on" : k < on ? "up" : undefined}>{w}</b>)}</div>
      <div className="bar"><i style={{ width: ((on + 1) * 20) + "%" }} /></div>
    </div>
    <ol className="beats">{DESIGN.map(([w, t], k) => <li key={w} className={k === on ? "on" : undefined}><span className="k">{String(k + 1).padStart(2, "0")} / 05</span><b className="m">{w}</b><p>{t}</p></li>)}</ol>
  </div>;
}

// The opening: "We listen first." over an arch, "Then we walk it together." under it; as you
// scroll the two lines drift apart and the photo leans in.
function Arch() {
  const top = useRef(null), bot = useRef(null), arch = useRef(null);
  useEffect(() => {
    if (reduce()) return undefined;
    const on = () => { const k = Math.min(1, Math.max(0, window.scrollY / window.innerHeight));
      if (top.current) top.current.style.transform = `translateX(${(-k * 7).toFixed(2)}vw)`;
      if (bot.current) bot.current.style.transform = `translateX(${(k * 7).toFixed(2)}vw)`;
      const im = arch.current && arch.current.querySelector("img"); if (im) im.style.scale = (1 + k * 0.18).toFixed(3); };
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  return <section className="warch" aria-label="The Steward way"><div className="wrap">
    <h1 className="sf"><span className="top" ref={top}>We listen first.</span>
      <span className="arch" ref={arch}><Pic k="first" alt="A child painting at an easel" eager sizes="340px" /></span>
      <span className="bot" ref={bot}>Then we walk it together.</span></h1>
    <p>It's how we build the product, how we serve our partners, and how we run the company: start with real people's needs, not with how things have always been done.</p>
  </div></section>;
}

export function FrontWay() {
  return <>
    <Arch />
    <section className="sec"><div className="wrap">
      <Story />
    </div></section>
    <section className="sec alt"><div className="wrap">
      <span className="lbl">Stewardship</span>
      <h2 className="h2 sf" style={{ maxWidth: "20ch" }}>This is not a transaction. We don&rsquo;t leave.</h2>
      <Road />
    </div></section>
    <Voices />
    <section className="prod" aria-label="The product"><div className="wrap" data-rv>
      <div className="phead"><span className="cap">The product</span><h2 className="sf">Built beside the people who use it every day.</h2></div>
      <div className="pgrid">
        <article>
          <div className="demo dsteps"><span className="from">20</span><span className="arr">steps &rarr;</span><span className="to">1</span></div>
          <h3 className="sf">Built from real desks.</h3>
          <p>Features start with a director telling us what took twenty steps. We make it take one.</p>
        </article>
        <article>
          <div className="demo dnote"><span className="to2">To Linda Chen</span><span className="ln" /><span className="ln s" /><span className="ln m" /><span className="snd">Send</span><span className="cur" aria-hidden="true" /></div>
          <h3 className="sf">A person sends every word.</h3>
          <p>Steward finds who needs you and drafts the note. Nothing reaches a donor without your click.</p>
        </article>
        <article>
          <div className="demo dopen"><b>$57,656.70</b><span className="g1"><i>Fenwick Holloway Trust</i><i>$2,500.00</i></span><span className="g1"><i>Margaret Reyes</i><i>$250.00</i></span><span className="g1"><i>Daniel Thornton</i><i>$100.00</i></span></div>
          <h3 className="sf">Every number opens.</h3>
          <p>Click any total and see the gifts behind it. Steward never states a cause it can&rsquo;t show you.</p>
        </article>
      </div>
      <small className="made">Sample names and figures, made up for this page</small>
    </div></section>
    <section className="pledge" aria-label="How we run the company"><div className="wrap" data-rv>
      <span className="cap">How we run the company</span>
      <h2 className="sf">We hold ourselves to what we ask of you.</h2>
      <ol>{COMPANY.map(([b, t], k) => <li key={b}><span className="rn">{["I.", "II.", "III."][k]}</span><p><b>{b}</b> {t}</p></li>)}</ol>
      <div className="sign"><span className="sig sf">Jonathan Atkinson</span><span>Founder, Steward</span></div>
      <Next href={BOOK_HREF} label="Book a conversation" alt={["/about", "Who we are"]} />
    </div></section>
  </>;
}
