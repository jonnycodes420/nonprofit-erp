// client/src/pages/GiveOther.jsx · FIX-70. WHAT A GIVING PAGE'S ADDRESS CAN OPEN BESIDES GIVING: the fundraiser sign-up, a team, an
// event's tickets, one membership level. Moved out of Donate.jsx word for word and fetched only by the link that opens it, so a
// donor who came to give downloads none of it (tests/page-budget.test.js holds the first load).
import { leaveForPayment, useHeldLink } from "../lib/leaveForPayment";   // FIX-322
import { useState, useEffect } from "react";
import { API } from "../lib/apiBase";
import { T, baseInp, fmtMoney } from "./publicTheme";
import { errorMessage } from "../lib/domainError";
import { displayDate } from "../../../shared/displayDate";
import { ProgressBar } from "./giveParts";
import { useFault, isEmail } from "../lib/formFault";   // FIX-298
import AmountInput, { amountsOk } from "../components/inputs/AmountInput";   // FIX-70 item 4: the one money box

// FIX-298: who is buying or joining. Tickets and memberships used to do nothing at all when a box was empty.
function nameAndEmail(fault, first, last, email) {
  const box = !first.trim() ? "first" : !last.trim() ? "last" : !isEmail(email) ? "email" : null;
  if (box) fault.say("Please fill in your name and email.", box);
  return !box;
}

