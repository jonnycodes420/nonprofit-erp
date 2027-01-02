import { useState, useEffect, useRef, Fragment } from "react";
import { fundsToOffer } from "../lib/fundsToOffer";   // FIX-170: funds put away are not offered
import { useChanged } from "../lib/changes";
import { useLive, useLiveRev } from "../lib/liveRead";   // FEEL-1, FRESH-3: every Finance panel re-reads after a money write
import { filteredEmptySentence } from "../../../shared/filteredEmpty.js";   // FLOWS-13 item 4
import { statusLabel } from "../../../shared/grantShape.js";   // FIX-313: a stage by its name, never its key
import { MailTypeSwitches } from "./MailTypes";   // SEND-GATE-2: the same switch as Settings
import RemoveMenu from "./RemoveMenu"; // FIX-41: a fund's Remove, on the funds list only
import { RestrictedView } from "./RestrictedView";
import { groupTxns, SplitGiftRow, FundFootRow } from "./finance/TxnSplit";   // FLOWS-11
import { DepositDeskCard } from "./finance/DepositDesk";   // FIX-86 item 5
import { T, activeMark, fmt, fmtFull, fmtWhole, Card, EmptyState, SectionLabel, PageTitle, SectionTabs, interactive, Modal } from "./shared";
import { askConfirm } from "./ConfirmDialog";
import { askAndRemove, offerRemovalUndo } from "../lib/removeThrough";   // TRASH-1: a transaction's Delete asks in removal.js's words; Undo brings it back
import { apiFetch } from "../api";
import { downloadFile } from "../lib/downloadFile";   // HOUSE-2: it always says what happened
import { readStored, staleSentence } from "../lib/storedAsk";
import { track } from "../lib/analyticsDoor";   // ANALYTICS-1
import { usePeopleById } from "../lib/people";
import { OPEN_GRANT_STATUSES, findOpenGrantMatch, findDonorMatch } from "../lib/financeMatch";
import { errorMessage } from "../lib/domainError";
import { sendAsking } from "../lib/farOutside";   // SAFE-6 item 3: "log it as a gift" asks like the gift form
import { CASH_ON_HAND_SENTENCE, stripeBalanceSentence } from "../../../shared/payoutReconcile.js";
import { displayDate, displayDateShort, civilYear, displayMonthDay } from "../../../shared/displayDate";
import { DonorLink, RecordLink } from "./RecordLink";
import { tabHref, urlParam } from "../lib/appUrls";
import { countLabel } from "../../../shared/countWords.js";
import { fyLabelFromEnd } from "../../../shared/fiscalPeriod.js";
import { budgetVarianceText, budgetMonthsElapsed } from "../lib/budgetWords";
// POLISH-4: a budget line that needs her eye is brass, as overdue is; red is
// only for a destructive confirm (the four-colour rule).
const BEHIND = T.brassText;
import { orgTodayCivil } from "../lib/orgToday";
import { RecurringView } from "./RecurringGiving";   // GIFTS-2: recurring giving is findable from Finance
import MergeFunds from "./finance/MergeFunds"; import WaitingToConfirm from "./finance/WaitingToConfirm";   // TRUTH-3: funds are a managed list; FIX-66 item 1
import PostToBooks from "./finance/PostToBooks";   // LEDGER-3: a waiting gift can post, with Undo
import { FinFundCards, Definitions4, BridgeLine } from "./finance/FundCards";   // NUMBERS-8: the fund cards and their dialog, one module
import { Figure } from "./Figure";   // TRUTH-3: the ledger's three figures open their gifts
import UnrecordedCharges from "./finance/UnrecordedCharges";   // FIX-86 item 4
import PayoutLineWho from "./finance/PayoutLineWho";   // HONEST-11 item 4: an unmatched charge records as a gift
import BooksMorning from "./finance/BooksMorning";   // BOOKS-1: QuickBooks this morning
import LedgerFoot from "./finance/LedgerFoot";   // NUMBERS-11 item 3: the gifts in no bucket, so the three foot
import DateInput from "./inputs/LazyDateInput";   // POLISH-6: the one date box, loaded when first shown
import { ConnectionLines, FlowWord } from "./connections/flowParts";   // HONEST-1, HONEST-2
import { ledgerAmountProblem } from "../lib/amountCheck";   // INPUT-1
import { lineView, ledgerTotals, byAmount } from "../../../shared/numbers/ledgerTotals";
import WaitingAge, { TxnCompare } from "./finance/WaitingAge";   // SCOPE-1 items 1 and 4
import { displayName as fundDisplayName, isImportedCode } from "../../../shared/numbers/fundScope";   // SCOPE-1 item 3: one name per fund
import { TYPE_OPTIONS as TXN_TYPES, typeMatches, scopeSentence as txnScopeSentence, compare as txnCompare } from "../../../shared/numbers/txnScope";   // SCOPE-1 item 1   // NUMBERS-13 item 1: one rule for a line and the totals row
import { parseAmountQuery, inRange, PLACEHOLDER as TXN_SEARCH_HINT } from "../../../shared/numbers/amountQuery";   // FIX-65 item 4: "250", "$250.00", "250-300"
import { parseDateQuery, onDates } from "../../../shared/numbers/dateQuery";   // FIX-101: "Mar 15", "Mar 2026", "Jan 1 to Mar 31"
import AmountInput from "./inputs/AmountInput";   // FIX-70 item 4: the one money box
import { amountsOk, amountReads } from "../lib/amountInput";

// ── Constants ──────────────────────────────────────────────────────────────
// POLISH-5: the empty ledger's second sentence, one text node with its first.
const FIN_CONNECT = "Connect Stripe and online gifts post here on their own, or log a transaction by hand.";
// Account-type accents for the ledger's account badge, palette tokens only.
const TYPE_COLOR = { asset:T.ink, liability:T.brassText, net_asset:T.ink, revenue:T.ink, expense:T.ink3 };   // FIX-2 C: a category is a word, not a green or a red

// FIX-1 E — every number on screen has a sentence. Cash on hand is the
// ledger's, not the bank's and not Stripe's, and it says so: the sentence is
// CASH_ON_HAND_SENTENCE in shared/payoutReconcile.js, one string for the
// screen and the suite.

// (BUILD-12) The Overview narrative headline was removed as page-subtitle
// clutter — it duplicated the stat cards. Its one non-duplicated number, the
// vs-prior-period revenue delta, now lives on the Revenue stat card caption
// (`revDeltaCaption`, computed in the Finance component). The pure-function
// guard cases still live in tests/finance-overview.test.js as a unit.

// Money in = income (ink); money out = expense (brass,
// needs-attention). One convention used everywhere in this tab.
const TXN_YEARS = () => [0,1,2,3,4].map(k => new Date().getFullYear() - k);   // the years the Transactions box offers
const IN = T.ink;   // FIX-2 C — money in reads ink; emerald is the one action
const OUT = T.brassText;   // FIX-85: money going out is not an error, so it is never red

// Where a ledger row came from — badged in the unified Transactions ledger.
const SOURCE_META = {
  online: { label:"Online · Stripe", color:T.greenText, bg:T.wash },
  gift:   { label:"Gift",            color:T.ink, bg:T.bg2 },
  import:  { label:"Import",         color:T.ink3,    bg:T.bg2 },
  manual: { label:"Manual",          color:T.ink3,    bg:T.bg2 },
  grant:  { label:"Grant · Award",   color:T.greenText, bg:T.wash },
};
// A row carrying grant_id IS a grant award's single ledger booking — badge it
// as such even when it entered as a manual row later adopted by the award.
const sourceMeta = (s, grantId) => (grantId ? SOURCE_META.grant : (SOURCE_META[s] || SOURCE_META.manual));

// ── Shared style helpers ───────────────────────────────────────────────────
const inp = { background:T.bg, border:"1px solid "+T.bg3, borderRadius:8, padding:"8px 11px", color:T.ink, fontSize:13, outline:"none", width:"100%", boxSizing:"border-box" };
const btn = (bg=T.greenDk,fg=T.onFill) => ({ background:bg, border:"none", borderRadius:8, padding:"9px 16px", color:fg, fontSize:13, fontWeight:700, cursor:"pointer" });
const ghostBtn = { background:T.bg, border:"1px solid "+T.bg3, borderRadius:8, padding:"8px 14px", color:T.ink3, fontSize:12, cursor:"pointer" };

// Read-only gate for write buttons — matches the app-wide isReadOnly pattern.
const RO_TIP = "Reactivate your subscription to make changes.";
const writeBtn = (isReadOnly, style) => ({
  ...style,
  ...(isReadOnly ? { opacity:0.5, cursor:"not-allowed" } : {}),
});

// ── FundModal ──────────────────────────────────────────────────────────────
function FundModal({ fund, onSave, onClose }) {
  const [form, setForm] = useState(
    fund
      ? { name: fund.name, description: fund.description || "", restricted: !!fund.restricted, public_name: fund.public_name || "" }
      : { name:"", description:"", restricted:false, public_name:"" }
  );
  const set = k => e => setForm(p => ({ ...p, [k]: e.target.value }));
  return (
    <Modal onClose={onClose} width={400} backdrop="rgba(0,0,0,0.4)" blur={false} zIndex={1000} padding={28}
      dialogStyle={{borderRadius:16}}>
      <div style={{display:"flex",flexDirection:"column",gap:14}}>
        <div style={{ fontSize:15, fontWeight:700, color:T.ink }}>{fund ? "Edit fund" : "New fund"}</div>
        <div>
          <div style={{ fontSize:11, color:T.ink3, marginBottom:4 }}>Fund name</div>
          <input value={form.name} onChange={set("name")} placeholder="e.g. General Operating" style={inp}/>
        </div>
        <div>
          <div style={{ fontSize:11, color:T.ink3, marginBottom:4 }}>Description</div>
          <input value={form.description} onChange={set("description")} placeholder="Purpose of this fund" style={inp}/>
        </div>
        <div>
          <div style={{ fontSize:11, color:T.ink3, marginBottom:4 }}>Name donors see</div>
          <input value={form.public_name} onChange={set("public_name")} placeholder="e.g. our new training boat" style={inp}/>
          <div style={{ fontSize:11, color:T.ink3, marginTop:4, lineHeight:1.45 }}>Donors only ever read this name. Leave it blank and their letters and pages won&rsquo;t name the fund. A thank-you for your general fund says &ldquo;where it&rsquo;s needed most.&rdquo;</div>
        </div>
        <label style={{ display:"flex", alignItems:"center", gap:8, fontSize:13, color:T.ink, cursor:"pointer" }}>
          <input type="checkbox" checked={form.restricted} onChange={e => setForm(p => ({ ...p, restricted: e.target.checked }))}/>
          Restricted fund (donor or grant restricted)
        </label>
        <div style={{ display:"flex", gap:8, justifyContent:"flex-end" }}>
          <button style={ghostBtn} onClick={onClose}>Cancel</button>
          <button style={btn()} onClick={() => onSave(form)}>Save</button>
        </div>
      </div>
    </Modal>
  );
}

