// client/src/components/QboSync.jsx, PARITY-2 Part 5. QUICKBOOKS ONLINE SYNC.
//
// Opens from the QuickBooks card on Connections. Three things, in the order a
// bookkeeper needs them:
//
//   1. WHERE EACH GIFT LANDS. Every fund, campaign and appeal mapped to an
//      income account and an optional class, chosen from the company's own
//      chart of accounts (asked of QuickBooks, never typed from memory unless
//      QuickBooks cannot be asked), plus the deposit account and the fees
//      account.
//   2. WHERE EVERY GIFT STANDS (FIX-296): four totals, then what needs somebody.
//      PENDING. Every gift waiting, with the donor, the amount, the date and
//      where it will land, and Sync, Sync all and Skip. Nothing goes until a
//      person presses one, unless the admin turned auto-sync on.
//   3. SENT. The last gifts that went, each with a link to the entry in
//      QuickBooks itself.
//
// A problem is a sentence with a Retry beside it, never a code.
import { useState, useEffect, useRef } from "react";
import { apiFetch } from "../api";
import { useLive } from "../lib/liveRead";
import { T, Card } from "./shared";
import { Figure } from "./Figure";
import { errorMessage } from "../lib/domainError";
import { askConfirm } from "./ConfirmDialog";
import QboRead from "./QboRead";
import { displayDate } from "../../../shared/displayDate.js";
import DateInput from "./inputs/LazyDateInput";   // POLISH-6: the one date box, loaded when first shown
import FundName from "./FundName";   // FLOWS-15 item 4: one name, one badge
import CustomerAsk from "./qbo/CustomerAsk";   // FIX-296
import QboAlsoPending from "./qbo/QboAlsoPending";   // QBO-2: refunds, register sales and voids
import BankChoice from "./qbo/BankChoice";   // FIX-296 part 2: items 7, 5 and 6
import ChangedGifts from "./qbo/ChangedGifts";
import GiftStanding from "./qbo/GiftStanding";
import SyncPreview from "./qbo/SyncPreview";
import QboChecklist from "./qbo/QboChecklist";   // HONEST-1 item 3
const NO_FUND_ID = "__none";   // server/qbo/qboSync.js NO_FUND: gifts that name no fund
import { countLabel } from "../../../shared/countWords.js";   // POLISH-15 item 6

const h = { fontSize: 11, fontWeight: 800, color: T.ink3 };
const btn = primary => ({ background: primary ? T.greenDk : T.white, border: primary ? "none" : "1px solid " + T.bg3,
  borderRadius: 9, padding: "7px 13px", fontSize: 12.5, fontWeight: 700, color: primary ? T.onFill : T.ink,
  cursor: "pointer", fontFamily: "inherit" });
const field = { background: T.white, border: "1px solid " + T.bg3, borderRadius: 8, padding: "5px 8px",
  fontSize: 12.5, minWidth: 0, maxWidth: "100%", fontFamily: "inherit", color: T.ink };
const row = { display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", padding: "7px 0",
  borderTop: "1px solid " + T.hair, fontSize: 13 };
const said = e => e?.body?.sentence || e?.sentence || errorMessage(e, "That did not work.");

