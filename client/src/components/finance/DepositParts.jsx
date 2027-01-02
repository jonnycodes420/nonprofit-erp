// client/src/components/finance/DepositParts.jsx · FIX-86 item 5. A DEPOSIT MADE FROM GIFTS ON FILE, AND EVERY DEPOSIT'S OWN UNDO.
//
//   OpenGifts     the gifts not yet on a deposit, each with a box to tick (GET /finance/deposits/open). The deposit is
//                 the total of the ticked ones; nothing is typed. Shown in "Record a deposit", above the slip.
//   DepositList   every deposit still standing with what it holds and its Undo (GET /finance/deposits), in Finance and in
//                 Fundraising alike.
//   UndoDeposit   the one Undo button, also on the screen that says a deposit was recorded.
import { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { T, fmtFull, EmptyState } from "../shared";
import { displayDate } from "../../../../shared/displayDate";
import { methodLabel } from "../../../../shared/giftMethods.js";
import { countLabel } from "../../../../shared/countWords.js";
import { displayName } from "../../../../shared/displayName.js";
import DM from "../../../../shared/numbers/depositMatch.js";
import { errorMessage } from "../../lib/domainError";
import { useLive } from "../../lib/liveRead";
import { askConfirm } from "../ConfirmDialog";

const usd = c => fmtFull((Number(c) || 0) / 100);

export function OpenGifts({ depositDate, onRecorded }) {
  const [gifts, setGifts] = useState(null);
  const [on, setOn] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // A gift that went on another deposit leaves the list, and its tick with it; her other ticks stay.
  const load = () => apiFetch("/finance/deposits/open").then(r => { const list = r.gifts || []; setGifts(list); setOn(s => new Set(list.filter(g => s.has(g.id)).map(g => g.id))); })
    .catch(e => { setGifts([]); setErr(errorMessage(e, "The gifts not yet on a deposit couldn't be read. Close this and open it again.")); });
  useEffect(() => { load(); }, []);
  useLive("finance.deposits-open", ["gift", "import"], load);
  if (!gifts || (!gifts.length && !err)) return null;
  const chosen = gifts.filter(g => on.has(g.id)), total = DM.heldCents(chosen);
  const flip = id => setOn(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const record = async () => {
    setBusy(true); setErr("");
    try {
      const r = await apiFetch("/finance/deposits/record", { method: "POST", body: JSON.stringify({ giftIds: chosen.map(g => g.id), cents: total, depositedOn: depositDate }) });
      onRecorded({ fromFile: true, depositCents: r.cents, depositGifts: r.marked, sentence: r.sentence, undo: { path: "/finance/imported-deposited/undo", body: { batchId: r.batchId } } });
    } catch (e) { setErr(errorMessage(e, "Steward could not record that deposit.")); setBusy(false); load(); return; }
    setBusy(false);
  };
  return (
    <section data-testid="deposit-open-gifts" aria-label="Gifts not yet on a deposit" style={{ border: "1px solid " + T.bg3, borderRadius: 10, padding: "12px 14px", marginBottom: 16 }}>
      <div style={{ fontSize: 13.5, fontWeight: 700, color: T.ink }}>Gifts not yet on a deposit</div>
      <div style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5, margin: "2px 0 8px" }}>Tick the ones that went to the bank together. The deposit is their total.</div>
      {gifts.length > 0 && <div style={{ maxHeight: 220, overflowY: "auto" }}>
        {gifts.map((g, i) => (
          <label key={g.id} data-testid="deposit-open-gift" style={{ display: "flex", gap: 10, alignItems: "center", minHeight: 40, padding: "6px 0", borderTop: i ? "1px solid " + T.hair : "none", fontSize: 13, color: T.ink, cursor: "pointer" }}>
            <input type="checkbox" checked={on.has(g.id)} onChange={() => flip(g.id)} style={{ accentColor: T.greenLine, width: 18, height: 18, flexShrink: 0 }} />
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ fontWeight: 600 }}>{displayName(g.name)}</span>
              <span style={{ color: T.ink3 }}>{` · ${displayDate(g.date)} · ${methodLabel(g.method)}${g.checkNumber ? ` ${g.checkNumber}` : ""}`}</span>
            </span>
            <span style={{ fontWeight: 700, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>{usd(g.cents)}</span>
          </label>
        ))}
      </div>}
      {err && <div role="alert" style={{ fontSize: 12.5, color: T.ink, borderLeft: "3px solid " + T.gold, paddingLeft: 8, margin: "8px 0" }}>{err}</div>}
      {gifts.length > 0 && <button type="button" data-testid="deposit-record-ticked" onClick={record} disabled={busy || !chosen.length} title={chosen.length ? undefined : "Tick at least one gift first"}
        style={{ marginTop: 10, background: busy || !chosen.length ? T.bg2 : T.greenDk, border: "none", borderRadius: 9, padding: "10px 18px", color: busy || !chosen.length ? T.ink3 : T.onFill, fontSize: 13.5, fontWeight: 700, cursor: busy || !chosen.length ? "not-allowed" : "pointer" }}>
        {busy ? "Recording…" : chosen.length ? `Record deposit of ${usd(total)}, ${countLabel(chosen.length, "gift")}` : "Record deposit"}
      </button>}
    </section>
  );
}

