// home/HomeCards.jsx · HOME-7 items 3 and 4. MAJOR GIFTS AND PLANNED GIVING, AND THE RAIL.
//
// Major gifts shows only when the org has Major Gifts turned on (NAV-2); its
// figures are the Major Gifts page's (GET /major-gifts/dashboard, read by
// server/reports/homeCards.js). Planned giving shows for every org with at least
// one sign: the deck's Planned tab, its count and its top three. The rail, top
// to bottom: Today, Year-end so far, Year-end statements (December and January), Thank-yous, Retention, Your givers and
// Connections. Each figure opens its rows and says its sentence.
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { retryImport } from "../../lib/lazyRetry";
import { orgTodayCivil } from "../../lib/orgToday";
import { T, STAGES } from "../shared";
import { Figure } from "../Figure";
import { DonorLink } from "../RecordLink";
import { fmtWhole } from "../../lib/money";

// YEAREND-1: year-end statements, for an admin, in December and January only; the rest of the year its code never loads.
const YearEndReadyCard = lazy(() => retryImport(() => import("./YearEndReadyCard")));
// Nor until the rail is near the screen: on a phone it is below the fold, so Home's first look downloads none of it.
function YearEndStatements(props) {
  const at = useRef(null), [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (near) return undefined;
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) setNear(true); }, { rootMargin: "300px" });
    io.observe(at.current);
    return () => io.disconnect();
  }, [near]);
  return near ? <Suspense fallback={null}><YearEndReadyCard {...props} /></Suspense> : <i ref={at} aria-hidden="true" />;
}
const statementSeason = () => ["12", "01"].includes(String(orgTodayCivil()).slice(5, 7));

