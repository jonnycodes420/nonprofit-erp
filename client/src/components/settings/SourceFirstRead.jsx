// client/src/components/settings/SourceFirstRead.jsx · SQUARE-1. WHAT A SOURCE WILL BRING IN, AND "SAME GIFT?"
//
// SourcePreview: before a giving source's first read, what it holds, which payments look like gifts already
// here, and Import or Not yet. Nothing is written until Import. Every count opens its payments.
// SameGiftList: the payments an import asked about, each with its two answers. The server's sentence says
// which gift it looks like and who typed it in.
import { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { T, Modal, fmtFull } from "../shared";
import { errorMessage } from "../../lib/domainError";
import { useChanged } from "../../lib/changes";
import { displayDate } from "../../../../shared/displayDate";
import { countLabel } from "../../../../shared/countWords.js";

const money = cents => fmtFull(cents / 100);
const solid = { font: "inherit", fontSize: 13, fontWeight: 700, padding: "8px 16px", borderRadius: 8, border: "none", background: T.green, color: T.white, cursor: "pointer" };
const quiet = { font: "inherit", fontSize: 13, padding: "8px 14px", borderRadius: 8, border: "1px solid " + T.bg3, background: T.white, color: T.ink, cursor: "pointer" };

function Part({ id, part, children }) {
  if (!part || !part.count) return null;
  return (
    <details data-testid={"gs-preview-" + id} data-count={part.count} data-cents={part.cents} style={{ borderTop: "1px solid " + T.bg3, padding: "10px 0" }}>
      <summary style={{ cursor: "pointer", fontSize: 13.5, color: T.ink, lineHeight: 1.55 }}>{children}</summary>
      <ul style={{ listStyle: "none", margin: "8px 0 0", padding: 0, fontSize: 12.5, color: T.ink, lineHeight: 1.5 }}>
        {part.rows.map((r, i) => (
          <li key={i} style={{ padding: "5px 0", overflowWrap: "anywhere" }}>
            {r.who || "No name"}, {money(r.cents)} on {displayDate(r.on)}
            {r.sentence && <div style={{ color: T.ink3 }}>{r.sentence}</div>}
          </li>))}
      </ul>
      {part.count > part.rows.length && <div style={{ fontSize: 12, color: T.ink3 }}>The first {part.rows.length} of {part.count} are listed.</div>}
    </details>);
}

export function SourcePreview({ source, onClose, onImported }) {
  const [p, setP] = useState(null);      // the preview
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [again, setAgain] = useState(0);
  const name = source.displayName;
  useEffect(() => {
    let live = true;
    setP(null); setError("");
    apiFetch(`/giving-sources/${source.id}/preview`, { method: "POST", body: "{}" })
      .then(r => { if (!live) return; if (r.ok === false) setError(r.message || `Steward could not read ${name} just now.`); else if (r.needed === false) onClose(); else setP(r); })
      .catch(e => { if (live) setError(errorMessage(e, `Steward could not read ${name} just now.`)); });
    return () => { live = false; };
  }, [source.id, again]); // eslint-disable-line react-hooks/exhaustive-deps
  const bringIn = async () => {
    setBusy(true); setError("");
    try {
      const r = await apiFetch(`/giving-sources/${source.id}/import`, { method: "POST", body: JSON.stringify({ locationIds: p.locationIds }) });
      if (r.ok === false) { setError(r.message || "The import stopped part way. Steward tries again by itself."); setBusy(false); return; }
      const asks = r.duplicateQuestions || 0;
      onImported(r.running ? `Steward is bringing in what ${name} holds. It carries on if you leave this page.`
        : `${countLabel(r.giftsCreated || 0, "gift")} came in from ${name}.${asks ? ` ${countLabel(asks, "payment")} ${asks === 1 ? "is" : "are"} waiting for you to say if ${asks === 1 ? "it is" : "they are"} the same gift.` : ""}`);
    } catch (e) { setError(errorMessage(e, "The import did not start.")); setBusy(false); if (e?.status === 409) setAgain(n => n + 1); }
  };
  const one = n => n === 1;
  const byHand = p && p.askByHand === p.ask.count;
  return (
    <Modal onClose={busy ? () => {} : onClose} width={560} title={`What ${name} will bring in`} subtitle="Nothing is added to your records until you press Import."
      footer={<>
        <button type="button" data-testid="gs-preview-later" disabled={busy} onClick={onClose} style={quiet}>Not yet</button>
        <button type="button" data-testid="gs-preview-import" title={!p ? "Steward is still reading what it holds." : undefined} disabled={!p || busy} onClick={bringIn} style={{ ...solid, opacity: !p || busy ? 0.5 : 1 }}>{busy ? "Importing…" : "Import"}</button>
      </>}>
      {error && <div role="alert" data-testid="gs-preview-error" style={{ fontSize: 13, color: T.terra700, lineHeight: 1.55, marginBottom: 10 }}>{error}{" "}
        {!p && <button type="button" onClick={() => setAgain(n => n + 1)} style={{ background: "none", border: "none", padding: 0, font: "inherit", color: T.ink, fontWeight: 700, textDecoration: "underline", cursor: "pointer" }}>Try again</button>}</div>}
      {!p && !error && <div style={{ fontSize: 13, color: T.ink3 }}>Reading what {name} holds. A long history can take a minute.</div>}
      {p && <div data-testid="gs-preview" data-held={p.held.count} data-held-cents={p.held.cents}>
        <p style={{ margin: "0 0 12px", fontSize: 15, color: T.ink, lineHeight: 1.6 }}>
          {p.held.count ? <>{name} holds <strong>{countLabel(p.held.count, "payment")}</strong> since {displayDate(p.since)}, <strong>{money(p.held.cents)}</strong>.</>
            : `${name} holds no payments yet. Press Import and Steward checks every six hours from now on.`}
        </p>
        <Part id="ask" part={p.ask}><strong>{p.ask.count}</strong> {one(p.ask.count) ? "looks like a gift" : "look like gifts"} already {byHand ? "logged by hand" : "here"}, {money(p.ask.cents)}. {one(p.ask.count) ? "It will be asked about, not added." : "They will be asked about, not added."}</Part>
        <Part id="fresh" part={p.fresh}><strong>{p.fresh.count}</strong> {one(p.fresh.count) ? "is" : "are"} new, {money(p.fresh.cents)}. Import adds {one(p.fresh.count) ? "it" : "them"}.</Part>
        <Part id="onfile" part={p.onFile}><strong>{p.onFile.count}</strong> {one(p.onFile.count) ? "is" : "are"} already in Steward, {money(p.onFile.cents)}. Nothing happens to {one(p.onFile.count) ? "it" : "them"}.</Part>
        <Part id="nobody" part={p.nobody}><strong>{p.nobody.count}</strong> {one(p.nobody.count) ? "has" : "have"} no name or email in {name}, {money(p.nobody.cents)}. Steward can't tell who gave, so {one(p.nobody.count) ? "it stays" : "they stay"} out. Log {one(p.nobody.count) ? "it" : "them"} by hand.</Part>
        <Part id="unreadable" part={p.unreadable}><strong>{p.unreadable.count}</strong> can't be saved as {one(p.unreadable.count) ? "it is" : "they are"}, {money(p.unreadable.cents)}. {one(p.unreadable.count) ? "It stays" : "They stay"} out.</Part>
      </div>}
    </Modal>);
}

export function SameGiftList({ sourceId, disabled, version, onAnswered }) {
  const [list, setList] = useState([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const load = () => apiFetch("/giving-sources/duplicates").then(r => setList((r.questions || []).filter(x => x.sourceId === sourceId)))
    .catch(e => setError(errorMessage(e, "The questions did not load.")));
  useEffect(() => { load(); }, [sourceId, version]); // eslint-disable-line react-hooks/exhaustive-deps
  useChanged(["gift", "person"], () => { load(); });   // HONEST-15 item 4: a question answered in another tab, or its gift deleted, leaves this list
  const answer = async (x, how) => {
    setBusy(x.id); setError("");
    try {
      if (how === "same") await apiFetch(`/giving-sources/duplicates/${x.id}/same-gift`, { method: "POST", body: "{}" });
      else await apiFetch(`/giving-sources/duplicates/${x.id}/keep-both`, { method: "POST", body: "{}" });
      setList(l => l.filter(y => y.id !== x.id)); onAnswered && onAnswered();
    }
    catch (e) { setError(errorMessage(e, "That answer was not saved.")); }
    setBusy("");
  };
  if (!list.length && !error) return null;
  return (
    <div data-testid="gs-same-gift" data-count={list.length} style={{ marginTop: 12, borderTop: "1px solid " + T.bg3, paddingTop: 10 }}>
      {list.length > 0 && <>
        <div style={{ fontSize: 13, fontWeight: 700, color: T.ink }}>Same gift? ({list.length})</div>
        <div style={{ fontSize: 12, color: T.ink3, lineHeight: 1.5 }}>None of these is added until you answer. Same gift keeps the one you have. Two gifts adds the payment as another gift.</div>
      </>}
      {error && <div role="alert" style={{ fontSize: 12.5, color: T.terra700, lineHeight: 1.5, marginTop: 6 }}>{error}</div>}
      {list.map(x => (
        <div key={x.id} data-testid="gs-same-gift-row" style={{ padding: "10px 0", borderTop: "1px solid " + T.bg3, marginTop: 8 }}>
          <div style={{ fontSize: 13, color: T.ink, lineHeight: 1.5, overflowWrap: "anywhere" }}><strong>{x.donorName || x.payer || "No name"}</strong>, {money(x.amountCents)} in {x.sourceName} on {displayDate(x.occurredAt)}.</div>
          <div style={{ fontSize: 12.5, color: T.ink3, lineHeight: 1.5, overflowWrap: "anywhere" }}>{x.sentence}</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
            <button type="button" data-testid="gs-same" title={disabled ? "An administrator answers these." : undefined} disabled={disabled || busy === x.id} onClick={() => answer(x, "same")} style={{ ...solid, fontSize: 12.5, padding: "6px 12px", opacity: disabled ? 0.5 : 1 }}>Same gift</button>
            <button type="button" data-testid="gs-two" title={disabled ? "An administrator answers these." : undefined} disabled={disabled || busy === x.id} onClick={() => answer(x, "two")} style={{ ...quiet, fontSize: 12.5, padding: "6px 12px", opacity: disabled ? 0.5 : 1 }}>Two gifts</button>
          </div>
        </div>))}
      {disabled && list.length > 0 && <div style={{ fontSize: 12, color: T.ink3 }}>An administrator answers these.</div>}
    </div>);
}