// A "Start your own fundraiser" modal, shown only on a parent Giving Page
// (never the org-wide page, never an existing personal fundraiser page —
// peer_fundraisers always belong to exactly one giving_pages row). Zero
// account setup by design: on success the supporter is redirected straight
// to their new live page, and a "manage your fundraiser" link is emailed
// as the entire auth model for editing it later (see ManageFundraiser.jsx).
// PARITY-2 Part 2: `initialTeamId` is "Join a team": the modal opens with
// that team already picked (from a team's own page, or a row on the Teams
// board), and `joining` with no team picks the first one. A page that asks for
// approval answers `pending`, and the modal says so instead of sending the
// supporter to a page that is not public yet.
export function StartFundraiserModal({ orgSlug, pageSlug, th, onClose, onCreated, initialTeamId = "", joining = false }) {
  const [form, setForm] = useState({ name: "", email: "", personalGoalAmount: "", story: "", imageUrl: "" });
  const [saving, setSaving] = useState(false);
  const fault = useFault();
  const [opener] = useState(() => document.activeElement);   // the cursor goes back to what opened this
  useEffect(() => () => { if (opener && opener.focus) opener.focus(); }, [opener]);
  const [pendingNote, setPendingNote] = useState("");
  const inp = { ...baseInp };
  // BUILD-103 Part 1 — JOIN A TEAM, OR START ONE. One screen: the teams on
  // this campaign come back from a public read, and "on my own" is the first
  // option because most people are.
  const [teams, setTeams] = useState([]);
  const [teamChoice, setTeamChoice] = useState(initialTeamId || "");     // "" solo · id · "new"
  const [newTeam, setNewTeam] = useState({ name: "", goalAmount: "" });
  useEffect(() => {
    fetch(`${API}/org/${orgSlug}/giving-page/${pageSlug}/teams`)
      .then(r => r.ok ? r.json() : { teams: [] })
      .then(d => {
        const list = d.teams || [];
        setTeams(list);
        if (joining && !initialTeamId && list.length) setTeamChoice(c => c || list[0].id);
      })
      .catch(() => setTeams([]));
  }, [orgSlug, pageSlug, joining, initialTeamId]);

  async function submit(e) {
    e.preventDefault();
    if (!amountsOk(form.personalGoalAmount, teamChoice === "new" ? newTeam.goalAmount : "")) return; if (!form.name.trim() || !isEmail(form.email)) { fault.say("Please enter your name and email.", form.name.trim() ? "email" : "name"); return; }
    setSaving(true); fault.say("");
    try {
      const body = { ...form };
      if (teamChoice === "new") { body.teamName = newTeam.name; body.teamGoalAmount = newTeam.goalAmount; }
      else if (teamChoice) body.teamId = teamChoice;
      const r = await fetch(`${API}/org/${orgSlug}/giving-page/${pageSlug}/fundraisers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Could not start your fundraiser.");
      if (d.pending) { setPendingNote((d.pendingSentence || "Your page is waiting for approval. The link to manage it is in your email.") + (d.demoNote ? " " + d.demoNote : "")); setSaving(false); return; }
      onCreated(d);
    } catch (e) {
      fault.say(errorMessage(e));
      setSaving(false);
    }
  }

  return (
    <div onKeyDown={e => { if (e.key === "Escape") onClose(); }} style={{ position: "fixed", inset: 0, background: "rgba(26,26,26,0.5)", zIndex: 500, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      {pendingNote ? (
        <div data-testid="fundraiser-pending" role="dialog" aria-label="Your page is waiting for approval" style={{ background: T.white, borderRadius: 18, padding: "26px 24px", width: 440, maxWidth: "calc(100vw - 32px)", boxShadow: "0 8px 40px rgba(0,0,0,0.18)" }}>
          <div style={{ fontSize: 18, fontWeight: 800, color: T.ink, fontFamily: th.serif, marginBottom: 8 }}>Thank you. Your page is waiting for approval</div>
          <div style={{ fontSize: 14, color: T.ink2, lineHeight: 1.6, marginBottom: 16 }}>{pendingNote}</div>
          <button type="button" autoFocus onClick={onClose} style={{ background: th.button, border: "none", borderRadius: 10, padding: "10px 18px", color: th.buttonFg, fontSize: 14, fontWeight: 700, cursor: "pointer" }}>Close</button>
        </div>
      ) : (
      <form onSubmit={submit} noValidate role="dialog" aria-label={joining || initialTeamId ? "Join a team" : "Start your own fundraiser"} style={{ background: T.white, borderRadius: 18, padding: "26px 24px", width: 440, maxWidth: "calc(100vw - 32px)", maxHeight: "calc(100vh - 32px)", overflowY: "auto", boxShadow: "0 8px 40px rgba(0,0,0,0.18)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
          <div style={{ fontSize: 18, fontWeight: 800, color: T.ink, fontFamily: th.serif }}>{joining || initialTeamId ? "Join a team" : "Start your own fundraiser"}</div>
          <button type="button" aria-label="Close" onClick={onClose} style={{ background: "none", border: "none", fontSize: 20, cursor: "pointer", color: T.ink3, lineHeight: 1 }}>×</button>
        </div>
        <div style={{ fontSize: 13, color: T.ink3, marginBottom: 18, lineHeight: 1.5 }}>
          Get your own personal page to share with friends and family. No account needed.
        </div>

        <label htmlFor="pf-name" style={{ display: "block", fontSize: 12, fontWeight: 600, color: T.ink3, marginBottom: 4 }}>Your name</label>
        <input id="pf-name" autoFocus autoComplete="name" {...fault.box("name")} value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} style={{ ...inp, marginBottom: 12 }} required />

        <label htmlFor="pf-email" style={{ display: "block", fontSize: 12, fontWeight: 600, color: T.ink3, marginBottom: 4 }}>Your email</label>
        <div style={{ fontSize: 11, color: T.ink3, marginBottom: 4 }}>We'll send your "manage fundraiser" link here, keep it, there's no password.</div>
        <input id="pf-email" type="email" autoComplete="email" {...fault.box("email")} value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} style={{ ...inp, marginBottom: 12 }} required />

        <label htmlFor="pf-team" style={{ display: "block", fontSize: 12, fontWeight: 600, color: T.ink3, marginBottom: 4 }}>A team (optional)</label>
        <select id="pf-team" value={teamChoice} onChange={e => setTeamChoice(e.target.value)} style={{ ...inp, marginBottom: teamChoice === "new" ? 8 : 12 }}>
          <option value="">On my own</option>
          {teams.map(t => <option key={t.id} value={t.id}>Join {t.name}</option>)}
          <option value="new">Start a new team…</option>
        </select>
        {teamChoice === "new" && <>
          <input value={newTeam.name} onChange={e => setNewTeam(t => ({ ...t, name: e.target.value }))} aria-label="Team name" placeholder="Team name" style={{ ...inp, marginBottom: 8 }} />
          <AmountInput value={newTeam.goalAmount} onChange={e => setNewTeam(t => ({ ...t, goalAmount: e.target.value }))} aria-label="Team goal in dollars (optional)" placeholder="Team goal ($, optional)" style={{ ...inp, marginBottom: 12 }} />
        </>}

        <label htmlFor="pf-goal" style={{ display: "block", fontSize: 12, fontWeight: 600, color: T.ink3, marginBottom: 4 }}>Personal goal ($, optional)</label>
        <AmountInput id="pf-goal" value={form.personalGoalAmount} onChange={e => setForm(f => ({ ...f, personalGoalAmount: e.target.value }))} placeholder="e.g. 500" style={{ ...inp, marginBottom: 12 }} />

        <label htmlFor="pf-story" style={{ display: "block", fontSize: 12, fontWeight: 600, color: T.ink3, marginBottom: 4 }}>Your story (optional)</label>
        <textarea id="pf-story" value={form.story} onChange={e => setForm(f => ({ ...f, story: e.target.value }))} rows={3} placeholder="Tell people why this cause matters to you." style={{ ...inp, resize: "vertical", marginBottom: 12 }} />

        <label htmlFor="pf-photo" style={{ display: "block", fontSize: 12, fontWeight: 600, color: T.ink3, marginBottom: 4 }}>Photo URL (optional)</label>
        <input id="pf-photo" value={form.imageUrl} onChange={e => setForm(f => ({ ...f, imageUrl: e.target.value }))} placeholder="https://…" style={{ ...inp, marginBottom: 6 }} />

        {fault.words && <div {...fault.alert} style={{ background: T.terra100, border: "1px solid "+T.terra200, borderRadius: 10, padding: "10px 14px", fontSize: 13, color: T.terra700, marginTop: 10 }}>{fault.words}</div>}

        <button type="submit" disabled={saving}
          style={{ width: "100%", marginTop: 14, background: saving ? T.bg3 : th.button, border: "none", borderRadius: 12, padding: "13px", color: saving ? T.ink3 : th.buttonFg, fontSize: 14, fontWeight: 800, cursor: saving ? "not-allowed" : "pointer" }}>
          {saving ? "Creating your page…" : "Create my fundraiser →"}
        </button>
      </form>
      )}
    </div>
  );
}


// BUILD-98 (switch) Part 4 — TICKETS. `/give/:orgSlug?event=<id>`. The page
// sends a LEVEL and a QUANTITY; the server prices them, so what is charged is
// the level's price and nothing the page computed. The deductible part is
// stated before she pays, because a receipt that surprises somebody afterwards
// is a receipt that gets a phone call.
export function TicketsPage({ orgSlug, eventId, th, BASE, card }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [levelId, setLevelId] = useState("");
  const [qty, setQty] = useState(1);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [payHref, setPayHref] = useState("");   // FIX-322
  const payLink = useHeldLink(payHref, levelId, qty, firstName, lastName, email);
  const fault = useFault();
  useEffect(() => {
    fetch(`${API}/org/${orgSlug}/event/${encodeURIComponent(eventId)}/public`)
      .then(r => r.ok ? r.json() : Promise.reject(new Error("This event is not open for tickets.")))
      .then(d => { setData(d); const first = (d.levels || []).find(l => l.remaining !== 0); if (first) setLevelId(first.id); })
      .catch(e => setErr(errorMessage(e, "This event is not open for tickets.")));
  }, [orgSlug, eventId]);
  if (err) return <div style={BASE}><div style={{ ...card, padding: 28, color: T.ink }}>{err}</div></div>;
  if (!data) return <div style={BASE}><div style={{ color: T.ink3, fontSize: 14 }}>Loading…</div></div>;
  if (data.closed) return (
    <div style={BASE}>
      <div style={{ ...card, width: "100%", maxWidth: 520, padding: 28, display: "flex", flexDirection: "column", gap: 14 }} data-testid="tickets-closed">
        <div style={{ fontSize: 13, color: T.ink3 }}>{data.orgName}</div>
        <div style={{ fontSize: 26, color: T.ink, fontFamily: th.serif }}>{data.event.name}</div>
        <div style={{ fontSize: 14, color: T.ink3 }}>{displayDate(data.event.date)||data.event.date}{data.event.location ? ` · ${data.event.location}` : ""}</div>
        <div style={{ fontSize: 15, color: T.ink, lineHeight: 1.6 }}>{data.closed}</div>
      </div>
    </div>);
  const lvl = (data.levels || []).find(l => l.id === levelId);
  const total = lvl ? lvl.price * qty : 0, deductible = lvl ? lvl.deductible * qty : 0;
  const who = () => nameAndEmail(fault, firstName, lastName, email);
  const buy = async e => {
    e.preventDefault();
    if (!lvl) return;
    if (!who()) return;
    setBusy(true); setPayHref(""); fault.say("");
    try {
      const r = await fetch(`${API}/donate/${orgSlug}`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventLevelId: lvl.id, quantity: qty, firstName, lastName, email, frequency: "once" }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Something went wrong.");
      setPayHref(await leaveForPayment(j.url) || "");
    } catch (e2) { fault.say(errorMessage(e2, "Something went wrong. Please try again.")); setBusy(false); }
  };
  const inp = { width: "100%", boxSizing: "border-box", border: `1px solid ${T.bg3}`, borderRadius: 10, padding: "11px 12px", fontSize: 15, color: T.ink, background: T.pureWhite };
  return (
    <div style={BASE}>
      <form onSubmit={buy} noValidate style={{ ...card, width: "100%", maxWidth: 520, padding: 28, display: "flex", flexDirection: "column", gap: 14 }} data-testid="tickets-page">
        <div style={{ fontSize: 13, color: T.ink3 }}>{data.orgName}</div>
        <div style={{ fontSize: 26, color: T.ink, fontFamily: th.serif }}>{data.event.name}</div>
        <div style={{ fontSize: 14, color: T.ink3 }}>{displayDate(data.event.date)||data.event.date}{data.event.location ? ` · ${data.event.location}` : ""}</div>
        {data.event.description && <div style={{ fontSize: 15, color: T.ink, lineHeight: 1.6 }}>{data.event.description}</div>}
        {(data.levels || []).map(l => (
          <label key={l.id} style={{ display: "flex", gap: 10, alignItems: "center", border: `1px solid ${levelId === l.id ? th.primary : T.bg3}`, borderRadius: 10, padding: "10px 12px", cursor: l.remaining === 0 ? "not-allowed" : "pointer", opacity: l.remaining === 0 ? 0.5 : 1 }}>
            <input type="radio" name="level" checked={levelId === l.id} disabled={l.remaining === 0} onChange={() => setLevelId(l.id)} />
            <span style={{ flex: 1, fontSize: 15, color: T.ink }}>{l.name}</span>
            <span style={{ fontSize: 15, color: T.ink, fontWeight: 700 }}>{l.remaining === 0 ? "Sold out" : fmtMoney(l.price)}</span>
          </label>))}
        <label style={{ fontSize: 14, color: T.ink, display: "flex", gap: 8, alignItems: "center" }}>How many
          <input type="number" min={1} max={50} value={qty} onChange={e => setQty(Math.max(1, Math.min(50, Number(e.target.value) || 1)))} style={{ ...inp, width: 80 }} /></label>
        {lvl && <div style={{ fontSize: 14, color: T.ink, lineHeight: 1.6 }} data-testid="tickets-deductible">
          {fmtMoney(total)} in all. {lvl.deductible < lvl.price
            ? `${fmtMoney(total - deductible)} of that is the value of what you receive, so ${fmtMoney(deductible)} is tax-deductible.`
            : "All of it is tax-deductible."}
        </div>}
        <div style={{ display: "flex", gap: 10 }}>
          <input placeholder="First name" aria-label="First name" autoComplete="given-name" {...fault.box("first")} value={firstName} onChange={e => setFirstName(e.target.value)} style={inp} />
          <input placeholder="Last name" aria-label="Last name" autoComplete="family-name" {...fault.box("last")} value={lastName} onChange={e => setLastName(e.target.value)} style={inp} />
        </div>
        <input placeholder="Email" aria-label="Email" type="email" autoComplete="email" {...fault.box("email")} value={email} onChange={e => setEmail(e.target.value)} style={inp} />
        {fault.words && <div {...fault.alert} style={{ fontSize: 14, color: T.ink }}>{fault.words}</div>}
        {payLink ? <a data-testid="pay-continue" href={payLink} target="_top" rel="noopener" style={{ background: th.primary, color: th.onPrimary || T.pureWhite, borderRadius: 10, padding: "13px", fontSize: 16, fontWeight: 700, textAlign: "center", textDecoration: "none" }}>Continue to payment</a> :
        <button type="submit" disabled={(busy && !payHref) || !lvl} title={lvl ? undefined : "Choose a ticket first"} style={{ background: th.primary, color: th.onPrimary || T.pureWhite, border: "none", borderRadius: 10, padding: "13px", fontSize: 16, fontWeight: 700, cursor: busy && !payHref ? "wait" : "pointer" }}>
          {busy && !payHref ? "One moment…" : lvl ? `Buy ${qty === 1 ? "ticket" : qty + " tickets"}` : "Choose a ticket"}
        </button>}
      </form>
    </div>
  );
}

// BUILD-101 Part 4 — MEMBERSHIP. `/give/:orgSlug?membership=<levelId>`. Like
// tickets: the page sends a LEVEL, the server prices it, and the deductible
// part is stated before she pays. A 12-month level may renew itself each
// year; that is her choice, said plainly, and cancelling is hers too.
export function MembershipPage({ orgSlug, levelId, th, BASE, card }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [autoRenew, setAutoRenew] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [payHref, setPayHref] = useState("");   // FIX-322
  const payLink = useHeldLink(payHref, autoRenew, firstName, lastName, email);
  const fault = useFault();
  useEffect(() => {
    fetch(`${API}/org/${orgSlug}/membership/${encodeURIComponent(levelId)}/public`)
      .then(r => r.ok ? r.json() : Promise.reject(new Error("This membership is not available.")))
      .then(setData)
      .catch(e => setErr(errorMessage(e, "This membership is not available.")));
  }, [orgSlug, levelId]);
  if (err && !data) return <div style={BASE}><div style={{ ...card, padding: 28, color: T.ink }}>{err}</div></div>;
  if (!data) return <div style={BASE}><div style={{ color: T.ink3, fontSize: 14 }}>Loading…</div></div>;
  const l = data.level;
  const who = () => nameAndEmail(fault, firstName, lastName, email);
  const join = async e => {
    e.preventDefault();
    if (!who()) return;
    setBusy(true); setPayHref(""); fault.say("");
    try {
      const r = await fetch(`${API}/donate/${orgSlug}`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ membershipLevelId: l.id, firstName, lastName, email, frequency: autoRenew ? "annual" : "once" }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Something went wrong.");
      setPayHref(await leaveForPayment(j.url) || "");
    } catch (e2) { fault.say(errorMessage(e2, "Something went wrong. Please try again.")); setBusy(false); }
  };
  const inp = { width: "100%", boxSizing: "border-box", border: `1px solid ${T.bg3}`, borderRadius: 10, padding: "11px 12px", fontSize: 15, color: T.ink, background: T.pureWhite };
  return (
    <div style={BASE}>
      <form onSubmit={join} noValidate style={{ ...card, width: "100%", maxWidth: 520, padding: 28, display: "flex", flexDirection: "column", gap: 14 }} data-testid="membership-page">
        <div style={{ fontSize: 13, color: T.ink3 }}>{data.orgName}</div>
        <div style={{ fontSize: 26, color: T.ink, fontFamily: th.serif }}>{l.name} membership</div>
        <div style={{ fontSize: 15, color: T.ink }}>{fmtMoney(l.price)} · {l.termLabel}{l.scope === "household" ? " · for your household" : ""}</div>
        {l.benefits.length > 0 && <ul style={{ margin: 0, paddingLeft: 20, fontSize: 15, color: T.ink, lineHeight: 1.6 }}>{l.benefits.map((b, i) => <li key={i}>{b}</li>)}</ul>}
        <div style={{ fontSize: 14, color: T.ink, lineHeight: 1.6 }} data-testid="membership-deductible">
          {l.fmv > 0 ? `${fmtMoney(l.fmv)} of that is the value of what you receive, so ${fmtMoney(l.deductible)} is tax-deductible.` : "All of it is tax-deductible."}
        </div>
        {l.autoRenew && <label style={{ fontSize: 14, color: T.ink, display: "flex", gap: 8, alignItems: "flex-start" }}>
          <input type="checkbox" checked={autoRenew} onChange={e => setAutoRenew(e.target.checked)} />
          <span>Renew automatically each year at {fmtMoney(l.price)}. You can cancel any time.</span></label>}
        <div style={{ display: "flex", gap: 10 }}>
          <input placeholder="First name" aria-label="First name" autoComplete="given-name" {...fault.box("first")} value={firstName} onChange={e => setFirstName(e.target.value)} style={inp} />
          <input placeholder="Last name" aria-label="Last name" autoComplete="family-name" {...fault.box("last")} value={lastName} onChange={e => setLastName(e.target.value)} style={inp} />
        </div>
        <input placeholder="Email" aria-label="Email" type="email" autoComplete="email" {...fault.box("email")} value={email} onChange={e => setEmail(e.target.value)} style={inp} />
        {fault.words && <div {...fault.alert} style={{ fontSize: 14, color: T.ink }}>{fault.words}</div>}
        {payLink ? <a data-testid="pay-continue" href={payLink} target="_top" rel="noopener" style={{ background: th.primary, color: th.onPrimary || T.pureWhite, borderRadius: 10, padding: "13px", fontSize: 16, fontWeight: 700, textAlign: "center", textDecoration: "none" }}>Continue to payment</a> :
        <button type="submit" disabled={busy && !payHref} style={{ background: th.primary, color: th.onPrimary || T.pureWhite, border: "none", borderRadius: 10, padding: "13px", fontSize: 16, fontWeight: 700, cursor: busy && !payHref ? "wait" : "pointer" }}>
          {busy && !payHref ? "One moment…" : `Join for ${fmtMoney(l.price)}`}
        </button>}
      </form>
    </div>
  );
}

// A TEAM'S PAGE. `/give/:orgSlug/:pageSlug?team=<slug>`, a mode of the
// campaign page and not a path segment, so it can never collide with a
// fundraiser's own slug. Captain, members with what each has raised, the
// team's total against its goal, and "Join this team".
export function TeamPage({ orgSlug, pageSlug, teamSlug, th, BASE, card, onJoin }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    fetch(`${API}/org/${orgSlug}/giving-page/${pageSlug}/team/${encodeURIComponent(teamSlug)}/public`)
      .then(r => (r.ok ? r.json() : Promise.reject(new Error("This team could not be found."))))
      .then(setData)
      .catch(e => setErr(errorMessage(e, "This team could not be found.")));
  }, [orgSlug, pageSlug, teamSlug]);
  if (err) return <div style={BASE}><div style={{ ...card, padding: 28, color: T.ink }}>{err} <a href={`/give/${orgSlug}/${pageSlug}`} style={{ color: th.primary }}>Back to the campaign</a></div></div>;
  if (!data) return <div style={BASE}><div style={{ color: T.ink3, fontSize: 14 }}>Loading…</div></div>;
  const t = data.team;
  return (
    <div style={BASE}>
      <div data-testid="p2p-team-page" style={{ width: "100%", maxWidth: 480, display: "flex", flexDirection: "column", gap: 14 }}>
        <a href={`/give/${orgSlug}/${pageSlug}`} style={{ fontSize: 12, fontWeight: 700, color: th.primary, textDecoration: "none" }}>← Part of {data.givingPage.title}</a>
        <div style={{ textAlign: "center" }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: T.ink3, marginBottom: 6 }}>A team fundraising for {data.orgName}</div>
          <h1 style={{ margin: 0, fontSize: 26, fontWeight: 800, color: T.ink, fontFamily: th.serif }}>{t.name}</h1>
          {t.captain && <div style={{ fontSize: 13, color: T.ink2, marginTop: 6 }}>Captain: <a href={`/give/${orgSlug}/${pageSlug}/${t.captain.slug}`} style={{ color: th.primary, fontWeight: 700 }}>{t.captain.name}</a></div>}
        </div>
        <div style={{ ...card, padding: "18px 22px" }}>
          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, marginBottom: 10 }}>
            <div style={{ fontSize: 20, fontWeight: 800, color: th.primary, fontFamily: th.serif }}>{fmtMoney(t.raisedAmount)}</div>
            {t.goalAmount > 0 && <div style={{ fontSize: 13, color: T.ink3 }}>of {fmtMoney(t.goalAmount)} team goal</div>}
          </div>
          <ProgressBar raised={t.raisedAmount} goal={t.goalAmount} th={th} />
          <div style={{ fontSize: 12, color: T.ink3, marginTop: 8, lineHeight: 1.55 }}>{t.sentence}</div>
        </div>
        <div style={{ ...card, padding: "14px 18px" }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: T.ink2, marginBottom: 8 }}>{t.members.length} {t.members.length === 1 ? "member" : "members"}</div>
          {t.members.map((m, i) => (
            <a key={m.slug} href={`/give/${orgSlug}/${pageSlug}/${m.slug}`} data-testid="p2p-team-member"
              style={{ display: "flex", gap: 10, padding: "8px 0", borderTop: i > 0 ? "1px solid " + T.bg3 : "none", textDecoration: "none" }}>
              <span style={{ flex: 1, fontSize: 13, fontWeight: 700, color: T.ink }}>{m.name}{m.isCaptain ? <span style={{ fontWeight: 600, color: T.ink3 }}> · captain</span> : null}</span>
              <span style={{ fontSize: 13, fontWeight: 800, color: th.primary }}>{fmtMoney(m.raisedAmount)}</span>
            </a>
          ))}
          {!t.members.length && <div style={{ fontSize: 13, color: T.ink3 }}>Nobody on this team has a page yet.</div>}
        </div>
        <button type="button" onClick={() => onJoin(t.id)} data-testid="p2p-join-this-team"
          style={{ background: th.button, color: th.buttonFg, border: "none", borderRadius: 10, padding: "13px 0", fontSize: 16, fontWeight: 700, cursor: "pointer", fontFamily: th.sans }}>
          Join this team
        </button>
        <div style={{ fontSize: 12.5, color: T.ink3, textAlign: "center", lineHeight: 1.5 }}>
          To give, open a member&rsquo;s page above, or <a href={`/give/${orgSlug}/${pageSlug}#give-form`} style={{ color: th.primary }}>give to the campaign</a>.
        </div>
      </div>
    </div>
  );
}