// One account or class chooser: a list when QuickBooks could be asked, typed
// text when it could not.
function Pick({ list, value, name, onChange, placeholder, disabled, testid }) {
  if (list) {
    const known = list.some(x => x.id === value);
    return (
      <select data-testid={testid} disabled={disabled} value={value || ""} style={{ ...field, width: 220 }}
        onChange={e => { const x = list.find(a => a.id === e.target.value); onChange(x ? { id: x.id, name: x.name } : null); }}>
        <option value="">{placeholder}</option>
        {!known && value && <option value={value}>{name || value}</option>}
        {list.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>);
  }
  return (
    <input data-testid={testid} disabled={disabled} placeholder={placeholder} value={name || value || ""}
      style={{ ...field, width: 210 }}
      onChange={e => onChange(e.target.value ? { id: e.target.value, name: e.target.value } : null)} />);
}

export default function QboSync({ connectionId = null, isReadOnly, isAdmin }) {
  const [d, setD] = useState(null);
  const [p, setP] = useState(null);
  const [lists, setLists] = useState(null);
  const [listNote, setListNote] = useState("");
  const [draft, setDraft] = useState(null);
  const [mapOpen, setMapOpen] = useState(false);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState("");
  const [ask, setAsk] = useState(null);   // what Sync was pressed for, while its list is open
  const can = !isReadOnly && isAdmin;
  // INT-PROD-1 · what Steward can see in the connected company: read only.
  const [seen, setSeen] = useState(null);

  const [catching, setCatching] = useState(false);
  const shows = useRef(50);
  const readList = () => apiFetch(`/qbo/pending?show=${shows.current}`).then(setP);
  const more = n => { shows.current = n; readList().catch(() => {}); };

  const load = () => {
    apiFetch("/qbo").then(r => { setD(r); setDraft(null); }).catch(() => setD({ enabled: false }));
    readList().catch(() => setP(null));
  };
  useEffect(() => { load(); }, []);
  // FIX-89 item 2: "22 waiting" on the card and 2 here, then 0 and 22 the same night. Each read once, at a different moment,
  // and neither read again when gifts were deleted. Both follow the same change now (Connections.jsx does the cards).
  useLive("connections.quickbooks", ["gift", "fund"], () => readList().catch(() => {}));
  // FIX-296 item 5: gifts sent before Steward kept the date and the person are read from QuickBooks once, 500 at a time, when an
  // admin opens this. It reads; it changes nothing there.
  const unread = (p && p.unread) || 0, live = !!(d && d.connection && !d.demo), asked = useRef(0);
  useEffect(() => {
    if (!unread || !can || !live || asked.current === unread) return;
    asked.current = unread; setCatching(true);
    apiFetch("/qbo/changed/read", { method: "POST" }).then(() => readList()).catch(() => {}).finally(() => setCatching(false));
  }, [unread, can, live]);   // eslint-disable-line react-hooks/exhaustive-deps

  if (!d || !d.enabled || !d.connection) return null;
  if (connectionId && !String(connectionId).startsWith("unconnected") && d.connection.id !== connectionId) return null;

  const m = draft || d.mapping;
  const setMap = patch => setDraft({ ...m, ...patch });
  const setPart = (part, id, patch) => setMap({ [part]: { ...(m[part] || {}), [id]: { ...((m[part] || {})[id] || {}), ...patch } } });

  const readCompany = async () => {
    setBusy("preview");
    try { setSeen(await apiFetch("/qbo/preview", { method: "POST" })); }
    catch (e) { setSeen({ ok: false, sentence: said(e) }); }
    finally { setBusy(""); }
  };
  // INT-PROD-1: there was no way to disconnect QuickBooks from Steward.
  // Revokes at Intuit, drops the tokens, keeps every gift's QuickBooks id.
  const disconnect = async () => {
    if (!(await askConfirm({ title: "Disconnect QuickBooks?",
      body: "Steward stops reading and sending, and Intuit is told to revoke its access. Nothing in QuickBooks or in Steward is deleted.",
      yes: "Disconnect" }))) return;
    setBusy("disconnect");
    try { const r = await apiFetch("/oauth/intuit/disconnect", { method: "POST" }); setMsg(r.sentence); setSeen(null); load(); }
    catch (e) { setMsg(said(e)); }
    finally { setBusy(""); }
  };
  const money = n => n == null ? "" : "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const loadLists = async () => {
    if (lists || !can) return;
    try {
      const r = await apiFetch("/qbo/lists", { method: "POST" });
      setLists(r); setListNote(r.sentence || "");
    } catch (e) { setLists(null); setListNote(said(e)); }
  };
  const openMapping = async () => { setMapOpen(o => !o); await loadLists(); };
  const save = () => put(m);
  const put = async mapping => {
    setBusy("save"); setMsg("");
    try { const r = await apiFetch("/qbo/mapping", { method: "PUT", body: JSON.stringify(mapping) }); setMsg(r.sentence); load(); }
    catch (e) { setMsg(said(e)); }
    setBusy("");
  };
  // BOOKS-1 item 3: nothing is sent from here. Every press opens the list of what would go (qbo/SyncPreview.jsx).
  const sync = body => { setMsg(""); setAsk(body); };
  const skip = async (giftId, restore = false) => {
    setBusy("s:" + giftId); setMsg("");
    try { const r = await apiFetch("/qbo/skip", { method: "POST", body: JSON.stringify({ giftIds: [giftId], restore }) }); setMsg(r.sentence); }
    catch (e) { setMsg(said(e)); }
    setBusy(""); load();
  };
  // FIX-296 item 4: is QuickBooks' customer this person? Only somebody here answers it, and no gift goes for the answer.
  const answer = async (giftId, customerId, same) => {
    setBusy("a:" + giftId); setMsg("");
    try { const r = await apiFetch("/qbo/customer", { method: "POST", body: JSON.stringify({ giftId, customerId, same }) }); setMsg(r.sentence); }
    catch (e) { setMsg(said(e)); }
    setBusy(""); load();
  };
  const chooseAccount = async () => { setMapOpen(true); await loadLists(); const el = document.getElementById("qbo-map-open"); if (el) el.scrollIntoView({ block: "start" }); };
  // Somebody looked for one Steward couldn't tell about, and it isn't in QuickBooks. It can go as new; pressing this sends nothing.
  const notThere = async giftId => {
    if (!(await askConfirm({ title: "It isn't in QuickBooks?", body: "Look for it there first. If it is there after all, sending it again would enter it twice.", yes: "I looked, it isn't there" }))) return;
    setBusy("n:" + giftId); setMsg("");
    try { const r = await apiFetch("/qbo/not-there", { method: "POST", body: JSON.stringify({ giftId }) }); setMsg(r.sentence); }
    catch (e) { setMsg(said(e)); }
    setBusy(""); load();
  };
  const voidDone = async id => {
    setBusy("v:" + id); setMsg("");
    try { const r = await apiFetch("/qbo/skip", { method: "POST", body: JSON.stringify({ giftIds: [id], voided: true }) }); setMsg(r.sentence); }
    catch (e) { setMsg(said(e)); }
    setBusy(""); load();
  };
  const toggleAuto = async () => {
    setBusy("auto"); setMsg("");
    // FIX-34 Q: the line under the title already says whether auto-sync is on,
    // so the answer is not printed a second time beside it.
    try { await apiFetch("/qbo/auto-sync", { method: "PUT", body: JSON.stringify({ on: !d.autoSync }) }); load(); }
    catch (e) { setMsg(said(e)); }
    setBusy("");
  };

  const income = lists ? (lists.income && lists.income.length ? lists.income : lists.accounts) : null;
  // FIX-296 item 7: sales receipts wait in Undeposited Funds for the payout, so it is offered first.
  const lands = lists ? (lists.deposit && lists.deposit.length ? lists.deposit : lists.accounts) : null, holding = x => x.subType === "UndepositedFunds" || /^undeposited funds$/i.test(x.name || "");
  const deposit = lands && m.mode !== "deposit" ? [...lands.filter(holding), ...lands.filter(x => !holding(x))] : lands;
  const expense = lists ? (lists.expense && lists.expense.length ? lists.expense : lists.accounts) : null;
  const classes = lists ? lists.classes || [] : null;
  const places = lists ? lists.locations || [] : [];
  const mapRow = (part, it) => {
    const v = (m[part] || {})[it.id] || {};
    return (
      <div key={part + it.id} data-testid="qbo-map-row" style={row}>
        <span style={{ flex: "1 1 160px", minWidth: 0, overflowWrap: "anywhere" }}><FundName fund={it} /></span>
        <Pick list={income} value={v.accountId} name={v.accountName} disabled={!can} placeholder="Income account"
          onChange={x => setPart(part, it.id, { accountId: x ? x.id : null, accountName: x ? x.name : null })} />
        {(classes === null || classes.length > 0 || v.classId) && <Pick list={classes} value={v.classId} name={v.className} disabled={!can}
          placeholder="Class (optional)"
          onChange={x => setPart(part, it.id, { classId: x ? x.id : null, className: x ? x.name : null })} />}
        {(places.length > 0 || v.locationId) && <Pick list={places} value={v.locationId} name={v.locationName} disabled={!can} placeholder="Location (optional)" testid="qbo-map-location"
          onChange={x => setPart(part, it.id, { locationId: x ? x.id : null, locationName: x ? x.name : null })} />}
      </div>);
  };

  // FIX-296 item 6: a gift that needs somebody is under Didn't go, with its reason and its button. The rest wait in Pending.
  const stuck = p ? p.rows.filter(r => r.needs) : [], going = p ? p.rows.filter(r => !r.needs) : [];
  const small = (testid, onClick, label) => <button type="button" data-testid={testid} disabled={!!busy || d.demo} title={busy ? "Waiting for what you just pressed" : d.demo ? "This example connection sends nothing" : undefined} style={btn(false)} onClick={onClick}>{label}</button>;
  const pendingRow = r => (
    <div key={r.giftId} data-testid="qbo-pending-row" data-needs={r.needs || undefined} style={{ ...row, alignItems: "flex-start" }}>
      <div style={{ flex: "1 1 220px", minWidth: 0 }}>
        <div style={{ display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
          <strong style={{ color: T.ink, overflowWrap: "anywhere" }}>{r.donorName}</strong>
          <Figure variant="cell" cents figureKey={"qbo-gift-" + r.giftId} value={r.amount} kind="money" label={`${r.donorName} · the gift`}
            definition="This one gift, at its own amount." source={r.source} />
          <span style={{ color: T.ink3, fontSize: 12.5 }}>{displayDate(r.date)}</span>
        </div>
        {r.lands && !r.problem && !r.needs && <div style={{ fontSize: 12, color: T.ink3, marginTop: 2 }}>Lands on {r.lands}.</div>}
        {(r.reason || r.problem) && <div data-testid="qbo-problem" style={{ fontSize: 12.5, color: T.brassText, lineHeight: 1.5, marginTop: 2 }}>{r.reason || r.problem}</div>}
      </div>
      {can && <div style={{ display: "flex", gap: 6, flexWrap: "wrap", maxWidth: "100%" }}>
        {r.needs === "ask" && r.ask ? <CustomerAsk x={r} busy={!!busy || d.demo} btn={btn(false)} onAnswer={same => answer(r.giftId, r.ask.customerId, same)} />
          : r.needs === "choose" ? small("qbo-choose", chooseAccount, "Choose an account")
          : r.needs === "look" ? small("qbo-not-there", () => notThere(r.giftId), "It isn't there")
          : r.needs !== "skip" && d.canSync !== false && !d.askBank && small("qbo-sync-one", () => sync({ giftIds: [r.giftId] }), r.tried ? "Retry" : "Sync")}
        {r.needs !== "ask" && <button type="button" data-testid="qbo-skip" disabled={!!busy} title={busy ? "Waiting for what you just pressed" : undefined} style={btn(false)} onClick={() => skip(r.giftId)}>Skip</button>}
      </div>}
    </div>);

  return (
    <Card data-testid="qbo-sync" style={{ padding: "14px 16px", marginTop: 12 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
        <strong style={{ fontSize: 15, color: T.ink }}>QuickBooks Online sync</strong>
        {d.environment === "sandbox" && <span data-testid="qbo-sandbox" style={{ fontSize: 11, fontWeight: 800, 
          color: T.brassText }}>Intuit sandbox</span>}
        {can && <button type="button" id="qbo-auto" data-testid="qbo-auto" disabled={busy === "auto" || d.demo || (!d.autoSync && d.mappingReady === false)}
          title={!d.autoSync && d.mappingReady === false ? "Map every fund first" : ""} onClick={toggleAuto}
          style={{ ...btn(false), marginLeft: "auto", ...(!d.autoSync && d.mappingReady === false ? { opacity: 0.5, cursor: "not-allowed" } : {}) }}>{d.autoSync ? "Turn auto-sync off" : "Turn auto-sync on"}</button>}
        {can && !d.demo && <button type="button" data-testid="qbo-disconnect" disabled={busy === "disconnect"} onClick={disconnect}
          style={btn(false)}>Disconnect</button>}
      </div>
      <div data-testid="qbo-company" style={{ fontSize: 13, color: T.ink3, lineHeight: 1.5, marginTop: 4 }}>
        {d.connection.companyName && <>QuickBooks company: <strong style={{ color: T.ink }}>{d.connection.companyName}</strong>. </>}
        {d.autoSync ? "Auto-sync is on: once an hour Steward sends whatever is waiting." : "Auto-sync is off: nothing goes until somebody presses Sync."}
      </div>
      {/* HONEST-4 item 2: three failed tries pause the hourly sync; only a person's Try again resumes it. */}
      {d.paused && <div data-testid="qbo-paused" style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap", fontSize: 12.5, color: T.brassText, lineHeight: 1.5, marginTop: 6 }}>
        <span style={{ flex: "1 1 240px", minWidth: 0 }}>{d.paused.sentence}</span>
        {can && <button type="button" id="qbo-try-again" data-testid="qbo-try-again" disabled={!!busy} onClick={() => sync({ all: true })} style={btn(false)}>
          Try again</button>}
      </div>}
      {d.mappingGaps && <div data-testid="qbo-map-gaps" style={{ fontSize: 12.5, color: T.brassText, lineHeight: 1.5, marginTop: 4 }}>{d.mappingGaps.sentence}</div>}
      <QboChecklist d={d} m={m} can={can} lists={lists} loadLists={loadLists} Pick={Pick} setMap={setMap} setPart={setPart} save={save} busy={busy} waiting={!!p && (p.rows.some(r => r.problem) || !!(p.sales && p.sales.sentence))} />
      {/* FIX-296 item 3: QuickBooks asked Steward to slow down, or isn't answering. The dollars open the gifts waiting. */}
      {d.stopped && <div data-testid="qbo-stopped" style={{ marginTop: 10 }}>
        <div style={{ fontSize: 13, color: T.brassText, lineHeight: 1.5 }}>{d.stopped.parts.map((x, i) => x.figure
          ? <Figure key={i} variant="inline" figureKey="qbo-stopped" value={x.figure.value} kind="money" label={x.figure.label} definition={x.figure.definition} source={x.figure.source} />
          : <span key={i}>{x.text}</span>)}</div>
        {can && !d.demo && d.stopped.why !== "signin" && <button type="button" data-testid="qbo-try-now" disabled={!!busy} title={busy ? "Waiting for what you just pressed" : undefined} onClick={() => sync({ all: true })} style={{ ...btn(false), marginTop: 10 }}>Try now</button>}
      </div>}
      {d.companySentence && <div data-testid="qbo-new-company" style={{ fontSize: 12.5, color: T.ink, lineHeight: 1.5, marginTop: 4 }}>{d.companySentence}</div>}
      {d.mappingOtherCompany && <div data-testid="qbo-map-other-company" style={{ fontSize: 12.5, color: T.brassText, lineHeight: 1.5, marginTop: 4 }}>
        The mapping below was chosen in a different QuickBooks company, so nothing is sent until this company's accounts are chosen.</div>}
      {d.demoSentence && <div data-testid="qbo-demo" style={{ fontSize: 12.5, color: T.brassText, lineHeight: 1.5, marginTop: 4 }}>{d.demoSentence}</div>}
      {ask && <SyncPreview ask={ask} company={d.connection && d.connection.companyName} onClose={() => setAsk(null)} onDone={x => { setAsk(null); setMsg(x); load(); }} />}
      {msg && <div role="status" style={{ fontSize: 12.5, color: T.ink, marginTop: 8, lineHeight: 1.5 }}>{msg}</div>}

      {d.askBank && !d.demo && <BankChoice can={can} busy={busy === "save"} btn={btn} onSave={mode => put({ ...m, mode, bankChosen: true })} />}
      {/* FIX-296 items 5 and 6: where every gift stands, then what needs somebody, each with its reason and its button. */}
      {p && p.standing && <GiftStanding s={p.standing} />}
      {p && p.unread > 0 && <div data-testid="qbo-unread" style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5, marginTop: 6 }}>
        {countLabel(p.unread, "gift")} went before Steward kept the date and the person. {catching ? "Steward is reading them from QuickBooks now." : "An admin opening this page reads them from QuickBooks."}</div>}
      {p && <ChangedGifts rows={p.changed || []} can={can && !d.demo} busy={!!busy} btn={btn} onChoose={chooseAccount} onAnswer={(x, same) => answer(x.giftId, x.ask.customerId, same)} onDone={s => { setMsg(s); load(); }} />}
      {stuck.length > 0 && <div data-testid="qbo-didnt-go" style={{ marginTop: 18 }}>
        <div style={{ fontSize: 13.5, fontWeight: 700, color: T.ink, paddingBottom: 6 }}>Didn't go</div>
        {stuck.map(r => pendingRow(r))}
      </div>}

      {/* WHAT STEWARD CAN SEE · read from QuickBooks, nothing sent */}
      {can && d.connection && !d.demo && (
        <div data-testid="qbo-preview" style={{ marginTop: 12 }}>
          <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
            <div style={h}>What Steward can see</div>
            <button type="button" data-testid="qbo-preview-read" disabled={busy === "preview"} onClick={readCompany}
              style={{ ...btn(false), marginLeft: "auto" }}>{busy === "preview" ? "Reading" : seen ? "Read again" : "Read from QuickBooks"}</button>
          </div>
          {!seen && <div style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5, marginTop: 4 }}>
            Reads the company's name and its latest customers and payments, to show this is the right company. It sends nothing.</div>}
          {seen && <div data-testid="qbo-preview-sentence" style={{ fontSize: 12.5, color: seen.ok === false ? T.brassText : T.ink, lineHeight: 1.5, marginTop: 4 }}>{seen.sentence}</div>}
          {seen && seen.ok && !seen.demo && (
            <div style={{ display: "flex", gap: 24, flexWrap: "wrap", marginTop: 6 }}>
              <div style={{ flex: "1 1 220px", minWidth: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: T.ink3 }}>Latest customers</div>
                {(seen.customers || []).length ? seen.customers.map(x => <div key={x.id} style={row}>{x.name || "(no name)"}</div>)
                  : <div style={{ fontSize: 12.5, color: T.ink3 }}>None in this company yet.</div>}
              </div>
              <div style={{ flex: "1 1 220px", minWidth: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: T.ink3 }}>Latest payments</div>
                {(seen.payments || []).length ? seen.payments.map(x => <div key={x.id} style={row}>
                  <span style={{ flex: "1 1 auto", minWidth: 0 }}>{x.customer || "(no customer)"}</span>
                  <span style={{ color: T.ink3 }}>{x.date || ""}</span><span>{money(x.amount)}</span></div>)
                  : <div style={{ fontSize: 12.5, color: T.ink3 }}>None in this company yet.</div>}
              </div>
            </div>)}
        </div>)}

      {/* 1 · WHERE EACH GIFT LANDS */}
      <div style={{ marginTop: 12 }}>
        <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
          <div style={h}>Where each gift lands</div>
          <button type="button" id="qbo-map-open" data-testid="qbo-map-open" style={{ ...btn(false), marginLeft: "auto" }} onClick={openMapping}>
            {mapOpen ? "Close" : "Review the mapping"}</button>
        </div>
        {!mapOpen && <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 4 }}>
          {/* POLISH-15 item 6: counts through the one plural helper (shared/countWords.js), never "1 campaigns" */}
          {/* HONEST-5 item 3: Finance's funds are counted as funds; the "Unrestricted (no fund)" row is named on
              its own, never counted as a seventh fund. Only a fund still on the list counts as mapped. */}
          {(() => {
            const real = (d.funds || []).filter(f => f.id !== NO_FUND_ID);
            const done = real.filter(f => m.funds && m.funds[f.id] && m.funds[f.id].accountId).length;
            const none = m.funds && m.funds[NO_FUND_ID] && m.funds[NO_FUND_ID].accountId;
            return <>{done} of {countLabel(real.length, "fund")} mapped; gifts with no fund {none ? "are mapped" : "aren't mapped"},</>;
          })()}
          {" "}{countLabel(Object.values(m.campaigns || {}).filter(x => x.accountId).length, "campaign")} mapped.
          {" "}          {m.depositAccount ? <>Money lands in {m.depositAccount.name || m.depositAccount.id}.</> : "No account for the money to land in is chosen yet."}
        </div>}
        {mapOpen && <div data-testid="qbo-mapping" style={{ marginTop: 6 }}>
          {listNote && <div style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5, marginBottom: 6 }}>{listNote}</div>}
          {!d.askBank && <BankChoice can={can} busy={busy === "save"} btn={btn} value={m.mode} onPick={mode => setMap({ mode, bankChosen: true })} />}
          <div style={row}>
            <span style={{ flex: "1 1 160px" }}>Send gifts dated from</span>
            <DateInput disabled={!can} value={m.startDate || ""} onChange={e => setMap({ startDate: e.target.value })} style={{ ...field, width: 220 }} />
          </div>
          <div style={row}>
            <span style={{ flex: "1 1 160px" }}>Money lands in</span>
            <Pick testid="qbo-deposit-account" list={deposit} value={m.depositAccount?.id} name={m.depositAccount?.name} disabled={!can}
              placeholder="Deposit account" onChange={x => setMap({ depositAccount: x })} />
          </div>
          <div style={row}>
            <span style={{ flex: "1 1 160px" }}>Stripe fees post to</span>
            <Pick list={expense} value={m.feeAccount?.id} name={m.feeAccount?.name} disabled={!can}
              placeholder="Fees account" onChange={x => setMap({ feeAccount: x })} />
          </div>
          <div style={{ ...h, marginTop: 12 }}>Funds</div>
          {(d.funds || []).map(f => mapRow("funds", f))}
          {(d.saleKinds || []).length > 0 && <div data-testid="qbo-map-kinds">
            <div style={{ ...h, marginTop: 12 }}>Sales</div>
            <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5, margin: "2px 0 4px" }}>
              What a ticket, a membership or an item is worth is a sale, not a gift. The rest of what they paid lands with their fund. Until a kind has an account, its money waits in Pending.</div>
            {d.saleKinds.map(k => mapRow("types", k))}
            <div style={{ ...h, marginTop: 12 }}>Kinds of gift</div>
            <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5, margin: "2px 0 4px" }}>
              Only if your books keep them apart. Leave one blank and those gifts follow their campaign, then their fund.</div>
            {(d.giftKinds || []).map(k => mapRow("types", k))}
          </div>}
          {(d.campaigns || []).length > 0 && <>
            <div style={{ ...h, marginTop: 12 }}>Campaigns and appeals</div>
            <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5, margin: "2px 0 4px" }}>
              A mapped campaign wins over the gift's fund. Leave one blank and its gifts follow their fund.</div>
            {d.campaigns.map(c => mapRow("campaigns", c))}
          </>}
          {can && draft && <button type="button" data-testid="qbo-map-save" disabled={busy === "save"} style={{ ...btn(true), marginTop: 10 }}
            onClick={save}>{busy === "save" ? "Saving…" : "Save the mapping"}</button>}
        </div>}
      </div>

      {/* QBO-IN · GIFTS ENTERED IN QUICKBOOKS, read into Steward */}
      <QboRead can={can} demo={!!d.demo} />

      {/* 2 · PENDING */}
      {p && <div data-testid="qbo-pending" style={{ marginTop: 16 }}>
        <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
          <div style={h}>Pending</div>
          {can && p.count + (p.refunds || []).length + ((p.sales || {}).rows || []).length + (p.open || []).length > 0 && d.canSync !== false && !d.askBank && <button type="button" data-testid="qbo-sync-all" disabled={!!busy || d.demo}
            style={{ ...btn(true), marginLeft: "auto" }} onClick={() => sync({ all: true })}>Sync all</button>}
        </div>
        {p.notSent && <div data-testid="qbo-not-sent" style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5, marginTop: 2 }}>{p.notSent}</div>}
        {p.slept && <div data-testid="qbo-pending-slept" style={{ fontSize: 13, color: T.ink, lineHeight: 1.5, marginTop: 8, padding: "9px 12px", borderLeft: "3px solid " + T.brassText, background: T.bg2, borderRadius: 6 }}>
          {p.slept.count > 0 && <Figure variant="inline" figureKey="qbo-pending-slept" value={p.slept.count} label={p.slept.label} definition={p.slept.definition} source={p.slept.source} />} {p.slept.sentence}</div>}
        {p.undated && p.undated.sentence && <div data-testid="qbo-pending-undated" style={{ fontSize: 12.5, color: T.brassText, lineHeight: 1.5, marginTop: 4 }}>{p.undated.sentence}</div>}
        {/* FIX-296 item 7: with one deposit for each payout, what waits says what it waits for. */}
        {(p.waitsFor || []).map(w => <div key={w.key} data-testid="qbo-waits-for" style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5, marginTop: 4 }}>{w.sentence}
          {w.finance && <> <button type="button" style={{ background: "none", border: "none", padding: 0, font: "inherit", fontWeight: 700, color: T.ink, cursor: "pointer" }} onClick={() => window.dispatchEvent(new CustomEvent("steward:go", { detail: { tab: "finance", opts: {} } }))}>Open Finance</button></>}</div>)}
        {can && p.count > 0 && d.canSync === false && d.mappingGaps && <div data-testid="qbo-sync-needs-mapping"
          style={{ fontSize: 12.5, color: T.brassText, lineHeight: 1.5, marginTop: 4 }}>Sync waits for the mapping. {d.mappingGaps.sentence}</div>}
        {!going.length && <div style={{ fontSize: 13, color: T.ink3, marginTop: 6 }}>No gift is waiting to send.</div>}
        {going.map(r => pendingRow(r))}
        <QboAlsoPending p={p} can={can} canSync={d.canSync !== false && !d.demo} busy={!!busy} onSync={id => sync({ giftIds: [id] })} onSkip={id => skip(id)} onDone={voidDone} onAnswer={(x, same) => answer(x.id, x.ask.customerId, same)} onNotThere={x => notThere(x.id)} updateBtn={btn} onUpdated={s => { setMsg(s); load(); }} />
        {p.more && <button type="button" data-testid="qbo-show-more" disabled={!!busy} title={busy ? "Waiting for what you just pressed" : undefined} style={{ ...btn(false), marginTop: 10 }} onClick={() => more(p.more)}>Show more</button>}
      </div>}

      {/* 3 · SENT AND SKIPPED */}
      {p && p.recent.length > 0 && <div data-testid="qbo-recent" style={{ marginTop: 16 }}>
        <div style={h}>Recently sent or skipped</div>
        {p.recent.map(r => (
          <div key={r.giftId} style={row}>
            <span style={{ flex: "1 1 200px", minWidth: 0, overflowWrap: "anywhere" }}>
              {r.donorName} ·{" "}
              <Figure variant="inline" figureKey={"qbo-sent-" + r.giftId} value={r.amount} kind="money" label={`${r.donorName} · ${r.status === "synced" ? "what went" : "the gift"}`}
                definition={r.status === "synced" ? "What Steward sent to QuickBooks for this gift." : "This one gift, at its own amount."} source={r.source} /> · {displayDate(r.date)}
            </span>
            {r.status === "synced"
              ? <a href={r.link} target="_blank" rel="noopener noreferrer" style={{ color: T.ink, fontWeight: 700, fontSize: 12.5 }}>Open in QuickBooks</a>
              : <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <span style={{ fontSize: 12.5, color: T.ink3 }}>Skipped</span>
                  {can && <button type="button" style={btn(false)} disabled={!!busy} onClick={() => skip(r.giftId, true)}>Put back</button>}
                </span>}
          </div>))}
      </div>}
      <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5, marginTop: 12 }}>
        Disconnecting stops the sending and keeps this history. The bookkeeper file on this page still works without any of it.
      </div>
    </Card>
  );
}
