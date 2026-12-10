// LANDING-6 items 3, 4 and 5 · WHO WE ARE (/about), HOW WE HELP (/how-we-help) and THE STEWARD
// WAY (/steward-way). Every word, photo and crop is the approved prototype's.
import { useEffect, useRef, useState } from "react";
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
export const TEAM_FRONT = [
  { name: "Jonathan Atkinson", role: "Founder", src: "/team/founder.webp", color: "/team/founder-color.webp", alt: "Portrait of Jonathan, Steward's founder",
    bio: "Jonathan has a heart for nonprofits and the work of development. From Wilmore, Kentucky, he leads the product, stays close to every partner, and comes home to his wife, Anna Belle, and their dog, Poppy." },
  { name: "Wes Doyle", role: "Director of partnerships", src: "/team/strategist.webp", color: "/team/strategist-color.webp", alt: "Portrait of Wes, Steward's director of partnerships", pos: "50% 8%",
    bio: "From Lexington, Kentucky, Wes felt called to serve nonprofits. With a communication degree from Asbury University, he learns your organization, brings your records over and makes sure no relationship gets lost." },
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
      p="Your relationships, your resources and your time. We serve you through software, coaching and training, so you can fulfill the mission of your organization and go to the next level." />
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
      p="A state-of-the-art CRM with a managed, white-glove migration, plus coaching and training. Every partner is different, so we serve each one in a unique way, shaped around what your community needs to thrive." />
    <section className="sec"><div className="wrap">
      <article className="card c1" style={{ "--i": 0 }} data-rv>
        <div className="txt">
          <h3 className="sf">The CRM</h3>
          <p>A state-of-the-art CRM with every donor, gift and conversation in one place. Each morning Steward names the few people who need you today, with the reason beside every name.</p>
          <ul><li>A managed, white-glove migration: we move your records in for you</li><li>Thank-you notes and receipts drafted, sent by you</li><li>Reports your board can read in a minute</li></ul>
        </div>
        <div className="vis">
          <Today />
        </div>
      </article>
      <article className="card c2" style={{ "--i": 1 }} data-rv>
        <div className="txt">
          <h3 className="sf">Coaching and consulting</h3>
          <p>Coaching that starts by listening, then looks under the hood at how you raise money. When your plan needs more, we bring in experienced voices in fundraising and vision.</p>
          <ul><li>It starts with an assessment of where you are</li><li>Then a growth plan of your own</li><li>Then six to twelve months walking it with you</li></ul>
        </div>
        <div className="vis"><Pic k="paint" alt="Volunteers painting a wall together" sizes="(max-width: 860px) 100vw, 620px" /></div>
      </article>
      <article className="card c3" style={{ "--i": 2 }} data-rv>
        <div className="txt">
          <h3 className="sf">Training</h3>
          <p>A course in the Steward way that your team takes at its own pace, and a gathering every quarter for everyone we serve, already part of what you pay for.</p>
          <ul><li>Fundraising and vision, taught by people who do both</li><li>Or a day on site with your whole team</li></ul>
        </div>
        <div className="vis"><Pic k="arttable" alt="A table covered in paintings and paints" sizes="(max-width: 860px) 100vw, 620px" /></div>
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
  ["The assessment", "We come in and learn where you really are before we suggest anything."],
  ["The process", "Your team and ours work through the Steward way together."],
  ["The growth plan", "A plan of your own, built from your real needs and not from a template."],
  ["We walk with you", "Coaching continues while you put it to work, with the CRM keeping every relationship underneath it."],
];
const PRACTICES = [
  ["Thank every gift within 48 hours.", "A fast, personal thank-you is the strongest signal that a gift was seen."],
  ["Call first-time donors before you ask again.", "A first gift is a question. A call is the answer that earns a second one."],
  ["Start each week with who needs you.", "Ten minutes on Monday with the people Steward names, before the week fills up."],
  ["Notice drift before it becomes a lapse.", "Reach out when a faithful giver goes quiet, not a year later."],
  ["Tell donors what their gift did.", "One story of impact, sent by a person, does more than another appeal."],
  ["Keep one record per person.", "Gifts, volunteer hours and conversations in one place, so no one has to remember alone."],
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
      p="It's how we coach and how we teach: a human way of solving problems, built on real people's needs and not on how things have always been done." />
    <section className="sec"><div className="wrap">
      <span className="lbl">How we walk with you</span>
      <Road />
    </div></section>
    <Voices />
    <section className="sec"><div className="wrap" data-rv>
      <span className="lbl">Steward best practices</span>
      <h2 className="h2 sf" style={{ maxWidth: "18ch" }}>Simple habits that keep <em className="g">every relationship alive.</em></h2>
      <div className="bp">{PRACTICES.map(([b, s]) => <div key={b}><b>{b}</b><span>{s}</span></div>)}</div>
    </div></section>
    <section className="sec alt"><div className="wrap" data-rv>
      <span className="lbl">Our process, built for nonprofits</span>
      <h2 className="h2 sf" style={{ maxWidth: "20ch" }}>Design thinking, shaped around <em className="g">how nonprofits really raise money.</em></h2>
      <ol className="dt">{DESIGN.map(([b, s]) => <li key={b}><b>{b}</b><span>{s}</span></li>)}</ol>
      <Next href={BOOK_HREF} label="Book a conversation" alt={["/about", "Who we are"]} />
    </div></section>
  </>;
}