const DEF = { fontSize: 12.5, lineHeight: 1.45, color: T.ink3, margin: "4px 0 0" };
const LNK = { background: "none", border: "none", padding: 0, color: T.greenText, fontWeight: 700, fontSize: 13.5, cursor: "pointer", fontFamily: "inherit", textAlign: "left" };
const NAME = { background: "none", border: "none", padding: 0, fontFamily: "inherit", fontSize: 14, color: T.ink, fontWeight: 700, cursor: "pointer", textAlign: "left" };
const BIG = { fontFamily: "var(--font-serif)", fontSize: 28, lineHeight: 1.1, color: T.ink };
const LI = { padding: "10px 0", borderTop: "1px solid " + T.hair, fontSize: 14 };
const EYEBROW = { fontSize: 12, fontWeight: 700, color: T.ink2, marginBottom: 6 };
const RAIL = { border: "1px solid " + T.bg3, borderRadius: 14, padding: "12px 16px", background: T.white };
const money = c => fmtWhole((Number(c) || 0) / 100);
const stageWord = s => (STAGES.find(x => x.id === s) || { label: s }).label;
const plural = (n, one, many) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? one : many}`;

// One line per person: the ask (its stage, amount, close day) and the next move (its day, or how late).
const shortDay = d => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const lateWords = n => `${n === 1 ? "1 day" : n + " days"} late`;
function majorLine(p) {
  const parts = [];
  // FIX-66 item 4: while their move is to thank (or confirm), the card says so and shows no ask (shared/numbers/nextMove.js).
  if (p.held) return [p.heldMove === "check" ? "Confirm the gift's amount first" : p.heldMove === "wait" ? "Show them what their first gift did" : p.heldMove === "coming" ? "A gift of theirs is on its way" : /^marked/.test(p.heldMove || "") ? "Marked do not ask for money" : "Thank them first",
    p.askCents != null ? /^marked/.test(p.heldMove || "") ? `${money(p.askCents)} on file` : `the ${money(p.askCents)} ask waits` : null, p.late ? lateWords(p.late) : null].filter(Boolean).join(" · ");
  if (p.askCents != null) parts.push(`${p.askStage || "Open ask"} ${money(p.askCents)}${p.closeOn ? `, answer by ${shortDay(p.closeOn)}` : ""}`);
  else if (p.stage) parts.push(stageWord(p.stage));
  if (p.move) parts.push(`${p.move}${p.moveDue ? ` ${shortDay(p.moveDue)}` : ""}`);
  if (p.late) parts.push(lateWords(p.late));
  return parts.join(" · ");
}

function Head({ title, link, onLink }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10 }}>
      <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: T.ink }}>{title}</h3>
      {link && <button type="button" style={LNK} onClick={onLink}>{link}</button>}
    </div>
  );
}

export function MajorPlanned({ cards, planned, onNavigate, openProfile, onSeePlanned }) {
  const mj = cards && cards.major;
  if (!mj && !planned) return null;
  // TRUST-3 item 2: the card counts every fundraiser's board, so it says so on its face and opens the board on All
  // portfolios (the board itself defaults to My portfolio: that was the whole of 836 vs 718).
  const toMg = () => onNavigate && onNavigate("majorgifts", { scope: "all" });
  return (
    <div className="home-pair" data-testid="home-major-planned">
      {mj && <section className="home-card" data-testid="home-major">
        <Head title={<>Major gifts <span data-testid="home-major-scope" style={{ fontSize: 13, fontFamily: "var(--font-sans)", fontWeight: 500, color: T.ink2 }}>· All portfolios</span></>} link="Open the pipeline" onLink={toMg} />
        <div style={{ display: "flex", gap: 28, flexWrap: "wrap", marginTop: 12 }}>
          <div><button type="button" style={{ ...NAME, ...BIG, fontWeight: 400 }} onClick={toMg} title={mj.open.definition || undefined} data-testid="home-major-open" data-cents={mj.open.cents}>{money(mj.open.cents)}</button>
            <div style={DEF}>{mj.open.cents > 0 ? `in open asks${mj.open.people ? ` across ${plural(mj.open.people, "person", "people")}` : ""}` : "in open asks"}</div></div>
          <div><button type="button" style={{ ...NAME, ...BIG, fontWeight: 400 }} onClick={toMg} title={mj.yes.definition || undefined} data-testid="home-major-yes" data-cents={mj.yes.cents}>{money(mj.yes.cents)}</button>
            <div style={DEF}>{mj.yes.words || (mj.yes.gifts > 0 ? `said yes this fiscal year, ${plural(mj.yes.gifts, "gift", "gifts")}` : "Nobody has said yes yet this fiscal year.")}</div></div>
        </div>
        {mj.stages.length > 0 && <div style={{ marginTop: 14 }}>
          <div aria-hidden style={{ display: "flex", height: 8, borderRadius: 4, overflow: "hidden", gap: 2 }}>
            {mj.stages.map(s => <span key={s.stage} style={{ flex: s.n, background: (STAGES.find(x => x.id === s.stage) || {}).color || T.greenDk }} />)}
          </div>
          <div style={{ fontSize: 13, color: T.ink2, marginTop: 6, lineHeight: 1.5 }}>
            {mj.stages.map((s, i) => <span key={s.stage}>{i > 0 && " · "}<Figure variant="inline" value={s.n} label={`Prospects in ${stageWord(s.stage)}`} definition={mj.stagesDefinition} source={s.source} figureKey={"home-stage-" + s.stage} why={false} /> {stageWord(s.stage).toLowerCase()}</span>)}
            {mj.lapsed && <span data-testid="home-major-lapsed">{" · beside it, "}<Figure variant="inline" value={mj.lapsed.n} label="Marked Lapsed" definition={mj.stagesDefinition} source={mj.lapsed.source} figureKey="home-stage-lapsed" why={false} /> marked Lapsed</span>}
          </div>
          {mj.stagesSentence && <div style={DEF} data-testid="home-major-stages-sentence">{mj.stagesSentence}</div>}
        </div>}
        {/* HOME-8: people in the pipeline (an open ask or a planned next move), soonest or most overdue first */}
        <div style={{ marginTop: 10 }}>
          {!mj.next.length && <div data-testid="home-major-none" style={{ ...LI, color: T.ink2 }}>No open asks yet. <button type="button" style={LNK} onClick={toMg}>Open the pipeline</button> to add one.</div>}
          {mj.next.map(p => (
            <div key={p.donorId} data-testid="home-major-person" style={LI}><DonorLink id={p.donorId} onOpen={() => openProfile(p.donorId)} className="attn-donor-name" style={{ ...NAME, textDecoration: "none" }}>{p.name}</DonorLink>
              <div style={{ fontSize: 13, color: T.ink2, marginTop: 2 }}>{majorLine(p)}</div></div>
          ))}
        </div>
      </section>}
      {planned && <section className="home-card" data-testid="home-planned">
        <Head title="Planned giving" link={planned.count > 0 ? `See all ${planned.count.toLocaleString("en-US")}` : null} onLink={onSeePlanned} />
        <div style={{ display: "flex", gap: 28, flexWrap: "wrap", marginTop: 12 }}>
          {/* MONEY-5 item 3: the planned gifts on file, the profile's own rule (server/majorGifts/plannedOnFile.js) */}
          {planned.onFile > 0 && <div data-testid="home-planned-on-file"><span style={BIG}><Figure variant="inline" value={planned.onFile} label="Planned gifts on file" definition={planned.onFileSentence} source={planned.onFileSource} figureKey="home-planned-on-file" why={false} /></span>
            <div style={DEF}>{planned.onFile === 1 ? "has a planned gift" : "have a planned gift"} on file</div></div>}
          {planned.bequests > 0 && <div><span style={BIG}><Figure variant="inline" value={planned.bequests} label="Told you you're in their will" source={planned.bequestSource} figureKey="home-bequests" why={false} /></span>
            <div style={DEF}>{planned.bequests === 1 ? "has" : "have"} told you you're in their will</div></div>}
          {planned.count > 0 && <div><button type="button" style={{ ...NAME, ...BIG, fontWeight: 400 }} onClick={onSeePlanned} data-testid="home-planned-count">{planned.count.toLocaleString("en-US")}</button>
            <div style={DEF}>{planned.count === 1 ? "shows a sign" : "show a sign"} worth a conversation</div></div>}
        </div>
        <p style={{ ...DEF, marginTop: 10 }}>{planned.count > 0 ? planned.definition : planned.onFileSentence}</p>
        <div style={{ marginTop: 6 }}>
          {planned.top.map(p => (
            <div key={p.donorId} style={LI}><DonorLink id={p.donorId} onOpen={() => openProfile(p.donorId)} className="attn-donor-name" style={{ ...NAME, textDecoration: "none" }}>{p.name}</DonorLink>
              <div style={{ fontSize: 13, color: T.ink2, marginTop: 2 }}>{p.sign}</div></div>
          ))}
        </div>
      </section>}
    </div>
  );
}

// ── THE RAIL ───────────────────────────────────────────────────────────────
const timeOf = at => new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

export function RailCards({ cards, taskCounts, tasksIn = true, owners, OwnersCard, onNavigate, openProfile, isAdmin, isReadOnly }) {   // FIX-78: tasksIn, the tasks read has finished
  if (!cards) return null;
  const { meetings = [], yearEnd: ye, thankYous: ty, retention: rt, connections: cn = [] } = cards;
  // NUMBERS-13 item 3: the card's tasks are the Tasks page's Today and Overdue, the same read the sidebar's badge makes
  // (GET /tasks/counts?scope=mine, shared/numbers/taskDue.js). It said "Nothing due today" over Tasks' Today 6, Overdue 67.
  const tc = taskCounts && !taskCounts.failed ? taskCounts : null;
  const dueToday = tc ? tc.today || 0 : 0, overdue = tc ? tc.overdue || 0 : 0;
  const taskWord = n => `${n.toLocaleString("en-US")} ${n === 1 ? "task" : "tasks"}`;
  return <>
    <div data-testid="home-today" style={RAIL}>
      {/* FIX-72 item 2: the label is what the card counts: with nothing due or booked today and tasks past due, it is Overdue. */}
      <div data-testid="home-today-label" style={{ ...EYEBROW, ...(!dueToday && !meetings.length && overdue > 0 ? { color: T.brassText || T.gold } : {}) }}>{!dueToday && !meetings.length && overdue > 0 ? "Overdue" : "Today"}</div>
      {(dueToday > 0 || overdue > 0) && <div data-testid="home-today-tasks" data-today={dueToday} data-overdue={overdue} style={{ fontSize: 13.5, color: T.ink, padding: "2px 0 6px" }}>
        {dueToday > 0 && <button type="button" data-testid="home-today-due" style={{ ...LNK, fontSize: 13.5 }} onClick={() => onNavigate && onNavigate("tasks", { view: "today", scope: "mine" })}>{taskWord(dueToday)} due today</button>}
        {dueToday > 0 && overdue > 0 && <span style={{ color: T.ink3 }}> · </span>}
        {overdue > 0 && <button type="button" data-testid="home-today-overdue" style={{ ...LNK, fontSize: 13.5, color: T.brassText || T.gold }} onClick={() => onNavigate && onNavigate("tasks", { view: "overdue", scope: "mine" })}>{overdue.toLocaleString("en-US")} overdue</button>}
        <div style={{ fontSize: 12, color: T.ink3, marginTop: 2 }}>Your tasks, as Tasks counts them.</div>
      </div>}
      {!meetings.length ? (!(dueToday > 0 || overdue > 0) && <div data-testid="home-today-none" style={{ fontSize: 13.5, color: T.ink2 }}>{tc ? "Nothing due today." : tasksIn ? "Your tasks did not load." : "Still loading"}</div>)
        : meetings.map(m => (
          <div key={m.id} style={{ display: "flex", gap: 10, padding: "6px 0", fontSize: 13.5 }}>
            <span style={{ flex: "0 0 52px", color: T.ink2, fontVariantNumeric: "tabular-nums" }}>{m.startsAt ? timeOf(m.startsAt) : ""}</span>
            <span style={{ flex: 1, minWidth: 0 }}>{m.people.length ? <>{m.title ? m.title.replace(m.people[0].name, "").trim() || "Meeting with" : "Meeting with"} <DonorLink id={m.people[0].id} onOpen={() => openProfile(m.people[0].id)} className="attn-donor-name" style={{ ...NAME, fontSize: 13.5, textDecoration: "none" }}>{m.people[0].name}</DonorLink>
              <div style={{ color: T.ink3, fontSize: 12.5, marginTop: 2 }}>Gave {m.people[0].source ? <Figure variant="inline" kind="money" whole value={m.people[0].cents / 100} label={`${m.people[0].name}: given this fiscal year`} source={m.people[0].source} figureKey="home-today-gave" why={false} /> : money(m.people[0].cents)} this year. Open their page before you go.</div></> : m.title}</span>
          </div>
        ))}
      <button type="button" style={{ ...LNK, marginTop: 6 }} onClick={() => onNavigate && onNavigate("calendar")}>Open calendar</button>
    </div>
    {ye && <div data-testid="home-year-end" style={RAIL}>
      <div style={EYEBROW}>{ye.inSeason ? "Year-end so far" : "Year-end, last season"}</div>
      {/* FIX-74 item 2: the big number says what it counts, so the goal line under it never reads as a second answer */}
      <div data-testid="home-year-end-what" style={{ fontSize: 12.5, color: T.ink2, marginTop: 2 }}>All giving since Nov 1, every fund</div>
      <div style={BIG}><Figure variant="inline" kind="money" whole value={ye.cents / 100} label="All giving since Nov 1, every fund" definition={ye.sentence} source={ye.source} figureKey="home-year-end" why={false} /></div>
      <p style={DEF}>Last year by this date: <Figure variant="inline" kind="money" whole value={ye.lastCents / 100} label="Last year by this date" source={ye.lastSource} figureKey="home-year-end-last" why={false} />.</p>
      {ye.goal && <div style={{ marginTop: 8 }}>
        <div aria-hidden style={{ height: 6, borderRadius: 3, background: T.bg2, overflow: "hidden" }}><span style={{ display: "block", height: "100%", width: Math.min(100, ye.goal.pct) + "%", background: T.greenDk }} /></div>
        {/* LEDGER-1 item 3: the bar is the goal's own raised against its own goal, said as such; never the
            since-Nov-1 total above beside a percent of something else. */}
        <p style={DEF} data-testid="home-year-end-goal">{ye.goal.name && ye.goal.sentence.startsWith(ye.goal.name + ":") ? <><strong style={{ color: T.ink, fontWeight: 700 }}>{ye.goal.name}</strong>{ye.goal.sentence.slice(ye.goal.name.length)}</> : ye.goal.sentence}</p>
      </div>}
    </div>}
    {isAdmin && statementSeason() && <YearEndStatements onNavigate={onNavigate} style={RAIL} eyebrow={EYEBROW} />}
    {ty && <div data-testid="home-rail-thanks" style={RAIL}>
      <div style={EYEBROW}>Thank-yous</div>
      <div><span style={BIG}><Figure variant="inline" value={ty.n} label="Gifts waiting to be thanked" definition={ty.definition} source={ty.source} figureKey="home-thanks-rail" why={false} /></span> <span style={{ fontSize: 13.5, color: T.ink2 }}>{ty.n === 1 ? "gift waiting for a thank-you" : "gifts waiting for a thank-you"}</span></div>
      {/* FIX-70 item 2: their dollars, the same backlog as the count; the figure opens the same gifts. */}
      {ty.n > 0 && <div data-testid="home-rail-thanks-cents" style={{ fontSize: 13.5, color: T.ink2, marginTop: 2 }}><span style={{ fontWeight: 700, color: T.ink }}><Figure variant="inline" kind="money" value={ty.cents / 100} label="Dollars waiting to be thanked" definition={ty.definition} source={{ ...ty.source, params: { ...ty.source.params, measure: "sum" } }} figureKey="home-thanks-rail-cents" why={false} /></span> not thanked yet</div>}
      <p style={DEF}>{ty.sentence}</p>
      {/* FIX-86 item 1: the older gifts still to thank are said here too, and the button opens their list */}
      {ty.n > 0 && ty.before && ty.before.sentence && <p style={DEF} data-testid="home-rail-thanks-before">{ty.before.sentence}</p>}
      {(ty.n > 0 || (ty.before && ty.before.n > 0)) && <button type="button" style={{ ...LNK, marginTop: 6 }} onClick={() => onNavigate && onNavigate("fundraising", { frSection: "acknowledgments" })}>Open the thank-yous</button>}
    </div>}
    {/* HOME-8: Retention hides only when nobody gave last year; on thin data it shows the counts and says why there is no rate */}
    {rt && rt.prior > 0 && <div data-testid="home-retention" data-thin={rt.rate == null ? "1" : undefined} style={RAIL}>
      <div style={EYEBROW}>Retention</div>
      {rt.rate != null
        ? <div><span style={BIG}><Figure variant="inline" kind="percent" value={rt.rate} suffix="%" label="Retention" source={rt.source} figureKey="home-retention" why={false} /></span> <span style={{ fontSize: 13.5, color: T.ink2 }}>of last year's givers gave again</span></div>
        : <div><span style={BIG}><Figure variant="inline" value={rt.retained} label="Gave again this year" source={{ key: "retention-retained", params: {} }} figureKey="home-retention-retained" why={false} /> of <Figure variant="inline" value={rt.prior} label="Gave last year" source={{ key: "retention-prior", params: {} }} figureKey="home-retention-prior" why={false} /></span> <span style={{ fontSize: 13.5, color: T.ink2 }}>last-year givers gave again</span></div>}
      <p style={DEF}>{rt.sentence}{rt.floorWhy ? " " + rt.floorWhy : ""}</p>
    </div>}
    {!isReadOnly && OwnersCard && <OwnersCard owners={owners} isAdmin={isAdmin} onNavigate={onNavigate} />}
    {cn.length > 0 && <div data-testid="home-connections" style={RAIL}>
      <div style={EYEBROW}>Connections</div>
      {cn.map(c => {
        const att = c.state === "attention";
        return (
          // HONEST-5 item 2: the line is the card's own proof line from the server, the Connections page's words.
          <div key={c.id} data-testid="home-connection" data-state={c.state || ""} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "6px 0", fontSize: 13.5, borderTop: "1px solid " + T.hair, ...(att ? { borderLeft: "3px solid " + T.gold, paddingLeft: 8 } : {}) }}>
            <span style={{ fontWeight: 600, color: T.ink }}>{c.label}</span>
            <span style={{ color: att ? T.ink : T.ink3, textAlign: "right" }}>{att ? <button type="button" style={{ ...LNK, fontSize: 13 }} onClick={() => onNavigate && onNavigate("settings", { section: "connections" })}>{c.words}</button> : c.last || c.words}</span>
          </div>
        );
      })}
      {/* FIX-76 item 2: the card's own action opens Connections. The automatic-email line below is its own card. */}
      <button type="button" data-testid="home-connections-open" style={{ ...LNK, fontSize: 13, marginTop: 8 }}
        onClick={() => onNavigate && onNavigate("settings", { section: "connections" })}>Open Connections</button>
    </div>}
  </>;
}