// ── TransactionModal ───────────────────────────────────────────────────────
// Entity-routing FIX (2026-08-04): the Vendor/Donor field is entity-aware.
// Type-ahead searches this org's donors AND open grant asks; money-in that
// names a foundation with an open ask routes to the EXISTING grant-award flow
// (the award stamp IS the ledger entry — no manual row inserted), money-in
// from a known donor offers the gift flow (the gift chain stamps the ledger
// once). Free text stays for true vendors. Declining a prompt logs the manual
// row as typed.
function TransactionModal({ accounts, funds, onSave, onRouted, onClose }) {
  const today = orgTodayCivil();   // MOPUP-1: the org's day, not the UTC day
  const [form, setForm] = useState({ date:today, description:"", vendorDonor:"", amount:"", type:"income", accountId:"", fundId:"", notes:"" });
  const [linked, setLinked] = useState(null);           // { kind:'donor'|'grant', entity }
  const [sugs, setSugs] = useState(null);               // { donors, grants } | null
  const [sugsOpen, setSugsOpen] = useState(false);
  const [routing, setRouting] = useState(null);         // { kind:'grant'|'donor', entity } | null
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [amtErr, setAmtErr] = useState("");   // INPUT-1: said under the amount, keeping what she typed
  const set = k => e => setForm(p => ({ ...p, [k]: e.target.value }));
  // INPUT-1: the server's refusal is said under the amount, not lost to the console.
  const save = async payload => {
    try { await onSave(payload); }
    catch (e) { setAmtErr(errorMessage(e, "The entry was not saved.")); }
  };
  const filtered = accounts.filter(a => a.active !== false && a.type === (form.type === "income" ? "revenue" : "expense"));

  // Debounced org-scoped lookup (donors + open grants) as the name is typed.
  useEffect(() => {
    const q = form.vendorDonor.trim();
    if (linked || q.length < 2) { setSugs(null); setSugsOpen(false); return; }
    let alive = true;
    const t = setTimeout(() => {
      Promise.all([
        apiFetch(`/donors?search=${encodeURIComponent(q)}&limit=5`).catch(() => null),
        apiFetch(`/grants?search=${encodeURIComponent(q)}&limit=8`).catch(() => []),
      ]).then(([d, g]) => {
        if (!alive) return;
        const donors = Array.isArray(d) ? d : (d?.donors || []);
        const grants = (Array.isArray(g) ? g : []).filter(x => OPEN_GRANT_STATUSES.has(x.status));
        setSugs({ donors, grants });
        setSugsOpen(donors.length > 0 || grants.length > 0);
      });
    }, 220);
    return () => { alive = false; clearTimeout(t); };
  }, [form.vendorDonor, linked]);

  const pickDonor = d => { setLinked({ kind:"donor", entity:d }); setForm(p => ({ ...p, vendorDonor:d.name })); setSugsOpen(false); };
  const pickGrant = g => { setLinked({ kind:"grant", entity:g }); setForm(p => ({ ...p, vendorDonor:g.funder })); setSugsOpen(false); };
  const clearLink = () => setLinked(null);
  const editName = e => { if (linked) setLinked(null); set("vendorDonor")(e); };

  // Save: expenses (and unrecognized income) log as typed; income naming an
  // open-ask foundation or a known donor gets ONE routing prompt first.
  const trySave = async () => {
    if (!amountsOk(form.amount)) return;   // FIX-70 item 4: nothing is sent while a box says it can't read the amount
    if (!form.description || !form.amount || busy) return;
    setErr(""); setAmtErr("");
    const amountProblem = ledgerAmountProblem(form.amount, form.type);
    if (amountProblem) { setAmtErr(amountProblem); return; }
    const payload = { ...form, donorId: linked?.kind === "donor" ? linked.entity.id : undefined };
    if (form.type !== "income") { save(payload); return; }
    if (linked?.kind === "grant") { setRouting({ kind:"grant", entity:linked.entity }); return; }
    if (linked?.kind === "donor") { setRouting({ kind:"donor", entity:linked.entity }); return; }
    const q = form.vendorDonor.trim();
    if (q.length >= 2) {
      setBusy(true);
      try {
        const [d, g] = await Promise.all([
          apiFetch(`/donors?search=${encodeURIComponent(q)}&limit=10`).catch(() => null),
          apiFetch(`/grants?search=${encodeURIComponent(q)}&limit=20`).catch(() => []),
        ]);
        const grant = findOpenGrantMatch(q, Array.isArray(g) ? g : []);
        if (grant) { setRouting({ kind:"grant", entity:grant }); setBusy(false); return; }
        const donor = findDonorMatch(q, Array.isArray(d) ? d : (d?.donors || []));
        if (donor) { setRouting({ kind:"donor", entity:donor }); setBusy(false); return; }
      } catch { /* lookup failure never blocks a manual save */ }
      setBusy(false);
    }
    save(payload);
  };

  // Accept the grant prompt → the EXISTING award flow (PUT status:'awarded').
  // The award stamps the ledger exactly once (uq_fin_txns_grant) — the manual
  // transaction is NOT separately inserted, so a double-count is impossible.
  const acceptGrant = async () => {
    const g = routing.entity;
    setBusy(true); setErr("");
    try {
      const updated = await apiFetch(`/grants/${g.id}`, { method:"PUT", body: JSON.stringify({
        funder:g.funder, program:g.program || "", amount:Number(form.amount) || g.amount,
        received:Number(form.amount) || 0, status:"awarded",
        deadline:g.deadline || "", reportDue:g.report_due || g.reportDue || "", officer:g.officer || "",
        notes:g.notes || "", description:g.description || "", requirements:g.requirements || "",
        campaignId:g.campaign_id || g.campaignId || "",
      })});
      onRouted({ kind:"grant", name:g.funder, grant:updated });
    } catch(e) { setErr(errorMessage(e, "Could not mark the grant awarded.")); setBusy(false); }
  };

  // Accept the donor prompt → the EXISTING gift flow (POST /donors/:id/gifts),
  // which stamps the ledger once and runs the whole gift chain.
  const acceptGift = async () => {
    const d = routing.entity;
    setBusy(true); setErr("");
    try {
      const r = await sendAsking(a => apiFetch(`/donors/${d.id}/gifts`, { method:"POST", body: JSON.stringify({
        amount:Number(form.amount), date:form.date, type:"cash",
        notes:form.description, fundId:form.fundId || undefined, askIfOnFile:true, ...a,
      })}), askConfirm);
      if (!r) { setBusy(false); return; }   // "Go back": nothing recorded, the dialog as she left it
      track("gift_recorded", { via: "finance" });
      onRouted({ kind:"gift", name:d.name });
    } catch(e) { setErr(errorMessage(e, "Could not log the gift.")); setBusy(false); }
  };

  // Decline → it's genuinely different money; log the manual row as typed
  // (a linked donor keeps the donor_id FK — deliberate ledger-only income).
  const decline = () => {
    const donorId = routing?.kind === "donor" ? routing.entity.id : (linked?.kind === "donor" ? linked.entity.id : undefined);
    setRouting(null);
    save({ ...form, donorId });
  };

  const sugBtn = { display:"block", width:"100%", textAlign:"left", background:"none", border:"none", padding:"8px 11px", fontSize:13, color:T.ink, cursor:"pointer" };

  // Routing prompt view — replaces the form until answered.
  if (routing) {
    const isGrant = routing.kind === "grant";
    const g = routing.entity;
    return (
      <Modal onClose={()=>{ if(!busy) onClose(); }} width={480} backdrop="rgba(0,0,0,0.4)" blur={false} zIndex={1000} padding={28}
        dialogStyle={{borderRadius:16,width:480}}>
        <div style={{display:"flex",flexDirection:"column",gap:14}}>
          <div style={{ fontSize:15, fontWeight:700, color:T.ink }}>
            {isGrant ? "This looks like a grant arriving" : "This looks like a donor's money"}
          </div>
          <div style={{ fontSize:13, color:T.ink, lineHeight:1.6 }}>
            {isGrant ? (
              <>
                <b>{g.funder}</b> has a {fmtFull(parseFloat(g.amount) || 0)} open ask{g.program ? <> (<i>{g.program}</i>)</> : null}. Is this that grant?
                Marking it awarded books {fmtFull(Number(form.amount) || 0)} into the ledger once, moves the board, and clears the open ask, no separate manual entry.
              </>
            ) : (
              <>
                Log this as a <b>gift from {g.name}</b> instead? A gift updates their lifetime giving, receipts, and campaign attribution, and lands in this ledger automatically. A ledger-only entry does none of that.
              </>
            )}
          </div>
          {err && <div style={{ fontSize:12, color:T.terraText }}>{err}</div>}
          <div style={{ display:"flex", gap:8, justifyContent:"flex-end", flexWrap:"wrap" }}>
            <button style={ghostBtn} disabled={busy} onClick={decline}>
              {isGrant ? "No, different money, log as typed" : "No, keep as a ledger entry"}
            </button>
            <button style={btn(T.gold, T.onBrass)} disabled={busy} onClick={isGrant ? acceptGrant : acceptGift}>
              {busy ? "Working…" : isGrant ? "Yes, mark awarded" : "Log as a gift"}
            </button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal onClose={onClose} width={460} backdrop="rgba(0,0,0,0.4)" blur={false} zIndex={1000} padding={28}
      dialogStyle={{borderRadius:16}}>
      <div style={{display:"flex",flexDirection:"column",gap:14}}>
        <div style={{ fontSize:15, fontWeight:700, color:T.ink }}>Log transaction</div>
        <div style={{ display:"flex", gap:6 }}>
          {["income","expense"].map(t => (
            <button key={t} onClick={() => setForm(p => ({ ...p, type:t, accountId:"" }))}
              style={{ flex:1, ...btn(form.type===t ? T.inkFill : T.bg, form.type===t?T.onFill:T.ink3), border:"1px solid "+(form.type===t?"transparent":T.bg3) }}>
              {t === "income" ? "↑ Money in" : "↓ Money out"}
            </button>
          ))}
        </div>
        <div style={{ display:"flex", gap:8 }}>
          <div style={{ flex:"0 0 150px" }}>
            <div style={{ fontSize:11, color:T.ink3, marginBottom:4 }}>Date</div>
            <DateInput value={form.date} onChange={set("date")} style={inp}/>
          </div>
          <div style={{ flex:1 }}>
            <div style={{ fontSize:11, color:T.ink3, marginBottom:4 }}>Amount ($)</div>
            <AmountInput value={form.amount} onChange={e => { setAmtErr(""); set("amount")(e); }} placeholder="0.00" style={inp} data-testid="fin-txn-amount" aria-invalid={amtErr ? "true" : undefined}/>
            {amtErr && <div role="alert" data-testid="fin-txn-amount-error" style={{ fontSize:12, color:T.ink, background:T.gold50, border:"1px solid "+T.gold300, borderRadius:8, padding:"6px 10px", marginTop:6 }}>{amtErr}</div>}
          </div>
        </div>
        <div>
          <div style={{ fontSize:11, color:T.ink3, marginBottom:4 }}>Description</div>
          <input value={form.description} onChange={set("description")} placeholder="What is this for?" style={inp}/>
        </div>
        <div style={{ position:"relative" }}>
          <div style={{ fontSize:11, color:T.ink3, marginBottom:4 }}>Vendor / Donor</div>
          <input value={form.vendorDonor} onChange={editName} placeholder="Start typing, donors and open grants link automatically"
            onFocus={() => { if (sugs && (sugs.donors.length || sugs.grants.length)) setSugsOpen(true); }}
            onBlur={() => setTimeout(() => setSugsOpen(false), 150)}
            style={inp}/>
          {linked && (
            <div style={{ display:"flex", alignItems:"center", gap:6, marginTop:5, fontSize:12, color:T.greenText, fontWeight:600 }}>
              {linked.kind === "donor" ? "Linked donor" : "Open grant"} · {linked.kind === "donor" ? linked.entity.name : linked.entity.funder}
              <button onClick={clearLink} aria-label="Unlink" style={{ background:"none", border:"none", color:T.ink3, cursor:"pointer", fontSize:12, padding:0 }}>✕</button>
            </div>
          )}
          {!linked && (
            <div style={{ fontSize:11, color:T.ink3, marginTop:5, lineHeight:1.5 }}>
              Donor or grant money enters as a gift or award, free text is for true vendors (the hardware store).
            </div>
          )}
          {sugsOpen && !linked && (
            <div style={{ position:"absolute", top:"100%", left:0, right:0, zIndex:10, background:T.white, border:"1px solid "+T.bg3, borderRadius:10, boxShadow:"0 8px 24px rgba(var(--t-shade,15,26,18),0.14)", overflow:"hidden", marginTop:2 }}>
              {form.type === "income" && sugs.grants.length > 0 && (
                <>
                  <div style={{ fontSize:10, color:T.ink3, padding:"7px 11px 2px" }}>Open grant asks</div>
                  {sugs.grants.map(g => (
                    <button key={g.id} style={sugBtn} onClick={() => pickGrant(g)}
                      onMouseDown={e => e.preventDefault()}>
                      <b>{g.funder}</b>{g.program ? ` · ${g.program}` : ""} · {fmtFull(parseFloat(g.amount) || 0)} · {statusLabel(g.status) || g.status}
                    </button>
                  ))}
                </>
              )}
              {sugs.donors.length > 0 && (
                <>
                  <div style={{ fontSize:10, color:T.ink3, padding:"7px 11px 2px" }}>Donors</div>
                  {sugs.donors.map(d => (
                    <button key={d.id} style={sugBtn} onClick={() => pickDonor(d)}
                      onMouseDown={e => e.preventDefault()}>
                      {d.name}{d.email ? <span style={{ color:T.ink3 }}> · {d.email}</span> : null}
                    </button>
                  ))}
                </>
              )}
            </div>
          )}
        </div>
        <div style={{ display:"flex", gap:8 }}>
          <div style={{ flex:1 }}>
            <div style={{ fontSize:11, color:T.ink3, marginBottom:4 }}>Account</div>
            <select value={form.accountId} onChange={set("accountId")} style={{ ...inp, cursor:"pointer" }}>
              <option value="">Select</option>
              {filtered.map(a => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
            </select>
          </div>
          <div style={{ flex:1 }}>
            <div style={{ fontSize:11, color:T.ink3, marginBottom:4 }}>Fund</div>
            <select value={form.fundId} onChange={set("fundId")} style={{ ...inp, cursor:"pointer" }}>
              <option value="">Select</option>
              {fundsToOffer(funds, form.fundId).map(f => <option key={f.id} value={f.id}>{fundDisplayName(f)}</option>)}
            </select>
          </div>
        </div>
        <div style={{ display:"flex", gap:8, justifyContent:"flex-end" }}>
          <button style={ghostBtn} onClick={onClose}>Cancel</button>
          <button style={btn()} disabled={busy} onClick={trySave}>
            {busy ? "Checking…" : "Save transaction"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ── Money in — Stripe status/balance/payouts strip (Overview) ───────────────
const PAYOUT_STATUS = { paid:IN, in_transit:T.brassText, pending:T.brassText, canceled:OUT, failed:OUT };
// FIX-2 finding 10 — the one formatter, never a Date in some timezone.
const fmtDate = (iso, year) => iso ? ((year ? displayDate(iso) : displayDateShort(iso, new Date())) || "Not set") : "Not set";
const useStripeSummary = () => {
  const [s, setS] = useState(null);
  const liveRev = useLiveRev("finance.stripe-summary", ["gift"]);
  useEffect(() => {
    let alive = true;
    apiFetch("/finance/stripe-summary")
      .then(r => { if (alive) setS(r); })
      .catch(() => { if (alive) setS({ connected:false }); });
    return () => { alive = false; };
  }, [liveRev]);
  return s;
};

function ConnectStripeCard({ onNavigate }) {
  return (
    <Card style={{ borderLeft:`3px solid ${T.gold}` }}>
      <div style={{ display:"flex", alignItems:"center", gap:14, flexWrap:"wrap" }}>
        <div style={{ flex:"1 1 280px" }}>
          <SectionLabel>Money in</SectionLabel>
          <div style={{ fontSize:14, color:T.ink, fontWeight:600, marginBottom:3 }}>Connect Stripe to accept donations online.</div>
          <div style={{ fontSize:12, color:T.ink3, lineHeight:1.6 }}>Once you connect, every online gift lands here, and in your ledger, automatically, with 0% platform fees.</div>
        </div>
        {onNavigate && <button style={btn(T.gold, T.onBrass)} onClick={() => onNavigate("settings", { section:"connections", focus:"stripe" })}>Connect Stripe →</button>}
      </div>
    </Card>
  );
}

function PayoutRow({ p, first, onOpen }) {
  return (
    <div {...interactive(() => onOpen(p.id), { label: `Open the payout of ${fmtFull(p.amount)}` })} data-testid="payout-row"
      style={{ display:"flex", alignItems:"center", gap:12, padding:"10px 8px", margin:"0 -8px", borderRadius:8, borderTop: first ? "" : "1px solid "+T.bg3, minHeight:44 }}>
      <span style={{ width:8, height:8, borderRadius:"50%", background:PAYOUT_STATUS[p.status]||T.greyFill, flexShrink:0 }}/>
      <span style={{ fontSize:13, fontWeight:700, color:T.ink, minWidth:90 }}>{fmtFull(p.amount)}</span>
      <span style={{ flex:1, fontSize:12, color:T.ink3 }}>{fmtDate(p.arrival_date, true)}</span>
      <span style={{ fontSize:11, fontWeight:600, color:PAYOUT_STATUS[p.status]||T.ink3, textTransform:"capitalize" }}>{(p.status||"").replace(/_/g," ")}</span>
      <span style={{ fontSize:12, color:T.greenText, fontWeight:700 }}>Open →</span>
    </div>
  );
}

function MoneyInStrip({ onNavigate, onOpenPayout, cashOnHand }) {
  const s = useStripeSummary();
  if (!s) return <Card><div style={{ fontSize:12, color:T.ink3 }}>Checking your Stripe balance…</div></Card>;
  if (!s.connected) return <ConnectStripeCard onNavigate={onNavigate}/>;
  const payouts = (s.payouts || []).slice(0, 5);
  return (
    <Card>
      <div style={{ display:"flex", alignItems:"baseline", justifyContent:"space-between", gap:10, marginBottom:12, flexWrap:"wrap" }}>
        <SectionLabel>Money in · Stripe</SectionLabel>
        <FlowWord kind="own_stripe" testid="finance-stripe-flow" style={{ fontSize:11, color:IN, fontWeight:700 }} />
      </div>
      <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(150px,1fr))", gap:12 }}>
        <div>
          <div style={{ fontSize:11, color:T.ink3, marginBottom:4 }}>Available in Stripe</div>
          <div style={{ fontSize:24, fontWeight:800, color:IN, fontFamily:"var(--font-serif)" }}>{fmtFull(s.balance?.available || 0)}</div>
        </div>
        <div>
          <div style={{ fontSize:11, color:T.ink3, marginBottom:4 }}>On its way</div>
          <div style={{ fontSize:24, fontWeight:800, color:T.brassText, fontFamily:"var(--font-serif)" }}>{fmtFull(s.balance?.pending || 0)}</div>
        </div>
      </div>
      {/* A $0 Stripe balance beside a large cash-on-hand figure is not a
          discrepancy, and the screen says so rather than leaving it to worry. */}
      <div data-testid="stripe-balance-sentence" style={{ fontSize:12, color:T.ink2, marginTop:10, lineHeight:1.55 }}>
        {stripeBalanceSentence({
          availableCents: Math.round((s.balance?.available || 0) * 100),
          pendingCents: Math.round((s.balance?.pending || 0) * 100),
          cashOnHandText: cashOnHand == null ? "" : fmt(cashOnHand),
        })}
      </div>
      {payouts.length > 0 && (
        <div style={{ marginTop:14 }}>
          <div style={{ fontSize:11, fontWeight:700, color:T.ink3, margin:"4px 0 6px" }}>Recent payouts</div>
          {payouts.map((p, i) => <PayoutRow key={p.id || i} p={p} first={i === 0} onOpen={onOpenPayout}/>)}
        </div>
      )}
    </Card>
  );
}

// ── Payouts — which gifts made up this payout (FIX-1 E) ────────────────────
const KIND_LABEL = { charge:"Gift", refund:"Refund", fee:"Stripe fee", adjustment:"Adjustment", other:"Other" };
function PayoutsView({ onNavigate, openId, onOpen }) {
  const s = useStripeSummary();
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const [rev, setRev] = useState(0);   // HONEST-11 item 4: a line recorded as a gift re-reads the payout
  useEffect(() => {
    if (!openId) { setD(null); return; }
    let alive = true; if (!rev) setD(null); setErr("");
    apiFetch(`/finance/payout-lines?payout=${encodeURIComponent(openId)}`)
      .then(r => { if (alive) setD(r); })
      .catch(e => { if (alive) setErr(errorMessage(e, "Steward could not open that payout.")); });
    return () => { alive = false; };
  }, [openId, rev]);
  useChanged(["gift", "person"], () => { if (openId) setRev(n => n + 1); });   // HONEST-15 item 4: a gift recorded, deleted or moved to another person shows on its line

  if (!s) return <Card><div style={{ fontSize:12, color:T.ink3 }}>Checking your Stripe payouts…</div></Card>;
  if (!s.connected) return <ConnectStripeCard onNavigate={onNavigate}/>;
  const payouts = s.payouts || [];
  if (!openId) return (
    <Card>
      <SectionLabel>Payouts</SectionLabel>
      <div style={{ fontSize:12, color:T.ink3, marginBottom:10, lineHeight:1.6 }}>
        Each payout is one deposit in your bank. Open one to see the gifts, refunds and fees inside it.
      </div>
      {payouts.length === 0
        ? <div style={{ fontSize:13, color:T.ink3 }}>Stripe has not paid anything out yet. The first payout will appear here the day it is sent to your bank.</div>
        : payouts.map((p, i) => <PayoutRow key={p.id} p={p} first={i === 0} onOpen={onOpen}/>)}
    </Card>
  );
  return (
    <div data-testid="payout-detail"><Card>
      <button onClick={() => onOpen(null)} style={{ ...ghostBtn, marginBottom:12 }}>← All payouts</button>
      {err && <div role="alert" style={{ fontSize:13, color:T.terraText }}>{err}</div>}
      {!d && !err && <div style={{ fontSize:12, color:T.ink3 }}>Opening the payout…</div>}
      {d && <>
        <div style={{ display:"flex", alignItems:"baseline", gap:12, flexWrap:"wrap" }}>
          <div style={{ fontSize:26, fontWeight:800, color:T.ink, fontFamily:"var(--font-serif)" }}>{fmtFull(d.payoutCents / 100)}</div>
          <div style={{ fontSize:12, color:T.ink3 }}>reached your bank {fmtDate(d.arrivalDate, true)}</div>
        </div>
        {/* A payout that does not add up is a finding, not an error: brass, the
            attention colour, never red (red is only a destructive confirm). */}
        <div data-testid="payout-sentence" style={{ fontSize:13, color:T.ink, marginTop:6, lineHeight:1.55,
          ...(d.reconciled ? {} : { background:T.gold100, border:"1px solid "+T.gold, borderRadius:8, padding:"8px 10px", fontWeight:600 }) }}>
          {d.sentence}
        </div>
        <div className="reports-table-wrap" style={{ overflowX:"auto", marginTop:14 }}>
          <table style={{ width:"100%", borderCollapse:"collapse", fontSize:13 }}>
            <thead>
              <tr style={{ textAlign:"left", color:T.ink3, fontSize:11 }}>
                <th style={{ padding:"6px 8px" }}>Line</th><th style={{ padding:"6px 8px" }}>Donor</th>
                <th style={{ padding:"6px 8px", textAlign:"right" }}>Amount</th><th style={{ padding:"6px 8px", textAlign:"right" }}>Fee</th>
                <th style={{ padding:"6px 8px", textAlign:"right" }}>Net</th>
              </tr>
            </thead>
            <tbody>
              {d.rows.map(r => (
                <tr key={r.id} data-testid="payout-line" style={{ borderTop:"1px solid "+T.bg3 }}>
                  <td style={{ padding:"8px" }}>{KIND_LABEL[r.kind] || r.kind}</td>
                  <td style={{ padding:"8px" }}>
                    <PayoutLineWho r={r} onNavigate={onNavigate} />
                  </td>
                  <td style={{ padding:"8px", textAlign:"right" }}>{fmtFull(r.grossCents / 100)}</td>
                  <td style={{ padding:"8px", textAlign:"right", color:T.ink3 }}>{r.feeCents ? fmtFull(-r.feeCents / 100) : ""}</td>
                  <td style={{ padding:"8px", textAlign:"right", fontWeight:700 }}>{fmtFull(r.netCents / 100)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr style={{ borderTop:"2px solid "+T.bg3 }}>
                <td colSpan={4} style={{ padding:"8px", fontSize:12, color:T.ink3 }}>The lines add up to</td>
                <td style={{ padding:"8px", textAlign:"right", fontWeight:800 }}>{fmtFull(d.sumNetCents / 100)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </>}
    </Card></div>
  );
}

// ── Monthly close — what goes to the bookkeeper this month (FIX-1 E) ───────
// The BUILD-87 bookkeeper export, asked for one month. There is no second
// export path: this is /reports/bookkeeper with the month's first and last
// day, and a month that does not foot REFUSES to become a file (409), which
// this screen says in the server's own words.
const monthBounds = ym => {
  const [y, m] = ym.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${ym}-01`, to: `${ym}-${String(last).padStart(2, "0")}` };
};
// SWEEP-2: last month is the org's last month (FIX-14 Part 1), not the
// browser's: a browser in another zone (UTC, or someone travelling) is already
// on the 1st while the org is on the 31st, and the close opened the wrong month.
const lastMonth = () => {
  const [y, m] = orgTodayCivil().split("-").map(Number);
  const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1;
  return `${py}-${String(pm).padStart(2, "0")}`;
};
function MonthlyClose() {
  const [ym, setYm] = useState(lastMonth);
  const [d, setD] = useState(null);
  const [dep, setDep] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  // FIX-11 Part 3 item 0 — THE FORMAT IS A CHOICE NOW.
  //
  // Steward / QuickBooks / Xero were three `<span>`s. They looked like
  // buttons, they had a tooltip each, and they had never been clickable:
  // only routes/finance.js could see the column sets, and the download lives
  // in routes/crm.js, so the choice had nowhere to go. The column sets moved
  // to bookkeeper.js, the download honours `flavour`, and this is the state
  // that carries it.
  const [flavour, setFlavour] = useState("steward");
  const [openIssue, setOpenIssue] = useState(null);
  const { from, to } = monthBounds(ym);
  // FRESH-3: a gift saved, edited or deleted moves the month's file; read it again behind the screen.
  const rev = useLiveRev("finance.month-close", ["gift", "fund", "totals"]);
  const span = useRef("");
  useEffect(() => {
    if (span.current !== from + to) { setD(null); setDep(null); } span.current = from + to; setErr("");
    // LOAD-2: both are stored answers; one being brought up to date is read again until the new one is in.
    const stops = [
      readStored(`/reports/bookkeeper?from=${from}&to=${to}`, setD, e => setErr(errorMessage(e, "Steward could not build that month."))),
      readStored(`/reports/deposits?from=${from}&to=${to}`, setDep),   // the deposits view is additional; the gift file stands alone
    ];
    return () => stops.forEach(stop => stop());
  }, [from, to, rev]);
  const monthName = new Date(from + "T12:00:00").toLocaleDateString("en-US", { month:"long", year:"numeric" });

  // ONE download function for every file this screen offers, so the format,
  // the filename and the refusal are handled once.
  const download = async (key, label) => {
    setBusy(key); setErr("");
    await downloadFile(`/reports/${key}?from=${from}&to=${to}&format=csv${flavour !== "steward" ? `&flavour=${flavour}` : ""}`,
      `${label}-${ym}${flavour !== "steward" ? `-${flavour}` : ""}.csv`);
    setBusy("");
  };

  const flavourLabel = { steward: "Steward", quickbooks: "QuickBooks", xero: "Xero" }[flavour] || "Steward";
  const blocked = !d || !d.balanced || d.giftCount === 0;
  // `btn` takes (background, foreground); the deposits file is the primary
  // action (emerald, the one action colour) and the other two are quiet.
  const quiet = { ...btn(T.white, T.ink), border:"1px solid " + T.bg3 };

  return (
    <div data-testid="monthly-close">
      {/* FIN-1 — THE CHECKLIST, above the file. Five things, each one open or
          done, each one saying what to do. Not a score and not a progress
          bar: somebody closing a month wants to know WHICH of five is still
          open, and a percentage tells her nothing. */}
      <MonthCloseChecklist month={ym}/>
      <Card>
      <div style={{ display:"flex", alignItems:"center", gap:12, flexWrap:"wrap", marginBottom:12 }}>
        <SectionLabel>Monthly close</SectionLabel>
        <input type="month" value={ym} onChange={e => e.target.value && setYm(e.target.value)} aria-label="Month to close" style={{ ...inp, width:170 }}/>
      </div>
      <div style={{ fontSize:12, color:T.ink3, marginBottom:12, lineHeight:1.6 }}>
        {`Two files for ${monthName}: one row per deposit, for reconciling the bank, and one row per gift, for the record. Steward checks that the rows, the fund totals and its own sum agree to the cent before it will write either.`}
      </div>
      {err && <div role="alert" style={{ fontSize:13, color:T.terraText, marginBottom:10 }}>{err}</div>}
      {!d && !err && <div style={{ fontSize:12, color:T.ink3 }}>{`Adding up ${monthName}…`}</div>}
      {d && d.storedAnswer && d.storedAnswer.stale && <div data-testid="close-refreshing" style={{ fontSize:13, color:T.ink3, marginBottom:12 }}>{staleSentence(d.storedAnswer)}</div>}
      {d && <>
        <div data-testid="close-sentence" style={{ fontSize:14, color:d.balanced ? T.ink : T.terraText, marginBottom:12, lineHeight:1.55 }}>
          {d.giftCount === 0
            ? `No gifts were received in ${monthName}, so there is nothing to send the bookkeeper.`
            : d.balanced
              // HONEST-7 item 3: the file's rows said for what they are (the server's footing, the month close's own words)
              ? (d.footing ? `${d.footing.sentence} Together ${fmtFull(d.totalCents / 100)}` : `${countLabel(d.giftCount, "gift")} totalling ${fmtFull(d.totalCents / 100)}`)
                + (d.feeCents ? `, less ${fmtFull(d.feeCents / 100)} in processing fees, ${fmtFull(d.netCents / 100)} to the bank` : "")
                + `. It checks out: the rows, the fund totals and the database agree to the cent.`
              : d.exportRefused}
        </div>

        {/* FIX-11 Part 3 item 3 — WHAT IS MISSING, BEFORE THE FILE IS WRITTEN,
            with each count opening its rows. The August file had four gifts
            worth $57,500 with no payment method and nothing said so. */}
        {d.issues && d.issues.length > 0 && (
          <div data-testid="close-issues" style={{ background:T.gold100, border:"1px solid "+T.gold500, borderRadius:10, padding:"10px 14px", marginBottom:12 }}>
            <div style={{ fontSize:12.5, color:T.ink, lineHeight:1.6 }}>
              {d.issues.map((i, k) => (
                <span key={i.key}>
                  {k > 0 && ", "}
                  <button onClick={() => setOpenIssue(openIssue === i.key ? null : i.key)}
                    data-testid={"close-issue-" + i.key}
                    style={{ background:"none", border:"none", padding:0, font:"inherit", color:T.greenText,
                             fontWeight:700, textDecoration:"underline dotted", cursor:"pointer" }}>
                    {countLabel(i.count, i.noun || "gift")}
                  </button>
                  {` ${i.label}`}{i.cents ? ` (${i.display || fmtFull(i.cents / 100)})` : ""}
                </span>
              ))}
              . Fix them or export anyway.
            </div>
            {openIssue && (() => {
              const i = d.issues.find(x => x.key === openIssue);
              const rows = d.rows.filter(r => i.giftIds.includes(r.giftId));
              return (
                <div data-testid="close-issue-rows" style={{ marginTop:10, maxHeight:220, overflowY:"auto", background:T.white, border:"1px solid "+T.bg3, borderRadius:8 }}>
                  <div style={{ fontSize:11.5, color:T.ink3, padding:"8px 10px" }}>{i.fix}</div>
                  <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12 }}>
                    <tbody>
                      {rows.map(r => (
                        <tr key={r.giftId} style={{ borderTop:"1px solid "+T.bg3 }}>
                          <td style={{ padding:"6px 10px" }}>{r.date}</td>
                          <td style={{ padding:"6px 10px" }}>{r.donorName}</td>
                          <td style={{ padding:"6px 10px", fontWeight:700, textAlign:"right" }}>{fmtFull(r.cents / 100)}</td>
                          <td style={{ padding:"6px 10px", color:T.ink3 }}>{r.paymentMethod || "no method"}</td>
                          <td style={{ padding:"6px 10px", color:T.ink3 }}>{r.fund || "no fund"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })()}
          </div>
        )}

        {d.byFund.length > 0 && (
          <div style={{ marginBottom:14 }}>
            {d.byFund.map((f, i) => (
              <div key={f.name} style={{ display:"flex", justifyContent:"space-between", gap:12, padding:"8px 0", borderTop: i ? "1px solid "+T.bg3 : "" }}>
                <span style={{ fontSize:13, color:T.ink }}>{f.name} <span style={{ color:T.ink3 }}>· {countLabel(f.giftCount, "gift")}</span></span>
                <span style={{ fontSize:13, fontWeight:700, color:T.ink }}>{fmtFull(f.cents / 100)}</span>
              </div>
            ))}
            {d.byFundSentence && <div data-testid="close-fund-def" style={{ fontSize:12, color:T.ink3, marginTop:6 }}>{d.byFundSentence}</div>}
          </div>
        )}

        {/* THE FORMAT, as a real selector. */}
        <BookkeeperFlavours value={flavour} onChange={setFlavour}/>

        {/* TWO FILES, each one named for the format that is selected. */}
        <div style={{ display:"flex", gap:10, flexWrap:"wrap", marginTop:14 }}>
          <button data-testid="close-download-deposits" onClick={() => download("deposits", "deposits")}
            disabled={!!busy || blocked || !dep || !dep.balanced}
            title={dep && !dep.balanced ? dep.exportRefused : undefined}
            style={{ ...btn(), ...((!!busy || blocked || !dep || !dep.balanced) ? { opacity:0.5, cursor:"not-allowed" } : {}) }}>
            {busy === "deposits" ? "Preparing…" : `Download ${monthName} deposits for ${flavourLabel}`}
          </button>
          <button data-testid="close-download-detail" onClick={() => download("bookkeeper", "gift-detail")}
            disabled={!!busy || blocked}
            style={{ ...quiet, ...((!!busy || blocked) ? { opacity:0.5, cursor:"not-allowed" } : {}) }}>
            {busy === "bookkeeper" ? "Preparing…" : `Download ${monthName} gift detail`}
          </button>
          {dep && dep.nonCash && dep.nonCash.length > 0 && (
            <button data-testid="close-download-noncash" onClick={() => download("non-cash", "non-cash-gifts")}
              disabled={!!busy}
              style={{ ...quiet, ...(busy ? { opacity:0.5, cursor:"not-allowed" } : {}) }}>
              {busy === "non-cash" ? "Preparing…" : `Download ${countLabel(dep.nonCash.length, "non-cash gift")}`}
            </button>
          )}
        </div>

        {/* WHAT THE DEPOSITS FILE SAYS, so nobody downloads it to find out. */}
        {dep && (
          <div data-testid="close-deposits" style={{ fontSize:12.5, color:T.ink3, lineHeight:1.65, marginTop:12, maxWidth:640 }}>
            {dep.sentence}
            {dep.groups && dep.groups.some(g => !g.account) && (
              <> Your deposit account is not mapped yet, so that column comes out blank: set it in Settings, Connections.</>
            )}
          </div>
        )}
      </>}
    </Card></div>
  );
}

// FIN-1 — the month-close checklist.
function MonthCloseChecklist({ month }) {
  const [d, setD] = useState(null);
  useEffect(() => {
    let alive = true; setD(null);
    apiFetch(`/finance/month-close?month=${month}`).then(r => { if (alive) setD(r); }).catch(() => {});
    return () => { alive = false; };
  }, [month]);
  useLive("finance.month-close", ["gift", "fund"], () => apiFetch(`/finance/month-close?month=${month}`).then(setD).catch(() => {}));
  if (!d) return null;
  return (
    <Card>
      <div style={{ display:"flex", alignItems:"baseline", gap:12, flexWrap:"wrap", marginBottom:6 }}>
        <SectionLabel>Before you close {d.monthLabel}</SectionLabel>
        <span data-testid="close-open-count"
          style={{ fontSize:12.5, fontWeight:700, color: d.openCount ? T.brassText : T.greenText }}>{d.sentence}</span>
      </div>
      {d.items.map(i => (
        <div key={i.key} data-testid={"close-item-" + i.key}
          style={{ display:"flex", gap:10, alignItems:"flex-start", padding:"9px 0", borderTop:"1px solid "+T.hair }}>
          <span aria-hidden="true" style={{ width:16, height:16, borderRadius:"50%", flexShrink:0, marginTop:2,
            background: i.done ? T.wash : T.gold100, border:"1.5px solid "+(i.done ? T.greenLine : T.gold500),
            display:"inline-flex", alignItems:"center", justifyContent:"center",
            fontSize:10, fontWeight:900, color: i.done ? T.greenText : T.brassText }}>{i.done ? "✓" : ""}</span>
          <div style={{ minWidth:0 }}>
            <div style={{ fontSize:13.5, fontWeight:700, color: i.done ? T.ink3 : T.ink }}>{i.label}</div>
            <div style={{ fontSize:12.5, color:T.ink3, marginTop:2, lineHeight:1.5 }}>{i.sentence}</div>
          </div>
        </div>
      ))}
    </Card>
  );
}

// FIN-1 — the same rows, in the column order the bookkeeper's tool wants.
// FIN-1 wrote these as labels. FIX-11 Part 3 makes them a SELECTOR, which is
// what they always looked like: three `<span>`s with tooltips, side by side,
// that nothing happened when you pressed. The selected one is marked and the
// download button below names it, so there is no way to be unsure which file
// you are about to get.
function BookkeeperFlavours({ value, onChange }) {
  const [d, setD] = useState(null);
  useEffect(() => {
    let alive = true;
    apiFetch("/finance/bookkeeper-flavours").then(r => { if (alive) setD(r); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  if (!d) return null;
  return (
    <div data-testid="bookkeeper-flavours" style={{ marginTop:16, paddingTop:14, borderTop:"1px solid "+T.hair }}>
      <div style={{ fontSize:12.5, color:T.ink2, lineHeight:1.6, maxWidth:640 }}>{d.sentence}</div>
      <div role="radiogroup" aria-label="Bookkeeping format" style={{ display:"flex", gap:8, flexWrap:"wrap", marginTop:10 }}>
        {d.flavours.map(f => {
          const on = value === f.key;
          return (
            <button key={f.key} type="button" role="radio" aria-checked={on} title={f.note}
              data-testid={"flavour-" + f.key}
              onClick={() => onChange && onChange(f.key)}
              style={{ fontSize:12, fontWeight:700, borderRadius:8, padding:"6px 12px", cursor:"pointer",
                       background: on ? T.greenDk : T.white,
                       border:"1px solid " + (on ? T.greenLine : T.bg3),
                       color: on ? T.onFill : T.ink, fontFamily:"inherit" }}>
              {f.label}
              {f.confidence !== "walked" && <span style={{ color: on ? "rgba(255,255,255,0.75)" : T.ink3, fontWeight:500 }}> · check the first file</span>}
            </button>
          );
        })}
      </div>
      <div style={{ fontSize:12, color:T.ink3, lineHeight:1.55, marginTop:8, maxWidth:640 }}>{d.caveat}</div>
    </div>
  );
}

// ── FIN-1 · FIVE SECTIONS, EACH ONE A QUESTION ────────────────────────────
const FIN_SECTIONS = [
  { id: "overview", label: "Overview", question: "What happened this month, and what needs you?",
    parts: [{ id: "overview", label: "This month" }, { id: "transactions", label: "Transactions" }] },
  { id: "funds", label: "Funds", question: "Where is the money, and what is it promised to?",
    parts: [{ id: "funds", label: "Funds" }, { id: "budgets", label: "Budgets" }] },
  { id: "deposits", label: "Deposits and payouts", question: "What arrived, and does it match?",
    parts: [{ id: "payouts", label: "Payouts" }, { id: "deposits", label: "Deposit sheet" },
            { id: "recurring", label: "Recurring giving" }] },   // GIFTS-2: the same view as Fundraising's
  { id: "grantsmoney", label: "Grants money", question: "What is restricted, and who restricted it?",
    parts: [{ id: "restricted", label: "Restricted" }] },
  { id: "exports", label: "Exports", question: "What does the bookkeeper need?",
    parts: [{ id: "close", label: "Month close" }, { id: "yearend", label: "Year-end statements" },
            { id: "audit", label: "Audit log" }] },
];
// An old sub-tab id resolves to its section, so every deep link that named
// one still lands on it rather than on the first thing in the list.
const PART_SECTION = {};
for (const sec of FIN_SECTIONS) for (const p of sec.parts) PART_SECTION[p.id] = sec.id;

// ── Finance ────────────────────────────────────────────────────────────────
export function Finance({ data, setData, isReadOnly, onNavigate }) {
  // FIX-1 E: restricted money leads Finance — the first question a treasurer
  // asks Steward that the books cannot answer.
  // FIN-1 — `subtab` stays the name of the OPEN PART, because forty-odd
  // lines below read it and every deep link names one. What is new is the
  // section above it; setting a part sets the section it lives in, so the
  // two can never disagree.
  // FIX-14 Part 5: /app/finance?subtab=funds&fund=<id> opens on that part
  // (and FinFundCards on that fund), so a fund link works in a fresh tab.
  const [urlPart] = useState(() => { const p = urlParam("finance", "subtab"); return PART_SECTION[p] ? p : null; });
  const [subtab, setSubtabRaw] = useState(urlPart || "overview");
  const [section, setSection] = useState(urlPart ? PART_SECTION[urlPart] : "overview");
  const setSubtab = id => { setSubtabRaw(id); if (PART_SECTION[id]) setSection(PART_SECTION[id]); };
  const [openPayout, setOpenPayout] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [funds, setFunds] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [budgets, setBudgets] = useState([]);
  // FIX-60: what the server says around the rows: the kind of year, its name,
  // its dates, and lines set on the other kind of year (`?shape=page`).
  const [budgetMeta, setBudgetMeta] = useState(null);
  const [budgetErr, setBudgetErr] = useState("");
  const [summary, setSummary] = useState(null);
  // NUMBERS-8 item 1 (W-1122-Finance-F7): a fund's lines are every year, so they foot to its
  // balance (all-time); opened on a fund, the list starts on All years ($25 dated 2025 was missing).
  const [txnYear, setTxnYear] = useState(() => (urlParam("finance", "subtab") === "transactions" && urlParam("finance", "fund")) ? "all" : new Date().getFullYear());
  // FIX-60: null until the server names this year (a fiscal year is named by
  // the year it ends in, so the calendar's year would be the wrong default).
  const [budgetYear, setBudgetYear] = useState(null);
  const [sortCol, setSortCol] = useState("date");
  const [sortDir, setSortDir] = useState(-1);
  const [txnFilter, setTxnFilter] = useState("");
  const [txnType, setTxnType] = useState("");     // "" | income | expense
  const [txnSource, setTxnSource] = useState("");  // "" | online | gift | manual | import
  // FIX-15 Part 5: /app/finance?subtab=transactions&fund=<id> opens the
  // transactions narrowed to that fund ("View txns" is a real link now).
  const [txnFund, setTxnFund] = useState(() => (urlPart === "transactions" && urlParam("finance", "fund")) || "");      // "" | fundId
  const [showTxnModal, setShowTxnModal] = useState(false);
  const [showFundModal, setShowFundModal] = useState(false);
  const [editFund, setEditFund] = useState(null);
  const [loading, setLoading] = useState(true);
  // Persisted in localStorage so it survives page reloads
  const [yearMode, setYearMode] = useState(() => localStorage.getItem("steward_fin_yearmode") || "fiscal");

  // FIX-60 — BUDGETS FOLLOW THE PAGE'S YEAR BASIS. On "Fiscal Year" a budget
  // is for the org's fiscal year; on "Calendar Year" for the calendar one.
  const budgetsUrl = (byr, ym) => `/finance/budgets?shape=page&basis=${ym === "calendar" ? "calendar" : "fiscal"}${byr ? `&year=${byr}` : ""}`;
  const takeBudgets = b => {
    if (Array.isArray(b)) { setBudgets(b); return; }
    setBudgets(b.rows || []); setBudgetMeta(b); setBudgetYear(b.year);
  };
  const loadAll = (yr = txnYear, byr = budgetYear, ym = yearMode) => {
    Promise.all([
      apiFetch("/finance/accounts"),
      apiFetch("/finance/funds"),
      apiFetch(`/finance/transactions?year=${yr}`),
      apiFetch(budgetsUrl(byr, ym)),
      apiFetch(`/finance/summary?yearMode=${ym}`),
    ]).then(([a, f, t, b, s]) => {
      setAccounts(a); setFunds(f); setTransactions(t); setTxnRead(yr); takeBudgets(b); setSummary(s);
      setLoading(false);
    }).catch(e => { console.error(e); setLoading(false); });
  };

  useEffect(() => { loadAll(); }, []);
  // FEEL-1: a gift, a pledge or a fund change made anywhere (a profile, Atlas,
  // the worker) moves these totals; they are read again, never left stale.
  useLive("finance.ledger", ["gift", "pledge", "fund", "totals"], () => loadAll());

  // FIX-101: a year she has since moved on from is never drawn (typing a date can move the year twice).
  const [txnRead, setTxnRead] = useState(txnYear);   // the year the lines in hand are
  const txnYearNow = useRef(txnYear); txnYearNow.current = txnYear;
  const reloadTxns = (yr) => { txnYearNow.current = yr; return apiFetch(`/finance/transactions?year=${yr}`).then(t => { if (txnYearNow.current === yr) { setTransactions(t); setTxnRead(yr); } }); };
  const reloadBudgets = (yr, ym = yearMode) => apiFetch(budgetsUrl(yr, ym)).then(takeBudgets);
  // FIX-72 item 5: an answer for a basis she has since clicked away from is never drawn.
  const basisNow = useRef(yearMode); basisNow.current = yearMode;
  const reloadSummary = (ym = yearMode) => { basisNow.current = ym; return apiFetch(`/finance/summary?yearMode=${ym}`).then(s => { if (basisNow.current === ym) setSummary(s); }); };
  // The figures on screen are the other basis's until the new ones land: the label and the period move with the click,
  // and a figure waits as a dash, so it is never a fiscal total under a calendar name.
  const basisReady = !!summary && (!summary.yearMode || summary.yearMode === yearMode);
  const handleYearModeChange = (v) => {
    localStorage.setItem("steward_fin_yearmode", v);
    setYearMode(v);
    reloadSummary(v); // pass explicitly to avoid stale closure
    reloadBudgets(null, v); // FIX-60: the budgets' year follows the basis too
  };

  // ── Reports & derived views (fund balances, monthly breakdown) ──
  const allTxns = transactions; // already loaded for current year

  // Fund balances are cumulative (all-time) — a fund balance means nothing
  // per-calendar-year. The server computes them in /finance/summary so they
  // reconcile with the all-time Cash on Hand; fall back to a year-filtered
  // client computation only until the summary arrives.
  const _fbMap = {};
  funds.forEach(f => { _fbMap[f.id] = { name: f.name, restricted: f.restricted, income: 0, expense: 0 }; });
  (Array.isArray(allTxns) ? allTxns : []).forEach(t => {
    if (!t || !t.fund_id || !_fbMap[t.fund_id]) return;
    if (t.type === "income") _fbMap[t.fund_id].income += (parseFloat(t.amount) || 0);
    else _fbMap[t.fund_id].expense += (parseFloat(t.amount) || 0);
  });
  const finFundBalances = summary?.fundBalances
    || Object.values(_fbMap).map(f => ({ ...f, balance: f.income - f.expense }));

  // FIX-60: months gone by in the BUDGET's year (four in October of a July
  // fiscal year, not ten), from the dates the server gave the page.
  const monthsElapsed = budgetMeta ? budgetMonthsElapsed(budgetMeta.periodStart, budgetMeta.periodEnd, orgTodayCivil()) : new Date().getMonth() + 1;
  const budgetBasisNow = budgetMeta ? budgetMeta.basis : (yearMode === "calendar" ? "calendar" : "fiscal");

  // ── Donor lookup for transactions ──
  // SCALE-2: only the people these transactions name, read by id.
  const [donorByIdRead] = usePeopleById((Array.isArray(transactions) ? transactions : []).map(t => t && t.donor_id));
  const donorById = donorByIdRead || {};

  // ── Sub-tabs (SectionTabs) ──
  // FIX-1 E — the three questions come first: where restricted money sits,
  // which gifts made up a payout, what goes to the bookkeeper this month. The
  // manual Accounts tab is gone (the chart of accounts is still provisioned
  // and still read by Budgets and the transaction form).
  // ── FIN-1 · THE SAME SHAPE FUNDRAISING AND VOLUNTEERS GOT ─────────────
  // Finance had EIGHT sub-tabs in a flat strip, every one of them equally
  // loud, and a treasurer opening it had to know which of the eight held
  // the answer before she could look for it. Five sections now, each one a
  // question, with the old views folded in underneath as parts.
  //
  // NOTHING WAS DROPPED. Restricted, Payouts, Monthly close, Overview,
  // Transactions, Funds, Budgets and the Audit log are all still here, each
  // under the question it answers, and every deep link that named a subtab
  // still resolves (PART_SECTION below maps an old id to its section).

  // ── Transactions filtering + sort ──
  const txnDates = parseDateQuery(txnFilter);   // FIX-101: a date first ("2026-03" is March, not $3 to $2,026), then an amount, then the words
  // A date in a year the list isn't showing moves the year box to it, or to All years when a span crosses two (or the box
  // doesn't offer the year). A moment after she stops, so the year isn't moved by half of what she is typing.
  const dateYears = txnDates && txnDates.years;
  const yearAsked = !dateYears ? null : dateYears[0] === dateYears[1] && TXN_YEARS().includes(dateYears[0]) ? dateYears[0] : "all";
  useEffect(() => {
    if (!yearAsked || txnYear === "all" || txnYear === yearAsked) return undefined;
    const t = setTimeout(() => { setTxnYear(yearAsked); reloadTxns(yearAsked); }, 350);
    return () => clearTimeout(t);
  }, [txnFilter, yearAsked, txnYear]);   // eslint-disable-line react-hooks/exhaustive-deps
  const txnWaiting = txnRead !== txnYear || (!!yearAsked && txnYear !== "all" && txnYear !== yearAsked);   // nothing is said to be missing until the year is read
  const txnAmount = txnDates ? null : parseAmountQuery(txnFilter);   // FIX-65 item 4: an amount finds that amount, to the cent; anything else, the words
  const sortedTxns = [...transactions]
    .filter(t => typeMatches(t, txnType))   // SCOPE-1 item 1: Gifts and Other income apart (shared/numbers/txnScope.js)
    .filter(t => !txnSource || (t.source || "manual") === txnSource)
    .filter(t => !txnFund || t.fund_id === txnFund)
    .filter(t => !txnFilter || (txnDates ? onDates(t.date, txnDates) : txnAmount ? inRange(lineView(t).cents, txnAmount) : (t.description + t.vendor_donor + t.account_name + t.fund_name).toLowerCase().includes(txnFilter.toLowerCase())))
    .sort((a, b) => {
      let va = a[sortCol === "date" ? "date" : sortCol === "amount" ? "amount" : "account_name"];
      let vb = b[sortCol === "date" ? "date" : sortCol === "amount" ? "amount" : "account_name"];
      if (sortCol === "amount") return byAmount(sortDir)(a, b);   // HONEST-7 item 4: signed, as the row reads, and the arrow's way
      return sortDir * (va < vb ? -1 : va > vb ? 1 : 0);
    });

  const fundById = Object.fromEntries((funds || []).map(f => [f.id, f]));   // SCOPE-1 item 3
  const txnView = groupTxns(sortedTxns);   // FLOWS-11: a split gift's lines under the gift (finance/TxnSplit.jsx)
  const fundShown = txnFund ? finFundBalances.find(f => f.id === txnFund) : null;

  const toggleSort = col => {
    if (sortCol === col) setSortDir(d => -d);
    else { setSortCol(col); setSortDir(-1); }
  };
  const sortArrow = col => sortCol === col ? (sortDir === -1 ? " ↓" : " ↑") : "";

  const handleAddTxn = async (form) => {
    try {
      const created = await apiFetch("/finance/transactions", { method:"POST", body: JSON.stringify(form) });
      const thisYear = txnYear === "all" || civilYear(created.date) === txnYear;   // HARDEN-1: its own year, not a UTC Date read locally
      if (thisYear) setTransactions(prev => [created, ...prev]);
      await Promise.all([reloadSummary(), reloadBudgets(budgetYear)]);
      setShowTxnModal(false);
    } catch(e) { console.error(e); throw e; }   // INPUT-1: the modal says why
  };

  // A money-in routed to the grant-award or gift flow: the ledger was stamped
  // by that flow (exactly once) — reload everything, no manual insert here.
  // A routed award also updates the shared data.grants so the Grants board
  // reads Awarded immediately, not on the next full app load.
  const handleRouted = async (info) => {
    setShowTxnModal(false);
    if (info?.kind === "grant" && info.grant && setData) {
      const raw = info.grant;
      setData(prev => prev ? { ...prev, grants: (prev.grants || []).map(g => g.id === raw.id ? {
        ...g, status: raw.status, amount: raw.amount || 0, received: raw.received || 0,
      } : g) } : prev);
    }
    loadAll();
  };

  const handleDeleteTxn = async (id) => {
    try {
      const r = await askAndRemove("transaction", id, `/finance/transactions/${id}`, askConfirm);
      if (!r) return;
      setTransactions(prev => prev.filter(t => t.id !== id));
      await Promise.all([reloadSummary(), reloadBudgets(budgetYear)]);
      offerRemovalUndo(r, "transaction", () => { loadAll(); });
    } catch(e) { console.error(e); }
  };

  const handleSaveFund = async (form) => {
    try {
      if (editFund) {
        const updated = await apiFetch(`/finance/funds/${editFund.id}`, { method:"PUT", body: JSON.stringify(form) });
        setFunds(prev => prev.map(f => f.id === editFund.id ? updated : f));
      } else {
        const created = await apiFetch("/finance/funds", { method:"POST", body: JSON.stringify(form) });
        setFunds(prev => [...prev, created]);
      }
      setShowFundModal(false); setEditFund(null);
    } catch(e) { console.error(e); }
  };

  // BUILD-88a A.3 — a budget line is (account, FUND, year, amount), and all
  // four are editable. Re-reading after the write is what keeps the actual and
  // the variance honest: a fund change moves which money the line is compared
  // against, and a local patch would have shown the old comparison.
  const handleBudgetChange = async (accountId, amount, fundId = null) => {
    try {
      await apiFetch("/finance/budgets", { method:"POST", body: JSON.stringify({ accountId, year: budgetYear, amount, fundId: fundId || null , basis: budgetBasisNow }) });
      await reloadBudgets(budgetYear);
    } catch(e) { setBudgetErr(errorMessage(e, "That budget could not be saved.")); }
  };
  const handleBudgetFund = async (row, fundId) => {
    try {
      // Write the new line first, then remove the one it left: a budget that
      // vanishes between two requests is worse than one that briefly exists twice.
      await apiFetch("/finance/budgets", { method:"POST", body: JSON.stringify({ accountId: row.accountId, year: budgetYear, amount: row.budget, fundId: fundId || null , basis: budgetBasisNow }) });
      if (row.id) await apiFetch(`/finance/budgets/${row.id}`, { method:"DELETE" });
      await reloadBudgets(budgetYear);
    } catch(e) { setBudgetErr(errorMessage(e, "That budget could not be moved.")); }
  };
  const handleBudgetDelete = async (row) => {
    if (!row.id) return;
    try { await apiFetch(`/finance/budgets/${row.id}`, { method:"DELETE" }); await reloadBudgets(budgetYear); }
    catch(e) { setBudgetErr(errorMessage(e, "That budget could not be removed.")); }
  };



  // BUILD-12: the page-subtitle blurb was removed (it duplicated the stat
  // cards). Its one non-duplicated number — the vs-prior-period delta — is
  // surfaced on the Revenue card caption below so nothing is silently lost.
  const revDeltaCaption = (() => {
    if (!summary) return null;
    // FIX-60: against the SAME DAYS last year (the server's samePoint), and
    // the caption names them: "↓ $1,200 vs Jul 1 to Oct 30 last FY".
    const sp = summary.samePoint;
    const rev = summary.ytdRevenue || 0, prior = sp ? (summary.samePointRevenue || 0) : (summary.priorRevenue || 0);
    const delta = rev - prior;
    if (!(prior > 0 && delta !== rev)) return null;
    const lastWord = yearMode === "fiscal" ? "last FY" : "last year";
    const days = sp ? `${displayMonthDay(sp.from)} to ${displayMonthDay(sp.to)} ` : "";
    return delta === 0 ? `Level with ${days}${lastWord}` : `${delta >= 0 ? "↑" : "↓"} ${fmtFull(Math.abs(delta))} vs ${days}${lastWord}`;
  })();

  if (loading) return (
    <div style={{ display:"flex", flexDirection:"column", gap:16 }}>
      <PageTitle main="Your" accent="money."/>
      <div style={{ color:T.ink3, fontSize:13 }}>Loading your money…</div>
    </div>
  );

  const addBtnHandler = (fn) => isReadOnly ? undefined : fn;

  // BUILD-12 clickability: drill any aggregate into the Transactions ledger,
  // pre-filtered by type/fund where it makes sense (no month filter exists yet,
  // so monthly rows land on the full ledger — noted gap).
  const gotoTxns = (patch = {}) => {
    if (patch.type !== undefined) setTxnType(patch.type);
    if (patch.fund !== undefined) { setTxnFund(patch.fund); if (patch.fund && txnYear !== "all") { setTxnYear("all"); reloadTxns("all"); } }
    setSubtab("transactions");
  };

  return (
    <div style={{ display:"flex", flexDirection:"column", gap:14 }}>
      {/* Title + year-basis toggle share one row (no dead band under the title). */}
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", gap:16, flexWrap:"wrap" }}>
        <PageTitle main="Your" accent="money."/>
        <div style={{ display:"flex", flexDirection:"column", alignItems:"flex-end", gap:4, marginTop:6 }}>
          <div style={{ display:"flex", alignItems:"center", gap:8 }}>
            <span style={{ fontSize:11, color:T.ink3 }}>Year basis:</span>
            <div style={{ display:"flex", background:T.bg, border:"1px solid "+T.bg3, borderRadius:8, overflow:"hidden" }}>
              {[["fiscal","Fiscal Year"],["calendar","Calendar Year"]].map(([v,l]) => (
                <button key={v} aria-pressed={yearMode===v} onClick={() => handleYearModeChange(v)}
                  style={{ background:"transparent", border:"none", padding:"6px 14px", color:T.ink3, fontSize:12, fontWeight:400, cursor:"pointer", whiteSpace:"nowrap", ...activeMark(yearMode===v,"bottom") }}>
                  {l}
                </button>
              ))}
            </div>
          </div>
          {summary?.periodLabel && (
            <div data-testid="finance-basis" style={{ fontSize:11, color:T.ink3 }}>
              {yearMode === "fiscal" ? "Fiscal Year" : "Calendar Year"}{basisReady ? <> &nbsp;·&nbsp; {summary.periodLabel}</> : null}
            </div>
          )}
        </div>
      </div>

      {/* Modals */}
      {showTxnModal && <TransactionModal accounts={accounts} funds={funds} onSave={handleAddTxn} onRouted={handleRouted} onClose={() => setShowTxnModal(false)}/>}
      {(showFundModal || editFund) && <FundModal fund={editFund} onSave={handleSaveFund} onClose={() => { setShowFundModal(false); setEditFund(null); }}/>}

      <SectionTabs tabs={FIN_SECTIONS.map(x => ({ id: x.id, label: x.label }))} active={section}
        onSelect={id => { setSection(id); const sec = FIN_SECTIONS.find(x => x.id === id); if (sec) setSubtabRaw(sec.parts[0].id); }}
        className="finance-tabbar fr-tabbar" dataKey="fin-section"
        stripProps={{ "data-fin-strip": "", "aria-label": "Finance" }} style={{ marginBottom: 12 }}/>
      {(() => {
        const sec = FIN_SECTIONS.find(x => x.id === section) || FIN_SECTIONS[0];
        return (
          <>
            <div style={{ display:"flex", alignItems:"baseline", gap:12, flexWrap:"wrap", margin:"0 0 10px" }}>
              <div style={{ fontSize:13, color:T.ink3 }}>{sec.question}</div>
            </div>
            {sec.parts.length > 1 && (
              <div data-fin-parts="" role="navigation" aria-label={sec.label}
                style={{ display:"flex", flexWrap:"wrap", gap:2, marginBottom:14, borderBottom:"1px solid "+T.hair }}>
                {sec.parts.map(pt => {
                  const on = subtab === pt.id;
                  return (
                    <button key={pt.id} data-fin-part={pt.id} aria-current={on ? "true" : undefined}
                      onClick={() => setSubtabRaw(pt.id)}
                      style={{ display:"inline-flex", alignItems:"center", gap:6, background:"transparent", color:T.ink3,
                               border:"none", borderRadius:"6px 6px 0 0", padding:"6px 12px", fontSize:12.5,
                               fontWeight:600, cursor:"pointer", whiteSpace:"nowrap", ...activeMark(on,"bottom") }}>
                      {pt.label}
                    </button>
                  );
                })}
              </div>
            )}
          </>
        );
      })()}

      {/* ── Restricted (BUILD-100 Part 7) ── */}
      {/* FIX-1 E: where restricted money sits is the first thing Finance shows,
          with cash on hand beneath it in one line and its defining sentence. */}
      {subtab === "restricted" && <>
        <RestrictedView isReadOnly={isReadOnly} onNavigate={onNavigate}/>
        {summary && (
          <Card>
            <div data-testid="cash-on-hand-line" style={{ display:"flex", alignItems:"baseline", gap:12, flexWrap:"wrap" }}>
              <span style={{ fontSize:11, color:T.ink3 }}>Cash on hand</span>
              <span style={{ fontSize:18, fontWeight:800, color:T.ink, fontFamily:"var(--font-serif)" }}>{fmt(summary.cashOnHand)}</span>
            </div>
            <div style={{ fontSize:12, color:T.ink3, marginTop:4, lineHeight:1.55 }}>{CASH_ON_HAND_SENTENCE}</div>
          </Card>
        )}
      </>}

      {/* ── Payouts (FIX-1 E): which gifts made up this payout ── */}
      {subtab === "payouts" && <PayoutsView onNavigate={onNavigate} openId={openPayout} onOpen={setOpenPayout}/>}

      {/* ── FIN-1 · the deposit sheet, where a treasurer looks for it ── */}
      {subtab === "deposits" && <DepositDeskCard isReadOnly={isReadOnly} testid="fin-open-deposit-sheet"/>}

      {/* ── GIFTS-2 · the monthly and yearly plans, where a treasurer looks for money arriving ── */}
      {subtab === "recurring" && <RecurringView onNavigate={onNavigate} isReadOnly={isReadOnly}/>}

      {/* ── FIN-1 · the year-end statement run, in Exports with the rest ── */}
      {subtab === "yearend" && <YearEndCard isReadOnly={isReadOnly} onNavigate={onNavigate}/>}

      {/* ── Monthly close (FIX-1 E): what goes to the bookkeeper this month ── */}
      {subtab === "close" && <MonthlyClose/>}

      {/* ── Overview ── */}
      {subtab === "overview" && <>
        {/* FIN-1 — THE FOUR FIGURES A TREASURER OPENS FINANCE TO ASK, above
            everything else, each one opening its rows and footing to the
            cent. The period tiles below are unchanged and still there: they
            answer a different question (the fiscal-year picture) and one is
            not a replacement for the other. */}
        <FinOverview onNavigate={onNavigate} ledgerEmpty={!!summary?.ledgerEmpty}/>
        {/* SWEEP-5: an empty ledger is one card, with what fills it. */}
        {summary?.ledgerEmpty && (
          <Card>
            <div data-testid="fin-ledger-empty">
              <div style={{ fontSize:14, fontWeight:700, color:T.ink }}>Nothing is in the ledger yet</div>
              <div style={{ fontSize:13, color:T.ink2, lineHeight:1.6, marginTop:4, maxWidth:720 }}>
                {summary.giftHistoryTotal > 0
                  ? `Your ${fmtWhole(summary.giftHistoryTotal)} of giving across ${countLabel(summary.giftHistoryCount, "gift")} is giving history, so cash on hand, revenue, expenses and fund balances start at zero and fill as money moves through Steward. ${summary.giftHistoryNote && !/^No gift/.test(summary.giftHistoryNote) ? summary.giftHistoryNote + " " : ""}${FIN_CONNECT}`
                  : `Cash on hand, revenue, expenses and fund balances fill as money moves through Steward. ${FIN_CONNECT}`}
              </div>
              <div style={{ display:"flex", gap:10, flexWrap:"wrap", marginTop:12 }}>
                {!isReadOnly && <button type="button" data-testid="fin-ledger-log" onClick={() => setShowTxnModal(true)}
                  style={{ background:T.greenDk, color:T.onFill, border:"none", borderRadius:8, padding:"9px 14px", fontSize:12.5, fontWeight:700, cursor:"pointer" }}>Log a transaction</button>}
                {summary.giftHistoryTotal > 0 && <button type="button" onClick={() => onNavigate("reports")}
                  style={{ background:T.white, color:T.ink, border:"1.5px solid "+T.bg3, borderRadius:8, padding:"9px 14px", fontSize:12.5, fontWeight:700, cursor:"pointer" }}>See giving in Reports</button>}
              </div>
            </div>
          </Card>
        )}
        <BooksMorning onNavigate={onNavigate} />
        {summary && !summary.ledgerEmpty && (
          <>
            <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(160px,1fr))", gap:10 }}>
              {[
                // Cash on Hand is ALL-TIME (Σ income − Σ expense over the whole ledger);
                // the other three are the selected period. The captions make the scope
                // explicit so a treasurer never reads cash and period revenue as the
                // same kind of number.
                ["Cash on hand", fmt(summary.cashOnHand), summary.cashOnHand >= 0 ? IN : T.brassText, CASH_ON_HAND_SENTENCE, () => gotoTxns({ type: "" })],
                [yearMode==="fiscal" ? "FY revenue" : "YTD revenue", basisReady ? fmt(summary.ytdRevenue) : "–", IN, basisReady ? revDeltaCaption || summary.periodLabel : "Reading…", () => gotoTxns({ type: "income" }), summary.basis && summary.basis.revenue],
                // SWEEP-5: spending is not an error. Expenses read ink; a
                // negative surplus is brass, the "look here" colour, not red.
                [yearMode==="fiscal" ? "FY expenses" : "YTD expenses", basisReady ? fmt(summary.ytdExpenses) : "–", IN, basisReady ? summary.periodLabel : "Reading…", () => gotoTxns({ type: "expense" })],
                ["Net surplus", basisReady ? fmt(summary.netSurplus) : "–", !basisReady || summary.netSurplus >= 0 ? IN : T.brassText, basisReady ? summary.periodLabel : "Reading…", () => gotoTxns({ type: "" })],
              ].map(([label, value, color, caption, onClick, basis]) => (
                <div key={label} {...interactive(onClick, { label: `View ${label} in transactions` })} title={basis || undefined}
                  style={{ background:T.white, border:"1px solid "+T.bg3, borderRadius:12, padding:"14px 16px" }}>
                  <div style={{ fontSize:12, color:T.ink3, fontWeight:600, marginBottom:4 }}>{basis ? <abbr data-testid="fin-revenue-basis" title={basis} style={{ textDecoration:"underline dotted" }}>{label}</abbr> : label}</div>
                  <div style={{ fontSize:22, fontWeight:800, color, fontFamily:"var(--font-serif)" }}>{value}</div>
                  {caption && <div style={{ fontSize:10, color:T.ink3, marginTop:4 }}>{caption}</div>}
                </div>
              ))}
            </div>
            {/* TRUTH-6: one line from Fundraising's figure to this one, every part computed (server/finance/basis.js). */}
            {summary.basis && summary.basis.line && (
              <div data-testid="finance-reconcile" title={summary.basis.sentence} style={{ fontSize:12.5, color:T.ink3, lineHeight:1.5 }}>{`${summary.basis.line} ${summary.basis.sentence}`}</div>
            )}
            {/* HONEST-1 item 3: QuickBooks' one status line, the same as Settings, Connections reads. */}
            <ConnectionLines onNavigate={onNavigate} providers={["quickbooks"]} states={["working", "waiting", "needs_you"]} testid="finance-qbo-line" />
          </>
        )}
        {/* B1 — never let Finance read as "$0 raised" next to a Reports page
            showing years of giving. When imported historical giving lives in
            Reports but not the ledger, say so plainly and cross-link, so a
            treasurer can reconcile the two numbers instead of distrusting both. */}
        {/* TRUTH-3 (W-1107-Finance-39X): not an alarm. Every gift is posted,
            waiting to post with its deposit, or history only (an import from
            before this fiscal year, whose books are already closed). The three
            foot to every gift (shared/numbers/ledgerStatus.js). */}
        {summary?.ledgerStatus && summary.ledgerStatus.all.count > 0 && (
          <div data-testid="ledger-status" style={{ background:T.white, border:"1px solid "+T.bg3, borderRadius:12, padding:"14px 16px", display:"flex", gap:18, flexWrap:"wrap" }}>
            {[["posted", "Posted to the ledger (deposit batches)"], ["waiting", "Waiting to post"], ["history", "History only (before Steward)"]].map(([k, label]) => {
              const f = summary.ledgerStatus[k];
              return (
                <div key={k} data-testid={`ledger-status-${k}`} style={{ flex:"1 1 200px", minWidth:180 }} title={f.sentence}>
                  <div style={{ fontSize:12, fontWeight:700, color:T.ink3 }}>{label}</div>
                  <div style={{ fontSize:16, fontWeight:800, color:T.ink }}><Figure variant="inline" kind="money" value={f.amount} label={label} definition={f.sentence} source={{ key: "ledger-status", params: { status: k } }} /></div>
                  <div style={{ fontSize:12, color:T.ink3, lineHeight:1.5 }}><Figure variant="inline" kind="count" value={f.count} label={`${label}, gifts`} definition={f.sentence} source={{ key: "ledger-status", params: { status: k, measure: "count" } }} unit={f.count === 1 ? "gift" : "gifts"} />{`. ${f.sentence}`}</div><BridgeLine bridge={f.bridge} label={label}/>
                </div>
              );
            })}
            <WaitingAge age={summary.ledgerStatus.waiting && summary.ledgerStatus.waiting.age} count={summary.ledgerStatus.waiting && summary.ledgerStatus.waiting.count} onDeposits={() => setSubtab("deposits")} />
            <LedgerFoot foot={summary.ledgerStatus.foot} />
          </div>
        )}
        <WaitingToConfirm line={summary && summary.waitingToConfirm} />
        <UnrecordedCharges isReadOnly={isReadOnly} />
        {summary?.ledgerStatus && summary.ledgerStatus.all.count > 0 && <PostToBooks isReadOnly={isReadOnly} onChanged={() => reloadSummary().catch(() => {})}/>}
        <MoneyInStrip onNavigate={onNavigate} cashOnHand={summary ? summary.cashOnHand : null} onOpenPayout={id => { setOpenPayout(id); setSubtab("payouts"); }}/>
        {!summary?.ledgerEmpty && <>
        <Card>
          {/* Follows the selected year basis (server-supplied, Jul-first under
              fiscal) and collapses empty months into a single line instead of a
              wall of $0 bars. */}
          <SectionLabel>Monthly Breakdown · {summary?.monthlyLabel || ""}</SectionLabel>
          <div data-testid="fin-breakdown-def" style={{ fontSize:12, color:T.ink3, margin:"-4px 0 12px" }}>{/* FIX-66: the same gifts as Money in, by month, so the two agree to the cent */}Each month's income is every gift that counts in it, posted or not yet posted, and money logged by hand; less refunds and money out. A gift dated after today, or one nobody has confirmed, is in no month. Money in, by month counts the same gifts.</div>
          {(() => {
            const months = summary?.monthly || [];
            const active = months.filter(m => m.income !== 0 || m.expense !== 0);
            if (active.length === 0)
              return <EmptyState title="No money has moved yet" message="Log your first transaction, or connect Stripe above, and your month-by-month income and spending will chart here."/>;
            const maxBar = Math.max(...active.map(m => m.income), 1);
            const hidden = months.length - active.length;
            return <>
              {active.map((m) => {
                const net = m.income - m.expense;
                return (
                  <Fragment key={m.key}><div {...interactive(() => gotoTxns({ type: "" }), { label: `View ${m.label} transactions` })}
                    style={{ padding:"0 12px 12px", margin:"0 -12px 12px", borderRadius:8, borderBottom:"1px solid "+T.bg3 }}>
                    <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:6 }}>
                      <span style={{ fontSize:13, fontWeight:700, color:T.ink }}>{m.label}</span>
                      <div style={{ display:"flex", gap:12 }}>
                        <span style={{ fontSize:11, color:IN }} title={m.unposted ? summary.unpostedSentence : undefined}>↑ {fmtFull(m.income)}{m.unposted ? <span data-testid={"fin-breakdown-unposted-" + m.key} style={{ color:T.ink3 }}>{` (${fmtFull(m.unposted)} not posted yet)`}</span> : null}</span>
                        <span style={{ fontSize:11, color:OUT }}>↓ {fmtFull(m.expense)}</span>
                        <span style={{ fontSize:12, fontWeight:700, color:net>=0?IN:OUT }}>{net>=0?"+":""}{fmtFull(net)}</span>
                      </div>
                    </div>
                    <div style={{ height:5, background:T.bg2, borderRadius:99, overflow:"hidden", marginBottom:3 }}>
                      <div style={{ height:"100%", width:`${(m.income/maxBar)*100}%`, background:T.greenDk, borderRadius:99 }}/>
                    </div>
                    <div style={{ height:4, background:T.bg2, borderRadius:99, overflow:"hidden" }}>
                      <div style={{ height:"100%", width:`${(m.expense/maxBar)*100}%`, background:T.gold500, borderRadius:99 }}/>
                    </div>
                  </div>{m.bridge && <div style={{ margin:"-6px 0 14px" }}><BridgeLine bridge={m.bridge} label={`${m.label} income`}/></div>}</Fragment>
                );
              })}
              {hidden > 0 && (
                <div style={{ fontSize:12, color:T.ink3, fontStyle:"italic", paddingTop:2 }}>
                  No activity yet in the other {countLabel(hidden, "month")}.
                </div>
              )}
            </>;
          })()}
        </Card>
        <Card>
          <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", gap:10, marginBottom:4 }}>
            <div>
              <SectionLabel>Fund Balances</SectionLabel>
              <div style={{ fontSize:10, color:T.ink3, marginTop:2 }}>Cumulative, all money in minus out, since inception</div>
            </div>
            {onNavigate && funds.length > 0 && (
              <button onClick={() => onNavigate("reports", { report: "std:by-fund" })} style={{ background:"none", border:"none", color:T.greenText, fontSize:12, fontWeight:700, cursor:"pointer", padding:0 }}>Gifts by fund →</button>
            )}
          </div>
          {finFundBalances.length === 0
            ? <EmptyState title="No funds yet" message="Funds are how you track which dollars are restricted. Add one under the Funds tab and every gift you log can be tagged to it."/>
            : finFundBalances.map((f, i) => (
              <div key={f.name} {...interactive(() => f.id ? gotoTxns({ fund: f.id }) : setSubtab("funds"), { label: `View ${f.name} fund` })}
                style={{ display:"flex", alignItems:"center", gap:12, padding:"11px 12px", margin:"0 -12px", borderRadius:8, borderBottom: i < finFundBalances.length - 1 ? "1px solid "+T.bg3 : "" }}>
                <div style={{ width:10, height:10, borderRadius:"50%", background:f.restricted?T.gold:T.greyFill, flexShrink:0 }}/>
                <div style={{ flex:1 }}>
                  <div style={{ fontSize:13, fontWeight:600, color:T.ink }}>{fundById[f.id] ? fundDisplayName(fundById[f.id]) : f.name}</div>
                  <div style={{ fontSize:10, color:f.restricted?T.brassText:T.ink3, fontWeight:600, marginTop:1 }}>{f.restricted ? "Restricted" : "Unrestricted"}</div>
                </div>
                <div style={{ fontSize:18, fontWeight:800, color:f.balance>=0?T.ink:OUT, fontFamily:"var(--font-serif)" }}>{fmt(f.balance)}</div>
              </div>
            ))}
        </Card>
        </>}
      </>}

      {/* ── Transactions ── */}
      {subtab === "transactions" && <>
        <div style={{ display:"flex", gap:8, flexWrap:"wrap", alignItems:"center" }} className="filter-bar">
          <input value={txnFilter} onChange={e => setTxnFilter(e.target.value)} data-testid="txn-search" placeholder={TXN_SEARCH_HINT} title={TXN_SEARCH_HINT} style={{ ...inp, flex:1, minWidth:220 }}/>
          <select data-testid="txn-type" value={txnType} onChange={e => setTxnType(e.target.value)} style={{ ...inp, width:140, cursor:"pointer" }}>
            {TXN_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <select value={txnSource} onChange={e => setTxnSource(e.target.value)} style={{ ...inp, width:130, cursor:"pointer" }}>
            <option value="">All sources</option>
            <option value="online">Online · Stripe</option>
            <option value="gift">Gift</option>
            <option value="manual">Manual</option>
            <option value="import">Import</option>
          </select>
          <select value={txnFund} onChange={e => { setTxnFund(e.target.value); if (e.target.value && txnYear !== "all") { setTxnYear("all"); reloadTxns("all"); } }} style={{ ...inp, width:140, cursor:"pointer" }}>
            <option value="">All funds</option>
            {funds.map(f => <option key={f.id} value={f.id}>{fundDisplayName(f)}</option>)}
          </select>
          <select data-testid="txn-year" value={txnYear} onChange={e => { const yr = e.target.value === "all" ? "all" : parseInt(e.target.value); setTxnYear(yr); reloadTxns(yr); }} style={{ ...inp, width:110, cursor:"pointer" }}>
            {/* FLOWS-11: every year, so a fund's lines can foot to its balance (a balance is all-time) */}
            <option value="all">All years</option>
            {TXN_YEARS().map(y => <option key={y} value={y}>{y}</option>)}
          </select>
          <button style={writeBtn(isReadOnly, btn(T.inkFill))} onClick={addBtnHandler(() => setShowTxnModal(true))} title={isReadOnly ? RO_TIP : ""}>+ Add transaction</button>
        </div>
        {/* SCOPE-1 item 1: what the list counts, and the step from its total to Posted and to lifetime, every cent named */}
        <TxnCompare scope={txnScopeSentence(txnYear)} cmp={txnCompare(transactions, summary && summary.ledgerStatus, txnYear)}/>
        <Card style={{ padding:0, overflow:"hidden" }}>
          {sortedTxns.length === 0 && txnWaiting && txnDates
            ? <div role="status" style={{ padding:"22px 20px", fontSize:13, color:T.ink3 }}>Updating…</div>
            : sortedTxns.length === 0
            ? (transactions.length > 0 && (txnType || txnSource || txnFund || txnFilter)
              // FLOWS-13 item 4: emptied by its filters, it says so (shared/filteredEmpty.js), never "to begin".
              ? <EmptyState title="No transactions match" message={filteredEmptySentence(transactions.length, "transaction")}
                  action="Clear filters" onAction={() => { setTxnType(""); setTxnSource(""); setTxnFund(""); setTxnFilter(""); }}/>
              : <EmptyState title="No transactions here" message={txnYear !== "all" && transactions.length === 0 ? `No transactions are dated in ${txnYear}. Pick All years to see every one, or log one.` : "This is your unified ledger, every online gift, manual entry, and imported record lands here. Log one, or connect Stripe, to begin."}/>)
            : (
              <div style={{ overflowX:"auto" }}>
                <table style={{ width:"100%", borderCollapse:"collapse", fontSize:13 }}>
                  <thead>
                    <tr style={{ background:T.bg2 }}>
                      {[["date","Date"],["amount","Amount"],["description","Description"],["account_name","Account"],["fund_name","Fund"]].map(([col, label]) => (
                        <th key={col} onClick={() => toggleSort(col)} style={{ padding:"10px 14px", textAlign:"left", fontSize:11, fontWeight:700, color:T.ink3, cursor:"pointer", whiteSpace:"nowrap" }}>
                          {label}{sortArrow(col)}
                        </th>
                      ))}
                      <th style={{ padding:"10px 14px", width:40 }}/>
                    </tr>
                  </thead>
                  <tbody>
                    {txnView.map((v, i) => {
                      const t = v.t;
                      const sm = sourceMeta(t.source, t.grant_id);
                      const linkedDonor = t.donor_id && donorById[t.donor_id];
                      if (v.head) return <SplitGiftRow key={t.id + ":gift"} v={v} onDelete={handleDeleteTxn}/>;
                      return (
                      <tr key={t.id + ":" + (t.fund_id || "")} data-testid={v.line ? "txn-split-line" : undefined} style={{ borderTop:"1px solid "+T.bg3, background: i%2===0?T.white:T.ground }}>
                        <td style={{ padding:"10px 14px", color:T.ink3, whiteSpace:"nowrap" }}>{displayDate(t.date)}</td>
                        {(() => { const lv = lineView(t);   // NUMBERS-13 item 1: a refund reads "−$15", as the total counts it
                          return <td data-testid="txn-amount" data-kind={lv.kind} style={{ padding:"10px 14px", fontWeight:700, color:lv.kind==="in"?IN:OUT, whiteSpace:"nowrap", textAlign:"right" }}>
                            {lv.sign}{fmtFull(lv.cents / 100)}{lv.kind === "refund" && <span style={{ display:"block", fontSize:10, fontWeight:600, color:T.ink3 }}>refund</span>}
                          </td>; })()}
                        <td style={{ padding: v.line ? "10px 14px 10px 32px" : "10px 14px" }}>
                          <div style={{ display:"flex", alignItems:"center", gap:8, flexWrap:"wrap" }}>
                            <span style={{ fontWeight:600, color:T.ink }}>{v.line ? `Part to ${t.fund_name || "a fund"}` : t.description}</span>
                            <span style={{ background:sm.bg, color:sm.color, borderRadius:99, padding:"1px 8px", fontSize:10, fontWeight:700 }}>{sm.label}</span>
                          </div>
                          {t.vendor_donor && <div style={{ fontSize:11, color:T.ink3, marginTop:2 }}>
                            {linkedDonor && onNavigate
                              ? <DonorLink id={t.donor_id} onOpen={() => onNavigate("donors", { selectDonorId:t.donor_id })} style={{ background:"none", border:"none", padding:0, color:T.greenText, fontWeight:600, cursor:"pointer", fontSize:11, textDecoration:"underline" }}>{t.vendor_donor}</DonorLink>
                              : t.vendor_donor}
                          </div>}
                        </td>
                        <td style={{ padding:"10px 14px" }}>
                          {t.account_name && (
                            <span style={{ background:T.white, color:T.ink, border:"1px solid "+(TYPE_COLOR[t.account_type]||T.bg3), borderRadius:6, padding:"2px 8px", fontSize:11, fontWeight:600 }}>
                              {t.account_code} {t.account_name}
                            </span>
                          )}
                        </td>
                        <td style={{ padding:"10px 14px" }}>
                          {(t.fund_name || t.fund_words) && (/* HONEST-9 item 2: a gift row names the gift's own fund, or that it has none, in the profile's words (FIX-90) */
                            <span data-testid="txn-fund" title={t.fund_sentence || undefined} style={{ background:t.fund_restricted?T.wash:T.bg2, color:t.fund_restricted?T.brassText:T.ink, borderRadius:6, padding:"2px 8px", fontSize:11, fontWeight:600 }}>
                              {(t.gift_fund_id || t.fund_id) && fundById[t.gift_fund_id || t.fund_id] ? fundDisplayName(fundById[t.gift_fund_id || t.fund_id]) : (t.fund_name || t.fund_words)}
                            </span>
                          )}
                        </td>
                        <td style={{ padding:"10px 14px" }}>
                          {!v.line && <button onClick={() => handleDeleteTxn(t.id)} style={{ background:"none", border:"none", cursor:"pointer", color:T.ink3, fontSize:14 }}>×</button>}
                        </td>
                      </tr>
                    );})}
                  </tbody>
                  <tfoot>
                    <tr style={{ borderTop:"2px solid "+T.bg3, background:T.bg2 }}>
                      <td style={{ padding:"10px 14px", fontSize:12, fontWeight:700, color:T.ink3 }}>Totals</td>
                      {(() => { const tot = ledgerTotals(sortedTxns);   // NUMBERS-13 item 1: the rows above, added (shared/numbers/ledgerTotals.js)
                        return <>
                          <td data-testid="txn-totals" data-in={tot.inCents} data-refunded={tot.refundedCents} data-out={tot.outCents} style={{ padding:"10px 14px", textAlign:"right" }}>
                            <div style={{ fontSize:12, color:IN, fontWeight:700 }}>+{fmtFull(tot.inCents / 100)}</div>
                            {tot.refundedCents > 0 && <div style={{ fontSize:12, color:OUT, fontWeight:700 }}>−{fmtFull(tot.refundedCents / 100)} refunded</div>}
                            <div style={{ fontSize:12, color:OUT, fontWeight:700 }}>−{fmtFull(tot.outCents / 100)}</div>
                          </td>
                          <td colSpan={4} data-testid="txn-totals-sentence" style={{ padding:"10px 14px", fontSize:12, color:T.ink3 }}>{tot.sentence}</td>
                        </>; })()}
                    </tr>
                    <FundFootRow fund={fundShown} txns={sortedTxns} year={txnYear}/>
                  </tfoot>
                </table>
              </div>
            )}
        </Card>
      </>}

      {/* ── Funds ── */}
      {subtab === "funds" && <>
        {/* FIN-1 — ONE CARD PER FUND: balance, in and out this period, and
            the restriction, with WHO restricted it read from the grants and
            the gifts rather than guessed from the fund's name. The table
            below is unchanged. */}
        <FinFundCards basis={yearMode}/>
        <div style={{ display:"flex", justifyContent:"flex-end" }}>
          <button style={writeBtn(isReadOnly, btn(T.inkFill))} onClick={addBtnHandler(() => setShowFundModal(true))} title={isReadOnly ? RO_TIP : ""}>+ Add fund</button>
        </div>
        <Card>
          {/* SWEEP-5: this list drew every fund a second time with a second
              balance, summed from this year's transactions only, under the
              cards above that show the all-time one: two numbers for one fund.
              It is where a fund is managed now, and the balance is said once. */}
          <SectionLabel>Manage funds</SectionLabel>
          <div style={{ fontSize:12, color:T.ink3, marginBottom:14, lineHeight:1.6 }}>
            Rename a fund, mark it restricted, see its transactions or retire it. Restricted funds hold donor- or grant-restricted dollars and must be spent only for the designated purpose.
          </div>
          {funds.length === 0
            ? <EmptyState title="No funds yet" message="Create your first fund, most orgs start with one General Operating fund and add restricted funds as grants and designated gifts come in."/>
            : funds.map((f, i) => {
            return (
              <div key={f.id} style={{ display:"flex", alignItems:"center", gap:12, padding:"12px 0", borderTop: i > 0 ? "1px solid "+T.bg3 : "" }}>
                <div style={{ width:10, height:10, borderRadius:"50%", background:f.restricted?T.gold:T.greyFill, flexShrink:0 }}/>
                <div style={{ flex:1 }}>
                  <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                    <span data-testid="manage-fund-name" style={{ fontSize:13, fontWeight:700, color:T.ink }}>{fundDisplayName(f)}</span>
                    <span style={{ fontSize:10, fontWeight:600, color:f.restricted?T.brassText:T.ink3 }}>{f.restricted ? "Restricted" : "Unrestricted"}</span>
                  </div>
                  {f.description && <div style={{ fontSize:12, color:T.ink3, marginTop:2 }}>{f.description}</div>}
                </div>
                <RecordLink to={tabHref("finance", { subtab: "transactions", fundId: f.id })} data-record-link="fund-txns"
                  style={{ ...ghostBtn, display:"inline-flex", alignItems:"center" }} onOpen={() => gotoTxns({ fund: f.id })}>View txns →</RecordLink>
                <button style={ghostBtn} data-testid={isImportedCode(f) ? "fund-edit-name" : undefined} onClick={() => setEditFund(f)}>{isImportedCode(f) ? "Edit name" : "Edit"}</button>
                {f.retired_at ? <span style={{ fontSize: 11, color: T.ink3 }}>Retired</span> : <RemoveMenu kind="fund" id={f.id} onDone={() => apiFetch("/finance/funds").then(x => setFunds(Array.isArray(x) ? x : [])).catch(() => {})} />}{/* FIX-41 */}
              </div>
            );
          })}
        </Card>
        <MergeFunds funds={funds} isReadOnly={isReadOnly} onChanged={() => apiFetch("/finance/funds").then(x => setFunds(Array.isArray(x) ? x : [])).catch(() => {})} />
      </>}

      {/* ── Budgets ── */}
      {subtab === "budgets" && <>
        <div style={{ display:"flex", gap:8, alignItems:"center" }}>
          {/* FIX-60: the picker follows the page's year basis. On Fiscal Year
              a budget is for the org's fiscal year, named the one way
              (FY 2026–27); three back and one ahead of this year. */}
          <span style={{ fontSize:13, color:T.ink3 }}>{budgetBasisNow === "fiscal" ? "Fiscal year:" : "Calendar year:"}</span>
          <select value={budgetYear || ""} data-testid="budget-year" onChange={e => { const yr = parseInt(e.target.value); setBudgetYear(yr); reloadBudgets(yr); }} style={{ ...inp, width: budgetBasisNow === "fiscal" ? 130 : 90, cursor:"pointer" }}>
            {budgetYear && [...new Set([...Array.from({ length: 5 }, (_, i) => budgetYear - 3 + i), budgetYear])].sort().map(y =>
              <option key={y} value={y}>{budgetBasisNow === "fiscal" ? fyLabelFromEnd(y, budgetMeta?.fiscalStartMonth || 7) : y}</option>)}
          </select>
          {!isReadOnly && <span style={{ fontSize:12, color:T.ink3, marginLeft:4 }}>Click any budget cell to edit inline. A budget can name a fund; leave it on "Whole account" for the whole column.</span>}
        </div>
        {budgetErr && <div role="alert" style={{ fontSize:12.5, color:T.terraText }}>{budgetErr}</div>}
        {/* FIX-60: lines set on the other kind of year are not lost, and the
            page says where they are. A budget set before budgets followed the
            fiscal year was a calendar budget, and stays one until set again. */}
        {budgetMeta && budgetMeta.otherBasis && budgetMeta.otherBasis.lines > 0 && (
          <div data-testid="budget-other-basis" style={{ fontSize:12.5, color:T.ink3, lineHeight:1.55 }}>
            {countLabel(budgetMeta.otherBasis.lines, "budget line")} {budgetMeta.otherBasis.lines === 1 ? "was" : "were"} set on the {budgetMeta.otherBasis.basis === "calendar" ? "calendar" : "fiscal"} year ({budgetMeta.otherBasis.years.join(", ")}) and {budgetMeta.otherBasis.lines === 1 ? "is" : "are"} kept there; switch the year basis to {budgetMeta.otherBasis.basis === "calendar" ? "Calendar Year" : "Fiscal Year"} at the top to see {budgetMeta.otherBasis.lines === 1 ? "it" : "them"}. A budget set here is for {budgetMeta.yearName}, {displayDate(budgetMeta.periodStart)} to {displayDate(budgetMeta.periodEnd)}.
          </div>
        )}
        {/* SWEEP-5: "Actual $0" beside a year of giving reads as a fault. */}
        {summary && (summary.ledgerEmpty || summary.hasUnledgeredGiving) && budgets.length > 0 && (
          <div data-testid="budget-actual-note" style={{ fontSize:12.5, color:T.ink3, lineHeight:1.55 }}>
            Actual is the ledger: what has moved through Steward this year. Imported giving history is not in the ledger, so it is not in Actual; it is in Reports.
          </div>
        )}
        {budgets.length === 0 && (
          <Card><EmptyState title="No revenue or expense accounts yet" message="Budgets are built from your chart of accounts, which Steward sets up when your organization starts. Once it has revenue and expense accounts they appear here to budget against."/></Card>
        )}
        {["revenue","expense"].map(section => {
          const rows = budgets.filter(b => b.accountType === section);
          if (!rows.length) return null;
          const totBudget = rows.reduce((s,b) => s + b.budget, 0);
          const totActual = rows.reduce((s,b) => s + b.actual, 0);
          const totVar = totBudget - totActual;
          return (
            <Card key={section}>
              <SectionLabel>{section === "revenue" ? "Revenue Budget" : "Expense Budget"}</SectionLabel>
              <div style={{ overflowX:"auto" }}>
              <table style={{ width:"100%", borderCollapse:"collapse", fontSize:13 }}>
                <thead>
                  <tr style={{ background:T.bg2 }}>
                    <th style={{ padding:"8px 12px", textAlign:"left", fontSize:11, fontWeight:700, color:T.ink3 }}>Account</th>
                    <th style={{ padding:"8px 12px", textAlign:"left", fontSize:11, fontWeight:700, color:T.ink3 }}>Fund</th>
                    <th style={{ padding:"8px 12px", textAlign:"right", fontSize:11, fontWeight:700, color:T.ink3 }}>Budget</th>
                    <th style={{ padding:"8px 12px", textAlign:"right", fontSize:11, fontWeight:700, color:T.ink3 }}>Actual YTD</th>
                    <th style={{ padding:"8px 12px", textAlign:"right", fontSize:11, fontWeight:700, color:T.ink3 }}>Variance</th>
                    <th style={{ padding:"8px 12px", textAlign:"right", fontSize:11, fontWeight:700, color:T.ink3 }}>Proj. Year-End</th>
                    <th style={{ padding:"8px 12px", width:80 }}/>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((b) => {
                    const pct = b.budget > 0 ? Math.round(b.actual / b.budget * 100) : 0;
                    const over = section === "expense" ? b.actual > b.budget : b.actual < b.budget * 0.5;   // the bar's colour
                    const projected = monthsElapsed > 0 && b.actual > 0 ? Math.round((b.actual / monthsElapsed) * 12) : b.actual;
                    const overProj = section === "expense" && b.budget > 0 && projected > b.budget;
                    return (
                      <tr key={b.id || b.accountId || "unplaced-" + section} data-budget-row={b.accountId || "unplaced"} style={{ borderTop:"1px solid "+T.bg3 }}>
                        <td style={{ padding:"10px 12px" }}>
                          <span style={{ fontSize:11, color:T.ink3, marginRight:8 }}>{b.accountCode}</span>
                          <span style={{ fontWeight:600, color:T.ink }}>{b.accountName}</span>
                          {/* HONEST-7 item 4: ledger lines on no account of this kind, said, never dropped */}
                          {b.unplaced && <div data-testid="budget-unplaced" style={{ fontSize:11, color:T.ink3, marginTop:2, maxWidth:320 }}>{b.sentence}</div>}
                        </td>
                        {/* A.3 — WHICH FUND this line commits. Blank is the whole
                            account, which is every budget written before today. */}
                        <td style={{ padding:"10px 12px" }}>
                          {b.unplaced ? <span style={{ color:T.ink3 }}>—</span> : isReadOnly
                            ? <span style={{ color:T.ink3 }}>{b.fundName || "Whole account"}</span>
                            : <select value={b.fundId || ""} aria-label="Fund" data-testid="budget-fund"
                                onChange={e => handleBudgetFund(b, e.target.value)}
                                style={{ ...inp, width:170, cursor:"pointer" }}>
                                <option value="">Whole account</option>
                                {fundsToOffer(funds, b.fundId).map(f => <option key={f.id} value={f.id}>{fundDisplayName(f)}</option>)}
                              </select>}
                        </td>
                        <td style={{ padding:"10px 12px", textAlign:"right" }}>
                          {isReadOnly || b.unplaced
                            ? <span style={{ fontWeight:600, color:T.ink }}>{fmtFull(b.budget)}</span>
                            : <BudgetInput value={b.budget} onSave={val => handleBudgetChange(b.accountId, val, b.fundId)}/>}
                        </td>
                        <td style={{ padding:"10px 12px", textAlign:"right", fontWeight:600, color:T.ink }}>
                          <div>{fmtFull(b.actual)}</div>
                          {b.budget > 0 && <div style={{ fontSize:10, color:T.ink3 }}>{pct}% of budget</div>}
                        </td>
                        <td style={{ padding:"10px 12px", textAlign:"right", fontWeight:700, color:Math.round(b.variance*100)===0?T.ink3:(section==="expense"?b.actual>b.budget:b.actual<b.budget)?BEHIND:IN }}>
                          {budgetVarianceText(b.variance, fmtFull, section)}
                        </td>
                        <td style={{ padding:"10px 12px", textAlign:"right", fontWeight:700, color:overProj?BEHIND:T.ink3 }}>
                          {fmtFull(projected)}
                          {overProj && <div style={{ fontSize:10, color:BEHIND }}>over budget</div>}
                        </td>
                        <td style={{ padding:"10px 12px" }}>
                          <div style={{ height:6, background:T.bg3, borderRadius:99, overflow:"hidden" }}>
                            <div style={{ height:"100%", width:`${Math.min(pct,100)}%`, background:over?BEHIND:IN, borderRadius:99 }}/>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr style={{ borderTop:"2px solid "+T.bg3, background:T.bg2 }}>
                    <td style={{ padding:"10px 12px", fontWeight:700, fontSize:12 }}>Total</td>
                    <td/>
                    <td style={{ padding:"10px 12px", textAlign:"right", fontWeight:700 }}>{fmtFull(totBudget)}</td>
                    <td style={{ padding:"10px 12px", textAlign:"right", fontWeight:700 }}>{fmtFull(totActual)}</td>
                    <td style={{ padding:"10px 12px", textAlign:"right", fontWeight:700, color:Math.round(totVar*100)===0?T.ink3:(section==="expense"?totVar<0:totVar>0)?BEHIND:IN }}>{budgetVarianceText(totVar, fmtFull, section)}</td>
                    <td style={{ padding:"10px 12px", textAlign:"right", fontWeight:700, color:T.ink3 }}>{fmtFull(monthsElapsed>0?Math.round((totActual/monthsElapsed)*12):totActual)}</td>
                    <td/>
                  </tr>
                </tfoot>
              </table>
              </div>
            </Card>
          );
        })}
      </>}

      {/* ── Audit Log ── */}
      {/* FIX-14 Part 2 — THE AUDIT LOG LIVES IN SETTINGS. One log for the
          whole organisation, at Settings, Audit log; the bookkeeper keeps a
          way to it from here. Admins see it there. */}
      {subtab === "audit" && <Card>
        <div style={{ fontSize:14, fontWeight:700, color:T.ink, marginBottom:6 }}>The audit log is in Settings</div>
        <div style={{ fontSize:13, color:T.ink3, lineHeight:1.6, marginBottom:12, maxWidth:560 }}>
          Every change anyone makes in Steward, gifts and funds included, with who, what and when, in one place. Your organization's admins can open it and export it as a CSV.
        </div>
        <RecordLink to={tabHref("settings", { section:"audit" })} onOpen={onNavigate ? () => onNavigate("settings", { section:"audit" }) : undefined}
          data-testid="finance-audit-link"
          style={{ display:"inline-block", background:T.greenDk, color:T.onFill, borderRadius:8, padding:"8px 14px", fontSize:12, fontWeight:700 }}>
          Open the audit log
        </RecordLink>
      </Card>}
    </div>
  );
}


// ── BudgetInput — inline editable cell ────────────────────────────────────
function BudgetInput({ value, onSave }) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(String(value));
  const keep = () => { if (amountReads(val)) { onSave(val); setEditing(false); } };   // FIX-70 item 4: the box stays open, as typed, until it reads
  if (editing) {
    return (
      <AmountInput
        autoFocus
        value={val}
        onChange={e => setVal(e.target.value)}
        onBlur={keep}
        onKeyDown={e => { if (e.key === "Enter") keep(); if (e.key === "Escape") setEditing(false); }}
        style={{ ...inp, width:90, padding:"4px 8px", textAlign:"right" }}
      />
    );
  }
  return (
    <span onClick={() => { setVal(String(value)); setEditing(true); }}
      style={{ cursor:"text", fontWeight:600, color:T.ink, padding:"4px 8px", borderRadius:6, border:"1px solid transparent", display:"inline-block", minWidth:80, textAlign:"right" }}
      title="Click to edit">
      {fmtFull(value)}
    </span>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
//  FIN-1 · THE SCREENS A TREASURER TRUSTS ON SIGHT
// ═══════════════════════════════════════════════════════════════════════════

// A figure that OPENS. The number, its one sentence, and the rows behind it —
// with the rows saying out loud whether they add up to the figure, because
// "trust me" is exactly what a bookkeeper will not do.
function FinFigure({ f, onOpen }) {
  return (
    <button data-testid={"fin-figure-" + f.key} onClick={() => onOpen(f)} title={f.definition}
      style={{ background:T.white, border:"1px solid "+T.hair, borderRadius:12, padding:"15px 16px",
               textAlign:"left", cursor:"pointer", fontFamily:"inherit", minWidth:0 }}>
      <div style={{ fontSize:12, color:T.ink3, fontWeight:600, marginBottom:5 }}>{f.label}</div>
      <div style={{ fontSize:26, fontWeight:800, color:T.ink, fontFamily:"var(--font-serif)", lineHeight:1.1 }}>{fmtFull(f.amount)}</div>
    </button>
  );
}

// POLISH-1 Part 6 — "Set a fund for these". One fund, chosen here, put on
// every gift with no fund through the gift's own edit (PUT /gifts/:id), the
// same audited write a person makes from the gift itself, so the ledger stamp
// follows the fund and every change is in the audit log.
function SetFundModal({ item, onClose, onDone }) {
  const [funds, setFunds] = useState(null);
  const [fundId, setFundId] = useState("");
  const [prog, setProg] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => { apiFetch("/finance/funds").then(f => setFunds(Array.isArray(f) ? f : [])).catch(() => setFunds([])); }, []);
  const apply = async () => {
    setErr("");
    try {
      const r = await apiFetch(`/finance/overview/rows?rows=noFund`);
      const ids = (r.rows || []).map(x => x.id);
      let done = 0, failed = 0;
      setProg({ done, total: ids.length });
      for (let i = 0; i < ids.length; i += 4) {
        await Promise.all(ids.slice(i, i + 4).map(id =>
          apiFetch(`/gifts/${id}`, { method: "PUT", body: JSON.stringify({ fund_id: fundId }) }).then(() => { done++; }, () => { failed++; })));
        setProg({ done, total: ids.length });
      }
      if (failed) setErr(`${failed} ${failed === 1 ? "gift" : "gifts"} did not change. Open them from the list to see why.`);
      else { onDone && onDone(); onClose(); }
    } catch (e) { setErr(errorMessage(e, "The fund was not set.")); }
  };
  return (
    <Modal onClose={onClose} title="Set a fund for these gifts">
      <div style={{ fontSize:13, color:T.ink2, lineHeight:1.6, marginBottom:12 }}>
        {item.count} {item.count === 1 ? "gift" : "gifts"} from the last year, {fmtFull(item.amount)}, have no fund. Pick the fund they belong to and Steward puts it on each one, the same as editing each gift.
      </div>
      {funds === null ? <div style={{ fontSize:13, color:T.ink3 }}>Loading your funds…</div> : !funds.length
        ? <div style={{ fontSize:13, color:T.ink3 }}>You have no funds yet. Add one under Funds first.</div>
        : <select aria-label="Fund" value={fundId} onChange={e => setFundId(e.target.value)} disabled={!!prog}
            style={{ background:T.white, border:"1px solid "+T.bg3, borderRadius:8, padding:"8px 10px", fontSize:13, color:T.ink, width:"100%" }}>
            <option value="">Choose a fund</option>
            {fundsToOffer(funds, fundId).map(f => <option key={f.id} value={f.id}>{fundDisplayName(f)}</option>)}
          </select>}
      {prog && <div data-testid="set-fund-progress" style={{ fontSize:12.5, color:T.ink3, marginTop:10 }}>{prog.done} of {prog.total} done</div>}
      {err && <div role="alert" style={{ fontSize:13, color:T.terraText, marginTop:10 }}>{err}</div>}
      <div style={{ display:"flex", gap:10, marginTop:14 }}>
        <button type="button" onClick={apply} disabled={!fundId || !!prog}
          style={{ ...btn(), ...((!fundId || prog) ? { opacity:0.5, cursor:"not-allowed" } : {}) }}>Set this fund</button>
        <button type="button" onClick={onClose} style={{ ...btn(T.white, T.ink), border:"1px solid "+T.bg3 }}>Cancel</button>
      </div>
    </Modal>
  );
}

// SWEEP-5 · GIVING AND THE LEDGER, SAID APART. With imported history and no
// Stripe, Overview put "Money in this month $45,340" beside a row of ledger
// $0s (restricted, unrestricted, cash, revenue, expenses, surplus, a "No money
// has moved yet" card and a $0 fund list) and nothing said which was which.
// Giving is the gifts; the ledger is money moving through Steward. Each is
// under its own heading now, and an EMPTY ledger is one card that says so
// and what fills it, never a wall of zeros that reads as broken.
const GIVING_FIGS = new Set(["moneyInThisMonth", "unmatched"]);
const FinHead = ({ title, line, testid }) => (
  <div data-testid={testid} style={{ marginTop:4 }}>
    <div style={{ fontSize:15, fontWeight:700, color:T.ink }}>{title}</div>
    {line && <div style={{ fontSize:12.5, color:T.ink3, lineHeight:1.55, marginTop:2 }}>{line}</div>}
  </div>
);
function FinOverview({ onNavigate, ledgerEmpty }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState(null);
  const [setFund, setSetFund] = useState(null);
  // FIX-59: imported gifts she says were banked before they were imported
  const [marked, setMarked] = useState(null);
  const [markErr, setMarkErr] = useState("");
  const reload = () => apiFetch("/finance/overview").then(setD).catch(() => {});
  async function markDeposited(importId) {
    setMarkErr("");
    try { const r = await apiFetch("/finance/imported-deposited", { method:"POST", body: JSON.stringify(importId ? { importId } : {}) }); setMarked(r); reload(); }
    catch (e) { setMarkErr(errorMessage(e, "Those gifts were not marked.")); }
  }
  async function undoMarked() {
    setMarkErr("");
    try { const r = await apiFetch("/finance/imported-deposited/undo", { method:"POST", body: JSON.stringify({ batchId: marked.batchId }) }); setMarked({ sentence: r.sentence }); reload(); }
    catch (e) { setMarkErr(errorMessage(e, "That did not undo.")); }
  }
  useEffect(() => {
    let alive = true;
    apiFetch("/finance/overview").then(r => { if (alive) setD(r); })
      .catch(e => { if (alive) setErr(errorMessage(e, "Steward could not add up this month.")); });
    return () => { alive = false; };
  }, []);
  useLive("finance.this-month", ["gift", "pledge", "fund", "totals"], () => reload());   // FRESH-3: read once on mount, never again

  async function openFigure(f) {
    setOpen({ loading: true, label: f.label, definition: f.definition });
    try { setOpen({ ...(await apiFetch(`/finance/overview/rows?rows=${encodeURIComponent(f.rows)}`)), label: f.label, definition: f.definition }); }
    catch (e) { setOpen({ label: f.label, error: errorMessage(e, "Those rows did not open.") }); }
  }
  async function openMonth(m) {
    setOpen({ loading: true, label: m.month });
    try { setOpen({ ...(await apiFetch(`/finance/overview/month?month=${m.month}`)), label: m.month }); }
    catch (e) { setOpen({ label: m.month, error: errorMessage(e, "Those gifts did not open.") }); }
  }

  if (err) return <Card><div role="alert" style={{ fontSize:13, color:T.terraText }}>{err}</div></Card>;
  if (!d) return <Card><div style={{ fontSize:12, color:T.ink3 }}>Adding up this month…</div></Card>;

  const maxBar = Math.max(...d.byMonth.map(m => m.cents), 1);
  const monthWord = k => new Date(k + "-01T12:00:00Z").toLocaleDateString("en-US", { month:"short", timeZone:"UTC" });

  return (
    <div data-testid="fin-overview" style={{ display:"flex", flexDirection:"column", gap:14 }}>
      <FinHead testid="fin-giving-head" title="Giving" line={d.sentence}/>

      <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(170px,1fr))", gap:10 }}>
        {d.figures.filter(f => GIVING_FIGS.has(f.key)).map(f => <FinFigure key={f.key} f={f} onOpen={openFigure}/>)}
      </div>
      {/* SCOPE-1 item 4: the bank's check and the books' check, in one sentence, every cent named */}
      {d.waitingVsUnmatched && d.waitingVsUnmatched.sentence && (
        <div data-testid="fin-unmatched-vs-waiting" data-foots={String(!!d.waitingVsUnmatched.foots)} style={{ fontSize:12.5, color:T.ink3, lineHeight:1.55 }}>{d.waitingVsUnmatched.sentence}</div>
      )}

      {/* MONEY IN BY MONTH, and every bar opens its gifts. Empty months are
          zeros rather than gaps: a chart that skips them makes a quiet year
          look like a busy one. */}
      <Card>
        <SectionLabel>Money in, by month</SectionLabel>
        <div data-testid="fin-bars-def" style={{ fontSize:12, color:T.ink3, marginTop:2 }}>Gifts received each month. Money logged by hand and money out are in Overview's Monthly Breakdown, so its net can differ.</div>
        <div data-testid="fin-bars" style={{ display:"flex", alignItems:"flex-end", gap:6, height:120, marginTop:8 }}>
          {d.byMonth.map(m => (
            <button key={m.month} data-testid={"fin-bar-" + m.month} onClick={() => openMonth(m)}
              title={`${m.month} · ${fmtFull(m.amount)} from ${m.gifts} ${m.gifts === 1 ? "gift" : "gifts"}`}
              style={{ flex:1, display:"flex", flexDirection:"column", justifyContent:"flex-end", alignItems:"center",
                       gap:5, background:"none", border:"none", cursor:"pointer", fontFamily:"inherit", minWidth:0, height:"100%" }}>
              <span style={{ width:"100%", height:`${Math.max(2, (m.cents / maxBar) * 84)}%`,
                             background: m.cents ? T.greenDk : T.bg2, borderRadius:"5px 5px 0 0" }}/>
              <span style={{ fontSize:10, color:T.ink3, whiteSpace:"nowrap" }}>{monthWord(m.month)}</span>
            </button>
          ))}
        </div>
        <div style={{ fontSize:12, color:T.ink3, marginTop:10, lineHeight:1.5 }}>
          Twelve months of gifts, in your organization&apos;s own months. Every bar opens the gifts behind it.
        </div>
      </Card>

      {/* NEEDS YOU. Three things at most, each one a thing somebody can do
          today, each with its rows. Not a health score and not a warning. */}
      <Card>
        <SectionLabel>Needs you</SectionLabel>
        {!d.needsYou.length && (
          <div style={{ fontSize:13, color:T.ink3, lineHeight:1.6, marginTop:6 }}>
            Every gift is on a fund, every check is on a deposit, and no restricted grant has a report due inside sixty days.
          </div>
        )}
        {d.needsYou.map(n => (
          <div key={n.key}>
          <button data-testid={"fin-needs-" + n.key}
            onClick={() => openFigure({ rows: n.rows, label: n.label, definition: n.sentence })}
            style={{ display:"block", width:"100%", textAlign:"left", background:"none", border:"none",
                     borderTop:"1px solid "+T.hair, padding:"11px 2px", cursor:"pointer", fontFamily:"inherit" }}>
            <div style={{ display:"flex", justifyContent:"space-between", gap:12, alignItems:"baseline", flexWrap:"wrap" }}>
              <span style={{ fontSize:13.5, fontWeight:700, color:T.ink }}>{n.label}</span>
              <span style={{ fontSize:13, fontWeight:700, color:T.brassText }}>
                {n.count}{n.amount != null ? ` · ${fmtFull(n.amount)}` : ""}
              </span>
            </div>
            <div style={{ fontSize:12.5, color:T.ink3, marginTop:3, lineHeight:1.5 }}>{n.sentence}</div>
          </button>
          {n.action === "alreadyDeposited" && (
            <div data-testid="fin-needs-deposited" style={{ fontSize:12.5, color:T.ink2, lineHeight:1.5, padding:"0 2px 11px", display:"flex", gap:12, flexWrap:"wrap", alignItems:"baseline" }}>
              <button type="button" data-testid="fin-mark-deposited" onClick={() => markDeposited(null)}
                style={{ background:"none", border:"none", padding:0, color:T.greenText, fontWeight:700, fontSize:12.5, cursor:"pointer", fontFamily:"inherit", textDecoration:"underline" }}>
                {n.actionLabel}
              </button>
              {(n.runs || []).length > 1 && n.runs.map(r => (
                <button type="button" key={r.importId} onClick={() => markDeposited(r.importId)}
                  style={{ background:"none", border:"none", padding:0, color:T.ink2, fontSize:12.5, cursor:"pointer", fontFamily:"inherit", textDecoration:"underline" }}>
                  Only {r.name} ({r.count})
                </button>
              ))}
            </div>
          )}
          {/* POLISH-1 Part 6: a large share says why, in one line, with one action. */}
          {n.why && (
            <div data-testid={"fin-needs-why-" + n.key} style={{ fontSize:12.5, color:T.ink2, lineHeight:1.5, padding:"0 2px 11px", display:"flex", gap:10, flexWrap:"wrap", alignItems:"baseline" }}>
              <span>{n.why}</span>
              {n.action === "setFund" && (
                <button type="button" data-testid="fin-set-fund" onClick={() => setSetFund(n)}
                  style={{ background:"none", border:"none", padding:0, color:T.greenText, fontWeight:700, fontSize:12.5, cursor:"pointer", fontFamily:"inherit", textDecoration:"underline" }}>
                  Set a fund for these
                </button>
              )}
            </div>
          )}
          </div>
        ))}
      </Card>
      {(marked || markErr) && (
        <div role="status" data-testid="fin-marked" style={{ fontSize:13, color:T.ink2, lineHeight:1.5, display:"flex", gap:12, flexWrap:"wrap", alignItems:"baseline" }}>
          <span>{markErr || marked.sentence}</span>
          {marked && marked.batchId && (
            <button type="button" data-testid="fin-mark-undo" onClick={undoMarked}
              style={{ background:"none", border:"none", padding:0, color:T.greenText, fontWeight:700, fontSize:13, cursor:"pointer", fontFamily:"inherit", textDecoration:"underline" }}>Undo</button>
          )}
        </div>
      )}
      {setFund && <SetFundModal item={setFund} onClose={() => setSetFund(null)} onDone={reload}/>}

      <Definitions4 items={d.figures.filter(f => GIVING_FIGS.has(f.key)).map(f => [f.label, f.definition])}/>

      <FinHead testid="fin-ledger-head" title="The ledger"
        line="Money moving through Steward: online gifts once Stripe is connected, and the income and spending you log. Imported giving history is giving, above, and never posts here."/>
      {!ledgerEmpty && <>
        <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(170px,1fr))", gap:10 }}>
          {d.figures.filter(f => !GIVING_FIGS.has(f.key)).map(f => <div key={f.key} style={{ display:"flex", flexDirection:"column", minWidth:0 }}><FinFigure f={f} onOpen={openFigure}/><BridgeLine bridge={f.bridge} label={f.label}/></div>)}
        </div>
        <Definitions4 items={d.figures.filter(f => !GIVING_FIGS.has(f.key)).map(f => [f.label, f.definition])}/>
      </>}

      {open && (
        <Modal onClose={() => setOpen(null)} title={open.label + (open.total != null ? ` · ${fmtFull(open.total)}` : "")}>
          {open.error && <div role="alert" style={{ fontSize:13, color:T.terraText }}>{open.error}</div>}
          {open.loading && <div style={{ fontSize:13, color:T.ink3 }}>Opening the rows…</div>}
          {open.sentence && (
            <div data-testid="fin-rows-sentence"
              style={{ fontSize:13, color: open.foots === false ? T.brassText : T.ink2, lineHeight:1.6, marginBottom:12 }}>
              {open.sentence}
            </div>
          )}
          {open.definition && <div style={{ fontSize:12, color:T.ink3, lineHeight:1.55, marginBottom:12 }}>{open.definition}</div>}
          {open.rows && (
            <div style={{ maxHeight:380, overflowY:"auto" }}>
              {!open.rows.length && <div style={{ fontSize:13, color:T.ink3 }}>No rows.</div>}
              {open.rows.map((r, i) => (
                <div key={r.id || i} style={{ display:"flex", justifyContent:"space-between", gap:12, alignItems:"baseline",
                                              padding:"8px 0", borderBottom:"1px solid "+T.hair, fontSize:13 }}>
                  <span style={{ color:T.ink, minWidth:0 }}>
                    {r.date || r.report_due || r.name || ""}
                    {r.who ? ` · ${r.who}` : ""}{r.funder ? ` · ${r.funder}` : ""}{r.program ? ` · ${r.program}` : ""}
                    {r.fund ? <span style={{ color:T.ink3 }}> · {r.fund}</span> : null}
                    {r.payment_method ? <span style={{ color:T.ink3 }}> · {r.payment_method}</span> : null}
                  </span>
                  <span style={{ fontWeight:700, color:T.ink, whiteSpace:"nowrap" }}>
                    {r.amount != null ? fmtFull(r.amount) : ""}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}

// FIN-1 — the deposit sheet, where a treasurer looks for it. The sheet
// itself lives in Donors (it writes gifts, and a gift is written in one
// place); this is the door, beside the payouts it reconciles against.
// FIN-1 — the year-end statement run, in Exports with the rest of what a
// bookkeeper needs, rather than three screens away in Settings.
function YearEndCard({ onNavigate }) {
  return (
    <Card>
      <SectionLabel>Year-end giving statements</SectionLabel>
      <div style={{ fontSize:13, color:T.ink2, lineHeight:1.6, maxWidth:640 }}>
        One statement per donor for the tax year, with every gift on it and the deductible amount
        worked out where a gift carried something in return. Steward drafts the run; a person sends it.
      </div>
      <MailTypeSwitches keys={["year_end"]} from="finance"/>
      <div style={{ fontSize:12.5, color:T.ink3, lineHeight:1.55, marginTop:8, maxWidth:640 }}>
        The run is in Settings, under Receipts, because it sends mail and mail settings live together.
        It is named here because this is where somebody closing the year looks for it.
      </div>
      <button onClick={() => onNavigate && onNavigate("settings", { section: "receipts", focus: "year-end" })}
        data-testid="fin-open-yearend"
        style={{ ...btn(), marginTop:14 }}>
        Open the year-end run →
      </button>
    </Card>
  );
}

// The defining sentence for every figure, shown under the figures it
// defines. Named with a 4 because Finance already had a `Definitions`-shaped
// block inline and two components of one name in one file is how a later
// edit picks the wrong one.