export function UndoDeposit({ undo, cents, gifts, onUndone, label = "Undo" }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [asking, setAsking] = useState(false);
  const go = async () => {
    // FIX-270: a slip's box says what Undo will take, the journeys and emails its gifts started among them, in the server's
    // own words (the import's box asks the same reader). A deposit made of gifts on file wrote nothing, so it has no such reader.
    const slip = /^(\/imports\/[^/]+)\/reverse$/.exec(undo.path || "");
    let takes = "";
    setErr(""); setAsking(true);
    try { if (slip) takes = ` ${(await apiFetch(`${slip[1]}/undo-preview`, { cache: "no-store" })).sentence}`; }
    catch (e) { setErr(errorMessage(e, "Could not check what this deposit started, so it was not undone.")); return; }
    finally { setAsking(false); }
    if (!(await askConfirm({ title: "Undo this deposit?", body: `${usd(cents)}, ${countLabel(gifts, "gift")}. A gift that was already on file stays, and goes back to not being on a deposit.${takes}`, yes: "Undo the deposit" }))) return;
    setBusy(true); setErr("");
    try { const r = await apiFetch(undo.path, { method: "POST", body: JSON.stringify(undo.body || {}) }); if (onUndone) onUndone(r.sentence || "Undone."); }
    catch (e) { setErr(errorMessage(e, "That deposit was not undone.")); }
    setBusy(false);
  };
  return (<>
    <button type="button" data-testid="deposit-undo" onClick={go} disabled={busy || asking} title={busy ? "Undoing" : asking ? "Checking what it started" : undefined}
      style={{ background: T.white, border: "1px solid " + T.ink, borderRadius: 8, padding: "7px 13px", color: T.ink, fontSize: 12.5, fontWeight: 700, cursor: busy ? "default" : "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}>{busy ? "Undoing…" : label}</button>
    {err && <div role="alert" style={{ fontSize: 12, color: T.ink, marginTop: 4 }}>{err}</div>}
  </>);
}

export function DepositList({ isReadOnly, rev = 0 }) {
  const [rows, setRows] = useState(null);
  const [said, setSaid] = useState("");
  const [err, setErr] = useState("");
  const load = () => apiFetch("/finance/deposits").then(r => { setRows(r.deposits || []); setErr(""); })
    .catch(e => { setRows(x => x || []); setErr(errorMessage(e, "Could not load your deposits.")); });
  useEffect(() => { load(); }, [rev]);
  useLive("finance.deposits", ["import", "gift"], load);
  const cell = { fontSize: 13, color: T.ink };
  return (
    <div data-testid="deposits-table">
      {said && <div role="status" data-testid="deposit-undone" style={{ fontSize: 13, color: T.ink, marginBottom: 10 }}>{said}</div>}
      {err && <div role="alert" style={{ fontSize: 12.5, color: T.ink, borderLeft: "3px solid " + T.gold, paddingLeft: 8, marginBottom: 10 }}>{err}</div>}
      {rows === null && <div style={{ fontSize: 13, color: T.ink3 }}>Loading…</div>}
      {rows && !rows.length && !err && <EmptyState title="No deposits yet" message="The first deposit you record appears here, with what it holds and its own Undo." />}
      {rows && rows.map(r => (
        <div key={r.id} data-testid="deposit-row" style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap", borderTop: "1px solid " + T.hair, padding: "11px 0" }}>
          <div style={{ flex: "1 1 220px", minWidth: 0 }}>
            <div style={{ ...cell, fontWeight: 700 }}>{r.name}</div>
            <div style={{ fontSize: 12.5, color: T.ink3, marginTop: 2 }}>{[r.day ? `Banked ${displayDate(r.day)}` : null, countLabel(r.gifts, "gift"), r.by ? `recorded by ${r.by}` : null, r.notGiftCents ? `and ${usd(r.notGiftCents)} that wasn't a gift` : null].filter(Boolean).join(" · ")}</div>
          </div>
          <div style={{ ...cell, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{usd(r.cents)}</div>
          <div style={{ minWidth: 64 }}>
            {r.undo && !isReadOnly ? <UndoDeposit undo={r.undo} cents={r.cents} gifts={r.gifts} onUndone={s => { setSaid(s); load(); }} />
              : r.undoWords ? <span style={{ fontSize: 12, color: T.ink3 }}>{r.undoWords}</span> : null}
          </div>
        </div>
      ))}
    </div>
  );
}
