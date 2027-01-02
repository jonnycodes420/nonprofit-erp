// TRUST-2 · the pages a careful buyer reads before signing: is it up (/status),
// who else touches our data (/subprocessors), how do we answer a donor who asks
// (/your-data), and the data processing agreement (/dpa), which stays a draft
// until an attorney has read it.
import { useEffect, useState } from "react";
import { Hero, FaqS, FinalCta } from "../lib";
import { API } from "../../api";
import { downloadFile } from "../../lib/downloadFile";   // HOUSE-2: it always says what happened
import { SUBPROCESSORS, WHEN_WORDS, SCREENING_NOTE } from "../../../../shared/subprocessors.js";

// HONEST-4 item 1: a line with nothing real to measure (no live connection in a real org) shows no
// status word and no percentage, the way HubSpot leaves a status blank. Its sentence says why.
// SAFE-3 item 1: "silent" is a check family with nothing measured in over a day; its words carry N.
// HONEST-9 item 3: "quiet" ran and passed with nothing to measure: working, and its sentence says it is quiet.
const STATE_WORDS = { up: "Working", quiet: "Working, quiet", degraded: "Slower or partly affected", down: "Not working", unknown: "", silent: "Silent" };
const STATE_DOT = { up: "var(--emerald, #0D5C3A)", quiet: "var(--emerald, #0D5C3A)", degraded: "#C9A84C", down: "#0F1A12", unknown: "#D4CFC6", silent: "#C9A84C" };
const fmtDay = d => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export function Status() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    // HONEST-7 item 5: read again every minute, so a page left open all night says what the checks say now.
    const read = () => fetch(`${API}/status/summary`, { cache: "no-store" }).then(r => r.json()).then(x => { setD(x); setErr(""); })
      .catch(() => setErr("The status service did not answer. If this page cannot reach Steward, Steward itself may be down."));
    read();
    const t = setInterval(read, 60000);
    return () => clearInterval(t);
  }, []);
  // HONEST-6 item 1: the bars' days and the heading come from the server, from the same stored checks; the
  // heading says when nothing was checked instead of a blanket all-clear.
  const days = [];
  const last = d && d.lastDay ? Date.parse(d.lastDay + "T00:00:00Z") : Date.now();
  for (let i = 89; i >= 0; i--) { const t = new Date(last - i * 864e5); days.push(t.toISOString().slice(0, 10)); }
  const head = d && d.heading;
  return <>
    <Hero eyebrow="Status" crumbs={[["Status"]]} h={head ? head.h : "Steward <b>status.</b>"}
      lede={`${d && d.checksCadence ? `Each service is checked ${d.checksCadence}, measured from the checks it stored. ` : ""}The bars are the last 90 days, and every percentage is counted from those stored checks.`} noCta />
    <section style={{ paddingTop: 0 }}><div className="wrap" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {err && <p>{err}</p>}
      {d && d.lastCheckedAt && <p data-testid="status-last-checked" style={{ margin: 0, opacity: 0.8 }}>Last checked {new Date(d.lastCheckedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" })} ET.</p>}
      {head && head.note && <p data-testid="status-heading-note" style={{ margin: 0 }}>{head.note}</p>}
      {d && d.incidents.filter(i => !i.resolved_at).map(i => (
        <div key={i.id} className="card" style={{ borderLeft: "3px solid #C9A84C" }}>
          <h4>{i.title}</h4>
          {i.updates.map((u, k) => <p key={k} style={{ margin: "6px 0" }}><b>{new Date(u.created_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</b> · {u.body}</p>)}
        </div>))}
      {d && d.services.map(s => {
        const byDay = Object.fromEntries(s.days.map(x => [x.day, x]));
        return (
          <div key={s.key} className="card" data-service={s.key}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "baseline" }}>
              <h4 style={{ margin: 0 }}><span aria-hidden style={{ display: "inline-block", width: 10, height: 10, borderRadius: 99, background: STATE_DOT[s.state], marginRight: 8 }} />{s.label}</h4>
              <span data-status-word={s.state}>{s.state === "silent" && s.silent ? `${s.silent.words}${s.silent.since ? `, since ${s.silent.since}` : ""}` : STATE_WORDS[s.state]}{s.uptime != null && s.state !== "unknown" && s.state !== "silent" ? ` · ${s.uptime}% since ${new Date(s.since).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}` : ""}</span>
            </div>
            <p style={{ margin: "6px 0 10px", opacity: 0.8 }}>{s.says}{s.detail ? ` ${s.detail}` : ""}{s.gap ? ` ${s.gap}` : ""}{s.dayRule ? ` ${s.dayRule}` : ""}</p>
            {/* HONEST-10 item 1: each dip in the last two weeks, with what its stored checks said. */}
            {s.dips && s.dips.length > 0 && <ul data-testid="status-dips" style={{ margin: "0 0 10px", paddingLeft: 18, opacity: 0.8 }}>
              {s.dips.map(x => <li key={x.day + x.kind}>{x.words}</li>)}
            </ul>}
            <div role="img" aria-label={`${s.label}, last 90 days`} style={{ display: "grid", gridTemplateColumns: "repeat(90, 1fr)", gap: 2 }}>
              {days.map(day => {
                const x = byDay[day];
                const color = !x || !x.measured ? "#E8E4DB" : x.down ? "#0F1A12" : x.up < x.measured ? "#C9A84C" : "#0D5C3A";
                return <span key={day} title={x && x.words ? `${fmtDay(day)}: ${x.words}` : d.checksBegan && day < String(d.checksBeganDay || d.checksBegan).slice(0, 10) ? `${fmtDay(day)}: before checks began` : `${fmtDay(day)}: no checks stored`} style={{ height: 26, borderRadius: 2, background: color }} />;
              })}
            </div>
          </div>);
      })}
      {d && <p style={{ opacity: 0.8 }}>{d.sentence} This page runs on the same servers as Steward, so if Steward is down this page is too.</p>}
      {d && d.incidents.filter(i => i.resolved_at).length > 0 && <div className="card"><h4>Resolved in the last two weeks</h4>
        {d.incidents.filter(i => i.resolved_at).map(i => <p key={i.id}><b>{i.title}</b> · resolved {new Date(i.resolved_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</p>)}</div>}
    </div></section>
  </>;
}

export function Subprocessors() {
  return <>
    <Hero eyebrow="Security and trust" crumbs={[["Why Steward"], ["Security and trust", "/security"], ["Subprocessors"]]} h="Who else touches <b>your data.</b>"
      lede="Every company that receives your organization's or your donors' information when you use Steward, what it gets and why. Built from Steward's own code." noCta />
    <section style={{ paddingTop: 0 }}><div className="wrap"><div className="cards">
      {SUBPROCESSORS.map(s => <div className="card" key={s.name}><h4>{s.name}</h4><p>{s.what}</p><p style={{ opacity: 0.8 }}>{s.why} {WHEN_WORDS[s.when]}.</p></div>)}
    </div><p style={{ marginTop: 28 }}>{SCREENING_NOTE}</p></div></section>
    <FinalCta />
  </>;
}

export function YourData() {
  return <>
    <Hero eyebrow="Security and trust" crumbs={[["Why Steward"], ["Security and trust", "/security"], ["Your data and donors' data"]]} h="Your data, and <b>your donors' data.</b>"
      lede="How you get everything out, how you answer a donor who asks what you hold or asks to be forgotten, and how to reach us." noCta />
    <section style={{ paddingTop: 0 }}><div className="wrap prose" style={{ maxWidth: 760 }}>
      <h3>Take everything with you</h3>
      <p>An owner or admin can download everything Steward holds for your organization, every table, in one file, from Settings, Security, Download everything. Passwords and sign-in secrets are left out. Spreadsheets of donors and gifts are under Settings, Your data.</p>
      <h3>When a donor asks what you hold</h3>
      <p>Open their record, choose More, then Export this person's data. You get one file with their profile, gifts, pledges, receipts, notes, the emails and meetings logged with them, events, volunteer hours and their opt-outs. Only owners and admins can do this, and the download is recorded in your audit log.</p>
      <h3>When a donor asks to be forgotten</h3>
      <p>Open their record, choose More, then Erase this person at the bottom of that menu, and type ERASE to confirm. Their name, contact details, notes, tags, photo and every logged email, meeting and conversation are removed for good, including the copies of their name on ledger lines and receipt records. Their gifts stay on your books with no name, on their own line in Finance. Your totals no longer count them. Receipts already issued keep their number and amount, without the name.</p>
      <p>Two things stay, on purpose. If they asked not to be emailed, their address stays on your do-not-email list, so they are never emailed again by accident. And your audit log keeps the history of changes made before the erasure; it records that the erasure happened and who did it, never what was erased.</p>
      <p>One thing to check yourself. Steward can't read names inside scans or photos, and doesn't look in files attached to other people's emails. If you keep any on somebody else's record, or uploaded one, it may still name the person you erased.</p>
      <h3>Reach us</h3>
      <p>Write to <a href="mailto:jonathan@stewardapp.dev">jonathan@stewardapp.dev</a>. A person reads every message.</p>
      <p>See also: <a href="/subprocessors">who else touches your data</a> and <a href="/security">security and trust</a>.</p>
    </div></section>
    <FaqS items={[["Can we undo an erasure?", "No. It asks twice because it cannot be undone."], ["Can anything still name them?", "A scan or photo, or a file attached to somebody else's email, may. Steward can't read names inside scans or photos and doesn't look in those attachments, so check them yourself."], ["Do the donor's gifts disappear?", "No. They stay on your books with no name, on their own line in Finance. Your totals no longer count them. Receipts already issued keep their number and amount, without the name."]]} />
    <FinalCta />
  </>;
}

export function Dpa() {
  const [d, setD] = useState(null);
  useEffect(() => {
    const tok = (() => { try { return localStorage.getItem("npe_token"); } catch { return null; } })();
    fetch(`${API}/legal/dpa`, { headers: tok ? { Authorization: "Bearer " + tok } : {} }).then(r => r.json()).then(setD).catch(() => setD({ published: false }));
  }, []);
  const pdf = () => downloadFile("/legal/dpa.pdf", "steward-data-processing-agreement.pdf");
  return <>
    <Hero eyebrow="Security and trust" crumbs={[["Why Steward"], ["Security and trust", "/security"], ["Data processing agreement"]]} h="Data processing <b>agreement.</b>"
      lede={d && d.sections ? (d.draft ? `${d.label}. Not published.` : "The terms under which Steward processes your organization's data.") : "The terms under which Steward will process your organization's data."} noCta />
    <section style={{ paddingTop: 0 }}><div className="wrap prose" style={{ maxWidth: 760 }}>
      {!d && <p>Loading.</p>}
      {d && !d.sections && <p>{d.sentence}</p>}
      {d && d.sections && <>
        {d.draft && <p style={{ borderLeft: "3px solid #C9A84C", paddingLeft: 12 }}><b>{d.label}.</b> Only a super-admin can see this page until it is published.</p>}
        <p><button type="button" className="btn" onClick={pdf}>Download the PDF</button></p>
        {d.sections.map(s => <div key={s.h}><h3>{s.h}</h3>{(s.p || []).map((p, i) => <p key={i}>{p}</p>)}{s.list && <ul>{s.list.map(li => <li key={li}>{li}</li>)}</ul>}</div>)}
      </>}
    </div></section>
  </>;
}
